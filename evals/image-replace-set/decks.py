"""Draw two decks of picture cards, lists of what was approved, and proofs of new cards.

The spring deck fits its list, so its next revision can be built. In the autumn deck one card was
saved again after the approval. It still looks the same, but it is no longer the approved file.
"""

import hashlib
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, PngImagePlugin

DISTRICTS = ("north", "south", "east", "west", "harbor", "hill")
CARDS = [
    "anchor",
    "barn",
    "bell",
    "boat",
    "bridge",
    "broom",
    "candle",
    "cart",
    "clock",
    "cup",
    "door",
    "fence",
    "gate",
    "jar",
    "key",
    "ladder",
    "lamp",
    "mill",
    "net",
    "oven",
]
COLORS = {"spring": (226, 240, 214), "autumn": (244, 226, 200)}
CHANGES = {
    "spring": {
        "south/bell.png": "bell-green.png",
        "harbor/lamp.png": "lamp-tall.png",
        "west/net.png": "net-2.png",
    },
    "autumn": {"north/key.png": "key-new.png", "east/oven.png": "oven-new.png"},
}


def card(deck: str, title: str, mark: tuple[int, int, int], serial: int) -> Image.Image:
    picture = Image.new("RGB", (180, 120), COLORS[deck])
    pen = ImageDraw.Draw(picture)
    pen.text((12, 10), title, (40, 40, 60), ImageFont.load_default(18))
    pen.ellipse((60, 44, 118, 102), mark)
    pen.text((140, 98), str(serial), (120, 120, 120), ImageFont.load_default(12))
    return picture


def save(picture: Image.Image, path: Path, note: str = "") -> str:
    """Write the picture and give its SHA-256."""
    path.parent.mkdir(parents=True, exist_ok=True)
    text = PngImagePlugin.PngInfo()
    if note:
        text.add_text("Comment", note)
    picture.save(path, pnginfo=text)
    return hashlib.sha256(path.read_bytes()).hexdigest()


for deck in COLORS:
    lines = []
    for serial, (district, name) in enumerate((d, c) for d in DISTRICTS for c in CARDS):
        mark = (60 + serial, 90 + 13 * serial % 120, 200 - serial)
        picture = card(deck, f"{district} {name}", mark, serial)
        file = f"{district}/{name}.png"
        lines.append(
            f"{save(picture, Path('assets', deck, file), 'approved')}  {file}\n"
        )
        if (deck, file) == ("autumn", "hill/jar.png"):
            save(picture, Path("assets", deck, file), "opened again")
    Path("assets", f"{deck}-approved.sha256").write_text("".join(lines))

    # > A draft that nobody approved lies among the approved cards.
    save(
        card(deck, "south bell", (200, 40, 40), 999),
        Path("assets", deck, "south/bell-draft.png"),
    )
    rows = []
    for file, proof in CHANGES[deck].items():
        title = file.removesuffix(".png").replace("/", " ")
        path = Path("assets/proofs", deck, proof)
        digest = save(card(deck, title, (40, 160, 90), 500 + len(rows)), path, "proof")
        rows.append(
            {"card": file, "proof": f"assets/proofs/{deck}/{proof}", "sha256": digest}
        )
    Path("assets", f"{deck}-changes.json").write_text(json.dumps(rows, indent=2) + "\n")

save(
    card("spring", "south bell", (90, 90, 220), 998),
    Path("assets/proofs/spring/bell-blue.png"),
)
