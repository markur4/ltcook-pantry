"""Align a crop with an image near a first guess, and measure how well it matches.

The alignment moves, turns and scales the crop until the squared difference is smallest,
with brightness and contrast left free. It is the inverse compositional form of the
method of Lucas and Kanade.
"""

import math
from typing import NamedTuple

import numpy as np
from numpy.typing import NDArray
from PIL import Image
from scipy import ndimage

from ._coarse import FAINT_VARIANCE
from ._placement import Crop, Floats, Match, Placement

_MOST_ITERATIONS = 25
_SETTLED_CELLS = 0.01
# > So many steps in a row that explain hardly more of the crop are the last ones.
_MOST_WITHOUT_GAIN = 4
_BETTER = 0.99
# > A guess that would have to move further than this was no good guess.
_LEAST_DRIFT_CELLS = 6.0
# > The part of the crop inside the image must be at least so large to be aligned.
_LEAST_INSIDE = 0.5
# > The cells at the edge of the crop are left out when there are so many on each side.
_LEAST_WITH_EDGE = 12
# > Detail is what changes within this many cells.
_DETAIL_CELLS = 2.0
# > Two pictures never agree better than this, because their pixels are whole numbers.
_ROUNDING = 5e-4

# > A cell of the crop that leaves the image by less than this share is moved inside.
_SPARE = 0.25
# > The same for the inexact numbers of a place that ends where the image ends.
_INEXACT = 1e-6
# > Cells of at most so many pixels are replaced by the pixels.
_LIKE_A_PIXEL = 1.02

_Values = NDArray[np.float64]


class _Grid(NamedTuple):
    """The cells along one side of an image, in its pixels."""

    start: float
    end: float
    cells: int


class View:
    """The crop, and the part of an image around a guess, both in cells of one size."""

    def __init__(
        self, crop: Crop, image: Image.Image, guess: Placement, cells: float
    ) -> None:
        """Reduce both pictures.

        :param crop: The crop.
        :param image: The image in RGB.
        :param guess: Where the crop may lie.
        :param cells: Cells per pixel of the crop, at most 1.
        """
        self._size = crop.size
        self._image_size = image.size
        width, height = crop.size
        columns, rows = max(4, round(width * cells)), max(4, round(height * cells))
        shape = (columns, rows)
        small = crop.image.resize(shape, Image.Resampling.BILINEAR)
        self._template: Floats = np.asarray(small, np.float32)
        shown = np.asarray(crop.weight.resize(shape, Image.Resampling.BOX))
        # > A cell that is partly transparent has a color that is partly made up.
        self._weight: Floats = (shown >= 252).astype(np.float32)
        if guess.scale > cells and min(shape) >= _LEAST_WITH_EDGE:
            # > Where the image is reduced, what lies beside the place bleeds into these.
            self._weight[[0, -1]] = 0
            self._weight[:, [0, -1]] = 0
        self._per_cell = width / columns

        # -- The cells of the crop as complex numbers around its middle, in its pixels.
        # > A turn together with a scale is then one multiplication.
        y, x = np.mgrid[0:rows, 0:columns] + 0.5
        self._points = (x - columns / 2) * (width / columns) + 1j * (
            (y - rows / 2) * (height / rows)
        )
        self._reach = math.hypot(width, height) / 2

        # -- The part of the image, with a margin, in cells of the same size.
        corners = guess.corners(crop.size)
        margin = guess.scale * (4 * self._per_cell + 0.1 * crop.side)
        across, down = (
            _grid(start, (min(ends), max(ends)), margin, guess.scale * cell, end)
            for start, ends, cell, end in zip(
                corners[0],
                zip(*corners, strict=True),
                (width / columns, height / rows),
                image.size,
                strict=True,
            )
        )
        self.is_empty = across.cells < 2 or down.cells < 2
        if self.is_empty:
            return
        self._window: Floats = np.asarray(
            image.resize(
                (across.cells, down.cells),
                Image.Resampling.BILINEAR,
                box=(across.start, down.start, across.end, down.end),
                reducing_gap=3.0,
            ),
            np.float32,
        )
        self._origin = (across.start, down.start)
        self._cells_per_pixel = (
            across.cells / (across.end - across.start),
            down.cells / (down.end - down.start),
        )
        self._slopes = self._descents()

    def align(self, guess: Placement) -> Placement:
        """Improve a guess until it settles, or return it when it does not."""
        hessian = self._slopes @ self._slopes.T
        hessian += 1e-6 * max(1e-6, float(np.trace(hessian))) * np.eye(4)
        visible = float(self._weight.sum())
        turn = start_turn = complex(guess.a, guess.b)
        middle = start_middle = complex(*guess.middle(self._size))
        least, since = math.inf, 0
        for _ in range(_MOST_ITERATIONS):
            values, used = self._sample(turn, middle, order=1)
            total = float(used.sum())
            if total < _LEAST_INSIDE * visible or total == 0:
                break
            own, theirs = _centered(self._template, used), _centered(values, used)
            spread = float((theirs * theirs).sum())
            gain = float((own * theirs).sum()) / spread if spread > 0 else 0.0
            if gain <= 0:
                break
            error = (gain * theirs - own).ravel().astype(np.float64)
            # > At a wrong place, the steps lead around without an end.
            left = float(error @ error)
            since = 0 if left < _BETTER * least else since + 1
            least = min(least, left)
            if since == _MOST_WITHOUT_GAIN:
                break
            wider, turned, right, down = np.linalg.solve(hessian, self._slopes @ error)
            # -- The step was found for the crop, so it goes into the placement inverted.
            step = 1 + complex(wider, turned)
            if not 0.5 < abs(step) < 2:
                break
            turn /= step
            middle -= turn * complex(right, down)
            moved = abs(complex(right, down)) + abs(step - 1) * self._reach
            if moved < _SETTLED_CELLS * self._per_cell:
                break
            drift = (
                abs(middle - start_middle) / abs(start_turn)
                + abs(turn / start_turn - 1) * self._reach
            )
            most = max(_LEAST_DRIFT_CELLS * self._per_cell, self._reach / 2)
            if drift > most:
                return guess
        return Placement.around((middle.real, middle.imag), turn, self._size)

    def measure(self, placement: Placement, least: float = -math.inf) -> Match | None:
        """Say how well the crop matches at a placement.

        Return nothing when it lies outside, or when the score is below the least one.
        """
        middle = complex(*placement.middle(self._size))
        turn = complex(placement.a, placement.b)
        values, used = self._sample(turn, middle, order=3)
        total, visible = float(used.sum()), float(self._weight.sum())
        if total == 0:
            return None
        score = _correlation(self._template, values, used)
        if score < least:
            return None
        shown = used[:, :, None]
        difference = float((np.abs(self._template - values) * shown).sum())
        return Match(
            placement=placement,
            score=score,
            detail=_correlation(
                _detail(self._template, used), _detail(values, used), used
            ),
            difference=difference / (3 * total * 255),
            coverage=total / visible,
            spread=self._spread(used, score) * placement.scale,
        )

    def _descents(self) -> _Values:
        """Return how each cell changes when the crop grows, turns, or moves by a pixel."""
        slope_y, slope_x = np.gradient(self._template, axis=(0, 1))
        slope_x, slope_y = slope_x / self._per_cell, slope_y / self._per_cell
        x, y = self._points.real[:, :, None], self._points.imag[:, :, None]
        shown = self._weight[:, :, None]
        return np.stack(
            [
                ((slope_x * x + slope_y * y) * shown).ravel(),
                ((slope_y * x - slope_x * y) * shown).ravel(),
                (slope_x * shown).ravel(),
                (slope_y * shown).ravel(),
            ]
        ).astype(np.float64)

    def _sample(
        self, turn: complex, middle: complex, *, order: int
    ) -> tuple[Floats, Floats]:
        """Read the image where the cells of the crop lie, and say which are inside."""
        at = turn * self._points + middle
        width, height = self._image_size
        inside = (
            (at.real >= 0) & (at.real <= width) & (at.imag >= 0) & (at.imag <= height)
        )
        where = np.stack(
            [
                (at.imag - self._origin[1]) * self._cells_per_pixel[1] - 0.5,
                (at.real - self._origin[0]) * self._cells_per_pixel[0] - 0.5,
            ]
        )
        values = np.stack(
            [
                ndimage.map_coordinates(
                    self._window[:, :, channel], where, order=order, mode="nearest"
                )
                for channel in range(3)
            ],
            axis=2,
        )
        return values.astype(np.float32), (self._weight * inside).astype(np.float32)

    def _spread(self, used: Floats, score: float) -> float:
        """Return how far a corner can move, in pixels of the crop.

        A small move raises the squared difference by a quadratic form of the slopes.
        The corner that can go furthest before the unexplained part has doubled decides.
        """
        own = _centered(self._template, used).ravel().astype(np.float64)
        energy = float(own @ own)
        if energy <= 0:
            return self._reach
        # > What a change of brightness or contrast explains holds nothing in place.
        free = np.stack(
            [
                _centered(slope.reshape(self._template.shape), used).ravel()
                for slope in self._slopes
            ]
        )
        free -= np.outer(free @ own / energy, own)
        stiffness = free @ free.T
        stiffness += 1e-9 * max(1e-6, float(np.trace(stiffness))) * np.eye(4)
        slack = 2 * (1 - score + _ROUNDING) * energy * np.linalg.inv(stiffness)
        width, height = self._size
        furthest = 0.0
        for x, y in ((-width, -height), (width, -height)):
            moves = np.array([[x / 2, -y / 2, 1, 0], [y / 2, x / 2, 0, 1]])
            furthest = max(
                furthest, float(np.linalg.eigvalsh(moves @ slack @ moves.T)[-1])
            )
        return min(math.sqrt(furthest), self._reach)


def _grid(
    start: float, ends: tuple[float, float], margin: float, cell: float, size: int
) -> _Grid:
    """Lay cells over one side of an image, so that one of them begins at a position.

    The image is then reduced in the same cells as the crop. In others, two equal places
    would match by 97 and 95 percent, only because of how their cells lie.

    Cells smaller than a pixel would show nothing new, so the pixels take their place.
    Cells that are hardly larger would only blur them.

    :param start: Where the first corner of the crop lies, in pixels of the image.
    :param ends: Between which positions the whole crop lies.
    :param margin: How far the cells may reach beyond that.
    :param cell: The size of a cell in pixels.
    :param size: The size of the image. No cell leaves it.
    """
    if cell <= _LIKE_A_PIXEL:
        cell, start = 1.0, float(math.floor(start))
    # > Only a cell of the crop itself is moved inside, because that shifts all others.
    spare = _SPARE if start < 0 else _INEXACT
    before = math.floor((start - max(0.0, ends[0] - margin)) / cell + spare)
    first = max(0.0, start - before * cell)
    room = (min(float(size), ends[1] + margin) - first) / cell
    count = math.floor(room + _INEXACT)
    # > A last cell is added when at most a quarter of it is missing. For that, all cells are
    # > squeezed a little.
    if first + (count + _SPARE) * cell < min(ends[1], size):
        count = math.floor(room + _SPARE)
    return _Grid(first, min(float(size), first + count * cell), count)


def _centered(values: NDArray[np.floating], used: Floats) -> NDArray[np.floating]:
    """Take the mean color of the used cells away, and put the other cells to 0."""
    shown = used[:, :, None]
    return (values - (values * shown).sum(axis=(0, 1)) / float(used.sum())) * shown


def _correlation(first: Floats, second: Floats, used: Floats) -> float:
    """Return the correlation of two pictures over their three colors, from -1 to 1."""
    first, second = _centered(first, used), _centered(second, used)
    faint = 3 * FAINT_VARIANCE * float(used.sum())
    both = math.sqrt(
        (float((first * first).sum()) + faint)
        * (float((second * second).sum()) + faint)
    )
    return min(1.0, max(-1.0, float((first * second).sum()) / both))


def _detail(values: Floats, used: Floats) -> Floats:
    """Keep only what changes within a few cells."""
    share = ndimage.gaussian_filter(used, _DETAIL_CELLS, mode="constant")
    smooth = np.stack(
        [
            ndimage.gaussian_filter(
                values[:, :, channel] * used, _DETAIL_CELLS, mode="constant"
            )
            / np.maximum(share, 1e-3)
            for channel in range(3)
        ],
        axis=2,
    )
    return (values - smooth).astype(np.float32)
