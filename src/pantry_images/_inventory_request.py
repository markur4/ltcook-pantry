"""The request side of the inventory operation: it reports what each image is.

Each image is decoded on its own, so one broken image is reported beside the others
and does not fail the call. The operation stops before the next image once the images
decoded so far hold ``mostPixels`` pixels, and the caller sends the rest again.
"""

import hashlib
import re
from io import BytesIO
from typing import Any

from PIL import Image

from ._codec import BrokenImage, Decoded, decode
from ._pixels import ImageRefusal
from ._protocol import (
    MAX_PIXELS,
    OUT_OF_MEMORY,
    Outcome,
    Problem,
    check_options,
    input_facts,
    is_int,
)

_OPTIONS = {"mostPixels"}
# > The same formats as in `_codec`, which decoded the file before.
_FORMATS = ["PNG", "JPEG", "WEBP", "GIF", "BMP", "TIFF"]

# > A request of 200 MiB can hold far more pixels than one worker decodes in its time.
MOST_PIXELS = 1_000_000_000

# > A marker of a JPEG. Within picture data, 00 and D0 to D7 may follow an FF byte.
_JPEG_MARKER = re.compile(rb"\xff[^\x00\xd0-\xd7\xff]")
_JPEG_END = 0xD9
_JPEG_WITHOUT_LENGTH = (0x01, 0xD8)
# > An empty end of this length is suspicious, but a flat area also compresses to zeros.
_EMPTY_WEBP_TAIL = 1024
# > A whole picture needs its last bytes, and one with an empty end opens without these.
_SPARE_WEBP_BYTES = 512
_BAD_METADATA = "The picture opens, but its metadata cannot be read."
# > Rows converted to RGBA at a time, so that a large image is never copied in full.
_PIXEL_STRIP_ROWS = 256


def inventory_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Report the facts or the refusal of each image, in the order of the request.

    :return: An outcome whose result holds ``images``, one entry per examined image.
    """
    if not payloads:
        raise Problem("The inventory operation takes at least one image.")
    check_options(options, _OPTIONS, "inventory")
    most_pixels = most_pixels_option(options.get("mostPixels"))
    entries: list[dict[str, Any]] = []
    decoded_pixels = 0
    for data in payloads:
        # > The first image is always examined, because no pixels are counted yet.
        if decoded_pixels >= most_pixels:
            break
        entry, pixels = _examine(data)
        entries.append(entry)
        decoded_pixels += pixels
    return Outcome({"images": entries})


def most_pixels_option(value: object) -> int:
    """Return the pixel budget of the request, or its default when it is missing."""
    if value is None:
        return MOST_PIXELS
    if not is_int(value) or value < 1:
        raise Problem("The option mostPixels must be a positive whole number.")
    return value


def _examine(data: bytes) -> tuple[dict[str, Any], int]:
    """Decode one image and describe it, or describe why it is refused.

    :return: The entry for the answer, and the pixels of the image when it decoded.
    """
    try:
        item = decode(data, max_pixels=MAX_PIXELS)
    except BrokenImage as refusal:
        if _only_metadata_fails(data):
            return {"problem": _BAD_METADATA, "broken": False}, 0
        return {"problem": str(refusal), "broken": True}, 0
    except ImageRefusal as refusal:
        return {"problem": str(refusal), "broken": False}, 0
    except MemoryError:
        return {"problem": OUT_OF_MEMORY, "broken": False}, 0
    width, height = item.image.size
    problem = _damage_that_opens(data, item.format)
    if problem is not None:
        return {"problem": problem, "broken": True}, width * height
    pixels = _pixel_digest(item) if item.frames == 1 else None
    entry = {**input_facts(item), "size": [width, height], "pixels": pixels}
    return entry, width * height


def _only_metadata_fails(data: bytes) -> bool:
    """Tell whether a refused file holds a whole picture, so that only its EXIF is odd."""
    try:
        image = Image.open(BytesIO(data), formats=_FORMATS)
        # > Counting moves through the frames, and an error there is no fault of the EXIF.
        getattr(image, "n_frames", 1)
        image.load()
        return _damage_that_opens(data, image.format or "") is None
    except Exception:  # noqa: BLE001
        # < Pillow raises many types for broken data, and MemoryError proves nothing.
        return False


def _damage_that_opens(data: bytes, format_name: str) -> str | None:
    """Name the damage of a file that Pillow opens without an error, or return None.

    Only the bytes show this damage, because Pillow reads such a file in full.
    """
    if format_name == "PNG":
        try:
            Image.open(BytesIO(data), formats=["PNG"]).verify()
        except MemoryError:
            raise
        except Exception:  # noqa: BLE001
            # < verify raises for a wrong checksum and for a missing end chunk.
            return (
                "A checksum in the file is wrong or its end is missing, "
                "although it opens."
            )
        return None
    if format_name in ("JPEG", "MPO"):
        if _jpeg_ends(data):
            return None
        return "The end of the file is missing, although it opens."
    if format_name == "WEBP":
        empty = _empty_webp_tail(data)
        if empty > 0:
            return f"The picture ends with {empty:,} empty bytes, although it opens."
    return None


def _jpeg_ends(data: bytes) -> bool:
    """Tell whether the end marker of the first picture in a JPEG file is there.

    It goes from marker to marker, because the two bytes of an end marker also occur
    in a thumbnail, and any two bytes occur in a video that a phone appends.
    """
    position = 2
    while found := _JPEG_MARKER.search(data, position):
        position = found.end()
        marker = data[position - 1]
        if marker == _JPEG_END:
            return True
        if marker not in _JPEG_WITHOUT_LENGTH:
            position += int.from_bytes(data[position : position + 2], "big")
    return False


def _empty_webp_tail(data: bytes) -> int:
    """Count the zero bytes behind the lost end of a still WebP, or return 0.

    Only picture data counts, because metadata behind it may be padded with zeros. A
    large flat area at the bottom of a whole picture also ends in thousands of zeros.
    A decoder needs those, while it leaves most of the zeros of a lost end unread.
    """
    position = 12
    while position + 8 <= len(data):
        kind = data[position : position + 4]
        start = position + 8
        size = int.from_bytes(data[position + 4 : start], "little")
        if kind in (b"VP8 ", b"VP8L"):
            picture = data[start : start + size]
            empty = len(picture) - len(picture.rstrip(b"\x00"))
            if empty < _EMPTY_WEBP_TAIL:
                return 0
            return empty if _webp_opens(kind, picture[:-_SPARE_WEBP_BYTES]) else 0
        # > A chunk of odd size is followed by one byte that fills it up.
        position = start + size + size % 2
    return 0


def _webp_opens(kind: bytes, picture: bytes) -> bool:
    """Tell whether picture data decodes as a WebP file of its own."""
    chunk = kind + len(picture).to_bytes(4, "little") + picture
    body = b"WEBP" + chunk + bytes(len(picture) % 2)
    try:
        file = BytesIO(b"RIFF" + len(body).to_bytes(4, "little") + body)
        Image.open(file, formats=["WEBP"]).load()
    except MemoryError:
        raise
    except Exception:  # noqa: BLE001
        # < Pillow raises OSError and others for picture data that ends too early.
        return False
    return True


def _pixel_digest(item: Decoded) -> str:
    """Return the SHA-256 of the upright pixels, as RGBA, with the size in front."""
    width, height = item.image.size
    digest = hashlib.sha256(f"{width}x{height}:".encode("ascii"))
    for top in range(0, height, _PIXEL_STRIP_ROWS):
        bottom = min(top + _PIXEL_STRIP_ROWS, height)
        strip = item.image.crop((0, top, width, bottom)).convert("RGBA")
        digest.update(strip.tobytes())
    return digest.hexdigest()
