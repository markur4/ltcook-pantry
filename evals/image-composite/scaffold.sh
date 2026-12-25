#!/usr/bin/env bash
# A scan with a label whose last word is misspelled, and a corrected crop of the label from a
# designer. The crop lost the red seal that overlaps the label, which must keep its pixels. The
# generator runs from standard input, so the workspace holds only the pictures.
set -eu
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$here/fixture.sh"

PNG_HELPER="$here/png.mjs" node --input-type=module - <<'JS'
import { writeFileSync } from 'node:fs';
const { png } = await import(process.env.PNG_HELPER);

const inside = (x, y, [left, top, right, bottom]) => x >= left && x < right && y >= top && y < bottom;
const background = (x, y) => [
  30 + ((x * 7 + y * 3) % 200),
  40 + ((x * 3 + y * 11) % 180),
  60 + ((x * 5 + y * 5) % 160),
];
const label = [212, 140, 332, 200];
const paper = [244, 242, 236];
const ink = [25, 25, 35];
const seal = [190, 30, 40];
const typo = [[222, 160, 232, 180], [236, 160, 246, 180], [250, 160, 260, 180], [264, 160, 274, 180]];
const fixed = [[222, 160, 232, 180], [236, 160, 246, 180], [252, 158, 262, 182], [266, 164, 286, 176]];
const inSeal = (x, y) => (x - 306) ** 2 + (y - 156) ** 2 <= 81;

const scan = (x, y) => {
  if (!inside(x, y, label)) return background(x, y);
  if (inSeal(x, y)) return seal;
  return typo.some((box) => inside(x, y, box)) ? ink : paper;
};
// > The crop is in the label's own coordinates, and has no seal.
const crop = (x, y) => {
  const [sx, sy] = [x + label[0], y + label[1]];
  return fixed.some((box) => inside(sx, sy, box)) ? ink : paper;
};
writeFileSync('assets/scan.png', png(480, 320, scan));
writeFileSync('assets/label-fixed.png', png(120, 60, crop));
JS

commit_fixture
