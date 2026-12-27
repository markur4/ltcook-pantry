"""Fills assets/cards with 160 pictures of plant cards in eight folders, and their descriptions.

What is wrong in the set, outside the folders called drafts:

- no text: dune/fern.png, marsh/yew.png, wood/briar.png, where other folders have a text of that name
- empty text: meadow/hazel.txt, shore/lotus.txt
- no picture: garden/oak.txt, where other folders have a picture of an oak, and heath/zinnia.txt
- shared text: garden/larch.jpg and garden/larch.png
- damaged: dune/elm.jpg is cut off, hedge/ivy.png is a web page, shore/maple.jpg opens but its last
  third is empty, as after an interrupted copy, wood/poppy.png opens but lacks its last bytes
- wrong type: heath/cedar.png is a JPEG, meadow/orchid.jpg is a WebP
- copies: dune/aspen.png and marsh/aspen.png have the same bytes. garden/dogwood.png, heath/dogwood.png
  and wood/rowan.png show the same, but the last one was saved again with a note in it. hedge/holly.png
  and shore/holly.webp show the same in two formats.
- wrong size: marsh/clover.png is upright, meadow/thistle.png is one row short. The photo
  shore/samphire.jpg is stored turned and is shown at the right size.
- whole: 156 of 160 pictures
"""

import io
import random
from pathlib import Path

from PIL import Image, ImageDraw
from PIL.PngImagePlugin import PngInfo

FOLDERS = "dune garden heath hedge marsh meadow shore wood".split()
PLANTS = """alder aspen bamboo beech birch briar broom cedar clover daisy dogwood elder elm fern gorse
hazel heather holly iris ivy juniper kelp larch lilac lotus maple marram moss myrtle oak orchid osier
peony pine poppy rowan sage samphire sorrel thistle thrift willow yarrow yew""".split()
SIZE = (900, 600)
cards = Path("assets/cards")


def names_of(index: int) -> list[str]:
    """Twenty plants for each folder. Many plants have a card in several folders."""
    return sorted(PLANTS[(index * 11 + step * 7) % len(PLANTS)] for step in range(20))


def picture(seed: str, size: tuple[int, int] = SIZE) -> Image.Image:
    dice = random.Random(seed)
    image = Image.new("RGB", size, tuple(dice.randrange(170, 250) for _ in range(3)))
    draw = ImageDraw.Draw(image)
    for _ in range(60):
        x, y, wide = dice.randrange(size[0]), dice.randrange(size[1]), dice.randrange(12, 90)
        draw.ellipse([x, y, x + wide, y + wide // 2], fill=tuple(dice.randrange(256) for _ in range(3)))
    return image


def saved(image: Image.Image, kind: str, **options: object) -> bytes:
    file = io.BytesIO()
    image.save(file, kind, **options)
    return file.getvalue()


def write(name: str, content: bytes, text: str | None = "") -> None:
    path = cards / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    if text is not None:
        path.with_suffix(".txt").write_text(text or f"A card of {path.stem} from the {path.parent.name}.\n")


special = """dune/aspen dune/elm dune/fern garden/dogwood garden/larch heath/cedar heath/dogwood hedge/holly
hedge/ivy marsh/aspen marsh/clover marsh/yew meadow/hazel meadow/orchid meadow/thistle shore/holly
shore/lotus shore/maple shore/samphire wood/briar wood/poppy wood/rowan""".split()
# > The larch has two pictures, and the two orphans have none.
wanted = {folder: 20 for folder in FOLDERS} | {"garden": 19}
free = {"garden/oak", "heath/zinnia"}
for index, folder in enumerate(FOLDERS):
    own = [name.split("/")[1] for name in special if name.startswith(f"{folder}/")]
    others = [n for n in names_of(index) if n not in own and f"{folder}/{n}" not in free]
    others += [n for n in PLANTS if n not in own + others and f"{folder}/{n}" not in free]
    for name in others[: wanted[folder] - len(own)]:
        card = f"{folder}/{name}"
        kind = random.Random(card).choice(["png", "png", "png", "jpg", "webp"])
        options = {"png": {}, "jpg": {"quality": 85}, "webp": {"quality": 80}}[kind]
        write(f"{card}.{kind}", saved(picture(card), {"jpg": "JPEG"}.get(kind, kind.upper()), **options))

aspen, dogwood, holly = (saved(picture(name), "PNG") for name in ("aspen", "dogwood", "holly"))
write("dune/aspen.png", aspen)
write("marsh/aspen.png", aspen)
write("garden/dogwood.png", dogwood)
write("heath/dogwood.png", dogwood)
note = PngInfo()
note.add_text("Comment", "Saved again for the archive")
write("wood/rowan.png", saved(picture("dogwood"), "PNG", pnginfo=note, compress_level=9))
write("hedge/holly.png", holly)
write("shore/holly.webp", saved(picture("holly"), "WEBP", lossless=True))

photo = saved(picture("dune/elm"), "JPEG", quality=85)
write("dune/elm.jpg", photo[: len(photo) * 6 // 10])
write("hedge/ivy.png", b"<!doctype html><title>404</title><p>This picture has moved.</p>\n")
# > A decoder takes zeros for flat picture, about 24 bytes for each block. So only the empty end of a
# > photo with grain and a high quality is long enough to fill the picture, and then it opens.
grain = Image.frombytes("RGB", SIZE, random.Random("grain").randbytes(SIZE[0] * SIZE[1] * 3))
photo = saved(Image.blend(picture("shore/maple"), grain, 0.3), "JPEG", quality=95)
kept = len(photo) * 2 // 3
photo = photo[:kept] + bytes(len(photo) - kept)
Image.open(io.BytesIO(photo)).load()
write("shore/maple.jpg", photo)
write("wood/poppy.png", saved(picture("wood/poppy"), "PNG")[:-14])

write("heath/cedar.png", saved(picture("heath/cedar"), "JPEG", quality=85))
write("meadow/orchid.jpg", saved(picture("meadow/orchid"), "WEBP", quality=80))
write("marsh/clover.png", saved(picture("marsh/clover", (600, 900)), "PNG"))
write("meadow/thistle.png", saved(picture("meadow/thistle", (900, 599)), "PNG"))
turned = Image.Exif()
turned[0x0112] = 6
upright = picture("shore/samphire").transpose(Image.Transpose.ROTATE_90)
write("shore/samphire.jpg", saved(upright, "JPEG", quality=85, exif=turned))

write("dune/fern.png", saved(picture("dune/fern"), "PNG"), text=None)
write("marsh/yew.png", saved(picture("marsh/yew"), "PNG"), text=None)
write("wood/briar.png", saved(picture("wood/briar"), "PNG"), text=None)
write("meadow/hazel.png", saved(picture("meadow/hazel"), "PNG"))
write("shore/lotus.png", saved(picture("shore/lotus"), "PNG"))
write("garden/larch.png", saved(picture("garden/larch"), "PNG"))
write("garden/larch.jpg", saved(picture("garden/larch photo"), "JPEG", quality=85))
for empty in ("meadow/hazel", "shore/lotus"):
    (cards / f"{empty}.txt").write_text("")
for orphan in ("garden/oak", "heath/zinnia"):
    (cards / f"{orphan}.txt").write_text(f"A card of {orphan}.\n")

# > Nothing below counts, because the drafts are left out.
write("Drafts/aspen.png", aspen)
write("Drafts/nettle.png", saved(picture("nettle", (300, 200)), "PNG"), text=None)
write("wood/drafts/rush.png", b"", text=None)
