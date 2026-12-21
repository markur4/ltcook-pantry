/** Answers about code for `file_inspect`: what a file or folder declares, and parts of a file. */
import path from 'node:path';
import { readCode, type Block } from '../code/code.js';
import {
  shareRoom,
  aroundLine,
  blocksNamed,
  blockText,
  cutLines,
  fitted,
  linesIn,
  numbered,
  outlineOf,
  spanOf,
  treeOf,
  type CodeFile,
} from '../code/outline.js';
import { plural } from '../tools/words.js';
import {
  CodeReader,
  holdsSecrets,
  isWritten,
  pathFilter,
  readSources,
  type Problem,
  type Source,
} from '../code/sources.js';
import { readGit } from '../git/read.js';
import { type Place, type Run, TooMuchOutput } from '../place/run.js';
import { Refusal } from '../tools/tool.js';
import { matchesIn, type Searched } from './search.js';

export interface Part {
  names?: readonly string[] | undefined;
  around?: number | undefined;
  lines?: { start: number; end: number } | undefined;
  match?: string | undefined;
}

/** What a file of code declares, or the parts that were asked for. */
export function aboutCode(file: string, text: string, part: Part, most: number): string {
  const { names = [], around, lines, match } = part;
  const source: CodeFile = { file, text, code: readCode(file, text)! };
  const last = linesIn(text);
  const count = names.length + (around === undefined ? 0 : 1) + (lines ? 1 : 0);
  if (count === 0) return outlineOf(source, most, match);
  const beyond = (line: number) => `${file} has ${plural(last, 'line')}, and none is ${line}.`;
  const parts = [
    ...names.flatMap((name) => named(source, name)),
    ...(around === undefined
      ? []
      : [(room: number) => (around > last ? beyond(around) : aroundLine(source, around, room))]),
    ...(lines
      ? [
          (room: number) =>
            lines.start > last ? beyond(lines.start) : between(source, lines, room),
        ]
      : []),
  ];
  return shared(parts, most).join('\n\n');
}

/** Each part whole, or as much of it as its share of the space holds. */
function shared(parts: readonly ((room: number) => string)[], most: number): string[] {
  const texts = parts.map((part) => part(Infinity));
  const lengthOf = (text: string) => text.length + 2; // < With the empty line behind it.
  for (const share of shareRoom(texts.map(lengthOf), most)) {
    const { at, room, used } = share;
    if (used <= room) continue;
    texts[at] = parts[at]!(room);
    share.used = lengthOf(texts[at]!);
  }
  return texts;
}

/** A text with line numbers: whole, some of its lines, or its length and its beginning. */
export function openText(
  file: string,
  text: string,
  most: number,
  lines?: { start: number; end: number },
): string {
  const last = linesIn(text);
  if (lines) {
    if (lines.start > last)
      return `${file} has ${plural(last, 'line')}, and none is ${lines.start}.`;
    return between({ file, text }, lines, most);
  }
  const head = `${file}: ${plural(last, 'line')}, ${text.length.toLocaleString('en-US')} characters.`;
  return cutLines(head, numbered(text, 1, last), 1, most);
}

/**
 * A document that came out of a binary file: what the file is, and the whole text or its headings with
 * their lines. The lines are those of the text, which `lines`, `section` and `match` use too.
 */
export function aboutDocument(
  file: string,
  facts: readonly string[],
  text: string,
  mostWhole: number,
  most: number,
): string {
  const [first, ...others] = facts;
  const head = [`${file}: ${first}`, ...others].join('\n');
  const lines = text.split('\n');
  const all = numbered(text, 1, linesIn(text));
  if (text.trim() === '') return `${head}\nIt holds no text.`;
  if (head.length + all.join('\n').length < mostWhole)
    return [head, 'As Markdown:', ...all].join('\n');
  const headings = lines.flatMap((line, at) =>
    /^#{1,6} /.test(line) ? [`${at + 1} | ${line}`] : [],
  );
  const title = `${head}\nAs Markdown, it has ${plural(all.length, 'line')}. Read on with \`section\` and a heading, with \`lines\`, or with \`match\` and a pattern.`;
  if (headings.length === 0) return cutLines(title, all, 1, most);
  const hint = 'Find one with `match`, such as "^#.*word".';
  return fitted([title, 'Headings with their lines:', ...headings], most - 100, 'headings', hint);
}

function between(
  { file, text }: Pick<CodeFile, 'file' | 'text'>,
  { start, end }: { start: number; end: number },
  most: number,
) {
  const to = Math.min(Math.max(start, end), linesIn(text));
  return cutLines(`${file}:${spanOf({ start, end: to })}`, numbered(text, start, to), start, most);
}

function named(source: CodeFile, name: string): ((room: number) => string)[] {
  const blocks = blocksNamed(source.code, name);
  if (blocks.length > 0)
    return blocks.map((block) => (room: number) => blockText(source, block, room));
  const own = name.split('.').at(-1)!.toLowerCase();
  const listed = (found: readonly Block[]) =>
    [...new Set(found.map((block) => `${block.path} ${spanOf(block)}`))].join(', ');
  const close = source.code.blocks.filter((block) => block.name.toLowerCase().includes(own));
  const top = source.code.blocks.filter(
    ({ path, name: each, kind }) => path === each && kind !== 'test',
  );
  const hint =
    close.length > 0
      ? ` Close to it: ${listed(close.slice(0, 20))}.`
      : top.length > 0
        ? ` It has ${listed(top.slice(0, 40))}.`
        : '';
  return [
    () =>
      `${source.file} declares nothing named ${name}.${hint} To find ${name} elsewhere, use code_trace.`,
  ];
}

/** What a search or a question in a folder says about the files that it left out. */
export const notSearched = (others: number) =>
  `Not searched: ${plural(others, 'file')} that a program wrote or that may hold secrets.`;

/** What the code files of a folder declare. */
export class FolderReader {
  private readonly reader = new CodeReader();

  constructor(private readonly run: Run) {}

  /**
   * Every file that Git knows in a folder, also an image or an empty one, which `readSources` leaves
   * out. The name of a file such as `.env` is no secret, only its text. Outside of a repository there
   * is no answer.
   */
  private async namesIn(place: Place, signal: AbortSignal): Promise<string[] | undefined> {
    const kinds = ['--cached', '--others', '--exclude-standard'];
    const [known, deleted] = await Promise.all(
      [kinds, ['--deleted']].map((which) =>
        readGit(this.run, place, ['ls-files', '-z', ...which], {
          signal,
          timeoutSeconds: 60,
          maxOutput: 50 * 1024 * 1024,
        }).catch((error: unknown) => {
          if (error instanceof TooMuchOutput) return undefined;
          throw error;
        }),
      ),
    );
    if ([known, deleted].some((each) => !each || each.code !== 0 || each.timedOut))
      return undefined;
    const gone = new Set(deleted!.stdout.split('\0'));
    return [...new Set(known!.stdout.split('\0'))].filter((file) => file && !gone.has(file));
  }

  /** The text files of a folder, and which of them a person wrote and may be read. */
  private async textsIn(place: Place, paths: readonly string[] | undefined, signal: AbortSignal) {
    const sources = await readSources(this.run, place, signal, { loose: true });
    if ('problem' in sources) return sources;
    const allows = pathFilter(paths);
    const wanted = sources.filter(({ file }) => allows(file));
    // !! Git names the files from this folder on, so `credentials` in `.aws` is known only by the whole path.
    const isOpen = (file: string) =>
      !holdsSecrets(`${place.directory.replaceAll('\\', '/')}/${file}`);
    const open = wanted.filter((source) => isWritten(source) && isOpen(source.file));
    const key = `${place.distro ?? ''}\0${place.directory}`;
    return { wanted, open, allows, codeOf: (source: Source) => this.reader.read(key, source) };
  }

  /** The files that a person wrote, with how many others there are. */
  async sources(
    place: Place,
    { folder, paths }: { folder: string; paths?: readonly string[] | undefined },
    signal: AbortSignal,
  ): Promise<{ written: Searched[]; others: number } | Problem> {
    const texts = await this.textsIn(place, paths, signal);
    if ('problem' in texts) return texts;
    const { wanted, open, codeOf } = texts;
    const named = folder.replaceAll('\\', '/');
    // > `join` makes one slash of the two that start the name of a Windows share.
    const share = /^\/\/[^/]/.test(named) ? '/' : '';
    const written = open.map((source) => ({
      file: share + path.posix.join(named, source.file),
      text: source.text,
      code: codeOf(source),
    }));
    return { written, others: wanted.length - written.length };
  }

  async search(
    place: Place,
    about: {
      folder: string;
      match: string;
      paths?: readonly string[] | undefined;
      most: number;
      limit?: number | undefined;
    },
    signal: AbortSignal,
  ): Promise<string> {
    const sources = await this.sources(place, about, signal);
    if ('problem' in sources) throw new Refusal(sources.problem);
    const { written, others } = sources;
    if (written.length === 0 && others === 0)
      return about.paths
        ? `Nothing was searched: no text file of ${about.folder} fits \`paths\`. Only \`*\`, \`**\` and \`?\` stand for other characters there.`
        : `Nothing was searched: ${about.folder} holds no text file.`;
    const answer = matchesIn(written, about.match, about.most - 100, about.limit);
    return others === 0 ? answer : `${answer}\n${notSearched(others)}`;
  }

  async read(
    place: Place,
    {
      folder,
      match,
      paths,
      most,
    }: {
      folder: string;
      match?: string | undefined;
      paths?: readonly string[] | undefined;
      most: number;
    },
    signal: AbortSignal,
  ): Promise<string> {
    const [texts, listed] = await Promise.all([
      this.textsIn(place, paths, signal),
      match === undefined ? this.namesIn(place, signal) : undefined,
    ]);
    if ('problem' in texts) throw new Refusal(texts.problem);
    const { wanted, open, allows, codeOf } = texts;
    const files = open.flatMap((source): CodeFile[] => {
      const code = codeOf(source);
      return code ? [{ ...source, code }] : [];
    });
    if (files.length === 0)
      return `${folder} has ${plural(wanted.length, 'text file')}${paths ? ' in these paths' : ''}, and none holds code${open.length === wanted.length ? '' : ' that a person wrote and that holds no secrets'}. List them with Glob.`;
    if (match === undefined) {
      const code = new Set(files.map(({ file }) => file));
      const others = listed?.filter((file) => !code.has(file) && allows(file));
      // > With paths, the answer speaks only of the files that were asked for.
      return treeOf(folder, files, most, paths && others?.length === 0 ? undefined : others);
    }
    const part = match.toLowerCase();
    const found = files.flatMap(({ file, code }) =>
      code.blocks
        .filter(({ path, signature }) => `${path} ${signature}`.toLowerCase().includes(part))
        .map((block) => `${file}:${spanOf(block)} ${block.signature}`),
    );
    if (found.length === 0) return `Nothing that ${folder} declares contains "${match}".`;
    const head = `${folder}: ${plural(found.length, 'declaration')} with "${match}".`;
    return fitted(
      [head, ...found],
      most,
      'declarations',
      'Name a smaller folder, or a longer text.',
    );
  }
}
