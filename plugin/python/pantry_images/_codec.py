"""Decode untrusted image bytes into the 8-bit modes that the image functions accept."""

import re
import warnings
from dataclasses import dataclass
from io import BytesIO

from PIL import Image, ImageFile, ImageOps

from ._pixels import ImageRefusal

# -- The formats that the worker decodes. Pillow reads many more, such as ICO or PPM.
_FORMATS = ["PNG", "JPEG", "WEBP", "GIF", "BMP", "TIFF"]
_ORIENTATION_TAG = 0x0112

_NOT_READABLE = "The file is not a readable image."

# -- Raw modes of 16-bit samples, such as RGB;16B in PNG or RGBA;16L in TIFF.
# > The packed 5- and 6-bit samples of BMP, such as BGR;16, have no byte order.
_SIXTEEN_BIT_RAWMODE = re.compile(r";16[BLN]$")


class BrokenImage(ImageRefusal):
    """A refusal for a file that is cut or broken, or whose bytes are no image."""


@dataclass(frozen=True, slots=True)
class Decoded:
    """A decoded 8-bit image and the facts that the decoding discarded."""

    image: Image.Image
    """The first frame, upright, in mode L, RGB or RGBA."""
    format: str
    """The container format, such as PNG."""
    mode: str
    """The mode as decoded, before any conversion."""
    frames: int
    """The number of frames in the file."""
    oriented: bool
    """Whether the EXIF orientation turned or mirrored the image."""


def decode(data: bytes, *, max_pixels: int) -> Decoded:
    """Decode one image from its bytes, or refuse it with a sentence.

    The bytes never touch a path. Only the formats in the list above are read. A
    file above the pixel budget is refused from its header, before any pixel is
    decoded. The decoding runs completely inside this function, so a truncated or
    broken file is refused here and not later. An animated image yields its first
    frame. The EXIF orientation is applied, and the mode is brought to L, RGB or
    RGBA.

    :param data: The bytes of one image file.
    :param max_pixels: The largest number of pixels that the image may have.
    :return: The image and the facts about the file.
    :raises ValueError: The file is not an allowed, readable 8-bit image within the
        budget. The message is a sentence for the user.
    """
    with warnings.catch_warnings():
        # > A decompression bomb warning becomes an error that stops the decoding.
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        limit = Image.MAX_IMAGE_PIXELS
        Image.MAX_IMAGE_PIXELS = max_pixels
        try:
            return _decode(data, max_pixels)
        finally:
            Image.MAX_IMAGE_PIXELS = limit


def to_common_mode(
    first: Image.Image, second: Image.Image
) -> tuple[Image.Image, Image.Image]:
    """Bring two images to one mode without losing the color or the alpha of either.

    :param first: A decoded image.
    :param second: Another decoded image.
    :return: Both images in RGBA if either is RGBA, else in RGB if either is RGB, else
        in L. An image that has the mode already is returned as it is.
    """
    if first.mode == second.mode:
        return first, second
    modes = {first.mode, second.mode}
    target = "RGBA" if "RGBA" in modes else "RGB" if "RGB" in modes else "L"
    return _convert(first, target), _convert(second, target)


def encode_png(image: Image.Image) -> bytes:
    """Encode an 8-bit image as a PNG file that holds nothing but its pixels.

    The worker returns its answer images this way. The ``info`` of the image, such as
    an ICC profile or a transparency key, is left out, so that no metadata of an
    input can travel into an answer.

    :param image: An image in mode L, RGB or RGBA.
    :return: The bytes of the PNG file.
    :raises ValueError: The image has another mode. This is a mistake of the caller,
        not a sentence for the user.
    """
    if image.mode not in ("L", "RGB", "RGBA"):
        raise ValueError(f"Cannot encode mode {image.mode} as PNG")
    # > Copy before clearing, because the caller's image keeps its own info.
    bare = image.copy()
    bare.info = {}
    buffer = BytesIO()
    bare.save(buffer, "PNG")
    return buffer.getvalue()


def _convert(image: Image.Image, mode: str) -> Image.Image:
    """Convert an image to a mode, or return it when it has that mode."""
    return image if image.mode == mode else image.convert(mode)


def _decode(data: bytes, max_pixels: int) -> Decoded:
    """Open and load one image, apply its orientation and convert its mode."""
    try:
        image = Image.open(BytesIO(data), formats=_FORMATS)
        source_format = image.format or "unknown"
        source_mode = image.mode
        # > Pillow opens 16-bit color as RGB or RGBA and drops the low byte of each
        # > sample while it loads, so refuse such a file before loading it.
        if _has_16_bit_samples(image):
            raise ImageRefusal(
                "16-bit and floating-point images are not supported"
                f" ({source_format} with 16 bits per channel)."
            )
        # > Count the frames before loading, because counting moves through them.
        frames = getattr(image, "n_frames", 1)
        # > A TIFF file is turned upright by Pillow while it loads, and the tag is
        # > gone afterwards, so read the tag before and after loading.
        turned_by_loading = _turns(image)
        image.load()
        left_to_turn = _turns(image)
        oriented = turned_by_loading or left_to_turn
        upright = ImageOps.exif_transpose(image) if left_to_turn else image
    except ImageRefusal:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise ImageRefusal(
            f"The image has more than {max_pixels:,} pixels, which is too many."
        ) from None
    except Image.UnidentifiedImageError:
        # > Only the sentence tells a broken file from an unlisted format.
        sentence = _unlisted_format(data)
        if sentence == _NOT_READABLE:
            raise BrokenImage(sentence) from None
        raise ImageRefusal(sentence) from None
    except MemoryError:
        raise
    except Exception:  # noqa: BLE001
        # < Pillow raises OSError, SyntaxError, EOFError and others for broken data.
        raise BrokenImage(_NOT_READABLE) from None
    return Decoded(
        image=_to_allowed_mode(upright),
        format=source_format,
        mode=source_mode,
        frames=frames,
        oriented=oriented,
    )


def _has_16_bit_samples(image: ImageFile.ImageFile) -> bool:
    """Tell whether an opened, unloaded image stores 16 bits per sample.

    Only the raw mode of its tiles still shows it: the mode of a 16-bit RGB PNG or
    TIFF is already RGB.
    """
    for tile in image.tile:
        args = tile.args
        rawmode = args[0] if isinstance(args, tuple) and args else args
        if isinstance(rawmode, str) and _SIXTEEN_BIT_RAWMODE.search(rawmode):
            return True
    return False


def _turns(image: Image.Image) -> bool:
    """Tell whether the EXIF orientation of an image turns or mirrors it."""
    return image.getexif().get(_ORIENTATION_TAG, 1) in range(2, 9)


def _to_allowed_mode(image: Image.Image) -> Image.Image:
    """Convert an image to L, RGB or RGBA, or refuse its mode with a sentence."""
    mode = image.mode
    if mode in ("L", "RGB", "RGBA"):
        return image
    if mode == "1":
        return image.convert("L")
    if mode in ("LA", "PA"):
        return image.convert("RGBA")
    if mode == "P":
        return image.convert("RGBA" if "transparency" in image.info else "RGB")
    if mode in ("CMYK", "YCbCr"):
        return image.convert("RGB")
    if mode in ("I", "F") or mode.startswith("I;16"):
        raise ImageRefusal(
            f"16-bit and floating-point images are not supported (mode {mode})."
        )
    raise ImageRefusal(f"Images in mode {mode} are not supported.")


def _unlisted_format(data: bytes) -> str:
    """Name the format of a file that is not allowed, or say it is not an image.

    Only the plugins' checks of the first bytes run, never their parsers, so a file
    in an unlisted format reaches no more of Pillow than one in a listed format. A
    broken file in a listed format is not readable, not unsupported.
    """
    Image.init()
    # > Pillow's own `open` gives the checks the first 16 bytes too.
    prefix = data[:16]
    for name, (_, accept) in Image.OPEN.items():
        try:
            accepted = accept is not None and accept(prefix) is True
        except Exception:  # noqa: BLE001
            # < A check that fails on a short prefix has not recognized the file.
            accepted = False
        if accepted:
            if name in _FORMATS:
                return _NOT_READABLE
            return (
                f"The format {name} is not supported. "
                "Use PNG, JPEG, WebP, GIF, BMP or TIFF."
            )
    return _NOT_READABLE
