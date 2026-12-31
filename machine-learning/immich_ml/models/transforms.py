import string
from collections import OrderedDict
from hashlib import blake2b
from io import BytesIO
from threading import Lock
from typing import Any

import cv2
import numpy as np
import orjson
from numpy.typing import NDArray
from PIL import Image, ImageCms
from pillow_jxl import JpegXLImagePlugin

from immich_ml.config import log

_PIL_RESAMPLING_METHODS = {resampling.name.lower(): resampling for resampling in Image.Resampling}
_PUNCTUATION_TRANS = str.maketrans("", "", string.punctuation)
_SRGB = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB"))
_ICC_MODES = {"L": "L", "LA": "L", "I;16": "I;16", "I;16L": "I;16L", "I;16B": "I;16B", "CMYK": "CMYK", "LAB": "LAB"}
_ICC_CACHE_SIZE = 128
_ICC_CACHE_LOCK = Lock()
_ICC_TRANSFORMS: OrderedDict[tuple[bytes, str], tuple[str, ImageCms.ImageCmsTransform] | None] = OrderedDict()

# Requests are already decoded in parallel, so don't start a thread per core for each one
JpegXLImagePlugin.DECODE_THREADS = 0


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
    icc = image.info.get("icc_profile")
    if icc is not None:
        image = _apply_icc(image, icc)
        image.info.pop("icc_profile", None)
    if image.mode != "RGB":
        image = image.convert("RGB")
    return image


def _build_srgb_transform(icc: bytes, mode: str) -> tuple[str, ImageCms.ImageCmsTransform] | None:
    profile = ImageCms.ImageCmsProfile(BytesIO(icc))
    match (profile.profile.xcolor_space or "").strip():
        case "RGB":
            source_mode = "RGB"
        case "GRAY" if mode in ("L", "I;16", "I;16L", "I;16B"):
            source_mode = mode
        case "CMYK" if mode == "CMYK":
            source_mode = "CMYK"
        case "Lab" if mode == "LAB":
            source_mode = "LAB"
        case _:
            return None
    return source_mode, ImageCms.buildTransform(profile, _SRGB, source_mode, "RGB")


def _srgb_transform(icc: bytes, mode: str) -> tuple[str, ImageCms.ImageCmsTransform] | None:
    key = (blake2b(icc, digest_size=16).digest(), mode)
    with _ICC_CACHE_LOCK:
        if key in _ICC_TRANSFORMS:
            _ICC_TRANSFORMS.move_to_end(key)
            return _ICC_TRANSFORMS[key]
    try:
        result = _build_srgb_transform(icc, mode)
    except (OSError, ImageCms.PyCMSError) as error:
        log.debug(f"Skipping invalid ICC profile for mode '{mode}': {error}")
        result = None
    with _ICC_CACHE_LOCK:
        _ICC_TRANSFORMS[key] = result
        _ICC_TRANSFORMS.move_to_end(key)
        while len(_ICC_TRANSFORMS) > _ICC_CACHE_SIZE:
            _ICC_TRANSFORMS.popitem(last=False)
    return result


def _apply_icc(image: Image.Image, icc: Any) -> Image.Image:
    if not isinstance(icc, (bytes, bytearray, memoryview)) or len(icc) == 0:
        return image
    raw_icc = icc if isinstance(icc, bytes) else bytes(icc)
    entry = _srgb_transform(raw_icc, _ICC_MODES.get(image.mode, "RGB"))
    if entry is None:
        return image
    source_mode, transform = entry
    candidate = image if image.mode == source_mode else image.convert(source_mode)
    try:
        if source_mode == "RGB":
            return transform.apply_in_place(candidate)
        return transform.apply(candidate)
    except ImageCms.PyCMSError as error:
        log.debug(f"Failed to apply ICC profile for mode '{image.mode}': {error}")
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
