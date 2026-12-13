# Design: LTCook Pantry

- **Status:** Draft

LTCook Pantry 🥫 holds the parts of [LTCook](https://github.com/markur4/LTCook)
that are useful without LTCook. Claude Code is the first harness it serves, and
everything reusable follows a standard that other harnesses read too.

1. [Intent](#intent)
2. [Requirements](#requirements)
3. [Architecture](#architecture)
4. [The Deliver seam](#the-deliver-seam)
5. [Design decisions](#design-decisions)
6. [What comes next](#what-comes-next)
7. [Open questions](#open-questions)

## Intent

- **Purpose:** Keep using the best of LTCook while Claude Code is the main harness.
- **Priorities:** Useful in daily work first, portable second, small always.
- **Included now:** The Design, Plan and Goal methods as skills, one plugin that
  packages them, and a seam for the Deliver tool.
- **Excluded now:** A Deliver engine, an MCP server in the plugin, changes to LTCook
  or to the dotfiles skills, and publication.
- **Never included:** LTCook's Core, Teams and Paseo interface. They are LTCook.

## Requirements

1. A component works without an LTCook installation, its database or its services.
2. A component earns its place by beating plain Claude Code on real work. A
   component that duplicates a built-in feature stays out.
3. Skills and tools contain no harness-specific behavior. Differences between
   harnesses live in thin packaging files.
4. LTCook may depend on the pantry. The pantry never depends on LTCook.
5. Tool names carry no `ltcook_` prefix.

### Acceptance criteria for the first slice

- Claude Code's plugin validator accepts the plugin and its marketplace.
- The portable manifest satisfies the published Agent Plugins 1.0.0 schema.
- No skill refers to a file outside the plugin or needs LTCook's managed features.
- Tests show that a Deliver engine cannot mutate without current approval, and
  that a real MCP client can list and call the resulting tools.

## Architecture

```text
plugin/                      What a harness installs
├── plugin.json              Agent Plugins 1.0 manifest
├── .claude-plugin/          Claude Code manifest
└── skills/                  Agent Skills, shared by both
src/
├── tools/tool.ts            Harness-neutral shape of a tool
├── deliver/seam.ts          Contract for the Deliver tools
└── mcp/server.ts            Offers tools over MCP
.claude-plugin/              Lists the plugin as a Claude Code marketplace
```

| Part | Standard | Reason |
| --- | --- | --- |
| Skills | [Agent Skills](https://agentskills.io) | The format these skills already use. |
| Tools | MCP over stdio | Claude Code, Codex and others start such servers themselves. |
| Packaging | [Agent Plugins 1.0](https://agent-plugins.org/specification) and [Claude Code plugins](https://code.claude.com/docs/en/plugins/manifest-reference) | Claude Code's documentation does not mention Agent Plugins, so both manifests sit beside one `skills/` folder. |
| Hooks and subagents | None yet | Agent Plugins 1.0 leaves them out. Add them per harness when needed. |

## The Deliver seam

[`src/deliver/seam.ts`](../src/deliver/seam.ts) separates the two parts of
Deliver that LTCook wires together:

- The **engine** knows *how* to deliver. It supplies the actions, their inputs,
  and the Git and GitHub work.
- The **host** knows *who may deliver what*. In LTCook that is a Pass approval. In
  Claude Code it can be something much simpler.

`createDeliverTools({ engine, host })` joins them into one tool per action, such
as `deliver_status` or `deliver_push`. The action names are deliberately not
fixed, because choosing them is part of the coming refactor.

### What the seam guarantees

These rules hold for every engine and host, so the refactor cannot lose them:

1. Invalid input is refused before the host is asked.
2. The host approves the action, then approves **each mutation** again. A pause
   or a changed scope stops the work at the next mutation.
3. A read action cannot pass the mutation check.
4. An unexpected error before any approved mutation is `failure`. Afterwards it is
   `unknown`, because a commit or push may have taken effect.
5. A withdrawn approval always reaches the agent, even if the engine catches it.
6. Unexpected errors from the engine or host reach the agent only as a code. Git
   errors can contain credentials.

The engine has three duties that the seam cannot check, so engine tests must:

- Await `beforeMutation` immediately before each change, one change at a time.
- Return `failure` only after confirming that nothing changed, for example when a
  pre-commit hook rejected the commit.
- Keep raw command output out of `message`.

### How LTCook's Deliver maps onto it

| LTCook today | Pantry |
| --- | --- |
| `authorize(context, action, expected, mutation)` | `host.authorize`, with `scopeId` in place of comparing bindings |
| `DeliverBinding` (Session, Pass, Task, checkout, branch) | The host's own `Scope` type |
| `status`, `diff`, `history`, `commit`, `push`, `pr`, `sync`, `verify`, `integrate`, `cleanup`, `recover` | Candidate engine actions |
| `prepare`, `publish-document`, `publish-index`, `set-lifecycle`, `abandon` | Specific to managed Passes. Keep only if you need them. |
| `records` and `save` (operation journal), repository lock | Inside the engine |

## Design decisions

### Leave Instruction Audit out

- **Context:** Instruction Audit was proposed as the first tool because Claude
  Code appeared to have no equivalent.
- **Finding:** Claude Code has `/doctor prompt-audit`. It reports contradicting
  files, missing paths and commands, and outdated prompting across `CLAUDE.md`,
  `AGENTS.md`, rules, skills, commands and subagents, then proposes edits.
  [Documentation](https://code.claude.com/docs/en/memory#audit-your-instruction-files)
- **Decision:** Leave it out under requirement 2.
- **Trade-off:** The built-in audit relies on the model and serves Claude Code
  only. LTCook's version verifies each quoted line against the file. Reconsider it
  if the built-in audit proves unreliable or another harness needs one.

### Define the Deliver seam before moving the engine

- **Decision:** Ship the contract and its tests, and leave LTCook's 3,500-line
  engine where it is. No unfinished tool is offered to agents.
- **Rationale:** The engine is about to be refactored. Moving it first would
  import Pass concepts that the refactor is meant to question.
- **Evidence to weigh:** In LTCook's pilot, Deliver and plain Git were equally
  correct, and Deliver used 4,417 to 6,904 more tokens per task. Its value has to
  come from safety or recovery, so the refactor should aim at a smaller tool.

### Let Claude Code's permission prompts approve deliveries

- **Decision:** In Claude Code, its own permission system decides whether a
  Deliver tool may run. The pantry builds no approval system for it.
- **Consequence: one tool per action.** Claude Code grants permission per MCP
  tool, and an allow rule cannot name a parameter. With a single `deliver` tool,
  allowing `status` would also allow `push`.
  [Documentation](https://code.claude.com/docs/en/permissions#mcp)
- **Consequence: one visible effect per action.** Claude Code asks before the
  call and cannot prompt again halfway. Committing, pushing, opening a PR and
  merging are therefore separate actions.
- **No prompts of its own.** Deliver never marks a tool to always ask. Whether a
  merge may proceed is up to the user's agent instructions and permission rules,
  so an approved plan can be delivered without further questions.
- **Merging in auto mode.** Auto mode's classifier allows pushes and matching pull
  requests, but by default it blocks merging a pull request that no human
  approved. A user who wants merges to proceed adds an allow rule for the merge
  tool alone. Narrow allow rules
  [stay in effect](https://code.claude.com/docs/en/permission-modes) in auto mode.
- **Trade-off:** The Claude Code host cannot tell whether a person or a saved rule
  approved the call. It adds no approval of its own. The checks before each
  mutation still stop a cancelled call, and hosts with their own approvals, such
  as LTCook, still use them fully.

### Keep the plugin in a subdirectory

- **Decision:** The plugin is `plugin/`, and the repository root is its marketplace.
- **Rationale:** Installing copies only what agents need. It also keeps a future
  plugin MCP configuration from loading as this repository's own project
  configuration.

## What comes next

1. 🔧 Choose Deliver's actions and refactor its engine behind the seam.
2. 🔎 Compare LTCook's Search, Locate and RIED with Claude Code's own search.
   Extract them only if they win.
3. 🗜️ Check whether Claude Code hooks can support output compression, LTCook's
   strongest measured result.

## Open questions

- **When do the dotfiles skills switch over?** The dotfiles `design`, `plan` and
  `goal` skills read LTCook's copies of these methods. Until one source owns the
  text, edits can drift apart.
- **Must tools run on native Windows?** Claude Code currently runs there while the
  repositories live in WSL.
