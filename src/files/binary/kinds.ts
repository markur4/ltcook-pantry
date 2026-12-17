/** Tells binary files apart by how they begin, because an ending can be missing or wrong. */

export type BinaryKind = 'image' | 'pdf' | 'sqlite' | 'safetensors' | 'zip' | 'gzip' | 'tar';

/** SQL that reads rows, in place of the name of a table. */
export const isStatement = (path: string) => /^\s*(?:select|with)\b/i.test(path);

/** So much of a file is enough for `binaryKind`. */
export const START = 512;

export function binaryKind(file: string, start: Buffer): BinaryKind | undefined {
  const text = start.toString('latin1');
  if (text.startsWith('\x89PNG\r\n') || text.startsWith('\xff\xd8\xff')) return 'image';
  if (/^GIF8[79]a/.test(text) || /^RIFF[\s\S]{4}WEBP/.test(text)) return 'image';
  if (text.startsWith('%PDF-')) return 'pdf';
  if (text.startsWith('SQLite format 3\0')) return 'sqlite';
  if (text.startsWith('PK\x03\x04') || text.startsWith('PK\x05\x06')) return 'zip';
  if (text.startsWith('\x1f\x8b')) return 'gzip';
  if (text.slice(257, 262) === 'ustar') return 'tar';
  // > Eight bytes with the length of the header, then JSON.
  // > Git LFS leaves a short text under the same name when the weights were not fetched.
  const isPointer = text.startsWith('version https://');
  if (
    (/\.safetensors$/i.test(file) && !isPointer) ||
    (text[8] === '{' && text.slice(4, 8) === '\0\0\0\0')
  )
    return 'safetensors';
  return undefined;
}
