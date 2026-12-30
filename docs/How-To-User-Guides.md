# How-to user guides

[Documentation](README.md) · [Explanations](Explanations.md) · [References](References.md) · [Examples](EXAMPLES.md) · [Development](Development.md) · [Design](Design.md)

- [Install the pantry](#install-the-pantry)
  - [Install it in Claude Code](#install-it-in-claude-code)
  - [Check that it loaded](#check-that-it-loaded)
  - [Update it](#update-it)
  - [Run a session inside WSL](#run-a-session-inside-wsl)
  - [Install it in Codex](#install-it-in-codex)
    - [Find a tool that Codex does not offer](#find-a-tool-that-codex-does-not-offer)
    - [Give Codex fewer tools](#give-codex-fewer-tools)
  - [Install it in Pi](#install-it-in-pi)
- [Deliver changes](#deliver-changes)
  - [Let deliveries run without prompts](#let-deliveries-run-without-prompts)
  - [Deliver while your SSH key or signer does not answer](#deliver-while-your-ssh-key-or-signer-does-not-answer)
  - [Keep a report in one comment](#keep-a-report-in-one-comment)
  - [Give a branch its own worktree](#give-a-branch-its-own-worktree)
  - [Give Claude Code's own worktrees the same rules](#give-claude-codes-own-worktrees-the-same-rules)
- [Find and read](#find-and-read)
  - [See the overview of a repository](#see-the-overview-of-a-repository)
  - [Explore a large structured file](#explore-a-large-structured-file)
  - [Look into Excel, SQLite, PDF and other binary files](#look-into-excel-sqlite-pdf-and-other-binary-files)
  - [Read code in parts](#read-code-in-parts)
  - [See what changed in Git](#see-what-changed-in-git)
  - [Find who uses a function](#find-who-uses-a-function)
  - [Search and read the web](#search-and-read-the-web)
  - [Find public code](#find-public-code)
  - [Research a question with checked quotes](#research-a-question-with-checked-quotes)
  - [Add a language server for common names](#add-a-language-server-for-common-names)
  - [Read an HTML report on your phone](#read-an-html-report-on-your-phone)
- [Work with images](#work-with-images)
  - [Make a new revision of an approved set](#make-a-new-revision-of-an-approved-set)
  - [Edit one area and check it with the same mask](#edit-one-area-and-check-it-with-the-same-mask)
  - [Lighten a shadow and keep the grain](#lighten-a-shadow-and-keep-the-grain)
  - [Repeat approved edits on other files](#repeat-approved-edits-on-other-files)
- [Work with the methods](#work-with-the-methods)
  - [Design, plan or pursue a goal](#design-plan-or-pursue-a-goal)
  - [Use the work terms in your own instructions](#use-the-work-terms-in-your-own-instructions)

Each guide solves one task. The programs that the tools need are listed under
[requirements](References.md#requirements).

<br>

# Install the pantry

## Install it in Claude Code

Install it from GitHub:

```shell
claude plugin marketplace add markur4/ltcook-pantry
claude plugin install pantry@ltcook-pantry
```

> [!NOTE]
> The desktop app on Windows does not put `claude` on the `PATH`. It brings its
> own `claude.exe` below `%LOCALAPPDATA%\Claude-Data`. Search that folder for the
> newest `claude.exe` and use its full path in place of `claude` in every command
> of this guide.

This installs the plugin for your user. The desktop app then loads it in every new
session. According to the Claude Code documentation, the terminal and the VS Code
extension read the same settings, and cloud sessions do not get a plugin that is
installed for a user.

The installation and the [check](#check-that-it-loaded) were tested with Claude Code
2.1.345 in the desktop app on Windows, with a repository in WSL.

To try a checkout for one session without installing anything:

```shell
claude --plugin-dir ./plugin
```

The skills appear as `/pantry:design`, `/pantry:plan`, `/pantry:goal` and
`/pantry:glossary`. If you already have personal skills with those names, both versions
are listed.

## Check that it loaded

These steps are for Claude Code:

1. Run `claude plugin list`. It names `pantry@ltcook-pantry` with its version and
   the state `enabled`.
2. Start a new session in a repository that has a justfile or package scripts. A
   session that was already open has the plugin once it is resumed.
3. Ask the session which command runs the checks. It can answer from the
   [overview](#see-the-overview-of-a-repository) that the plugin put into its context, without
   calling a tool.
4. Ask which pantry tools it has. It names the six `git_deliver_*` tools, the two
   `git_worktree_*` tools, `repo_env_overview`, `file_inspect` and `code_trace`. The six `web_*` tools appear
   only where their [requirements](References.md#requirements) are met.

## Update it

For Claude Code, run:

```shell
claude plugin marketplace update ltcook-pantry
claude plugin update pantry@ltcook-pantry
```

The plugin's `version` decides. While it stays the same, `plugin update` keeps the
installed copy. With a new version it replaces the copy, and the next session
loads it. Both cases are tested: with an unchanged version the plugin stayed at 0.2.0,
and with a new one it went from 0.13.0 to 0.14.0 on Linux.

[Codex](#install-it-in-codex) and [Pi](#install-it-in-pi) have their own commands.

## Run a session inside WSL

The desktop app on Windows can run a session inside a WSL 2 distribution. Every command
then runs where the repository lives, without a detour through `wsl.exe`. Use this when
your repositories are in WSL.

1. Install Claude Code and the pantry **inside the distribution**, with the commands from
   [Install it in Claude Code](#install-it-in-claude-code). Install the
   [required programs](References.md#requirements) there too. The GitHub CLI has to be
   logged in there.
2. In the desktop app, start a new session and pick the distribution in the environment
   selector.
3. Choose the folder of your repository by its Linux path, for example `/home/cook/soup`.
   The overview and the tools work on the folder in which the session starts.
   In the desktop app, this start is not tested yet (see below).
4. Ask the session to run `uname`. It answers `Linux` inside WSL. Git Bash on Windows
   answers with a name that starts with `MINGW`.

> [!WARNING]
> A folder such as `\\wsl.localhost\fedora\home\cook\soup` does not prove that a session
> runs in WSL. One session with such a folder ran on Windows, although Claude Code's
> documentation says that the app reopens it inside the distribution.

The [desktop documentation](https://code.claude.com/docs/en/desktop-wsl) lists plugins as
not available in WSL sessions. In a
[test on one computer](https://github.com/markur4/ltcook-pantry/issues/56#issuecomment-7737711473),
the pantry loaded all the same, because Claude Code inside the distribution had already
installed it:

| Checked in that session | Result |
| --- | --- |
| Tools, skills and subagent of version 0.13.0 | All 13 tools, the three methods and `web-researcher` |
| Session-start hook | It ran |
| A command of ten lines with a loop, quotes, variables, pipes and a heredoc | It ran on the first attempt |
| `git`, `gh`, `node`, `bun` and `just` | Found inside the distribution |

The session had started in the home folder. `claude -p` (Claude Code 2.1.332, pantry 0.19.0),
started inside WSL directly in a small test repository, also ran a command of eight lines of
the same kind on the first attempt. It named a dev routine from the session start without a
tool call, and `git_deliver_commit` made a commit there.

**Not tested:** a desktop session opened directly in a repository, and `git_deliver_push`,
`git_deliver_pr` and `git_deliver_merge` from a session inside WSL.

A session that runs on Windows works as well. The pantry's tools then start Git inside
the distribution themselves, and the [overview](#see-the-overview-of-a-repository)
names the command that reaches it.

## Install it in Codex

Codex reads its own marketplace file in the same repository:

```shell
codex plugin marketplace add markur4/ltcook-pantry
codex plugin add pantry@ltcook-pantry
```

Both commands also succeed when the pantry is already installed. `codex plugin list`
then names `pantry@ltcook-pantry` as installed and enabled. The skills appear as
`pantry:design`, `pantry:plan`, `pantry:goal` and `pantry:glossary`, and
`codex mcp list` shows the pantry's server.

To update it:

```shell
codex plugin marketplace upgrade ltcook-pantry
codex plugin add pantry@ltcook-pantry
```

These commands were tested with Codex 0.171 on Linux, including an update from 0.13.0 to
0.14.0. The tools work on the project that the Codex session has open. This was tried with
`git_deliver_status` and `repo_env_overview`, and on Windows with `git_worktree_remove`.

### Find a tool that Codex does not offer

An agent in Codex may say that a tool such as `image_warp` does not exist, although the pantry has it. Find out where it is lost:

1. **Does the server start with it?** Run `codex mcp list`, and look for the four servers whose names begin with `pantry`.
   The image tools also need [uv](https://docs.astral.sh/uv/).
2. **Is the pantry up to date?** Look at its version in `codex plugin list`. Before 0.62.1, Codex hid tools from a model without
   tool search: `image_similarity`, `image_transfer_detail`, `image_warp` and all web tools. [Update it](#install-it-in-codex).
3. **Does only your session miss it?** Then look in `~/.codex/config.toml` for `enabled_tools` or `disabled_tools`, and start a new session.
   A running session keeps the tools of the version with which it started.

The second step is the usual cause ([why](Design.md#name-the-tools-that-codex-hides-from-a-model)). In a checkout of the pantry,
`just check-codex` prints the tools that Codex hides.

### Give Codex fewer tools

The list of all 30 tools takes 82 KB of the model's context. To shorten it, switch off a server in `~/.codex/config.toml`, and start
a new session. This leaves out the Git tools:

```toml
[plugins."pantry@ltcook-pantry".mcp_servers.pantry-git]
enabled = false
```

You can also choose single tools. With this, Codex offers `image_warp` as the only image tool:

```toml
[plugins."pantry@ltcook-pantry".mcp_servers.pantry-images]
enabled_tools = ["image_warp"]
```

## Install it in Pi

```shell
pi install git:github.com/markur4/ltcook-pantry
```

Pi clones the repository and runs `npm install` in it. It loads the skills as
`design`, `plan`, `goal` and `glossary`; call one with `/skill:design`. Pi gives skills no plugin
prefix. When `~/.agents/skills` holds a skill with the same name, Pi kept that one in
a test, and according to its documentation it warns about the collision.

To update it:

```shell
pi update git:github.com/markur4/ltcook-pantry
```

Tested with Pi 1.3.0 on Linux. Installed from GitHub, the pantry loaded the three methods,
which Pi's RPC mode listed without a prompt, and `pi list` named the package. The update
command also ran. With `glossary` the list was checked from a local checkout, where Pi
named all four skills.

<br>

# Deliver changes

The [delivery example](EXAMPLES.md#a-change-from-worktree-to-merge) shows the tools of
this section one after another.

## Let deliveries run without prompts

Claude Code decides whether a Deliver tool may run. To allow all of them, add this
rule to `permissions.allow` in your Claude Code settings:

```json
"mcp__plugin_pantry_pantry-git__git_deliver_*"
```

Name a single tool instead, such as `mcp__plugin_pantry_pantry-git__git_deliver_merge`, to
allow only that one.

## Deliver while your SSH key or signer does not answer

A key agent such as 1Password can wait for an approval that nobody sees. Deliver
then stops with a message that says so, and the agent can choose another way:

- `git_deliver_push` with `via: "gh"` pushes to GitHub with the login of the GitHub CLI.
- `git_deliver_commit` with `unsigned: true` commits without a signature.

Deliver uses neither unless the call asks for it, with one exception for the signature.
When Git reports its signer as broken, for example with `connection refused` or `no such
file or directory`, `git_deliver_commit` commits without a signature, and the result names
the signing failure. A signer that waits for an approval times out instead, and the call
stops with a message. The remote keeps its address, and Git keeps its own login settings.
For a pull request and its comments, the tools always use the GitHub CLI's login.

## Keep a report in one comment

A plan, a checklist or a report often changes while the work goes on. Ask the agent to keep
it in a comment with a name, for example:

> Post the test results as the comment "report" and update it after each run.

The agent calls `git_deliver_comment` with that name. The first call writes the comment,
and each later call replaces its text. GitHub does not display the name. After a merge the
branch is gone, so the agent names the number of the pull request.

Do not edit such a comment on GitHub, because the next call replaces it. Write a comment
of your own instead. `git_deliver_status` shows it to the agent until the next push, also
when you and the agent use the same account.

## Give a branch its own worktree

Two agents that share a checkout change files under each other. A worktree gives a
branch its own folder. The pantry has two tools for this:

- `git_worktree_create` fetches, then creates the branch from the newest target branch.
  The worktree lies at `~/_WORKTREES/<repository>/<branch>`. To use another root, set
  `AGENT_WORKTREES` to an absolute path.
- `git_worktree_remove` removes a worktree and its local branch once the branch is merged.
  It refuses when a file is uncommitted or when the session runs there. Git would delete
  ignored files such as `.env` without a word. The tool names them and waits for a call
  that names them too. What can be rebuilt, such as `node_modules`, and files without
  content go without a question, and so does a type folder such as `feat/` that the
  removal leaves empty.

`git_worktree_create` does not move the session. Claude Code's `EnterWorktree` can switch
to the new folder and asks you first.

## Give Claude Code's own worktrees the same rules

Claude Code makes its own worktrees, for `claude --worktree` and for `EnterWorktree`, below
`.claude/worktrees/` in the repository. The plugin leaves that alone. To give them the same
place and rules, add these two hooks to `~/.claude/settings.json`. The
[settings example](EXAMPLES.md#claude-code-settings-for-everyday-use) shows them together
with the other settings:

```json
{
  "hooks": {
    "WorktreeCreate": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$HOME/.claude/plugins/marketplaces/ltcook-pantry/plugin/server/pantry.mjs\" worktree-hook create",
            "timeout": 300
          }
        ]
      }
    ],
    "WorktreeRemove": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$HOME/.claude/plugins/marketplaces/ltcook-pantry/plugin/server/pantry.mjs\" worktree-hook remove",
            "timeout": 300
          }
        ]
      }
    ]
  }
}
```

- **Create:** the branch gets the worktree's name when it has the form `<type>/<words>`,
  and `claude/<words>` otherwise. It starts from the newest target branch. When the fetch
  fails, it starts from the last fetched state and says so.
- **Remove:** the same rules as `git_worktree_remove`. `ExitWorktree` cannot check a
  worktree that a hook made, so it asks to discard changes before it removes one. The hook
  still keeps a worktree with unsaved or unmerged work. Claude Code then says only that it
  could not remove it. `git_worktree_remove` names the reason.
- **Path:** the hooks call the server in the pantry's marketplace copy, because its path
  stays the same across versions. That path belongs to Claude Code and may change.
- **Time:** the fetch waits at most 30 seconds, but Git may need longer for a large
  checkout. The timeouts above leave room for that.

> [!WARNING]
> With these hooks, Claude Code no longer copies the files that `.worktreeinclude` names,
> because a hook replaces Claude Code's own way completely.

<br>

# Find and read

## See the overview of a repository

In Claude Code, the [overview](Explanations.md#repository-overview) arrives by itself when a
session starts. You can look at it in three ways:

- **Ask the agent** what it knows about the repository.
- **Let the agent call `repo_env_overview`.** The tool shows more than the session start.
  `parts: ["docs"]` shows only the documents, and `parts: ["state"]` looks again at the
  remote, the worktrees, the pull requests and the busy agents. It also takes a `filter`. With
  `docs/` it shows every document with its headings, with `oven` only the dev routines,
  variables and headings that contain this word. It only reads, except that `state` fetches the
  branches that it compares, which updates the remote-tracking branches. Allow it with
  `mcp__plugin_pantry_pantry__repo_env_overview` if you accept that fetch.
- **Print it yourself**, as in [this example](EXAMPLES.md#the-overview-without-claude-code).

To switch off parts that you do not need, name them in `PANTRY_OVERVIEW_SKIP`:
`programs`, `variables`, `routines`, `docs` or `state`. Claude Code passes on what its settings
name, for all repositories in `~/.claude/settings.json` or for one in its
`.claude/settings.json`:

```json
{ "env": { "PANTRY_OVERVIEW_SKIP": "programs,docs" } }
```

An agent that needs such a part after all still gets it by naming it in `parts`.

- **Modules:** A `just` recipe in a module has its complete name, so `eval all` runs with
  `just eval all`. The heading names the file that defines the module's recipes.
- **Subfolders:** A session that starts below the root of a Git checkout sees the dev
  routines, variables and documents of its own folder first, then those of the root.
- **Size:** The session start shows up to 7,000 characters, and the tool up to 14,000.

In a Git checkout, the [repository state](Explanations.md#repository-state) follows.

## Explore a large structured file

Ask the agent a question about the file, for example which version of a package a lock file
names. It calls `file_inspect`, which reads JSON, JSONL, YAML, TOML, XML, CSV and Markdown.

1. **Look inside.** With only `file`, a file under 4,000 characters comes back whole. A larger
   one comes back as an overview of its fields, with the paths that read them. For Markdown
   these are the headings.
2. **Read exact values** with `paths`. This call asks a lock file for one version:

   ```json
   { "file": "uv.lock", "paths": ["package[name=pydantic].version"] }
   ```

   The answer names the value, its complete path and its line:

   ```json
   {
     "file": "uv.lock",
     "format": "toml",
     "entries": [
       {
         "path": "$['package'][18]['version']",
         "selector": "package[name=pydantic].version",
         "span": { "startLine": 226, "endLine": 226 },
         "value": "2.14.3"
       }
     ],
     "queryComplete": true,
     "outputOmitted": false,
     "sampled": false,
     "returnedMatches": 1,
     "totalMatches": 1
   }
   ```

3. **Ask for more than one value** with the other inputs:

| You want | Inputs |
| --- | --- |
| Every job's runner | `paths: ["jobs.*.runs-on"]` |
| The last line of a log in JSONL | `paths: ["$[-1]"]` |
| One book in XML | `paths: ["/catalog/book[@id=\"x\"]/title"]` |
| A text anywhere in keys and values | `match: "yaml"` |
| The rows above a price, with two fields | `mode: "select"`, `paths: ["$.items[?(@.price > 10)]"]`, `fields: ["name", "price"]` |
| The same in CSV, whose values are text | also `options: { "numericColumns": ["price"] }`, and `$.rows` in place of `$.items` |
| Missing, empty and common values of a column | `mode: "profile"`, `fields: ["price"]` |
| Count, sum and mean of numbers | `mode: "aggregate"`, `paths: ["$.items[*].price"]` |
| One section of a document | `section: "Install it in Pi"` |

- **More than fits:** The answer has a `cursor`. The same call with that `cursor` goes on.
  `maxOutputTokens` allows a longer answer.
- **Files elsewhere:** The path may be absolute and lie outside the project.
- **Editing** still needs Read first, as Claude Code requires. The answer names the lines.
- **Permission:** It only reads, so you can allow it with
  `mcp__plugin_pantry_pantry__file_inspect`.
- **Size:** The [limits](References.md#limits) depend on the format. A file above them, or one
  that needs too much memory, gets an answer that says so.

## Look into Excel, SQLite, PDF and other binary files

Ask the agent what a workbook holds, how many rows of a table meet a condition, or what a PDF file says about something. It
calls `file_inspect` with the file. This is the answer for a workbook with invented orders, shortened:

```text
orders.xlsx: Excel workbook, 2 sheets
Sheet "Orders": 640 rows, 6 columns, names in row 1
  A "Order": 640 filled, 640 different: 5000 to 5639
  B "Dish": 640 filled, 5 different: soup ×139, stew ×130, pie ×127, salad ×125, bread ×119
  D "Price": 640 filled, 576 different: 4.05 to 33.98
  E "Status": 640 filled, 3 different: served ×382, returned ×132, open ×126
Read a sheet with its name, such as `<file>:Guests`. Filter, count or sort its rows with SQL in `paths`, …
```

Each sheet is a table for SQL, and `_row` is the number of the row in Excel. The answer for
`{ "file": "orders.xlsx", "paths": ["select Status, count(*) as orders from Orders where Dish = 'soup' group by Status"] }` is:

```text
orders.xlsx: Result: 3 rows
["Status","orders"]
["open",29]
["returned",32]
["served",78]
```

| You want | Inputs |
| --- | --- |
| The first 20 rows of a sheet or a table | `file: "orders.xlsx:Orders"` or `file: "cook.sqlite:cooks"`, and `limit` for up to 100 |
| Rows by a condition, counts and sums | `paths: ["select name from cooks where hours > 8"]`, for Excel and SQLite |
| A sheet whose first row holds no names | `options: { "header": false }`. The columns are then called `A`, `B` and so on. |
| One page of a PDF file, or a slide | `file: "manual.pdf#Page 5"` or `file: "menu.pptx#Slide 2"` |
| A word in a PDF, Word or PowerPoint file | `file: "manual.pdf?rye\|wheat"`. The answer names the page. |
| The parts of a document that fit a question | `question: "How long does rye bread rest?"` |
| Size, checksum and settings of a picture | `file: "loaf.png"`. To look at the picture itself, the agent opens it with Read. |
| One value from a picture | `paths: ["text.prompt[\"3\"].inputs.seed"]`, as the overview names it |
| A file inside an archive | `file: "menu.whl:menu/oven.py"`, and also one function of it with `menu.whl:menu/oven.py:bake` |
| A text anywhere in an archive | `file: "menu.whl?retry"` |

- **Names with a space, or that are also words of SQL,** need double quotes: `select "Order" from "Open orders"`.
- **A database that another program uses** can be read at the same time. When the newest changes cannot be included, the answer says so.
- **Not read:** pages of a PDF file that are only pictures, charts, OpenDocument files, `.doc`, `.xls`, `.ppt` and `.xlsb`, and binary
  files as they were in a commit.

## Read code in parts

Ask what a folder or a source file contains, or for one function. The agent calls `file_inspect`
with the folder, which lists what each file declares, with signatures and lines. This is the answer for
`{ "file": "src/worktree" }` in the pantry, shortened to two of its files:

```text
src/worktree: 5 files, 703 lines. All hold code, and Git knows no others here. Their top-level classes with their named methods, functions, types and constants are all listed, with lines.
folders.ts 66 lines
  exported functions
    10-16 isListed(checkout: Checkout, wanted: (worktree: { directory: string; branch?: string }) => boolean): Promise<boolean | undefined>
    19-29 worktreesRoot({ run, place, signal }: Checkout): Promise<string>
    36-58 withoutLinks({ run, place, signal }: Checkout, folders: readonly string[]): Promise<string[]>
  not exported: followLinks 61-66
tools.ts 102 lines
  exported functions
    45-87 createWorktreeTools({ run, inTurn }: { run: Run; inTurn: ReturnType<typeof createTurns>; }): Tool[]
  not exported: creation 12-30, removal 32-43, reported 93-98, schema 100-102
Checked against the text: the list covers all 11 lines that begin with `export`.
```

| You want | Inputs |
| --- | --- |
| A short file whole, or the signatures in a long one | `file` with a source file |
| The signatures in a short file | `file` and `mode: "structure"` |
| Up to 30 functions or methods | `file` and `names: ["hookBranch", "Order.save"]` |
| The function around a line, for example from an error message | `file` and `around: 120` |
| Exact lines | `file` and `lines: { "start": 10, "end": 40 }` |
| Only some files of a folder | `paths: ["api/**", "!tests/**"]` |
| Only declarations with a word | `match: "worktree"` and `mode: "structure"` |
| Every line with a pattern, and the function or section around it | `match: "retry\|sleep"`, also for Markdown, other text and folders |
| The parts of some files that fit a question | `question: "When does a retry stop?"` |
| Parts of several files in one call | `file: ["justfile?retry\|sleep", "src/order.ts:save,load", "src/cli.py:40-80", "docs/guide.md#Setup", "package.json:version"]` |

## See what changed in Git

Ask what a branch does, what a commit changed, or what is not committed yet. The agent calls `file_inspect` with a name
from Git in place of a path. This is the answer for `{ "file": "main...HEAD" }` in a small invented repository:

```text
main...HEAD, checkout /home/cook/pies (on hot): what HEAD changed since it left main at 4cc04140a. 1 commit, 1 file, +1 -1.

Commits, the newest first
bcee19e 2026-12-17 Cook: make the oven hotter
    It was cold.

Files
src/oven.py +1 -1

A line with + is new, and one with - is gone. The numbers are those of the new version.

--- src/oven.py +1 -1
6-9 Oven.warm
5 | 
6 |     def warm(self, to):
7 |         start = self.heat
-         self.heat = to
8 +         self.heat = to * 2
9 |         return start
10 | 
11 |     def cool(self):

This is complete. `git log` and `git diff` have nothing to add.

To see who uses what changed: code_trace {"names":["Oven.warm"]}
```

| You want | `file` |
| --- | --- |
| What this branch changed since it left `main` | `"main...HEAD"` |
| What is not committed, with new files | `"changes"` |
| What one commit changed | `"1a2b3c4"` or `"HEAD~1"` |
| Only some files of it | `"main...HEAD:src/,docs/"`, and for one commit `"HEAD -- src/,docs/"` |
| Only the commits, the files and the names of what changed | `"main...HEAD"` with `mode: "structure"` |
| A file or a function as it was | `"main:src/oven.py"` or `"main:src/oven.py:warm"` |
| The change, the old function and a document together | `["main...HEAD", "main:src/oven.py:warm", "docs/guide.md#Heat"]` |
| The same in another worktree | also `checkout: "/home/cook/worktrees/pies-hot"` |

- **What does not fit** is named at the end, together with the call that reads it.
- **Two dots or three:** `main...HEAD` shows what this branch did. `main..HEAD` compares the two
  states, so what happened on `main` since then looks undone, and the answer warns about it.
- **Secrets:** Files such as `.env` and keys are listed without their lines.
- **History of one line** and searches through the history still need `git blame` and `git log -S`.

## Find who uses a function

Ask who calls a function, what breaks when you change it, or where a flow starts. The agent
calls `code_trace`. This is the answer for `{ "names": ["blockAt"] }` in version 0.48.0 of the pantry, with the
code of the definition, five of the callers, the lines about tests and the lines of this guide left out:

```text
blockAt: 19 lines in 7 files. Also 2 lines in 2 files with another spelling or a longer name.
defined in
  src/code/code.ts:127-138 | export function blockAt( { blocks }: Code, line: number, …
called by
  src/code-trace/places.ts: insideOf
    511: blockAt(code, line, ({ kind }) => kind === 'test') ??
    512: blockAt(code, line, ({ kind }) => kind !== 'field');
imported in 5 files: src/code-trace/places.ts, src/code-trace/resolve.ts, …
prose, 1 line
  src/code/pieces.ts:104: /** Splits a range at the lines that start a block at its outermost level below `outer`. */
calls: size src/code/code.ts:140
in generated files or data: plugin/server/pantry.mjs 7 lines, plugin/server/search-hint.mjs 2 lines
```

A term works like a name of the code. Before you rename one, ask for it: the answer sorts its places into
symbols, prose, paths and links to headings. This is a part of the answer for `{ "names": ["work term"] }` in the same version:

```text
work term: 9 lines in 4 files. Also 31 lines in 14 files with another spelling or a longer name.
prose, 35 lines
  CONTRIBUTING.md:72: - **Define a work term once**, under
  docs/Development.md
    18: - [Change a work term](#change-a-work-term)
    403: ## Change a work term
  …
links to headings, 5 lines
  README.md:147: [instead of copying them](docs/How-To-User-Guides.md#use-the-work-terms-in-your-own-instructions).
  …
```

| You want | Inputs |
| --- | --- |
| Several names at once | `names: ["blockAt", "treeOf"]` |
| The commands and routes from which a function is reached | `names` and `steps: 8` |
| What a function calls, and what that calls | `names`, `steps: 3` and `follow: "calls"` |
| By which calls one function reaches another | `names: ["main"]` and `to: "save"` |
| The code of the callers too | `names` and `code: "callers"` |
| How several functions work together | `question`, `names` with all that you know, and [`code: "whole"`](#understand-how-several-functions-work-together) |
| Which tests run a function | `names: ["callsOfWsl"]`, then [check the way](#see-which-tests-run-a-function) |
| Which files import a file | `names: ["src/code/code.ts"]` |
| Code whose name you do not know | `question: "Where are old worktrees cleaned up?"`, then `names` with [one from the answer](#find-code-whose-name-you-do-not-know) |
| Places that belong to a name under other words, before you rename it | `names` and `question` |
| Where a frequent name stands, when the answer says "Too many to show every line" | `names` and `paths` with one folder |
| Only a part of the repository | `paths: ["src/**"]`, or `["!tests/**"]` to leave tests out |
| Every line that matches a regular expression, with the function around it | `lines: ["timeout\\s*=\\s*\\d+"]` alone |
| Only the first places of each list, with the number of the others | `limit: 5` |
| Only places whose line has or lacks a text | `names` and `lines: ["await", "!test"]` |
| Files first that a branch changed | `base: "origin/main"` |

- **`may be called by`**, or a `?` behind a place, means that the code does not say which function of that
  name is meant.
- **For one exact line**, Grep is shorter.
- **Search by meaning** needs `colgrep` on the `PATH`
  ([requirements](References.md#requirements)). Without it, a question is answered by its words, and
  the answer says so.
- **Permission:** It only reads, so you can allow it with
  `mcp__plugin_pantry_pantry__code_trace`.

### See which tests run a function

Ask which tests to run or to change before you edit a function. `code_trace` names the tests that call it, and
also those that only call one of its callers. This is a part of the answer for `{ "names": ["callsOfWsl"] }` in the pantry:

```text
called by
  src/tools/ran.ts: whatRan
    52: const calls = platform === 'win32' ? callsOfWsl(text) : [];
tests of its callers. Each runs it only if that caller gets to it. Other tests may run it through …
  through whatRan: tests/code-trace.test.ts: "from Windows, the commands are those that run inside WSL"
  through whatRan < readHint: tests/file-inspect-code.test.ts: "a command over several files gets one line …"
  3 tests further away. Most do not run it.
```

- **`through whatRan < readHint`** means that the test calls `readHint`, which calls `whatRan`, which calls the function.
- **Read the calls on the way** before you rely on one test. About a third of these tests stop before they reach the function.
- **The list is never complete.** A test that starts a command or uses a fixture does not show up, so run the whole suite
  before you deliver.
- **For the tests further away**, ask for one of the callers by its name.
- **Without tests:** `paths: ["!tests/**"]` leaves them out, also those of the callers.

### Understand how several functions work together

Ask how something works, and name the functions that you know. The agent calls `code_trace` with your question,
these names and `code: "whole"`. This is the answer for `takeOrder` and `heatPan` with the question "How does an
order get its dish cooked?", in a small kitchen:

```text
src/counter.ts:3-5 takeOrder
3 | export function takeOrder(dish: string) {
4 |   return cookOrder(dish);
5 | }
  calls cookOrder src/stove.ts:3

src/pan.ts:3-7 heatPan
3 | export function heatPan() {
4 |   const heat = PAN_HEAT;
5 |   const ready = heat > 100;
6 |   return ready ? heat : 0;
7 | }
  called or used by cookOrder src/stove.ts:3

Calls that join them:
  takeOrder > cookOrder > heatPan

Functions around them that fit the question, the best file first:
src/stove.ts
  3-6 cookOrder
  8-12 cleanStove

All code above is whole, so no Read is needed for it.

If you need more code, choose all names for it from the list, the callers and the calls, and give them in one call with the same question and code: "whole", up to 20 names.
```

- **The second call** has the same form, with all names that are still needed, up to 20. One call can return all of
  them, in place of one Read for each.
- **Without a question**, the answer is only the code, the callers and the calls.
- **Names can also be** settings or other texts that a function only contains, or the path of a file. A text then stands for that
  function, also in the calls that join the parts, unless only tests contain it.
- **In Claude Code**, in a Git repository, an agent that searches for several of your functions gets a hint about this call, once in a
  session.

### Find code whose name you do not know

Describe what the code does. The agent calls `code_trace` with your question and gets a short choice. It
then calls the tool again with the name that fits, and gets the code, the callers and the calls. This is a
part of the answer for `{ "question": "How is a long answer shortened so that it fits?" }` in the
pantry, without ColGREP and with 24 of its 28 places left out:

```text
Places that may fit "How is a long answer shortened so that it fits?", the best first in each list (found by words only, because ColGREP is not installed):
code
  src/files/inspect/engine.ts:1085-1096 showBeginning | Fills what is left of the answer with the beginning of a text that did not fit.
  src/code-trace/answer.ts:75-83 stepsOf | As many steps as fit.
documents
  docs/Explanations.md:397-431 Code tracing
tests and examples
  tests/code-trace.test.ts:533-549 a long list gives up details, never places, and always says so
These are guesses. Call code_trace again with a name from here, such as names: ["showBeginning"], to see its code, who calls it and what it calls. Where several share that name, add the file with paths.
```

- **The words after the name** are the first sentence of its comment. Without a comment, they are the line
  that shares most words with the question.
- **The best place is often not the first one**, so read the whole choice.
- **For more documents or tests**, name their folder with `paths`, such as `["docs/**"]`.

## Search and read the web

`web_search` asks [SearXNG](https://docs.searxng.org), a search engine you run yourself
that asks many others. It takes up to four queries in one call, returns each source with
title, address and snippet, and names the engines that did not answer:

```text
s1: 2 queries, language en.

## Claude Code SessionStart hook additionalContext
1. Hooks reference - Claude Code Docs
   https://code.claude.com/docs/en/hooks
   The additionalContext field passes a string from your hook into Claude's ... Claude Code adds a SessionStart hook's plain-text stdout to Claude's context.
…
Engines with problems: duckduckgo (blocked)
```

- **Narrow a search** with `recencyFilter`, which is `day`, `week`, `month` or `year`, and
  with `domainFilter`: `nodejs.org` keeps only that site, and `-pinterest.com` leaves one out.
- **Read all sources at once** with `includeContent`. Each source becomes a stored page.
- **`web_fetch`** reads a page, or up to five with `urls`, as Markdown without menus and
  markup. With `find`, it returns only the lines that contain the words, with two lines
  around each. `findMode: "fuzzy"` also finds words with typing errors or other accents.
  `mode: "raw"` returns what the server sent, also of a page that is too hard to turn into
  text.
- **GitHub addresses** give more than the page: the files of a repository with its README,
  or the text and comments of an issue or pull request.
- **`web_content`** reads a stored answer on from an offset, or finds words in it. For a
  search with several queries, `queryIndex` reads only one. The server keeps the newest 200
  answers, `s1` and so on for searches and `p1` and so on for pages, until it stops.
- **`web_verify`** checks up to ten quotes against stored pages, word for word. It ignores
  case, punctuation, Markdown and line breaks. A quote that is not there shows its longest
  part that is.
- **SearXNG starts itself.** Without `PANTRY_SEARXNG_URL`, the first search starts the
  container `pantry-searxng` with podman, or with Docker when podman is missing, and waits
  for it. It answers only on `127.0.0.1:8890`. On Windows it runs in WSL: in the
  repository's distribution, or else in the default one. The first start downloads the
  image, which can take a minute. After a restart, the next search starts it again.
- **Your own instance:** set `PANTRY_SEARXNG_URL` to its address. Its settings must allow
  the JSON format in `search.formats`.
- All of them only read, so you can allow them, for example with
  `mcp__plugin_pantry_pantry-web__web_search`.
- The skills `/pantry:web-lookup` and `/pantry:web-explore` guide an agent through checking
  one source and through comparing several.

### Read pages that need JavaScript

You need not do anything. A page that plain HTTP cannot read goes to Lightpanda, a small
browser that the server runs with podman or Docker.

1. The first time, the server downloads its image of 60 MB. If that takes longer than 30
   seconds, the answer says so and the download goes on. Fetch the page again in a minute.
2. Later pages take two to five seconds. Nothing keeps running between them.
3. A page with scripts and fewer than 2,000 letters is read by both. You get the browser's text
   when it is clearly longer.
4. When a script adds a part to a longer page, fetch the page with `mode: "rendered"`. That asks
   the browser at once. Plain HTTP cannot tell that such a part is missing.

A few sites let only people in, for example `observablehq.com`. The answer says so, and another
source from the search helps. For such sites you can name your own
[Crawl4AI](https://docs.crawl4ai.com), which reads with Chromium, in `PANTRY_CRAWL4AI_URL` and
its token in `CRAWL4AI_API_TOKEN`. It then reads pages in place of Lightpanda. The value `off`
turns the browser off.

### Look after the containers

```shell
podman ps --filter name=pantry-            # What runs. Lightpanda shows up only while it reads
podman logs --tail 50 pantry-searxng       # Why the search does not answer
podman stop pantry-searxng                 # The next search starts it again
podman rm -f pantry-searxng                # Removes it. The next search creates a new one
podman images docker.io/lightpanda/browser # The browser's image
```

On Windows, run these in WSL.

### Read a page in your own network

`web_fetch` refuses private addresses such as `127.0.0.1` and `192.168.x.x`, so that a web
page cannot lead an agent to your router or a local service. To allow a range, name it in
`PANTRY_WEB_ALLOW_RANGES`, for example `127.0.0.0/8` for a dev server on your computer. Inside
the browser's container, `127.0.0.1` is the container itself. So a page of your dev server that
needs JavaScript cannot be read.

## Find public code

`web_code_search` finds code in public GitHub repositories, such as real uses of a function.
It matches the characters of the query, so search for `useEffect(` and not for a question.
`repo`, `path` and `lang` narrow it, and `regex` reads the query as a pattern.
`web_code_fetch` reads a file, or some of its lines, by its GitHub address or by `repo`,
`path` and `ref`.

> [!IMPORTANT]
> The query goes to [grep.app](https://grep.app), which others run. Never put secrets or
> private code into it. `PANTRY_PUBLIC_CODE_SEARCH=off` removes both tools.

`web_code_fetch` uses the login of the GitHub CLI, so it can also read your private
repositories. Without a login it reads public files.

## Research a question with checked quotes

The subagent `pantry:web-researcher` answers a question from the web. It searches, reads
the pages, checks every quote with `web_verify`, and answers with each fact's address and
its quote. It leaves out what it could not check. Claude Code starts it when a question
needs sources, or when you ask for it.

- **Measured:** on Haiku 5.5 it answered 9 of 9 questions, as Claude Code's
  general-purpose subagent did, for 7.5 instead of 17.9 ct. Each arm ran once per
  question, so each cost is a single measurement
  ([results](../evals/RESULTS.md#web-research-subagent-2026-12-15)).
- It runs on Haiku and uses only the four web tools. Its search step needs SearXNG, as
  `web_search` does.

## Add a language server for common names

[`code_trace`](#find-who-uses-a-function) follows imports and the classes that the code names.
For a name like `get`, many places still stay uncertain, above all in Python. A language
plugin gives Claude Code the references that the compiler knows. Anthropic's
[guide](https://code.claude.com/docs/en/plugins/code-intelligence) lists the plugin and
the program that each language needs.

> [!NOTE]
> The TypeScript plugin needs the program `tsserver`, which TypeScript 7 no longer ships.
> With TypeScript 5.9.3 in its place, the language server found 1 of 16 references in a
> project that uses TypeScript 7. TypeScript 7's own language server found all 16
> ([comparison](Design.md#leave-the-file-outline-and-locate-to-claude-codes-own-search)).

## Read an HTML report on your phone

This guide is for Codex tasks that you follow in the ChatGPT app. It needs the pantry
[in Codex](#install-it-in-codex) and OpenAI's plugin Visualize on the computer that runs the task.

1. Ask Codex for the report as usual, for example: "Create an HTML report of the orders in `orders.csv`, with a summary, a
   table and a filter by status."
2. In the answer, tap a status to filter the preview. For example, tap **Late** to see only overdue orders.
   The [iPhone check](../evals/RESULTS.md#html-report-in-codex-2026-12-25) covered filtering and opening the linked file.
3. Open the linked file on your desktop when you want the complete report.

To get no preview, say that you want only the file. When Codex does not think of the preview itself, name the skill:
`$pantry:html-report`.

Without Visualize, the answer holds a summary and the most important rows. The [skill](Explanations.md#html-reports-in-codex)
publishes nothing. On an iPhone you can also open the file, tap Share and pass it to a browser.

> [!NOTE]
> Some versions of the ChatGPT app show a line with `visualize` and a file path in place of the preview
> ([Codex issue 37913](https://github.com/openai/codex/issues/37913)). Update the app then. The sentences above the preview and the
> link still tell you the main result.

<br>

# Work with images

## Make a new revision of an approved set

Use this when a few files of a delivered folder were corrected, and the next delivery must hold the
whole set with all other files exactly as approved.

1. **Keep a list of checksums when you approve a set.** Inside the folder, run
   `find . -type f -exec sha256sum {} + > ../deck.sha256`. A folder that
   [`image_replace_set`](References.md#image_replace_set-in-detail) or `image_crop_set` wrote needs no
   list, because its `manifest.json` serves.
2. **Ask for the new revision,** and name for each corrected file its replacement. For example:
   "Make a new delivery from `deck` in which `south/a.png` is replaced by `proofs/green.png`."

The agent calls the tool like this:

```json
{
  "base": "deck",
  "expected": "deck.sha256",
  "replacements": [
    { "name": "south/a.png", "file": "proofs/green.png", "sha256": "53670de7204b93d1fbff91994924dd17f2f70c86c39e750fe1118c76ca7b2099" }
  ],
  "output": "deliveries/deck-2"
}
```

`deliveries/deck-2` holds the complete set and a `manifest.json`, which is `expected` for the revision
after this one. A file of `deck` that changed since the list was made stops the call, and nothing is
written. To add, remove or rename files, do that in a folder of your own and approve it as a new set.

## Edit one area and check it with the same mask

Use this when one area serves two steps: an edit that fades in softly, and a check that nothing else changed. A single
edit needs no mask file, because [`image_composite`](References.md#image_composite-in-detail) takes `polygon`, `protect`
and `feather` itself.

The steps below change the area of a polygon in `art.png` and keep a label in it. `art-soft.png` is a changed copy of the
whole picture, 400 × 300 like `art.png`. Ask the agent for the three steps, or name the calls:

1. Make both masks with [`image_mask`](References.md#image_mask-in-detail). Look at the picture in the answer: white takes
   the edit fully, black keeps the pixel.

   ```json
   {
     "image": "art.png",
     "regions": [[[40, 30], [350, 50], [300, 260], [60, 240]]],
     "protect": [[120, 100, 200, 150]],
     "feather": 8,
     "output": "masks/weights.png",
     "binaryOutput": "masks/allowed.png"
   }
   ```

2. Blend the edit through the gray mask with `image_composite`:

   ```json
   {
     "base": "art.png",
     "patch": "art-soft.png",
     "box": [0, 0, 400, 300],
     "mask": "masks/weights.png",
     "output": "art-edited.png"
   }
   ```

3. Check the result with `image_diff` and the black-and-white mask:

   ```json
   { "before": "art.png", "after": "art-edited.png", "allowedMask": "masks/allowed.png" }
   ```

   The report says `Outside it: nothing changed.` when the edit stayed inside the area and left the label alone.

To hand a person a before-and-after picture of the edit, ask for both files in
[`image_montage`](References.md#image_montage-in-detail) with `output`, the path of a new PNG file. It gets exactly the
picture that the agent sees.

## Lighten a shadow and keep the grain

Use this when a fold or a shadow darkens a part of a scan and the texture must stay as strong as it is. A lighter color
laid over the area at half strength also halves the contrast of the grain. A brighter copy of the same picture does not:
where the edit is only partly applied, both layers carry the same grain. There is no tool of its own for this
([why](Design.md#leave-the-lift-of-a-shadow-to-a-script-and-image_composite)).

The steps below lighten the box 150, 0, 270, 320 of `letter.png` by 32 of 255 levels and keep a stamp in it.

1. Let the agent write the brighter copy with Pillow and NumPy. It adds the levels to the stored values, leaves fully
   transparent pixels alone, also their hidden color, and counts the pixels of the box that would pass 255:

   ```python
   import numpy as np
   from PIL import Image

   scan = Image.open("letter.png")  # an image in mode L, RGB or RGBA
   values = np.array(scan.convert("RGBA"), dtype=int)
   values[..., :3][values[..., 3] > 0] += 32
   print((values[0:320, 150:270] > 255).any(axis=2).sum(), "pixels are cut off")
   lighter = Image.fromarray(values.clip(0, 255).astype("uint8")).convert(scan.mode)
   lighter.save("letter-lighter.png")
   ```

   A pixel that is cut off loses its texture. When there are many, take fewer levels or protect the bright part.

2. Put the box of the brighter copy back with `image_composite`. `feather` softens the edge, and `replace` keeps the
   transparency of the scan:

   ```json
   {
     "base": "letter.png",
     "patch": "letter-lighter.png",
     "box": [150, 0, 270, 320],
     "patchBox": [150, 0, 270, 320],
     "protect": [[190, 250, 230, 290]],
     "feather": 6,
     "blend": "replace",
     "output": "letter-even.png"
   }
   ```

3. Compare both files with `image_diff` and the box as `allowedBox`. Nothing outside may have changed.

To bring in the grain of another picture instead, use
[`image_transfer_detail`](References.md#image_transfer_detail-in-detail). It keeps the shading, so it cannot lighten
anything.

## Repeat approved edits on other files

Use this when an edit is approved and the same steps are needed on more pictures, such as a badge and then paper grain on
six other cards. The records of the approved calls are the recipe, and there is no tool of its own for this
([why](Design.md#repeat-recorded-edits-with-the-tools-that-made-them)). Every editing tool writes a
[record](References.md#shared-rules-of-the-editing-tools) beside its output when you ask for `record: true`.

1. List the new files in a table, one row for each picture, with the SHA-256 that you approved:

   ```csv
   card,background,background_sha256,mask,mask_sha256
   bakery,backgrounds/bakery.png,3f1c…,masks/mask-k.png,9ab2…
   ```

   The digests find a mask that was swapped or drawn again. `sha256sum backgrounds/*.png masks/*.png` prints them.

2. Ask the agent to repeat the approved steps, and name what changes. All other files and settings stay as in the records:

   > Repeat the steps of `approved/1-badge.png.json` and `approved/2-grain.png.json` for each row of `cards.csv`, with its
   > background and its mask. First show me the plan: each step with the files that stay, the files that change and the new
   > output. Make nothing and tell me when a file that stays no longer has the SHA-256 of its record, or when the second
   > step did not start from the output of the first. Leave out a row whose files differ from the table.

3. Compare the plan with your intention, then let the agent go on. It should first repeat the approved steps with their own
   files, into a new folder. The new file then has the SHA-256 of the record, or something differs from the day of the
   approval: a file, a setting or the version of the pantry.

4. Let it call the same tools for each row, with the output of one step as the `base` of the next. Give every output a new
   name and leave `overwrite` out, also when a record has it. The tools then refuse a name that is taken. With
   `record: true`, each new file gets a record of its own, which names the files that were really used.

5. Look at the results with [`image_compare_set`](References.md#image_compare_set-in-detail) or `image_montage`. To check
   that each edit stayed in its area, use [`image_diff_set`](References.md#image_diff_set-in-detail) with one pair and one
   mask for each picture.

A repeated call gives the same bytes only for the same files. For other files, the settings are the same and the picture is
new, so it needs its own look.

<br>

# Work with the methods

## Design, plan or pursue a goal

Start a [method](Explanations.md#the-three-methods) by its name, or ask for that kind of
work and let the agent choose it:

| You want to | Claude Code | Codex | Pi |
| --- | --- | --- | --- |
| Decide what to build, and why | `/pantry:design` | `pantry:design` | `/skill:design` |
| Turn an agreed Design into Passes and Tasks | `/pantry:plan` | `pantry:plan` | `/skill:plan` |
| Pursue an objective until it is reached or stopped | `/pantry:goal` | `pantry:goal` | `/skill:goal` |

Calling `design` or `plan` does not start an implementation. A Plan needs your approval first.
`goal` is different: your request to pursue an objective is the approval, and the agent shows
its Plan and starts. It asks again only before steps such as changing the objective, removing a
feature, deleting your data, spending money or publishing. To see the Plan first, ask for a
draft of the Goal. To limit the work, name the limit, such as "at most five attempts" or
"leave the menu as it is".

The working documents `DESIGN.md`, `PLAN.md` and `GOAL.md` go where your repository prescribes
it. When it prescribes nothing, the agent chooses a place and tells you.

## Use the work terms in your own instructions

The [domain terminology](Explanations.md#domain-terminology) defines Design, Plan, Pass,
Task and the other work terms. Your own `AGENTS.md` or `CLAUDE.md` can use them without
repeating them:

1. Install the pantry in every harness that reads those instructions.
2. Name the skill `pantry:glossary` in the instructions and say when to read it. The
   [instructions example](EXAMPLES.md#instructions-that-use-the-work-terms) has a text to
   copy.
3. Remove your own table of these terms. Two copies drift apart, and an agent then works
   with whichever it read last.

An agent sees the definitions only when it opens the skill. Text in `AGENTS.md` is read in
every session, so the sentence that names the skill has to say when it is needed.
