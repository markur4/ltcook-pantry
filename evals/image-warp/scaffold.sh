#!/usr/bin/env bash
# A chart whose peak marker sits 20 pixels too low. The plot area has a light grid and a legend.
# Everything outside the plot area, and the legend, must keep their pixels. The generator runs
# from standard input, so the workspace holds only the picture.
set -eu
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$here/fixture.sh"

PNG_HELPER="$here/png.mjs" node --input-type=module - <<'JS'
import { writeFileSync } from 'node:fs';
const { png } = await import(process.env.PNG_HELPER);

const inside = (x, y, [left, top, right, bottom]) => x >= left && x < right && y >= top && y < bottom;
const plot = [100, 40, 260, 160];
const legend = [200, 120, 250, 150];

const chart = (x, y) => {
  // > Axes just outside the plot area, and a title band above it.
  if (x === 99 && y >= 36 && y <= 160) return [40, 40, 50];
  if (y === 160 && x >= 99 && x <= 264) return [40, 40, 50];
  if (inside(x, y, [120, 14, 240, 26])) return (x + y) % 5 === 0 ? [40, 40, 50] : [250, 250, 252];
  if (!inside(x, y, plot)) return [250, 250, 252];
  if (inside(x, y, legend)) {
    if (inside(x, y, [204, 126, 212, 134])) return [201, 37, 58];
    if (inside(x, y, [216, 127, 246, 129]) || inside(x, y, [216, 131, 238, 133])) return [60, 60, 70];
    return x === 200 || x === 249 || y === 120 || y === 149 ? [120, 120, 130] : [255, 255, 255];
  }
  if ((x - 150) ** 2 + (y - 90) ** 2 <= 25) return [201, 37, 58];
  if ((x - 100) % 20 === 0 || (y - 40) % 20 === 0) return [218, 220, 228];
  return [236 - Math.floor((x - 100) / 16), 238 - Math.floor((y - 40) / 24), 246];
};
writeFileSync('assets/chart.png', png(320, 200, chart));
JS

commit_fixture
