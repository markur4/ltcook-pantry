# Contributing

Read the [design](docs/Design.md) first. It explains what belongs here.

## Set up and check

Install [Bun](https://bun.sh) at the version named in `package.json`, then run:

```shell
bun install --frozen-lockfile
bun run build
bun run check
bun test
```

`bun run build` writes `plugin/server/pantry.mjs`, `plugin/THIRD_PARTY_NOTICES.md` and
`plugin/LICENSE`. Commit them with the source change, because installing the plugin does
not build anything. A test compares them with a fresh build.

Check the packaging after changing anything under `plugin/` or `.claude-plugin/`:

```shell
claude plugin validate --strict ./plugin
claude plugin validate --strict .
uvx check-jsonschema --schemafile https://agent-plugins.org/schemas/1.0.0/plugin.schema.json plugin/plugin.json
uvx check-jsonschema --schemafile https://agent-plugins.org/schemas/1.0.0/mcp.schema.json plugin/mcp.json
```

> [!NOTE]
> Run the two `claude` checks from the system that holds the checkout. Reading a
> WSL checkout from Windows makes the validator report ordinary directories as
> symlinks, which fails `--strict`.

## Rules

- **Prove a new component first.** Compare it with plain Claude Code in the
  [evals](evals/README.md), and record the result in
  [evals/RESULTS.md](evals/RESULTS.md). Keep it when it scores at least 0.15
  higher, or when the scores are within 0.15 and it costs at least 10 % less. Do not
  keep it when the control case gets worse by 0.15 or more. The
  [eval README](evals/README.md) has the full rule.
- **Keep the [component page](docs/Components.md) current.** Update it in the same
  change that closes an issue.
- **Never depend on LTCook.** LTCook may depend on this repository.
- **Keep skills self-contained.** Link only to files inside `plugin/`.
- **Define a work term once**, in the
  [glossary](plugin/skills/design/references/glossary.md). Skills and documents link
  to it and never repeat a definition.
- **Record copied material** in [PROVENANCE.md](PROVENANCE.md). The build writes the
  licenses of bundled packages itself, and it stops for a package without a license text.
- **Use invented paths.** The repository is public, so an example names
  `/home/cook` and never a real person's home folder. A test checks every tracked file.
- **Update both manifests together**: `plugin/plugin.json` and
  `plugin/.claude-plugin/plugin.json`, and `plugin/mcp.json` and `plugin/.mcp.json`.
- **Raise the version when the plugin changes**, in `package.json` and in both
  plugin manifests. Claude Code keeps an installed copy while the version is the
  same, so `claude plugin update` does not pick up a change that has no new
  version.

## Tools

A model chooses a tool by its name and description. A tool that only says what it
does stays unused next to the built-in route the model already knows.

- **Name a tool `<area>_<action>`**, as in `deliver_status` and `dev_routines_list`.
  One job per tool. No acronyms and no `ltcook_` prefix.
- **Say "dev routine"** for a `just` recipe, a package script or a script in
  `agents/dev/` that a repository keeps for a recurring job. Always use both words,
  and never call it a workflow: that word already names how agents work, Claude
  Code's Workflow scripts and GitHub Actions.
- **Write a description in three parts:** what the tool returns, when it beats the
  built-in route, and when to use something else.
- **Keep the server instructions short.** `src/mcp/instructions.ts` says when to use
  each tool family. A harness puts that text into every session.
- **Return text as text.** A list or a report reaches the model as it is. An object
  reaches it as JSON.
- **Keep a hook thin.** A file under `plugin/hooks/` only starts a command of the
  packaged server, so that other harnesses can call the same command.
