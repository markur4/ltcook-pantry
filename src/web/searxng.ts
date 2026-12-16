/**
 * Finds a SearXNG instance, or starts the pantry's own container when none answers. LTCook's code
 * in `ltcook/` asks it for sources.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Run } from '../place/run.js';
import { createLocalService, type Address } from './container.js';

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

export function createSearxng({
  run,
  environment = process.env,
  platform = process.platform,
  waitSeconds = 60,
  local = `http://127.0.0.1:${PORT}`,
}: SearxngOptions): Searxng {
  const configured = environment[ADDRESS_VARIABLE]?.trim().replace(/\/+$/, '');
  if (configured) return { address: async () => ({ url: configured }) };
  return createLocalService({
    ...{ run, platform, local, waitSeconds, instead },
    title: 'SearXNG',
    container: CONTAINER,
    image: IMAGE,
    health: '/healthz',
    options: () => [
      ...['--publish', `127.0.0.1:${PORT}:8080`],
      ...['--env', `SEARXNG_SECRET=${randomBytes(24).toString('hex')}`],
      ...['--env', `PANTRY_SEARXNG_SETTINGS=${settings}`],
      ...['--entrypoint', 'sh'],
    ],
    // > The image creates no settings file when one exists, so the shell writes ours first.
    command: [
      '-c',
      'printenv PANTRY_SEARXNG_SETTINGS > /etc/searxng/settings.yml && exec /usr/local/searxng/entrypoint.sh',
    ],
  });
}
