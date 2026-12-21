/** What the code files of a folder declare, and which files of a folder are searched. */
import path from 'node:path';
import {
  CodeReader,
  holdsSecrets,
  isWritten,
  pathFilter,
  readSources,
  type Problem,
  type Source,
} from '../code/sources.js';
import { type CodeFile, fitted, spanOf, treeOf } from '../code/outline.js';
import { readGit } from '../git/read.js';
import { type Place, type Run, TooMuchOutput } from '../place/run.js';
import { plural } from '../tools/words.js';
import { Refusal } from '../tools/tool.js';
import { notSearched } from './code.js';
import { matchesIn, type Searched } from './search.js';

/** What the code files of a folder declare. */
/** Kept free for `notSearched`. */
const NOT_SEARCHED = 100;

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
    const answer = matchesIn(written, about.match, about.most - NOT_SEARCHED, about.limit);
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
