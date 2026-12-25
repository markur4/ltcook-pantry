"""Behavior of the worker's operations that answer with an image."""

import contextlib
import json
import re
import unittest
from dataclasses import asdict
from io import BytesIO
from typing import Any
from unittest import mock

from PIL import Image
from test_worker import (
    ask,
    ask_images,
    build_request,
    pair,
    png,
    run_in_process,
)

from pantry_images import _protocol, _worker
from pantry_images.montage import EmptyPanelRefusal, Panel, montage

_LIMIT = 1568


def open_png(data: bytes) -> Image.Image:
    """Decode an answer image, and check that it holds no metadata."""
    image = Image.open(BytesIO(data))
    image.load()
    assert image.format == "PNG"
    assert image.info == {}, image.info
    return image


def request_diff(before: Image.Image, after: Image.Image, **options: object) -> bytes:
    """Frame a diff request with options."""
    return build_request([png(before), png(after)], dict(options))


def request_montage(images: list[Image.Image], **options: object) -> bytes:
    """Frame a montage request with options."""
    return build_request(
        [png(image) for image in images], dict(options), operation="montage"
    )


def wide_pair(
    size: tuple[int, int], changes: dict[tuple[int, int], int]
) -> tuple[Image.Image, Image.Image]:
    """Return a black image and a copy that has gray changes at some pixels."""
    before = Image.new("RGB", size)
    after = before.copy()
    for position, level in changes.items():
        after.putpixel(position, (level, 0, 0))
    return before, after


class HeatmapTests(unittest.TestCase):
    def test_every_change_shows_and_no_change_stays_black(self) -> None:
        before = Image.new("RGB", (5, 2), (10, 20, 30))
        after = before.copy()
        after.putpixel((1, 0), (11, 20, 30))
        after.putpixel((2, 0), (10, 20, 158))
        after.putpixel((3, 0), (10, 20, 30 + 225))
        after.putpixel((4, 0), (255, 255, 255))
        answer, images = ask_images(request_diff(before, after, heatmap=True))

        heatmap = open_png(images[0])
        self.assertEqual(heatmap.mode, "L")
        self.assertEqual(heatmap.size, (5, 2))
        # < 64 + delta * 191 // 255 for the deltas 0, 1, 128, 225 and 245.
        levels = [64 + delta * 191 // 255 for delta in (1, 128, 225, 245)]
        self.assertEqual(list(heatmap.tobytes()), [0, *levels, 0, 0, 0, 0, 0])
        self.assertEqual(answer["result"]["heatmap_box"], [0, 0, 5, 2])
        self.assertEqual(answer["result"]["summary"]["changed_pixels"], 4)

    def test_the_ends_of_the_mapping(self) -> None:
        before = Image.new("L", (3, 1))
        after = before.copy()
        after.putdata([0, 1, 255])
        _, images = ask_images(request_diff(before, after, heatmap=True))

        self.assertEqual(list(open_png(images[0]).tobytes()), [0, 64, 255])

    def test_the_mapping_of_every_change(self) -> None:
        before = Image.new("L", (256, 1))
        after = before.copy()
        after.putdata(range(256))
        _, images = ask_images(request_diff(before, after, heatmap=True))

        expected = [0] + [64 + delta * 191 // 255 for delta in range(1, 256)]
        self.assertEqual(list(open_png(images[0]).tobytes()), expected)
        self.assertEqual((expected[1], expected[255]), (64, 255))

    def test_a_box_crops_the_heatmap_and_is_reported(self) -> None:
        before, after = pair()
        answer, images = ask_images(
            request_diff(before, after, heatmap=True, heatmapBox=[1, 1, 4, 3])
        )

        heatmap = open_png(images[0])
        self.assertEqual(heatmap.size, (3, 2))
        self.assertEqual(heatmap.getpixel((0, 0)), 64 + 10 * 191 // 255)
        self.assertEqual(answer["result"]["heatmap_box"], [1, 1, 4, 3])
        # > The summary still describes the whole image.
        self.assertEqual(answer["result"]["summary"]["changed_pixels"], 2)

    def test_the_box_may_cover_a_whole_image_edge_to_edge(self) -> None:
        before, after = pair()
        _, images = ask_images(
            request_diff(before, after, heatmap=True, heatmapBox=[0, 0, 8, 6])
        )
        self.assertEqual(open_png(images[0]).size, (8, 6))

    def test_without_a_heatmap_the_answer_has_no_image(self) -> None:
        before, after = pair()
        for options in ({}, {"heatmap": False}):
            with self.subTest(options=options):
                answer = ask(request_diff(before, after, **options))
                self.assertNotIn("heatmap_box", answer["result"])

    def test_the_heatmap_works_with_a_region_and_a_mask(self) -> None:
        before, after = pair()
        mask = Image.new("L", before.size, 255)
        answer, images = ask_images(
            build_request([png(before), png(after), png(mask)], {"heatmap": True})
        )
        self.assertEqual(open_png(images[0]).size, before.size)
        self.assertEqual(answer["result"]["summary"]["inside_changed_pixels"], 2)

    def test_the_answer_images_hold_only_pixels(self) -> None:
        before, after = pair()
        profile = {"icc_profile": b"x" * 40, "exif": Image.Exif().tobytes()}
        stdin = build_request(
            [png(before, **profile), png(after, **profile)], {"heatmap": True}
        )
        _, images = ask_images(stdin)

        self.assertNotIn(b"iCCP", images[0])
        self.assertNotIn(b"eXIf", images[0])


class HeatmapRefusalTests(unittest.TestCase):
    def refused(self, stdin: bytes) -> str:
        answer = ask(stdin)
        self.assertEqual(list(answer), ["problem"], answer)
        return answer["problem"]

    def test_refuse_wrong_heatmap_options(self) -> None:
        before, after = pair()
        cases: dict[str, tuple[dict[str, Any], str]] = {
            "box without heatmap": (
                {"heatmapBox": [0, 0, 2, 2]},
                "The option heatmapBox needs the option heatmap to be true.",
            ),
            "box with heatmap off": (
                {"heatmap": False, "heatmapBox": [0, 0, 2, 2]},
                "The option heatmapBox needs the option heatmap to be true.",
            ),
            "heatmap type": (
                {"heatmap": 1},
                "The option heatmap must be true or false.",
            ),
            "heatmap string": (
                {"heatmap": "true"},
                "The option heatmap must be true or false.",
            ),
            "box type": (
                {"heatmap": True, "heatmapBox": "0,0,1,1"},
                "The option heatmapBox must be null or a list of four integers.",
            ),
            "box length": (
                {"heatmap": True, "heatmapBox": [0, 0, 1]},
                "The option heatmapBox must be null or a list of four integers.",
            ),
            "box float": (
                {"heatmap": True, "heatmapBox": [0, 0, 1, 1.5]},
                "The option heatmapBox must be null or a list of four integers.",
            ),
        }
        for name, (options, sentence) in cases.items():
            with self.subTest(case=name):
                self.assertEqual(
                    self.refused(request_diff(before, after, **options)), sentence
                )

    def test_a_null_box_shows_the_whole_image(self) -> None:
        before, after = pair()
        answer, _ = ask_images(
            request_diff(before, after, heatmap=True, heatmapBox=None)
        )
        self.assertEqual(answer["result"]["heatmap_box"], [0, 0, 8, 6])

    def test_refuse_a_box_outside_the_image_after_decoding(self) -> None:
        before, after = pair()
        sentence = (
            "The option heatmapBox must be a nonempty box inside the image,"
            " which is 8 × 6."
        )
        for box in ([0, 0, 9, 6], [2, 2, 2, 4], [-1, 0, 4, 4], [4, 0, 2, 4]):
            with self.subTest(box=box):
                self.assertEqual(
                    self.refused(
                        request_diff(before, after, heatmap=True, heatmapBox=box)
                    ),
                    sentence,
                )

    def test_a_heatmap_of_exactly_the_limit_is_returned(self) -> None:
        before, after = wide_pair((_LIMIT, 3), {(0, 0): 9})
        answer, images = ask_images(request_diff(before, after, heatmap=True))

        self.assertEqual(open_png(images[0]).size, (_LIMIT, 3))
        self.assertEqual(answer["result"]["heatmap_box"], [0, 0, _LIMIT, 3])

    def test_a_heatmap_one_pixel_above_the_limit_is_refused(self) -> None:
        before, after = wide_pair((_LIMIT + 1, 3), {(5, 1): 9})
        problem = self.refused(request_diff(before, after, heatmap=True))

        self.assertEqual(
            problem,
            "The heatmap would be 1569 × 3 pixels, above the limit of 1,568 on the"
            " long side. Use heatmapBox [5, 1, 6, 2], which shows every change.",
        )

    def test_the_height_counts_too(self) -> None:
        before, after = wide_pair((3, 2000), {(1, 1999): 9})
        problem = self.refused(request_diff(before, after, heatmap=True))
        self.assertIn("The heatmap would be 3 × 2000 pixels", problem)
        self.assertIn("heatmapBox [1, 1999, 2, 2000]", problem)

    def test_name_the_changed_bounds_when_they_fit(self) -> None:
        before, after = wide_pair((2000, 20), {(100, 2): 5, (1000, 10): 90})
        problem = self.refused(request_diff(before, after, heatmap=True))

        self.assertEqual(
            problem,
            "The heatmap would be 2000 × 20 pixels, above the limit of 1,568 on the"
            " long side. Use heatmapBox [100, 2, 1001, 11], which shows every change.",
        )
        # < The agent copies the numbers into its next call.
        answer, images = ask_images(
            request_diff(before, after, heatmap=True, heatmapBox=[100, 2, 1001, 11])
        )
        self.assertEqual(open_png(images[0]).size, (901, 9))
        self.assertEqual(answer["result"]["heatmap_box"], [100, 2, 1001, 11])

    def test_name_a_box_around_the_worst_change_if_the_bounds_are_wide(self) -> None:
        before, after = wide_pair((2000, 20), {(10, 3): 50, (1900, 15): 200})
        problem = self.refused(request_diff(before, after, heatmap=True))

        self.assertEqual(
            problem,
            "The heatmap would be 2000 × 20 pixels, above the limit of 1,568 on the"
            " long side. Use heatmapBox [432, 0, 2000, 20], which surrounds the"
            " largest change at (1900, 15). Other changes lie outside it.",
        )
        answer, images = ask_images(
            request_diff(before, after, heatmap=True, heatmapBox=[432, 0, 2000, 20])
        )
        self.assertEqual(open_png(images[0]).size, (_LIMIT, 20))
        self.assertEqual(answer["result"]["heatmap_box"], [432, 0, 2000, 20])

    def test_the_box_around_the_worst_change_is_centered_inside_the_image(self) -> None:
        before, after = wide_pair(
            (4000, 2000), {(0, 0): 10, (3999, 1999): 10, (2000, 1000): 200}
        )
        problem = self.refused(request_diff(before, after, heatmap=True))
        # < 2000 - 784 = 1216 and 1000 - 784 = 216, both inside the image.
        self.assertIn("heatmapBox [1216, 216, 2784, 1784]", problem)
        self.assertIn("largest change at (2000, 1000)", problem)

    def test_the_box_around_the_worst_change_is_clipped_at_the_edges(self) -> None:
        before, after = wide_pair((4000, 2000), {(5, 10): 200, (3999, 1999): 10})
        problem = self.refused(request_diff(before, after, heatmap=True))
        self.assertIn("heatmapBox [0, 0, 1568, 1568]", problem)

    def test_a_given_box_above_the_limit_is_refused_with_its_own_size(self) -> None:
        before, after = wide_pair((3000, 20), {(100, 2): 5})
        problem = self.refused(
            request_diff(before, after, heatmap=True, heatmapBox=[0, 0, 1600, 20])
        )
        self.assertIn("The heatmap would be 1600 × 20 pixels", problem)
        self.assertIn("heatmapBox [100, 2, 101, 3]", problem)

    def test_identical_images_need_no_box(self) -> None:
        before = Image.new("RGB", (2000, 4))
        problem = self.refused(request_diff(before, before.copy(), heatmap=True))

        self.assertEqual(
            problem,
            "The heatmap would be 2000 × 4 pixels, above the limit of 1,568 on the"
            " long side. The images are identical, so leave out the heatmap.",
        )

    def test_the_heatmap_is_measured_before_it_is_drawn(self) -> None:
        before, after = wide_pair((2000, 20), {(100, 2): 5})
        with (
            mock.patch.object(_worker, "diff", wraps=_worker.diff) as spy,
            mock.patch.object(_worker, "_render_heatmap") as render,
            mock.patch.object(_worker, "encode_png") as encode,
        ):
            code, out = run_in_process(request_diff(before, after, heatmap=True))

        self.assertEqual(code, 0)
        self.assertIn("problem", json.loads(out))
        self.assertFalse(spy.call_args.kwargs["heatmap"])
        render.assert_not_called()
        encode.assert_not_called()

    def test_a_refusal_carries_no_images(self) -> None:
        before, after = wide_pair((2000, 20), {(100, 2): 5})
        code, out = run_in_process(request_diff(before, after, heatmap=True))

        self.assertEqual(code, 0)
        self.assertEqual(out.count(b"\n"), 1)
        self.assertEqual(list(json.loads(out)), ["problem"])


class MontageTests(unittest.TestCase):
    def sources(self) -> list[Image.Image]:
        first = Image.new("RGB", (8, 6), (200, 10, 10))
        first.putpixel((3, 2), (0, 255, 0))
        second = Image.new("RGBA", (4, 4), (10, 10, 200, 128))
        return [first, second]

    def test_a_row_of_two_panels_end_to_end(self) -> None:
        first, second = self.sources()
        answer, images = ask_images(
            request_montage(
                [first, second],
                panels=[{"image": 0, "label": "A"}, {"image": 1, "label": "B"}],
            )
        )

        expected = montage([Panel(first, "A"), Panel(second, "B")])
        sheet = open_png(images[0])
        self.assertEqual(sheet.mode, "RGBA")
        self.assertEqual(sheet.tobytes(), expected.image.tobytes())
        result = answer["result"]
        self.assertEqual(list(result), ["size", "scale", "panels", "inputs"])
        self.assertEqual(result["size"], list(expected.image.size))
        self.assertEqual(result["scale"], 1)
        self.assertEqual(
            result["panels"],
            json.loads(json.dumps([asdict(panel) for panel in expected.panels])),
        )
        self.assertEqual([item["format"] for item in result["inputs"]], ["PNG", "PNG"])
        self.assertEqual(result["inputs"][1]["mode"], "RGBA")

    def test_layouts_and_columns(self) -> None:
        sources = self.sources()
        panels = [{"image": 0}, {"image": 1}, {"image": 0}]
        cases: tuple[dict[str, Any], ...] = (
            {"layout": "row"},
            {"layout": "column"},
            {"layout": "grid"},
            {"layout": "grid", "columns": 2},
            {"layout": "grid", "columns": None},
        )
        for options in cases:
            with self.subTest(options=options):
                answer, images = ask_images(
                    request_montage(sources, panels=panels, **options)
                )
                expected = montage(
                    [Panel(sources[panel["image"]]) for panel in panels],
                    layout=options["layout"],
                    columns=options.get("columns"),
                )
                self.assertEqual(
                    [panel["output_box"] for panel in answer["result"]["panels"]],
                    [list(panel.output_box) for panel in expected.panels],
                )
                self.assertEqual(open_png(images[0]).size, expected.image.size)

    def test_the_options_default_to_a_row_at_scale_one(self) -> None:
        sources = self.sources()
        answer, _ = ask_images(request_montage(sources, panels=[{"image": 1}]))
        self.assertEqual(answer["result"]["size"], [4, 4])
        self.assertEqual(answer["result"]["scale"], 1)

    def test_scale_resizes_every_panel(self) -> None:
        sources = self.sources()
        answer, images = ask_images(
            request_montage(sources, panels=[{"image": 0}], scale=2.5)
        )
        self.assertEqual(answer["result"]["size"], [20, 15])
        self.assertEqual(answer["result"]["scale"], 2.5)
        self.assertEqual(open_png(images[0]).size, (20, 15))

    def test_a_file_that_several_panels_show_arrives_once(self) -> None:
        source = self.sources()[0]
        panels = [
            {"image": 0, "box": [0, 0, 4, 3]},
            {"image": 0, "box": [4, 3, 8, 6], "label": "right"},
        ]
        with mock.patch.object(_protocol, "decode", wraps=_protocol.decode) as spy:
            code, out = run_in_process(request_montage([source], panels=panels))

        self.assertEqual(code, 0)
        self.assertEqual(spy.call_count, 1)
        result = json.loads(out.partition(b"\n")[0])["result"]
        self.assertEqual(
            [panel["source_box"] for panel in result["panels"]],
            [[0, 0, 4, 3], [4, 3, 8, 6]],
        )
        self.assertEqual(len(result["inputs"]), 1)

    def test_a_panel_without_a_box_takes_the_shared_box(self) -> None:
        sources = self.sources()
        answer, _ = ask_images(
            request_montage(
                sources,
                panels=[{"image": 0}, {"image": 1, "box": [0, 0, 1, 1]}, {"image": 1}],
                box=[0, 0, 3, 2],
            )
        )
        self.assertEqual(
            [panel["source_box"] for panel in answer["result"]["panels"]],
            [[0, 0, 3, 2], [0, 0, 1, 1], [0, 0, 3, 2]],
        )

    def test_the_worker_calls_the_montage_with_resolved_boxes(self) -> None:
        sources = self.sources()
        with mock.patch.object(_worker, "montage", wraps=_worker.montage) as spy:
            code, _ = run_in_process(
                request_montage(
                    sources, panels=[{"image": 0}, {"image": 1}], box=[0, 0, 3, 2]
                )
            )

        self.assertEqual(code, 0)
        self.assertNotIn("box", spy.call_args.kwargs)
        self.assertEqual([p.box for p in spy.call_args.args[0]], [(0, 0, 3, 2)] * 2)

    def test_a_panel_may_carry_an_empty_or_missing_label(self) -> None:
        sources = self.sources()
        answer, _ = ask_images(
            request_montage(
                sources, panels=[{"image": 0, "label": ""}, {"image": 1, "box": None}]
            )
        )
        self.assertEqual([p["label"] for p in answer["result"]["panels"]], ["", ""])

    def test_the_most_panels_are_24(self) -> None:
        source = Image.new("RGB", (1, 1))
        panels = [{"image": 0}] * 24
        answer, _ = ask_images(request_montage([source], panels=panels))
        self.assertEqual(answer["result"]["size"], [24, 1])


class MontageRefusalTests(unittest.TestCase):
    def refused(self, stdin: bytes) -> dict[str, Any]:
        answer = ask(stdin)
        self.assertIn("problem", answer)
        return answer

    def test_refuse_wrong_options(self) -> None:
        source = Image.new("RGB", (4, 4))
        one = [{"image": 0}]

        def bad_image(number: int) -> str:
            return (
                f"The option panels[{number}].image must be the index of one of the"
                " 1 images."
            )

        cases: dict[str, tuple[dict[str, Any], str]] = {
            "unknown option": (
                {"panels": one, "blur": 1},
                "The montage operation has an unknown option: blur.",
            ),
            "no panels option": (
                {},
                "The option panels must be a list of 1 to 24 panels.",
            ),
            "panels type": (
                {"panels": {"image": 0}},
                "The option panels must be a list of 1 to 24 panels.",
            ),
            "no panel": (
                {"panels": []},
                "The option panels must be a list of 1 to 24 panels.",
            ),
            "25 panels": (
                {"panels": one * 25},
                "The option panels must be a list of 1 to 24 panels.",
            ),
            "panel type": (
                {"panels": [0]},
                "The option panels[0] must be an object.",
            ),
            "panel key": (
                {"panels": [{"image": 0, "caption": "x"}]},
                "The option panels[0] has an unknown key: caption.",
            ),
            "no image": (
                {"panels": [{"label": "x"}]},
                bad_image(0),
            ),
            "image out of range": (
                {"panels": [{"image": 0}, {"image": 1}]},
                bad_image(1),
            ),
            "image negative": (
                {"panels": [{"image": -1}]},
                bad_image(0),
            ),
            "image bool": (
                {"panels": [{"image": True}]},
                bad_image(0),
            ),
            "image float": (
                {"panels": [{"image": 0.0}]},
                bad_image(0),
            ),
            "label type": (
                {"panels": [{"image": 0, "label": 5}]},
                "The option panels[0].label must be a string.",
            ),
            "panel box type": (
                {"panels": one + [{"image": 0, "box": "0,0,1,1"}]},
                "The option panels[1].box must be null or a list of four integers.",
            ),
            "panel box length": (
                {"panels": [{"image": 0, "box": [0, 0, 1]}]},
                "The option panels[0].box must be null or a list of four integers.",
            ),
            "shared box type": (
                {"panels": one, "box": 3},
                "The option box must be null or a list of four integers.",
            ),
            "layout type": (
                {"panels": one, "layout": 1},
                "The option layout must be row, column or grid.",
            ),
            "layout value": (
                {"panels": one, "layout": "stack"},
                "Layout must be row, column or grid.",
            ),
            "columns type": (
                {"panels": one, "layout": "grid", "columns": "2"},
                "The option columns must be null or an integer.",
            ),
            "columns bool": (
                {"panels": one, "layout": "grid", "columns": True},
                "The option columns must be null or an integer.",
            ),
            "columns without a grid": (
                {"panels": one, "columns": 1},
                "Columns must be a grid column count between 1 and the panel count.",
            ),
            "columns too many": (
                {"panels": one, "layout": "grid", "columns": 2},
                "Columns must be a grid column count between 1 and the panel count.",
            ),
            "scale type": (
                {"panels": one, "scale": "2"},
                "The option scale must be a number.",
            ),
            "scale bool": (
                {"panels": one, "scale": True},
                "The option scale must be a number.",
            ),
            "scale zero": (
                {"panels": one, "scale": 0},
                "Scale must be positive and finite.",
            ),
            "scale negative": (
                {"panels": one, "scale": -1},
                "Scale must be positive and finite.",
            ),
            "scale too small": (
                {"panels": one, "scale": 0.01},
                "Scale produces an empty panel.",
            ),
            "label too long": (
                {"panels": [{"image": 0, "label": "x" * 201}]},
                "Labels must be strings of up to 200 characters.",
            ),
            "label on two lines": (
                {"panels": [{"image": 0, "label": "a\nb"}]},
                "Labels must be single-line printable text.",
            ),
        }
        for name, (options, sentence) in cases.items():
            with self.subTest(case=name):
                answer = self.refused(request_montage([source], **options))
                self.assertEqual(answer, {"problem": sentence})

    def test_refuse_a_scale_that_is_not_finite(self) -> None:
        source = Image.new("RGB", (4, 4))
        for text in ("NaN", "Infinity", "-Infinity"):
            with self.subTest(scale=text):
                header = json.dumps(
                    {
                        "operation": "montage",
                        "images": [{"bytes": len(png(source))}],
                        "options": {"panels": [{"image": 0}], "scale": "SCALE"},
                        "megabytes": 4096,
                    }
                ).replace('"SCALE"', text)
                answer = self.refused(header.encode() + b"\n" + png(source))
                self.assertEqual(
                    answer["problem"], "Scale must be positive and finite."
                )

    def test_name_the_image_that_is_no_image(self) -> None:
        source = Image.new("RGB", (4, 4))
        stdin = build_request(
            [png(source), b"not an image"],
            {"panels": [{"image": 0}, {"image": 1}]},
            operation="montage",
        )
        answer = self.refused(stdin)
        self.assertEqual(answer["image"], 1)

    def test_name_the_image_of_a_box_outside_it(self) -> None:
        small = Image.new("RGB", (2, 2))
        large = Image.new("RGB", (9, 9))
        answer = self.refused(
            request_montage(
                [large, small],
                panels=[{"image": 0}, {"image": 1, "box": [0, 0, 3, 3]}],
            )
        )
        self.assertEqual(
            answer,
            {
                "problem": "panels[1]: A box must be nonempty and inside the image.",
                "image": 1,
            },
        )

    def test_name_the_image_that_the_shared_box_does_not_fit(self) -> None:
        small = Image.new("RGB", (2, 2))
        large = Image.new("RGB", (9, 9))
        answer = self.refused(
            request_montage(
                [large, small], panels=[{"image": 0}, {"image": 1}], box=[0, 0, 5, 5]
            )
        )
        self.assertEqual(answer["image"], 1)
        self.assertTrue(answer["problem"].startswith("panels[1]: "))

    def test_a_panel_box_wins_over_the_shared_box_that_would_not_fit(self) -> None:
        small = Image.new("RGB", (2, 2))
        answer, _ = ask_images(
            request_montage(
                [small], panels=[{"image": 0, "box": [0, 0, 1, 1]}], box=[0, 0, 5, 5]
            )
        )
        self.assertEqual(answer["result"]["panels"][0]["source_box"], [0, 0, 1, 1])

    def test_the_checks_come_before_the_decoding(self) -> None:
        with mock.patch.object(_protocol, "decode") as decode:
            code, out = run_in_process(
                build_request([b"x"], {"panels": [{"image": 3}]}, operation="montage")
            )
        self.assertEqual(code, 0)
        self.assertIn("problem", json.loads(out))
        decode.assert_not_called()


class SheetLimitTests(unittest.TestCase):
    def sheet_side(
        self, sources: list[Image.Image], labels: list[str], scale: float
    ) -> int:
        """Render a row at a scale with the montage, and return its long side."""
        built = montage(
            [
                Panel(source, label)
                for source, label in zip(sources, labels, strict=True)
            ],
            scale=scale,
        )
        return max(built.image.size)

    def test_a_sheet_of_exactly_the_limit_is_returned(self) -> None:
        source = Image.new("RGB", (_LIMIT, 4))
        answer, images = ask_images(request_montage([source], panels=[{"image": 0}]))
        self.assertEqual(answer["result"]["size"], [_LIMIT, 4])
        self.assertEqual(open_png(images[0]).size, (_LIMIT, 4))

    def test_a_sheet_one_pixel_above_the_limit_is_refused(self) -> None:
        source = Image.new("RGB", (_LIMIT + 1, 4))
        answer = ask(request_montage([source], panels=[{"image": 0}]))
        self.assertEqual(list(answer), ["problem"])
        self.assertTrue(
            answer["problem"].startswith(
                "The sheet would be 1569 × 4 pixels, above the limit of 1,568 on"
                " the long side. Use scale 0.99 or less."
            ),
            answer,
        )

    def test_the_refusal_names_the_largest_scale_that_fits(self) -> None:
        sources = [Image.new("RGB", (1000, 10)), Image.new("RGB", (1000, 12))]
        labels = ["Before the change", "After"]
        panels = [{"image": 0, "label": labels[0]}, {"image": 1, "label": labels[1]}]
        problem = ask(request_montage(sources, panels=panels))["problem"]

        match = re.fullmatch(
            r"The sheet would be (\d+) × (\d+) pixels, above the limit of 1,568 on"
            r" the long side\. Use scale (\d+\.\d\d) or less\.",
            problem,
        )
        assert match is not None, problem
        self.assertEqual(
            (int(match[1]), int(match[2])),
            montage(
                [Panel(s, text) for s, text in zip(sources, labels, strict=True)]
            ).image.size,
        )
        # < Brute force with the real renderer, one hundredth at a time.
        fitting: list[int] = []
        for hundredths in range(1, 101):
            with contextlib.suppress(EmptyPanelRefusal):
                if self.sheet_side(sources, labels, hundredths / 100) <= _LIMIT:
                    fitting.append(hundredths)
        best = max(fitting)
        self.assertEqual(match[3], f"{best // 100}.{best % 100:02d}")

        # > The suggested scale fits, and one hundredth more does not.
        scale = float(match[3])
        answer, images = ask_images(
            request_montage(sources, panels=panels, scale=scale)
        )
        self.assertLessEqual(max(open_png(images[0]).size), _LIMIT)
        self.assertEqual(answer["result"]["scale"], scale)
        above = ask(
            request_montage(sources, panels=panels, scale=round(scale + 0.01, 2))
        )
        self.assertIn("The sheet would be", above["problem"])

    def test_captions_keep_their_size_when_the_scale_shrinks(self) -> None:
        # < Captions keep their size, so the sheet does not shrink in proportion.
        sources = [Image.new("RGB", (400, 400)) for _ in range(5)]
        panels = [{"image": index, "label": "caption"} for index in range(5)]
        problem = ask(request_montage(sources, panels=panels))["problem"]
        match = re.search(r"Use scale (\d+\.\d\d) or less", problem)
        assert match is not None, problem
        scale = float(match[1])

        labels = ["caption"] * 5
        self.assertLessEqual(self.sheet_side(sources, labels, scale), _LIMIT)
        self.assertGreater(
            self.sheet_side(sources, labels, round(scale + 0.01, 2)), _LIMIT
        )

    def test_the_grid_is_measured_as_drawn(self) -> None:
        sources = [Image.new("RGB", (900, 900))]
        panels = [{"image": 0}] * 4
        problem = ask(
            request_montage(sources, panels=panels, layout="grid", columns=2)
        )["problem"]
        self.assertTrue(problem.startswith("The sheet would be 1800 × 1800 pixels"))
        self.assertTrue(problem.endswith("Use scale 0.87 or less."), problem)

    def test_a_scale_far_above_one_still_gets_a_suggestion(self) -> None:
        source = Image.new("RGB", (8, 6))
        problem = ask(request_montage([source], panels=[{"image": 0}], scale=1000))
        self.assertEqual(
            problem["problem"],
            "The sheet would be 8000 × 6000 pixels, above the limit of 1,568 on the"
            " long side. Use scale 196.06 or less.",
        )

    def test_say_so_when_no_scale_makes_it_fit(self) -> None:
        sources = [Image.new("RGB", (10, 10))]
        label = "a long caption that never shrinks " * 3
        panels = [{"image": 0, "label": label}] * 24
        problem = ask(request_montage(sources, panels=panels))["problem"]

        self.assertTrue(problem.startswith("The sheet would be "), problem)
        self.assertTrue(
            problem.endswith(
                "No scale makes it fit. Use fewer panels, a smaller box or shorter"
                " labels."
            ),
            problem,
        )

    def test_a_scale_past_the_side_limit_gets_a_scale_that_fits(self) -> None:
        source = Image.new("RGB", (1000, 4))
        answer = ask(request_montage([source], panels=[{"image": 0}], scale=1e7))
        match = re.fullmatch(
            r"The sheet at scale 1e\+07 would be above the limit of 1,568 on the long"
            r" side\. Use scale (\d+\.\d\d) or less\.",
            answer["problem"],
        )
        assert match is not None, answer

        answer, images = ask_images(
            request_montage([source], panels=[{"image": 0}], scale=float(match[1]))
        )
        self.assertEqual(answer["result"]["scale"], float(match[1]))
        self.assertLessEqual(max(open_png(images[0]).size), _LIMIT)

    def test_a_wrong_label_wins_over_advice_about_the_scale(self) -> None:
        # > The first panel breaks the budget, but no scale would repair the label.
        source = Image.new("RGB", (1000, 4))
        panels = [{"image": 0}, {"image": 0, "label": "a\nb"}]
        answer = ask(request_montage([source], panels=panels, scale=1e7))
        self.assertEqual(
            answer["problem"], "Labels must be single-line printable text."
        )

    def test_the_sheet_is_measured_before_it_is_drawn(self) -> None:
        source = Image.new("RGB", (2000, 4))
        with (
            mock.patch.object(_worker, "montage") as draw,
            mock.patch.object(_worker, "encode_png") as encode,
        ):
            code, out = run_in_process(request_montage([source], panels=[{"image": 0}]))

        self.assertEqual(code, 0)
        self.assertIn("problem", json.loads(out))
        draw.assert_not_called()
        encode.assert_not_called()

    def test_the_advice_does_not_depend_on_the_montage_budget(self) -> None:
        # < A sheet above the limit is refused with advice, not with the budget.
        source = Image.new("RGB", (3000, 3000))
        problem = ask(request_montage([source], panels=[{"image": 0}] * 12))["problem"]
        self.assertIn("above the limit of 1,568", problem)
        self.assertNotIn("budget", problem)


if __name__ == "__main__":
    unittest.main()
