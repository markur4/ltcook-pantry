# Contributing to LTCook Pantry

These conventions apply to human contributors and coding agents. Start here for
the normal contribution workflow. Use [Development](docs/Development.md) for
detailed procedures.

<br>

---

### Table of Contents

1. [Before starting](#before-starting)
2. [Quick start](#quick-start)
3. [Working conventions](#working-conventions)
   1. [Rules](#rules)
   2. [Issues and backlog](#issues-and-backlog)
   3. [Changelog and version](#changelog-and-version)
4. [Documentation and built files](#documentation-and-built-files)
5. [Before submitting](#before-submitting)

---

<br>

# Before starting

Read the [Design](docs/Design.md) first. It explains what belongs here and what was
decided against. Check the [existing issues](https://github.com/markur4/ltcook-pantry/issues)
and the [backlog](BACKLOG.md) before starting overlapping work. Coding agents must also follow
[AGENTS.md](AGENTS.md).

---

<br>

# Quick start

Install [Bun](https://bun.sh) at the version named in `package.json`, then run:

```shell
bun install --frozen-lockfile
bun run build
bun run check
bun test
```

The Python checks that `just check` runs need [uv](https://docs.astral.sh/uv/) as well. The first
run creates `.venv` from `uv.lock`.

Commit the files that `bun run build` writes together with the source change. After
changing anything under `plugin/`, `.claude-plugin/`, `.codex-plugin/` or `.agents/`, also
[check the packaging](docs/Development.md#check-the-packaging).

---

<br>

# Working conventions

## Rules

- **Prove a new component first.** Compare it with plain Claude Code in the
  [evals](evals/README.md), and record the result in
  [evals/RESULTS.md](evals/RESULTS.md).
  [Add a component](docs/Development.md#add-a-component) says when to keep it.
- **List every lost feature before a port or a rewrite**, and remove nothing without the
  owner's explicit consent. The [Design](docs/Design.md#list-every-lost-feature-before-a-port)
  says why.
- **Never depend on LTCook.** LTCook may depend on this repository.
- **Keep skills self-contained.** Link only to files inside `plugin/`.
- **Define a work term once**, under
  [Domain terminology](docs/Explanations.md#domain-terminology). The `glossary` skill is
  built from it. The [sync policy](docs/README.md#keep-the-glossary-and-its-skill-in-sync)
  is strict, and a test enforces it.
- **Name and describe tools for the model that chooses them.** Follow
  [Add or change a tool](docs/Development.md#add-or-change-a-tool).
- **Record copied material** in [PROVENANCE.md](PROVENANCE.md). The build writes the
  licenses of bundled packages itself, and it stops for a package without a license text.
- **Use invented paths.** The repository is public, so an example names
  `/home/cook` and never a real person's home folder. A test checks every tracked file
  for home folders. Check names, addresses and other private details yourself.
- **Update all manifests together**: `plugin/plugin.json`, `plugin/.claude-plugin/plugin.json`
  and `.codex-plugin/plugin.json`. The servers stand in `plugin/mcp.json`, in `plugin/.mcp.json`
  and once more in `.codex-plugin/plugin.json`.

## Issues and backlog

Issues hold the evidence for planned work, and [BACKLOG.md](BACKLOG.md) orders it. Open an
issue with the [Work item form](.github/ISSUE_TEMPLATE/work-item.yml). An issue from the command
line uses the fields of the form as headings, in the same order: Problem, Expected outcome and
Evidence. Issues are public, so leave out secrets, private names and absolute paths.

- **Order the backlog by the intended execution.** Deferred work stays at the end, with an
  observable event under "Revisit when". An entry does not authorize anyone to start.
- **Give each selected issue one short entry** in the format below. Evidence and discussion stay
  in the issue.
- **Remove the entry in the change that closes its issue.** Update the
  [component tables](docs/References.md#components) in the same change. When a change resolves
  only a part, shorten the entry to what is left.
- **Close a component issue with a result** from the [evals](evals/README.md), or with a recorded
  decision not to build it. "It seems better" closes no issue.

```markdown
<a id="issue-NUMBER"></a>

## PRIORITY / EFFORT [TYPE] - _Short problem title_

- **Problem:** What happens today, and why it matters.
- **Expected outcome:** What would change, or which question would be answered.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/NUMBER
```

An issue that was triaged has one label of each kind, and its backlog entry repeats them:

| Kind | Labels |
| --- | --- |
| Priority | `priority/P1` as soon as possible, `priority/P2` before the next milestone, `priority/P3` later |
| Effort | `effort/E1`, `effort/E2`, `effort/E3`. **E1** needs several Passes. **E2** needs one Pass of its own. **E3** is small and clear and joins a related Pass. The [pantry's glossary](docs/Explanations.md#issues-and-pull-requests) says how to choose. |
| Type | `type/bug`, `type/bug-risk`, `type/feature`, `type/code-smell`, `type/docs-drift`, `type/tooling`, `type/security`, `type/question` |

Three more labels are independent of these: `accepted` marks selected work, `needs info` a
missing fact, and `Deferred` work that is kept for later.

## Changelog and version

**Raise the version when the plugin changes**, in `package.json` and in all three plugin manifests.
Claude Code keeps an installed copy while the version is the same, so `claude plugin update`
does not pick up a change that has no new version.
[Publish a version](docs/Development.md#publish-a-version) has the steps.

[CHANGELOG.md](CHANGELOG.md) follows [Keep a Changelog](https://keepachangelog.com/en/2.0.0/)
and [Semantic Versioning](https://semver.org/spec/v2.0.0.html):

- **Give each version its own section**, headed `## [X.Y.Z] - YYYY-MM-DD`. A test compares the
  newest one with `package.json`. A change that raises no version goes under `[Unreleased]`, and
  the next version takes it over.
- **Describe what users or contributors notice.** Leave out refactors and test-only changes.
- **Use the six categories with their emojis.** `[Unreleased]` keeps all of them, and a version
  keeps only those with an entry. 🐛 Fixed is for defects of a published version.
- **Begin a breaking entry with `**Breaking:** 💥`.** Say who is affected and what they have to do.

The headings have no links that compare versions, because the repository has no Git tags.

---

<br>

# Documentation and built files

Update the documentation in the change that makes it wrong. Pick the owning page with
[Choose a document](docs/README.md#choose-a-document) and follow the
[documentation rules](docs/README.md#documentation-rules).

Edit the source of a [built file](docs/Development.md#built-files), never the file itself.

---

<br>

# Before submitting

- The [checks](docs/Development.md#run-checks) pass, and the built files are committed.
- The changelog, the version, the backlog and the affected pages are updated.
- A decision that still matters after the merge stands in the [Design](docs/Design.md),
  with its evidence and its limits.
- The pull request says what was checked and what was not.
