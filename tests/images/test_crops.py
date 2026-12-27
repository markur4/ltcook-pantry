"""Behavior of the worker's crops operation, through the worker process."""

import random
import unittest
from io import BytesIO
from typing import Any

from PIL import Image, ImageCms, ImageOps, PngImagePlugin
from test_worker import ask, ask_images, build_request, png

_BROKEN = "The file is not a readable image."
_EMPTY = "The option crops must be a list of 1 to 200 crops."


def crop_request(images: list[bytes], crops: object, **options: object) -> bytes:
    """Frame a crops request with the given crops and options."""
    return build_request(images, {"crops": crops, **options}, operation="crops")


def encoded(image: Image.Image, format_name: str, **options: object) -> bytes:
    """Save an image in a format as bytes."""
    buffer = BytesIO()
    image.save(buffer, format_name, **options)
    return buffer.getvalue()


def pattern() -> Image.Image:
    """Return a 12 × 8 RGBA image in which every pixel has its own color and alpha.

    Alpha 0 pixels keep a nonzero color, so that a lost color shows as well.
    """
    image = Image.new("RGBA", (12, 8))
    for y in range(8):
        for x in range(12):
            image.putpixel(
                (x, y),
                (1 + x * 20, 1 + y * 30, 7 + x * 8 + y * 3, ((x + y) % 4) * 85),
            )
    return image


def ramp() -> Image.Image:
    """Return a 6 × 5 RGB gradient, which differs from the pattern."""
    image = Image.new("RGB", (6, 5))
    for y in range(5):
        for x in range(6):
            image.putpixel((x, y), (x * 40, y * 50, 9))
    return image


def noise(width: int, height: int) -> Image.Image:
    """Return a seeded noise picture, whose PNG file cannot be made small."""
    samples = random.Random(7).randbytes(width * height * 3)
    return Image.frombytes("RGB", (width, height), samples)


def oriented_jpeg(orientation: int) -> bytes:
    """Return a 6 × 4 JPEG whose EXIF orientation turns or mirrors it."""
    exif = Image.Exif()
    exif[0x0112] = orientation
    return encoded(ramp().resize((6, 4)), "JPEG", exif=exif.tobytes(), quality=100)


def cut(
    images: list[bytes], crops: object, **options: object
) -> tuple[Any, list[bytes]]:
    """Ask the worker for the crops and return the answer and its PNG files."""
    return ask_images(crop_request(images, crops, **options))


class CropTests(unittest.TestCase):
    def test_the_issue_case_keeps_every_pixel_with_its_alpha(self) -> None:
        source = pattern()
        answer, images = cut(
            [png(source)],
            [{"image": 0, "box": [0, 0, 4, 3]}, {"image": 0, "box": [7, 2, 12, 8]}],
        )
        self.assertEqual(answer["result"]["problems"], [])
        first = Image.open(BytesIO(images[0]))
        second = Image.open(BytesIO(images[1]))
        self.assertEqual((first.mode, first.size), ("RGBA", (4, 3)))
        self.assertEqual((second.mode, second.size), ("RGBA", (5, 6)))
        self.assertEqual(first.tobytes(), source.crop((0, 0, 4, 3)).tobytes())
        self.assertEqual(second.tobytes(), source.crop((7, 2, 12, 8)).tobytes())

    def test_crops_of_two_images_come_in_the_order_of_the_request(self) -> None:
        first, second = pattern(), ramp()
        crops = [
            {"image": 1, "box": [0, 0, 2, 2]},
            {"image": 0, "box": [1, 1, 3, 3]},
            {"image": 1, "box": [2, 1, 6, 5]},
        ]
        answer, images = cut([png(first), png(second)], crops)
        self.assertEqual(answer["result"]["problems"], [])
        expected = [
            second.crop((0, 0, 2, 2)),
            first.crop((1, 1, 3, 3)),
            second.crop((2, 1, 6, 5)),
        ]
        self.assertEqual(len(images), 3)
        for data, want in zip(images, expected, strict=True):
            self.assertEqual(Image.open(BytesIO(data)).tobytes(), want.tobytes())

    def test_turned_jpegs_are_cut_from_their_upright_pixels(self) -> None:
        for orientation in (6, 5):
            with self.subTest(orientation=orientation):
                data = oriented_jpeg(orientation)
                upright = ImageOps.exif_transpose(Image.open(BytesIO(data)))
                answer, images = cut([data], [{"image": 0, "box": [0, 0, 3, 5]}])
                source = answer["result"]["sources"][0]
                self.assertTrue(source["oriented"])
                self.assertEqual(source["size"], list(upright.size))
                self.assertEqual(
                    Image.open(BytesIO(images[0])).tobytes(),
                    upright.crop((0, 0, 3, 5)).tobytes(),
                )

    def test_the_png_files_hold_no_metadata(self) -> None:
        exif = Image.Exif()
        exif[0x010F] = "Invented camera"
        exif.get_ifd(0x8825).update({1: "N", 2: (48.0, 8.0, 0.0)})
        jpeg = encoded(
            ramp(),
            "JPEG",
            comment=b"private note",
            exif=exif.tobytes(),
            icc_profile=b"invented profile bytes",
        )
        text = PngImagePlugin.PngInfo()
        text.add_text("Comment", "private note")
        text_png = png(pattern(), pnginfo=text)
        answer, images = cut(
            [jpeg, text_png],
            [{"image": 0, "box": [0, 0, 3, 3]}, {"image": 1, "box": [0, 0, 3, 3]}],
        )
        self.assertEqual(answer["result"]["problems"], [])
        for data in images:
            self.assertEqual(Image.open(BytesIO(data)).info, {})

    def test_the_same_request_gives_identical_bytes(self) -> None:
        request = crop_request(
            [png(pattern()), png(ramp())],
            [{"image": 0, "box": [0, 0, 5, 5]}, {"image": 1, "box": [1, 1, 4, 4]}],
        )
        first_answer, first_images = ask_images(request)
        second_answer, second_images = ask_images(request)
        self.assertEqual(first_answer, second_answer)
        self.assertEqual(first_images, second_images)

    def test_modes_of_the_crops(self) -> None:
        palette = Image.new("P", (4, 4), 0)
        palette.putpalette([0, 0, 0, 255, 0, 0])
        bilevel = Image.new("1", (4, 4), 1)
        gray = Image.new("L", (4, 4), 90)
        images = [
            png(palette, transparency=0),
            png(bilevel),
            png(gray),
        ]
        crops = [{"image": index, "box": [0, 0, 2, 2]} for index in range(3)]
        _, outputs = cut(images, crops)
        modes = [Image.open(BytesIO(data)).mode for data in outputs]
        self.assertEqual(modes, ["RGBA", "L", "L"])

    def test_every_problem_is_reported_at_once_and_no_image_is_returned(self) -> None:
        answer = ask(
            crop_request(
                [b"not an image at all", png(pattern())],
                [
                    {"image": 0, "box": [0, 0, 2, 2]},
                    {"image": 1, "box": [0, 0, 13, 2]},
                    {"image": 1, "box": [3, 3, 3, 5]},
                    {"image": 1, "box": [0, 0, 12, 8]},
                ],
            )
        )
        result = answer["result"]
        self.assertEqual(
            result["problems"],
            [
                {"image": 0, "problem": _BROKEN},
                {"crop": 1, "problem": "outside"},
                {"crop": 2, "problem": "empty"},
            ],
        )
        self.assertIsNone(result["sources"][0])
        self.assertEqual(
            result["sources"][1],
            {
                "format": "PNG",
                "mode": "RGBA",
                "frames": 1,
                "oriented": False,
                "size": [12, 8],
                "profile": False,
            },
        )

    def test_a_box_on_the_edge_is_fine_and_one_pixel_more_is_not(self) -> None:
        source = png(pattern())
        answer, _ = cut([source], [{"image": 0, "box": [0, 0, 12, 8]}])
        self.assertEqual(answer["result"]["problems"], [])
        answer = ask(crop_request([source], [{"image": 0, "box": [0, 0, 12, 9]}]))
        self.assertEqual(
            answer["result"]["problems"], [{"crop": 0, "problem": "outside"}]
        )

    def test_preview_returns_no_image_and_the_same_sources(self) -> None:
        source = png(pattern())
        crops = [{"image": 0, "box": [0, 0, 4, 3]}]
        _, images = cut([source], crops)
        preview = ask(crop_request([source], crops, preview=True))
        self.assertEqual(preview["result"]["problems"], [])
        normal, _ = cut([source], crops)
        self.assertEqual(preview["result"]["sources"], normal["result"]["sources"])
        self.assertEqual(len(images), 1)

    def test_a_too_small_most_bytes_refuses_with_the_sentence(self) -> None:
        answer = ask(
            crop_request(
                [png(noise(200, 200))],
                [{"image": 0, "box": [0, 0, 200, 200]}],
                mostBytes=1000,
            )
        )
        self.assertEqual(
            answer["problem"],
            "The crops need more than 1 MiB as PNG files."
            " Export fewer or smaller crops in one call.",
        )

    def test_malformed_requests_are_refused_with_their_option_named(self) -> None:
        source = png(pattern())
        cases: list[tuple[bytes, str]] = [
            (crop_request([source], []), _EMPTY),
            (
                crop_request([source], [{"image": 0, "box": [0, 0, 1, 1]}] * 201),
                _EMPTY,
            ),
            (
                crop_request([source], [{"image": 0, "box": [0, 0, 1, 1], "x": 1}]),
                "The option crops[0] has an unknown key: x.",
            ),
            (
                crop_request([source], [{"image": 1, "box": [0, 0, 1, 1]}]),
                "The option crops[0].image must be the index of one of the 1 images.",
            ),
            (
                crop_request([source], [{"image": True, "box": [0, 0, 1, 1]}]),
                "The option crops[0].image must be the index of one of the 1 images.",
            ),
            (
                crop_request([source], [{"image": 0, "box": None}]),
                "The option crops[0].box must be a list of four integers.",
            ),
            (
                crop_request(
                    [source, source],
                    [{"image": 0, "box": [0, 0, 1, 1]}] * 3
                    + [{"image": 2, "box": [0, 0, 1, 1]}],
                ),
                "The option crops[3].image must be the index of one of the 2 images.",
            ),
            (
                build_request(
                    [],
                    {"crops": [{"image": 0, "box": [0, 0, 1, 1]}]},
                    operation="crops",
                ),
                "The crops operation takes at least one image.",
            ),
        ]
        for request, sentence in cases:
            with self.subTest(sentence=sentence):
                self.assertEqual(ask(request)["problem"], sentence)

    def test_profile_is_false_without_one_or_with_srgb_and_true_otherwise(self) -> None:
        srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        cases = [
            (png(pattern()), False),
            (png(pattern(), icc_profile=srgb), False),
            (png(pattern(), icc_profile=b"invented profile bytes"), True),
            (png(pattern(), icc_profile=b"invented sRGB, linear"), True),
        ]
        for source, expected in cases:
            with self.subTest(expected=expected):
                answer, _ = cut([source], [{"image": 0, "box": [0, 0, 2, 2]}])
                self.assertIs(answer["result"]["sources"][0]["profile"], expected)
