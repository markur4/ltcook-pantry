"""Writes inbox/sign.png, the picture of a shop sign, and 84 pictures below assets. Six of them show the
same picture: a copy of the file, three that were resized or saved again, a mirrored one, and one that is stored
turned with an EXIF orientation. Six others look alike but differ in a word, a color or the
arrangement, or only share the file name. One file is damaged, and one is blank."""

import random
import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

WORDS = [
    "ANCHOR",
    "BARLEY",
    "CANDLE",
    "DAMSON",
    "EMBER",
    "FERRY",
    "GARNET",
    "HARBOR",
    "INDIGO",
    "JASPER",
    "KETTLE",
    "LANTERN",
    "MARBLE",
    "NUTMEG",
    "ORCHID",
    "PEPPER",
    "QUARRY",
    "RIVET",
    "SADDLE",
    "THISTLE",
    "UMBER",
    "VIOLET",
    "WILLOW",
    "YARROW",
]
FOLDERS = ["north", "south", "east", "west"]
SIZE = (960, 640)
Color = tuple[int, int, int]


def color(dice: random.Random, low: int, high: int) -> Color:
    return (
        dice.randrange(low, high),
        dice.randrange(low, high),
        dice.randrange(low, high),
    )


def sign(
    seed: int,
    word: str | None = None,
    corner: Color | None = None,
    corner_at: int | None = None,
) -> Image.Image:
    """Paint the sign of a seed. The other arguments change one thing and leave the rest as it is."""
    dice = random.Random(seed)
    wide, high = SIZE
    ground, ink = color(dice, 120, 245), color(dice, 10, 110)
    image = Image.new("RGB", SIZE, ground)
    draw = ImageDraw.Draw(image)
    own_corner, own_at, own_word = (
        color(dice, 20, 240),
        dice.randrange(4),
        dice.choice(WORDS),
    )
    for _ in range(dice.randrange(5, 9)):
        x, y, r = dice.randrange(wide), dice.randrange(high), dice.randrange(30, 130)
        fill = color(dice, 60, 230)
        if dice.random() < 0.5:
            draw.ellipse([x - r, y - r, x + r, y + r], fill=fill)
        else:
            draw.rectangle([x - r, y - r // 2, x + r, y + r // 2], fill=fill)
    at = own_at if corner_at is None else corner_at
    x, y = (0 if at % 2 == 0 else wide), (0 if at < 2 else high)
    reach = dice.randrange(180, 280)
    far = (x, y + (reach if y == 0 else -reach)), (x + (reach if x == 0 else -reach), y)
    draw.polygon([(x, y), *far], fill=corner or own_corner)
    top = dice.randrange(200, 380)
    draw.rectangle(
        [110, top, wide - 110, top + 150],
        fill=color(dice, 235, 255),
        outline=ink,
        width=8,
    )
    font = ImageFont.load_default(110)
    draw.text((wide // 2, top + 72), word or own_word, ink, font, "mm")
    draw.rectangle([0, 0, wide - 1, high - 1], outline=ink, width=14)
    return image


def save(image: Image.Image, name: str, share: float = 1, **options: object) -> None:
    """Save a picture below assets, scaled by a share of its size."""
    size = (round(image.width * share), round(image.height * share))
    path = Path("assets") / name
    image.resize(size, Image.Resampling.LANCZOS).save(path, **options)


REFERENCE = 7


if __name__ == "__main__":
    for folder in FOLDERS:
        (Path("assets") / folder).mkdir(parents=True)
    Path("inbox").mkdir()
    reference = sign(REFERENCE, word="HARBOR")
    reference.save("inbox/sign.png")
    mirrored = ImageOps.mirror(reference)
    turned = Image.Exif()
    turned[0x0112] = 6

    shutil.copy("inbox/sign.png", "assets/north/014.png")
    save(reference, "south/032.jpg", 0.5, quality=60)
    save(reference, "east/047.webp", quality=70)
    save(mirrored, "west/058.jpg", 0.75, quality=85)
    save(
        reference.transpose(Image.Transpose.ROTATE_90),
        "east/063.jpg",
        0.8,
        quality=85,
        exif=turned,
    )
    save(reference, "south/071.png", 0.1875)

    save(sign(300), "north/sign.png")
    save(sign(REFERENCE, word="HARPER"), "west/009.jpg", 0.75, quality=85)
    save(
        sign(REFERENCE, word="HARBOR", corner=(236, 196, 40)),
        "south/021.jpg",
        quality=85,
    )
    save(sign(REFERENCE, word="HARBOR", corner_at=3), "east/029.png", 0.5)
    save(
        ImageOps.mirror(sign(REFERENCE, word="BARLEY")),
        "north/066.jpg",
        0.6,
        quality=80,
    )
    save(sign(REFERENCE, word="ARBOR"), "west/077.webp", 0.4, quality=75)

    Image.new("RGB", SIZE, (238, 236, 230)).save("assets/west/040.png")
    save(sign(400), "north/050.jpg", quality=85)
    broken = Path("assets/north/050.jpg")
    broken.write_bytes(broken.read_bytes()[:9000])

    taken = {path.stem for path in Path("assets").rglob("*.*")}
    dice = random.Random(1)
    for number in range(1, 84):
        if f"{number:03}" not in taken:
            suffix, options = dice.choice(
                [("jpg", {"quality": 85}), ("webp", {"quality": 80}), ("png", {})]
            )
            share = dice.choice([0.4, 0.5, 0.75, 1])
            save(
                sign(1000 + number),
                f"{FOLDERS[number % 4]}/{number:03}.{suffix}",
                share,
                **options,
            )
