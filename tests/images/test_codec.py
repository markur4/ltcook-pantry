"""Behavior of the decoder that turns untrusted bytes into 8-bit images."""

import struct
import unittest
import zlib
from io import BytesIO

from PIL import Image, TiffImagePlugin

from pantry_images._codec import _to_allowed_mode, decode, to_common_mode

_BUDGET = 1_000_000


def encode(image: Image.Image, image_format: str, **options: object) -> bytes:
    """Save an image into bytes in one format."""
    buffer = BytesIO()
    image.save(buffer, image_format, **options)
    return buffer.getvalue()


def gradient(mode: str = "RGB", size: tuple[int, int] = (8, 6)) -> Image.Image:
    """Return an image whose pixels differ, so that a wrong decode shows."""
    image = Image.new(mode, size)
    width, height = size
    bands = len(image.getbands())
    for x in range(width):
        for y in range(height):
            value = (x * 30 + y * 7) % 256
            pixel = tuple((value + 50 * band) % 256 for band in range(bands))
            image.putpixel((x, y), value if bands == 1 else pixel)
    return image


def png_16_bit(color_type: int, channels: int) -> bytes:
    """Write a 3 × 2 PNG with 16 bits per sample, which Pillow cannot save in color."""

    def chunk(kind: bytes, body: bytes) -> bytes:
        checksum = zlib.crc32(kind + body)
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", checksum)

    width, height = 3, 2
    header = struct.pack(">IIBBBBB", width, height, 16, color_type, 0, 0, 0)
    # > Each row starts with filter 0, and the samples differ in their low byte only.
    row = b"\x00" + bytes(index % 2 for index in range(width * channels * 2))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(row * height))
        + chunk(b"IEND", b"")
    )


class FormatTests(unittest.TestCase):
    def test_each_listed_format_round_trips(self) -> None:
        source = gradient("RGB")
        cases = (
            ("PNG", {}, True),
            ("BMP", {}, True),
            ("TIFF", {}, True),
            ("WEBP", {"lossless": True}, True),
            ("JPEG", {"quality": 95}, False),
        )
        for name, options, exact in cases:
            with self.subTest(format=name):
                result = decode(encode(source, name, **options), max_pixels=_BUDGET)

                self.assertEqual(result.format, name)
                self.assertEqual(result.mode, "RGB")
                self.assertEqual(result.image.mode, "RGB")
                self.assertEqual(result.image.size, source.size)
                self.assertEqual(result.frames, 1)
                self.assertFalse(result.oriented)
                if exact:
                    self.assertEqual(result.image.tobytes(), source.tobytes())

    def test_gif_round_trips_through_its_palette(self) -> None:
        source = Image.new("RGB", (4, 3), (255, 0, 0))
        result = decode(encode(source, "GIF"), max_pixels=_BUDGET)

        self.assertEqual(result.format, "GIF")
        self.assertEqual(result.mode, "P")
        self.assertEqual(result.image.mode, "RGB")
        self.assertEqual(result.image.getpixel((0, 0)), (255, 0, 0))

    def test_refuse_a_format_that_is_not_listed_and_name_it(self) -> None:
        cases = (
            ("ICO", Image.new("RGBA", (16, 16))),
            ("PPM", Image.new("RGB", (4, 4))),
        )
        for name, image in cases:
            with (
                self.subTest(format=name),
                self.assertRaisesRegex(ValueError, f"The format {name} is not"),
            ):
                decode(encode(image, name), max_pixels=_BUDGET)

    def test_refuse_bytes_that_are_no_image(self) -> None:
        for data in (b"", b"not an image", b"\x89PNG\r\n\x1a\n"):
            with (
                self.subTest(data=data),
                self.assertRaisesRegex(ValueError, "not a readable image"),
            ):
                decode(data, max_pixels=_BUDGET)

    def test_refuse_a_truncated_file(self) -> None:
        for name in ("PNG", "JPEG", "BMP", "TIFF"):
            with self.subTest(format=name):
                data = encode(gradient("RGB", (64, 64)), name)
                with self.assertRaisesRegex(ValueError, "not a readable image"):
                    decode(data[: len(data) * 2 // 3], max_pixels=_BUDGET)

    def test_refuse_a_corrupt_body_behind_a_valid_header(self) -> None:
        data = bytearray(encode(gradient("RGB", (64, 64)), "PNG"))
        data[60:100] = bytes(40)
        with self.assertRaisesRegex(ValueError, "not a readable image"):
            decode(bytes(data), max_pixels=_BUDGET)


class BudgetTests(unittest.TestCase):
    def setUp(self) -> None:
        self.data = encode(Image.new("RGB", (10, 10)), "PNG")

    def test_accept_exactly_the_budget(self) -> None:
        self.assertEqual(decode(self.data, max_pixels=100).image.size, (10, 10))

    def test_refuse_above_the_budget_by_warning_or_error(self) -> None:
        # > Pillow warns above the budget and raises above twice the budget.
        for max_pixels in (99, 60, 49, 10):
            with (
                self.subTest(max_pixels=max_pixels),
                self.assertRaisesRegex(ValueError, "more than .* pixels"),
            ):
                decode(self.data, max_pixels=max_pixels)

    def test_refuse_before_decoding_any_pixel(self) -> None:
        # < The data is cut short, yet the answer names the budget, not the damage.
        data = encode(gradient("RGB", (64, 64)), "PNG")
        with self.assertRaisesRegex(ValueError, "more than 100 pixels"):
            decode(data[: len(data) // 2], max_pixels=100)

    def test_restore_the_pillow_settings(self) -> None:
        limit = Image.MAX_IMAGE_PIXELS
        for max_pixels in (100, 10):
            try:
                decode(self.data, max_pixels=max_pixels)
            except ValueError:
                pass
            self.assertEqual(Image.MAX_IMAGE_PIXELS, limit)
        # > A later warning must stay a warning for code outside the decoder.
        with self.assertWarns(Image.DecompressionBombWarning):
            Image.MAX_IMAGE_PIXELS = 99
            try:
                Image.open(BytesIO(self.data))
            finally:
                Image.MAX_IMAGE_PIXELS = limit


class OrientationTests(unittest.TestCase):
    def source(self) -> Image.Image:
        image = Image.new("RGB", (16, 8), (0, 0, 255))
        image.paste((255, 0, 0), (0, 0, 8, 8))
        return image

    def with_orientation(self, image_format: str, orientation: int) -> bytes:
        if image_format == "TIFF":
            # > A TIFF file keeps the tag in its own directory, not in an EXIF block.
            directory = TiffImagePlugin.ImageFileDirectory_v2()
            directory[0x0112] = orientation
            return encode(self.source(), "TIFF", tiffinfo=directory)
        exif = Image.Exif()
        exif[0x0112] = orientation
        options = {"lossless": True} if image_format == "WEBP" else {}
        return encode(self.source(), image_format, exif=exif, **options)

    def test_turn_the_image_upright(self) -> None:
        for name in ("PNG", "JPEG", "WEBP", "TIFF"):
            with self.subTest(format=name):
                result = decode(self.with_orientation(name, 6), max_pixels=_BUDGET)

                self.assertTrue(result.oriented)
                self.assertEqual(result.image.size, (8, 16))
                # > Orientation 6 turns the image a quarter clockwise: red on top.
                top, bottom = (
                    result.image.getpixel((4, 2)),
                    result.image.getpixel((4, 13)),
                )
                assert isinstance(top, tuple) and isinstance(bottom, tuple)
                self.assertGreater(top[0], top[2] + 100)
                self.assertGreater(bottom[2], bottom[0] + 100)

    def test_mirrored_orientations_count_as_oriented(self) -> None:
        for orientation in range(2, 9):
            with self.subTest(orientation=orientation):
                result = decode(
                    self.with_orientation("PNG", orientation), max_pixels=_BUDGET
                )
                self.assertTrue(result.oriented)

    def test_orientation_one_and_no_tag_stay_unchanged(self) -> None:
        for data in (self.with_orientation("PNG", 1), encode(self.source(), "PNG")):
            result = decode(data, max_pixels=_BUDGET)
            self.assertFalse(result.oriented)
            self.assertEqual(result.image.size, (16, 8))
            self.assertEqual(result.image.getpixel((0, 0)), (255, 0, 0))


class ModeTests(unittest.TestCase):
    def test_modes_that_a_file_can_hold(self) -> None:
        transparent = Image.new("P", (3, 3))
        transparent.putpalette([0, 0, 0, 255, 255, 255])
        opaque = transparent.copy()
        cases = (
            ("1", encode(Image.new("1", (3, 3), 1), "PNG"), "L"),
            ("L", encode(Image.new("L", (3, 3)), "PNG"), "L"),
            ("RGB", encode(Image.new("RGB", (3, 3)), "PNG"), "RGB"),
            ("RGBA", encode(Image.new("RGBA", (3, 3)), "PNG"), "RGBA"),
            ("LA", encode(Image.new("LA", (3, 3)), "PNG"), "RGBA"),
            ("P", encode(opaque, "PNG"), "RGB"),
            ("P", encode(transparent, "PNG", transparency=0), "RGBA"),
            ("CMYK", encode(Image.new("CMYK", (3, 3)), "JPEG"), "RGB"),
            ("CMYK", encode(Image.new("CMYK", (3, 3)), "TIFF"), "RGB"),
        )
        for mode, data, expected in cases:
            with self.subTest(mode=mode, expected=expected):
                result = decode(data, max_pixels=_BUDGET)

                self.assertEqual(result.mode, mode)
                self.assertEqual(result.image.mode, expected)
                self.assertEqual(result.image.size, (3, 3))

    def test_a_one_bit_image_keeps_its_white(self) -> None:
        source = Image.new("1", (2, 1))
        source.putpixel((1, 0), 1)
        result = decode(encode(source, "PNG"), max_pixels=_BUDGET)
        self.assertEqual(list(result.image.tobytes()), [0, 255])

    def test_a_palette_with_transparency_keeps_its_alpha(self) -> None:
        image = Image.new("P", (2, 1))
        image.putpalette([10, 20, 30, 40, 50, 60])
        image.putpixel((1, 0), 1)
        result = decode(encode(image, "PNG", transparency=0), max_pixels=_BUDGET)

        self.assertEqual(result.image.getpixel((0, 0)), (10, 20, 30, 0))
        self.assertEqual(result.image.getpixel((1, 0)), (40, 50, 60, 255))

    def test_modes_that_are_converted_in_memory(self) -> None:
        for mode, expected in (("PA", "RGBA"), ("YCbCr", "RGB")):
            with self.subTest(mode=mode):
                converted = _to_allowed_mode(Image.new(mode, (2, 2)))
                self.assertEqual(converted.mode, expected)
        for mode in ("L", "RGB", "RGBA"):
            with self.subTest(mode=mode):
                image = Image.new(mode, (2, 2))
                self.assertEqual(_to_allowed_mode(image).mode, mode)

    def test_refuse_16_bit_and_floating_point_images(self) -> None:
        cases = (
            ("I;16", encode(Image.new("I;16", (3, 3)), "PNG")),
            ("I", encode(Image.new("I", (3, 3)), "TIFF")),
            ("F", encode(Image.new("F", (3, 3)), "TIFF")),
        )
        for mode, data in cases:
            with (
                self.subTest(mode=mode),
                self.assertRaisesRegex(ValueError, "16-bit and floating-point"),
            ):
                decode(data, max_pixels=_BUDGET)

    def test_refuse_16_bit_color_that_pillow_would_reduce_to_8_bits(self) -> None:
        # > Pillow opens these as RGB or RGBA, and a change in a low byte would vanish.
        for name, color_type, channels in (("RGB", 2, 3), ("LA", 4, 2), ("RGBA", 6, 4)):
            with (
                self.subTest(color=name),
                self.assertRaisesRegex(ValueError, "16-bit and floating-point"),
            ):
                decode(png_16_bit(color_type, channels), max_pixels=_BUDGET)

    def test_refuse_any_other_mode_and_name_it(self) -> None:
        for mode in ("HSV", "LAB", "RGBX"):
            with self.subTest(mode=mode):
                with self.assertRaises(ValueError) as caught:
                    _to_allowed_mode(Image.new(mode, (2, 2)))
                self.assertIn(mode, str(caught.exception))


class AnimationTests(unittest.TestCase):
    def test_use_the_first_frame_and_count_the_frames(self) -> None:
        colors = [(255, 0, 0), (0, 255, 0), (0, 0, 255)]
        frames = [Image.new("RGB", (4, 4), color) for color in colors]
        data = encode(frames[0], "GIF", save_all=True, append_images=frames[1:])

        result = decode(data, max_pixels=_BUDGET)

        self.assertEqual(result.frames, 3)
        self.assertEqual(result.format, "GIF")
        self.assertEqual(result.image.getpixel((0, 0)), (255, 0, 0))

    def test_count_the_frames_of_an_animated_png(self) -> None:
        frames = [Image.new("RGB", (4, 4), (index * 40, 0, 0)) for index in range(2)]
        data = encode(frames[0], "PNG", save_all=True, append_images=frames[1:])

        result = decode(data, max_pixels=_BUDGET)

        self.assertEqual(result.frames, 2)
        self.assertEqual(result.image.getpixel((0, 0)), (0, 0, 0))


class CommonModeTests(unittest.TestCase):
    def test_equal_modes_stay_as_they_are(self) -> None:
        first, second = Image.new("RGB", (2, 2)), Image.new("RGB", (2, 2))
        self.assertEqual(to_common_mode(first, second), (first, second))

    def test_mixed_modes_meet_in_the_richest_one(self) -> None:
        cases = (
            ("L", "RGB", "RGB"),
            ("RGB", "L", "RGB"),
            ("RGB", "RGBA", "RGBA"),
            ("RGBA", "L", "RGBA"),
            ("L", "RGBA", "RGBA"),
        )
        for first_mode, second_mode, expected in cases:
            with self.subTest(first=first_mode, second=second_mode):
                first = Image.new(first_mode, (2, 2))
                second = Image.new(second_mode, (2, 2))

                one, two = to_common_mode(first, second)

                self.assertEqual((one.mode, two.mode), (expected, expected))
                self.assertEqual((first.mode, second.mode), (first_mode, second_mode))

    def test_conversion_keeps_the_samples(self) -> None:
        gray = Image.new("L", (1, 1), 7)
        color = Image.new("RGBA", (1, 1), (1, 2, 3, 4))

        converted_gray, converted_color = to_common_mode(gray, color)

        self.assertEqual(converted_gray.getpixel((0, 0)), (7, 7, 7, 255))
        self.assertEqual(converted_color.getpixel((0, 0)), (1, 2, 3, 4))

    def test_modes_without_color_meet_in_l(self) -> None:
        one, two = to_common_mode(Image.new("1", (2, 2)), Image.new("L", (2, 2)))
        self.assertEqual((one.mode, two.mode), ("L", "L"))


if __name__ == "__main__":
    unittest.main()
