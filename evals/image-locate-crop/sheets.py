"""Writes 20 sheets with six shop signs each, and five cut-outs in inbox: one as it was cut, one that was
reduced and saved as a JPEG, one that was enlarged and turned, one of a sign that two sheets share, and
one of a sign that no sheet has. Every word stands on several signs, in other colors and arrangements.
With --boxes it prints where the cut-outs lie, for the patterns of the graders."""

import math
import random
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).parent.parent / "image-similarity"))
from signs import sign  # noqa: E402

COLUMNS, ROWS = 3, 2
CELL = (480, 320)
SHEETS = 20
SHARED = 2505
SHARED_AT = {5: 1, 12: 3}
MISSING = 9001

UNTOUCHED = (7, (530, 402, 770, 560))
REDUCED = (16, (1000, 90, 1300, 300))
SHARED_PART = (100, 80, 330, 250)
# > The middle and the size of the region on the sheet, and how it was changed.
TURNED = (3, (640, 520), (240, 170), 4.0, 1.5)


def sheet(number: int) -> Image.Image:
    image = Image.new("RGB", (COLUMNS * CELL[0], ROWS * CELL[1]))
    for index in range(COLUMNS * ROWS):
        seed = 2000 + 10 * number + index
        if SHARED_AT.get(number) == index:
            seed = SHARED
        row, column = divmod(index, COLUMNS)
        small = sign(seed).resize(CELL, Image.Resampling.LANCZOS)
        image.paste(small, (column * CELL[0], row * CELL[1]))
    return image


def grained(image: Image.Image, seed: int) -> Image.Image:
    """Add a paper grain, so that no area is quite flat."""
    noise = random.Random(seed).randbytes(image.width * image.height)
    grain = Image.frombytes("L", image.size, noise).point(lambda value: value // 32)
    return Image.merge(
        "RGB",
        [
            Image.composite(band, band.point(lambda value: max(0, value - 8)), mask)
            for band, mask in ((b, grain.point(lambda v: v * 36)) for b in image.split())
        ],
    )


def turned(image: Image.Image) -> tuple[Image.Image, list[tuple[float, float]]]:
    """Cut a turned region, enlarged, and return its corners on the sheet too."""
    _, (x, y), (wide, high), degrees, enlarged = TURNED
    size = (round(wide * enlarged), round(high * enlarged))
    turn = math.radians(degrees)
    a, b = math.cos(turn) / enlarged, math.sin(turn) / enlarged
    left = x - (a * size[0] / 2 - b * size[1] / 2)
    top = y - (b * size[0] / 2 + a * size[1] / 2)
    cut = image.transform(
        size, Image.Transform.AFFINE, (a, -b, left, b, a, top), Image.Resampling.BICUBIC
    )
    ends = ((0, 0), (size[0], 0), size, (0, size[1]))
    return cut, [(a * u - b * v + left, b * u + a * v + top) for u, v in ends]


if __name__ == "__main__":
    sheets = {n: grained(sheet(n), n) for n in range(1, SHEETS + 1)}
    cut, corners = turned(sheets[TURNED[0]])
    if "--boxes" in sys.argv:
        across, down = zip(*corners, strict=True)
        print("c.png", TURNED[0], min(across), min(down), max(across), max(down))
        sys.exit()
    Path("sheets").mkdir()
    Path("inbox").mkdir()
    for number, image in sheets.items():
        image.save(f"sheets/{number:02}.png")

    sheets[UNTOUCHED[0]].crop(UNTOUCHED[1]).save("inbox/a.png")
    part = sheets[REDUCED[0]].crop(REDUCED[1])
    part.resize((180, 126), Image.Resampling.LANCZOS).save("inbox/b.jpg", quality=80)
    cut.save("inbox/c.png")
    for name, seed in (("d", SHARED), ("e", MISSING)):
        whole = grained(sign(seed).resize(CELL, Image.Resampling.LANCZOS), seed)
        part = whole.crop(SHARED_PART)
        part.resize((184, 136), Image.Resampling.LANCZOS).save(f"inbox/{name}.png")
