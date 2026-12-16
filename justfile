PROJECT_STAGE := "prototype"

# Run every check that needs no Claude Code installation
check:
    bun run check
    bun test

# Try the plugin in the installed Codex, and from WSL also in the Codex app on Windows. This calls no model.
check-codex:
    node tests/codex-check.ts
    {{ if env("WSL_DISTRO_NAME", "") == "" { "" } else { 'node.exe "$(wslpath -w tests/codex-check.ts)"' } }}

# Compare Claude Code with and without the pantry on every case. This uses your Claude plan.
eval model="claude-haiku-5-5" runs="5" ceiling="1":
    evals/run.sh '*' {{model}} {{runs}} {{ceiling}}

# Run the cases whose name matches a pattern, for example 'dev-routine-hidden-*'
eval-case pattern model="claude-haiku-5-5" runs="3" ceiling="0.25":
    evals/run.sh '{{pattern}}' {{model}} {{runs}} {{ceiling}}

# Count how often agents chose the pantry's tools, from Claude Code's session logs. This calls no model.
[positional-arguments]
tool-choice *args:
    @bun evals/tool-choice/count.ts "$@"
