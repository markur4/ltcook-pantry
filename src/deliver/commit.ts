/** Commits the named files and nothing else, after checking that nothing else is staged. */
import { type Checkout, some } from '../git/checkout.js';
import { gitReason } from '../git/reason.js';
import { stop } from '../git/turns.js';
import { type DeliverResult } from './seam.js';
import { type BeforeMutation, success } from './shared.js';

export async function commit(
  checkout: Checkout,
  { paths: requested, message, unsigned }: { paths: string[]; message: string; unsigned: boolean },
  beforeMutation: BeforeMutation,
): Promise<DeliverResult> {
  const paths = requested.map((path) => {
    const clean = (process.platform === 'win32' ? path.replaceAll('\\', '/') : path)
      .replace(/^(?:\.\/)+/, '')
      .replace(/\/+$/, '');
    if (clean === '.' || (!clean && path.startsWith('.')))
      stop(
        'blocked',
        'INVALID_PATH',
        `Name each file or folder that belongs to the commit. "${path}" would take every change in the checkout.`,
      );
    if (!clean || /^(?:\/|[a-z]:)/i.test(clean) || clean.split('/').includes('..'))
      stop(
        'blocked',
        'INVALID_PATH',
        `Name files or directories inside the checkout, not ${path}.`,
      );
    return clean;
  });
  const named = (file: string) =>
    paths.some((path) => file === path || file.startsWith(`${path}/`));
  const staged = async () =>
    (await checkout.changes()).filter(({ state }) => !' ?'.includes(state[0]!));

  await checkout.requireIdle();
  const before = await staged();
  const others = before.filter(({ path }) => !named(path));
  if (others.length)
    stop(
      'blocked',
      'OTHER_CHANGES_STAGED',
      `Already staged, but not named: ${some(others.map(({ path }) => path))}. Add them to \`paths\` if they belong to this commit. Otherwise unstage them with \`git restore --staged -- <file>\`, which leaves the files on the disk as they are. Somebody else who works in this checkout may have staged them.`,
    );

  await beforeMutation('stage files');
  const added = await checkout.git(
    ['add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'],
    { input: paths.join('\0'), env: { GIT_LITERAL_PATHSPECS: '1' } },
  );
  if (added.code !== 0) {
    // > Git stages nothing for an unknown path, but may stage the rest when one is ignored.
    const unchanged = JSON.stringify(await staged()) === JSON.stringify(before);
    return {
      status: unchanged ? 'failure' : 'partial',
      code: 'NOT_STAGED',
      message: gitReason(added),
    };
  }
  if (!(await staged()).length)
    return {
      status: 'failure',
      code: 'NOTHING_TO_COMMIT',
      message:
        'Those paths have no changes. `changes` in git_deliver_status names the files that do.',
    };

  const parent = (await checkout.commit('HEAD')) ?? (await checkout.emptyTree());
  const recorded = await checkout.record(message, beforeMutation, { paths, unsigned });
  if ('code' in recorded) {
    const lines = ['The files are staged but not committed.', recorded.message];
    // > Only a signer that does not answer is offered `unsigned`. A refused or unknown signature
    // > may be a person's answer, so that choice stays with the caller and the user.
    if (recorded.code === 'SIGNER_NO_ANSWER')
      lines.push(
        'Repeat the call once the signer works, or pass `unsigned: true` if the user accepts a commit without a signature.',
      );
    return { status: 'partial', code: recorded.code, message: lines.join('\n') };
  }
  const files = await checkout.differences(parent, recorded.commit);
  return success(
    recorded,
    files.filter((file) => !named(file)),
  );
}
