"""Find the places of an image that may show a crop, also resized and slightly turned.

The crop is reduced to a small template. The image is reduced to a series of sizes, so
that the template fits each size of the place that is looked for. The correlation of the
template with every position, at a few angles, then gives the likely places. A later
step aligns and measures them.
"""

import math
from collections.abc import Iterator
from dataclasses import dataclass
from typing import NamedTuple, cast

import numpy as np
from numpy.typing import NDArray
from PIL import Image
from scipy import fft, ndimage

from ._placement import Box, Crop, Floats, Placement

# > The side of a square with the area of the template, in cells.

_TEMPLATE_SIDE = 28
_SHORTEST_TEMPLATE_SIDE = 10
# > A longer crop, such as a line of text, is looked for by a part of it. The number of sizes
# > and angles grows with the length, so the whole would take minutes.
_LONGEST_TEMPLATE_SIDE = 56
# > Neighboring sizes and angles move the corners of the template by so many cells.
_STEP_CELLS = 2.0
# > A smaller place, as the side of a square in pixels, shows too little.
SMALLEST_SIDE = 16
# > The image is searched with at most so many cells on its long side. The size of the
# > crop itself is the most likely one, so that one is searched in larger images too.
_LONGEST_SEARCHED = 2048
_LONGEST_UNCHANGED = 4096
# > The best places that each size and angle adds.
_PEAKS = 4
_PEAKS_UNCHANGED = 12
_MOST_PLACES = 16
_PAD = 2
# > The spectra of templates are kept up to this size, 8 bytes for each cell and angle.
_MOST_KEPT_CELLS = 8_000_000
# > A variance on the scale 0 to 255 that is mostly noise.
FAINT_VARIANCE = 1.0


@dataclass(frozen=True, slots=True)
class Search:
    """The sizes and angles that a search tries."""

    smallest: float = 0.25
    """The smallest scale, in pixels of the image per pixel of the crop."""
    largest: float = 4.0
    """The largest scale."""
    angle: float = 10.0
    """The largest angle in degrees, in both directions."""


class Likely(NamedTuple):
    """The likely places, the best first, and the smallest and the largest scale tried."""

    places: list[Placement]
    scales: tuple[float, float] | None
    """None when no scale was tried: the crop does not fit, or with ``coarse``, the image
    is too large for all scales of the search."""
    coarse: bool
    """Whether the image is so large that its smallest scales were left out."""


class _Template(NamedTuple):
    """The reduced crop: the difference of each cell from the mean, and its weight."""

    values: Floats
    weight: Floats


class _Peak(NamedTuple):
    """A position where a template correlates, with its center in cells."""

    score: float
    angle: float
    x: float
    y: float


class _Spectra(NamedTuple):
    """A template as the spectra that a correlation multiplies with."""

    values: NDArray[np.complex64]
    weight: NDArray[np.complex64]


class CoarseSearch:
    """The coarse step for one crop, which any number of images go through."""

    def __init__(self, crop: Crop, search: Search) -> None:
        """Reduce the crop to its templates, one for each angle."""
        self._whole = crop.size
        self._side = crop.side
        self._search = search
        self._cells = min(
            1.0,
            max(_TEMPLATE_SIDE / crop.side, _SHORTEST_TEMPLATE_SIDE / min(crop.size)),
        )
        self.box = _telling_box(crop, self._cells)
        """The part of the crop that is looked for, which mostly is all of it."""
        crop = crop if self.box == (0, 0, *crop.size) else crop.part(self.box)
        self._size_sought = crop.size
        # -- So large a step moves a corner of the template by the cells named above.
        self._step = _STEP_CELLS / (self._cells * math.hypot(*crop.size) / 2)
        self._axis = _strongest_axis(crop)
        turns = math.ceil(math.radians(search.angle) / self._step)
        steps = np.linspace(-search.angle, search.angle, 2 * turns + 1)
        self._angles = [float(angle) for angle in steps]
        self._templates = {
            angle: _template(crop, self._cells, angle, self._axis)
            for angle in {*self._angles, 0.0}
        }
        # -- The spectra of the templates, for images that follow in the same size.
        self._spectra: dict[tuple[float, tuple[int, int]], _Spectra] = {}
        self._size = (0, 0)

    def places(self, image: Image.Image) -> Likely:
        """Return the places of an RGB image that look most like the crop.

        The placements are those of the part that :attr:`box` names.
        """
        if image.size != self._size:
            self._spectra.clear()
            self._size = image.size
        search, sought = self._search, self._size_sought
        longest = self._cells * max(image.size)
        wanted = max(search.smallest, SMALLEST_SIDE / self._side)
        smallest = max(wanted, longest / _LONGEST_SEARCHED)
        # > A little more than fits is tried, because the exact size is not known yet.
        largest = min(
            search.largest,
            1.05 * min(image.width / self._whole[0], image.height / self._whole[1]),
        )
        trials = [
            (scale, self._angles, _PEAKS)
            for scale in _scales(smallest, largest, self._step)
        ]
        if (
            search.smallest <= 1 <= largest
            and self._side >= SMALLEST_SIDE
            and longest <= _LONGEST_UNCHANGED
        ):
            trials.append((1.0, [0.0], _PEAKS_UNCHANGED))
        if not trials:
            return Likely([], None, wanted <= largest)

        halves = _halves(_along(image, self._axis))
        found: list[tuple[float, Placement]] = []
        for scale, angles, most in trials:
            reduced = _reduced(halves, self._cells / scale)
            for peak in self._peaks(reduced, angles, most):
                middle = (
                    peak.x * image.width / reduced.shape[1],
                    peak.y * image.height / reduced.shape[0],
                )
                angle = math.radians(peak.angle)
                turn = scale * complex(math.cos(angle), math.sin(angle))
                found.append((peak.score, Placement.around(middle, turn, sought)))
        found.sort(key=lambda entry: -entry[0])
        tried = (smallest, largest) if smallest <= largest else (1.0, 1.0)
        places = _apart([place for _, place in found], sought)
        return Likely(places, tried, smallest > wanted)

    def _peaks(self, image: Floats, angles: list[float], most: int) -> Iterator[_Peak]:
        """Correlate the templates with every position, and give the best positions."""
        padded: Floats = np.pad(image - np.float32(image.mean()), _PAD, mode="edge")
        rows, columns = padded.shape
        shape = (_fast_length(rows), _fast_length(columns))
        plain, squared = _spectrum(padded, shape), _spectrum(np.square(padded), shape)
        for angle in angles:
            values, weight = self._templates[angle]
            height, width = values.shape
            total = float(weight.sum())
            if height > rows or width > columns or not total:
                continue
            # -- The sums under the template at every position, by way of the spectrum.
            by = self._spectra_of(angle, shape)
            products = [plain * by.values, plain * by.weight, squared * by.weight]
            sums: Floats = np.asarray(fft.irfft2(np.stack(products), shape))
            product, mean, square = sums[:, : rows - height + 1, : columns - width + 1]
            faint = FAINT_VARIANCE * total
            own = float((values * values / np.maximum(weight, 1e-6)).sum()) + faint
            theirs = np.maximum(square - mean * mean / total, 0) + faint
            scores = product / np.sqrt(theirs * own)
            # -- The best position, then the best outside its surroundings, and so on.
            high, wide = max(2, height // 4), max(2, width // 4)
            for _ in range(most):
                row, column = divmod(int(np.argmax(scores)), scores.shape[1])
                score = float(scores[row, column])
                if score <= 0:
                    break
                x, y = column + width / 2 - _PAD, row + height / 2 - _PAD
                yield _Peak(score, angle, x, y)
                scores[
                    max(0, row - high) : row + high + 1,
                    max(0, column - wide) : column + wide + 1,
                ] = -1

    def _spectra_of(self, angle: float, shape: tuple[int, int]) -> _Spectra:
        """Return the spectra of a template, and keep them when they are small."""
        known = self._spectra.get((angle, shape))
        if known:
            return known
        values, weight = self._templates[angle]
        made = _Spectra(
            np.conj(_spectrum(values, shape)), np.conj(_spectrum(weight, shape))
        )
        if len(self._angles) * shape[0] * shape[1] <= _MOST_KEPT_CELLS:
            self._spectra[angle, shape] = made
        return made


def _scales(smallest: float, largest: float, step: float) -> list[float]:
    """Return the scales to try, evenly spaced as factors."""
    if smallest > largest:
        return []
    count = math.ceil(math.log(largest / smallest) / math.log1p(step)) + 1
    return [float(scale) for scale in np.geomspace(smallest, largest, count)]


def _telling_box(crop: Crop, cells: float) -> Box:
    """Return the part of a long crop that is easiest to tell from its surroundings.

    Such a part changes in both directions. One that changes in a single direction, such
    as an underline, could slide along it. The smaller eigenvalue of its summed slopes
    says how firmly the part is held in place.
    """
    width, height = crop.size
    length = math.ceil(_LONGEST_TEMPLATE_SIDE / cells)
    if max(width, height) <= length:
        return (0, 0, width, height)
    values, weight = _template(crop, cells, 0.0, _strongest_axis(crop))
    down, across = np.gradient(values)
    # > Beside a transparent cell, the change is made up.
    solid = ndimage.minimum_filter(weight, 3) >= 0.99
    along = 0 if width > height else 1
    sums = [
        np.append(0, np.cumsum((part * solid).sum(axis=along, dtype=np.float64)))
        for part in (across * across, down * down, across * down)
    ]
    count = len(sums[0]) - 1
    part = min(_LONGEST_TEMPLATE_SIDE, count)
    xx, yy, xy = (total[part:] - total[:-part] for total in sums)
    held = (xx + yy) / 2 - np.sqrt(((xx - yy) / 2) ** 2 + xy**2)
    start = round(int(np.argmax(held)) * max(width, height) / count)
    start = min(start, max(width, height) - length)
    if width > height:
        return (start, 0, start + length, height)
    return (0, start, width, start + length)


def _strongest_axis(crop: Crop) -> Floats:
    """Return the mixture of red, green and blue that shows the most of the crop.

    Brightness alone would miss a crop whose colors differ and whose brightness does
    not. The absolute parts add up to 1.
    """
    small = (min(64, crop.image.width), min(64, crop.image.height))
    colors = np.asarray(crop.image.resize(small, Image.Resampling.BOX), np.float64)
    shown = np.asarray(crop.weight.resize(small, Image.Resampling.NEAREST)) > 0
    if np.count_nonzero(shown) < 4:
        return np.array([0.299, 0.587, 0.114], dtype=np.float32)
    # > The small constant decides for a crop in which the channels vary equally.
    spread = np.cov(colors[shown].T) + 1e-3 * np.eye(3)
    axis = np.linalg.eigh(spread)[1][:, -1]
    axis = axis if axis.sum() >= 0 else -axis
    return (axis / np.abs(axis).sum()).astype(np.float32)


def _along(image: Image.Image, axis: Floats) -> Image.Image:
    """Mix the colors of an image into one channel, which stays between 0 and 255."""
    red, green, blue = (float(part) for part in axis)
    offset = -255 * sum(min(0.0, part) for part in (red, green, blue))
    return image.convert("L", (red, green, blue, offset))


def _halves(image: Image.Image) -> list[Image.Image]:
    """Return an image and its halves, so that no trial has to reduce the whole image."""
    halves = [image]
    while min(halves[-1].size) > 64:
        halves.append(halves[-1].reduce(2))
    return halves


def _reduced(halves: list[Image.Image], factor: float) -> Floats:
    """Return the image at a factor of its size, from the smallest half that is enough."""
    whole = halves[0]
    size = (max(1, round(whole.width * factor)), max(1, round(whole.height * factor)))
    source = next(
        (
            half
            for half in reversed(halves)
            if half.width >= size[0] and half.height >= size[1]
        ),
        whole,
    )
    return np.asarray(source.resize(size, Image.Resampling.BILINEAR), np.float32)


def _template(crop: Crop, cells: float, angle: float, axis: Floats) -> _Template:
    """Reduce the crop and turn it clockwise, with weights for its visible part."""
    width = max(1, round(crop.image.width * cells))
    height = max(1, round(crop.image.height * cells))
    small = crop.image.resize((width, height), Image.Resampling.BILINEAR)
    values: Floats = np.asarray(small, np.float32) @ axis
    shown = crop.weight.resize((width, height), Image.Resampling.BOX)
    weight: Floats = np.asarray(shown, np.float32) / np.float32(255)
    if angle:
        turn = math.radians(angle)
        cosine, sine = math.cos(turn), math.sin(turn)
        columns = math.ceil(width * cosine + height * abs(sine))
        rows = math.ceil(width * abs(sine) + height * cosine)
        y, x = np.mgrid[0:rows, 0:columns] + 0.5
        x, y = x - columns / 2, y - rows / 2
        where = np.stack(
            [
                -x * sine + y * cosine + height / 2 - 0.5,
                x * cosine + y * sine + width / 2 - 0.5,
            ]
        )
        values = _read(values, where, "nearest")
        weight = _read(weight, where, "constant")
    weight = np.where(weight >= 0.5, weight, 0).astype(np.float32)
    total = float(weight.sum())
    mean = float((values * weight).sum()) / total if total else 0.0
    return _Template(((values - mean) * weight).astype(np.float32), weight)


def _read(values: Floats, where: NDArray[np.float64], beyond: str) -> Floats:
    """Read a picture between its cells. ``beyond`` says what lies outside it."""
    read = ndimage.map_coordinates(values, where, order=1, mode=beyond)
    return np.asarray(read, np.float32)


def _fast_length(least: int) -> int:
    """Return the next length for which a spectrum is quick to compute."""
    return cast(int, fft.next_fast_len(least, real=True))


def _spectrum(values: Floats, shape: tuple[int, int]) -> NDArray[np.complex64]:
    """Return the spectrum of a real picture, padded with zeros to a shape."""
    return np.asarray(fft.rfft2(values, shape))


def _apart(places: list[Placement], size: tuple[int, int]) -> list[Placement]:
    """Keep the best of the places that lie close together at a similar size."""
    kept: list[Placement] = []
    for place in places:
        middle = place.middle(size)
        near = place.scale * min(size) / 6
        if all(
            math.dist(middle, other.middle(size)) > near
            or abs(math.log(place.scale / other.scale)) > 0.25
            for other in kept
        ):
            kept.append(place)
            if len(kept) == _MOST_PLACES:
                break
    return kept
