"""The request side of the warp operation: it checks the options and runs the function."""

from typing import Any

from ._protocol import Outcome, Problem


def warp_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Run the warp operation."""
    raise Problem("The warp operation is not built yet.")
