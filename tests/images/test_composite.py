"""Behavior of the composite function and of its worker operation."""

import unittest
from io import BytesIO
from typing import Any

import numpy as np
from numpy.typing import NDArray
from PIL import Image

from pantry_images._composite_request import composite_operation
from pantry_images._pixels import ImageRefusal
from pantry_images._protocol import Problem
from pantry_images.composite import composite

RED = (200, 30, 40)
BLUE = (10, 20, 30)


def changed(before: Image.Image, after: Image.Image) -> set[tuple[int, int]]:
    """Return the coordinates of every pixel whose bytes differ."""
    differs = np.asarray(before) != np.asarray(after)
    if differs.ndim == 3:
        differs = differs.any(axis=2)
    ys, xs = np.nonzero(differs)
    return {(int(x), int(y)) for x, y in zip(xs, ys, strict=True)}


def inside(left: int, top: int, right: int, bottom: int) -> set[tuple[int, int]]:
    """Return the coordinates of every pixel of a box."""
    return {(x, y) for x in range(left, right) for y in range(top, bottom)}


def noise(size: tuple[int, int], mode: str = "RGB") -> Image.Image:
    """Return an image whose neighbors all differ."""
    width, height = size
    channels = len(mode)
    values = np.arange(width * height * channels, dtype=np.int64) * 37 % 251
    shape = (height, width) if channels == 1 else (height, width, channels)
    return Image.fromarray(values.reshape(shape).astype(np.uint8))


def pixels(image: Image.Image) -> NDArray[np.int64]:
    """Return the samples of an image with room for differences."""
    return np.asarray(image, dtype=np.int64)


def png(image: Image.Image) -> bytes:
    """Encode an image as the bytes that the worker receives."""
    buffer = BytesIO()
    image.save(buffer, "PNG")
    return buffer.getvalue()


def answered(data: bytes) -> Image.Image:
    """Decode an answer image."""
    image = Image.open(BytesIO(data))
    image.load()
    return image


class ExactPlacementTests(unittest.TestCase):
    def test_a_crop_put_back_changes_no_pixel(self) -> None:
        for mode in ("L", "RGB", "RGBA"):
            with self.subTest(mode=mode):
                base = noise((16, 10), mode)
                if mode == "RGBA":
                    base.putalpha(255)
                box = (3, 2, 12, 9)
                done = composite(base, base.crop(box), box=box)
                self.assertEqual(done.change["changed_pixels"], 0)
                self.assertIsNone(done.change["changed_bounds"])
                self.assertEqual(done.image.tobytes(), base.tobytes())
                self.assertFalse(done.placement.resampled)

    def test_a_protected_pixel_leaves_exactly_23_changed(self) -> None:
        # > The case of issue 139: a 6 × 4 patch at (5, 3) on a 16 × 10 canvas.
        base = Image.new("RGB", (16, 10), BLUE)
        patch = Image.new("RGB", (6, 4), RED)
        done = composite(base, patch, box=(5, 3, 11, 7), protect=((8, 4, 9, 5),))
        self.assertEqual(changed(base, done.image), inside(5, 3, 11, 7) - {(8, 4)})
        self.assertEqual(done.change["changed_pixels"], 23)
        self.assertEqual(done.change["changed_bounds"], [5, 3, 11, 7])
        self.assertEqual(done.change["outside_changed_pixels"], 0)
        self.assertEqual(done.change["allowed_pixels"], 24)
        self.assertEqual(done.change["protected_pixels"], 1)
        self.assertEqual(done.image.getpixel((5, 3)), RED)
        self.assertEqual(done.image.getpixel((8, 4)), BLUE)
        self.assertEqual(base.getpixel((5, 3)), BLUE)
        self.assertEqual(done.placement.source_box, (0, 0, 6, 4))
        self.assertEqual(done.placement.scale, (1.0, 1.0))
        self.assertFalse(done.placement.clipped)

    def test_the_patch_box_takes_a_part_of_the_patch(self) -> None:
        base = Image.new("RGB", (12, 8), BLUE)
        patch = noise((9, 7))
        done = composite(base, patch, box=(4, 2, 8, 5), patch_box=(3, 1, 7, 4))
        self.assertEqual(
            done.image.crop((4, 2, 8, 5)).tobytes(),
            patch.crop((3, 1, 7, 4)).tobytes(),
        )
        self.assertEqual(done.placement.source_box, (3, 1, 7, 4))
        self.assertEqual(changed(base, done.image), inside(4, 2, 8, 5))


class ResizeTests(unittest.TestCase):
    def test_a_box_of_twice_the_size_scales_the_patch_by_two(self) -> None:
        base = Image.new("RGB", (20, 16), BLUE)
        patch = noise((6, 4))
        done = composite(base, patch, box=(2, 3, 14, 11))
        expected = patch.resize((12, 8), Image.Resampling.LANCZOS)
        difference = np.abs(pixels(done.image.crop((2, 3, 14, 11))) - pixels(expected))
        self.assertLessEqual(int(difference.max()), 1)
        self.assertEqual(done.placement.scale, (2.0, 2.0))
        self.assertTrue(done.placement.resampled)
        self.assertLessEqual(changed(base, done.image), inside(2, 3, 14, 11))
        self.assertEqual(done.change["outside_changed_pixels"], 0)

    def test_a_transparent_edge_leaves_no_fringe_of_its_hidden_color(self) -> None:
        # > Opaque red beside transparent green. Without premultiplying, a resize
        # > would mix the green into the edge.
        patch = Image.new("RGBA", (8, 8), (0, 255, 0, 0))
        patch.paste((255, 0, 0, 255), (0, 0, 4, 8))
        base = Image.new("RGB", (20, 20), (0, 0, 0))
        for name, box, angle in (
            ("resize", (2, 2, 18, 18), 0.0),
            ("shrink", (2, 2, 7, 7), 0.0),
            ("turn", (6, 6, 14, 14), 30.0),
        ):
            with self.subTest(name):
                done = composite(base, patch, box=box, rotate=angle)
                result = pixels(done.image)
                self.assertEqual(int(result[..., 1].max()), 0)
                self.assertEqual(int(result[..., 2].max()), 0)
                self.assertGreater(int(result[..., 0].max()), 250)
                partial = (result[..., 0] > 20) & (result[..., 0] < 235)
                self.assertTrue(partial.any())

    def test_a_transparent_part_of_an_exact_patch_keeps_the_base(self) -> None:
        base = noise((10, 6))
        patch = Image.new("RGBA", (4, 3), (0, 255, 0, 0))
        patch.paste((255, 0, 0, 255), (0, 0, 2, 3))
        done = composite(base, patch, box=(3, 2, 7, 5))
        self.assertEqual(changed(base, done.image), inside(3, 2, 5, 5))
        self.assertEqual(float(done.weights[2, 6]), 0)
        self.assertEqual(float(done.weights[2, 3]), 1)

    def test_another_shape_is_refused_with_a_box_that_fits(self) -> None:
        base = Image.new("RGB", (30, 20), BLUE)
        patch = Image.new("RGB", (6, 4), RED)
        with self.assertRaises(ImageRefusal) as refused:
            composite(base, patch, box=(2, 2, 26, 10))
        self.assertIn("[8, 2, 20, 10]", str(refused.exception))
        self.assertIn("stretch: true", str(refused.exception))
        fitted = composite(base, patch, box=(8, 2, 20, 10))
        self.assertEqual(changed(base, fitted.image), inside(8, 2, 20, 10))

    def test_stretch_takes_another_shape(self) -> None:
        base = Image.new("RGB", (30, 20), BLUE)
        patch = Image.new("RGB", (6, 4), RED)
        done = composite(base, patch, box=(2, 2, 26, 10), stretch=True)
        self.assertEqual(changed(base, done.image), inside(2, 2, 26, 10))
        self.assertEqual(done.placement.scale, (4.0, 2.0))

    def test_a_pixel_of_rounding_is_no_change_of_shape(self) -> None:
        base = Image.new("L", (40, 40), 0)
        done = composite(base, Image.new("L", (30, 20), 255), box=(0, 0, 16, 10))
        self.assertEqual(done.change["changed_pixels"], 160)
        with self.assertRaises(ImageRefusal):
            composite(base, Image.new("L", (30, 20), 255), box=(0, 0, 18, 10))


class RegionLimitTests(unittest.TestCase):
    def test_a_polygon_limits_the_change(self) -> None:
        base = Image.new("RGB", (12, 12), BLUE)
        square = ((2.0, 2.0), (5.0, 2.0), (5.0, 5.0), (2.0, 5.0))
        done = composite(
            base, Image.new("RGB", (8, 8), RED), box=(0, 0, 8, 8), polygon=square
        )
        self.assertEqual(changed(base, done.image), inside(2, 2, 6, 6))

    def test_a_mask_mixes_by_its_gray_values(self) -> None:
        base = Image.new("L", (6, 2), 0)
        mask = Image.new("L", (6, 2), 0)
        mask.paste(128, (0, 0, 2, 2))
        mask.paste(255, (2, 0, 4, 2))
        done = composite(base, Image.new("L", (6, 2), 200), box=(0, 0, 6, 2), mask=mask)
        self.assertEqual(done.image.getpixel((0, 0)), 100)
        self.assertEqual(done.image.getpixel((2, 0)), 200)
        self.assertEqual(done.image.getpixel((4, 0)), 0)
        self.assertEqual(done.change["allowed_pixels"], 8)

    def test_an_empty_region_is_refused(self) -> None:
        base = Image.new("RGB", (12, 12), BLUE)
        patch = Image.new("RGB", (4, 4), RED)
        away = ((8.0, 8.0), (10.0, 8.0), (10.0, 10.0))
        with self.assertRaises(ImageRefusal) as empty_mask:
            composite(base, patch, box=(0, 0, 4, 4), mask=Image.new("L", (12, 12)))
        self.assertIn("No pixel is left", str(empty_mask.exception))
        with self.assertRaises(ImageRefusal):
            composite(base, patch, box=(0, 0, 4, 4), polygon=away)

    def test_a_feathered_edge_stays_inside_and_skips_the_protected_hole(self) -> None:
        base = Image.new("RGB", (30, 30), (0, 0, 0))
        patch = Image.new("RGB", (22, 22), (200, 200, 200))
        done = composite(
            base,
            patch,
            box=(4, 4, 26, 26),
            protect=((14, 14, 16, 16),),
            feather=4,
        )
        result = pixels(done.image)[..., 0]
        outside = np.ones((30, 30), dtype=np.bool_)
        outside[4:26, 4:26] = False
        self.assertEqual(int(result[outside].max()), 0)
        self.assertEqual(int(result[14:16, 14:16].max()), 0)
        self.assertTrue(0 < result[4, 15] < 50)
        self.assertTrue(0 < result[14, 13] < 100)
        self.assertEqual(int(result[9, 9]), 200)
        self.assertEqual(done.change["outside_changed_pixels"], 0)
        # > The report counts the region before feathering.
        self.assertEqual(done.change["allowed_pixels"], 22 * 22)

    def test_a_patch_over_the_whole_base_has_no_edge_to_feather(self) -> None:
        base = Image.new("L", (12, 9), 0)
        done = composite(
            base, Image.new("L", (12, 9), 200), box=(0, 0, 12, 9), feather=5
        )
        self.assertEqual(done.image.getextrema(), (200, 200))

    def test_opacity_takes_a_part_of_the_patch(self) -> None:
        base = Image.new("L", (6, 4), 10)
        patch = Image.new("L", (6, 4), 210)
        half = composite(base, patch, box=(0, 0, 6, 4), opacity=0.5)
        self.assertEqual(half.image.getextrema(), (110, 110))
        none = composite(base, patch, box=(0, 0, 6, 4), opacity=0)
        self.assertEqual(none.change["changed_pixels"], 0)
        self.assertEqual(none.change["allowed_pixels"], 24)


class RotationTests(unittest.TestCase):
    def test_quarter_turns_move_pixels_exactly_and_counterclockwise(self) -> None:
        base = Image.new("RGB", (14, 14), BLUE)
        patch = noise((6, 6))
        box = (4, 4, 10, 10)
        for angle, turns in ((90, 1), (180, 2), (270, 3), (-90, 3)):
            with self.subTest(angle=angle):
                done = composite(base, patch, box=box, rotate=angle)
                self.assertTrue(
                    np.array_equal(
                        np.asarray(done.image.crop(box)),
                        np.rot90(np.asarray(patch), turns),
                    )
                )
                self.assertLessEqual(changed(base, done.image), inside(*box))
                self.assertEqual(done.change["allowed_pixels"], 36)
                self.assertTrue(done.placement.resampled)
                self.assertFalse(done.placement.clipped)

    def test_a_full_turn_is_an_exact_copy(self) -> None:
        base = Image.new("RGB", (14, 14), BLUE)
        patch = noise((6, 6))
        done = composite(base, patch, box=(4, 4, 10, 10), rotate=360)
        self.assertEqual(done.image.crop((4, 4, 10, 10)).tobytes(), patch.tobytes())
        self.assertFalse(done.placement.resampled)

    def test_a_tilted_square_reaches_past_the_sides_and_leaves_the_corners(
        self,
    ) -> None:
        base = Image.new("L", (40, 40), 0)
        done = composite(
            base, Image.new("L", (16, 16), 200), box=(12, 12, 28, 28), rotate=45
        )
        self.assertEqual(done.image.getpixel((12, 12)), 0)
        self.assertEqual(done.image.getpixel((27, 27)), 0)
        self.assertEqual(done.image.getpixel((20, 10)), 200)
        self.assertEqual(done.image.getpixel((10, 20)), 200)
        self.assertEqual(done.image.getpixel((20, 20)), 200)
        self.assertFalse(done.placement.clipped)
        self.assertEqual(done.change["outside_changed_pixels"], 0)

    def test_a_turn_past_the_border_is_clipped_and_reported(self) -> None:
        base = Image.new("L", (20, 20), 0)
        done = composite(
            base, Image.new("L", (10, 10), 200), box=(0, 0, 10, 10), rotate=45
        )
        self.assertTrue(done.placement.clipped)
        self.assertEqual(done.image.size, (20, 20))
        self.assertEqual(done.image.getpixel((0, 5)), 200)
        self.assertEqual(done.change["outside_changed_pixels"], 0)

    def test_a_turned_patch_keeps_protected_pixels(self) -> None:
        base = noise((30, 30))
        patch = Image.new("RGB", (12, 12), RED)
        protect = ((14, 14, 16, 16),)
        done = composite(
            base, patch, box=(9, 9, 21, 21), rotate=33, protect=protect, feather=2
        )
        self.assertFalse(changed(base, done.image) & inside(14, 14, 16, 16))


class ModeTests(unittest.TestCase):
    def test_a_color_patch_on_a_gray_base_becomes_gray(self) -> None:
        base = Image.new("L", (6, 4), 0)
        done = composite(base, Image.new("RGB", (2, 2), RED), box=(1, 1, 3, 3))
        self.assertEqual(done.image.mode, "L")
        self.assertTrue(done.patch_converted)
        self.assertEqual(
            done.image.getpixel((1, 1)),
            Image.new("RGB", (1, 1), RED).convert("L").getpixel((0, 0)),
        )

    def test_the_result_keeps_the_mode_of_the_base(self) -> None:
        for mode in ("RGB", "RGBA"):
            with self.subTest(mode=mode):
                base = Image.new(mode, (6, 4))
                done = composite(base, Image.new("L", (2, 2), 90), box=(1, 1, 3, 3))
                self.assertEqual(done.image.mode, mode)
                self.assertFalse(done.patch_converted)
        gray = composite(
            Image.new("L", (6, 4)), Image.new("L", (2, 2), 90), box=(1, 1, 3, 3)
        )
        self.assertFalse(gray.patch_converted)


class BlendTests(unittest.TestCase):
    def test_replace_puts_a_half_transparent_crop_back_unchanged(self) -> None:
        base = noise((16, 10), "RGBA")
        box = (3, 2, 12, 9)
        done = composite(base, base.crop(box), box=box, blend_mode="replace")
        self.assertEqual(done.change["changed_pixels"], 0)
        self.assertEqual(done.placement.blend, "replace")

    def test_over_on_a_half_transparent_crop_raises_its_alpha(self) -> None:
        base = Image.new("RGBA", (4, 4), (10, 20, 30, 128))
        done = composite(base, base.crop((1, 1, 3, 3)), box=(1, 1, 3, 3))
        self.assertGreater(int(pixels(done.image)[1, 1, 3]), 128)

    def test_replace_takes_transparency_from_the_patch(self) -> None:
        base = Image.new("RGB", (4, 4), RED)
        patch = Image.new("RGBA", (2, 2), (0, 0, 0, 0))
        done = composite(base, patch, box=(1, 1, 3, 3), blend_mode="replace")
        self.assertEqual(changed(base, done.image), inside(1, 1, 3, 3))

    def test_replace_with_a_rotation_is_refused(self) -> None:
        base = Image.new("RGB", (8, 8))
        with self.assertRaises(ImageRefusal):
            composite(
                base,
                Image.new("RGB", (2, 2)),
                box=(2, 2, 4, 4),
                rotate=10,
                blend_mode="replace",
            )


class RefusalTests(unittest.TestCase):
    def test_boxes_outside_their_images_are_refused_by_name(self) -> None:
        base = Image.new("RGB", (8, 8))
        patch = Image.new("RGB", (4, 4))
        cases: list[tuple[str, str, dict[str, Any]]] = [
            ("box", "8 × 8", {"box": (6, 6, 10, 10)}),
            ("patchBox", "4 × 4", {"box": (0, 0, 4, 4), "patch_box": (2, 2, 6, 6)}),
            ("protect", "8 × 8", {"box": (0, 0, 4, 4), "protect": ((6, 6, 9, 9),)}),
        ]
        for name, size, arguments in cases:
            with self.subTest(name), self.assertRaises(ImageRefusal) as refused:
                composite(base, patch, **arguments)
            self.assertIn(name, str(refused.exception))
            self.assertIn(size, str(refused.exception))

    def test_numbers_out_of_range_are_refused(self) -> None:
        base = Image.new("RGB", (8, 8))
        patch = Image.new("RGB", (4, 4))
        cases: list[dict[str, Any]] = [
            {"rotate": float("nan")},
            {"feather": -1},
            {"opacity": 1.5},
        ]
        for arguments in cases:
            with self.subTest(arguments), self.assertRaises(ImageRefusal):
                composite(base, patch, box=(0, 0, 4, 4), **arguments)


def lifted(
    image: Image.Image, levels: int, box: tuple[int, int, int, int]
) -> tuple[Image.Image, int]:
    """Add levels to the colors of all visible pixels, as the how-to guide does.

    :param levels: Added to each color channel, in the stored values.
    :param box: Where cut off pixels count.
    :return: The brighter copy and the number of pixels that were cut off at 255.
    """
    left, top, right, bottom = box
    values = np.array(image.convert("RGBA"), dtype=np.int64)
    values[..., :3][values[..., 3] > 0] += levels
    copy = Image.fromarray(values.clip(0, 255).astype(np.uint8)).convert(image.mode)
    return copy, int((values > 255).any(axis=2)[top:bottom, left:right].sum())


class LiftedShadowTests(unittest.TestCase):
    """A brighter copy of the same image, put back softly, lifts a shadow with its grain."""

    box = (20, 0, 80, 60)
    line = (20, 28, 80, 32)

    def scan(self) -> Image.Image:
        """Return paper with two equal patches of grain, a line and transparent pixels."""
        values = np.full((60, 160, 4), 255, dtype=np.uint8)
        grain = np.where(np.indices((60, 60)).sum(axis=0) % 2, 72, 56)[..., None]
        values[:, 20:80, :3] = grain
        values[:, 90:150, :3] = grain
        values[28:32, 20:80, :3] = 20
        values[40:44, 40:60, :3] = 240
        # > One strip has a hidden color, the other one is half transparent.
        values[:4, 20:80] = (90, 80, 70, 0)
        values[4:8, 20:80, 3] = 128
        return Image.fromarray(values)

    def test_the_lift_keeps_the_contrast_of_the_grain(self) -> None:
        base = self.scan()
        patch, _ = lifted(base, 32, self.box)

        done = composite(
            base,
            patch,
            box=self.box,
            patch_box=self.box,
            protect=(self.line,),
            feather=6,
            blend_mode="replace",
        )

        before, after = pixels(base), pixels(done.image)
        full = after[12:20, 40:60, 0]
        self.assertEqual((full.mean(), full.max() - full.min()), (96, 16))
        # > On the soft edge, pixels one above the other have the same weight.
        edge = np.diff(after[12:20, 20:26, 0], axis=0)
        self.assertLessEqual(np.abs(np.abs(edge) - 16).max(), 1)
        self.assertLessEqual(changed(base, done.image), inside(*self.box))
        np.testing.assert_array_equal(after[28:32], before[28:32])
        np.testing.assert_array_equal(after[..., 3], before[..., 3])
        np.testing.assert_array_equal(after[:4], before[:4])
        self.assertLessEqual(
            np.abs(after[4:8, 40:60, :3] - before[4:8, 40:60, :3] - 32).max(), 1
        )

    def test_the_cut_off_pixels_are_counted_before_the_copy_is_placed(self) -> None:
        # > The label of 20 × 4 pixels has the value 240.
        self.assertEqual(lifted(self.scan(), 10, self.box)[1], 0)
        self.assertEqual(lifted(self.scan(), 32, self.box)[1], 80)

    def test_a_lift_of_zero_changes_nothing(self) -> None:
        base = self.scan()
        patch, clipped = lifted(base, 0, self.box)
        done = composite(
            base,
            patch,
            box=self.box,
            patch_box=self.box,
            feather=6,
            blend_mode="replace",
        )
        self.assertEqual((changed(base, done.image), clipped), (set(), 0))


class OperationTests(unittest.TestCase):
    def request(self) -> list[bytes]:
        """Return the base and the patch of the 16 × 10 case."""
        return [
            png(Image.new("RGB", (16, 10), BLUE)),
            png(Image.new("RGB", (6, 4), RED)),
        ]

    def test_answers_the_image_and_the_facts(self) -> None:
        options = {"box": [5, 3, 11, 7], "protect": [[8, 4, 9, 5]], "patchBox": None}
        outcome = composite_operation(self.request(), options)
        self.assertEqual(len(outcome.images), 1)
        self.assertEqual(outcome.result["size"], [16, 10])
        self.assertEqual(outcome.result["mode"], "RGB")
        self.assertEqual(outcome.result["change"]["changed_pixels"], 23)
        self.assertEqual(outcome.result["patch_converted"], False)
        self.assertEqual(len(outcome.result["inputs"]), 2)
        self.assertEqual(
            outcome.result["placement"],
            {
                "source_box": (0, 0, 6, 4),
                "box": (5, 3, 11, 7),
                "scale": (1.0, 1.0),
                "rotate": 0.0,
                "resampled": False,
                "clipped": False,
                "blend": "over",
            },
        )
        self.assertNotIn("shown_box", outcome.result)
        self.assertEqual(answered(outcome.images[0]).getpixel((5, 3)), RED)

    def test_the_same_request_gives_the_same_bytes(self) -> None:
        options = {
            "box": [3, 2, 12, 8],
            "rotate": 17,
            "feather": 2,
            "opacity": 0.7,
            "show": True,
        }
        first = composite_operation(self.request(), options)
        second = composite_operation(self.request(), options)
        self.assertEqual(first, second)

    def test_show_puts_the_result_beside_the_weights(self) -> None:
        outcome = composite_operation(
            self.request(), {"box": [5, 3, 11, 7], "show": True}
        )
        self.assertEqual(outcome.result["shown_box"], [0, 0, 16, 10])
        picture = answered(outcome.images[1]).convert("RGB")
        self.assertEqual(picture.size, (36, 10))
        self.assertEqual(outcome.result["picture"], {"size": [36, 10], "factor": 1.0})
        self.assertEqual(picture.getpixel((5, 3)), RED)
        self.assertEqual(picture.getpixel((20 + 5, 3)), (255, 255, 255))
        self.assertEqual(picture.getpixel((20, 0)), (0, 0, 0))

    def test_the_picture_covers_what_a_turn_reaches(self) -> None:
        images = [
            png(Image.new("L", (100, 100))),
            png(Image.new("L", (40, 4), 200)),
        ]
        outcome = composite_operation(
            images, {"box": [30, 48, 70, 52], "rotate": 90, "show": True}
        )
        left, top, right, bottom = outcome.result["shown_box"]
        self.assertTrue(top <= 30 and bottom >= 70)
        self.assertTrue(left <= 30 and right >= 70)

    def test_a_third_image_is_the_mask(self) -> None:
        mask = Image.new("L", (16, 10), 0)
        mask.paste(255, (5, 3, 6, 4))
        outcome = composite_operation(
            [*self.request(), png(mask)], {"box": [5, 3, 11, 7]}
        )
        self.assertEqual(outcome.result["change"]["changed_pixels"], 1)

    def test_a_mask_of_another_size_names_its_image(self) -> None:
        mask = png(Image.new("L", (4, 4)))
        with self.assertRaises(Problem) as refused:
            composite_operation([*self.request(), mask], {"box": [5, 3, 11, 7]})
        self.assertEqual(refused.exception.image, 2)

    def test_bad_requests_are_refused(self) -> None:
        box = [5, 3, 11, 7]
        cases: list[tuple[str, list[bytes], dict[str, Any]]] = [
            ("unknown option", self.request(), {"box": box, "size": 1}),
            ("box", self.request(), {}),
            ("received 1", self.request()[:1], {"box": box}),
            ("rotate", self.request(), {"box": box, "rotate": 361}),
            ("opacity", self.request(), {"box": box, "opacity": 2}),
            ("feather", self.request(), {"box": box, "feather": -1}),
            ("stretch", self.request(), {"box": box, "stretch": "yes"}),
            ("show", self.request(), {"box": box, "show": 1}),
            ("patchBox", self.request(), {"box": box, "patchBox": [0, 0]}),
        ]
        for text, images, options in cases:
            with self.subTest(text), self.assertRaises(Problem) as refused:
                composite_operation(images, options)
            self.assertIn(text, refused.exception.message)


if __name__ == "__main__":
    unittest.main()
