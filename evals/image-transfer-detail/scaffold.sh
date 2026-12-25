#!/usr/bin/env bash
# Two aligned photos of one page. page-even.png is evenly lit but lost its paper grain to a
# denoiser. page-grain.png still has the grain, but also a strong shadow on its left side, which
# must not come over. The generator runs from standard input, so the workspace holds only the
# pictures.
set -eu
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$here/fixture.sh"

PNG_HELPER="$here/png.mjs" node --input-type=module - <<'JS'
import { writeFileSync } from 'node:fs';
const { png, hash } = await import(process.env.PNG_HELPER);

const [width, height] = [256, 192];
const clamp = (value) => Math.max(0, Math.min(255, Math.round(value)));
const paper = (x, y) => [232 - y / 24, 226 - y / 24, 210 - x / 64];
const grain = (x, y) => (hash(x, y) - 0.5) * 24;
// > Darkest at the left edge, gone from x 96 on.
const shadow = (x) => (x < 96 ? 70 * (1 - x / 96) ** 2 : 0);

const even = (x, y) => paper(x, y).map(clamp);
const grainy = (x, y) => paper(x, y).map((value) => clamp(value + grain(x, y) - shadow(x)));
writeFileSync('assets/page-even.png', png(width, height, even));
writeFileSync('assets/page-grain.png', png(width, height, grainy));
JS

commit_fixture
