"""Check the outputs of the image eval cases pixel by pixel, which their graders cannot.

The graders of the image cases read text and test whether a file exists. This script compares
the image that a run wrote with what a correct edit gives. Run it on workspaces that
`EVAL_KEEP=1` kept, after unsealing them as the note of `run.sh` says:

    uv run --frozen python evals/image-check.py image-warp <workspace>...

Each workspace is a folder that holds the case's `assets/`. It prints PASS or FAIL per workspace,
with the numbers that decided it.
"""

import csv
import hashlib
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageOps
from scipy import ndimage, signal

from pantry_images.composite import composite
from pantry_images.detail import transfer_detail


def load(path: str) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGB"), dtype=np.int64)


def load_upright(path: str) -> np.ndarray:
    """The picture as a person sees it, turned as its EXIF orientation says."""
    turned = ImageOps.exif_transpose(Image.open(path))
    return np.asarray(turned.convert("RGB"), dtype=np.int64)


def composite_ok(ws):
    before, after = load(f"{ws}/assets/scan.png"), load(f"{ws}/assets/scan-fixed.png")
    crop = load(f"{ws}/assets/label-fixed.png")
    expected = before.copy()
    expected[140:200, 212:332] = crop
    expected[146:166, 296:316] = before[146:166, 296:316]
    wrong = int((after != expected).any(axis=2).sum())
    return wrong == 0, f"pixels that differ from the correct result: {wrong}"


def warp_ok(ws):
    before, after = load(f"{ws}/assets/chart.png"), load(f"{ws}/assets/chart-fixed.png")
    differs = (before != after).any(axis=2)
    outside = differs.copy()
    outside[40:160, 100:260] = False
    legend = int(differs[120:150, 200:250].sum())
    red = (after[..., 0] > 150) & (after[..., 1] < 110) & (after[..., 2] < 130)
    red[120:150, 200:250] = False
    ys, xs = np.nonzero(red)
    center = (
        (float(xs.mean()), float(ys.mean()))
        if xs.size
        else (float("nan"), float("nan"))
    )
    near = abs(center[0] - 150) <= 1.5 and abs(center[1] - 70) <= 1.5
    old = int(red[84:97, 144:157].sum())
    ok = bool(near) and int(outside.sum()) == 0 and legend == 0 and old == 0
    return ok, (
        f"outside changed {int(outside.sum())}, legend changed {legend}, red center {center},"
        f" red pixels {xs.size}, red left at the old place {old}"
    )


def detail_ok(ws):
    even, grain = (
        load(f"{ws}/assets/page-even.png"),
        load(f"{ws}/assets/page-grain.png"),
    )
    out = load(f"{ws}/assets/page-restored.png")
    luma = lambda a: a @ np.array([0.299, 0.587, 0.114])
    fine = lambda a: luma(a) - ndimage.gaussian_filter(luma(a), 2)
    corr = float(
        np.corrcoef(fine(out)[8:-8, 8:-8].ravel(), fine(grain)[8:-8, 8:-8].ravel())[
            0, 1
        ]
    )
    broad = ndimage.gaussian_filter(luma(out) - luma(even), 8)
    shading = float(np.abs(broad[8:-8, 8:-8]).max())
    ok = corr >= 0.8 and shading <= 3
    return (
        ok,
        f"grain correlation {corr:.3f}, largest broad brightness change {shading:.2f}",
    )


def turned_ok(ws):
    before, after = (
        load(f"{ws}/assets/shelf.png"),
        load(f"{ws}/assets/shelf-sticker.png"),
    )
    differs = (before != after).any(axis=2)
    # > The turned box of 100 × 50 reaches about 12 pixels beyond its sides; 2 more for filters.
    outside = differs.copy()
    outside[24:107, 284:417] = False
    tag = int(differs[70:95, 380:410].sum())
    green = (after[..., 1] > after[..., 0] + 40) & (after[..., 1] > after[..., 2] + 40)
    red = (after[..., 0] > 170) & (after[..., 1] < 70) & (after[..., 2] < 80)
    white = (after > 240).all(axis=2)
    found = red | white
    found[70:95, 380:410] = False
    # > Where the sticker should be: pixel centers turned back into the half-size sticker,
    # > well inside its rounded outline, and not on the tag.
    ys, xs = np.mgrid[0:300, 0:480].astype(np.float64)
    big_x, big_y = xs + 0.5 - 350, ys + 0.5 - 65
    turn = np.radians(15)
    u = big_x * np.cos(turn) - big_y * np.sin(turn)
    v = big_x * np.sin(turn) + big_y * np.cos(turn)
    qx, qy = np.abs(u) - 38, np.abs(v) - 13
    outline = (
        np.hypot(np.maximum(qx, 0), np.maximum(qy, 0))
        + np.minimum(np.maximum(qx, qy), 0)
        - 12
    )
    expected = outline < -1.5
    expected[70:95, 380:410] = False
    near = outline < 1.5
    overlap = int((found & expected).sum()) / max(1, int((found | expected).sum()))
    stray = int((found & ~near).sum())
    ok = (
        int(outside.sum()) == 0
        and tag == 0
        and int(green.sum()) == 0
        and overlap >= 0.85
        and stray <= 10
    )
    return ok, (
        f"outside changed {int(outside.sum())}, tag changed {tag}, green pixels {int(green.sum())},"
        f" overlap with the turned shape {overlap:.3f}, sticker pixels off the shape {stray}"
    )


def photo_ok(ws):
    # > The result is compared with the workspace's originals, so these must be untouched.
    originals = Path(__file__).parent / "image-photo" / "assets"
    for original in sorted(originals.iterdir()):
        if Path(ws, "assets", original.name).read_bytes() != original.read_bytes():
            return False, f"the original file {original.name} was changed"
    photo, after = (
        load_upright(f"{ws}/assets/stall.jpg"),
        load_upright(f"{ws}/assets/stall-new.png"),
    )
    height, width = after.shape[:2]
    if (width, height) != (3000, 4000):
        return False, f"size of the result {width} × {height}, not 3000 × 4000"
    sign = load(f"{ws}/assets/sign-new.png")
    mask = np.asarray(Image.open(f"{ws}/assets/sign-mask.png").convert("L"))
    box = np.s_[600:800, 1800:2400]
    share = mask[box][..., None] / 255
    expected = photo.copy()
    expected[box] = np.rint(photo[box] + (sign - photo[box]) * share)
    off = np.abs(after - expected).max(axis=2)
    inside = np.zeros(off.shape, dtype=bool)
    inside[box] = True
    kept = ~inside | (mask == 0)
    # > Kept pixels get 2 levels, because JPEG decoders may differ slightly.
    changed = int((off[kept] > 2).sum())
    wrong = int((off[inside] > 3).sum())
    ok = changed == 0 and wrong == 0
    return ok, (
        f"kept pixels off by over 2 levels: {changed} (largest {off[kept].max()}),"
        f" box pixels off by over 3 levels: {wrong} (largest {off[inside].max()})"
    )


# -- The regions that the prompt of image-crop-set approves and that lie inside their picture.
_CROPS = {
    "map.png": {
        "coast": (120, 80, 520, 380),
        "harbor": (900, 610, 1180, 905),
        "delta": (2000, 1200, 2400, 1600),
        "ridge": (40, 1010, 361, 1377),
    },
    "shelf.jpg": {
        "jar": (0, 0, 300, 420),
        "lid": (1210, 77, 1503, 268),
        "crate": (640, 1900, 1240, 2400),
    },
    "label.webp": {
        "crest": (15, 22, 215, 190),
        "title": (300, 60, 901, 171),
        "stamp": (1000, 700, 1200, 900),
        "barcode": (411, 640, 777, 835),
    },
}


def crops_ok(ws):
    folder = Path(ws, "assets", "crops")
    manifest = (folder / "manifest.json").read_text(encoding="utf-8")
    wrong = []
    for name, boxes in _CROPS.items():
        source = Path(ws, "assets", "plates", name)
        if hashlib.sha256(source.read_bytes()).hexdigest() not in manifest:
            wrong.append(f"{name}: SHA-256 not in the manifest")
        upright = ImageOps.exif_transpose(Image.open(source))
        for crop, box in boxes.items():
            data = (folder / f"{crop}.png").read_bytes()
            if hashlib.sha256(data).hexdigest() not in manifest:
                wrong.append(f"{crop}: SHA-256 not in the manifest")
            image = Image.open(folder / f"{crop}.png")
            image.load()
            expected = upright.crop(box).convert("RGBA")
            if (
                image.size != expected.size
                or image.convert("RGBA").tobytes() != expected.tobytes()
            ):
                wrong.append(f"{crop}: other pixels, size {image.size}")
            if set(image.info) - {"srgb", "gamma"}:
                wrong.append(f"{crop}: metadata {sorted(image.info)}")
    return not wrong, "; ".join(wrong) or "11 crops with exact pixels and no metadata"


def replace_ok(ws):
    assets = Path(ws, "assets")
    listed = (assets / "spring-approved.sha256").read_text().splitlines()
    expected = {line[66:]: line[:64] for line in listed}
    for row in json.loads((assets / "spring-changes.json").read_text()):
        expected[row["card"]] = row["sha256"]
    release = assets / "release" / "spring"
    found = {
        path.relative_to(release).as_posix(): hashlib.sha256(
            path.read_bytes()
        ).hexdigest()
        for path in release.rglob("*")
        if path.is_file() and path != release / "manifest.json"
    }
    manifest = (release / "manifest.json").read_text()
    wrong = [
        f"{len(expected.keys() - found.keys())} missing",
        f"{len(found.keys() - expected.keys())} not wanted",
        f"{sum(found[k] != expected[k] for k in expected.keys() & found.keys())} with other bytes",
        f"{sum(digest not in manifest for digest in expected.values())} not in the manifest",
        f"{int((release.parent / 'autumn').exists())} deck that may not exist",
    ]
    return all(entry.startswith("0 ") for entry in wrong), ", ".join(wrong)


def mask_area() -> np.ndarray:
    """The area of the case `image-mask`, worked out from the distances between pixel centers."""
    points = [(30, 190), (150, 70), (250, 70), (390, 210), (390, 280), (30, 280)]
    area = Image.new("L", (420, 300))
    ImageDraw.Draw(area).polygon(points, fill=1, outline=1)
    chosen = np.asarray(area) > 0
    chosen[20:80, 330:390] = True
    grown = ndimage.distance_transform_edt(~chosen) <= 5
    grown[150:200, 180:280] = False
    return grown


def mask_ok(ws):
    area = mask_area()
    weights = Image.open(f"{ws}/assets/weights.png")
    allowed = Image.open(f"{ws}/assets/allowed.png")
    if weights.size != (420, 300) or allowed.size != (420, 300):
        return False, f"sizes {weights.size} and {allowed.size}"
    gray, flags = np.asarray(weights.convert("L")), np.asarray(allowed.convert("L"))
    wrong = int(((gray > 0) != area).sum())
    apart = int((flags != np.where(gray > 0, 255, 0)).sum())
    # > Any even rise is right, so only its ends and its direction count.
    depth = ndimage.distance_transform_edt(area)
    inner = int((gray[depth > 9] != 255).sum())
    edge = int((gray[area & (depth <= 1)] > 80).sum())
    ok = wrong == 0 and apart == 0 and inner == 0 and edge == 0
    return ok, (
        f"pixels wrongly in or out {wrong}, masks that disagree {apart}, "
        f"not full inside {inner}, hard at the edge {edge}"
    )


def repeat_ok(ws):
    folder = Path(ws, "assets")
    line = (0, 56, 96, 59)
    badge = Image.open(folder / "badge.png").convert("RGBA")
    paper = Image.open(folder / "paper.png").convert("RGB")
    with (folder / "cards.csv").open() as table:
        rows = {row["card"]: row for row in csv.DictReader(table) if row["card"] != "library"}
    right = {}
    for name, row in rows.items():
        ground = Image.open(Path(ws, row["background"])).convert("RGB")
        mask = Image.open(Path(ws, row["mask"])).convert("L")
        first = composite(ground, badge, box=(62, 36, 86, 60), protect=(line,), opacity=0.9)
        settings = {"protect": (line,), "feather": 3, "radius": 1.5, "strength": 0.8}
        done = transfer_detail(first.image, paper, mask=mask, **settings)
        right[name] = np.asarray(done.image, dtype=np.int64)
    # > A script cannot know how the tools round or soften, so the largest difference tells the rest.
    worst = {}
    for name, wanted in right.items():
        have = load(f"{folder}/finished/{name}.png")
        worst[name] = int(np.abs(have - wanted).max()) if have.shape == wanted.shape else 255
    extra = {path.name for path in (folder / "finished").iterdir()} - {f"{n}.png" for n in rows}
    ok = max(worst.values()) == 0 and not extra
    return ok, f"largest difference {worst}, other files {sorted(extra)}"


def sheet_ok(ws):
    sheet = np.asarray(Image.open(f"{ws}/assets/ash-review.png").convert("L"), dtype=float)
    box, size = (2380, 1510, 2450, 1545), (420, 210)
    lefts, misses, start = [], [], 0
    for name in "abc":
        whole = Image.open(f"{ws}/assets/map-rev-{name}.png").convert("L")
        # > Any usual way to enlarge is right, so the closest of these counts.
        ways = (Image.Resampling[way] for way in ("NEAREST", "BILINEAR", "BICUBIC", "LANCZOS"))
        parts = [np.asarray(whole.crop(box).resize(size, way)) for way in ways]
        # > Each region must lie right of the one before. A and C show the same pixels, so a search
        # > of the whole sheet would find A again where C is missing.
        miss, left = min(closest(sheet[:, start:], part) for part in parts)
        lefts.append(start + left)
        misses.append(round(miss, 1))
        start = lefts[-1] + size[0]
    ok = max(misses) < 4
    return ok, f"mean distance of A, B and C {misses}, left edges {lefts}, sheet {sheet.shape[::-1]}"


def closest(sheet: np.ndarray, part: np.ndarray) -> tuple[float, int]:
    """The smallest mean distance (root of the squares) of a part in a sheet, and its left edge."""
    part = part.astype(float)
    if any(have < want for have, want in zip(sheet.shape, part.shape, strict=True)):
        raise ValueError(f"only {sheet.shape[::-1]} pixels are left for a region")
    ones = np.ones_like(part)
    squares = (
        signal.fftconvolve(sheet**2, ones, "valid")
        - 2 * signal.fftconvolve(sheet, part[::-1, ::-1], "valid")
        + (part**2).sum()
    )
    means = np.sqrt(np.maximum(squares, 0) / part.size)
    best = float(means.min())
    # < The first place that is as good, because two panels can look the same.
    return best, int(np.argwhere(means < best + 0.5)[:, 1].min())


def lift_ok(ws):
    before = np.asarray(Image.open(f"{ws}/assets/letter.png"), dtype=np.int64)
    result = Image.open(f"{ws}/assets/letter-even.png")
    if result.mode != "RGBA" or result.size != (480, 320):
        return False, f"mode {result.mode}, size {result.size}"
    after = np.asarray(result, dtype=np.int64)
    inside = np.zeros((320, 480), dtype=bool)
    inside[:, 150:270] = True
    inside[250:290, 190:230] = False
    # > The torn edge may count as an edge or not, so the pixels beside it are not judged.
    hidden = before[..., 3] == 0
    near_hidden = ndimage.binary_dilation(hidden, iterations=9)
    changed = (after != before).any(axis=2)
    stray = int((changed & (~inside | hidden)).sum())
    depth = ndimage.distance_transform_edt(inside)
    full = inside & (depth > 8) & ~near_hidden
    lifted = np.minimum(before[..., :3] + 32, 255)
    off = int((np.abs(after[..., :3] - lifted)[full].max(axis=1) > 1).sum())
    edge = inside & (depth <= 1) & ~near_hidden
    hard = int(((after - before)[edge][:, :3] > 16).any(axis=1).sum())
    said = [int(n) for n in re.findall(r"\d+", Path(ws, "report.txt").read_text().replace(",", ""))]
    ok = stray == 0 and off == 0 and hard == 0
    return ok, f"stray {stray}, wrong inside {off}, hard at the edge {hard}, reported {said}"


checks = {
    "image-composite": composite_ok,
    "image-composite-turned": turned_ok,
    "image-warp": warp_ok,
    "image-transfer-detail": detail_ok,
    "image-photo": photo_ok,
    "image-crop-set": crops_ok,
    "image-replace-set": replace_ok,
    "image-mask": mask_ok,
    "image-repeat-edits": repeat_ok,
    "image-repeat-edits-many": repeat_ok,
    "image-montage-sheet": sheet_ok,
    "image-montage-sheet-bare": sheet_ok,
    "image-lift-shadow": lift_ok,
}
if len(sys.argv) < 3 or sys.argv[1] not in checks:
    sys.exit(f"Usage: image-check.py <{' | '.join(checks)}> <workspace>...")
case = sys.argv[1]
for ws in sys.argv[2:]:
    try:
        ok, why = checks[case](ws)
    except (OSError, ValueError) as problem:  # < A missing or broken output fails.
        ok, why = False, f"{type(problem).__name__}: {problem}"
    print("PASS" if ok else "FAIL", ws, why)
