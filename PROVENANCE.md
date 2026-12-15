# Provenance

Copied from [LTCook](https://github.com/markur4/LTCook-classic) (MIT) at revision
`530b08378e26817a565d522e0684788bf2c0c139`.

| Here | LTCook source | Changes |
| --- | --- | --- |
| `plugin/skills/design/SKILL.md` | `modules/modes/ltcook-design/skills/design.md` | Skill header added. Managed-session and Paseo directions replaced. Rules for questions and experiments rewritten. Glossary link, term rules and the sync pointer added. |
| `plugin/skills/design/references/design-template.md` | `modules/modes/ltcook-design/templates/DESIGN.md` | Sections marked as required or conditional. Summary, simpler-Design check, decision status, scope and deferred questions added. Terminology and new-terms rows added. |
| `docs/Explanations.md`, section Domain terminology, and `plugin/skills/glossary/SKILL.md`, which is built from it | `docs/Explanations.md` | The seven work terms from the table under Domain terminology, and the rule to keep their meanings fixed. Terms that only LTCook uses left out. |
| `plugin/skills/design/references/change-scope.md` | `runtime/resources/modes/scope.md` | The tree follows the settled architecture. |
| `plugin/skills/plan/SKILL.md` | `modules/modes/ltcook-plan/skills/plan.md` | Skill header added. Managed-session directions replaced. Sizing, the sync with the Design, names and core patterns added. Rules for questions and experiments rewritten. |
| `plugin/skills/plan/references/plan-template.md` | `modules/modes/ltcook-plan/templates/PLAN.md` | Sections marked as required or conditional. One block per Pass in place of five phases. Settled questions in the draft, the approved revision, documentation, names, core patterns and the lasting place of both documents added. Status during execution removed. |
| `plugin/skills/goal/SKILL.md` | `modules/modes/ltcook-goal/skills/goal.md` | Skill header added. Managed-session directions replaced. |
| `plugin/skills/goal/references/goal-template.md` | `modules/modes/ltcook-goal/templates/GOAL.md` | Two references to managed records replaced. |
| `plugin/assets/icon.png` | `assets/LTCook-Icon-Final.png` | Scaled from 1024 to 512 pixels. Metadata removed. |
| `plugin/assets/icon-128.png` | `assets/LTCook-Icon-Final.png` | Scaled from 1024 to 128 pixels. Metadata removed. |
| `docs/assets/let-them-cook-graffiti-jam.webp` | `assets/Let Them Cook Graffiti Jam.png` | Scaled from 2172 to 1600 pixels wide and saved as WebP at quality 82. Metadata removed. |

`src/dev-routines/` is new code. The idea of showing a repository's dev routines to
an agent comes from LTCook's `runtime/src/repository/providers/workflows.ts`. No
code is copied: LTCook parses the files, and the pantry formats `just --list`.

`src/deliver/` is new code that follows rules from LTCook's `deliver-service.ts`,
`deliver-git.ts` and `deliver-remote.ts` in `runtime/src/operations/`: authorizing
each mutation, confirming remote results, merging only the verified commit, and
deleting a remote branch only while it still ends there.

`src/worktree/` is new code. Its place, its naming scheme and most of its refusals come
from a personal worktree script of the author. The question about ignored files and the
look at GitHub for a merge are new. The hook command takes over the script's hooks: their
branch names for Claude Code's worktrees, and the start from the last fetch when the
remote does not answer. The script accepted only the author's own branch types. The
command accepts any lowercase type, as `git_worktree_create` does.

The `file_inspect` tool, which `src/files/` held, was removed in 0.19.0. It was new code.
The idea of an overview that shows where to look next and exact reads by path came from
LTCook's `runtime/src/tools/inspect.ts` and `runtime/src/repository/inspect/`. No code was
copied: LTCook answers in JSON with paging, and the pantry answered in short text and
returned a small file whole.

`src/code-search/` is new code with two parts from LTCook's `runtime/src/repository/`: the
messages by which it recognizes a damaged ColGREP index, and the list of files that often
hold secrets. The way it calls ColGREP and the private folder for the index follow LTCook
too. LTCook gave ColGREP whole files and kept snapshots of them in generations. The pantry
gives it functions and sections, whose file names change with their content, so it needs no
snapshots.

`src/web/` is new code. The tool names, the limit of four queries and the stored answers
that later calls read in parts come from LTCook's `runtime/src/tools/web.ts`, and the
pinned SearXNG image from its `containers/compose.yaml`. LTCook reaches SearXNG through a
separate web service. The pantry calls it directly and starts it itself. `src/web/verify.ts`
and `plugin/agents/web-researcher.md` are new: LTCook has no research subagent.

`plugin/server/pantry.mjs` contains npm packages. `bun run build` takes the list of
packages from the bundler and their license texts from `node_modules/`, and writes both
to `plugin/THIRD_PARTY_NOTICES.md`.
