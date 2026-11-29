use std::path::Path;

use moxcms::ColorProfile;
use rawler::decoders::dng::DngDecoder;
use rawler::decoders::{Decoder, RawDecodeParams};
use rawler::dng::profile_render::GainTable;
use rawler::formats::tiff::GenericTiffReader;
use rawler::formats::tiff::reader::TiffReader;
use rawler::rawsource::RawSource;
use rawler::tags::DngTag;
use rs_vips::VipsImage as Image;
use rs_vips::enums::Interpretation;
use rs_vips::voption::{Setter, VOption};

use crate::colour::{Linear, REFERENCE_WHITE_NITS};
use crate::ictcp::{self, Adjust};
use crate::image::Fit;
use crate::vips::{self, Result};

/// Puts an 18% grey card at 18% of reference white after the contrast, given ISO 12232's headroom.
const GAIN: f64 = 2.37;
const CONTRAST: f64 = 1.2;
const CHROMA: f64 = 1.4;

const BLACK_PERCENTILE: f64 = 0.1;
const BLACK_CAP: f64 = 0.08;

const PEAK_PERCENTILE: f64 = 99.9;
const PEAK: f64 = 400.0 / REFERENCE_WHITE_NITS;
const MEAN_FLOOR: f64 = 0.176_776_695_296_636_9; // 2^-2.5
const MEDIAN_FLOOR: f64 = 10.0 / REFERENCE_WHITE_NITS;
const MAX_LIFT: f64 = 16.0;
const WHITE_PERCENTILE: f64 = 75.0;

const UNIFORM_PERCENTILE: f64 = 1.0;

pub(crate) fn is_raw(path: &str) -> bool {
    vips::loader(path).is_some_and(|loader| loader.to_bytes().starts_with(b"VipsForeignLoadDcRaw"))
}

fn load(path: &str) -> Result<Image> {
    Ok(Image::dcrawload_with_opts(
        path,
        VOption::new().set("bitdepth", 16),
    )?)
}

/// Integers keep shares of a pixel count exact.
fn parts_per_100k(percent: f64) -> u64 {
    (percent * 1000.0).round() as u64
}

fn percentile(histogram: &[u32], luminance: &[f64], percent: f64) -> f64 {
    let total: u64 = histogram.iter().map(|&count| u64::from(count)).sum();
    let bin = histogram
        .iter()
        .scan(0, |seen, &count| {
            *seen += u64::from(count);
            Some(*seen)
        })
        .position(|seen| seen * 100_000 >= parts_per_100k(percent) * total)
        .unwrap_or(histogram.len() - 1);
    luminance[bin]
}

fn gain_table(path: &str) -> Option<GainTable> {
    // A file rawler can't read, even one it panics on, has no table.
    std::panic::catch_unwind(|| {
        let source = RawSource::new_lazy(Path::new(path)).ok()?;
        let tiff = GenericTiffReader::new(&mut source.reader(), 0, 0, None, &[]).ok()?;
        // Only DNG carries one.
        if !tiff.has_entry(DngTag::DNGVersion) {
            return None;
        }
        let image = DngDecoder::new(&source, tiff, rawler::global_loader())
            .and_then(|decoder| decoder.raw_image(&source, &RawDecodeParams::default(), true))
            .ok()?;
        GainTable::new(image.effective_gain_table_map(0)?)
    })
    .ok()
    .flatten()
}

/// The DNG specification applies the table in RIMM.
fn uniform_gain(table: &GainTable, linear: &Linear, baseline: f64) -> Result<f64> {
    let rimm = linear
        .to(&ColorProfile::new_pro_photo_rgb())?
        .linear(&[baseline], &[0.0])?;
    let (width, height) = (rimm.get_width() as usize, rimm.get_height() as usize);
    let mut gains: Vec<f32> = vips::read::<f32>(&rimm)?
        .as_chunks::<3>()
        .0
        .iter()
        .enumerate()
        .map(|(index, &rgb)| {
            let u = ((index % width) as f32 + 0.5) / width as f32;
            let v = ((index / width) as f32 + 0.5) / height as f32;
            table.gain(rgb, u, v)
        })
        .collect();
    let rank = (gains.len() as u64 * parts_per_100k(UNIFORM_PERCENTILE) / 100_000) as usize;
    let (_, gain, _) = gains.select_nth_unstable_by(rank, f32::total_cmp);
    Ok(f64::from(*gain).max(1.0))
}

pub fn analyse(histogram: &[u32], luminance: &[f64], applied_gain: f64) -> Adjust {
    let total: f64 = histogram.iter().map(|&count| f64::from(count)).sum();
    let mean_above = |black: f64| {
        histogram
            .iter()
            .zip(luminance)
            .map(|(&count, &level)| f64::from(count) * (level - black).max(0.0))
            .sum::<f64>()
            / total
    };
    let level = |percent| percentile(histogram, luminance, percent);
    let black = level(BLACK_PERCENTILE).min(BLACK_CAP * mean_above(0.0));
    let above = |percent| level(percent) - black;
    let lift = (PEAK.powf(1.0 / CONTRAST) / above(PEAK_PERCENTILE))
        .max(MEAN_FLOOR / mean_above(black))
        .max(MEDIAN_FLOOR.powf(1.0 / CONTRAST) / above(50.0))
        .clamp(1.0, MAX_LIFT)
        .min((1.0 / above(WHITE_PERCENTILE)).max(1.0));

    Adjust {
        exposure: applied_gain * lift,
        black: black * lift,
        contrast: CONTRAST,
        chroma: CHROMA,
    }
}

pub(crate) fn develop(path: &str, size: Option<u32>) -> Result<(Linear, Adjust)> {
    let decoded = load(path)?;
    // The loader's own tag reads as upright once it has decoded the pixels.
    let orientation = decoded.get_int("orientation")?;
    // libvips' colourspace copies a monochrome sensor's one band into all three.
    let mut linear = Linear::with_primaries(
        decoded
            .colourspace(Interpretation::Rgb16)?
            .linear(&[1.0 / 65535.0], &[0.0])?,
        ColorProfile::new_bt2020(),
    );
    let baseline = decoded
        .get_double("raw-baseline-exposure")
        .unwrap_or(0.0)
        .exp2();
    // Only the gain table's uniform part joins the exposure: the rest is ProRAW's local tone map.
    let uniform = match gain_table(path) {
        Some(table) => uniform_gain(&table, &linear, baseline)?,
        None => 1.0,
    };
    let gain = GAIN * baseline * uniform;
    let adjust = analyse(
        &ictcp::histogram_by_code(&linear, gain)?,
        &ictcp::luminance_by_code()?,
        gain,
    );
    if let Some(scale) = Fit::Outside.scale(&decoded, size) {
        linear = linear.resize(scale)?;
    }
    let linear = linear.map(|image| {
        let mut image = image.copy()?;
        image.set_int("orientation", orientation)?;
        Ok(image)
    })?;
    Ok((linear, adjust))
}

#[cfg(test)]
mod tests {
    use rawler::camera_profile::{GainData, GainTableMap};
    use rs_vips::enums::BandFormat;

    use super::*;

    fn table(left: [f32; 2], right: [f32; 2]) -> GainTable {
        GainTable::new(&GainTableMap {
            points: [1, 2, 2],
            spacing: [1.0, 1.0],
            origin: [0.0, 0.0],
            input_weights: [0.0, 0.0, 0.0, 0.0, 1.0],
            gamma: 1.0,
            gain_min: 0.0,
            gain_max: 0.0,
            gains: GainData::F32([left, right].concat()),
        })
        .unwrap()
    }

    fn ramp(top: f32) -> Linear {
        vips::init().unwrap();
        let samples = (0..100).flat_map(|x| [x as f32 / 99.0 * top; 3]).collect();
        Linear::with_primaries(
            vips::owned(samples, 100, 1, 3, BandFormat::Float).unwrap(),
            ColorProfile::new_pro_photo_rgb(),
        )
    }

    #[test]
    fn takes_the_gain_every_pixel_gets() {
        // The upper half of the ramp is past the end of the table.
        let table = table([3.0, 2.0], [3.0, 2.0]);
        assert_eq!(uniform_gain(&table, &ramp(1.0), 1.0).unwrap(), 2.0);
    }

    #[test]
    fn reads_the_table_after_the_exposure() {
        let table = table([3.0, 2.0], [3.0, 2.0]);
        assert_eq!(uniform_gain(&table, &ramp(0.5), 2.0).unwrap(), 2.0);
        assert!(uniform_gain(&table, &ramp(0.5), 1.0).unwrap() > 2.0);
    }

    #[test]
    fn reads_the_table_in_rimm() {
        // sRGB red 0.6 is about 0.32 in RIMM's wider red.
        vips::init().unwrap();
        let red = Linear::with_primaries(
            vips::owned(vec![0.6f32, 0.0, 0.0], 1, 1, 3, BandFormat::Float).unwrap(),
            ColorProfile::new_srgb(),
        );
        let gain = uniform_gain(&table([3.0, 2.0], [3.0, 2.0]), &red, 1.0).unwrap();
        assert!((gain - 2.365).abs() < 0.01, "{gain}");
    }

    #[test]
    fn follows_the_table_across_the_image() {
        // The second pixel from the right is at 98.5%.
        let gain = uniform_gain(&table([4.0, 4.0], [2.0, 2.0]), &ramp(1.0), 1.0).unwrap();
        assert!((gain - 2.03).abs() < 1e-4, "{gain}");
    }

    #[test]
    fn never_darkens() {
        let table = table([0.5, 0.5], [0.5, 0.5]);
        assert_eq!(uniform_gain(&table, &ramp(1.0), 1.0).unwrap(), 1.0);
    }

    #[test]
    fn derives_the_same_adjustments_at_every_size() {
        vips::init().unwrap();
        for name in ["Panasonic/DMC-GH4/4_3.rw2", "Ricoh/GR3/Ricoh_GR3-450.DNG"] {
            let path = format!(
                "{}/../../../e2e/test-assets/formats/raw/{name}",
                env!("CARGO_MANIFEST_DIR")
            );
            let (_, full) = develop(&path, None).unwrap();
            for size in [Some(256), Some(1440)] {
                assert_eq!(develop(&path, size).unwrap().1, full, "{name} at {size:?}");
            }
        }
    }

    #[test]
    fn finds_no_table_in_a_dng_without_one() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../e2e/test-assets/formats/raw/Ricoh/GR3/Ricoh_GR3-450.DNG"
        );
        assert!(gain_table(path).is_none());
    }
}
