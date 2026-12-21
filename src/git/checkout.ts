/** One Git checkout, with its local facts, and commits in it. */
import { inItsTime, type Place, type Run, type RunResult } from '../place/run.js';
import { missingFolder } from '../place/paths.js';
import { DeliverFailure } from '../tools/outcome.js';
import { type Committed, recordCommit } from './commit.js';
import { gitReason } from './reason.js';
import { readGit } from './read.js';
import { stop } from './turns.js';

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

export interface GitOptions {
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

  /** Changed files as Git's two-letter state and path. New files belong to them, as `??`. */
  async changes(): Promise<{ state: string; path: string }[]> {
    const args = ['status', '--porcelain=v1', '-z', '--no-renames'];
    const listed = await this.read(args);
    return listed
      .split('\0')
      .filter(Boolean)
      .map((entry) => ({ state: entry.slice(0, 2), path: entry.slice(3) }));
  }

  /**
   * Stop while a tracked file has changes, because a merge could mix with them. New files do not count
   * here: Git itself refuses a merge that would overwrite one.
   */
  async requireTrackedUnchanged(): Promise<void> {
    const changed = (await this.changes()).filter(({ state }) => state !== '??');
    if (changed.length)
      stop(
        'blocked',
        'UNCOMMITTED_CHANGES',
        `${this.place.directory} has uncommitted files: ${some(changed.map(({ path }) => path))}. Commit or move them first.`,
      );
  }

  /**
   * Delete a local branch, also one that Git counts as not merged. The caller makes sure first that its
   * commits are somewhere else and that it has not moved.
   */
  deleteBranch(branch: string): Promise<RunResult> {
    return this.git(['branch', '--delete', '--force', '--', branch]);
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

  /** Commit the given paths, or a prepared merge. `recordCommit` says when it goes without a signature. */
  record(
    message: string,
    beforeMutation: (mutation: string) => Promise<void>,
    options: { paths?: readonly string[]; unsigned?: boolean } = {},
  ): Promise<Committed> {
    return recordCommit(this, message, beforeMutation, options);
  }
}
