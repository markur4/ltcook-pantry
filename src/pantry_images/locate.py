"""Find where a crop lies in an image, also when it was resized or slightly turned.

Three steps follow each other. The first finds the places with exactly the pixels of the
crop. The second reduces both pictures and finds the places that look alike. The third
aligns those with growing detail and measures how well the crop matches. The search says
how good each place is. Whether one of them is the origin is for the caller to judge,
who knows the other images too.
"""

import itertools
import math
from collections.abc import Iterable, Iterator
from dataclasses import dataclass

from PIL import Image

from ._align import View
from ._coarse import CoarseSearch, Search
from ._identical import Identical, IdenticalSearch
from ._placement import Box, Crop, Match, Placement, distinct

# > The crop is looked for once more at the sizes and angles of so many places, and then at
# > those of the best one, so many times at most.
_MOST_ALIKE = 3
_MOST_REPEATS = 3
# > The rounds of the alignment: the side of a square with the area of the crop, in cells.
_SIDES = (56, 112, 224, 448)
_MOST_ALIGNED = 8
MOST_MATCHES = 5
# > A start is a place that was found when no corner differs by more cells of the first
# > round.
_SAME_START = 0.5
# > For a good match, a round is repeated so often at most, until no corner moves by more
# > than this share of a cell. Places below this score never rose to 0.9 by a repeat.
_MOST_VIEWS = 4
_SETTLED = 0.05
_LEAST_REPEATED = 0.85
# > Below this score in the first round, no further round follows.
_LEAST_PROMISING = 0.6
# > The same holds for a place whose mismatch is so many times that of the best one, and a
# > little more. Such a place is no rival any more, and more detail only lowers it. The
# > first round starts from a rough guess, so equal places can differ more after it.
_RIVAL_SHARE = 4.0
_RIVAL_MARGINS = (0.1, 0.03, 0.01)
# > The image is read in so many cells per pixel at most.
_MOST_ENLARGED = 1.5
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
        self._is_for_copies = search.for_copies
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
        if self._is_for_copies:
            likely = self._coarse.copies(image)
            rough = self._ranked(self._roughly(image, likely.places))
        else:
            likely = self._coarse.places(image)
            places = [self._widened(image, place) for place in likely.places]
            rough = self._ranked(self._roughly(image, places))
            rough = self._with_similar(image, rough)
        aligned = self._aligned(image, rough, has_exact=bool(exact))
        matches = distinct([*exact, *aligned], self._crop.size, is_final=True)
        return Found(
            matches=tuple(matches[:MOST_MATCHES]),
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

    def _with_similar(self, image: Image.Image, matches: list[Match]) -> list[Match]:
        """Add the places that the first search has missed among many similar ones.

        They are looked for at the sizes and angles of the best matches, and at the only
        size when the caller knows it. A match in the wrong row of a table has ones that
        are a little off, because its text is another one. At these, a search finds a
        better row, whose size and angle are more exact, and so on.
        """
        size = self._crop.size
        tried: list[complex] = []
        known = [
            place
            for place in self._coarse.known
            if self._coarse.is_wanted(image, place)
        ]
        most = _MOST_ALIKE
        for _ in range(1 + _MOST_REPEATS):
            wanted = (
                match.placement
                for match in matches
                if self._coarse.is_wanted(image, match.placement)
            )
            alike = [*known, *itertools.islice(wanted, most)]
            known = []
            # > A place that was found is not aligned again. A start that failed is no
            # > such place, because a slightly better size may lead to the right one.
            ends = [
                match.placement.corners(size)
                for match in matches
                if match.score >= _LEAST_PROMISING
            ]
            others = [
                place
                for place in self._coarse.places_like(image, alike, tried)
                if all(
                    max(map(math.dist, place.corners(size), end))
                    > _SAME_START * place.scale * self._crop.side / _SIDES[0]
                    for end in ends
                )
            ]
            if not others:
                break
            matches = self._ranked([*matches, *self._roughly(image, others)])
            most = 1
        return matches

    def _roughly(
        self, image: Image.Image, places: list[Placement]
    ) -> Iterator[Match | None]:
        """Align places in the first round, which shows the more promising ones."""
        return (_fitted(self._crop, image, place, _SIDES[0]) for place in places)

    def _aligned(
        self, image: Image.Image, matches: list[Match], *, has_exact: bool
    ) -> list[Match]:
        """Align the more promising places with growing detail.

        :param matches: The places after the first round, the best first.
        :param has_exact: Whether the image has the exact pixels of the crop. No other
            place is a rival of those, so it needs no more detail.
        """
        crop = self._crop
        fitted: list[Match] = []
        # -- The best score of each round. More detail can raise a score a lot, as with thin
        # -- lines, so a place must not be dropped for what the best one gained by it.
        bests = [0.0] * len(_SIDES)
        # > The best place comes first, so that its rivals are measured against it.
        for match in matches[:_MOST_ALIGNED]:
            for at, (side, margin) in enumerate(
                zip(_SIDES[1:], _RIVAL_MARGINS, strict=True)
            ):
                bests[at] = max(bests[at], match.score)
                # > More cells than pixels, in the crop or in the image, show nothing new.
                finest = _finest(match.placement) * crop.side
                rival = 1.0 if has_exact else min(bests[at], bests[-1] or 1.0)
                if (
                    side / 2 >= finest
                    or match.score < _LEAST_PROMISING
                    or 1 - match.score > _RIVAL_SHARE * (1 - rival) + margin
                ):
                    break
                match = _fitted(crop, image, match.placement, side) or match
            fitted.append(match)
            bests[-1] = max(bests[-1], match.score)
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
    """Align one place in cells of one size, and measure it.

    The cells of the image are laid out at the guess. They fit those of the crop only
    when the place is where the guess is, so this is repeated from the place found.
    """
    best: Match | None = None
    for _ in range(_MOST_VIEWS):
        cells = _cells(crop, guess, side)
        match = _measured(crop, View(crop, image, guess, cells), guess)
        if not match or (best and match.score <= best.score):
            break
        best = match
        ends = match.placement.corners(crop.size), guess.corners(crop.size)
        moved = max(map(math.dist, *ends)) * cells / guess.scale
        if match.score < _LEAST_REPEATED or moved < _SETTLED:
            break
        guess = match.placement
    return best


def _measured(crop: Crop, view: View, guess: Placement) -> Match | None:
    """Align one place in a view, and measure it."""
    if view.is_empty:
        return None
    match = view.measure(view.align(guess))
    # > In coarse cells, the lines of a text can lead away from a place that was right.
    match = view.measure(guess, match.score if match else -1.0) or match
    even = _even(match.placement, crop) if match else None
    if not match or not even:
        return match
    return view.measure(even, match.score - _EVEN_LOSS) or match


def _cells(crop: Crop, guess: Placement, side: float) -> float:
    """Return the cells per pixel of the crop."""
    return min(_finest(guess), side / crop.side)


def _finest(placement: Placement) -> float:
    """Return the cells per pixel of the crop that show all of its detail.

    A crop that was enlarged has more pixels than detail. Reduced to the pixels of the
    image, it would get blurred, and a text would not match any more.
    """
    return min(1.0, _MOST_ENLARGED * placement.scale)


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
