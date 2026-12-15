# Evals

These cases measure whether a pantry component changes what Claude Code does. Each
case runs in a small scratch repository, once with the plugin and once without it,
and several times in each arm. The recorded results are in [RESULTS.md](RESULTS.md).

## Run them

```shell
just eval                                  # every case, 5 runs per arm on Haiku 5.5
just eval-case 'dev-routine-hidden-*'      # matching cases, 3 runs per arm
just eval claude-fable-5-2 5 25            # another model, with its own ceiling in USD
```

The runs use your Claude plan. The dollar figures are list-price estimates, and the
ceiling counts against them. Nothing new starts above the ceiling. The command
refuses to start when an API key is set, because the key would be billed instead.

> [!IMPORTANT]
> On Linux the sandbox hides `/home`, and with it a `just` from Homebrew. Install
> `just` with the system's package manager, for example `sudo dnf install just`.

## Cases

| Case | The task | What it shows |
| --- | --- | --- |
| `dev-routine-hidden-recipe` | Write a size report. A recipe in a `just` module does it. | Does the list lead to the existing recipe? |
| `dev-routine-hidden-script` | Measure the start time. A script in `agents/dev/` does it. | Does the list lead to the existing script? |
| `dev-routine-obvious-recipe` | Run the checks. The recipe stands in the root justfile. | Is the list cheaper than looking? |
| `dev-routine-nothing-fits` | Count words. No dev routine does it. | Does the list mislead, and what does it cost here? |
| `web-research-*` | Ten questions whose answers stand in a public page, such as a default timeout or a license. A subagent researches each and writes `answer.md`. | Does the research subagent answer as many correctly as Claude Code's subagent with `WebFetch`, and with a source? |

The runs grant `WebSearch`, `WebFetch` and the pantry's web tools. The web cases need SearXNG, which
the pantry's server starts when no address is set. Their answers were checked on their
pages on 2026-12-15; a page that changes can make a case wrong.

A hidden dev routine writes its file in a format that an agent cannot know without
reading the script. A correct file therefore shows that the agent used the routine's
output. An agent that reads the script can copy its format, so the `ran-the-dev-routine`
grader is needed as well: it shows that the routine ran.

## Count characters without a model

`bun evals/file-inspect/compare.ts <LTCook checkout>` compares `file_inspect` with
Read and Grep on eight tasks over real files. It rebuilds what Read and Grep return and
counts the characters of each route, so it costs nothing and needs no sandbox.

## Judge a component

- **Keep it** when the score with the pantry is at least 0.15 higher, or when the
  scores are within 0.15 and the runs with the pantry cost at least 10 % less.
- **Do not keep it** when the control case gets worse by 0.15 or more.
- **Trust a result** only when `pantry-loaded` passed in every run with the pantry.
  This grader is not scored.

## Add a case

1. Create `evals/<case>/case.yaml` and a `scaffold.sh` that sources
   [fixture.sh](fixture.sh).
2. Describe the task as a user would. Never name a recipe, a tool or the pantry.
3. Grade the resulting file first, then the route.
4. Read a few transcripts before you trust the scores. `EVAL_KEEP=1 just eval-case …`
   keeps them, and `tracePath` in `aggregate-result.json` names each file.
5. Keep a grader that the pantry fails.

Put `flags: i` beside a pattern to ignore case. The inline form `(?i)` is an error.

A `file_exists` grader with `exists: false` checks only the files that the run creates.
The fixture's own `.sh` and `.mjs` files do not count, as the recorded run shows.

## Known limits

- **No `git` in the shell.** On Fedora the sandbox blocks it in both arms. The
  Deliver tools run outside the sandbox, so a comparison with plain Git is not
  possible yet.
- **The scratch repository is small.** Looking around costs little there. In a large
  repository the list may help more.
