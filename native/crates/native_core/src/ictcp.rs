use codecs::color::{CicpColorPrimaries, TransferCharacteristics};
use moxcms::ColorProfile;
use rs_vips::VipsImage as Image;
use rs_vips::enums::{BandFormat, Interpretation, OperationMath2};
use rs_vips::voption::{Setter, VOption};

use crate::colour::{self, Linear};
use crate::vips::{self, Result};

// Both are BT.2100's, with scRGB's BT.709 primaries folded into the first.
const TO_LMS: [f64; 9] = [
    0.29580935, 0.62310130, 0.08108934, 0.15624898, 0.72732572, 0.11642530, 0.03513566, 0.15657473,
    0.80828961,
];
const TO_ICTCP: [f64; 9] = [
    0.5,
    0.5,
    0.0,
    6610.0 / 4096.0,
    -13613.0 / 4096.0,
    7003.0 / 4096.0,
    17933.0 / 4096.0,
    -17390.0 / 4096.0,
    -543.0 / 4096.0,
];

fn matrix(values: &[f64; 9]) -> Result<Image> {
    Ok(Image::new_matrix_from_array(3, 3, values)?)
}

/// Stands in for the ICtCp conversion libvips is yet to release.
fn to_ictcp(scrgb: &Image) -> Result<Image> {
    // With BT.709 primaries this is the PQ curve alone.
    let signal = colour::to_cicp(
        &scrgb.recomb(&matrix(&TO_LMS)?)?,
        CicpColorPrimaries::Bt709,
        TransferCharacteristics::Smpte2084,
    )?;
    Ok(signal
        .linear(&[1.0 / 65535.0], &[0.0])?
        .recomb(&matrix(&TO_ICTCP)?)?)
}

fn from_ictcp(ictcp: &Image) -> Result<Image> {
    let mut signal = ictcp
        .recomb(&matrix(&TO_ICTCP)?.matrixinvert()?)?
        .linear(&[65535.0], &[0.5])?
        .cast(BandFormat::Ushort)?
        .copy_with_opts(VOption::new().set("interpretation", Interpretation::Rgb16 as i32))?;
    for (tag, value) in [
        ("cicp-colour-primaries", CicpColorPrimaries::Bt709 as i32),
        (
            "cicp-transfer-characteristics",
            TransferCharacteristics::Smpte2084 as i32,
        ),
        ("cicp-matrix-coefficients", 0),
        ("cicp-full-range-flag", 1),
    ] {
        signal.set_int(tag, value)?;
    }
    let mut lms = vips::operation("CICP2scRGB", VOption::new().set("in", &signal))?.copy()?;
    colour::remove_cicp_and_clli(&mut lms)?;
    Ok(lms.recomb(&matrix(&TO_LMS)?.matrixinvert()?)?)
}

fn codes(intensity: &Image) -> Result<Image> {
    Ok(intensity
        .linear(&[f64::from(u16::MAX)], &[0.5])?
        .cast(BandFormat::Ushort)?)
}

fn code_luminance() -> Result<Image> {
    let intensity = Image::identity_with_opts(VOption::new().set("ushort", true))?
        .linear(&[1.0 / f64::from(u16::MAX)], &[0.0])?;
    Ok(from_ictcp(&intensity.bandjoin_const(&[0.0, 0.0])?)?.extract_band(0)?)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Adjust {
    pub exposure: f64,
    pub black: f64,
    pub contrast: f64,
    pub chroma: f64,
}

impl Adjust {
    fn tone_table(&self) -> Result<Image> {
        let luminance = code_luminance()?
            .linear(&[1.0], &[-self.black])?
            .clamp_with_opts(VOption::new().set("min", 0.0).set("max", f64::MAX))?
            .math2_const(OperationMath2::Pow, &[self.contrast])?;
        let grey = Image::bandjoin(&[luminance.clone(), luminance.clone(), luminance])?;
        Ok(to_ictcp(&grey)?.extract_band(0)?)
    }

    pub fn apply(&self, linear: &Linear) -> Result<Linear> {
        let scrgb = linear.to(&ColorProfile::new_srgb())?;
        let ictcp = to_ictcp(&scrgb.linear(&[self.exposure], &[0.0])?)?;
        let intensity = codes(&ictcp.extract_band(0)?)?.maplut(&self.tone_table()?)?;
        let chroma = colour::bands(&ictcp, 1, 2)?.linear(&[self.chroma], &[0.0])?;
        let adjusted = from_ictcp(&Image::bandjoin(&[intensity, chroma])?)?;
        Ok(Linear::scrgb(adjusted))
    }
}

pub fn luminance_by_code() -> Result<Vec<f64>> {
    Ok(vips::read::<f32>(&code_luminance()?)?
        .into_iter()
        .map(f64::from)
        .collect())
}

pub fn histogram_by_code(linear: &Linear, gain: f64) -> Result<Vec<u32>> {
    let scrgb = linear
        .to(&ColorProfile::new_srgb())?
        .linear(&[gain], &[0.0])?;
    let histogram = codes(&to_ictcp(&scrgb)?.extract_band(0)?)?.hist_find()?;
    // libvips sizes the histogram to the largest code present.
    vips::read(&histogram.cast(BandFormat::Uint)?)
}
