"""The request side of the inventory operation: it reports what each image is.

Each image is decoded on its own, so one broken image is reported beside the others
and does not fail the call. The operation stops before the next image once the images
decoded so far hold ``mostPixels`` pixels, and the caller sends the rest again.
"""

from typing import Any

from ._codec import BrokenImage, decode
from ._pixels import ImageRefusal
from ._protocol import (
    MAX_PIXELS,
    OUT_OF_MEMORY,
    Outcome,
    Problem,
    check_options,
    input_facts,
    is_int,
)

_OPTIONS = {"mostPixels"}

# > A request of 200 MiB can hold far more pixels than one worker decodes in its time.
MOST_PIXELS = 1_000_000_000


def inventory_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Report the facts or the refusal of each image, in the order of the request.

    :return: An outcome whose result holds ``images``, one entry per examined image.
    """
    if not payloads:
        raise Problem("The inventory operation takes at least one image.")
    check_options(options, _OPTIONS, "inventory")
    most_pixels = _most_pixels(options.get("mostPixels"))
    entries: list[dict[str, Any]] = []
    decoded_pixels = 0
    for data in payloads:
        # > The first image is always examined, because no pixels are counted yet.
        if decoded_pixels >= most_pixels:
            break
        entry, pixels = _examine(data)
        entries.append(entry)
        decoded_pixels += pixels
    return Outcome({"images": entries})


def _most_pixels(value: object) -> int:
    """Return the pixel budget of the request, or its default when it is missing."""
    if value is None:
        return MOST_PIXELS
    if not is_int(value) or value < 1:
        raise Problem("The option mostPixels must be a positive whole number.")
    return value


def _examine(data: bytes) -> tuple[dict[str, Any], int]:
    """Decode one image and describe it, or describe why it is refused.

    :return: The entry for the answer, and the pixels of the image when it decoded.
    """
    try:
        item = decode(data, max_pixels=MAX_PIXELS)
    except BrokenImage as refusal:
        return {"problem": str(refusal), "broken": True}, 0
    except ImageRefusal as refusal:
        return {"problem": str(refusal), "broken": False}, 0
    except MemoryError:
        return {"problem": OUT_OF_MEMORY, "broken": False}, 0
    width, height = item.image.size
    return {**input_facts(item), "size": [width, height]}, width * height
