/**
 * The `image_crop_set` tool. It exports regions of image files as PNG files into a new folder, with
 * a manifest that says where each one comes from. The server reads and writes the files, and the
 * Python worker cuts the crops.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { hostPath } from '../place/run.js';
import { sessionPlace } from '../place/session.js';
import { Refusal, type Tool } from '../tools/tool.js';
import {
  bounds,
  boxSchema,
  checkImages,
  checkoutField,
  count,
  MOST_CALL_BYTES,
  MOST_FILE_BYTES,
  mebibytes,
  path_,
  resolved,
  type ImageLimits,
  type InputFacts,
} from './files.js';
import { checkNew, writeNewFolder } from './new-folder.js';
import type { ImageWorker, InputImage, OutputImage } from './worker.js';

const MOST_CROPS = 200;
/** All crops together, because many large ones may come from one image. */
const MOST_PIXELS = 100_000_000;
const MANIFEST = 'manifest.json';
/** Crops that the answer names for each image. */
const MOST_NAMED = 24;

const input = z.strictObject({
  output: path_.describe('Path of the new folder. Missing folders above it are created.'),
  crops: z
    .array(
      z.strictObject({
        file: path_.describe('Path of the image. Several crops may name the same one.'),
        box: boxSchema.describe(
          'The region: `[left, top, right, bottom]` in pixels of the upright image, right and ' +
            'bottom exclusive.',
        ),
        name: path_.describe('The new PNG in `output`, such as `coast.png` or `map/coast.png`.'),
        sha256: z
          .string()
          .regex(/^[0-9a-fA-F]{64}$/, 'A SHA-256 has 64 hexadecimal digits.')
          .optional()
          .describe('The SHA-256 that `file` must have, such as the one in an older manifest.'),
      }),
    )
    .min(1)
    .max(MOST_CROPS)
    .describe(`The regions to export. 1 to ${MOST_CROPS}.`),
  preview: z
    .boolean()
    .default(false)
    .describe('Only checks. A refused call writes nothing either, so it needs no preview.'),
  checkout: checkoutField,
});

type Crop = z.infer<typeof input>['crops'][number];

interface SourceFacts extends InputFacts {
  /** Of the upright image. */
  size: [width: number, height: number];
  /** Whether it has a color profile other than sRGB, which the crops leave out. */
  profile: boolean;
}

/** What the worker's `crops` operation answers. It sends no image when there is a problem. */
export interface CropsResult {
  /** One entry for each distinct file, or `null` for one that it refused. */
  sources: (SourceFacts | null)[];
  problems: ({ image: number; problem: string } | { crop: number; problem: 'empty' | 'outside' })[];
}

/** The modes that the worker keeps as they are. Any other mode became an 8-bit image. */
const KEPT_MODES = new Set(['L', 'RGB', 'RGBA']);

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const crops_ = (number: number) => `${count(number)} ${number === 1 ? 'crop' : 'crops'}`;
const images_ = (number: number) => `${count(number)} ${number === 1 ? 'image' : 'images'}`;
const sizeOf = ([left, top, right, bottom]: readonly number[]) =>
  [right! - left!, bottom! - top!] as const;

/** The names that Windows keeps for devices, with any suffix. */
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i;

/** Whether a name is a path inside a folder that Linux, macOS and Windows can all write. */
const isInside = (name: string) =>
  /\.png$/i.test(name) &&
  name
    .split('/')
    .every(
      (part) =>
        /^[^<>:"\\|?*\u0000-\u001f]+$/.test(part) &&
        !/^\.png$|[. ]$/i.test(part) &&
        !DEVICE.test(part),
    );

/**
 * @throws A `Refusal` for a name that leaves the folder, and for two names of one file. Names that
 * differ only in case are one file on Windows and macOS.
 */
function checkNames(names: string[]): void {
  const odd = names.find((name) => !isInside(name));
  if (odd !== undefined)
    throw new Refusal(
      `${JSON.stringify(odd)} cannot be the name of a crop. Give a path inside \`output\` that ` +
        'ends in .png, such as coast.png or map/coast.png, without .. and < > : " \\ | ? *, and ' +
        'without a name that Windows reserves, such as con.png.',
    );
  const keys = new Map([[MANIFEST, MANIFEST]]);
  for (const name of names) {
    const key = name.normalize('NFC').toLowerCase();
    const other = keys.get(key);
    if (other !== undefined)
      throw new Refusal(
        `${name} and ${other} would be the same file. Give each crop its own name.`,
      );
    keys.set(key, name);
  }
  for (const [key, name] of keys)
    for (let end = key.indexOf('/'); end >= 0; end = key.indexOf('/', end + 1)) {
      const other = keys.get(key.slice(0, end));
      if (other !== undefined)
        throw new Refusal(`${other} would be both a file and the folder of ${name}.`);
    }
}

/** @throws A `Refusal` that names every file whose bytes are not the expected ones. */
function checkDigests(crops: Crop[], imageOf: number[], digests: string[]): void {
  const wrong = crops.flatMap(({ file, sha256: expected }, index) => {
    const found = digests[imageOf[index]!]!;
    return expected === undefined || expected.toLowerCase() === found
      ? []
      : [`- ${file} has the SHA-256 ${found}, not ${expected.toLowerCase()}.`];
  });
  if (wrong.length > 0)
    throw new Refusal(
      ['Nothing was written, because an image is not the expected one:', ...new Set(wrong)].join(
        '\n',
      ),
    );
}

/** @throws A `Refusal` that names every image and every crop with a problem. */
function checkProblems(
  { sources, problems }: CropsResult,
  crops: Crop[],
  imageOf: number[],
  files: string[],
) {
  if (problems.length === 0) return;
  const lines = problems.map((entry) => {
    if ('image' in entry) return `- ${files[entry.image]}: ${entry.problem}`;
    const { name, box, file } = crops[entry.crop]!;
    if (entry.problem === 'empty') return `- ${name}: the box ${bounds(box)} is empty.`;
    const [width, height] = sources[imageOf[entry.crop]!]!.size;
    return `- ${name}: the box ${bounds(box)} leaves ${file}, which is ${width} × ${height} upright.`;
  });
  throw new Refusal(
    ['Nothing was written. Call again without these crops, or with corrected ones:', ...lines].join(
      '\n',
    ),
  );
}

/** The crops of one image with their sizes. Of many, only the first ones are named. */
function namesOf(crops: Crop[]): string {
  const named = crops
    .slice(0, MOST_NAMED)
    .map(({ name, box }) => `${name} ${sizeOf(box).join(' × ')}`);
  const left = crops.length - named.length;
  return `${named.join(', ')}${left > 0 ? ` and ${count(left)} more` : ''}.`;
}

/** What the crops of an image do not show, as the manifest and the answer say it. */
function notesOf({ mode, oriented, frames, profile }: SourceFacts): string[] {
  return [
    ...(oriented ? ['turned upright by its EXIF orientation'] : []),
    ...(KEPT_MODES.has(mode) ? [] : [`converted from the mode ${mode} to 8 bits per channel`]),
    ...(frames > 1 ? [`only the first of ${count(frames)} frames`] : []),
    ...(profile ? ['its color profile is left out, so colors may look different'] : []),
  ];
}

/**
 * How the manifest names an image: from its own folder, so that both can move together. A path that
 * leads out of the workspace could name a private folder, so only the file name remains of it.
 */
function nameInManifest(file: string, folder: string, workspace: string): string {
  const isBelow = (one: string) => {
    const way = path.relative(workspace, one);
    return !path.isAbsolute(way) && way.split(path.sep)[0] !== '..';
  };
  return isBelow(file) && isBelow(folder)
    ? path.relative(folder, file).split(path.sep).join('/')
    : path.basename(file);
}

/** The manifest as JSON, with one line for each image and each crop. */
function manifestOf(sources: object[], crops: object[]): Buffer {
  const listed = (entries: object[]) =>
    entries.map((entry) => `    ${JSON.stringify(entry)}`).join(',\n');
  return Buffer.from(
    `{\n  "version": 1,\n  "tool": "image_crop_set",\n  "sources": [\n${listed(sources)}\n  ],\n` +
      `  "crops": [\n${listed(crops)}\n  ]\n}\n`,
  );
}

/** The option `limits` is for tests: it shortens the bytes that a call may read. */
export function createImageCropSetTool({
  worker,
  limits = { file: MOST_FILE_BYTES, call: MOST_CALL_BYTES },
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: ImageLimits;
}): Tool {
  return {
    name: 'image_crop_set',
    description:
      'Exports regions of image files as separate PNG files into a new folder, with a ' +
      `${MANIFEST}, in one call and in place of a script with Pillow. Each crop names a \`file\`, a ` +
      '`box` and the `name` of its PNG. A box counts in pixels of the upright image, as a viewer ' +
      'shows it, also for a photo that is stored turned. Each PNG has exactly the pixels of its ' +
      'box, alpha included, at the original size, and no metadata such as a place. The tool ' +
      'compares them and names the files that it wrote, so nothing needs to be checked or listed ' +
      'afterwards. The manifest gives for each crop `file`, `source`, `source_sha256`, `box`, ' +
      '`width`, `height` and `sha256`. The folder is written completely or not at all: a box that ' +
      'leaves its image, an unreadable image and a folder that exists are refused, and the answer ' +
      'names every such crop, so no `preview` is needed first. `sha256` refuses an image that has ' +
      'changed since. To look at regions without saving them, use `image_montage`. It reads PNG, ' +
      'JPEG, WebP, GIF, BMP and TIFF with 8 bits per channel. Limits: ' +
      `${MOST_CROPS} crops with ${count(MOST_PIXELS)} pixels together, ${mebibytes(limits.file)} ` +
      `per file and ${mebibytes(limits.call)} per call. Relative paths start in the workspace, or ` +
      'in `checkout`.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: false,

    async invoke(raw, { workspace, signal }) {
      const { output, crops, preview, checkout } = input.parse(raw);
      checkNames(crops.map(({ name }) => name));
      const total = crops.reduce((sum, { box }) => {
        const [width, height] = sizeOf(box);
        return sum + Math.max(0, width) * Math.max(0, height);
      }, 0);
      if (total > MOST_PIXELS)
        throw new Refusal(
          `The crops have ${count(total)} pixels together. image_crop_set exports up to ` +
            `${count(MOST_PIXELS)} per call.`,
        );
      const session = await sessionPlace(
        workspace,
        [checkout, output, ...crops.map(({ file }) => file)],
        { writes: true },
      );
      const home = checkout === undefined ? session : placeOf(checkout, session);
      // > `resolve` drops a slash at the end, behind which a link would be followed.
      const target = { name: output, folder: path.resolve(resolved(output, home)) };
      await checkNew(target);

      const keys: string[] = [];
      const files: string[] = [];
      const imageOf = crops.map(({ file }) => {
        const key = resolved(file, home);
        const known = keys.indexOf(key);
        if (known >= 0) return known;
        files.push(file);
        return keys.push(key) - 1;
      });
      const read = await checkImages('image_crop_set', files, home, limits, signal);
      let digests: string[] = [];
      const readAndCompare = async (): Promise<InputImage[]> => {
        const images = await read();
        digests = images.map(({ bytes }) => sha256(bytes));
        checkDigests(crops, imageOf, digests);
        return images;
      };
      const options = {
        crops: crops.map(({ box }, index) => ({ image: imageOf[index]!, box })),
        preview,
      };
      const { result, images } = await worker.run<CropsResult>(
        'crops',
        options,
        readAndCompare,
        signal,
      );
      checkProblems(result, crops, imageOf, files);

      const sources = result.sources as SourceFacts[]; // < Without a problem, none is `null`.
      const summary = sources.map((facts, index) => {
        const [width, height] = facts.size;
        const digest = preview ? [`SHA-256 ${digests[index]}`] : [];
        const about = [`${files[index]}, ${width} × ${height}`, ...notesOf(facts), ...digest];
        return `- ${about.join('; ')}: ${namesOf(crops.filter((_, crop) => imageOf[crop] === index))}`;
      });
      const what = `${crops_(crops.length)} of ${images_(files.length)}`;
      if (preview)
        return [
          `Preview: ${what} can be written to ${output}. Nothing was written.`,
          ...summary,
        ].join('\n');

      const root = path.resolve(hostPath(home));
      const written = filesOf({ crops, imageOf, images, sources, digests }, (index) =>
        nameInManifest(path.resolve(keys[index]!), target.folder, root),
      );
      await writeNewFolder(target, written, signal);
      const where =
        output.startsWith('/') && target.folder.startsWith('\\\\')
          ? ` (on Windows ${target.folder})`
          : '';
      return [
        `Wrote ${what} and ${MANIFEST} to the new folder ${output}${where}. Nothing else changed.`,
        'Checked: each PNG has exactly the pixels of its box in the upright image, at the ' +
          'original size with alpha, and no metadata.',
        `${MANIFEST} gives for each crop file, source, source_sha256, box, width, height and sha256.`,
        ...summary,
      ].join('\n');
    },
  };
}

interface Exported {
  crops: Crop[];
  imageOf: number[];
  images: OutputImage[];
  sources: SourceFacts[];
  digests: string[];
}

/** The PNG files and their manifest. */
function filesOf(
  { crops, imageOf, images, sources, digests }: Exported,
  nameOf: (image: number) => string,
) {
  if (images.length !== crops.length) throw new Refusal('The image worker gave too few crops.');
  const manifest = manifestOf(
    sources.map((facts, index) => ({
      ...{ file: nameOf(index), sha256: digests[index], format: facts.format, mode: facts.mode },
      ...{ width: facts.size[0], height: facts.size[1], notes: notesOf(facts) },
    })),
    crops.map(({ name, box }, index) => {
      const [width, height] = sizeOf(box);
      const image = imageOf[index]!;
      return {
        ...{ file: name, source: nameOf(image), source_sha256: digests[image] },
        ...{ box, width, height, sha256: sha256(images[index]!.bytes) },
      };
    }),
  );
  return [
    ...crops.map(({ name }, index) => ({ name, bytes: images[index]!.bytes })),
    { name: MANIFEST, bytes: manifest },
  ];
}
