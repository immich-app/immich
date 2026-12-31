#![cfg(feature = "server")]

use native_core::ictcp::luminance_by_code;
use native_core::raw::analyse;
use native_core::vips;

fn histogram(count: fn(u32) -> u32) -> Vec<u32> {
    (0..=u32::from(u16::MAX)).map(count).collect()
}

#[test]
fn derives_black_point_and_lift() {
    vips::init().unwrap();
    let luminance = luminance_by_code().unwrap();
    let cases: [(&str, Vec<u32>, f64, f64); 6] = [
        (
            "dim: lifted to the peak",
            histogram(|c| {
                if (8000..36000).contains(&c) {
                    1 + c % 7
                } else {
                    0
                }
            }),
            0.002_764_695,
            2.400_386_153,
        ),
        (
            "bright: left alone",
            histogram(|c| {
                if (20000..45000).contains(&c) {
                    1 + c % 5
                } else {
                    0
                }
            }),
            0.053_032_576,
            1.0,
        ),
        (
            "dark with a few highlights: the lift is capped",
            histogram(|c| match c {
                2000..12000 => 50,
                40000..42000 => 1,
                _ => 0,
            }),
            0.000_101_976,
            16.0,
        ),
        (
            "hazy: the black point is capped, and a quarter of the frame stops at white",
            histogram(|c| if (30000..33000).contains(&c) { 3 } else { 0 }),
            0.030_155_472,
            2.567_183_117,
        ),
        (
            "shade under a bright sky: lifted to the median floor",
            histogram(|c| match c {
                15000..20000 => 9,
                42000..43000 => 5,
                _ => 0,
            }),
            0.017_586_675,
            4.956_920_921,
        ),
        (
            "dim with a few lamps: lifted to the mean floor",
            histogram(|c| match c {
                18000..20000 => 5,
                52000..52020 => 1,
                _ => 0,
            }),
            0.004_642_926,
            3.310_819_123,
        ),
    ];
    for (name, histogram, black, lift) in cases {
        for gain in [1.0, 2.0] {
            let adjust = analyse(&histogram, &luminance, gain);
            assert!(
                (adjust.exposure - gain * lift).abs() <= gain * lift * 1e-4,
                "{name} at {gain}: {adjust:?}"
            );
            assert!(
                (adjust.black - black * lift).abs() <= black * lift * 1e-4,
                "{name} at {gain}: {adjust:?}"
            );
        }
    }
}
