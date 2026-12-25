"""Behavior of the transfer of fine detail from a source into a base."""

import unittest
from io import BytesIO
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray
from PIL import Image

from pantry_images._detail_request import transfer_detail_operation
from pantry_images._pixels import ImageRefusal
from pantry_images._protocol import Problem
from pantry_images.detail import transfer_detail


def array(image: Image.Image) -> NDArray[np.int64]:
    """Return the samples of an image with room for differences."""
    return np.asarray(image, dtype=np.int64)


def gray(samples: NDArray[Any]) -> Image.Image:
    """Make a gray image of the samples."""
    return Image.fromarray(samples.astype(np.uint8), "L")


def color(samples: NDArray[Any]) -> Image.Image:
    """Make an RGB or RGBA image of the samples."""
    mode = "RGB" if samples.shape[2] == 3 else "RGBA"
    return Image.fromarray(samples.astype(np.uint8), mode)


def stripes(width: int, height: int, even: int, odd: int) -> Image.Image:
    """Make gray columns that alternate between two values."""
    samples = np.full((height, width), even)
    samples[:, 1::2] = odd
    return gray(samples)


def noise(width: int, height: int, seed: int, channels: int = 3) -> Image.Image:
    """Make a textured image of seeded random values from 60 to 199."""
    random = np.random.default_rng(seed)
    if channels == 1:
        return gray(random.integers(60, 200, (height, width)))
    return color(random.integers(60, 200, (height, width, channels)))


def png(image: Image.Image) -> bytes:
    """Encode an image as the bytes that the worker receives."""
    buffer = BytesIO()
    image.save(buffer, "PNG")
    return buffer.getvalue()


def registration(facts: dict[str, object]) -> dict[str, Any]:
    """Return the registration check of a transfer that has one."""
    return cast("dict[str, Any]", facts["registration"])


class ArithmeticTests(unittest.TestCase):
    def test_half_the_stripes_of_the_source_lie_on_a_flat_base(self) -> None:
        # > The case of issue 141. The source is wider than the base, so that the
        # > blur of the source sees its own stripes beyond the base's edges.
        base = Image.new("L", (32, 16), 160)
        result = transfer_detail(
            base,
            stripes(64, 16, 72, 88),
            offset=(16, 0),
            mode="add",
            strength=0.5,
            radius=3,
        )
        samples = array(result.image)
        self.assertEqual(set(samples[:, 0::2].ravel().tolist()), {156})
        self.assertEqual(set(samples[:, 1::2].ravel().tolist()), {164})
        self.assertEqual(float(samples.mean()), 160)
        self.assertEqual(result.facts["texture_before"], 0)
        # > The edges of the base reflect, so the spread of the result is only close.
        self.assertAlmostEqual(cast(float, result.facts["texture_after"]), 4, delta=0.3)
        self.assertEqual(result.facts["texture_source"], 8)
        self.assertEqual(result.facts["texture_left"], 0)
        self.assertEqual(result.facts["clipped_samples"], 0)
        self.assertIsNone(result.facts["registration"])

    def test_a_fine_radius_names_the_grain_that_stays_behind(self) -> None:
        base = Image.new("L", (32, 16), 160)
        result = transfer_detail(
            base, stripes(64, 16, 72, 88), offset=(16, 0), radius=3, fine_radius=1
        )
        left = cast(float, result.facts["texture_left"])
        # > Stripes one pixel wide lie almost wholly below a blur of 1 pixel.
        self.assertGreater(left, cast(float, result.facts["texture_source"]))
        self.assertGreater(left, 5)

    def test_a_fraction_of_the_offset_mixes_neighboring_source_pixels(self) -> None:
        base = Image.new("L", (32, 16), 160)
        result = transfer_detail(
            base,
            stripes(64, 16, 72, 88),
            offset=(16.25, 0),
            mode="add",
            radius=3,
        )
        samples = array(result.image)
        # > A quarter of the way from 72 to 88 is 76, which is 4 below the mean.
        self.assertEqual(set(samples[:, 0::2].ravel().tolist()), {156})
        self.assertEqual(set(samples[:, 1::2].ravel().tolist()), {164})

    def test_a_flat_source_changes_nothing_on_a_flat_base(self) -> None:
        base = Image.new("RGB", (20, 12), (90, 130, 170))
        result = transfer_detail(base, Image.new("RGB", (20, 12), (7, 200, 30)))
        self.assertEqual(result.image.tobytes(), base.tobytes())
        self.assertEqual(result.change["changed_pixels"], 0)
        self.assertEqual(result.facts["drift"], 0)

    def test_replacing_with_a_flat_source_removes_the_texture(self) -> None:
        base = stripes(64, 16, 150, 170)
        result = transfer_detail(
            base, Image.new("L", (64, 16), 30), box=(16, 4, 48, 12), radius=3
        )
        self.assertEqual(set(array(result.image)[4:12, 16:48].ravel().tolist()), {160})
        self.assertEqual(result.facts["texture_before"], 10)
        # > Only the stripes beside the box still reach into the blur of its edge.
        self.assertLess(cast(float, result.facts["texture_after"]), 0.5)
        self.assertEqual(result.change["changed_bounds"], [16, 4, 48, 12])
        self.assertEqual(result.change["outside_changed_pixels"], 0)

    def test_replacing_with_the_base_itself_changes_nothing(self) -> None:
        base = noise(24, 18, seed=1)
        result = transfer_detail(base, base, channels="color")
        self.assertEqual(result.image.tobytes(), base.tobytes())

    def test_a_fine_radius_moves_only_the_band_between_the_radii(self) -> None:
        base = Image.new("L", (32, 16), 160)
        result = transfer_detail(
            base,
            stripes(64, 16, 72, 88),
            offset=(16, 0),
            mode="add",
            radius=6,
            fine_radius=3,
        )
        # > Stripes one pixel wide are gone after a blur of 3, so the band lacks them.
        self.assertEqual(result.image.tobytes(), base.tobytes())

    def test_clipped_samples_are_counted(self) -> None:
        base = Image.new("RGB", (32, 8), (250, 250, 250))
        result = transfer_detail(
            base,
            stripes(64, 8, 72, 88),
            offset=(16, 0),
            mode="add",
            strength=4,
            radius=3,
        )
        # > Every second column goes to 282: 16 columns, 8 rows, 3 channels.
        self.assertEqual(result.facts["clipped_samples"], 16 * 8 * 3)
        self.assertEqual(result.image.getpixel((1, 0)), (255, 255, 255))


class ColorTests(unittest.TestCase):
    def test_luminance_keeps_the_base_colors_under_a_colored_source(self) -> None:
        random = np.random.default_rng(3)
        grain = random.integers(-20, 21, (48, 48, 1))
        base = color(np.array((90, 130, 170)) + random.integers(-5, 6, (48, 48, 1)))
        source = color(np.array((220, 40, 30)) + grain)
        result = transfer_detail(base, source)
        before = array(base).mean(axis=(0, 1))
        after = array(result.image).mean(axis=(0, 1))
        for channel in range(3):
            self.assertAlmostEqual(float(after[channel]), float(before[channel]), 0)
        self.assertLess(cast(float, result.facts["drift"]), 1)

    def test_color_moves_each_channel_and_luminance_moves_all_alike(self) -> None:
        base = Image.new("RGB", (32, 8), (160, 160, 160))
        samples = np.full((8, 64, 3), 80)
        samples[:, 0::2, 0] = 72
        samples[:, 1::2, 0] = 88
        source = color(samples)
        own = transfer_detail(
            base, source, offset=(16, 0), mode="add", radius=3, channels="color"
        )
        self.assertEqual(own.image.getpixel((0, 0)), (152, 160, 160))
        self.assertEqual(own.image.getpixel((1, 0)), (168, 160, 160))
        shared = transfer_detail(base, source, offset=(16, 0), mode="add", radius=3)
        # > The red swing of 8 is a brightness swing of 0.299 × 8.
        self.assertEqual(shared.image.getpixel((0, 0)), (158, 158, 158))
        self.assertEqual(shared.image.getpixel((1, 0)), (162, 162, 162))

    def test_gray_and_color_images_work_together(self) -> None:
        plain = stripes(64, 8, 72, 88)
        for channels in ("luminance", "color"):
            colored = transfer_detail(
                Image.new("RGB", (32, 8), (100, 160, 200)),
                plain,
                offset=(16, 0),
                mode="add",
                radius=3,
                channels=channels,
            )
            self.assertEqual(colored.image.getpixel((0, 0)), (92, 152, 192))
            grayed = transfer_detail(
                Image.new("L", (32, 8), 160),
                plain.convert("RGB"),
                offset=(16, 0),
                mode="add",
                radius=3,
                channels=channels,
            )
            self.assertEqual(grayed.image.mode, "L")
            self.assertEqual(grayed.image.getpixel((0, 0)), 152)

    def test_alpha_stays_and_transparent_pixels_keep_their_bytes(self) -> None:
        samples = np.array(noise(20, 20, seed=4, channels=4))
        samples[5:8, 5:8, 3] = 0
        base = color(samples)
        result = transfer_detail(base, noise(20, 20, seed=5), feather=3)
        after = np.asarray(result.image)
        self.assertTrue(np.array_equal(after[..., 3], samples[..., 3]))
        self.assertTrue(np.array_equal(after[5:8, 5:8], samples[5:8, 5:8]))
        self.assertGreater(cast(int, result.change["changed_pixels"]), 0)


class RegionTests(unittest.TestCase):
    def test_a_protected_border_keeps_its_bytes(self) -> None:
        base = noise(32, 24, seed=1)
        border = ((0, 0, 32, 2), (0, 22, 32, 24), (0, 0, 2, 24), (30, 0, 32, 24))
        for feather in (0, 4):
            result = transfer_detail(
                base, noise(32, 24, seed=2), protect=border, feather=feather
            )
            differs = (array(base) != array(result.image)).any(axis=2)
            self.assertEqual(int(differs.sum() - differs[2:22, 2:30].sum()), 0)
            self.assertGreater(int(differs.sum()), 100)
            self.assertEqual(result.change["protected_pixels"], 32 * 24 - 28 * 20)
            self.assertEqual(result.change["outside_changed_pixels"], 0)

    def test_a_polygon_and_a_mask_limit_the_edit(self) -> None:
        base = noise(16, 16, seed=1, channels=1)
        mask = Image.new("L", (16, 16), 0)
        mask.paste(255, (0, 0, 16, 8))
        result = transfer_detail(
            base,
            noise(16, 16, seed=2, channels=1),
            polygon=((4, 4), (11, 4), (11, 11), (4, 11)),
            mask=mask,
        )
        self.assertEqual(result.change["allowed_pixels"], 8 * 4)
        self.assertEqual(result.change["outside_changed_pixels"], 0)
        self.assertEqual(result.bounds, (4, 4, 12, 8))

    def test_an_empty_region_is_refused(self) -> None:
        base = noise(16, 16, seed=1)
        with self.assertRaisesRegex(ImageRefusal, "no pixel that can change"):
            transfer_detail(base, base, box=(2, 2, 6, 6), protect=((0, 0, 8, 8),))

    def test_a_source_too_small_for_the_offset_is_refused(self) -> None:
        base = noise(32, 32, seed=1)
        with self.assertRaises(ImageRefusal) as refused:
            transfer_detail(base, base, offset=(4, 0))
        self.assertIn("it needs the source box [4, 0, 36, 32]", str(refused.exception))
        with self.assertRaisesRegex(ImageRefusal, r"\[-1, 0, 32, 32\]"):
            transfer_detail(base, base, offset=(-0.5, 0))

    def test_settings_out_of_range_are_refused(self) -> None:
        base = noise(8, 8, seed=1)
        for settings in (
            {"radius": 0},
            {"radius": 65},
            {"fine_radius": 2},
            {"fine_radius": -1},
            {"strength": 5},
            {"feather": -1},
            {"mode": "multiply"},
            {"channels": "alpha"},
            {"offset": (float("nan"), 0.0)},
        ):
            with self.subTest(settings=settings), self.assertRaises(ImageRefusal):
                transfer_detail(base, base, **cast("dict[str, Any]", settings))


class RegistrationTests(unittest.TestCase):
    def test_the_right_offset_matches_best(self) -> None:
        base = noise(48, 48, seed=6)
        found = registration(transfer_detail(base, base).facts)
        self.assertEqual(found["best_shift"], [0, 0])
        self.assertEqual(found["best_correlation"], 1)
        self.assertEqual(found["given_correlation"], 1)

    def test_an_offset_that_is_one_pixel_off_is_reported(self) -> None:
        base = noise(48, 48, seed=6)
        found = registration(
            transfer_detail(base, base, offset=(1, 0), box=(8, 8, 40, 40)).facts
        )
        self.assertEqual(found["best_shift"], [-1, 0])
        self.assertGreater(found["best_correlation"], 0.99)
        self.assertLess(found["given_correlation"], 0.5)

    def test_a_shift_is_found_where_the_source_ends_at_the_region(self) -> None:
        samples = np.array(noise(50, 48, seed=7, channels=1))
        base = gray(samples[:, 2:50])
        # > The source starts where the base does, 2 columns to the left of its match.
        found = registration(transfer_detail(base, gray(samples[:, 0:48])).facts)
        self.assertEqual(found["best_shift"], [2, 0])
        # > The borders reflect differently, so the match is close and not exact.
        self.assertGreater(found["best_correlation"], 0.9)


class OperationTests(unittest.TestCase):
    def test_the_same_request_gives_the_same_bytes(self) -> None:
        payloads = [png(noise(40, 30, seed=1)), png(noise(40, 30, seed=2))]
        options = {"box": [4, 4, 30, 20], "feather": 3, "offset": [0.5, 0.5]}
        first = transfer_detail_operation(payloads, {**options, "show": True})
        second = transfer_detail_operation(payloads, {**options, "show": True})
        self.assertEqual(first.images, second.images)
        self.assertEqual(first.result, second.result)
        self.assertEqual(len(first.images), 2)
        self.assertEqual(first.result["detail"]["offset"], [0.5, 0.5])
        self.assertEqual(len(first.result["inputs"]), 2)
        with Image.open(BytesIO(first.images[0])) as edited:
            self.assertEqual(edited.size, (40, 30))
        with Image.open(BytesIO(first.images[1])) as picture:
            # > The region with 8 pixels around it, twice, beside each other.
            self.assertGreaterEqual(picture.width, 2 * 34)

    def test_the_third_image_is_the_mask(self) -> None:
        mask = Image.new("L", (16, 16), 0)
        mask.paste(255, (0, 0, 4, 16))
        payloads = [png(noise(16, 16, seed=1)), png(noise(16, 16, seed=2)), png(mask)]
        outcome = transfer_detail_operation(payloads, {})
        self.assertEqual(outcome.result["change"]["allowed_pixels"], 64)
        self.assertEqual(len(outcome.images), 1)

    def test_a_long_narrow_region_still_gives_a_picture(self) -> None:
        payloads = [png(noise(2, 4_000, seed=1)), png(noise(2, 4_000, seed=2))]
        outcome = transfer_detail_operation(payloads, {"show": True})
        self.assertLessEqual(max(outcome.result["picture"]["size"]), 1_568)

    def test_bad_requests_are_refused(self) -> None:
        image = png(noise(8, 8, seed=1))
        with self.assertRaisesRegex(Problem, "received 1"):
            transfer_detail_operation([image], {})
        with self.assertRaisesRegex(Problem, "unknown option: blur"):
            transfer_detail_operation([image, image], {"blur": 2})
        with self.assertRaisesRegex(Problem, "offset"):
            transfer_detail_operation([image, image], {"offset": [1]})
        with self.assertRaisesRegex(Problem, "not a readable image") as refused:
            transfer_detail_operation([image, b"salt"], {})
        self.assertEqual(refused.exception.image, 1)


if __name__ == "__main__":
    unittest.main()
