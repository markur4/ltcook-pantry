PROJECT_STAGE := "prototype"
# Hosted CI is advice. The local checks stay required before a merge.
RELEASE_REQUIRE_CI := "false"

# List the recipes
default:
    @just --list

# Write the built files of plugin/
build:
    bun run build

# > The hosted checks use the same time limit, because some tests start many programs.

# Run every check that needs no Claude Code installation
check: check-python
    bun run check
    bun test --timeout 30000

# > The plugin ships pyproject.toml and uv.lock, and a changed lock makes every installation build its
# > environment again. So the runner that spreads the tests over the processor cores is named here.
parallel := "--with pytest-xdist==3.9.0 --with execnet==2.1.2"

# Check the Python side. The first run creates .venv, which the image tests use too.
check-python:
    uv run --frozen --extra dev ruff check
    uv run --frozen --extra dev ruff format --check
    uv run --frozen --extra dev pyright
    uv run --frozen --extra dev {{ parallel }} pytest -n auto

# Run the tests, or only those in the files you name
[positional-arguments]
test *args:
    bun test --timeout 30000 "$@"

# Format the source files
format:
    bun run format

# Try the plugin in the installed Codex, and from WSL also in the Codex app on Windows. This calls no model.
check-codex:
    node tests/codex-check.ts
    {{ if env("WSL_DISTRO_NAME", "") == "" { "" } else { 'node.exe "$(wslpath -w tests/codex-check.ts)"' } }}

# Compare Claude Code with and without the pantry on every case. This uses your Claude plan.
eval model="claude-haiku-5-5" runs="5" ceiling="1":
    bash evals/run.sh '*' {{model}} {{runs}} {{ceiling}}

# Run the cases whose name matches a pattern, for example 'dev-routine-hidden-*'
eval-case pattern model="claude-haiku-5-5" runs="3" ceiling="0.25":
    bash evals/run.sh '{{pattern}}' {{model}} {{runs}} {{ceiling}}

# Count how often agents chose the pantry's tools, from Claude Code's session logs. This calls no model.
[positional-arguments]
tool-choice *args:
    @bun evals/tool-choice/count.ts "$@"
