PROJECT_STAGE := "prototype"

# Run every check that needs no Claude Code installation
check:
    bun run check
    bun test

# Compare Claude Code with and without the pantry on every case. This uses your Claude plan.
eval model="claude-haiku-5-5" runs="5" ceiling="1":
    evals/run.sh '*' {{model}} {{runs}} {{ceiling}}

# Run the cases whose name matches a pattern, for example 'dev-routine-hidden-*'
eval-case pattern model="claude-haiku-5-5" runs="3" ceiling="0.25":
    evals/run.sh '{{pattern}}' {{model}} {{runs}} {{ceiling}}
