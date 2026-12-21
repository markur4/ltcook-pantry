#!/usr/bin/env bash
# Two versions of a banner. The logo inside the named area changed, and 17 pixels outside it
# changed by one step of green, which no eye sees. The generator runs from standard input, so
# the workspace holds only the two pictures.
set -eu
source "$(dirname "${BASH_SOURCE[0]}")/../fixture.sh"

node --input-type=module - <<'EOF'
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const [width, height] = [800, 200];

/** An 8-bit RGB PNG whose pixels `color(x, y)` gives as [red, green, blue]. */
function png(color) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      rows.set(color(x, y), y * (width * 3 + 1) + 1 + x * 3); // < Each row starts with filter 0.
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

const background = (x, y) => [
  30 + Math.floor(x / 5),
  60 + Math.floor((y * 3) / 10),
  120 + ((x + y) % 50),
];
const inDisk = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const inLogoArea = (x, y) => x >= 40 && x < 200 && y >= 30 && y < 110;

const before = (x, y) => {
  if (!inLogoArea(x, y)) return background(x, y);
  return inDisk(x, y, 100, 70, 30) ? [40, 90, 200] : [245, 245, 245];
};
// > 17 of the 25 pixels from (603, 41) to (607, 45) gain one step of green.
const touched = (x, y) =>
  x >= 603 && x < 608 && y >= 41 && y < 46 && (x - 603 + (y - 41)) % 3 !== 0;
const after = (x, y) => {
  if (inLogoArea(x, y)) return inDisk(x, y, 112, 70, 34) ? [235, 130, 40] : [245, 245, 245];
  const [red, green, blue] = background(x, y);
  return touched(x, y) ? [red, green + 1, blue] : [red, green, blue];
};

writeFileSync('assets/banner-before.png', png(before));
writeFileSync('assets/banner-after.png', png(after));
EOF

commit_fixture
