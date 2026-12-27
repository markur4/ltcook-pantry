"""Fills assets/draft and assets/final with two versions of numbered picture cards: a symbol, a word and
mostly a small sun. The final version is painted again, so its paper, positions and sizes differ
everywhere, and a comparison of pixels finds every card changed. Four cards differ in content.

`cards.py pair` writes only the two versions of one card, for the control."""

import math
import random
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont

COLORS = {
    "red": (200, 48, 44),
    "green": (52, 140, 66),
    "blue": (42, 88, 186),
    "orange": (232, 132, 30),
    "purple": (128, 62, 158),
    "brown": (120, 78, 46),
}
SYMBOLS = ["star", "ring", "square", "triangle", "circle", "cross"]
WORDS = (
    "APPLE BASIL CARROT DATE ELDER FENNEL GINGER HAZEL IRIS JUNIPER KALE LEEK MINT "
    "NETTLE OLIVE PEAR QUINCE RADISH SAGE THYME URID VANILLA WALNUT YAM ZINNIA CLOVE"
)
CHANGED = {
    7: {"symbol": "triangle"},
    12: {"word": "LEAK"},
    21: {"color": "blue"},
    25: {"sun": False},
}
MISSING = {"draft": 17, "final": 4}


def content(number: int) -> dict[str, object]:
    return {
        "symbol": SYMBOLS[(number * 5 + 1) % 6] if number != 7 else "star",
        "color": list(COLORS)[(number * number + number // 4) % 6]
        if number != 21
        else "green",
        "word": WORDS.split()[number - 1],
        "sun": number % 6 != 0,
    }


def outline(
    symbol: str, x: float, y: float, r: float, turn: float
) -> list[tuple[float, float]]:
    corners, inner = {"star": (10, 0.42), "square": (4, 1), "triangle": (3, 1)}[symbol]
    start = turn - math.pi / 2 + (math.pi / 4 if symbol == "square" else 0)
    points: list[tuple[float, float]] = []
    for index in range(corners):
        far = r * (inner if index % 2 and symbol == "star" else 1)
        angle = start + 2 * math.pi * index / corners
        points.append((x + far * math.cos(angle), y + far * math.sin(angle)))
    return points


def card(number: int, version: str) -> Image.Image:
    dice = random.Random(f"{version} {number}")
    facts = content(number) | (CHANGED.get(number, {}) if version == "final" else {})
    wide, high = (480, 640) if number % 5 == 0 else (640, 480)
    paper = tuple(dice.randrange(222, 244) for _ in range(3))
    image = Image.new("RGB", (wide * 2, high * 2), paper)
    draw = ImageDraw.Draw(image)
    x, y = wide + dice.randrange(-50, 50), high * 0.86 + dice.randrange(-36, 36)
    r, color = dice.randrange(200, 250), COLORS[str(facts["color"])]
    symbol, turn = str(facts["symbol"]), dice.uniform(-0.12, 0.12)
    if symbol in ("circle", "ring"):
        width = 70 if symbol == "ring" else 0
        draw.ellipse(
            [x - r, y - r, x + r, y + r],
            fill=None if width else color,
            outline=color,
            width=width,
        )
    elif symbol == "cross":
        for dx, dy in (
            (math.cos(turn), math.sin(turn)),
            (-math.sin(turn), math.cos(turn)),
        ):
            draw.line(
                [x - r * dx, y - r * dy, x + r * dx, y + r * dy], fill=color, width=80
            )
    else:
        draw.polygon(outline(symbol, x, y, r, turn), fill=color)
    if facts["sun"]:
        left, top = (
            wide * 2 - 130 + dice.randrange(-20, 20),
            50 + dice.randrange(-16, 16),
        )
        draw.ellipse(
            [left, top, left + 56, top + 56],
            fill=(246, 196, 40),
            outline=(170, 120, 10),
            width=4,
        )
    font = ImageFont.load_default(56)
    draw.text(
        (wide + dice.randrange(-40, 40), high * 2 - 100),
        str(facts["word"]),
        (40, 40, 40),
        font,
        "mm",
    )
    draw.text((60, 40), f"{number:02}", (90, 90, 90), ImageFont.load_default(56))
    small = image.resize((wide, high), Image.Resampling.LANCZOS)
    random.seed(f"{version} {number}")
    grain = Image.frombytes(
        "L", (wide // 4, high // 4), random.randbytes(wide * high // 16)
    )
    grain = grain.point(lambda value: 238 + value // 15).resize(
        (wide, high), Image.Resampling.BICUBIC
    )
    return ImageChops.multiply(small, grain.convert("RGB"))


if __name__ == "__main__":
    if sys.argv[1:] == ["pair"]:
        Path("assets").mkdir(exist_ok=True)
        card(7, "draft").save("assets/ginger-old.jpg", quality=88)
        card(7, "final").save("assets/ginger-new.jpg", quality=88)
        sys.exit()
    for version, missing in MISSING.items():
        folder = Path("assets") / version
        folder.mkdir(parents=True)
        for number in range(1, 27):
            if number != missing:
                card(number, version).save(folder / f"{number:02}.jpg", quality=88)
