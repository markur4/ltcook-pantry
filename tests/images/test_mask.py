"""Behavior of the mask operation: one selection, two PNG files that fit each other."""

import unittest
from io import BytesIO
from typing import Any

import numpy as np
from numpy.typing import NDArray
from PIL import Image

from pantry_images._mask_request import mask_operation
from pantry_images._protocol import Outcome, Problem

# > Both select the same 16 pixels. The polygon covers its outline, the box ends before 6.
BOX = [2, 2, 6, 6]
POLYGON = [[2, 2], [5, 2], [5, 5], [2, 5]]
ISLAND = [3, 3, 5, 5]


def png(size: tuple[int, int]) -> bytes:
    """Return a reference image, of which only the size counts."""
    buffer = BytesIO()
    Image.new("RGB", size, (10, 20, 30)).save(buffer, "PNG")
    return buffer.getvalue()


def pixels(data: bytes) -> NDArray[np.uint8]:
    """Read a mask PNG back, and check that it is gray."""
    image = Image.open(BytesIO(data))
    assert image.mode == "L", image.mode
    return np.asarray(image, dtype=np.uint8)


def draw(size: tuple[int, int], **options: Any) -> Outcome:
    """Run the operation on a reference image of one size, with both masks."""
    return mask_operation([png(size)], {"binary": True, **options})


def masks(outcome: Outcome) -> tuple[NDArray[np.uint8], NDArray[np.uint8]]:
    """Return the gray and the black-and-white mask of an answer."""
    return pixels(outcome.images[0]), pixels(outcome.images[1])


class MaskTests(unittest.TestCase):
    def test_a_box_and_its_polygon_give_the_same_twelve_pixels(self) -> None:
        expected = np.zeros((8, 10), dtype=np.uint8)
        expected[2:6, 2:6] = 255
        expected[3:5, 3:5] = 0
        for shape in (BOX, POLYGON):
            with self.subTest(shape=shape):
                outcome = draw((10, 8), regions=[shape], protect=[ISLAND])
                gray, binary = masks(outcome)
                np.testing.assert_array_equal(gray, expected)
                np.testing.assert_array_equal(binary, expected)
                self.assertEqual(int((binary == 255).sum()), 12)
                facts = outcome.result
                self.assertEqual(facts["allowed_pixels"], 12)
                self.assertEqual(facts["full_pixels"], 12)
                self.assertEqual(facts["partial_pixels"], 0)
                self.assertEqual(facts["protected_pixels"], 4)
                self.assertEqual(facts["bounds"], [2, 2, 6, 6])
                self.assertEqual(facts["size"], [10, 8])

    def test_a_feathered_edge_and_an_island_give_two_masks_that_fit(self) -> None:
        # > The region touches the left edge of the image, which is no edge to fade at.
        outcome = draw(
            (60, 40),
            regions=[[0, 5, 30, 35], [[20, 10], [50, 10], [50, 30], [20, 30]]],
            protect=[[10, 16, 16, 22]],
            feather=6,
        )
        gray, binary = masks(outcome)
        np.testing.assert_array_equal(binary, np.where(gray > 0, 255, 0))
        # < Down from the upper edge of the box, the weight rises from a part to full.
        column = gray[5:12, 5].astype(int)
        self.assertTrue(0 < column[0] < column[1] < column[2] < 255)
        self.assertEqual(int(column[-1]), 255)
        self.assertEqual(int(gray[4, 5]), 0)
        self.assertEqual(int(gray[20, 0]), 255)
        self.assertFalse(gray[16:22, 10:16].any())
        self.assertTrue(0 < int(gray[18, 16]) < int(gray[18, 18]) < 255)
        facts = outcome.result
        self.assertEqual(facts["allowed_pixels"], int((gray > 0).sum()))
        self.assertEqual(facts["full_pixels"], int((gray == 255).sum()))
        self.assertEqual(
            facts["partial_pixels"], int(((gray > 0) & (gray < 255)).sum())
        )
        self.assertGreater(facts["partial_pixels"], 0)
        self.assertEqual(facts["protected_pixels"], 36)
        self.assertEqual(facts["bounds"], [0, 5, 51, 35])

    def test_a_weight_that_rounds_to_0_is_0_in_both_masks(self) -> None:
        outcome = draw((100, 100), regions=[[10, 10, 90, 90]], feather=32)
        gray, binary = masks(outcome)
        # > The outermost ring of the box has a weight of 0.18 of 255.
        self.assertEqual(int(gray[10, 50]), 0)
        self.assertEqual(int(binary[10, 50]), 0)
        self.assertGreater(int(gray[13, 50]), 0)
        self.assertEqual(int(binary[13, 50]), 255)
        np.testing.assert_array_equal(binary, np.where(gray > 0, 255, 0))
        self.assertLess(outcome.result["allowed_pixels"], 80 * 80)
        self.assertEqual(outcome.result["bounds"], [11, 11, 89, 89])

    def test_a_half_weight_is_rounded_to_the_even_level(self) -> None:
        # > With a ramp of one pixel, the edge has exactly half the weight: 127.5.
        gray, _ = masks(draw((10, 8), regions=[BOX], feather=1))
        self.assertEqual(int(gray[2, 3]), 128)

    def test_expand_widens_before_protect_and_never_fills_it(self) -> None:
        outcome = draw((10, 8), regions=[BOX], expand=2, protect=[ISLAND])
        gray, _ = masks(outcome)
        self.assertEqual(int(gray[0, 3]), 255)
        # < A corner lies farther than 2 pixels from the corner of the box.
        self.assertEqual(int(gray[0, 0]), 0)
        self.assertFalse(gray[3:5, 3:5].any())
        self.assertEqual(outcome.result["protected_pixels"], 4)

    def test_expand_may_reach_back_from_protected_pixels(self) -> None:
        # > The box is protected completely, but its widened ring is not.
        outcome = draw((10, 8), regions=[BOX], expand=1, protect=[BOX])
        self.assertEqual(outcome.result["allowed_pixels"], 16)
        self.assertEqual(outcome.result["protected_pixels"], 16)

    def test_the_black_and_white_mask_comes_only_on_request(self) -> None:
        outcome = mask_operation([png((10, 8))], {"regions": [BOX]})
        self.assertEqual(len(outcome.images), 2)
        np.testing.assert_array_equal(
            pixels(outcome.images[0]), pixels(outcome.images[1])
        )
        self.assertEqual(
            outcome.result["picture"], {"size": [10, 8], "factor": 1.0}
        )

    def test_a_large_picture_is_shrunk_and_the_masks_are_not(self) -> None:
        outcome = draw((3136, 100), regions=[[0, 0, 100, 100]])
        self.assertEqual(masks(outcome)[0].shape, (100, 3136))
        self.assertEqual(masks(outcome)[1].shape, (100, 3136))
        self.assertEqual(pixels(outcome.images[2]).shape, (50, 1568))
        self.assertEqual(
            outcome.result["picture"], {"size": [1568, 50], "factor": 0.5}
        )

    def test_the_size_is_that_of_the_upright_image(self) -> None:
        buffer = BytesIO()
        exif = Image.Exif()
        exif[0x0112] = 6
        Image.new("RGB", (8, 10)).save(buffer, "JPEG", exif=exif)
        outcome = mask_operation([buffer.getvalue()], {"regions": [[8, 6, 10, 8]]})
        self.assertEqual(outcome.result["size"], [10, 8])
        self.assertTrue(outcome.result["inputs"][0]["oriented"])

    def test_an_empty_selection_is_refused_with_its_reason(self) -> None:
        outside = [[20, 20], [30, 20], [30, 30]]
        cases: list[tuple[str, dict[str, Any]]] = [
            ("The regions lie outside the image", {"regions": [outside]}),
            (
                "The regions lie outside the image",
                {"regions": [outside], "expand": 256},
            ),
            (
                "`protect` covers all of the selected pixels (16)",
                {"regions": [BOX], "protect": [BOX]},
            ),
            ("`feather` 256 is too wide", {"regions": [BOX], "feather": 256}),
        ]
        for text, options in cases:
            with self.subTest(text), self.assertRaises(Problem) as refused:
                draw((10, 8), **options)
            self.assertIn(text, refused.exception.message)

    def test_a_box_that_does_not_fit_the_image_is_named(self) -> None:
        for name in ("regions", "protect"):
            options = {"regions": [BOX], name: [BOX, [8, 6, 11, 8]]}
            with self.subTest(name), self.assertRaises(Problem) as refused:
                draw((10, 8), **options)
            self.assertIn(
                f"The {name}[1] [8, 6, 11, 8] must be a nonempty box inside the image,"
                " which is 10 × 8.",
                refused.exception.message,
            )

    def test_bad_requests_are_refused(self) -> None:
        cases: list[tuple[str, dict[str, Any]]] = [
            ("unknown option", {"regions": [BOX], "box": BOX}),
            ("at least one", {}),
            ("at least one", {"regions": []}),
            ("up to 64", {"regions": [BOX] * 65}),
            ("expand", {"regions": [BOX], "expand": 257}),
            ("expand", {"regions": [BOX], "expand": -1}),
            ("expand", {"regions": [BOX], "expand": 1.5}),
            ("feather", {"regions": [BOX], "feather": -1}),
            ("binary", {"regions": [BOX], "binary": 1}),
            ("regions[0]", {"regions": [[0, 0]]}),
        ]
        for text, options in cases:
            with self.subTest(text), self.assertRaises(Problem) as refused:
                mask_operation([png((10, 8))], options)
            self.assertIn(text, refused.exception.message)
        with self.assertRaises(Problem) as refused:
            mask_operation([png((10, 8))] * 2, {"regions": [BOX]})
        self.assertIn("exactly one image", refused.exception.message)


if __name__ == "__main__":
    unittest.main()
