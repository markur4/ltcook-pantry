# Provenance

Copied from [LTCook](https://github.com/markur4/LTCook-classic) (MIT) at revision
`530b08378e26817a565d522e0684788bf2c0c139`.

| Here | LTCook source | Changes |
| --- | --- | --- |
| `plugin/skills/design/SKILL.md` | `modules/modes/ltcook-design/skills/design.md` | Skill header added. Managed-session and Paseo directions replaced. Rules for questions and experiments rewritten. Glossary link, term rules and the sync pointer added. |
| `plugin/skills/design/references/design-template.md` | `modules/modes/ltcook-design/templates/DESIGN.md` | Sections marked as required or conditional. Summary, simpler-Design check, decision status, scope and deferred questions added. Terminology and new-terms rows added. |
| `docs/Explanations.md`, section Domain terminology, and `plugin/skills/glossary/SKILL.md`, which is built from it | `docs/Explanations.md` | The work terms from the table under Domain terminology, and the rule to keep their meanings fixed. Terms that only LTCook uses left out. Pass and Task defined anew. Job, the size of a Pass, the effort labels and the titles of pull requests added. |
| `plugin/skills/design/references/change-scope.md` | `runtime/resources/modes/scope.md` | The tree follows the settled architecture. |
| `plugin/skills/plan/SKILL.md` | `modules/modes/ltcook-plan/skills/plan.md` | Skill header added. Managed-session directions replaced. Sizing, the sync with the Design, names and core patterns added. Rules for questions and experiments rewritten. |
| `plugin/skills/plan/references/plan-template.md` | `modules/modes/ltcook-plan/templates/PLAN.md` | Sections marked as required or conditional. One block per Pass in place of five phases. Settled questions in the draft, the approved revision, documentation, names, core patterns and the lasting place of both documents added. Status during execution removed. |
| `plugin/skills/goal/SKILL.md` | `modules/modes/ltcook-goal/skills/goal.md` | Skill header added. Managed-session directions replaced. Approval rules replaced by work without approvals. |
| `plugin/skills/goal/references/goal-template.md` | `modules/modes/ltcook-goal/templates/GOAL.md` | Two references to managed records replaced. Limits and approval adapted to work without approvals. |
| `plugin/assets/icon.png` | `assets/LTCook-Icon-Final.png` | Scaled from 1024 to 512 pixels. Metadata removed. |
| `plugin/assets/icon-128.png` | `assets/LTCook-Icon-Final.png` | Scaled from 1024 to 128 pixels. Metadata removed. |
| `docs/assets/let-them-cook-graffiti-jam.webp` | `assets/Let Them Cook Graffiti Jam.png` | Scaled from 2172 to 1600 pixels wide and saved as WebP at quality 82. Metadata removed. |

`src/dev-routines/` is new code. The idea of showing a repository's dev routines to
an agent comes from LTCook's `runtime/src/repository/providers/workflows.ts`. No
code is copied: LTCook parses the files, and the pantry formats `just --list`.

`src/deliver/` and `src/git/` are new code that follows rules from LTCook's `deliver-service.ts`,
`deliver-git.ts` and `deliver-remote.ts` in `runtime/src/operations/`: authorizing
each mutation, confirming remote results, merging only the verified commit, and
deleting a remote branch only while it still ends there.

`src/worktree/` is new code. Its place, its naming scheme and most of its refusals come
from a personal worktree script of the author. The question about ignored files and the
look at GitHub for a merge are new. The hook command takes over the script's hooks: their
branch names for Claude Code's worktrees, and the start from the last fetch when the
remote does not answer. The script accepted only the author's own branch types. The
command accepts any lowercase type, as `git_worktree_create` does.

`src/files/inspect/` is copied from LTCook's `runtime/src/repository/inspect/` at the tag
`classic-final`, together with the tests `tests/file-inspect-engine.test.ts`,
`tests/file-inspect-csv.test.ts`, `tests/file-inspect-markdown.test.ts`,
`tests/file-inspect-xml.test.ts` and `tests/inspect-matcher.ts`. Commit `b73350f` holds the
unchanged copy, so `git diff b73350f -- src/files/inspect` shows every change since.
The limits that the tool shares with it stand in `limits.ts`, which is new.
`src/files/tool.ts`, and the files that were split off from it in 0.44.3, follow LTCook's
`runtime/src/tools/inspect.ts`. Short paths, Markdown sections by heading, small
files that come back whole, and the explanation of a path that leads nowhere come from
the pantry's earlier `file_inspect`, which was new code in the versions 0.11.0 to 0.18.0.
Commit `da41d07` still holds it in `src/files/inspect.ts`, and
`tests/file-inspect-tool.test.ts` continues its tests. JSONL is new.

`src/code/` and `src/code-trace/` are new code for LTCook's Trace, Locate and outline, and for
the pantry's `code_search`, which was never released. From LTCook's `runtime/src/repository/`
come the choice of Babel's parser for JavaScript and TypeScript, the rules that lead from an
import to its file, the rules for tests and changed files, the messages by which a damaged
ColGREP index is recognized, and the list of files that often hold secrets. The cases of its
tests `repository-trace`, `repository-locate` and `repository-outline` continue in
`tests/code-trace.test.ts` and `tests/file-inspect-code.test.ts`. LTCook gave ColGREP whole
files and kept snapshots of them in generations. The pantry gives it functions and sections,
whose file names change with their content, so it needs no snapshots.

`src/web/ltcook/` is LTCook's code from commit `60ea4171`: `runtime/src/tools/web.ts`,
`web-mcp.mjs` and `searxng.mjs`, with its test `tests/runtime/unit/web-tools.test.ts` as
`tests/web-ltcook.test.ts`. Commit `fc14883` holds the unchanged copy, so
`git diff fc14883 -- src/web/ltcook` shows every change since. The pantry changed this:

- `web.ts` takes addresses and tokens from its caller instead of LTCook's configuration, and
  writes the settings that LTCook's `src/ltcook/config/pi_config.py` wrote. It left out the
  registration as LTCook tools.
- The program can return whole pages, and answers of newer SearXNG versions are read. A
  language can be set, and SafeSearch is then off, as in the pantry's earlier search.
- `web.ts` ends a program that a page holds up, and says whether other calls waited for it.
- The test calls the service directly. Its case on LTCook's tool catalog is left out, because
  the pantry has no such catalog.

The pinned SearXNG image comes from LTCook's `containers/compose.yaml`.
`src/web/lightpanda.ts` and `src/web/browser.ts` are new. They run Lightpanda (AGPL-3.0)
unmodified from its official image, so the plugin contains nothing of it.
`patches/pi-web-access@0.47.0.patch` changes how that package (MIT) completes links, and
makes a page with fewer than 20 words from the browser an error. A page of which only its
declared links could be read is an error too. The patch also returns the whole page when the
main text holds too little of it, puts a long menu behind the text of a whole page, adds
smaller parts that the main text lacks at its end, and asks the browser about a short page
that runs scripts. `patches/turndown@7.2.5.patch`
replaces two searches for spaces in Turndown (MIT), so that a long run no longer slows it
down.

`src/web/public-code/client.ts` is a copy from `@nicknisi/pi-codesearch` 0.3.4 (MIT), which
LTCook used. Its licenses lie beside it. `tests/web-public-code.test.ts` is the package's
test without the case on cutting long answers, because the pantry stores them.

The skills `web-lookup` and `web-explore` and `evals/web-search-engine-mix.ts` come from
LTCook's `runtime/resources/` and `evals/`. `src/web/verify.ts` and
`plugin/agents/web-researcher.md` are new: LTCook has no research subagent.

The four programs in `plugin/server/` contain npm packages. `bun run build` takes the list
of packages from the bundler and their license texts from `node_modules/`, and writes both
to `plugin/THIRD_PARTY_NOTICES.md`. The package saxes ships no license text, so
`src/files/inspect/saxes-license.txt` holds the one from its repository at `v6.0.0`.
`src/web/boolbase-license.txt` does the same for boolbase 1.0.0, with the text of its version
2.0.0.
