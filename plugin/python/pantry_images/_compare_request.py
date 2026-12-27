"""The request side of the compare operation: it draws pairs of pictures as one sheet.

Each row is a block with a caption band above two cells side by side. A cell holds a
picture or a placeholder. Each image is decoded on its own, and only a reduced copy of
the images that a row uses stays in memory. The number of block columns is the one that
shows the pictures largest while the sheet stays within the side limit.
"""

from dataclasses import dataclass
from math import ceil
from typing import Any, NamedTuple

from PIL import Image, ImageDraw, ImageFont

from ._codec import decode, encode_png
from ._pixels import Box, ImageRefusal
from ._protocol import (
    MAX_ANSWER_SIDE,
    MAX_PIXELS,
    OUT_OF_MEMORY,
    Outcome,
    Problem,
    check_options,
    input_facts,
    is_int,
)

_OPTIONS = {"rows", "maxSide"}
_ROW_KEYS = {"label", "left", "right"}

# > A bound on the rows of one call, so that the sheet stays a manageable size.
MAX_ROWS = 12
_LABEL_LENGTH = 300
_PLACEHOLDER_LENGTH = 40
_MIN_SIDE = 200
_UNREADABLE = "unreadable"

# -- The layout, in pixels.
_MARGIN = 8
_BLOCK_GAP = 16
_PAIR_GAP = 4
_CAPTION = 20
_MIN_CELL_WIDTH = 90
_MIN_CELL_HEIGHT = 40
_MAX_ENLARGE = 4
# > The square that a row without a picture asks for, so that its layout is defined.
_WISH = 200

# -- The colors.
_BACKGROUND = (225, 225, 225)
_CELL_FILL = (245, 245, 245)
_BORDER = (150, 150, 150)
_DIAGONAL = (200, 200, 200)
_WHITE = (255, 255, 255)
_BLACK = (0, 0, 0)

_FONT_SIZE = 14
_TEXT_PAD = 4
_TEXT_GAP = 8
_TEXT_MARK = 2

Size = tuple[int, int]
_Font = ImageFont.FreeTypeFont | ImageFont.ImageFont


class _RowSpec(NamedTuple):
    """One row of the request, before its images are read."""

    label: str
    left: int | str
    right: int | str


class _Picture(NamedTuple):
    """A readable image: its upright size and its reduced copy in RGB."""

    size: Size
    copy: Image.Image


class _Slot(NamedTuple):
    """One cell of a row: a picture, or a placeholder text when ``copy`` is None."""

    text: str
    size: Size | None
    copy: Image.Image | None


@dataclass(frozen=True, slots=True)
class _Row:
    """One row of the sheet, with its two slots."""

    label: str
    left: _Slot
    right: _Slot


@dataclass(frozen=True, slots=True)
class _Plan:
    """The layout that was chosen: its columns, cell sizes and displayed pictures."""

    columns: int
    cell_width: int
    line_heights: tuple[int, ...]
    shown: tuple[tuple[Size | None, Size | None], ...]
    area: int
    size: Size


def compare_operation(payloads: list[bytes], options: dict[str, Any]) -> Outcome:
    """Draw the rows of the request as one PNG sheet, or refuse with a sentence.

    :return: An outcome whose result holds the sheet size, the columns, the cells of
        every row, the facts of each input and the problems. Its one image is the sheet.
    """
    check_options(options, _OPTIONS, "compare")
    max_side = _max_side(options.get("maxSide"))
    specs = _parse_rows(options.get("rows"), len(payloads))
    wanted: set[int] = set()
    for spec in specs:
        for side in (spec.left, spec.right):
            if isinstance(side, int):
                wanted.add(side)

    inputs: list[dict[str, Any] | None] = []
    problems: list[dict[str, Any]] = []
    pictures: dict[int, _Picture] = {}
    for index, data in enumerate(payloads):
        facts, problem, picture = _read(data, max_side, index in wanted)
        inputs.append(facts)
        if problem is not None:
            problems.append({"image": index, "problem": problem})
        if picture is not None:
            pictures[index] = picture

    rows = [
        _Row(spec.label, _slot(spec.left, pictures), _slot(spec.right, pictures))
        for spec in specs
    ]
    font = ImageFont.load_default(size=_FONT_SIZE)
    plan = _choose_plan(rows, max_side)
    sheet, cells = _draw_sheet(rows, plan, font)
    result: dict[str, Any] = {
        "size": list(plan.size),
        "columns": plan.columns,
        "rows": cells,
        "inputs": inputs,
        "problems": problems,
    }
    return Outcome(result, (encode_png(sheet),))


def _max_side(value: object) -> int:
    """Return the longest side of the sheet, or its default when it is missing."""
    if value is None:
        return MAX_ANSWER_SIDE
    if not is_int(value) or not _MIN_SIDE <= value <= MAX_ANSWER_SIDE:
        raise Problem(
            f"The option maxSide must be a whole number from {_MIN_SIDE}"
            f" to {MAX_ANSWER_SIDE}."
        )
    return value


def _parse_rows(value: object, image_count: int) -> list[_RowSpec]:
    """Check the rows option and its indexes into the list of images."""
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_ROWS:
        raise Problem(f"The option rows must be a list of 1 to {MAX_ROWS} rows.")
    specs: list[_RowSpec] = []
    for number, entry in enumerate(value):
        name = f"rows[{number}]"
        if not isinstance(entry, dict):
            raise Problem(f"The option {name} must be an object.")
        unknown = sorted(set(entry) - _ROW_KEYS)
        if unknown:
            raise Problem(f"The option {name} has an unknown key: {unknown[0]}.")
        if set(entry) != _ROW_KEYS:
            raise Problem(
                f"The option {name} must have the keys label, left and right."
            )
        label = _text(entry["label"], f"{name}.label", _LABEL_LENGTH)
        left = _side(entry["left"], f"{name}.left", image_count)
        right = _side(entry["right"], f"{name}.right", image_count)
        specs.append(_RowSpec(label, left, right))
    return specs


def _text(value: object, name: str, most: int) -> str:
    """Return a text of 1 to ``most`` characters, with unprintable ones replaced."""
    if not isinstance(value, str) or not 1 <= len(value) <= most:
        raise Problem(f"The option {name} must be a string of 1 to {most} characters.")
    return _printable(value)


def _side(value: object, name: str, image_count: int) -> int | str:
    """Check one side of a row: an index of an image, or a placeholder text."""
    if is_int(value) and 0 <= value < image_count:
        return value
    if isinstance(value, str) and 1 <= len(value) <= _PLACEHOLDER_LENGTH:
        return _printable(value)
    raise Problem(
        f"The option {name} must be the index of one of the {image_count} images"
        f" or a placeholder text of 1 to {_PLACEHOLDER_LENGTH} characters."
    )


def _printable(text: str) -> str:
    """Replace every character that is not printable by a question mark."""
    return "".join(char if char.isprintable() else "?" for char in text)


def _read(
    data: bytes, max_side: int, keep: bool
) -> tuple[dict[str, Any] | None, str | None, _Picture | None]:
    """Decode one image, and keep a reduced copy of it when a row uses it.

    :return: Its input facts, its problem and its picture. A refused image has no
        facts and no picture, and a problem.
    """
    try:
        item = decode(data, max_pixels=MAX_PIXELS)
    except ImageRefusal as refusal:
        return None, str(refusal), None
    except MemoryError:
        return None, OUT_OF_MEMORY, None
    width, height = item.image.size
    facts: dict[str, Any] = {**input_facts(item), "size": [width, height]}
    if not keep:
        return facts, None, None
    try:
        copy = _reduced(item.image, max_side)
    except MemoryError:
        return None, OUT_OF_MEMORY, None
    return facts, None, _Picture((width, height), copy)


def _reduced(image: Image.Image, max_side: int) -> Image.Image:
    """Shrink an image to fit the side limit, never enlarge it, and put it on white."""
    width, height = image.size
    if max(width, height) > max_side:
        factor = max_side / max(width, height)
        size = (max(1, round(width * factor)), max(1, round(height * factor)))
        image = image.resize(size, Image.Resampling.LANCZOS)
    if image.mode == "RGB":
        return image
    if image.mode == "L":
        return image.convert("RGB")
    background = Image.new("RGB", image.size, _WHITE)
    background.paste(image.convert("RGB"), (0, 0), image.getchannel("A"))
    return background


def _slot(side: int | str, pictures: dict[int, _Picture]) -> _Slot:
    """Turn one side of a row into its slot, a placeholder when no picture reads."""
    if isinstance(side, str):
        return _Slot(side, None, None)
    picture = pictures.get(side)
    if picture is None:
        return _Slot(_UNREADABLE, None, None)
    return _Slot("", picture.size, picture.copy)


def _choose_plan(rows: list[_Row], max_side: int) -> _Plan:
    """Choose the block columns that show the pictures largest on the sheet.

    Among the column counts whose sheet fits the side limit, the largest sum of the
    displayed picture areas wins, and a tie takes fewer columns.
    """
    best: _Plan | None = None
    for columns in range(1, len(rows) + 1):
        plan = _plan_for(rows, columns, max_side)
        if plan is not None and (best is None or plan.area > best.area):
            best = plan
    if best is None:
        raise Problem(
            f"The rows do not fit on a sheet of {max_side} pixels. Use fewer rows."
        )
    return best


def _plan_for(rows: list[_Row], columns: int, max_side: int) -> _Plan | None:
    """Lay out the rows in a number of columns, or return None when they do not fit."""
    count = len(rows)
    lines = ceil(count / columns)
    # > The largest cell box that lets this grid of cells fit the side limit.
    width = (
        max_side - 2 * _MARGIN - (columns - 1) * _BLOCK_GAP - columns * _PAIR_GAP
    ) // (2 * columns)
    height = (max_side - 2 * _MARGIN - (lines - 1) * _BLOCK_GAP) // lines - _CAPTION
    if width < 1 or height < 1:
        return None
    shown = tuple(
        (_shown(row.left.size, width, height), _shown(row.right.size, width, height))
        for row in rows
    )

    cell_width = _MIN_CELL_WIDTH
    line_heights: list[int] = []
    for line in range(lines):
        tallest = _MIN_CELL_HEIGHT
        for number in range(line * columns, min(count, (line + 1) * columns)):
            left_shown, right_shown = shown[number]
            for picture in (left_shown, right_shown):
                if picture is not None:
                    cell_width = max(cell_width, picture[0])
                    tallest = max(tallest, picture[1])
            if rows[number].left.size is None and rows[number].right.size is None:
                cell_width = max(cell_width, _WISH)
                tallest = max(tallest, _WISH)
        line_heights.append(tallest)

    total_width = (
        2 * _MARGIN
        + columns * (2 * cell_width + _PAIR_GAP)
        + (columns - 1) * _BLOCK_GAP
    )
    total_height = (
        2 * _MARGIN + lines * _CAPTION + sum(line_heights) + (lines - 1) * _BLOCK_GAP
    )
    if max(total_width, total_height) > max_side:
        return None
    area = 0
    for left_shown, right_shown in shown:
        for picture in (left_shown, right_shown):
            if picture is not None:
                area += picture[0] * picture[1]
    return _Plan(
        columns=columns,
        cell_width=cell_width,
        line_heights=tuple(line_heights),
        shown=shown,
        area=area,
        size=(total_width, total_height),
    )


def _shown(size: Size | None, width: int, height: int) -> Size | None:
    """Fit a picture into a cell box, or return None for a placeholder."""
    if size is None:
        return None
    original_width, original_height = size
    factor = min(width / original_width, height / original_height, float(_MAX_ENLARGE))
    return (
        max(1, round(original_width * factor)),
        max(1, round(original_height * factor)),
    )


def _draw_sheet(
    rows: list[_Row], plan: _Plan, font: _Font
) -> tuple[Image.Image, list[dict[str, Any]]]:
    """Draw every block on the sheet, and return the sheet with its cells."""
    tops: list[int] = []
    top = _MARGIN
    for height in plan.line_heights:
        tops.append(top)
        top += _CAPTION + height + _BLOCK_GAP

    sheet = Image.new("RGB", plan.size, _BACKGROUND)
    draw = ImageDraw.Draw(sheet)
    cells: list[dict[str, Any]] = []
    for number, row in enumerate(rows):
        line, column = divmod(number, plan.columns)
        band_top = tops[line]
        cell_height = plan.line_heights[line]
        block_left = _MARGIN + column * (2 * plan.cell_width + _PAIR_GAP + _BLOCK_GAP)
        block_width = 2 * plan.cell_width + _PAIR_GAP
        _draw_caption(draw, font, row, block_left, band_top, block_width)
        cell_top = band_top + _CAPTION
        right_left = block_left + plan.cell_width + _PAIR_GAP
        left_box: Box = (
            block_left,
            cell_top,
            block_left + plan.cell_width,
            cell_top + cell_height,
        )
        right_box: Box = (
            right_left,
            cell_top,
            right_left + plan.cell_width,
            cell_top + cell_height,
        )
        left_shown, right_shown = plan.shown[number]
        cells.append(
            {
                "left": _place(sheet, draw, font, row.left, left_shown, left_box),
                "right": _place(sheet, draw, font, row.right, right_shown, right_box),
            }
        )
    return sheet, cells


def _draw_caption(
    draw: ImageDraw.ImageDraw,
    font: _Font,
    row: _Row,
    left: int,
    top: int,
    width: int,
) -> None:
    """Draw the label at the left of a caption band and the sizes at its right.

    The sizes are left out where they would take more than half of a band from a label
    that needs it. The input facts repeat them, and only the label names the row.
    """
    sizes: list[Size] = [
        size for size in (row.left.size, row.right.size) if size is not None
    ]
    if len(sizes) == 2 and sizes[0] == sizes[1]:
        sizes = sizes[:1]
    # > The built-in font has no multiplication sign and would draw a box for it.
    sizes_text = " | ".join(f"{w} x {h}" for w, h in sizes)
    room = width - 2 * _TEXT_PAD
    used = font.getlength(sizes_text) + _TEXT_GAP if sizes_text else 0
    if used > room / 2 and font.getlength(row.label) > room - used:
        sizes_text, used = "", 0
    label = _cut(row.label, font, room - used)
    middle = top + _CAPTION // 2
    if label:
        draw.text(
            (left + _TEXT_PAD, middle), label, font=font, fill=_BLACK, anchor="lm"
        )
    if sizes_text:
        draw.text(
            (left + width - _TEXT_PAD, middle),
            sizes_text,
            font=font,
            fill=_BLACK,
            anchor="rm",
        )


def _place(
    sheet: Image.Image,
    draw: ImageDraw.ImageDraw,
    font: _Font,
    slot: _Slot,
    shown: Size | None,
    box: Box,
) -> dict[str, Any]:
    """Paste a picture centered in its cell, or draw the placeholder of the cell."""
    left, top, right, bottom = box
    picture = slot.copy
    if picture is None or shown is None:
        _draw_placeholder(draw, font, slot.text, box)
        return {"box": list(box), "shown": None}
    shown_width, shown_height = shown
    shown_left = left + (right - left - shown_width) // 2
    shown_top = top + (bottom - top - shown_height) // 2
    if picture.size != shown:
        picture = picture.resize(shown, Image.Resampling.LANCZOS)
    sheet.paste(picture, (shown_left, shown_top))
    shown_right = shown_left + shown_width
    shown_bottom = shown_top + shown_height
    return {
        "box": list(box),
        "shown": [shown_left, shown_top, shown_right, shown_bottom],
    }


def _draw_placeholder(
    draw: ImageDraw.ImageDraw, font: _Font, text: str, box: Box
) -> None:
    """Draw a gray cell with two diagonals and its text centered on a small patch."""
    left, top, right, bottom = box
    last_x, last_y = right - 1, bottom - 1
    draw.rectangle((left, top, last_x, last_y), fill=_CELL_FILL)
    draw.line((left, top, last_x, last_y), fill=_DIAGONAL, width=1)
    draw.line((last_x, top, left, last_y), fill=_DIAGONAL, width=1)
    draw.rectangle((left, top, last_x, last_y), outline=_BORDER, width=1)
    label = _cut(text, font, right - left - 2 * _TEXT_PAD)
    if not label:
        return
    center_x = (left + right) // 2
    center_y = (top + bottom) // 2
    patch_left, patch_top, patch_right, patch_bottom = font.getbbox(label, anchor="mm")
    draw.rectangle(
        (
            center_x + int(patch_left) - _TEXT_MARK,
            center_y + int(patch_top) - _TEXT_MARK,
            center_x + int(patch_right) + _TEXT_MARK,
            center_y + int(patch_bottom) + _TEXT_MARK,
        ),
        fill=_CELL_FILL,
    )
    draw.text((center_x, center_y), label, font=font, fill=_BLACK, anchor="mm")


def _cut(text: str, font: _Font, width: float) -> str:
    """Return the text, or a shorter one with its middle cut out to fit the width.

    The start and the end stay readable. A text that not even ``...`` fits in becomes
    empty.
    """
    if not text or font.getlength(text) <= width:
        return text
    for kept in range(len(text) - 1, -1, -1):
        head = (kept + 1) // 2
        tail = kept // 2
        candidate = text[:head] + "..." + text[len(text) - tail :]
        if font.getlength(candidate) <= width:
            return candidate
    return ""
