import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import type { BatchLimits, Refused } from '../src/images/batches.js';
import type { Found, Match } from '../src/images/locate-verdict.js';
import { createImageLocateCropTool } from '../src/images/locate.js';
import { createImageWorker, type ImageWorker, type InputImage } from '../src/images/worker.js';
import { ImageAnswer, Refusal } from '../src/tools/tool.js';

// > The last tests run the real Python worker, with the environment of `just check-python`.
const root = path.join(import.meta.dir, '..');
const python =
  process.platform === 'win32'
    ? path.join(root, '.venv', 'Scripts', 'python.exe')
    : path.join(root, '.venv', 'bin', 'python');
const hasPython = existsSync(python);
if (!hasPython)
  console.warn(`Skipped: there is no Python environment at ${python}. Run \`just check-python\`.`);
const withWorker = describe.skipIf(!hasPython);

const places: string[] = [];
afterAll(() => places.forEach((place) => rmSync(place, { recursive: true, force: true })));

/** A folder for one test. Node resolves links, and macOS reaches its temp folder through one. */
function folder(files: Record<string, string | Buffer>): string {
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-locate-')));
  places.push(place);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(place, name)), { recursive: true });
    writeFileSync(path.join(place, name), content);
  }
  return place;
}

const signal = new AbortController().signal;
const LIMITS: BatchLimits = { file: 10_000, call: 100_000, images: 500, total: 1_000_000 };

/** A place that shows the crop clearly at half its size, with some of its facts changed. */
const match = (changes: Partial<Match> = {}): Match => ({
  ...{ placement: [0.5, 0, 100, 50], score: 0.99, detail: 0.95, difference: 0.01 },
  ...{ coverage: 1, spread: 1, identical: false, ...changes },
});
/** A place whose pixels are those of the crop. */
const exact = (left: number, top: number) =>
  match({
    placement: [1, 0, left, top],
    ...{ score: 1, detail: 1, difference: 0, spread: 0, identical: true },
  });

/** What the stub finds in an image: the JSON of its matches, or of all that it says about it. */
const sheet = (...matches: Match[]) => JSON.stringify({ matches });
const nothing = sheet(match({ score: 0.2, detail: 0.1 }));

/** Whether the worker looks only for copies of a place that was found before. */
const isCloser = (options: object) => 'copies' in options;

function entryOf({ bytes }: InputImage, options: object): Found | Refused {
  const text = bytes.toString();
  if (text.startsWith('broken'))
    return { problem: 'The file is not a readable image.', broken: true };
  const { closer, ...said } = JSON.parse(text) as Partial<Found> & { closer?: Match[] };
  const matches = (isCloser(options) ? closer : undefined) ?? said.matches ?? [];
  return {
    ...{ format: 'PNG', mode: 'RGB', frames: 1, oriented: false, size: [800, 600] },
    ...{ identical: matches.filter(({ identical }) => identical).length, moreIdentical: false },
    ...{ scales: [0.25, 4], isCoarse: false, ...said, matches },
  };
}

/**
 * A worker that answers from the bytes it gets.
 * @param crop What it says about the crop. @param most How many images of a batch it answers.
 * @param draws Refuses to draw when it returns a sentence. It runs once the images are read.
 */
function stub({
  crop = {},
  most = Infinity,
  draws = () => undefined,
}: {
  crop?: object;
  most?: number;
  draws?: () => string | undefined;
} = {}) {
  const batches: string[][] = [];
  const asked: object[] = [];
  const pictures: { names: string[]; places: object[] }[] = [];
  const worker: Pick<ImageWorker, 'run'> = {
    run: async (operation, options, read) => {
      const images = await read();
      const names = images.map(({ name }) => name);
      if (operation === 'place') {
        pictures.push({ names, places: (options as { places: object[] }).places });
        const refusal = draws();
        if (refusal !== undefined) throw new Refusal(refusal);
        return { images: [{ bytes: Buffer.from('picture') }], result: {} } as never;
      }
      expect(operation).toBe('locate');
      asked.push(options);
      batches.push(names);
      const facts = { ...{ format: 'PNG', mode: 'RGB', frames: 1, oriented: false }, visible: 1 };
      const result = {
        crop: { ...facts, size: [200, 100], ...crop },
        images: images.slice(1, 1 + most).map((image) => entryOf(image, options)),
      };
      // > A worker's answer of the right shape; the generic `Result` cannot be named here.
      return { images: [], result } as never;
    },
  };
  return { worker, batches, asked, pictures };
}

interface Setting {
  worker?: Pick<ImageWorker, 'run'>;
  limits?: Partial<BatchLimits>;
  entries?: number;
  seconds?: number;
}

/** Calls the tool with a folder as its workspace. */
async function answered(
  workspace: string,
  request: object,
  { worker = stub().worker, limits = {}, ...others }: Setting = {},
): Promise<string | ImageAnswer> {
  const tool = createImageLocateCropTool({ worker, limits: { ...LIMITS, ...limits }, ...others });
  return (await tool.invoke(request, { workspace, signal })) as string | ImageAnswer;
}

const request = { file: 'crop.png', folder: 'sheets', picture: false };
/** The lines of an answer about a crop and some sheets. */
async function located(
  sheets: Record<string, string>,
  { changes = {}, ...setting }: Setting & { changes?: object } = {},
): Promise<string[]> {
  const files = Object.entries(sheets).map(([name, text]) => [`sheets/${name}`, text]);
  const place = folder({ 'crop.png': 'crop', ...Object.fromEntries(files) });
  const answer = await answered(place, { ...request, ...changes }, setting);
  expect(answer).toBeString();
  return (answer as string).split('\n');
}

const refusal = (call: Promise<unknown>) =>
  call.then(
    () => Promise.reject(new Error('The call was not refused.')),
    (error: unknown) => {
      expect(error).toBeInstanceOf(Refusal);
      return (error as Refusal).message;
    },
  );

describe('one place', () => {
  test('comes with its box, scale, angle, corners and formula', async () => {
    const turn = (3 * Math.PI) / 180;
    const placement: Match['placement'] = [2 * Math.cos(turn), 2 * Math.sin(turn), 60, 40];
    const rival = match({ score: 0.5 });
    const answer = await located({
      'a.png': nothing,
      'b.png': sheet(match({ placement }), rival),
    });

    // -- The corners by hand: 200 × 100 at twice the size, turned by 3°, from (60, 40).
    expect(answer).toEqual([
      'One place fits: sheets/b.png, box [49, 40, 460, 261], match 99.0 %.',
      expect.stringContaining('right and bottom excluded'),
      '1. sheets/b.png, 800 × 600: box [49, 40, 460, 261], match 99.0 %, fine detail 95 %, ' +
        'mean color difference 1.0 %, corners within 1.0 px',
      '   scale 2, turned 3° clockwise, corners (60.0, 40.0) (459.5, 60.9) (449.0, 260.7) ' +
        '(49.5, 239.7)',
      '   x = 1.997259·u − 0.104672·v + 60, y = 0.104672·u + 1.997259·v + 40',
      'The next distinct place, in sheets/b.png at [100, 50, 200, 100], matches 50.0 %.',
      'Searched 2 of 2 images in sheets for crop.png, 200 × 100, at 0.25 to 4 source pixels per ' +
        'crop pixel and up to 10° either way (method 1).',
    ]);
  });

  test('with the pixels of the crop is told apart from one that only matches well', async () => {
    const answer = await located({
      'a.png': sheet(match({ score: 0.9999 })),
      'b.png': sheet(exact(7, 9)),
    });
    expect(answer[0]).toBe(
      'One place fits: sheets/b.png, box [7, 9, 207, 109], with exactly the pixels of the crop.',
    );
    expect(answer.join('\n')).toContain('matches above 99.9 %.');
  });

  test('says that a crop without an angle worth the name is not turned', async () => {
    const straight = await located({ 'a.png': sheet(match({ placement: [2, 0.002, 5, 5] })) });
    expect(straight[3]).toContain('scale 2, not turned, corners');
    const turned = await located({ 'a.png': sheet(match({ placement: [2, -0.02, 5, 5] })) });
    expect(turned[3]).toContain('turned 0.57° counterclockwise');
    expect(turned[4]).toBe('   x = 2·u + 0.02·v + 5, y = −0.02·u + 2·v + 5');
  });

  test('may differ in color when its pattern matches almost completely', async () => {
    const brighter = match({ score: 0.98, difference: 0.12 });
    const answer = await located({ 'a.png': sheet(brighter) });
    expect(answer[0]).toStartWith('One place fits, in other colors or brightness: sheets/a.png');
    expect(answer.join('\n')).toContain('The colors of place 1 differ by 12.0 % on average');
  });

  test('is cut at the edge of its image, and the answer names the missing part', async () => {
    const over = match({ placement: [1, 0, -10, 520], coverage: 0.93 });
    const answer = await located({ 'a.png': sheet(over) });
    expect(answer[2]).toContain('box [0, 520, 190, 600]');
    expect(answer[2]).toEndWith('93 % of the crop inside');
  });
});

describe('several places', () => {
  test('in different images or in one are ambiguous, the best first', async () => {
    const answer = await located({
      'a.png': sheet(
        match({ score: 0.985 }),
        match({ score: 0.98, placement: [0.5, 0, 300, 300] }),
      ),
      'b.png': sheet(match({ score: 0.99 })),
      'c.png': sheet(match({ score: 0.9 })),
    });
    expect(answer[0]).toBe(
      'Ambiguous: 3 places fit about equally well, so the crop alone does not show which one it ' +
        'comes from.',
    );
    const rows = answer
      .filter((line) => /^\d\. /.test(line))
      .map((line) => line.split(', match')[0]);
    expect(rows).toEqual([
      '1. sheets/b.png, 800 × 600: box [100, 50, 200, 100]',
      '2. sheets/a.png, 800 × 600: box [100, 50, 200, 100]',
      '3. sheets/a.png, 800 × 600: box [300, 300, 400, 350]',
    ]);
  });

  test('with the pixels of the crop are all counted, also those that are not listed', async () => {
    const many = Array.from({ length: 5 }, (_, index) => exact(100 * index, 0));
    const some = await located({ 'a.png': JSON.stringify({ matches: many, identical: 9 }) });
    expect(some[0]).toStartWith('Ambiguous: 9 places have exactly the pixels of the crop');
    expect(some).toContain('These are the first 5.');
    const endless = { matches: many, identical: 100, moreIdentical: true };
    expect((await located({ 'a.png': JSON.stringify(endless) }))[0]).toStartWith(
      'Ambiguous: more than 100 places',
    );
  });

  test('that only look alike are a least number when an image may have more', async () => {
    const five = Array.from({ length: 5 }, (_, index) =>
      match({ placement: [0.5, 0, 110 * index, 0] }),
    );
    const [head] = await located({ 'a.png': sheet(...five) });
    expect(head).toStartWith('Ambiguous: at least 5 places fit about equally well');
  });

  test('are the same for another order of the candidates', async () => {
    const place = folder({
      'crop.png': 'crop',
      'a.png': sheet(match()),
      'b.png': sheet(match()),
      'c.png': sheet(match({ placement: [0.5, 0, 9, 9] })),
    });
    const ask = async (files: string[]) =>
      answered(place, { file: 'crop.png', files, picture: false });
    const forward = await ask(['a.png', 'b.png', 'c.png']);
    expect(forward).toStartWith('Ambiguous: 2 places');
    expect(await ask(['c.png', 'b.png', 'a.png'])).toBe(forward);
  });

  test('may hide in an image with too many positions to compare', async () => {
    const unsure = (score: number) =>
      JSON.stringify({ matches: [match({ score })], identical: 0, moreIdentical: true });
    const sheets = { 'a.png': sheet(exact(7, 9)) };
    const other = await located({ ...sheets, 'b.png': unsure(0.9) });
    expect(other[0]).toStartWith('One place fits: sheets/a.png');
    const same = await located({ ...sheets, 'b.png': unsure(0.9999) });
    expect(same[0]).toStartWith('Ambiguous: 2 places fit about equally well');
  });

  test('count once when two files have the same bytes', async () => {
    const answer = await located({ 'a.png': sheet(match()), 'b.png': sheet(match()) });
    expect(answer[0]).toStartWith('One place fits: sheets/a.png');
    expect(answer).toContain('   The same bytes: sheets/b.png');
  });

  test('rival also in other colors, but only when those match better', async () => {
    const recolored = match({ score: 0.96, difference: 0.2 });
    const answer = await located({
      'a.png': sheet(match({ score: 0.95 })),
      'b.png': sheet(recolored),
    });
    // > A brighter crop could come from the second one, so the first one is not certain.
    expect(answer[0]).toStartWith('Ambiguous: 2 places');
    expect(answer.join('\n')).toContain('1. sheets/a.png');
    const better = await located({
      'a.png': sheet(match({ score: 0.965 })),
      'b.png': sheet(recolored),
    });
    expect(better[0]).toStartWith('One place fits: sheets/a.png');
  });
});

describe('no confident place', () => {
  test('is an answer that names the closest one and why it does not count', async () => {
    const poor = await located({ 'a.png': nothing });
    expect(poor[0]).toBe(
      'No place fits. The closest one, sheets/a.png, box [100, 50, 200, 100], matches 20.0 %, and ' +
        'a find needs 80 %.',
    );
    const recolored = await located({ 'a.png': sheet(match({ score: 0.9, difference: 0.09 })) });
    expect(recolored[0]).toEndWith(
      'matches 90.0 %, but its colors differ by 9.0 % on average, and a find allows 4 %.',
    );
    expect(recolored.filter((line) => /^\d\. /.test(line))).toEqual([]);
  });

  test('comes from a crop that shows too little, which the answer explains', async () => {
    const vague = match({ detail: 0.3, spread: 20, coverage: 0.7 });
    const [head] = await located({ 'a.png': sheet(vague) });
    expect(head).toStartWith('The crop shows too little to say where it comes from.');
    expect(head).toContain('its fine detail matches only 30 %, and 60 % are needed');
    expect(head).toContain('its corners could lie up to 20 source pixels away');
    expect(head).toContain('only 70 % of it lies inside the image');
  });

  test('needs no search when the crop cannot be recognized at all', async () => {
    const unusable = 'All its visible pixels have one color.';
    const { worker, batches } = stub({ crop: { unusable }, most: 40 });
    const sheets = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => [`${index}.png`, nothing]),
    );
    expect(await located(sheets, { worker })).toEqual([
      `crop.png cannot be looked for. ${unusable} No image was searched.`,
    ]);
    expect(batches.length).toBeLessThanOrEqual(2);
  });
});

describe('versions of the crop itself', () => {
  // > The crop has 200 × 100 pixels, and this image shows it twice as large and nothing else.
  const enlarged = JSON.stringify({
    ...{ size: [400, 200], matches: [match({ placement: [2, 0, 0, 0], score: 0.999 })] },
  });

  test('are no rivals of the sheet that it was cut from', async () => {
    const answer = await located({ 'large.png': enlarged, 'sheet.png': sheet(match()) });
    expect(answer[0]).toStartWith('One place fits: sheets/sheet.png');
    expect(answer.join('\n')).toContain('count as no source: sheets/large.png.');
  });

  test('have no border, so an image with one is a source like any other', async () => {
    const lookalike = sheet(match({ score: 0.82 }));
    for (const border of [20, 1]) {
      const size = [200 + 2 * border, 100 + 2 * border];
      const answer = await located({
        'a.png': JSON.stringify({ size, matches: [exact(border, border)], identical: 1 }),
        'b.png': lookalike,
      });
      expect(answer[0]).toStartWith('One place fits: sheets/a.png');
      expect(answer[0]).toEndWith('with exactly the pixels of the crop.');
      expect(answer.join('\n')).not.toContain('Other versions');
    }
  });

  test('are the answer when nothing else fits', async () => {
    const answer = await located({ 'large.png': enlarged, 'sheet.png': nothing });
    expect(answer[0]).toStartWith('One place fits: sheets/large.png, box [0, 0, 400, 200]');
  });

  test('with its bytes are named and never searched for', async () => {
    const place = folder({
      'crop.png': sheet(exact(0, 0)),
      'sheets/copy.png': sheet(exact(0, 0)),
      'sheets/a.png': nothing,
    });
    const answer = (await answered(place, request)) as string;
    expect(answer).toStartWith('No place fits.');
    expect(answer).toContain('The same bytes as the crop: sheets/copy.png.');
  });
});

describe('the search', () => {
  const sheets = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `${String(index).padStart(3, '0')}.png`,
        JSON.stringify({ matches: [match({ score: index === 40 ? 0.99 : 0.1 })] }).padEnd(
          200 + index,
        ),
      ]),
    );

  test('hands the images out in slices, with the options and the crop first', async () => {
    const { worker, batches, asked } = stub();
    const changes = { scale: [0.5, 2], angle: 3 };
    const answer = await located(sheets(41), { worker, changes });
    expect(answer[0]).toStartWith('One place fits: sheets/040.png');
    expect(answer.join('\n')).toContain('Searched 41 of 41 images in sheets');
    const first = batches.slice(0, 3);
    expect(first.map((names) => names[0])).toEqual(['crop.png', 'crop.png', 'crop.png']);
    expect(first.map((names) => names.length - 1).toSorted((one, two) => two - one)).toEqual([
      16, 16, 9,
    ]);
    expect(asked[0]).toEqual({ smallest: 0.5, largest: 2, angle: 3 });
  });

  test('shares a few images evenly between the two workers', async () => {
    for (const [count, parts] of [
      [20, [10, 10]],
      [19, [10, 9]],
      [1, [1]],
    ] as const) {
      const { worker, batches } = stub();
      const none = Object.fromEntries(Object.keys(sheets(count)).map((name) => [name, nothing]));
      await located(none, { worker });
      expect(batches.map((names) => names.length - 1).toSorted((one, two) => two - one)).toEqual([
        ...parts,
      ]);
    }
  });

  test('looks for a copy of the only place in all other images, at its size', async () => {
    const turn = (-3 * Math.PI) / 180;
    const only = match({ placement: [2 * Math.cos(turn), 2 * Math.sin(turn), 60, 90] });
    const missed = (closer: Match) =>
      JSON.stringify({ matches: [match({ score: 0.6 })], closer: [closer] });
    const { worker, batches, asked } = stub();
    const some = { 'a.png': sheet(only), 'b.png': missed(only), 'c.png': nothing };
    const answer = await located(some, { worker });
    expect(answer[0]).toStartWith('Ambiguous: 2 places fit about equally well');
    expect(answer.join('\n')).toContain('2. sheets/b.png');
    // > The second look starts after all batches of the first one.
    const start = asked.findIndex(isCloser);
    const again = batches.slice(start).flatMap((names) => names.slice(1));
    expect(again.toSorted()).toEqual(['sheets/b.png', 'sheets/c.png']);
    const { copies, smallest, largest, angle } = asked[start] as Record<string, number>;
    expect(copies as unknown).toBe(true);
    expect([smallest, largest, angle].map((value) => value!.toFixed(6))).toEqual([
      '2.000000',
      '2.000000',
      '3.000000',
    ]);

    // -- A worse place at that size changes nothing.
    const worse = missed(match({ score: 0.5 }));
    const same = await located({ 'a.png': sheet(only), 'b.png': worse });
    expect(same[0]).toStartWith('One place fits: sheets/a.png');
    expect(same.join('\n')).toContain('matches 60.0 %');
  });

  /** A worker in which each look for copies, at the size of a place, reveals one more place. */
  const revealing = (revealed: Record<string, { name: string; match: Match }>) => {
    const { worker, asked } = stub();
    const run: ImageWorker['run'] = async (operation, options, read, stop) => {
      if (!isCloser(options)) return worker.run(operation, options, read, stop);
      const { smallest } = options as unknown as { smallest: number };
      const shown = revealed[smallest.toFixed(1)];
      const images = (await read()).map((image) => ({
        ...image,
        bytes: Buffer.from(
          image.name === 'crop.png'
            ? 'crop'
            : image.name === shown?.name
              ? sheet(shown.match)
              : nothing,
        ),
      }));
      return worker.run(operation, options, async () => images, stop);
    };
    return { worker: { run }, asked };
  };
  const placed = (scale: number, score: number) => match({ score, placement: [scale, 0, 60, 40] });
  /** Different bytes for each sheet, because equal ones count as one source. */
  const empty = (name: string) => nothing.padEnd(100 + name.charCodeAt(0));

  test('looks again at the size of a better place that the second look found', async () => {
    const { worker, asked } = revealing({
      '1.5': { name: 'sheets/b.png', match: placed(2, 0.99) },
      '2.0': { name: 'sheets/c.png', match: placed(2, 0.99) },
    });
    const some = { 'a.png': sheet(placed(1.5, 0.86)), 'b.png': empty('b'), 'c.png': empty('c') };
    const answer = await located(some, { worker });
    expect(answer[0]).toStartWith('Ambiguous: 2 places fit about equally well');
    expect(answer.join('\n')).toContain('1. sheets/b.png');
    expect(answer.join('\n')).toContain('2. sheets/c.png');
    expect(new Set(asked.filter(isCloser).map((one) => JSON.stringify(one))).size).toBe(2);
  });

  test('stops after some better places, and then does not claim the only one', async () => {
    const { worker } = revealing({
      '1.1': { name: 'sheets/b.png', match: placed(1.2, 0.97) },
      '1.2': { name: 'sheets/c.png', match: placed(1.3, 0.991) },
      '1.3': { name: 'sheets/d.png', match: placed(1.4, 0.9975) },
      '1.4': { name: 'sheets/e.png', match: placed(1.5, 0.9993) },
    });
    const others = Object.fromEntries([...'bcde'].map((name) => [`${name}.png`, empty(name)]));
    const answer = await located({ 'a.png': sheet(placed(1.1, 0.9)), ...others }, { worker });
    expect(answer[0]).toStartWith('One place fits among the images searched: sheets/d.png');
    expect(answer.join('\n')).toContain('exactly the size of place 1: 4 images.');
  });

  test('searches files with the same bytes once more only once, for all of them', async () => {
    const { worker, batches, asked } = stub();
    const twin = JSON.stringify({ matches: [match({ score: 0.6 })], closer: [match()] });
    const names = { 'sheets/a.png': sheet(match()), 'sheets/b1.png': twin, 'sheets/b2.png': twin };
    const place = folder({ 'crop.png': 'crop', ...names });
    const files = ['sheets/b2.png', 'sheets/b1.png', 'sheets/a.png'];
    const answer = await answered(place, { file: 'crop.png', files, picture: false }, { worker });
    expect(answer).toStartWith('Ambiguous: 2 places fit about equally well');
    expect(answer).toContain('sheets/b2.png');
    const again = batches.slice(asked.findIndex(isCloser)).flatMap((names) => names.slice(1));
    expect(again).toEqual(['sheets/b1.png']);
  });

  test('does not look again when nothing could change', async () => {
    for (const some of [
      { 'a.png': sheet(exact(7, 9)), 'b.png': nothing },
      { 'a.png': sheet(match()), 'b.png': sheet(match()) },
      { 'a.png': nothing, 'b.png': nothing },
    ]) {
      const { worker, asked } = stub();
      await located(some, { worker });
      expect(asked.length).toBeGreaterThan(0);
      expect(asked.some(isCloser)).toBe(false);
    }
  });

  test('counts a file that changed in between as not searched again', async () => {
    const { worker } = stub();
    const place = folder({
      'crop.png': 'crop',
      'sheets/a.png': sheet(match()),
      'sheets/b.png': '{}',
    });
    const run: ImageWorker['run'] = async (operation, options, read, stop) => {
      if (isCloser(options)) writeFileSync(path.join(place, 'sheets/b.png'), sheet(match()));
      return worker.run(operation, options, read, stop);
    };
    const answer = (await answered(place, request, { worker: { run } })) as string;
    expect(answer).toStartWith('One place fits among the images searched: sheets/a.png');
    expect(answer).toContain('exactly the size of place 1: 1 image.');
  });

  test('does not claim the only place when it could not look again', async () => {
    const { worker } = stub();
    const run: ImageWorker['run'] = async (operation, options, read, stop) => {
      if (isCloser(options)) throw new Refusal('The worker is gone.');
      return worker.run(operation, options, read, stop);
    };
    const some = { 'a.png': sheet(match()), 'b.png': nothing };
    const answer = await located(some, { worker: { run } });
    expect(answer[0]).toStartWith('One place fits among the images searched: sheets/a.png');
    expect(answer.join('\n')).toContain('exactly the size of place 1: 1 image.');
  });

  test('goes on where a worker stopped for lack of time', async () => {
    const { worker } = stub({ most: 3 });
    const answer = await located(sheets(41), { worker });
    expect(answer[0]).toStartWith('One place fits: sheets/040.png');
    expect(answer.join('\n')).toContain('Searched 41 of 41 images in sheets');
  });

  test('says in its first line that it ended early, and never claims the only place', async () => {
    for (const [setting, first] of [
      [{ seconds: 0 }, '016.png'],
      [{ limits: { images: 32 } }, '032.png'],
    ] as const) {
      const answer = await located({ ...sheets(41), '000.png': sheet(match()) }, setting);
      expect(answer[0]).toContain('Partial');
      expect(answer[0]).toContain(`from sheets/${first} on`);
      expect(answer[0]).toContain('One place fits among the images searched: sheets/000.png');
      expect(answer[0]).toContain('does not show that it is the only one');
    }
  });

  test('ends within a slice when the time is over', async () => {
    const { worker } = stub({ most: 3 });
    const some = { ...sheets(41), '000.png': sheet(match()) };
    const answer = await located(some, { worker, seconds: 0 });
    expect(answer[0]).toContain('from sheets/003.png on');
    expect(answer[0]).toContain('One place fits among the images searched: sheets/000.png');
  });

  test('keeps what it found when the worker fails for all later images', async () => {
    const { worker } = stub();
    const run: ImageWorker['run'] = async (operation, options, read, stop) => {
      const images = await read();
      if (images.some(({ name }) => name >= 'sheets/016')) throw new Refusal('It ended.');
      return worker.run(operation, options, async () => images, stop);
    };
    const all = { ...sheets(32), '000.png': sheet(match()) };
    const answer = await located(all, { worker: { run } });
    expect(answer[0]).toStartWith('One place fits among the images searched: sheets/000.png');
    expect(answer.join('\n')).toContain('Searched 16 of 32 images');
  });

  test('gives a reason when the time ends before the first image was searched', async () => {
    const { worker } = stub();
    const run: ImageWorker['run'] = async (operation, options, read, stop) => {
      const images = await read();
      if (images[1]!.name >= 'sheets/016')
        return worker.run(operation, options, async () => images, stop);
      await Bun.sleep(60);
      throw new Refusal('It took too long.');
    };
    const files = Object.entries(sheets(32)).map(([name, text]) => [`sheets/${name}`, text]);
    const place = folder({ 'crop.png': 'crop', ...Object.fromEntries(files) });
    const call = answered(place, request, { worker: { run }, seconds: 0.05 });
    expect(await refusal(call)).toBe('The time was over before sheets/000.png could be searched.');
  });

  test('names images that failed, and is not complete without them', async () => {
    const answer = await located({ 'a.png': sheet(match()), 'b.png': 'broken' });
    expect(answer[0]).toStartWith('One place fits among the images searched');
    expect(answer.join('\n')).toContain('Not searched: ');
    expect(answer.join('\n')).toContain('sheets/b.png');
    const none = await located({ 'a.png': nothing, 'b.png': 'broken' });
    expect(none[0]).toStartWith('No place fits among the images searched.');
    const place = folder({ 'crop.png': 'crop', 'sheets/b.png': 'broken' });
    expect(await refusal(answered(place, request))).toBe(
      'None of the 1 image could be searched. sheets/b.png: The file is not a readable image.',
    );
  });

  test('says which sizes it could not try', async () => {
    const answer = await located({
      'small.png': JSON.stringify({ size: [50, 50], scales: null, matches: [] }),
      'large.png': JSON.stringify({ scales: [0.81, 4], isCoarse: true, matches: [match()] }),
    });
    expect(answer[0]).toStartWith('One place fits: sheets/large.png');
    const gap = 'The smallest sizes were not searched in 1 large image.';
    expect(answer[0]).toEndWith(gap);
    for (const matches of [
      [match(), match({ placement: [1, 0, 400, 300] })],
      [match({ spread: 60 })],
    ]) {
      const other = await located({
        'large.png': JSON.stringify({ scales: [0.81, 4], isCoarse: true, matches }),
      });
      expect(other[0]).toMatch(/^(Ambiguous|The crop shows too little)/);
      expect(other[0]).toEndWith(gap);
    }
    expect(answer).toContain(
      'The crop does not fit into 1 image at these sizes: sheets/small.png.',
    );
    expect(answer).toContain(
      "Not searched in 1 large image: places below 0.81 source pixels per crop pixel, except in the crop's own size.",
    );
  });

  test('is not complete with an image that was too large for every size', async () => {
    const huge = JSON.stringify({ scales: null, isCoarse: true, matches: [] });
    const answer = await located({ 'a.png': sheet(match()), 'huge.png': huge });
    expect(answer[0]).toStartWith('One place fits among the images searched: sheets/a.png');
    expect(answer).toContain(
      'Too large to search for so small a place, except for exactly the pixels of the crop: ' +
        'sheets/huge.png.',
    );
    expect(answer.join('\n')).not.toContain('does not fit into');
  });

  test('claims the own size of the crop only where it was tried', async () => {
    const coarse = (least: number) =>
      JSON.stringify({ scales: [least, 4], isCoarse: true, matches: [match()] });
    const larger = await located({ 'a.png': coarse(2.5) });
    expect(larger.join('\n')).toContain('crop pixel, except for exactly the pixels of the crop.');
    const changes = { scale: [0.25, 0.9] };
    const smaller = await located({ 'a.png': coarse(0.5) }, { changes });
    expect(smaller.join('\n')).toContain('places below 0.50 source pixels per crop pixel.');
  });

  test('has nothing to do in a folder with only the crop', async () => {
    const place = folder({ 'sheets/crop.png': 'crop' });
    const answer = await answered(place, { ...request, file: 'sheets/crop.png' });
    expect(answer).toStartWith('There is no other image in sheets.');
  });
});

describe('the picture', () => {
  const place = () =>
    folder({
      'crop.png': 'crop',
      'sheets/a.png': sheet(match({ score: 0.989 })),
      'sheets/b.png': sheet(match(), match({ placement: [0.5, 0, 300, 300] })),
    });

  test('shows each place that fits, with every image sent once', async () => {
    const { worker, pictures } = stub();
    const answer = await answered(place(), { ...request, picture: true }, { worker });
    expect(answer).toBeInstanceOf(ImageAnswer);
    expect((answer as ImageAnswer).text).toContain('The picture shows places 1 to 3');
    expect(pictures).toEqual([
      {
        names: ['crop.png', 'sheets/b.png', 'sheets/a.png'],
        places: [
          { image: 1, placement: [0.5, 0, 100, 50], label: '1' },
          { image: 1, placement: [0.5, 0, 300, 300], label: '2' },
          { image: 2, placement: [0.5, 0, 100, 50], label: '3' },
        ],
      },
    ]);
  });

  test('is left out when no place resembles the crop', async () => {
    const { worker, pictures } = stub();
    const poor = folder({ 'crop.png': 'crop', 'sheets/a.png': nothing });
    expect(await answered(poor, { ...request, picture: true }, { worker })).toBeString();
    expect(pictures).toEqual([]);
  });

  test('may fail without the places being lost', async () => {
    const { worker } = stub({ draws: () => 'It is too large.' });
    const answer = await answered(place(), { ...request, picture: true }, { worker });
    expect(answer).toStartWith('Ambiguous: 3 places');
    expect(answer).toEndWith('There is no picture: It is too large.');
  });

  test('never shows another state than the one that was searched', async () => {
    const changing = place();
    const { worker } = stub();
    const run: ImageWorker['run'] = async (operation, options, read, stop) => {
      if (operation === 'place') writeFileSync(path.join(changing, 'sheets/b.png'), nothing);
      return worker.run(operation, options, read, stop);
    };
    const answer = await answered(changing, { ...request, picture: true }, { worker: { run } });
    expect(answer).toBeString();
    expect(answer).toContain('There is no picture: ');
  });
});

describe('a call is refused', () => {
  test('with fields that do not fit', async () => {
    const place = folder({ 'crop.png': 'crop', 'sheets/a.png': nothing });
    expect(await refusal(answered(place, { ...request, scale: [2, 1] }))).toBe(
      'Give scale as [smallest, largest].',
    );
    await refusal(answered(place, { file: 'crop.png' }));
    for (const wrong of [{ scale: [0, 1] }, { scale: [1] }, { angle: 31 }, { mirror: true }])
      expect(answered(place, { ...request, ...wrong })).rejects.toThrow();
  });

  test('for a crop that is missing', async () => {
    const place = folder({ 'sheets/a.png': nothing });
    expect(await refusal(answered(place, request))).toContain('crop.png');
  });
});

withWorker('with the real worker', () => {
  const interpreter = () => Promise.resolve(python);
  const worker = createImageWorker({
    environment: { interpreter },
    modules: path.join(root, 'src'),
  });

  type Color = readonly [number, number, number];
  /** A PNG with one color for each pixel. */
  function png(width: number, height: number, colorAt: (x: number, y: number) => Color): Buffer {
    const chunk = (type: string, data: Buffer) => {
      const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
      const length = Buffer.alloc(4);
      length.writeUInt32BE(data.length);
      const check = Buffer.alloc(4);
      check.writeUInt32BE(crc32(body));
      return Buffer.concat([length, body, check]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([8, 2, 0, 0, 0], 8);
    const rows = Array.from({ length: height }, (_, y) =>
      Buffer.from([0, ...Array.from({ length: width }, (_, x) => colorAt(x, y)).flat()]),
    );
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(Buffer.concat(rows))),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  }

  /** Overlapping disks, in an arrangement that depends on the number. */
  const disks = (number: number) => {
    const all = Array.from({ length: 24 }, (_, index) => {
      const value = (salt: number, most: number) =>
        crc32(Buffer.from(`${number} ${index} ${salt}`)) % most;
      return {
        ...{ x: value(1, 320), y: value(2, 240), r: 12 + value(3, 30) },
        color: [value(4, 256), value(5, 256), value(6, 256)] as const,
      };
    });
    return (x: number, y: number): Color =>
      all.find((disk) => Math.hypot(x - disk.x, y - disk.y) < disk.r)?.color ?? [240, 236, 225];
  };

  test('finds a crop at half its size, draws it, and changes no file', async () => {
    const [menu, other] = [disks(1), disks(2)];
    // > Two sheet pixels for each pixel of the crop, whose top left corner is at (90, 60).
    const half = (x: number, y: number): Color => {
      const four = [0, 1].flatMap((right) =>
        [0, 1].map((down) => menu(90 + 2 * x + right, 60 + 2 * y + down)),
      );
      const mean = (channel: 0 | 1 | 2) =>
        Math.round(four.reduce((sum, color) => sum + color[channel], 0) / 4);
      return [mean(0), mean(1), mean(2)];
    };
    const place = folder({
      'crop.png': png(60, 50, half),
      'sheets/menu.png': png(320, 240, menu),
      'sheets/other.png': png(320, 240, other),
    });
    const state = () =>
      (readdirSync(place, { recursive: true }) as string[])
        .filter((name) => name.endsWith('.png'))
        .toSorted()
        .map((name) => [name, readFileSync(path.join(place, name)).toString('base64')]);
    const before = state();

    const answer = await answered(
      place,
      { ...request, picture: true },
      { worker, limits: { file: 1_000_000, call: 10_000_000, total: 10_000_000 } },
    );

    expect(answer).toBeInstanceOf(ImageAnswer);
    const { text, images } = answer as ImageAnswer;
    expect(text).toStartWith('One place fits: sheets/menu.png, box [90, 60, 210, 160], match 9');
    expect(images).toHaveLength(1);
    expect(state()).toEqual(before);
  });
});
