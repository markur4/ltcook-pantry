"""Place a patch into a box of a base image, and change nothing else.

Coordinates and weights follow :mod:`pantry_images._regions`. A patch of the box's
size is copied pixel by pixel. Any other patch is resized with a Lanczos filter, and a
rotation samples it bilinearly. Both work on colors premultiplied by alpha, so that
the hidden color of a transparent pixel leaves no fringe.
"""

import math
from dataclasses import dataclass

import numpy as np
from PIL import Image
from scipy import ndimage

from ._pixels import Box, ImageRefusal, image_size, region
from ._regions import (
    Flags,
    Polygon,
    Region,
    Weights,
    allowed_weights,
    blend,
    change_report,
    feathered,
    region_flags,
    union_flags,
)

# > A turned corner this close to the image border counts as on it, not beyond it.
_CORNER_TOLERANCE = 1e-6


@dataclass(frozen=True, slots=True)
class Placement:
    """Where the patch went and what that did to its pixels."""

    source_box: Box
    """The part of the patch that was placed."""
    box: Box
    """Its destination in the base, before any rotation."""
    scale: tuple[float, float]
    """The size of the box divided by the size of the source, as ``(x, y)``."""
    rotate: float
    """Degrees counterclockwise about the center of the box."""
    resampled: bool
    """Whether pixels were computed by a filter instead of copied."""
    clipped: bool
    """Whether the turned patch reaches beyond the base, where it was cut off."""
    blend: str
    """``over`` or ``replace``, as :func:`composite` describes them."""


@dataclass(frozen=True, slots=True)
class Composite:
    """The new image and the facts about how it was made."""

    image: Image.Image
    """The base with the patch, in the mode of the base."""
    change: dict[str, object]
    """What :func:`change_report` counted."""
    placement: Placement
    patch_converted: bool
    """Whether a color patch became gray, because the base is gray."""
    weights: Weights
    """How strongly each pixel of the base took the patch, with the patch's alpha."""


def composite(
    base: Image.Image,
    patch: Image.Image,
    *,
    box: Box,
    patch_box: Box | None = None,
    rotate: float = 0.0,
    polygon: Polygon | None = None,
    mask: Image.Image | None = None,
    protect: tuple[Region, ...] = (),
    feather: float = 0.0,
    opacity: float = 1.0,
    stretch: bool = False,
    blend_mode: str = "over",
) -> Composite:
    """Lay a patch over a box of the base and return the result as a new image.

    With ``blend_mode`` ``over`` the patch is laid over the base, so where it is
    transparent the base shows through. With ``replace`` its pixels, alpha included,
    take the place of the base's, as when a crop of the base goes back where it came
    from. Pixels outside the placed patch, outside ``polygon`` or ``mask``, and
    inside ``protect`` keep the base's bytes. Neither input is changed.

    :param base: The image to edit, in mode L, RGB or RGBA.
    :param patch: The image to place, in mode L, RGB or RGBA.
    :param box: The destination in the base, which must lie inside it.
    :param patch_box: The part of the patch to place. The whole patch when missing.
    :param rotate: Degrees counterclockwise about the center of the box.
    :param polygon: Limits the change to the pixels that the polygon covers.
    :param mask: A gray image of the base's size: 0 keeps the base, 255 takes the patch.
    :param protect: Boxes and polygons whose pixels keep their bytes.
    :param feather: The width in pixels over which the edge of the region is softened.
    :param opacity: How much of the patch to take, from 0 to 1.
    :param stretch: Allow a box whose shape differs from the shape of the source.
    :param blend_mode: ``over`` or ``replace``. ``replace`` needs ``rotate`` 0, because
        the turned edges of a patch are partly transparent.
    :raises ImageRefusal: A box leaves its image, the shape would change without
        ``stretch``, a number is out of range, ``replace`` meets a rotation, or no
        pixel is left to change.
    """
    size = image_size(base)
    source = _inside(patch_box, image_size(patch), "patchBox", "the patch")
    target = _inside(box, size, "box", "the base")
    _check_numbers(rotate, feather, opacity)
    if not stretch:
        _check_shape(source, target)

    turned = rotate % 360 != 0
    if blend_mode not in ("over", "replace"):
        raise ImageRefusal("The blend value must be over or replace.")
    if blend_mode == "replace" and turned:
        raise ImageRefusal(
            "blend replace takes the patch's pixels as they are, so it needs rotate 0."
            " Use blend over to turn a patch."
        )
    piece, exact = _resized(patch, source, target)
    if turned:
        layer, footprint, clipped = _turned(piece, target, size, rotate)
    else:
        layer = Image.new("RGBA", size)
        layer.paste(piece, target[:2])
        footprint, clipped = region_flags(size, target), False

    allowed = allowed_weights(size, polygon=polygon, mask=mask) * footprint
    if not (allowed > 0).any():
        raise ImageRefusal(
            "No pixel is left to change: the polygon or the mask does not overlap the"
            " placed patch. Move the box, or widen the polygon or the mask."
        )
    protected = _protected(size, protect)
    weights = feathered(allowed, protected, feather) * opacity
    over = blend_mode == "over"
    result = blend(base, layer, weights, protected, over=over)
    # > Laid over, the patch's alpha weakens each pixel; replacing, it does not.
    alpha = np.asarray(layer.getchannel("A"), dtype=np.float64) / 255 if over else 1.0
    placement = Placement(
        source_box=source,
        box=target,
        scale=(
            (target[2] - target[0]) / (source[2] - source[0]),
            (target[3] - target[1]) / (source[3] - source[1]),
        ),
        rotate=rotate,
        resampled=turned or not exact,
        clipped=clipped,
        blend=blend_mode,
    )
    return Composite(
        image=result,
        change=change_report(base, result, allowed, protected),
        placement=placement,
        patch_converted=base.mode == "L" and patch.mode != "L",
        weights=weights * alpha,
    )


def _inside(box: Box | None, size: tuple[int, int], name: str, owner: str) -> Box:
    """Resolve a box of one image, or refuse it with the name of its option."""
    try:
        return region(box, size)
    except ImageRefusal:
        raise ImageRefusal(
            f"The {name} {list(box or ())} must be nonempty and inside {owner},"
            f" which is {size[0]} × {size[1]}. Right and bottom are exclusive."
        ) from None


def _protected(size: tuple[int, int], protect: tuple[Region, ...]) -> Flags:
    """Mark the protected pixels, or refuse a region with the name of its option."""
    try:
        return union_flags(size, protect)
    except ImageRefusal:
        raise ImageRefusal(
            "Each box in protect must be nonempty and inside the base,"
            f" which is {size[0]} × {size[1]}. Right and bottom are exclusive."
        ) from None


def _check_numbers(rotate: float, feather: float, opacity: float) -> None:
    """Refuse a number that no placement can use."""
    if not math.isfinite(rotate):
        raise ImageRefusal("The rotate value must be a finite number of degrees.")
    if not (math.isfinite(feather) and feather >= 0):
        raise ImageRefusal("The feather value must be 0 or more pixels.")
    if not 0 <= opacity <= 1:
        raise ImageRefusal("The opacity value must be between 0 and 1.")


def _check_shape(source: Box, box: Box) -> None:
    """Refuse a box that stretches the patch by more than a pixel of rounding.

    :raises ImageRefusal: The message names the largest box of the patch's shape in the
        middle of the given one.
    """
    source_width, source_height = source[2] - source[0], source[3] - source[1]
    width, height = box[2] - box[0], box[3] - box[1]
    off = min(
        abs(width - height * source_width / source_height),
        abs(height - width * source_height / source_width),
    )
    if off <= 1:
        return
    factor = min(width / source_width, height / source_height)
    kept_width = max(1, round(source_width * factor))
    kept_height = max(1, round(source_height * factor))
    left = box[0] + (width - kept_width) // 2
    top = box[1] + (height - kept_height) // 2
    kept = [left, top, left + kept_width, top + kept_height]
    raise ImageRefusal(
        f"The box is {width} × {height} but the patch region is"
        f" {source_width} × {source_height}, so the patch would be stretched."
        f" Use box {kept}, which keeps its shape, or pass stretch: true."
    )


def _resized(patch: Image.Image, source: Box, box: Box) -> tuple[Image.Image, bool]:
    """Bring the source region of the patch to the size of the box, in RGBA.

    :return: The piece, and whether its pixels are copies.
    """
    size = (box[2] - box[0], box[3] - box[1])
    if size == (source[2] - source[0], source[3] - source[1]):
        return patch.crop(source).convert("RGBA"), True
    # > Pillow premultiplies RGBA by alpha while it resizes, which the tests check.
    rgba = patch.convert("RGBA")
    return rgba.resize(size, Image.Resampling.LANCZOS, box=source), False


def _turned(
    piece: Image.Image, box: Box, size: tuple[int, int], rotate: float
) -> tuple[Image.Image, Flags, bool]:
    """Turn the piece about the center of its box onto a layer of the base's size.

    Each pixel center of the base is turned back into the piece and sampled there.

    :return: The layer, the pixels that the turned rectangle covers, and whether the
        rectangle reaches beyond the base.
    """
    left, top, right, bottom = box
    width, height = right - left, bottom - top
    center_x, center_y = (left + right) / 2, (top + bottom) / 2
    angle = math.radians(rotate)
    cos, sin = math.cos(angle), math.sin(angle)
    # > Counterclockwise on screen, where y points down.
    corners = [
        (center_x + dx * cos + dy * sin, center_y - dx * sin + dy * cos)
        for dx in (-width / 2, width / 2)
        for dy in (-height / 2, height / 2)
    ]
    low_x, high_x = min(x for x, _ in corners), max(x for x, _ in corners)
    low_y, high_y = min(y for _, y in corners), max(y for _, y in corners)
    clipped = (
        min(low_x, low_y) < -_CORNER_TOLERANCE
        or high_x > size[0] + _CORNER_TOLERANCE
        or high_y > size[1] + _CORNER_TOLERANCE
    )
    # > Only the pixels near the turned rectangle are sampled.
    x0, x1 = max(0, math.floor(low_x) - 1), min(size[0], math.ceil(high_x) + 1)
    y0, y1 = max(0, math.floor(low_y) - 1), min(size[1], math.ceil(high_y) + 1)
    dx = np.arange(x0, x1, dtype=np.float64)[None, :] + 0.5 - center_x
    dy = np.arange(y0, y1, dtype=np.float64)[:, None] + 0.5 - center_y
    # > Index i of the piece is the center of its pixel i. Rounding removes the float
    # > noise of turns such as 90 degrees, which would cover a pixel by 1e-16.
    coordinates = np.round(
        np.stack(
            [
                dx * sin + dy * cos + height / 2 - 0.5,
                dx * cos - dy * sin + width / 2 - 0.5,
            ]
        ),
        9,
    )

    def sample(plane: Weights) -> Weights:
        # < Bilinear, with transparency outside the piece.
        sampled = ndimage.map_coordinates(
            plane, coordinates, order=1, mode="grid-constant", cval=0.0
        )
        return np.asarray(sampled, dtype=np.float64)

    pixels = np.asarray(piece, dtype=np.float64)
    premultiplied = pixels[..., :3] * pixels[..., 3:4] / 255
    alpha = sample(pixels[..., 3])
    colors = np.stack([sample(premultiplied[..., c]) for c in range(3)], axis=-1)
    colors = colors * 255 / np.where(alpha > 0, alpha, 1)[..., None]
    window = np.clip(np.rint(np.dstack([colors, alpha])), 0, 255).astype(np.uint8)
    layer = Image.new("RGBA", size)
    layer.paste(Image.fromarray(window), (x0, y0))
    footprint = np.zeros((size[1], size[0]), dtype=np.bool_)
    footprint[y0:y1, x0:x1] = np.rint(sample(np.ones((height, width))) * 255) > 0
    return layer, footprint, clipped
