"""Compare decoded 8-bit images at their original resolution."""

import math
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from PIL import Image

from ._pixels import Box, ImageRefusal, image_size, region

# -- Bound the extra array memory, including for very wide images.
_CHUNK_PIXELS = 262_144
_DEFAULT_MAX_PIXELS = 64_000_000


@dataclass(frozen=True, slots=True)
class DiffSummary:
    """Full-image metrics and optional exact counts inside and outside a region."""

    size: tuple[int, int]
    mode: str
    changed_pixels: int
    changed_bounds: Box | None
    worst_delta: int
    worst_position: tuple[int, int] | None
    inside_changed_pixels: int | None
    outside_changed_pixels: int | None
    outside_changed_bounds: Box | None
    threshold: int
    above_threshold_pixels: int
    mae: float
    rmse: float
    psnr: float | None


@dataclass(frozen=True, slots=True)
class Diff:
    """A machine-readable summary and, if requested, an 8-bit L heatmap."""

    summary: DiffSummary
    heatmap: Image.Image | None


def diff(
    before: Image.Image,
    after: Image.Image,
    *,
    allowed_box: Box | None = None,
    allowed_mask: Image.Image | None = None,
    threshold: int = 0,
    heatmap: bool = False,
    max_pixels: int = _DEFAULT_MAX_PIXELS,
) -> Diff:
    """Measure exact per-pixel changes and per-channel errors over the full image.

    Every channel contributes to the metrics, including alpha and RGB values
    hidden by transparency. A pixel with any differing channel counts once.
    The inputs are treated as immutable. Ties for the worst position use the
    first pixel in row-major order.

    :param before: Decoded 8-bit L, RGB or RGBA image.
    :param after: Decoded image of the same size and mode.
    :param allowed_box: Optional half-open region (left, top, right, bottom).
    :param allowed_mask: Optional same-size L image with 255 for allowed pixels
        and 0 elsewhere. Mutually exclusive with allowed_box.
    :param threshold: Integer from 0 to 255. Count pixels whose largest
        absolute channel difference is strictly greater than this value.
        Exact change counts and metrics are independent of this threshold.
    :param heatmap: Include a same-size L image of the maximum absolute channel
        difference per pixel.
    :param max_pixels: Maximum number of pixels per image, checked before
        allocating working arrays or a heatmap.
    :return: Summary with half-open changed bounds, worst delta and its (x, y)
        position, exact counts, threshold count, and MAE, RMSE and PSNR over
        all channel samples (8-bit peak value 255). Bounds, worst position and
        PSNR are None for identical images. Inside and outside counts are both
        None when no allowed region is given. The half-open bounds of the changed
        pixels outside the allowed box or mask are None when no region is given
        or when nothing changed outside it.
    :raises ValueError: Incompatible images or invalid arguments.
    """
    size = image_size(before)
    if image_size(after) != size or after.mode != before.mode:
        raise ImageRefusal("Images must have the same size and mode")
    width, height = size
    pixel_count = width * height
    if type(max_pixels) is not int or max_pixels <= 0:
        raise ImageRefusal("Pixel budget must be a positive integer")
    if pixel_count > max_pixels:
        raise ImageRefusal("Image exceeds the pixel budget")
    if type(threshold) is not int or not 0 <= threshold <= 255:
        raise ImageRefusal("Threshold must be an integer from 0 to 255")
    if type(heatmap) is not bool:
        raise ImageRefusal("Heatmap must be a boolean")
    if allowed_box is not None and allowed_mask is not None:
        raise ImageRefusal("Supply at most one allowed region")
    box = region(allowed_box, size) if allowed_box is not None else None
    if allowed_mask is not None and (
        image_size(allowed_mask) != size or allowed_mask.mode != "L"
    ):
        raise ImageRefusal("Allowed mask must be an L image of the same size")
    has_region = box is not None or allowed_mask is not None

    output = Image.new("L", size) if heatmap else None
    changed_pixels = inside_changed_pixels = above_threshold_pixels = 0
    absolute_error = squared_error = worst_delta = 0
    changed_bounds: Box | None = None
    outside_changed_bounds: Box | None = None
    worst_position: tuple[int, int] | None = None

    # -- Process rows; split exceptionally wide rows without changing tie order.
    chunk_width = min(width, _CHUNK_PIXELS)
    chunk_height = max(1, _CHUNK_PIXELS // chunk_width)
    for top in range(0, height, chunk_height):
        bottom = min(top + chunk_height, height)
        for left in range(0, width, chunk_width):
            right = min(left + chunk_width, width)
            tile = (left, top, right, bottom)
            first = np.asarray(before.crop(tile))
            second = np.asarray(after.crop(tile))

            # > Subtract as signed integers and square as 32-bit integers.
            delta = np.subtract(first, second, dtype=np.int16)
            np.abs(delta, out=delta)
            absolute_error += int(delta.sum(dtype=np.uint64))
            squared_error += int(np.square(delta, dtype=np.int32).sum(dtype=np.uint64))

            pixel_deltas = delta if before.mode == "L" else delta.max(axis=2)
            changed = pixel_deltas > 0
            tile_changed_pixels = int(np.count_nonzero(changed))
            changed_pixels += tile_changed_pixels
            above_threshold_pixels += int(np.count_nonzero(pixel_deltas > threshold))

            if tile_changed_pixels:
                changed_bounds = _merge_bounds(
                    changed_bounds, _changed_bounds(changed, left, top)
                )
                tile_worst = int(pixel_deltas.max())
                if tile_worst > worst_delta:
                    worst_delta = tile_worst
                    row, column = divmod(int(pixel_deltas.argmax()), right - left)
                    worst_position = (left + column, top + row)

            # > The changed pixels outside the allowed region, for its bounds.
            outside: NDArray[np.bool_] | None = None
            if box is not None:
                inside_changed_pixels += _inside_box(changed, tile, box)
                outside = _outside_box(changed, tile, box)
            elif allowed_mask is not None:
                mask = np.asarray(allowed_mask.crop(tile))
                if np.any((mask != 0) & (mask != 255)):
                    raise ImageRefusal("Allowed mask must contain only 0 and 255")
                inside_changed_pixels += int(np.count_nonzero(changed & (mask == 255)))
                outside = changed & (mask == 0)
            if outside is not None and outside.any():
                outside_changed_bounds = _merge_bounds(
                    outside_changed_bounds, _changed_bounds(outside, left, top)
                )

            if output is not None:
                output.paste(
                    Image.fromarray(pixel_deltas.astype(np.uint8)), (left, top)
                )

    channel_samples = pixel_count * len(before.getbands())
    mae = absolute_error / channel_samples
    rmse = math.sqrt(squared_error / channel_samples)
    psnr = 20 * math.log10(255 / rmse) if rmse else None

    return Diff(
        summary=DiffSummary(
            size=size,
            mode=before.mode,
            changed_pixels=changed_pixels,
            changed_bounds=changed_bounds,
            worst_delta=worst_delta,
            worst_position=worst_position,
            inside_changed_pixels=inside_changed_pixels if has_region else None,
            outside_changed_pixels=(
                changed_pixels - inside_changed_pixels if has_region else None
            ),
            outside_changed_bounds=outside_changed_bounds,
            threshold=threshold,
            above_threshold_pixels=above_threshold_pixels,
            mae=mae,
            rmse=rmse,
            psnr=psnr,
        ),
        heatmap=output,
    )


def _changed_bounds(changed: NDArray[np.bool_], left: int, top: int) -> Box:
    """Return bounds in the image for a tile containing at least one change."""
    columns = np.flatnonzero(changed.any(axis=0))
    rows = np.flatnonzero(changed.any(axis=1))
    return (
        left + int(columns[0]),
        top + int(rows[0]),
        left + int(columns[-1]) + 1,
        top + int(rows[-1]) + 1,
    )


def _merge_bounds(total: Box | None, bounds: Box) -> Box:
    """Grow the bounds found so far to also cover the bounds of one more tile."""
    if total is None:
        return bounds
    return (
        min(total[0], bounds[0]),
        min(total[1], bounds[1]),
        max(total[2], bounds[2]),
        max(total[3], bounds[3]),
    )


def _inside_box(changed: NDArray[np.bool_], tile: Box, box: Box) -> int:
    """Count changed pixels in the intersection of the tile and allowed box."""
    left, top, right, bottom = tile
    x0, y0 = max(left, box[0]), max(top, box[1])
    x1, y1 = min(right, box[2]), min(bottom, box[3])
    if x0 >= x1 or y0 >= y1:
        return 0
    return int(np.count_nonzero(changed[y0 - top : y1 - top, x0 - left : x1 - left]))


def _outside_box(changed: NDArray[np.bool_], tile: Box, box: Box) -> NDArray[np.bool_]:
    """Copy the changed pixels of a tile with those inside the allowed box cleared."""
    left, top, right, bottom = tile
    outside = changed.copy()
    x0, y0 = max(left, box[0]), max(top, box[1])
    x1, y1 = min(right, box[2]), min(bottom, box[3])
    if x0 < x1 and y0 < y1:
        outside[y0 - top : y1 - top, x0 - left : x1 - left] = False
    return outside
