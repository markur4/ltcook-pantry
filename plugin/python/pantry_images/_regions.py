"""Where an edit may change pixels, how strongly, and how the edit meets the base.

The editing functions share these rules. Coordinates follow the other image functions:

* A **box** is ``(left, top, right, bottom)`` in pixel edges, right and bottom
  exclusive, so ``(5, 3, 11, 7)`` covers columns 5 to 10 and rows 3 to 6.
* A **point** is ``(x, y)`` in pixel indices: ``(8, 4)`` is the center of the pixel in
  column 8 and row 4. Fractions lie between pixel centers.
* A **polygon** is a tuple of three or more points. It covers every pixel on its
  outline and inside it, as Pillow draws it, so the square with the corners ``(2, 2)``
  and ``(5, 5)`` covers 4 × 4 pixels.

Weights are float64 arrays of the image's height and width with values from 0, the
base stays, to 1, the edit replaces it. A protected pixel always keeps the base's
bytes, whatever its weight.
"""

from typing import TypeGuard, cast

import numpy as np
from numpy.typing import NDArray
from PIL import Image, ImageDraw
from scipy import ndimage

from ._pixels import Box, ImageRefusal, region

Point = tuple[float, float]
Polygon = tuple[Point, ...]
Region = Box | Polygon

Weights = NDArray[np.float64]
Flags = NDArray[np.bool_]


def is_box(value: Region) -> TypeGuard[Box]:
    """Tell a box, four integers, from a polygon, a tuple of points."""
    return len(value) == 4 and all(type(edge) is int for edge in value)


def region_flags(size: tuple[int, int], shape: Region) -> Flags:
    """Mark the pixels that a box or a polygon covers.

    :param size: Width and height of the image.
    :param shape: A box inside the image, or a polygon, which may reach beyond it.
    :raises ImageRefusal: The box is empty or lies partly outside the image.
    """
    width, height = size
    flags = np.zeros((height, width), dtype=np.bool_)
    if is_box(shape):
        left, top, right, bottom = region(shape, size)
        flags[top:bottom, left:right] = True
        return flags
    canvas = Image.new("L", size, 0)
    # > The outline counts, so that a polygon through pixel centers covers those pixels.
    ImageDraw.Draw(canvas).polygon(list(cast(Polygon, shape)), fill=1, outline=1)
    return np.asarray(canvas, dtype=np.bool_)


def union_flags(size: tuple[int, int], shapes: tuple[Region, ...]) -> Flags:
    """Mark the pixels that any of the shapes covers."""
    width, height = size
    flags = np.zeros((height, width), dtype=np.bool_)
    for shape in shapes:
        flags |= region_flags(size, shape)
    return flags


def expanded(flags: Flags, pixels: int) -> Flags:
    """Widen the marked pixels by a round margin.

    A pixel is marked when its center is at most ``pixels`` pixels, in a straight
    line, from the center of a marked pixel. The image border ends the margin.

    :param pixels: The width of the margin. 0 keeps the marks as they are.
    """
    # > No pixel farther than this from the marks along an axis can be marked.
    window = _bounds(flags, margin=pixels)
    if pixels <= 0 or window is None:
        return flags.copy()
    result = np.zeros(flags.shape, dtype=np.bool_)
    # > The distance from each pixel to the nearest marked one, 0 on a mark.
    distance = ndimage.distance_transform_edt(~flags[window])
    result[window] = np.asarray(distance, dtype=np.float64) <= pixels
    return result


def allowed_weights(
    size: tuple[int, int],
    *,
    box: Box | None = None,
    polygon: Polygon | None = None,
    mask: Image.Image | None = None,
) -> Weights:
    """Return the weights of the region that an edit may change.

    Each given limit narrows the region, so a box and a polygon together allow only
    their overlap. Without any, the whole image is allowed.

    :param mask: A gray image of the same size: 0 keeps the base, 255 takes the edit,
        and values between take a part of it. A mask with alpha is multiplied by it,
        so a shape on a transparent ground cuts itself out.
    :raises ImageRefusal: The mask has another size, or the box lies outside.
    """
    width, height = size
    weights = np.ones((height, width), dtype=np.float64)
    if box is not None:
        weights *= region_flags(size, box)
    if polygon is not None:
        weights *= region_flags(size, polygon)
    if mask is not None:
        if mask.size != size:
            raise ImageRefusal(
                f"The mask is {mask.width} × {mask.height}"
                f" but the image is {width} × {height}"
            )
        if mask.mode in ("RGBA", "LA"):
            # > A shape on a transparent ground: alpha cuts it out, whatever color it hides.
            gray_alpha = np.asarray(mask.convert("LA"), dtype=np.float64) / 255
            weights *= gray_alpha[..., 0] * gray_alpha[..., 1]
        else:
            gray = mask if mask.mode == "L" else mask.convert("L")
            weights *= np.asarray(gray, dtype=np.float64) / 255
    return weights


def feathered(weights: Weights, protected: Flags, radius: float) -> Weights:
    """Soften the edge of the allowed region inward, and clear protected pixels.

    The weight ramps up from the region's edge to its full value ``radius`` pixels
    inside, with a smoothstep curve, so no pixel outside the region changes. A
    protected pixel counts as outside, so the edit fades out before it as well. The
    image border is no edge: nothing lies beyond it to blend with, so a region that
    covers the whole image keeps its weights.

    :param radius: The width of the ramp in pixels. 0 keeps a hard edge.
    """
    inside = (weights > 0) & ~protected
    # > Without a pixel outside, the distance transform would measure from beyond a corner.
    if radius <= 0 or inside.all():
        return np.where(inside, weights, 0).astype(np.float64)
    result = np.zeros(weights.shape, dtype=np.float64)
    window = _bounds(inside, margin=1)
    if window is None:
        return result
    # > A ring of one pixel around the region lies outside it, and for every pixel beyond
    # > the ring a pixel of the ring is at least as near. So the distances in this window
    # > are those of the whole image, at the cost of the region's size.
    part = inside[window]
    # > The distance from each pixel inside to the nearest pixel outside, 1 at the edge.
    distance = ndimage.distance_transform_edt(part)
    ramp = np.clip((np.asarray(distance, dtype=np.float64) - 0.5) / radius, 0, 1)
    smooth = ramp * ramp * (3 - 2 * ramp)
    result[window] = np.where(part, weights[window] * smooth, 0)
    return result


def _bounds(flags: Flags, margin: int = 0) -> tuple[slice, slice] | None:
    """Return the rows and columns that hold every set flag, or ``None`` without any.

    :param margin: Pixels to add on each side, as far as the image reaches.
    """
    rows = np.flatnonzero(flags.any(axis=1))
    if rows.size == 0:
        return None
    columns = np.flatnonzero(flags.any(axis=0))
    height, width = flags.shape
    return (
        slice(max(int(rows[0]) - margin, 0), min(int(rows[-1]) + 1 + margin, height)),
        slice(
            max(int(columns[0]) - margin, 0), min(int(columns[-1]) + 1 + margin, width)
        ),
    )


def blend(
    base: Image.Image,
    layer: Image.Image,
    weights: Weights,
    protected: Flags,
    *,
    over: bool = False,
) -> Image.Image:
    """Bring an edited layer into the base by the weights, and keep protected pixels.

    A pixel with weight 0, and every protected pixel, keeps the base's bytes exactly. A
    pixel with weight 1 takes the layer's bytes exactly. Between, the pixel is mixed
    and rounded half to even.

    :param base: The image to edit, in mode L, RGB or RGBA. The result has its mode.
    :param layer: The edit, of the same size. It is converted to the base's mode,
        unless ``over`` uses its alpha.
    :param over: Lay the layer over the base as a patch: its alpha multiplies the
        weight and the base shows through, as in Porter and Duff's "over". Without it,
        the layer replaces the base, alpha included, as a warp or a filter does.
    """
    if base.size != layer.size or weights.shape != (base.height, base.width):
        raise ValueError("The base, the layer and the weights must have one size")
    original = np.asarray(base, dtype=np.uint8)
    result = original.copy()
    window = _bounds((weights > 0) & ~protected)
    if window is None:
        return Image.fromarray(result, base.mode)
    # > Each pixel is mixed on its own, so only the region's box is computed, in float64.
    rows, columns = window
    box = (columns.start, rows.start, columns.stop, rows.stop)
    part_weights = weights[window]
    base_array = original[window].astype(np.float64)
    has_alpha = base.mode == "RGBA"
    exact: NDArray[np.uint8] | None = None
    if over:
        source = layer.crop(box)
        source = source.convert("RGBA") if source.mode != "RGBA" else source
        rgba = np.asarray(source, dtype=np.float64)
        strength = part_weights * rgba[..., 3] / 255
        color = _colors_in_mode(source, base.mode)
        mixed = _over(base_array, color, strength, has_alpha)
    else:
        strength = part_weights
        target = layer.crop(box)
        target = target if target.mode == base.mode else target.convert(base.mode)
        exact = np.asarray(target, dtype=np.uint8)
        mixed = _replace(
            base_array, np.asarray(target, dtype=np.float64), strength, has_alpha
        )
    part = np.clip(np.rint(mixed), 0, 255).astype(np.uint8)
    if exact is not None:
        # > Exact layer bytes at full weight, also the hidden color of a transparent pixel.
        full = strength >= 1
        part[full] = exact[full]
    # > Exact bytes where nothing changes, so float arithmetic cannot touch them.
    keep = (strength <= 0) | protected[window]
    part[keep] = original[window][keep]
    result[window] = part
    return Image.fromarray(result, base.mode)


def _colors_in_mode(layer: Image.Image, mode: str) -> NDArray[np.float64]:
    """Return the layer's color channels in the base's mode, without alpha."""
    if mode == "L":
        return np.asarray(layer.convert("L"), dtype=np.float64)
    rgb = np.asarray(layer.convert("RGB"), dtype=np.float64)
    if mode == "RGB":
        return rgb
    alpha = np.asarray(layer, dtype=np.float64)[..., 3:4]
    return np.concatenate([rgb, alpha], axis=2)


def _over(
    base: NDArray[np.float64],
    color: NDArray[np.float64],
    strength: NDArray[np.float64],
    has_alpha: bool,
) -> NDArray[np.float64]:
    """Lay colors over the base with a per-pixel strength from 0 to 1."""
    if not has_alpha:
        weight = strength if base.ndim == 2 else strength[..., None]
        return base + weight * (color - base)
    base_alpha = base[..., 3] / 255
    out_alpha = strength + base_alpha * (1 - strength)
    weight_layer = strength[..., None]
    weight_base = (base_alpha * (1 - strength))[..., None]
    safe = np.where(out_alpha > 0, out_alpha, 1)[..., None]
    rgb = (color[..., :3] * weight_layer + base[..., :3] * weight_base) / safe
    return np.concatenate([rgb, (out_alpha * 255)[..., None]], axis=2)


def _replace(
    base: NDArray[np.float64],
    layer: NDArray[np.float64],
    strength: NDArray[np.float64],
    has_alpha: bool,
) -> NDArray[np.float64]:
    """Mix the layer into the base, with colors weighted by alpha where there is one."""
    weight = strength if base.ndim == 2 else strength[..., None]
    if not has_alpha:
        return base + weight * (layer - base)
    # > Premultiplied mixing, so the color of a transparent pixel does not bleed.
    alpha = base[..., 3:4] + weight * (layer[..., 3:4] - base[..., 3:4])
    premultiplied = base[..., :3] * base[..., 3:4] + weight * (
        layer[..., :3] * layer[..., 3:4] - base[..., :3] * base[..., 3:4]
    )
    safe = np.where(alpha > 0, alpha, 1)
    # < Where both are transparent, the hidden colors mix as they are.
    straight = base[..., :3] + weight * (layer[..., :3] - base[..., :3])
    rgb = np.where(alpha > 0, premultiplied / safe, straight)
    return np.concatenate([rgb, alpha], axis=2)


def change_report(
    base: Image.Image, result: Image.Image, weights: Weights, protected: Flags
) -> dict[str, object]:
    """Count what an edit changed, and check that it stayed in its region.

    The counts compare every byte of each pixel, alpha included. A pixel outside the
    region, where the weight is 0, and a protected pixel should never change, so
    ``outside_changed_pixels`` counts both, as a check of the edit and not a choice.

    :return: ``changed_pixels``, ``changed_bounds`` as a box or ``None``,
        ``outside_changed_pixels``, ``allowed_pixels`` with a weight above 0, and
        ``protected_pixels``.
    """
    before = np.asarray(base)
    after = np.asarray(result)
    differs = before != after
    if differs.ndim == 3:
        differs = differs.any(axis=2)
    rows = np.flatnonzero(differs.any(axis=1))
    columns = np.flatnonzero(differs.any(axis=0))
    bounds = (
        [int(columns[0]), int(rows[0]), int(columns[-1]) + 1, int(rows[-1]) + 1]
        if rows.size
        else None
    )
    allowed = weights > 0
    return {
        "changed_pixels": int(differs.sum()),
        "changed_bounds": bounds,
        "outside_changed_pixels": int((differs & (~allowed | protected)).sum()),
        "allowed_pixels": int(allowed.sum()),
        "protected_pixels": int(protected.sum()),
    }
