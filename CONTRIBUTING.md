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
   2. [Issues and roadmap](#issues-and-roadmap)
   3. [Changelog and version](#changelog-and-version)
4. [Documentation and built files](#documentation-and-built-files)
5. [Before submitting](#before-submitting)

---

<br>

# Before starting

Read the [Design](docs/Design.md) first. It explains what belongs here and what was
decided against. Check the [existing issues](https://github.com/markur4/ltcook-pantry/issues)
before starting overlapping work. Coding agents must also follow [AGENTS.md](AGENTS.md).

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

Commit the files that `bun run build` writes together with the source change. After
changing anything under `plugin/` or `.claude-plugin/`, also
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
- **Update both manifests together**: `plugin/plugin.json` and
  `plugin/.claude-plugin/plugin.json`, and `plugin/mcp.json` and `plugin/.mcp.json`.

## Issues and roadmap

Issues hold the evidence for planned work, and the
[roadmap](https://github.com/markur4/ltcook-pantry/issues/24) orders them. Keep the
[component tables](docs/References.md#components) current: update them in the same change
that closes an issue.

## Changelog and version

Describe a notable change under `[Unreleased]` in [CHANGELOG.md](CHANGELOG.md). **Raise the
version when the plugin changes**, in `package.json` and in both plugin manifests. Claude
Code keeps an installed copy while the version is the same, so `claude plugin update` does
not pick up a change that has no new version.
[Publish a version](docs/Development.md#publish-a-version) has the steps.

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
- The changelog, the version and the affected pages are updated.
- A decision that still matters after the merge stands in the [Design](docs/Design.md),
  with its evidence and its limits.
- The pull request says what was checked and what was not.
