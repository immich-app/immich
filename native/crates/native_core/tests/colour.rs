#![cfg(feature = "server")]

use native_core::colour::{self, Colour, Encoding, Linear, Profile};
use native_core::ictcp::{Adjust, histogram_by_code};
use native_core::vips;
use rs_vips::VipsImage as Image;
use rs_vips::enums::{BandFormat, Interpretation};

fn bt2020(colours: &[[f32; 3]]) -> Image {
    let bytes: Vec<u8> = colours
        .iter()
        .flatten()
        .flat_map(|sample| sample.to_ne_bytes())
        .collect();
    let to_bt709 = [
        1.660491,
        -0.58764114,
        -0.07284986,
        -0.12455047,
        1.1328999,
        -0.00834942,
        -0.01815076,
        -0.1005789,
        1.11872966,
    ];
    Image::new_from_memory_copy(&bytes, colours.len() as i32, 1, 3, BandFormat::Float)
        .unwrap()
        .recomb(&Image::new_matrix_from_array(3, 3, &to_bt709).unwrap())
        .unwrap()
}

fn first_row(image: &Image) -> Vec<[u8; 3]> {
    let image = image.colourspace(Interpretation::Srgb).unwrap();
    vips::read::<u8>(&image)
        .unwrap()
        .as_chunks::<3>()
        .0
        .to_vec()
}

#[test]
fn adjusts_colours() {
    vips::init().unwrap();
    let colours = [
        [0.02, 0.018, 0.015],
        [0.18, 0.18, 0.18],
        [1.0, 1.0, 1.0],
        [2.5, 1.2, 0.3],
        [0.004, 0.006, 0.02],
        [2.0, 2.0, 2.0],
        [40.0, 40.0, 40.0],
        [8.0, 3.0, 0.5],
    ];
    let expected: [f32; 24] = [
        0.0037966, 0.0030661, 0.0020781, 0.11927, 0.11927, 0.11927, 0.98801, 0.98801, 0.98801,
        3.1441, 1.1211, 0.11817, 0.00006547, 0.0, 0.0012791, 2.2836, 2.2836, 2.2836, 49.261,
        49.261, 49.261, 12.785, 3.1663, 0.070865,
    ];
    let adjust = Adjust {
        exposure: 1.0,
        black: 0.01,
        contrast: 1.2,
        chroma: 1.4,
    };
    let to_bt2020 = [
        0.6274039, 0.32928304, 0.04331306, 0.06909729, 0.91954039, 0.01136231, 0.01639144,
        0.08801331, 0.89559525,
    ];
    let adjusted = adjust
        .apply(&Linear::scrgb(bt2020(&colours)))
        .unwrap()
        .image()
        .recomb(&Image::new_matrix_from_array(3, 3, &to_bt2020).unwrap())
        .unwrap();
    let adjusted = vips::read::<f32>(&adjusted).unwrap();
    for (actual, expected) in adjusted.into_iter().zip(expected) {
        let actual = actual.max(0.0);
        assert!(
            (actual - expected).abs() <= expected * 2e-3 + 2e-4,
            "{actual} != {expected}"
        );
    }
}

#[test]
fn counts_every_pixel_after_the_gain() {
    vips::init().unwrap();
    let grey = [0.5f32; 16 * 16 * 3].map(f32::to_ne_bytes).concat();
    let grey = Image::new_from_memory_copy(&grey, 16, 16, 3, BandFormat::Float).unwrap();
    let histogram = histogram_by_code(&Linear::scrgb(grey), 2.0).unwrap();
    // Reference white is PQ code 38055 or its neighbour.
    assert!((38055..=38057).contains(&histogram.len()));
    assert_eq!(histogram.last(), Some(&256));
}

#[test]
fn tone_maps_hdr() {
    vips::init().unwrap();
    let greys = [0.1f32, 0.5, 1.0, 2.0, 4.0, 10.0].map(|level| [level; 3]);
    let pq = Colour::Pq.encode(&Linear::scrgb(bt2020(&greys))).unwrap();
    let sdr = colour::tone_map(&pq, Profile::Srgb, 2030.0).unwrap();
    assert_eq!(colour::cicp(&sdr).unwrap(), None);
    let levels: Vec<u8> = first_row(&sdr).iter().map(|pixel| pixel[1]).collect();
    assert!(
        levels.is_sorted_by(|a, b| a < b) && levels[2] < 250,
        "{levels:?}"
    );
}

#[test]
fn tone_maps_down_from_the_peak() {
    vips::init().unwrap();
    let pq = Colour::Pq
        .encode(&Linear::scrgb(bt2020(&[[2.0; 3]])))
        .unwrap();
    let level = |peak| first_row(&colour::tone_map(&pq, Profile::Srgb, peak).unwrap())[0][1];
    assert!(
        level(1000.0) > level(10000.0),
        "{} {}",
        level(1000.0),
        level(10000.0)
    );
}

fn p3_red(primaries: i32, transfer: i32) -> Image {
    let mut image = Image::new_from_memory_copy(&[255, 0, 0], 1, 1, 3, BandFormat::Uchar).unwrap();
    image.set_int("cicp-colour-primaries", primaries).unwrap();
    image
        .set_int("cicp-transfer-characteristics", transfer)
        .unwrap();
    image.set_int("cicp-matrix-coefficients", 0).unwrap();
    image.set_int("cicp-full-range-flag", 1).unwrap();
    let srgb = Image::profile_load("srgb").unwrap();
    image.set_blob_copy("icc-profile-data", &srgb).unwrap();
    image
}

#[test]
fn cicp_takes_priority_over_a_profile() {
    vips::init().unwrap();
    let close = |actual: [u8; 3], expected: [u8; 3]| {
        assert!(
            actual.iter().zip(expected).all(|(a, e)| a.abs_diff(e) <= 1),
            "{actual:?}"
        );
    };
    let p3 = |image: &Image| {
        let linear = Linear::new(image, Encoding::of(image).unwrap()).unwrap();
        first_row(&Colour::Sdr(Profile::P3).encode(&linear).unwrap())[0]
    };
    close(p3(&p3_red(12, 13)), [255, 0, 0]);
    close(p3(&p3_red(2, 2)), [234, 51, 35]);
    let untagged = Image::new_from_memory_copy(&[255, 0, 0], 1, 1, 3, BandFormat::Uchar).unwrap();
    close(p3(&untagged), [234, 51, 35]);
}
