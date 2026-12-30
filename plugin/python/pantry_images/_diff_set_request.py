"""The request side of the diff_set operation: it compares many pairs of images.

Each row names a pair and the region in which it may differ. A row is compared on its
own, so a damaged file, a wrong mask or a pair that needs too much memory is reported
for that row and does not fail the others. The operation stops before the next row when
its time is up, and the caller sends the rest again.
"""

import time
from collections.abc import Iterable
from dataclasses import asdict
from typing import Any, NamedTuple

from PIL import Image

from ._codec import Decoded, to_common_mode
from ._inventory_request import _damage_that_opens
from ._pixels import Box, ImageRefusal, region
from ._protocol import (
    OUT_OF_MEMORY,
    Outcome,
    Problem,
    check_options,
    decode_input,
    input_facts,
    is_int,
    parse_box,
    parse_number,
)
from .diff import diff

_OPTIONS = {"rows", "seconds"}
_ROW_KEYS = {"before", "after", "mask", "allowedBox"}

# > The server ends a worker after 60 seconds. The rest is for a last pair of large images.
_SECONDS = 20.0


class _Row(NamedTuple):
    """One pair by the indexes of its images, and the region that may change."""

    images: tuple[int, ...]
    """Before, after and, when there is one, the mask."""
    box: Box | None


class Comparable(NamedTuple):
    """Two images of one size and mode, and the gray mask of their allowed region."""

    before: Image.Image
    after: Image.Image
    mask: Image.Image | None


def comparable(decoded: list[Decoded]) -> Comparable:
    """Bring a pair, and its mask when there is one, to what :func:`diff` takes.

    :param decoded: Before, after and optionally the mask.
    :raises Problem: The sizes differ. Image 2 is the mask.
    """
    before, after = decoded[0].image, decoded[1].image
    if before.size != after.size:
        raise Problem(
            "The images differ in size: "
            f"{before.width} × {before.height} and {after.width} × {after.height}."
        )
    before, after = to_common_mode(before, after)
    mask = None
    if len(decoded) == 3:
        mask = decoded[2].image
        if mask.size != before.size:
            raise Problem(
                f"The mask is {mask.width} × {mask.height}"
                f" but the images are {before.width} × {before.height}.",
                image=2,
            )
        # > A mask in color becomes gray; only 0 and 255 are allowed in it.
        mask = mask.convert("L") if mask.mode != "L" else mask
    return Comparable(before, after, mask)


def diff_set_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Compare each row of the request, in order, until the time is up.

    :return: An outcome whose result holds ``rows``, one entry per row that was reached.
        An entry has ``summary`` and ``inputs`` as the diff operation gives them, or
        ``problem``, with ``image`` 0, 1 or 2 when it is about before, after or the mask.
    """
    check_options(options, _OPTIONS, "diff_set")
    rows = _parse_rows(options.get("rows"), len(payloads))
    seconds = parse_number(options.get("seconds"), "seconds", default=_SECONDS, low=0)
    until = time.monotonic() + seconds
    entries: list[dict[str, Any]] = []
    kept: dict[int, Decoded] = {}
    for row in rows:
        # > The first row is always compared, so that each request moves on.
        if entries and time.monotonic() >= until:
            break
        # > Rows often share a mask. Only the images of one row stay in memory.
        _keep_only(kept, row.images)
        entries.append(_entry(payloads, row, kept))
    return Outcome({"rows": entries})


def _keep_only(kept: dict[int, Decoded], wanted: Iterable[int]) -> None:
    """Drop the decoded images that the next row does not name."""
    for index in set(kept).difference(wanted):
        del kept[index]


def _entry(
    payloads: list[bytes], row: _Row, kept: dict[int, Decoded]
) -> dict[str, Any]:
    """Compare one row, or describe why it cannot be compared.

    :param kept: The images decoded so far. Those of this row are added.
    """
    try:
        return _compare(payloads, row, kept)
    except Problem as problem:
        entry: dict[str, Any] = {"problem": problem.message}
        if problem.image is not None:
            entry["image"] = problem.image
        return entry
    except ImageRefusal as refusal:
        return {"problem": f"{refusal}."}
    except MemoryError:
        kept.clear()
        return {"problem": OUT_OF_MEMORY}
    except Exception as error:  # noqa: BLE001
        # < Only the type leaves the worker, as in `_worker`.
        return {"problem": f"The image worker failed with {type(error).__name__}."}


def _compare(
    payloads: list[bytes], row: _Row, kept: dict[int, Decoded]
) -> dict[str, Any]:
    """Decode the images of a row and measure what changed."""
    decoded: list[Decoded] = []
    for position, index in enumerate(row.images):
        if index not in kept:
            item = decode_input(payloads[index], position)
            damage = _damage_that_opens(payloads[index], item.format)
            if damage is not None:
                raise Problem(damage, image=position)
            kept[index] = item
        decoded.append(kept[index])
    before, after, mask = comparable(decoded)
    if row.box is not None:
        _check_box(row.box, before.size)
    summary = diff(before, after, allowed_box=row.box, allowed_mask=mask).summary
    return {
        "summary": asdict(summary),
        "inputs": [input_facts(item) for item in decoded],
    }


def _check_box(box: Box, size: tuple[int, int]) -> None:
    """Refuse a box that is empty or leaves the image, with the size of the image."""
    try:
        region(box, size)
    except ImageRefusal:
        raise Problem(
            f"The box {list(box)} is empty or leaves the image,"
            f" which is {size[0]} × {size[1]}."
        ) from None


def _parse_rows(value: object, image_count: int) -> list[_Row]:
    """Check the rows option and its indexes into the list of images."""
    if not isinstance(value, list) or not value:
        raise Problem("The option rows must be a list of at least one row.")
    rows: list[_Row] = []
    for number, entry in enumerate(value):
        name = f"rows[{number}]"
        if not isinstance(entry, dict):
            raise Problem(f"The option {name} must be an object.")
        unknown = sorted(set(entry) - _ROW_KEYS)
        if unknown:
            raise Problem(f"The option {name} has an unknown key: {unknown[0]}.")
        roles = ["before", "after"]
        if entry.get("mask") is not None:
            roles.append("mask")
        images: list[int] = []
        for role in roles:
            index = entry.get(role)
            if not is_int(index) or not 0 <= index < image_count:
                raise Problem(
                    f"The option {name}.{role} must be the index of one of the"
                    f" {image_count} images."
                )
            images.append(index)
        box = parse_box(entry.get("allowedBox"), f"{name}.allowedBox")
        if box is not None and len(images) == 3:
            raise Problem(
                f"The option {name} takes an allowed box or a mask, not both."
            )
        rows.append(_Row(tuple(images), box))
    return rows
