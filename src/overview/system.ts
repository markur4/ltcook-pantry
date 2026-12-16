/** Which system the session works on. An agent inside WSL does not always notice that it is. */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { release, version } from 'node:os';
import { hostPath, type Place, type Run } from '../place/run.js';

interface System {
  platform: NodeJS.Platform;
  /** This process runs inside WSL. */
  insideWsl: boolean;
  /** Such as `Fedora Linux 44`. */
  linux?: string;
  /** Such as `Windows 11 Pro`. */
  windows?: string;
}

/** Whether this process runs inside WSL. A container there has the same kernel and is not WSL. */
export function insideWsl(): boolean {
  return (
    process.platform === 'linux' &&
    /microsoft/i.test(release()) &&
    !['/.dockerenv', '/run/.containerenv'].some(existsSync)
  );
}

/** For the server instructions, which also reach a harness without the session-start hook. */
export const wslInstruction =
  'You are inside WSL, which is Linux on a Windows computer. Use Linux commands and paths. Windows drives are below /mnt, such as /mnt/c.';

/** The system, and how to run a command in the repository when that takes more than a shell. */
export async function systemLines(run: Run, root: Place, within: string): Promise<string[]> {
  const linux = await linuxName(root);
  const windows = process.platform === 'win32' ? version() : undefined;
  const system = describe({ platform: process.platform, insideWsl: insideWsl(), linux, windows });
  if (root.distro) {
    const there = await run.commandLine(root, '<command>');
    return [
      `${system} The repository is inside WSL (${linux ?? root.distro}). From this session, run a command there with: ${there}`,
    ];
  }
  // > Windows PowerShell 5 knows no `&&`.
  const fromRoot = `This session is in ${within}/. Run a command from the root with: cd "${root.directory}"; <command>`;
  return [system, ...(within ? [fromRoot] : [])];
}

export function describe({ platform, insideWsl, linux = 'Linux', windows }: System): string {
  if (platform === 'win32') return `System: ${windows ?? 'Windows'}.`;
  if (platform === 'darwin') return 'System: macOS.';
  if (!insideWsl) return `System: ${linux}.`;
  return `System: ${linux} inside WSL on a Windows computer. Use Linux commands and paths. Windows drives are below /mnt, such as /mnt/c.`;
}

async function linuxName(root: Place): Promise<string | undefined> {
  if (process.platform !== 'linux' && !root.distro) return undefined;
  const file = hostPath({ ...root, directory: '/' }, 'etc/os-release');
  const text = await readFile(file, 'utf8').catch(() => '');
  const value = (name: string) => new RegExp(`^${name}="?([^"\\n]+)"?$`, 'm').exec(text)?.[1];
  return [value('NAME'), value('VERSION_ID')].filter(Boolean).join(' ') || undefined;
}
