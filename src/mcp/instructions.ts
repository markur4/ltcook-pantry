/**
 * What a model learns about the pantry before it has called a tool.
 * A harness puts this text into every session, so each line has to earn its place.
 */
export const instructions = [
  'Pantry tools for the repository of this session.',
  '- Before you write a script or a long shell command, read the dev routines shown at session start, or call dev_routines_list. Run an existing dev routine when one fits.',
  '- To commit, push, open a pull request or merge, use the deliver_* tools. They commit only the paths you name, never force, and merge only the commit you verified. Read with plain git: log, diff, blame.',
  '- For a new branch in its own worktree, use worktree_create. Once it is merged, worktree_remove removes it and refuses when something would be lost.',
  '- deliver_status answers branch, changes, pull request and checks in one call.',
  '- When a question names identifiers or messages, repo_trace searches up to five of them in one call and returns the lines around the best hits, in place of several rounds of Grep and Read.',
].join('\n');
