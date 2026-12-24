use std::sync::{Arc, OnceLock};

use napi_derive::napi;
use rs_vips::VipsImage as Image;
use rs_vips::enums::{Angle, Direction, Interpretation};

use crate::colour::{self, Colour, Encoding, Linear, Profile};
use crate::gain;
use crate::io::{Encode, Hdr, Source};
use crate::raw;
use crate::vips::{self, Result};

#[napi(object)]
#[derive(Clone, Copy, Debug)]
pub struct Decode {
    pub profile: Profile,
    pub strict: bool,
    pub orientation: Option<i32>,
    pub size: Option<u32>,
}

#[napi(string_enum = "lowercase")]
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Fit {
    Inside,
    Outside,
}

#[napi(object)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Crop {
    pub left: u32,
    pub top: u32,
    pub width: u32,
    pub height: u32,
}

#[napi(string_enum = "camelCase")]
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Step {
    Rotate90,
    Rotate180,
    Rotate270,
    MirrorHorizontal,
    MirrorVertical,
}

#[napi(object)]
#[derive(Clone, Debug)]
pub struct Transform {
    pub crop: Option<Crop>,
    pub steps: Vec<Step>,
    pub size: Option<u32>,
    pub fit: Fit,
}

impl Fit {
    pub(crate) fn scale(self, image: &Image, size: Option<u32>) -> Option<f64> {
        let (width, height) = (f64::from(image.get_width()), f64::from(image.get_height()));
        let side = match self {
            Self::Inside => width.max(height),
            Self::Outside => width.min(height),
        };
        size.map(|size| f64::from(size) / side)
            .filter(|&scale| scale < 1.0)
    }
}

impl Transform {
    fn arrange(&self, mut image: Image) -> Result<Image> {
        if let Some(crop) = self.crop {
            image = image.extract_area(
                crop.left as i32,
                crop.top as i32,
                crop.width as i32,
                crop.height as i32,
            )?;
        }
        for step in &self.steps {
            image = match step {
                Step::Rotate90 => image.rot(Angle::D90)?,
                Step::Rotate180 => image.rot(Angle::D180)?,
                Step::Rotate270 => image.rot(Angle::D270)?,
                Step::MirrorHorizontal => image.flip(Direction::Horizontal)?,
                Step::MirrorVertical => image.flip(Direction::Vertical)?,
            };
        }
        Ok(image)
    }

    fn apply(&self, linear: &Linear) -> Result<Linear> {
        let linear = linear.clone().map(|image| self.arrange(image))?;
        match self.fit.scale(linear.image(), self.size) {
            Some(scale) => linear.resize(scale),
            None => Ok(linear),
        }
    }
}

#[derive(Clone)]
pub struct Bitmap {
    /// Encoding clips what resizing takes below black or above white, so it waits for the output.
    linear: Linear,
    /// The HDR a source's gain map restores. Each output gets a map of its own, as a resized map no
    /// longer restores its resized image.
    restored: Option<Linear>,
    colour: Colour,
    profile: Profile,
    /// Shared with the clones each output is saved from.
    headroom: Arc<OnceLock<Result<f64>>>,
}

impl Bitmap {
    pub fn decode(source: Source, options: &Decode) -> Result<Self> {
        vips::init()?;
        let load = |mut linear: Linear| -> Result<Linear> {
            if let Some(scale) = Fit::Outside.scale(linear.image(), options.size) {
                linear = linear.resize(scale)?;
            }
            let linear = linear.map(|mut image| {
                if let Some(orientation) = options.orientation {
                    image = image.copy()?;
                    image.set_int("orientation", orientation)?;
                }
                Ok(image.autorot()?)
            })?;
            // Reading a pixel decodes the file, so the decoder's memory is released before the
            // copy is allocated.
            linear.image().getpoint(0, 0)?;
            linear.map(|image| Ok(image.copy_memory()?))
        };
        let image = match source {
            Source::File(path) => {
                let loader = vips::loader(path);
                if let Some((linear, adjust)) = raw::develop(path, loader, options.size)? {
                    return Ok(Self {
                        linear: load(adjust.apply(&linear)?)?,
                        restored: None,
                        colour: Colour::Pq,
                        profile: options.profile,
                        headroom: Arc::default(),
                    });
                }
                vips::load(path, loader, options.strict)?
            }
            Source::Buffer(_) => source.open(options.strict)?,
        };
        let image = match image.get_interpretation()? {
            Interpretation::Rgb
            | Interpretation::Srgb
            | Interpretation::Rgb16
            | Interpretation::Scrgb
                if image.get_bands() > 4 =>
            {
                colour::bands(&image, 0, 3)?
            }
            _ => image,
        };
        let encoding = Encoding::of(&image)?;
        let base_within_srgb = encoding.within_srgb();
        let pq = encoding.is_pq();
        let gained = !pq && image.get_typeof("gainmap-data")? != 0;
        let base = gained.then(|| encoding.cicp_primaries()).flatten();
        let linear = Linear::new(&image, encoding)?;
        let restored = if gained {
            Some(load(gain::restore(&image, &linear, base)?)?)
        } else {
            None
        };
        let profile = if base_within_srgb
            && restored
                .as_ref()
                .is_none_or(|hdr| colour::within_srgb(hdr.primaries()))
        {
            Profile::Srgb
        } else {
            options.profile
        };
        Ok(Self {
            linear: load(linear)?,
            restored,
            colour: if pq { Colour::Pq } else { Colour::Sdr(profile) },
            profile,
            headroom: Arc::default(),
        })
    }

    pub fn width(&self) -> u32 {
        self.linear.image().get_width() as u32
    }

    pub fn height(&self) -> u32 {
        self.linear.image().get_height() as u32
    }

    pub fn has_alpha(&self) -> bool {
        self.linear.image().hasalpha()
    }

    fn output(&self, transform: &Transform, hdr: Option<Hdr>) -> Result<Image> {
        let pq = |linear: &Linear| Colour::Pq.encode(&transform.apply(linear)?);
        let image = match (self.colour, &self.restored, hdr) {
            (Colour::Pq, _, Some(Hdr::Native)) => {
                return self.with_intensity_target(pq(&self.linear)?);
            }
            (Colour::Pq, _, Some(Hdr::GainMap)) => {
                // Both the tone map and the gain map read it.
                let hdr = transform
                    .apply(&self.linear)?
                    .map(|image| Ok(image.copy_memory()?))?;
                let sdr =
                    colour::tone_map(&Colour::Pq.encode(&hdr)?, self.profile, self.peak_nits()?)?;
                gain::with_map(sdr, &hdr, self.profile, self.headroom()?)?
            }
            (Colour::Pq, _, None) => {
                colour::tone_map(&pq(&self.linear)?, self.profile, self.peak_nits()?)?
            }
            (Colour::Sdr(_), Some(restored), Some(Hdr::Native)) => {
                return self.with_intensity_target(pq(restored)?);
            }
            (Colour::Sdr(_), Some(restored), Some(Hdr::GainMap)) => {
                // Both the gain map and the base image read it.
                let sdr = self.colour.encode(&transform.apply(&self.linear)?)?;
                gain::with_map(
                    sdr.copy_memory()?,
                    &transform.apply(restored)?,
                    self.profile,
                    self.headroom()?,
                )?
            }
            (Colour::Sdr(_), _, _) => self.colour.encode(&transform.apply(&self.linear)?)?,
        };
        Ok(image.colourspace(Interpretation::Srgb)?)
    }

    fn with_intensity_target(&self, mut pq: Image) -> Result<Image> {
        // jxlsave writes stonits as the intensity target.
        pq.set_double("stonits", f64::from(self.peak_nits()?))?;
        Ok(pq)
    }

    fn peak_nits(&self) -> Result<f32> {
        // jxl-rs reads a PQ target of 255 or less as SDR's default.
        Ok((self.headroom()? * colour::REFERENCE_WHITE_NITS).max(256.0) as f32)
    }

    fn headroom(&self) -> Result<f64> {
        let hdr = self.restored.as_ref().unwrap_or(&self.linear);
        self.headroom.get_or_init(|| gain::headroom(hdr)).clone()
    }

    pub fn save(&self, transform: &Transform, encode: Encode, path: &str) -> Result<()> {
        encode.save(&self.output(transform, encode.hdr())?, path)
    }

    pub fn rgba(&self, transform: &Transform) -> Result<(Vec<u8>, u32, u32)> {
        let mut image = self.output(transform, None)?;
        if !image.hasalpha() {
            image = image.bandjoin_const(&[255.0])?;
        }
        let (width, height) = (image.get_width() as u32, image.get_height() as u32);
        Ok((vips::read(&image)?, width, height))
    }
}
