"""Move a band of fine detail from an aligned source image into a region of a base image.

The band of an image is what lies between two Gaussian blurs of it: the blur with the
``fine_radius`` minus the blur with the ``radius``. A radius is the sigma of the blur in
pixels, and the blur with radius 0 is the image itself. Taking the source's band and
leaving its blur behind moves a texture, such as a weave or a grain, without the shadows
and colors of the source.

All arithmetic runs on the values from 0 to 255 as they are stored. Nothing is turned
into linear light, so a band is a difference of stored values.
"""

import math
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from PIL import Image
from scipy import ndimage

from ._pixels import Box, ImageRefusal, image_size
from ._regions import (
    Flags,
    Point,
    Polygon,
    Region,
    allowed_weights,
    blend,
    change_report,
    feathered,
    union_flags,
)

MAX_RADIUS = 64.0
MAX_STRENGTH = 4.0
MODES = ("replace", "add")
CHANNELS = ("luminance", "color")

_LUMA = np.array((0.299, 0.587, 0.114), dtype=np.float64)
# > How far `scipy.ndimage.gaussian_filter` reaches, in sigmas.
_REACH = 4.0

# -- Limits of the registration check.
_SHIFT = 2
_REGISTRATION_SIDE = 512
_REGISTRATION_SAMPLES = 16
# > Below this standard deviation the base has too little detail to align with.
_FLAT_BASE = 0.5
_FLAT_SOURCE = 1e-6

# > Samples of an image as float64, of the shape (height, width, channels).
Planes = NDArray[np.float64]


@dataclass(frozen=True, slots=True)
class DetailTransfer:
    """What :func:`transfer_detail` made."""

    image: Image.Image
    """The new image, with the size and mode of the base."""
    change: dict[str, object]
    """What :func:`change_report` counted."""
    facts: dict[str, object]
    """The settings, the texture and drift numbers and the registration check."""
    bounds: Box
    """The box around the pixels that could change, for a picture of the region."""


def transfer_detail(
    base: Image.Image,
    source: Image.Image,
    *,
    offset: Point = (0.0, 0.0),
    box: Box | None = None,
    polygon: Polygon | None = None,
    mask: Image.Image | None = None,
    protect: tuple[Region, ...] = (),
    feather: float = 0.0,
    radius: float = 2.0,
    fine_radius: float = 0.0,
    strength: float = 1.0,
    mode: str = "replace",
    channels: str = "luminance",
) -> DetailTransfer:
    """Copy the source's fine detail into a region of the base.

    The base keeps its broad shading, its colors, its alpha and its protected pixels.
    A fully transparent pixel of the base keeps its bytes. The alpha of the source is
    not read.

    :param base: The image to edit, in mode L, RGB or RGBA. It is not changed.
    :param source: The image that has the detail, in mode L, RGB or RGBA.
    :param offset: The source pixel for the base pixel ``(x, y)`` is
        ``(x + dx, y + dy)``. A fraction is sampled bilinearly.
    :param box: With ``polygon`` and ``mask``, the region that may change, as
        :func:`allowed_weights` reads them.
    :param protect: Boxes and polygons whose pixels keep their exact bytes.
    :param feather: The width of the soft edge inside the region, in pixels.
    :param radius: Detail finer than this blur sigma moves over.
    :param fine_radius: Above 0, only the band between this sigma and ``radius`` moves.
    :param strength: The factor on the source's band.
    :param mode: ``replace`` swaps the base's own band for the source's, so that
        texture does not double. ``add`` lays the source's band on top.
    :param channels: ``luminance`` moves brightness detail and adds it to each color
        channel alike. ``color`` moves the band of each channel.
    :raises ImageRefusal: A setting is out of range, the region is empty, or the
        source does not cover the region after the offset.
    """
    size = image_size(base)
    image_size(source)
    _check_settings(offset, feather, radius, fine_radius, strength, mode, channels)

    allowed = allowed_weights(size, box=box, polygon=polygon, mask=mask)
    protected = union_flags(size, protect)
    original = _samples(base)
    colors = 1 if base.mode == "L" else 3
    # > A transparent pixel shows nothing, so its hidden color stays as it is.
    hidden = (
        original[..., 3] == 0
        if base.mode == "RGBA"
        else np.zeros((base.height, base.width), dtype=np.bool_)
    )
    inside = (allowed > 0) & ~protected & ~hidden
    if not inside.any():
        raise ImageRefusal(
            "The region has no pixel that can change."
            " Check box, polygon, mask and protect."
        )

    # -- The frames: the region, the base crop around it and the source window.
    left, top, right, bottom = bounds = _bounds(inside)
    margin = int(_REACH * radius + 0.5)
    crop: Box = (
        max(0, left - margin),
        max(0, top - margin),
        min(base.width, right + margin),
        min(base.height, bottom + margin),
    )
    window = _source_window(bounds, offset, source.size, margin + _SHIFT)
    in_crop = _slices(bounds, crop)
    in_window = _slices(bounds, window)
    flags = inside[top:bottom, left:right]

    # > Only the frames become floats, so a large image needs no float copy of its own.
    base_colors = _crop(original, crop, colors)
    source_colors = _sample(source, window, offset)
    base_luma = _luma(base_colors)
    source_luma = _luma(source_colors)
    base_band = _band(base_luma, fine_radius, radius)
    source_band = _band(source_luma, fine_radius, radius)

    # -- The edit: what the source's band adds, less the base's own in `replace` mode.
    if channels == "luminance":
        delta = strength * source_band[in_window]
        if mode == "replace":
            delta = delta - base_band[in_crop]
    else:
        # > A gray base takes the brightness of a colored source. A gray source gives
        # > its one band to every color of the base.
        given = source_luma if colors == 1 else source_colors
        delta = strength * _band(given, fine_radius, radius)[in_window]
        if mode == "replace":
            delta = delta - _band(base_colors, fine_radius, radius)[in_crop]
    moved = base_colors[in_crop] + delta
    # > Half a level beyond the range is where clipping changes the rounded sample.
    clipped = int((((moved < -0.5) | (moved > 255.5)) & flags[..., None]).sum())
    edited = original.copy()
    # > Rounded half to even, as `blend` rounds.
    edited[top:bottom, left:right, :colors] = np.rint(np.clip(moved, 0, 255))
    layer = Image.fromarray(edited[..., 0] if colors == 1 else edited, base.mode)

    weights = feathered(allowed, protected, feather)
    weights[hidden] = 0
    result = blend(base, layer, weights, protected)

    # -- What the texture and the broad shading of the result are.
    result_colors = _crop(_samples(result), crop, colors)
    result_band = _band(_luma(result_colors), fine_radius, radius)
    broad = np.abs(_blur(result_colors, radius) - _blur(base_colors, radius))
    facts: dict[str, object] = {
        "offset": [offset[0], offset[1]],
        "radius": radius,
        "fine_radius": fine_radius,
        "strength": strength,
        "mode": mode,
        "channels": channels,
        "texture_before": _spread(base_band[in_crop], flags),
        "texture_after": _spread(result_band[in_crop], flags),
        "texture_source": _spread(source_band[in_window], flags),
        # > What `fine_radius` leaves behind in the source, which the band above cannot show.
        "texture_left": (
            _spread(_band(source_luma, 0, fine_radius)[in_window], flags)
            if fine_radius > 0
            else 0.0
        ),
        "drift": round(float(broad[in_crop][flags].mean()), 3),
        "clipped_samples": clipped,
        "registration": _registration(
            base_band[..., 0], crop, source_band[..., 0], window, bounds
        ),
    }
    return DetailTransfer(
        result, change_report(base, result, allowed, protected), facts, bounds
    )


def _check_settings(
    offset: Point,
    feather: float,
    radius: float,
    fine_radius: float,
    strength: float,
    mode: str,
    channels: str,
) -> None:
    """Refuse a setting that is out of its range."""
    if not all(math.isfinite(value) for value in offset):
        raise ImageRefusal("The offset must be two finite numbers.")
    if not 0 <= feather < math.inf:
        raise ImageRefusal("The feather must be 0 or more pixels.")
    if not 0 < radius <= MAX_RADIUS:
        raise ImageRefusal(f"The radius must be above 0 and at most {MAX_RADIUS:g}.")
    if not 0 <= fine_radius < radius:
        raise ImageRefusal(
            "The fine radius must be at least 0 and below the radius. Lower it or"
            " raise the radius."
        )
    if not 0 <= strength <= MAX_STRENGTH:
        raise ImageRefusal(f"The strength must be between 0 and {MAX_STRENGTH:g}.")
    if mode not in MODES:
        raise ImageRefusal("The mode must be replace or add.")
    if channels not in CHANNELS:
        raise ImageRefusal("The channels must be luminance or color.")


def _samples(image: Image.Image) -> NDArray[np.uint8]:
    """Return the samples with a channel axis, also for a gray image."""
    array = np.asarray(image, dtype=np.uint8)
    return array[..., None] if array.ndim == 2 else array


def _crop(samples: NDArray[np.uint8], box: Box, colors: int) -> Planes:
    """Return the color channels of a box as float64, without alpha."""
    left, top, right, bottom = box
    return samples[top:bottom, left:right, :colors].astype(np.float64)


def _luma(colors: Planes) -> Planes:
    """Return the brightness of one gray or three color channels, as one channel."""
    if colors.shape[2] == 1:
        return colors
    return (colors @ _LUMA)[..., None]


def _blur(planes: Planes, sigma: float) -> Planes:
    """Blur each channel with a Gaussian that reflects at the edges. 0 keeps it."""
    if sigma <= 0:
        return planes
    blurred = ndimage.gaussian_filter(
        planes, sigma=(sigma, sigma, 0), mode="reflect", truncate=_REACH
    )
    return np.asarray(blurred, dtype=np.float64)


def _band(planes: Planes, fine_radius: float, radius: float) -> Planes:
    """Return the detail between the two blur radii."""
    return _blur(planes, fine_radius) - _blur(planes, radius)


def _spread(band: Planes, flags: Flags) -> float:
    """Return the standard deviation of a band of one channel within the region."""
    return round(float(band[..., 0][flags].std()), 3)


def _bounds(flags: Flags) -> Box:
    """Return the box around the marked pixels."""
    rows = np.flatnonzero(flags.any(axis=1))
    columns = np.flatnonzero(flags.any(axis=0))
    return (int(columns[0]), int(rows[0]), int(columns[-1]) + 1, int(rows[-1]) + 1)


def _slices(box: Box, frame: Box) -> tuple[slice, slice]:
    """Return where a box of base pixels lies in the arrays of a frame around it."""
    return (
        slice(box[1] - frame[1], box[3] - frame[1]),
        slice(box[0] - frame[0], box[2] - frame[0]),
    )


def _source_window(
    bounds: Box, offset: Point, size: tuple[int, int], reach: int
) -> Box:
    """Choose the base pixels around the region whose source sample exists.

    The window may reach beyond the base, so that the blur of the source uses the
    source's own pixels where it has them.

    :param size: Width and height of the source.
    :param reach: How far around the region the window reaches.
    :return: A box in base coordinates, which may have negative edges.
    :raises ImageRefusal: The source does not cover the region after the offset.
    """
    left, top, right, bottom = bounds
    dx, dy = offset
    width, height = size
    # > The samples lie between the first and the last pixel center of the source.
    first_x, first_y = math.ceil(-dx), math.ceil(-dy)
    end_x = math.floor(width - 1 - dx) + 1
    end_y = math.floor(height - 1 - dy) + 1
    if left < first_x or top < first_y or right > end_x or bottom > end_y:
        needed = [
            math.floor(left + dx),
            math.floor(top + dy),
            math.ceil(right - 1 + dx) + 1,
            math.ceil(bottom - 1 + dy) + 1,
        ]
        raise ImageRefusal(
            f"The source is {width} × {height} and does not cover the region after"
            f" the offset: it needs the source box {needed}. Change the offset or the"
            " region, or give a larger source."
        )
    return (
        max(first_x, left - reach),
        max(first_y, top - reach),
        min(end_x, right + reach),
        min(end_y, bottom + reach),
    )


def _sample(source: Image.Image, window: Box, offset: Point) -> Planes:
    """Read the source's color channels at the base pixels of the window plus offset."""
    array = _samples(source)[..., :3]
    left, top, right, bottom = window
    dx, dy = offset
    if dx.is_integer() and dy.is_integer():
        x, y = int(dx), int(dy)
        return _crop(array, (left + x, top + y, right + x, bottom + y), array.shape[2])
    rows, columns = np.meshgrid(
        np.arange(top, bottom) + dy, np.arange(left, right) + dx, indexing="ij"
    )
    sampled = np.empty((*rows.shape, array.shape[2]), dtype=np.float64)
    for channel in range(array.shape[2]):
        sampled[..., channel] = ndimage.map_coordinates(
            array[..., channel],
            [rows, columns],
            output=np.float64,
            order=1,
            mode="nearest",
        )
    return sampled


def _registration(
    base_band: NDArray[np.float64],
    crop: Box,
    source_band: NDArray[np.float64],
    window: Box,
    bounds: Box,
) -> dict[str, object] | None:
    """Find the small shift at which the source's detail matches the base's best.

    A shift ``(x, y)`` means that the source pixels at ``offset + (x, y)`` belong to
    the base pixels. The match is the normalized cross-correlation of the two bands
    over the box around the region, or over its middle where the box is large.

    :return: ``best_shift``, ``best_correlation`` and ``given_correlation`` for the
        shift ``(0, 0)``, or ``None`` when a band is too flat or the box too small to
        tell.
    """
    left, top, right, bottom = bounds
    left = max(left, (left + right - _REGISTRATION_SIDE) // 2)
    top = max(top, (top + bottom - _REGISTRATION_SIDE) // 2)
    right = min(right, left + _REGISTRATION_SIDE)
    bottom = min(bottom, top + _REGISTRATION_SIDE)
    area = (right - left) * (bottom - top)
    if area < _REGISTRATION_SAMPLES:
        return None
    checked: Box = (left, top, right, bottom)
    if (
        base_band[_slices(checked, crop)].std() < _FLAT_BASE
        or source_band[_slices(checked, window)].std() < _FLAT_SOURCE
    ):
        return None

    steps = range(-_SHIFT, _SHIFT + 1)
    # > The smallest shifts come first, so that a tie keeps the offset that was given.
    shifts = sorted(
        ((x, y) for x in steps for y in steps),
        key=lambda shift: (abs(shift[0]) + abs(shift[1]), shift),
    )
    best, best_shift, given = -math.inf, (0, 0), 0.0
    for x, y in shifts:
        # > Only the base pixels whose shifted source sample lies in the window.
        shared: Box = (
            max(left, window[0] - x),
            max(top, window[1] - y),
            min(right, window[2] - x),
            min(bottom, window[3] - y),
        )
        width, height = shared[2] - shared[0], shared[3] - shared[1]
        if width <= 0 or height <= 0 or width * height < area / 2:
            continue
        moved: Box = (shared[0] + x, shared[1] + y, shared[2] + x, shared[3] + y)
        match = _correlation(
            base_band[_slices(shared, crop)], source_band[_slices(moved, window)]
        )
        if (x, y) == (0, 0):
            given = match
        if match > best + 1e-9:
            best, best_shift = match, (x, y)
    return {
        "best_shift": list(best_shift),
        "best_correlation": round(best, 3),
        "given_correlation": round(given, 3),
    }


def _correlation(first: NDArray[np.float64], second: NDArray[np.float64]) -> float:
    """Return the normalized cross-correlation of two arrays, 0 when one is flat."""
    a = first - first.mean()
    b = second - second.mean()
    scale = math.sqrt(float((a * a).sum()) * float((b * b).sum()))
    return float((a * b).sum()) / scale if scale > 0 else 0.0
