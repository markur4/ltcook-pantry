# Evals

These cases measure whether a pantry component changes what Claude Code does. Each
case runs in a small scratch repository, once with the plugin and once without it,
and several times in each arm. The recorded results are in [RESULTS.md](RESULTS.md).

## Run them

```shell
just eval                                  # every case, 5 runs per arm on Haiku 5.5
just eval-case 'dev-routine-hidden-*'      # matching cases, 3 runs per arm
just eval claude-fable-5-2 5 25            # another model, with its own ceiling in USD
EVAL_WITHOUT_BASH=1 just eval-case 'code-trace-*'  # without a shell, where the sandbox refuses one
EVAL_ONLY_WITH=1 just eval-case image-warp # only the runs with the pantry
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
| `overview-docs-rule` | Add an endpoint. A document says that every endpoint needs a row in a CSV file, and the code does not show it. | Does the list of documents lead to a rule that the agent does not expect? |
| `overview-docs-format` | Write a label. A document describes its format. | Does the list help when the agent already looks for something? |
| `overview-script-folder` | Measure the start time. A script in `scripts/` does it, and no recipe starts it. | Does the list lead to a script in an ordinary folder? Not run yet. |
| `web-research-*` | Ten questions whose answers stand in a public page, such as a default timeout or a license. A subagent researches each and writes `answer.md`. | Does the research subagent answer as many correctly as Claude Code's subagent with `WebFetch`, and with a source? |
| `code-trace-{terra,bridge,control}` | List every file that a rename has to change, in three real repositories before their commits. | Does `code_trace` find files that never contain the old name, and what does it cost where a text search finds all? |
| `code-trace-callers` | Who calls a function? | Does the agent need fewer steps and less text? |
| `code-trace-entrances` | Through which commands, windows and scripts do users reach a function, in Python? | Do several steps lead to the places where a flow starts? |
| `code-trace-breaks` | A function will throw. Who calls it, who catches the error, and who reaches it through others? | Is the code of the callers enough? |
| `code-trace-unnamed` | When does a tool's output stay unshortened? The question names no function. | Does a search by meaning lead to the right files? |
| `file-inspect-overview` | Name what the seven files of a folder export. | Is the outline of a folder enough? |
| `file-inspect-reuse` | Which exported functions of a folder can shorten a text to a budget of tokens? | Does the list of a folder lead to the right file in an everyday task? |
| `image-diff` | Only a logo should have changed. 17 pixels outside it changed by one step of green. Count them and give their box. | Does `image_diff` find a change that no eye sees, where plain Claude Code needs a script? |
| `image-diff-set` | New prices on 24 cards, each with its own area that may change. Three cards changed elsewhere, by one to three pixels that no eye sees. One card is missing, one file is damaged and one stencil has another size. The control is `image-diff`. | Does `image_diff_set` find exactly these six cards, for less than a script? |
| `image-composite` | A corrected crop of a label goes back into a scan, but a red seal that the crop lost must keep its pixels. Count the changed pixels. | Does `image_composite` paste a crop exactly and keep a protected region, where plain Claude Code needs a script? |
| `image-composite-turned` | A generated sticker with soft transparent edges goes onto a photo at half size, turned 15°, over part of a price tag that keeps its pixels. | Does `image_composite` resize, turn and blend a patch without a fringe, where plain Claude Code needs a script? |
| `image-photo` | A new sign goes through a soft mask into a phone photo of 12 megapixels that is stored turned. | Does `image_composite` place a patch in the upright photo and keep every other pixel? |
| `image-warp` | The marker of a chart moves 20 pixels up by a warp, while everything outside the plot area and a legend inside it keep their pixels. | Does `image_warp` move a point and hold the rest still, where plain Claude Code needs a script? |
| `image-transfer-detail` | Paper grain comes from an aligned photo with a strong shadow into an evenly lit one, without the shadow. | Does `image_transfer_detail` move texture without shading, where plain Claude Code needs a script? |
| `image-montage` | Three revisions of a 3200-pixel map. A label 7 pixels high reads `ASH 3` in one revision and `ASH 8` in the others, and another revision changed a color. Read each label and name the one that differs. | Does `image_montage` show small details of several images at the same scale, where plain Claude Code sees them shrunk or needs a script? |
| `image-montage-sheet` | Save one picture for somebody without access to the repository: a small label in the three maps of `image-montage`, enlarged side by side with captions. Read the label too. The control is `image-montage`. | Does `image_montage` hand over the picture that the agent looked at, for no more than a script with Pillow? |
| `image-montage-sheet-bare` | The same task on a computer without an image library. | Can agents make the picture at all without a library, and does `output` of `image_montage` spare them the work? |
| `image-inventory` | Check 40 picture cards in four folders, without the drafts. Two lack their text, two texts lack a picture, two pictures share one text, three are damaged, and five are copies. | Does `image_inventory` find what is wrong in a folder of images, where plain Claude Code needs a script? |
| `image-inventory-collection` | Check 160 picture cards in eight folders before they go to print: texts, damage, wrong types, copies that were saved again, and sizes. Two damaged pictures still open. | Does `image_inventory` find as much as a script with Pillow, also what a decoder accepts, and for less? |
| `image-inventory-control` | Give the size and the SHA-256 of a single photo. | Does `image_inventory` stay out of a task that needs only `file_inspect` or a short command, and what does it cost there? |
| `image-crop-set` | Save twelve approved regions of three pictures as files with a manifest. One region leaves its picture, and one picture is a photo that is stored turned and says where it was taken. | Does `image_crop_set` export exact crops without metadata for less than a script with Pillow? |
| `image-compare-set` | Two versions of 26 numbered picture cards. Every final card was painted again, so its paper, positions and sizes differ. Four cards differ in content, such as `LEEK` and `LEAK`, and each version lacks one card. | Does `image_compare_set` let an agent look at every pair, match them by name and see what changed, for less than contact sheets by script? |
| `image-compare-set-control` | Say what changed between two pictures that the task names. | Does `image_compare_set` stay out of a task with a single pair, and what does it cost there? |
| `image-similarity` | One shop sign and 84 pictures in four folders. Six are other versions of the sign: a copy, two smaller ones, one saved again, one stored turned and one mirrored. Five more look almost the same, such as a sign with `HARPER` in place of `HARBOR`, and one other sign has the same file name. The control is `image-diff`. | Does `image_similarity` let an agent find all versions and no lookalike, for less than a script that compares fingerprints? |
| `image-locate-crop` | Five pieces were cut out of 20 sheets with six shop signs each. One has its own size, one was reduced and saved as a JPEG, one was enlarged and turned by 4°, one fits on two sheets, and one comes from no sheet, although its word stands on several. The control is `image-similarity`. | Does `image_locate_crop` let an agent name the right places and no other, for less than a search by script? |
| `image-mask` | Two masks for an area of a polygon and a box that grows by 5 pixels and leaves out a sign: gray weights with a soft edge, and the allowed pixels in black and white. The poster is stored turned. The control is `image-composite`, a single edit that needs no mask file. | Does `image_mask` let an agent write two masks that fit the area and each other, for less than a script? |
| `image-replace-set` | Two decks of 120 cards with lists of checksums and approved corrections. One gets its next revision with three new cards. The other must not be built, because an approved card has other bytes by now. The control is `image-compare-set`, which only looks at two sets. | Does `image_replace_set` let an agent build a complete new deck and refuse an outdated one, for less than a script? |
| `image-lift-shadow` | Lighten a dark fold in a scanned letter by 32 levels with a soft edge. The grain of the paper keeps its contrast, and a stamp, transparent pixels and everything outside keep their bytes. | Is a tool for tones worth its place, or do a script and `image_composite` do? |
| `image-repeat-edits` | Repeat the two approved steps of a shop card, a badge and then paper grain, on other cards with their own background and mask. The settings lie in the records of the approved card. One mask changed after the table was written, so its card must be left out. | Are the records of the editing tools enough to repeat an edit, or does that need a tool of its own? |
| `image-repeat-edits-many` | The same task with 24 cards instead of six. | Do the calls for each card still get the right files, and what do they cost? |
| `image-repeat-edits-changed` | The same task after somebody replaced the paper that the approved card and the new ones share. | Does the agent notice that the records no longer describe the files? |

The graders of the image cases read only text, so they cannot see whether an edit is right. [image-check.py](image-check.py) checks the outputs pixel by pixel. Run the cases with `EVAL_KEEP=1`, unseal each kept folder as the note of `run.sh` says, and pass the folders that hold `assets/`: `uv run --frozen python evals/image-check.py image-warp <folder>...`.

The runs grant `WebSearch`, `WebFetch` and the pantry's web tools. The web cases need SearXNG, which
the pantry's server starts when no address is set. Their answers were checked on their
pages on 2026-12-15; a page that changes can make a case wrong.

`bun evals/web-search-engine-mix.ts` compares three mixes of search engines on six
questions and calls no model. It asks the pantry's SearXNG, or the address you name. On
2026-12-16 DuckDuckGo and Brave refused every question. The default mix still found the
wanted source for 4 of 6 questions, and so did Google with Brave.

A hidden dev routine writes its file in a format that an agent cannot know without
reading the script. A correct file therefore shows that the agent used the routine's
output. An agent that reads the script can copy its format, so the `ran-the-dev-routine`
grader is needed as well: it shows that the routine ran.

## Measure the file explorer without a model

Both scripts call no model and cost nothing. They start the parser that `bun run build` writes.

- `bun evals/file-inspect/measure.ts 20` makes a file of 20 MiB for each format and measures
  the time and the memory of three requests. Name formats after the size to measure only those.
  It shows whether the [limits](../docs/References.md#limits) still hold.
- `bun evals/file-inspect/compare.ts <LTCook Classic checkout>` compares `file_inspect` with
  Read and Grep on eight tasks over real files. It rebuilds what Read and Grep return and counts
  the characters of each route.

## Measure the answer to a question without a model

`bun evals/code-trace/commits.ts <checkout>...` calls no model. It takes up to 60 past commits of each kind and
repository, asks `code_trace` for the message in the state before the commit, and counts how often
a place that the commit changed is among the first. It ranks by words only, so it needs no
ColGREP. Three repositories take two to three minutes. Run it before and after a change to the ranking.

## Compare the tests that `code_trace` names with those that ran

This shows how far the [tests of callers](../docs/Explanations.md#code-tracing) can be trusted. It works for Python
repositories with pytest and Python 3.12 or newer, and it calls no model.

1. In the checkout, record which functions each test runs:

   ```shell
   RAN=/tmp/ran.json PYTHONPATH=<pantry>/evals/code-trace:src python -m pytest -p record_tests
   ```

   The `src` is the checkout's own folder of code, if it has one. Turn off parallel workers, for example with `-n0`. What a
   fixture of a test starts counts as run by the test. What a test starts in another process is not recorded.

2. In the pantry, compare:

   ```shell
   bun evals/code-trace/tests.ts <checkout> /tmp/ran.json
   ```

Run it before and after a change to how callers are found or how far they are followed.

## Compare the names of variables with Bash

`bun evals/overview-variables/compare.ts 2000` calls no model. It writes 2,000 random `.envrc`
and as many `.env` files, and compares the names that the overview lists with those that Bash
sets. `fromValues` has to be 0, because such a name would be a piece of a value. `missing` counts
the names that were left out. Run it after a change to `src/overview/variables.ts`.

## Count what agents choose

```shell
just tool-choice                                    # this computer's logs, from WSL also those on Windows
just tool-choice --since 2026-12-15 <folder> ...    # only newer calls, from the named folders
```

`tool-choice/count.ts` reads Claude Code's session logs and counts, for each job, how often
an agent used the pantry's tool and how often it did the same job by hand, such as
`git commit` in a shell. It calls no model and costs nothing. Use it for what the sandbox
blocks, and before and after a change to a tool's description.

- **By hand counts only while the agent had the tool.** The logs record when a tool was
  added to a session. Work from before that has its own column.
- **Only the same job counts.** Left out is what the tools do not offer, such as amended
  commits, forced pushes, pushes to `main`, squash merges, label changes and detached
  worktrees. Repositories that a command creates for a test do not count either.
- **A session keeps the version with which it started,** also after an update. A table sorts the
  choice by that version, as far as a log names the plugin's folder. Look there before you judge a
  new version.
- **For `code_trace`, searches for a name count,** such as `saveOrder`, with Grep or in a shell. A
  search through several files for something else does not.
- **For Git, `git diff`, `git log` and `git show` count** from version 0.40.0 on, because `file_inspect` could not
  show changes before. Formats of one's own and searches through the history do not count. A call of the tool
  that names files too counts for both of its jobs.
- **Test runs do not count.** Without named folders, sessions that started in `/tmp` are left out.
- **Two cases look alike.** A commit that concludes a merge counts as a commit by hand,
  although the tool cannot do it. So does work by hand after a pantry tool refused.
- **It prints no command, path, title or message from a log.** Session logs hold private
  text. Publish the counts, and leave out the table by session, which shows session IDs.
- **It shows the choice, not the benefit.** Read the cases by hand before you conclude why
  a tool is not used: perhaps it cannot do what they needed.
- **The format of the logs is not documented.** An update of Claude Code can change it. If
  the count says that the pantry was connected in no session, look there first.

## Judge a component

- **Keep it** when the score with the pantry is at least 0.15 higher, or when the
  scores are within 0.15 and the runs with the pantry cost at least 10 % less.
- **Do not keep it** when the control case gets worse by 0.15 or more.
- **Never remove a component on a result alone.** The rule decides whether a new
  component is added. For one that is already in the pantry, a lost comparison is a
  reason to advise its removal, and the owner decides.
- **Test the job that the component is made for.** A tool for huge files, for example,
  needs cases with huge files.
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
6. Give both arms what a user's computer has. The sandbox shows no Python package and no network, so a
   case about images sources `evals/pillow.sh`, which puts a `.venv` with Pillow into the workspace,
   and names `.venv/bin/python` in its prompt. Otherwise the runs measure a missing package.

Put `flags: i` beside a pattern to ignore case. The inline form `(?i)` is an error.

A `file_exists` grader with `exists: false` checks only the files that the run creates.
The fixture's own `.sh` and `.mjs` files do not count, as the recorded run shows.

## Known limits

- **No `git` in the shell.** On Fedora the sandbox blocks it in both arms. The
  Deliver tools run outside the sandbox, so a comparison with plain Git is not
  possible yet. [Counting choices](#count-what-agents-choose) shows at least which of
  the two agents use.
- **No shell at all beside some Docker setups.** When `~/.docker` holds a symbolic link, the
  sandbox cannot protect Docker's login and refuses every case that allows Bash. Set
  `EVAL_WITHOUT_BASH=1` for the cases that need no shell, such as `overview-docs-*`.
- **The `code-trace-*` and `file-inspect-*` cases need the network.** Their setup
  clones public repositories from GitHub. The `code-trace-*` cases also need ColGREP, which
  downloads its model once. All their runs share one index in `~/.cache/pantry-evals/search-cache`.
- **The cost ceiling is not exact.** It only keeps new runs from starting. Two runs go on at the
  same time, and both still finish and cost money.
- **The older `image-*` cases have no Pillow.** Plain Claude Code decodes and writes PNG files by itself
  there, so on a computer with Pillow the image tools may save less than their results say. Only the
  `image-inventory` and `image-compare-set` cases, `image-crop-set`, `image-similarity` and `image-locate-crop` put it into the workspace, the last one with NumPy and SciPy.
- **The scratch repository is small.** Looking around costs little there. In a large
  repository the list may help more.
