"""Behavior of the worker's compare operation, through the worker process."""

import math
import unittest
from io import BytesIO
from typing import Any

from PIL import Image
from test_worker import ask, ask_images, build_request, png

_BROKEN = "The file is not a readable image."
_ROWS = "The option rows must be a list of 1 to 12 rows."
_LABEL = "The option rows[0].label must be a string of 1 to 300 characters."
_SIDE = (
    "The option rows[0].{} must be the index of one of the {} images"
    " or a placeholder text of 1 to 40 characters."
)
_MAX_SIDE = "The option maxSide must be a whole number from 200 to 1568."
_FIT = "The rows do not fit on a sheet of 200 pixels. Use fewer rows."
_BAND = 20
_BACKGROUND = (225, 225, 225)
_ROW = {"label": "a", "left": 0, "right": 0}


def compare_request(images: list[bytes], rows: object, **options: object) -> bytes:
    """Frame a compare request with the given rows and options."""
    return build_request(images, {"rows": rows, **options}, operation="compare")


def solid(color: tuple[int, int, int], size: tuple[int, int]) -> Image.Image:
    """Return an opaque RGB image of one color."""
    return Image.new("RGB", size, color)


def turned_jpeg() -> bytes:
    """Return a 6 × 4 JPEG whose EXIF orientation 6 turns it upright to 4 × 6."""
    exif = Image.Exif()
    exif[0x0112] = 6
    buffer = BytesIO()
    solid((30, 90, 150), (6, 4)).save(buffer, "JPEG", exif=exif.tobytes(), quality=100)
    return buffer.getvalue()


def sheet_of(images: list[bytes]) -> Image.Image:
    """Open the one answer image as an RGB sheet."""
    return Image.open(BytesIO(images[0])).convert("RGB")


def center_of(sheet: Image.Image, box: list[int]) -> tuple[int, int, int]:
    """Return the color in the middle of a box."""
    left, top, right, bottom = box
    color = sheet.getpixel(((left + right) // 2, (top + bottom) // 2))
    assert isinstance(color, tuple)
    red, green, blue = map(int, color)
    return (red, green, blue)


def expected_columns(shapes: list[tuple[int, int]], max_side: int) -> int:
    """Compute the columns of the area rule for rows of two equal pictures each.

    This repeats the rule on its own, so that the worker is checked against it.
    """
    best, best_area = 0, -1
    count = len(shapes)
    for columns in range(1, count + 1):
        lines = math.ceil(count / columns)
        width = (max_side - 16 - (columns - 1) * 16 - columns * 4) // (2 * columns)
        height = (max_side - 16 - (lines - 1) * 16) // lines - 20
        if width < 1 or height < 1:
            continue
        shown: list[tuple[int, int]] = []
        for pic_width, pic_height in shapes:
            factor = min(width / pic_width, height / pic_height, 4.0)
            shown.append(
                (max(1, round(pic_width * factor)), max(1, round(pic_height * factor)))
            )
        cell_width = max([90] + [pic_width for pic_width, _ in shown])
        heights = []
        for line in range(lines):
            members = shown[line * columns : (line + 1) * columns]
            heights.append(max([40] + [pic_height for _, pic_height in members]))
        total_width = 16 + columns * (2 * cell_width + 4) + (columns - 1) * 16
        total_height = 16 + lines * 20 + sum(heights) + (lines - 1) * 16
        if max(total_width, total_height) > max_side:
            continue
        area = sum(2 * pic_width * pic_height for pic_width, pic_height in shown)
        if area > best_area:
            best, best_area = columns, area
    return best


def covered_boxes(rows: list[dict[str, Any]]) -> list[tuple[int, int, int, int]]:
    """Return the caption band and the two cells of every row, as half-open boxes."""
    boxes: list[tuple[int, int, int, int]] = []
    for row in rows:
        left_box = row["left"]["box"]
        right_box = row["right"]["box"]
        boxes.append((left_box[0], left_box[1] - _BAND, right_box[2], left_box[1]))
        boxes.append(tuple(left_box))
        boxes.append(tuple(right_box))
    return boxes


class CompareTests(unittest.TestCase):
    def assertColor(
        self, sheet: Image.Image, box: list[int], expected: tuple[int, int, int]
    ) -> None:
        """Check the color in the middle of a box, within a small tolerance."""
        actual = center_of(sheet, box)
        for got, want in zip(actual, expected, strict=True):
            self.assertLessEqual(abs(got - want), 2, (actual, expected))

    def test_pictures_lie_in_their_own_cells(self) -> None:
        images = [
            png(solid((200, 0, 0), (64, 48))),
            png(solid((0, 0, 200), (64, 48))),
            png(solid((0, 200, 0), (32, 32))),
            png(solid((200, 200, 0), (32, 32))),
        ]
        rows = [
            {"label": "first", "left": 0, "right": 1},
            {"label": "second", "left": 2, "right": 3},
        ]
        answer, sheets = ask_images(compare_request(images, rows))
        result = answer["result"]
        self.assertEqual(result["problems"], [])
        sheet = sheet_of(sheets)
        self.assertEqual(list(sheet.size), result["size"])
        colors = [((200, 0, 0), (0, 0, 200)), ((0, 200, 0), (200, 200, 0))]
        for row, (left_color, right_color) in zip(result["rows"], colors, strict=True):
            self.assertLess(row["left"]["box"][0], row["right"]["box"][0])
            self.assertColor(sheet, row["left"]["shown"], left_color)
            self.assertColor(sheet, row["right"]["shown"], right_color)

    def test_a_placeholder_in_the_middle_keeps_the_rows_after_it(self) -> None:
        images = [
            png(solid((200, 0, 0), (40, 30))),
            png(solid((0, 0, 200), (40, 30))),
            png(solid((0, 200, 0), (40, 30))),
            png(solid((200, 200, 0), (40, 30))),
        ]
        rows = [
            {"label": "one", "left": 0, "right": 1},
            {"label": "gap", "left": "missing", "right": "missing"},
            {"label": "three", "left": 2, "right": 3},
        ]
        answer, sheets = ask_images(compare_request(images, rows))
        cells = answer["result"]["rows"]
        sheet = sheet_of(sheets)
        self.assertIsNone(cells[1]["left"]["shown"])
        self.assertIsNone(cells[1]["right"]["shown"])
        self.assertColor(sheet, cells[0]["left"]["shown"], (200, 0, 0))
        self.assertColor(sheet, cells[0]["right"]["shown"], (0, 0, 200))
        self.assertColor(sheet, cells[2]["left"]["shown"], (0, 200, 0))
        self.assertColor(sheet, cells[2]["right"]["shown"], (200, 200, 0))

    def test_mixed_aspect_ratios_and_sizes_keep_their_shape(self) -> None:
        sizes = [(300, 100), (50, 200), (640, 480), (7, 5)]
        images = [png(solid((9, 9, 9), size)) for size in sizes]
        rows = [
            {"label": "wide", "left": 0, "right": 1},
            {"label": "mixed", "left": 2, "right": 3},
        ]
        answer, _ = ask_images(compare_request(images, rows))
        cells = answer["result"]["rows"]
        for cell, index in zip(
            [cells[0]["left"], cells[0]["right"], cells[1]["left"], cells[1]["right"]],
            range(4),
            strict=True,
        ):
            box = cell["box"]
            shown = cell["shown"]
            width, height = sizes[index]
            shown_width = shown[2] - shown[0]
            shown_height = shown[3] - shown[1]
            with self.subTest(index=index):
                self.assertLessEqual(
                    abs(shown_width - shown_height * width / height), 1
                )
                self.assertLessEqual(
                    abs(shown_height - shown_width * height / width), 1
                )
                self.assertLessEqual(shown_width, 4 * width)
                self.assertLessEqual(shown_height, 4 * height)
                self.assertTrue(
                    box[0] <= shown[0]
                    and box[1] <= shown[1]
                    and shown[2] <= box[2]
                    and shown[3] <= box[3]
                )

    def test_a_turned_jpeg_is_shown_upright(self) -> None:
        answer, sheets = ask_images(
            compare_request(
                [turned_jpeg()], [{"label": "t", "left": 0, "right": "none"}]
            )
        )
        result = answer["result"]
        self.assertEqual(result["inputs"][0]["size"], [4, 6])
        shown = result["rows"][0]["left"]["shown"]
        shown_width = shown[2] - shown[0]
        shown_height = shown[3] - shown[1]
        self.assertLess(shown_width, shown_height)
        self.assertLessEqual(abs(shown_width - shown_height * 4 / 6), 1)
        self.assertColor(sheet_of(sheets), shown, (30, 90, 150))

    def test_a_broken_file_is_named_and_the_others_are_drawn(self) -> None:
        images = [
            png(solid((200, 0, 0), (40, 30))),
            b"not an image",
            png(solid((0, 0, 200), (40, 30))),
        ]
        rows = [
            {"label": "a", "left": 0, "right": 1},
            {"label": "b", "left": 2, "right": "missing"},
        ]
        answer, sheets = ask_images(compare_request(images, rows))
        result = answer["result"]
        self.assertEqual(result["problems"], [{"image": 1, "problem": _BROKEN}])
        self.assertIsNone(result["inputs"][1])
        self.assertEqual(result["inputs"][0]["size"], [40, 30])
        cells = result["rows"]
        self.assertIsNone(cells[0]["right"]["shown"])
        sheet = sheet_of(sheets)
        self.assertColor(sheet, cells[0]["left"]["shown"], (200, 0, 0))
        self.assertColor(sheet, cells[1]["left"]["shown"], (0, 0, 200))

    def test_twelve_rows_fit_the_sheet_and_do_not_overlap(self) -> None:
        images = [png(solid((i * 10, 50, 50), (640, 480))) for i in range(24)]
        rows = [
            {"label": f"row {number}", "left": 2 * number, "right": 2 * number + 1}
            for number in range(12)
        ]
        answer, sheets = ask_images(compare_request(images, rows))
        result = answer["result"]
        width, height = result["size"]
        self.assertLessEqual(width, 1568)
        self.assertLessEqual(height, 1568)
        self.assertEqual(list(sheet_of(sheets).size), [width, height])
        self.assertEqual(result["columns"], expected_columns([(640, 480)] * 12, 1568))
        boxes = [cell["box"] for row in result["rows"] for cell in row.values()]
        for number, first in enumerate(boxes):
            for second in boxes[number + 1 :]:
                overlap = (
                    first[0] < second[2]
                    and second[0] < first[2]
                    and first[1] < second[3]
                    and second[1] < first[3]
                )
                self.assertFalse(overlap, (first, second))

    def test_the_columns_follow_the_area_rule(self) -> None:
        cases: list[tuple[list[tuple[int, int]], int]] = [
            ([(640, 480)] * 12, 1568),
            ([(300, 100)] * 7, 1568),
            ([(120, 160)] * 5, 1568),
            ([(1000, 40)] * 3, 1568),
            ([(90, 300)] * 9, 1568),
            ([(640, 480)] * 12, 500),
        ]
        for shapes, max_side in cases:
            with self.subTest(rows=len(shapes), shape=shapes[0], max_side=max_side):
                images = [
                    png(solid((1, 2, 3), shape)) for shape in shapes for _ in (0, 1)
                ]
                rows = [
                    {"label": str(number), "left": 2 * number, "right": 2 * number + 1}
                    for number in range(len(shapes))
                ]
                answer, _ = ask_images(compare_request(images, rows, maxSide=max_side))
                self.assertEqual(
                    answer["result"]["columns"],
                    expected_columns(shapes, max_side),
                )

    def test_transparent_pixels_show_white(self) -> None:
        image = Image.new("RGBA", (8, 8), (255, 0, 0, 0))
        answer, sheets = ask_images(
            compare_request(
                [png(image)], [{"label": "clear", "left": 0, "right": "none"}]
            )
        )
        shown = answer["result"]["rows"][0]["left"]["shown"]
        self.assertColor(sheet_of(sheets), shown, (255, 255, 255))

    def test_long_labels_and_a_small_sheet_draw_only_in_the_bands(self) -> None:
        images = [
            png(solid((200, 0, 0), (64, 48))),
            png(solid((0, 0, 200), (64, 48))),
        ]
        rows = [
            {"label": "a" * 300, "left": 0, "right": 1},
            {"label": "line\nbreak\there", "left": 0, "right": "missing"},
        ]
        answer, sheets = ask_images(compare_request(images, rows, maxSide=200))
        result = answer["result"]
        self.assertEqual(result["problems"], [])
        sheet = sheet_of(sheets)
        boxes = covered_boxes(result["rows"])
        pixels = sheet.load()
        assert pixels is not None
        width, height = sheet.size
        for y in range(height):
            for x in range(width):
                if any(l <= x < r and t <= y < b for l, t, r, b in boxes):
                    continue
                self.assertEqual(pixels[x, y], _BACKGROUND, (x, y))

    def test_long_sizes_do_not_push_the_label_out(self) -> None:
        images = [
            png(solid((9, 9, 9), (100, 20000))),
            png(solid((9, 9, 9), (101, 20001))),
        ]
        bands: list[bytes] = []
        for label in ("harbor a", "harbor b"):
            answer, sheets = ask_images(
                compare_request(images, [{"label": label, "left": 0, "right": 1}])
            )
            row = answer["result"]["rows"][0]
            left, top, _, _ = row["left"]["box"]
            right = row["right"]["box"][2]
            self.assertLess(right - left, 200)
            band = sheet_of(sheets).crop((left, top - _BAND, right, top))
            bands.append(band.tobytes())
        self.assertNotEqual(bands[0], bands[1])

    def test_one_picture_with_a_placeholder(self) -> None:
        answer, sheets = ask_images(
            compare_request(
                [png(solid((10, 20, 30), (16, 16)))],
                [{"label": "alone", "left": 0, "right": "missing"}],
            )
        )
        result = answer["result"]
        self.assertEqual(result["columns"], 1)
        self.assertIsNotNone(result["rows"][0]["left"]["shown"])
        self.assertIsNone(result["rows"][0]["right"]["shown"])
        self.assertEqual(len(sheets), 1)

    def test_a_page_of_placeholders_with_no_image(self) -> None:
        answer, sheets = ask_images(
            build_request(
                [],
                {"rows": [{"label": "none", "left": "missing", "right": "gone"}]},
                operation="compare",
            )
        )
        result = answer["result"]
        self.assertEqual(result["inputs"], [])
        self.assertEqual(result["problems"], [])
        self.assertIsNone(result["rows"][0]["left"]["shown"])
        self.assertEqual(list(sheet_of(sheets).size), result["size"])

    def test_malformed_requests_are_refused_with_their_option_named(self) -> None:
        source = png(solid((1, 2, 3), (4, 4)))
        cases: list[tuple[dict[str, object], str]] = [
            ({}, _ROWS),
            ({"rows": []}, _ROWS),
            ({"rows": [_ROW] * 13}, _ROWS),
            ({"rows": ["x"]}, "The option rows[0] must be an object."),
            (
                {"rows": [{"label": "a", "left": 0, "right": 0, "x": 1}]},
                "The option rows[0] has an unknown key: x.",
            ),
            (
                {"rows": [{"label": "a", "left": 0}]},
                "The option rows[0] must have the keys label, left and right.",
            ),
            ({"rows": [{"label": "", "left": 0, "right": 0}]}, _LABEL),
            ({"rows": [{"label": "a" * 301, "left": 0, "right": 0}]}, _LABEL),
            ({"rows": [{"label": 5, "left": 0, "right": 0}]}, _LABEL),
            (
                {"rows": [{"label": "a", "left": 1, "right": 0}]},
                _SIDE.format("left", 1),
            ),
            (
                {"rows": [{"label": "a", "left": 0, "right": True}]},
                _SIDE.format("right", 1),
            ),
            (
                {"rows": [{"label": "a", "left": "", "right": 0}]},
                _SIDE.format("left", 1),
            ),
            (
                {"rows": [{"label": "a", "left": "x" * 41, "right": 0}]},
                _SIDE.format("left", 1),
            ),
            (
                {"rows": [{"label": "a", "left": 0.0, "right": 0}]},
                _SIDE.format("left", 1),
            ),
            ({"rows": [_ROW], "maxSide": 199}, _MAX_SIDE),
            ({"rows": [_ROW], "maxSide": 1569}, _MAX_SIDE),
            ({"rows": [_ROW], "maxSide": True}, _MAX_SIDE),
            (
                {"rows": [_ROW], "other": 1},
                "The compare operation has an unknown option: other.",
            ),
        ]
        for options, sentence in cases:
            with self.subTest(options=options):
                request = build_request([source], options, operation="compare")
                self.assertEqual(ask(request)["problem"], sentence)

    def test_a_sheet_too_small_for_the_rows_asks_for_fewer(self) -> None:
        images = [png(solid((1, 2, 3), (640, 480))) for _ in range(24)]
        rows = [
            {"label": str(number), "left": 2 * number, "right": 2 * number + 1}
            for number in range(12)
        ]
        answer = ask(compare_request(images, rows, maxSide=200))
        self.assertEqual(answer["problem"], _FIT)

    def test_the_same_request_gives_identical_bytes(self) -> None:
        request = compare_request(
            [png(solid((5, 6, 7), (30, 20))), png(solid((8, 9, 10), (20, 30)))],
            [
                {"label": "x" * 200, "left": 0, "right": 1},
                {"label": "y", "left": "missing", "right": 1},
            ],
        )
        first_answer, first_images = ask_images(request)
        second_answer, second_images = ask_images(request)
        self.assertEqual(first_answer, second_answer)
        self.assertEqual(first_images, second_images)


if __name__ == "__main__":
    unittest.main()
