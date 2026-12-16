# Repository conventions

Before making changes, read [Contributing](CONTRIBUTING.md) and follow its shared
conventions. Read the [Design](docs/Design.md) before you add, change or leave out a
part, because it says what belongs here and what was already decided against.

## Work terms

Design, Plan, Pass-Preparation, Job, Pass, Task, Step and Action have fixed meanings. The
`pantry:glossary` skill defines them. Read it before you plan, assign, review or report
work, and before you open an issue or a pull request. Without the plugin, read its source,
[Domain terminology](docs/Explanations.md#domain-terminology).

- **Change a term only in `docs/Explanations.md`**, then run `bun run build`. Never edit
  `plugin/skills/glossary/SKILL.md`.
- **Never define a work term a second time**, here or anywhere else. Follow the
  [sync policy](docs/README.md#keep-the-glossary-and-its-skill-in-sync).

## Project rules

- **The pantry never depends on LTCook.** LTCook may depend on the pantry.
- **A component earns its place** by a comparison with plain Claude Code. Follow
  [Add a component](docs/Development.md#add-a-component).
- **No feature disappears silently.** Removing a tool or a feature needs the owner's
  explicit consent, also after a lost comparison. A port from LTCook starts with a table of
  what it [keeps, changes and loses](docs/Design.md#list-every-lost-feature-before-a-port).
- **The repository is public.** Use invented paths and names, and no private details.
- **A merge to `main` publishes the plugin.** Raise the version when anything under
  `plugin/` changes, as [Publish a version](docs/Development.md#publish-a-version) says.
- **Built files come from their sources.** Run `bun run build` and commit both. See
  [Built files](docs/Development.md#built-files).

This is a prototype, as `PROJECT_STAGE` in the [justfile](justfile) records. Change
interfaces freely and add no compatibility layers.

## Documentation

`docs/` follows the structure of the scaffold
[buildben](https://github.com/HisQu/buildben). Pick the owning page with
[Choose a document](docs/README.md#choose-a-document) instead of adding a file, and follow
the [documentation rules](docs/README.md#documentation-rules), including the
[component names](docs/README.md#component-names).

## Verification

Run the [checks](docs/Development.md#run-checks) before you call a change done. GitHub runs them
again for each pull request. That result is advice, so report it separately.
