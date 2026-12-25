"""The request side of the warp operation: it checks the options and runs the function."""

from typing import Any

from ._protocol import (
    Outcome,
    Problem,
    check_options,
    decode_input,
    edit_outcome,
    parse_box,
    parse_choice,
    parse_flag,
    parse_point,
    parse_regions,
)
from ._regions import Point
from .warp import (
    INTERPOLATIONS,
    MAX_ANCHORS,
    MAX_MOVES,
    METHODS,
    Move,
    warp,
    warp_picture,
)

_OPTION_KEYS = {
    "moves",
    "anchors",
    "box",
    "protect",
    "method",
    "interpolation",
    "show",
}


def warp_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Run the warp operation.

    The answer's ``warp`` holds the facts of the warp. With ``show`` it also names
    the scale and the layout of the picture's two panels.
    """
    check_options(options, _OPTION_KEYS, "warp")
    if len(payloads) != 1:
        raise Problem("The warp operation takes exactly one image.")
    moves = _parse_moves(options.get("moves"))
    anchors = _parse_anchors(options.get("anchors"))
    box = parse_box(options.get("box"), "box")
    protect = parse_regions(options.get("protect"), "protect")
    method = parse_choice(options.get("method"), "method", METHODS)
    interpolation = parse_choice(
        options.get("interpolation"), "interpolation", INTERPOLATIONS
    )
    show = parse_flag(options.get("show"), "show")

    item = decode_input(payloads[0], 0)
    warped = warp(
        item.image,
        moves=moves,
        anchors=anchors,
        box=box,
        protect=protect,
        method=method,
        interpolation=interpolation,
    )
    facts: dict[str, Any] = {
        "method": warped.method,
        "interpolation": warped.interpolation,
        "control_points": warped.control_points,
        "moves": warped.moves,
        "largest_move": {
            "length": warped.largest_move.length,
            "to": list(warped.largest_move.to),
        },
        "landmark_error": warped.landmark_error,
        "out_of_image_samples": warped.out_of_image_samples,
    }
    picture = None
    if show:
        picture, scale, layout = warp_picture(
            item.image, warped, moves=moves, anchors=anchors
        )
        facts["picture_scale"] = round(scale, 4)
        facts["picture_layout"] = layout
    return edit_outcome(
        warped.image, warped.change, [item], extra={"warp": facts}, picture=picture
    )


def _parse_moves(value: object) -> tuple[Move, ...]:
    """Turn a list of ``{"from": [x, y], "to": [x, y]}`` into pairs of points."""
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_MOVES:
        raise Problem(f"The option moves must be a list of 1 to {MAX_MOVES} moves.")
    moves: list[Move] = []
    for index, entry in enumerate(value):
        name = f"moves[{index}]"
        if not isinstance(entry, dict) or set(entry) != {"from", "to"}:
            raise Problem(f"The option {name} must have the keys from and to.")
        start = parse_point(entry["from"], f"{name}.from")
        moves.append((start, parse_point(entry["to"], f"{name}.to")))
    return tuple(moves)


def _parse_anchors(value: object) -> tuple[Point, ...]:
    """Turn a list of points into the anchors, none when it is missing."""
    if value is None:
        return ()
    if not isinstance(value, list) or len(value) > MAX_ANCHORS:
        raise Problem(
            f"The option anchors must be a list of up to {MAX_ANCHORS} points."
        )
    return tuple(
        parse_point(point, f"anchors[{index}]") for index, point in enumerate(value)
    )
