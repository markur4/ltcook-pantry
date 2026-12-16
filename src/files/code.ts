/** Answers about code for `file_inspect`: what a file or folder declares, and parts of a file. */
import { readCode, type Block } from '../code/code.js';
import {
  aroundLine,
  blocksNamed,
  blockText,
  cutLines,
  fitted,
  linesIn,
  numbered,
  outlineOf,
  plural,
  spanOf,
  treeOf,
  type CodeFile,
} from '../code/outline.js';
import { CodeReader, isWritten, pathFilter, readSources } from '../code/repository.js';
import type { Place, Run } from '../place/run.js';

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
  const each = Math.floor(most / count);
  const beyond = (line: number) => `${file} has ${plural(last, 'line')}, and none is ${line}.`;
  return [
    ...names.map((name) => named(source, name, each)),
    ...(around === undefined
      ? []
      : [around > last ? beyond(around) : aroundLine(source, around, each)]),
    ...(lines ? [lines.start > last ? beyond(lines.start) : between(source, lines, each)] : []),
  ].join('\n\n');
}

function between(
  { file, text }: CodeFile,
  { start, end }: { start: number; end: number },
  most: number,
) {
  const to = Math.min(Math.max(start, end), linesIn(text));
  return cutLines(`${file}:${spanOf({ start, end: to })}`, numbered(text, start, to), start, most);
}

function named(source: CodeFile, name: string, most: number): string {
  const blocks = blocksNamed(source.code, name);
  if (blocks.length > 0)
    return blocks.map((block) => blockText(source, block, most / blocks.length)).join('\n\n');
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
  return `${source.file} declares nothing named ${name}.${hint} To find ${name} elsewhere, use code_trace.`;
}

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
        this.run(place, 'git', ['ls-files', '-z', ...which], {
          signal,
          timeoutSeconds: 60,
          maxOutput: 50 * 1024 * 1024,
        }),
      ),
    );
    if ([known, deleted].some((each) => !each || each.code !== 0 || each.timedOut))
      return undefined;
    const gone = new Set(deleted!.stdout.split('\0'));
    return [...new Set(known!.stdout.split('\0'))].filter((file) => file && !gone.has(file));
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
    const [sources, listed] = await Promise.all([
      readSources(this.run, place, signal, { loose: true }),
      match === undefined ? this.namesIn(place, signal) : undefined,
    ]);
    if ('problem' in sources) return sources.problem;
    const key = `${place.distro ?? ''}\0${place.directory}`;
    const allows = pathFilter(paths);
    const wanted = sources.filter((source) => allows(source.file));
    const files = wanted.filter(isWritten).flatMap((source): CodeFile[] => {
      const code = this.reader.read(key, source);
      return code ? [{ ...source, code }] : [];
    });
    if (files.length === 0)
      return `${folder} has ${plural(wanted.length, 'text file')}${paths ? ' in these paths' : ''}, and none holds code${wanted.every(isWritten) ? '' : ' that a person wrote'}. List them with Glob.`;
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
