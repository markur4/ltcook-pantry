"""Behavior of the worker's diff_set operation, through the worker process."""

import random
import unittest
from dataclasses import asdict
from typing import Any
from unittest import mock

from PIL import Image
from PIL.PngImagePlugin import PngInfo
from test_worker import ask, build_request, png

from pantry_images import _diff_set_request
from pantry_images._diff_set_request import diff_set_operation
from pantry_images._protocol import OUT_OF_MEMORY
from pantry_images.diff import diff

_BOX = [2, 2, 6, 6]
_BROKEN = "The file is not a readable image."


def card() -> Image.Image:
    """Return an 8 × 8 RGBA image in which every pixel has its own color."""
    image = Image.new("RGBA", (8, 8))
    for y in range(8):
        for x in range(8):
            image.putpixel((x, y), (x * 20, y * 20, 90, 200))
    return image


def changed(*places: tuple[int, int], channel: int = 0) -> Image.Image:
    """Return the card with one channel one level higher at some places."""
    image = card()
    for place in places:
        pixel = image.getpixel(place)
        assert isinstance(pixel, tuple)
        values = list(pixel)
        values[channel] += 1
        image.putpixel(place, tuple(values))
    return image


def corner_mask(size: tuple[int, int] = (8, 8), elsewhere: int = 0) -> Image.Image:
    """Return a mask that allows only the first pixel."""
    mask = Image.new("L", size, elsewhere)
    mask.putpixel((0, 0), 255)
    return mask


def ask_rows(images: list[bytes], rows: object, **options: object) -> dict[str, Any]:
    """Ask the worker process about the rows and return its answer line."""
    return ask(build_request(images, {"rows": rows, **options}, operation="diff_set"))


def alone(images: list[bytes], row: dict[str, Any]) -> dict[str, Any]:
    """Return what the diff operation says about the same files."""
    names = [row["before"], row["after"]]
    if row.get("mask") is not None:
        names.append(row["mask"])
    options = {"allowedBox": row.get("allowedBox")}
    return ask(build_request([images[name] for name in names], options))


class RowTests(unittest.TestCase):
    def setUp(self) -> None:
        self.images = [
            png(card()),
            png(changed((5, 5))),
            png(changed((6, 5), channel=3)),
            png(changed((0, 0), (7, 7))),
            png(corner_mask()),
            png(corner_mask((8, 9))),
            png(corner_mask(elsewhere=128)),
            png(card())[:-30],
            png(card())[:-12],
            png(Image.new("RGBA", (8, 7))),
        ]
        self.good: list[dict[str, Any]] = [
            {"before": 0, "after": 1, "allowedBox": _BOX},
            {"before": 0, "after": 2, "allowedBox": _BOX},
            {"before": 0, "after": 3, "mask": 4},
            {"before": 0, "after": 3},
        ]
        self.bad: list[tuple[dict[str, Any], dict[str, Any]]] = [
            (
                {"before": 0, "after": 3, "mask": 5},
                {"problem": "The mask is 8 × 9 but the images are 8 × 8.", "image": 2},
            ),
            (
                {"before": 0, "after": 3, "mask": 6},
                {"problem": "Allowed mask must contain only 0 and 255."},
            ),
            ({"before": 0, "after": 7}, {"problem": _BROKEN, "image": 1}),
            ({"before": 7, "after": 0}, {"problem": _BROKEN, "image": 0}),
            ({"before": 0, "after": 1, "mask": 7}, {"problem": _BROKEN, "image": 2}),
            (
                {"before": 0, "after": 9},
                {"problem": "The images differ in size: 8 × 8 and 8 × 7."},
            ),
        ]
        for box in ([2, 2, 9, 6], [-1, 0, 4, 4], [3, 3, 3, 6], [6, 2, 2, 6]):
            self.bad.append(
                (
                    {"before": 0, "after": 0, "allowedBox": box},
                    {
                        "problem": f"The box {box} is empty or leaves the image,"
                        " which is 8 × 8."
                    },
                )
            )

    def test_count_what_lies_inside_and_outside(self) -> None:
        rows = ask_rows(self.images, self.good)["result"]["rows"]

        found = [
            (
                row["summary"]["inside_changed_pixels"],
                row["summary"]["outside_changed_pixels"],
                row["summary"]["outside_changed_bounds"],
            )
            for row in rows
        ]
        self.assertEqual(
            found,
            [
                (1, 0, None),
                (0, 1, [6, 5, 7, 6]),
                (1, 1, [7, 7, 8, 8]),
                (None, None, None),
            ],
        )
        self.assertEqual(rows[3]["summary"]["changed_pixels"], 2)

    def test_every_row_equals_the_diff_of_its_pair_in_any_order(self) -> None:
        expected = [(row, alone(self.images, row)["result"]) for row in self.good]
        rows = [*expected, *self.bad]
        for seed in range(3):
            random.Random(seed).shuffle(rows)
            with self.subTest(seed=seed):
                answer = ask_rows(self.images, [row for row, _ in rows])
                self.assertEqual(answer["result"]["rows"], [entry for _, entry in rows])

    def test_a_file_that_lost_its_end_is_not_compared(self) -> None:
        # > All its pixels are there, so Pillow opens it without a word.
        self.assertIn("result", alone(self.images, {"before": 0, "after": 8}))
        [entry] = ask_rows(self.images, [{"before": 0, "after": 8}])["result"]["rows"]
        self.assertEqual(entry["image"], 1)
        self.assertIn("although it opens", entry["problem"])

    def test_metadata_does_not_count(self) -> None:
        info = PngInfo()
        info.add_text("Title", "A card")
        images = [png(card()), png(card(), pnginfo=info, compress_level=0)]
        self.assertNotEqual(images[0], images[1])
        [entry] = ask_rows(images, [{"before": 0, "after": 1}])["result"]["rows"]
        self.assertEqual(entry["summary"]["changed_pixels"], 0)

    def test_the_last_row_is_left_when_the_time_is_up(self) -> None:
        answer = ask_rows(self.images, self.good, seconds=0)
        self.assertEqual(len(answer["result"]["rows"]), 1)

    def test_a_shared_image_is_decoded_once(self) -> None:
        rows = [{"before": 0, "after": after, "mask": 4} for after in (1, 2, 3)]
        with mock.patch.object(
            _diff_set_request, "decode_input", wraps=_diff_set_request.decode_input
        ) as decoding:
            diff_set_operation(self.images, {"rows": rows})
        self.assertEqual(decoding.call_count, 5)

    def test_a_failure_stays_with_its_row(self) -> None:
        rows = [{"before": 0, "after": after} for after in (1, 2, 3)]
        for error, sentence in (
            (MemoryError(), OUT_OF_MEMORY),
            (OSError("/secret"), "The image worker failed with OSError."),
        ):
            real = [diff(card(), changed((5, 5))), error, diff(card(), changed((1, 1)))]
            with (
                self.subTest(error=type(error).__name__),
                mock.patch.object(_diff_set_request, "diff", side_effect=real),
            ):
                entries = diff_set_operation(self.images, {"rows": rows}).result["rows"]
                self.assertEqual(entries[1], {"problem": sentence})
                self.assertEqual(entries[0]["summary"], asdict(real[0].summary))
                self.assertEqual(entries[2]["summary"], asdict(real[2].summary))


class OptionTests(unittest.TestCase):
    def test_refuse_wrong_rows(self) -> None:
        image = png(card())
        good = {"before": 0, "after": 1}
        cases: dict[str, tuple[object, str]] = {
            "no list": ("a", "must be a list"),
            "empty": ([], "must be a list"),
            "no object": ([1], "rows[0] must be an object"),
            "unknown key": ([{**good, "box": _BOX}], "unknown key: box"),
            "missing": ([good, {"before": 0}], "rows[1].after must be the index"),
            "index": ([{"before": 0, "after": 2}], "rows[0].after must be the index"),
            "bool": ([{"before": False, "after": 1}], "rows[0].before must be"),
            "mask index": ([{**good, "mask": -1}], "rows[0].mask must be"),
            "box": ([{**good, "allowedBox": [1, 2]}], "rows[0].allowedBox must be"),
            "both": ([{**good, "allowedBox": _BOX, "mask": 0}], "not both"),
        }
        for name, (rows, sentence) in cases.items():
            with self.subTest(case=name):
                self.assertIn(sentence, ask_rows([image, image], rows)["problem"])
        answer = ask_rows([image, image], [good], threshold=1)
        self.assertIn("unknown option: threshold", answer["problem"])


if __name__ == "__main__":
    unittest.main()
