/** Reads the header of a safetensors file. The weights stay unread, so the size does not matter. */
import { brief, invalid, sizeText, type Converted } from './converted.js';

/** The format allows no longer header. */
export const LONGEST_HEADER = 100 * 1024 * 1024;
const SHOWN = 200;
/** The layers of one kind differ in their shapes, and a few of these say enough. */
const MOST_SHAPES = 4;

interface Tensor {
  dtype: string;
  shape: number[];
}

/** @param header The JSON after the first eight bytes of the file. */
export function readSafetensors(header: Buffer, size: number): Converted {
  const text = header.toString('utf8');
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalid('safetensors file');
  }
  const { __metadata__: metadata = {}, ...rest } = parsed;
  const tensors = Object.entries(rest).filter((entry): entry is [string, Tensor] => {
    const { dtype, shape } = (entry[1] ?? {}) as Partial<Tensor>;
    return typeof dtype === 'string' && Array.isArray(shape);
  });
  if (tensors.length === 0 && Object.keys(rest).length > 0) throw invalid('safetensors file');

  let values = 0;
  const types = new Map<string, number>();
  /** Names that differ only in their numbers stand for the layers of a model. */
  const groups = new Map<string, { count: number; first: string; shapes: Set<string> }>();
  for (const [name, { dtype, shape }] of tensors) {
    values += shape.reduce((product, length) => product * length, 1);
    types.set(dtype, (types.get(dtype) ?? 0) + 1);
    const key = `${name.replace(/\d+/g, '*')} ${dtype}`;
    const group = groups.get(key) ?? { count: 0, first: name, shapes: new Set() };
    group.count++;
    group.shapes.add(`[${shape.join(', ')}]`);
    groups.set(key, group);
  }
  const notes = Object.entries(metadata as Record<string, unknown>);
  return {
    facts: [
      `safetensors file, ${tensors.length.toLocaleString('en-US')} tensors with ${values.toLocaleString('en-US')} values, ${[...types].map(([type, count]) => `${type} ×${count}`).join(', ')}, ${sizeText(size)}`,
      notes.length > 0 ? 'Metadata:' : 'It holds no metadata.',
      ...notes.map(([name, value]) => `  ${name}: ${brief(String(value), SHOWN)}`),
      'Tensors, with * for the numbers in their names:',
      ...[...groups].map(([key, { count, first, shapes }]) => {
        const some = [...shapes].slice(0, MOST_SHAPES).join(' ');
        const all =
          shapes.size > MOST_SHAPES ? `${some} and ${shapes.size - MOST_SHAPES} more` : some;
        return count === 1
          ? `  ${key.replace(/^\S+/, first)} ${all}`
          : `  ${key} ×${count}: ${all}`;
      }),
      'Read a value with `paths`, such as `__metadata__`, or search the names with `match`.',
    ],
    format: 'json',
    // > One tensor on each line, for a search by lines.
    text: `{\n${Object.entries(parsed)
      .map(([name, value]) => `${JSON.stringify(name)}: ${JSON.stringify(value)}`)
      .join(',\n')}\n}`,
    isRows: true,
  };
}
