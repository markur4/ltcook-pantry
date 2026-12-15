/**
 * Finds a SearXNG instance, starts the pantry's own container when none answers, and asks it
 * for sources. Every problem comes back as a sentence for the agent.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { excerpt, locate, type Place, type Run } from '../place/run.js';

/** The image that LTCook pins, so that both run the same SearXNG. */
export const IMAGE =
  'docker.io/searxng/searxng@sha256:0b104e2e1117b0ca83a36f3ac6ecda7d9ee948ccea6ead74750a03e1b856229a';
export const CONTAINER = 'pantry-searxng';
/** Not LTCook's 8888, so that both can run. */
export const PORT = 8890;
/** The variable that names a SearXNG instance. The pantry then starts nothing. */
export const ADDRESS_VARIABLE = 'PANTRY_SEARXNG_URL';

/**
 * SearXNG answers in JSON only when its settings allow it. The settings are one line of YAML,
 * because they travel as an environment variable, also through wsl.exe.
 */
const settings =
  '{use_default_settings: true, server: {limiter: false, image_proxy: false}, ' +
  'search: {formats: [html, json]}}';
const instead = `or set ${ADDRESS_VARIABLE} to a SearXNG instance whose settings allow JSON output.`;

/** Whether web tools could work here: an address is set, or a container engine is installed. */
export function webAvailable(
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  // > A desktop app may start the server with a short PATH, so the usual places count too.
  usual = ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'],
): boolean {
  if (environment[ADDRESS_VARIABLE]?.trim()) return true;
  // > On Windows the container runs in WSL. Asking WSL for podman here would start its machine.
  if (platform === 'win32')
    return existsSync(path.join(environment.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe'));
  const folders = [...(environment.PATH ?? '').split(path.delimiter), ...usual];
  return folders.some(
    (folder) => folder && ['podman', 'docker'].some((name) => existsSync(path.join(folder, name))),
  );
}

export type Address = { url: string } | { problem: string };

export interface Searxng {
  /** The address to search. Without a set one, the first call starts the container. */
  address(workspace: string, signal: AbortSignal): Promise<Address>;
}

export interface SearxngOptions {
  run: Run;
  environment?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** How long a started container may take to answer. */
  waitSeconds?: number;
  /** Where the container answers. Tests name a stand-in. */
  local?: string;
}

/** The longest that one start may take from its first call: a download, a start and a wait. */
const startLimit = 20 * 60_000;

export function createSearxng({
  run,
  environment = process.env,
  platform = process.platform,
  waitSeconds = 60,
  local = `http://127.0.0.1:${PORT}`,
}: SearxngOptions): Searxng {
  const configured = environment[ADDRESS_VARIABLE]?.trim().replace(/\/+$/, '');
  // > Calls that arrive while the container starts wait for the same start.
  let starting: Promise<Address> | undefined;

  async function start(workspace: string, signal: AbortSignal): Promise<Address> {
    const place = await engineHome(workspace, signal);
    if ('problem' in place) return place;
    const where = place.distro ? ` in WSL (${place.distro})` : '';
    for (const engine of ['podman', 'docker']) {
      const resumed = await run(place, engine, ['start', CONTAINER], {
        signal,
        timeoutSeconds: 60,
      });
      if (resumed.code === 127) continue;
      if (resumed.code !== 0) {
        // > The image creates no settings file when one exists, so the shell writes ours first.
        const created = await run(
          place,
          engine,
          [
            ...['run', '--detach', '--name', CONTAINER, '--restart', 'unless-stopped'],
            ...['--publish', `127.0.0.1:${PORT}:8080`],
            ...['--env', `SEARXNG_SECRET=${randomBytes(24).toString('hex')}`],
            ...['--env', `PANTRY_SEARXNG_SETTINGS=${settings}`],
            ...['--entrypoint', 'sh', IMAGE, '-c'],
            'printenv PANTRY_SEARXNG_SETTINGS > /etc/searxng/settings.yml && exec /usr/local/searxng/entrypoint.sh',
          ],
          { signal, timeoutSeconds: 600 }, // < The first start downloads the image.
        );
        if (created.code !== 0)
          return {
            problem: `${engine} could not start the container ${CONTAINER}${where}: ${excerpt(created)}\nFix that, ${instead}`,
          };
      }
      // > Counted by the clock, because a port that hangs makes each probe take seconds.
      const until = Date.now() + waitSeconds * 1000;
      do {
        if (await answers(local, signal)) return { url: local };
        await sleep(500, undefined, { signal });
      } while (Date.now() < until);
      return {
        problem: `The container ${CONTAINER} runs${where}, but SearXNG did not answer at ${local} within ${waitSeconds} s. \`${engine} logs ${CONTAINER}\` shows why.`,
      };
    }
    return { problem: `Neither podman nor docker was found${where}. Install podman, ${instead}` };
  }

  /** Where the container engine runs: here, or in WSL when the server runs on Windows. */
  async function engineHome(
    workspace: string,
    signal: AbortSignal,
  ): Promise<Place | { problem: string }> {
    if (platform !== 'win32') return { directory: '/' };
    const home = locate(workspace, undefined, platform);
    if (home.distro) return { distro: home.distro, directory: '/' };
    const asked = await run(
      { directory: '.' },
      'wsl.exe',
      ['--exec', 'printenv', 'WSL_DISTRO_NAME'],
      {
        signal,
        timeoutSeconds: 60,
      },
    );
    const distro = asked.code === 0 ? asked.stdout.trim() : '';
    if (distro) return { distro, directory: '/' };
    return {
      problem: `WSL has no default distribution to run SearXNG in. Install podman in WSL, ${instead}`,
    };
  }

  return {
    async address(workspace, signal) {
      if (configured) return { url: configured };
      if (await answers(local, signal)) return { url: local };
      // > The start belongs to no caller. A caller that gives up must not fail the others.
      starting ??= start(workspace, AbortSignal.timeout(startLimit))
        .catch((error: unknown) => ({
          problem: `The pantry could not start ${CONTAINER}: ${error instanceof Error ? error.message : String(error)}`,
        }))
        .finally(() => {
          starting = undefined;
        });
      return untilAborted(starting, signal);
    },
  };
}

/** Waits for a start that callers share, and stops waiting when this caller gives up. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

async function answers(url: string, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(`${url}/healthz`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

// ===============================================================
// Searching
// ===============================================================

export interface Source {
  title: string;
  url: string;
  snippet: string;
}

export interface Found {
  query: string;
  sources: Source[];
  answers: string[];
  /** Engines that did not answer, each with the reason SearXNG gives. */
  failed: string[];
  problem?: string;
}

interface SearxngJson {
  results?: { url?: unknown; title?: unknown; content?: unknown }[];
  answers?: unknown[];
  unresponsive_engines?: unknown[];
}

/** One query. A failure is part of the answer, so that the other queries still count. */
export async function search(
  base: string,
  query: string,
  { language, results }: { language: string; results: number },
  signal: AbortSignal,
): Promise<Found> {
  const found: Found = { query, sources: [], answers: [], failed: [] };
  let data: SearxngJson;
  try {
    // > A malformed address is a problem for the agent, not an error of the server.
    const url = new URL('search', `${base}/`);
    url.search = new URLSearchParams({
      q: query,
      format: 'json',
      language,
      safesearch: '0',
    }).toString();
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      const hint = response.status === 403 ? ', which usually means its JSON output is off' : '';
      return { ...found, problem: `SearXNG at ${base} answered HTTP ${response.status}${hint}.` };
    }
    data = (await response.json()) as SearxngJson;
  } catch (error) {
    signal.throwIfAborted();
    const reason = error instanceof Error ? error.message : String(error);
    return { ...found, problem: `SearXNG at ${base} did not answer: ${reason}` };
  }

  const seen = new Set<string>();
  for (const item of data.results ?? []) {
    if (typeof item.url !== 'string' || !/^https?:\/\/[^/\s]/i.test(item.url)) continue;
    const key = item.url.replace(/#.*$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    found.sources.push({
      title: oneLine(item.title).slice(0, 200) || item.url,
      url: item.url,
      snippet: oneLine(item.content).slice(0, 300),
    });
    if (found.sources.length >= results) break;
  }
  for (const answer of data.answers ?? []) {
    const text = typeof answer === 'string' ? answer : (answer as { answer?: unknown })?.answer;
    if (typeof text === 'string' && text.trim()) found.answers.push(oneLine(text).slice(0, 300));
  }
  for (const entry of data.unresponsive_engines ?? []) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
    found.failed.push(
      typeof entry[1] === 'string' ? `${entry[0]} (${oneLine(entry[1])})` : entry[0],
    );
  }
  return found;
}

/** The answers to all queries as text: sources with title, address and snippet. */
export function formatSearch(all: Found[]): string {
  return all
    .map(({ query, sources, answers, failed, problem }) => {
      const lines = [`## ${query}`];
      if (problem) lines.push(problem);
      for (const answer of answers) lines.push(`Answer: ${answer}`);
      sources.forEach(({ title, url, snippet }, index) => {
        lines.push(`${index + 1}. ${title}`, `   ${url}`);
        if (snippet) lines.push(`   ${snippet}`);
      });
      if (!problem && sources.length === 0) lines.push('No sources.');
      if (failed.length) lines.push(`Engines that did not answer: ${failed.join(', ')}`);
      return lines.join('\n');
    })
    .join('\n\n');
}

function oneLine(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}
