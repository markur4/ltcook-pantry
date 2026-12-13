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

The Deliver tools need Node.js 22 or newer, Git 2.38 or newer, and the
[GitHub CLI](https://cli.github.com) for pull requests. For a repository in WSL,
install Git and the GitHub CLI inside WSL.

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

## Use it elsewhere

`plugin/` also has an [Agent Plugins 1.0](https://agent-plugins.org/specification)
manifest, and its `skills/` folder follows [Agent Skills](https://agentskills.io).
Only Claude Code has been checked so far.

## Read more

- [Design](docs/Design.md): scope, decisions and what comes next
- [Contributing](CONTRIBUTING.md): setup, checks and rules
- [Provenance](PROVENANCE.md): what came from LTCook
