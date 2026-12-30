"""Draw a poster with a hill, a sign on it and a badge, stored turned as a phone stores a photo."""

import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

SIZE = (420, 300)
random.seed(193)

poster = Image.new("RGB", SIZE, (176, 208, 232))
pen = ImageDraw.Draw(poster)
# > Level, upright and at 45 degrees, so that the exact outline and a drawn one are the same pixels.
pen.polygon(
    [(30, 190), (150, 70), (250, 70), (390, 210), (390, 280), (30, 280)], (96, 142, 84)
)
for _ in range(500):
    x, y = random.randrange(40, 380), random.randrange(120, 278)
    pen.line((x, y, x + 3, y - 6), (70, random.randrange(100, 150), 60))
pen.rectangle((180, 150, 279, 199), (250, 244, 224), (90, 60, 40))
pen.text((190, 160), "HILL FARM", (90, 30, 20), ImageFont.load_default(18))
pen.ellipse((330, 20, 389, 79), (240, 196, 60))

exif = Image.Exif()
exif[0x0112] = 6  # < A viewer turns the stored pixels a quarter to the right.
poster.transpose(Image.Transpose.ROTATE_90).save(Path("assets/poster.png"), exif=exif)
