"""The mask operation: it checks the options and draws the edit mask of the shapes.

The weights follow one order: unite the regions, expand them, take the protected
pixels out, then feather inward. Shapes and feathering are those of the editing
operations, so a mask and an edit of the same shapes agree to the pixel.
"""

from typing import Any

import numpy as np
from PIL import Image

from ._codec import encode_png
from ._pixels import ImageRefusal, region
from ._protocol import (
    Outcome,
    Problem,
    check_options,
    decode_input,
    fit_picture,
    input_facts,
    is_int,
    parse_flag,
    parse_number,
    parse_regions,
)
from ._regions import Region, expanded, feathered, is_box, union_flags

_OPTIONS = {"regions", "expand", "protect", "feather", "binary"}
_MOST_EXPAND = 256


def mask_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Run the mask operation on the reference image, of which only the size counts.

    The answer images are the gray mask, then the black-and-white one when
    ``binary`` asks for it, then the gray mask shrunk to fit the answer limit.
    """
    check_options(options, _OPTIONS, "mask")
    if len(payloads) != 1:
        raise Problem("The mask operation takes exactly one image.")
    regions = parse_regions(options.get("regions"), "regions")
    if not regions:
        raise Problem("The option regions needs at least one box or polygon.")
    expand = options.get("expand", 0)
    if not is_int(expand) or not 0 <= expand <= _MOST_EXPAND:
        raise Problem(
            f"The option expand must be an integer between 0 and {_MOST_EXPAND}."
        )
    protect = parse_regions(options.get("protect"), "protect")
    feather = parse_number(
        options.get("feather"), "feather", default=0.0, low=0, high=256
    )
    binary = parse_flag(options.get("binary"), "binary")

    item = decode_input(payloads[0], 0)
    size = item.image.size
    _check_boxes(regions, "regions", size)
    _check_boxes(protect, "protect", size)
    selected = expanded(union_flags(size, regions), expand)
    if not selected.any():
        raise Problem(f"The regions lie outside the image, which is {_sized(size)}.")
    protected = union_flags(size, protect)
    allowed = selected & ~protected
    if not allowed.any():
        count = int(selected.sum())
        raise Problem(
            f"`protect` covers all of the selected pixels ({count:,}),"
            " so none is left to allow."
        )
    weights = feathered(allowed.astype(np.float64), protected, feather)
    # > rint rounds half to even. What counts as allowed is what the file holds.
    gray = np.rint(weights * 255).astype(np.uint8)
    support = gray > 0
    if not support.any():
        raise Problem(
            f"`feather` {feather:g} is too wide for this region: every weight rounds"
            " to 0. Use a smaller value."
        )

    mask = Image.fromarray(gray)
    black_and_white = Image.fromarray(support.astype(np.uint8) * 255)
    allowed_pixels = int(support.sum())
    full_pixels = int((gray == 255).sum())
    shown, factor = fit_picture(mask)
    result: dict[str, Any] = {
        "size": list(size),
        "allowed_pixels": allowed_pixels,
        "full_pixels": full_pixels,
        "partial_pixels": allowed_pixels - full_pixels,
        "bounds": list(black_and_white.getbbox() or ()),
        "protected_pixels": int((selected & protected).sum()),
        "picture": {"size": list(shown.size), "factor": round(factor, 4)},
        "inputs": [input_facts(item)],
    }
    encoded = encode_png(mask)
    images = [encoded]
    if binary:
        images.append(encode_png(black_and_white))
    images.append(encoded if shown is mask else encode_png(shown))
    return Outcome(result, tuple(images))


def _check_boxes(
    shapes: tuple[Region, ...], name: str, size: tuple[int, int]
) -> None:
    """Refuse a box that leaves the image, and name it. A polygon may leave it."""
    for index, shape in enumerate(shapes):
        if not is_box(shape):
            continue
        try:
            region(shape, size)
        except ImageRefusal:
            raise Problem(
                f"The {name}[{index}] {list(shape)} must be a nonempty box inside the"
                f" image, which is {_sized(size)}. Right and bottom are exclusive."
            ) from None


def _sized(size: tuple[int, int]) -> str:
    """Write a size as the other sentences do."""
    return f"{size[0]} × {size[1]}"
