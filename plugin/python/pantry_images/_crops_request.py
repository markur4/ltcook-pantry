"""The request side of the crops operation: it cuts boxes out of images as PNG files.

Each image is decoded on its own and released before the next one is decoded. Every
box is checked against its own image first, so that no crop is padded with pixels
from outside the picture. The PNG files are returned only when nothing is wrong, so a
caller never receives some crops of a request that has a problem.
"""

from dataclasses import dataclass, field
from io import BytesIO
from typing import Any, NamedTuple

from PIL import Image

from ._codec import decode, encode_png
from ._pixels import Box, ImageRefusal
from ._protocol import (
    MAX_PIXELS,
    OUT_OF_MEMORY,
    Outcome,
    Problem,
    check_options,
    input_facts,
    is_int,
    parse_box,
    parse_flag,
)

_OPTIONS = {"crops", "mostBytes", "preview"}
_CROP_KEYS = {"image", "box"}

# > A bound on the crops of one call, so that one answer stays a manageable size.
MAX_CROPS = 200
MOST_BYTES = 60 * 1024 * 1024
_MIB = 1024 * 1024
# > sRGB is the profile that a crop may leave out, so only other profiles count.
_SRGB_NAMES = (b"sRGB", "sRGB".encode("utf-16-be"))
# > A linear variant has sRGB in its name too, and looks much darker without its profile.
_LINEAR_NAMES = (b"inear", "inear".encode("utf-16-be"))


class _CropSpec(NamedTuple):
    """One crop of the request, before its image is decoded."""

    image: int
    box: Box


@dataclass
class _Run:
    """The state that the images of one crops call share."""

    most_bytes: int
    preview: bool
    sources: list[dict[str, Any] | None] = field(default_factory=list)
    image_problems: list[dict[str, Any]] = field(default_factory=list)
    crop_problems: dict[int, dict[str, Any]] = field(default_factory=dict)
    stored: dict[int, bytes] = field(default_factory=dict)
    stored_bytes: int = 0

    def clean(self) -> bool:
        """Tell whether no image and no crop has a problem so far."""
        return not self.image_problems and not self.crop_problems


def crops_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Cut the boxes of the request out of their images, or report every problem.

    :return: An outcome whose result holds ``sources`` and ``problems``. Its images are
        the PNG files of the crops in the order of the request. It has none when a
        problem was found or when ``preview`` is true.
    """
    if not payloads:
        raise Problem("The crops operation takes at least one image.")
    check_options(options, _OPTIONS, "crops")
    specs = _parse_crops(options.get("crops"), len(payloads))
    run = _Run(
        most_bytes=_most_bytes(options.get("mostBytes")),
        preview=parse_flag(options.get("preview"), "preview"),
    )
    wanted: dict[int, list[tuple[int, Box]]] = {}
    for number, spec in enumerate(specs):
        wanted.setdefault(spec.image, []).append((number, spec.box))
    for index, data in enumerate(payloads):
        _cut_image(run, index, data, wanted.get(index, []))

    problems = run.image_problems + [
        run.crop_problems[number] for number in sorted(run.crop_problems)
    ]
    if problems or run.preview:
        images: tuple[bytes, ...] = ()
    else:
        images = tuple(run.stored[number] for number in range(len(specs)))
    return Outcome({"sources": run.sources, "problems": problems}, images)


def _most_bytes(value: object) -> int:
    """Return the byte budget of the PNG files, or its default when it is missing."""
    if value is None:
        return MOST_BYTES
    if not is_int(value) or value < 1:
        raise Problem("The option mostBytes must be a positive whole number.")
    return value


def _parse_crops(value: object, image_count: int) -> list[_CropSpec]:
    """Check the crops option and its indexes into the list of images."""
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_CROPS:
        raise Problem(f"The option crops must be a list of 1 to {MAX_CROPS} crops.")
    specs: list[_CropSpec] = []
    for number, entry in enumerate(value):
        name = f"crops[{number}]"
        if not isinstance(entry, dict):
            raise Problem(f"The option {name} must be an object.")
        unknown = sorted(set(entry) - _CROP_KEYS)
        if unknown:
            raise Problem(f"The option {name} has an unknown key: {unknown[0]}.")
        image = entry.get("image")
        if not is_int(image) or not 0 <= image < image_count:
            raise Problem(
                f"The option {name}.image must be the index of one of the"
                f" {image_count} images."
            )
        box = parse_box(entry.get("box"), f"{name}.box")
        if box is None:
            raise Problem(f"The option {name}.box must be a list of four integers.")
        specs.append(_CropSpec(image, box))
    return specs


def _cut_image(
    run: _Run, index: int, data: bytes, wanted: list[tuple[int, Box]]
) -> None:
    """Decode one image, check its boxes and cut its crops while nothing is wrong.

    The decoded image lives only in this call, so it is released before the next image
    is decoded.

    :param wanted: The crops of this image, each with its number in the request.
    """
    try:
        item = decode(data, max_pixels=MAX_PIXELS)
    except ImageRefusal as refusal:
        _refuse_image(run, index, str(refusal))
        return
    except MemoryError:
        _refuse_image(run, index, OUT_OF_MEMORY)
        return
    width, height = item.image.size
    # > The profile decides how the colors look, and a crop leaves it out.
    run.sources.append(
        {
            **input_facts(item),
            "size": [width, height],
            "profile": _has_profile(item.image),
        }
    )
    for number, box in wanted:
        problem = _box_problem(box, width, height)
        if problem is not None:
            run.crop_problems[number] = {"crop": number, "problem": problem}
    if run.preview:
        return
    for number, box in wanted:
        # > Stop at the first problem, so that no PNG is made for a refused request.
        if not run.clean():
            return
        _store(run, number, item.image.crop(box))


def _refuse_image(run: _Run, index: int, sentence: str) -> None:
    """Record an image that is refused, and that has no source entry."""
    run.sources.append(None)
    run.image_problems.append({"image": index, "problem": sentence})


def _has_profile(image: Image.Image) -> bool:
    """Tell whether an image carries an ICC profile other than sRGB."""
    profile = image.info.get("icc_profile")
    if not isinstance(profile, bytes) or not profile:
        return False
    is_linear = any(name in profile for name in _LINEAR_NAMES)
    return is_linear or not any(name in profile for name in _SRGB_NAMES)


def _box_problem(box: Box, width: int, height: int) -> str | None:
    """Name why a box cannot be cut from an image, or return None when it can."""
    left, top, right, bottom = box
    if left >= right or top >= bottom:
        return "empty"
    if left < 0 or top < 0 or right > width or bottom > height:
        return "outside"
    return None


def _store(run: _Run, number: int, crop: Image.Image) -> None:
    """Encode a crop as PNG, check that it reads back unchanged, and keep it."""
    data = encode_png(crop)
    # > A PNG that reads back differently would lose pixels or alpha in the export.
    stored = Image.open(BytesIO(data), formats=["PNG"])
    if (
        stored.mode != crop.mode
        or stored.size != crop.size
        or stored.tobytes() != crop.tobytes()
    ):
        raise Problem("A crop could not be stored without loss.")
    run.stored_bytes += len(data)
    if run.stored_bytes > run.most_bytes:
        mebibytes = max(1, run.most_bytes // _MIB)
        raise Problem(
            f"The crops need more than {mebibytes} MiB as PNG files."
            " Export fewer or smaller crops in one call."
        )
    run.stored[number] = data
