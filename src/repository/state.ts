/**
 * What an agent should know about its repository before it starts: how far the branch is from
 * the remote, where else work is going on, the newest open pull requests, and the busy agents.
 */
import { stat } from 'node:fs/promises';
import { Checkout } from '../git/checkout.js';
import { GitHub } from '../git/github.js';
import { expectedFailure, Stop } from '../git/turns.js';
import { hostPath, type Place, type Run } from '../place/run.js';
import { within } from '../place/paths.js';
import { busyAgents, type SessionFolder, sessionFolders } from './agents.js';
import { plural } from '../tools/words.js';

/** Keeps the text short, because every session pays for it. */
const most = { worktrees: 8, pullRequests: 3, agents: 6, characters: 90 };

/** Why a part could not be read, in one line. A message of Git or GitHub can have several. */
function unreadable(name: string, reason: string | undefined): string {
  if (!reason) return `${name} could not be read.`;
  return `${name} could not be read: ${oneLine(reason).replace(/\.$/, '')}.`;
}

/**
 * The state as text, or undefined outside a Git checkout or when no part has anything to say.
 * A part that fails says so in one line.
 */
export async function repositoryState({
  run,
  place,
  signal,
  session,
  folders,
  here = 'this session',
  now = new Date(),
  onUnexpectedError = () => {},
  onNothing = () => {},
}: {
  run: Run;
  place: Place;
  signal: AbortSignal;
  /** The ID of the session that asks, which is no other agent. */
  session?: string;
  /** Where Claude Code records its sessions. Found by itself when left out. */
  folders?: readonly SessionFolder[];
  /** What the checkout at `place` is to the reader, who may have asked about another one. */
  here?: string;
  now?: Date;
  /** Receives what the state does not show, because it can contain credentials. */
  onUnexpectedError?: (error: unknown) => void;
  /** Receives why there is no text, for a reader who asked for it. */
  onNothing?: (reason: string) => void;
}): Promise<string | undefined> {
  /** The message of an expected failure. Any other error goes to the log. */
  const reasonFor = (error: unknown) => {
    const expected = expectedFailure(error);
    if (!expected && !signal.aborted) onUnexpectedError(error);
    return expected?.message;
  };
  const checkout = await Checkout.open(run, place, signal).catch((error: unknown) => {
    onNothing(reasonFor(error) ?? 'The log of the pantry has the reason.');
    return undefined;
  });
  if (!checkout) return undefined;
  /** A part that fails says so. One that has nothing to say returns `[]` and stays silent. */
  const named = (name: string, part: Promise<string[]>) =>
    part.catch((error: unknown) => [unreadable(name, reasonFor(error))]);
  const parts = await Promise.all([
    named('The distance from the remote', distances(checkout, reasonFor)),
    named('The worktrees', worktreeLines(checkout, now, here)),
    named('The open pull requests', pullRequestLines(checkout, now)),
    named('The busy sessions', agentLines(checkout, now, session, folders)),
  ]);
  const lines = parts.flat();
  // > A header alone would tell the session nothing.
  if (!lines.length) {
    const hasCommit = await checkout.commit('HEAD').catch(() => true);
    onNothing(hasCommit ? 'There is nothing to compare yet.' : 'There is no commit yet.');
    return undefined;
  }
  const time = `${two(now.getHours())}:${two(now.getMinutes())}`;
  return [
    `State of this repository at ${time}. Others may be working in it too, so ask again before you rely on it: repo_env_overview with \`parts: ["state"]\`.`,
    ...lines,
  ].join('\n');
}

// ===============================================================
// == Branch and remote

async function distances(
  checkout: Checkout,
  reasonFor: (error: unknown) => string | undefined,
): Promise<string[]> {
  const branch = await checkout.branch();
  const remote = await checkout.remote(branch);
  const [target, upstream] = await Promise.all([
    checkout.target(remote).catch((error: unknown) => {
      if (error instanceof Stop && error.result.code === 'NO_TARGET') return undefined;
      throw error;
    }),
    branch && checkout.find(['rev-parse', '--abbrev-ref', '@{upstream}']),
  ]);
  if (!target) {
    // > Without a remote or a commit, such as in a new repository, there is nothing to compare.
    if (!remote || !(await checkout.commit('HEAD'))) return [];
    return [
      `${remote} names no default branch, and there is no main or master, so no distance is shown.`,
    ];
  }
  const compared = [`${remote}/${target}`, upstream].flatMap((name) =>
    name?.startsWith(`${remote}/`) ? [name.slice(`${remote}/`.length)] : [],
  );
  const outdated =
    remote === undefined
      ? []
      : await refresh(checkout, remote, [...new Set(compared)]).catch((error: unknown) => {
          reasonFor(error);
          return undefined;
        });
  const isOutdated = (name: string) =>
    Array.isArray(outdated) && outdated.some((each) => name === `${remote}/${each}`);

  const main = remote ? `${remote}/${target}` : target;
  const own = branch ?? 'The detached HEAD';
  const lines = await Promise.all([
    distance(checkout, own, 'HEAD', main, main, isOutdated(main)),
    upstream && upstream !== main
      ? distance(checkout, own, 'HEAD', `refs/remotes/${upstream}`, upstream, isOutdated(upstream))
      : undefined,
    // > An agent on another branch may still read or compare with the local target branch.
    remote && branch !== target
      ? distance(checkout, target, `refs/heads/${target}`, main, main, isOutdated(main))
      : undefined,
  ]);
  const known = lines.filter((line) => line !== undefined);
  if (known.length && outdated === 'elsewhere')
    known.push(
      `${remote} is not on GitHub, so it was not asked, and this is as of the last fetch. Run \`git fetch\` before you rely on it.`,
    );
  if (known.length && !outdated)
    known.push(
      `${remote} could not be asked, so this is as of the last fetch. Run \`git fetch\` before you rely on it.`,
    );
  if (known.length && Array.isArray(outdated) && outdated.length)
    known.push(
      `The newest commits of ${outdated.map((name) => `${remote}/${name}`).join(' and ')} could not be fetched. Run \`git fetch\` before you rely on this checkout.`,
    );
  return known;
}

/**
 * Brings these branches of the remote up to date, and returns those that still are not.
 * Undefined means that the remote could not be asked, and `elsewhere` that it is not on GitHub
 * and was not asked.
 *
 * Nobody is asked for an approval: the GitHub CLI's login needs none, and the pull requests
 * need it anyway. An SSH key may wait for a person at every session start.
 */
async function refresh(
  checkout: Checkout,
  remote: string,
  branches: readonly string[],
): Promise<string[] | 'elsewhere' | undefined> {
  const github = await GitHub.of(checkout, remote);
  if (!github) return 'elsewhere';
  const login = await github.login(checkout, remote);
  const refs = branches.map((branch) => `refs/heads/${branch}`);
  const listed = await checkout.git([...login, 'ls-remote', '--refs', '--', remote, ...refs], {
    timeoutSeconds: 4,
  });
  if (listed.code !== 0) return undefined;
  const there = new Map(
    listed.stdout.split('\n').map((line) => line.split('\t').reverse() as [string, string]),
  );
  const outdated = async () => {
    const known = await Promise.all(
      branches.map((branch) => checkout.commit(`refs/remotes/${remote}/${branch}`)),
    );
    return branches.filter((branch, index) => {
      const newest = there.get(`refs/heads/${branch}`);
      return newest !== undefined && newest !== known[index];
    });
  };
  const behind = await outdated();
  if (!behind.length) return [];
  // > Only these branches, because a fetch of everything can take too long in a large repository.
  // > Another agent may be between its own `git fetch` and `git merge FETCH_HEAD`.
  const quietly = [
    ...['--quiet', '--no-tags', '--no-write-fetch-head', '--no-auto-maintenance'],
    '--no-recurse-submodules', // < Git would also fetch every branch of a changed submodule.
  ];
  const wanted = behind.map((branch) => `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`);
  await checkout.git([...login, 'fetch', ...quietly, '--', remote, ...wanted], {
    timeoutSeconds: 5,
  });
  return outdated(); // < Another session may have fetched them in the meantime.
}

/** With `newer`, the remote has commits that this repository does not know yet. */
async function distance(
  checkout: Checkout,
  name: string,
  from: string,
  to: string,
  toName = to,
  newer = false,
): Promise<string | undefined> {
  const counts = name === toName ? undefined : await checkout.distance(from, to);
  if (!counts) return undefined;
  const { ahead, behind } = counts;
  const least = newer ? 'at least ' : '';
  if (!ahead && !behind) return `${name} is ${newer ? 'behind' : 'up to date with'} ${toName}.`;
  if (!ahead) return `${name} is ${least}${plural(behind, 'commit')} behind ${toName}.`;
  if (!behind)
    return `${name} is ${plural(ahead, 'commit')} ahead of ${toName}${newer ? ' and behind it' : ''}.`;
  return `${name} is ${plural(ahead, 'commit')} ahead of ${toName} and ${least}${behind.toLocaleString('en-US')} behind it.`;
}

// ===============================================================
// == Worktrees

async function worktreeLines(checkout: Checkout, now: Date, here: string): Promise<string[]> {
  const listed = (await checkout.worktrees()).filter(({ commit }) => commit !== undefined);
  // > Without a commit, such as in a new repository, `git log` would read HEAD and fail.
  if (!listed.length) return [];
  const commits = [...new Set(listed.map(({ commit }) => commit!))];
  const log = await checkout.read(['log', '--no-walk=unsorted', '--format=%H %ct', ...commits]);
  const dates = new Map(
    log.split('\n').map((line) => {
      const [commit, seconds] = line.split(' ');
      return [commit, new Date(Number(seconds) * 1000)] as const;
    }),
  );
  const found = await Promise.all(
    listed.map(async ({ directory, branch, commit }) => {
      const changed = await uncommitted(checkout, directory).catch(() => undefined);
      const committed = dates.get(commit!) ?? new Date(0);
      const active = Math.max(committed.getTime(), changed?.newest?.getTime() ?? 0);
      return { directory, branch, committed, changed, active };
    }),
  );
  const worktrees = found.sort((a, b) => b.active - a.active);
  return [
    'Worktrees, the most recently changed first:',
    ...worktrees.slice(0, most.worktrees).map(({ directory, branch, committed, changed }) => {
      const files = changed?.files
        ? `, ${plural(changed.files, 'uncommitted file')}` +
          (changed.newest ? `, last changed ${ago(changed.newest, now)}` : '')
        : '';
      const own = directory === checkout.place.directory ? ` (${here})` : '';
      return `- ${branch ?? 'detached HEAD'}${own}: last commit ${ago(committed, now)}${files}. ${directory}`;
    }),
    ...rest(worktrees.length - most.worktrees, 'git worktree list'),
  ];
}

/** How many files are not committed, and when one of them last changed. */
async function uncommitted(checkout: Checkout, directory: string) {
  const { place } = checkout;
  const files = await (await checkout.at(directory)).changes();
  const times = await Promise.all(
    files.slice(0, 200).map(async ({ path }) => {
      const found = await stat(hostPath({ ...place, directory }, path)).catch(() => undefined);
      return found?.mtimeMs ?? 0; // < A deleted file has no date.
    }),
  );
  const newest = Math.max(0, ...times);
  return { files: files.length, newest: newest ? new Date(newest) : undefined };
}

// ===============================================================
// == Pull requests and agents

async function pullRequestLines(checkout: Checkout, now: Date): Promise<string[]> {
  const remote = await checkout.remote(await checkout.branch());
  const github = remote && (await GitHub.of(checkout, remote));
  if (!github) return [];
  const open = await github.newestOpen(most.pullRequests);
  if (!open.length) return ['Open pull requests: none.'];
  return [
    `Open pull requests, the ${most.pullRequests} most recently updated:`,
    ...open.map(({ number, title, draft, head, updated_at, author_association }) => {
      // !! Anyone can open a pull request in a public repository, and its words would enter
      // !! every session unasked.
      const known = ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(author_association);
      const about = known
        ? `${oneLine(head.ref)}, "${oneLine(title)}"`
        : 'from outside the repository, title not shown';
      return `- #${number}${draft ? ' (draft)' : ''}: ${about}, updated ${ago(new Date(updated_at), now)}`;
    }),
  ];
}

async function agentLines(
  checkout: Checkout,
  now: Date,
  session: string | undefined,
  folders: readonly SessionFolder[] | undefined,
): Promise<string[]> {
  const { run, place, signal } = checkout;
  const agents = await busyAgents(folders ?? (await sessionFolders(run, place, signal)), session);
  if (!agents.length) return [];
  // > A broken list is for the worktrees to report. The sessions then come in their own order.
  const worktrees = await checkout.worktrees().catch(() => []);
  const isHere = (directory: string) =>
    worktrees.some((worktree) => within(place, directory, worktree.directory));
  // > Sessions elsewhere are listed too, because the folder does not tell where a session works.
  const sorted = [
    ...agents.filter(({ directory }) => isHere(directory)),
    ...agents.filter(({ directory }) => !isHere(directory)),
  ];
  return [
    'Other Claude Code sessions that are busy now. Each may work outside the folder it was started in:',
    ...sorted
      .slice(0, most.agents)
      .map(
        ({ name, directory, since }) =>
          `- "${oneLine(name)}", busy for ${duration(since, now)}, started in ${directory}`,
      ),
    ...rest(agents.length - most.agents),
  ];
}

// ===============================================================
// == Words

const two = (value: number) => String(value).padStart(2, '0');
const rest = (amount: number, command?: string) =>
  amount > 0 ? [`- ${amount} more${command ? `, see \`${command}\`` : ''}`] : [];

/** Text from elsewhere, as part of one line. */
function oneLine(text: string): string {
  const line = text.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  return line.length > most.characters ? `${line.slice(0, most.characters - 1)}…` : line;
}

function duration(since: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - since.getTime()) / 60_000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / (24 * 60))} days`;
}

const ago = (then: Date, now: Date) => `${duration(then, now)} ago`;
