/**
 * Finds pieces by their meaning with ColGREP, a program that the user installs. ColGREP shows
 * one hit per file, so the pantry writes every piece into a file of its own and lets ColGREP
 * index those. Their names hold a hash of the content: an unchanged piece stays the same file,
 * also in another worktree, and is never indexed twice.
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import * as z from 'zod';
import {
  excerpt,
  hostPath,
  type Place,
  type Run,
  type RunOptions,
  type RunResult,
} from '../place/run.js';
import type { Piece } from './pieces.js';

/** A question waits this long for new pieces. Indexing goes on afterwards, and words rank until then. */
const PATIENCE = 3;
/**
 * So many workers index on the processor. Each one has the model in memory, and ColGREP's own choice
 * of one for each core took up to 7.8 GB.
 */
const WORKERS = 4;
/** More pieces would take too long to index. */
const MOST = 20_000;

/** Pieces that no current file has are kept up to this many times the current ones. */
const MOST_OLD = 4;

/**
 * The pieces that ColGREP found, the best first, or why it found none. `partly` says that the
 * newest pieces are not in the index yet.
 */
export type Similar = { pieces: Piece[]; partly?: boolean } | { problem: string };

export interface Colgrep {
  /**
   * @param repository What all checkouts of the repository have in common: its remote, or else
   * the Git folder that its worktrees share.
   * @param count How many hits to ask for.
   */
  similar(
    place: Place,
    repository: string,
    pieces: readonly Piece[],
    question: string,
    count: number,
    signal: AbortSignal,
  ): Promise<Similar>;
}

const hits = z.array(z.object({ unit: z.object({ file: z.string() }) }));

export function createColgrep(
  run: Run,
  { patience = PATIENCE, cache }: { patience?: number; cache?: string } = {},
): Colgrep {
  /** The last update of each index, so that updates of one index follow each other. */
  const updates = new Map<string, Promise<RunResult | Omit<RunResult, 'timedOut'>>>();
  /** Whether ColGREP should try an NVIDIA card, for each distribution and for this system. */
  const cards = new Map<string | undefined, boolean>();

  async function cacheOf(place: Place, signal: AbortSignal): Promise<string> {
    if (cache) return cache;
    if (!place.distro) return process.env.XDG_CACHE_HOME || path.join(homedir(), '.cache');
    const script = 'printf %s "${XDG_CACHE_HOME:-$HOME/.cache}"';
    const { stdout } = await run({ ...place, directory: '/' }, 'sh', ['-c', script], {
      signal,
      timeoutSeconds: 10,
    });
    return stdout;
  }

  return {
    async similar(place, repository, pieces, question, count, signal) {
      const version = await run(place, 'colgrep', ['--version'], { signal, timeoutSeconds: 10 });
      if (version.code === 127) return { problem: 'ColGREP is not installed' };
      if (pieces.length > MOST)
        return { problem: `the repository has more than ${MOST.toLocaleString('en-US')} pieces` };

      const join = place.distro ? path.posix.join : path.join;
      const base = join(await cacheOf(place, signal), 'ltcook-pantry', 'code-trace');
      // > The folder's name becomes the name of ColGREP's index.
      // !! An address can hold a password, so only its last part is written out.
      const title = slug(
        repository
          .replace(/\/?(?:\.git)?\/*$/, '')
          .split(/[\\/:]/)
          .at(-1)!,
      );
      const folder = join(base, 'pieces', `${title || 'repository'}-${hash(repository)}`);
      const at = (directory: string): Place => ({ ...place, directory });
      // > ColGREP then keeps its settings and indexes here and leaves the user's own alone.
      const env = { XDG_DATA_HOME: base, COLGREP_DATA_DIR: '' };
      const settings = at(join(base, 'colgrep'));
      await settle(settings, cards.get(place.distro) ? undefined : workersOf(place));
      const files = await share(at(folder), pieces);

      const colgrep = (args: string[], options: Omit<RunOptions, 'env'>) =>
        run(at(folder), 'colgrep', args, { ...options, env });
      const refresh = () => {
        const before = updates.get(folder);
        const update = (async () => {
          await before;
          // > The signal of one question must not stop an index that the next one needs.
          const limits = { signal: AbortSignal.timeout(3_600_000), timeoutSeconds: 3_600 };
          const index = (...options: string[]) =>
            colgrep(['init', ...options, '--yes', '--', folder], limits);
          if (!cards.has(place.distro)) cards.set(place.distro, await hasCard(run, place));
          if (cards.get(place.distro)) {
            // > Without a number, ColGREP uses one worker and large batches on a card.
            await settle(settings);
            const done = await index('--force-gpu');
            // > A failure that has nothing to do with the card is handled below, as on the processor.
            if (done.code === 0 || busy.test(done.stderr) || damaged.test(done.stderr)) return done;
            cards.set(place.distro, false);
            await settle(settings, workersOf(place));
          }
          return index();
        })().catch(() => ({ code: 1, stdout: '', stderr: 'It could not be started.' }));
        updates.set(folder, update);
        return within(patience, update, signal);
      };
      const ask = ['search', '--json', '--no-update', '--results', String(count)];
      const attempt = async () => {
        const done = await refresh();
        const updated = done !== pending && busy.test(done.stderr) ? pending : done;
        if (updated !== pending && updated.code !== 0) return { updated, result: updated };
        const limits = { signal, timeoutSeconds: 60 };
        return { updated, result: await colgrep([...ask, '--', question, folder], limits) };
      };
      let { updated, result } = await attempt();
      if (updated !== pending && damaged.test(result.stderr)) {
        await colgrep(['clear', folder], { signal, timeoutSeconds: 60 });
        ({ updated, result } = await attempt());
      }
      if (result.code !== 0)
        return {
          problem:
            updated === pending
              ? 'ColGREP is still indexing this repository, so ask again in a minute'
              : `ColGREP failed: ${excerpt(result).split('\n').at(-1)!.slice(0, 300)}`,
        };
      const parsed = hits.safeParse(parse(result.stdout));
      if (!parsed.success)
        return { problem: 'ColGREP answered in a format the pantry cannot read' };
      // > A hit that no current piece has is left from another worktree or an earlier state.
      const known = parsed.data.flatMap(({ unit }) => files.get(baseName(unit.file)) ?? []);
      return { pieces: [...new Set(known)], partly: updated === pending };
    },
  };
}

const pending = Symbol('still indexing');
/** What ColGREP says while another session updates the same index. */
const busy = /waiting for index lock/i;
/** What ColGREP says about an index that only a new one replaces. */
const damaged =
  /index appears corrupted|index load failed|failed to load index|no index found|no data to merge|database disk image is malformed|file is not a database/i;

/** Whether the system has an NVIDIA card, the only kind that ColGREP can use on Linux. */
async function hasCard(run: Run, place: Place): Promise<boolean> {
  const limits = { signal: AbortSignal.timeout(10_000), timeoutSeconds: 10 };
  return run(place, 'nvidia-smi', ['-L'], limits).then(
    ({ code, stdout }) => code === 0 && stdout.includes('GPU'),
    () => false,
  );
}

/** On a Mac, ColGREP uses Apple's acceleration, for which it advises a single worker. */
const workersOf = ({ distro }: Place) => (!distro && process.platform === 'darwin' ? 1 : WORKERS);

/** What the work returns, or `pending` when it takes longer than someone wants to wait. */
async function within<T>(
  seconds: number,
  work: Promise<T>,
  signal: AbortSignal,
): Promise<T | typeof pending> {
  let timer: NodeJS.Timeout | undefined;
  let stop: (() => void) | undefined;
  const limit = new Promise<typeof pending>((resolve, reject) => {
    timer = setTimeout(() => resolve(pending), seconds * 1000);
    stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop!);
  }
}

/** Says how many workers index. Without a number, ColGREP decides. */
async function settle(place: Place, workers?: number): Promise<void> {
  await mkdir(hostPath(place), { recursive: true, mode: 0o700 }); // < It holds copies of private code.
  await writeFile(
    hostPath(place, 'config.json'),
    JSON.stringify({ parallel_sessions: workers }) + '\n',
  );
}

/** Writes the pieces that are not there yet, and returns all current ones by their file. */
async function share(place: Place, pieces: readonly Piece[]): Promise<Map<string, Piece[]>> {
  await mkdir(hostPath(place), { recursive: true, mode: 0o700 }); // < It holds copies of private code.
  const there = new Set(await readdir(hostPath(place)));
  const files = new Map<string, Piece[]>();
  for (const piece of pieces) {
    const file = fileOf(piece);
    files.set(file, [...(files.get(file) ?? []), piece]);
  }
  const missing = [...files].filter(([file]) => !there.has(file));
  // > Other worktrees share this folder, so what is missing here may be in use there. Two
  // > branches that differ a lot would clear each other's pieces if the limit were lower.
  const old = [...there].filter((file) => !files.has(file));
  const work = [
    ...missing.map(
      ([file, [piece]]) =>
        () =>
          writeFile(hostPath(place, file), piece!.text),
    ),
    ...(old.length > MOST_OLD * files.size ? old : []).map(
      (file) => () => rm(hostPath(place, file), { force: true }),
    ),
  ];
  await Promise.all(
    Array.from({ length: 32 }, async () => {
      for (let next = work.pop(); next; next = work.pop()) await next();
    }),
  );
  return files;
}

/** ColGREP reads the words of a path too, and skips folders such as `build`. So the path is in the name. */
function fileOf({ file, name, text }: Piece): string {
  const extension = /\.[a-z0-9]{1,10}$/i.exec(file)?.[0] ?? '.txt';
  const stem = slug(file.slice(0, file.length - (extension === '.txt' ? 0 : extension.length)));
  return `${stem.slice(-90)}.${slug(name).slice(0, 60)}.${hash(`${file}\n${text}`)}${extension}`;
}

const slug = (text: string) => text.replace(/[^a-z0-9_]+/gi, '-').replace(/^-+|-+$/g, '');
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);
const baseName = (file: string) => file.split(/[\\/]/).at(-1)!;

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
