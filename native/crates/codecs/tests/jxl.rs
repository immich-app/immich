#![cfg(feature = "jxl")]

use std::sync::atomic::AtomicBool;

use codecs::Options;
use codecs::color::{CicpColorPrimaries, CicpProfile, Target, TransferCharacteristics};
use codecs::image::{Image, Pixels, Samples};
use codecs::jxl::Jxl;

fn decode(data: &[u8], color_space: Target) -> Option<Image> {
    let options = Options {
        color_space,
        target_size: None,
        max_pixel_size: 16384,
    };
    codecs::decode(data, &options, &AtomicBool::new(false))
}

fn decode_srgb(data: &[u8]) -> Option<Pixels<u8>> {
    let Image {
        cicp:
            CicpProfile {
                color_primaries: CicpColorPrimaries::Bt709,
                transfer_characteristics: TransferCharacteristics::Srgb,
                ..
            },
        samples: Samples::U8(rgba),
    } = decode(data, Target::Srgb)?
    else {
        panic!("not decoded to sRGB");
    };
    Some(rgba)
}

#[test]
fn decodes_to_premultiplied_srgb() {
    let cases: [(&str, &[u8], [u8; 8]); 5] = [
        (
            "sRGB with alpha",
            include_bytes!("fixtures/srgb_alpha.jxl"),
            [128, 0, 0, 128, 0, 0, 255, 255],
        ),
        (
            "Display P3",
            include_bytes!("fixtures/p3.jxl"),
            [255, 0, 0, 255, 255, 255, 255, 255],
        ),
        (
            "grayscale",
            include_bytes!("fixtures/gray.jxl"),
            [0, 0, 0, 255, 128, 128, 128, 255],
        ),
        (
            "grayscale with ICC profile",
            include_bytes!("fixtures/gray_icc.jxl"),
            [81, 81, 81, 255, 203, 203, 203, 255],
        ),
        (
            "animation",
            include_bytes!("fixtures/animated.jxl"),
            [255, 0, 0, 255, 255, 0, 0, 255],
        ),
    ];
    for (name, data, expected) in cases {
        let rgba = decode_srgb(data).expect(name);
        assert_eq!(
            (rgba.width(), rgba.height(), rgba.pixels().as_flattened()),
            (2, 1, &expected[..]),
            "{name}"
        );
    }
}

#[test]
fn converts_lossy_icc_to_srgb() {
    // jxl-rs renders XYB straight to sRGB, while a JPEG transcode decodes in its ICC space and
    // takes our transform.
    for data in [
        &include_bytes!("fixtures/xyb_icc.jxl")[..],
        include_bytes!("fixtures/jpeg_icc.jxl"),
    ] {
        let rgba = decode_srgb(data).unwrap();
        for px in rgba.pixels() {
            assert!(
                px.iter()
                    .zip([210, 119, 65, 255])
                    .all(|(&a, b)| a.abs_diff(b) <= 3),
                "{px:?}"
            );
        }
    }
}

#[test]
fn tone_maps_hdr() {
    let rgba = decode_srgb(include_bytes!("fixtures/pq_grays.jxl")).unwrap();
    let levels: Vec<u8> = rgba
        .pixels()
        .iter()
        .map(|px| {
            assert!(
                px[..3].iter().max().unwrap() - px[..3].iter().min().unwrap() <= 4,
                "{px:?} is not neutral"
            );
            px[1]
        })
        .collect();
    assert!(
        levels.is_sorted_by(|a, b| a < b) && levels[2] < 255,
        "{levels:?}"
    );
}

#[test]
fn keeps_spaces_that_cicp_describes() {
    let pq = decode(include_bytes!("fixtures/pq_alpha.jxl"), Target::Source);
    let Some(Image {
        cicp:
            CicpProfile {
                color_primaries: CicpColorPrimaries::Bt2020,
                transfer_characteristics: TransferCharacteristics::Smpte2084,
                ..
            },
        samples: Samples::U16(rgba),
    }) = pq
    else {
        panic!("not decoded to BT.2100 PQ");
    };
    assert_eq!(
        rgba.pixels(),
        [[20000, 15000, 10000, 32768], [49271, 49271, 49271, 65535]]
    );
    let p3 = decode(include_bytes!("fixtures/p3.jxl"), Target::Source);
    let Some(Image {
        cicp:
            CicpProfile {
                color_primaries: CicpColorPrimaries::Smpte432,
                transfer_characteristics: TransferCharacteristics::Srgb,
                ..
            },
        samples: Samples::U8(rgba),
    }) = p3
    else {
        panic!("not decoded to Display P3");
    };
    assert_eq!(rgba.pixels(), [[255, 0, 0, 255], [255, 255, 255, 255]]);
}

#[test]
fn converts_other_spaces_to_srgb() {
    let data = include_bytes!("fixtures/gray_icc.jxl");
    let Some(Image {
        cicp:
            CicpProfile {
                color_primaries: CicpColorPrimaries::Bt709,
                transfer_characteristics: TransferCharacteristics::Srgb,
                ..
            },
        samples: Samples::U8(rgba),
    }) = decode(data, Target::Source)
    else {
        panic!("not decoded to sRGB");
    };
    assert_eq!(rgba.pixels(), decode_srgb(data).unwrap().pixels());
}

#[test]
fn downscales_to_cover() {
    let data = include_bytes!("fixtures/jpeg_icc.jxl");
    let Some(Image {
        samples: Samples::U8(rgba),
        ..
    }) =
        Jxl::open(data, Target::Srgb)
            .unwrap()
            .decode(Some((8, 4)), 16384, &AtomicBool::new(false))
    else {
        panic!("not decoded to 8 bits");
    };
    // 16x16 covers 8x4 at 8x8, read through the wide decode buffer.
    assert_eq!((rgba.width(), rgba.height()), (8, 8));
    for px in rgba.pixels() {
        assert!(
            px.iter()
                .zip([210, 119, 65, 255])
                .all(|(&a, b)| a.abs_diff(b) <= 3),
            "{px:?}"
        );
    }
}

#[test]
fn decodes_large_images_smaller() {
    // 600x600 decodes at 1/8 size (75x75) and is then resized to cover 64x64.
    let data = include_bytes!("fixtures/large.jxl");
    let Some(Image {
        samples: Samples::U8(rgba),
        ..
    }) = Jxl::open(data, Target::Srgb).unwrap().decode(
        Some((64, 64)),
        16384,
        &AtomicBool::new(false),
    )
    else {
        panic!("not decoded to 8 bits");
    };
    assert_eq!((rgba.width(), rgba.height()), (64, 64));
    for px in rgba.pixels() {
        assert!(
            px.iter()
                .zip([42, 120, 200, 255])
                .all(|(&a, b)| a.abs_diff(b) <= 3),
            "{px:?}"
        );
    }
}

#[test]
fn rejects_truncated_input() {
    let data = include_bytes!("fixtures/srgb_alpha.jxl");
    assert!(decode_srgb(&data[..data.len() / 2]).is_none());
}

#[test]
fn stops_when_cancelled() {
    let data = include_bytes!("fixtures/large.jxl");
    let decode = |cancelled| {
        Jxl::open(data, Target::Srgb)
            .unwrap()
            .decode(None, 16384, &AtomicBool::new(cancelled))
            .is_some()
    };
    assert_eq!((decode(false), decode(true)), (true, false));
}
