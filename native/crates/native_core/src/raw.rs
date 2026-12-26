use std::fmt::Display;
use std::panic::catch_unwind;
use std::path::Path;
use std::sync::Arc;

use moxcms::ColorProfile;
use rawler::decoders::dng::DngDecoder;
use rawler::decoders::{Decoder, RawDecodeParams};
use rawler::dng::profile_render::GainTable;
use rawler::formats::tiff::GenericTiffReader;
use rawler::imgop::color::OutputSpace;
use rawler::imgop::develop::{ProcessingStep, RawDevelop};
use rawler::imgop::render::{BayerDemosaic, RenderedImage};
use rawler::imgop::{Dim2, Point, Rect};
use rawler::rawsource::RawSource;
use rs_vips::VipsImage as Image;
use rs_vips::enums::{BandFormat, Interpretation};
use rs_vips::voption::{Setter, VOption};

use crate::colour::{Linear, REFERENCE_WHITE_NITS};
use crate::ictcp::{self, Adjust};
use crate::image::Fit;
use crate::vips::{self, Error, Result};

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

/// The exposure and gain table are left to the adjustments.
const STEPS: [ProcessingStep; 10] = [
    ProcessingStep::OpcodeList1,
    ProcessingStep::Rescale,
    ProcessingStep::OpcodeList2,
    ProcessingStep::Demosaic,
    ProcessingStep::FujiRotate,
    ProcessingStep::CropActiveArea,
    ProcessingStep::WhiteBalance,
    ProcessingStep::Calibrate,
    ProcessingStep::CropDefault,
    ProcessingStep::DefaultScale,
];

struct Raw {
    linear: Linear,
    baseline: f64,
    /// The rest of the DNG gain table map is ProRAW's local tone map.
    uniform: f64,
}

/// libvips' colourspace copies a monochrome sensor's one band into all three.
fn libraw(path: &str) -> Result<Raw> {
    let decoded = Image::dcrawload_with_opts(path, VOption::new().set("bitdepth", 16))?;
    let image = decoded
        .colourspace(Interpretation::Rgb16)?
        .linear(&[1.0 / 65535.0], &[0.0])?;
    Ok(Raw {
        linear: Linear::with_primaries(image, ColorProfile::new_bt2020()),
        baseline: decoded.get_double("raw-baseline-exposure").unwrap_or(0.0),
        uniform: 1.0,
    })
}

fn rawler(path: &str) -> Result<Raw> {
    fn failed(error: impl Display) -> Error {
        Error(format!("rawler: {error}"))
    }
    let file = Arc::new(std::fs::read(path).map_err(failed)?);
    catch_unwind(|| {
        // The file is freed before the develop allocates.
        let mut raw = {
            let source = RawSource::new_from_shared_vec(file);
            let tiff =
                GenericTiffReader::new(&mut source.reader(), 0, 0, None, &[]).map_err(failed)?;
            DngDecoder::new(&source, tiff, rawler::global_loader())
                .map_err(failed)?
                .raw_image(&source, &RawDecodeParams::default(), false)
                .map_err(failed)?
        };
        // Merges and panoramas are transparent where no frame reaches.
        let whole = Rect::new(Point::zero(), Dim2::new(raw.width, raw.height));
        let frame = raw.crop_area.or(raw.active_area).unwrap_or(whole);
        if let Some(opaque) = raw
            .transparency_mask
            .as_ref()
            .and_then(|mask| mask.largest_opaque_rect(frame))
        {
            raw.crop_area = Some(opaque);
        }
        let orientation = raw
            .orientation
            .map_or(1, |orientation| orientation.to_u16());
        let baseline = f64::from(
            raw.baseline_exposure
                .map_or(0.0, |exposure| exposure.as_f32())
                + raw.baseline_exposure_offset().unwrap_or(0.0),
        );
        let table = raw.effective_gain_table_map(0).and_then(GainTable::new);
        let develop = RawDevelop {
            color_space: OutputSpace::ProPhotoRgb,
            bayer_demosaic: BayerDemosaic::Ahd,
            ..RawDevelop::new_with(&STEPS)
        };
        let developed = develop.develop_image(raw).map_err(failed)?;
        let uniform = table.map_or(1.0, |table| {
            uniform_gain(&table, &developed, baseline.exp2() as f32)
        });
        let mut image = vips::owned(
            developed.data,
            developed.width as i32,
            developed.height as i32,
            developed.channels as i32,
            BandFormat::Float,
        )?;
        if developed.channels == 1 {
            image = Image::bandjoin(&[image.clone(), image.clone(), image])?.copy_with_opts(
                VOption::new().set("interpretation", Interpretation::Srgb as i32),
            )?;
        }
        image.set_int("orientation", i32::from(orientation))?;
        Ok(Raw {
            linear: Linear::with_primaries(image, ColorProfile::new_pro_photo_rgb()),
            baseline,
            uniform,
        })
    })
    .unwrap_or_else(|panic| {
        let message = panic
            .downcast_ref::<String>()
            .map(String::as_str)
            .or_else(|| panic.downcast_ref::<&str>().copied());
        Err(Error(format!(
            "rawler panicked: {}",
            message.unwrap_or_default()
        )))
    })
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

/// The DNG specification applies the table in RIMM.
fn uniform_gain(table: &GainTable, rimm: &RenderedImage, exposure: f32) -> f64 {
    let (width, height) = (rimm.width as f32, rimm.height as f32);
    let mut gains: Vec<f32> = rimm
        .data
        .chunks_exact(rimm.channels)
        .enumerate()
        .map(|(index, pixel)| {
            let rgb = std::array::from_fn(|channel| pixel[channel % rimm.channels] * exposure);
            let u = ((index % rimm.width) as f32 + 0.5) / width;
            let v = ((index / rimm.width) as f32 + 0.5) / height;
            table.gain(rgb, u, v)
        })
        .collect();
    let rank = (gains.len() as u64 * parts_per_100k(UNIFORM_PERCENTILE) / 100_000) as usize;
    let (_, gain, _) = gains.select_nth_unstable_by(rank, f32::total_cmp);
    f64::from(*gain).max(1.0)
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

fn is_dng(path: &str) -> bool {
    Path::new(path)
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("dng"))
}

pub(crate) fn develop(
    path: &str,
    loader: Option<&str>,
    size: Option<u32>,
) -> Result<Option<(Linear, Adjust)>> {
    let raw = match loader {
        Some("dcrawload") if is_dng(path) => rawler(path)
            .or_else(|cause| libraw(path).map_err(|error| Error(format!("{cause}; {error}"))))?,
        Some("dcrawload") => libraw(path)?,
        _ => return Ok(None),
    };
    let gain = GAIN * raw.baseline.exp2() * raw.uniform;
    let adjust = analyse(
        &ictcp::histogram_by_code(&raw.linear, gain)?,
        &ictcp::luminance_by_code()?,
        gain,
    );
    let linear = match Fit::Outside.scale(raw.linear.image(), size) {
        Some(scale) => raw.linear.resize(scale)?,
        None => raw.linear,
    };
    Ok(Some((linear, adjust)))
}

#[cfg(test)]
mod tests {
    use rawler::camera_profile::{GainData, GainTableMap};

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

    fn asset(name: &str) -> String {
        vips::init().unwrap();
        format!(
            "{}/../../../e2e/test-assets/formats/raw/{name}",
            env!("CARGO_MANIFEST_DIR")
        )
    }

    fn means(raw: Raw) -> Vec<f64> {
        let image = raw.linear.to(&ColorProfile::new_bt2020()).unwrap();
        (0..3)
            .map(|band| image.extract_band(band).unwrap().avg().unwrap())
            .collect()
    }

    #[test]
    fn develops_a_dng_as_libraw_does() {
        let path = asset("Ricoh/GR3/Ricoh_GR3-450.DNG");
        let developed = means(rawler(&path).unwrap());
        let reference = means(libraw(&path).unwrap());
        for (developed, reference) in developed.iter().zip(&reference) {
            assert!(
                (developed / reference).log2().abs() < 0.05,
                "{developed:?} against {reference:?}"
            );
        }
    }

    fn ramp(top: f32) -> RenderedImage {
        RenderedImage {
            data: (0..100).flat_map(|x| [x as f32 / 99.0 * top; 3]).collect(),
            width: 100,
            height: 1,
            channels: 3,
            ..Default::default()
        }
    }

    #[test]
    fn takes_the_gain_every_pixel_gets() {
        // The upper half of the ramp is past the end of the table.
        let table = table([3.0, 2.0], [3.0, 2.0]);
        assert_eq!(uniform_gain(&table, &ramp(1.0), 1.0), 2.0);
    }

    #[test]
    fn reads_the_table_after_the_exposure() {
        let table = table([3.0, 2.0], [3.0, 2.0]);
        assert_eq!(uniform_gain(&table, &ramp(0.5), 2.0), 2.0);
        assert!(uniform_gain(&table, &ramp(0.5), 1.0) > 2.0);
    }

    #[test]
    fn follows_the_table_across_the_image() {
        // The second pixel from the right is at 98.5%.
        let gain = uniform_gain(&table([4.0, 4.0], [2.0, 2.0]), &ramp(1.0), 1.0);
        assert!((gain - 2.03).abs() < 1e-4, "{gain}");
    }

    #[test]
    fn never_darkens() {
        let table = table([0.5, 0.5], [0.5, 0.5]);
        assert_eq!(uniform_gain(&table, &ramp(1.0), 1.0), 1.0);
    }

    #[test]
    fn derives_the_same_adjustments_at_every_size() {
        for name in ["Panasonic/DMC-GH4/4_3.rw2", "Ricoh/GR3/Ricoh_GR3-450.DNG"] {
            let path = asset(name);
            let adjust = |size| {
                develop(&path, vips::loader(&path), size)
                    .unwrap()
                    .unwrap()
                    .1
            };
            let full = adjust(None);
            for size in [Some(256), Some(1440)] {
                assert_eq!(adjust(size), full, "{name} at {size:?}");
            }
        }
    }

    #[test]
    fn adds_no_gain_to_a_dng_without_a_table() {
        assert_eq!(
            rawler(&asset("Ricoh/GR3/Ricoh_GR3-450.DNG"))
                .unwrap()
                .uniform,
            1.0
        );
    }
}
