/**
 * The command behind Claude Code's WorktreeCreate and WorktreeRemove hooks:
 * `node pantry.mjs worktree-hook create` or `… remove`, with the hook's input on standard input.
 * The plugin registers no such hook, because a hook replaces Claude Code's own worktrees for
 * everybody. Settings that want the pantry's rules name this command.
 */
import * as z from 'zod';
import { Checkout } from '../git/checkout.js';
import { Stop } from '../git/turns.js';
import type { DeliverResult } from '../deliver/seam.js';
import { locate, type Run } from '../place/run.js';
import { create, newestTarget, remove, type Start } from './tools.js';

/** What the command prints and how it ends. Claude Code reads the folder from `stdout`. */
export interface HookOutcome {
  code: number;
  stdout: string;
  stderr: string;
}

const creation = z.object({ name: z.string().min(1), cwd: z.string().min(1) });
const removal = z.object({ worktree_path: z.string().min(1) });

const conventional = /^[a-z][a-z0-9]*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The branch for a worktree name: the name itself when it is `<type>/<words>`, else `claude/<words>`. */
export function hookBranch(name: string): string {
  if (conventional.test(name)) return name;
  const words = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!words) throw new Error(`No branch name can be made from the worktree name "${name}".`);
  return `claude/${words}`;
}

/**
 * A removal has no rule for the folder in which the session runs, unlike `git_worktree_remove`:
 * Claude Code asks for it while the session leaves exactly this worktree.
 */
export async function worktreeHook(
  run: Run,
  event: string | undefined,
  input: string,
  signal: AbortSignal = new AbortController().signal,
): Promise<HookOutcome> {
  try {
    if (event === 'create') return await onCreate(run, creation.parse(JSON.parse(input)), signal);
    if (event === 'remove') return await onRemove(run, removal.parse(JSON.parse(input)), signal);
    return failed('Name the event: `worktree-hook create` or `worktree-hook remove`.');
  } catch (error) {
    if (error instanceof Stop) return failed(describe(error.result));
    if (error instanceof z.ZodError)
      return failed(`The hook's input is not as expected. ${z.prettifyError(error)}`);
    return failed(error instanceof Error ? error.message : String(error));
  }
}

async function onCreate(
  run: Run,
  { name, cwd }: z.infer<typeof creation>,
  signal: AbortSignal,
): Promise<HookOutcome> {
  const checkout = await Checkout.open(run, locate(cwd), signal);
  const notes: string[] = [];
  const result = await create(checkout, { branch: hookBranch(name) }, (on, remote) =>
    newestKnown(on, remote, notes),
  );
  const data = result.data as
    { checkout?: string; windowsPath?: string; base?: string } | undefined;
  const folder = data?.windowsPath ?? data?.checkout;
  if (!folder || (result.status !== 'success' && result.status !== 'partial'))
    return failed(describe(result));
  const said = [...notes, ...(result.message ? [result.message] : [])];
  // > Claude Code takes the last line of standard output as the folder.
  return { code: 0, stdout: `${folder}\n`, stderr: said.map((line) => `${line}\n`).join('') };
}

/**
 * The newest target branch that can be had: fetched, or else as the last fetch left it. A
 * worktree should not fail only because the network does. Another login than the remote's own
 * stays the caller's choice, and a hook has no caller to ask.
 */
async function newestKnown(
  checkout: Checkout,
  remote: string | undefined,
  notes: string[],
): Promise<Start> {
  let reason = '';
  try {
    return await newestTarget(checkout, remote, undefined, 30);
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    reason = error.result.message?.split('\n')[0] ?? '';
  }
  const target = await checkout.target(remote);
  const ref = `refs/remotes/${remote}/${target}`;
  const known = remote && (await checkout.commit(ref));
  const from = known ? `the last fetched ${remote}/${target}` : `the local ${target}`;
  notes.push(`The fetch failed, so the worktree starts from ${from}.${reason && ` ${reason}`}`);
  return known
    ? { name: `${remote}/${target}`, ref }
    : { name: target, ref: `refs/heads/${target}` };
}

async function onRemove(
  run: Run,
  { worktree_path }: z.infer<typeof removal>,
  signal: AbortSignal,
): Promise<HookOutcome> {
  const result = await remove(run, locate(worktree_path), undefined, { discard: [] }, signal);
  // > The folder is gone even when the branch stayed, so Claude Code has nothing left to keep.
  if (result.code === 'BRANCH_LEFT')
    return { code: 0, stdout: '', stderr: `${describe(result)}\n` };
  if (result.status !== 'success') return failed(describe(result));
  const data = result.data as { removed: string; branch: string | null; mergedIn: string };
  const branch = data.branch ? ` and the branch ${data.branch}` : '';
  return {
    code: 0,
    stdout: '',
    stderr: `Removed ${data.removed}${branch}, merged in ${data.mergedIn}.${result.message ? ` ${result.message}` : ''}\n`,
  };
}

function describe(result: DeliverResult): string {
  return (
    [result.code, result.message].filter(Boolean).join(': ') ||
    `The pantry answered ${result.status}.`
  );
}

function failed(message: string): HookOutcome {
  return { code: 1, stdout: '', stderr: `pantry worktree-hook: ${message}\n` };
}
