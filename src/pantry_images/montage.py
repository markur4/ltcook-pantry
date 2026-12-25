"""Compose ordered regions of decoded images on an RGBA canvas."""

from collections.abc import Iterable
from dataclasses import dataclass
from itertools import accumulate, islice
from math import ceil, floor, sqrt

from PIL import Image, ImageDraw, ImageFont

from ._pixels import Box, ImageRefusal, image_size, region

DEFAULT_MAX_PIXELS = 32_000_000
MAX_PANELS = 256
MAX_LABEL_LENGTH = 200
_CAPTION_PADDING = 3
# > From the accent of a capital to the tail of a j: the line that every caption shares.
_CAPTION_LINE = "\u00c9j|"


@dataclass(frozen=True, slots=True)
class Panel:
    """A decoded source image with an optional caption and crop."""

    image: Image.Image
    label: str = ""
    box: Box | None = None


@dataclass(frozen=True, slots=True)
class PanelMetadata:
    """A panel's label and half-open pixel edges in the source and result."""

    label: str
    source_box: Box
    output_box: Box


@dataclass(frozen=True, slots=True)
class Montage:
    """The new canvas and the metadata of its panels in input order."""

    image: Image.Image
    panels: tuple[PanelMetadata, ...]


@dataclass(frozen=True, slots=True)
class _LayoutPanel:
    panel: Panel
    source_box: Box
    size: tuple[int, int]
    cell_size: tuple[int, int]
    label_box: Box | None


@dataclass(frozen=True, slots=True)
class _Plan:
    """The checked panels of a montage and the grid that places them."""

    prepared: list[_LayoutPanel]
    columns: int
    x_offsets: list[int]
    y_offsets: list[int]

    @property
    def size(self) -> tuple[int, int]:
        """The width and height of the canvas."""
        return self.x_offsets[-1], self.y_offsets[-1]


class EmptyPanelRefusal(ImageRefusal):
    """The scale shrinks a panel to nothing.

    It is the one refusal that a scale that is too small causes. Every refusal of the
    pixel budget comes from a scale that is too large, and it is a
    :class:`PixelBudgetRefusal`.
    """


class PixelBudgetRefusal(ImageRefusal):
    """The scale makes a panel or the sheet exceed the pixel budget or the largest side.

    A scale that is too large causes it, so a smaller scale can fit.
    """


def montage(
    panels: Iterable[Panel],
    *,
    layout: str = "row",
    columns: int | None = None,
    box: Box | None = None,
    scale: float = 1.0,
    max_pixels: int = DEFAULT_MAX_PIXELS,
) -> Montage:
    """Arrange cropped images with transparent unused space and optional captions.

    Images are aligned to the top left of each cell in input order. Each column
    and row takes the largest cell width and height in that column and row.
    Single-line captions use the glyphs available in Pillow's built-in font.

    :param panels: Up to 256 decoded L, RGB or RGBA images with optional
        printable labels of up to 200 characters.
    :param layout: Row, column or grid, named "row", "column" or "grid".
    :param columns: Grid column count, from one to the number of panels.
        If omitted, the grid uses the ceiling of the square root of that number.
    :param box: Shared half-open crop, mutually exclusive with individual boxes.
    :param scale: Positive finite uniform scaling factor. Each scaled dimension
        is rounded to the nearest pixel with Python's round and must be positive.
    :param max_pixels: Maximum number of pixels including captions and unused space.
    :return: A new RGBA image with label, source and output boxes for each panel.
    :raises ValueError: If an input is invalid or the result exceeds the pixel budget.
    """
    plan = _plan(panels, layout, columns, box, scale, max_pixels)
    prepared, columns = plan.prepared, plan.columns
    x_offsets, y_offsets = plan.x_offsets, plan.y_offsets
    width, height = plan.size
    font = ImageFont.load_default(size=14)

    result = Image.new("RGBA", (width, height))
    draw = ImageDraw.Draw(result)
    metadata: list[PanelMetadata] = []

    for index, panel in enumerate(prepared):
        row, column = divmod(index, columns)
        x, y = x_offsets[column], y_offsets[row]
        width, height = panel.size

        crop = panel.panel.image.crop(panel.source_box)
        if crop.mode != "RGBA":
            crop = crop.convert("RGBA")
        if crop.size != panel.size:
            crop = crop.resize(panel.size, resample=Image.Resampling.LANCZOS)
        # > Paste without an alpha mask to preserve hidden RGB samples at 1:1.
        result.paste(crop, (x, y))

        if panel.label_box is not None:
            cell_width, cell_height = panel.cell_size
            left, top, _, _ = panel.label_box
            draw.rectangle(
                (x, y + height, x + cell_width - 1, y + cell_height - 1),
                fill="white",
            )
            draw.text(
                (x + _CAPTION_PADDING - left, y + height + _CAPTION_PADDING - top),
                panel.panel.label,
                fill="black",
                font=font,
            )

        metadata.append(
            PanelMetadata(
                panel.panel.label,
                panel.source_box,
                (x, y, x + width, y + height),
            )
        )

    return Montage(result, tuple(metadata))


def canvas_size(
    panels: Iterable[Panel],
    *,
    layout: str = "row",
    columns: int | None = None,
    box: Box | None = None,
    scale: float = 1.0,
    max_pixels: int = DEFAULT_MAX_PIXELS,
) -> tuple[int, int]:
    """Measure the canvas of a montage without allocating or cropping anything.

    It checks its arguments exactly as :func:`montage` does, so that a caller can
    refuse a sheet that is too large before any pixel exists. The arguments are those
    of :func:`montage`.

    :return: The width and height that :func:`montage` would give its image.
    :raises EmptyPanelRefusal: The scale shrinks a panel to nothing.
    :raises PixelBudgetRefusal: The canvas exceeds the pixel budget or the dimension limit.
    :raises ImageRefusal: Another argument is invalid.
    """
    return _plan(panels, layout, columns, box, scale, max_pixels).size


def _plan(
    panels: Iterable[Panel],
    layout: str,
    columns: int | None,
    box: Box | None,
    scale: float,
    max_pixels: int,
) -> _Plan:
    """Check the arguments and place every panel, before any pixel is allocated."""
    try:
        ordered_panels = tuple(islice(panels, MAX_PANELS + 1))
    except TypeError as error:
        raise ImageRefusal("Expected an iterable of panels.") from error
    if not 1 <= len(ordered_panels) <= MAX_PANELS:
        raise ImageRefusal(f"Expected between 1 and {MAX_PANELS} panels.")
    if any(not isinstance(panel, Panel) for panel in ordered_panels):
        raise ImageRefusal("Expected a sequence of panels.")
    if layout not in ("row", "column", "grid"):
        raise ImageRefusal("Layout must be row, column or grid.")
    if columns is not None and (
        layout != "grid"
        or type(columns) is not int
        or not 1 <= columns <= len(ordered_panels)
    ):
        raise ImageRefusal(
            "Columns must be a grid column count between 1 and the panel count."
        )
    if type(scale) not in (int, float) or not 0 < scale < float("inf"):
        raise ImageRefusal("Scale must be positive and finite.")
    if type(max_pixels) is not int or max_pixels < 1:
        raise ImageRefusal("Max pixels must be a positive integer.")

    font = ImageFont.load_default(size=14)
    prepared = [
        _prepare_panel(panel, box, scale, font, max_pixels) for panel in ordered_panels
    ]

    if layout == "row":
        columns = len(prepared)
    elif layout == "column":
        columns = 1
    elif columns is None:
        columns = ceil(sqrt(len(prepared)))

    # -- Measure the whole canvas before allocating it or cropping any source.
    column_widths = [0] * columns
    row_heights = [0] * ((len(prepared) + columns - 1) // columns)
    for index, panel in enumerate(prepared):
        row, column = divmod(index, columns)
        width, height = panel.cell_size
        column_widths[column] = max(column_widths[column], width)
        row_heights[row] = max(row_heights[row], height)

    x_offsets = list(accumulate(column_widths, initial=0))
    y_offsets = list(accumulate(row_heights, initial=0))
    width, height = x_offsets[-1], y_offsets[-1]
    if width * height > max_pixels or max(width, height) >= 2**31:
        raise PixelBudgetRefusal(
            "Montage exceeds the pixel budget or image dimension limit."
        )
    return _Plan(prepared, columns, x_offsets, y_offsets)


def _prepare_panel(
    panel: Panel,
    box: Box | None,
    scale: float,
    font: ImageFont.ImageFont | ImageFont.FreeTypeFont,
    max_pixels: int,
) -> _LayoutPanel:
    """Resolve source edges and measure a cell without allocating its pixels."""
    if not isinstance(panel.label, str) or len(panel.label) > MAX_LABEL_LENGTH:
        raise ImageRefusal(
            f"Labels must be strings of up to {MAX_LABEL_LENGTH} characters."
        )
    if panel.label and not panel.label.isprintable():
        raise ImageRefusal("Labels must be single-line printable text.")
    if box is not None and panel.box is not None:
        raise ImageRefusal("Use either a shared box or individual panel boxes.")

    source_box = region(box if box is not None else panel.box, image_size(panel.image))
    left, top, right, bottom = source_box
    try:
        width = round((right - left) * scale)
        height = round((bottom - top) * scale)
    except OverflowError as error:
        raise PixelBudgetRefusal("Scaled panel exceeds the pixel budget.") from error
    if min(width, height) < 1:
        raise EmptyPanelRefusal("Scale produces an empty panel.")
    if width * height > max_pixels:
        raise PixelBudgetRefusal("Scaled panel exceeds the pixel budget.")

    label_box = None
    cell_width, cell_height = width, height
    if panel.label:
        # Round outwards so fractional glyph bounds fit the caption band.
        x0, y0, x1, y1 = font.getbbox(panel.label)
        # > The height of the line, not of the letters, so that all baselines agree.
        _, line_top, _, line_bottom = font.getbbox(_CAPTION_LINE)
        y0, y1 = min(y0, line_top), max(y1, line_bottom)
        label_box = (floor(x0), floor(y0), ceil(x1), ceil(y1))
        left, top, right, bottom = label_box
        cell_width = max(width, right - left + 2 * _CAPTION_PADDING)
        cell_height = height + bottom - top + 2 * _CAPTION_PADDING

    return _LayoutPanel(
        panel,
        source_box,
        (width, height),
        (cell_width, cell_height),
        label_box,
    )
