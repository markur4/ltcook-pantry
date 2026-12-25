/** The rules for making a commit and signing it, and when a commit may go without a signature. */
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { excerpt, hostPath, isRunning, type RunResult } from '../place/run.js';
import type { Checkout, GitOptions } from './checkout.js';
import { gitReason } from './reason.js';

/** `signingFailure` says why a commit has no signature although Git should sign. */
export type Committed =
  { commit: string; signed: boolean; signingFailure?: string } | { code: string; message: string };

/** Messages of signers that are missing, stopped or locked, rather than refused by a person. */
const brokenSigner =
  /no secret key|signing agent.*(?:not running|unavailable)|could(?: not|n't) (?:open a connection|connect)|connection refused|cannot (?:run|exec)|no such file or directory|no pinentry/i;

/** A program that Git started, as its trace describes it. */
interface Child {
  child_id: number;
  hook_name?: string;
  argv: string[];
}

/** The process ID of Git itself, and the program that it was still waiting for when its trace ended. */
function readTrace(trace: string): { pid: number; waitedFor?: Child } {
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
  // > Git names its trace `<time>-H<computer>-P<process ID as a hexadecimal number>`.
  const pid = Number.parseInt(/-P([0-9a-f]+)$/.exec(own ?? '')?.[1] ?? '', 16);
  return { pid, waitedFor: [...running.values()].at(-1) };
}

/**
 * Remove the lock files of a `git commit` that was ended before it could do so itself. That is how Windows
 * ends a program. Elsewhere Git gets a signal, also inside WSL, and removes them.
 *
 * A commit of named paths first writes `index.lock`, and then `next-index-<process ID>.lock` while it holds
 * the other one. So an `index.lock` that is not newer belongs to the ended commit.
 * !! A newer one belongs to another Git, which took it after this commit had let go. It stays.
 */
async function removeLocks(checkout: Checkout, pid: number): Promise<void> {
  if (checkout.place.distro || isRunning(pid)) return;
  const directory = await checkout.read(['rev-parse', '--absolute-git-dir']);
  const [index, nextIndex] = ['index.lock', `next-index-${pid}.lock`].map((name) =>
    hostPath({ directory }, name),
  ) as [string, string];
  const written = async (file: string) => (await stat(file).catch(() => undefined))?.mtimeMs;
  const proof = await written(nextIndex);
  if (proof === undefined) return;
  // > The proof goes last, so that nothing is left without it.
  if (((await written(index)) ?? Infinity) <= proof) await rm(index, { force: true });
  await rm(nextIndex, { force: true });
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

/**
 * Like `git`. When Git was ended, it removes the lock files that are provably left by it. After a timeout
 * it also names the program that Git was still waiting for.
 */
async function traced(
  checkout: Checkout,
  args: readonly string[],
  options: GitOptions,
): Promise<RunResult & { waitedFor?: Child }> {
  const temporary = { ...checkout.place, directory: checkout.place.distro ? '/tmp' : tmpdir() };
  // > A program that outlives Git cannot write to the trace again once its folder is gone.
  const folder = await mkdtemp(hostPath(temporary, 'pantry-')).catch(() => undefined);
  if (!folder) return checkout.git(args, options);
  const afterEnding = async () => {
    const { pid, waitedFor } = readTrace(await readFile(path.join(folder, 'trace'), 'utf8'));
    await removeLocks(checkout.detached(), pid).catch(() => {}); // < Git names a lock that is left.
    return waitedFor;
  };
  try {
    const trace = `${temporary.directory}/${path.basename(folder)}/trace`;
    const env = { ...options.env, GIT_TRACE2_EVENT: trace };
    const result = await checkout.git(args, { ...options, env });
    if (!result.timedOut) return result;
    return { ...result, waitedFor: await afterEnding().catch(() => undefined) }; // < The result stands without it.
  } catch (error) {
    await afterEnding().catch(() => {}); // < A cancelled call ends Git in the same way.
    throw error;
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Commit the given paths, or a prepared merge. Commit without a signature when the
 * caller asks for it or the signer is known to be broken. Nothing else falls back:
 * no hook failure, timeout, refusal or unknown signing error.
 */
export async function recordCommit(
  checkout: Checkout,
  message: string,
  beforeMutation: (mutation: string) => Promise<void>,
  { paths = [], unsigned = false }: { paths?: readonly string[]; unsigned?: boolean } = {},
): Promise<Committed> {
  const before = await checkout.commit('HEAD');
  const attempt = async (options: string[]) => {
    const result = await traced(
      checkout,
      [
        ...['commit', '--quiet', '--cleanup=whitespace', '--file=-', ...options],
        // > `--only` keeps out whatever another process stages in the meantime.
        ...(paths.length ? ['--only', '--', ...paths] : []),
      ],
      // > The message arrives on standard input, so a signer finds nothing else to read there.
      { input: message, timeoutSeconds: 60, env: { GIT_LITERAL_PATHSPECS: '1' } },
    );
    const after = await checkout.commit('HEAD');
    return { result, commit: after === before ? undefined : after }; // < HEAD decides, not the exit code.
  };
  const describe = async (commit: string, signingFailure?: string): Promise<Committed> => {
    const headers = (await checkout.read(['cat-file', 'commit', commit])).split('\n\n', 1)[0]!;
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
  const signing = checkout.find(['config', '--type=bool', 'commit.gpgsign']).catch(() => undefined);
  const signs = (await signing) === 'true';
  // > Git signs after its hooks ran, and reports a failed signature with one of these.
  const notSigned = /failed to write commit object|failed to sign the data/.test(result.stderr);
  if (result.timedOut || !signs || !notSigned) return rejected(result);
  if (!brokenSigner.test(result.stderr))
    return { code: 'SIGNING_FAILED', message: excerpt(result) };
  return withoutSignature(excerpt(result));
}
