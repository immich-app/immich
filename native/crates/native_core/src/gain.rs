use moxcms::{ColorProfile, DataColorSpace, Xyzd};
use rs_vips::VipsImage as Image;
use rs_vips::enums::{BandFormat, Interpretation, Kernel, OperationMath};
use rs_vips::voption::{Setter, VOption};

use crate::colour::{self, Linear, Profile};
use crate::vips::{self, Error, Result};

// What Adobe's gain maps use. It keeps the gain finite where a channel is zero.
const OFFSET: f64 = 1.0 / 64.0;
// libultrahdr refuses a capacity of 1, and Apple ignores one barely above it.
const LEAST_CAPACITY: f64 = 1.001;
// Leaves out the few pixels brighter still.
const PEAK_PERCENTILE: f64 = 99.99;
// The offset keeps both sides above zero, the SDR is at most 1, and PQ's 10000 nits are under 82
// in any base's primaries.
const LOG_GAIN_SPAN: (f64, f64) = (-4.2, 8.6);
// Finer levels hold noise, which costs more to store than the image.
const LEAST_LEVEL_RATIO: f64 = 1.005;

pub(crate) fn restore(source: &Image, sdr: &Linear, base: Option<ColorProfile>) -> Result<Linear> {
    let map = source
        .get_gainmap()
        .ok_or_else(|| Error("the gain map does not load".into()))?;
    let field = |name: &str| source.get_array_double(format!("gainmap-{name}"));
    let (low, high, gamma) = (
        field("min-content-boost")?,
        field("max-content-boost")?,
        field("gamma")?,
    );
    let bands = map.get_bands();
    // Each value of the map stands for one gain, so a table spares working it out for each pixel.
    let table: Vec<f32> = (0..256)
        .flat_map(|value| {
            let (low, high, gamma) = (&low, &high, &gamma);
            (0..bands as usize).map(move |band| {
                let weight = (f64::from(value) / 255.0).powf(gamma[band].recip());
                (low[band].log2() * (1.0 - weight) + high[band].log2() * weight).exp2() as f32
            })
        })
        .collect();
    let (width, height) = (sdr.image().get_width(), sdr.image().get_height());
    let gains = map
        .resize_with_opts(
            f64::from(width) / f64::from(map.get_width()),
            VOption::new()
                .set("vscale", f64::from(height) / f64::from(map.get_height()))
                .set("kernel", Kernel::Linear as i32),
        )?
        .maplut(&vips::owned(table, 256, 1, bands, BandFormat::Float)?)?;
    let primaries = match bands {
        3 if source.get_int("gainmap-use-base-cg")? == 0 => primaries(&map)?.or(base),
        3 => base,
        // One gain for all three channels gives the same light in any primaries.
        _ => None,
    }
    .unwrap_or_else(|| sdr.primaries().clone());
    let unoffset: Vec<f64> = field("offset-hdr")?.iter().map(|offset| -offset).collect();
    let hdr = colour::bands(&sdr.to(&primaries)?, 0, 3)?
        .linear(&[1.0; 3], &field("offset-sdr")?)?
        .multiply(&gains)?
        .linear(&[1.0; 3], &unoffset)?;
    Ok(Linear::with_primaries(hdr, primaries))
}

fn primaries(map: &Image) -> Result<Option<ColorProfile>> {
    if map.get_typeof("icc-profile-data")? == 0 {
        return Ok(None);
    }
    let Ok(profile) = ColorProfile::new_from_slice(&map.get_blob("icc-profile-data")?) else {
        return Ok(None);
    };
    let has_primaries = |profile: &ColorProfile| {
        let colorants = [
            profile.red_colorant,
            profile.green_colorant,
            profile.blue_colorant,
        ];
        profile.color_space == DataColorSpace::Rgb && !colorants.contains(&Xyzd::default())
    };
    let named = profile.cicp.map(ColorProfile::new_from_cicp);
    Ok(named
        .filter(has_primaries)
        .or(Some(profile).filter(has_primaries)))
}

pub(crate) fn headroom(hdr: &Linear) -> Result<f64> {
    let hdr = hdr.to(&ColorProfile::new_srgb())?;
    Ok(vips::percent_lum(&hdr, PEAK_PERCENTILE)?.max(LEAST_CAPACITY))
}

pub(crate) fn with_map(
    mut sdr: Image,
    hdr: &Linear,
    profile: Profile,
    headroom: f64,
) -> Result<Image> {
    // The range must be known before quantising, so the gains are held as 16-bit codes.
    let (least, most) = LOG_GAIN_SPAN;
    let per_code = (most - least) / 65535.0;
    let codes = log_gains(
        &Linear::with_primaries(
            sdr.colourspace(Interpretation::Scrgb)?,
            profile.colorimetry(),
        ),
        hdr,
    )?
    .linear(&[1.0 / per_code], &[-least / per_code])?
    .cast(BandFormat::Ushort)?
    .copy_memory()?;
    let low = least + codes.min()? * per_code;
    let high = (least + codes.max()? * per_code).max(low + 255.0 * LEAST_LEVEL_RATIO.ln());
    let scale = 255.0 / (high - low);
    let mut map = codes
        // `linear` truncates to uchar, so the 0.5 rounds.
        .linear_with_opts(
            &[per_code * scale],
            &[(least - low) * scale + 0.5],
            VOption::new().set("uchar", true),
        )?
        .copy_with_opts(VOption::new().set("interpretation", Interpretation::Srgb as i32))?;
    // Its tags, from `hdr` and `sdr`, describe their colour rather than a map's.
    colour::remove_cicp_and_clli(&mut map)?;
    map.remove("icc-profile-data")?;
    // The source's own map, which this one replaces.
    sdr.remove("gainmap-data")?;
    sdr.set_array_double("gainmap-max-content-boost", &[high.exp(); 3])?;
    sdr.set_array_double("gainmap-min-content-boost", &[low.exp(); 3])?;
    sdr.set_array_double("gainmap-gamma", &[1.0; 3])?;
    sdr.set_array_double("gainmap-offset-sdr", &[OFFSET; 3])?;
    sdr.set_array_double("gainmap-offset-hdr", &[OFFSET; 3])?;
    sdr.set_double("gainmap-hdr-capacity-min", 1.0)?;
    sdr.set_double("gainmap-hdr-capacity-max", headroom)?;
    sdr.set_int("gainmap-use-base-cg", 1)?;
    sdr.set_image("gainmap", &map)?;
    Ok(sdr)
}

fn log_gains(sdr: &Linear, hdr: &Linear) -> Result<Image> {
    let hdr = hdr
        .to(sdr.primaries())?
        // Colours outside the gamut have negative components.
        .clamp_with_opts(VOption::new().set("min", 0.0).set("max", f64::INFINITY))?;
    Ok(colour::bands(&hdr, 0, 3)?
        .linear(&[1.0], &[OFFSET])?
        .divide(&colour::bands(sdr.image(), 0, 3)?.linear(&[1.0], &[OFFSET])?)?
        .math(OperationMath::Log)?)
}
