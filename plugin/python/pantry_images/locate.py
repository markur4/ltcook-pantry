"""Find where a crop lies in an image, also when it was resized or slightly turned.

Three steps follow each other. The first finds the places with exactly the pixels of the
crop. The second reduces both pictures and finds the places that look alike. The third
aligns those with growing detail and measures how well the crop matches. The search says
how good each place is. Whether one of them is the origin is for the caller to judge,
who knows the other images too.
"""

import math
from collections.abc import Iterable
from dataclasses import dataclass

from PIL import Image

from ._align import View
from ._coarse import CoarseSearch, Search
from ._identical import Identical, IdenticalSearch
from ._placement import Box, Crop, Match, Placement, distinct

# > The rounds of the alignment: the side of a square with the area of the crop, in cells.
_SIDES = (56, 112, 224, 448)
_MOST_ALIGNED = 8
MOST_MATCHES = 5
# > Below this score in the first round, no further round follows.
_LEAST_PROMISING = 0.6
# > The same holds for a place whose mismatch is so many times that of the best one, and
# > a little more. Such a place is no rival any more, and more detail only lowers it.
_RIVAL_SHARE = 4.0
_RIVAL_MARGIN = 0.01
# > A crop that lies on whole pixels at its own size loses at most this by saying so.
_EVEN_LOSS = 2e-4


@dataclass(frozen=True, slots=True)
class Found:
    """What a search found in one image."""

    matches: tuple[Match, ...]
    """Up to five distinct places, the best first."""
    identical: int
    """How many places have exactly the pixels of the crop."""
    more_identical: bool
    """Whether there are more than those, which were not counted."""
    scales: tuple[float, float] | None
    """The smallest and the largest scale that were tried, or None when none was: the crop
    does not fit, or with ``coarse``, the image is too large."""
    coarse: bool
    """Whether the image is so large that its smallest scales were left out."""


class Locator:
    """A search for one crop, which any number of images go through."""

    def __init__(self, crop: Crop, search: Search) -> None:
        """Prepare the search.

        :param crop: What :func:`~pantry_images._placement.prepare` made. A uniform one
            has no place that could be told from another, so the caller leaves it out.
        :param search: The scales and angles to try.
        """
        self._crop = crop
        takes_unchanged = search.smallest <= 1 <= search.largest
        self._identical = IdenticalSearch(crop) if takes_unchanged else None
        self._coarse = CoarseSearch(crop, search)
        # -- From the part that the coarse step looks for to the whole crop.
        boxes = _growing(self._coarse.box, crop.size)
        self._parts = [(box, crop.part(box)) for box in boxes[:-1]]

    def find(self, image: Image.Image) -> Found:
        """Return the distinct places of an RGB image that look most like the crop."""
        same = (
            self._identical.places(image) if self._identical else Identical([], False)
        )
        exact = [
            Match(
                placement=Placement(1.0, 0.0, float(left), float(top)),
                score=1.0,
                detail=1.0,
                difference=0.0,
                coverage=1.0,
                spread=0.0,
                identical=True,
            )
            for left, top in same.places
        ]
        likely = self._coarse.places(image)
        places = [self._widened(image, place) for place in likely.places]
        aligned = self._aligned(image, places, 1.0 if exact else 0.0)
        return Found(
            matches=tuple(distinct([*exact, *aligned], self._crop.size)[:MOST_MATCHES]),
            identical=len(exact),
            more_identical=same.more,
            scales=likely.scales,
            coarse=likely.coarse,
        )

    def _widened(self, image: Image.Image, place: Placement) -> Placement:
        """Turn the placement of a part of the crop into one of the whole crop.

        A small error in the angle of a part would be a large one at the ends of a long
        crop. The part is therefore aligned, then a larger one, and so on.
        """
        left, top, *_ = self._coarse.box
        place = place.shifted(-left, -top)
        for (left, top, *_), part in self._parts:
            guess = place.shifted(left, top)
            view = View(part, image, guess, _cells(part, guess, _SIDES[0]))
            if not view.is_empty:
                place = view.align(guess).shifted(-left, -top)
        return place

    def _aligned(
        self, image: Image.Image, places: list[Placement], best: float
    ) -> list[Match]:
        """Align the likely places, the more promising ones with growing detail.

        :param best: The score that another place has already, or 0.
        """
        crop = self._crop
        first, *further = _SIDES
        matches = self._ranked(_fitted(crop, image, place, first) for place in places)
        fitted: list[Match] = []
        # > The best place comes first, so that its rivals are measured against it.
        for match in matches[:_MOST_ALIGNED]:
            for side in further:
                # > More cells than pixels, in the crop or in the image, show nothing new.
                finest = min(1.0, match.placement.scale) * crop.side
                limit = _RIVAL_SHARE * (1 - best) + _RIVAL_MARGIN if best else 1.0
                if (
                    side / 2 >= finest
                    or match.score < _LEAST_PROMISING
                    or 1 - match.score > limit
                ):
                    break
                match = _fitted(crop, image, match.placement, side) or match
            fitted.append(match)
            best = max(best, match.score)
        return self._ranked(fitted)

    def _ranked(self, matches: Iterable[Match | None]) -> list[Match]:
        """Put the better matches first, and keep one of those that show one place."""
        # > The sort is stable, so equal matches keep the order of the coarse step.
        better = sorted(
            (match for match in matches if match and match.score > 0),
            key=lambda match: -match.score,
        )
        return distinct(better, self._crop.size)


def _fitted(
    crop: Crop, image: Image.Image, guess: Placement, side: float
) -> Match | None:
    """Align one place in cells of one size, and measure it."""
    view = View(crop, image, guess, _cells(crop, guess, side))
    if view.is_empty:
        return None
    match = view.measure(view.align(guess))
    even = _even(match.placement, crop) if match else None
    settled = view.measure(even) if even else None
    if match and settled and settled.score >= match.score - _EVEN_LOSS:
        return settled
    return match


def _cells(crop: Crop, guess: Placement, side: float) -> float:
    """Return the cells per pixel of the crop. The image never has fewer pixels than that."""
    return min(1.0, guess.scale, side / crop.side)


def _growing(box: Box, size: tuple[int, int]) -> list[Box]:
    """Return a box and larger ones, each up to twice as long, to the whole crop."""
    boxes = [box]
    while boxes[-1] != (0, 0, *size):
        left, top, right, bottom = boxes[-1]
        more = (max(right - left, bottom - top) + 1) // 2
        boxes.append(
            (
                max(0, left - more),
                max(0, top - more),
                min(size[0], right + more),
                min(size[1], bottom + more),
            )
        )
    return boxes


def _even(placement: Placement, crop: Crop) -> Placement | None:
    """Return the placement on whole pixels at scale 1, when it is less than one away."""
    even = Placement(1.0, 0.0, 0.0, 0.0)
    x, y = placement.middle(crop.size)
    u, v = even.middle(crop.size)
    even = Placement(1.0, 0.0, float(round(x - u)), float(round(y - v)))
    moved = map(math.dist, even.corners(crop.size), placement.corners(crop.size))
    return even if max(moved) < 1 else None
