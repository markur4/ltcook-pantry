"""Move chosen points of an image to new places, and keep the rest in place.

The warp maps backward: an output pixel ``q`` inside the box takes the input at
``f(q)``. The map ``f`` is fitted from destination points to source points. These
control pairs are the moves (``to`` to ``from``), the anchors, points along the outer
ring of the box and points along the outlines of the protected regions, which all map
to themselves. The method ``smooth`` fits a thin-plate spline, and ``mesh`` maps each
triangle of a Delaunay triangulation of the destination points affinely.

Coordinates follow :mod:`pantry_images._regions`. Both methods describe the warp by
its *shift*, ``f(q) - q``, which is exactly zero on the outer ring of the box.
"""

import math
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import cast

import numpy as np
from numpy.typing import NDArray
from PIL import Image, ImageDraw
from scipy import ndimage
from scipy.interpolate import RBFInterpolator
from scipy.spatial import Delaunay

from ._pixels import Box, ImageRefusal, image_size, region
from ._regions import (
    Flags,
    Point,
    Polygon,
    Region,
    allowed_weights,
    blend,
    change_report,
    is_box,
    union_flags,
)

METHODS = ("smooth", "mesh")
INTERPOLATIONS = ("cubic", "linear", "nearest")
MAX_MOVES = 64
MAX_ANCHORS = 256

Move = tuple[Point, Point]
"""A point ``from`` which content comes, and the point ``to`` which it goes."""

Array = NDArray[np.float64]
Shift = Callable[[Array, Array], Array]
"""Takes columns and rows and returns ``f(q) - q`` on their grid, (2, rows, cols)."""

_ORDERS = {"cubic": 3, "linear": 1, "nearest": 0}

# -- The fixed points that hold the edge of the box and the protected outlines.
_FIXED_SPACING = 4.0
_RING_POINTS = 160
_OUTLINE_POINTS = 160
# > Destinations this close are one point to the fit, and so must their sources be.
_SAME = 0.5

# -- The grid of the smooth method.
# > A box up to this many pixels evaluates the spline at every pixel.
_EXACT_PIXELS = 262_144
# > A larger one evaluates about this many nodes, and interpolates between them.
_COARSE_NODES = 200_000
_LEAST_CELLS = 16

# -- Sampling.
_STRIP_PIXELS = 1_000_000
# > A shift below this is no shift, so the pixel keeps its bytes.
_STILL = 1e-6
# > The rows that SciPy adds around an image before its cubic prefilter.
_PADDING = 12
# > Beyond this distance, a pixel no longer matters to the cubic coefficients.
_MARGIN = 16

# -- The picture.
_PICTURE_SIDE = 1568
_PICTURE_GAP = 8
_LARGEST_SCALE = 32
_ENLARGED_SIDE = 640
_GRID_CELLS = 12
_GRID_COLOR = (255, 0, 200)
_MOVE_COLOR = (255, 230, 0)
_ANCHOR_COLOR = (0, 220, 255)


@dataclass(frozen=True, slots=True)
class LargestMove:
    """The longest of the moves."""

    length: float
    to: Point


@dataclass(frozen=True, slots=True)
class Warped:
    """A warped image and what is known about the warp."""

    image: Image.Image
    change: dict[str, object]
    """What :func:`~pantry_images._regions.change_report` counted."""
    method: str
    interpolation: str
    control_points: int
    """The pairs that the map was fitted to, fixed points included."""
    moves: int
    largest_move: LargestMove
    landmark_error: float
    """The largest distance, in pixels, between ``f(to)`` and ``from``, over the
    moves and the anchors."""
    out_of_image_samples: int
    """Changed pixels that took their value from beyond the border of the image."""
    box: Box
    protected: Flags = field(repr=False, compare=False)
    shift: Shift | None = field(repr=False, compare=False)
    """The fitted warp, or ``None`` when no point moved."""


@dataclass(frozen=True, slots=True)
class _Fit:
    """A fitted map and what its sampling needs."""

    shift: Shift
    reach: tuple[float, float, float, float]
    """The least and largest column and row that the map reads."""
    error: float


def warp(
    image: Image.Image,
    *,
    moves: tuple[Move, ...],
    anchors: tuple[Point, ...] = (),
    box: Box | None = None,
    protect: tuple[Region, ...] = (),
    method: str = "smooth",
    interpolation: str = "cubic",
) -> Warped:
    """Move the content at chosen points to new points, inside a box.

    Pixels outside the box, pixels on its outer ring and protected pixels keep their
    bytes. When every ``from`` equals its ``to``, the image keeps all its pixels.

    :param image: An 8-bit L, RGB or RGBA image. It is not changed.
    :param moves: 1 to 64 pairs ``(from, to)`` of points inside the box.
    :param anchors: Up to 256 points inside the box whose content stays.
    :param box: The region whose pixels may move. Defaults to the whole image.
    :param protect: Boxes and polygons whose pixels keep their bytes.
    :param method: ``smooth``, a thin-plate spline, or ``mesh``, piecewise affine.
    :param interpolation: ``cubic``, ``linear`` or ``nearest``.
    :raises ImageRefusal: A point lies outside the box, two points conflict, or the
        warp would fold the image over itself.
    """
    if method not in METHODS or interpolation not in INTERPOLATIONS:
        raise ValueError("Unknown method or interpolation")
    size = image_size(image)
    box = region(box, size)
    protected = union_flags(size, protect)
    _check_points(moves, anchors, box, protected)
    destinations, sources = _controls(moves, anchors, box, protect)
    lengths = [math.dist(start, end) for start, end in moves]
    longest = max(range(len(moves)), key=lengths.__getitem__)
    weights = allowed_weights(size, box=box)

    fit: _Fit | None = None
    result = image.copy()
    outside = 0
    if any(start != end for start, end in moves):
        left, top, right, bottom = box
        if right - left < 3 or bottom - top < 3:
            raise ImageRefusal(
                "The box must be at least 3 × 3 pixels, because its outer ring stays"
                " fixed. Give a larger box."
            )
        landmarks = [(end, start) for start, end in moves]
        landmarks += [(anchor, anchor) for anchor in anchors]
        fitter = _smooth if method == "smooth" else _mesh
        fit = fitter(destinations, sources, box, np.array(landmarks, dtype=np.float64))
        layer, moved, outside = _resample(
            image, fit, box, protected, _ORDERS[interpolation]
        )
        # > A pixel without a shift keeps its bytes, also a transparent one.
        result = blend(image, layer, np.where(moved, weights, 0), protected)

    return Warped(
        image=result,
        change=change_report(image, result, weights, protected),
        method=method,
        interpolation=interpolation,
        control_points=len(destinations),
        moves=len(moves),
        largest_move=LargestMove(lengths[longest], moves[longest][1]),
        landmark_error=fit.error if fit else 0.0,
        out_of_image_samples=outside,
        box=box,
        protected=protected,
        shift=fit.shift if fit else None,
    )


def warp_picture(
    before: Image.Image,
    warped: Warped,
    *,
    moves: tuple[Move, ...],
    anchors: tuple[Point, ...] = (),
) -> tuple[Image.Image, float, str]:
    """Draw the box before and after the warp, with a grid that shows the deformation.

    The first panel carries a regular grid. The second shows where the warp has taken
    that grid. Circles mark the ``from`` points before and the ``to`` points after,
    squares mark the anchors, and a line leads from each ``from`` to its ``to``.

    :return: The picture, the scale of each panel, and ``side`` when the panels lie
        side by side or ``stacked`` when the second lies below the first.
    """
    left, top, right, bottom = warped.box
    width, height = right - left, bottom - top
    room = _PICTURE_SIDE - _PICTURE_GAP
    beside = min(room / (2 * width), _PICTURE_SIDE / height)
    below = min(_PICTURE_SIDE / width, room / (2 * height))
    layout = "side" if beside >= below else "stacked"
    scale = max(beside, below)
    if scale >= 1:
        # > Whole factors keep every pixel of a small box the same size.
        largest = min(int(scale), _ENLARGED_SIDE // max(width, height), _LARGEST_SCALE)
        scale = float(max(1, largest))
    panel_width = max(1, int(width * scale))
    panel_height = max(1, int(height * scale))
    across = width / panel_width
    down = height / panel_height
    cols = np.clip(
        left - 0.5 + (np.arange(panel_width) + 0.5) * across, left, right - 1
    ).astype(np.float64)
    rows = np.clip(
        top - 0.5 + (np.arange(panel_height) + 0.5) * down, top, bottom - 1
    ).astype(np.float64)
    spacing = max(2.0, max(width, height) / _GRID_CELLS)

    still = np.zeros((2, panel_height, panel_width), dtype=np.float64)
    moved = still
    if warped.shift is not None:
        moved = warped.shift(cols, rows)
        nearest_rows = np.rint(rows).astype(int)
        nearest_cols = np.rint(cols).astype(int)
        kept = warped.protected[np.ix_(nearest_rows, nearest_cols)]
        moved[:, kept] = 0

    panels: list[Image.Image] = []
    for image, shift in ((before, still), (warped.image, moved)):
        crop = image.crop(warped.box).convert("RGBA")
        shown = Image.new("RGBA", crop.size, (128, 128, 128, 255))
        shown.alpha_composite(crop)
        method = Image.Resampling.NEAREST if scale >= 1 else Image.Resampling.LANCZOS
        pixels = np.array(
            shown.convert("RGB").resize((panel_width, panel_height), method)
        )
        # > A grid line runs where the source cell changes from a pixel to its neighbor.
        x = left - 0.5 + (np.arange(panel_width) + 0.5) * across + shift[0]
        y = top - 0.5 + (np.arange(panel_height) + 0.5)[:, None] * down + shift[1]
        cell_x = np.floor((x - left + 0.5) / spacing)
        cell_y = np.floor((y - top + 0.5) / spacing)
        lines = np.zeros((panel_height, panel_width), dtype=np.bool_)
        lines[:, 1:] |= cell_x[:, 1:] != cell_x[:, :-1]
        lines[1:, :] |= cell_y[1:, :] != cell_y[:-1, :]
        mixed = 0.3 * pixels[lines] + 0.7 * np.array(_GRID_COLOR, dtype=np.float64)
        pixels[lines] = np.rint(mixed).astype(np.uint8)
        panels.append(Image.fromarray(pixels, "RGB"))

    def place(point: Point) -> Point:
        return (
            (point[0] - left + 0.5) / across - 0.5,
            (point[1] - top + 0.5) / down - 0.5,
        )

    for index, panel in enumerate(panels):
        draw = ImageDraw.Draw(panel)
        for anchor in anchors:
            x, y = place(anchor)
            draw.rectangle((x - 4, y - 4, x + 4, y + 4), outline=_ANCHOR_COLOR)
        for start, end in moves:
            if index == 0:
                draw.line((place(start), place(end)), fill=_MOVE_COLOR)
            x, y = place(start if index == 0 else end)
            draw.ellipse((x - 5, y - 5, x + 5, y + 5), outline=_MOVE_COLOR, width=2)

    offset = (
        (panel_width + _PICTURE_GAP, 0)
        if layout == "side"
        else (0, panel_height + _PICTURE_GAP)
    )
    picture = Image.new(
        "RGB", (offset[0] + panel_width, offset[1] + panel_height), (255, 255, 255)
    )
    picture.paste(panels[0], (0, 0))
    picture.paste(panels[1], offset)
    return picture, scale, layout


def _at(point: Point) -> str:
    """Write a point for a sentence."""
    return f"({point[0]:g}, {point[1]:g})"


def _check_points(
    moves: tuple[Move, ...],
    anchors: tuple[Point, ...],
    box: Box,
    protected: Flags,
) -> None:
    """Refuse points outside the box, and points that cannot all hold."""
    if not 1 <= len(moves) <= MAX_MOVES:
        raise ImageRefusal(f"Give 1 to {MAX_MOVES} moves.")
    if len(anchors) > MAX_ANCHORS:
        raise ImageRefusal(f"Give up to {MAX_ANCHORS} anchors.")
    left, top, right, bottom = box
    # -- Each entry is a name, the source and the destination.
    entries = [
        (f"move {number} from {_at(start)} to {_at(end)}", start, end)
        for number, (start, end) in enumerate(moves, 1)
    ]
    entries += [
        (f"anchor {number} at {_at(anchor)}", anchor, anchor)
        for number, anchor in enumerate(anchors, 1)
    ]
    for name, start, end in entries:
        for x, y in (start, end):
            if not (left <= x <= right - 1 and top <= y <= bottom - 1):
                raise ImageRefusal(
                    f"The {name} leaves the box [{left}, {top}, {right}, {bottom}],"
                    f" whose points run from ({left}, {top}) to"
                    f" ({right - 1}, {bottom - 1}). Correct the point or widen the box."
                )
    for index, (name, start, end) in enumerate(entries):
        for other, other_start, other_end in entries[index + 1 :]:
            if (
                math.dist(end, other_end) <= _SAME
                and math.dist(start, other_start) > _SAME
            ):
                raise ImageRefusal(
                    f"The {name} and the {other} put different content at one place."
                    " Remove one of them, or set their destinations more than"
                    f" {_SAME} pixels apart."
                )
    for name, start, end in entries[: len(moves)]:
        if math.dist(start, end) <= _SAME:
            continue
        x, y = end
        if min(x - left, right - 1 - x, y - top, bottom - 1 - y) <= _SAME:
            raise ImageRefusal(
                f"The {name} ends on the edge of the box, which stays fixed. End it"
                " further inside, or widen the box."
            )
        if protected[math.floor(y + 0.5), math.floor(x + 0.5)]:
            raise ImageRefusal(
                f"The {name} ends on a protected pixel, which keeps its bytes. End it"
                " elsewhere, or shrink the protected region."
            )


def _controls(
    moves: tuple[Move, ...],
    anchors: tuple[Point, ...],
    box: Box,
    protect: tuple[Region, ...],
) -> tuple[Array, Array]:
    """Return the destination and source points that the map is fitted to.

    A point whose destination lies within half a pixel of an earlier one is left
    out, so the moves come first, then the anchors, then the fixed points.
    """
    pairs = [(end, start) for start, end in moves]
    pairs += [(anchor, anchor) for anchor in anchors]
    pairs += [(point, point) for point in (*_ring(box), *_outlines(protect, box))]
    destinations = np.empty((len(pairs), 2), dtype=np.float64)
    sources = np.empty((len(pairs), 2), dtype=np.float64)
    count = 0
    for destination, source in pairs:
        offsets = destinations[:count] - destination
        if count and np.hypot(offsets[:, 0], offsets[:, 1]).min() <= _SAME:
            continue
        destinations[count] = destination
        sources[count] = source
        count += 1
    return destinations[:count], sources[:count]


def _ring(box: Box) -> list[Point]:
    """Return points along the outer ring of the box's pixels, corners included."""
    left, top, right, bottom = box
    wide, high = right - 1 - left, bottom - 1 - top
    spacing = max(_FIXED_SPACING, 2 * (wide + high) / _RING_POINTS)
    xs = np.linspace(left, right - 1, math.ceil(wide / spacing) + 1).tolist()
    ys = np.linspace(top, bottom - 1, math.ceil(high / spacing) + 1).tolist()
    points = [(x, float(y)) for x in xs for y in (top, bottom - 1)]
    points += [(float(x), y) for y in ys[1:-1] for x in (left, right - 1)]
    return points


def _outlines(protect: tuple[Region, ...], box: Box) -> list[Point]:
    """Return points along the outlines of the protected regions, inside the box."""
    points: list[Point] = []
    for shape in protect:
        if is_box(shape):
            left, top, right, bottom = shape
            corners: tuple[Point, ...] = (
                (left, top),
                (right - 1, top),
                (right - 1, bottom - 1),
                (left, bottom - 1),
            )
        else:
            corners = cast(Polygon, shape)
        for start, end in zip(corners, (*corners[1:], corners[0]), strict=True):
            clipped = _clip(start, end, box)
            if clipped is None:
                continue
            (x0, y0), (x1, y1) = clipped
            steps = max(1, math.ceil(math.dist(*clipped) / _FIXED_SPACING))
            points.extend(
                (x0 + (x1 - x0) * step / steps, y0 + (y1 - y0) * step / steps)
                for step in range(steps + 1)
            )
    if len(points) <= _OUTLINE_POINTS:
        return points
    chosen = np.rint(np.linspace(0, len(points) - 1, _OUTLINE_POINTS)).astype(int)
    return [points[index] for index in chosen.tolist()]


def _clip(start: Point, end: Point, box: Box) -> tuple[Point, Point] | None:
    """Cut a segment to the pixel centers of the box, or return None outside it."""
    left, top, right, bottom = box
    first, last = 0.0, 1.0
    for axis, low, high in ((0, left, right - 1), (1, top, bottom - 1)):
        origin, delta = start[axis], end[axis] - start[axis]
        if delta == 0:
            if not low <= origin <= high:
                return None
            continue
        enter, leave = sorted(((low - origin) / delta, (high - origin) / delta))
        first, last = max(first, enter), min(last, leave)
    if first > last:
        return None

    def along(part: float) -> Point:
        return (
            start[0] + (end[0] - start[0]) * part,
            start[1] + (end[1] - start[1]) * part,
        )

    return along(first), along(last)


def _fold(point: Point) -> ImageRefusal:
    """Refuse a map that mirrors or collapses the image at a place."""
    return ImageRefusal(
        f"The warp folds the image over itself near {_at(point)}. Move the points"
        " there less far, remove anchors next to them, or widen the box."
    )


def _smooth(destinations: Array, sources: Array, box: Box, landmarks: Array) -> _Fit:
    """Fit a thin-plate spline to the shifts, and sample it on a grid of nodes.

    A small box has a node on every pixel. A large one has nodes several pixels
    apart, and the shift between them is bilinear. The nodes on the ring are zero.

    :param landmarks: ``(n, 2, 2)``, each a destination and its source, to measure
        the error.
    """
    left, top, right, bottom = box
    width, height = right - left, bottom - top
    origin = np.array((left, top), dtype=np.float64)
    # > Coordinates near 0 to 1 keep the system well conditioned. A thin-plate
    # > spline with a linear part does not depend on the scale.
    scale = float(max(width, height))
    spline = RBFInterpolator(
        (destinations - origin) / scale,
        sources - destinations,
        kernel="thin_plate_spline",
        degree=1,
    )

    def exact(points: Array) -> Array:
        return np.asarray(spline((points - origin) / scale), dtype=np.float64)

    step = 1
    if width * height > _EXACT_PIXELS:
        step = math.ceil(math.sqrt(width * height / _COARSE_NODES))

    def nodes(start: int, length: int) -> Array:
        # < A thin box keeps enough cells across to bend.
        apart = max(1, min(step, (length - 1) // _LEAST_CELLS))
        cells = math.ceil((length - 1) / apart)
        return np.linspace(start, start + length - 1, cells + 1, dtype=np.float64)

    xs, ys = nodes(left, width), nodes(top, height)
    grid = np.stack(np.meshgrid(xs, ys), axis=-1)
    values = exact(grid.reshape(-1, 2)).T.reshape(2, len(ys), len(xs))
    values[:, [0, -1], :] = 0
    values[:, :, [0, -1]] = 0
    mapped = values + np.moveaxis(grid, -1, 0)
    _check_cells(mapped, xs, ys)

    def shift(cols: Array, rows: Array) -> Array:
        return _bilinear(xs, ys, values, cols, rows)

    ends, starts = landmarks[:, 0], landmarks[:, 1]
    # > The error is that of the map which makes the pixels: the spline where it has
    # > a node on every pixel, else the interpolation between the nodes.
    if len(xs) == width and len(ys) == height:
        found = exact(ends)
    else:
        found = np.array(
            [shift(end[:1], end[1:])[:, 0, 0] for end in ends], dtype=np.float64
        )
    miss = ends + found - starts
    reach = (
        float(mapped[0].min()),
        float(mapped[1].min()),
        float(mapped[0].max()),
        float(mapped[1].max()),
    )
    return _Fit(shift, reach, float(np.hypot(miss[:, 0], miss[:, 1]).max()))


def _check_cells(mapped: Array, xs: Array, ys: Array) -> None:
    """Refuse a grid whose map has a Jacobian determinant of 0 or below somewhere.

    Within a cell of a bilinear map, the determinant is linear in the position, so
    the four corners of each cell decide for every point in it.
    """
    across = mapped[:, :, 1:] - mapped[:, :, :-1]
    down = mapped[:, 1:, :] - mapped[:, :-1, :]
    determinants = [
        u[0] * v[1] - u[1] * v[0]
        for u in (across[:, :-1, :], across[:, 1:, :])
        for v in (down[:, :, :-1], down[:, :, 1:])
    ]
    worst = np.minimum.reduce(determinants)
    if worst.min() <= 0:
        row, column = np.unravel_index(int(worst.argmin()), worst.shape)
        x = (xs[column] + xs[column + 1]) / 2
        y = (ys[row] + ys[row + 1]) / 2
        raise _fold((round(float(x), 1), round(float(y), 1)))


def _bilinear(xs: Array, ys: Array, values: Array, cols: Array, rows: Array) -> Array:
    """Interpolate the node values ``(2, ys, xs)`` onto the grid of cols and rows."""
    i = np.clip(np.searchsorted(xs, cols, side="right") - 1, 0, len(xs) - 2)
    j = np.clip(np.searchsorted(ys, rows, side="right") - 1, 0, len(ys) - 2)
    tx = np.clip((cols - xs[i]) / (xs[i + 1] - xs[i]), 0, 1)
    ty = np.clip((rows - ys[j]) / (ys[j + 1] - ys[j]), 0, 1)[None, :, None]
    upper = values[:, j, :]
    lower = values[:, j + 1, :]
    first = upper[:, :, i] * (1 - tx) + upper[:, :, i + 1] * tx
    second = lower[:, :, i] * (1 - tx) + lower[:, :, i + 1] * tx
    return np.asarray(first * (1 - ty) + second * ty, dtype=np.float64)


def _mesh(destinations: Array, sources: Array, box: Box, landmarks: Array) -> _Fit:
    """Map each triangle of the destination points affinely onto its source points.

    :param landmarks: ``(n, 2, 2)``, each a destination and its source.
    """
    left, top, right, bottom = box
    triangles = Delaunay(destinations)
    corners = np.asarray(triangles.simplices)
    before = _areas(destinations[corners])
    after = _areas(sources[corners])
    # > Points on a straight edge give slivers without area, which cover no pixel.
    real = np.abs(before) > 1e-9
    turned = np.where(real, after * np.sign(before), np.inf)
    if turned.min() <= 1e-9:
        ratios = np.where(real, turned / np.where(real, np.abs(before), 1), np.inf)
        x, y = destinations[corners[int(ratios.argmin())]].mean(axis=0)
        raise _fold((round(float(x), 1), round(float(y), 1)))
    moves = sources - destinations
    transform = np.asarray(triangles.transform, dtype=np.float64)

    def at(points: Array) -> Array:
        found = np.asarray(triangles.find_simplex(points))
        chosen = transform[found]
        first = np.einsum("nij,nj->ni", chosen[:, :2], points - chosen[:, 2])
        weights = np.column_stack((first, 1 - first.sum(axis=1)))
        values = np.einsum("ni,nij->nj", weights, moves[corners[found]])
        values[(found < 0) | ~np.isfinite(values).all(axis=1)] = 0
        return np.asarray(values, dtype=np.float64)

    def shift(cols: Array, rows: Array) -> Array:
        grid = np.stack(np.meshgrid(cols, rows), axis=-1).reshape(-1, 2)
        values = at(grid).T.reshape(2, len(rows), len(cols))
        values[:, (rows <= top) | (rows >= bottom - 1), :] = 0
        values[:, :, (cols <= left) | (cols >= right - 1)] = 0
        return values

    ends, starts = landmarks[:, 0], landmarks[:, 1]
    miss = ends + at(ends) - starts
    # > Every source lies in the box, so every mixture of three of them does too.
    reach = (float(left), float(top), float(right - 1), float(bottom - 1))
    return _Fit(shift, reach, float(np.hypot(miss[:, 0], miss[:, 1]).max()))


def _areas(corners: Array) -> Array:
    """Return twice the signed area of each triangle in ``(n, 3, 2)``."""
    u = corners[:, 1] - corners[:, 0]
    v = corners[:, 2] - corners[:, 0]
    return np.asarray(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0], dtype=np.float64)


def _resample(
    image: Image.Image, fit: _Fit, box: Box, protected: Flags, order: int
) -> tuple[Image.Image, Flags, int]:
    """Sample the image at ``f(q)`` for each pixel of the box.

    Colors are interpolated premultiplied by alpha, and a coordinate beyond the image
    takes the value of the border.

    :return: The image with the warped box, the pixels that have a shift, and how many
        of them that are not protected read beyond the border.
    """
    left, top, right, bottom = box
    width, height = image.size
    base = np.asarray(image, dtype=np.uint8)
    layer = base.copy()
    moved = np.zeros((height, width), dtype=np.bool_)

    # > Only the part of the image that the map reads is filtered.
    low_x = min(max(math.floor(fit.reach[0]) - _MARGIN, 0), width - 1)
    low_y = min(max(math.floor(fit.reach[1]) - _MARGIN, 0), height - 1)
    high_x = max(min(math.ceil(fit.reach[2]) + _MARGIN + 1, width), low_x + 1)
    high_y = max(min(math.ceil(fit.reach[3]) + _MARGIN + 1, height), low_y + 1)
    source = base[low_y:high_y, low_x:high_x].astype(np.float64)
    if source.ndim == 2:
        source = source[..., None]
    if image.mode == "RGBA":
        source[..., :3] *= source[..., 3:] / 255
    padding = _PADDING if order > 1 else 0
    planes: list[Array] = []
    for channel in range(source.shape[2]):
        plane = source[..., channel]
        if order > 1:
            plane = np.asarray(
                ndimage.spline_filter(
                    np.pad(plane, padding, mode="edge"), order, mode="nearest"
                ),
                dtype=np.float64,
            )
        planes.append(plane)

    cols = np.arange(left, right, dtype=np.float64)
    strip = max(1, _STRIP_PIXELS // len(cols))
    outside = 0
    for first in range(top, bottom, strip):
        last = min(first + strip, bottom)
        rows = np.arange(first, last, dtype=np.float64)
        offsets = fit.shift(cols, rows)
        x = cols[None, :] + offsets[0]
        y = rows[:, None] + offsets[1]
        shifted = (np.abs(offsets) > _STILL).any(axis=0)
        at = np.stack((y - low_y + padding, x - low_x + padding))
        samples = np.stack(
            [
                np.asarray(
                    ndimage.map_coordinates(
                        plane, at, order=order, mode="nearest", prefilter=False
                    ),
                    dtype=np.float64,
                )
                for plane in planes
            ],
            axis=-1,
        )
        beyond = (
            (x < -_STILL)
            | (x > width - 1 + _STILL)
            | (y < -_STILL)
            | (y > height - 1 + _STILL)
        )
        writes = shifted & ~protected[first:last, left:right]
        outside += int((beyond & writes).sum())
        pixels = _to_bytes(samples)
        layer[first:last, left:right] = pixels[..., 0] if base.ndim == 2 else pixels
        moved[first:last, left:right] = shifted
    return Image.fromarray(layer, image.mode), moved, outside


def _to_bytes(samples: Array) -> NDArray[np.uint8]:
    """Undo the premultiplication of four channels, and round to bytes."""
    if samples.shape[2] == 4:
        alpha = samples[..., 3:]
        # < A pixel whose alpha rounds to 0 is transparent and gets no color.
        solid = alpha >= 0.5
        color = np.where(solid, samples[..., :3] * 255 / np.where(solid, alpha, 1), 0)
        samples = np.concatenate((color, alpha), axis=2)
    return np.clip(np.rint(samples), 0, 255).astype(np.uint8)
