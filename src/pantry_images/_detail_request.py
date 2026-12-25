"""The request side of the transfer_detail operation: it checks the options and runs the function."""

from typing import Any

from ._protocol import Outcome, Problem


def transfer_detail_operation(
    payloads: list[bytes], options: dict[str, Any]
) -> Outcome:
    """Run the transfer_detail operation."""
    raise Problem("The transfer_detail operation is not built yet.")
