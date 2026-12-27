"""Behavior of the worker's inventory operation, through the worker process."""

import hashlib
import random
import unittest
import zlib
from io import BytesIO
from typing import Any

from PIL import Image, ImageOps, PngImagePlugin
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


def busy_picture() -> Image.Image:
    """Return a smooth 200 × 200 picture, which is enough for a PNG or a GIF test."""
    gray = Image.radial_gradient("L").resize((200, 200))
    half = gray.point([value // 2 for value in range(256)])
    return Image.merge("RGB", (gray, ImageOps.invert(gray), half))


def noisy_picture() -> Image.Image:
    """Return a seeded 200 × 200 noise picture, whose file is long enough to damage."""
    samples = random.Random(7).randbytes(200 * 200 * 3)
    return Image.frombytes("RGB", (200, 200), samples)


def zeroed_tail(data: bytes, share: float = 0.4) -> bytes:
    """Return the bytes with their last share replaced by zeros, at the same length."""
    kept = int(len(data) * (1 - share))
    return data[:kept] + bytes(len(data) - kept)


def load_with_pillow(data: bytes) -> None:
    """Load the bytes as Pillow does, so that a test shows the damage opens."""
    Image.open(BytesIO(data)).load()


def digest_of(image: Image.Image) -> str:
    """Return the digest that the pixels of an image in memory should have."""
    width, height = image.size
    text = f"{width}x{height}:".encode("ascii")
    return hashlib.sha256(text + image.convert("RGBA").tobytes()).hexdigest()


class InventoryTests(unittest.TestCase):
    def test_two_readable_images_report_their_facts(self) -> None:
        rgba = Image.new("RGBA", (5, 3), (1, 2, 3, 255))
        rgb = Image.new("RGB", (6, 4), (4, 5, 6))
        rgba_file, jpeg_file = png(rgba), encoded(rgb, "JPEG")
        entries = images_of(inventory([rgba_file, jpeg_file]))
        self.assertEqual(
            entries,
            [
                {
                    "format": "PNG",
                    "mode": "RGBA",
                    "frames": 1,
                    "oriented": False,
                    "size": [5, 3],
                    "pixels": digest_of(Image.open(BytesIO(rgba_file))),
                },
                {
                    "format": "JPEG",
                    "mode": "RGB",
                    "frames": 1,
                    "oriented": False,
                    "size": [6, 4],
                    "pixels": digest_of(Image.open(BytesIO(jpeg_file))),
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
        self.assertIsNone(entries[0]["pixels"])

    def test_png_with_a_wrong_checksum_is_broken_although_it_opens(self) -> None:
        data = bytearray(png(busy_picture()))
        last = data.rfind(b"IDAT")
        length = int.from_bytes(data[last - 4 : last], "big")
        data[last + 4 + length] ^= 0xFF
        damaged = bytes(data)
        load_with_pillow(damaged)
        entry = images_of(inventory([damaged]))[0]
        self.assertIs(entry["broken"], True)
        self.assertEqual(
            entry["problem"],
            "A checksum in the file is wrong or its end is missing, although it opens.",
        )

    def test_png_without_its_end_chunk_is_broken_although_it_opens(self) -> None:
        damaged = png(busy_picture())[:-12]
        load_with_pillow(damaged)
        entry = images_of(inventory([damaged]))[0]
        self.assertIs(entry["broken"], True)
        self.assertIn("its end is missing", entry["problem"])

    def test_jpeg_with_a_zeroed_tail_is_broken_although_it_opens(self) -> None:
        damaged = zeroed_tail(encoded(noisy_picture(), "JPEG"))
        load_with_pillow(damaged)
        entry = images_of(inventory([damaged]))[0]
        self.assertIs(entry["broken"], True)
        self.assertEqual(
            entry["problem"], "The end of the file is missing, although it opens."
        )

    def test_jpeg_with_bytes_after_its_end_marker_stays_readable(self) -> None:
        data = encoded(busy_picture(), "JPEG") + b"Extra words after the end.\n"
        entry = images_of(inventory([data]))[0]
        self.assertEqual(entry["format"], "JPEG")
        self.assertNotIn("problem", entry)
        self.assertIsInstance(entry["pixels"], str)

    def test_webp_with_a_zeroed_tail_is_broken_although_it_opens(self) -> None:
        damaged = zeroed_tail(encoded(noisy_picture(), "WEBP"))
        load_with_pillow(damaged)
        entry = images_of(inventory([damaged]))[0]
        self.assertIs(entry["broken"], True)
        self.assertRegex(
            entry["problem"],
            r"^The picture ends with [\d,]+ empty bytes, although it opens\.$",
        )

    def test_a_thumbnail_does_not_hide_the_missing_end_of_a_jpeg(self) -> None:
        thumbnail = encoded(Image.new("RGB", (8, 8)), "JPEG")
        for options in ({}, {"progressive": True}):
            whole = encoded(
                noisy_picture(), "JPEG", exif=b"Exif\0\0" + thumbnail, **options
            )
            entries = images_of(inventory([whole, zeroed_tail(whole, 0.2)]))
            self.assertGreater(whole.count(b"\xff\xd9"), 1)
            self.assertNotIn("problem", entries[0])
            self.assertIs(entries[1]["broken"], True)

    def test_sound_files_with_unusual_ends_stay_readable(self) -> None:
        noise = noisy_picture()
        exif = Image.Exif()
        # < Windows pads the metadata of a photo with zeros under this tag.
        exif[0xEA1C] = bytes(4000)
        padded = encoded(noise, "WEBP", exif=exif.tobytes())
        self.assertTrue(padded.endswith(bytes(1024)))
        files = {
            # > The video of a motion photo holds the start marker of picture data.
            "motion photo": encoded(noise, "JPEG") + b"video \xff\xda more video",
            "two pictures": encoded(noise, "MPO", save_all=True, append_images=[noise]),
            "padded metadata": padded,
            "lossless": encoded(noise, "WEBP", lossless=True),
            "animated PNG": encoded(
                noise, "PNG", save_all=True, append_images=[busy_picture()]
            ),
        }
        for name, entry in zip(
            files, images_of(inventory(list(files.values()))), strict=True
        ):
            with self.subTest(name):
                self.assertNotIn("problem", entry)

    def test_a_whole_webp_whose_flat_area_ends_with_zeros_stays_readable(self) -> None:
        flat = Image.new("RGB", (4000, 3000), (120, 130, 140))
        half = Image.new("RGB", (900, 600), (120, 130, 140))
        grain = noisy_picture().convert("L").resize((900, 300)).convert("RGB")
        half.paste(grain, (0, 0))
        files = [
            encoded(flat, "WEBP", quality=80),
            encoded(half, "WEBP", lossless=True, method=0),
        ]
        for data in files:
            self.assertGreater(len(data) - len(data.rstrip(b"\0")), 1024)
        for entry in images_of(inventory(files)):
            self.assertNotIn("problem", entry)

    def test_a_lossless_webp_with_a_zeroed_tail_is_broken(self) -> None:
        # > In pure noise, a decoder reads all zeros as picture, unlike in a photo.
        photo = Image.blend(busy_picture(), noisy_picture(), 0.3)
        damaged = zeroed_tail(encoded(photo, "WEBP", lossless=True))
        load_with_pillow(damaged)
        self.assertIs(images_of(inventory([damaged]))[0]["broken"], True)

    def test_a_whole_picture_with_odd_metadata_is_not_called_broken(self) -> None:
        data = png(busy_picture())
        junk = b"eXIf" + b"junkjunkjunk"
        chunk = (12).to_bytes(4, "big") + junk + zlib.crc32(junk).to_bytes(4, "big")
        odd = data[:33] + chunk + data[33:]
        load_with_pillow(odd)
        entries = images_of(inventory([odd, odd[:-12], odd[: len(odd) // 2]]))
        self.assertEqual([entry["broken"] for entry in entries], [False, True, True])
        self.assertIn("metadata", entries[0]["problem"])

    def test_black_bmp_stays_readable(self) -> None:
        data = encoded(Image.new("RGB", (64, 64), (0, 0, 0)), "BMP")
        entry = images_of(inventory([data]))[0]
        self.assertEqual(entry["format"], "BMP")
        self.assertNotIn("problem", entry)
        self.assertIsInstance(entry["pixels"], str)

    def test_one_picture_has_one_digest_in_gray_rgb_rgba_and_any_metadata(self) -> None:
        gray = Image.radial_gradient("L").resize((6, 4))
        info = PngImagePlugin.PngInfo()
        info.add_text("Comment", "Metadata that does not change the pixels.")
        files = [
            png(gray),
            encoded(gray.convert("RGB"), "PNG", pnginfo=info, compress_level=0),
            png(gray.convert("RGBA")),
        ]
        entries = images_of(inventory(files))
        self.assertEqual([entry["pixels"] for entry in entries], [digest_of(gray)] * 3)

    def test_the_digest_is_the_sha256_of_the_rgba_rows_with_the_size_in_front(
        self,
    ) -> None:
        tall = Image.radial_gradient("L").resize((3, 600))
        entry = images_of(inventory([png(tall)]))[0]
        expected = hashlib.sha256(b"3x600:" + tall.convert("RGBA").tobytes())
        self.assertEqual(entry["pixels"], expected.hexdigest())

    def test_one_changed_pixel_changes_the_digest(self) -> None:
        gray = Image.radial_gradient("L").resize((6, 4))
        changed = gray.copy()
        changed.paste(ImageOps.invert(gray.crop((0, 0, 1, 1))), (0, 0))
        entries = images_of(inventory([png(gray), png(changed)]))
        self.assertNotEqual(entries[0]["pixels"], entries[1]["pixels"])

    def test_the_same_pixel_bytes_in_another_size_have_another_digest(self) -> None:
        wide = Image.new("RGB", (2, 8), (9, 9, 9))
        square = Image.new("RGB", (4, 4), (9, 9, 9))
        entries = images_of(inventory([png(wide), png(square)]))
        self.assertNotEqual(entries[0]["pixels"], entries[1]["pixels"])

    def test_a_turned_image_has_the_digest_of_its_upright_version(self) -> None:
        stored = Image.radial_gradient("L").resize((2, 4)).convert("RGB")
        exif = Image.Exif()
        exif[0x0112] = 6
        turned_file = encoded(stored, "PNG", exif=exif.tobytes())
        upright = ImageOps.exif_transpose(Image.open(BytesIO(turned_file)))
        entry = images_of(inventory([turned_file]))[0]
        self.assertIs(entry["oriented"], True)
        self.assertEqual(entry["size"], list(upright.size))
        self.assertEqual(entry["pixels"], digest_of(upright))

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
