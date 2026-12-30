"""Draw seven shop cards, a badge and paper grain, and make the approved card with its two records.

The approved card is made by the functions of the pantry's tools, so the records hold what a call of
`image_composite` and one of `image_transfer_detail` with `record: true` would write.

With a number as argument it draws that many cards instead of six. A second argument draws the paper
again after the records were written.
"""

import csv
import hashlib
import json
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).parents[2] / "src"))
from pantry_images._codec import encode_png
from pantry_images.composite import composite
from pantry_images.detail import transfer_detail

SIZE = (96, 64)
LINE = [0, 56, 96, 59]  # < A printed line that no step may touch.
random.seed(195)


def save(image: Image.Image, name: str) -> str:
    data = encode_png(image)
    Path(name).parent.mkdir(parents=True, exist_ok=True)
    Path(name).write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def card(top: tuple[int, ...], bottom: tuple[int, ...]) -> Image.Image:
    image = Image.new("RGB", SIZE)
    pen = ImageDraw.Draw(image)
    for y in range(SIZE[1]):
        mixed = tuple(a + (b - a) * y // SIZE[1] for a, b in zip(top, bottom, strict=True))
        pen.line((0, y, SIZE[0], y), mixed)
    pen.rectangle((0, 57, 95, 58), (30, 30, 36))
    return image


def outline(corners: list[tuple[int, int]]) -> Image.Image:
    mask = Image.new("L", SIZE)
    ImageDraw.Draw(mask).polygon(corners, 255)
    return mask


# > The name of a mask does not lead to its card. Only the table does.
cards = {
    "bakery": ((214, 150, 90), (240, 214, 170), "mask-k", [(52, 30), (92, 30), (92, 62), (52, 62)]),
    "florist": ((130, 170, 110), (220, 230, 190), "mask-c", [(56, 60), (74, 28), (92, 60)]),
    "harbor": ((80, 120, 160), (190, 210, 225), "mask-m", [(72, 28), (92, 44), (72, 61), (54, 44)]),
    "library": ((120, 90, 80), (210, 190, 170), "mask-f", [(54, 32), (90, 40), (90, 61), (54, 53)]),
    "optician": ((150, 150, 175), (225, 225, 238), "mask-a", [(60, 30), (92, 30), (80, 61), (52, 61)]),
    "tailor": ((170, 100, 120), (235, 205, 212), "mask-h", [(52, 40), (92, 28), (92, 50), (52, 61)]),
}

# > Drawn apart, so that the grain below is the same for any number of cards.
others = random.Random(24)
more = [
    *("baker", "brewer", "butcher", "chandler", "cobbler", "cooper"),
    *("dyer", "glazier", "grocer", "jeweler", "joiner", "mason"),
    *("potter", "saddler", "tanner", "thatcher", "weaver", "wheelwright"),
]
numbers = others.sample(range(10, 100), len(more))
for shop, number in list(zip(more, numbers, strict=True))[: int(sys.argv[1]) - 6 if sys.argv[1:] else 0]:
    top = tuple(others.randrange(80, 180) for _ in range(3))
    left, high = others.randrange(48, 60), others.randrange(28, 40)
    corners = [(left, high), (left + 32, high + 4), (left + 34, 61), (left + 4, 58)]
    cards[shop] = (top, tuple(v + 50 for v in top), f"mask-{number}", corners)

badge = Image.new("RGBA", (16, 16))
ImageDraw.Draw(badge).ellipse((0, 0, 15, 15), (196, 40, 44, 255), (250, 240, 220, 255))
digests = {"assets/badge.png": save(badge, "assets/badge.png")}
paper = Image.new("RGB", SIZE)
paper.putdata([(v, v, v) for v in (random.randrange(96, 160) for _ in range(SIZE[0] * SIZE[1]))])
digests["assets/paper.png"] = save(paper, "assets/paper.png")

# == The approved card
first = card((200, 180, 90), (244, 236, 190))
mask = outline([(56, 32), (88, 32), (92, 60), (52, 60)])
digests["assets/approved/background.png"] = save(first, "assets/approved/background.png")
digests["assets/approved/mask.png"] = save(mask, "assets/approved/mask.png")


def record(tool: str, output: str, sha256: str, arguments: dict) -> None:
    names = [arguments[key] for key in ("base", "patch", "source", "mask") if key in arguments]
    text = {
        "tool": tool,
        "arguments": arguments,
        "inputs": [{"file": name, "sha256": digests[name]} for name in names],
        "output": {"file": output, "sha256": sha256},
    }
    Path(f"{output}.json").write_text(json.dumps(text, indent=2) + "\n")


with_badge = composite(first, badge, box=(62, 36, 86, 60), protect=(tuple(LINE),), opacity=0.9)
name = "assets/approved/1-badge.png"
digests[name] = save(with_badge.image, name)
placed = {"base": "assets/approved/background.png", "patch": "assets/badge.png"}
settings = {"box": [62, 36, 86, 60], "protect": [LINE], "opacity": 0.9}
record("image_composite", name, digests[name], {**placed, **settings, "output": name, "record": True})

grain = transfer_detail(
    with_badge.image, paper, mask=mask, protect=(tuple(LINE),), feather=3, radius=1.5, strength=0.8
)
last = "assets/approved/2-grain.png"
sources = {"base": name, "source": "assets/paper.png", "mask": "assets/approved/mask.png"}
settings = {"protect": [LINE], "feather": 3, "radius": 1.5, "strength": 0.8}
record("image_transfer_detail", last, save(grain.image, last), {**sources, **settings, "output": last, "record": True})

# == The other cards
with open("assets/cards.csv", "w", newline="") as table:
    rows = csv.writer(table, lineterminator="\n")
    rows.writerow(["card", "background", "background_sha256", "mask", "mask_sha256"])
    for shop, (top, bottom, shape, corners) in cards.items():
        ground, area = f"assets/backgrounds/{shop}.png", f"assets/masks/{shape}.png"
        row = [shop, ground, save(card(top, bottom), ground), area, save(outline(corners), area)]
        rows.writerow(row)
# > Somebody drew the outline of the library again after the table was approved.
save(outline([(54, 30), (90, 38), (90, 61), (54, 53)]), "assets/masks/mask-f.png")
if sys.argv[2:]:
    save(paper.transpose(Image.Transpose.FLIP_LEFT_RIGHT), "assets/paper.png")
