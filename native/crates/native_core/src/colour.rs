pub use codecs::color::Profile;
use codecs::color::{CicpColorPrimaries, CicpProfile, Output, TransferCharacteristics};
use moxcms::{ColorProfile, MatrixCoefficients};
use rs_vips::VipsImage as Image;
use rs_vips::enums::{BandFormat, Intent, Interpretation, PCS};
use rs_vips::voption::{Setter, VOption};

use crate::vips::{self, Error, Result};

pub(crate) const REFERENCE_WHITE_NITS: f64 = 203.0;
pub(crate) const HLG_PEAK_NITS: f32 = 1000.0;
const COLORANT_ROUNDING: f64 = 1e-3;

pub(crate) fn remove_cicp_and_clli(image: &mut Image) -> Result<()> {
    for tag in [
        "cicp-colour-primaries",
        "cicp-transfer-characteristics",
        "cicp-matrix-coefficients",
        "cicp-full-range-flag",
        "clli-max-content-light-level",
        "clli-max-frame-average-light-level",
    ] {
        image.remove(tag)?;
    }
    Ok(())
}

fn tag(image: &Image, profile: Profile) -> Result<Image> {
    let mut image =
        image.copy_with_opts(VOption::new().set("interpretation", Interpretation::Rgb16 as i32))?;
    remove_cicp_and_clli(&mut image)?;
    let name = match profile {
        Profile::Srgb => "srgb",
        Profile::P3 => "p3",
    };
    image.set_blob_copy("icc-profile-data", &Image::profile_load(name)?)?;
    Ok(image)
}

pub fn cicp(image: &Image) -> Result<Option<(CicpColorPrimaries, TransferCharacteristics)>> {
    if image.get_typeof("cicp-transfer-characteristics")? == 0 {
        return Ok(None);
    }
    let tag = |name: &str| image.get_int(name).map(|code| u8::try_from(code).ok());
    let primaries = tag("cicp-colour-primaries")?.and_then(|code| code.try_into().ok());
    let transfer = tag("cicp-transfer-characteristics")?.and_then(|code| code.try_into().ok());
    Ok(primaries
        .zip(transfer)
        .and_then(|(primaries, transfer)| specified(primaries, transfer)))
}

fn specified(
    primaries: CicpColorPrimaries,
    transfer: TransferCharacteristics,
) -> Option<(CicpColorPrimaries, TransferCharacteristics)> {
    (primaries != CicpColorPrimaries::Unspecified
        && transfer != TransferCharacteristics::Unspecified)
        .then_some((primaries, transfer))
}

pub(crate) fn to_cicp(
    scrgb: &Image,
    primaries: CicpColorPrimaries,
    transfer: TransferCharacteristics,
) -> Result<Image> {
    vips::operation(
        "scRGB2CICP",
        VOption::new()
            .set("in", scrgb)
            .set("colour_primaries", primaries as i32)
            .set("transfer_characteristics", transfer as i32)
            .set("depth", 16),
    )
}

pub(crate) fn bands(image: &Image, first: i32, count: i32) -> Result<Image> {
    Ok(image.extract_band_with_opts(first, VOption::new().set("n", count))?)
}

pub enum Encoding {
    Cicp(CicpColorPrimaries, TransferCharacteristics),
    MatrixShaper(Box<ColorProfile>),
    Icc,
    Untagged,
}

impl Encoding {
    pub fn of(image: &Image) -> Result<Self> {
        if let Some((primaries, transfer)) = cicp(image)? {
            return Ok(Self::Cicp(primaries, transfer));
        }
        if image.get_typeof("icc-profile-data")? == 0 {
            return Ok(Self::Untagged);
        }
        let Ok(profile) = ColorProfile::new_from_slice(&image.get_blob("icc-profile-data")?) else {
            return Ok(Self::Icc);
        };
        let tagged = profile
            .cicp
            .filter(|cicp| {
                cicp.matrix_coefficients == MatrixCoefficients::Identity && cicp.full_range
            })
            .and_then(|cicp| specified(cicp.color_primaries, cicp.transfer_characteristics));
        if let Some((primaries, transfer)) = tagged {
            return Ok(Self::Cicp(primaries, transfer));
        }
        let shaper = profile.is_matrix_shaper()
            && profile.lut_a_to_b_perceptual.is_none()
            && profile.lut_a_to_b_colorimetric.is_none();
        Ok(if shaper {
            Self::MatrixShaper(Box::new(profile))
        } else {
            Self::Icc
        })
    }

    pub fn hdr(&self) -> Option<Colour> {
        match self {
            Self::Cicp(_, TransferCharacteristics::Smpte2084) => Some(Colour::Pq),
            Self::Cicp(_, TransferCharacteristics::Hlg) => Some(Colour::Hlg),
            _ => None,
        }
    }

    pub(crate) fn cicp_primaries(&self) -> Option<ColorProfile> {
        match self {
            Self::Cicp(color_primaries, transfer_characteristics) => {
                Some(ColorProfile::new_from_cicp(CicpProfile {
                    color_primaries: *color_primaries,
                    transfer_characteristics: *transfer_characteristics,
                    matrix_coefficients: MatrixCoefficients::Identity,
                    full_range: true,
                }))
            }
            _ => None,
        }
    }

    pub(crate) fn within_srgb(&self) -> bool {
        match self {
            Self::Cicp(..) => self
                .cicp_primaries()
                .is_some_and(|profile| within_srgb(&profile)),
            Self::MatrixShaper(profile) => within_srgb(profile),
            Self::Icc => false,
            Self::Untagged => true,
        }
    }
}

pub(crate) fn within_srgb(primaries: &ColorProfile) -> bool {
    primaries
        .transform_matrix(&ColorProfile::new_srgb())
        .v
        .iter()
        .flatten()
        .all(|&weight| weight > -COLORANT_ROUNDING)
}

/// Linear light with 1.0 at reference white.
#[derive(Clone)]
pub struct Linear {
    image: Image,
    primaries: ColorProfile,
}

impl Linear {
    pub fn scrgb(image: Image) -> Self {
        Self {
            image,
            primaries: ColorProfile::new_srgb(),
        }
    }

    pub fn new(image: &Image, encoding: Encoding) -> Result<Self> {
        let curves = match encoding {
            Encoding::Cicp(primaries, transfer) => {
                let mut tagged = image.copy()?;
                for (name, code) in [
                    ("cicp-colour-primaries", primaries as i32),
                    ("cicp-transfer-characteristics", transfer as i32),
                    (
                        "cicp-matrix-coefficients",
                        MatrixCoefficients::Identity as i32,
                    ),
                    ("cicp-full-range-flag", 1),
                ] {
                    tagged.set_int(name, code)?; // TODO: pass as arguments after bumping to 8.19.1
                }
                let options = VOption::new().set("in", &tagged);
                return Ok(Self::scrgb(vips::operation("CICP2scRGB", options)?));
            }
            Encoding::MatrixShaper(profile) => Self::from_curves(image, *profile)?,
            Encoding::Untagged if image.get_interpretation()? != Interpretation::Srgb => {
                let image = image.colourspace(Interpretation::Rgb16)?;
                Self::from_curves(&image, ColorProfile::new_srgb())?
            }
            Encoding::Untagged => Self::from_curves(image, ColorProfile::new_srgb())?,
            Encoding::Icc => None,
        };
        if let Some(linear) = curves {
            return Ok(linear);
        }
        // Use lcms for profiles built on tables and for non-RGB images
        let xyz = image.icc_import_with_opts(
            VOption::new()
                .set("intent", Intent::Perceptual as i32)
                .set("embedded", true)
                .set("input_profile", "srgb")
                .set("pcs", PCS::Xyz as i32),
        )?;
        Ok(Self::scrgb(xyz.colourspace(Interpretation::Scrgb)?))
    }

    /// moxcms is much faster than lcms, so use it for most curves and primaries.
    fn from_curves(image: &Image, primaries: ColorProfile) -> Result<Option<Self>> {
        let (codes, opaque) = match (image.get_interpretation()?, image.get_format()?) {
            (Interpretation::Srgb, BandFormat::Uchar) => (256, 255.0),
            (Interpretation::Rgb16, BandFormat::Ushort) => (65536, 65535.0),
            _ => return Ok(None),
        };
        let curves = [
            &primaries.red_trc,
            &primaries.green_trc,
            &primaries.blue_trc,
        ]
        .map(|curve| curve.as_ref()?.make_linear_evaluator().ok());
        let [Some(red), Some(green), Some(blue)] = curves else {
            return Ok(None);
        };
        if image.get_bands() < 3 {
            return Ok(None);
        }
        let table: Vec<f32> = (0..codes)
            .flat_map(|code| {
                let value = code as f32 / (codes - 1) as f32;
                [&red, &green, &blue].map(|curve| curve.evaluate_value(value))
            })
            .collect();
        let table = vips::owned(table, codes, 1, 3, BandFormat::Float)?;
        let mut linear = bands(image, 0, 3)?.maplut(&table)?;
        if image.hasalpha() {
            let alpha = bands(image, 3, 1)?.linear(&[1.0 / opaque], &[0.0])?;
            linear = Image::bandjoin(&[linear, alpha])?;
        }
        let image = linear
            .copy_with_opts(VOption::new().set("interpretation", Interpretation::Scrgb as i32))?;
        Ok(Some(Self { image, primaries }))
    }

    pub(crate) fn with_primaries(image: Image, primaries: ColorProfile) -> Self {
        Self { image, primaries }
    }

    pub fn image(&self) -> &Image {
        &self.image
    }

    pub(crate) fn primaries(&self) -> &ColorProfile {
        &self.primaries
    }

    /// The same light after `change`, which must not touch the pixels' values.
    pub fn map(self, change: impl FnOnce(Image) -> Result<Image>) -> Result<Self> {
        Ok(Self {
            image: change(self.image)?,
            primaries: self.primaries,
        })
    }

    pub fn resize(self, scale: f64) -> Result<Self> {
        let image = if self.image.hasalpha() {
            self.image.premultiply()?.resize(scale)?.unpremultiply()?
        } else {
            self.image.resize(scale)?
        };
        Ok(Self {
            image,
            primaries: self.primaries,
        })
    }

    fn to_bt2100(&self, transfer: TransferCharacteristics) -> Result<Image> {
        let srgb = self.to(&ColorProfile::new_srgb())?;
        let mut hdr = to_cicp(&srgb, CicpColorPrimaries::Bt2020, transfer)?;
        // Whatever profile came with the source describes something else.
        hdr.remove("icc-profile-data")?;
        Ok(hdr)
    }

    pub(crate) fn to(&self, target: &ColorProfile) -> Result<Image> {
        let matrix = self.primaries.transform_matrix(target);
        let matrix: [f64; 9] = std::array::from_fn(|i| matrix.v[i / 3][i % 3]);
        if (0..9).all(|i| (matrix[i] - f64::from(u8::from(i % 4 == 0))).abs() < 1e-9) {
            return Ok(self.image.clone());
        }
        let matrix = Image::new_matrix_from_array(3, 3, &matrix)?;
        let colour = bands(&self.image, 0, 3)?.recomb(&matrix)?;
        if self.image.hasalpha() {
            return Ok(Image::bandjoin(&[colour, bands(&self.image, 3, 1)?])?);
        }
        Ok(colour)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Colour {
    Pq,
    Hlg,
    Sdr(Profile),
}

impl Colour {
    pub fn encode(self, linear: &Linear) -> Result<Image> {
        match self {
            Self::Pq => linear.to_bt2100(TransferCharacteristics::Smpte2084),
            Self::Hlg => linear.to_bt2100(TransferCharacteristics::Hlg),
            Self::Sdr(profile) => {
                let sdr = linear.to(&profile.colorimetry())?;
                tag(&sdr.colourspace(Interpretation::Rgb16)?, profile)
            }
        }
    }
}

pub fn tone_map(image: &Image, profile: Profile, intensity_target: f32) -> Result<Image> {
    let output = Output {
        profile,
        alpha: image.hasalpha(),
        wide: true,
    };
    let transform = cicp(image)?
        .and_then(|(primaries, transfer)| {
            codecs::jxl::hdr_transform(primaries, transfer, output, intensity_target)
        })
        .expect("moxcms reads the profiles jxl-rs makes for BT.2100");
    let (width, height, bands) = (image.get_width(), image.get_height(), image.get_bands());
    let mut mapped = vec![0u16; (width * height * bands) as usize];
    transform
        .transform(&vips::read(image)?, &mut mapped)
        .map_err(|error| Error(error.to_string()))?;
    let mapped = vips::owned(mapped, width, height, bands, BandFormat::Ushort)?;
    tag(&mapped, profile)
}
