// An 8-bit RGB or RGBA PNG writer for the image cases, so that their scaffolds need no image library.
import { crc32, deflateSync } from 'node:zlib';

/**
 * Encode `width` × `height` pixels, whose colors `color(x, y)` gives as [red, green, blue], or
 * as [red, green, blue, alpha] with `alpha` true.
 */
export function png(width, height, color, alpha = false) {
  const channels = alpha ? 4 : 3;
  const stride = width * channels + 1; // < Each row starts with filter 0.
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rows.set(color(x, y), y * stride + 1 + x * channels);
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
  header.set([8, alpha ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A number from 0 to 1 that follows from x and y alone, for grain that a test can repeat. */
export function hash(x, y) {
  let h = (x * 374761393 + y * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
