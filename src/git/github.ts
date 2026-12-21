/** The GitHub calls Deliver needs, made through the GitHub CLI and its login. */
import { setTimeout } from 'node:timers/promises';
import * as z from 'zod';
import { type Checkout } from './checkout.js';
import { stop } from './turns.js';
import { DeliverFailure } from '../tools/outcome.js';
import { excerpt, type Place, type Run, type RunResult } from '../place/run.js';

const SECONDS = 60;

const pullRequest = z.object({
  number: z.number(),
  title: z.string(),
  html_url: z.string(),
  state: z.enum(['open', 'closed']),
  draft: z.boolean(),
  merged_at: z.string().nullable(),
  merge_commit_sha: z.string().nullable(),
  body: z.string().nullish(),
  /** Missing in a list. Null until GitHub has worked it out, which a request for it starts. */
  mergeable: z.boolean().nullish(),
  head: z.object({ sha: z.string(), ref: z.string() }),
  base: z.object({ ref: z.string() }),
});
export type PullRequest = z.infer<typeof pullRequest>;

const openPullRequest = pullRequest.pick({ number: true, title: true, draft: true }).extend({
  head: z.object({ ref: z.string() }),
  updated_at: z.string(),
  author_association: z.string(),
});

const checkRuns = z.object({
  total_count: z.number(),
  check_runs: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
    }),
  ),
});

/** Where and how the GitHub CLI runs. A `Checkout` is one. */
export interface GitHubCaller {
  run: Run;
  place: Place;
  signal: AbortSignal;
}

/** Run the GitHub CLI. Stops with a clear message when it is missing or not logged in. */
export async function gh(
  { run, place, signal }: GitHubCaller,
  args: readonly string[],
  input?: string,
): Promise<RunResult> {
  const result = await run(place, 'gh', args, { signal, timeoutSeconds: SECONDS, input });
  if (result.code === 127)
    stop(
      'blocked',
      'GH_UNAVAILABLE',
      `The GitHub CLI (gh) was not found on the PATH the pantry uses. ${result.searched ?? ''}`.trim(),
    );
  if (result.code === 4 || /gh auth login/.test(result.stderr))
    stop('blocked', 'GH_LOGIN_REQUIRED', 'The GitHub CLI needs the user to run `gh auth login`.');
  return result;
}

/** Why GitHub did not do what was asked. A request that ran out of time printed nothing. */
export function gitHubReason(result: RunResult): string {
  if (result.timedOut) return `GitHub did not answer within ${SECONDS} seconds.`;
  return excerpt(result) || `The GitHub CLI ended with exit status ${result.code}.`;
}

/** What GitHub answered to a request that must succeed. */
export function answerOf<T>(schema: z.ZodType<T>, result: RunResult): T {
  if (result.timedOut) throw new DeliverFailure('GITHUB_NO_ANSWER', gitHubReason(result));
  if (result.code !== 0) throw new DeliverFailure('GITHUB_UNAVAILABLE', gitHubReason(result));
  let answer: unknown;
  try {
    answer = JSON.parse(result.stdout);
  } catch {
    throw new DeliverFailure(
      'GITHUB_ANSWER_UNKNOWN',
      'GitHub answered with something else than JSON.',
    );
  }
  const read = schema.safeParse(answer);
  if (read.success) return read.data;
  throw new DeliverFailure(
    'GITHUB_ANSWER_UNKNOWN',
    `GitHub answered in a form that the pantry does not know:\n${excerpt({ stdout: z.prettifyError(read.error), stderr: '' })}`,
  );
}

export class GitHub {
  /** A repository by its name, such as `owner/name`. It needs no checkout. */
  constructor(
    readonly caller: GitHubCaller,
    readonly repository: string,
  ) {}

  /** The remote's GitHub repository, or undefined when it is hosted elsewhere. */
  static async of(checkout: Checkout, remote: string): Promise<GitHub | undefined> {
    for (const lookup of [
      ['config', `remote.${remote}.url`],
      ['remote', 'get-url', remote], // < Resolves `insteadOf` shortcuts.
    ]) {
      const url = await checkout.find(lookup);
      const name =
        /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?(?:ssh\.|www\.)?github\.com(?::\d+)?[:/]+([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
          url ?? '',
        )?.[1];
      if (name) return new GitHub(checkout, name);
    }
    return undefined;
  }

  private gh(args: readonly string[], input?: string): Promise<RunResult> {
    return gh(this.caller, args, input);
  }

  /** Stop with a clear message when the GitHub CLI is missing or not logged in. */
  async requireLogin(): Promise<void> {
    await this.gh(['api', '--hostname', 'github.com', 'rate_limit']); // < Counts against no limit.
  }

  /**
   * Git options that reach this repository over HTTPS with the GitHub CLI's login, in place
   * of the remote's own address and key. They hold for one command and change no setting.
   */
  async login(checkout: Checkout, remote: string): Promise<string[]> {
    const https = `https://github.com/${this.repository}.git`;
    // > The complete address is the longest possible match, so it wins over the user's shortcuts.
    const address = await checkout.read(['config', `remote.${remote}.url`]);
    return [
      `url.${https}.insteadOf=${address}`,
      `url.${https}.pushInsteadOf=${address}`,
      'credential.helper=', // < An empty value drops the helpers named before it.
      'credential.https://github.com.helper=!gh auth git-credential',
    ].flatMap((setting) => ['-c', setting]);
  }

  private request(endpoint: string, method = 'GET', body?: object): Promise<RunResult> {
    const url = `repos/${this.repository}/${endpoint}`;
    const args = ['api', '--hostname', 'github.com', url, '--method', method];
    return body ? this.gh([...args, '--input', '-'], JSON.stringify(body)) : this.gh(args);
  }

  private async get<T>(schema: z.ZodType<T>, endpoint: string): Promise<T> {
    return answerOf(schema, await this.request(endpoint));
  }

  /** The open pull request of a branch, else its newest closed one. */
  async pullRequest(branch: string): Promise<PullRequest | undefined> {
    const head = encodeURIComponent(`${this.repository.split('/')[0]}:${branch}`);
    const listed = await this.get(
      z.array(pullRequest),
      `pulls?head=${head}&state=all&per_page=100`,
    );
    const found = listed.filter((pr) => pr.head.ref === branch);
    return found.find(({ state }) => state === 'open') ?? found[0];
  }

  /** The open pull requests that changed last, drafts included. */
  async newestOpen(limit: number): Promise<z.infer<typeof openPullRequest>[]> {
    const newest = `state=open&sort=updated&direction=desc&per_page=${limit}`;
    return this.get(z.array(openPullRequest), `pulls?${newest}`);
  }

  async reload({ number }: Pick<PullRequest, 'number'>): Promise<PullRequest> {
    return this.get(pullRequest, `pulls/${number}`);
  }

  /** A pull request by its number. Stops when there is none or GitHub cannot be asked. */
  async numbered(number: number): Promise<PullRequest> {
    const found = await this.request(`pulls/${number}`);
    if (/HTTP 404/.test(found.stderr))
      stop(
        'blocked',
        'NO_PULL_REQUEST',
        `${this.repository} has no pull request ${number}, or this login cannot see it.`,
      );
    return answerOf(pullRequest, found);
  }

  /** Whether an open pull request merges without a conflict, or null when GitHub does not say. */
  async mergeable(pr: PullRequest): Promise<boolean | null> {
    if (typeof pr.mergeable === 'boolean') return pr.mergeable;
    // > Only a list leaves the answer out. `null` means that GitHub was asked and starts to work it out.
    for (const wait of pr.mergeable === null ? [1500] : [0, 1500]) {
      await setTimeout(wait, undefined, { signal: this.caller.signal });
      // > A failed request must not hide the checks and the comments. A cancelled one still stops.
      const current = await this.reload(pr).catch(() => {
        this.caller.signal.throwIfAborted();
        return undefined;
      });
      const mergeable = current?.mergeable;
      if (typeof mergeable === 'boolean') return mergeable;
    }
    return null;
  }

  async checks(commit: string) {
    const read = (page: number) =>
      this.get(checkRuns, `commits/${commit}/check-runs?per_page=100&page=${page}`);
    const first = await read(1);
    const others = Array.from(
      { length: Math.ceil(first.total_count / 100) - 1 },
      (_, at) => at + 2,
    );
    const pages = [first, ...(await Promise.all(others.map(read)))];
    // > A run that starts in between moves the others, so one of them can be on two pages. What no
    // > page showed counts as pending.
    const total = Math.max(...pages.map(({ total_count }) => total_count));
    const runs = new Map(pages.flatMap(({ check_runs }) => check_runs).map((run) => [run.id, run]));
    const finished = [...runs.values()].filter(({ status }) => status === 'completed');
    const failed = finished.filter(
      ({ conclusion }) => !['success', 'neutral', 'skipped'].includes(conclusion ?? ''),
    );
    return {
      total,
      pending: total - finished.length,
      failed: failed.map(({ name }) => name),
    };
  }

  create(body: { head: string; base: string; title: string; body: string; draft: boolean }) {
    return this.request('pulls', 'POST', body);
  }

  update({ number }: PullRequest, changes: { title?: string; body?: string }) {
    return this.request(`pulls/${number}`, 'PATCH', changes);
  }

  /** Write a comment on a pull request, or replace the one with this `id`. */
  comment(number: number, body: string, id?: string) {
    return id === undefined
      ? this.request(`issues/${number}/comments`, 'POST', { body })
      : this.request(`issues/comments/${id}`, 'PATCH', { body });
  }

  /** The address of what a successful request wrote. */
  static addressOf(result: RunResult): string {
    return answerOf(z.object({ html_url: z.string() }), result).html_url;
  }

  ready({ number }: PullRequest) {
    return this.gh(['pr', 'ready', String(number), '--repo', `github.com/${this.repository}`]);
  }

  /** GitHub refuses when the pull request no longer ends at `sha`. */
  merge({ number }: PullRequest, sha: string, message?: string) {
    const [title, ...rest] = message?.trim().split('\n') ?? [];
    return this.request(`pulls/${number}/merge`, 'PUT', {
      sha,
      merge_method: 'merge',
      ...(title && { commit_title: title, commit_message: rest.join('\n').trim() }),
    });
  }
}
