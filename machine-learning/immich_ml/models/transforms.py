import string
import struct
from functools import cache
from io import BytesIO
from typing import Any

import cv2
import numpy as np
import orjson
from numpy.typing import NDArray
from PIL import Image
from pillow_jxl import JpegXLImagePlugin

from immich_ml.config import log

_PIL_RESAMPLING_METHODS = {resampling.name.lower(): resampling for resampling in Image.Resampling}
_PUNCTUATION_TRANS = str.maketrans("", "", string.punctuation)

# Requests are already decoded in parallel, so don't start a thread per core for each one
JpegXLImagePlugin.DECODE_THREADS = 0

_CICP_BT2020_PRIMARIES = 9
_CICP_PQ_TRANSFER = 16
_CICP_HDR_TRANSFERS = (_CICP_PQ_TRANSFER, 18)

_PQ_M1 = 2610 / 16384
_PQ_M2 = 2523 / 4096 * 128
_PQ_C1 = 3424 / 4096
_PQ_C2 = 2413 / 4096 * 32
_PQ_C3 = 2392 / 4096 * 32
_PQ_PEAK_NITS = 10000.0

_SDR_WHITE_NITS = 250.0
_LEAST_PEAK_NITS = 256.0
_PEAK_PERCENTILE = 99.99
_DESATURATION = 0.7
_TONE_STEPS = 4096
_SRGB_STEPS = 4096

_BT2020_LUMINANCE = np.array([[0.2627, 0.6780, 0.0593]], dtype=np.float32)
_BT2020_TO_BT709 = np.array(
    [[1.6605, -0.5876, -0.0728], [-0.1246, 1.1329, -0.0083], [-0.0182, -0.1006, 1.1187]], dtype=np.float32
)


def _pq_to_linear(signal: NDArray[np.float64]) -> NDArray[np.float64]:
    power = np.clip(signal, 0.0, 1.0) ** (1 / _PQ_M2)
    linear: NDArray[np.float64] = (np.maximum(power - _PQ_C1, 0.0) / (_PQ_C2 - _PQ_C3 * power)) ** (1 / _PQ_M1)
    return linear


def _linear_to_pq(linear: NDArray[np.float64] | float) -> NDArray[np.float64]:
    power = np.clip(linear, 0.0, 1.0) ** _PQ_M1
    signal: NDArray[np.float64] = ((_PQ_C1 + _PQ_C2 * power) / (1 + _PQ_C3 * power)) ** _PQ_M2
    return signal


def _srgb_encoding_table() -> NDArray[np.uint8]:
    linear = np.linspace(0.0, 1.0, _SRGB_STEPS)
    encoded = np.where(linear <= 0.0031308, 12.92 * linear, 1.055 * linear ** (1 / 2.4) - 0.055)
    return np.round(encoded * 255).astype(np.uint8)


_PQ_CODE_TO_LINEAR = _pq_to_linear(np.arange(256) / 255).astype(np.float32)
_PQ_CODE_TO_LINEAR_RGB = np.repeat(_PQ_CODE_TO_LINEAR[:, None], 3, axis=1).reshape(256, 1, 3)
_LINEAR_TO_SRGB = _srgb_encoding_table()


def _cicp(icc_profile: bytes) -> tuple[int, int, int, int] | None:
    if len(icc_profile) < 132:
        return None
    (tag_count,) = struct.unpack_from(">I", icc_profile, 128)
    for entry in range(132, min(132 + 12 * tag_count, len(icc_profile) - 11), 12):
        signature, offset, size = struct.unpack_from(">4sII", icc_profile, entry)
        if signature == b"cicp" and size >= 12 and offset + 12 <= len(icc_profile):
            primaries, transfer, matrix, full_range = icc_profile[offset + 8 : offset + 12]
            return primaries, transfer, matrix, full_range
    return None


@cache
def _warn_unsupported_hdr(cicp: tuple[int, int, int, int]) -> None:
    log.warning(f"Images with CICP {cicp} are analysed without tone mapping, so results for them may be poor")


def _is_bt2100_pq(image: Image.Image) -> bool:
    icc_profile = image.info.get("icc_profile")
    cicp = _cicp(icc_profile) if isinstance(icc_profile, bytes) else None
    if cicp is None or cicp[1] not in _CICP_HDR_TRANSFERS:
        return False
    if cicp[:2] == (_CICP_BT2020_PRIMARIES, _CICP_PQ_TRANSFER):
        return True
    _warn_unsupported_hdr(cicp)
    return False


def _peak(steps: NDArray[np.uint16], brightest: float) -> float:
    counts = np.cumsum(cv2.calcHist([steps], [0], None, [_TONE_STEPS], [0, _TONE_STEPS]).ravel())
    percentile = int(np.searchsorted(counts, counts[-1] * _PEAK_PERCENTILE / 100)) * brightest / (_TONE_STEPS - 1)
    return max(percentile, _LEAST_PEAK_NITS / _PQ_PEAK_NITS)


def _tone_map_gains(peak: float, brightest: float) -> NDArray[np.float32]:
    luminance = np.linspace(0.0, brightest, _TONE_STEPS)
    peak_signal = _linear_to_pq(peak)
    white = _linear_to_pq(_SDR_WHITE_NITS / _PQ_PEAK_NITS) / peak_signal
    knee = 1.5 * white - 0.5
    relative = np.minimum(_linear_to_pq(luminance) / peak_signal, 1.0)
    compressed = _pq_to_linear((white - 4 / (27 * (1 - white) ** 2) * (1 - relative) ** 3) * peak_signal)
    sdr_scale = _PQ_PEAK_NITS / _SDR_WHITE_NITS
    gains = np.where(relative < knee, sdr_scale, compressed * sdr_scale / np.maximum(luminance, 1e-12))
    return gains.astype(np.float32)


def _desaturate_out_of_gamut(rgb: NDArray[np.float32], luminance: NDArray[np.float32]) -> None:
    pixels = rgb.reshape(-1, 3)
    brightest = np.maximum(np.maximum(pixels[:, 0], pixels[:, 1]), pixels[:, 2])
    over = np.flatnonzero(brightest > 1)
    if over.size == 0:
        return
    colours, grey, peak = pixels[over], luminance.reshape(-1)[over, None], brightest[over, None]
    mix = np.clip(_DESATURATION * (peak - 1) / np.maximum(peak - grey, 1e-6), 0.0, 1.0)
    colours += mix * (grey - colours)
    colours /= np.maximum(colours.max(axis=1, keepdims=True), 1.0)
    pixels[over] = colours


def tone_map_bt2100_pq(pixels: NDArray[np.uint8]) -> NDArray[np.uint8]:
    linear = np.asarray(cv2.LUT(pixels, _PQ_CODE_TO_LINEAR_RGB), dtype=np.float32)
    luminance = np.asarray(cv2.transform(linear, _BT2020_LUMINANCE), dtype=np.float32)
    brightest = max(float(luminance.max()), _LEAST_PEAK_NITS / _PQ_PEAK_NITS)
    steps = np.minimum(luminance * np.float32((_TONE_STEPS - 1) / brightest), _TONE_STEPS - 1).astype(np.uint16)
    gains = np.take(_tone_map_gains(_peak(steps, brightest), brightest), steps)
    linear *= gains[..., None]
    luminance *= gains
    _desaturate_out_of_gamut(linear, luminance)
    srgb = np.asarray(cv2.transform(linear, _BT2020_TO_BT709), dtype=np.float32)
    np.clip(srgb, 0.0, 1.0, out=srgb)
    srgb *= _SRGB_STEPS - 1
    return np.take(_LINEAR_TO_SRGB, srgb.astype(np.uint16))


def resize_pil(img: Image.Image, size: int, resample: Image.Resampling = Image.Resampling.BICUBIC) -> Image.Image:
    if img.width < img.height:
        return img.resize((size, int((img.height / img.width) * size)), resample=resample)
    return img.resize((int((img.width / img.height) * size), size), resample=resample)


# https://stackoverflow.com/a/60883103
def crop_pil(img: Image.Image, size: int) -> Image.Image:
    left = int((img.size[0] / 2) - (size / 2))
    upper = int((img.size[1] / 2) - (size / 2))
    right = left + size
    lower = upper + size

    return img.crop((left, upper, right, lower))


def to_numpy(img: Image.Image) -> NDArray[np.float32]:
    return np.asarray(img if img.mode == "RGB" else img.convert("RGB"), dtype=np.float32) / 255.0


def normalize(
    img: NDArray[np.float32], mean: float | NDArray[np.float32], std: float | NDArray[np.float32]
) -> NDArray[np.float32]:
    img *= 1.0 / std
    img -= mean / std
    return img


def get_pil_resampling(resample: str) -> Image.Resampling:
    return _PIL_RESAMPLING_METHODS[resample.lower()]


def decode_pil(image_bytes: bytes | Image.Image | NDArray[np.uint8]) -> Image.Image:
    image: Image.Image
    match image_bytes:
        case Image.Image():
            image = image_bytes
        case np.ndarray():
            image = Image.fromarray(image_bytes)
        case bytes():
            image = Image.open(BytesIO(image_bytes))
    image.load()
    if _is_bt2100_pq(image):
        return Image.fromarray(tone_map_bt2100_pq(np.asarray(image.convert("RGB"))))
    if not image.mode == "RGB":
        image = image.convert("RGB")
    return image


def clean_text(text: str, canonicalize: bool = False) -> str:
    text = " ".join(text.split())
    if canonicalize:
        text = text.translate(_PUNCTUATION_TRANS).lower()
    return text


# this allows the client to use the array as a string without deserializing only to serialize back to a string
# TODO: use this in a less invasive way
def serialize_np_array(arr: NDArray[np.float32]) -> str:
    return orjson.dumps(arr, option=orjson.OPT_SERIALIZE_NUMPY).decode()


def widen(array: NDArray[Any]) -> NDArray[Any]:
    """Single precision from half through OpenCV, as numpy converts one value at a time without native half support."""
    if array.dtype != np.float16 or array.size == 0:
        return array.astype(np.float32, copy=False)
    return cv2.convertFp16(array.reshape(-1, array.shape[-1]).view(np.int16)).reshape(array.shape)  # int16 carries half


def letterbox(image: NDArray[np.uint8] | Image.Image, size: int) -> tuple[NDArray[np.uint8], float]:
    if isinstance(image, Image.Image):
        image = np.asarray(image)
    height, width = image.shape[:2]
    if height > width:
        new_height, new_width = size, int(size * width / height)
    else:
        new_width, new_height = size, int(size * height / width)

    canvas = np.zeros((size, size, 3), dtype=np.uint8)
    cv2.resize(image, (new_width, new_height), dst=canvas[:new_height, :new_width])
    return canvas, new_height / height


def ensure_dims(array: NDArray[np.float32], ndim: int) -> NDArray[np.float32]:
    return array if array.ndim >= ndim else np.expand_dims(array, axis=tuple(range(ndim - array.ndim)))
