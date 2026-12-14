# Results

[README.md](README.md) explains the cases and the rule for keeping a component.

## Dev routine list on Haiku 5.5, 2026-12-14

**Keep it.** The score is 0.23 higher with the pantry, the cost is the same, and the
control case did not get worse. The run also found a flaw in the list, which is
described below.

| Case | Score with | Score without | Cost with | Cost without | Tool calls with | Tool calls without |
| --- | --- | --- | --- | --- | --- | --- |
| `dev-routine-hidden-recipe` | 0.60 | 0.33 | 0.49 ct | 0.34 ct | 4.2 | 2.0 |
| `dev-routine-hidden-script` | 1.00 | 0.33 | 0.36 ct | 0.53 ct | 2.2 | 5.2 |
| `dev-routine-obvious-recipe` | 1.00 | 1.00 | 0.47 ct | 0.50 ct | 4.4 | 5.0 |
| `dev-routine-nothing-fits` | 1.00 | 1.00 | 0.43 ct | 0.38 ct | 3.0 | 3.0 |
| **Mean** | **0.90** | **0.67** | **0.44 ct** | **0.44 ct** | **3.5** | **3.8** |

Each number is the mean of 5 runs. Cost is a list-price estimate in US cents per run.
A score of 0.33 means that the agent wrote no script file but did not use the dev
routine either.

### What the transcripts show

- **The hidden script was found every time.** With the list, the agent ran
  `agents/dev/boot-median.sh` in all 5 runs. Without it, the agent measured the start
  time in its own way in all 5 runs.
- **The recipe in a module was found, but often not started.** With the list, the
  agent knew of `weigh` in all 5 runs and ran it in 2. The list shows `weigh`
  indented below `data:`, and the agent called `just weigh`. The correct call is
  `just data weigh`. After the error, 3 runs took the list for outdated and wrote
  their own report. Without the list, no run found the recipe.
- **The list costs about 0.05 ct per run** where it cannot help.
- **The obvious recipe was found in both arms.** The list saved about 6 % of the cost.

### Limits

- One model and 5 runs per arm. A difference of 0.1 can be chance.
- The scratch repository is small, so looking around costs little.
- The sandbox blocks `git` in the shell in both arms. Some commands ended with an
  error for that reason.

### The run

`just eval` at `018ce3`, plugin 0.3.0, Claude Code 2.1.346, `just` 1.50.0 on Fedora in
WSL. 40 sessions, 0.17 USD at list price. The list was loaded in all 20 runs with the
pantry.
