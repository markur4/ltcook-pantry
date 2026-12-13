# LTCook Pantry 🥫

Ingredients for any coding agent: planning skills and tool building blocks taken
from [LTCook](https://github.com/markur4/LTCook) and made independent of it.

> [!NOTE]
> This is an early prototype.

## What is inside

| Part | State |
| --- | --- |
| 📐 `design`: decide what to build, why, and whether it is feasible | Ready |
| 🗺️ `plan`: turn an agreed design into an implementation plan | Ready |
| 🎯 `goal`: pursue an objective until its stopping conditions | Ready |
| 🚚 [`deliver_*`](docs/Design.md#write-a-small-deliver-engine-instead-of-moving-ltcooks): commit, push, open pull requests and merge by fixed rules | Ready, pull requests not yet tried on GitHub |
| 🧭 [`workflows_list`](#see-the-repositorys-dev-workflows): show the repository's dev workflows before the agent writes a script | Ready, effect not yet measured |

The tools need Node.js 22 or newer and Git 2.38 or newer. Pull requests need the
[GitHub CLI](https://cli.github.com), and recipes need [`just`](https://just.systems).
For a repository in WSL, install them inside WSL.

On macOS and Linux, and for a repository in WSL, every command gets the `PATH` of
your interactive shell. A program that your terminal finds, for example one from
Homebrew, is therefore found by the tools too. A repository on Windows itself keeps
the `PATH` that Windows gives it.

## Use it in Claude Code

Try it for one session without installing anything:

```shell
claude --plugin-dir ./plugin
```

Or install it from a checkout:

```shell
claude plugin marketplace add ./
claude plugin install pantry@ltcook-pantry
```

The skills appear as `/pantry:design`, `/pantry:plan` and `/pantry:goal`. If you
already have personal skills with those names, both versions are listed.

### Let deliveries run without prompts

Claude Code decides whether a Deliver tool may run. To allow all of them, add this
rule to `permissions.allow` in your Claude Code settings:

```json
"mcp__plugin_pantry_pantry__deliver_*"
```

Name a single tool instead, such as `mcp__plugin_pantry_pantry__deliver_merge`, to
allow only that one.

### See the repository's dev workflows

Agents remember nothing from earlier sessions. Without help they write a new
script for a job that a recipe already does. The plugin therefore puts the list
of dev workflows into the context when a session starts, resumes, is cleared or
is compacted:

```text
Dev workflows in this repository. Check here before you write a script.
justfile, run with: just <recipe>
    clean  # Remove build artifacts and caches.
    lock *ARGS  # Create the lock file.
    [Checks]
    check
    test
    eval:
        all
        probe name
package.json, run with: bun run <script>
    dev, check, test, build
agents/dev/, run with: agents/dev/<file>
    probe.sh  # Measure how long the server takes to start.
Refresh or filter this list with the workflows_list tool.
```

- **Sources:** `just` recipes with their groups and modules, the `scripts` of
  `package.json`, and the scripts in `agents/dev/`.
- **Safe to read:** The list comes from `just --list`. No recipe runs, and `.env`
  stays unread.
- **Size:** A long list first loses its comments, then its parameters. It stays
  below 6,000 characters.
- **WSL:** For a repository in WSL the list also names the command that reaches it
  from a Windows session.
- **The tool:** `workflows_list` returns the same list on request and takes a
  `filter`. It only reads, so you can allow it with
  `mcp__plugin_pantry_pantry__workflows_list`.

A repository without workflows adds nothing to the context.

## Use it elsewhere

`plugin/` also has an [Agent Plugins 1.0](https://agent-plugins.org/specification)
manifest, and its `skills/` folder follows [Agent Skills](https://agentskills.io).
Only Claude Code has been checked so far.

The session-start hook is a Claude Code file. Another harness can print the same
list by starting `node plugin/server/pantry.mjs session-start` in the repository.

## Read more

- [Design](docs/Design.md): scope, decisions and what comes next
- [Contributing](CONTRIBUTING.md): setup, checks and rules
- [Provenance](PROVENANCE.md): what came from LTCook
