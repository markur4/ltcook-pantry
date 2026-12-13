PROJECT_STAGE := "prototype"

# Run every check that needs no Claude Code installation
check:
    bun run check
    bun test
