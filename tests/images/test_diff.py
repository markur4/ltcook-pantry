"""Behavior of the full-resolution image comparison core."""

import json
import math
import unittest
from dataclasses import asdict

from PIL import Image

from pantry_images.diff import diff


class DiffTests(unittest.TestCase):
    def test_one_pixel_leak_and_exact_region_counts(self) -> None:
        before = Image.new("RGB", (4, 3))
        after = before.copy()
        after.putpixel((1, 1), (10, 0, 0))
        after.putpixel((3, 0), (0, 0, 1))

        summary = diff(before, after, allowed_box=(1, 1, 3, 3), threshold=1).summary

        self.assertEqual(summary.changed_pixels, 2)
        self.assertEqual(summary.inside_changed_pixels, 1)
        self.assertEqual(summary.outside_changed_pixels, 1)
        self.assertEqual(summary.changed_bounds, (1, 0, 4, 2))
        self.assertEqual(summary.above_threshold_pixels, 1)
        self.assertEqual(summary.worst_delta, 10)
        self.assertEqual(summary.worst_position, (1, 1))

    def test_alpha_and_hidden_rgb_are_compared(self) -> None:
        before = Image.new("RGBA", (3, 1), (1, 2, 3, 0))
        after = before.copy()
        after.putpixel((0, 0), (255, 0, 3, 0))
        after.putpixel((1, 0), (1, 2, 3, 11))

        result = diff(before, after, heatmap=True)

        self.assertEqual(result.summary.changed_pixels, 2)
        self.assertEqual(result.summary.changed_bounds, (0, 0, 2, 1))
        self.assertEqual(result.summary.worst_delta, 254)
        self.assertEqual(result.summary.worst_position, (0, 0))
        self.assertAlmostEqual(result.summary.mae, (254 + 2 + 11) / 12)
        self.assertAlmostEqual(
            result.summary.rmse, math.sqrt((254**2 + 2**2 + 11**2) / 12)
        )
        self.assertIsNotNone(result.heatmap)
        assert result.heatmap is not None
        self.assertEqual(result.heatmap.mode, "L")
        self.assertEqual(result.heatmap.size, before.size)
        self.assertEqual(result.heatmap.tobytes(), bytes((254, 11, 0)))

    def test_identical_images_have_serializable_summary(self) -> None:
        for mode in ("L", "RGB", "RGBA"):
            with self.subTest(mode=mode):
                image = Image.new(mode, (2, 2))
                result = diff(image, image.copy(), heatmap=True)
                summary = result.summary

                self.assertEqual(summary.changed_pixels, 0)
                self.assertEqual(summary.above_threshold_pixels, 0)
                self.assertEqual(summary.worst_delta, 0)
                self.assertIsNone(summary.changed_bounds)
                self.assertIsNone(summary.worst_position)
                self.assertIsNone(summary.inside_changed_pixels)
                self.assertIsNone(summary.outside_changed_pixels)
                self.assertEqual(summary.mae, 0.0)
                self.assertEqual(summary.rmse, 0.0)
                self.assertIsNone(summary.psnr)
                encoded = json.loads(json.dumps(asdict(summary), allow_nan=False))
                self.assertEqual(encoded["size"], [2, 2])
                self.assertIsNotNone(result.heatmap)
                assert result.heatmap is not None
                self.assertEqual(result.heatmap.tobytes(), bytes(4))

    def test_metrics_over_all_samples(self) -> None:
        before = Image.new("RGB", (2, 1))
        after = before.copy()
        after.putpixel((0, 0), (3, 4, 0))
        result = diff(before, after)
        summary = result.summary

        self.assertAlmostEqual(summary.mae, 7 / 6, places=14)
        self.assertAlmostEqual(summary.rmse, math.sqrt(25 / 6), places=14)
        assert summary.psnr is not None
        self.assertAlmostEqual(
            summary.psnr, 10 * math.log10(255**2 / (25 / 6)), places=14
        )
        self.assertIsNone(result.heatmap)
        encoded = json.loads(json.dumps(asdict(summary), allow_nan=False))
        self.assertIsInstance(encoded["changed_pixels"], int)
        self.assertIsInstance(encoded["mae"], float)
        self.assertEqual(encoded["worst_position"], [0, 0])

    def test_threshold_is_strict_and_independent_of_exact_metrics(self) -> None:
        before = Image.new("L", (3, 1), 255)
        after = before.copy()
        after.putdata([0, 254, 253])
        for threshold, count in ((0, 3), (1, 2), (2, 1), (255, 0)):
            with self.subTest(threshold=threshold):
                summary = diff(before, after, threshold=threshold).summary
                self.assertEqual(summary.threshold, threshold)
                self.assertEqual(summary.changed_pixels, 3)
                self.assertEqual(summary.above_threshold_pixels, count)
                self.assertEqual(summary.worst_delta, 255)
                self.assertEqual(summary.changed_bounds, (0, 0, 3, 1))
                self.assertAlmostEqual(summary.mae, (255 + 1 + 2) / 3)

    def test_mask_and_heatmap_preserve_inputs(self) -> None:
        before = Image.new("L", (3, 2))
        after = Image.new("L", (3, 2))
        after.putdata([12, 0, 255, 1, 10, 0])
        mask = Image.new("L", (3, 2))
        mask.putdata([255, 255, 0, 0, 255, 0])

        input_bytes = before.tobytes(), after.tobytes(), mask.tobytes()
        result = diff(before, after, allowed_mask=mask, threshold=12, heatmap=True)

        self.assertEqual(result.summary.changed_pixels, 4)
        self.assertEqual(result.summary.above_threshold_pixels, 1)
        self.assertEqual(result.summary.inside_changed_pixels, 2)
        self.assertEqual(result.summary.outside_changed_pixels, 2)
        self.assertIsNotNone(result.heatmap)
        assert result.heatmap is not None
        self.assertEqual(result.heatmap.tobytes(), after.tobytes())
        self.assertEqual(
            (before.tobytes(), after.tobytes(), mask.tobytes()), input_bytes
        )

    def test_bounds_of_changes_outside_a_box(self) -> None:
        before = Image.new("L", (8, 6))
        after = before.copy()
        for position in ((1, 1), (6, 2), (3, 5)):
            after.putpixel(position, 9)

        summary = diff(before, after, allowed_box=(0, 0, 4, 4)).summary

        self.assertEqual(summary.changed_pixels, 3)
        self.assertEqual(summary.changed_bounds, (1, 1, 7, 6))
        self.assertEqual(summary.outside_changed_pixels, 2)
        self.assertEqual(summary.outside_changed_bounds, (3, 2, 7, 6))
        encoded = json.loads(json.dumps(asdict(summary), allow_nan=False))
        self.assertEqual(encoded["outside_changed_bounds"], [3, 2, 7, 6])

    def test_bounds_of_changes_outside_a_mask(self) -> None:
        before = Image.new("RGB", (5, 4))
        after = before.copy()
        for position in ((0, 0), (2, 1), (4, 3)):
            after.putpixel(position, (0, 1, 0))
        mask = Image.new("L", (5, 4))
        mask.paste(255, (2, 0, 3, 2))

        summary = diff(before, after, allowed_mask=mask).summary

        self.assertEqual(summary.inside_changed_pixels, 1)
        self.assertEqual(summary.outside_changed_pixels, 2)
        self.assertEqual(summary.outside_changed_bounds, (0, 0, 5, 4))

    def test_outside_bounds_cover_the_whole_extent_across_chunks(self) -> None:
        size = (1024, 600)
        before = Image.new("L", size)
        after = before.copy()
        after.putpixel((7, 3), 1)
        after.putpixel((1000, 590), 1)
        after.putpixel((500, 300), 1)

        box = diff(before, after, allowed_box=(400, 200, 600, 400)).summary
        mask = Image.new("L", size)
        mask.paste(255, (400, 200, 600, 400))
        masked = diff(before, after, allowed_mask=mask).summary

        self.assertEqual(box.outside_changed_bounds, (7, 3, 1001, 591))
        self.assertEqual(masked.outside_changed_bounds, (7, 3, 1001, 591))
        self.assertEqual(box.inside_changed_pixels, 1)

    def test_no_outside_bounds_without_a_region(self) -> None:
        before = Image.new("L", (3, 3))
        after = before.copy()
        after.putpixel((1, 1), 5)

        summary = diff(before, after).summary

        self.assertEqual(summary.changed_pixels, 1)
        self.assertIsNone(summary.outside_changed_bounds)

    def test_no_outside_bounds_when_nothing_changed_outside(self) -> None:
        before = Image.new("L", (4, 4))
        after = before.copy()
        after.putpixel((1, 1), 5)
        mask = Image.new("L", (4, 4))
        mask.paste(255, (1, 1, 2, 2))

        by_box = diff(before, after, allowed_box=(1, 1, 2, 2)).summary
        by_mask = diff(before, after, allowed_mask=mask).summary

        for summary in (by_box, by_mask):
            self.assertEqual(summary.inside_changed_pixels, 1)
            self.assertEqual(summary.outside_changed_pixels, 0)
            self.assertIsNone(summary.outside_changed_bounds)
        identical = diff(before, before, allowed_box=(0, 0, 1, 1)).summary
        self.assertIsNone(identical.outside_changed_bounds)

    def test_unchanged_with_requested_region(self) -> None:
        image = Image.new("L", (2, 2))
        summary = diff(image, image, allowed_box=(0, 0, 1, 1)).summary
        self.assertEqual(summary.inside_changed_pixels, 0)
        self.assertEqual(summary.outside_changed_pixels, 0)

    def test_metrics_remain_precise_across_chunks(self) -> None:
        size = (1024, 300)
        before = Image.new("RGBA", size, (0, 0, 0, 0))
        after = Image.new("RGBA", size, (255, 255, 255, 255))
        after.putpixel((0, 0), (254, 255, 255, 255))

        summary = diff(before, after).summary

        count = size[0] * size[1] * 4
        self.assertAlmostEqual(summary.mae, (255 * count - 1) / count, places=12)
        self.assertAlmostEqual(
            summary.rmse, math.sqrt((255**2 * count - 509) / count), places=12
        )
        self.assertEqual(summary.changed_pixels, size[0] * size[1])
        self.assertEqual(summary.changed_bounds, (0, 0, *size))
        self.assertEqual(summary.worst_position, (0, 0))

    def test_very_wide_images_keep_row_major_ties(self) -> None:
        image = Image.new("L", (262_145, 2))
        after = image.copy()
        after.putpixel((262_144, 0), 255)
        after.putpixel((1, 1), 255)
        result = diff(image, after, allowed_box=(262_144, 0, 262_145, 1), heatmap=True)

        self.assertEqual(result.summary.changed_pixels, 2)
        self.assertEqual(result.summary.worst_position, (262_144, 0))
        self.assertEqual(result.summary.changed_bounds, (1, 0, 262_145, 2))
        self.assertEqual(result.summary.inside_changed_pixels, 1)
        self.assertEqual(result.summary.outside_changed_pixels, 1)
        assert result.heatmap is not None
        self.assertEqual(result.heatmap.tobytes(), after.tobytes())

    def test_reject_incompatible_inputs(self) -> None:
        image = Image.new("L", (2, 2))
        for other in (
            Image.new("RGB", (2, 2)),
            Image.new("L", (2, 1)),
            Image.new("P", (2, 2)),
            Image.new("L", (0, 0)),
        ):
            with (
                self.subTest(mode=other.mode, size=other.size),
                self.assertRaises(ValueError),
            ):
                diff(image, other)
        for mode in ("P", "I", "F", "1"):
            with self.subTest(mode=mode):
                unsupported = Image.new(mode, (2, 2))
                with self.assertRaises(ValueError):
                    diff(unsupported, unsupported)

    def test_reject_invalid_regions_and_options(self) -> None:
        image = Image.new("L", (2, 2))
        for box in ((-1, 0, 1, 1), (0, 0, 0, 1), (0, 0, 3, 1)):
            with self.subTest(box=box), self.assertRaises(ValueError):
                diff(image, image, allowed_box=box)
        for mask in (
            Image.new("RGB", (2, 2)),
            Image.new("L", (2, 1)),
            Image.new("L", (2, 2), 128),
        ):
            with (
                self.subTest(mode=mask.mode, size=mask.size),
                self.assertRaises(ValueError),
            ):
                diff(image, image, allowed_mask=mask)
        with self.assertRaises(ValueError):
            diff(image, image, allowed_box=(0, 0, 1, 1), allowed_mask=image)
        for threshold in (-1, 256):
            with self.subTest(threshold=threshold), self.assertRaises(ValueError):
                diff(image, image, threshold=threshold)
        with self.assertRaises(ValueError):
            diff(image, image, max_pixels=3, heatmap=True)
        with self.assertRaises(ValueError):
            diff(image, image, max_pixels=0)
        self.assertEqual(diff(image, image, max_pixels=4).summary.changed_pixels, 0)


if __name__ == "__main__":
    unittest.main()
