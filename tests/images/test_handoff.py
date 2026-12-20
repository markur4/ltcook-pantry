"""Check the two image functions together at the worker boundary."""

import json
import unittest
from dataclasses import asdict

from PIL import Image

from pantry_images.diff import diff
from pantry_images.montage import Panel, montage


class HandoffTests(unittest.TestCase):
    def test_compare_a_panel_and_detect_a_change_outside_it(self) -> None:
        source = Image.new("RGB", (96, 48), "white")
        sheet = montage(
            [Panel(source, label="A"), Panel(source, label="B")],
            layout="column",
            box=(2, 4, 82, 44),
        )
        # The caller can send the coordinates and measurements separately from
        # any image. A JSON round trip turns each coordinate tuple into a list.
        panels = json.loads(json.dumps([asdict(p) for p in sheet.panels]))
        self.assertEqual(panels[1]["source_box"], [2, 4, 82, 44])
        first, second = [tuple(p["output_box"]) for p in panels]
        self.assertEqual(sheet.image.crop(second).size, (80, 40))

        edited = sheet.image.copy()
        edited.putpixel((second[0], second[1]), (0, 0, 0, 255))
        edited.putpixel((first[2] - 1, first[3] - 1), (255, 255, 254, 255))
        result = diff(sheet.image, edited, allowed_box=second, threshold=1)
        report = json.loads(json.dumps(asdict(result.summary), allow_nan=False))

        self.assertEqual(report["changed_pixels"], 2)
        self.assertEqual(report["inside_changed_pixels"], 1)
        self.assertEqual(report["outside_changed_pixels"], 1)
        self.assertEqual(report["above_threshold_pixels"], 1)
        self.assertIsNone(result.heatmap)
