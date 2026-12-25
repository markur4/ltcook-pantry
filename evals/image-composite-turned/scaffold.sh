#!/usr/bin/env bash
# A shelf photo and a generated sticker at twice the size it needs. The sticker has soft
# transparent edges, and its fully transparent pixels hide pure green, as generated images often
# do. Placed half size and turned 15 degrees, it covers part of a price tag, which must keep its
# pixels. The generator runs from standard input, so the workspace holds only the pictures.
set -eu
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$here/fixture.sh"

PNG_HELPER="$here/png.mjs" node --input-type=module - <<'JS'
import { writeFileSync } from 'node:fs';
const { png } = await import(process.env.PNG_HELPER);

const inside = (x, y, [left, top, right, bottom]) => x >= left && x < right && y >= top && y < bottom;
const shelf = (x, y) => {
  if (inside(x, y, [380, 70, 410, 95])) {
    const digit = inside(x, y, [384, 76, 390, 89]) || inside(x, y, [393, 76, 399, 89]);
    return digit ? [30, 30, 40] : [245, 245, 240];
  }
  return [120 + ((x * 3 + y * 7) % 40), 80 + ((x * 5 + y * 3) % 30), 50 + ((x + y) % 20)];
};

// > A rounded rectangle of 200 × 100 with a corner radius of 24, softened over 3 pixels.
const outside = (x, y) => {
  const [cx, cy] = [x + 0.5 - 100, y + 0.5 - 50];
  const [qx, qy] = [Math.abs(cx) - 76, Math.abs(cy) - 26];
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
  return out - 24; // < Below 0 inside, in pixels.
};
const sticker = (x, y) => {
  const alpha = Math.round(255 * Math.min(1, Math.max(0, -outside(x, y) / 3)));
  if (alpha === 0) return [0, 255, 0, 0];
  const band = inside(x, y, [40, 40, 160, 48]) || inside(x, y, [40, 56, 130, 64]);
  return band ? [250, 250, 250, alpha] : [210, 30, 40, alpha];
};
writeFileSync('assets/shelf.png', png(480, 300, shelf));
writeFileSync('assets/sticker.png', png(200, 100, sticker, true));
JS

commit_fixture
