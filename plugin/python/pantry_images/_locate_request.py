"""The request side of the search for a crop: the operations ``locate`` and ``place``.

``locate`` looks for a crop in each of the other images. Each image is decoded on its own,
so one broken image is reported beside the others and does not fail the call. A search
takes much longer than reading an image, so the operation stops before the next one when
its time is up, and the caller sends the rest again.

``place`` draws the places that the caller chose: the crop, the same part of the image
in the frame of the crop, and the whole image with the outline of the place.
"""

import math
import time
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from ._coarse import SMALLEST_SIDE, Search
from ._codec import BrokenImage, decode, encode_png
from ._pixels import ImageRefusal
from ._placement import Crop, Match, Placement, on_white, prepare
from ._protocol import (
    MAX_COORDINATE,
    MAX_PIXELS,
    OUT_OF_MEMORY,
    Outcome,
    Problem,
    check_options,
    decode_input,
    fit_picture,
    input_facts,
    is_int,
    is_number,
    parse_flag,
    parse_number,
)
from .locate import Found, Locator

_LOCATE_OPTIONS = {"smallest", "largest", "angle", "copies", "seconds"}
_PLACE_OPTIONS = {"places"}
_PLACE_KEYS = {"image", "placement", "label"}

# -- Limits of the options.
_SCALES = (0.05, 20.0)
_MAX_ANGLE = 30.0
_MOST_PLACES = 4

# > Below this side, a crop has too few pixels to be looked for at any size.
_SMALLEST_CROP_SIDE = 8

# -- The picture: the size of each of its three columns, and the parts between them.
_CELL = (500, 330)
_GAP = 12
_CAPTION = 20
_OUTLINE = (255, 0, 200)
_GROUND = (255, 255, 255)
_CHECKERS = ((255, 255, 255), (214, 214, 214))


def locate_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Look for the first image in each of the others, in the order of the request.

    :return: An outcome whose result holds ``crop``, the facts of the crop, and
        ``images``, one entry per searched image. A crop that no place can be told
        apart by has the key ``unusable``, and then no image is searched.
    """
    if len(payloads) < 2:
        raise Problem("The locate operation takes a crop and at least one image.")
    check_options(options, _LOCATE_OPTIONS, "locate")
    low, high = _SCALES
    smallest = parse_number(
        options.get("smallest"), "smallest", default=0.25, low=low, high=high
    )
    largest = parse_number(
        options.get("largest"), "largest", default=4.0, low=low, high=high
    )
    if smallest > largest:
        raise Problem("The option smallest must not be above the option largest.")
    angle = parse_number(
        options.get("angle"), "angle", default=10.0, low=0, high=_MAX_ANGLE
    )
    seconds = parse_number(options.get("seconds"), "seconds", default=20.0, low=0)
    until = time.monotonic() + seconds

    item = decode_input(payloads[0], 0)
    crop = prepare(item.image)
    facts = {
        **input_facts(item),
        "size": list(crop.size),
        "visible": round(crop.visible, 4),
    }
    unusable = _unusable(crop)
    if unusable:
        facts["unusable"] = unusable
        return Outcome({"crop": facts, "images": [{} for _ in payloads[1:]]})
    for_copies = parse_flag(options.get("copies"), "copies")
    if for_copies and smallest != largest:
        raise Problem("The option copies needs one size, so smallest and largest.")
    locator = Locator(crop, Search(smallest, largest, angle, for_copies))
    entries: list[dict[str, Any]] = []
    for data in payloads[1:]:
        # > The first image is always searched, so that each request moves on.
        if entries and time.monotonic() >= until:
            break
        entries.append(_entry(data, locator))
    return Outcome({"crop": facts, "images": entries})


def _unusable(crop: Crop) -> str | None:
    """Say why a crop cannot be looked for, or nothing."""
    if not crop.visible:
        return "It is fully transparent."
    if crop.uniform:
        return "All its visible pixels have one color."
    if min(crop.size) < _SMALLEST_CROP_SIDE or (
        math.sqrt(crop.visible) * crop.side < SMALLEST_SIDE
    ):
        return (
            f"It has too few visible pixels. {SMALLEST_SIDE} × {SMALLEST_SIDE} are"
            f" needed, and {_SMALLEST_CROP_SIDE} on the short side."
        )
    return None


def _entry(data: bytes, locator: Locator) -> dict[str, Any]:
    """Search one image, or describe why it is refused."""
    try:
        item = decode(data, max_pixels=MAX_PIXELS)
        found = locator.find(on_white(item.image))
    except BrokenImage as refusal:
        return {"problem": str(refusal), "broken": True}
    except ImageRefusal as refusal:
        return {"problem": str(refusal), "broken": False}
    except MemoryError:
        return {"problem": OUT_OF_MEMORY, "broken": False}
    return {**input_facts(item), "size": list(item.image.size), **_report(found)}


def _report(found: Found) -> dict[str, Any]:
    """Turn what a search found into JSON."""
    return {
        "matches": [_match(match) for match in found.matches],
        "identical": found.identical,
        "moreIdentical": found.more_identical,
        "scales": [round(scale, 4) for scale in found.scales] if found.scales else None,
        "isCoarse": found.coarse,
    }


def _match(match: Match) -> dict[str, Any]:
    return {
        "placement": [round(part, 6) for part in match.placement],
        "score": round(match.score, 5),
        "detail": round(match.detail, 4),
        "difference": round(match.difference, 5),
        "coverage": round(match.coverage, 4),
        "spread": round(match.spread, 3),
        "identical": match.identical,
    }


# ===============================================================
# == The picture
# ===============================================================


def place_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Draw the first image, a crop, beside each place that the options name.

    :return: An outcome with one PNG. Its result holds ``rows``, which says for each
        place at what scale its three parts are shown.
    """
    check_options(options, _PLACE_OPTIONS, "place")
    places = _parse_places(options.get("places"), len(payloads))
    crop = decode_input(payloads[0], 0).image
    images: dict[int, Image.Image] = {}
    rows: list[dict[str, Any]] = []
    width = 3 * _CELL[0] + 2 * _GAP
    sheet = Image.new("RGB", (width, len(places) * (_CELL[1] + _CAPTION + _GAP)))
    sheet.paste(_GROUND, (0, 0, *sheet.size))
    for number, (index, placement, label) in enumerate(places):
        if index not in images:
            images[index] = on_white(decode_input(payloads[index], index).image)
        top = number * (_CELL[1] + _CAPTION + _GAP)
        rows.append(_draw_row(sheet, top, crop, images[index], placement, label))
    picture, _ = fit_picture(sheet)
    return Outcome({"size": list(picture.size), "rows": rows}, (encode_png(picture),))


def _parse_places(value: object, image_count: int) -> list[tuple[int, Placement, str]]:
    """Check the option ``places``."""
    if not isinstance(value, list) or not 1 <= len(value) <= _MOST_PLACES:
        raise Problem(f"The option places must be a list of 1 to {_MOST_PLACES}.")
    places: list[tuple[int, Placement, str]] = []
    for number, entry in enumerate(value):
        name = f"places[{number}]"
        if not isinstance(entry, dict) or set(entry) != _PLACE_KEYS:
            raise Problem(f"The option {name} needs image, placement and label.")
        image, parts, label = entry["image"], entry["placement"], entry["label"]
        if not is_int(image) or not 1 <= image < image_count:
            raise Problem(f"The option {name}.image must be the index of an image.")
        if (
            not isinstance(parts, list)
            or len(parts) != 4
            or not all(
                is_number(part) and abs(part) <= MAX_COORDINATE for part in parts
            )
        ):
            raise Problem(f"The option {name}.placement must be four numbers.")
        placement = Placement(*(float(part) for part in parts))
        if not _SCALES[0] / 2 <= placement.scale <= _SCALES[1] * 2:
            raise Problem(f"The option {name}.placement has a scale out of bounds.")
        if not isinstance(label, str) or not label.isprintable() or len(label) > 40:
            raise Problem(f"The option {name}.label must be a short line of text.")
        places.append((image, placement, label))
    return places


def _draw_row(
    sheet: Image.Image,
    top: int,
    crop: Image.Image,
    image: Image.Image,
    placement: Placement,
    label: str,
) -> dict[str, Any]:
    """Draw the crop, the place in its frame, and the whole image with the outline."""
    shown = min(_CELL[0] / crop.width, _CELL[1] / crop.height, 4.0)
    size = (max(1, round(crop.width * shown)), max(1, round(crop.height * shown)))
    enlarge = Image.Resampling.NEAREST if shown >= 2 else Image.Resampling.LANCZOS
    first = _on_checkers(crop).resize(size, enlarge)
    second = _framed(image, placement, crop.size, size)
    whole = min(_CELL[0] / image.width, _CELL[1] / image.height, 1.0)
    third = image.resize(
        (max(1, round(image.width * whole)), max(1, round(image.height * whole))),
        Image.Resampling.LANCZOS,
        reducing_gap=3.0,
    )
    outline = [(x * whole, y * whole) for x, y in placement.corners(crop.size)]
    ImageDraw.Draw(third).line([*outline, *outline[:2]], fill=_OUTLINE, width=3)

    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=14)
    captions = (
        f"{label}: the crop, shown at {shown:.2f}",
        "the image there, fitted to the crop",
        f"the whole image, shown at {whole:.2f}",
    )
    for column, (part, caption) in enumerate(
        zip((first, second, third), captions, strict=True)
    ):
        left = column * (_CELL[0] + _GAP)
        draw.text((left + 2, top + 1), caption, fill="black", font=font)
        sheet.paste(part, (left, top + _CAPTION))
    return {"crop": round(shown, 4), "image": round(whole, 4)}


def _framed(
    image: Image.Image,
    placement: Placement,
    crop_size: tuple[int, int],
    size: tuple[int, int],
) -> Image.Image:
    """Read the image in the frame of the crop, so that both stand alike."""
    across, down = crop_size[0] / size[0], crop_size[1] / size[1]
    # > Where the picture is smaller than the place, it is read finer and then reduced.
    finer = max(1, math.ceil(placement.scale * max(across, down)))
    a, b, left, top = placement
    across, down = across / finer, down / finer
    read = image.transform(
        (size[0] * finer, size[1] * finer),
        Image.Transform.AFFINE,
        (a * across, -b * down, left, b * across, a * down, top),
        Image.Resampling.BICUBIC,
        fillcolor=_CHECKERS[1],
    )
    return read.reduce(finer) if finer > 1 else read


def _on_checkers(image: Image.Image) -> Image.Image:
    """Put an image on a gray pattern, so that its transparent parts show."""
    if image.mode != "RGBA":
        return image.convert("RGB")
    ground = Image.new("RGB", image.size, _CHECKERS[0])
    side = max(4, min(image.size) // 12)
    draw = ImageDraw.Draw(ground)
    for y in range(0, image.height, side):
        for x in range((y // side % 2) * side, image.width, 2 * side):
            draw.rectangle((x, y, x + side - 1, y + side - 1), fill=_CHECKERS[1])
    ground.paste(image, mask=image.getchannel("A"))
    return ground
