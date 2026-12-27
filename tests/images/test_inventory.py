"""Behavior of the worker's inventory operation, through the worker process."""

import unittest
from io import BytesIO
from typing import Any

from PIL import Image
from test_worker import ask, build_request, png


def inventory(images: list[bytes], options: dict[str, Any] | None = None) -> Any:
    """Ask the worker to inventory the images and return its answer."""
    request = {} if options is None else options
    return ask(build_request(images, request, operation="inventory"))


def images_of(answer: dict[str, Any]) -> list[dict[str, Any]]:
    """Return the entries of a readable answer."""
    assert "result" in answer, answer
    entries: list[dict[str, Any]] = answer["result"]["images"]
    return entries


def encoded(image: Image.Image, format_name: str, **options: object) -> bytes:
    """Save an image in a format as bytes."""
    buffer = BytesIO()
    image.save(buffer, format_name, **options)
    return buffer.getvalue()


def oriented_jpeg(orientation: int) -> bytes:
    """Return a 4 × 2 JPEG whose EXIF orientation turns it."""
    exif = Image.Exif()
    exif[0x0112] = orientation
    return encoded(Image.new("RGB", (4, 2), (9, 99, 199)), "JPEG", exif=exif.tobytes())


class InventoryTests(unittest.TestCase):
    def test_two_readable_images_report_their_facts(self) -> None:
        rgba = Image.new("RGBA", (5, 3), (1, 2, 3, 255))
        rgb = Image.new("RGB", (6, 4), (4, 5, 6))
        entries = images_of(inventory([png(rgba), encoded(rgb, "JPEG")]))
        self.assertEqual(
            entries,
            [
                {
                    "format": "PNG",
                    "mode": "RGBA",
                    "frames": 1,
                    "oriented": False,
                    "size": [5, 3],
                },
                {
                    "format": "JPEG",
                    "mode": "RGB",
                    "frames": 1,
                    "oriented": False,
                    "size": [6, 4],
                },
            ],
        )

    def test_exif_orientation_gives_the_upright_size(self) -> None:
        entries = images_of(inventory([oriented_jpeg(6)]))
        self.assertEqual(entries[0]["format"], "JPEG")
        self.assertTrue(entries[0]["oriented"])
        self.assertEqual(entries[0]["size"], [2, 4])

    def test_animated_gif_reports_its_frames(self) -> None:
        frames = [Image.new("RGB", (4, 4), (color, 0, 0)) for color in (0, 90, 180)]
        buffer = BytesIO()
        frames[0].save(
            buffer, "GIF", save_all=True, append_images=frames[1:], duration=10
        )
        entries = images_of(inventory([buffer.getvalue()]))
        self.assertEqual(entries[0]["format"], "GIF")
        self.assertEqual(entries[0]["frames"], 3)
        self.assertEqual(entries[0]["size"], [4, 4])

    def test_cut_png_is_broken(self) -> None:
        data = png(Image.new("RGB", (40, 40), (7, 7, 7)))
        entries = images_of(inventory([data[: len(data) // 2]]))
        self.assertIs(entries[0]["broken"], True)
        self.assertIn("problem", entries[0])

    def test_cut_jpeg_is_broken(self) -> None:
        data = encoded(Image.new("RGB", (40, 40), (7, 7, 7)), "JPEG")
        entries = images_of(inventory([data[: len(data) // 2]]))
        self.assertIs(entries[0]["broken"], True)

    def test_text_bytes_are_broken(self) -> None:
        entries = images_of(inventory([b"This is plainly not an image.\n"]))
        self.assertIs(entries[0]["broken"], True)

    def test_sixteen_bit_png_is_refused_but_not_broken(self) -> None:
        data = encoded(Image.new("I;16", (3, 3), 1000), "PNG")
        entries = images_of(inventory([data]))
        self.assertIs(entries[0]["broken"], False)
        self.assertIn("problem", entries[0])

    def test_unlisted_formats_are_refused_but_not_broken(self) -> None:
        ico = encoded(Image.new("RGB", (4, 4), (1, 1, 1)), "ICO")
        ppm = encoded(Image.new("RGB", (4, 4), (1, 1, 1)), "PPM")
        entries = images_of(inventory([ico, ppm]))
        self.assertEqual([entry["broken"] for entry in entries], [False, False])

    def test_a_broken_image_between_two_good_ones_does_not_stop_the_call(self) -> None:
        good = png(Image.new("RGB", (2, 2), (5, 5, 5)))
        entries = images_of(inventory([good, b"broken", good]))
        self.assertEqual(len(entries), 3)
        self.assertEqual(entries[0]["size"], [2, 2])
        self.assertIs(entries[1]["broken"], True)
        self.assertEqual(entries[2]["size"], [2, 2])

    def test_the_budget_stops_before_the_next_image(self) -> None:
        data = png(Image.new("RGB", (4, 3), (5, 5, 5)))
        entries = images_of(inventory([data, data, data], {"mostPixels": 12}))
        self.assertEqual(len(entries), 1)
        entries = images_of(inventory([data, data, data], {"mostPixels": 13}))
        self.assertEqual(len(entries), 2)

    def test_the_first_image_is_always_examined(self) -> None:
        data = png(Image.new("RGB", (4, 3), (5, 5, 5)))
        entries = images_of(inventory([data, data], {"mostPixels": 1}))
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["size"], [4, 3])

    def test_no_images_is_a_problem(self) -> None:
        answer = inventory([])
        self.assertIn("problem", answer)

    def test_an_unknown_option_is_a_problem(self) -> None:
        answer = inventory([png(Image.new("RGB", (2, 2)))], {"bogus": 1})
        self.assertIn("problem", answer)
        self.assertIn("bogus", answer["problem"])

    def test_a_wrong_most_pixels_is_a_problem(self) -> None:
        data = png(Image.new("RGB", (2, 2)))
        for value in (0, -4, "3", True, 2.5):
            with self.subTest(value=value):
                answer = inventory([data], {"mostPixels": value})
                self.assertIn("problem", answer)
                self.assertIn("mostPixels", answer["problem"])


if __name__ == "__main__":
    unittest.main()
