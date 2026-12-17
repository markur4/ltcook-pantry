/** Reads the EXIF fields that tell something about a picture. */

const NAMES: Record<number, string> = {
  0x010e: 'ImageDescription',
  0x010f: 'Make',
  0x0110: 'Model',
  0x0112: 'Orientation',
  0x0131: 'Software',
  0x0132: 'DateTime',
  0x013b: 'Artist',
  0x8298: 'Copyright',
  0x829a: 'ExposureTime',
  0x829d: 'FNumber',
  0x8827: 'ISO',
  0x9003: 'DateTimeOriginal',
  0x920a: 'FocalLength',
  0x9286: 'UserComment',
  0xa434: 'LensModel',
};
const CAMERA_FIELDS = 0x8769;
const PLACE_FIELDS = 0x8825;
/** Bytes of one value by its type. */
const WIDTHS: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
const MOST_FIELDS = 500;

type Value = string | number | number[];

/** The fields by name. Damaged data gives what could be read before the damage. */
export function readExif(data: Buffer): Record<string, Value> {
  const bytes = data.toString('latin1', 0, 4) === 'Exif' ? data.subarray(6) : data;
  const isLittle = bytes.toString('latin1', 0, 2) === 'II';
  const found: Record<string, Value> = {};
  const short = (at: number) => (isLittle ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at));
  const long = (at: number) => (isLittle ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at));

  function fieldsAt(start: number): Map<number, Value> {
    const fields = new Map<number, Value>();
    const count = Math.min(short(start), MOST_FIELDS);
    for (let index = 0; index < count; index++) {
      const at = start + 2 + index * 12;
      const type = short(at + 2);
      const many = long(at + 4);
      const length = (WIDTHS[type] ?? 0) * many;
      if (length === 0) continue;
      const from = length <= 4 ? at + 8 : long(at + 8);
      if (from + length > bytes.length) continue;
      fields.set(short(at), valueAt(type, many, from, length));
    }
    return fields;
  }

  function valueAt(type: number, many: number, from: number, length: number): Value {
    const raw = bytes.subarray(from, from + length);
    if (type === 2)
      return raw
        .toString('utf8')
        .replace(/\0[\s\S]*$/, '')
        .trim();
    if (type === 1 || type === 7) return commentOf(raw, isLittle);
    const values = Array.from({ length: Math.min(many, 16) }, (_, index) => {
      const at = from + index * WIDTHS[type]!;
      if (type === 3) return short(at);
      if (type === 4 || type === 9) return long(at);
      return Math.round((long(at) / long(at + 4)) * 1e6) / 1e6;
    });
    return values.length === 1 ? values[0]! : values;
  }

  try {
    const main = fieldsAt(long(4));
    const pointer = (fields: Map<number, Value>, tag: number) => {
      const at = fields.get(tag);
      return typeof at === 'number' ? fieldsAt(at) : new Map<number, Value>();
    };
    for (const [tag, value] of [...main, ...pointer(main, CAMERA_FIELDS)])
      if (NAMES[tag] && value !== '') found[NAMES[tag]] = value;
    const place = pointer(main, PLACE_FIELDS);
    const [latitude, longitude] = [degrees(place, 1), degrees(place, 3)];
    if (latitude !== undefined && longitude !== undefined)
      found.Position = `${latitude}, ${longitude}`;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return found;
}

/** A comment names its character set in its first eight bytes. */
function commentOf(raw: Buffer, isLittle: boolean): string {
  const set = raw.toString('latin1', 0, 8);
  if (!set.startsWith('UNICODE'))
    return raw
      .subarray(set.startsWith('ASCII') ? 8 : 0)
      .toString('utf8')
      .replace(/\0+$/, '')
      .trim();
  const text = Buffer.from(raw.subarray(8, 8 + Math.floor((raw.length - 8) / 2) * 2));
  // > Some programs ignore the byte order of the file. A Latin letter shows which half is zero.
  const isSwapped =
    text.length >= 2 && (text[0] === 0) !== (text[1] === 0) ? text[0] === 0 : !isLittle;
  return (isSwapped ? text.swap16() : text).toString('utf16le').replace(/\0+$/, '').trim();
}

function degrees(fields: Map<number, Value>, tag: number): number | undefined {
  const parts = fields.get(tag + 1);
  if (!Array.isArray(parts) || parts.length < 3) return undefined;
  const value = parts[0]! + parts[1]! / 60 + parts[2]! / 3600;
  if (!Number.isFinite(value)) return undefined; // < A camera without a fix writes 0/0.
  const isNegative = /^[SW]/.test(String(fields.get(tag)));
  return Math.round(value * (isNegative ? -1 : 1) * 1e5) / 1e5;
}
