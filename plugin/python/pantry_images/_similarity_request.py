"""The request side of the similarity operation: how far images are from a reference.

The reference and each candidate are reduced to a picture of 64 x 64 cells on white,
so that the size, the format and the metadata of a file do not decide the distance.
Each candidate is decoded on its own, so one broken candidate is reported beside the
others and does not fail the call. The operation stops before the next candidate once
the candidates decoded so far hold ``mostPixels`` pixels, and the caller sends the
rest again.
"""

import math
from typing import Any, NamedTuple

import numpy as np
from numpy.typing import NDArray
from PIL import Image

from ._codec import BrokenImage, decode
from ._inventory_request import most_pixels_option
from ._pixels import ImageRefusal
from ._protocol import (
    MAX_PIXELS,
    OUT_OF_MEMORY,
    Outcome,
    Problem,
    check_options,
    input_facts,
    parse_flag,
)

_OPTIONS = {"mirror", "mostPixels"}

# > Both pictures are shrunk to this side, whatever their size, so that they compare.
_SIDE = 64
# > The shape part compares luminance in 2 x 2 blocks, which leaves this side.
_SHAPE_SIDE = 32
# > A grid whose deviation is below this, on the scale 0 to 255, counts as flat.
_FLAT_DEVIATION = 1.0
# > The color part averages the colors in blocks of this side before it compares.
_COLOR_BLOCK_SIDE = 8
# > The local part divides the picture into fields, and each field into cells.
_FIELDS_PER_SIDE = 16
_CELLS_PER_FIELD_SIDE = _SIDE // _FIELDS_PER_SIDE
_CHANNEL_MAX = 255.0

_Picture = NDArray[np.float64]


class _Reduced(NamedTuple):
    """A reduced picture with the facts of its file and the size before reducing."""

    picture: _Picture
    size: tuple[int, int]
    facts: dict[str, Any]


class _Comparison(NamedTuple):
    """How far a candidate is from the reference, and where the largest change is."""

    distance: float
    local: float
    column: int
    row: int


def similarity_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Measure each candidate against the reference, in the order of the request.

    :return: An outcome whose result holds ``reference``, the facts of the reference,
        and ``images``, one entry per examined candidate.
    """
    if len(payloads) < 2:
        raise Problem(
            "The similarity operation takes a reference and at least one candidate."
        )
    check_options(options, _OPTIONS, "similarity")
    mirror = parse_flag(options.get("mirror"), "mirror")
    most_pixels = most_pixels_option(options.get("mostPixels"))
    reference = _reference(payloads[0])
    entries: list[dict[str, Any]] = []
    decoded_pixels = 0
    for data in payloads[1:]:
        # > The first candidate is always examined, because no pixels are counted yet.
        if decoded_pixels >= most_pixels:
            break
        entry, pixels = _candidate_entry(data, reference, mirror)
        entries.append(entry)
        decoded_pixels += pixels
    return Outcome({"reference": reference.facts, "images": entries})


def _reference(data: bytes) -> _Reduced:
    """Reduce the reference, or refuse it with a sentence that names image 0.

    :raises Problem: The reference cannot be decoded.
    """
    try:
        return _reduce(data)
    except ImageRefusal as refusal:
        raise Problem(str(refusal), 0) from None
    except MemoryError:
        raise Problem(OUT_OF_MEMORY, 0) from None


def _candidate_entry(
    data: bytes, reference: _Reduced, mirror: bool
) -> tuple[dict[str, Any], int]:
    """Measure one candidate, or describe why it is refused.

    :return: The entry for the answer, and the pixels of the candidate when it decoded.
    """
    try:
        candidate = _reduce(data)
    except BrokenImage as refusal:
        return {"problem": str(refusal), "broken": True}, 0
    except ImageRefusal as refusal:
        return {"problem": str(refusal), "broken": False}, 0
    except MemoryError:
        return {"problem": OUT_OF_MEMORY, "broken": False}, 0
    chosen, mirrored = _closest(candidate, reference, mirror)
    reference_width, reference_height = reference.size
    width, height = candidate.size
    entry = {
        **candidate.facts,
        "distance": chosen.distance,
        "local": chosen.local,
        "place": _place(chosen.column, chosen.row, reference_width, reference_height),
        "mirrored": mirrored,
    }
    return entry, width * height


def _reduce(data: bytes) -> _Reduced:
    """Decode one image and keep only its reduced picture and its facts."""
    # > The decoded image is dropped on return, so that only one is held at a time.
    item = decode(data, max_pixels=MAX_PIXELS)
    width, height = item.image.size
    facts = {**input_facts(item), "size": [width, height]}
    return _Reduced(_on_white(item.image), (width, height), facts)


def _on_white(image: Image.Image) -> _Picture:
    """Shrink an image to the side, and put its transparent parts on white."""
    if image.mode == "RGBA":
        # > Pillow resizes premultiplied colors, so a color under full transparency
        # > counts as nothing. The full-size copy is premultiplied, not in RGB.
        premultiplied = image.convert("RGBa").resize(
            (_SIDE, _SIDE), Image.Resampling.BOX
        )
        small = np.asarray(premultiplied.convert("RGBA"), dtype=np.float64)
        alpha = small[:, :, 3:4] / _CHANNEL_MAX
        # > A color weighted by its alpha is the color that the picture shows.
        return small[:, :, :3] * alpha + _CHANNEL_MAX * (1.0 - alpha)
    small_image = image.resize((_SIDE, _SIDE), Image.Resampling.BOX)
    if small_image.mode == "L":
        small_image = small_image.convert("RGB")
    return np.asarray(small_image, dtype=np.float64)


def _closest(
    candidate: _Reduced, reference: _Reduced, mirror: bool
) -> tuple[_Comparison, bool]:
    """Compare the candidate as stored, and flipped when the option asks for it.

    :return: The comparison of the closer version, and whether it is the flipped one.
    """
    straight = _compare(candidate.picture, reference.picture)
    if not mirror:
        return straight, False
    flipped = _compare(candidate.picture[:, ::-1, :], reference.picture)
    # > A tie of the rounded distances keeps the picture as it was stored.
    if flipped.distance < straight.distance:
        return flipped, True
    return straight, False


def _compare(candidate: _Picture, reference: _Picture) -> _Comparison:
    """Return the distance, and the largest local change with its field."""
    shape = _shape_part(_luminance(candidate), _luminance(reference))
    distance = round(shape + _color_part(candidate, reference), 4) + 0.0
    difference = np.abs(candidate - reference).mean(axis=2)
    fields = difference.reshape(
        _FIELDS_PER_SIDE,
        _CELLS_PER_FIELD_SIDE,
        _FIELDS_PER_SIDE,
        _CELLS_PER_FIELD_SIDE,
    ).mean(axis=(1, 3))
    # > np.argmax returns the first largest field, so a tie goes to reading order.
    row, column = divmod(int(np.argmax(fields)), _FIELDS_PER_SIDE)
    local = round(float(fields[row, column]) / _CHANNEL_MAX, 4) + 0.0
    return _Comparison(distance, local, column, row)


def _luminance(picture: _Picture) -> _Picture:
    """Return the luminance of a picture, averaged over 2 x 2 blocks."""
    luminance = (
        0.299 * picture[:, :, 0] + 0.587 * picture[:, :, 1] + 0.114 * picture[:, :, 2]
    )
    return luminance.reshape(_SHAPE_SIDE, 2, _SHAPE_SIDE, 2).mean(axis=(1, 3))


def _shape_part(candidate: _Picture, reference: _Picture) -> float:
    """Return 1 minus the Pearson correlation, from 0 to 2, of two luminance grids.

    Two flat grids count as equal, and a flat grid against a structured one as far.
    """
    candidate_values = candidate.ravel()
    reference_values = reference.ravel()
    candidate_is_flat = float(np.std(candidate_values)) < _FLAT_DEVIATION
    reference_is_flat = float(np.std(reference_values)) < _FLAT_DEVIATION
    if candidate_is_flat and reference_is_flat:
        return 0.0
    if candidate_is_flat or reference_is_flat:
        return 1.0
    centered_candidate = candidate_values - candidate_values.mean()
    centered_reference = reference_values - reference_values.mean()
    correlation = float(
        np.dot(centered_candidate, centered_reference)
        / math.sqrt(
            np.dot(centered_candidate, centered_candidate)
            * np.dot(centered_reference, centered_reference)
        )
    )
    return 1.0 - min(1.0, max(-1.0, correlation))


def _color_part(candidate: _Picture, reference: _Picture) -> float:
    """Return the mean absolute difference of the colors, from 0 to 1.

    Both pictures are first reduced to blocks of 8 x 8 cells, so that fine detail and
    compression artifacts average out. Only then is the difference taken.
    """
    difference = np.abs(_blocks(candidate) - _blocks(reference))
    return float(difference.mean()) / _CHANNEL_MAX


def _blocks(picture: _Picture) -> _Picture:
    """Return the mean color of each block of 8 x 8 cells, as 8 x 8 x 3."""
    return picture.reshape(
        _COLOR_BLOCK_SIDE,
        _SIDE // _COLOR_BLOCK_SIDE,
        _COLOR_BLOCK_SIDE,
        _SIDE // _COLOR_BLOCK_SIDE,
        3,
    ).mean(axis=(1, 3))


def _place(column: int, row: int, width: int, height: int) -> list[int]:
    """Return the field as a box in reference pixels, right and bottom exclusive."""
    return [
        math.floor(column * width / _FIELDS_PER_SIDE),
        math.floor(row * height / _FIELDS_PER_SIDE),
        math.ceil((column + 1) * width / _FIELDS_PER_SIDE),
        math.ceil((row + 1) * height / _FIELDS_PER_SIDE),
    ]
