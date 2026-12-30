"""Find every place where an image has exactly the pixels of a crop.

A crop that nobody resized or saved with loss is found this way with certainty, and so is
each further place with the same pixels.
"""

import math
from typing import NamedTuple

import numpy as np
from PIL import Image

from ._placement import Crop

MOST_PLACES = 100
# > A blank area has many places whose first pixels fit. Beyond this number the search
# > would be slow, and the crop shows too little to be told apart there anyway.
_MOST_CANDIDATES = 2_000_000
_PROBES = 64
_WHOLE_IMAGE_PROBES = 6
# > The pixels to look up are chosen from about so many, evenly spread over the crop.
_MOST_CHOICES = 1_000_000


class Identical(NamedTuple):
    """The places with the same pixels, as left and top, and whether there may be more.

    When too many positions had to be compared, there are no places, and ``more`` is set.
    """

    places: list[tuple[int, int]]
    more: bool


class IdenticalSearch:
    """The search for one crop, which any number of images go through."""

    def __init__(self, crop: Crop) -> None:
        """Choose the pixels of the crop that are looked up first."""
        self._wanted = np.asarray(crop.image)
        self._shown = np.asarray(crop.weight) > 0
        self._probes = _probes(self._wanted, self._shown) if crop.visible else []

    def places(self, image: Image.Image) -> Identical:
        """Return the places of an RGB image that equal the crop, in reading order.

        A few pixels of the crop are looked up first, the most unusual colors before the
        others, and only the places where all of them fit are compared as a whole.
        """
        return _places(self._wanted, self._shown, self._probes, np.asarray(image))


def _places(
    wanted: np.ndarray,
    shown: np.ndarray,
    probes: list[tuple[int, int]],
    pixels: np.ndarray,
) -> Identical:
    """Compare the crop with every position of an image that is large enough."""
    height, width = shown.shape
    rows, columns = pixels.shape[0] - height + 1, pixels.shape[1] - width + 1
    if columns < 1 or rows < 1 or not probes:
        return Identical([], False)

    fits = np.ones((rows, columns), dtype=bool)
    used = 0
    for v, u in probes[:_WHOLE_IMAGE_PROBES]:
        part = pixels[v : v + rows, u : u + columns]
        for channel in range(3):
            fits &= part[:, :, channel] == wanted[v, u, channel]
        used += 1
        if np.count_nonzero(fits) <= _MOST_CANDIDATES // 100:
            break
    if np.count_nonzero(fits) > _MOST_CANDIDATES:
        return Identical([], True)
    tops, lefts = np.nonzero(fits)
    for v, u in probes[used:]:
        if not tops.size:
            break
        same = (pixels[tops + v, lefts + u] == wanted[v, u]).all(axis=1)
        tops, lefts = tops[same], lefts[same]

    places: list[tuple[int, int]] = []
    for top, left in zip(tops.tolist(), lefts.tolist(), strict=True):
        part = pixels[top : top + height, left : left + width]
        if ((part == wanted).all(axis=2) | ~shown).all():
            if len(places) == MOST_PLACES:
                return Identical(places, True)
            places.append((left, top))
    return Identical(places, False)


def _probes(wanted: np.ndarray, shown: np.ndarray) -> list[tuple[int, int]]:
    """Choose visible pixels to look up, the ones far from the mean color first."""
    # > A large crop as a whole would take gigabytes here.
    every = max(1, math.isqrt(shown.size // _MOST_CHOICES))
    if every > 1 and shown[::every, ::every].any():
        chosen = _probes(wanted[::every, ::every], shown[::every, ::every])
        return [(v * every, u * every) for v, u in chosen]
    where = np.argwhere(shown)
    colors = wanted[shown].astype(np.float32)
    unusual = np.abs(colors - colors.mean(axis=0)).sum(axis=1)
    # > The same pixels each time, so that a repeated call does the same work.
    some = np.random.default_rng(0).permutation(len(where))[: _PROBES - 1]
    chosen = np.unique(np.append(some, int(np.argmax(unusual))))
    chosen = chosen[np.argsort(-unusual[chosen], kind="stable")]
    # > Pixels of one color next to each other rule out little, so each color goes first
    # > once. The others follow.
    firsts = np.sort(np.unique(wanted[shown][chosen], axis=0, return_index=True)[1])
    chosen = np.append(chosen[firsts], np.delete(chosen, firsts))
    return [(int(v), int(u)) for v, u in where[chosen]]
