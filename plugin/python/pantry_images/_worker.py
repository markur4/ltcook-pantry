"""The worker process behind the image tools.

The server starts the worker once per call. It reads one request from standard input
and writes one answer to standard output. It never opens a path: the images arrive as
bytes.

A request is one UTF-8 JSON line that ends in a newline, followed by the bytes of the
images one after the other, in the order of the ``images`` list::

    {"operation": "diff", "images": [{"bytes": 812}, {"bytes": 790}],
     "options": {"allowedBox": null, "threshold": 0}, "megabytes": 4096}

An answer is one JSON line, ``{"result": {...}}`` or ``{"problem": "<sentence>"}``.
A problem about one input also names it with ``"image": <index>``. The worker exits
with 0 whenever it wrote an answer line.
"""

import json
import sys
from collections.abc import Callable
from dataclasses import asdict
from typing import IO, Any

from ._codec import Decoded, decode, to_common_mode
from ._pixels import Box
from .diff import diff

# -- Limits of the request.
_MAX_HEADER_BYTES = 1024 * 1024
_CHUNK_BYTES = 1024 * 1024
_DIFF_MAX_PIXELS = 64_000_000

_HEADER_KEYS = {"operation", "images", "options", "megabytes"}
_DIFF_OPTION_KEYS = {"allowedBox", "threshold"}

_OUT_OF_MEMORY = "The image needs more memory than the worker may use."


class _Problem(Exception):
    """A refusal with a sentence for the user, and the input that it concerns."""

    def __init__(self, message: str, image: int | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.image = image


def main() -> int:
    """Answer one request from standard input on standard output.

    Every failure becomes a ``problem`` answer, so the exit code is 0 whenever the
    answer line was written. The answer of an unexpected error names the type of the
    exception and nothing else, so that no message, path or traceback leaves the
    worker.

    :return: The exit code of the process.
    """
    try:
        answer: dict[str, Any] = {"result": _handle(sys.stdin.buffer)}
    except _Problem as problem:
        answer = {"problem": problem.message}
        if problem.image is not None:
            answer["image"] = problem.image
    except MemoryError:
        answer = {"problem": _OUT_OF_MEMORY}
    except ValueError as error:
        # < The image functions refuse bad arguments with a sentence.
        answer = {"problem": str(error)}
    except Exception as error:  # noqa: BLE001
        # < Only the type leaves the worker. A message could hold a path or a secret.
        answer = {"problem": f"The image worker failed with {type(error).__name__}."}
    _write_answer(answer)
    return 0


def _write_answer(answer: dict[str, Any]) -> None:
    """Write the answer line to standard output.

    Answer images, if an operation returns some, follow this line as raw bytes.
    """
    line = json.dumps(answer, allow_nan=False, separators=(",", ":"))
    out = sys.stdout.buffer
    out.write(line.encode("utf-8") + b"\n")
    out.flush()


def _handle(stdin: IO[bytes]) -> dict[str, Any]:
    """Read the request, run its operation and return the result."""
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


def _is_int(value: object) -> bool:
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


def _diff(payloads: list[bytes], options: dict[str, Any]) -> dict[str, Any]:
    """Run the diff operation on before, after and an optional allowed mask."""
    if len(payloads) not in (2, 3):
        raise _Problem(
            "The diff operation takes two images, or three with a mask,"
            f" and received {len(payloads)}."
        )
    unknown = sorted(set(options) - _DIFF_OPTION_KEYS)
    if unknown:
        raise _Problem(f"The diff operation has an unknown option: {unknown[0]}.")
    box = _parse_box(options.get("allowedBox"))
    threshold = options.get("threshold", 0)
    if not _is_int(threshold):
        raise _Problem("The option threshold must be an integer.")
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

    result = diff(
        before,
        after,
        allowed_box=box,
        allowed_mask=mask,
        threshold=threshold,
        heatmap=False,
    )
    return {
        "summary": asdict(result.summary),
        "inputs": [_input_facts(item) for item in decoded],
    }


def _parse_box(value: object) -> Box | None:
    """Turn the allowedBox option into a tuple, or refuse its shape."""
    if value is None:
        return None
    if not isinstance(value, list) or len(value) != 4 or not all(map(_is_int, value)):
        raise _Problem("The option allowedBox must be null or a list of four integers.")
    left, top, right, bottom = value
    return (left, top, right, bottom)


def _decode_input(data: bytes, index: int) -> Decoded:
    """Decode one input, and name its index when it is refused."""
    try:
        return decode(data, max_pixels=_DIFF_MAX_PIXELS)
    except ValueError as error:
        raise _Problem(str(error), image=index) from None


def _input_facts(item: Decoded) -> dict[str, Any]:
    """Describe what the file was before it became an 8-bit image."""
    return {
        "format": item.format,
        "mode": item.mode,
        "frames": item.frames,
        "oriented": item.oriented,
    }


_OPERATIONS: dict[str, Callable[[list[bytes], dict[str, Any]], dict[str, Any]]] = {
    "diff": _diff,
}
