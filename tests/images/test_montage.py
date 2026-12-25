"""Tests of montage geometry, pixel preservation and allocation limits."""

import json
import unittest
from dataclasses import FrozenInstanceError, asdict
from typing import Any, cast
from unittest.mock import patch

from PIL import Image

from pantry_images.montage import (
    MAX_LABEL_LENGTH,
    MAX_PANELS,
    EmptyPanelRefusal,
    Panel,
    PixelBudgetRefusal,
    canvas_size,
    montage,
)


class MontageTests(unittest.TestCase):
    def test_row_preserves_rgba_and_pads_unequal_heights(self):
        first = Image.new("RGBA", (2, 1))
        first.putdata([(17, 91, 4, 0), (12, 45, 98, 127)])
        second = Image.new("RGBA", (1, 2), (50, 60, 70, 255))
        original = (first.tobytes(), second.tobytes())

        result = montage([Panel(first), Panel(second)])
        self.assertEqual(result.image.mode, "RGBA")
        self.assertEqual(result.image.size, (3, 2))
        self.assertEqual(
            [panel.output_box for panel in result.panels],
            [(0, 0, 2, 1), (2, 0, 3, 2)],
        )
        self.assertEqual(
            result.image.tobytes(),
            bytes(
                [
                    17,
                    91,
                    4,
                    0,
                    12,
                    45,
                    98,
                    127,
                    50,
                    60,
                    70,
                    255,
                    0,
                    0,
                    0,
                    0,
                    0,
                    0,
                    0,
                    0,
                    50,
                    60,
                    70,
                    255,
                ]
            ),
        )
        self.assertEqual((first.tobytes(), second.tobytes()), original)

    def test_column_converts_l_and_rgb(self):
        first = Image.new("L", (1, 2), 80)
        second = Image.new("RGB", (2, 1), (20, 40, 60))

        result = montage([Panel(first), Panel(second)], layout="column")
        self.assertEqual(result.image.size, (2, 3))
        self.assertEqual(
            [panel.output_box for panel in result.panels],
            [(0, 0, 1, 2), (0, 2, 2, 3)],
        )
        self.assertEqual(result.image.getpixel((0, 1)), (80, 80, 80, 255))
        self.assertEqual(result.image.getpixel((1, 1)), (0, 0, 0, 0))
        self.assertEqual(result.image.getpixel((1, 2)), (20, 40, 60, 255))
        self.assertEqual(first.mode, "L")
        self.assertEqual(second.mode, "RGB")

    def test_grid_is_row_major_with_independent_column_and_row_sizes(self):
        panels = [
            Panel(Image.new("RGB", size, (index, 0, 0)))
            for index, size in enumerate([(2, 3), (3, 1), (1, 2), (4, 4), (2, 1)], 1)
        ]
        default = montage(panels, layout="grid")
        self.assertEqual(default.image.size, (8, 7))
        self.assertEqual(
            [panel.output_box for panel in default.panels],
            [(0, 0, 2, 3), (4, 0, 7, 1), (7, 0, 8, 2), (0, 3, 4, 7), (4, 3, 6, 4)],
        )
        explicit = montage(panels, layout="grid", columns=2)
        self.assertEqual(explicit.image.size, (6, 8))
        self.assertEqual(
            [panel.output_box for panel in explicit.panels],
            [(0, 0, 2, 3), (2, 0, 5, 1), (0, 3, 1, 5), (2, 3, 6, 7), (0, 7, 2, 8)],
        )
        for result in (default, explicit):
            for source, metadata in zip(panels, result.panels, strict=True):
                self.assertEqual(
                    result.image.crop(metadata.output_box).tobytes(),
                    source.image.convert("RGBA").tobytes(),
                )
        self.assertEqual(explicit.image.getpixel((2, 7)), (0, 0, 0, 0))

    def test_shared_box_and_panel_boxes_select_exact_half_open_regions(self):
        first = Image.new("RGBA", (4, 3))
        first.putdata([(value, 50, 100, 0) for value in range(12)])
        second = Image.new("RGB", (3, 3))
        second.putdata([(value, 40, 80) for value in range(9)])
        shared_box = (1, 1, 3, 3)

        shared = montage([Panel(first), Panel(second)], box=shared_box)
        self.assertEqual(
            [panel.source_box for panel in shared.panels], [shared_box] * 2
        )
        self.assertEqual(shared.image.size, (4, 2))
        self.assertEqual(
            shared.image.crop(shared.panels[0].output_box).tobytes(),
            first.crop(shared_box).tobytes(),
        )
        self.assertEqual(
            shared.image.crop(shared.panels[1].output_box).tobytes(),
            second.crop(shared_box).convert("RGBA").tobytes(),
        )

        individual = montage(
            [
                Panel(first, box=(0, 1, 2, 3)),
                Panel(second, box=(2, 0, 3, 3)),
            ]
        )
        self.assertEqual(
            [panel.source_box for panel in individual.panels],
            [(0, 1, 2, 3), (2, 0, 3, 3)],
        )
        self.assertEqual(individual.image.size, (3, 3))
        self.assertEqual(individual.image.getpixel((0, 0)), (4, 50, 100, 0))
        self.assertEqual(individual.image.getpixel((2, 2)), (8, 40, 80, 255))

    def test_single_scaled_crop_has_source_and_output_coordinates(self):
        image = Image.new("RGB", (7, 5), "blue")
        image.paste("red", (1, 1, 5, 3))
        crop = (1, 1, 5, 3)
        for scale, size in ((2, (8, 4)), (0.5, (2, 1))):
            with self.subTest(scale=scale):
                result = montage([Panel(image, box=crop)], scale=scale)
                self.assertEqual(result.image.size, size)
                self.assertEqual(result.panels[0].source_box, crop)
                self.assertEqual(result.panels[0].output_box, (0, 0, *size))
                self.assertEqual(
                    result.image.tobytes(),
                    Image.new("RGBA", size, "red").tobytes(),
                )

    def test_caption_expands_cell_without_covering_image(self):
        image = Image.new("RGBA", (2, 2), (7, 8, 9, 0))
        label = "Map revision 1"
        result = montage([Panel(image, label), Panel(image, "2")])
        first, second = result.panels
        self.assertEqual(first.output_box, (0, 0, 2, 2))
        self.assertGreater(second.output_box[0], 2)
        self.assertGreater(result.image.height, 2)

        for metadata in result.panels:
            self.assertEqual(
                result.image.crop(metadata.output_box).tobytes(),
                image.tobytes(),
            )
        caption = result.image.crop((0, 2, second.output_box[0], result.image.height))
        self.assertEqual(caption.getpixel((0, 0)), (255, 255, 255, 255))
        self.assertLess(min(caption.convert("L").tobytes()), 128)
        self.assertEqual(caption.getchannel("A").getextrema(), (255, 255))
        self.assertEqual(
            json.loads(json.dumps(asdict(first))),
            {
                "label": label,
                "source_box": [0, 0, 2, 2],
                "output_box": [0, 0, 2, 2],
            },
        )

    def test_grid_rows_account_for_caption_height(self):
        image = Image.new("RGB", (1, 1), "red")
        labeled = Panel(image, "Caf\u00e9")
        unlabeled = Panel(image)
        single = montage([labeled])
        grid = montage([labeled, unlabeled, unlabeled], layout="grid", columns=2)
        self.assertEqual(grid.panels[0].label, labeled.label)
        self.assertEqual(grid.panels[1].output_box[0], single.image.width)
        self.assertEqual(grid.panels[2].output_box[1], single.image.height)

    def test_captions_share_one_baseline(self):
        image = Image.new("RGB", (60, 4), "red")
        # > None of these letters reaches below the baseline, and only some are tall.
        labels = ("source", "base", "Caf\u00e9", "\u00c9")
        result = montage([Panel(image, label) for label in labels])
        bottoms: list[int] = []
        for panel in result.panels:
            left, _, right, bottom = panel.output_box
            band = result.image.crop((left, bottom, right, result.image.height))
            ink = band.convert("L").point([255] * 128 + [0] * 128).getbbox()
            assert ink is not None
            bottoms.append(ink[3])
        self.assertEqual(len(set(bottoms)), 1, bottoms)
        # < A cell is as tall for one label as for another.
        heights = {montage([Panel(image, label)]).image.height for label in labels}
        self.assertEqual(len(heights), 1, heights)

    def test_panel_is_immutable(self):
        panel = Panel(Image.new("RGB", (1, 1)))
        with self.assertRaises(FrozenInstanceError):
            panel.label = "changed"  # pyright: ignore[reportAttributeAccessIssue]

    def test_pixel_budget_includes_captions_and_unused_space(self):
        panel = Panel(Image.new("RGB", (2, 2)), "Map")
        size = montage([panel]).image.size
        pixels = size[0] * size[1]
        self.assertEqual(montage([panel], max_pixels=pixels).image.size, size)
        with self.assertRaises(ValueError):
            montage([panel], max_pixels=pixels - 1)

        wide = Panel(Image.new("RGB", (10, 1)))
        tall = Panel(Image.new("RGB", (1, 10)))
        with self.assertRaises(ValueError):
            montage([wide, tall], max_pixels=20)

    def test_bad_output_size_rejected_before_canvas_or_crop_allocation(self):
        panel = Panel(Image.new("RGB", (2, 2)))
        labeled = Panel(panel.image, "Caption")
        with (
            patch.object(
                Image, "new", side_effect=AssertionError("Allocated the canvas")
            ),
            patch.object(
                Image.Image, "crop", side_effect=AssertionError("Allocated a crop")
            ),
        ):
            oversize: tuple[dict[str, Any], ...] = (
                {"scale": 1e308},
                {"scale": 100_000},
                {"max_pixels": 3},
            )
            for options in oversize:
                with self.subTest(options=options), self.assertRaises(ValueError):
                    montage([panel], **options)
            with self.assertRaises(ValueError):
                montage([labeled], max_pixels=4)

    def test_canvas_size_matches_the_montage_without_allocating(self):
        panels = [
            Panel(Image.new("RGB", (40, 10)), "A longer caption"),
            Panel(Image.new("RGBA", (10, 30))),
            Panel(Image.new("L", (25, 25)), "B"),
        ]
        options: tuple[dict[str, Any], ...] = (
            {},
            {"layout": "column", "scale": 0.5},
            {"layout": "grid", "columns": 2, "scale": 1.5},
            {"box": (0, 0, 8, 8), "scale": 3},
        )
        for kwargs in options:
            with self.subTest(options=kwargs):
                expected = montage(panels, **kwargs).image.size
                with (
                    patch.object(Image, "new", side_effect=AssertionError("Allocated")),
                    patch.object(
                        Image.Image, "crop", side_effect=AssertionError("Cropped")
                    ),
                ):
                    self.assertEqual(canvas_size(panels, **kwargs), expected)

    def test_canvas_size_refuses_what_the_montage_refuses(self):
        panel = Panel(Image.new("RGB", (4, 4)))
        with self.assertRaises(EmptyPanelRefusal):
            canvas_size([panel], scale=0.01)
        with self.assertRaises(ValueError):
            canvas_size([panel], scale=1000, max_pixels=100)
        with self.assertRaises(ValueError):
            canvas_size([panel], layout="stack")
        # < A budget above the default lets a caller measure a large sheet.
        self.assertEqual(
            canvas_size([panel], scale=10_000, max_pixels=2**62), (40_000, 40_000)
        )

    def test_a_scale_that_breaks_the_budget_raises_pixel_budget_refusal(self):
        panel = Panel(Image.new("RGB", (4, 4)))
        with self.assertRaises(PixelBudgetRefusal):
            montage([panel], scale=3, max_pixels=100)
        with self.assertRaises(PixelBudgetRefusal):
            canvas_size([panel], scale=3, max_pixels=100)

    def test_invalid_inputs(self):
        valid = Panel(Image.new("RGB", (2, 2)))
        invalid_panels: tuple[Any, ...] = (
            [],
            None,
            [valid.image],
            [Panel(Image.new("P", (1, 1)))],
            [Panel(Image.new("RGBA", (0, 1)))],
            [Panel(valid.image, "x" * (MAX_LABEL_LENGTH + 1))],
            [Panel(valid.image, "one\ntwo")],
            [Panel(valid.image, cast(Any, 5))],
            [valid] * (MAX_PANELS + 1),
        )
        for panels in invalid_panels:
            with self.subTest(panels_type=type(panels)), self.assertRaises(ValueError):
                montage(panels)

        invalid_options: tuple[dict[str, Any], ...] = (
            {"layout": "other"},
            {"columns": 1},
            {"layout": "grid", "columns": 0},
            {"layout": "grid", "columns": True},
            {"layout": "grid", "columns": 10**100},
            {"layout": "grid", "columns": 1.0},
            {"scale": True},
            {"scale": "2"},
            {"scale": 0},
            {"scale": -1},
            {"scale": float("nan")},
            {"scale": float("inf")},
            {"scale": 0.1},
            {"scale": 10**400},
            {"max_pixels": 0},
            {"max_pixels": True},
            {"max_pixels": 2.5},
            {"box": (0, 0, 0, 1)},
            {"box": (-1, 0, 1, 1)},
            {"box": (0, 0, 3, 1)},
            {"box": (0.0, 0, 1, 1)},
            {"box": (0, 0, 1)},
        )
        for options in invalid_options:
            with self.subTest(options=options), self.assertRaises(ValueError):
                montage([valid], **options)

        with self.assertRaises(ValueError):
            montage([Panel(valid.image, box=(0, 0, 1, 1))], box=(0, 0, 2, 2))
        with self.assertRaises(ValueError):
            montage([Panel(valid.image, box=(0, 0, 4, 4))])


if __name__ == "__main__":
    unittest.main()
