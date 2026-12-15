# <img src="plugin/assets/icon-128.png" alt="" width="40" align="top"> LTCook Pantry 🥫

<img src="docs/assets/let-them-cook-graffiti-jam.webp" alt="Let Them Cook: graffiti lettering surrounded by monsters coding on laptops">

Ingredients for any coding agent: planning skills and tool building blocks taken
from [LTCook](https://github.com/markur4/LTCook-classic) and made independent of it.

> [!NOTE]
> This is an early prototype.

## What is inside

| Part | State |
| --- | --- |
| 📐 `design`: decide what to build, why, and whether it is feasible | Ready |
| 🗺️ `plan`: turn an agreed design into an implementation plan | Ready |
| 🎯 `goal`: pursue an objective until its stopping conditions | Ready |
| 🚚 [`deliver_*`](docs/Design.md#write-a-small-deliver-engine-instead-of-moving-ltcooks): commit, push, open pull requests and merge by fixed rules | Ready, [kept after a trial on real pull requests](docs/Design.md#keep-all-five-deliver-tools) |
| 🌳 [`worktree_*`](#give-a-branch-its-own-worktree): create a worktree at one agreed place, and remove it only when nothing is lost | Ready, not compared with plain Git |
| 🧭 [`dev_routines_list`](#see-the-repositorys-dev-routines): show the repository's dev routines before the agent writes a script | Ready, [helps Haiku 5.5 and, in a small test, Sonnet 5.5](evals/RESULTS.md) |
| 🔬 [`file_inspect`](#read-a-large-structured-file-or-document): read one value or section of a large JSON, YAML, TOML or Markdown file | Ready, [fewer characters than Read or Grep in 7 of 8 tasks](evals/RESULTS.md#file-explorer-on-real-files-2026-12-15) |
| 🌐 [`web_search`, `web_fetch`, `web_content`, `web_verify`](#search-and-read-the-web): search through your own SearXNG, read pages as Markdown and check quotes | Ready, compared only through the research subagent |
| 🔎 [`web-researcher`](#research-a-question-with-checked-quotes): a Claude Code subagent that answers with quotes found in the pages | Ready, [as correct as Claude Code's subagent with `WebFetch` in 9 questions, for less than half the cost](evals/RESULTS.md#web-research-subagent-2026-12-15) |

The tools need Node.js 22 or newer and Git 2.38 or newer. Pull requests need the
[GitHub CLI](https://cli.github.com), and recipes need [`just`](https://just.systems).
For a repository in WSL, install them inside WSL. The web tools need podman or Docker,
inside WSL on Windows, or the address of a SearXNG instance in `PANTRY_SEARXNG_URL`.
Without either, the server leaves them out.

On macOS and Linux, and for a repository in WSL, every command gets the `PATH` of
your interactive shell. A program that your terminal finds, for example one from
Homebrew, is therefore found by the tools too. A repository on Windows itself keeps
the `PATH` that Windows gives it.

## Use it in Claude Code

Install it from GitHub:

```shell
claude plugin marketplace add markur4/ltcook-pantry
claude plugin install pantry@ltcook-pantry
```

> [!NOTE]
> The desktop app on Windows does not put `claude` on the `PATH`. It brings its
> own `claude.exe` below `%LOCALAPPDATA%\Claude-Data`. Search that folder for the
> newest `claude.exe` and use its full path in place of `claude` in every command
> of this section.

This installs the plugin for your user. The desktop app then loads it in every new
session. According to the Claude Code documentation, the terminal and the VS Code
extension read the same settings, and cloud sessions do not get a plugin that is
installed for a user.

The install, the check and the update below were tested with Claude Code 2.1.345
in the desktop app on Windows, with a repository in WSL.

To try a checkout for one session without installing anything:

```shell
claude --plugin-dir ./plugin
```

The skills appear as `/pantry:design`, `/pantry:plan` and `/pantry:goal`. If you
already have personal skills with those names, both versions are listed. The three
skills share one [glossary](plugin/skills/design/references/glossary.md), which
defines work terms such as Pass and Task. Point your own instructions to it instead
of copying it.

### Check that it loaded

1. Run `claude plugin list`. It names `pantry@ltcook-pantry` with its version and
   the state `enabled`.
2. Start a new session in a repository that has a justfile or package scripts. A
   session that was already open has the plugin once it is resumed.
3. Ask the session which command runs the checks. It can answer from the list of
   dev routines that the plugin put into its context, without calling a tool.
4. Ask which pantry tools it has. It names the five `deliver_*` tools and
   `dev_routines_list`.

### Update it

```shell
claude plugin marketplace update ltcook-pantry
claude plugin update pantry@ltcook-pantry
```

The plugin's `version` decides. While it stays the same, `plugin update` keeps the
installed copy. With a new version it replaces the copy, and the next session
loads it. So far only the first case is tested: both commands ran, and the plugin
stayed at 0.2.0.

### Let deliveries run without prompts

Claude Code decides whether a Deliver tool may run. To allow all of them, add this
rule to `permissions.allow` in your Claude Code settings:

```json
"mcp__plugin_pantry_pantry__deliver_*"
```

Name a single tool instead, such as `mcp__plugin_pantry_pantry__deliver_merge`, to
allow only that one.

### Deliver while your SSH key or signer does not answer

A key agent such as 1Password can wait for an approval that nobody sees. Deliver
then stops with a message that says so, and the agent can choose another way:

- `deliver_push` with `via: "gh"` pushes to GitHub with the login of the GitHub CLI.
- `deliver_commit` with `unsigned: true` commits without a signature.

Deliver uses neither unless the call asks for it. The remote keeps its address, and
Git keeps its own login settings. For a pull request, `deliver_pr` and
`deliver_merge` always use the GitHub CLI's login.

### Give a branch its own worktree

Two agents that share a checkout change files under each other. A worktree gives a
branch its own folder. The pantry has two tools for this:

- `worktree_create` fetches, then creates the branch from the newest target branch. The
  worktree lies at `~/_WORKTREES/<repository>/<branch>`. To use another root, set
  `AGENT_WORKTREES` to an absolute path.
- `worktree_remove` removes a worktree and its local branch once the branch is merged. It
  refuses when a file is uncommitted or when the session runs there. Git would delete
  ignored files such as `.env` without a word. The tool names them and waits for a call
  that names them too. What can be rebuilt, such as `node_modules`, goes without a question,
  and so does a type folder such as `feat/` that the removal leaves empty.

`worktree_create` does not move the session. Claude Code's `EnterWorktree` can switch to the
new folder and asks you first.

Claude Code makes its own worktrees, for `claude --worktree` and for `EnterWorktree`, below
`.claude/worktrees/` in the repository. The plugin leaves that alone. To give them the same
place and rules, add these two hooks to `~/.claude/settings.json`:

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
- **Remove:** the same rules as `worktree_remove`. When the hook refuses, it prints the
  reason on standard error, and the worktree stays where it is. `ExitWorktree` cannot check
  a worktree that a hook made, so it asks to discard changes before it removes one.
- **Path:** the hooks call the server in the pantry's marketplace copy, because its path
  stays the same across versions. That path belongs to Claude Code and may change.
- **Time:** the fetch waits at most 30 seconds, but Git may need longer for a large
  checkout. The timeouts above leave room for that.

> [!WARNING]
> With these hooks, Claude Code no longer copies the files that `.worktreeinclude` names,
> because a hook replaces Claude Code's own way completely.

### See the repository's dev routines

A dev routine is a command that the repository keeps for a recurring job: a `just`
recipe, a package script or a script in `agents/dev/`.

Agents remember nothing from earlier sessions. Without help they write a new
script for a job that a dev routine already does. The plugin therefore puts the
list of dev routines into the context when a session starts, resumes, is cleared
or is compacted:

```text
Dev routines in this repository. Check here before you write a script.
justfile, run with: just <recipe>
    clean  # Remove build artifacts and caches.
    lock *ARGS  # Create the lock file.
    [Checks]
    check
    test
    eval: (evals/justfile)
        eval all
        eval probe name
package.json, run with: bun run <script>
    dev, check, test, build
agents/dev/, run with: agents/dev/<file>
    probe.sh  # Measure how long the server takes to start.
Refresh or filter this list with the dev_routines_list tool.
```

- **Sources:** `just` recipes with their groups and modules, the `scripts` of
  `package.json`, and the scripts in `agents/dev/`.
- **Modules:** A recipe in a module has its complete name, so `eval all` runs with
  `just eval all`. The heading names the file that defines the module's recipes.
- **Subfolders:** A session that starts below the root of a Git checkout gets the dev
  routines of its own folder first, then those of the root.
- **Safe to read:** The list comes from `just --list`. No recipe runs, and `.env`
  stays unread.
- **Size:** A long list first loses its comments, then its parameters. It stays
  below 6,000 characters.
- **WSL:** For a repository in WSL the list also names the command that reaches it
  from a Windows session.
- **The tool:** `dev_routines_list` returns the same list on request and takes a
  `filter`. It only reads, so you can allow it with
  `mcp__plugin_pantry_pantry__dev_routines_list`.

A repository without dev routines adds nothing to the context.

### Read a large structured file or document

`file_inspect` reads JSON, YAML, TOML and Markdown files with fewer characters than
Read. A file under 4,000 characters comes back whole, without line numbers. A larger
JSON, YAML or TOML file comes back as an overview, then the agent fetches what it needs:

```text
uv.lock: TOML, 563 lines, 68,358 characters. Read one value with path, written like the keys below: a.b[0], ["a.b"], list[name=value].
version: 1
revision: 3
requires-python: ">=3.13"
package: [36 items]
  [0]:
    name: "annotated-doc"
    version: "0.0.6"
    source:
      registry: "https://pypi.org/simple"
    …
```

- **`path`** reads one value: `scripts.build`, `jobs.test.steps[0]`,
  `packages["node_modules/yaml"].version`, an item of a list by a field, as in
  `package[name=pydantic].version`, or every key with `*`, as in `jobs.*.runs-on`.
  A larger value comes back as an overview of its own.
- **`section`** reads one Markdown section by its heading. A long document without it gets
  no heading map, because a Grep for `^#` lists the headings in fewer characters.
- **Editing** still needs Read first, as Claude Code requires.
- **Measured:** fewer characters than Read or Grep in 7 of 8 tasks on real files
  ([results](evals/RESULTS.md#file-explorer-on-real-files-2026-12-15)). It only reads, so
  you can allow it with `mcp__plugin_pantry_pantry__file_inspect`.

### Search and read the web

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
Engines that did not answer: duckduckgo (CAPTCHA)
```

- **`web_fetch`** reads a page and turns its HTML into Markdown with
  [Defuddle](https://github.com/kepano/defuddle), without menus and markup. With `find`, it
  returns only the lines that contain the words, with two lines around each.
- **`web_content`** reads a stored answer on from an offset, or finds words in it. The
  server keeps the newest 50 answers, `s1` and so on for searches and `p1` and so on for
  pages, until it stops.
- **SearXNG starts itself.** Without `PANTRY_SEARXNG_URL`, the first search starts the
  container `pantry-searxng` with podman, or with Docker when podman is missing, and waits
  for it. It answers only on `127.0.0.1:8890`. On Windows it runs in WSL: in the
  repository's distribution, or else in the default one. The first start downloads the
  image, which can take a minute. After a restart, the next search starts it again.
  `podman rm -f pantry-searxng` removes it.
- **Your own instance:** set `PANTRY_SEARXNG_URL` to its address. Its settings must allow
  the JSON format in `search.formats`.
- **Some sites turn programs away**, for example with HTTP 403. The answer says so, and
  another source from the search helps.
- **`web_verify`** checks up to ten quotes against stored pages, word for word. It ignores
  case, punctuation, Markdown and line breaks. A quote that is not there shows its longest
  part that is.
- All four only read, so you can allow them, for example with
  `mcp__plugin_pantry_pantry__web_search`.

### Research a question with checked quotes

The subagent `pantry:web-researcher` answers a question from the web. It searches, reads
the pages, checks every quote with `web_verify`, and answers with each fact's address and
its quote. It leaves out what it could not check. Claude Code starts it when a question
needs sources, or when you ask for it.

- **Measured:** on Haiku 5.5 it answered 9 of 9 questions, as Claude Code's
  general-purpose subagent did, for 7.5 instead of 17.9 ct
  ([results](evals/RESULTS.md#web-research-subagent-2026-12-15)).
- It runs on Haiku and uses only the four web tools. Its search step needs SearXNG, as
  `web_search` does.

### Add a language server for common names

The pantry has no tool that finds symbols, because Claude Code's own search does this
well for distinctive names. For a name like `get`, text search returns mostly wrong
places. A language plugin gives Claude Code the real references. Anthropic's
[guide](https://code.claude.com/docs/en/plugins/code-intelligence) lists the plugin and
the program that each language needs.

> [!NOTE]
> The TypeScript plugin needs the program `tsserver`, which TypeScript 7 no longer ships.
> With TypeScript 5.9.3 in its place, the language server found 1 of 16 references in a
> project that uses TypeScript 7. TypeScript 7's own language server found all 16
> ([comparison](docs/Design.md#leave-the-file-outline-and-locate-to-claude-codes-own-search)).

## Use it in Codex

Codex reads the same marketplace as Claude Code:

```shell
codex plugin marketplace add markur4/ltcook-pantry
codex plugin add pantry@ltcook-pantry
```

Both commands also succeed when the pantry is already installed. `codex plugin list`
then names `pantry@ltcook-pantry` as installed and enabled. The skills appear as
`pantry:design`, `pantry:plan` and `pantry:goal`, and `codex mcp list` shows the
pantry's server.

To update it:

```shell
codex plugin marketplace upgrade ltcook-pantry
codex plugin add pantry@ltcook-pantry
```

These commands were tested with Codex 0.171 on Linux. Two things are not tested yet:
an update to a new version, and a call to a pantry tool from Codex.

## Use it in Pi

```shell
pi install git:github.com/markur4/ltcook-pantry
```

Pi clones the repository and runs `npm install` in it. It loads the three skills as
`design`, `plan` and `goal`; call one with `/skill:design`. Pi gives skills no plugin
prefix. When `~/.agents/skills` holds a skill with the same name, Pi kept that one in
a test, and according to its documentation it warns about the collision.

To update it:

```shell
pi update git:github.com/markur4/ltcook-pantry
```

Tested with Pi 1.3.0 on Linux. Installed from GitHub, this version loaded the three
skills, which Pi's RPC mode listed without a prompt, and `pi list` named the package.
The update command also ran.

## What each harness gets

| Part | Claude Code | Codex | Pi |
| --- | --- | --- | --- |
| `design`, `plan` and `goal` skills | `/pantry:design` and so on | `pantry:design` and so on | `/skill:design` and so on |
| Deliver, worktree, file and web tools, and `dev_routines_list` | Yes | Server configured, tool calls untested | No |
| Dev routine list at session start | Yes | Not tested | No |
| `web-researcher` subagent | Yes | No | No |
| LTCook icon | Named in the manifest for Anthropic's plugin directory, documented as its only reader. The MCP server also announces the small icon. Display is not tested | Logo, composer icon and brand color, read by the Codex 0.171 app server. UI display not checked | No |

The session-start hook is a Claude Code file. Another harness can print the same
list by starting `node plugin/server/pantry.mjs session-start` in the repository.

`plugin/` also has an [Agent Plugins 1.0](https://agent-plugins.org/specification)
manifest, and its `skills/` folder follows [Agent Skills](https://agentskills.io).

## Read more

- [Components](docs/Components.md): every part of the pantry, every tool of LTCook, and what is planned
- [Design](docs/Design.md): scope, decisions and what comes next
- [Contributing](CONTRIBUTING.md): setup, checks and rules
- [Provenance](PROVENANCE.md): what came from LTCook
- [Third-party notices](plugin/THIRD_PARTY_NOTICES.md): the packages inside the server
