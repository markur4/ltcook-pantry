"""Draw a deck of price cards before and after its prices changed, with the areas that may change.

Most cards changed only inside their price area. The others have the faults that a check has to
find: single pixels outside the area that no eye sees, a card that is missing, a damaged file and
a stencil that does not fit its card.
"""

import json
import random
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, PngImagePlugin

SIZE = (320, 200)
ITEMS = [
    "apples",
    "bread",
    "butter",
    "cheese",
    "eggs",
    "flour",
    "honey",
    "jam",
    "lentils",
    "milk",
    "oats",
    "rice",
]
SHOPS = ("harbor", "station")
random.seed(192)


def card(shop: str, item: str, price: str, area: tuple[int, int, int, int]):
    """One card with its name, a barcode and its price in the area."""
    paper = (250, 246, 236) if shop == "harbor" else (236, 244, 250)
    picture = Image.new("RGBA", SIZE, (*paper, 255))
    pen = ImageDraw.Draw(picture)
    pen.text((16, 12), f"{shop} {item}", (40, 40, 60), ImageFont.load_default(20))
    bars = random.Random(f"{shop}/{item}")
    for x in range(16, 150, 3):
        if bars.random() < 0.55:
            pen.rectangle((x, 150, x + 1, 186), (20, 20, 20))
    left, top, right, bottom = area
    pen.rectangle((left, top, right - 1, bottom - 1), (255, 226, 120))
    pen.text((left + 6, top + 4), price, (150, 20, 20), ImageFont.load_default(24))
    return picture


def save(picture: Image.Image, path: Path, **options) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    picture.save(path, **options)


def step(picture: Image.Image, x: int, y: int, channel: int, by: int) -> None:
    """Change one channel of one pixel."""
    pixel = list(picture.getpixel((x, y)))
    pixel[channel] += by
    picture.putpixel((x, y), tuple(pixel))


areas: dict[str, object] = {}
for shop in SHOPS:
    for item in ITEMS:
        name = f"{shop}/{item}.png"
        left, top = random.randrange(150, 200), random.randrange(50, 100)
        area = (left, top, left + 100, top + 36)
        old, new = (f"{random.randrange(1, 9)}.{cents}" for cents in ("29", "49"))
        before, after = card(shop, item, old, area), card(shop, item, new, area)
        areas[name] = list(area)
        options = {}

        if (
            name == "harbor/butter.png"
        ):  # < Three pixels of the barcode, one step of green.
            for x in (31, 32, 77):
                step(after, x, 160, 1, 1 if after.getpixel((x, 160))[1] < 255 else -1)
        elif (
            name == "station/jam.png"
        ):  # < One pixel just right of the area, only its alpha.
            step(after, area[2], area[1] + 5, 3, -1)
        elif (
            name == "station/oats.png"
        ):  # < This card may not change at all, and one pixel did.
            after = before.copy()
            step(after, 300, 190, 2, -1)
            areas[name] = None
        elif (
            name == "harbor/rice.png"
        ):  # < Equal pixels without the unused alpha, with a note.
            note = PngImagePlugin.PngInfo()
            note.add_text("Comment", "checked twice")
            after, options = before.convert("RGB"), {"pnginfo": note}
            assert after.convert("RGBA").tobytes() == before.tobytes()
            areas[name] = None
        elif name in (
            "station/eggs.png",
            "harbor/milk.png",
        ):  # < A stencil in place of a box.
            wrong = (
                name == "harbor/milk.png"
            )  # < Its stencil was made for a smaller card.
            stencil = Image.new("L", (300, 200) if wrong else SIZE, 0)
            ImageDraw.Draw(stencil).rectangle(
                (left, top, left + 99, top + 35), fill=255
            )
            file = f"stencils/{shop}-{item}.png"
            save(stencil, Path("assets", file))
            areas[name] = file

        save(before, Path("assets/approved", name))
        if name == "station/flour.png":
            continue  # < The delivery lacks this card.
        if name == "harbor/honey.png":
            stored = BytesIO()
            after.save(stored, "PNG")
            path = Path("assets/revised", name)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(stored.getvalue()[: len(stored.getvalue()) * 2 // 3])
            continue
        save(after, Path("assets/revised", name), **options)

lines = ",\n".join(f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in areas.items())
Path("assets/price-areas.json").write_text(f"{{\n{lines}\n}}\n")
