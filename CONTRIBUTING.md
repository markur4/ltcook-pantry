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

`bun run build` writes `plugin/server/pantry.mjs`. Commit it with the source change,
because installing the plugin does not build anything. A test compares the two.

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

- **Prove a new component first.** Compare it with plain Claude Code on real tasks,
  and record the result in the design.
- **Never depend on LTCook.** LTCook may depend on this repository.
- **Keep skills self-contained.** Link only to files inside `plugin/`.
- **Record copied material** in [PROVENANCE.md](PROVENANCE.md).
- **Update both manifests together**: `plugin/plugin.json` and
  `plugin/.claude-plugin/plugin.json`, and `plugin/mcp.json` and `plugin/.mcp.json`.
