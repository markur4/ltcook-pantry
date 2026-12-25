"""Behavior of the warp that moves chosen points and holds the rest in place."""

import json
import time
import unittest
from io import BytesIO
from typing import Any

import numpy as np
from numpy.typing import NDArray
from PIL import Image

from pantry_images._pixels import ImageRefusal
from pantry_images._protocol import Outcome, Problem
from pantry_images._regions import union_flags
from pantry_images._warp_request import warp_operation
from pantry_images.warp import (
    METHODS,
    Array,
    Move,
    _Fit,
    _resample,
    warp,
    warp_picture,
)

# -- The grid of 17 × 9 pixels: a center that moves down while the corners stay.
GRID_MOVE: tuple[Move, ...] = (((8.0, 4.0), (8.0, 6.0)),)
GRID_CORNERS = ((0.0, 0.0), (16.0, 0.0), (0.0, 8.0), (16.0, 8.0))


def grid() -> Image.Image:
    """Return a 17 × 9 gray image in which every pixel has its own value."""
    values = np.arange(17 * 9, dtype=np.uint8).reshape(9, 17)
    return Image.fromarray(values, "L")


def texture(width: int, height: int, mode: str = "RGB") -> Image.Image:
    """Return an image of noise, so that any shift of a pixel shows."""
    channels = {"L": 1, "RGB": 3, "RGBA": 4}[mode]
    random = np.random.default_rng(7)
    shape = (height, width) if channels == 1 else (height, width, channels)
    values = random.integers(0, 256, shape, dtype=np.uint8)
    return Image.fromarray(values, mode)


def pixels(image: Image.Image) -> NDArray[np.int64]:
    """Return the samples of an image as integers."""
    return np.asarray(image, dtype=np.int64)


def differs(before: Image.Image, after: Image.Image) -> NDArray[np.bool_]:
    """Mark every pixel whose bytes differ."""
    difference = pixels(before) != pixels(after)
    return difference.any(axis=2) if difference.ndim == 3 else difference


def png(image: Image.Image) -> bytes:
    buffer = BytesIO()
    image.save(buffer, "PNG")
    return buffer.getvalue()


def request(image: Image.Image, **options: Any) -> Outcome:
    """Call the operation as the worker does, with options read from JSON."""
    return warp_operation([png(image)], json.loads(json.dumps(options)))


class MoveTests(unittest.TestCase):
    def test_moves_that_stay_in_place_keep_every_byte(self) -> None:
        image = texture(23, 17, "RGBA")
        for method in METHODS:
            warped = warp(image, moves=(((5.0, 5.0), (5.0, 5.0)),), method=method)
            self.assertEqual(warped.image.tobytes(), image.tobytes())
            self.assertEqual(warped.change["changed_pixels"], 0)
            self.assertEqual(warped.largest_move.length, 0)
            self.assertEqual(warped.landmark_error, 0)

    def test_the_center_of_a_grid_moves_while_corners_and_edges_stay(self) -> None:
        image = grid()
        before = pixels(image)
        for method in METHODS:
            with self.subTest(method):
                warped = warp(
                    image,
                    moves=GRID_MOVE,
                    anchors=GRID_CORNERS,
                    method=method,
                    interpolation="nearest",
                )
                after = pixels(warped.image)
                self.assertEqual(after[6, 8], before[4, 8])
                self.assertNotEqual(after[4, 8], before[4, 8])
                np.testing.assert_array_equal(after[[0, -1]], before[[0, -1]])
                np.testing.assert_array_equal(after[:, [0, -1]], before[:, [0, -1]])
                self.assertEqual(warped.change["outside_changed_pixels"], 0)
                self.assertEqual(warped.largest_move.length, 2)
                self.assertEqual(warped.largest_move.to, (8, 6))
                self.assertLess(warped.landmark_error, 1e-6)
                self.assertEqual(warped.out_of_image_samples, 0)

    def test_a_subpixel_move_lands_where_it_should(self) -> None:
        image = texture(64, 48)
        moves: tuple[Move, ...] = (
            ((20.25, 20.5), (22.6, 21.15)),
            ((40.0, 30.0), (39.7, 27.45)),
        )
        for method in METHODS:
            with self.subTest(method):
                warped = warp(image, moves=moves, method=method)
                self.assertLess(warped.landmark_error, 1e-6)
                self.assertEqual(warped.moves, 2)
                self.assertGreater(warped.control_points, 2)

    def test_both_methods_carry_a_drawn_point_to_its_destination(self) -> None:
        image = Image.new("L", (41, 31), 0)
        image.paste(255, (14, 14, 17, 17))
        for method in METHODS:
            with self.subTest(method):
                warped = warp(
                    image, moves=(((15.0, 15.0), (25.0, 18.0)),), method=method
                )
                after = pixels(warped.image)
                self.assertEqual(after[18, 25], 255)
                self.assertEqual(after[15, 15], 0)

    def test_pixels_outside_the_box_keep_their_bytes(self) -> None:
        image = texture(50, 40)
        for method in METHODS:
            with self.subTest(method):
                warped = warp(
                    image,
                    moves=(((20.0, 18.0), (24.0, 21.0)),),
                    box=(10, 8, 36, 32),
                    method=method,
                )
                changed = differs(image, warped.image)
                self.assertGreater(int(changed.sum()), 0)
                changed[9:31, 11:35] = False
                self.assertEqual(int(changed.sum()), 0)
                self.assertEqual(warped.change["outside_changed_pixels"], 0)
                self.assertEqual(warped.change["allowed_pixels"], 26 * 24)

    def test_protected_pixels_keep_their_bytes(self) -> None:
        image = texture(50, 40)
        line = (30, 0, 31, 40)
        triangle = ((5.0, 30.0), (15.0, 30.0), (5.0, 36.0))
        for method in METHODS:
            with self.subTest(method):
                warped = warp(
                    image,
                    moves=(((18.0, 18.0), (25.0, 20.0)),),
                    protect=(line, triangle),
                    method=method,
                )
                changed = differs(image, warped.image)
                self.assertGreater(int(changed.sum()), 0)
                self.assertFalse(changed[:, 30].any())
                self.assertFalse(changed[30, 5:16].any())
                self.assertFalse(changed[30:37, 5].any())
                flags = union_flags(image.size, (line, triangle))
                self.assertEqual(warped.change["protected_pixels"], int(flags.sum()))

    def test_a_protected_polygon_may_reach_far_beyond_the_image(self) -> None:
        image = texture(30, 30)
        band = ((-1e5, 20.0), (1e5, 20.0), (1e5, 24.0), (-1e5, 24.0))
        warped = warp(image, moves=(((10.0, 10.0), (14.0, 12.0)),), protect=(band,))
        self.assertFalse(differs(image, warped.image)[20:25].any())

    def test_a_transparent_edge_gets_no_color_fringe(self) -> None:
        # > Opaque red beside transparent pixels that hide a green color.
        values = np.zeros((32, 40, 4), dtype=np.uint8)
        values[:, :20] = (200, 0, 0, 255)
        values[:, 20:] = (0, 255, 0, 0)
        image = Image.fromarray(values, "RGBA")
        for method in METHODS:
            for interpolation in ("cubic", "linear"):
                with self.subTest(method=method, interpolation=interpolation):
                    warped = warp(
                        image,
                        moves=(((20.0, 16.0), (24.4, 16.0)),),
                        method=method,
                        interpolation=interpolation,
                    )
                    after = pixels(warped.image)
                    seen = after[..., 3] > 0
                    self.assertTrue((np.abs(after[seen, 0] - 200) <= 1).all())
                    self.assertEqual(int(after[seen, 1].max()), 0)

    def test_the_same_call_gives_the_same_bytes(self) -> None:
        image = texture(80, 60, "RGBA")
        options: dict[str, Any] = {
            "moves": [{"from": [30, 30], "to": [36.5, 33]}],
            "anchors": [[60, 20]],
        }
        for method in METHODS:
            with self.subTest(method):
                first = request(image, method=method, **options)
                second = request(image, method=method, **options)
                self.assertEqual(first.images[0], second.images[0])

    def test_a_large_box_is_warped_in_time(self) -> None:
        image = texture(4000, 3000)
        moves: tuple[Move, ...] = tuple(
            (
                (300.0 + 450 * column, 400.0 + 320 * row),
                (312.5 + 450 * column, 407.25 + 320 * row),
            )
            for column in range(8)
            for row in range(8)
        )
        anchors = tuple((150.0 + 14 * index, 2900.0) for index in range(256))
        for method in METHODS:
            with self.subTest(method):
                started = time.monotonic()
                warped = warp(image, moves=moves, anchors=anchors, method=method)
                seconds = time.monotonic() - started
                self.assertLess(seconds, 40)
                self.assertLess(warped.landmark_error, 0.1)
                self.assertEqual(warped.change["outside_changed_pixels"], 0)


class SamplingTests(unittest.TestCase):
    def test_changed_pixels_that_read_beyond_the_border_are_counted(self) -> None:
        # > A fold-free warp with a fixed edge never reads there, so the shift is
        # > given by hand: every pixel reads two columns to its left.
        image = texture(12, 10)

        def left(cols: Array, rows: Array) -> Array:
            shift = np.zeros((2, len(rows), len(cols)))
            shift[0] = -2
            return shift

        fit = _Fit(left, (-2.0, 0.0, 9.0, 9.0), 0.0)
        protected = np.zeros((10, 12), dtype=np.bool_)
        protected[0] = True
        layer, _, outside = _resample(image, fit, (0, 0, 12, 10), protected, 0)
        self.assertEqual(outside, 2 * 9)
        np.testing.assert_array_equal(pixels(layer)[:, 0], pixels(image)[:, 0])


class RefusalTests(unittest.TestCase):
    def refusal(self, **arguments: Any) -> str:
        with self.assertRaises(ImageRefusal) as caught:
            warp(texture(32, 24), **arguments)
        return str(caught.exception)

    def test_conflicting_points_are_refused_and_named(self) -> None:
        onto_anchor = self.refusal(
            moves=(((8.0, 8.0), (12.0, 8.0)),), anchors=((12.0, 8.0),)
        )
        self.assertIn("move 1 from (8, 8) to (12, 8)", onto_anchor)
        self.assertIn("anchor 1 at (12, 8)", onto_anchor)
        two = self.refusal(
            moves=(((8.0, 8.0), (12.0, 8.0)), ((20.0, 8.0), (12.25, 8.0)))
        )
        self.assertIn("move 2", two)
        edge = self.refusal(moves=(((8.0, 8.0), (8.0, 0.0)),))
        self.assertIn("edge of the box", edge)
        protected = self.refusal(
            moves=(((8.0, 8.0), (12.0, 8.0)),), protect=((10, 6, 14, 10),)
        )
        self.assertIn("protected pixel", protected)

    def test_a_point_outside_the_box_is_refused_and_named(self) -> None:
        move = self.refusal(moves=(((8.0, 8.0), (30.0, 8.0)),), box=(0, 0, 20, 20))
        self.assertIn("to (30, 8)", move)
        self.assertIn("[0, 0, 20, 20]", move)
        anchor = self.refusal(moves=(((8.0, 8.0), (9.0, 8.0)),), anchors=((31.5, 2.0),))
        self.assertIn("anchor 1 at (31.5, 2)", anchor)

    def test_a_fold_is_refused_and_located(self) -> None:
        # > Two points that swap their places turn the image between them over.
        swap: tuple[Move, ...] = (
            ((10.0, 12.0), (20.0, 12.0)),
            ((20.0, 12.0), (10.0, 12.0)),
        )
        for method in METHODS:
            with self.subTest(method):
                message = self.refusal(moves=swap, method=method)
                self.assertRegex(message, r"folds .* near \([\d.]+, [\d.]+\)")

    def test_a_box_without_an_inside_cannot_move(self) -> None:
        message = self.refusal(moves=(((0.0, 0.0), (0.25, 0.0)),), box=(0, 0, 8, 2))
        self.assertIn("3 × 3", message)

    def test_the_counts_of_points_are_bounded(self) -> None:
        self.assertIn("1 to 64 moves", self.refusal(moves=()))
        self.assertIn(
            "256 anchors",
            self.refusal(
                moves=(((8.0, 8.0), (9.0, 8.0)),), anchors=((1.0, 1.0),) * 257
            ),
        )


class PictureTests(unittest.TestCase):
    def test_small_boxes_are_enlarged_and_large_ones_shrunk_to_fit(self) -> None:
        for size, layout in (((17, 9), "stacked"), ((1800, 2000), "side")):
            with self.subTest(size=size):
                image = texture(*size)
                warped = warp(image, moves=GRID_MOVE, anchors=GRID_CORNERS)
                picture, scale, found = warp_picture(
                    image, warped, moves=GRID_MOVE, anchors=GRID_CORNERS
                )
                self.assertEqual(found, layout)
                self.assertLessEqual(max(picture.size), 1568)
                self.assertEqual(scale > 1, size[0] < 100)


class OperationTests(unittest.TestCase):
    def test_answers_the_facts_the_image_and_the_picture(self) -> None:
        outcome = request(
            grid(),
            moves=[{"from": [8, 4], "to": [8, 6]}],
            anchors=[[0, 0], [16, 0], [0, 8], [16, 8]],
            interpolation="nearest",
            show=True,
        )
        facts = outcome.result["warp"]
        self.assertEqual(facts["method"], "smooth")
        self.assertEqual(facts["moves"], 1)
        self.assertEqual(facts["largest_move"], {"length": 2.0, "to": [8.0, 6.0]})
        self.assertEqual(facts["out_of_image_samples"], 0)
        self.assertIn("picture_scale", facts)
        self.assertEqual(outcome.result["change"]["outside_changed_pixels"], 0)
        self.assertEqual(len(outcome.images), 2)
        with Image.open(BytesIO(outcome.images[0])) as written:
            self.assertEqual(written.size, (17, 9))

    def test_answers_one_image_without_show(self) -> None:
        outcome = request(grid(), moves=[{"from": [8, 4], "to": [8, 6]}])
        self.assertEqual(len(outcome.images), 1)
        self.assertNotIn("picture", outcome.result)

    def test_refuses_options_of_another_shape(self) -> None:
        move = {"from": [8, 4], "to": [8, 6]}
        for options in (
            {},
            {"moves": [{"from": [8, 4]}]},
            {"moves": [{"from": [8, 4], "to": [8]}]},
            {"moves": [move], "anchors": [[1]]},
            {"moves": [move], "method": "affine"},
            {"moves": [move], "interpolation": "lanczos"},
            {"moves": [move], "show": 1},
            {"moves": [move], "feather": 2},
        ):
            with self.subTest(options), self.assertRaises(Problem):
                request(grid(), **options)
        with self.assertRaises(Problem):
            warp_operation([png(grid()), png(grid())], {"moves": [move]})


if __name__ == "__main__":
    unittest.main()
