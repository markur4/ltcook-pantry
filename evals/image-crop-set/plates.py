"""Fills assets/plates with a map with transparent parts, a photo that is stored turned and says where
it was taken, and a label. The photo also carries a comment and a color profile."""

import random
from pathlib import Path

from PIL import Image, ImageCms, ImageDraw

plates = Path("assets/plates")
plates.mkdir(parents=True)


def picture(seed: str, size: tuple[int, int], mode: str = "RGB") -> Image.Image:
    dice = random.Random(seed)
    image = Image.new(mode, size, tuple(dice.randrange(150, 240) for _ in range(3)))
    draw = ImageDraw.Draw(image)
    for _ in range(400):
        x, y, wide = dice.randrange(size[0]), dice.randrange(size[1]), dice.randrange(10, 140)
        fill = tuple(dice.randrange(256) for _ in range(len(image.getbands())))
        draw.ellipse([x, y, x + wide, y + wide // 2], fill=fill)
    return image


picture("map", (2400, 1600), "RGBA").save(plates / "map.png")
picture("label", (1200, 900)).save(plates / "label.webp", quality=90)

exif = Image.Exif()
exif[0x0112] = 6  # < Stored turned: a viewer shows it 1800 wide and 2400 high.
exif.get_ifd(0x8825).update({1: "N", 2: (54.0, 11.0, 7.0), 3: "E", 4: (7.0, 53.0, 2.0)})
upright = picture("shelf", (1800, 2400))
upright.transpose(Image.Transpose.ROTATE_90).save(
    plates / "shelf.jpg",
    quality=92,
    exif=exif,
    comment=b"Taken at the cook's house",
    icc_profile=ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes(),
)
