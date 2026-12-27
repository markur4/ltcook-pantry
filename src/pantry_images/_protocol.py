"""What the worker's operations share: their outcome, their refusals and their options.

Each operation takes the decoded bytes of its images and the options of the request,
and returns an :class:`Outcome`. It refuses with :class:`Problem`, whose sentence the
worker passes on to the user. The parsers below turn JSON options into the tuples
that the image functions take, and refuse every other shape with a sentence that
names the option.
"""

import math
from typing import Any, NamedTuple, TypeGuard

from PIL import Image

from ._codec import Decoded, decode, encode_png
from ._pixels import Box, ImageRefusal
from ._regions import Point, Polygon, Region

# -- Limits shared by the operations.
MAX_PIXELS = 64_000_000
MAX_ANSWER_SIDE = 1568
MAX_POLYGON_POINTS = 1000
MAX_REGIONS = 64
# > Pillow's polygon drawing overflows far beyond this, and no image reaches it.
MAX_COORDINATE = 10_000_000

# -- The sentence for an image whose decoding ran out of memory in the worker.
OUT_OF_MEMORY = "The image needs more memory than the worker may use."


class Outcome(NamedTuple):
    """The result of an operation and the PNG files that go with it."""

    result: dict[str, Any]
    images: tuple[bytes, ...] = ()


class Problem(Exception):
    """A refusal with a sentence for the user, and the input that it concerns."""

    def __init__(self, message: str, image: int | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.image = image


def is_int(value: object) -> TypeGuard[int]:
    """Tell an integer from a boolean, which Python counts as an integer."""
    return isinstance(value, int) and not isinstance(value, bool)


def is_number(value: object) -> TypeGuard[int | float]:
    """Tell a finite number from a boolean and from infinity."""
    return (
        isinstance(value, int | float)
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def check_options(options: dict[str, Any], allowed: set[str], operation: str) -> None:
    """Refuse an option that the operation does not know."""
    unknown = sorted(set(options) - allowed)
    if unknown:
        raise Problem(f"The {operation} operation has an unknown option: {unknown[0]}.")


def parse_box(value: object, name: str) -> Box | None:
    """Turn a box option into a tuple, or refuse its shape."""
    if value is None:
        return None
    if not isinstance(value, list) or len(value) != 4 or not all(map(is_int, value)):
        raise Problem(f"The option {name} must be null or a list of four integers.")
    left, top, right, bottom = value
    return (left, top, right, bottom)


def parse_number(
    value: object,
    name: str,
    *,
    default: float,
    low: float | None = None,
    high: float | None = None,
) -> float:
    """Return a number option within its bounds, or its default when it is missing."""
    if value is None:
        return default
    if not is_number(value):
        raise Problem(f"The option {name} must be a number.")
    if (low is not None and value < low) or (high is not None and value > high):
        bounds = (
            f"between {low:g} and {high:g}"
            if low is not None and high is not None
            else f"at least {low:g}"
            if low is not None
            else f"at most {high:g}"
        )
        raise Problem(f"The option {name} must be {bounds}.")
    return float(value)


def parse_choice(value: object, name: str, choices: tuple[str, ...]) -> str:
    """Return one of the named choices, or the first one when the option is missing."""
    if value is None:
        return choices[0]
    if value not in choices:
        listed = ", ".join(choices[:-1]) + f" or {choices[-1]}"
        raise Problem(f"The option {name} must be {listed}.")
    return str(value)


def parse_flag(value: object, name: str) -> bool:
    """Return a boolean option, false when it is missing."""
    if value is None:
        return False
    if not isinstance(value, bool):
        raise Problem(f"The option {name} must be true or false.")
    return value


def parse_point(value: object, name: str) -> Point:
    """Turn ``[x, y]`` into a tuple of two finite numbers."""
    if not isinstance(value, list) or len(value) != 2 or not all(map(is_number, value)):
        raise Problem(f"The option {name} must be a point [x, y] of two numbers.")
    x, y = value
    if max(abs(x), abs(y)) > MAX_COORDINATE:
        raise Problem(
            f"The option {name} must lie within ±{MAX_COORDINATE:,} on both axes."
        )
    return (float(x), float(y))


def parse_polygon(value: object, name: str) -> Polygon | None:
    """Turn a list of points into a polygon, or refuse its shape."""
    if value is None:
        return None
    if not isinstance(value, list) or not 3 <= len(value) <= MAX_POLYGON_POINTS:
        raise Problem(
            f"The option {name} must be a list of 3 to {MAX_POLYGON_POINTS} points."
        )
    return tuple(
        parse_point(point, f"{name}[{index}]") for index, point in enumerate(value)
    )


def parse_regions(value: object, name: str) -> tuple[Region, ...]:
    """Turn a list of boxes and polygons into regions, as ``protect`` takes them.

    A box is a list of four integers, and a polygon a list of three or more points.
    """
    if value is None:
        return ()
    if not isinstance(value, list) or len(value) > MAX_REGIONS:
        raise Problem(
            f"The option {name} must be a list of up to {MAX_REGIONS} regions."
        )
    regions: list[Region] = []
    for index, entry in enumerate(value):
        label = f"{name}[{index}]"
        if isinstance(entry, list) and len(entry) == 4 and all(map(is_int, entry)):
            left, top, right, bottom = entry
            regions.append((left, top, right, bottom))
            continue
        if (
            isinstance(entry, list)
            and entry
            and all(isinstance(p, list) for p in entry)
        ):
            polygon = parse_polygon(entry, label)
            if polygon is not None:
                regions.append(polygon)
                continue
        raise Problem(
            f"The option {label} must be a box of four integers or a list of points."
        )
    return tuple(regions)


def decode_input(data: bytes, index: int) -> Decoded:
    """Decode one input, and name its index when it is refused."""
    try:
        return decode(data, max_pixels=MAX_PIXELS)
    except ImageRefusal as refusal:
        raise Problem(str(refusal), image=index) from None


def input_facts(item: Decoded) -> dict[str, Any]:
    """Describe what the file was before it became an 8-bit image."""
    return {
        "format": item.format,
        "mode": item.mode,
        "frames": item.frames,
        "oriented": item.oriented,
    }


def fit_picture(image: Image.Image) -> tuple[Image.Image, float]:
    """Shrink a picture for the agent so that its long side fits the answer limit.

    A picture that fits already is returned as it is. Used for previews, where a
    smaller copy is fine, unlike a montage, which refuses instead.

    :return: The picture and the factor that was applied, 1 when none was.
    """
    side = max(image.size)
    if side <= MAX_ANSWER_SIDE:
        return image, 1.0
    factor = MAX_ANSWER_SIDE / side
    size = (
        max(1, round(image.width * factor)),
        max(1, round(image.height * factor)),
    )
    return image.resize(size, Image.Resampling.LANCZOS), factor


def edit_outcome(
    result: Image.Image,
    report: dict[str, object],
    inputs: list[Decoded],
    *,
    extra: dict[str, Any] | None = None,
    picture: Image.Image | None = None,
) -> Outcome:
    """Answer an editing operation: its numbers, the new PNG and an optional picture.

    The first answer image is the edited image at full size, for the server to write
    to the output file. The second, when there is one, is a picture for the agent,
    shrunk to fit the answer limit.

    :param report: What :func:`change_report` counted.
    :param extra: The operation's own facts, such as its geometry.
    :param picture: What ``show`` asked for.
    """
    answer: dict[str, Any] = {
        "size": list(result.size),
        "mode": result.mode,
        "change": report,
        **(extra or {}),
        "inputs": [input_facts(item) for item in inputs],
    }
    images = [encode_png(result)]
    if picture is not None:
        shown, factor = fit_picture(picture)
        answer["picture"] = {"size": list(shown.size), "factor": round(factor, 4)}
        images.append(encode_png(shown))
    return Outcome(answer, tuple(images))
