/** The commits of a comparison, with their texts as far as there is room. */
import { plural } from '../tools/words.js';
import type { Listed } from './changed-files.js';
import type { Comparison, GitReader } from './revision.js';

const MOST_COMMITS = 300;
/** The commits are looked up by so many paths. With more, Git would need too long. */
const MOST_PATHS = 500;

export interface Commit {
  title: string;
  body: string;
}

/** The commits of a comparison, or of some of its files. `isCut` says that there can be more. */
export async function commitsOf(
  git: GitReader,
  { commits }: Comparison,
  files: readonly Listed[] | undefined,
): Promise<{ commits: Commit[]; isCut: boolean }> {
  const paths = files?.flatMap(({ path, from }) => [path, ...(from ? [from] : [])]);
  if (commits.length === 0 || paths?.length === 0) return { commits: [], isCut: false };
  const args = [
    ...['log', '--stdin', '-z', `--max-count=${MOST_COMMITS + 1}`, '--no-show-signature'],
    ...['--no-color', '--no-follow', '--encoding=UTF-8', '--format=%h %as %an: %s%n%b'],
  ];
  // > So many paths can be too long for a command line on Windows.
  const input = [...commits, '--', ...(paths ?? []).slice(0, MOST_PATHS)];
  const output = await git.git(args, { input: input.map((text) => `${text}\n`).join('') });
  const found = output
    .split('\0')
    .filter(Boolean)
    .map((text) => {
      const [title = '', ...body] = text.trimEnd().split('\n');
      return { title, body: body.join('\n').trim() };
    });
  const isCut = found.length > MOST_COMMITS || (paths?.length ?? 0) > MOST_PATHS;
  return { commits: found.slice(0, MOST_COMMITS), isCut };
}

/** Every commit with its text, as far as there is room. The texts give way before the titles do. */
export function commitText(
  commits: readonly Commit[],
  isCut: boolean,
  most: number,
): { text: string; isWhole: boolean } {
  let left = most;
  const fits = (text: string) => {
    if (text.length + 1 > left) return false;
    left -= text.length + 1;
    return true;
  };
  const beyond = commits.findIndex(({ title }, at) => !fits(title) && at > 0);
  const kept = beyond < 0 ? commits : commits.slice(0, beyond);
  const texts = kept.map(({ title, body }) => {
    const text = body.replace(/^(?=.)/gm, '    ');
    return !body ? title : fits(text) ? `${title}\n${text}` : undefined;
  });
  const lines = texts.map((text, at) => text ?? kept[at]!.title);
  const without = texts.filter((text) => text === undefined).length;
  if (without > 0)
    lines.push(
      `The text of ${plural(without, 'commit')} is left out. Name one by its number to read it.`,
    );
  const more = commits.length - kept.length;
  if (more > 0) lines.push(`${plural(more, 'older commit')} left out.`);
  if (isCut) lines.push('There can be more commits. Name a shorter range or fewer files.');
  const isWhole = without === 0 && more === 0 && !isCut;
  return { text: lines.join('\n'), isWhole };
}
