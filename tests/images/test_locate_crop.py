"""Behavior of the worker's search for a crop, through the worker process.

The expected corners come from the drawing of the test images, never from the search.
"""

import math
import unittest
from io import BytesIO
from typing import Any

import numpy as np
import pytest
from PIL import Image, ImageChops, ImageDraw, ImageFilter
from test_worker import ask, ask_images, build_request, png

Point = tuple[float, float]


def paper(seed: int) -> Image.Image:
    """Return a 640 × 480 sheet of blurred noise."""
    noise = np.random.default_rng(seed).integers(0, 256, (480, 640, 3), dtype=np.uint8)
    return Image.fromarray(noise).filter(ImageFilter.GaussianBlur(2))


def marked_sheet() -> Image.Image:
    """Return a sheet with a red box, a blue disk and a white diagonal."""
    sheet = paper(17)
    draw = ImageDraw.Draw(sheet)
    draw.rectangle((175, 113, 216, 139), fill="red")
    draw.ellipse((290, 175, 316, 201), fill="blue")
    draw.line((193, 201, 292, 120), fill="white", width=5)
    return sheet


BOX = (160, 96, 352, 224)
SHEET = marked_sheet()
NATIVE = SHEET.crop(BOX)
SMALL = NATIVE.resize((144, 96), Image.Resampling.BICUBIC)
# < Pillow turns counterclockwise, so the crop has to be turned clockwise to fit.
TURNED = SMALL.convert("RGBA").rotate(4, Image.Resampling.BICUBIC)


def encoded(image: Image.Image, format_name: str, **options: object) -> bytes:
    """Save an image in a format as bytes."""
    buffer = BytesIO()
    image.save(buffer, format_name, **options)
    return buffer.getvalue()


def locate(
    crop: bytes, images: list[bytes], options: dict[str, Any] | None = None
) -> dict[str, Any]:
    """Look for a crop in images, and return the result of the worker."""
    answer = ask(build_request([crop, *images], options or {}, operation="locate"))
    assert "result" in answer, answer
    result: dict[str, Any] = answer["result"]
    return result


def corners_of(match: dict[str, Any], size: tuple[int, int]) -> list[Point]:
    """Return the corners of a placement by the formula of the documentation."""
    a, b, left, top = match["placement"]
    width, height = size
    return [
        (a * u - b * v + left, b * u + a * v + top)
        for u, v in ((0, 0), (width, 0), (width, height), (0, height))
    ]


def farthest(found: list[Point], expected: list[Point]) -> float:
    """Return the largest distance between two lists of corners."""
    return max(map(math.dist, found, expected))


def upright(left: float, top: float, right: float, bottom: float) -> list[Point]:
    """Return the corners of a box, clockwise from its top left."""
    return [(left, top), (right, top), (right, bottom), (left, bottom)]


class GeometryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.sheets = [png(paper(23)), png(SHEET), png(paper(29))]

    def assert_only_the_marked_sheet_fits(self, result: dict[str, Any]) -> None:
        plain, _, other = result["images"]
        for entry in (plain, other):
            self.assertEqual(entry["identical"], 0)
            self.assertTrue(all(match["score"] < 0.6 for match in entry["matches"]))

    def test_an_untouched_crop_is_found_to_the_pixel(self) -> None:
        result = locate(png(NATIVE), self.sheets)

        best = result["images"][1]["matches"][0]
        self.assertEqual(best["placement"], [1, 0, 160, 96])
        self.assertIs(best["identical"], True)
        self.assertEqual((best["score"], best["difference"]), (1, 0))
        self.assertEqual(result["images"][1]["identical"], 1)
        self.assert_only_the_marked_sheet_fits(result)

    def test_a_reduced_crop_is_found_within_a_pixel(self) -> None:
        result = locate(png(SMALL), self.sheets)

        best = result["images"][1]["matches"][0]
        found = corners_of(best, SMALL.size)
        self.assertLess(farthest(found, upright(*BOX)), 1)
        self.assertIs(best["identical"], False)
        self.assertGreater(best["score"], 0.97)
        self.assert_only_the_marked_sheet_fits(result)

    def test_a_turned_crop_with_clear_corners_is_found_within_a_pixel(self) -> None:
        result = locate(png(TURNED), self.sheets)

        # -- From the crop to the sheet: around its middle, 4° clockwise, 4 / 3 as large.
        turn = math.radians(4)
        cosine, sine = math.cos(turn) * 4 / 3, math.sin(turn) * 4 / 3
        expected = [
            (cosine * u - sine * v + 256, sine * u + cosine * v + 160)
            for u, v in ((-72, -48), (72, -48), (72, 48), (-72, 48))
        ]
        self.assertLess(result["crop"]["visible"], 0.97)
        best = result["images"][1]["matches"][0]
        self.assertLess(farthest(corners_of(best, TURNED.size), expected), 1)
        self.assertGreater(best["score"], 0.97)
        self.assert_only_the_marked_sheet_fits(result)

    def test_an_enlarged_jpeg_of_a_crop_is_found(self) -> None:
        large = NATIVE.resize((480, 320), Image.Resampling.LANCZOS)

        result = locate(encoded(large, "JPEG", quality=60), self.sheets)

        best = result["images"][1]["matches"][0]
        self.assertLess(farthest(corners_of(best, large.size), upright(*BOX)), 1)

    def test_a_photo_that_is_stored_turned_has_upright_coordinates(self) -> None:
        exif = Image.Exif()
        exif[0x0112] = 6
        stored = SHEET.transpose(Image.Transpose.ROTATE_90)

        result = locate(png(SMALL), [png(stored, exif=exif)])

        entry = result["images"][0]
        self.assertIs(entry["oriented"], True)
        self.assertEqual(entry["size"], [640, 480])
        found = corners_of(entry["matches"][0], SMALL.size)
        self.assertLess(farthest(found, upright(*BOX)), 1)

    def test_the_answer_does_not_depend_on_the_order_or_the_call(self) -> None:
        forward = locate(png(TURNED), self.sheets)
        backward = locate(png(TURNED), self.sheets[::-1])

        self.assertEqual(forward["images"], backward["images"][::-1])
        self.assertEqual(forward, locate(png(TURNED), self.sheets))

    def test_a_crop_whose_colors_are_equally_bright_is_found(self) -> None:
        # > Red 100 and green 51 have the same brightness, so gray values show no shape.
        sheet = Image.new("RGB", (400, 300), (100, 0, 0))
        draw = ImageDraw.Draw(sheet)
        draw.rectangle((210, 90, 260, 170), fill=(0, 51, 0))
        draw.ellipse((150, 160, 200, 200), fill=(0, 51, 0))
        crop = sheet.crop((130, 70, 290, 220)).resize((80, 75), Image.Resampling.BOX)

        best = locate(png(crop), [png(sheet)])["images"][0]["matches"][0]

        self.assertGreater(best["score"], 0.8)

    def test_a_brighter_crop_still_matches_but_differs_in_color(self) -> None:
        brighter = ImageChops.add(NATIVE, Image.new("RGB", NATIVE.size, (30, 30, 30)))

        best = locate(png(brighter), [png(SHEET)])["images"][0]["matches"][0]

        self.assertLess(farthest(corners_of(best, NATIVE.size), upright(*BOX)), 1)
        self.assertGreater(best["score"], 0.97)
        self.assertGreater(best["difference"], 0.04)

    def test_a_mirrored_crop_is_not_taken_for_the_original(self) -> None:
        mirrored = NATIVE.transpose(Image.Transpose.FLIP_LEFT_RIGHT)

        entry = locate(png(mirrored), [png(SHEET)])["images"][0]

        self.assertTrue(all(match["score"] < 0.8 for match in entry["matches"]))


def page_of_text(seed: int) -> Image.Image:
    """Draw lines of dark blocks that look like words."""
    random = np.random.default_rng(seed)
    letters = random.random((40, 12, 300)) < 0.45
    letters[:, 8:] = False
    # > The gaps between the words.
    for line in letters:
        line[:, np.cumsum(random.integers(9, 26, 30)) % 300] = False
    dots = np.where(letters.reshape(480, 300), 0, 255).astype(np.uint8)
    return Image.fromarray(dots).resize((600, 480), 0).convert("RGB")


# > A strong pattern of 3 × 30 cells, such as a word in bold type.
LABEL = np.random.default_rng(45).choice(np.array([0, 255], np.uint8), (3, 30))


class StripTests(unittest.TestCase):
    """Long, thin crops, such as a line of text."""

    def assert_found(
        self, sheet: Image.Image, size: tuple[int, int], turned: float
    ) -> None:
        """Cut a strip out of the middle of a sheet at scale 0.9, and look for it."""
        turn = math.radians(turned)
        a, b = 0.9 * math.cos(turn), 0.9 * math.sin(turn)
        u, v = size[0] / 2, size[1] / 2
        left = sheet.width / 2 - (a * u - b * v)
        top = sheet.height / 2 - (b * u + a * v)
        strip = sheet.transform(
            size,
            Image.Transform.AFFINE,
            (a, -b, left, b, a, top),
            Image.Resampling.BICUBIC,
        )

        best = locate(png(strip), [png(sheet)])["images"][0]["matches"][0]

        expected = corners_of({"placement": [a, b, left, top]}, size)
        # > A strip that is mostly one line can slide along it, and the worker says how far.
        error = farthest(corners_of(best, size), expected)
        self.assertLess(error, max(1, best["spread"]))
        self.assertGreater(best["score"], 0.97)

    def test_a_turned_strip_is_found_to_its_ends(self) -> None:
        for size in ((600, 20), (20, 450)):
            with self.subTest(size):
                self.assert_found(paper(31), size, 3)

    def test_a_strip_is_found_by_the_part_that_shows_something(self) -> None:
        sheet = Image.new("RGB", (640, 480), "white")
        # > A line runs through the strip, and only its right end has more to tell.
        ImageDraw.Draw(sheet).line((0, 240, 640, 240), fill="black", width=3)
        sheet.paste(paper(37).crop((0, 0, 90, 480)), (480, 0))

        self.assert_found(sheet, (600, 24), 0)

    def test_a_strip_with_clear_pixels_all_over_is_found_by_its_visible_end(
        self,
    ) -> None:
        sheet = paper(43)
        strip = sheet.crop((20, 200, 620, 220)).convert("RGBA")
        alpha = np.full((20, 600), 255, dtype=np.uint8)
        alpha[::3, ::3] = 0
        alpha[:, :400] = 0
        strip.putalpha(Image.fromarray(alpha))
        # > Without the search for equal pixels, which would find the strip as well.
        options = {"smallest": 0.8, "largest": 0.99}
        smaller = sheet.resize((576, 432), Image.Resampling.BICUBIC)

        best = locate(png(strip), [png(smaller)], options)["images"][0]["matches"][0]

        self.assertLess(
            farthest(corners_of(best, strip.size), upright(18, 180, 558, 198)),
            max(1, best["spread"]),
        )
        self.assertGreater(best["score"], 0.9)

    def test_the_right_row_of_a_table_is_found(self) -> None:
        # > All rows begin with the same strong label, which is the part that is looked
        # > for. There are more rows than places that the search for a part keeps.
        random = np.random.default_rng(47)
        rows = random.integers(110, 256, (40, 1, 110), np.uint8).repeat(3, axis=1)
        cells = np.full((40 * 5, 150), 255, np.uint8)
        for row, texts in enumerate(rows):
            cells[row * 5 + 1 : row * 5 + 4, 36:146] = texts
            cells[row * 5 + 1 : row * 5 + 4, 3:33] = LABEL
        table = Image.fromarray(cells).convert("RGB").resize((900, 1200), 0)
        options = {"smallest": 0.8, "largest": 1.6, "angle": 2}

        for row in (5, 22, 38):
            box = (12, row * 30, 888, row * 30 + 30)
            strip = table.crop(box).resize((674, 23), Image.Resampling.LANCZOS)
            found = locate(png(strip), [png(table)], options)["images"][0]["matches"]
            with self.subTest(row):
                corners = corners_of(found[0], strip.size)
                self.assertLess(farthest(corners, upright(*box)), 2)
                self.assertGreater(found[0]["score"], 0.95)

    def test_a_very_long_strip_ends_in_time(self) -> None:
        # > With a template of the whole strip, this took longer than a worker may run.
        noise = np.random.default_rng(41).integers(0, 256, (600, 800, 3), np.uint8)
        sheet = Image.fromarray(noise).resize((1600, 1200), Image.Resampling.BICUBIC)

        self.assert_found(sheet, (1500, 16), 0)


class DetailTests(unittest.TestCase):
    def test_the_finest_detail_counts_in_full(self) -> None:
        # > Dots of one pixel are gone as soon as one of the two pictures is blurred.
        dots = np.random.default_rng(3).random((60, 300)) < 0.12
        crop = Image.fromarray(np.where(dots, 0, 255).astype(np.uint8))
        sheet = Image.new("L", (900, 700), 255)
        sheet.paste(crop, (61, 93))

        best = locate(encoded(crop, "JPEG", quality=70), [png(sheet)])["images"][0][
            "matches"
        ][0]

        self.assertEqual(best["placement"], [1, 0, 61, 93])
        self.assertGreater(best["score"], 0.99)


def page_of_shapes(seed: int) -> Image.Image:
    """Return a page of many small boxes and disks, which resemble each other."""
    random = np.random.default_rng(seed)
    page = Image.new("RGB", (900, 700), "white")
    draw = ImageDraw.Draw(page)
    for _ in range(90):
        x, y, w, h = (int(v) for v in random.integers((0, 0, 8, 8), (900, 700, 70, 70)))
        shape = draw.rectangle if random.random() < 0.5 else draw.ellipse
        color = tuple(int(v) for v in random.integers(0, 256, 3))
        shape((x, y, x + w, y + h), fill=color, outline="black")
    return page


@pytest.mark.parametrize("seed", [125, 256])
@pytest.mark.parametrize("copies", [False, True])
def test_a_copy_is_found_when_its_size_is_known(seed: int, copies: bool) -> None:
    # > Among similar shapes, the places that the coarse search finds are all wrong ones.
    page, other = page_of_shapes(seed), page_of_shapes(seed + 500)
    piece = page.crop((315, 384, 703, 435))
    other.paste(piece, (52, 231))
    crop = encoded(piece, "JPEG", quality=70)
    only = {"smallest": 1, "largest": 1, "angle": 0, "copies": copies}
    entries = locate(crop, [png(page), png(other)], only)["images"]
    first, second = (entry["matches"][0] for entry in entries)
    assert second["placement"] == pytest.approx([1, 0, 52, 231], abs=0.2)
    assert second["score"] == pytest.approx(first["score"], abs=0.0005)


def test_copies_are_looked_for_at_the_known_angle_in_both_directions() -> None:
    page = page_of_text(7)
    crop = png(page.rotate(-4, Image.Resampling.BICUBIC).crop((200, 180, 420, 300)))
    found = locate(crop, [png(page)])["images"][0]["matches"][0]
    a, b, *_ = found["placement"]
    size, angle = math.hypot(a, b), math.degrees(math.atan2(b, a))
    known = {"smallest": size, "largest": size, "angle": abs(angle), "copies": True}
    again = locate(crop, [png(page)], known)["images"][0]
    assert abs(angle) == pytest.approx(4, abs=0.1)
    assert again["matches"][0]["placement"] == pytest.approx(
        found["placement"], abs=0.2
    )
    assert again["scales"] == pytest.approx([size, size], abs=0.001)


def test_an_image_that_is_too_large_for_the_size_of_copies_is_reported() -> None:
    large = Image.new("RGB", (6000, 300), "white")
    large.paste(paper(3).crop((0, 0, 640, 300)), (0, 0))
    crop = png(paper(3).crop((40, 40, 240, 240)).resize((800, 800)))
    known = {"smallest": 0.05, "largest": 0.05, "angle": 0, "copies": True}
    entry = locate(crop, [png(large)], known)["images"][0]
    assert (entry["scales"], entry["isCoarse"], entry["matches"]) == (None, True, [])


def test_copies_need_one_size() -> None:
    request = build_request(
        [png(paper(1)), png(paper(2))], {"copies": True}, operation="locate"
    )
    assert "needs one size" in ask(request)["problem"]


@pytest.mark.parametrize("seed", [193, 225])
def test_a_copy_at_the_right_edge_matches_as_well_as_the_original(seed: int) -> None:
    page, other = page_of_text(seed), page_of_text(seed + 1000)
    piece = page.crop((150, 120, 260, 230))
    other.paste(piece, (other.width - 112, 24))
    small = piece.resize((43, 43), Image.Resampling.LANCZOS)
    entries = locate(encoded(small, "JPEG", quality=80), [png(page), png(other)])
    first, second = (entry["matches"][0]["score"] for entry in entries["images"])
    assert second == pytest.approx(first, abs=0.0005)


class RivalTests(unittest.TestCase):
    def setUp(self) -> None:
        self.twice = SHEET.copy()
        self.twice.paste(NATIVE, (400, 300))

    def test_both_copies_in_a_page_of_text_are_found(self) -> None:
        # > In coarse cells, all lines of a page look alike, and one of the copies was
        # > missing among the places that the first search keeps.
        for seed, scale in ((62, 1.25), (63, 1.25), (60, 0.8)):
            page = page_of_text(seed)
            page.paste(page.crop((60, 300, 300, 385)), (331, 47))
            size = (round(240 / scale), round(85 / scale))
            crop = page.crop((60, 300, 300, 385)).resize(size, Image.Resampling.BICUBIC)
            data = encoded(crop, "JPEG", quality=80)

            found = locate(data, [png(page)])["images"][0]["matches"]

            with self.subTest((seed, scale)):
                at = sorted(corners_of(match, size)[0] for match in found[:2])
                self.assertLess(farthest(at, [(60, 300), (331, 47)]), 1)
                self.assertGreater(found[1]["score"], 0.95)
                self.assertAlmostEqual(found[0]["score"], found[1]["score"], 2)
                self.assertLess(found[2]["score"], 0.9)

    def test_a_copy_near_the_border_matches_as_well_as_one_in_the_middle(self) -> None:
        # > The cells of the image begin at the crop, also where the margin is cut off.
        page = page_of_text(62)
        piece = page.crop((200, 200, 440, 300))
        crop = piece.resize((96, 40), Image.Resampling.LANCZOS)
        for near in ((7, 7), (600 - 240 - 7, 480 - 100 - 7)):
            both = page.copy()
            both.paste(piece, near)

            found = locate(png(crop), [png(both)])["images"][0]["matches"]

            with self.subTest(near):
                at = sorted(corners_of(match, crop.size)[0] for match in found[:2])
                self.assertLess(farthest(at, sorted([near, (200, 200)])), 0.5)
                self.assertAlmostEqual(found[0]["score"], found[1]["score"], 3)

    def test_what_lies_beside_a_place_does_not_count(self) -> None:
        # > The image is reduced with the pixels around the place, the crop without them.
        sign = paper(67).crop((100, 100, 280, 136))
        sheet = Image.new("RGB", (700, 500), "white")
        sheet.paste((0, 0, 0), (0, 0, 350, 500))
        for left in (80, 430):
            sheet.paste(sign, (left, 200))
        crop = sign.resize((120, 24), Image.Resampling.LANCZOS)

        found = locate(png(crop), [png(sheet)])["images"][0]["matches"]

        self.assertAlmostEqual(found[0]["score"], found[1]["score"], 3)

    def test_equal_places_get_equal_scores(self) -> None:
        # > Thin lines match much better after the last round. The second place must not
        # > be dropped after the first round for that.
        lines = np.full((120, 300), 255, np.uint8)
        lines[4:-4, 1 + np.random.default_rng(53).choice(298, 40, replace=False)] = 0
        sign = Image.fromarray(lines)
        sheet = Image.new("L", (900, 700), 255)
        for left, top in ((60, 90), (431, 517)):
            sheet.paste(sign, (left, top))

        found = locate(encoded(sign, "JPEG", quality=70), [png(sheet)])["images"][0][
            "matches"
        ]

        tops = sorted(round(match["placement"][3]) for match in found[:2])
        self.assertEqual(tops, [90, 517])
        self.assertAlmostEqual(found[0]["score"], found[1]["score"], 3)

    def test_every_place_with_the_same_pixels_is_counted(self) -> None:
        entry = locate(png(NATIVE), [png(self.twice)])["images"][0]

        exact = [match for match in entry["matches"] if match["identical"]]
        self.assertEqual(entry["identical"], 2)
        self.assertIs(entry["moreIdentical"], False)
        self.assertEqual(
            [match["placement"][2:] for match in exact], [[160, 96], [400, 300]]
        )

    def test_a_resized_crop_that_fits_twice_has_two_equal_matches(self) -> None:
        first, second = locate(png(SMALL), [png(self.twice)])["images"][0]["matches"][
            :2
        ]

        self.assertAlmostEqual(first["score"], second["score"], delta=0.01)
        lefts = sorted(match["placement"][2] for match in (first, second))
        self.assertAlmostEqual(lefts[0], 160, delta=1)
        self.assertAlmostEqual(lefts[1], 400, delta=1)

    def test_a_small_untouched_crop_is_found_in_a_large_sheet(self) -> None:
        large = Image.new("RGB", (5000, 3000), (244, 240, 230))
        draw = ImageDraw.Draw(large)
        for index in range(60):
            left, top = 80 * index + 20, 47 * index + 30
            draw.rectangle((left, top, left + 30, top + 20 + index), fill="navy")
        large.paste(NATIVE.resize((48, 32)), (3011, 207))
        crop = large.crop((3003, 201, 3067, 249))

        entry = locate(png(crop), [encoded(large, "WEBP", lossless=True)])["images"][0]

        self.assertEqual(entry["matches"][0]["placement"], [1, 0, 3003, 201])
        self.assertEqual(entry["identical"], 1)
        # > The answer has to say that the smallest sizes were not tried here.
        self.assertIs(entry["isCoarse"], True)


class LimitTests(unittest.TestCase):
    def test_a_crop_that_shows_nothing_is_refused_before_the_search(self) -> None:
        clear = Image.new("RGBA", (60, 40), (200, 10, 10, 0))
        for crop, reason in (
            (Image.new("RGB", (60, 40), "green"), "one color"),
            (clear, "fully transparent"),
            (NATIVE.crop((50, 40, 62, 52)), "too few visible pixels"),
        ):
            with self.subTest(reason):
                result = locate(png(crop), [png(SHEET)])

                self.assertIn(reason, result["crop"]["unusable"])
                self.assertEqual(result["images"], [{}])

    def test_a_broken_image_stands_beside_the_others(self) -> None:
        broken = png(SHEET)[:20_000]
        deep = png(Image.new("I;16", (64, 64)))

        entries = locate(png(NATIVE), [broken, deep, png(SHEET)])["images"]

        self.assertEqual(
            [entry.get("broken") for entry in entries], [True, False, None]
        )
        self.assertEqual(entries[2]["identical"], 1)

    def test_the_time_ends_the_search_after_whole_images(self) -> None:
        images = [png(paper(23)), png(SHEET), png(SHEET)]

        result = locate(png(NATIVE), images, {"seconds": 0})

        self.assertEqual(len(result["images"]), 1)

    def test_only_the_wanted_sizes_and_angles_are_tried(self) -> None:
        only_unchanged = {"smallest": 1, "largest": 1, "angle": 0}
        native = locate(png(NATIVE), [png(SHEET)], only_unchanged)["images"][0]
        small = locate(png(SMALL), [png(SHEET)], only_unchanged)["images"][0]
        larger = locate(png(SMALL), [png(SHEET)], {"smallest": 2, "largest": 4})

        self.assertEqual(native["identical"], 1)
        self.assertEqual(native["scales"], [1, 1])
        for entry in (small, larger["images"][0]):
            self.assertTrue(all(match["score"] < 0.8 for match in entry["matches"]))

    def test_an_image_that_is_too_small_for_the_crop_has_no_match(self) -> None:
        entry = locate(png(SHEET), [png(NATIVE)], {"smallest": 1})["images"][0]

        self.assertIsNone(entry["scales"])
        self.assertIs(entry["isCoarse"], False)
        self.assertEqual(entry["matches"], [])

    def test_an_image_that_is_too_large_for_every_size_is_told_apart(self) -> None:
        # > A crop of 40 pixels in 12,000 would be searched from scale 4.1 on.
        wide = Image.new("RGB", (12_000, 200), "white")
        crop = NATIVE.crop((20, 20, 60, 60))

        entry = locate(png(crop), [png(wide)])["images"][0]

        self.assertIsNone(entry["scales"])
        self.assertIs(entry["isCoarse"], True)

    def test_wrong_options_are_refused(self) -> None:
        for options in (
            {"smallest": 2, "largest": 1},
            {"smallest": 0},
            {"angle": 31},
            {"seconds": -1},
            {"mirror": True},
        ):
            with self.subTest(options):
                request = build_request(
                    [png(NATIVE), png(SHEET)], options, operation="locate"
                )
                self.assertIn("problem", ask(request))
        alone = build_request([png(NATIVE)], {}, operation="locate")
        self.assertIn("problem", ask(alone))


class PictureTests(unittest.TestCase):
    def place(self, **changes: object) -> dict[str, Any]:
        """Return a place on the first image, with some of its keys changed."""
        return {"image": 1, "placement": [1, 0, 160, 96], "label": "1", **changes}

    def test_each_place_is_a_row_with_the_outline_on_the_whole_image(self) -> None:
        plain = Image.new("RGB", (640, 480), "white")
        request = build_request(
            [png(NATIVE), png(SHEET), png(plain)],
            {"places": [self.place(), self.place(image=2, label="2")]},
            operation="place",
        )

        answer, (data,) = ask_images(request)

        with Image.open(BytesIO(data)) as picture:
            picture.load()
        self.assertEqual(answer["result"]["size"], list(picture.size))
        rows = answer["result"]["rows"]
        self.assertEqual(len(rows), 2)
        self.assertAlmostEqual(rows[0]["image"], 330 / 480, places=3)
        # -- The first two parts of the first row show the same pixels of the sheet.
        crop = picture.crop((0, 20, 495, 350))
        fitted = picture.crop((512, 20, 512 + 495, 350))
        for part in (crop, fitted):
            red, green, blue = np.asarray(part)[80, 90].tolist()
            self.assertGreater(red - max(green, blue), 150)
        # -- On the white image of the second row, only the outline has a color.
        second = picture.crop((1024, 350 + 12 + 20, 1524, 350 + 12 + 20 + 330))
        colored = np.argwhere(np.asarray(second)[:, :, 1] < 100)
        top, left = colored.min(axis=0)
        bottom, right = colored.max(axis=0)
        scale = rows[1]["image"]
        for found, expected in zip((left, top, right, bottom), BOX, strict=True):
            self.assertAlmostEqual(found, expected * scale, delta=3)

    def test_wrong_places_are_refused(self) -> None:
        for places in (
            [],
            [self.place()] * 5,
            [self.place(image=0)],
            [self.place(image=2)],
            [self.place(placement=[1, 0, 160])],
            [self.place(placement=[0, 0, 160, 96])],
            [self.place(label="1\n2")],
            [{"image": 1}],
        ):
            with self.subTest(places):
                request = build_request(
                    [png(NATIVE), png(SHEET)], {"places": places}, operation="place"
                )
                self.assertIn("problem", ask(request))
