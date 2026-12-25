"""The request side of the transfer_detail operation: its options and pictures.

The images arrive in the order base, source and, when there is one, mask.
"""

from typing import Any

from PIL import Image

from ._pixels import Box
from ._protocol import (
    MAX_ANSWER_SIDE,
    Outcome,
    Problem,
    check_options,
    decode_input,
    edit_outcome,
    parse_box,
    parse_choice,
    parse_flag,
    parse_number,
    parse_point,
    parse_polygon,
    parse_regions,
)
from .detail import CHANNELS, MODES, transfer_detail
from .montage import Panel, montage

_OPTIONS = {
    "offset",
    "box",
    "polygon",
    "protect",
    "feather",
    "radius",
    "fineRadius",
    "strength",
    "mode",
    "channels",
    "show",
}

# > The least context around the region in the picture of `show`, in pixels.
_AROUND = 8


def transfer_detail_operation(
    payloads: list[bytes], options: dict[str, Any]
) -> Outcome:
    """Run the transfer_detail operation on base, source and an optional mask.

    With ``show`` the outcome also holds a picture of the base and the result around
    the region, side by side.
    """
    if len(payloads) not in (2, 3):
        raise Problem(
            "The transfer_detail operation takes a base and a source, or three images"
            f" with a mask, and received {len(payloads)}."
        )
    check_options(options, _OPTIONS, "transfer_detail")
    offset = options.get("offset")
    point = (0.0, 0.0) if offset is None else parse_point(offset, "offset")
    box = parse_box(options.get("box"), "box")
    polygon = parse_polygon(options.get("polygon"), "polygon")
    protect = parse_regions(options.get("protect"), "protect")
    feather = parse_number(options.get("feather"), "feather", default=0)
    radius = parse_number(options.get("radius"), "radius", default=2)
    fine_radius = parse_number(options.get("fineRadius"), "fineRadius", default=0)
    strength = parse_number(options.get("strength"), "strength", default=1)
    mode = parse_choice(options.get("mode"), "mode", MODES)
    channels = parse_choice(options.get("channels"), "channels", CHANNELS)
    show = parse_flag(options.get("show"), "show")

    decoded = [decode_input(data, index) for index, data in enumerate(payloads)]
    base, source = decoded[0].image, decoded[1].image
    transfer = transfer_detail(
        base,
        source,
        offset=point,
        box=box,
        polygon=polygon,
        mask=decoded[2].image if len(decoded) == 3 else None,
        protect=protect,
        feather=feather,
        radius=radius,
        fine_radius=fine_radius,
        strength=strength,
        mode=mode,
        channels=channels,
    )
    return edit_outcome(
        transfer.image,
        transfer.change,
        decoded,
        extra={"detail": transfer.facts},
        picture=_comparison(base, transfer.image, transfer.bounds) if show else None,
    )


def _comparison(before: Image.Image, after: Image.Image, region: Box) -> Image.Image:
    """Put the base and the result around the region side by side, with captions."""
    left, top, right, bottom = region
    around = max(_AROUND, max(right - left, bottom - top) // 8)
    box = (
        max(0, left - around),
        max(0, top - around),
        min(before.width, right + around),
        min(before.height, bottom + around),
    )
    width, height = box[2] - box[0], box[3] - box[1]
    # > Never enlarged to fit, and never so small that a side vanishes.
    scale = min(1.0, MAX_ANSWER_SIDE / max(2 * width, height))
    scale = max(scale, 1 / min(width, height))
    panels = [Panel(before, "base"), Panel(after, "result")]
    return montage(panels, box=box, scale=scale).image
