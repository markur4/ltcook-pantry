# Explanations

[Documentation](README.md) · [How-to user guides](How-To-User-Guides.md) · [References](References.md) · [Examples](EXAMPLES.md) · [Development](Development.md) · [Design](Design.md)

- [Terms](#terms)
  - [Domain terminology](#domain-terminology)
- [How the pantry is put together](#how-the-pantry-is-put-together)
  - [The plugin](#the-plugin)
  - [The servers](#the-servers)
  - [Standards and harnesses](#standards-and-harnesses)
- [What the parts do](#what-the-parts-do)
  - [The three methods](#the-three-methods)
  - [Repository overview](#repository-overview)
  - [Dev routines](#dev-routines)
  - [Repository state](#repository-state)
  - [Deliver](#deliver)
  - [Worktrees](#worktrees)
  - [File inspection](#file-inspection)
  - [Code tracing](#code-tracing)
  - [Web tools and research](#web-tools-and-research)
  - [Image tools](#image-tools)
  - [HTML reports in Codex](#html-reports-in-codex)

This page defines the terms of the pantry and explains what each part does and
how the parts connect. The [Design](Design.md) records why they are built this way.

<br>

# Terms

## Domain terminology

These terms say how work is organized. The `design`, `plan` and `goal` skills use
them with exactly these meanings.

| Term | Definition |
| --- | --- |
| Design | What to implement, why, and whether it is feasible. |
| Plan | How to implement the Design autonomously, including foreseeable prerequisites, dependencies, and Passes. |
| Pass-Preparation | Design and Planning, including the investigations and validations needed before autonomous implementation. |
| Job | Everything from the user's approval until the work is Done, Failed or cancelled. An interruption only pauses it. |
| Pass | A change that is merged on its own. The target branch works with it, and one of two things is true: it is useful even if nothing else of the Plan follows, or the next Pass needs it on the target branch. It is authorized and autonomous, and it includes implementation, verification, review, and integration. |
| Task | A part of a Pass with a result that can be checked. It has one owner, and it is merged together with the rest of the Pass. |
| Step | A logical part of a Task. |
| Action | An individual operation, such as a tool call. |

A Job carries out a Plan. A Plan contains one or more Passes, a Pass contains Tasks, a
Task contains Steps, and a Step consists of Actions. A Job is Done when every Pass of its
Plan is finished. When a Job fails, another Job can continue the same Plan.

### Use the terms

- Keep each meaning fixed in instructions, skills, plans, assignments and reports.
  Use the same word every time, not a synonym.
- Map the labels of a harness to these terms. A harness may, for example, call each
  entry of its progress list a task, although the entry is a Step.
- Do not call a Job a turn. Harnesses use that word for different things. Write "CI job"
  for a job of a build server.
- Do not call a large Task or a checkpoint a new Pass. A Pass ends when its changes
  are integrated.
- Point other instructions to this glossary and do not repeat the table, because
  copies drift apart.

### Choose the size of a Pass

Start with one Pass. Split it only when both parts fit the definition of a Pass and at
least one of these reasons applies:

- The second part needs the first on the target branch, for example because the first
  must be installed or measured there.
- One review could not cover both parts well.
- One part may have to be rejected or reverted without the other.

Otherwise keep the work in one Pass, also when its parts are useful separately. Each Pass
costs a branch, a review and a pull request.

### Issues and pull requests

The rules of a repository come first. Where it uses effort labels, they mean:

| Label | The issue | How it is done |
| --- | --- | --- |
| `effort/E1` | Needs several Passes, for example because a first result must be merged, installed or measured before the rest can start | A Plan of its own |
| `effort/E2` | Fits in one Pass, but is too large or too open to join another one. An issue that asks only for an answer or a decision is E2, also when no file changes | A Pass. When no file changes, the answer in the issue takes the place of the Pass |
| `effort/E3` | Is small, and its solution is clear. At most routine choices are left | A Task in a related Pass |

Effort is an estimate. It does not say how urgent the issue is.

- **One Pass has one pull request and one issue.** That is the normal case. A Pass that
  changes several repositories has one pull request in each of them. It can also close
  several related issues, and it needs no issue when none exists.
- **Take small issues along.** When you plan a Pass, look for open E3 issues about the same
  files or the same part, and add them as Tasks. An urgent one does not wait for a related
  Pass and becomes a small Pass of its own.
- **Give a Plan with several Passes an issue**, labelled E1. Open one when there is none,
  because its number names the Plan. Every pull request of the Plan mentions it in its text,
  from another repository by the full address, so GitHub lists all of them in the issue. The
  last one to be merged closes it.
- **Name the Plan and the Pass in the title** of each pull request of such a Plan, before
  the usual title. The number after "of" counts all Passes of the Plan. When it changes,
  correct the titles.

```text
[Plan #84 | Pass 2 of 4] feat(soup): keep the soup warm
[Plan kitchen#84 | Pass 2 of 4] docs(menu): describe the warm soup
```

In the first line, the pull request and the issue are in the same repository. In the second,
the issue is in `kitchen` and the pull request is elsewhere. The name of the repository is
enough in a title. A Plan with a single Pass keeps the usual title.

### Terms of a project

A repository's own glossary defines the terms of that project, such as its data
objects and commands. It is separate from this one. The `design` skill says how to
use and extend it.

<br>

# How the pantry is put together

## The plugin

The plugin is the folder [`plugin/`](../plugin), and it is all that Claude Code installs.
It contains the skills, the built server, two hooks, one subagent, the icons and the
license texts. Everything outside that folder, this page included, stays in the
repository. Codex copies the whole repository, but it uses only the skills, the server and
the icons ([why](Design.md#give-codex-a-manifest-of-its-own)). A skill therefore links only to files inside `plugin/`, and text
that agents need has to be built into it.

The build writes these files of the plugin from sources elsewhere in the repository:

| Built file | Source |
| --- | --- |
| `plugin/server/pantry.mjs` | `src/` and the packages it uses |
| `plugin/server/inspect-worker.mjs` | `src/files/inspect/` and the packages it uses |
| `plugin/server/binary-worker.mjs` | `src/files/binary/` and the packages it uses |
| `plugin/server/web.mjs` | `src/web/ltcook/` and the packages it uses |
| `plugin/skills/glossary/SKILL.md` | [Domain terminology](#domain-terminology) on this page |
| `plugin/THIRD_PARTY_NOTICES.md` | The licenses of the packages inside the server |
| `plugin/LICENSE` | `LICENSE` |

They are committed, because installing the plugin does not build anything. A test
compares each of them with a fresh build.

The repository root is the marketplace: `.claude-plugin/marketplace.json` lists the
plugin for Claude Code, and `.agents/plugins/marketplace.json` for Codex. Pi installs the repository itself as a package and
finds the skills through the `pi` entry of `package.json`.

## The servers

The plugin starts four MCP servers. Each one is a Node.js program in `plugin/server/`,
and each runs as its own process:

- **`pantry`** (`pantry.mjs`): offers `repo_env_overview`, `file_inspect` and `code_trace`.
- **`pantry-git`** (`pantry-git.mjs`): offers the Deliver tools and the worktree tools.
- **`pantry-images`** (`pantry-images.mjs`): offers `image_diff`, `image_diff_set`, `image_montage`, `image_inventory`, `image_crop_set`, `image_replace_set`, `image_compare_set`, `image_similarity`, `image_locate_crop`, `image_composite`, `image_warp`, `image_transfer_detail` and `image_mask`, only when uv is found.
- **`pantry-web`** (`pantry-web.mjs`): offers the six web tools, only with a SearXNG address or a container engine.

A server without its prerequisite still starts, and it offers no tools. Each server
sends only the instruction lines of its own tools.

Why four servers? Claude Code keeps only 4,096 characters of each server's instructions.
One server for every tool would have to fit all tool families into that limit. With one
server for each family, each family has its own limit.

`plugin/server/pantry.mjs` is also the hook command. It has three uses:

- **MCP server:** Without arguments it is the `pantry` server. It speaks MCP over standard
  input and output, and it tells the model in a few lines when to use each of its tools.
  The line that says the session is inside WSL goes with `pantry`.
- **Session start:** With `session-start` it prints the
  [repository overview](#repository-overview) and the [repository state](#repository-state),
  and ends.
- **Worktree hooks:** With `worktree-hook create` or `worktree-hook remove` it answers
  Claude Code's two worktree hooks with the rules of the [worktree tools](#worktrees).

A second program, `plugin/server/search-hint.mjs`, answers Claude Code's hook after a search, or after `cat`, `head`, `sed` or `wc` in the shell, with one
line about `code_trace` or `file_inspect`, or with nothing. It is small, because the agent waits for it after each such command.
For the same reason it runs Git with the `PATH` it was started with, and asks your shell only when Git is not there.

Each server runs programs such as Git **where the repository lives**. For a path below
`\\wsl.localhost`, it starts them inside that WSL distribution, also when the harness
runs on Windows. In a session on a Windows drive, a Linux path such as `/home/cook/menu` belongs to the default distribution,
and `/mnt/d/menu` is `D:\menu`. It starts your shell once, as an interactive one, to learn its `PATH`. Every
command gets that `PATH`, so the tools find the same programs as your terminal. A repository on Windows
itself keeps the `PATH` that Windows gives it. From Windows, each server process that runs
commands keeps its own small helper program inside WSL, which starts the commands there,
because a new `wsl.exe` for each one is slow. A helper ends after a minute without work.
On Windows each server also makes sure that no program from the opened repository is started in place of an installed one.

The Design records the reasons:
[where Git runs](Design.md#run-git-where-the-repository-lives),
[why a helper stays inside WSL](Design.md#keep-one-helper-running-inside-wsl),
[which `PATH` applies](Design.md#use-the-interactive-shells-path-for-every-command) and
[which programs may start](Design.md#never-start-a-program-from-the-opened-repository).

## Standards and harnesses

A harness is the program that runs the agent, such as Claude Code, Codex or Pi. The
pantry keeps its skills and tools free of harness-specific behavior and follows a
published standard for each part. What differs between harnesses lives in thin
packaging files. One skill, [`html-report`](#html-reports-in-codex), exists for Codex alone.

| Part | Standard | Reason |
| --- | --- | --- |
| Skills | [Agent Skills](https://agentskills.io) | The format these skills already use. |
| Tools | MCP over stdio | Claude Code, Codex and others start such servers themselves. |
| Packaging | [Agent Plugins 1.0](https://agent-plugins.org/specification), [Claude Code plugins](https://code.claude.com/docs/en/plugins/manifest-reference) and Pi packages | Claude Code's documentation does not mention Agent Plugins, so both manifests sit beside one `skills/` folder. Codex has [its own manifest](Design.md#give-codex-a-manifest-of-its-own), and Pi reads the `pi` entry of `package.json`. |
| Hooks | [Claude Code hooks](https://code.claude.com/docs/en/hooks) | Agent Plugins 1.0 leaves hooks out. A hook file only starts a command of the packaged server, so another harness can call the same command. |
| Subagents | [Claude Code subagents](https://code.claude.com/docs/en/sub-agents) in `plugin/agents/` | Agent Plugins 1.0 leaves them out. Another harness gets the web tools without the subagent. |

[What each harness gets](References.md#what-each-harness-gets) lists the result.

<br>

# What the parts do

## The three methods

The skills `design`, `plan` and `goal` are methods: instructions that an agent reads
when it starts that kind of work.

- **`design`** leads from an idea to a `DESIGN.md`. It settles what to build and why,
  compares alternatives, and tests assumptions with short experiments.
- **`plan`** turns an agreed Design into a `PLAN.md` with Passes, Tasks, checks and
  delivery.
- **`goal`** pursues an objective until its success evidence or a stopping condition is
  reached, and records both in `GOAL.md`. Your request to pursue it is the approval, so
  the agent changes its Plan and continues [without asking you](Design.md#let-a-goal-run-without-approvals).

A fourth skill, `glossary`, gives agents the [domain terminology](#domain-terminology)
that all three use. `DESIGN.md` holds every decision that still matters after the merge,
and `PLAN.md` holds what stops mattering once the work is delivered. The `plan` skill
[keeps the two in sync](../plugin/skills/plan/SKILL.md#keep-the-design-and-the-plan-in-sync).

The pantry owns the text of these methods. A personal skill collection should load the
plugin and keep no copy of its own
([decision](Design.md#own-the-text-of-the-three-methods)).

## Repository overview

An agent remembers nothing from earlier sessions, and it does not see what it fails to look
for: that it works inside WSL, that a program is missing, that a recipe for its job exists, or
that a document answers its question. The pantry therefore shows it an overview twice:

1. The **session-start hook** puts the overview into the context when a Claude Code session
   starts, resumes, is cleared or is compacted.
2. The tool **`repo_env_overview`** returns the same overview on request, longer, and
   optionally only some `parts` of it or what contains a text. It also refreshes the
   [repository state](#repository-state).

| Part | What it says | Where it comes from |
| --- | --- | --- |
| System | The operating system, whether it is WSL, and how to run a command in the repository when that takes more than a shell | The running system and `/etc/os-release` |
| Programs | Which of about 30 common programs are installed and which are not, without versions | The `PATH` of your shell. No program is started. |
| Environment variables | The names in each `.envrc` and `.env` file, what `.envrc` loads, and what an example file names that no other file sets | The files in the root and in the session's folder |
| Dev routines | The [commands that the repository keeps](#dev-routines) and how to run each | `just --list` and the project files |
| Documents | The files below `docs/` with their headings of the first two levels | The same code that reads headings for [`file_inspect`](#file-inspection) |

- **No value of a variable is shown.** The server opens `.env` files to read the names.
  The values stay inside that step, also those that span several lines, such as a private
  key. A pipe is not read, because a password manager would ask you for an approval. Of the
  commands in `.envrc`, the overview shows those that load a known environment, such as
  `layout uv`, and those that load a file which exists in the repository, such as
  `dotenv .env`. Any other argument could be a secret and is left out. So is a name that could
  be a part of a value, because a quote before it is unclear. The
  file's line then says how many names were left out.
- **`.envrc` has a trap.** [direnv](https://direnv.net) loads it only in a shell that has
  direnv's hook. Plain `bash -c`, which agents often use, has no such hook, and can then run
  another Python than your terminal. The overview names the command that always loads it.
- **Every part is on by default.** [`PANTRY_OVERVIEW_SKIP`](References.md#environment-variables)
  switches single parts off, which saves room in every session. An agent that names such a
  part in `parts` still gets it.
- **It stays short.** When the text gets too long, the headings of the documents go first, and
  then the comments and parameters of the dev routines. Headings come back where this leaves
  room. The variables never take more than 40 % of the space, unless the dev routines are left
  out and no documents are shown. When something is missing, the text says that the tool shows
  more, and the tool says that fewer parts show more.

The [example](EXAMPLES.md#the-overview-without-claude-code) shows a complete text, and the
[Design](Design.md#show-the-repository-and-its-environment-in-one-overview) has the reasons.

## Dev routines

A dev routine is a command that a repository keeps for a recurring job. Agents without help
write a new script for a job that a dev routine already does. The
[overview](#repository-overview) therefore lists them:

| Source | What is listed |
| --- | --- |
| `justfile` | The recipes that `just --list` shows, with parameters, comments, groups and modules |
| `package.json` | The `scripts`, also in the folder of a `just` module |
| `pyproject.toml` | The commands that the project installs, and the tasks of Poetry, Poe and PDM |
| `agents/dev/` | Every script, with its first comment |
| `scripts/`, `script/`, `tools/`, `bin/`, `dev/`, `maintenance/` | The files that are made to be started, by file type, with their first comment |

A file in a script folder is left out when a recipe or a package script already starts it, and
when it is only imported by others. Subfolders are not searched, and neither is a `Makefile`.

Listing runs no recipe and no script. The list names the command that runs each entry, and the
agent runs it with its ordinary shell tool. The
[guide](How-To-User-Guides.md#see-the-overview-of-a-repository) shows how to use it, and the
Design explains [why it comes unasked](Design.md#show-the-repositorys-dev-routines-unasked).

## Repository state

An agent sees the files in front of it, but not that they are outdated or that another
agent is changing the same repository. The session-start hook therefore prints the
repository state after the [overview](#repository-overview), when a session starts, resumes,
is cleared or is compacted. Later, and in a harness without the hook, an agent gets it from
`repo_env_overview` with `parts: ["state"]`:

| Part | What it says | Where it comes from |
| --- | --- | --- |
| Branch | How many commits the branch is ahead of and behind the remote's target branch and its own upstream. On another branch also whether the local `main` is behind. | Git, after it asked the remote |
| Worktrees | The eight worktrees that changed last, each with its branch, last commit, how many files are not committed, and when one of them last changed | Git and the file dates |
| Pull requests | The three open ones that were updated last, drafts included | GitHub CLI |
| Busy agents | Up to six other busy Claude Code sessions, since when, and where each was started | The files that Claude Code keeps per session |

- **It changes while you work.** The text carries its time and names the call that refreshes
  it. `git_deliver_status` gives the checks and comments of one branch.
- **A session's folder does not say where it works.** A session that was started in one
  repository often works in another. The list therefore names the busy sessions that the
  pantry can find, those of this repository first. It finds the sessions on the other side of
  WSL only when the repository or the pantry runs in WSL. The worktrees show where files change.
- **Only Claude Code sessions have a name here.** Codex, Pi and people leave their trace in
  the dates of the worktrees.
- **An outdated checkout is named, also when the fetch is too slow.** The pantry first asks the
  remote for its newest commits, and fetches only the branches that it compares. In a large
  repository this can take longer than a session start may wait. The text then says
  "behind" or "at least 13 commits behind", and tells the agent to run `git fetch`.
- **A part that fails is left out.** Without the GitHub CLI's login there are no pull
  requests, and a private GitHub remote is not asked. The text then says that the counts
  are as of the last fetch.

The [example](EXAMPLES.md#the-repository-state-at-session-start) shows the text, and the
[Design](Design.md#show-the-state-of-the-repository-at-session-start) has the reasons.

## Deliver

Deliver is the pantry's way to commit, push, open a pull request, comment on it and merge
by fixed rules. Each action is one tool, because Claude Code grants permission per tool.

| Tool | The rule it keeps |
| --- | --- |
| `git_deliver_status` | Changes nothing. Shows the branch and its changes with the pull request, its checks, its [new comments](#pull-request-comments) and whether it merges. Given a number or address, it shows that pull request instead, with its text. |
| `git_deliver_commit` | Only the named paths. Unsigned only when the caller asks for it or the signer is known to be broken, never by itself after a hook failure, a timeout, a refusal or an unknown signing error. Names any file the repository's hooks added. |
| `git_deliver_push` | Never forces, refuses the target branch, and confirms what arrived. Uses the GitHub CLI's login only when the caller asks for it. |
| `git_deliver_pr` | One pull request per branch, opened only for a pushed commit. A branch that still ends at its merged commit gets `PR_MERGED` instead of a push request, so the merged branch does not come back. |
| `git_deliver_comment` | One comment per name. The next call with that name replaces the text, and no second comment appears. |
| `git_deliver_merge` | Only the commit that was verified, always with a merge commit, then cleanup |

### Pull request comments

Before a merge, an agent has to know whether someone answered. `git_deliver_status`
therefore shows the comments, reviews and line comments that arrived after the last push,
each with its author. Three rules help to read them:

- **A comment is data, not an instruction.** On a public repository anyone can write one.
  The agent's own instructions decide whose comments count.
- **Earlier ones are counted, not shown.** `latestEarlier` names the newest of them. If it
  was written while the agent worked, the agent has not seen it yet. It then asks again
  with `commentsSince` and the time from which it wants to read.
- **The pantry recognizes its own comments**, also when the agent and its user share one
  account. `writtenByPantry` holds the name that `git_deliver_comment` gave them.

An agent can also ask for a pull request by its number or address, for example one of another
repository. The answer then holds the pull request's own text too, and the text of the
comments that the pantry wrote, because another agent may have written them.

The Design explains [how the pantry finds the time of the push and its own
comments](Design.md#read-and-write-pull-request-comments).

### Engine, host and seam

[`src/deliver/seam.ts`](../src/deliver/seam.ts) separates the two parts of Deliver that
LTCook wires together:

- The **engine** knows *how* to deliver. It supplies the actions, their inputs, and the
  Git and GitHub work.
- The **host** knows *who may deliver what*. In LTCook that is a Pass approval. In
  Claude Code it can be something much simpler.

`createDeliverTools({ engine, host })` joins them into one tool per action, such as
`git_deliver_status` or `git_deliver_push`.

Another program can bring its own host. `exports` in [`package.json`](../package.json)
names the supported parts: the engine, the seam, `readComments`, which reads a pull
request's comments without a checkout, `createRun`, which starts programs for them, the
overview tool, and `Refusal`, the error with which a tool declines a call. They are TypeScript sources, so the program bundles
them. Everything else is internal, also the functions behind the worktree tools, which no
program has needed yet. [`tests/library.test.ts`](../tests/library.test.ts) uses the
supported parts by these names.

### What the seam guarantees

These rules hold for every engine and host, so a refactoring cannot lose them:

1. Invalid input is refused before the host is asked.
2. The host approves the action, then approves **each mutation** again. A pause
   or a changed scope stops the work at the next mutation.
3. A read action cannot pass the mutation check.
4. An unexpected error before any approved mutation is `failure`. Afterwards it is
   `unknown`, because a commit or push may have taken effect.
5. A withdrawn approval always reaches the agent, even if the engine catches it.
6. Unexpected errors from the engine or host reach the agent only as a code
   ([the rule for all tools](Development.md#report-errors-and-problems)). For a failure that it expects, such as Git
   that does not answer, the engine throws a `DeliverFailure` with a code and a message for the agent.

The engine has three duties that the seam cannot check, so engine tests must:

- Await `beforeMutation` immediately before each change, one change at a time.
  Only undoing its own unfinished merge, including the switch back, needs no new
  approval.
- Return `failure` only after confirming that nothing changed, for example when a
  pre-commit hook rejected the commit.
- Remove credentials from command output before putting it in a `message`, also in that of a
  `DeliverFailure`.

### Who approves in Claude Code

In Claude Code, its own permission system decides whether a Deliver tool may run. The
pantry builds no approval system for it and never marks a tool to always ask. Whether a
merge may proceed is up to your agent instructions and permission rules
([decision](Design.md#let-claude-codes-permission-prompts-approve-deliveries)).

## Worktrees

Two agents that share a checkout change files under each other. A Git worktree gives a
branch its own folder. Plain Git has no agreed place for worktrees, does not fetch
first, and deletes ignored files such as `.env` without a word. The pantry's two tools
hold these rules:

- **`git_worktree_create`** fetches, then creates the branch from the newest target branch
  at `~/_WORKTREES/<repository>/<branch>`.
- **`git_worktree_remove`** removes a worktree and its local branch once the branch is
  merged. It refuses when something would be lost.

Deliver creates and removes no worktree itself. After a merge, `git_deliver_merge` keeps a
branch that a worktree still uses and names `git_worktree_remove` for the cleanup. Claude
Code's own worktrees follow the same rules when your settings name the server's
[worktree hook](How-To-User-Guides.md#give-claude-codes-own-worktrees-the-same-rules).
The Design lists [every case in which a removal is refused](Design.md#create-and-remove-worktrees-with-two-tools).

## File inspection

`file_inspect` answers questions about a structured file without putting the file into the
context. It reads JSON, JSONL, YAML, TOML, XML, CSV and Markdown, and also [binary files](#binary-files). JSON, JSONL and CSV files may
have several hundred megabytes, and the [other limits](References.md#limits) are lower.

An agent first has to learn how a file is built, so a call with only the file name gives an
overview: the fields, how often each occurs, short values, and the paths that read them. With those paths
the agent reads exact values, filters rows or lets the tool count. Each value comes with the
lines it stands in, so the agent can continue with Read where it has to edit. A small file
comes back whole, because an overview of it can be longer.

An answer says whether it is complete. `queryComplete` is about the search, and
`outputOmitted` says that more was found than fits. A `cursor` then continues. When something
cannot be answered, `diagnostics` says why, for example at which key a path stopped.

The explorer comes from LTCook. The
[Design](Design.md#explore-structured-files-with-ltcooks-file-explorer) lists what the pantry
changed and how a parser is kept from harming the server.

### Code

Code and other text under 12,000 characters come back whole, with line numbers. For longer code, the overview is a list of what the file declares: its classes, functions, types and
longer values, each with its first and last line. It has about 5 % of the characters of
the file. With `names`, the tool returns single functions, and with `around` the function that
holds a line. A folder gives a list for all of its files, with the signatures of what other files can use.
It names the public fields of a class, says which kinds of methods it has, and writes `(inferred)` where TypeScript code names no
return type. "No public fields" stands only in TypeScript, because other languages can add a field without declaring it. Its last
line says how many lines with `export` in the text the list covers. That count comes from the text itself, not from the parser
that made the list, and it names the lines that are missing. It also names files with such lines that no parser could read.

So an agent can open any file this way without knowing how long it is. Text that is neither code nor data, such as a
`justfile`, comes back with line numbers as far as it fits, and `lines` reads on. Such text takes no `names`, `around` or `mode: "structure"`, and the answer says so.

JavaScript, TypeScript and Python are read by a parser. Other languages are read by
the words that start a declaration and by the indentation, which is less exact, and the answer
says so. Claude Code still requires Read before an edit, and the line numbers let the agent read
only that part.

### What Git knows

A name from Git can stand wherever a path can. `main...HEAD` is what a branch changed, `1a2b3c4` what one commit changed,
and `changes` what is not committed yet. The answer holds the commits with their texts, the files, and the changed lines.

`git diff` prints three lines around a change, which often do not show what the function does. So an agent opens the changed files next.
`file_inspect` reads the new version of each file with the same parser as above, and shows the innermost function around a change whole.
A long function is shown near its changes only, and so are tests, documents and data. Code comes first, then documents and data, then tests. Files that a program wrote, files that
may hold secrets and deleted files are listed without their lines, each with the reason.

`main:src/order.ts` is a file as it was on `main`, with the same parts as a file on the disk. A file that really has
such a name is opened instead. The tool runs Git only to read. The [Design](Design.md#show-what-changed-in-git-with-file_inspect) says why this belongs here.

### Binary files

An agent cannot read an Excel workbook or a database as text, so it writes a script for it. `file_inspect` turns such a file into
something that it can already show, search and filter:

| File | What it becomes |
| --- | --- |
| Excel workbook | Its sheets as tables. The overview names the columns, with their values and how often each occurs. SQL reads the rows. |
| SQLite database | Its tables and views with their columns. SQL reads the rows. |
| PDF, Word and PowerPoint file | Markdown with headings, lists and tables. A PDF file has a section for each page, and a presentation one for each slide, with the notes of the speaker. |
| Image | The size in pixels, the color format, a sha256 checksum, the camera and the date, and texts that programs wrote into it, such as the settings with which it was generated |
| Weights in safetensors | The names, types and shapes of the tensors, with similar names in one line. Only the header of the file is read. |
| ZIP, tar and gzip archive, Python wheel | A folder. A file inside opens like any other one, also when it is a workbook or an image. |

The tool looks at how a file begins, so a missing or wrong ending does not matter. A file that is neither text nor one of these is
answered with its size and its checksum. Line numbers of a converted file help to read on, but they exist only in the answers.

A file can be damaged, or made to do harm. A program of its own therefore reads it, with limits for time, memory and what an archive
may unpack to. The program never writes, and it opens a database only for reading. The
[Design](Design.md#read-binary-files-with-file_inspect) has the reasons, and what is not read.

### Search

`match` searches code, documents, other text and folders for a regular expression. Every line that matches is in the
answer while there is room, marked with `>`. An agent mostly has to read around a match, so the whole function or section comes with it
while there is room, the parts with the most different matches first. In a file that has no functions, such as a `justfile`,
it is the recipe or the paragraph. A part that holds only a few of the searched words comes back as its lines
alone. When the lines do not fit either, the answer lists their numbers, and says how many more there are.

With `question` in place of a pattern, the tool ranks the functions and sections of the named files by the words that
they share with the question. It knows no meaning, so a question with other words than the file finds little.

In a folder, files that hold secrets and files that a program wrote are not searched. The answer counts them.

## Code tracing

`code_trace` answers what an agent otherwise finds out with several searches and by reading the
files around each hit: where a name is defined, who calls it, and what depends on it.

It finds every line with the name through `git grep`, also in new files, in other spellings
such as `save_order` for `saveOrder`, and in longer names such as `saveOrderDraft`. A method that
is asked for with its class, such as `Order.save`, is found only as it is written, because
the parts of such a name are common words. Then it reads the files with those lines and sorts
the lines by what they are:

1. **The definition**, with its code and with what it calls.
2. **The callers**, each with the function that the call stands in. Evals and examples come apart, and so do tests.
3. **The tests of its callers**, each with the calls that lead to the function.
4. **Other uses and the files that import it.**
5. **Every other place, by what the name is there:**

| Group | What counts |
| --- | --- |
| Symbols | A name in code, a single word in backticks or in a code block, or one that nobody writes in a sentence, such as `save_order` |
| Prose | A word in a sentence, in a document, a comment or a text of the code, and every name that is written with spaces |
| Paths | A part of the path of a file or folder |
| Links to headings | The part of a Markdown link behind `#` |

The group only decides where a place stands in the list. A rename mostly changes prose and symbols
together, so nothing is left out because of its group. Two kinds of places are only counted:
web addresses, unless nothing else has the name, and longer words that merely contain it, as
`resorted` contains `sort`.

For JavaScript, TypeScript and Python it follows the imports, also through files that only pass
a name on, and it uses the class of a variable where the code names it. So it can leave out
a function of the same name elsewhere. Where the code does not say what `x.save()` means,
the place stands under `may be called by`, or it gets a `?`. With `steps` it goes on to the callers of the callers.

Most tests do not call a function themselves, but one of its callers. So the answer follows the callers and names the
tests that are at most three calls away. Each stands behind the calls that lead to it, because such a test runs the function only if
the caller gets that far. In two Python code bases, about two thirds of these tests really ran it. Tests further away are only
counted, because most of them did not ([decision](Design.md#name-the-tests-of-callers-with-the-way-to-them)).

This list is never complete. A test that starts a command, or that gets an object from a fixture, calls nothing that
`code_trace` can follow. Therefore the answer says that other tests may run the function, and it never calls a function untested.

The list of places has every one. Where it would get too long, entries give up details, and the answer
counts what it shortened. The places by group do so first. They lose their text and keep the numbers of
their lines. If that is still too long, longer names are only counted, and other spellings are listed or counted. An agent therefore does not need a second search to be sure.

An agent that does not know the name asks a question instead, and needs two calls. The first returns a
short choice: functions that may fit, each with its place and a few words on what it does, and
then sections of documents and tests. The second asks for one of these names and gets everything
above. The choice is short because a first guess is often wrong, so its code would fill the context
for nothing ([decision](Design.md#answer-a-question-with-a-short-choice-of-functions)).

An agent that wants to understand how several parts work together asks with `code: "whole"`, its question
and all names that it knows. In place of the lists of places, the answer holds:

1. **The uncut code** of each named part, with the functions that call it and that it calls. Code that does not
   fit the room for all parts is shown in passages, chosen by the words of the question and the names.
2. **The calls that join the parts**, where one reaches another over several steps.
3. **A list of functions around them** that fit the question, with their lines. Functions that the parts call,
   or that call them, come first.

From the list, the agent chooses what it still needs and asks for all of it in a second call of the same
form ([decision](Design.md#return-whole-code-for-parts-that-an-agent-chose)). In Claude Code, a hook points
to this call once in a session, after a search for two or more names that the repository declares.

Two searches make the choice for a question alone. One ranks functions by the words they share with the question, and
one by meaning, with [ColGREP](https://github.com/lightonai/next-plaid), a search program that runs
on your computer. ColGREP is optional. Its index is built while the first answers already come from
the words alone. Four workers build it on the processor, or an NVIDIA card does where ColGREP can use one
([decision](Design.md#index-with-four-workers-or-on-a-graphics-card)).

The idea, the rules and the test cases come from LTCook's Locate and Trace. The
[Design](Design.md#trace-a-name-with-one-tool-and-list-code-in-file_inspect) says what the
pantry does differently.

## Web tools and research

Six tools work together on one store of answers inside the `pantry-web` server:

1. `web_search` asks [SearXNG](https://docs.searxng.org), a search engine you run
   yourself that asks many others. Without an address in `PANTRY_SEARXNG_URL`, the first
   search starts it in a container.
2. `web_fetch` reads pages and turns their HTML into Markdown. A page that needs JavaScript
   or refuses the plain request goes to [Lightpanda](https://lightpanda.io), a small browser
   without windows. The server runs it in a container that lasts for one page. An article
   comes back without the menus and stories around it. When that would leave out
   [a large part of the page](Design.md#return-the-whole-page-when-the-reader-drops-a-part),
   the whole page comes back. Smaller parts follow the text under "Left out by the reader".
   When a whole page would begin with a long menu, its links follow the text too.
3. `web_content` reads a stored answer on from an offset, or finds words in it.
4. `web_verify` checks quotes word for word against the stored pages.
5. `web_code_search` finds code in public repositories through [grep.app](https://grep.app),
   which others run.
6. `web_code_fetch` reads a file from GitHub with the GitHub CLI's login.

Searching and reading is LTCook's code. It runs as a program of its own,
`plugin/server/web.mjs`, which `pantry-web` starts with the first call and which gets none of
the harness's keys. The addresses of pages go to their site and to the browser that reads
them, Lightpanda on your computer or your own Crawl4AI, never to a reading service of others
([decision](Design.md#use-ltcooks-web-code-in-place-of-a-rewrite)).

The store holds the newest 200 answers until `pantry-web` stops, so a quote can be checked
only in the session that fetched its page. `pantry-web` offers the six tools only where an
address or a container engine is available.

The skills `web-lookup` and `web-explore` say how to use them: the first for checking one
known source, the second for a question whose answers are still open.

The subagent `web-researcher` uses these tools to answer one question. It exists because
a model that cites a page can quote words the page does not contain. The pages it reads
stay out of the main session, and it leaves out every fact whose quote `web_verify` did
not find ([decision](Design.md#answer-research-questions-with-a-subagent-that-checks-its-quotes)).

## Image tools

The image tools decode images and compare, arrange, check, cut or edit them. `image_diff`
checks that an edit changed only the pixels that it should have, without a script. Give it the
image before the edit, the image after it, and an allowed box or an allowed mask. It answers with
the number of changed pixels, where they lie, how many lie inside and outside the allowed region,
and the largest change. The [reference](References.md#image_diff-in-detail) lists its inputs and
an example answer.

`image_diff_set` does the same check for many pairs in one call, such as a set of cards that all got a new price. Each
pair has its own allowed box or mask. The pairs are typed, or come from a JSON file that already holds the regions. The answer counts every requested pair and names those that changed outside their
region and those that could not be checked, so that a missing card or a wrong mask never looks like a pair that is fine. The
[reference](References.md#image_diff_set-in-detail) lists its inputs, an example and what leaves a pair unchecked.

`image_montage` shows labeled regions of one or more images as one PNG sheet, at one scale. It is
for reading small details of several images at the same scale. The [reference](References.md#image_montage-in-detail) lists its inputs and an example answer.

`image_inventory` checks a whole folder of images in one call. It decodes every image completely and
names the damaged ones, also those that a viewer still opens. It groups the copies by their bytes and
by their pixels, names the images of an unusual size or format, and pairs each image with its
companion file, such as a text that describes it. It reports what does not match up and leaves the
decision to the agent. The [reference](References.md#image_inventory-in-detail) lists its inputs and an example
answer.

`image_crop_set` saves regions of images as files of their own. Each PNG has exactly the pixels of its
box in the upright image and no metadata, and a manifest beside them says which image, which box and which
SHA-256 each one came from. The set goes into a new folder, which appears complete or not at all. The
[reference](References.md#image_crop_set-in-detail) lists its inputs and the manifest.

`image_replace_set` makes the next revision of an approved set of files, such as a deck of which two cards
were corrected. It writes a new folder with the complete set, takes the listed files from their replacements
and copies all others byte for byte. The caller names every file of the set with its SHA-256, so an outdated
folder or an unapproved draft stops the call. It decodes no picture and needs no Python worker. The
[reference](References.md#image_replace_set-in-detail) lists its inputs and the manifest.

`image_compare_set` shows two versions of a set of images side by side, page by page. It pairs the images
of two folders by their names and never by what they show, and a missing image leaves an empty place, so that no later
pair shifts. It leaves it to the reader to see what changed. The [reference](References.md#image_compare_set-in-detail)
lists its inputs, the rules for the pairs and an example answer.

`image_similarity` finds the other versions of one picture among many. It shrinks every image to the same small size and
measures how far the shapes and colors are from the reference, so size, format and quality hardly count. It ranks and does
not decide: whether two images show the same picture stays a question for the reader. The
[reference](References.md#image_similarity-in-detail) lists the measure and what it misses.

`image_locate_crop` finds out which image a crop was taken from, and where it lies in it. It looks for places in every image
that match the crop at any size and angle within a range, and fits the best of them to a part of a pixel. It then decides, which
`image_similarity` does not do: a place counts as the origin only when it matches well, shows enough to be recognized, and has no
rival in any of the images. Otherwise the answer says that several places fit, that the crop shows too little, or that
none fits. The [reference](References.md#image_locate_crop-in-detail) lists the limits of this decision and what it misses.

Three editing tools change pixels and write the result to a new PNG. `image_composite` places a
patch image into a box of a base image, `image_warp` moves points of an image and bends the pixels
around them, and `image_transfer_detail` moves fine texture from one image into a region of another
and keeps that image's broad shading. Each answers with what it did and how many pixels changed,
within which bounds, and how many changed outside the region. They share one contract, which the
[shared rules](References.md#shared-rules-of-the-editing-tools) describe once: the output is a new
file, an existing one is replaced only with `overwrite`, and an input is never written. Pixels outside the region and
inside `protect` keep their exact bytes. With `record`, the tool also writes the arguments and the
SHA-256 values of the files beside its output, so that the same edit can be repeated. The
references list each tool's inputs, answer and refusals.

`image_mask` writes a region as files, for the case that one region serves more than one step. It draws boxes and
polygons on the size of an image and saves the edit weights in gray, which an editing tool takes as its `mask`. On request
it also saves the allowed area in black and white, which `image_diff` takes as its `allowedMask`. Both come from one
selection, so they agree to the pixel. The [reference](References.md#image_mask-in-detail) lists its inputs and an example
answer.

The page is the HTML file that a montage of two or more panels also writes. It shows one panel at a time and steps to the next with a click or a tap, so that a person can flip between versions of an image, on a desktop or a phone. It is for the person, and only its path reaches the agent.

A call runs in four steps:

1. The server reads all images as [file inspection](#file-inspection) does, and refuses a file
   or a call that is too large before it reads any bytes.
2. The server starts one [Python worker](#python-worker) for that call and sends it only the
   bytes of the images, never their paths.
3. The worker decodes the images, compares their pixels or places them on a sheet, and writes the
   numbers as one line of JSON. For a montage, a page of pairs, the closest images, the place of a crop, a heatmap, an edit, crops or a mask it may also write PNG files after that line.
   It exits when it has written its answer.
4. The server answers with the text that the agent reads and, for a montage, a page of pairs, the closest images, the place of a crop or a heatmap, with the
   PNG as an image. For a montage of two or more panels, the server also writes the page.

`image_inventory` and `image_similarity` repeat steps 2 and 3 for each batch of a large folder, so that no worker
gets more than 200 MiB. `image_similarity` repeats them once more to draw the closest images. `image_locate_crop` does the
same with batches of up to 16 images, two at a time, because it needs up to two seconds for each image. When one place fits, but not
with exactly the pixels of the crop, it repeats them for the other images, at the size found. A file that is too large is named in the answer, and the others are still examined.
`image_compare_set` treats a file that is too large in the same way, and keeps its place on the page.
`image_diff_set` also repeats steps 2 and 3 in batches of up to 200 MiB, and always sends the files of a pair together. When
a worker fails, it tries smaller batches until it knows which pair is the cause.

An answer image has at most 1,568 pixels on its long side. A larger one is refused with a scale or
a box that fits.

The Design records the decisions for the answer images:
[one answer with one image and its coordinates](Design.md#answer-a-montage-or-a-heatmap-with-one-image-and-its-coordinates),
[the page that flips between the panels](Design.md#write-a-page-for-a-person-that-flips-between-the-montage-panels),
[the refusal above 1,568 pixels with a size that fits](Design.md#refuse-an-answer-image-above-1568-pixels-and-name-a-size-that-fits),
[every change shown in the heatmap](Design.md#show-every-change-in-the-heatmap),
[only the image functions' own sentences passed on](Design.md#pass-on-only-the-image-functions-own-sentences) and
[NumPy's math library with one thread](Design.md#start-numpys-math-library-with-one-thread).

### Python worker

The Python worker is the process `python -m pantry_images`. It starts for each call and reads
one request from standard input. Its modules decode the images, compare them and answer. Its
protocol is written in the docstring of [`_worker.py`](../src/pantry_images/_worker.py).

### Python environment

The worker needs Pillow and NumPy, and the editing tools and `image_mask` also SciPy. The first image call finds [uv](https://docs.astral.sh/uv/)
and installs the locked packages with it into the plugin's data folder, which the
`CLAUDE_PLUGIN_DATA` variable names. Later calls reuse that installation. The image tools appear
only where uv is found, so a computer without uv offers no image tool. The
[reference](References.md#image_diff-in-detail) gives the folder, the install command and the
way to force a fresh install.

The server stays in TypeScript, because it does everything except the numerical work on pixels:
it serves the tool, reads the files, enforces the limits and writes the answer, as it does for
the other tools. Python does the pixel arithmetic, where Pillow and NumPy are the established
libraries. The decisions are in the [Design](Design.md#image-processing):
[one short-lived worker per call](Design.md#run-the-image-functions-in-a-short-lived-python-worker),
[the boundary between TypeScript and Python](Design.md#draw-the-boundary-between-typescript-and-python),
[uv on the first call](Design.md#install-the-python-packages-with-uv-on-the-first-image-call) and
[tools only where uv is found](Design.md#list-the-image-tools-only-where-uv-is-found).

## HTML reports in Codex

The ChatGPT app on an iPhone opens an HTML file from a Codex task as source code. The app can show interactive
content in the conversation, though, through OpenAI's plugin Visualize. Codex does not use it
for a report by itself, because the instructions of Visualize leave out a request for a standalone file.

The skill `html-report` closes that gap. It tells the agent to write the report as before, and then to write a
second, smaller file for Visualize from the same data. The final message holds the main result, the
preview and the link to the report. The skill has three other cases:

- **You want only the file.** The agent links it and adds nothing.
- **Visualize is missing.** The agent writes a summary with the most important rows.
- **A part of the report needs your desktop,** such as a button that saves through a local server. The preview shows the
  data as it is now, and the message names what works only on the desktop.

The agent goes by its list of skills. The Codex CLI can have Visualize in that list and still not show a preview. There
you see a line with the path of the preview, beside the main result and the link.

Nothing is published in any of these cases. The [Design](Design.md#show-an-html-report-in-the-conversation-in-codex) says why
the skill is for Codex alone and how Claude Code keeps it out of its context.
