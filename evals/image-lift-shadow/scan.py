"""Draw a scan of a letter on rough paper with a dark fold, a stamp, ink and a torn, transparent edge."""

import random

from PIL import Image, ImageDraw, ImageFont

SIZE = (480, 320)
random.seed(197)

scan = Image.new("RGBA", SIZE)
grain = [random.randrange(-14, 15) for _ in range(SIZE[0] * SIZE[1])]
paper = []
for i, noise in enumerate(grain):
    x = i % SIZE[0]
    # > The fold gets darker over six pixels, so a lift with that edge evens it out.
    dark = round(32 * min(max(min(x - 149.5, 269.5 - x) / 6, 0), 1))
    paper.append((196 + noise - dark, 188 + noise - dark, 170 + noise - dark, 255))
scan.putdata(paper)

pen = ImageDraw.Draw(scan)
font = ImageFont.load_default(22)
pen.text((40, 60), "Dear Ms Lindgren, the boat is ready.", (52, 44, 60, 255), font)
pen.text((40, 200), "Please bring the green lantern.", (52, 44, 60, 255), font)
# > A label glued over the fold, almost white, so that lifting it would clip.
pen.rectangle((180, 110, 239, 149), (240, 238, 232, 255))
# > The stamp lies in the fold as well and must stay as it is.
pen.ellipse((190, 250, 229, 289), (150, 40, 44, 255))
# > The torn edge shows nothing, but its pixels still hold a color.
for x in range(SIZE[0]):
    for y in range(305 + (x * 7 % 11), SIZE[1]):
        scan.putpixel((x, y), (12, 200, 90, 0))
scan.save("assets/letter.png")
