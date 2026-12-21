/** One Git checkout, with its local facts, and commits in it. */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  excerpt,
  hostPath,
  inItsTime,
  type Place,
  type Run,
  type RunResult,
} from '../place/run.js';
import { missingFolder } from '../place/paths.js';
import { DeliverFailure } from '../deliver/seam.js';
import { readGit } from './read.js';
import { stop } from './turns.js';

/** `signingFailure` says why a commit has no signature although Git should sign. */
export type Committed =
  { commit: string; signed: boolean; signingFailure?: string } | { code: string; message: string };

/** Messages of signers that are missing, stopped or locked, rather than refused by a person. */
const brokenSigner =
  /no secret key|signing agent.*(?:not running|unavailable)|could(?: not|n't) (?:open a connection|connect)|connection refused|cannot (?:run|exec)|no such file or directory|no pinentry/i;

/** Why a Git command failed, and never empty: a command that ran out of time printed nothing. */
export function gitReason(result: RunResult): string {
  if (result.timedOut) return `Git did not finish ${inItsTime(result)}.`;
  return excerpt(result) || `exit status ${result.code}`;
}

const nameOf = (args: readonly string[]) => `git ${args.find((arg) => !arg.startsWith('-'))}`;

function inTime(args: readonly string[], result: RunResult): RunResult {
  if (result.timedOut)
    throw new DeliverFailure(
      'GIT_NO_ANSWER',
      `${nameOf(args)} did not finish ${inItsTime(result)}.`,
    );
  return result;
}

function outputOf(args: readonly string[], result: RunResult): string {
  if (inTime(args, result).code !== 0)
    throw new DeliverFailure('GIT_FAILED', `${nameOf(args)} failed: ${gitReason(result)}`);
  return result.stdout.replace(/\r?\n$/, '');
}

/** A program that Git started, as its trace describes it. */
interface Child {
  child_id: number;
  hook_name?: string;
  argv: string[];
}

/** The program that Git was still waiting for when its trace ended. */
function unfinishedChild(trace: string): Child | undefined {
  const running = new Map<number, Child>();
  let own: string | undefined; // < Git commands inside a hook write to the same trace.
  for (const line of trace.split('\n')) {
    if (!line.endsWith('}')) continue; // < The last line may be cut off.
    const event = JSON.parse(line) as Child & { event: string; sid: string };
    own ??= event.sid;
    if (event.sid !== own) continue;
    if (event.event === 'child_start') running.set(event.child_id, event);
    if (event.event === 'child_exit') running.delete(event.child_id);
  }
  return [...running.values()].at(-1);
}

/** Why Git made no commit, apart from a signer that answered with an error. */
function rejected({ waitedFor, ...result }: RunResult & { waitedFor?: Child }) {
  if (!result.timedOut) return { code: 'COMMIT_REJECTED', message: gitReason(result) };
  // > How Git calls gpg and gpgsm, and how it calls ssh-keygen or a program in its place.
  if (waitedFor?.argv.some((arg) => arg === '-bsau' || arg === '-Y'))
    return {
      code: 'SIGNER_NO_ANSWER',
      message:
        'The signer did not answer within 60 seconds. It may be locked or waiting for an approval on the desktop.',
    };
  const waiting = waitedFor?.hook_name ? `The ${waitedFor.hook_name} hook` : 'A signer or a hook';
  return {
    code: 'COMMIT_TIMED_OUT',
    message: `The commit did not finish within 60 seconds. ${waiting} may be waiting.`,
  };
}

interface GitOptions {
  input?: string;
  timeoutSeconds?: number;
  env?: Record<string, string>;
}

/** The first files of a list, and how many more there are. */
export function some(files: readonly string[]): string {
  const more = files.length > 20 ? ` and ${files.length - 20} more` : '';
  return files.slice(0, 20).join(', ') + more;
}

export class Checkout {
  private constructor(
    readonly run: Run,
    readonly place: Place,
    readonly signal: AbortSignal,
  ) {}

  static async open(run: Run, place: Place, signal: AbortSignal): Promise<Checkout> {
    // > Git reports a missing folder in other words on every system, or as a missing program.
    const missing = await missingFolder(place);
    if (missing)
      stop('blocked', 'NOT_A_CHECKOUT', `${missing} Name another folder with \`checkout\`.`);
    const found = await readGit(run, place, ['rev-parse', '--show-toplevel'], {
      signal,
      timeoutSeconds: 30,
    });
    if (found.code === 127)
      stop(
        'blocked',
        'GIT_UNAVAILABLE',
        `Git was not found on the PATH the pantry uses. ${found.searched ?? ''}`.trim(),
      );
    if (found.timedOut)
      stop(
        'failure',
        'GIT_NO_ANSWER',
        `Git did not finish ${inItsTime(found)} in ${place.directory}.`,
      );
    const directory = found.stdout.replace(/\r?\n$/, '');
    // > Git also refuses a folder of another user or a broken setting, and says how to solve it.
    // > A worktree that lost its repository is "not a git repository: <path>", which is no such case.
    const outside =
      /not a git repository \(or any|must be run in a work tree|cannot change directory/i.test(
        found.stderr,
      );
    if (found.code !== 0 && !outside) stop('failure', 'GIT_FAILED', gitReason(found));
    if (found.code !== 0 || !directory)
      stop(
        'blocked',
        'NOT_A_CHECKOUT',
        `No Git checkout was found at ${place.directory}. Name one with \`checkout\`.`,
      );
    return new Checkout(run, { ...place, directory }, signal);
  }

  /** The same checkout for tidying up, which must finish even after the call was cancelled. */
  detached(): Checkout {
    return new Checkout(this.run, this.place, AbortSignal.timeout(60_000));
  }

  // -- Git access

  /** A command that only reads, whatever the settings of the repository say. */
  ask(args: readonly string[], options: GitOptions = {}): Promise<RunResult> {
    const { timeoutSeconds = 30, ...rest } = options;
    return readGit(this.run, this.place, args, { signal: this.signal, timeoutSeconds, ...rest });
  }

  /** A command that changes something or reaches a remote, with the user's own settings. */
  git(args: readonly string[], options: GitOptions = {}): Promise<RunResult> {
    const { timeoutSeconds = 30, ...rest } = options;
    return this.run(this.place, 'git', args, { signal: this.signal, timeoutSeconds, ...rest });
  }

  /** Like `git`. After a timeout it also names the program that Git was still waiting for. */
  private async traced(
    args: readonly string[],
    options: GitOptions,
  ): Promise<RunResult & { waitedFor?: Child }> {
    const temporary = { ...this.place, directory: this.place.distro ? '/tmp' : tmpdir() };
    // > A program that outlives Git cannot write to the trace again once its folder is gone.
    const folder = await mkdtemp(hostPath(temporary, 'pantry-')).catch(() => undefined);
    if (!folder) return this.git(args, options);
    try {
      const trace = `${temporary.directory}/${path.basename(folder)}/trace`;
      const env = { ...options.env, GIT_TRACE2_EVENT: trace };
      const result = await this.git(args, { ...options, env });
      if (!result.timedOut) return result;
      const waitedFor = await readFile(path.join(folder, 'trace'), 'utf8')
        .then(unfinishedChild)
        .catch(() => undefined); // < The result stands without it.
      return { ...result, waitedFor };
    } finally {
      await rm(folder, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** Output of a question that Git must be able to answer. */
  async read(args: readonly string[]): Promise<string> {
    return outputOf(args, await this.ask(args));
  }

  /** A change that must succeed. */
  async change(args: readonly string[]): Promise<void> {
    outputOf(args, await this.git(args));
  }

  /** Output of a lookup, or undefined when Git finds nothing. No answer in time is an error. */
  async find(args: readonly string[]): Promise<string | undefined> {
    const result = inTime(args, await this.ask(args));
    return result.code === 0 ? result.stdout.replace(/\r?\n$/, '') || undefined : undefined;
  }

  // -- Facts

  commit(revision: string): Promise<string | undefined> {
    return this.find(['rev-parse', '--verify', '--quiet', `${revision}^{commit}`]);
  }

  branch(): Promise<string | undefined> {
    return this.find(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  }

  async requireBranch(): Promise<string> {
    return (
      (await this.branch()) ??
      stop('blocked', 'NO_BRANCH', 'The checkout is on a detached commit. Switch to a branch.')
    );
  }

  /** Stands in for the parent of a first commit. */
  emptyTree(): Promise<string> {
    return this.read(['hash-object', '-t', 'tree', '--stdin']); // < Standard input is empty.
  }

  async isAncestor(ancestor: string, descendant: string): Promise<boolean> {
    const args = ['merge-base', '--is-ancestor', ancestor, descendant];
    return inTime(args, await this.ask(args)).code === 0;
  }

  /** How many commits each side has that the other lacks, or undefined when one is missing. */
  async distance(from: string, to: string): Promise<{ ahead: number; behind: number } | undefined> {
    const known = await Promise.all([this.commit(from), this.commit(to)]);
    if (known.includes(undefined)) return undefined;
    const counts = await this.read(['rev-list', '--left-right', '--count', `${from}...${to}`]);
    const [ahead, behind] = counts.split('\t').map(Number);
    return { ahead: ahead!, behind: behind! };
  }

  /** The remote this branch uses, else `origin`, else the only one. */
  async remote(branch?: string): Promise<string | undefined> {
    const names = (await this.read(['remote'])).split('\n').filter(Boolean);
    const configured = branch && (await this.find(['config', `branch.${branch}.remote`]));
    if (configured && names.includes(configured)) return configured;
    if (names.includes('origin')) return 'origin';
    return names.length === 1 ? names[0] : undefined;
  }

  /** The branch that work is merged into. */
  async target(remote: string | undefined): Promise<string> {
    if (remote) {
      const head = await this.find(['symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`]);
      if (head) return head.slice(`refs/remotes/${remote}/`.length);
    }
    for (const name of ['main', 'master']) {
      if (await this.commit(`refs/heads/${name}`)) return name;
      if (remote && (await this.commit(`refs/remotes/${remote}/${name}`))) return name;
    }
    const reason = (await this.commit('HEAD'))
      ? 'The target branch is unclear. Name it in `target`.'
      : 'There is no commit yet, so there is no target branch. Make the first commit.';
    return stop('blocked', 'NO_TARGET', reason);
  }

  /** Changed files as Git's two-letter state and path. */
  async changes(): Promise<{ state: string; path: string }[]> {
    const args = ['status', '--porcelain=v1', '-z', '--no-renames'];
    const listed = await this.read(args);
    return listed
      .split('\0')
      .filter(Boolean)
      .map((entry) => ({ state: entry.slice(0, 2), path: entry.slice(3) }));
  }

  async requireClean(): Promise<void> {
    const changed = (await this.changes()).filter(({ state }) => state !== '??');
    if (changed.length)
      stop(
        'blocked',
        'UNCOMMITTED_CHANGES',
        `${this.place.directory} has uncommitted files: ${some(changed.map(({ path }) => path))}. Commit or move them first.`,
      );
  }

  async requireIdle(): Promise<void> {
    for (const step of ['merge', 'cherry-pick', 'revert', 'rebase'])
      if (await this.commit(`${step.replace('-', '_').toUpperCase()}_HEAD`))
        stop(
          'blocked',
          'OPERATION_IN_PROGRESS',
          `Git is in the middle of a ${step} in ${this.place.directory}. Finish it with \`git ${step} --continue\`, or undo it with \`git ${step} --abort\`, which also discards the conflicts that were solved so far.`,
        );
  }

  /** Every checkout of the repository. The first one is the main checkout. */
  async worktrees(): Promise<{ directory: string; branch?: string; commit?: string }[]> {
    const listed = await this.read(['worktree', 'list', '--porcelain', '-z']);
    const entries = listed.split('\0\0').filter(Boolean);
    return entries.map((entry) => {
      const fields = entry.split('\0');
      const value = (name: string) =>
        fields.find((field) => field.startsWith(`${name} `))?.slice(name.length + 1);
      const commit = value('HEAD');
      return {
        directory: fields[0]!.slice('worktree '.length),
        branch: value('branch')?.slice('refs/heads/'.length),
        commit: /^0+$/.test(commit ?? '') ? undefined : commit, // < A branch without commits.
      };
    });
  }

  /** Another checkout of the same repository. */
  at(directory: string): Promise<Checkout> {
    return Checkout.open(this.run, { ...this.place, directory }, this.signal);
  }

  /** The checkout that has this branch checked out, if any. */
  async checkoutOf(branch: string): Promise<Checkout | undefined> {
    const found = (await this.worktrees()).find((worktree) => worktree.branch === branch);
    return found && this.at(found.directory);
  }

  /** Files that differ between two trees or commits. */
  async differences(from: string, to: string): Promise<string[]> {
    const args = ['diff-tree', '-r', '-z', '--name-only', '--no-renames', from, to];
    return (await this.read(args)).split('\0').filter(Boolean);
  }

  // -- Commits

  /**
   * Commit the given paths, or a prepared merge. Commit without a signature when the
   * caller asks for it or the signer is known to be broken. Nothing else falls back:
   * no hook failure, timeout, refusal or unknown signing error.
   */
  async record(
    message: string,
    beforeMutation: (mutation: string) => Promise<void>,
    { paths = [], unsigned = false }: { paths?: readonly string[]; unsigned?: boolean } = {},
  ): Promise<Committed> {
    const before = await this.commit('HEAD');
    const attempt = async (options: string[]) => {
      const result = await this.traced(
        [
          ...['commit', '--quiet', '--cleanup=whitespace', '--file=-', ...options],
          // > `--only` keeps out whatever another process stages in the meantime.
          ...(paths.length ? ['--only', '--', ...paths] : []),
        ],
        // > The message arrives on standard input, so a signer finds nothing else to read there.
        { input: message, timeoutSeconds: 60, env: { GIT_LITERAL_PATHSPECS: '1' } },
      );
      const after = await this.commit('HEAD');
      return { result, commit: after === before ? undefined : after }; // < HEAD decides, not the exit code.
    };
    const describe = async (commit: string, signingFailure?: string): Promise<Committed> => {
      const headers = (await this.read(['cat-file', 'commit', commit])).split('\n\n', 1)[0]!;
      return { commit, signed: /^gpgsig/m.test(headers), signingFailure };
    };

    const withoutSignature = async (signingFailure?: string): Promise<Committed> => {
      await beforeMutation('commit without a signature');
      const { commit, result } = await attempt(['--no-gpg-sign']);
      return commit ? describe(commit, signingFailure) : rejected(result);
    };

    if (unsigned) return withoutSignature();
    await beforeMutation('commit');
    const { commit, result } = await attempt([]);
    if (commit) return describe(commit);
    // > Without an answer here, the reason that Git gave for the refused commit still counts.
    const signing = this.find(['config', '--type=bool', 'commit.gpgsign']).catch(() => undefined);
    const signs = (await signing) === 'true';
    // > Git signs after its hooks ran, and reports a failed signature with one of these.
    const notSigned = /failed to write commit object|failed to sign the data/.test(result.stderr);
    if (result.timedOut || !signs || !notSigned) return rejected(result);
    if (!brokenSigner.test(result.stderr))
      return { code: 'SIGNING_FAILED', message: excerpt(result) };
    return withoutSignature(excerpt(result));
  }
}
