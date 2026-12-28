"""What the search for a crop shares: the crop, a placement of it, and a match.

Coordinates are continuous, with x to the right and y down: the first pixel covers 0 to
1, and its center is at 0.5. A placement turns a point ``(u, v)`` of the crop into a
point ``(x, y)`` of the image::

    x = a * u - b * v + left
    y = b * u + a * v + top
"""

import math
from dataclasses import dataclass
from typing import NamedTuple

import numpy as np
from numpy.typing import NDArray
from PIL import Image

Floats = NDArray[np.float32]
Point = tuple[float, float]
Box = tuple[int, int, int, int]

# > A pixel below this alpha lets its background through, so its color says little.
_VISIBLE_ALPHA = 250
# > Two placements are one place when their corners differ by less than this share of
# > the short side of the crop, or by fewer pixels than the second number.
_SAME_PLACE = 0.08
_SAME_PLACE_PIXELS = 2.0


class Placement(NamedTuple):
    """Where a crop lies in an image, as the four numbers of its transform."""

    a: float
    b: float
    left: float
    top: float

    @classmethod
    def around(cls, middle: Point, turn: complex, size: tuple[int, int]) -> "Placement":
        """Place the middle of a crop on a point.

        :param middle: The point of the image.
        :param turn: The scale and the angle, as ``a + b * 1j``.
        :param size: The size of the crop.
        """
        a, b = turn.real, turn.imag
        u, v = size[0] / 2, size[1] / 2
        return cls(a, b, middle[0] - (a * u - b * v), middle[1] - (b * u + a * v))

    @property
    def scale(self) -> float:
        """Pixels of the image per pixel of the crop."""
        return math.hypot(self.a, self.b)

    def point(self, u: float, v: float) -> Point:
        """Return the point of the image for a point of the crop."""
        return (
            self.a * u - self.b * v + self.left,
            self.b * u + self.a * v + self.top,
        )

    def shifted(self, u: float, v: float) -> "Placement":
        """Return the placement with a point of the crop as the new origin."""
        return Placement(self.a, self.b, *self.point(u, v))

    def middle(self, size: tuple[int, int]) -> Point:
        """Return the point of the image for the middle of the crop."""
        return self.point(size[0] / 2, size[1] / 2)

    def corners(self, size: tuple[int, int]) -> list[Point]:
        """Return the corners of the crop in the image, clockwise from its top left."""
        width, height = size
        return [
            self.point(u, v)
            for u, v in ((0, 0), (width, 0), (width, height), (0, height))
        ]


@dataclass(frozen=True, slots=True)
class Match:
    """A placement, and how well the crop matches there."""

    placement: Placement
    score: float
    """The correlation of the colors: 1 for the same picture, also when it is brighter
    or has more contrast."""
    detail: float
    """The same for the fine detail alone. A crop of a smooth area has little of it, so
    that noise lowers this number."""
    difference: float
    """The mean difference of the colors, from 0 to 1."""
    coverage: float
    """The share of the visible crop that lies inside the image."""
    spread: float
    """How far a corner can move, in pixels of the image, before the part that does not
    match has doubled. A crop with one straight edge can slide far along it."""
    identical: bool = False
    """Whether every visible pixel of the crop equals its pixel of the image."""


@dataclass(frozen=True, slots=True)
class Crop:
    """A crop that is ready to be looked for."""

    image: Image.Image
    """The colors in RGB. The transparent parts have the mean color of the others."""
    weight: Image.Image
    """255 where the crop is visible, and 0 where it is not."""
    visible: float
    """The share of the crop that is visible."""
    uniform: bool
    """Whether all visible pixels have one color, so that nothing tells places apart."""

    @property
    def size(self) -> tuple[int, int]:
        """The width and height."""
        return self.image.size

    @property
    def side(self) -> float:
        """The side of a square with the area of the crop."""
        return math.sqrt(self.image.width * self.image.height)

    def part(self, box: Box) -> "Crop":
        """Cut a part out, which is looked for in place of a very long crop."""
        weight = self.weight.crop(box)
        return Crop(
            image=self.image.crop(box),
            weight=weight,
            visible=weight.histogram()[255] / (weight.width * weight.height),
            uniform=self.uniform,
        )


def prepare(image: Image.Image) -> Crop:
    """Split a decoded crop into its colors and its visible part.

    :param image: An image in mode L, RGB or RGBA.
    """
    if image.mode == "RGBA":
        pixels = np.asarray(image)
        shown = pixels[:, :, 3] >= _VISIBLE_ALPHA
        colors = pixels[:, :, :3].copy()
        if shown.any():
            # > The hidden colors would bleed into the visible ones when the crop shrinks.
            colors[~shown] = np.rint(colors[shown].mean(axis=0)).astype(np.uint8)
    else:
        colors = np.asarray(image.convert("RGB"))
        shown = np.ones(colors.shape[:2], dtype=bool)
    visible = colors[shown]
    return Crop(
        image=Image.fromarray(colors),
        weight=Image.fromarray(np.where(shown, 255, 0).astype(np.uint8)),
        visible=float(shown.mean()),
        uniform=not visible.size or bool((visible == visible[0]).all()),
    )


def on_white(image: Image.Image) -> Image.Image:
    """Bring a decoded image to RGB, with its transparent parts on white."""
    if image.mode != "RGBA":
        return image.convert("RGB")
    ground = Image.new("RGB", image.size, "white")
    ground.paste(image, mask=image.getchannel("A"))
    return ground


def distinct(
    matches: list[Match], size: tuple[int, int], *, is_final: bool = False
) -> list[Match]:
    """Keep the first of the matches that show one place.

    :param matches: The better ones first.
    :param size: The size of the crop.
    :param is_final: Whether no further alignment follows. Matches that are closer
        together than the better one is certain then show one place too. Before, one of
        them could still lead to another place.
    """
    kept: list[tuple[Match, list[Point]]] = []
    for match in matches:
        corners = match.placement.corners(size)
        near = max(_SAME_PLACE_PIXELS, _SAME_PLACE * match.placement.scale * min(size))
        if all(
            max(map(math.dist, corners, other))
            > (max(near, better.spread) if is_final else near)
            for better, other in kept
        ):
            kept.append((match, corners))
    return [match for match, _ in kept]
