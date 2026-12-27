/**
 * The answer of `image_inventory`: a count that adds up, one group for each kind of finding, and
 * on request the rows of images as CSV.
 */
import path from 'node:path';
import { count } from './files.js';
import { byName, type Found } from './folder.js';
import type { Examined } from './inventory-examine.js';
import { foldersOf, kindsOf, type Named, type Readable } from './inventory-overview.js';
import { listOf, type Group, type Pairs, type State } from './inventory-pairs.js';

/** Each group shows at most this many lines. */
const MOST_LINES = 50;
const MOST_SUFFIXES = 5;

export const ROW_HEADER = 'file,format,width,height,mode,frames,bytes,sha256,companion,problem';

const several = (value: number, one: string, many = `${one}s`) =>
  `${count(value)} ${value === 1 ? one : many}`;

/** What Pillow calls the format behind each suffix. A phone may write a JPEG of the kind MPO. */
const FORMATS: Record<string, string[]> = {
  '.png': ['PNG'],
  '.jpg': ['JPEG', 'MPO'],
  '.jpeg': ['JPEG', 'MPO'],
  '.webp': ['WEBP'],
  '.gif': ['GIF'],
  '.bmp': ['BMP'],
  '.tif': ['TIFF'],
  '.tiff': ['TIFF'],
};

/**
 * What stands behind the findings. Without it, agents checked them again with a script, so it says
 * no more than was done.
 * @param all Whether every image of the folder was found and given to the decoder.
 */
function checkedOf(all: boolean, readable: Readable[]): string {
  const multiple = readable.some(({ result }) => result.frames > 1);
  return (
    `Checked: ${all ? 'every image' : 'each readable image'} decoded completely` +
    `${multiple ? ', of several pictures in one file only the first' : ''}, ` +
    'the checksums of PNG files, the end of JPEG and WebP files, and the upright pixels for copies' +
    `${multiple ? ', but not of files with several pictures' : ''}.`
  );
}

/** The other files by their most frequent suffixes, so that an unknown kind of image shows. */
function othersOf(names: string[]): string {
  const counts = new Map<string, number>();
  for (const name of names) {
    const suffix = path.posix.extname(name).toLowerCase() || 'without suffix';
    counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
  }
  const ranked = [...counts].sort(([a, m], [b, n]) => n - m || byName(a, b));
  const shown = ranked.slice(0, MOST_SUFFIXES).map(([suffix, n]) => `${count(n)} ${suffix}`);
  const rest = ranked.slice(MOST_SUFFIXES).reduce((sum, [, n]) => sum + n, 0);
  if (rest > 0) shown.push(`${count(rest)} more`);
  return `${count(names.length)}${names.length > 0 ? ` (${shown.join(', ')})` : ''}`;
}

/** A heading and its lines. `hint` says how to get the lines that are left out. */
function section(heading: string, lines: string[], hint: string): string[] {
  if (lines.length === 0) return [];
  const rest = lines.length - MOST_LINES;
  return [
    `${heading}:`,
    ...lines.slice(0, MOST_LINES).map((line) => `- ${line}`),
    ...(rest > 0 ? [`- and ${count(rest)} more (${hint})`] : []),
  ];
}

/** A section whose heading counts its lines. */
const linesOf = (title: string, lines: string[], hint: string) =>
  section(`${title} (${count(lines.length)})`, lines, hint);

/** The images that share a key, in their order. An image without a key is in no group. */
function alike<Item>(items: Item[], keyOf: (item: Item) => string | undefined): Item[][] {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    const same = groups.get(key);
    if (same) same.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()].filter((same) => same.length > 1);
}

/** The groups of images that are copies in one way, a line for each. */
function copiesOf(title: string, groups: Named[][], hint: string): string[] {
  const members = groups.reduce((sum, same) => sum + same.length, 0);
  return section(
    `${title} (${several(groups.length, 'group')}, ${several(members, 'image')})`,
    groups.map((same) => listOf(same.map(({ shown }) => shown))),
    hint,
  );
}

/** What a report is about. `title` is the folder as the agent named it, and absent with `files`. */
export interface Inventory {
  title: string | undefined;
  found: Found;
  pairs: Pairs;
  suffixes: string[];
  /** One result for each image that the call took, in the order of `found.images`. */
  results: Examined[];
}

/**
 * The text before any row: the count, what was left aside, and the findings. The first line says
 * so when the result is partial, and its numbers add up to the images.
 */
export function summaryOf({ title, found, pairs, suffixes, results }: Inventory): string[] {
  const { images, others, links, leftOut, unopened, unread, stopped } = found;
  const names = images.map(({ shown }) => shown);
  const taken: Named[] = results.map((result, index) => ({ shown: names[index]!, result }));
  const inState = (state: Examined['state']) =>
    taken.filter(({ result }) => result.state === state);
  const whole = taken.filter((image): image is Readable => image.result.state === 'readable');
  const broken = [...inState('damaged'), ...inState('unreadable')].sort((a, b) =>
    byName(a.shown, b.shown),
  );
  const undecoded = inState('undecoded');
  const skipped = inState('skipped');
  const left = images.length - results.length;
  const subfolder = title === undefined ? '' : ', or give a subfolder as `folder`';
  const hint = `\`rows\` lists every image${subfolder}`;
  const outside = title === undefined ? hint : 'give a subfolder as `folder`';

  const partial: string[] = [];
  if (stopped)
    partial.push(
      'the walk reached its limit of entries, so folders are missing; give a subfolder as ' +
        '`folder`',
    );
  // > With `files`, only the companions beside an image are unknown then, and no image is missing.
  if (title !== undefined && unread.length > 0)
    partial.push(`${several(unread.length, 'folder')} could not be read`);
  if (left > 0)
    partial.push(
      `${several(left, 'image is', 'images are')} not examined, from ${names[results.length]} on`,
    );
  const first = partial.length > 0 ? `Partial result: ${partial.join(', and ')}. ` : '';

  const lines: string[] = [];
  const subject = title === undefined ? '' : `${title}: `;
  if (images.length === 0) lines.push(`${first}${subject}there is no image.`);
  else {
    const folders = new Set(images.map(({ key }) => path.dirname(key))).size;
    const examined = results.length - skipped.length;
    const decoded = whole.length + inState('damaged').length;
    const all = partial.length === 0 && decoded === images.length;
    const rest = [
      `${count(whole.length)} readable`,
      `${count(broken.length)} not`,
      ...(undecoded.length > 0 ? [`${count(undecoded.length)} not decoded`] : []),
      ...(skipped.length > 0 ? [`${count(skipped.length)} not examined`] : []),
    ];
    lines.push(
      `${first}${subject}${several(images.length, 'image')} in ${several(folders, 'folder')}, ` +
        `${examined === images.length ? 'all' : count(examined)} examined. ${rest.join(', ')}.`,
      ...[
        checkedOf(all, whole),
        title === undefined ? '' : foldersOf(taken, left > 0),
        kindsOf(whole),
      ].filter(Boolean),
    );
  }

  const aside = [
    ...(leftOut.length > 0
      ? [`Left out: ${several(leftOut.length, 'folder')} (${listOf(leftOut)}).`]
      : []),
    ...(unopened.length > 0
      ? [`Not searched: ${several(unopened.length, 'subfolder')} (${listOf(unopened)}).`]
      : []),
    ...(links.length > 0
      ? [`Not followed: ${several(links.length, 'link')} (${listOf(links)}).`]
      : []),
    ...(title !== undefined ? [`Other files: ${othersOf(others)}.`] : []),
    ...(title === undefined && suffixes.length > 0
      ? [`With \`files\`, no ${suffixes.join(' or ')} without an image is looked for.`]
      : []),
  ];
  if (aside.length > 0) lines.push(aside.join(' '));

  const misnamed = whole.filter(({ shown, result }) => {
    const formats = FORMATS[path.posix.extname(shown).toLowerCase()];
    return formats !== undefined && !formats.includes(result.format);
  });
  const identical = alike(taken, ({ result }) => result.sha256);
  // > Files that are equal byte for byte are no news here.
  const resaved = alike(whole, ({ result }) => result.pixels).filter(
    (same) => new Set(same.map(({ result }) => result.sha256)).size > 1,
  );
  const problemsOf = (items: typeof broken) =>
    items.map(({ shown, result }) => `${shown}: ${'problem' in result ? result.problem : ''}`);

  const findings = [
    ...linesOf(
      'Folders not read',
      unread.map(({ shown, code }) => `${shown}: ${code}`),
      outside,
    ),
    ...pairs.groups.flatMap(({ title: name, lines: entries, inRows }: Group) =>
      linesOf(name, entries, inRows ? hint : outside),
    ),
    ...linesOf('Damaged or unreadable', problemsOf(broken), hint),
    ...linesOf('Not decoded', problemsOf(undecoded), hint),
    ...linesOf('Not examined', problemsOf(skipped), hint),
    ...linesOf(
      'The suffix names another format',
      misnamed.map(({ shown, result }) => `${shown}: ${result.format}`),
      hint,
    ),
    ...copiesOf('Byte-identical', identical, hint),
    ...copiesOf('Same pixels in files that differ', resaved, hint),
  ];
  if (findings.length === 0 && images.length > 0) {
    const among = left > 0 || stopped ? ' among those examined' : '';
    const paired = suffixes.length > 0 ? `, and every image has its ${suffixes.join(' and ')}` : '';
    findings.push(`No damaged, identical or wrongly named image${among}${paired}.`);
  }
  return [...lines, ...findings];
}

/** A field as RFC 4180 writes it. */
const field = (value: string) =>
  /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

function companionOf(states: State[] | undefined, suffixes: string[]): string {
  if (!states) return '';
  if (suffixes.length === 1) return states[0] ?? '';
  return suffixes.map((suffix, index) => `${suffix}=${states[index]}`).join(' ');
}

/** What a problem of the CSV begins with, where its sentence alone does not say it. */
const PREFIXES: Partial<Record<Examined['state'], string>> = {
  undecoded: 'Not decoded: ',
  skipped: 'Not examined: ',
};

/** One row of the CSV list of images. */
export function rowOf(
  shown: string,
  result: Examined,
  states: State[] | undefined,
  suffixes: string[],
): string {
  const facts =
    result.state === 'readable'
      ? [result.format, ...result.size.map(String), result.mode, String(result.frames)]
      : ['', '', '', '', ''];
  const problem =
    result.state === 'readable' ? '' : `${PREFIXES[result.state] ?? ''}${result.problem}`;
  return [
    shown,
    ...facts,
    result.bytes === undefined ? '' : String(result.bytes),
    result.sha256 ?? '',
    companionOf(states, suffixes),
    problem,
  ]
    .map(field)
    .join(',');
}
