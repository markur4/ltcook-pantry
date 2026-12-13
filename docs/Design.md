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
- **Included now:** The Design, Plan and Goal methods as skills, five Deliver
  tools, and one plugin that packages them.
- **Excluded now:** Changes to LTCook or to the dotfiles skills, and publication.
- **Never included:** LTCook's Core, Teams and Paseo interface. They are LTCook.

## Requirements

1. A component works without an LTCook installation, its database or its services.
2. A component earns its place by beating plain Claude Code on real work. A
   component that duplicates a built-in feature stays out.
3. Skills and tools contain no harness-specific behavior. Differences between
   harnesses live in thin packaging files.
4. LTCook may depend on the pantry. The pantry never depends on LTCook.
5. Tool names carry no `ltcook_` prefix.

### Acceptance criteria

- Claude Code's plugin validator accepts the plugin and its marketplace.
- The portable manifests satisfy the published Agent Plugins 1.0.0 schemas.
- No skill refers to a file outside the plugin or needs LTCook's managed features.
- Every Deliver change asks its host first. Refusing the first one changes nothing
  in the checkout, the remote or the pull request. Refusing a later one stops
  there, and a local merge that was started is undone, unless something else was
  staged in the meantime.
- The packaged server works on a repository in WSL when Windows starts it.

## Architecture

```text
plugin/                      What a harness installs
├── plugin.json              Agent Plugins 1.0 manifest
├── .claude-plugin/          Claude Code manifest
├── mcp.json, .mcp.json      Start the server, once per format
├── server/pantry.mjs        MCP server, built from src/
└── skills/                  Agent Skills, shared by both
src/
├── tools/tool.ts            Harness-neutral shape of a tool
├── deliver/
│   ├── seam.ts              Contract for the Deliver tools
│   ├── engine.ts            The five actions
│   ├── checkout.ts          Local Git facts and commits
│   ├── github.ts            Pull requests through the GitHub CLI
│   └── run.ts               Runs commands here or inside WSL
└── mcp/                     Offers tools over MCP, and starts the server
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
as `deliver_status` or `deliver_push`.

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
  Only undoing its own unfinished merge, including the switch back, needs no new
  approval.
- Return `failure` only after confirming that nothing changed, for example when a
  pre-commit hook rejected the commit.
- Remove credentials from command output before putting it in `message`.

### How LTCook's Deliver maps onto it

| LTCook today | Pantry |
| --- | --- |
| `authorize(context, action, expected, mutation)` | `host.authorize`, with `scopeId` in place of comparing bindings |
| `DeliverBinding` (Session, Pass, Task, checkout, branch) | The host's own `Scope` type |
| `status`, `commit`, `push`, `pr` | The same actions |
| `integrate`, `cleanup`, `recover` | `merge`, which cleans up and can be repeated after an interruption |
| `diff`, `history`, `sync`, `verify` | Left out. Plain Git and the repository's own checks do this. |
| `prepare`, `publish-document`, `publish-index`, `set-lifecycle`, `abandon` | Left out. They serve managed Passes. |
| `records` and `save` (operation journal) | Left out. Each action looks at the actual state first, so it can be repeated. |
| Repository lock | Calls to one server run one after another |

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

### Write a small Deliver engine instead of moving LTCook's

- **Decision:** Five actions in about 1,000 lines. LTCook's engine, with about
  3,200 lines of operations, stays where it is.
- **Evidence:** In LTCook's pilot, Deliver and plain Git were equally correct, and
  Deliver used 4,417 to 6,904 more tokens per task. The tools therefore focus on
  rules that agents otherwise have to remember.

| Action | The rule it keeps |
| --- | --- |
| `status` | Branch, changes, pull request and checks in one answer |
| `commit` | Only the named paths. Unsigned only when the signer is known to be broken, never after a hook failure, a timeout, a refusal or an unknown signing error. Names any file the repository's hooks added. |
| `push` | Never forces, refuses the target branch, and confirms what arrived |
| `pr` | One pull request per branch, opened only for a pushed commit |
| `merge` | Only the commit that was verified, always with a merge commit, then cleanup |

- **Local merges:** A repository without a remote has no pull request, so `merge`
  merges locally. With a remote it always uses the pull request.
- **Trade-off:** The tools know nothing about verification or review. The agent
  must pass the verified commit to `merge`, and its instructions say what
  "verified" means. Failed checks are shown by `status` but do not block a merge,
  unless GitHub's branch protection does.

### Run Git where the repository lives

- **Context:** Claude Code can run on Windows while the repositories, the signer
  and the SSH setup live in WSL.
- **Decision:** For a `\\wsl.localhost` path, the server runs Git and `gh` inside
  that distribution. The server itself needs only Node.js on either side.
- **Consequence:** The GitHub CLI must be installed and logged in inside WSL.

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
- **Rationale:** Installing copies only what agents need. It also keeps the
  plugin MCP configuration from loading as this repository's own project
  configuration.

## What comes next

1. 📏 Compare Deliver with plain Git on real work, and drop actions that do not help.
2. 🔎 Compare LTCook's Search, Locate and RIED with Claude Code's own search.
   Extract them only if they win.
3. 🗜️ Check whether Claude Code hooks can support output compression, LTCook's
   strongest measured result.

## Open questions

- **When do the dotfiles skills switch over?** The dotfiles `design`, `plan` and
  `goal` skills read LTCook's copies of these methods. Until one source owns the
  text, edits can drift apart.
- **Which license texts must ship with the server?** `pantry.mjs` contains the MCP
  SDK, Zod and their dependencies. Add their notices before publishing.
