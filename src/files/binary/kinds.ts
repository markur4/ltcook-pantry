/** Tells binary files apart by how they begin, because an ending can be missing or wrong. */

export type BinaryKind = 'image' | 'pdf' | 'sqlite' | 'safetensors' | 'zip' | 'gzip' | 'tar';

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
  if (/\.safetensors$/i.test(file) || (text[8] === '{' && text.slice(4, 8) === '\0\0\0\0'))
    return 'safetensors';
  return undefined;
}
