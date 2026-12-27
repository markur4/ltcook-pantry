/**
 * What the image tools share: the limits on the files that a call reads, the check of those files
 * on the server's side, and the notes about inputs that the worker converted.
 */
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { DiskFile, MEGABYTE } from '../files/source.js';
import { hostPath, type Place } from '../place/run.js';
import { Refusal, type ToolImage } from '../tools/tool.js';
import type { InputImage, OutputImage } from './worker.js';

/** One file may have this many bytes, and so may all files of one call together. */
export const MOST_FILE_BYTES = 64 * MEGABYTE;
export const MOST_CALL_BYTES = 200 * MEGABYTE;

export interface ImageLimits {
  /** Bytes for one file. */
  file: number;
  /** Bytes for all files of one call. */
  call: number;
}

/** What the worker found out about one input file. `mode` is the mode before any conversion. */
export interface InputFacts {
  format: string;
  mode: string;
  frames: number;
  oriented: boolean;
}

export const path_ = z.string().min(1).max(4_096);
/** `[left, top, right, bottom]` in pixels. The worker checks that it lies inside the image. */
export const boxSchema = z.array(z.int().min(0)).length(4);
/** The description of the field `checkout`, which both tools have. */
export const checkoutField = path_
  .optional()
  .describe('Absolute path of another checkout or worktree. Relative paths then belong to it.');

/** A file name may hold a line break, and must not look like a line of the answer then. */
export const oneLine = (name: string) =>
  name.replace(
    /[\p{Cc}\u2028\u2029]/gu,
    (mark) => `\\u${mark.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

export const count = (value: number) => value.toLocaleString('en-US');
export const pixels = (value: number) => `${count(value)} ${value === 1 ? 'pixel' : 'pixels'}`;
/** Coordinates stay plain digits, because `[1,024, 0]` could read as five numbers. */
export const bounds = (box: readonly number[]) => `[${box.join(', ')}]`;
export const mebibytes = (bytes: number) => `${bytes / MEGABYTE} MiB`;

/** The path under which this process reads a file that the agent names. */
export const resolved = (name: string, home: Place) => hostPath(placeOf(name, home));

/**
 * Checks the files as the `file_inspect` tool does, so that a path means the same in both tools.
 * The sizes come first, so that no byte is read for a call that would be refused.
 * @param tool The name of the tool, for the sentences of a refusal.
 * @returns A function that reads the bytes, for the worker to call once the call has its place.
 * @throws A `Refusal` for a missing file, one that is no file, or one beyond a limit.
 */
export async function checkImages(
  tool: string,
  names: string[],
  home: Place,
  limits: ImageLimits,
  signal: AbortSignal,
): Promise<() => Promise<InputImage[]>> {
  const files = names.map((name) => new DiskFile(name, resolved(name, home)));
  const sizes = await Promise.all(files.map((file) => file.size()));
  let total = 0;
  for (const [index, size] of sizes.entries()) {
    const name = names[index]!;
    if (size > limits.file)
      throw new Refusal(
        `${name} has ${count(size)} bytes. ` +
          `${tool} reads up to ${mebibytes(limits.file)} per file.`,
      );
    total += size;
    if (total > limits.call)
      throw new Refusal(
        `${name} brings the images to ${count(total)} bytes. ` +
          `${tool} reads up to ${mebibytes(limits.call)} per call.`,
      );
  }
  return async () => {
    signal.throwIfAborted();
    const read = await Promise.all(files.map((file) => file.bytes(limits.file)));
    return read.map(({ bytes }, index) => ({ name: names[index]!, bytes }));
  };
}

/**
 * What the agent was told about each input beyond the numbers.
 * @param inputs The path of each input, what the worker found, and the sentence about its mode
 * where the worker converted it.
 */
export function notesOf(
  inputs: { path: string; facts: InputFacts | undefined; converted: string | undefined }[],
): string[] {
  return inputs.flatMap(({ path, facts, converted }) => {
    if (!facts) return [];
    const notes = converted ? [converted] : [];
    if (facts.oriented) notes.push(`${path} was turned upright by its EXIF orientation.`);
    if (facts.frames > 1) notes.push(`${path} used its first of ${count(facts.frames)} frames.`);
    return notes;
  });
}

/** The lines that end a text with its notes, or nothing without notes. */
export const noteLines = (notes: string[]) =>
  notes.length > 0 ? ['Notes:', ...notes.map((note) => `- ${note}`)] : [];

/**
 * The picture that an operation answered with.
 * @throws A `Refusal` when the worker sent none, which its protocol does not allow.
 */
export function pictureOf(images: OutputImage[]): ToolImage {
  const [image] = images;
  if (!image) throw new Refusal('The image worker gave no image.');
  return { data: image.bytes, mimeType: 'image/png' };
}
