/** Asks Git without starting a program that its settings name, and without writing. */
import type { Place, Run, RunOptions, RunResult } from '../place/run.js';

/**
 * The settings of a user or a repository must neither change what is read, nor start a program
 * or write. A folder that came as an archive can bring its own `.git/config`.
 */
const FIXED = [
  'core.quotePath=false',
  'core.abbrev=auto',
  'core.fsmonitor=false', // < It can name a program, which a look at changed files would start.
  'diff.suppressBlankEmpty=false',
  'diff.autoRefreshIndex=false', // < `git diff` writes the index for it, also without optional locks.
  'log.showSignature=false', // < `git log` would start the program in `gpg.program`.
  'grep.column=false',
  'grep.fullName=false',
  'submodule.recurse=false', // < `git grep --untracked` fails with it, and others would add files of submodules.
].flatMap((setting) => ['-c', setting]);

/** Runs a Git command that only reads. Commands that change something keep the user's settings. */
export const readGit = (
  run: Run,
  place: Place,
  args: readonly string[],
  options: RunOptions,
): Promise<RunResult> => run(place, 'git', ['--no-optional-locks', ...FIXED, ...args], options);
