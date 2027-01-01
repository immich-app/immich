#![cfg(feature = "server")]

use std::path::PathBuf;

use native_core::colour::Profile;
use native_core::image::{Bitmap, Crop, Decode, Fit, Step, Transform};
use native_core::io::{Effort, Encode, Format, Source};
use native_core::vips;
use rs_vips::VipsImage as Image;
use rs_vips::enums::{
    Angle, Direction, Intent, OperationMath, OperationMath2, OperationRelational, PCS,
};
use rs_vips::voption::{Setter, VOption};

const SDR: [(&str, &str); 11] = [
    ("albums/nature/el_torcal_rocks.jpg", "srgb"),
    ("albums/nature/silver_fir.jpg", "srgb"),
    ("metadata/gps-position/thompson-springs.jpg", "p3"),
    ("metadata/faces/portrait-orientation-6.jpg", "srgb"),
    ("formats/png/density_plot.png", "srgb"),
    ("formats/webp/denali.webp", "srgb"),
    ("formats/heic/IMG_2682.heic", "p3"),
    ("formats/avif/8bit-sRGB.avif", "srgb"),
    ("formats/jxl/8bit-sRGB.jxl", "srgb"),
    ("formats/jxl/16bit-HDR-P3-nclx.jxl", "p3"),
    ("formats/motionphoto/pixel-8a.jpg", "p3"),
];

const P3: [f64; 9] = [
    0.4865709, 0.2656677, 0.1982173, 0.2289746, 0.6917385, 0.0792869, 0.0, 0.0451134, 1.0439444,
];
const BT2020: [f64; 9] = [
    0.6369580, 0.1446169, 0.1688810, 0.2627002, 0.6779981, 0.0593017, 0.0, 0.0280727, 1.0609851,
];
const BT709: [f64; 9] = [
    0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.0721750, 0.0193339, 0.1191920,
    0.9503041,
];
// Reference white in nits, which scRGB puts at 1.
const WHITE: f64 = 203.0;

fn asset(name: &str) -> String {
    vips::init().unwrap();
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../e2e/test-assets")
        .join(name);
    assert!(
        path.exists(),
        "{} is missing: check out the e2e/test-assets submodule",
        path.display()
    );
    path.to_str().unwrap().to_owned()
}

fn tempdir(name: &str) -> String {
    let directory = std::env::temp_dir().join(format!("native-core-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&directory).unwrap();
    directory.to_str().unwrap().to_owned()
}

fn options(profile: Profile) -> Decode {
    Decode {
        profile,
        strict: true,
        orientation: None,
        size: Some(512),
    }
}

fn decode(path: &str, profile: Profile) -> Bitmap {
    Bitmap::decode(Source::File(path), &options(profile)).unwrap()
}

fn encode(format: Format) -> Encode {
    Encode {
        format,
        quality: 95,
        progressive: false,
        effort: Effort::Low,
        decoding_tier: 0,
    }
}

/// The right half, turned and mirrored, as an edit in Immich leaves it.
fn edit(bitmap: &Bitmap) -> Transform {
    let (width, height) = (bitmap.width(), bitmap.height());
    Transform {
        crop: Some(Crop {
            left: width / 2,
            top: 0,
            width: width - width / 2,
            height,
        }),
        steps: vec![Step::Rotate90, Step::MirrorHorizontal],
        size: Some(512),
        fit: Fit::Inside,
    }
}

fn edited(image: &Image) -> Image {
    let (width, height) = (image.get_width(), image.get_height());
    image
        .extract_area(width / 2, 0, width - width / 2, height)
        .unwrap()
        .rot(Angle::D90)
        .unwrap()
        .flip(Direction::Horizontal)
        .unwrap()
}

fn save(path: &str, profile: Profile, format: Format, out: &str, edits: bool) {
    let bitmap = decode(path, profile);
    let transform = if edits {
        edit(&bitmap)
    } else {
        Transform {
            crop: None,
            steps: vec![],
            size: Some(512),
            fit: Fit::Inside,
        }
    };
    bitmap.save(&transform, encode(format), out).unwrap();
}

fn xyz(image: &Image) -> Image {
    image
        .icc_import_with_opts(
            VOption::new()
                .set("pcs", PCS::Xyz as i32)
                .set("embedded", true)
                .set("input_profile", "srgb")
                .set("intent", Intent::Perceptual as i32),
        )
        .unwrap()
}

// lcms's own conversion into `profile`, which clips the same colours outside its gamut.
fn reference(path: &str, profile: Profile) -> Vec<[f64; 3]> {
    let image = Image::new_from_file(path).unwrap().autorot().unwrap();
    let image = if image.get_bands() == 1 {
        Image::bandjoin(&[image.clone(), image.clone(), image]).unwrap()
    } else {
        image
    };
    let name = match profile {
        Profile::Srgb => "srgb",
        Profile::P3 => "p3",
    };
    let converted = image
        .icc_transform_with_opts(
            name,
            VOption::new()
                .set("embedded", true)
                .set("input_profile", "srgb")
                .set("intent", Intent::Perceptual as i32)
                .set("depth", 16),
        )
        .unwrap();
    grid(&xyz(&converted))
}

fn pq(image: &Image, primaries: &[f64; 9]) -> Image {
    let (m1, m2) = (0.1593017578125, 78.84375);
    let (c1, c2, c3) = (0.8359375, 18.8515625, 18.6875);
    let power = image
        .linear(&[1.0 / 65535.0], &[0.0])
        .unwrap()
        .math2_const(OperationMath2::Pow, &[1.0 / m2])
        .unwrap();
    let rgb = power
        .linear(&[1.0], &[-c1])
        .unwrap()
        .clamp_with_opts(VOption::new().set("min", 0.0).set("max", f64::INFINITY))
        .unwrap()
        .divide(&power.linear(&[-c3], &[c2]).unwrap())
        .unwrap()
        .math2_const(OperationMath2::Pow, &[1.0 / m1])
        .unwrap()
        .linear(&[10000.0], &[0.0])
        .unwrap();
    rgb.recomb(&matrix(primaries)).unwrap()
}

// BT.2100 HLG on its nominal 1000-nit display, in nits of CIE XYZ.
fn hlg(image: &Image, primaries: &[f64; 9]) -> Image {
    let (a, b, c) = (0.17883277, 0.28466892, 0.55991073);
    let signal = image.linear(&[1.0 / 65535.0], &[0.0]).unwrap();
    let low = signal
        .math2_const(OperationMath2::Pow, &[2.0])
        .unwrap()
        .linear(&[1.0 / 3.0], &[0.0])
        .unwrap();
    let high = signal
        .linear(&[1.0 / a], &[-c / a])
        .unwrap()
        .math(OperationMath::Exp)
        .unwrap()
        .linear(&[1.0 / 12.0], &[b / 12.0])
        .unwrap();
    let scene = signal
        .relational_const(OperationRelational::Lesseq, &[0.5])
        .unwrap()
        .ifthenelse(&low, &high)
        .unwrap();
    let luminance = scene
        .recomb(&Image::new_matrix_from_array(3, 1, &primaries[3..6]).unwrap())
        .unwrap()
        .math2_const(OperationMath2::Pow, &[0.2])
        .unwrap();
    scene
        .multiply(&luminance)
        .unwrap()
        .linear(&[1000.0], &[0.0])
        .unwrap()
        .recomb(&matrix(primaries))
        .unwrap()
}

fn matrix(values: &[f64; 9]) -> Image {
    Image::new_matrix_from_array(3, 3, values).unwrap()
}

// CIE XYZ in nits of the HDR that a file's gain map restores.
fn restored(path: &str) -> Image {
    let image = Image::new_from_file(path).unwrap();
    assert_ne!(
        image.get_typeof("gainmap-data").unwrap(),
        0,
        "{path} has no gain map"
    );
    let scrgb = image
        .uhdr2scRGB()
        .unwrap()
        .extract_band_with_opts(0, VOption::new().set("n", 3))
        .unwrap();
    scrgb
        .recomb(&matrix(&BT709))
        .unwrap()
        .linear(&[WHITE], &[0.0])
        .unwrap()
}

// The colours that `profile` holds, as a gain map on its base cannot restore the others.
fn clipped_to(xyz: &Image, profile: Profile) -> Image {
    clipped_in(
        xyz,
        match profile {
            Profile::Srgb => &BT709,
            Profile::P3 => &P3,
        },
    )
}

// What an image in these primaries can hold, which has no light below black.
fn clipped_in(xyz: &Image, primaries: &[f64; 9]) -> Image {
    let primaries = matrix(primaries);
    xyz.recomb(&primaries.matrixinvert().unwrap())
        .unwrap()
        .clamp_with_opts(VOption::new().set("min", 0.0).set("max", f64::INFINITY))
        .unwrap()
        .recomb(&primaries)
        .unwrap()
}

// The reference at the output's size, so that the cells cover the same pixels and resizing
// overshoots the same way before both are clipped.
fn resized_like(reference: &Image, output: &Image) -> Image {
    let width = f64::from(output.get_width()) / f64::from(reference.get_width());
    let height = f64::from(output.get_height()) / f64::from(reference.get_height());
    reference
        .resize_with_opts(width, VOption::new().set("vscale", height))
        .unwrap()
}

// Cell means in linear light, which resizing leaves alone.
fn grid(image: &Image) -> Vec<[f64; 3]> {
    let (width, height) = (image.get_width(), image.get_height());
    (0..64)
        .map(|i| {
            let (x, y) = (i % 8, i / 8);
            let (left, top) = (x * width / 8, y * height / 8);
            let cell = image
                .extract_area(
                    left,
                    top,
                    (x + 1) * width / 8 - left,
                    (y + 1) * height / 8 - top,
                )
                .unwrap();
            let stats = cell.stats().unwrap();
            [1, 2, 3].map(|band| stats.getpoint(4, band).unwrap()[0])
        })
        .collect()
}

fn difference(a: &[[f64; 3]], b: &[[f64; 3]], white: f64) -> f64 {
    let lab = |[x, y, z]: [f64; 3]| {
        let f = |t: f64| {
            if t > 216.0 / 24389.0 {
                t.cbrt()
            } else {
                (24389.0 / 27.0 * t + 16.0) / 116.0
            }
        };
        let [fx, fy, fz] = [x / 0.95047, y, z / 1.08883].map(|t| f(t / white));
        [116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)]
    };
    a.iter()
        .zip(b)
        .map(|(a, b)| {
            let (a, b) = (lab(*a), lab(*b));
            (0..3).map(|i| (a[i] - b[i]).powi(2)).sum::<f64>().sqrt()
        })
        .fold(0.0, f64::max)
}

#[test]
fn keeps_the_colours_of_sdr_images() {
    let directory = tempdir("assets-sdr");
    let out = format!("{directory}/out.jpg");
    for (name, widest) in SDR {
        let path = asset(name);
        for profile in [Profile::Srgb, Profile::P3] {
            save(&path, profile, Format::Jpeg, &out, false);
            let written = Image::new_from_file(&out).unwrap();
            let kept = if profile == Profile::P3 {
                widest
            } else {
                "srgb"
            };
            assert_eq!(
                written.get_blob("icc-profile-data").unwrap(),
                Image::profile_load(kept).unwrap(),
                "{name} as {profile:?}"
            );
            let written = grid(&xyz(&written));
            let error = difference(&written, &reference(&path, profile), 100.0);
            assert!(error < 1.5, "{name} as {profile:?}: ΔE {error:.2}");
        }
    }
    std::fs::remove_dir_all(directory).unwrap();
}

type Light = fn(&Image, &[f64; 9]) -> Image;

const HDR: [(&str, Light, [f64; 9]); 3] = [
    ("formats/avif/10bit-HDR-P3-nclx.avif", pq, P3),
    ("formats/jxl/16bit-HDR-Rec2020-PQ.jxl", pq, BT2020),
    ("formats/heic/10bit-HDR-Rec2020-HLG.hif", hlg, BT2020),
];

#[test]
fn keeps_the_light_of_hdr_images() {
    let directory = tempdir("assets-hdr");
    let out = format!("{directory}/out.jxl");
    for (name, light, primaries) in HDR {
        let path = asset(name);
        let source = Image::new_from_file(&path).unwrap();
        let transfer = source.get_int("cicp-transfer-characteristics").unwrap();
        let source = light(&source, &primaries);
        for edits in [false, true] {
            save(&path, Profile::P3, Format::Jxl, &out, edits);
            let written = Image::new_from_file(&out).unwrap();
            assert_eq!(
                written.get_int("cicp-transfer-characteristics").unwrap(),
                transfer
            );
            assert_eq!(written.get_int("cicp-colour-primaries").unwrap(), 9);
            let written = light(&written, &BT2020);
            let source = if edits {
                edited(&source)
            } else {
                source.clone()
            };
            let source = clipped_in(&resized_like(&source, &written), &BT2020);
            let error = difference(&grid(&written), &grid(&source), WHITE);
            assert!(error < 1.5, "{name}, edited {edits}: ΔE {error:.2}");
        }
    }
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn carries_the_light_of_hdr_images_in_a_gain_map() {
    let directory = tempdir("assets-gain");
    let out = format!("{directory}/out.jpg");
    for (name, light, primaries) in HDR {
        let path = asset(name);
        let source = light(&Image::new_from_file(&path).unwrap(), &primaries);
        for (profile, edits) in [Profile::Srgb, Profile::P3]
            .into_iter()
            .flat_map(|p| [(p, false), (p, true)])
        {
            save(&path, profile, Format::Jpeg, &out, edits);
            let written = restored(&out);
            let source = if edits {
                edited(&source)
            } else {
                source.clone()
            };
            let source = clipped_to(&resized_like(&source, &written), profile);
            let error = difference(&grid(&written), &grid(&source), WHITE);
            assert!(
                error < 1.5,
                "{name} as {profile:?}, edited {edits}: ΔE {error:.2}"
            );
        }
    }
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn keeps_the_light_of_ultra_hdr_images() {
    let directory = tempdir("assets-ultra-hdr");
    let out = format!("{directory}/out.jpg");
    for name in [
        "formats/motionphoto/pixel-6-pro.jpg",
        "formats/motionphoto/pixel-8a.jpg",
        "formats/jpg/8bit-HDR-P3-gainmap.jpg",
        "formats/jpg/8bit-HDR-P3-gainmap-iso.jpg",
    ] {
        let path = asset(name);
        let source = edited(&restored(&path));
        for profile in [Profile::Srgb, Profile::P3] {
            save(&path, profile, Format::Jpeg, &out, true);
            let written = restored(&out);
            let source = clipped_to(&resized_like(&source, &written), profile);
            let error = difference(&grid(&written), &grid(&source), WHITE);
            assert!(error < 1.5, "{name} as {profile:?}: ΔE {error:.2}");
        }
    }
    std::fs::remove_dir_all(directory).unwrap();
}

const RAW: [&str; 3] = [
    "formats/raw/Canon/EOS_30D.CR2",
    "formats/raw/Nikon/D700/philadelphia.nef",
    "formats/raw/Ricoh/GR3/Ricoh_GR3-450.DNG",
];

#[test]
fn develops_camera_raw_as_hdr() {
    let directory = tempdir("assets-raw");
    let out = format!("{directory}/out.jxl");
    let whole = Transform {
        crop: None,
        steps: vec![],
        size: None,
        fit: Fit::Inside,
    };
    for name in RAW {
        let path = asset(name);
        let developed = decode(&path, Profile::P3);
        developed.save(&whole, encode(Format::Jxl), &out).unwrap();
        let written = Image::new_from_file(&out).unwrap();
        assert_eq!(
            written.get_int("cicp-transfer-characteristics").unwrap(),
            16
        );
        let peak = pq(&written, &BT2020)
            .extract_band(1)
            .unwrap()
            .max()
            .unwrap();
        assert!(peak > 1.5 * WHITE, "{name}: {peak:.0} nits");
    }
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn keeps_camera_raw_upright_at_any_size() {
    let path = asset(RAW[0]);
    for size in [Some(512), None] {
        let options = Decode {
            size,
            ..options(Profile::P3)
        };
        let bitmap = Bitmap::decode(Source::File(&path), &options).unwrap();
        assert!(bitmap.height() > bitmap.width(), "{size:?}");
    }
}
