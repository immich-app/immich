import re

_ARABIC_RANGES = (
    (0x0600, 0x06FF),
    (0x0750, 0x077F),
    (0x08A0, 0x08FF),
    (0xFB50, 0xFDFF),
    (0xFE70, 0xFEFF),
)
_ARABIC_INDIC_DIGITS = ((0x0660, 0x0669), (0x06F0, 0x06F9))


def _is_arabic_letter(char: str) -> bool:
    code = ord(char)
    if any(start <= code <= end for start, end in _ARABIC_INDIC_DIGITS):
        return False
    return any(start <= code <= end for start, end in _ARABIC_RANGES)


def _is_ltr_alphanumeric(char: str) -> bool:
    if char.isascii() and (char.isalpha() or char.isdigit()):
        return True
    code = ord(char)
    return any(start <= code <= end for start, end in _ARABIC_INDIC_DIGITS)


def normalize_rtl_text(text: str) -> str:
    """Convert the visual-order RTL output of the PP-OCRv5 Arabic recognizer to logical order."""
    if not any(_is_arabic_letter(char) for char in text):
        return text

    runs: list[tuple[str, str]] = []
    current_kind = ""
    buffer: list[str] = []

    def flush() -> None:
        nonlocal buffer
        if buffer:
            runs.append((current_kind, "".join(buffer)))
            buffer = []

    for char in text:
        if _is_arabic_letter(char):
            kind = "R"
        elif _is_ltr_alphanumeric(char):
            kind = "L"
        else:
            kind = current_kind or "N"
        if kind != current_kind:
            flush()
            current_kind = kind
        buffer.append(char)
    flush()

    ordered = "".join(value[::-1] if kind == "R" else value for kind, value in reversed(runs))
    ordered = re.sub(r"\s+", " ", ordered).strip()
    ordered = re.sub(r"([\u0600-\u06FF])([A-Za-z0-9])", r"\1 \2", ordered)
    ordered = re.sub(r"([A-Za-z0-9])([\u0600-\u06FF])", r"\1 \2", ordered)
    return ordered
