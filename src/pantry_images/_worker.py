"""The worker process behind the image tools.

The server starts the worker once per call. It reads one request from standard input
and writes one answer to standard output. It never opens a path: the images arrive as
bytes.

A request is one UTF-8 JSON line that ends in a newline, followed by the bytes of the
images one after the other, in the order of the ``images`` list::

    {"operation": "diff", "images": [{"bytes": 812}, {"bytes": 790}],
     "options": {"allowedBox": null, "threshold": 0}, "megabytes": 4096}

An answer is one JSON line, ``{"result": {...}}`` or ``{"problem": "<sentence>"}``.
A problem about one input also names it with ``"image": <index>``. A result may list
answer images, ``{"result": {...}, "images": [{"bytes": 5120, "mimeType":
"image/png"}]}``, and then their bytes follow the line, one after the other. The
``images`` key is there only when the operation returns images, and a problem never
carries any. The worker exits with 0 whenever it wrote an answer line.

Only the sentences of the package's own refusals, :class:`ImageRefusal`, and those of
the worker leave it. Any other exception answers with its type and nothing else.
"""

import json
import sys
from collections.abc import Callable
from dataclasses import asdict
from typing import IO, Any, NamedTuple, TypeGuard

from PIL import Image

from ._codec import Decoded, decode, encode_png, to_common_mode
from ._fit import box_that_fits, largest_scale
from ._pixels import Box, ImageRefusal, region
from .diff import DiffSummary, diff
from .montage import Panel, PixelBudgetRefusal, canvas_size, montage

# -- Limits of the request.
_MAX_HEADER_BYTES = 1024 * 1024
_CHUNK_BYTES = 1024 * 1024
_DIFF_MAX_PIXELS = 64_000_000

# -- Limits of the answer.
_MAX_ANSWER_SIDE = 1568
_MAX_PANELS = 24
_PNG = "image/png"
# > A budget that no sheet reaches, to measure a sheet before judging its size.
_UNBOUNDED_PIXELS = 2**62

_HEADER_KEYS = {"operation", "images", "options", "megabytes"}
_DIFF_OPTION_KEYS = {"allowedBox", "threshold", "heatmap", "heatmapBox"}
_MONTAGE_OPTION_KEYS = {"panels", "layout", "columns", "box", "scale"}
_PANEL_KEYS = {"image", "label", "box"}

# > A change of 1 shows as 64 and one of 255 as 255; no change stays black.
_HEATMAP_LEVELS = [0] + [64 + delta * 191 // 255 for delta in range(1, 256)]

_OUT_OF_MEMORY = "The image needs more memory than the worker may use."


class _Outcome(NamedTuple):
    """The result of an operation and the PNG files that go with it."""

    result: dict[str, Any]
    images: tuple[bytes, ...] = ()


class _PanelSpec(NamedTuple):
    """One panel of a montage request, before the image is decoded."""

    image: int
    label: str
    box: Box | None


class _Problem(Exception):
    """A refusal with a sentence for the user, and the input that it concerns."""

    def __init__(self, message: str, image: int | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.image = image


def main() -> int:
    """Answer one request from standard input on standard output.

    Every failure becomes a ``problem`` answer, so the exit code is 0 whenever the
    answer line was written. Only the message of a :class:`_Problem` and of an
    :class:`ImageRefusal` leaves the worker, because the package wrote those
    sentences. Any other exception, a ``ValueError`` of a library included, answers
    with its type and nothing else, so that no message, path or traceback leaves.

    :return: The exit code of the process.
    """
    images: tuple[bytes, ...] = ()
    try:
        outcome = _handle(sys.stdin.buffer)
        answer: dict[str, Any] = {"result": outcome.result}
        if outcome.images:
            images = outcome.images
            answer["images"] = [
                {"bytes": len(data), "mimeType": _PNG} for data in images
            ]
    except _Problem as problem:
        answer = {"problem": problem.message}
        if problem.image is not None:
            answer["image"] = problem.image
    except MemoryError:
        answer = {"problem": _OUT_OF_MEMORY}
    except ImageRefusal as refusal:
        answer = {"problem": str(refusal)}
    except Exception as error:  # noqa: BLE001
        # < Only the type leaves the worker. A message could hold a path or a secret.
        answer = {"problem": f"The image worker failed with {type(error).__name__}."}
    _write_answer(answer, images)
    return 0


def _write_answer(answer: dict[str, Any], images: tuple[bytes, ...]) -> None:
    """Write the answer line to standard output, then the bytes of the images."""
    line = json.dumps(answer, allow_nan=False, separators=(",", ":"))
    out = sys.stdout.buffer
    out.write(line.encode("utf-8") + b"\n" + b"".join(images))
    out.flush()


def _handle(stdin: IO[bytes]) -> _Outcome:
    """Read the request, run its operation and return what it produced."""
    header = _read_header(stdin)
    operation = _OPERATIONS.get(header["operation"])
    if operation is None:
        raise _Problem(f"The operation {header['operation']!r} is not supported.")
    lengths = _image_lengths(header["images"])
    _limit_memory(header["megabytes"])
    payloads = _read_payloads(stdin, lengths)
    return operation(payloads, header["options"])


def _read_header(stdin: IO[bytes]) -> dict[str, Any]:
    """Read and check the first line of the request."""
    line = stdin.readline(_MAX_HEADER_BYTES + 1)
    if len(line) > _MAX_HEADER_BYTES:
        raise _Problem("The request header is longer than 1 MiB.")
    if not line.endswith(b"\n"):
        raise _Problem("The request ended before its header line was complete.")
    try:
        header = json.loads(line.decode("utf-8"))
    except (ValueError, RecursionError):
        raise _Problem("The request header is not valid JSON.") from None
    if not isinstance(header, dict):
        raise _Problem("The request header must be a JSON object.")
    unknown = sorted(set(header) - _HEADER_KEYS)
    if unknown:
        raise _Problem(f"The request header has an unknown key: {unknown[0]}.")
    if not isinstance(header.get("operation"), str):
        raise _Problem("The request header needs an operation as a string.")
    if not isinstance(header.get("images"), list):
        raise _Problem("The request header needs images as a list.")
    if not isinstance(header.get("options"), dict):
        raise _Problem("The request header needs options as an object.")
    if not _is_int(header.get("megabytes")) or header["megabytes"] <= 0:
        raise _Problem("The request header needs megabytes as a positive integer.")
    return header


def _image_lengths(images: list[Any]) -> list[int]:
    """Return the byte length of each announced image."""
    lengths: list[int] = []
    for entry in images:
        if (
            not isinstance(entry, dict)
            or set(entry) != {"bytes"}
            or not _is_int(entry["bytes"])
            or entry["bytes"] < 0
        ):
            raise _Problem("Each image needs its length in bytes as an integer.")
        lengths.append(entry["bytes"])
    return lengths


def _is_int(value: object) -> TypeGuard[int]:
    """Tell an integer from a boolean, which Python counts as an integer."""
    return isinstance(value, int) and not isinstance(value, bool)


def _limit_memory(megabytes: int) -> None:
    """Cap the address space of the process, on Linux only.

    The limit also lowers the hard limit, so the worker cannot raise it again. A
    lower limit that the system set already stays in force.

    :param megabytes: The limit in MiB.
    """
    if not sys.platform.startswith("linux"):
        return
    import resource

    # > Clamp absurd values, which setrlimit rejects as too large for a C long.
    limit = min(megabytes, 2**40) * 1024 * 1024
    _, hard = resource.getrlimit(resource.RLIMIT_AS)
    if hard != resource.RLIM_INFINITY:
        limit = min(limit, hard)
    resource.setrlimit(resource.RLIMIT_AS, (limit, limit))


def _read_payloads(stdin: IO[bytes], lengths: list[int]) -> list[bytes]:
    """Read exactly the announced bytes, and refuse missing or surplus bytes."""
    payloads: list[bytes] = []
    for length in lengths:
        chunks = bytearray()
        # > Read in chunks, so that an announced length does not allocate at once.
        while len(chunks) < length:
            chunk = stdin.read(min(_CHUNK_BYTES, length - len(chunks)))
            if not chunk:
                raise _Problem("The request ended before all image bytes arrived.")
            chunks += chunk
        payloads.append(bytes(chunks))
    if stdin.read(1):
        raise _Problem("The request has more bytes than its images announce.")
    return payloads


def _diff(payloads: list[bytes], options: dict[str, Any]) -> _Outcome:
    """Run the diff operation on before, after and an optional allowed mask.

    With ``heatmap`` the outcome also holds the PNG of the heatmap.
    """
    if len(payloads) not in (2, 3):
        raise _Problem(
            "The diff operation takes two images, or three with a mask,"
            f" and received {len(payloads)}."
        )
    unknown = sorted(set(options) - _DIFF_OPTION_KEYS)
    if unknown:
        raise _Problem(f"The diff operation has an unknown option: {unknown[0]}.")
    box = _parse_box(options.get("allowedBox"), "allowedBox")
    threshold = options.get("threshold", 0)
    if not _is_int(threshold):
        raise _Problem("The option threshold must be an integer.")
    heatmap = options.get("heatmap", False)
    if not isinstance(heatmap, bool):
        raise _Problem("The option heatmap must be true or false.")
    heatmap_box = _parse_box(options.get("heatmapBox"), "heatmapBox")
    if heatmap_box is not None and not heatmap:
        raise _Problem("The option heatmapBox needs the option heatmap to be true.")
    if box is not None and len(payloads) == 3:
        raise _Problem("Give an allowed box or a mask image, not both.")

    decoded = [_decode_input(data, index) for index, data in enumerate(payloads)]
    before, after = decoded[0].image, decoded[1].image
    if before.size != after.size:
        raise _Problem(
            "The images differ in size: "
            f"{before.width} × {before.height} and {after.width} × {after.height}."
        )
    before, after = to_common_mode(before, after)
    mask = None
    if len(decoded) == 3:
        mask = decoded[2].image
        if mask.size != before.size:
            raise _Problem(
                f"The mask is {mask.width} × {mask.height}"
                f" but the images are {before.width} × {before.height}.",
                image=2,
            )
        # > A mask in color becomes gray; only 0 and 255 are allowed in it.
        mask = mask.convert("L") if mask.mode != "L" else mask

    shown = _heatmap_region(heatmap_box, before.size) if heatmap else None
    # > Measure the heatmap before drawing it, so that an oversized one costs nothing.
    too_large = shown is not None and _side(shown) > _MAX_ANSWER_SIDE
    done = diff(
        before,
        after,
        allowed_box=box,
        allowed_mask=mask,
        threshold=threshold,
        heatmap=heatmap and not too_large,
    )
    if shown is not None and too_large:
        raise _Problem(_heatmap_refusal(shown, before.size, done.summary))

    result: dict[str, Any] = {
        "summary": asdict(done.summary),
        "inputs": [_input_facts(item) for item in decoded],
    }
    if shown is None or done.heatmap is None:
        return _Outcome(result)
    result["heatmap_box"] = list(shown)
    return _Outcome(result, (encode_png(_render_heatmap(done.heatmap, shown)),))


def _heatmap_region(heatmap_box: Box | None, size: tuple[int, int]) -> Box:
    """Resolve the box that the heatmap shows, or refuse a box outside the image."""
    try:
        return region(heatmap_box, size)
    except ImageRefusal:
        raise _Problem(
            "The option heatmapBox must be a nonempty box inside the image,"
            f" which is {size[0]} × {size[1]}."
        ) from None


def _side(box: Box) -> int:
    """Return the long side of a box."""
    return max(box[2] - box[0], box[3] - box[1])


def _render_heatmap(raw: Image.Image, shown: Box) -> Image.Image:
    """Crop the heatmap to the box shown, and make every change visible in it."""
    return raw.crop(shown).point(_HEATMAP_LEVELS)


def _heatmap_refusal(shown: Box, size: tuple[int, int], summary: DiffSummary) -> str:
    """Name a heatmap box that fits, or say that nothing changed."""
    width, height = shown[2] - shown[0], shown[3] - shown[1]
    refused = (
        f"The heatmap would be {width} × {height} pixels,"
        f" above the limit of {_MAX_ANSWER_SIDE:,} on the long side."
    )
    fits = box_that_fits(
        size, summary.changed_bounds, summary.worst_position, _MAX_ANSWER_SIDE
    )
    if fits is None or summary.worst_position is None:
        return f"{refused} The images are identical, so leave out the heatmap."
    if fits == summary.changed_bounds:
        return f"{refused} Use heatmapBox {list(fits)}, which shows every change."
    x, y = summary.worst_position
    return (
        f"{refused} Use heatmapBox {list(fits)}, which surrounds the largest change"
        f" at ({x}, {y}). Other changes lie outside it."
    )


def _montage(payloads: list[bytes], options: dict[str, Any]) -> _Outcome:
    """Run the montage operation, and return the PNG of the sheet."""
    unknown = sorted(set(options) - _MONTAGE_OPTION_KEYS)
    if unknown:
        raise _Problem(f"The montage operation has an unknown option: {unknown[0]}.")
    specs = _parse_panels(options.get("panels"), len(payloads))
    layout = options.get("layout", "row")
    if not isinstance(layout, str):
        raise _Problem("The option layout must be row, column or grid.")
    columns = options.get("columns")
    if columns is not None and not _is_int(columns):
        raise _Problem("The option columns must be null or an integer.")
    shared = _parse_box(options.get("box"), "box")
    scale = options.get("scale", 1)
    if isinstance(scale, bool) or not isinstance(scale, int | float):
        raise _Problem("The option scale must be a number.")

    decoded = [_decode_input(data, index) for index, data in enumerate(payloads)]
    panels = [
        Panel(
            decoded[spec.image].image,
            spec.label,
            _panel_box(spec, shared, decoded[spec.image].image.size, number),
        )
        for number, spec in enumerate(specs)
    ]

    def measure(at: float) -> tuple[int, int]:
        # < The box of each panel is resolved already, so the shared box stays out.
        return canvas_size(
            panels,
            layout=layout,
            columns=columns,
            scale=at,
            max_pixels=_UNBOUNDED_PIXELS,
        )

    # > Measure the sheet before drawing it, so that no oversized canvas exists.
    try:
        width, height = measure(scale)
    except PixelBudgetRefusal:
        raise _Problem(
            f"The sheet at scale {scale:g} would be above the limit of"
            f" {_MAX_ANSWER_SIDE:,} on the long side. {_scale_advice(measure)}"
        ) from None
    if max(width, height) > _MAX_ANSWER_SIDE:
        raise _Problem(_sheet_refusal(width, height, measure))

    built = montage(panels, layout=layout, columns=columns, scale=scale)
    result: dict[str, Any] = {
        "size": list(built.image.size),
        "scale": scale,
        "panels": [asdict(panel) for panel in built.panels],
        "inputs": [_input_facts(item) for item in decoded],
    }
    return _Outcome(result, (encode_png(built.image),))


def _sheet_refusal(
    width: int, height: int, measure: Callable[[float], tuple[int, int]]
) -> str:
    """Say that the sheet is too large, and name the largest scale that fits."""
    refused = (
        f"The sheet would be {width} × {height} pixels,"
        f" above the limit of {_MAX_ANSWER_SIDE:,} on the long side."
    )
    return f"{refused} {_scale_advice(measure)}"


def _scale_advice(measure: Callable[[float], tuple[int, int]]) -> str:
    """Name the largest scale whose sheet fits, or say that no scale makes it fit."""
    fitting = largest_scale(lambda at: max(measure(at)), _MAX_ANSWER_SIDE)
    if fitting is None:
        return (
            "No scale makes it fit. Use fewer panels, a smaller box or shorter labels."
        )
    hundredths = round(fitting * 100)
    return f"Use scale {hundredths // 100}.{hundredths % 100:02d} or less."


def _parse_panels(value: object, image_count: int) -> list[_PanelSpec]:
    """Check the panels option and its indexes into the list of images."""
    if not isinstance(value, list) or not 1 <= len(value) <= _MAX_PANELS:
        raise _Problem(
            f"The option panels must be a list of 1 to {_MAX_PANELS} panels."
        )
    specs: list[_PanelSpec] = []
    for number, entry in enumerate(value):
        name = f"panels[{number}]"
        if not isinstance(entry, dict):
            raise _Problem(f"The option {name} must be an object.")
        unknown = sorted(set(entry) - _PANEL_KEYS)
        if unknown:
            raise _Problem(f"The option {name} has an unknown key: {unknown[0]}.")
        image = entry.get("image")
        if not _is_int(image) or not 0 <= image < image_count:
            raise _Problem(
                f"The option {name}.image must be the index of one of the"
                f" {image_count} images."
            )
        label = entry.get("label", "")
        if not isinstance(label, str):
            raise _Problem(f"The option {name}.label must be a string.")
        box = _parse_box(entry.get("box"), f"{name}.box")
        specs.append(_PanelSpec(image, label, box))
    return specs


def _panel_box(
    spec: _PanelSpec, shared: Box | None, size: tuple[int, int], number: int
) -> Box | None:
    """Choose the box of a panel, its own or else the shared one, and check it."""
    chosen = spec.box if spec.box is not None else shared
    if chosen is None:
        return None
    try:
        return region(chosen, size)
    except ImageRefusal as refusal:
        raise _Problem(f"panels[{number}]: {refusal}.", image=spec.image) from None


def _parse_box(value: object, name: str) -> Box | None:
    """Turn a box option into a tuple, or refuse its shape."""
    if value is None:
        return None
    if not isinstance(value, list) or len(value) != 4 or not all(map(_is_int, value)):
        raise _Problem(f"The option {name} must be null or a list of four integers.")
    left, top, right, bottom = value
    return (left, top, right, bottom)


def _decode_input(data: bytes, index: int) -> Decoded:
    """Decode one input, and name its index when it is refused."""
    try:
        return decode(data, max_pixels=_DIFF_MAX_PIXELS)
    except ImageRefusal as refusal:
        raise _Problem(str(refusal), image=index) from None


def _input_facts(item: Decoded) -> dict[str, Any]:
    """Describe what the file was before it became an 8-bit image."""
    return {
        "format": item.format,
        "mode": item.mode,
        "frames": item.frames,
        "oriented": item.oriented,
    }


_OPERATIONS: dict[str, Callable[[list[bytes], dict[str, Any]], _Outcome]] = {
    "diff": _diff,
    "montage": _montage,
}
