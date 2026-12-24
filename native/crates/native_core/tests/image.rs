#![cfg(feature = "server")]

use jxl::api::{Event, JxlDecoder, JxlDecoderOptions};
use moxcms::{display_p3_colorants, srgb_colorants};
use native_core::colour::{Colour, Encoding, Linear, Profile};
use native_core::image::{Bitmap, Crop, Decode, Fit, Step, Transform};
use native_core::io::{Effort, Encode, Format, Source};
use native_core::vips;
use rs_vips::VipsImage as Image;
use rs_vips::enums::{BandFormat, Interpretation};
use rs_vips::voption::{Setter, VOption, call};

const RED: [u8; 3] = [255, 0, 0];
const GREEN: [u8; 3] = [0, 255, 0];
const BLUE: [u8; 3] = [0, 0, 255];
const YELLOW: [u8; 3] = [255, 255, 0];

fn quadrants(width: usize, height: usize, alpha: Option<u8>) -> Vec<u8> {
    vips::init().unwrap();
    let bands = if alpha.is_some() { 4 } else { 3 };
    let mut pixels = Vec::with_capacity(width * height * bands);
    for y in 0..height {
        for x in 0..width {
            pixels.extend(match (x < width / 2, y < height / 2) {
                (true, true) => RED,
                (false, true) => GREEN,
                (true, false) => BLUE,
                (false, false) => YELLOW,
            });
            pixels.extend(alpha);
        }
    }
    Image::new_from_memory_copy(
        &pixels,
        width as i32,
        height as i32,
        bands as i32,
        BandFormat::Uchar,
    )
    .unwrap()
    .write_to_buffer(".png")
    .unwrap()
}

fn options(profile: Profile) -> Decode {
    Decode {
        profile,
        strict: true,
        orientation: None,
        size: None,
    }
}

fn transform() -> Transform {
    Transform {
        crop: None,
        steps: vec![],
        size: None,
        fit: Fit::Outside,
    }
}

fn srgb(png: &[u8]) -> Bitmap {
    Bitmap::decode(Source::Buffer(png), &options(Profile::Srgb)).unwrap()
}

fn corners(bitmap: &Bitmap, transform: &Transform) -> ([[u8; 3]; 4], u32, u32) {
    let (pixels, width, height) = bitmap.rgba(transform).unwrap();
    let at = |x: u32, y: u32| {
        let i = ((y * width + x) * 4) as usize;
        [pixels[i], pixels[i + 1], pixels[i + 2]]
    };
    let (right, bottom) = (width - 2, height - 2);
    (
        [at(1, 1), at(right, 1), at(1, bottom), at(right, bottom)],
        width,
        height,
    )
}

#[test]
fn applies_steps_in_order() {
    let bitmap = srgb(&quadrants(100, 60, None));
    let steps = |steps: &[Step]| Transform {
        steps: steps.to_vec(),
        ..transform()
    };
    assert_eq!(corners(&bitmap, &transform()).0, [RED, GREEN, BLUE, YELLOW]);
    let (colours, width, height) =
        corners(&bitmap, &steps(&[Step::Rotate90, Step::MirrorHorizontal]));
    assert_eq!(
        (colours, width, height),
        ([RED, BLUE, GREEN, YELLOW], 60, 100)
    );
    let (colours, ..) = corners(
        &bitmap,
        &steps(&[
            Step::MirrorVertical,
            Step::MirrorHorizontal,
            Step::Rotate270,
        ]),
    );
    assert_eq!(colours, [BLUE, RED, YELLOW, GREEN]);
}

#[test]
fn crops_before_steps() {
    let bitmap = srgb(&quadrants(100, 100, None));
    let transform = Transform {
        crop: Some(Crop {
            left: 0,
            top: 0,
            width: 50,
            height: 100,
        }),
        steps: vec![Step::Rotate90, Step::MirrorHorizontal],
        ..transform()
    };
    let (colours, width, height) = corners(&bitmap, &transform);
    assert_eq!((width, height), (100, 50));
    assert_eq!(colours[..2], [RED, BLUE]);
}

#[test]
fn applies_the_orientation_it_is_given() {
    let png = quadrants(100, 60, None);
    let expected = [
        (1, [RED, GREEN, BLUE, YELLOW]),
        (2, [GREEN, RED, YELLOW, BLUE]),
        (3, [YELLOW, BLUE, GREEN, RED]),
        (4, [BLUE, YELLOW, RED, GREEN]),
        (5, [RED, BLUE, GREEN, YELLOW]),
        (6, [BLUE, RED, YELLOW, GREEN]),
        (7, [YELLOW, GREEN, BLUE, RED]),
        (8, [GREEN, YELLOW, RED, BLUE]),
    ];
    for (orientation, colours) in expected {
        let options = Decode {
            orientation: Some(orientation),
            ..options(Profile::Srgb)
        };
        let bitmap = Bitmap::decode(Source::Buffer(&png), &options).unwrap();
        assert_eq!(bitmap.width(), if orientation >= 5 { 60 } else { 100 });
        assert_eq!(corners(&bitmap, &transform()).0, colours, "{orientation}");
    }
}

#[test]
fn sizes_by_the_fit() {
    let png = quadrants(400, 200, Some(128));
    let bitmap = srgb(&png);
    let sized = |size, fit| {
        let (_, width, height) = corners(
            &bitmap,
            &Transform {
                size: Some(size),
                fit,
                ..transform()
            },
        );
        (width, height)
    };
    assert_eq!(sized(100, Fit::Outside), (200, 100));
    assert_eq!(sized(100, Fit::Inside), (100, 50));
    assert_eq!(sized(1000, Fit::Outside), (400, 200));

    let options = Decode {
        size: Some(100),
        ..options(Profile::Srgb)
    };
    let decoded = Bitmap::decode(Source::Buffer(&png), &options).unwrap();
    assert_eq!((decoded.width(), decoded.height()), (200, 100));

    assert!(decoded.has_alpha());
    let (pixels, ..) = decoded.rgba(&transform()).unwrap();
    assert_eq!(pixels[..3], RED);
    assert!(pixels[3].abs_diff(128) <= 1);
}

#[test]
fn clips_once_when_resizing_twice() {
    vips::init().unwrap();
    // Resizing rings below black beside a thin line, and only the output may clip it.
    let (width, height) = (240, 160);
    let line: Vec<u8> = (0..width * height)
        .flat_map(|i| {
            if i % width == width / 2 {
                [255; 3]
            } else {
                [0; 3]
            }
        })
        .collect();
    let png = Image::new_from_memory_copy(&line, width, height, 3, BandFormat::Uchar)
        .unwrap()
        .write_to_buffer(".png")
        .unwrap();
    let options = Decode {
        size: Some(120),
        ..options(Profile::Srgb)
    };
    let fit = Transform {
        size: Some(100),
        fit: Fit::Inside,
        ..transform()
    };
    let (pixels, ..) = Bitmap::decode(Source::Buffer(&png), &options)
        .unwrap()
        .rgba(&fit)
        .unwrap();

    let linear = Image::new_from_buffer(&png, "")
        .unwrap()
        .colourspace(Interpretation::Scrgb)
        .unwrap()
        .resize(0.75)
        .unwrap();
    let expected = linear
        .resize(100.0 / f64::from(linear.get_width()))
        .unwrap()
        .colourspace(Interpretation::Srgb)
        .unwrap()
        .write_to_memory();
    let worst = pixels
        .chunks(4)
        .zip(expected.chunks(3))
        .flat_map(|(actual, expected)| actual.iter().zip(expected))
        .map(|(actual, expected)| actual.abs_diff(*expected))
        .max();
    assert!(worst <= Some(1), "{worst:?}");
}

fn encode(format: Format) -> Encode {
    Encode {
        format,
        quality: 80,
        progressive: false,
        effort: Effort::Low,
        decoding_tier: 0,
    }
}

#[test]
fn writes_each_format_with_its_profile_alone() {
    let bitmap = srgb(&quadrants(400, 200, None));
    let directory = tempdir("sdr");
    let transform = Transform {
        size: Some(100),
        ..transform()
    };
    for (extension, format) in [
        ("jpg", Format::Jpeg),
        ("webp", Format::Webp),
        ("jxl", Format::Jxl),
    ] {
        let path = format!("{directory}/out.{extension}");
        bitmap.save(&transform, encode(format), &path).unwrap();
        let written = Source::File(&path).open(true).unwrap();
        assert_eq!((written.get_width(), written.get_height()), (200, 100));
        assert_ne!(
            written.get_typeof("icc-profile-data").unwrap(),
            0,
            "{extension}"
        );
        assert_eq!(written.get_typeof("exif-data").unwrap(), 0, "{extension}");
    }
    std::fs::remove_dir_all(directory).unwrap();
}

fn tempdir(name: &str) -> String {
    let directory = std::env::temp_dir().join(format!("native-core-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&directory).unwrap();
    directory.to_str().unwrap().to_owned()
}

#[test]
fn keeps_hdr_for_the_formats_that_carry_it() {
    let pq = include_bytes!("../../codecs/tests/fixtures/pq.avif");
    let bitmap = Bitmap::decode(Source::Buffer(pq), &options(Profile::Srgb)).unwrap();
    let directory = tempdir("hdr");

    let jxl = format!("{directory}/out.jxl");
    bitmap
        .save(&transform(), encode(Format::Jxl), &jxl)
        .unwrap();
    let written = |path: &str| Source::File(path).open(true).unwrap();
    assert!(Encoding::of(&written(&jxl)).unwrap().is_pq());

    let webp = format!("{directory}/out.webp");
    bitmap
        .save(&transform(), encode(Format::Webp), &webp)
        .unwrap();
    let written = written(&webp);
    assert!(!Encoding::of(&written).unwrap().is_pq());
    assert_ne!(written.get_typeof("icc-profile-data").unwrap(), 0);

    std::fs::remove_dir_all(directory).unwrap();
}

const BRIGHT: [f32; 3] = [4.0, 2.0, 1.0];
const DIM: [f32; 3] = [0.05, 0.05, 0.05];

/// With XMP, which a gain map must not inherit.
fn pq_image(width: i32, height: i32, colour: impl Fn(i32, i32) -> [f32; 3]) -> Image {
    vips::init().unwrap();
    let samples: Vec<u8> = (0..width * height)
        .flat_map(|i| colour(i % width, i / width))
        .flat_map(f32::to_ne_bytes)
        .collect();
    let linear =
        Image::new_from_memory_copy(&samples, width, height, 3, BandFormat::Float).unwrap();
    let mut pq = Colour::Pq.encode(&Linear::scrgb(linear)).unwrap();
    pq.set_blob_copy("xmp-data", b"<x:xmpmeta/>").unwrap();
    pq
}

fn halves(left: [f32; 3], right: [f32; 3]) -> Image {
    pq_image(128, 64, |x, _| if x < 64 { left } else { right })
}

fn bitmap_of(image: &Image, profile: Profile) -> Bitmap {
    let png = image.write_to_buffer(".png").unwrap();
    Bitmap::decode(Source::Buffer(&png), &options(profile)).unwrap()
}

fn halves_bitmap(left: [f32; 3], right: [f32; 3], profile: Profile) -> Bitmap {
    bitmap_of(&halves(left, right), profile)
}

fn bright_where(width: i32, height: i32, bright: impl Fn(i32, i32) -> bool) -> Bitmap {
    let image = pq_image(
        width,
        height,
        |x, y| if bright(x, y) { BRIGHT } else { DIM },
    );
    bitmap_of(&image, Profile::Srgb)
}

fn saved_jpeg(bitmap: &Bitmap, size: Option<u32>, path: &str) -> Image {
    let transform = Transform {
        size,
        ..transform()
    };
    bitmap.save(&transform, encode(Format::Jpeg), path).unwrap();
    Source::File(path).open(true).unwrap()
}

fn hdr_of_halves(path: &str) -> [[f64; 3]; 2] {
    let image = Source::File(path).open(true).unwrap();
    let mut hdr = Image::from(std::ptr::null_mut());
    let options = VOption::new().set("in", &image).set("out", &mut hdr);
    let gained = image.get_typeof("gainmap-data").unwrap() != 0;
    let operation = if gained { "UHDR2scRGB" } else { "CICP2scRGB" };
    assert_eq!(call(operation, options).unwrap(), 0);
    let (width, middle) = (hdr.get_width(), hdr.get_height() / 2);
    [width / 4, width * 3 / 4].map(|x| hdr.getpoint(x, middle).unwrap().try_into().unwrap())
}

fn assert_close(actual: [[f64; 3]; 2], expected: [[f64; 3]; 2]) {
    let near = actual
        .as_flattened()
        .iter()
        .zip(expected.as_flattened())
        .all(|(actual, expected)| (actual - expected).abs() < 0.04 * expected.abs() + 0.005);
    assert!(near, "{actual:?} {expected:?}");
}

fn scrgb(colours: [[f32; 3]; 2]) -> [[f64; 3]; 2] {
    colours.map(|colour| colour.map(f64::from))
}

#[test]
fn jpeg_carries_hdr_as_a_gain_map() {
    let directory = tempdir("gain");
    let path = format!("{directory}/out.jpg");
    let written = saved_jpeg(&halves_bitmap(BRIGHT, DIM, Profile::Srgb), None, &path);
    assert_close(hdr_of_halves(&path), scrgb([BRIGHT, DIM]));
    let luminance = f64::from(0.2126 * BRIGHT[0] + 0.7152 * BRIGHT[1] + 0.0722 * BRIGHT[2]);
    let capacity = written.get_double("gainmap-hdr-capacity-max").unwrap();
    assert!((capacity / luminance - 1.0).abs() < 0.05, "{capacity}");
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn jpeg_xl_declares_the_peak_of_its_image() {
    let bitmap = halves_bitmap(BRIGHT, DIM, Profile::Srgb);
    let directory = tempdir("declared");
    let capacity = saved_jpeg(&bitmap, None, &format!("{directory}/out.jpg"))
        .get_double("gainmap-hdr-capacity-max")
        .unwrap();
    let path = format!("{directory}/out.jxl");
    bitmap
        .save(&transform(), encode(Format::Jxl), &path)
        .unwrap();
    let data = std::fs::read(&path).unwrap();
    let mut decoder = JxlDecoder::new(JxlDecoderOptions::default());
    let event = decoder.process(&mut data.as_slice(), None, None).unwrap();
    assert!(matches!(event, Event::BasicInfo));
    let target = f64::from(decoder.basic_info().unwrap().tone_mapping.intensity_target);
    assert!(
        (target / (capacity * 203.0) - 1.0).abs() < 0.002,
        "{target} {capacity}"
    );
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn sdr_maps_down_from_the_peak_of_its_image() {
    let level = |right| {
        let (pixels, ..) = halves_bitmap([2.0; 3], right, Profile::Srgb)
            .rgba(&transform())
            .unwrap();
        pixels[(32 * 128 + 32) * 4 + 1]
    };
    assert!(
        level(DIM) > level([20.0; 3]),
        "{} {}",
        level(DIM),
        level([20.0; 3])
    );
}

#[test]
fn a_flat_image_gets_the_coarsest_map() {
    let directory = tempdir("flat");
    let path = format!("{directory}/out.jpg");
    // Nothing above reference white, and nothing at all.
    for (left, right) in [([1.0; 3], DIM), ([0.0; 3], [0.0; 3])] {
        let written = saved_jpeg(&halves_bitmap(left, right, Profile::Srgb), None, &path);
        assert_close(hdr_of_halves(&path), scrgb([left, right]));
        let [max, min] = ["max", "min"].map(|end| {
            written
                .get_array_double(format!("gainmap-{end}-content-boost"))
                .unwrap()[0]
        });
        assert!(max / min > 3.5, "{max} {min}");
    }
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn the_base_is_the_plain_sdr_image() {
    let bitmap = halves_bitmap(BRIGHT, DIM, Profile::Srgb);
    let directory = tempdir("base");
    let written = saved_jpeg(&bitmap, None, &format!("{directory}/out.jpg"));
    let (plain, ..) = bitmap.rgba(&transform()).unwrap();
    for x in [32, 96] {
        let base = written.getpoint(x, 32).unwrap();
        let plain = &plain[(32 * 128 + x as usize) * 4..][..3];
        assert!(
            base.iter()
                .zip(plain)
                .all(|(base, plain)| (base - f64::from(*plain)).abs() <= 2.0),
            "{base:?} {plain:?}"
        );
    }
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn a_gain_map_carries_no_metadata() {
    let png = halves(BRIGHT, DIM).write_to_buffer(".png").unwrap();
    let source = Source::Buffer(&png).open(true).unwrap();
    assert_ne!(source.get_typeof("xmp-data").unwrap(), 0);
    let bitmap = Bitmap::decode(Source::Buffer(&png), &options(Profile::Srgb)).unwrap();
    let directory = tempdir("metadata");
    let map = saved_jpeg(&bitmap, None, &format!("{directory}/out.jpg"))
        .get_gainmap()
        .unwrap();
    assert_eq!(map.get_typeof("xmp-data").unwrap(), 0);
    assert_eq!(map.get_typeof("icc-profile-data").unwrap(), 0);
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn outputs_share_the_peak_of_their_image() {
    // Highlights too small for the smaller output to keep.
    let bitmap = bright_where(256, 128, |x, y| x % 8 == 0 && y % 8 == 0);
    let directory = tempdir("shared");
    let path = format!("{directory}/out.jpg");
    let capacity = |size| {
        saved_jpeg(&bitmap, Some(size), &path)
            .get_double("gainmap-hdr-capacity-max")
            .unwrap()
    };
    let whole = capacity(128);
    assert!(whole > 2.0, "{whole}");
    assert_eq!(whole, capacity(16));
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn a_gain_map_covers_every_gain() {
    let directory = tempdir("every");
    let path = format!("{directory}/out.jpg");
    let boosts = |bright: (i32, i32)| {
        let written = saved_jpeg(
            &bright_where(1024, 512, |x, y| (x, y) == bright),
            None,
            &path,
        );
        ["max", "min"].map(|end| {
            written
                .get_array_double(format!("gainmap-{end}-content-boost"))
                .unwrap()[0]
        })
    };
    // A bright pixel off the grid of every second pixel, and one on it.
    let [max, min] = boosts((513, 257));
    assert!(max / min > 3.6, "{max} {min}");
    assert_eq!([max, min], boosts((512, 256)));
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn a_gain_map_follows_its_image() {
    let directory = tempdir("follows");
    let path = format!("{directory}/out.jpg");
    halves_bitmap(BRIGHT, DIM, Profile::Srgb)
        .save(&transform(), encode(Format::Jpeg), &path)
        .unwrap();

    let on_its_side = Decode {
        orientation: Some(6),
        ..options(Profile::Srgb)
    };
    let source = Bitmap::decode(Source::File(&path), &on_its_side).unwrap();
    let turn = Transform {
        steps: vec![Step::Rotate90],
        ..transform()
    };
    let turned = format!("{directory}/turned.jpg");
    source.save(&turn, encode(Format::Jpeg), &turned).unwrap();
    assert_close(hdr_of_halves(&turned), scrgb([DIM, BRIGHT]));

    // The crop leaves a strip of the bright half along the top, out of the way of the middle.
    let dim = Transform {
        crop: Some(Crop {
            left: 0,
            top: 48,
            width: 64,
            height: 80,
        }),
        ..turn.clone()
    };
    let cropped = format!("{directory}/cropped.jpg");
    source.save(&dim, encode(Format::Jpeg), &cropped).unwrap();
    assert_close(hdr_of_halves(&cropped), scrgb([DIM, DIM]));

    // JPEG XL gets the restored HDR as PQ.
    let jxl = format!("{directory}/out.jxl");
    source.save(&turn, encode(Format::Jxl), &jxl).unwrap();
    assert_close(hdr_of_halves(&jxl), scrgb([DIM, BRIGHT]));

    // As phones write them: one channel, smaller than the image.
    let phone = format!("{directory}/phone.jpg");
    halves(BRIGHT, DIM).uhdrsave(&phone).unwrap();
    let map = Source::File(&phone)
        .open(true)
        .unwrap()
        .get_gainmap()
        .unwrap();
    assert_eq!((map.get_width(), map.get_bands()), (64, 1));
    let source = Bitmap::decode(Source::File(&phone), &options(Profile::P3)).unwrap();
    let [_, dim] = hdr_of_halves(&phone);
    let right = Some(Crop {
        left: 64,
        top: 0,
        width: 64,
        height: 64,
    });
    for (crop, size, expected) in [
        (None, None, hdr_of_halves(&phone)),
        (None, Some(16), hdr_of_halves(&phone)),
        (right, None, [dim, dim]),
    ] {
        let fit = Transform {
            crop,
            size,
            ..transform()
        };
        for format in [Format::Jpeg, Format::Jxl] {
            let out = format!("{directory}/out");
            source.save(&fit, encode(format), &out).unwrap();
            assert_close(hdr_of_halves(&out), expected);
            let written = Source::File(&out).open(true).unwrap();
            if let Some(map) = written.get_gainmap() {
                assert_eq!((map.get_width(), map.get_bands()), (written.get_width(), 3));
            }
        }
    }

    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn a_gain_map_follows_the_orientation_of_its_file() {
    vips::init().unwrap();
    // EXIF that says the image lies on its side.
    let mut side = Image::black(8, 8).unwrap();
    side.set_int("orientation", 6).unwrap();
    let side = side.jpegsave_buffer().unwrap();
    let exif = Source::Buffer(&side)
        .open(true)
        .unwrap()
        .get_blob("exif-data")
        .unwrap();
    let directory = tempdir("oriented");
    let path = format!("{directory}/phone.jpg");
    let mut image = halves(BRIGHT, DIM);
    image.set_blob_copy("exif-data", &exif).unwrap();
    image.uhdrsave(&path).unwrap();
    let source = Bitmap::decode(Source::File(&path), &options(Profile::P3)).unwrap();
    let [bright, dim] = hdr_of_halves(&path);
    let turn = Transform {
        steps: vec![Step::Rotate90],
        ..transform()
    };
    for format in [Format::Jpeg, Format::Jxl] {
        let out = format!("{directory}/out");
        source.save(&turn, encode(format), &out).unwrap();
        assert_close(hdr_of_halves(&out), [dim, bright]);
    }
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn a_gain_map_is_made_anew_in_either_primaries() {
    let directory = tempdir("anew");
    let path = format!("{directory}/out.jpg");
    halves_bitmap(BRIGHT, DIM, Profile::P3)
        .save(&transform(), encode(Format::Jpeg), &path)
        .unwrap();
    for profile in [Profile::P3, Profile::Srgb] {
        let source = Bitmap::decode(Source::File(&path), &options(profile)).unwrap();
        for format in [Format::Jpeg, Format::Jxl] {
            let anew = format!("{directory}/anew");
            source.save(&transform(), encode(format), &anew).unwrap();
            assert_close(hdr_of_halves(&anew), scrgb([BRIGHT, DIM]));
            // The new map is not written with the old one as a gain map of its own.
            let nested = std::fs::read(&anew).unwrap();
            let nested = nested.windows(4).filter(|bytes| bytes == b"MPF\0").count() > 1;
            assert!(!nested);
        }
    }

    std::fs::remove_dir_all(directory).unwrap();
}

const OFFSET: f64 = 1.0 / 64.0;

fn wide_gain_map(path: &str) {
    vips::init().unwrap();
    let to_p3 = display_p3_colorants().inverse().mat_mul(srgb_colorants());
    let base = [[0u8, 255, 0], [255; 3]];
    let hdr = [[0.0, 2.0, 0.0], [1.5; 3]];
    let gains = [0, 1].map(|half| {
        let sdr = base[half].map(|code| f64::from(code) / 255.0);
        std::array::from_fn::<f64, 3, _>(|c| {
            let sdr: f64 = (0..3).map(|i| to_p3.v[c][i] * sdr[i]).sum();
            (hdr[half][c] + OFFSET) / (sdr + OFFSET)
        })
    });
    let (low, high) = gains
        .as_flattened()
        .iter()
        .fold((f64::MAX, f64::MIN), |(low, high), &gain| {
            (low.min(gain), high.max(gain))
        });
    let codes = gains.map(|gain| {
        gain.map(|gain| ((gain / low).log2() / (high / low).log2() * 255.0).round() as u8)
    });
    let image = |halves: [[u8; 3]; 2], profile: &str| {
        let pixels: Vec<u8> = (0..64 * 32)
            .flat_map(|i| halves[usize::from(i % 64 >= 32)])
            .collect();
        let mut image = Image::new_from_memory_copy(&pixels, 64, 32, 3, BandFormat::Uchar)
            .unwrap()
            .copy_with_opts(VOption::new().set("interpretation", Interpretation::Srgb as i32))
            .unwrap();
        image
            .set_blob_copy("icc-profile-data", &Image::profile_load(profile).unwrap())
            .unwrap();
        image
    };
    let mut source = image(base, "srgb");
    for (field, value) in [
        ("max-content-boost", high),
        ("min-content-boost", low),
        ("gamma", 1.0),
        ("offset-sdr", OFFSET),
        ("offset-hdr", OFFSET),
    ] {
        source
            .set_array_double(format!("gainmap-{field}"), &[value; 3])
            .unwrap();
    }
    source.set_double("gainmap-hdr-capacity-min", 1.0).unwrap();
    source.set_double("gainmap-hdr-capacity-max", high).unwrap();
    source.set_int("gainmap-use-base-cg", 0).unwrap();
    source.set_image("gainmap", &image(codes, "p3")).unwrap();
    encode(Format::Jpeg).save(&source, path).unwrap();
}

#[test]
fn keeps_a_gain_map_wider_than_its_base() {
    let directory = tempdir("wide");
    let (source, output) = (
        format!("{directory}/source.jpg"),
        format!("{directory}/out.jpg"),
    );
    wide_gain_map(&source);
    let bitmap = Bitmap::decode(Source::File(&source), &options(Profile::P3)).unwrap();
    saved_jpeg(&bitmap, None, &output);
    let to_srgb = srgb_colorants().inverse().mat_mul(display_p3_colorants());
    let green = to_srgb.v.map(|row| row[1] * 2.0);
    assert_close(hdr_of_halves(&output), [green, [1.5; 3]]);
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn reads_dimensions_without_decoding() {
    let size = Source::Buffer(&quadrants(40, 20, None))
        .dimensions()
        .unwrap();
    assert_eq!((size.width, size.height), (40, 20));
    assert!(Source::Buffer(b"not an image").dimensions().is_err());
}

#[test]
fn decodes_a_jpeg_with_dng_extension() {
    let directory = tempdir("extension");
    let path = format!("{directory}/photo.dng");
    srgb(&quadrants(40, 20, None))
        .save(&transform(), encode(Format::Jpeg), &path)
        .unwrap();
    let bitmap = Bitmap::decode(Source::File(&path), &options(Profile::Srgb)).unwrap();
    assert_eq!((bitmap.width(), bitmap.height()), (40, 20));
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn fails_to_open_a_missing_file() {
    assert!(Source::File("/nonexistent.jpg").open(true).is_err());
}

#[test]
fn drops_extra_rgb_channels() {
    vips::init().unwrap();
    for bands in [5i32, 6] {
        let mut pixels = vec![0u16; bands as usize * 16];
        for pixel in pixels.chunks_exact_mut(bands as usize) {
            pixel[0] = 65535;
        }
        let bytes: Vec<u8> = pixels.iter().flat_map(|sample| sample.to_ne_bytes()).collect();
        let mut image =
            Image::new_from_memory_copy(&bytes, 4, 4, bands, BandFormat::Ushort).unwrap();
        image
            .set_int("interpretation", Interpretation::Rgb16 as i32)
            .unwrap();
        let tiff = image.write_to_buffer(".tif").unwrap();
        let loaded = Image::new_from_buffer(&tiff, "").unwrap();
        assert_eq!(loaded.get_bands(), bands);
        let bitmap = srgb(&tiff);
        let (pixels, width, height) = bitmap.rgba(&transform()).unwrap();
        assert_eq!((width, height), (4, 4));
        assert_eq!(pixels[..4], [255, 0, 0, 255], "{bands}");
    }
}
