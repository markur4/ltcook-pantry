"""The request side of the composite operation: it checks options and runs it."""

from dataclasses import asdict
from typing import Any

import numpy as np
from PIL import Image

from ._pixels import Box
from ._protocol import (
    Outcome,
    Problem,
    check_options,
    decode_input,
    edit_outcome,
    parse_box,
    parse_choice,
    parse_flag,
    parse_number,
    parse_polygon,
    parse_regions,
)
from .composite import Composite, composite

_OPTIONS = {
    "box",
    "patchBox",
    "rotate",
    "polygon",
    "protect",
    "feather",
    "opacity",
    "stretch",
    "blend",
    "show",
}

# > The picture shows at least this many pixels around the box.
_LEAST_MARGIN = 8
_GAP = 4
_GAP_COLOR = (255, 0, 255, 255)


def composite_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Run the composite operation on a base, a patch and an optional mask.

    With ``show`` the outcome also holds a picture: the result around the box beside
    the weights, and the result names that region as ``shown_box``.
    """
    check_options(options, _OPTIONS, "composite")
    if len(payloads) not in (2, 3):
        raise Problem(
            "The composite operation takes a base and a patch, and optionally a mask,"
            f" and received {len(payloads)}."
        )
    box = parse_box(options.get("box"), "box")
    if box is None:
        raise Problem("The option box is needed: [left, top, right, bottom].")
    patch_box = parse_box(options.get("patchBox"), "patchBox")
    rotate = parse_number(
        options.get("rotate"), "rotate", default=0.0, low=-360, high=360
    )
    polygon = parse_polygon(options.get("polygon"), "polygon")
    protect = parse_regions(options.get("protect"), "protect")
    feather = parse_number(
        options.get("feather"), "feather", default=0.0, low=0, high=256
    )
    opacity = parse_number(
        options.get("opacity"), "opacity", default=1.0, low=0, high=1
    )
    stretch = parse_flag(options.get("stretch"), "stretch")
    blend_mode = parse_choice(options.get("blend"), "blend", ("over", "replace"))
    show = parse_flag(options.get("show"), "show")

    decoded = [decode_input(data, index) for index, data in enumerate(payloads)]
    base = decoded[0].image
    mask = decoded[2].image if len(decoded) == 3 else None
    if mask is not None and mask.size != base.size:
        raise Problem(
            f"The mask is {mask.width} × {mask.height}"
            f" but the base is {base.width} × {base.height}.",
            image=2,
        )
    done = composite(
        base,
        decoded[1].image,
        box=box,
        patch_box=patch_box,
        rotate=rotate,
        polygon=polygon,
        mask=mask,
        protect=protect,
        feather=feather,
        opacity=opacity,
        stretch=stretch,
        blend_mode=blend_mode,
    )
    extra: dict[str, Any] = {
        "placement": asdict(done.placement),
        "patch_converted": done.patch_converted,
    }
    picture = None
    if show:
        picture, shown = _picture(done)
        extra["shown_box"] = list(shown)
    return edit_outcome(done.image, done.change, decoded, extra=extra, picture=picture)


def _picture(done: Composite) -> tuple[Image.Image, Box]:
    """Put the result around the box beside its weights, white for the patch.

    :return: The picture and the region of the image that both halves show.
    """
    left, top, right, bottom = done.placement.box
    # > A turned patch reaches beyond its box, so the region follows the weights too.
    columns = np.flatnonzero(done.weights.any(axis=0))
    rows = np.flatnonzero(done.weights.any(axis=1))
    if rows.size:
        left, right = min(left, int(columns[0])), max(right, int(columns[-1]) + 1)
        top, bottom = min(top, int(rows[0])), max(bottom, int(rows[-1]) + 1)
    margin = max(_LEAST_MARGIN, max(right - left, bottom - top) // 4)
    shown = (
        max(0, left - margin),
        max(0, top - margin),
        min(done.image.width, right + margin),
        min(done.image.height, bottom + margin),
    )
    left, top, right, bottom = shown
    width, height = right - left, bottom - top
    weights = np.rint(done.weights[top:bottom, left:right] * 255).astype(np.uint8)
    canvas = Image.new("RGBA", (2 * width + _GAP, height), _GAP_COLOR)
    canvas.paste(done.image.crop(shown).convert("RGBA"), (0, 0))
    canvas.paste(Image.fromarray(weights).convert("RGBA"), (width + _GAP, 0))
    return canvas, shown
