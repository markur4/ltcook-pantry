# Documentation

- [Find the right page](#find-the-right-page)
  - [Start here](#start-here)
  - [Choose a document](#choose-a-document)
- [Documentation conventions](#documentation-conventions)
  - [Component names](#component-names)
  - [Documentation rules](#documentation-rules)

<br>

# Find the right page

## Start here

The pantry is a plugin for coding agents: skills that guide their work, and tools that
commit, read and search by fixed rules.
[Install it](How-To-User-Guides.md#install-the-pantry), then
[check that it loaded](How-To-User-Guides.md#check-that-it-loaded).

[What the parts do](Explanations.md#what-the-parts-do) explains each part before you rely
on it, and [a change from worktree to merge](EXAMPLES.md#a-change-from-worktree-to-merge)
shows several of them working together.

## Choose a document

| Document | Purpose |
| --- | --- |
| [Explanations](Explanations.md) | Define the terms, explain each part and how the parts connect. |
| [How-to user guides](How-To-User-Guides.md) | Complete one task with explicit prerequisites and expected results. |
| [References](References.md) | Look up components, tools, inputs, settings, limits and paths. |
| [Examples](EXAMPLES.md) | Compare complete setups and sequences with their results. |
| [Design](Design.md) | Read why the pantry is built this way: scope, requirements, decisions and their evidence. |
| [Contributing](../CONTRIBUTING.md) | Shared conventions, the normal setup and checks, and submission expectations. |
| [Development](Development.md) | Detailed development, verification, and maintenance guides. |

This structure comes from the project scaffold
[buildben](https://github.com/HisQu/buildben). `Design.md` is the pantry's addition
([decision](Design.md#follow-buildbens-documentation-structure)).

<br>

# Documentation conventions

## Component names

Keep these names fixed in every document. Work terms such as Pass and Task have
[their own section](Explanations.md#domain-terminology).

| Name | Implementation | Definition |
| --- | --- | --- |
| [Pantry](Explanations.md#how-the-pantry-is-put-together) | This repository | The skills, tools, hook and subagent together. In a harness its plugin is called `pantry`. |
| [Plugin](Explanations.md#the-plugin) | `plugin/` | What Claude Code installs, and what Codex uses from its copy of the repository. |
| [Servers](Explanations.md#the-servers) | `plugin/server/pantry.mjs`, `pantry-git.mjs`, `pantry-images.mjs` and `pantry-web.mjs`, built from `src/` | The four Node.js programs that offer the tools. `pantry.mjs` also answers the hooks. |
| [Harness](Explanations.md#standards-and-harnesses) | Claude Code, Codex, Pi | The program that runs the agent. |
| [Method](Explanations.md#the-three-methods) | `design`, `plan` and `goal` in `plugin/skills/` | A skill that guides an agent through one kind of work. |
| [Glossary skill](Explanations.md#the-three-methods) | `plugin/skills/glossary/SKILL.md` | The built skill that gives agents the work terms. |
| [Repository overview](Explanations.md#repository-overview) | `repo_env_overview` in `src/overview/` | What an agent should know before it starts: the system, programs, names of environment variables, dev routines and documents. |
| [Dev routine](Explanations.md#dev-routines) | `just` recipe, package script, command of a Python project, or script in a folder such as `agents/dev/` or `scripts/` | A command that a repository keeps for a recurring job. |
| [Repository state](Explanations.md#repository-state) | `src/repository/` | Where the branch, the worktrees, the pull requests and the busy agents of a repository stand, when a session starts and later on request. |
| [Session-start hook](Explanations.md#the-servers) | `plugin/hooks/hooks.json` | Puts the repository overview and the repository state into the context of a Claude Code session. |
| [Hint after a search](Explanations.md#code-tracing) | `src/code-trace/hint.ts`, `src/files/hint.ts` | Points an agent in Claude Code once to `code_trace`, after a search for several declared names, and once to `file_inspect`, after a command that searches a file or reads several. |
| [Deliver](Explanations.md#deliver) | The six `git_deliver_*` tools in `src/deliver/` | Commit, push, pull request, comment and merge by fixed rules. |
| [Seam, engine and host](Explanations.md#engine-host-and-seam) | `src/deliver/seam.ts`, `src/deliver/engine.ts` | The contract of Deliver, the part that delivers, and the part that says who may. |
| [Worktree tools](Explanations.md#worktrees) | `git_worktree_create` and `git_worktree_remove` in `src/worktree/` | Create and remove a branch's own folder without losing work. |
| [Worktree hook](How-To-User-Guides.md#give-claude-codes-own-worktrees-the-same-rules) | `pantry.mjs worktree-hook` | Gives Claude Code's own worktrees the rules of the two tools. |
| [`file_inspect`](Explanations.md#file-inspection) | `src/files/` | The first look at any file, also several at once, and at what changed in Git. Returns short ones whole, searches with the function around each match, explores large structured files in parts, reads Excel, SQLite, PDF and other binary files, lists what long code declares, and reads single functions. |
| [`code_trace`](Explanations.md#code-tracing) | `src/code-trace/` | Shows where a name is defined and used, and how functions are connected. |
| [Web tools](Explanations.md#web-tools-and-research) | The six `web_*` tools in `src/web/` | Search, read pages, read on, check quotes, and find public code. |
| [HTML report skill](Explanations.md#html-reports-in-codex) | `plugin/skills/html-report/` | The skill that makes Codex show an HTML report in the conversation, beside the file. |
| [Image tools](Explanations.md#image-tools) | `src/images/` | The tools that decode images in the Python worker. Today these are `image_diff`, `image_diff_set`, `image_montage`, `image_inventory`, `image_crop_set`, `image_compare_set`, `image_similarity`, `image_locate_crop`, `image_composite`, `image_warp`, `image_transfer_detail` and `image_mask`. |
| [`image_replace_set`](Explanations.md#image-tools) | `src/images/replace-set.ts` | The image tool that decodes nothing. It writes the next revision of a set of files into a new folder, with a manifest. |
| [Python worker](Explanations.md#python-worker) | `src/pantry_images/`, started as `python -m pantry_images` | The short-lived Python process that runs one image operation per call. |
| [Python environment](Explanations.md#python-environment) | `src/images/environment.ts` | The packages (Pillow, NumPy, SciPy) that uv installs for the worker in the plugin's data folder. |
| [`web-researcher`](Explanations.md#web-tools-and-research) | `plugin/agents/web-researcher.md` | The Claude Code subagent that answers with checked quotes. |
| [LTCook](References.md#names-that-mislead) | [LTCook Classic](https://github.com/markur4/LTCook-classic) | The application that the pantry's first parts came from. |

## Documentation rules

These rules apply to the root README, all documents and the skills. Contributors and
coding agents must follow them.

### Keep the glossary and its skill in sync

> [!IMPORTANT]
> [Domain terminology](Explanations.md#domain-terminology) is the only place where a work
> term is defined. The skill `pantry:glossary` is built from it and is never edited.

- **Change a term in `docs/Explanations.md` only.** Then run `bun run build` and commit
  both files together. `bun test` fails while they differ.
- **Never write a second definition.** Another document or skill names the term and links
  to the section or to the skill. This also applies to instructions outside this
  repository.
- **Link nothing relative inside the section.** The built skill is installed without
  `docs/`, so such a link would break there. The build refuses it.
- **Treat a changed meaning as a Design decision.** The three methods and the
  instructions of other repositories rely on these words. Record the reason in
  [Design](Design.md#define-the-work-terms-in-one-glossary), name the change in the
  changelog and raise the plugin's version.
- **Define the pantry's parts in [Component names](#component-names)**, not in the
  glossary. The skill reaches every project of a user, and most of those names mean nothing
  there. The text may mention the three methods, because they are installed with it.

### Record decisions in the Design

- `Design.md` says what was decided, why, with which evidence, and what speaks against it.
  Explanations describe how things are. When a decision changes the behavior, update both.
- Keep a measured result next to its limits. Say what was not tested.
- Update the [component tables](References.md#components) in the same change that closes
  an issue.

### Names and explanations

- Use the document labels in [Choose a document](#choose-a-document) exactly.
  Do not introduce alternatives such as Recipes for How-to user guides or
  Architecture for Explanations.
- Use the [component names](#component-names) consistently. Define a component
  before using its name in instructions. Do not invent synonyms for variation.
- In Explanations, state what each component is, why it exists, what it receives
  or produces, and how it connects to other named components. Use concrete verbs
  such as reads, creates, calls, validates, and writes.
- A sentence listing undefined technical nouns is not an explanation. Use a
  specific input, action, and result when the relationship is otherwise unclear.
- Use task headings in How-to user guides. Introduce unfamiliar terms in the
  opening explanation, rather than expecting readers to know them from a title.
- Describe implemented behavior. Mark future plans explicitly and keep migration
  history in migration instructions and the changelog.

### Links and examples

- Link the relevant word or phrase within its paragraph or table cell, as in
  "The [dev routine list](Explanations.md#dev-routines) comes from `just --list`."
- Link components to exact Explanations sections, operations to How-to user guides,
  exact inputs or settings to References, and complete setups to Examples.
- Connect the documents in both directions through useful inline links. Link
  the first useful occurrence in a section rather than every repetition.
- Do not collect ordinary cross-links in Related links callouts or generic
  further-reading paragraphs.
- Make task examples independent. Supply filenames, commands, prerequisites and
  expected results. Show a result that really occurred, and say what was shortened.
- Use invented paths. The repository is public, so an example names `/home/cook` and never
  a real person's home folder. A test checks every tracked file for home folders. Check
  names, addresses and other private details yourself.
- Use relative links with section anchors. A test checks files and anchors. Preserve
  existing published anchors when practical.

### README navigation

- Keep the root README's Documentation section as a curated navigation tree
  grouped by using the project and contributing or maintaining it.
- Keep shared contribution rules and the normal quick start in
  [Contributing](../CONTRIBUTING.md); keep detailed procedures in
  [Development](Development.md). Do not copy their command blocks into the README.
- Update incoming links in the same change when adding, moving, renaming, or
  removing a document or linked section.
- Preserve the established grouping, nesting, and presentation. Routine entry
  and destination updates are expected; redesign requires an explicit request.

### Callouts

Use sentence-case headings and `<details>` for long examples.

| Marker | Use |
| --- | --- |
| `[!TIP]` | Optional workflow advice. |
| `[!NOTE]` | Helpful background. |
| `[!IMPORTANT]` | Required prerequisite or architecture rule. |
| `[!WARNING]` | Deprecated behavior, temporary bugs, or costly operations. |
| `[!CAUTION]` | Destructive or security-relevant actions. |

Place the marker alone on its blockquote line; GitHub ignores custom titles.

### Review

- In this page, Explanations, How-to user guides, References, Examples and Development,
  keep the document-title H1 above the table of contents. Add topical H1 sections below
  it and put every H2 under one of them. List each topical H1 at the top level of the
  table of contents and every H2 exactly once beneath its H1, in document order. H3
  headings stay out of the list. A test checks this outline.
- Put a standalone `<br>` before the first topical H1 and between later H1
  sections. Do not add spacers between H2 sections. The root README, Contributing,
  Design and the changelog keep their own heading layouts.
- Review prose for undefined terms, naming drift, unsupported claims, and lists
  that fail to explain relationships. Link checks cannot judge explanation quality.
- Run the [normal checks](Development.md#run-checks) and execute changed examples.
