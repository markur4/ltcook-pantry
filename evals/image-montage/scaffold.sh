#!/usr/bin/env bash
# Three revisions of a transit map, 3200 × 2000 pixels each, with station labels 7 pixels high.
# The label of the station ASH reads "ASH 8" in two revisions and "ASH 3" in rev-b. The green
# route of rev-c has another shade, so a comparison of pixels alone also flags rev-c. The
# generator runs from standard input, so the workspace holds only the three pictures.
set -eu
source "$(dirname "${BASH_SOURCE[0]}")/../fixture.sh"

node --input-type=module - <<'EOF'
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const [width, height] = [3200, 2000];

/** An 8-bit RGB PNG of the pixels in `rgb`, three bytes per pixel. */
function png(rgb) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    rgb.copy(rows, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3); // < Filter 0.
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(type, 4, 'latin1');
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
    return Buffer.concat([head, data, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// > A font of 5 × 7 pixels with only the characters that the labels use.
const glyphs = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

function map({ ashLabel, greenRoute }) {
  const rgb = Buffer.alloc(width * height * 3);
  const set = (x, y, color) => rgb.set(color, (y * width + x) * 3);
  const fill = (left, top, right, bottom, color) => {
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) set(x, y, color);
  };
  const text = (left, top, words) => {
    [...words].forEach((character, index) =>
      glyphs[character].forEach((row, dy) =>
        [...row].forEach((bit, dx) => {
          if (bit === '#') set(left + index * 6 + dx, top + dy, [40, 40, 48]);
        }),
      ),
    );
  };
  const station = (cx, cy) => {
    for (let y = cy - 10; y <= cy + 10; y++)
      for (let x = cx - 10; x <= cx + 10; x++) {
        const distance = (x - cx) ** 2 + (y - cy) ** 2;
        if (distance <= 100) set(x, y, distance >= 64 ? [40, 40, 48] : [255, 255, 255]);
      }
  };

  fill(0, 0, width, height, [238, 232, 214]);
  for (let x = 0; x < width; x += 100) fill(x, 0, x + 1, height, [222, 215, 196]);
  for (let y = 0; y < height; y += 100) fill(0, y, width, y + 1, [222, 215, 196]);
  fill(300, 1540, 3000, 1549, [200, 60, 60]); // < The red route.
  fill(2380, 200, 2389, 1900, [50, 90, 200]); // < The blue route.
  fill(500, 600, 2800, 609, greenRoute);
  for (const [cx, label] of [
    [800, 'ELM 2'],
    [1600, 'OAK 5'],
    [2384, ashLabel],
  ]) {
    station(cx, 1544);
    text(cx + 18, 1524, label);
  }
  station(2384, 604);
  text(2402, 584, 'MOSS 2');
  return png(rgb);
}

writeFileSync('assets/map-rev-a.png', map({ ashLabel: 'ASH 8', greenRoute: [60, 160, 90] }));
writeFileSync('assets/map-rev-b.png', map({ ashLabel: 'ASH 3', greenRoute: [60, 160, 90] }));
writeFileSync('assets/map-rev-c.png', map({ ashLabel: 'ASH 8', greenRoute: [60, 150, 90] }));
EOF

commit_fixture
