"""Behavior of the worker process at its standard input and output."""

import io
import json
import os
import re
import subprocess
import sys
import unittest
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest import mock

from PIL import Image

from pantry_images import _protocol, _worker
from pantry_images._pixels import ImageRefusal

_SOURCE = Path(__file__).resolve().parents[2] / "src"
_OUT_OF_MEMORY = "The image needs more memory than the worker may use."


def png(image: Image.Image, **options: object) -> bytes:
    """Save an image as PNG bytes."""
    buffer = BytesIO()
    image.save(buffer, "PNG", **options)
    return buffer.getvalue()


def build_request(
    images: list[bytes],
    options: dict[str, Any] | None = None,
    *,
    operation: str = "diff",
    megabytes: int = 4096,
) -> bytes:
    """Frame a request the way the server does."""
    header = {
        "operation": operation,
        "images": [{"bytes": len(data)} for data in images],
        "options": {"allowedBox": None, "threshold": 0} if options is None else options,
        "megabytes": megabytes,
    }
    return json.dumps(header).encode() + b"\n" + b"".join(images)


def server_environment() -> dict[str, str]:
    """Return the variables that the server gives the worker, and nothing else."""
    variables = {"OPENBLAS_NUM_THREADS": "1", "DUCC0_NUM_THREADS": "1"}
    if sys.platform == "win32":
        variables["SystemRoot"] = os.environ["SystemRoot"]
    return variables


def start(stdin: bytes) -> subprocess.CompletedProcess[bytes]:
    """Run `python -m pantry_images` the way the server starts it."""
    return subprocess.run(
        [sys.executable, "-E", "-s", "-B", "-m", "pantry_images"],
        input=stdin,
        capture_output=True,
        cwd=_SOURCE,
        env=server_environment(),
        timeout=60,
        check=False,
    )


def ask(stdin: bytes) -> dict[str, Any]:
    """Run the worker, check the shape of its answer and return the parsed line."""
    done = start(stdin)
    assert done.returncode == 0, done.stderr
    assert done.stdout.endswith(b"\n") and done.stdout.count(b"\n") == 1, done.stdout
    assert b"Traceback" not in done.stdout + done.stderr
    answer = json.loads(done.stdout)
    assert list(answer) in (["result"], ["problem"], ["problem", "image"]), answer
    return answer


def ask_images(stdin: bytes) -> tuple[dict[str, Any], list[bytes]]:
    """Run the worker, check the framing of an answer with images and unpack it.

    :return: The parsed answer line and the bytes of each answer image.
    """
    done = start(stdin)
    assert done.returncode == 0, done.stderr
    assert done.stderr == b"", done.stderr
    line, _, rest = done.stdout.partition(b"\n")
    answer = json.loads(line)
    assert list(answer) == ["result", "images"], answer
    images: list[bytes] = []
    for entry in answer["images"]:
        assert list(entry) == ["bytes", "mimeType"], entry
        assert entry["mimeType"] == "image/png"
        images.append(rest[: entry["bytes"]])
        rest = rest[entry["bytes"] :]
    assert rest == b"", "bytes after the announced images"
    assert images and all(data.startswith(b"\x89PNG\r\n\x1a\n") for data in images)
    return answer, images


def run_in_process(stdin: bytes) -> tuple[int, bytes]:
    """Run `main` in this process, with its own streams, for patched operations."""
    stdout = io.BytesIO()
    with (
        mock.patch.object(sys, "stdin", SimpleNamespace(buffer=io.BytesIO(stdin))),
        mock.patch.object(sys, "stdout", SimpleNamespace(buffer=stdout)),
        # < The address-space limit would hold the whole test process.
        mock.patch.object(_worker, "_limit_memory"),
    ):
        code = _worker.main()
    return code, stdout.getvalue()


def pair() -> tuple[Image.Image, Image.Image]:
    """Return two 8 × 6 RGB images that differ at (1, 1) and (6, 4)."""
    before = Image.new("RGB", (8, 6), (10, 20, 30))
    after = before.copy()
    after.putpixel((1, 1), (10, 20, 40))
    after.putpixel((6, 4), (60, 20, 30))
    return before, after


class DiffTests(unittest.TestCase):
    def test_diff_with_a_box(self) -> None:
        before, after = pair()
        request = build_request(
            [png(before), png(after)], {"allowedBox": [0, 0, 4, 4], "threshold": 15}
        )

        answer = ask(request)

        summary = answer["result"]["summary"]
        self.assertEqual(summary["size"], [8, 6])
        self.assertEqual(summary["mode"], "RGB")
        self.assertEqual(summary["changed_pixels"], 2)
        self.assertEqual(summary["changed_bounds"], [1, 1, 7, 5])
        self.assertEqual(summary["worst_delta"], 50)
        self.assertEqual(summary["worst_position"], [6, 4])
        self.assertEqual(summary["inside_changed_pixels"], 1)
        self.assertEqual(summary["outside_changed_pixels"], 1)
        self.assertEqual(summary["outside_changed_bounds"], [6, 4, 7, 5])
        self.assertEqual(summary["threshold"], 15)
        self.assertEqual(summary["above_threshold_pixels"], 1)
        self.assertEqual(
            answer["result"]["inputs"],
            [{"format": "PNG", "mode": "RGB", "frames": 1, "oriented": False}] * 2,
        )

    def test_diff_with_a_mask_in_gray_or_color(self) -> None:
        before, after = pair()
        mask = Image.new("L", before.size)
        mask.paste(255, (0, 0, 4, 4))
        for name, image in (("L", mask), ("RGB", mask.convert("RGB"))):
            with self.subTest(mask=name):
                answer = ask(build_request([png(before), png(after), png(image)], {}))

                summary = answer["result"]["summary"]
                self.assertEqual(summary["inside_changed_pixels"], 1)
                self.assertEqual(summary["outside_changed_pixels"], 1)
                self.assertEqual(summary["outside_changed_bounds"], [6, 4, 7, 5])
                self.assertEqual(len(answer["result"]["inputs"]), 3)
                self.assertEqual(answer["result"]["inputs"][2]["mode"], name)

    def test_diff_with_a_threshold_and_without_a_region(self) -> None:
        before, after = pair()
        for threshold, count in ((0, 2), (10, 1), (50, 0)):
            with self.subTest(threshold=threshold):
                answer = ask(
                    build_request(
                        [png(before), png(after)],
                        {"allowedBox": None, "threshold": threshold},
                    )
                )
                summary = answer["result"]["summary"]
                self.assertEqual(summary["above_threshold_pixels"], count)
                self.assertEqual(summary["changed_pixels"], 2)
                self.assertIsNone(summary["inside_changed_pixels"])
                self.assertIsNone(summary["outside_changed_pixels"])
                self.assertIsNone(summary["outside_changed_bounds"])

    def test_options_may_be_left_out(self) -> None:
        before, after = pair()
        answer = ask(build_request([png(before), png(after)], {}))
        self.assertEqual(answer["result"]["summary"]["threshold"], 0)

    def test_inputs_in_other_modes_meet_in_one(self) -> None:
        before, after = pair()
        gray = before.convert("L")
        answer = ask(build_request([png(gray), png(after.convert("RGBA"))], {}))

        self.assertEqual(answer["result"]["summary"]["mode"], "RGBA")
        self.assertEqual(
            [item["mode"] for item in answer["result"]["inputs"]], ["L", "RGBA"]
        )

    def test_report_the_orientation_and_the_frames(self) -> None:
        before, after = pair()
        exif = Image.Exif()
        exif[0x0112] = 3
        # > Orientation 3 turns the image by 180 degrees, so the changes move.
        answer = ask(
            build_request([png(before.rotate(180)), png(after, exif=exif)], {})
        )

        self.assertEqual(answer["result"]["inputs"][0]["oriented"], False)
        self.assertEqual(answer["result"]["inputs"][1]["oriented"], True)
        self.assertEqual(answer["result"]["summary"]["changed_pixels"], 2)

    def test_an_answer_line_is_strict_json(self) -> None:
        before, after = pair()
        done = start(build_request([png(before), png(after)]))
        self.assertNotIn(b"NaN", done.stdout)
        self.assertNotIn(b"Infinity", done.stdout)
        self.assertEqual(done.stderr, b"")


class FramingTests(unittest.TestCase):
    def refused(self, stdin: bytes) -> str:
        done = start(stdin)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stderr, b"")
        answer = json.loads(done.stdout)
        self.assertEqual(list(answer), ["problem"], answer)
        self.assertIsInstance(answer["problem"], str)
        return answer["problem"]

    def test_refuse_a_request_that_is_not_a_header_line(self) -> None:
        cases = {
            "empty": b"",
            "no newline": b'{"operation": "diff"}',
            "bad json": b"{nope\n",
            "not an object": b"[1, 2]\n",
            "not utf-8": b'{"operation": "\xff"}\n',
            "deep nesting": b"[" * 200_000 + b"\n",
        }
        for name, stdin in cases.items():
            with self.subTest(case=name):
                self.refused(stdin)

    def test_refuse_a_header_over_one_mebibyte(self) -> None:
        padding = b" " * (1024 * 1024)
        problem = self.refused(b'{"operation":"diff"}' + padding + b"\n")
        self.assertIn("1 MiB", problem)

    def test_accept_a_header_of_exactly_one_mebibyte(self) -> None:
        before, after = pair()
        request = build_request([png(before), png(after)])
        header, body = request.split(b"\n", 1)
        padded = header[:-1] + b" " * (1024 * 1024 - len(header) - 1) + b"}\n"
        self.assertEqual(len(padded), 1024 * 1024)
        self.assertIn("result", ask(padded + body))

    def test_refuse_a_header_with_wrong_keys_or_types(self) -> None:
        good = {
            "operation": "diff",
            "images": [],
            "options": {},
            "megabytes": 4096,
        }
        variants: dict[str, dict[str, Any]] = {
            "unknown key": {**good, "extra": 1},
            "operation type": {**good, "operation": 1},
            "images type": {**good, "images": {}},
            "options type": {**good, "options": []},
            "megabytes type": {**good, "megabytes": "4096"},
            "megabytes bool": {**good, "megabytes": True},
            "megabytes zero": {**good, "megabytes": 0},
            "megabytes float": {**good, "megabytes": 1.5},
            "image entry": {**good, "images": [1]},
            "image key": {**good, "images": [{"size": 1}]},
            "image length type": {**good, "images": [{"bytes": "1"}]},
            "image length bool": {**good, "images": [{"bytes": True}]},
            "image length negative": {**good, "images": [{"bytes": -1}]},
        }
        missing = {key: value for key, value in good.items() if key != "options"}
        variants["missing options"] = missing
        for name, header in variants.items():
            with self.subTest(case=name):
                self.refused(json.dumps(header).encode() + b"\n")

    def test_refuse_fewer_bytes_than_announced(self) -> None:
        before, after = pair()
        request = build_request([png(before), png(after)])
        for cut in (1, len(png(after)), len(png(after)) + 5):
            with self.subTest(cut=cut):
                problem = self.refused(request[:-cut])
                self.assertIn("ended before", problem)

    def test_refuse_more_bytes_than_announced(self) -> None:
        before, after = pair()
        problem = self.refused(build_request([png(before), png(after)]) + b"x")
        self.assertIn("more bytes", problem)

    def test_refuse_an_unknown_operation(self) -> None:
        before, after = pair()
        problem = self.refused(
            build_request([png(before), png(after)], operation="blur")
        )
        self.assertEqual(problem, "The operation 'blur' is not supported.")

    def test_refuse_an_announced_length_beyond_the_data(self) -> None:
        header = {
            "operation": "diff",
            "images": [{"bytes": 2**40}, {"bytes": 1}],
            "options": {},
            "megabytes": 4096,
        }
        problem = self.refused(json.dumps(header).encode() + b"\nabc")
        self.assertIn("ended before", problem)


class OptionTests(unittest.TestCase):
    def problem(self, images: list[bytes], options: dict[str, Any]) -> dict[str, Any]:
        answer = ask(build_request(images, options))
        self.assertIn("problem", answer)
        return answer

    def test_refuse_wrong_options(self) -> None:
        before, after = pair()
        images = [png(before), png(after)]
        cases = {
            "unknown option": {"blur": 1},
            "box type": {"allowedBox": "0,0,1,1"},
            "box length": {"allowedBox": [0, 0, 1]},
            "box entry type": {"allowedBox": [0, 0, 1, 1.5]},
            "box entry bool": {"allowedBox": [0, 0, True, 1]},
            "threshold type": {"threshold": "1"},
            "threshold float": {"threshold": 1.5},
        }
        for name, options in cases.items():
            with self.subTest(case=name):
                self.assertNotIn("image", self.problem(images, options))

    def test_pass_on_the_sentences_of_the_image_functions(self) -> None:
        before, after = pair()
        images = [png(before), png(after)]
        cases = (
            (
                {"allowedBox": [0, 0, 9, 4]},
                "A box must be nonempty and inside the image",
            ),
            (
                {"allowedBox": [2, 2, 2, 4]},
                "A box must be nonempty and inside the image",
            ),
            ({"threshold": 256}, "Threshold must be an integer from 0 to 255"),
        )
        for options, sentence in cases:
            with self.subTest(options=options):
                self.assertEqual(self.problem(images, options)["problem"], sentence)

    def test_refuse_a_box_together_with_a_mask(self) -> None:
        before, after = pair()
        mask = Image.new("L", before.size)
        answer = self.problem(
            [png(before), png(after), png(mask)], {"allowedBox": [0, 0, 1, 1]}
        )
        self.assertIn("not both", answer["problem"])

    def test_refuse_a_wrong_number_of_images(self) -> None:
        before, _ = pair()
        for count in (0, 1, 4):
            with self.subTest(count=count):
                answer = self.problem([png(before)] * count, {})
                self.assertIn(f"received {count}", answer["problem"])

    def test_refuse_a_mask_with_other_values_than_zero_and_255(self) -> None:
        before, after = pair()
        mask = Image.new("L", before.size, 128)
        answer = self.problem([png(before), png(after), png(mask)], {})
        self.assertEqual(answer["problem"], "Allowed mask must contain only 0 and 255")


class InputProblemTests(unittest.TestCase):
    def test_name_the_image_that_is_no_image(self) -> None:
        before, _ = pair()
        cases = (
            ([png(before), b"garbage"], 1),
            ([b"garbage", png(before)], 0),
            ([png(before), png(before), b"garbage"], 2),
        )
        for images, index in cases:
            with self.subTest(index=index):
                answer = ask(build_request(images, {}))
                self.assertEqual(answer["image"], index)
                self.assertIn("not a readable image", answer["problem"])

    def test_name_the_image_in_a_format_that_is_not_listed(self) -> None:
        before, _ = pair()
        buffer = BytesIO()
        Image.new("RGBA", (16, 16)).save(buffer, "ICO")
        answer = ask(build_request([png(before), buffer.getvalue()], {}))

        self.assertEqual(answer["image"], 1)
        self.assertIn("The format ICO is not supported", answer["problem"])

    def test_name_the_image_with_a_mode_that_is_not_supported(self) -> None:
        before, _ = pair()
        deep = png(Image.new("I;16", before.size))
        answer = ask(build_request([png(before), deep], {}))

        self.assertEqual(answer["image"], 1)
        self.assertIn("16-bit", answer["problem"])

    def test_name_the_image_above_the_pixel_budget(self) -> None:
        before, _ = pair()
        wide = png(Image.new("1", (9000, 8000)))
        answer = ask(build_request([png(before), wide], {}))

        self.assertEqual(answer["image"], 1)
        self.assertIn("64,000,000 pixels", answer["problem"])

    def test_refuse_images_that_differ_in_size(self) -> None:
        first = png(Image.new("RGB", (100, 80)))
        second = png(Image.new("RGB", (120, 80)))

        answer = ask(build_request([first, second], {}))

        self.assertEqual(
            answer, {"problem": "The images differ in size: 100 × 80 and 120 × 80."}
        )

    def test_refuse_a_mask_of_another_size(self) -> None:
        before, after = pair()
        answer = ask(
            build_request([png(before), png(after), png(Image.new("L", (3, 3)))], {})
        )

        self.assertEqual(answer["image"], 2)
        self.assertIn("3 × 3", answer["problem"])

    def test_refuse_a_size_that_differs_after_the_orientation(self) -> None:
        exif = Image.Exif()
        exif[0x0112] = 6
        first = png(Image.new("RGB", (4, 2)), exif=exif)
        second = png(Image.new("RGB", (4, 2)))

        answer = ask(build_request([first, second], {}))

        self.assertEqual(
            answer, {"problem": "The images differ in size: 2 × 4 and 4 × 2."}
        )


class LeakTests(unittest.TestCase):
    """Run `main` in this process, with its own streams and a patched operation."""

    def run_main(self, stdin: bytes) -> tuple[int, bytes]:
        return run_in_process(stdin)

    def request(self) -> bytes:
        before, after = pair()
        return build_request([png(before), png(after)])

    def test_an_unexpected_error_names_only_its_type(self) -> None:
        error = RuntimeError("secret /home/cook/private.png")
        with mock.patch.object(_worker, "diff", side_effect=error):
            code, out = self.run_main(self.request())

        self.assertEqual(code, 0)
        self.assertEqual(
            json.loads(out), {"problem": "The image worker failed with RuntimeError."}
        )
        self.assertNotIn(b"secret", out)
        self.assertNotIn(b"Traceback", out)

    def test_an_out_of_memory_error_gets_its_sentence(self) -> None:
        with mock.patch.object(_worker, "diff", side_effect=MemoryError("x")):
            code, out = self.run_main(self.request())

        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out), {"problem": _OUT_OF_MEMORY})

    def test_a_library_value_error_names_only_its_type(self) -> None:
        # < F7: a library's message could hold a path or a secret.
        error = ValueError("cannot identify /home/cook/private.png")
        with mock.patch.object(_worker, "diff", side_effect=error):
            code, out = self.run_main(self.request())

        self.assertEqual(code, 0)
        self.assertEqual(
            json.loads(out), {"problem": "The image worker failed with ValueError."}
        )
        self.assertNotIn(b"private", out)

    def test_a_value_error_of_the_decoder_names_only_its_type(self) -> None:
        with mock.patch.object(_protocol, "decode", side_effect=ValueError("secret")):
            code, out = self.run_main(self.request())

        self.assertEqual(code, 0)
        self.assertEqual(
            json.loads(out), {"problem": "The image worker failed with ValueError."}
        )

    def test_an_image_refusal_keeps_its_sentence(self) -> None:
        refusal = ImageRefusal("Too wide.")
        with mock.patch.object(_worker, "diff", side_effect=refusal):
            code, out = self.run_main(self.request())

        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out), {"problem": "Too wide."})

    def test_a_montage_value_error_names_only_its_type(self) -> None:
        before, _ = pair()
        request = build_request(
            [png(before)], {"panels": [{"image": 0}]}, operation="montage"
        )
        with mock.patch.object(_worker, "montage", side_effect=ValueError("secret")):
            code, out = self.run_main(request)

        self.assertEqual(code, 0)
        self.assertEqual(
            json.loads(out), {"problem": "The image worker failed with ValueError."}
        )

    def test_the_answer_is_one_line_ending_in_a_newline(self) -> None:
        code, out = self.run_main(self.request())

        self.assertEqual(code, 0)
        self.assertTrue(re.fullmatch(rb'\{"result":.*\}\n', out), out)
        self.assertEqual(out.count(b"\n"), 1)


@unittest.skipUnless(sys.platform.startswith("linux"), "RLIMIT_AS is Linux only")
class MemoryLimitTests(unittest.TestCase):
    def baseline_megabytes(self) -> int:
        """Measure the address space that an idle worker already uses."""
        code = (
            "import pantry_images._worker\n"
            "for line in open('/proc/self/status'):\n"
            "    if line.startswith('VmSize:'):\n"
            "        print(int(line.split()[1]) // 1024)\n"
        )
        done = subprocess.run(
            [sys.executable, "-E", "-s", "-B", "-c", code],
            capture_output=True,
            cwd=_SOURCE,
            env=server_environment(),
            check=True,
        )
        return int(done.stdout)

    def test_the_limit_stops_a_large_decode(self) -> None:
        # > A 7000 × 7000 RGB image needs about 140 MiB, more than the room left.
        data = png(Image.new("RGB", (7000, 7000)), compress_level=1)
        request = build_request([data, data], megabytes=self.baseline_megabytes() + 64)

        answer = ask(request)

        self.assertEqual(answer, {"problem": _OUT_OF_MEMORY})

    def test_the_same_request_passes_with_enough_memory(self) -> None:
        data = png(Image.new("RGB", (1500, 1500)), compress_level=1)
        megabytes = self.baseline_megabytes() + 512

        answer = ask(build_request([data, data], megabytes=megabytes))

        self.assertEqual(answer["result"]["summary"]["changed_pixels"], 0)


if __name__ == "__main__":
    unittest.main()
