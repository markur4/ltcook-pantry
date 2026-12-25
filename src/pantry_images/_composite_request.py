"""The request side of the composite operation: it checks the options and runs the function."""

from typing import Any

from ._protocol import Outcome, Problem


def composite_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Run the composite operation."""
    raise Problem("The composite operation is not built yet.")
