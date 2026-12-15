/**
 * What an agent should know about its repository before it starts: how far the branch is from
 * the remote, where else work is going on, the newest open pull requests, and the busy agents.
 */
import { stat } from 'node:fs/promises';
import { Checkout } from '../deliver/checkout.js';
import { GitHub } from '../deliver/github.js';
import { hostPath, type Place, type Run } from '../place/run.js';
import { within } from '../worktree/tools.js';
import { busyAgents, type SessionFolder, sessionFolders } from './agents.js';

/** Keeps the text short, because every session pays for it. */
const most = { worktrees: 8, pullRequests: 3, agents: 6, characters: 90 };

/**
 * The state as text, or undefined outside a Git checkout or when no part has anything to say.
 * A part that fails is left out.
 */
export async function repositoryState({
  run,
  place,
  signal,
  session,
  folders,
  now = new Date(),
}: {
  run: Run;
  place: Place;
  signal: AbortSignal;
  /** The ID of the session that asks, which is no other agent. */
  session?: string;
  /** Where Claude Code records its sessions. Found by itself when left out. */
  folders?: readonly SessionFolder[];
  now?: Date;
}): Promise<string | undefined> {
  const checkout = await Checkout.open(run, place, signal).catch(() => undefined);
  if (!checkout) return undefined;
  const parts = await Promise.all(
    [
      distances(checkout),
      worktreeLines(checkout, now),
      pullRequestLines(checkout, now),
      agentLines(checkout, now, session, folders),
    ].map((part) => part.catch(() => [])),
  );
  const lines = parts.flat();
  if (!lines.length) return undefined; // < A header alone would tell the session nothing.
  const time = `${two(now.getHours())}:${two(now.getMinutes())}`;
  return [
    `State of this repository at ${time}. Others may be working in it too, so check again before you rely on it.`,
    ...lines,
  ].join('\n');
}

// ===============================================================
// == Branch and remote

async function distances(checkout: Checkout): Promise<string[]> {
  const branch = await checkout.branch();
  const remote = await checkout.remote(branch);
  const [target, upstream, fetched] = await Promise.all([
    checkout.target(remote),
    branch && checkout.find(['rev-parse', '--abbrev-ref', '@{upstream}']),
    remote !== undefined && refresh(checkout, remote).catch(() => false),
  ]);

  const main = remote ? `${remote}/${target}` : target;
  const own = branch ?? 'The detached HEAD';
  const lines = await Promise.all([
    distance(checkout, own, 'HEAD', main),
    upstream && upstream !== main
      ? distance(checkout, own, 'HEAD', `refs/remotes/${upstream}`, upstream)
      : undefined,
    // > An agent on another branch may still read or compare with the local target branch.
    remote && branch !== target
      ? distance(checkout, target, `refs/heads/${target}`, main)
      : undefined,
  ]);
  const known = lines.filter((line) => line !== undefined);
  if (remote && !fetched && known.length)
    known.push(`${remote} could not be asked, so this is as of the last fetch.`);
  return known;
}

/**
 * Fetch without anyone being asked for an approval. The GitHub CLI's login needs none, and
 * the pull requests need it anyway. An SSH key may wait for a person at every session start.
 */
async function refresh(checkout: Checkout, remote: string): Promise<boolean> {
  const github = await GitHub.of(checkout, remote);
  if (!github) return false;
  const login = await github.login(checkout, remote);
  // > Another agent may be between its own `git fetch` and `git merge FETCH_HEAD`.
  const quietly = ['--quiet', '--no-tags', '--no-write-fetch-head', '--no-auto-maintenance'];
  const fetched = await checkout.git([...login, 'fetch', ...quietly, '--', remote], {
    timeoutSeconds: 6,
  });
  return fetched.code === 0;
}

async function distance(
  checkout: Checkout,
  name: string,
  from: string,
  to: string,
  toName = to,
): Promise<string | undefined> {
  const counts = name === toName ? undefined : await checkout.distance(from, to);
  if (!counts) return undefined;
  const { ahead, behind } = counts;
  if (!ahead && !behind) return `${name} is up to date with ${toName}.`;
  if (!ahead) return `${name} is ${count(behind, 'commit')} behind ${toName}.`;
  if (!behind) return `${name} is ${count(ahead, 'commit')} ahead of ${toName}.`;
  return `${name} is ${count(ahead, 'commit')} ahead of ${toName} and ${behind} behind it.`;
}

// ===============================================================
// == Worktrees

async function worktreeLines(checkout: Checkout, now: Date): Promise<string[]> {
  const listed = (await checkout.worktrees()).filter(({ commit }) => commit !== undefined);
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
        ? `, ${count(changed.files, 'uncommitted file')}` +
          (changed.newest ? `, last changed ${ago(changed.newest, now)}` : '')
        : '';
      const here = directory === checkout.place.directory ? ' (this session)' : '';
      return `- ${branch ?? 'detached HEAD'}${here}: last commit ${ago(committed, now)}${files}. ${directory}`;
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
  const [agents, worktrees] = await Promise.all([
    busyAgents(folders ?? (await sessionFolders(run, place, signal)), session),
    checkout.worktrees(),
  ]);
  if (!agents.length) return [];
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
const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? '' : 's'}`;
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
