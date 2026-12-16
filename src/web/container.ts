/**
 * Runs a service of the web tools in a container of the pantry's own: finds podman or Docker,
 * starts the container or creates it, and waits until the service answers. On Windows the
 * container runs in WSL. Every problem comes back as a sentence for the agent.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { excerpt, locate, type Place, type Run } from '../place/run.js';

export type Address = { url: string } | { problem: string };

export interface LocalServiceOptions {
  run: Run;
  platform: NodeJS.Platform;
  /** What people call the service, such as SearXNG. */
  title: string;
  container: string;
  image: string;
  /** Builds the image when it is missing. Without it, the engine downloads the image. */
  containerfile?: string;
  /** Where the container answers. */
  local: string;
  /** The path that answers once the service is ready. */
  health: string;
  /** How long a started container may take to answer. */
  waitSeconds: number;
  /** Arguments of `run` between the name of the container and its image. */
  options: () => string[];
  /** What the container runs, when it is not the image's own command. */
  command?: string[];
  /** The end of a sentence that says what else the user can do. */
  instead: string;
}

export interface LocalService {
  /** Where the service answers. The first call starts the container. */
  address(workspace: string, signal: AbortSignal): Promise<Address>;
  /** A variable that the container was created with. */
  variable(name: string, workspace: string, signal: AbortSignal): Promise<string | undefined>;
}

const engines = ['podman', 'docker'];
/** The longest that one start may take from its first call: a download or build, a start and a wait. */
const startLimit = 30 * 60_000;

export function createLocalService({
  run,
  platform,
  title,
  container,
  image,
  containerfile,
  local,
  health,
  waitSeconds,
  options,
  command = [],
  instead,
}: LocalServiceOptions): LocalService {
  // > Calls that arrive while the container starts wait for the same start.
  let starting: Promise<Address> | undefined;

  async function start(workspace: string, signal: AbortSignal): Promise<Address> {
    const place = await engineHome(workspace, signal);
    if ('problem' in place) return place;
    const where = place.distro ? ` in WSL (${place.distro})` : '';
    for (const engine of engines) {
      const resumed = await run(place, engine, ['start', container], {
        signal,
        timeoutSeconds: 60,
      });
      if (resumed.code === 127) continue;
      if (resumed.code !== 0) {
        const failed =
          (await build(place, engine, signal)) ?? (await create(place, engine, signal));
        if (failed)
          return {
            problem: `${engine} could not ${failed.step} the ${failed.what}${where}: ${failed.text}\nFix that, ${instead}`,
          };
      }
      // > Counted by the clock, because a port that hangs makes each probe take seconds.
      const until = Date.now() + waitSeconds * 1000;
      do {
        if (await answers(local + health, signal)) return { url: local };
        await sleep(500, undefined, { signal });
      } while (Date.now() < until);
      return {
        problem: `The container ${container} runs${where}, but ${title} did not answer at ${local} within ${waitSeconds} s. \`${engine} logs ${container}\` shows why.`,
      };
    }
    return { problem: `Neither podman nor docker was found${where}. Install podman, ${instead}` };
  }

  async function build(place: Place, engine: string, signal: AbortSignal) {
    if (!containerfile) return undefined;
    const present = await run(place, engine, ['image', 'inspect', image], {
      signal,
      timeoutSeconds: 60,
    });
    if (present.code === 0) return undefined;
    const built = await run(place, engine, ['build', '--tag', image, '-'], {
      signal,
      timeoutSeconds: 1_500,
      input: containerfile,
    });
    return built.code === 0
      ? undefined
      : { step: 'build', what: `image ${image}`, text: excerpt(built) };
  }

  async function create(place: Place, engine: string, signal: AbortSignal) {
    const created = await run(
      place,
      engine,
      [
        ...['run', '--detach', '--name', container, '--restart', 'unless-stopped'],
        ...options(),
        image,
        ...command,
      ],
      { signal, timeoutSeconds: 600 }, // < The first start may download the image.
    );
    return created.code === 0
      ? undefined
      : { step: 'start', what: `container ${container}`, text: excerpt(created) };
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
      problem: `WSL has no default distribution to run ${title} in. Install podman in WSL, ${instead}`,
    };
  }

  return {
    async address(workspace, signal) {
      if (await answers(local + health, signal)) return { url: local };
      // > The start belongs to no caller. A caller that gives up must not fail the others.
      starting ??= start(workspace, AbortSignal.timeout(startLimit))
        .catch((error: unknown) => ({
          problem: `The pantry could not start ${container}: ${error instanceof Error ? error.message : String(error)}`,
        }))
        .finally(() => {
          starting = undefined;
        });
      return untilAborted(starting, signal);
    },

    async variable(name, workspace, signal) {
      const place = await engineHome(workspace, signal);
      if ('problem' in place) return undefined;
      for (const engine of engines) {
        const shown = await run(
          place,
          engine,
          ['inspect', '--format', '{{json .Config.Env}}', container],
          { signal, timeoutSeconds: 30 },
        );
        if (shown.code !== 0) continue;
        const entries = JSON.parse(shown.stdout) as string[];
        return entries.find((entry) => entry.startsWith(`${name}=`))?.slice(name.length + 1);
      }
      return undefined;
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
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    signal.throwIfAborted();
    return false;
  }
}
