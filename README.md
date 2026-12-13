# LTCook Pantry 🥫

Ingredients for any coding agent: planning skills and tool building blocks taken
from [LTCook](https://github.com/markur4/LTCook) and made independent of it.

> [!NOTE]
> This is an early prototype. The skills are usable. The Deliver tools are a
> tested contract without an implementation, so agents are not offered them yet.

## What is inside

| Part | State |
| --- | --- |
| 📐 `design`: decide what to build, why, and whether it is feasible | Ready |
| 🗺️ `plan`: turn an agreed design into an implementation plan | Ready |
| 🎯 `goal`: pursue an objective until its stopping conditions | Ready |
| 🚚 [Deliver seam](docs/Design.md#the-deliver-seam): connect a delivery engine to an approval host | Contract only |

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

## Use it elsewhere

`plugin/` also has an [Agent Plugins 1.0](https://agent-plugins.org/specification)
manifest, and its `skills/` folder follows [Agent Skills](https://agentskills.io).
Only Claude Code has been checked so far.

## Read more

- [Design](docs/Design.md): scope, decisions and what comes next
- [Contributing](CONTRIBUTING.md): setup, checks and rules
- [Provenance](PROVENANCE.md): what came from LTCook
