"""Behavior of the worker's similarity operation, through the worker process."""

import random
import unittest
from io import BytesIO
from typing import Any

from PIL import Image, ImageDraw, ImageOps
from test_worker import ask, build_request, png, start


def similarity(images: list[bytes], options: dict[str, Any] | None = None) -> Any:
    """Ask the worker how far each candidate is from the first image."""
    request = {} if options is None else options
    return ask(build_request(images, request, operation="similarity"))


def entries_of(answer: dict[str, Any]) -> list[dict[str, Any]]:
    """Return the entries of a readable answer."""
    assert "result" in answer, answer
    entries: list[dict[str, Any]] = answer["result"]["images"]
    return entries


def encoded(image: Image.Image, format_name: str, **options: object) -> bytes:
    """Save an image in a format as bytes."""
    buffer = BytesIO()
    image.save(buffer, format_name, **options)
    return buffer.getvalue()


# > The reference is 128 × 128, so that its half-size version is an exact 2 × reduction
# > to the 64-cell grid. A 120 × 90 picture leaves a non-integer scale and misses 0.02.


def reference_picture() -> Image.Image:
    """Return an asymmetric 128 × 128 picture with a colored corner and a dark bar."""
    picture = Image.new("RGB", (128, 128), (240, 235, 225))
    draw = ImageDraw.Draw(picture)
    draw.rectangle((0, 0, 31, 31), fill=(220, 30, 30))
    draw.ellipse((56, 24, 104, 72), fill=(30, 60, 200))
    draw.polygon([(104, 6), (122, 48), (86, 48)], fill=(20, 160, 60))
    draw.rectangle((12, 84, 116, 98), fill=(30, 30, 30))
    return picture


def symmetric_picture() -> Image.Image:
    """Return a 128 × 128 picture that is equal to its own mirror image."""
    half = Image.new("RGB", (64, 128), (240, 235, 225))
    draw = ImageDraw.Draw(half)
    draw.ellipse((6, 24, 52, 72), fill=(30, 60, 200))
    draw.rectangle((0, 84, 63, 98), fill=(30, 30, 30))
    picture = Image.new("RGB", (128, 128))
    picture.paste(half, (0, 0))
    picture.paste(ImageOps.mirror(half), (64, 0))
    return picture


def unrelated_picture() -> Image.Image:
    """Return a seeded 128 × 128 noise picture, unlike the reference in every way."""
    samples = random.Random(7).randbytes(128 * 128 * 3)
    return Image.frombytes("RGB", (128, 128), samples)


def patched(picture: Image.Image) -> Image.Image:
    """Return a copy with a 24 × 24 green patch at (56, 32)."""
    copy = picture.copy()
    ImageDraw.Draw(copy).rectangle((56, 32, 79, 55), fill=(0, 200, 0))
    return copy


def hidden(picture: Image.Image, color: tuple[int, int, int, int]) -> Image.Image:
    """Return the picture as RGBA with a fully transparent block of the given color."""
    rgba = picture.convert("RGBA")
    ImageDraw.Draw(rgba).rectangle((44, 24, 84, 80), fill=color)
    return rgba


class SimilarityTests(unittest.TestCase):
    def setUp(self) -> None:
        self.reference = reference_picture()
        self.good = png(self.reference)
        self.half = png(self.reference.resize((64, 64), Image.Resampling.LANCZOS))
        self.jpeg = encoded(self.reference, "JPEG", quality=60)
        self.webp = encoded(self.reference, "WEBP")

    def test_a_byte_copy_has_distance_zero(self) -> None:
        entry = entries_of(similarity([self.good, self.good]))[0]
        self.assertEqual(entry["distance"], 0)
        self.assertEqual(entry["local"], 0)
        self.assertEqual(entry["size"], [128, 128])
        self.assertIs(entry["mirrored"], False)
        self.assertEqual(
            set(entry),
            {
                "format",
                "mode",
                "frames",
                "oriented",
                "size",
                "distance",
                "local",
                "place",
                "mirrored",
            },
        )

    def test_resized_and_recoded_copies_stay_close(self) -> None:
        entries = entries_of(similarity([self.good, self.half, self.jpeg, self.webp]))
        self.assertEqual(len(entries), 3)
        for entry in entries:
            self.assertLess(entry["distance"], 0.02)
            self.assertLess(entry["local"], 0.1)

    def test_color_is_compared_after_averaging_blocks(self) -> None:
        # > Cells of 4 px: at 64 px they are 2 px, so each luminance cell of the 32 grid
        # > is one pattern cell. The 8 x 8 color blocks then average half white, half black.
        checker = Image.new("RGB", (128, 128), (255, 255, 255))
        inverse = Image.new("RGB", (128, 128), (255, 255, 255))
        for row in range(32):
            for column in range(32):
                # > Pillow draws the right and bottom edge of a rectangle too.
                box = (column * 4, row * 4, column * 4 + 3, row * 4 + 3)
                target = checker if (row + column) % 2 == 0 else inverse
                ImageDraw.Draw(target).rectangle(box, fill=(0, 0, 0))
        entry = entries_of(similarity([png(checker), png(inverse)]))[0]
        # > Shape is 1 minus the correlation, which is -1 here, so 2. The color part is
        # > 0 after averaging. Comparing cells first would give 1 more, that is 3.
        self.assertEqual(entry["distance"], 2.0)

    def test_a_small_patch_gives_the_largest_local_value_and_its_place(self) -> None:
        patch = png(patched(self.reference))
        candidates = [self.half, self.jpeg, self.webp, patch]
        *close, patched_entry = entries_of(similarity([self.good, *candidates]))
        for entry in close:
            self.assertGreater(patched_entry["local"], entry["local"])
        left, top, right, bottom = patched_entry["place"]
        # > A field is 8 pixels, so the place need only overlap the patch.
        self.assertLess(left, 80)
        self.assertGreater(right, 56)
        self.assertLess(top, 56)
        self.assertGreater(bottom, 32)

    def test_an_unrelated_picture_is_farther_than_all_others(self) -> None:
        unrelated = png(unrelated_picture())
        entries = entries_of(similarity([self.good, self.half, self.jpeg, unrelated]))
        far, *close = reversed(entries)
        for entry in close:
            self.assertGreater(far["distance"], entry["distance"])
        self.assertGreater(far["distance"], 0.5)

    def test_a_mirrored_copy_is_found_only_with_the_option(self) -> None:
        mirrored = png(ImageOps.mirror(self.reference))
        plain = entries_of(similarity([self.good, mirrored]))[0]
        self.assertGreater(plain["distance"], 0.02)
        self.assertIs(plain["mirrored"], False)
        found = entries_of(similarity([self.good, mirrored], {"mirror": True}))[0]
        self.assertLess(found["distance"], 0.02)
        self.assertLess(found["local"], 0.1)
        self.assertIs(found["mirrored"], True)
        left, top, right, bottom = found["place"]
        self.assertTrue(0 <= left < right <= 128 and 0 <= top < bottom <= 128)

    def test_the_place_of_a_mirrored_match_is_in_the_reference(self) -> None:
        # > The square covers whole fields, far from where its mirror image would be.
        changed = self.reference.copy()
        ImageDraw.Draw(changed).rectangle((104, 104, 119, 119), fill=(0, 200, 0))
        mirrored = png(ImageOps.mirror(changed))
        entry = entries_of(similarity([self.good, mirrored], {"mirror": True}))[0]
        self.assertIs(entry["mirrored"], True)
        self.assertEqual(entry["place"], [104, 104, 112, 112])

    def test_a_symmetric_picture_is_not_called_mirrored(self) -> None:
        data = png(symmetric_picture())
        entry = entries_of(similarity([data, data], {"mirror": True}))[0]
        self.assertEqual(entry["distance"], 0)
        self.assertIs(entry["mirrored"], False)

    def test_an_exif_turned_jpeg_is_upright(self) -> None:
        # > A wide picture, so that the turned file differs in size from the upright.
        upright = self.reference.crop((0, 0, 128, 96))
        exif = Image.Exif()
        exif[0x0112] = 6
        stored = upright.transpose(Image.Transpose.ROTATE_90)
        turned = encoded(stored, "JPEG", quality=95, exif=exif.tobytes())
        entry = entries_of(similarity([png(upright), turned]))[0]
        self.assertLess(entry["distance"], 0.02)
        self.assertEqual(entry["size"], [128, 96])
        self.assertIs(entry["oriented"], True)

    def test_hidden_colors_under_full_transparency_do_not_count(self) -> None:
        first = png(hidden(self.reference, (255, 0, 255, 0)))
        second = png(hidden(self.reference, (0, 255, 0, 0)))
        one, other = entries_of(similarity([self.good, first, second]))
        self.assertEqual(one["distance"], other["distance"])
        self.assertEqual(one["local"], other["local"])
        self.assertEqual(one["place"], other["place"])

    def test_a_transparent_image_equals_the_same_picture_on_white(self) -> None:
        on_white = self.reference.copy()
        ImageDraw.Draw(on_white).rectangle((44, 24, 84, 80), fill=(255, 255, 255))
        see_through = png(hidden(self.reference, (9, 9, 9, 0)))
        transparent, white = entries_of(
            similarity([self.good, see_through, png(on_white)])
        )
        # > Pillow rounds the premultiplied average, so the two may differ by a level.
        self.assertAlmostEqual(transparent["distance"], white["distance"], delta=0.01)
        self.assertAlmostEqual(transparent["local"], white["local"], delta=0.01)

    def test_blank_images_of_one_color_have_distance_zero(self) -> None:
        blank = png(Image.new("RGB", (40, 30), (200, 30, 30)))
        entry = entries_of(similarity([blank, blank]))[0]
        self.assertEqual(entry["distance"], 0)
        self.assertEqual(entry["local"], 0)

    def test_a_blank_image_against_the_reference_is_at_least_one_away(self) -> None:
        blank = png(Image.new("RGB", (40, 30), (200, 30, 30)))
        entry = entries_of(similarity([self.good, blank]))[0]
        self.assertGreaterEqual(entry["distance"], 1)

    def test_a_faint_page_is_closer_to_its_versions_than_to_other_pages(self) -> None:
        # > The bars are so faint that saving again moves the contrast up or down a bit.
        for bar in ((60, 60, 62, 61), (50, 60, 70, 61), (40, 60, 90, 62)):
            for ink in (0, 120, 220):
                page = Image.new("RGB", (128, 128), (255, 255, 255))
                other = page.copy()
                blank = png(page)
                ImageDraw.Draw(page).rectangle(bar, fill=(ink, ink, ink))
                ImageDraw.Draw(other).rectangle((8, 8, 60, 9), fill=(ink, ink, ink))
                small = page.resize((96, 96), Image.Resampling.LANCZOS)
                versions = [encoded(page, "JPEG", quality=70), png(small)]
                images = [png(page), *versions, blank, png(other)]
                found = [entry["distance"] for entry in entries_of(similarity(images))]
                with self.subTest(bar=bar, ink=ink):
                    self.assertLess(max(found[:2]) * 2, min(found[2:]))

    def test_a_broken_file_keeps_its_place_in_the_list(self) -> None:
        entries = entries_of(
            similarity([self.good, self.good, b"not an image", self.half])
        )
        self.assertEqual(len(entries), 3)
        self.assertIn("distance", entries[0])
        self.assertIn("problem", entries[1])
        self.assertIs(entries[1]["broken"], True)
        self.assertIn("distance", entries[2])

    def test_most_pixels_of_one_returns_exactly_one_entry(self) -> None:
        entries = entries_of(
            similarity([self.good, self.good, self.half, self.jpeg], {"mostPixels": 1})
        )
        self.assertEqual(len(entries), 1)

    def test_a_broken_reference_is_a_problem_that_names_image_zero(self) -> None:
        answer = similarity([b"not an image", self.good])
        self.assertNotIn("result", answer)
        self.assertEqual(answer["image"], 0)
        self.assertIn("problem", answer)

    def test_one_by_one_and_thin_pictures_work(self) -> None:
        tiny = png(Image.new("RGB", (1, 1), (10, 200, 30)))
        thin_picture = Image.new("RGB", (3, 200), (10, 20, 30))
        thin_picture.paste((200, 100, 50), (0, 0, 1, 100))
        entries = entries_of(similarity([tiny, tiny, png(thin_picture)]))
        self.assertEqual([entry["size"] for entry in entries], [[1, 1], [3, 200]])
        for entry in entries:
            self.assertIn("distance", entry)

    def test_the_same_request_gives_the_same_bytes(self) -> None:
        stdin = build_request(
            [self.good, self.half, self.jpeg],
            {"mirror": True},
            operation="similarity",
        )
        self.assertEqual(start(stdin).stdout, start(stdin).stdout)

    def test_wrong_options_and_a_missing_candidate_are_refused(self) -> None:
        answer = similarity([self.good, self.good], {"mirror": "yes"})
        self.assertIn("mirror", answer["problem"])
        answer = similarity([self.good, self.good], {"threshold": 0})
        self.assertIn("unknown option", answer["problem"])
        answer = similarity([self.good, self.good], {"mostPixels": 0})
        self.assertIn("mostPixels", answer["problem"])
        sentence = (
            "The similarity operation takes a reference and at least one candidate."
        )
        for images in ([self.good], []):
            answer = similarity(images)
            self.assertEqual(answer["problem"], sentence)
            self.assertNotIn("image", answer)
