"""Find what fits under the size limit of an answer image.

The worker refuses an answer image above the limit, and these functions find the
numbers that its refusal offers: a ``scale`` for a montage and a box for a heatmap.
"""

from collections.abc import Callable

from ._pixels import Box
from .montage import EmptyPanelRefusal, PixelBudgetRefusal

# > No scale above this can fit: the narrowest panel of one pixel would be wider.
_MOST_HUNDREDTHS = 160_000


def largest_scale(side_at: Callable[[float], int], limit: int) -> float | None:
    """Find the largest scale in hundredths whose sheet has no side above a limit.

    The sheet grows with the scale, but not in proportion, because captions keep their
    size. So the search tries whole hundredths, with the sheet that the caller measures.

    :param side_at: The long side of the sheet at a scale. It raises
        :class:`EmptyPanelRefusal` when the scale is too small for a panel, and
        :class:`PixelBudgetRefusal` when the scale is too large for the sheet. Any
        other :class:`ImageRefusal` propagates, as it does not depend on the scale.
    :param limit: The most pixels that the long side may have.
    :return: The scale, such as ``0.07``, or None when no scale at all fits.
    """

    def too_large(hundredths: int) -> bool:
        try:
            return side_at(hundredths / 100) > limit
        except EmptyPanelRefusal:
            return False
        except PixelBudgetRefusal:
            return True

    # > Invariant: the scale at ``low`` is not too large, and at ``high`` it is.
    low, high = 0, _MOST_HUNDREDTHS
    while high - low > 1:
        middle = (low + high) // 2
        if too_large(middle):
            high = middle
        else:
            low = middle
    if low == 0:
        return None
    # < A scale too small for a panel counts as small until the sheet is measured.
    try:
        side_at(low / 100)
    except (EmptyPanelRefusal, PixelBudgetRefusal):
        return None
    return low / 100


def box_that_fits(
    size: tuple[int, int],
    changed_bounds: Box | None,
    worst_position: tuple[int, int] | None,
    limit: int,
) -> Box | None:
    """Choose a box of an image that shows its changes and has no side above a limit.

    :param size: The width and height of the image.
    :param changed_bounds: The half-open bounds of every changed pixel.
    :param worst_position: The pixel with the largest change.
    :param limit: The most pixels that either side of the box may have.
    :return: The changed bounds if they fit, else the box of at most ``limit`` by
        ``limit`` pixels around the worst position, clipped to the image. None when
        nothing changed.
    """
    if changed_bounds is None or worst_position is None:
        return None
    left, top, right, bottom = changed_bounds
    if right - left <= limit and bottom - top <= limit:
        return changed_bounds
    x, y = worst_position
    box_left, box_right = _window(x, size[0], limit)
    box_top, box_bottom = _window(y, size[1], limit)
    return (box_left, box_top, box_right, box_bottom)


def _window(center: int, length: int, limit: int) -> tuple[int, int]:
    """Place a span of at most ``limit`` around a position inside a line."""
    span = min(length, limit)
    start = min(max(center - span // 2, 0), length - span)
    return start, start + span
