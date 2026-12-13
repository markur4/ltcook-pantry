/** One Git checkout, and the local facts and commits Deliver needs from it. */
import { excerpt, type Place, type Run, type RunResult } from '../place/run.js';
import type { DeliverResult } from './seam.js';

/** Ends an action with a result the agent should see. */
export class Stop extends Error {
  constructor(readonly result: DeliverResult) {
    super(result.code);
  }
}

export function stop(status: DeliverResult['status'], code: string, message: string): never {
  throw new Stop({ status, code, message });
}

/** `signingFailure` says why a commit has no signature although Git should sign. */
export type Committed =
  { commit: string; signed: boolean; signingFailure?: string } | { code: string; message: string };

/** Messages of signers that are missing, stopped or locked, rather than refused by a person. */
const brokenSigner =
  /no secret key|signing agent.*(?:not running|unavailable)|could(?: not|n't) (?:open a connection|connect)|connection refused|cannot (?:run|exec)|no such file or directory|no pinentry/i;

interface GitOptions {
  input?: string;
  timeoutSeconds?: number;
  env?: Record<string, string>;
}

export class Checkout {
  private constructor(
    readonly run: Run,
    readonly place: Place,
    readonly signal: AbortSignal,
  ) {}

  static async open(run: Run, place: Place, signal: AbortSignal): Promise<Checkout> {
    const found = await run(place, 'git', ['rev-parse', '--show-toplevel'], {
      signal,
      timeoutSeconds: 30,
    });
    if (found.code === 127)
      stop(
        'blocked',
        'GIT_UNAVAILABLE',
        `Git was not found on the PATH the pantry uses, or there is no directory at ${place.directory}. ${found.searched ?? ''}`.trim(),
      );
    const directory = found.stdout.replace(/\r?\n$/, '');
    if (found.code !== 0 || !directory)
      stop('blocked', 'NOT_A_CHECKOUT', `No Git checkout was found at ${place.directory}.`);
    return new Checkout(run, { ...place, directory }, signal);
  }

  /** The same checkout for tidying up, which must finish even after the call was cancelled. */
  detached(): Checkout {
    return new Checkout(this.run, this.place, AbortSignal.timeout(60_000));
  }

  // -- Git access

  git(args: readonly string[], options: GitOptions = {}): Promise<RunResult> {
    const { timeoutSeconds = 30, ...rest } = options;
    return this.run(this.place, 'git', args, { signal: this.signal, timeoutSeconds, ...rest });
  }

  /** Output of a command that must succeed. */
  async read(args: readonly string[]): Promise<string> {
    const result = await this.git(args);
    if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${excerpt(result)}`);
    return result.stdout.replace(/\r?\n$/, '');
  }

  /** Output of a lookup, or undefined when Git finds nothing. */
  async find(args: readonly string[]): Promise<string | undefined> {
    const result = await this.git(args);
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
    return (await this.git(['merge-base', '--is-ancestor', ancestor, descendant])).code === 0;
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
    return stop('blocked', 'NO_TARGET', 'The target branch is unclear. Name it in `target`.');
  }

  /** Changed files as Git's two-letter state and path. */
  async changes(): Promise<{ state: string; path: string }[]> {
    const args = ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--no-renames'];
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
        `${this.place.directory} has ${changed.length} uncommitted changes.`,
      );
  }

  async requireIdle(): Promise<void> {
    for (const name of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD'])
      if (await this.commit(name))
        stop('blocked', 'OPERATION_IN_PROGRESS', `Git is in the middle of another step (${name}).`);
  }

  /** The checkout that has this branch checked out, if any. */
  async checkoutOf(branch: string): Promise<Checkout | undefined> {
    const listed = await this.read(['worktree', 'list', '--porcelain', '-z']);
    for (const entry of listed.split('\0\0')) {
      const fields = entry.split('\0');
      if (!fields.includes(`branch refs/heads/${branch}`)) continue;
      const directory = fields[0]!.slice('worktree '.length);
      return Checkout.open(this.run, { ...this.place, directory }, this.signal);
    }
    return undefined;
  }

  /** Files that differ between two trees or commits. */
  async differences(from: string, to: string): Promise<string[]> {
    const args = ['diff-tree', '-r', '-z', '--name-only', '--no-renames', from, to];
    return (await this.read(args)).split('\0').filter(Boolean);
  }

  // -- Commits

  /**
   * Commit the given paths, or a prepared merge. When the signer is known to be
   * broken, commit without a signature. Nothing else falls back: no hook failure,
   * timeout, refusal or unknown signing error.
   */
  async record(
    message: string,
    beforeMutation: (mutation: string) => Promise<void>,
    paths: readonly string[] = [],
  ): Promise<Committed> {
    const before = await this.commit('HEAD');
    const attempt = async (options: string[]) => {
      const result = await this.git(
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

    await beforeMutation('commit');
    const first = await attempt([]);
    if (first.commit) return describe(first.commit);
    if (first.result.timedOut)
      return {
        code: 'COMMIT_TIMED_OUT',
        message: 'The commit did not finish within 60 seconds. A signer or a hook may be waiting.',
      };
    const signs = (await this.find(['config', '--type=bool', 'commit.gpgsign'])) === 'true';
    // > Git signs after its hooks ran, and reports a failed signature with one of these.
    const unsigned = /failed to write commit object|failed to sign the data/.test(
      first.result.stderr,
    );
    if (!signs || !unsigned) return { code: 'COMMIT_REJECTED', message: excerpt(first.result) };
    if (!brokenSigner.test(first.result.stderr))
      return { code: 'SIGNING_FAILED', message: excerpt(first.result) };

    await beforeMutation('commit without a signature');
    const second = await attempt(['--no-gpg-sign']);
    if (second.commit) return describe(second.commit, excerpt(first.result));
    return { code: 'COMMIT_REJECTED', message: excerpt(second.result) };
  }
}
