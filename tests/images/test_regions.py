"""Behavior of the region, weight and blend rules that the editing operations share."""

import unittest

import numpy as np
from PIL import Image
from scipy import ndimage

from pantry_images._pixels import ImageRefusal
from pantry_images._protocol import Problem, parse_regions
from pantry_images._regions import (
    allowed_weights,
    blend,
    change_report,
    expanded,
    feathered,
    region_flags,
    union_flags,
)


def changed(before: Image.Image, after: Image.Image) -> set[tuple[int, int]]:
    """Return the coordinates of every pixel whose bytes differ."""
    a = np.asarray(before)
    b = np.asarray(after)
    differs = a != b
    if differs.ndim == 3:
        differs = differs.any(axis=2)
    ys, xs = np.nonzero(differs)
    return {(int(x), int(y)) for x, y in zip(xs, ys, strict=True)}


class RegionTests(unittest.TestCase):
    def test_a_box_covers_its_pixels_up_to_the_exclusive_edges(self) -> None:
        flags = region_flags((16, 10), (5, 3, 11, 7))
        self.assertEqual(int(flags.sum()), 24)
        self.assertTrue(flags[3, 5] and flags[6, 10])
        self.assertFalse(flags[7, 10] or flags[6, 11])

    def test_a_polygon_covers_its_outline_and_inside(self) -> None:
        square = ((2.0, 2.0), (5.0, 2.0), (5.0, 5.0), (2.0, 5.0))
        flags = region_flags((8, 8), square)
        self.assertEqual(int(flags.sum()), 16)
        self.assertTrue(flags[2, 2] and flags[5, 5])

    def test_a_box_outside_the_image_is_refused(self) -> None:
        with self.assertRaises(ImageRefusal):
            region_flags((8, 8), (4, 4, 9, 6))

    def test_union_joins_boxes_and_polygons(self) -> None:
        flags = union_flags(
            (8, 8), ((0, 0, 2, 2), ((5.0, 5.0), (6.0, 5.0), (6.0, 6.0)))
        )
        self.assertEqual(int(flags[:3, :3].sum()), 4)
        self.assertTrue(flags[5, 5])

    def test_limits_narrow_the_allowed_region(self) -> None:
        mask = Image.new("L", (8, 8), 0)
        mask.paste(128, (0, 0, 4, 8))
        weights = allowed_weights((8, 8), box=(2, 0, 8, 8), mask=mask)
        self.assertAlmostEqual(float(weights[0, 3]), 128 / 255)
        self.assertEqual(float(weights[0, 1]), 0)
        self.assertEqual(float(weights[0, 5]), 0)

    def test_a_mask_with_alpha_cuts_out_its_shape(self) -> None:
        # > White everywhere, as a generated shape on a transparent ground often hides.
        mask = Image.new("RGBA", (8, 8), (255, 255, 255, 0))
        mask.paste((255, 255, 255, 255), (0, 0, 4, 8))
        weights = allowed_weights((8, 8), mask=mask)
        self.assertEqual(float(weights[0, 1]), 1)
        self.assertEqual(float(weights[0, 5]), 0)

    def test_a_mask_of_another_size_is_refused(self) -> None:
        with self.assertRaises(ImageRefusal):
            allowed_weights((8, 8), mask=Image.new("L", (8, 7)))

    def test_no_limit_allows_the_whole_image(self) -> None:
        self.assertEqual(float(allowed_weights((4, 3)).min()), 1)


class ExpandTests(unittest.TestCase):
    def test_one_pixel_grows_to_a_round_patch(self) -> None:
        flags = region_flags((9, 9), (4, 4, 5, 5))
        for pixels, count in ((0, 1), (1, 5), (2, 13), (3, 29)):
            with self.subTest(pixels):
                self.assertEqual(int(expanded(flags, pixels).sum()), count)

    def test_it_marks_what_lies_near_a_mark_up_to_the_border(self) -> None:
        # > Marks near two borders, and far from the others, compared pixel by pixel.
        flags = np.zeros((20, 30), dtype=np.bool_)
        flags[0, 3] = flags[9, 11] = flags[10, 29] = True
        rows, columns = np.nonzero(flags)
        y, x = np.mgrid[0:20, 0:30]
        nearest = np.min(
            [
                np.hypot(y - row, x - column)
                for row, column in zip(rows, columns, strict=True)
            ],
            axis=0,
        )
        for pixels in (1, 5, 7, 256):
            with self.subTest(pixels):
                np.testing.assert_array_equal(
                    expanded(flags, pixels), nearest <= pixels
                )

    def test_nothing_grows_from_no_mark(self) -> None:
        self.assertFalse(expanded(np.zeros((5, 5), dtype=np.bool_), 3).any())

    def test_the_marks_that_come_in_are_not_changed(self) -> None:
        flags = region_flags((9, 9), (4, 4, 5, 5))
        expanded(flags, 0)[0, 0] = True
        expanded(flags, 2)
        self.assertEqual(int(flags.sum()), 1)


class FeatherTests(unittest.TestCase):
    def test_a_hard_edge_keeps_weights_and_clears_protected_pixels(self) -> None:
        weights = allowed_weights((8, 8), box=(1, 1, 7, 7))
        protected = region_flags((8, 8), (3, 3, 4, 4))
        hard = feathered(weights, protected, 0)
        self.assertEqual(float(hard[2, 2]), 1)
        self.assertEqual(float(hard[3, 3]), 0)
        self.assertEqual(float(hard[0, 0]), 0)

    def test_feathering_ramps_up_inside_and_changes_nothing_outside(self) -> None:
        weights = allowed_weights((20, 20), box=(2, 2, 18, 18))
        none = np.zeros((20, 20), dtype=np.bool_)
        soft = feathered(weights, none, 4)
        self.assertEqual(float(soft[1, 10]), 0)
        self.assertLess(float(soft[2, 10]), 0.1)
        self.assertGreater(float(soft[2, 10]), 0)
        self.assertEqual(float(soft[10, 10]), 1)
        self.assertTrue(np.all(np.diff(soft[10, 2:10]) >= 0))

    def test_a_region_that_covers_the_image_keeps_its_weights(self) -> None:
        weights = allowed_weights((12, 9))
        none = np.zeros((9, 12), dtype=np.bool_)
        self.assertEqual(float(feathered(weights, none, 5).min()), 1)

    def test_the_window_gives_the_distances_of_the_whole_image(self) -> None:
        # > An irregular region away from every border, with a protected hole in it.
        rng = np.random.default_rng(7)
        weights = np.zeros((40, 50))
        weights[8:30, 12:41] = rng.uniform(0.2, 1.0, (22, 29))
        weights[14:20, 20:26] = 0
        protected = np.zeros((40, 50), dtype=np.bool_)
        protected[24:27, 30:33] = True
        inside = (weights > 0) & ~protected
        distance = np.asarray(ndimage.distance_transform_edt(inside), dtype=np.float64)
        ramp = np.clip((distance - 0.5) / 4.0, 0, 1)
        smooth = ramp * ramp * (3 - 2 * ramp)
        expected = np.where(inside, weights * smooth, 0)
        np.testing.assert_array_equal(feathered(weights, protected, 4.0), expected)

    def test_the_window_needs_no_ring_where_the_region_meets_the_border(self) -> None:
        # > A region in the top left corner, with a protected pixel on its far edge.
        weights = np.zeros((30, 40))
        weights[0:18, 0:25] = 0.75
        protected = np.zeros((30, 40), dtype=np.bool_)
        protected[17, 10] = True
        inside = (weights > 0) & ~protected
        distance = np.asarray(ndimage.distance_transform_edt(inside), dtype=np.float64)
        ramp = np.clip((distance - 0.5) / 6.0, 0, 1)
        smooth = ramp * ramp * (3 - 2 * ramp)
        expected = np.where(inside, weights * smooth, 0)
        np.testing.assert_array_equal(feathered(weights, protected, 6.0), expected)

    def test_feathering_fades_out_before_a_protected_hole(self) -> None:
        weights = allowed_weights((20, 20))
        protected = region_flags((20, 20), (9, 9, 11, 11))
        soft = feathered(weights, protected, 3)
        self.assertEqual(float(soft[9, 9]), 0)
        self.assertLess(float(soft[9, 8]), 0.5)
        self.assertEqual(float(soft[0, 0]), 1)


class BlendTests(unittest.TestCase):
    def test_a_patch_with_a_protected_pixel_changes_exactly_23_pixels(self) -> None:
        # > The case of issue 139: a 6 × 4 patch at (5, 3) on a 16 × 10 canvas.
        base = Image.new("RGB", (16, 10), (10, 20, 30))
        layer = base.copy()
        layer.paste((200, 100, 50), (5, 3, 11, 7))
        weights = allowed_weights(base.size, box=(5, 3, 11, 7))
        protected = region_flags(base.size, (8, 4, 9, 5))
        result = blend(base, layer, feathered(weights, protected, 0), protected)
        expected = {(x, y) for x in range(5, 11) for y in range(3, 7)} - {(8, 4)}
        self.assertEqual(changed(base, result), expected)
        self.assertEqual(result.getpixel((5, 3)), (200, 100, 50))

    def test_a_half_weight_mixes_and_rounds_half_to_even(self) -> None:
        base = Image.new("L", (2, 1), 10)
        layer = Image.new("L", (2, 1), 15)
        weights = np.full((1, 2), 0.5)
        result = blend(base, layer, weights, np.zeros((1, 2), dtype=np.bool_))
        self.assertEqual(result.getpixel((0, 0)), 12)

    def test_over_lets_the_base_show_through_a_transparent_patch(self) -> None:
        base = Image.new("RGB", (3, 1), (0, 0, 0))
        layer = Image.new("RGBA", (3, 1), (255, 255, 255, 0))
        layer.putpixel((1, 0), (255, 255, 255, 255))
        weights = np.ones((1, 3))
        result = blend(
            base, layer, weights, np.zeros((1, 3), dtype=np.bool_), over=True
        )
        self.assertEqual(changed(base, result), {(1, 0)})
        self.assertEqual(result.mode, "RGB")

    def test_over_on_a_transparent_base_takes_the_patch_alpha(self) -> None:
        base = Image.new("RGBA", (1, 1), (0, 0, 0, 0))
        layer = Image.new("RGBA", (1, 1), (100, 150, 200, 128))
        weights = np.ones((1, 1))
        result = blend(
            base, layer, weights, np.zeros((1, 1), dtype=np.bool_), over=True
        )
        self.assertEqual(result.getpixel((0, 0)), (100, 150, 200, 128))

    def test_replacing_keeps_alpha_and_exact_bytes_at_full_weight(self) -> None:
        base = Image.new("RGBA", (2, 1), (10, 20, 30, 255))
        layer = Image.new("RGBA", (2, 1), (1, 2, 3, 4))
        weights = np.array([[1.0, 0.0]])
        result = blend(base, layer, weights, np.zeros((1, 2), dtype=np.bool_))
        self.assertEqual(result.getpixel((0, 0)), (1, 2, 3, 4))
        self.assertEqual(result.getpixel((1, 0)), (10, 20, 30, 255))

    def test_full_weight_keeps_the_hidden_color_of_a_transparent_pixel(self) -> None:
        base = Image.new("RGBA", (2, 1), (10, 20, 30, 255))
        layer = Image.new("RGBA", (2, 1), (7, 8, 9, 0))
        weights = np.array([[1.0, 0.5]])
        result = blend(base, layer, weights, np.zeros((1, 2), dtype=np.bool_))
        self.assertEqual(result.getpixel((0, 0)), (7, 8, 9, 0))

    def test_two_transparent_pixels_mix_their_hidden_colors(self) -> None:
        base = Image.new("RGBA", (1, 1), (10, 20, 30, 0))
        layer = Image.new("RGBA", (1, 1), (20, 40, 60, 0))
        weights = np.array([[0.5]])
        result = blend(base, layer, weights, np.zeros((1, 1), dtype=np.bool_))
        self.assertEqual(result.getpixel((0, 0)), (15, 30, 45, 0))


class ChangeReportTests(unittest.TestCase):
    def test_a_changed_protected_pixel_counts_as_outside(self) -> None:
        base = Image.new("L", (4, 1), 0)
        result = Image.new("L", (4, 1), 9)
        weights = np.array([[1.0, 1.0, 0.0, 0.0]])
        protected = np.array([[False, True, False, False]])
        report = change_report(base, result, weights, protected)
        self.assertEqual(report["changed_pixels"], 4)
        self.assertEqual(report["outside_changed_pixels"], 3)


class ParseRegionTests(unittest.TestCase):
    def test_boxes_and_polygons_parse_into_regions(self) -> None:
        regions = parse_regions([[0, 0, 2, 2], [[1, 1], [3, 1], [2, 2.5]]], "protect")
        self.assertEqual(regions[0], (0, 0, 2, 2))
        self.assertEqual(regions[1], ((1.0, 1.0), (3.0, 1.0), (2.0, 2.5)))

    def test_a_far_coordinate_is_refused(self) -> None:
        with self.assertRaises(Problem):
            parse_regions([[[0, 0], [1e12, 0], [0, 1]]], "protect")

    def test_a_polygon_far_beyond_the_image_still_covers_it(self) -> None:
        polygon = (
            (-10_000_000.0, -10_000_000.0),
            (10_000_000.0, -10_000_000.0),
            (0.0, 10_000_000.0),
        )
        self.assertEqual(int(region_flags((8, 8), polygon).sum()), 64)

    def test_other_shapes_are_refused_with_the_option_name(self) -> None:
        for value in ([[1, 2, 3]], [[[1, 1], [2, 2]]], "box", [[True, 0, 1, 1]]):
            with self.subTest(value=value), self.assertRaises(Problem) as refused:
                parse_regions(value, "protect")
            self.assertIn("protect", refused.exception.message)


if __name__ == "__main__":
    unittest.main()
