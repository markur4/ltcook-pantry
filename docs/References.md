# References

[Documentation](README.md) · [Explanations](Explanations.md) · [How-to user guides](How-To-User-Guides.md) · [Examples](EXAMPLES.md) · [Development](Development.md) · [Design](Design.md)

- [Components](#components)
  - [In the pantry](#in-the-pantry)
  - [Planned](#planned)
  - [Not planned](#not-planned)
  - [Names that mislead](#names-that-mislead)
- [Use and settings](#use-and-settings)
  - [Requirements](#requirements)
  - [What each harness gets](#what-each-harness-gets)
  - [Tools and their inputs](#tools-and-their-inputs)
  - [Permission names](#permission-names)
  - [Environment variables](#environment-variables)
  - [Commands of the server](#commands-of-the-server)
  - [Limits](#limits)
- [Project and origin](#project-and-origin)
  - [Project paths](#project-paths)
  - [LTCook's Deliver actions in the pantry](#ltcooks-deliver-actions-in-the-pantry)

<br>

# Components

This page names every component of the pantry and every agent tool of its origin,
[LTCook](https://github.com/markur4/LTCook-classic): where it lives, what it does, and
whether the pantry has it, plans it or leaves it out. The
[backlog](../BACKLOG.md) holds the order of
work. Update this page in the same change that closes an issue.

## In the pantry

| Component | Lives in | State | What it does | When it beats the built-in way |
| --- | --- | --- | --- | --- |
| `design`, `plan`, `goal` | Both, separate texts | Ready | Skills that guide an agent from an idea to an approved plan, or toward a goal. | Not measured. They bring fixed templates and approval rules. |
| `glossary` | Both: the pantry's is built from [Domain terminology](Explanations.md#domain-terminology) | Ready | Gives agents the work terms, the size of a Pass, the effort labels and the titles of pull requests, so that instructions need no copy of them. | Not compared with plain Claude Code, which has no such terms. The [Design](Design.md#name-the-whole-work-and-size-the-passes-in-it) has a blind test of the labels and titles. |
| `repo_env_overview` | Pantry. LTCook has a part of it in `ltcook_ried` | Ready | Shows the system, common programs, the names of environment variables, the dev routines with the command that runs them, and the documents with their headings. | With the dev routines, agents used an existing routine that they otherwise missed. With the documents, Haiku 5.5 followed a documented rule in 35 of 35 runs instead of 22 of 35 ([results](../evals/RESULTS.md)). The other parts are not measured. |
| Session-start hook | Pantry, for Claude Code | Ready | Puts the same overview into the context of a session, and the repository state after it. | Measured together with `repo_env_overview`. |
| Hint after a search | Pantry, for Claude Code | Ready | Tells an agent that searches for several declared names how to get their code with one call of `code_trace`, and one that searches a file or reads several how to do it with one call of `file_inspect`. | All 5 runs of Haiku 5.5 that saw it called the tool next, against 1 of 6 that used it without the hint. They needed no fewer steps ([results](../evals/RESULTS.md#whole-code-for-names-that-an-agent-knows-2026-12-16)). |
| Repository state | Pantry. LTCook has a part of it in `ltcook_ried` | Ready | Tells a session how far its branch is from the remote, and which worktrees, pull requests and other agents are active. | Not measured, because the sandbox of `claude plugin eval` blocks `git`. In 21 of 38 recorded sessions, agents edited without a step that can reveal an outdated checkout ([decision](Design.md#show-the-state-of-the-repository-at-session-start)). |
| Server instructions and tool descriptions | Pantry | Ready | Tell the model when to use each tool, and that reading history stays with plain Git. | With a text that names `gh pr view`, and with what agents had asked `gh` for, Opus 5.5 chose `git_deliver_status` first in 9 of 9 runs instead of 0 of 9, and Haiku 5.5 in 10 of 12 instead of 0 of 12 ([results](../evals/RESULTS.md#two-unused-tools-2026-12-15)). In real sessions agents chose the other Git tools in 130 of 143 cases ([results](../evals/RESULTS.md#choice-of-tools-in-real-sessions-2026-12-15)). |
| `git_deliver_status` | Both, separate code | Ready | Shows the branch, its changes and its pull request with checks, new comments and whether it merges, or any pull request by its number or address. | Not compared with plain Git. One call replaces about three commands before a merge, and more when comments count ([trial](Design.md#keep-all-five-deliver-tools)). In real sessions agents chose it in 27 of 45 cases ([results](../evals/RESULTS.md#choice-of-tools-counted-again-2026-12-20)), after 3 of 40 before it could show any pull request ([decision](Design.md#show-any-pull-request-in-the-status)). |
| `git_deliver_commit` | Both, separate code | Ready | Commits only the named files, signed when Git is set up for it. | Not compared with plain Git. It leaves other files out and says when the signer does not answer. |
| `git_deliver_push` | Both, separate code | Ready | Pushes the branch and reads the remote back. | Not compared with plain Git. Success means that the commit reached the remote, and it never forces. |
| `git_deliver_pr` | Both, separate code | Ready | Opens or updates the branch's pull request. | Not compared with plain Git. Title and body need no shell quoting, and no second pull request appears. |
| `git_deliver_comment` | Pantry. LTCook has `publish-document` and `publish-index` | Ready | Writes a comment on the pull request under a name, or replaces the earlier one. | Not compared with `gh`. Nobody has to search for the earlier comment, and no second one appears ([decision](Design.md#read-and-write-pull-request-comments)). |
| `git_deliver_merge` | Both, separate code | Ready | Merges exactly the verified commit and cleans up. | Not compared with plain Git. One call replaces the longest script of a delivery. |
| `git_worktree_create` | Pantry. LTCook has a recipe and a command | Ready | Creates a branch in its own worktree, at one agreed place and from the newest target branch. | Not compared with plain Git. Git has no agreed place and does not fetch first. |
| `git_worktree_remove` | Pantry. LTCook has a recipe and a command | Ready | Removes a merged worktree and its branch. | Not compared with plain Git. Git deletes ignored files such as `.env` without a word and does not look for a merge ([decision](Design.md#create-and-remove-worktrees-with-two-tools)). |
| Worktree hook command | Pantry, for Claude Code settings | Ready | Gives Claude Code's own worktrees the rules of the two tools, when the user's settings name it. | Not compared. It is a second way to reach the two tools above. The plugin registers no hook, because a hook replaces Claude Code's way for everybody. |
| `file_inspect` | Both. The pantry's is LTCook's `ltcook_explore_file`, adapted | Ready | Opens any file, also several at once, and shows what changed in Git. [All it does](#file_inspect-in-detail). | Mostly measured with Haiku 5.5, which began with it and needed fewer steps. Opus 5.5 saved little. [All results](#file_inspect-in-detail). |
| `code_trace` | Pantry, after the rules and tests of LTCook's `ltcook_repo_locate`, which held Locate and Trace, and of `ltcook_repo_search` | Ready | Shows where a name is defined and used, and how functions are connected. [All it does](#code_trace-in-detail). | Opus 5.5 and Haiku 5.5 needed fewer turns with it. No gain when the name was unknown, and little for renames. [All results](#code_trace-in-detail). |
| `image_diff` | Pantry. Pixels are compared in a Python worker with Pillow and NumPy | Ready | Compares two images pixel for pixel, inside and outside an allowed box or mask, and answers with a text report. [All it does](#image_diff-in-detail). | Haiku 5.5 found the same stray pixels as without it, in 38 % less time and with one turn fewer, at 4 % less cost. That misses the rule of 10 %, and the tool was kept, because the case holds only plain PNG files ([results](../evals/RESULTS.md#image_diff-for-stray-changes-2026-12-21)). It needs uv. |
| `image_diff_set` | Pantry. Images are decoded and compared in the same Python worker as in `image_diff`, with Pillow and NumPy | Ready | Compares up to 500 pairs of images, each with its own allowed box or mask, and names the pairs that changed outside it and those that could not be checked. [All it does](#image_diff_set-in-detail). | Haiku 5.5 found every card that had changed outside its area, as plain Claude Code with Pillow did, 15 % cheaper and 21 % faster ([results](../evals/RESULTS.md#image_diff_set-for-24-cards-with-new-prices-2026-12-30)). It needs uv. |
| `image_montage` | Pantry. Panels are placed in the same Python worker as `image_diff`, with Pillow | Ready | Shows labeled regions of one or more images as one PNG sheet, at one scale, and says where each region lies. [All it does](#image_montage-in-detail). | Haiku 5.5 read a label 7 pixels high in three revisions as often as without it, at 4 % more cost and in 15 % more time. That missed the rule of 10 %, and the tool was kept, because the difference is smaller than the spread between runs ([results](../evals/RESULTS.md#image_montage-for-a-small-label-in-three-revisions-2026-12-21)). In a later round it read them in 4 of 4 runs at 26 % less cost, and saved the picture at half the cost without an image library, but at 31 % more cost with Pillow ([results](../evals/RESULTS.md#image_montage-with-a-png-file-2026-12-30)). It needs uv. |
| `image_inventory` | Pantry. Images are decoded in the same Python worker as in `image_diff`, with Pillow | Ready | Checks a folder of images in one call for damaged files, copies, wrong suffixes, unusual sizes, and images and companion files that do not match up. Lists formats, sizes and SHA-256 on request. [All it does](#image_inventory-in-detail). | Found every fault among 160 images in 8 of 8 runs on Haiku 5.5, at 40 % less cost than plain Claude Code with Pillow, which missed a damaged photo in 2 of 4 ([results](../evals/RESULTS.md#image_inventory-on-folders-of-picture-cards-2026-12-27)). It needs uv. |
| `image_crop_set` | Pantry. Images are decoded and cut in the same Python worker as in `image_diff`, with Pillow | Ready | Exports regions of images as PNG files with their exact pixels and without metadata into a new folder, with a manifest of the boxes and SHA-256 values. [All it does](#image_crop_set-in-detail). | Haiku 5.5 exported 11 regions of three pictures as exactly as plain Claude Code with Pillow, at 23 % less cost over 8 runs each ([results](../evals/RESULTS.md#image_crop_set-for-twelve-regions-of-three-pictures-2026-12-27)). It needs uv. |
| `image_replace_set` | Pantry. Copies bytes in the server and needs no Python worker | Ready | Writes the next revision of a set of files into a new folder, in which only the listed files are replaced, with a manifest. [All it does](#image_replace_set-in-detail). | Not in the measurement: as right as plain Claude Code with a script and 3 % dearer, because five of eight agents did not call it ([results](../evals/RESULTS.md#image_replace_set-for-two-decks-of-120-cards-2026-12-30)). It is offered only where uv is found, as the other tools of `pantry-images`. |
| `image_compare_set` | Pantry. Images are decoded and drawn in the same Python worker as in `image_diff`, with Pillow | Ready | Shows the images of two folders side by side, paired by their names, page by page, with an empty place where one is missing. [All it does](#image_compare_set-in-detail). | Haiku 5.5 found every difference between two versions of 26 picture cards, as plain Claude Code with Pillow did, at 15 % less cost over 20 and 15 runs ([results](../evals/RESULTS.md#image_compare_set-for-two-versions-of-26-cards-2026-12-27)). It needs uv. |
| `image_similarity` | Pantry. Images are decoded and measured in the same Python worker as in `image_diff`, with Pillow and NumPy | Ready | Finds the images that look most like one reference among up to 2,000: resized, saved again, stored turned or mirrored versions, ranked, with the place of the largest difference and one picture of the closest. [All it does](#image_similarity-in-detail). | Haiku 5.5 found exactly the six versions of a sign among 84 pictures in 8 of 8 runs, and plain Claude Code with Pillow in 7 of 8, at 40 % less cost ([results](../evals/RESULTS.md#image_similarity-for-the-versions-of-one-sign-2026-12-27)). It needs uv. |
| `image_locate_crop` | Pantry. Images are decoded and searched in the same Python worker as in `image_diff`, with Pillow, NumPy and SciPy | Ready | Finds which image a crop was taken from and where, also when it was resized, saved again or turned by a few degrees. Says when several places fit, or none. [All it does](#image_locate_crop-in-detail). | Haiku 5.5 named the origin of five pieces of 20 sheets in 12 of 12 runs, in a minute for 0.9 ct. Plain Claude Code with Pillow, NumPy and SciPy finished 1 of 4 within 15 minutes, at 1.5 ct ([results](../evals/RESULTS.md#image_locate_crop-for-five-pieces-of-20-sheets-2026-12-28)). It needs uv. |
| `image_composite` | Pantry. Same Python worker as `image_diff`, with Pillow, NumPy and SciPy | Ready | Places a patch image into a box of a base image and writes the result to a new PNG, with a report of the change. [All it does](#image_composite-in-detail). | [Haiku 5.5 placed a turned, resized sticker as exactly as without it, at 32 to 48 % less cost and in 53 to 64 % less time, against two batches without it](../evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25). A crop of the same size cost the same, in 37 % less time. It needs uv. |
| `image_warp` | Pantry. Same Python worker as `image_diff`, with Pillow, NumPy and SciPy | Ready | Moves points of an image to new places, bends the pixels around them and writes the result to a new PNG. [All it does](#image_warp-in-detail). | [Haiku 5.5 moved a chart marker as exactly as without it, at 55 % less cost and in 71 % less time](../evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25). It needs uv. |
| `image_transfer_detail` | Pantry. Same Python worker as `image_diff`, with Pillow, NumPy and SciPy | Ready | Moves fine texture from one image into a region of another and keeps the broad shading of the base. Writes a new PNG. [All it does](#image_transfer_detail-in-detail). | [Haiku 5.5 brought paper grain over without the shadow as often as without it, 2 of 3 runs each, at 51 % less cost and in 65 % less time](../evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25). It needs uv. |
| `image_mask` | Pantry. Same Python worker as `image_diff`, with Pillow, NumPy and SciPy | Ready | Draws boxes and polygons on the size of an image and writes the edit weights as a new gray PNG, and on request the allowed area in black and white. [All it does](#image_mask-in-detail). | Haiku 5.5 wrote both masks of an area right in 12 of 12 runs, 18 % cheaper than plain Claude Code, which did so in 9 of 12 ([results](../evals/RESULTS.md#image_mask-for-two-masks-of-one-area-2026-12-30)). It needs uv. |
| `web_search`, `web_fetch`, `web_content`, `web_verify` | Both, LTCook's code since 0.25.0: `ltcook_web_search`, `ltcook_web_fetch`, `ltcook_web_content`. `web_verify` is the pantry's | Ready | Search through SearXNG and read pages as Markdown, with Lightpanda where they need a browser. The server runs both in containers when no address is set. Read stored answers in parts or find words in them, and check quotes word for word. | Alone, not compared with Claude Code's WebSearch and WebFetch. Both test questions of issue 15 found pages that answer them ([decision](Design.md#search-the-web-through-a-searxng-container-that-the-server-starts)). |
| `web_code_search`, `web_code_fetch` | Both, LTCook's `codesearch` and `codefetch` | Ready | Find code in public repositories through grep.app, and read a file from GitHub. | Not compared. LTCook offered them by default ([decision](Design.md#use-ltcooks-web-code-in-place-of-a-rewrite)). |
| `web-lookup`, `web-explore` skills | Both, LTCook's `ltcook-lookup` and `ltcook-explore` | Ready | Say how to check one known source, and how to compare several when the question is open. | Not compared. |
| `html-report` skill | Pantry, for Codex only. LTCook has none | Ready | Makes Codex show an HTML report in the conversation as an interactive preview, link the file, and write a summary where no preview is possible. | The agent wrote a preview in 8 of 8 runs with it and in 0 of 3 without it. Desktop browser trials checked the filters and phone-width layout. The user confirmed the preview, status filter and linked file on an iPhone on 2026-12-27 ([results](../evals/RESULTS.md#html-report-in-codex-2026-12-25)). |
| `web-researcher` subagent | Pantry, Claude Code only. LTCook has none | Ready | Researches a question with the four web tools and answers with each fact's address and a quote that `web_verify` found in the page. | Answered 9 of 9 questions, as Claude Code's general-purpose subagent with WebFetch did, for 7.5 instead of 17.9 ct on Haiku 5.5, one run each ([results](../evals/RESULTS.md#web-research-subagent-2026-12-15)). |

LTCook has one tool, `ltcook_deliver`, with 16 actions. The pantry's six tools cover
its status, commit, push and pr actions, through merge its integrate, cleanup and recover
actions, and a part of sync, publish-document and publish-index. The Deliver rows are not compared with plain Git, because the
sandbox of `claude plugin eval` blocks `git`. "Separate texts" and "separate code"
mean that a change in one repository does not reach the other.

### `file_inspect` in detail

What it does:

- **Data and Markdown:** It shows how a JSON, JSONL, YAML, TOML, XML, CSV or Markdown file is built, reads exact values and
  sections, searches, filters, profiles and aggregates. Answers name the source lines.
- **Code:** It lists what a file or folder declares and reads single functions, in place of LTCook's outline in `ltcook_ried`.
- **Binary files:** It reads Excel, SQLite, PDF, Word and PowerPoint files, images, safetensors and archives.

When it beats the built-in way:

- **Large data files:** The largest files that worked took 3 to 14 seconds. For one known value, Grep with the right pattern has
  fewer characters ([results](../evals/RESULTS.md#file-explorer-from-ltcook-2026-12-15)).
- **Choice by agents:** In recorded sessions, agents chose it for 398 of 418 data and Markdown files, of which 314 are
  probably from tests of the pantry ([results](../evals/RESULTS.md#choice-of-tools-counted-again-2026-12-20)). They had ignored a smaller, earlier version
  ([decision](Design.md#explore-structured-files-with-ltcooks-file-explorer)).
- **The exports of a folder:** All 11 agents chose it with a draft of version 0.30.0. Haiku 5.5 read as much as with the version
  before, because it searched again ([results](../evals/RESULTS.md#the-complete-list-of-a-folder-2026-12-16)).
- **The same folder, since 0.52.0:** With signatures and a check against the text, 6 of 12 runs of Haiku 5.5 looked again, in
  place of 12 of 12, and read 45 % less. Sonnet 5.6 still looked again, but read 48 % less
  ([results](../evals/RESULTS.md#signatures-and-a-check-in-the-list-of-a-folder-2026-12-26)).
- **The same folder, since 0.53.0:** The list also says which members its classes have. Then 4 of 12 runs of Haiku 5.5 and none of 12
  of Sonnet 5.6 looked again
  ([results](../evals/RESULTS.md#class-members-and-return-types-in-the-list-of-a-folder-2026-12-26)).
- **A long file:** Opus 5.5 opened a file of about 1,400 lines with it in 2 of 2 runs, and with version 0.32.0 in 0 of 1
  ([results](../evals/RESULTS.md#file_inspect-as-the-first-look-at-a-long-file-2026-12-16)).
- **What changed in Git, since 0.40.0:** Agents began with it. Haiku 5.5 needed fewer steps, and Opus 5.5 saved nothing
  ([results](../evals/RESULTS.md#what-changed-in-git-2026-12-17)).
- **Binary files, since 0.41.0:** Haiku 5.5 answered five questions about five such files in 14 seconds in place of 37, at less
  than half the cost ([results](../evals/RESULTS.md#binary-files-with-file_inspect-2026-12-17)).

### `code_trace` in detail

What it does:

- **A name:** It shows where the name is defined, every caller with its function, its tests and those of its callers, evals and
  examples, other uses and spellings, and the steps between functions.
- **A question:** It finds code by a question.

When it beats the built-in way:

- **Against a shell:** Opus 5.5 chose it, or `file_inspect` for a folder, in 24 of 25 runs. It needed 9.5 instead of 13.4 turns
  with a shell, and 9.5 instead of 17.1 without one, with equally good answers. There was no gain when the name was unknown, and for lists of
  files to rename it mostly chose Grep ([results](../evals/RESULTS.md#code_trace-and-code-in-file_inspect-2026-12-16)). The answer to
  a question has changed since.
- **A question first:** Haiku 5.5, told to ask it first, needed 35 % fewer turns than without the pantry, with no measurable
  difference to the answer before. Untold, it asked version 0.31.0 only a question in 1 of 22 runs
  ([results](../evals/RESULTS.md#code_trace-with-only-a-question-with-agents-2026-12-16)). Since version 0.35.0, the server
  instructions begin with this advice, and 8 of 8 agents followed it in
  [a small test](../evals/RESULTS.md#a-line-that-tells-agents-to-ask-first-2026-12-16).
- **Whole code:** With a draft of `code: "whole"`, Haiku 5.5 used the tool in 17 of 20 runs in place of 7 of 12, but steps and
  cost did not fall with certainty ([results](../evals/RESULTS.md#whole-code-for-names-that-an-agent-knows-2026-12-16)).
- **Tests of callers, since 0.42.0:** Asked which tests run a function, Haiku 5.5 needed 21 % fewer turns with it, and its lists
  were slightly less accurate ([results](../evals/RESULTS.md#tests-that-run-a-function-2026-12-17)).

### `image_diff` in detail

What it does:

- **Two images:** It compares `before` and `after` pixel for pixel, in the richer of their two modes. A pixel counts as changed when
  any channel differs, alpha included.
- **Regions:** It counts the changes inside an allowed box or an allowed mask, and the changes outside it, with their bounds.
- **A report:** It answers with text that gives the sizes, the counts, the positions and the error figures. The answer below shows one.

When it beats the built-in way: [as exact as plain Claude Code, 38 % faster and 4 % cheaper, measured on plain PNG files only](../evals/RESULTS.md#image_diff-for-stray-changes-2026-12-21). It replaces a script that an agent would write with PIL or
NumPy each time.

Requirement: `uv` on `PATH`, in `~/.local/bin` or `~/.cargo/bin`, or outside Windows in `/opt/homebrew/bin` or `/usr/local/bin`. A uv
installed during a session counts from the next session.

Inputs, where `*` marks a required one:

- **`before`\*:** Path of the image before the edit.
- **`after`\*:** Path of the image after the edit. It has the same size as `before`.
- **`allowedBox`:** `[left, top, right, bottom]` in pixels, where right and bottom are exclusive. Not together with `allowedMask`.
- **`allowedMask`:** Path of a grayscale image of the same size, with 255 where changes are allowed and 0 elsewhere. Not together with
  `allowedBox`.
- **`threshold`:** From 0 to 255, default 0. Counts the pixels whose largest channel change is above it.
- **`heatmap`:** `true` or `false`, default `false`. Adds one gray PNG of the changes, described below.
- **`heatmapBox`:** `[left, top, right, bottom]` in pixels, where right and bottom are exclusive. Only with `heatmap`. It must be nonempty and inside the image. It defaults to the whole image.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`. Relative paths then belong to it.

Answer, for a pair of images with one changed area:

```text
800 × 200 pixels, compared in RGB.
Changed: 4,048 pixels, within [70, 36, 608, 105] (left, top, right, bottom; right and bottom are exclusive).
Largest change: 205 of 255 in one channel, at x=112, y=36.
Inside the allowed box [40, 30, 200, 110]: 4,031 pixels changed. Outside it: 17 pixels changed, within [603, 41, 608, 46].
Above the threshold 0 (a channel differs by more than that): 4,048 pixels.
MAE 3.162, RMSE 22.92, PSNR 20.93 dB.
```

Identical images give one line: `The images are identical: 4 × 3 pixels, RGB.` A note follows the answer for an image in another mode
than the comparison, for an image turned upright by its EXIF orientation, and for an animation of which only the first frame was used.

Heatmap: with `heatmap`, the answer is the report above, then one line that names the box of the heatmap and how to read its grays, then one gray PNG of that box:

```text
Heatmap: the box [0, 0, 6, 4], 6 × 4 pixels. Black is unchanged. A changed pixel is 64 + delta × 191 // 255, where delta is its largest channel change, so a change of 1 is dark gray (64) and a change of 255 is white.
```

The heatmap may have 1,568 pixels on its long side. A larger one is refused, and the refusal names a `heatmapBox` that fits: "The heatmap would be {w} × {h} pixels, above the limit of 1,568 on the long side." It is followed by one of these sentences:

- "Use heatmapBox [l, t, r, b], which shows every change."
- "Use heatmapBox [l, t, r, b], which surrounds the largest change at (x, y). Other changes lie outside it."
- "The images are identical, so leave out the heatmap."

Formats and modes:

- **Formats:** PNG, JPEG, WebP, GIF, BMP and TIFF with 8 bits per channel. Another format is refused with its name.
- **Modes:** Modes 1, P, LA, PA, CMYK and YCbCr become L, RGB or RGBA. Two images in different modes are compared in the richer one.
- **Refused:** 16-bit and floating-point images.

Limits:

- **Bytes:** 64 MiB per file and 200 MiB per call.
- **Pixels:** 64 million pixels per image.
- **Time:** 60 seconds per call.
- **Calls:** At most two image calls at once, and 32 more wait for their turn. A call waits
  before it reads its files. A further call is refused and can be tried again.
- **Memory:** On Linux, the worker's address space is limited to 6 GB or half of the memory, whichever is smaller.

Python environment:

- **Folder:** `<data>/python/<hash>/`. `<data>` is `CLAUDE_PLUGIN_DATA`, which Claude Code sets, and otherwise `~/.cache/ltcook-pantry`.
  `<hash>` is the first 16 hex digits of the SHA-256 of `uv.lock`.
- **Finished:** The file `ready` marks a finished installation. The two newest environments stay, and older ones are removed.
- **Install:** The first call runs `uv sync --frozen --no-build --no-dev --no-install-project --compile-bytecode --link-mode copy --no-progress`
  in `plugin/python`. It has 5 minutes. It needs the network the first time, for PyPI, and for a Python download when no Python 3.12 or
  newer is installed. uv gets the server's variables, so proxies and mirrors work.
- **Fresh install:** Remove the folder to force a fresh install.
- **Variable:** `CLAUDE_PLUGIN_DATA`, as above.
- **Worker environment:** The worker starts with an empty environment, except for `OPENBLAS_NUM_THREADS=1` and `DUCC0_NUM_THREADS=1`, which limit NumPy's math library and SciPy's Fourier transforms to one thread, and for `SystemRoot` on Windows.

### `image_diff_set` in detail

What it does:

- **Many pairs at once:** It compares up to 500 before/after pairs pixel for pixel, each with its own allowed box or mask, and with the same comparison as [`image_diff`](#image_diff-in-detail).
- **Every pair is accounted for:** The first line counts the pairs that were requested, checked, changed outside their region and left unchecked. A pair that could not be checked is never counted as fine.
- **Only the exceptions:** It names the pairs with changes outside, with the number and the bounds of those pixels, and the unchecked ones with the reason. Pairs that are fine are only counted.
- **One bad pair stops no other:** A missing or damaged file, another size, a wrong mask or a box outside the image leaves only its own pair unchecked.
- **Forgotten images:** With folders, it also counts the images in them that no pair names.

When to use it: after an edit of a whole set, such as a new price on every card, when nothing else on a card may change. For a single pair, a threshold, a heatmap or error measures, use [`image_diff`](#image_diff-in-detail). To look at the pictures, use [`image_compare_set`](#image_compare_set-in-detail).

When it beats the built-in way: when many images were edited and each has its own area. With Pillow at hand, plain Claude Code wrote a script and found the same cards. The tool cost 15 % less and took 21 % less time ([results](../evals/RESULTS.md#image_diff_set-for-24-cards-with-new-prices-2026-12-30)).

Requirement: `uv`, as for [`image_diff`](#image_diff-in-detail).

Inputs, where `*` marks a required one:

- **`pairs`\*:** 1 to 500 pairs, or the path of a JSON file that lists them, [described below](#pairs-from-a-file). Each pair has these inputs:
  - **`key`\*:** The name of the pair in the answer, up to 300 characters. Each pair has its own.
  - **`before`, `after`:** Paths of the two images. One may be left out when its folder is given, and is then `key`.
  - **`allowedBox`:** `[left, top, right, bottom]` in pixels of the upright image, where right and bottom are exclusive.
  - **`allowedMask`:** Path of a grayscale image of the same size, with 255 where changes are allowed and 0 elsewhere. A pair takes a box or a mask, not both. Without either, the pair must not have changed at all.
- **`beforeFolder`, `afterFolder`, `maskFolder`:** Folders in which the paths of the pairs start. A whole path stays as it is.
- **`from`:** The key of the first pair to check. The pairs before it are left out, and the first line says how many. An answer that did not reach all pairs names it.
- **`cursor`:** The mark of the next part of a long answer. Repeat the other inputs with it.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`.

A call for four cards:

```json
{
  "beforeFolder": "old",
  "afterFolder": "new",
  "maskFolder": "masks",
  "pairs": [
    { "key": "a.png", "allowedBox": [2, 2, 6, 6] },
    { "key": "b.png", "allowedBox": [2, 2, 6, 6] },
    { "key": "c.png", "allowedMask": "c.png" },
    { "key": "d.png", "allowedBox": [2, 2, 6, 6] }
  ]
}
```

Its answer:

```text
4 pairs requested, 3 checked, 2 with changes outside the allowed region, 1 unchecked.
Without a change outside: 1 changed only inside the allowed region, and 0 did not change at all.
Changed outside the allowed region (2):
- b.png: 1 pixel outside, within [6, 5, 7, 6]. 0 inside the box [2, 2, 6, 6].
- c.png: 1 pixel outside, within [7, 7, 8, 8]. 1 inside the mask masks/c.png.
Unchecked (1):
- d.png: after (new/d.png): There is no file at this path.
Images that no pair names: 0 in old, 0 in new, 0 in masks.
```

<a id="pairs-from-a-file"></a>

Pairs from a file: when the regions already lie in a JSON file, name it in place of the pairs. The call is then short for any number of cards:

```json
{ "pairs": "regions.json", "beforeFolder": "old", "afterFolder": "new", "maskFolder": "masks" }
```

The file is up to 8 MiB large and has one of two forms. It holds a list of pairs, exactly as `pairs` takes them, or an object that maps each key to its region. This file means the same four cards, and two more:

```json
{
  "a.png": [2, 2, 6, 6],
  "b.png": [2, 2, 6, 6],
  "c.png": "c.png",
  "d.png": [2, 2, 6, 6],
  "back.png": null,
  "e.png": { "after": "e-final.png", "allowedBox": [2, 2, 6, 6] }
}
```

- **A list of four numbers** is the allowed box, and **a text** is the path of the mask.
- **`null`** says that the pair must not have changed at all.
- **An object** has the fields of a pair without `key`. An empty one is refused.
- **Paths** in the file start where those of a typed pair do: in the three folders, or in the workspace. They do not start at the folder of the file. When a mask is missing but would be found from there, the answer says so. It names the `maskFolder` to add only when no other mask of the list would change with it. The tool never uses such a mask unasked.
- **The order** of the file is the order of the answer, whose second line names the file and says how many pairs it lists.

When everything is fine, the first line ends with "All pairs were checked, and none changed outside its allowed region." When only the first frame of some pairs was compared, the first line says in how many, and limits that sentence. Both lists keep the order of `pairs`. Short notes at the end count the pairs that were compared in another mode, turned upright by their EXIF orientation, or compared by the first frame of an animation, and name up to ten of each.

Long answers: the lines about single pairs take up to 16,000 characters. Then the answer ends with a `cursor` for the next part. The pantry stores nothing between two calls, so the next call checks all pairs again. When the files, the inputs or the result differ by then, it is refused: "The images, the inputs or the result have changed since the answer with this cursor. Call again without `cursor`."

Pairs that were not reached: when a call reaches 2 GiB or its time, or its worker does not go on, one line says how many pairs are left and why, and names the first one. They count as unchecked and are not listed one by one. A call with the same inputs and `from` with that key goes on there. When the list of pairs changed in between, leave out `from`, because a pair that moved before that key would be checked by neither call. A call with a `cursor` takes only the pairs that the first part reached, in up to twice the time. If it still reaches fewer, it is refused and asks for fewer pairs.

What leaves a pair unchecked:

- **Its files:** One is missing, is too large, is no image, cannot be decoded or changed while it was read. A file that lost its end or has a wrong checksum counts as damaged too, also when a viewer still opens it. `image_diff` compares such a file.
- **Its region:** The mask has another size or holds another value than 0 and 255, or the box is empty or leaves the image.
- **The pair:** The images differ in size, or `before` and `after` are the same file. That also holds when one is a link to the other, a hard link, or the same path in another case on a file system that ignores case. Such a pair would always look unchanged.
- **A limit:** The call reached its bytes or its time, as described above.
- **The worker:** It ran out of time or memory for this pair. When it fails for the first five pairs in a row, the others are not tried.

Refusals of the whole call, before any image is read:

- **Two pairs with one key:** "Two pairs have the key {key}. Give each pair a key of its own."
- **Two regions:** "{key} has an allowedBox and an allowedMask. Give at most one of them."
- **An image that is not named:** "{key} names no after image. Give `after` or `afterFolder`."
- **A wrong key in `from`:** "No pair has the key {key}, which `from` names."
- **A file that is not exactly a list of pairs:** "No image was read. {file} has a wrong pair, {key}: …" The same holds for a file that is no JSON, an empty list, more than 500 pairs, an unknown field, and a name that stands twice in one object.

Limits:

- **Pairs:** 500 per call, also from a file.
- **Bytes:** 64 MiB per file, 200 MiB for the files of one pair, and 2 GiB per call. Pairs are compared in batches of at most 200 MiB. A file that several pairs name counts once, and is read once for each batch.
- **Pixels:** 64 million pixels per image.
- **Time:** 60 seconds per batch. After 4 minutes no further batch starts, or after 8 in a call with the `cursor` of an answer that did not reach all pairs.
- **Folders:** The count of images that no pair names covers up to 50,000 entries per folder and follows no link. The answer says when it may be too low.
- **Formats and modes:** As for [`image_diff`](#image_diff-in-detail). Of an animation, only the first frame is compared, and the answer says so.
- **Calls:** As for `image_montage`, at most two workers at once across all image tools. Another image call can run between two batches.

### `image_montage` in detail

What it does:

- **Panels:** It shows labeled regions of one or more image files as one PNG sheet, in a row, a column or a grid. Each panel names a file, and may have a caption and a region. The same file in several panels is read once.
- **Coordinates:** Its text gives the size of the sheet and the scale, then for each panel the region of its source and the place of its output on the sheet.
- **Page:** With two or more panels it also writes a page, one HTML file that shows one panel at a time and steps to the next with a click or a tap, for a person who compares the images. The page goes to `<data>/pages/`, where `<data>` is the data folder [described for `image_diff`](#image_diff-in-detail). Each new page removes pages older than a day. The agent gets the path, never the page itself.
- **File:** With `output` it also saves the picture of the answer as a new PNG file, with the same bytes. It never replaces a file, and it saves a sheet of one panel too.
- **Not read-only:** The tool sets `readOnlyHint`, `destructiveHint` and `openWorldHint` to `false`, because it only adds a file and reaches nothing outside the computer. Claude Code therefore does not run its calls in parallel with other read-only calls ([decision](Design.md#keep-the-sheet-of-a-montage-as-a-png-file-on-request)).

When it beats the built-in way: [the label was read in 4 of 4 runs at 26 % less cost than plain Claude Code, which lost points in two of them. A picture for a printer was saved at half the cost where no image library is installed, and at 31 % more cost where Pillow is](../evals/RESULTS.md#image_montage-with-a-png-file-2026-12-30). [Two earlier rounds](../evals/RESULTS.md#image_montage-with-its-page-on-the-same-case-2026-12-21) showed no gain. It replaces a script that crops or enlarges images, and a Read of each crop.

Requirement: `uv`, as for [`image_diff`](#image_diff-in-detail).

Inputs, where `*` marks a required one:

- **`panels`\*:** One to 24 entries, in the order of the sheet. Each entry has:
  - **`file`\*:** Path of the image file.
  - **`label`:** A caption on one line, up to 200 characters. It is drawn below its panel.
  - **`box`:** `[left, top, right, bottom]` in pixels, where right and bottom are exclusive. It wins over the shared `box`. It defaults to the whole image.
- **`layout`:** `row`, `column` or `grid`. It defaults to `row`.
- **`columns`:** The columns of a grid, up to the number of panels. Only with `grid`.
- **`box`:** One region for every panel that has no `box` of its own.
- **`scale`:** A positive factor for every panel. It defaults to 1.
- **`page`:** Whether to write the page. It defaults to `true`. With one panel no page is written.
- **`output`:** Path of a new file that ends in `.png`, for the picture of the answer. Relative paths start in the workspace, or in `checkout`. Missing folders are created. Without it no file of the workspace changes.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`.

Answer, for three panels of two files, where the first and the third panel show the same file:

```text
The sheet is 27 × 9 pixels, at scale 1.
Panels (boxes are [left, top, right, bottom]; right and bottom are exclusive):
1. a.png: source [0, 0, 10, 5], output [0, 0, 10, 5]
2. b.png: source [0, 0, 7, 9], output [10, 0, 17, 9]
3. ./a.png: source [0, 0, 10, 5], output [17, 0, 27, 5]
Page: /home/cook/.cache/ltcook-pantry/pages/montage-20261221-153012-3f2a9c1b.html
```

The last line names the page. When it cannot be written, the line reads `No page: it could not be written (EACCES).` with the code of the error, and the sheet is still answered. With one panel or `page: false` there is no such line.

With `output: "review/sheet.png"`, the text begins with one more line, `Wrote review/sheet.png: 27 × 9, RGBA.`, and the rest is as above. When the file cannot be written, the call is refused, for example with `review/sheet.png could not be written (EACCES).` The answer then has no picture, no part of the file stays and no page is written. A page that fails leaves a saved file as it is.

A labeled panel reads `1. "before" (a.png): source [...], output [...]`. A caption is drawn below its panel, which can make the cell taller and wider. `output` is the image area only, without the caption. The notes about converted modes, about an image turned upright by its EXIF orientation and about the first frame of an animation follow, as for [`image_diff`](#image_diff-in-detail). The answer then holds one PNG, the sheet.

Formats and modes:

- **Formats:** PNG, JPEG, WebP, GIF, BMP and TIFF with 8 bits per channel. Another format is refused with its name.
- **Modes:** L, RGB and RGBA are kept. Any other mode becomes an 8-bit image, and the answer says so.
- **Refused:** 16-bit and floating-point images, as for `image_diff`.

Refusals:

- **Columns without a grid:** "Give columns only together with the layout grid."
- **An `output` without `.png`:** "{output} must end in .png. It is written as a lossless PNG file."
- **An `output` with a colon** on Windows, such as `a.png:b.png`: "{output} contains a colon. On Windows it would write into another file."
- **An `output` that is an input,** also through a link: "{output} is an input. Write the result to a new file."
- **An `output` that exists:** "{output} exists. Choose another name." These four are refused before any image is read.
- **A sheet above the limit:** "The sheet would be {w} × {h} pixels, above the limit of 1,568 on the long side. Use scale {S} or less." When no scale fits, the sentence reads "… No scale makes it fit. Use fewer panels, a smaller box or shorter labels." instead. At a scale so large that the sheet exceeds the pixel budget or a side of 2³¹ pixels, the first sentence reads "The sheet at scale {scale} would be above the limit of 1,568 on the long side.", and the second sentence stays the same.

Limits:

- **Bytes:** 64 MiB per file and 200 MiB per call.
- **Pixels:** 64 million pixels per image, and 32 million pixels for the sheet.
- **Answer image:** At most 1,568 pixels on the long side of the sheet. A larger one is refused, as above.
- **Time:** 60 seconds per call.
- **Calls:** At most two image calls at once across all image tools. A call waits for its turn as for `image_diff`.

### `image_inventory` in detail

What it does:

- **Every image, decoded completely:** It says how many images of a folder are readable and names the others. So it finds a cut file whose header still looks fine.
- **Damage that opens:** It also names a PNG with a wrong checksum or without its end, a JPEG without its end, and a WebP whose picture data ends with 1,024 or more empty bytes that its decoder does not need. Many viewers open such files.
- **Copies:** It groups the images whose files have the same bytes, by their SHA-256. Apart from them it groups images with the same pixels in files that differ, such as a file that was saved again with other metadata or in another lossless format.
- **Overview:** It counts the images of each folder and gives the formats, the sizes as a viewer shows them, and the modes. It names the images behind a value that at most three have, unless there are more than six different values. It also names up to three images that are stored turned, and any whose suffix names another format.
- **Companions:** With `companions` it pairs each image with the file of the same name in the same folder, such as `basil.png` with `basil.txt`. It names the images without that file, the files without an image, the files that several images share, empty files, and names that differ only in case. It never opens a companion.
- **No change:** It writes no file.

When it beats the built-in way: for a folder of many images, above all when each has a companion file or when damage matters. With Pillow at hand, plain Claude Code wrote two to four scripts for 160 images, and in 2 of 4 runs they passed a photo that had lost its end. The tool cost 40 % less there and 19 % less for 40 images ([results](../evals/RESULTS.md#image_inventory-on-folders-of-picture-cards-2026-12-27)). For the size or the checksum of a single image use `file_inspect` or a short command.

Requirement: `uv`, as for [`image_diff`](#image_diff-in-detail).

Inputs. Give either `folder` or `files`:

- **`folder`:** Path of the folder to examine.
- **`files`:** 1 to 500 paths of image files. The tool then looks for the companions of these images, but not for companions without an image.
- **`recursive`:** `false` stays in the folder itself, and the answer names the subfolders that it did not search. It defaults to `true`. Only with `folder`.
- **`exclude`:** Up to 50 names of folders to leave out, such as `["drafts"]`, at any depth and in any case. Names, not paths. Only with `folder`.
- **`companions`:** Up to 10 suffixes, such as `[".txt"]` or `[".caption.txt", ".json"]`. Without it nothing is paired.
- **`rows`:** How many images to list in detail, from 0 to 200. It defaults to 0, because the answer names every kind of finding without it.
- **`after`:** The path of the last image of the previous page, to list the rows behind it. Only with `rows`. Such a page reads only its own images and repeats no finding.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`.

Answer, for a folder of plant cards with `companions: [".txt"]` and `exclude: ["drafts"]`:

```text
assets/cards: 160 images in 8 folders, all examined. 156 readable, 4 not.
Checked: every image decoded completely, the checksums of PNG files, the end of JPEG and WebP files, and the upright pixels for copies.
By folder: dune 20 (19 readable), garden 20, heath 20, hedge 20 (19 readable), marsh 20, meadow 20, shore 20 (19 readable), wood 20 (19 readable).
Formats: PNG (100), JPEG (32), WEBP (24). Sizes as a viewer shows them: 900 × 600 (154), 600 × 900 (1: marsh/clover.png), 900 × 599 (1: meadow/thistle.png). Stored turned: 1 (shore/samphire.jpg). Modes: all RGB.
Left out: 2 folders (Drafts, wood/drafts). Other files: 0.
Without .txt (3):
- dune/fern.png
- marsh/yew.png
- wood/briar.png
.txt without an image (2):
- garden/oak.txt
- heath/zinnia.txt
Several images for one .txt (1):
- garden/larch.txt: garden/larch.jpg, garden/larch.png
Empty .txt, 0 bytes (2):
- meadow/hazel.txt
- shore/lotus.txt
Damaged or unreadable (4):
- dune/elm.jpg: The file is not a readable image.
- hedge/ivy.png: The file is not a readable image.
- shore/maple.jpg: The end of the file is missing, although it opens.
- wood/poppy.png: A checksum in the file is wrong or its end is missing, although it opens.
The suffix names another format (2):
- heath/cedar.png: JPEG
- meadow/orchid.jpg: WEBP
Byte-identical (2 groups, 4 images):
- dune/aspen.png, marsh/aspen.png
- garden/dogwood.png, heath/dogwood.png
Same pixels in files that differ (2 groups, 5 images):
- garden/dogwood.png, heath/dogwood.png, wood/rowan.png
- hedge/holly.png, shore/holly.webp
`rows: 50` lists each image with format, size, mode, frames, bytes and SHA-256.
```

Each kind of finding shows at most 50 lines and says how many more there are. With `rows`, CSV follows with one line for each image, in the order of the paths. The size is the upright one, after the EXIF orientation, and `companion` is `ok`, `missing`, `shared`, `case` or `empty`:

```text
file,format,width,height,mode,frames,bytes,sha256,companion,problem
coast/marram.png,PNG,136,96,RGB,1,6803,ff2c607920703356fc34c3e57a7c17af6043683cf24194a6671dd40449a7f7e8,ok,
```

What it does not decide or read:

- **Formats:** It takes files that end in `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.bmp`, `.tif` or `.tiff` as images, and counts all others by suffix.
- **Not decoded:** A 16-bit or floating-point image and a format that the worker does not read are listed as "Not decoded", not as unreadable, because they need not be damaged. So is a whole picture whose metadata cannot be read. Pillow does not tell some rare kinds from a damaged file, such as a TIFF in color with 32 bits per channel or a JPEG with 12 bits. They are listed under "Damaged or unreadable" as "The file is not a readable image."
- **Several pictures in one file:** Of an animation, a TIFF with several pages or a phone photo of the kind MPO, only the first picture is decoded, and the file is never compared by its pixels. Damage behind the first picture is mostly not found, such as the lost end of an animated GIF. The rows give the number of frames.
- **Changed bytes:** A few wrong bytes inside a JPEG or a WebP cannot be told from a picture, and it does not report them. The same holds for a short empty end, and for one of a lossless WebP that its decoder reads completely, as in a flat area or in pure noise.
- **Texts of companions:** It knows only their size, so a text that holds nothing but spaces is not named as empty.
- **Similar images:** A resized or recompressed copy has other pixels, so it is not named as a copy.
- **Links:** `folder` itself may be a link. Below it no link is followed, and the answer names those that it passed.

Refusals:

- **Both or neither:** "Give exactly one of folder and files."
- **An input of the folder with files:** "Give recursive and exclude only together with folder."
- **A path in `exclude`:** "exclude takes folder names, such as drafts, and no path: {name}"
- **A page without rows:** "Give after only together with rows above 0."
- **A missing folder:** "There is no folder at {folder}."
- **A companion in `files`:** "{file} has a companion suffix. Give only image files in `files`."

Limits:

- **Bytes:** 64 MiB per file. A larger file is listed as "Not examined". One call reads up to 2,000 images and 2 GiB, in batches of at most 200 MiB, and one worker examines one batch.
- **Pixels:** 64 million pixels per image.
- **Folders:** The walk opens no further folder after 50,000 entries.
- **Partial result:** When a call stops at one of these limits, its first line begins with "Partial result" and says from which image on nothing was examined, or that folders are missing. It begins so too when a folder could not be read.
- **Time:** 60 seconds per batch. 100 photos of 12 megapixels took 7 seconds on one computer.
- **Calls:** As for `image_montage`, at most two workers at once across all image tools. Another image call can run between two batches.

### `image_crop_set` in detail

What it does:

- **Exact crops:** It cuts regions out of one or more images and writes each as a PNG with exactly the pixels of its box, alpha included, at the original size. The worker opens each PNG again and compares it with the crop before anything is written.
- **Upright boxes:** A box counts in pixels of the image as a viewer shows it, after the EXIF orientation.
- **No metadata:** The PNG files hold nothing but pixels, so a place, a comment or a color profile of the image does not travel along.
- **A manifest:** `manifest.json` in the same folder says for each crop which image and box it came from, with the SHA-256 of both files. So a later change of the image shows, and the same set can be made again.
- **All or nothing:** The set goes into a new folder, which appears only when every file is written. With any problem nothing is written, and one answer names every image that cannot be decoded and every box with a problem. A missing file, a wrong name and a limit are found before that, and the answer names only the first one. When the server itself is ended while it writes, a folder beside `output` with a name such as `.crops.1a2b3c4d.tmp` can remain.

When it beats the built-in way: for several regions, above all when a photo is stored turned or its metadata must not travel along. With Pillow at hand, plain Claude Code cut 11 regions out of three pictures just as exactly, with one script and mostly a second one that checked it. The tool cost 23 % less ([results](../evals/RESULTS.md#image_crop_set-for-twelve-regions-of-three-pictures-2026-12-27)). To look at a region without saving it, use [`image_montage`](#image_montage-in-detail).

Requirement: `uv`, as for [`image_diff`](#image_diff-in-detail).

Inputs:

- **`output`\*:** Path of the new folder. Missing folders above it are created. Nothing may have this name yet, also no link that leads nowhere.
- **`crops`\*:** 1 to 200 regions. Each has these inputs:
  - **`file`\*:** Path of the image. Crops that name the same file share it, and it is read and decoded once.
  - **`box`\*:** `[left, top, right, bottom]` in pixels of the upright image, where right and bottom are exclusive. It must lie inside the image.
  - **`name`\*:** The PNG inside `output`, such as `coast.png` or `map/coast.png`.
  - **`sha256`:** The SHA-256 that the image must have, such as `source_sha256` of an older manifest. With another one nothing is written.
- **`preview`:** `true` checks the names, the images, their SHA-256 and the boxes, and writes nothing. It does not check whether the PNG files stay within 60 MiB or whether the folder can be written. The answer then also gives the SHA-256 of each image. It defaults to `false`. Because a refused call writes nothing either, a set needs no preview first.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`.

Answer, for four crops of two images:

```text
Wrote 4 crops of 2 images and manifest.json to the new folder assets/crops. Nothing else changed.
Checked: each PNG has exactly the pixels of its box in the upright image, at the original size with alpha, and no metadata.
manifest.json gives for each crop file, source, source_sha256, box, width, height and sha256.
- assets/map.png, 2400 × 1600: coast.png 400 × 300, harbor.png 280 × 295.
- assets/shelf.jpg, 1800 × 2400; turned upright by its EXIF orientation: jar.png 300 × 420, lid.png 293 × 191.
```

It names up to 24 crops of each image and counts the rest. The line of an image also says when it was converted to 8 bits per channel, when it has several frames, of which only the first is used, and when it has a color profile other than sRGB. The crops leave that profile out, so their colors may look different.

The manifest has one line for each image and each crop, shown here for one of each:

```json
{
  "version": 1,
  "tool": "image_crop_set",
  "sources": [
    {"file":"../map.png","sha256":"1ce5…5704","format":"PNG","mode":"RGBA","width":2400,"height":1600,"notes":[]}
  ],
  "crops": [
    {"file":"coast.png","source":"../map.png","source_sha256":"1ce5…5704","box":[120,80,520,380],"width":400,"height":300,"sha256":"9138…d746"}
  ]
}
```

`source` starts at the folder of the manifest. When the image or the folder lies outside the workspace, only the file name of the image is given, because the path could name a private folder. The manifest holds no date, so the same call gives the same files in the same environment. Another version of Pillow may compress a PNG differently.

Refusals:

- **A box that leaves its image, an empty box, or an image that cannot be read:** "Nothing was written. Call again without these crops, or with corrected ones:", followed by one line for each, such as "- tag.png: the box [1500, 2210, 1810, 2330] leaves assets/shelf.jpg, which is 1800 × 2400 upright."
- **A folder that exists:** "{output} exists. Give the path of a new folder. Nothing was written."
- **An image that has changed:** "Nothing was written, because an image is not the expected one:", followed by its SHA-256.
- **A name that leaves the folder:** A name must end in `.png` and must work on Linux, macOS and Windows, so `..`, a leading `/`, the characters `< > : " \ | ? *` and names that Windows reserves, such as `con.png`, are refused.
- **Two names for one file:** "{name} and {name} would be the same file. Give each crop its own name." Names that differ only in case count as the same.

Limits:

- **Crops:** 200 per call, with 100 million pixels and 60 MiB of PNG files together.
- **Bytes:** 64 MiB per image and 200 MiB per call.
- **Pixels:** 64 million pixels per image.
- **Formats and modes:** As for [`image_montage`](#image_montage-in-detail).
- **Time:** 60 seconds per call.
- **Calls:** As for `image_montage`, at most two workers at once across all image tools.

### `image_replace_set` in detail

What it does:

- **A complete set:** It writes a new folder with every file that `expected` lists. The files that `replacements` names come from their replacement, and all others from `base`.
- **Byte for byte:** Every file is copied as it is, so no picture is encoded again. The copies are new files and never links.
- **Checked before it writes:** Every file of `expected` must be in `base` with its SHA-256, also one that is replaced, because an outdated `base` is the risk. Every replacement must have its SHA-256. A replacement for a name with a PNG, JPEG, GIF, WebP, BMP or TIFF suffix must begin as a file of that format does. Other suffixes, also of images, are not compared with the content, and no picture is decoded.
- **Checked while it writes:** Each file is hashed while it is copied, and each copy is read back once before the folder gets its name. So a file that changed after the check stops the call.
- **A manifest:** `manifest.json` in the new folder says for each file whether it was kept or replaced, with its SHA-256. It can be `expected` for the next revision.
- **All or nothing:** The folder appears only when every file is written. With any problem nothing is written, and one answer names all problems of the names and files. A missing `base`, a list of another form and a limit are found before that. When the server itself is ended while it writes, a folder beside `output` with a name such as `.deck.1a2b3c4d.tmp` can remain.

It only replaces and keeps. It adds no file, removes none and renames none, and it corrects no spelling. To look at two sets side by side, use [`image_compare_set`](#image_compare_set-in-detail). To check that pixels changed only inside allowed regions, use `image_diff_set`.

Requirement: none of its own. It is a tool of `pantry-images`, which offers its tools only where [`uv`](#image_diff-in-detail) is found.

Inputs:

- **`base`\*:** The folder with the approved set.
- **`expected`\*:** The files of the set with their SHA-256 in `base`. The names start in `base` and use `/`. It takes one of two forms:
  - Rows of `name` and `sha256`, 1 to 2,000.
  - The path of a file that lists them. It is a list as `sha256sum` writes it, or the `manifest.json` of `image_replace_set` or of [`image_crop_set`](#image_crop_set-in-detail). A `./` before a name of the list is left out. Of a crop set, the crops count and not their sources.
- **`replacements`\*:** 1 to 500 rows. Each has these inputs:
  - **`name`\*:** The file of the set that is replaced, spelled as in `expected`.
  - **`file`\*:** Path of the replacement. It may have another name and lie anywhere.
  - **`sha256`\*:** The SHA-256 of the approved replacement.
- **`output`\*:** Path of the new folder, outside `base`. Missing folders above it are created. Nothing may have this name yet.
- **`preview`:** `true` runs the checks, gives the same answer and writes nothing. It does not check whether the folder can be written. It defaults to `false`. Because a refused call writes nothing either, a set needs no preview first.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`.

The list of `sha256sum` for a whole folder comes, for example, from this command inside it. Run it when the set is approved, not when it is about to be revised:

```shell
find . -type f -exec sha256sum {} + > ../deck.sha256
```

Answer, for a deck of four cards of which one is corrected:

```text
Wrote 4 files and manifest.json to the new folder out/deck: 1 replaced, 3 kept. base and the replacements were only read.
Checked: all 4 files of the set were in base with the SHA-256 that `expected` gives, also those that are replaced. Each replacement had its SHA-256, and each one for a name with a PNG, JPEG, GIF, WebP, BMP or TIFF suffix begins as that format does.
Read back after writing: each of the 4 files of the set has the SHA-256 in manifest.json, so nothing needs to be verified again.
Each entry of `files` in manifest.json has `file`, `sha256` and `decision` (kept or replaced), and a replaced one also `base_sha256` and `source`.
Replaced:
- south/a.png from proofs/green.png
base has no other files.
```

It names up to 24 replacements and counts the rest. A replacement that equals the approved file is marked as such. Files and links of `base` that `expected` does not list are not copied. The answer counts them and names the first five. It names the folders of `base` that it could not read, and says that `base` has no other files only when it read all of it. Empty folders are not made.

The manifest has one line for each file, in the order of the names:

```json
{
  "version": 1,
  "tool": "image_replace_set",
  "files": [
    {"file":"north/a.png","sha256":"1ce5…5704","decision":"kept"},
    {"file":"south/a.png","sha256":"9138…d746","decision":"replaced","base_sha256":"40aa…07f2","source":"../../proofs/green.png"}
  ]
}
```

`source` starts at the folder of the manifest. When the replacement or the folder lies outside the workspace, only the file name is given, as in the manifest of `image_crop_set`.

Names:

- A name of the set must work on Linux, macOS and Windows, so `..`, a leading `/`, the characters `< > : " \ | ? *` and names that Windows reserves, such as `con.png`, are refused.
- Two names that differ only in case, or in how a letter is composed, are one file on Windows or macOS, and are refused. So are two such folders, such as `North/a.png` beside `north/b.png`, because the two would become one folder.
- `manifest.json` in the root of the set belongs to the tool. One in `base` or in `expected` is not part of the set. When `expected` lists it, it is not checked, and the answer says so.

Refusals for wrong files or names start with "Nothing was written. Correct these and call again:", followed by one line for each problem, such as "- north/a.png in base has the SHA-256 {found}, not {expected}.". A folder that exists is refused with "{output} exists. Give the path of a new folder. Nothing was written." Links are refused: a file of `base` that is one or lies behind one, and a replacement that is one. `base` itself may be a link.

Limits:

- **Files:** 2,000 in the set.
- **Bytes:** 2 GiB together, for the files of `base` that `expected` lists, for the new set, and for the replacement files, each counted once. The sizes are compared before any of these files is read.
- **Replacements:** 500 per call.
- **Folder:** `base` may hold up to 50,000 files and folders.
- **Expected file:** 8 MiB.
- **Problems:** An answer names up to 20 and counts the rest.

### `image_compare_set` in detail

What it does:

- **Pairs by name:** It finds the images of two folders, such as the drafts and the finals of a set of illustrations, and puts those with the same path below the two folders into one row.
- **A page of pairs:** One call returns one PNG with up to 12 rows. The left image stands beside the right one, under the number and the name of the row. Both are fitted into places of the same size, never cropped or stretched.
- **No shifted pair:** Where an image is missing, unclear or unreadable, its place stays empty and says why.
- **All pages at once:** The first answer gives a cursor for each further page, so that an agent can ask for all of them in one step.
- **No judgment:** It does not say which pairs differ. It says only when both files of a pair have the same bytes. It changes no file.

When it beats the built-in way: when two versions of a whole set need a look at every pair, above all when images are missing or were renamed. With Pillow at hand, plain Claude Code drew its own contact sheets and saw the same differences. The tool cost 15 % less ([results](../evals/RESULTS.md#image_compare_set-for-two-versions-of-26-cards-2026-12-27)). To compare the pixels of one pair, use [`image_diff`](#image_diff-in-detail), and to see one pair or a detail larger, [`image_montage`](#image_montage-in-detail).

Requirement: `uv`, as for [`image_diff`](#image_diff-in-detail).

Inputs, of which either both folders or `pairs` are needed:

- **`left`, `right`:** Paths of the two folders. Their subfolders are included. Links below them are not followed, and the first answer names them. When one folder lies inside the other, also behind a link, the outer one leaves it out.
- **`pairs`:** Up to 500 pairs of images that belong together under different names. Each has `left`, `right` or both, and optionally `key`, the name of the row. With the two folders, the paths start below them, and a named image takes part in no other row. Without the folders, only these pairs are shown, in the order given.
- **`pageSize`:** Rows on one page, 1 to 12. It defaults to 8. Fewer rows are drawn larger.
- **`cursor`:** The mark of a later page. Repeat the other inputs with it, except `pageSize`, which the cursor already holds.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`.

How it pairs two folders:

1. Images with the same path below the two folders belong together. `sea/a.png` and `sun/a.png` do not.
2. The images that are left over are paired by the path without its suffix and in any case, such as `cover.webp` with `Cover.png`.
3. When a name fits several images of one folder and at least one of the other, all of them stay in one row. That row is counted as unclear and names them. The tool does not guess.

Answer, for two folders with six rows and `pageSize: 4`:

```text
6 rows, one for each name. Matched: 4. Only in assets/draft: 1 (spring/leaf.png). Only in assets/final: 1 (spring/moss.png).
This page shows rows 1 to 4 of 6, assets/draft at the left and assets/final at the right of each pair:
1. cover.webp | Cover.png: 1,200 × 900
2. map.png: 2,400 × 1,600, the same file on both sides
3. shelf.jpg: 1,800 × 2,400, turned upright | 1,350 × 1,800
4. spring/leaf.png: 1,200 × 800 | missing
Drawn at 15 to 45 % of the original size.
1 more page. Call again with the same inputs and one `cursor` each, all at once: 5-4-167afcb22ff4
```

One size stands for both images of a pair. The counts, the links that were not followed and all cursors stand only in the first answer, and a later one ends with the next cursor or with "This is the last page." It names up to 50 images of a kind and up to 24 cursors. A line also says when an image has several frames, of which only the first is shown. The answer then holds one PNG, the page.

Images are opened page by page. So each answer counts the images that it could not show, but the first one cannot say whether a later page has a damaged image.

When a subfolder cannot be opened, every answer starts with "Partial result, because these folders could not be read:" and names them.

Refusals:

- **A cursor of another state:** "The images or the inputs have changed since the answer with this cursor. Call again without `cursor`, and use the new ones." A cursor holds a mark of all rows and of the size and times of every file, so no one compares pages of two states. The pantry stores nothing between two calls, so the sentence cannot say what changed. When an image changes while its call waits, the call is refused too: "An image of this page changed before it was read. Call again without `cursor`."
- **Two rows with one name:** "Two rows would be named {name}. Give each pair a `key` of its own."
- **A named image that is not there:** "The left folder has no image {name}. With two folders, a pair names paths below them."
- **A page that is too large:** "The images of this page have more than 200 MiB. Call again with `pageSize: {n}`." For a later page, the sentence names a `cursor` with fewer rows instead.
- **Too many images:** "There are {n} rows, above the limit of 5,000. Compare two subfolders."

Limits:

- **Rows:** 5,000 in a comparison and 12 on a page. A folder may have up to 50,000 entries.
- **Bytes:** 64 MiB per file and 200 MiB per page. A larger file keeps its place, and the text names it.
- **Pixels:** 64 million pixels per image.
- **Answer image:** At most 1,568 pixels on the long side. Small images are enlarged to four times their size at most.
- **Formats and modes:** As for [`image_montage`](#image_montage-in-detail). Transparent pixels are shown on white.
- **Time:** 60 seconds per page.
- **Calls:** As for `image_montage`, at most two workers at once across all image tools. Up to 32 calls wait for their turn.

### `image_similarity` in detail

What it does:

- **One image against many:** It compares a reference image with every image of a folder, or of a list of files, and lists the closest ones first.
- **Finds versions of a picture:** It finds copies that were resized, stretched, saved again in another format or quality, or stored turned. With `mirror: true` it also finds mirrored ones.
- **Names copies apart:** Files with the same bytes as the reference stand in a line of their own and not in the ranking.
- **Shows small changes:** For each image it gives the largest difference within one small field, and where that field lies. So a sign with another word shows, although the rest is the same.
- **One picture to judge by:** The answer also shows the reference and up to 11 of the closest images in one picture, so nobody has to open them one by one.
- **No verdict:** It suggests candidates and does not say which ones are the same picture. It changes no file.

When it beats the built-in way: when versions of a picture have to be found among many. Plain Claude Code with Pillow wrote its own comparison and found exactly the right pictures in 7 of 8 runs. With the tool it was 8 of 8, at 40 % less cost ([results](../evals/RESULTS.md#image_similarity-for-the-versions-of-one-sign-2026-12-27)). To see a detail larger, give the paths to [`image_montage`](#image_montage-in-detail). To compare two images of one size pixel by pixel, use [`image_diff`](#image_diff-in-detail). To find copies among all images of a folder, use [`image_inventory`](#image_inventory-in-detail).

Requirement: `uv`, as for [`image_diff`](#image_diff-in-detail).

Inputs, of which `file` and either `folder` or `files` are required:

- **`file`:** Path of the reference. When it lies in the folder itself, it is left out there, also behind a link.
- **`folder`:** Path of the folder to search. Links below it are not followed, and the answer names them. Files of a kind that the tool does not read are counted by their suffix.
- **`files`:** 1 to 500 paths of images, in place of `folder`.
- **`recursive`:** Whether subfolders are searched too. It defaults to `true`.
- **`exclude`:** Names of folders to leave out, at any depth and in any case, such as `["drafts"]`. They are names and not paths.
- **`mirror`:** Whether each image is also compared as its mirror image. It defaults to `false`. The closer of the two counts, and the answer says "mirrored" when it was the mirrored one.
- **`top`:** How many images to list, 1 to 50. It defaults to 10.
- **`picture`:** Whether the answer also has the picture. It defaults to `true`.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`.

Answer, for 84 images with `mirror: true` and `top: 7`:

```text
Compared inbox/sign.png, 960 × 640, with 83 of 84 images in assets, each also mirrored.
Not compared: 1 (assets/north/050.jpg: The file is not a readable image.)
The same bytes, by SHA-256: 1 (assets/north/014.png).
The closest 7 of the other 82. distance (method 1, shapes at 32 × 32 and colors at 8 × 8) grows from 0 as shapes and colors differ, and a small one proves nothing. local is the largest difference within one small field, with that field in pixels of inbox/sign.png:
1. assets/east/063.jpg: distance 0.0018, local 0.5 % at [60, 520, 120, 560], 768 × 512, turned upright
2. assets/east/047.webp: distance 0.0022, local 0.5 % at [300, 360, 360, 400], 960 × 640
3. assets/west/058.jpg: distance 0.0036, local 1.9 % at [300, 320, 360, 360], 720 × 480, mirrored
4. assets/south/032.jpg: distance 0.0046, local 3.0 % at [600, 320, 660, 360], 480 × 320
5. assets/south/071.png: distance 0.0079, local 4.8 % at [240, 280, 300, 320], 180 × 120
6. assets/west/009.jpg: distance 0.0201, local 25.3 % at [600, 320, 660, 360], 720 × 480
7. assets/north/066.jpg: distance 0.0241, local 23.7 % at [300, 320, 360, 360], 576 × 384, mirrored
The picture shows inbox/sign.png first and then 1 to 7, each fitted into a place of the same size. The mirrored ones are shown as they are stored.
```

The first five are versions of the sign. The last two show the same sign with another word, which `local` and the picture reveal.

The answer then holds one PNG. Two images stand side by side in each row, under their numbers and sizes, and an image that was closer as its mirror image is marked "(mirrored)" and shown as it is stored. When the picture cannot be drawn, or an image has changed since it was compared, the last line says so and the ranking is still there.

How it measures, which the answer calls method 1:

1. Each image is decoded upright, put on white where it is transparent, and shrunk to 64 × 64 without regard to its proportions. An image whose proportions differ by more than 2 % is marked "other proportions".
2. `distance` adds two parts. The first compares the pattern of light and dark at 32 × 32: it is 1 minus the correlation of the brightness, from 0 for the same pattern to 2 for the opposite one. A small constant in it lets very faint structure count less, such as slight noise on an empty page. The second is the mean difference of the colors at 8 × 8, from 0 to 1.
3. `local` is the largest mean difference of the colors in one of 16 × 16 fields. Of equal fields, the first in reading order counts.
4. Equal distances are ordered by `local` and then by name, so that the same images always give the same answer.

What it finds and misses, measured on the drawn sign of [the evaluation](../evals/image-similarity/case.yaml):

| Change of the picture | `distance` | `local` |
| --- | --- | --- |
| Stretched to a square | 0.000 | 0.1 % |
| JPEG of quality 20 | 0.008 | 1.4 % |
| Shrunk from 960 × 640 to 96 × 64 | 0.017 | 12.3 % |
| 15 % brighter | 0.068 | 10.1 % |
| 1 % cut off at each side | 0.071 | 13.0 % |
| In gray | 0.142 | 26.0 % |
| 2 % cut off at each side | 0.260 | 26.2 % |
| Turned by 90 degrees | 0.622 | 47.1 % |
| In a white frame of 2 % of its width | 0.673 | 51.8 % |
| 10 % cut off at each side | 0.793 | 39.6 % |
| *For comparison: the nearest unrelated picture* | 0.384 | 40.1 % |

So a turned copy whose file does not say that it is turned (its EXIF orientation), a picture in another frame and a large crop rank among unrelated images. A crop of only 2 % already ranks behind the lookalikes. The numbers depend on the picture: one with little contrast between its parts gives smaller distances throughout. On a white page with one short line of text, resized and compressed versions came out at 0.025 or less, and an empty page or the same line in another place at 0.05 or more. Other words in the same place came out between 0.0001 and 0.066, so on such a page the numbers cannot tell them from a version.

Partial results: the first line begins with "Partial result:" when the call reached a limit or could not open a folder. It names the first image that was not examined, or says that folders are missing. Folders that could not be opened are named below it. An image that cannot be compared is counted with its reason, for up to ten images.

Refusals: When the reference is not a readable image, or when no image could be compared, the call fails and gives the reason.

Limits:

- **Images:** 2,000 in one call and 500 in `files`. A folder may have up to 50,000 entries.
- **Bytes:** 64 MiB per file and 2 GiB in one call.
- **Pixels:** 64 million pixels per image.
- **Picture:** The reference and 11 images, or fewer when they have more than 200 MiB together. It has at most 1,568 pixels on the long side.
- **Formats and modes:** As for [`image_diff`](#image_diff-in-detail). Of an animation, only the first frame is compared, and the answer says so.
- **Time:** 60 seconds for each batch that the worker decodes, and for the picture.
- **Calls:** As for `image_montage`, at most two workers at once across all image tools. Up to 32 calls wait for their turn.

### `image_locate_crop` in detail

What it does:

- **One crop against many images:** It looks for a crop in every image of a folder, or of a list of files, and names the image and the place that it was taken from.
- **Changed crops too:** The crop may have been enlarged or reduced up to 4 times, saved again in another format or quality, turned by up to 10 degrees, made brighter or darker, or have transparent parts.
- **A decision with its reasons:** The first line says that one place fits, that several fit equally well, that the crop shows too little to tell, or that none fits. Places in the same image count as rivals too.
- **Ready for the next step:** Each place has its box in the source, its scale and angle, the four corners and the formula from crop to source pixels. The box fits into [`image_crop_set`](#image_crop_set-in-detail), which cuts the region again, and into [`image_composite`](#image_composite-in-detail), which puts an edited crop back.
- **One picture to judge by:** The answer also shows the crop, the same part of the source fitted to it, and the outline on the whole source. It changes no file.

When it beats the built-in way: when nobody wrote down where a crop came from. Haiku 5.5 named the origin of five pieces of 20 sheets correctly in every run with the tool, in about a minute. Without it, it wrote its own template matching and finished within 15 minutes in only 1 of 4 runs ([results](../evals/RESULTS.md#image_locate_crop-for-five-pieces-of-20-sheets-2026-12-28)). To find other versions of a whole image, use [`image_similarity`](#image_similarity-in-detail). To compare the crop with its place pixel by pixel, cut the box and use [`image_diff`](#image_diff-in-detail).

Requirement: `uv`, as for [`image_diff`](#image_diff-in-detail).

Inputs, of which `file` and either `folder` or `files` are required:

- **`file`:** Path of the crop. When it lies in the folder itself, it is left out there, also behind a link.
- **`folder`**, **`files`**, **`recursive`**, **`exclude`** and **`checkout`:** As for [`image_similarity`](#image_similarity-in-detail).
- **`scale`:** The sizes to try, as `[smallest, largest]` in source pixels per pixel of the crop, from 0.05 to 20. It defaults to `[0.25, 4]`. A crop that was enlarged to twice its size has the scale 0.5. `[1, 1]` looks only for a crop in about its own size and is the fastest. A find can lie a little outside of the sizes and angles, because it is fitted afterwards.
- **`angle`:** The largest angle to try in both directions, 0 to 30 degrees. It defaults to 10.
- **`picture`:** Whether the answer also has the picture. It defaults to `true`.

Answer for a piece that was enlarged and turned, among 20 sheets:

```text
One place fits: sheets/03.png, box [514, 427, 766, 613], match 99.9 %.
Boxes are [left, top, right, bottom] in pixels of the upright image, right and bottom excluded. scale is source pixels per crop pixel, the angle is how the crop has to be turned to fit, and the formula leads from a point (u, v) of the crop to (x, y) in the image, with the center of the first pixel at 0.5.
1. sheets/03.png, 1,440 × 640: box [514, 427, 766, 613], match 99.9 %, fine detail 99 %, mean color difference 0.6 %, corners within 0.5 px
   scale 0.6666, turned 4° clockwise, corners (526.2, 426.8) (765.6, 443.6) (753.8, 613.2) (514.4, 596.4)
   x = 0.665007·u − 0.046497·v + 526.226, y = 0.046497·u + 0.665007·v + 426.841
The next distinct place, in sheets/15.png at [34, 473, 286, 640], matches 87.5 %.
Searched 20 of 20 images in sheets for inbox/c.png, 360 × 255, at 0.25 to 4 source pixels per crop pixel and up to 10° either way (method 1).
The picture shows place 1: the crop, the same part of the source fitted to it, and the outline on the whole source.
```

The geometry in the answer:

- **Points:** `(u, v)` is a point of the crop and `(x, y)` the same point of the source, both from the top left corner in pixels of the upright image. The first pixel covers 0 to 1, and its center is at 0.5.
- **Scale and angle:** `scale` is source pixels per crop pixel. The angle says how the crop has to be turned to fit.
- **Box:** The smallest upright box of whole source pixels around the place, as `[left, top, right, bottom]` with right and bottom excluded, cut at the edges of the source. For a turned crop it holds more than the crop, and the corners are exact.
- **Uncertainty:** "corners within 0.5 px" says how far a corner could move before the part that does not match doubles.

How it decides, which the answer calls method 1:

| The answer | When |
| --- | --- |
| One place fits, with exactly the pixels of the crop | Every visible pixel is equal there, and nowhere else in any of the images |
| One place fits | The colors match by at least 80 % (their correlation), the fine detail alone by at least 60 %, and the mean difference of the colors is at most 4 %. With a match of 97 % the colors may differ more, as in a brighter copy, and the answer then says "in other colors or brightness". At least 90 % of the crop lies inside the image, and its corners are certain to 5 % of its side |
| Ambiguous | Further places have the same pixels, or their mismatch is less than three times that of the best place. A place in other colors that matches better than the best place counts too. Two finds that are closer together than the answer is certain are one place |
| The crop shows too little | A place matches, but one of the other limits is missed. This is typical of a crop with one straight edge or a smooth surface |
| No place fits | No image has a place that matches this well. The answer names the closest one |
| The crop cannot be looked for | It is transparent or of one color, or has fewer than 16 × 16 visible pixels |

When one place fits without having exactly the pixels of the crop, the other images are searched once more at exactly its size and angle, so that a copy among many similar places is not missed. When this was not possible for all images, for lack of time, because a file changed or is too large for this size, or because the worker failed, the first line says "among the images searched", and a later line how many are missing.

An image that shows the crop and nothing around it, such as another export of it, is named apart when a larger source fits too. With a border of even one pixel, counted in the coarser of the two pictures, it is a source like any other. Files with the same bytes count as one source, and the answer names them all.

How sure the answers are: They were measured with 220 random crops that had no part in choosing the limits, from photographs and drawn signs of up to 1,400 pixels. Each was resized, turned by up to 8 degrees, saved as a JPEG or made brighter or darker, or several of these.

- **Named places:** The tool named one place for 108 crops, and all were right. At the worst corner, half of them were off by less than 0.1 pixels and 95 % by less than 0.5 pixels. The largest error was 11 pixels, for a smooth crop whose answer allowed 18.
- **Crops with recognizable detail:** Of 127 such crops without a painted patch, counted by the tool's own measure of detail at the true place, 104 were placed, 1 was ambiguous, 20 showed too little for the tool, and 2 were not found.
- **When the source was missing:** The same crops were also looked for in another image, for the signs in one with the same word. Three were placed there, and in each case that file held the same photograph.
- **Long strips:** Of 91 further random strips, 4 to 40 times as long as wide, 33 were placed, and all were right. 1 was ambiguous, 26 showed too little, and 31 were not found, 26 of them with a painted patch.
- **Rows of a table:** From 150 drawn tables of 12 to 60 rows, all with the same bold label at the start, one row was looked for. 142 rows were placed, and all were right. The other 8 were ambiguous, each in a table with a row that differed in one word only.
- **A second copy on the same page:** On 305 of 400 drawn pages of text, columns or shapes, the same piece stood in two places. The tool never called one of them the only place: 300 crops were ambiguous, 3 showed too little, and 2 got no place. Of the 95 crops without a copy, 91 were placed, and all were right.
- **A copy in another image:** In 307 drawn pairs of such pages, the same piece stood in both. The tool never called one of them the only place: 302 crops were ambiguous, and 5 showed too little.
- **A strip whose source is missing** can be placed in a similar image. One of 242 strips went through a word and was placed in a sign with the same word in other colors. The first line then says that the colors differ.

What it misses:

- **Mirrored crops**, and ones turned further than `angle`.
- **Crops with changed proportions**, because it looks for one scale in both directions.
- **Crops with a changed part.** With a patch of one color over 6 to 20 % of the crop, 4 of 50 were placed. The others got no place, and none got a wrong one.
- **Small places in large images.** A place smaller than about 1.4 % of the long side of its image is found only when the crop has its original size. The first line then says that the smallest sizes were not searched, and a later line which ones. An image that is too large for all sizes counts as not searched. A place of fewer than 16 × 16 pixels is never looked for.

Partial results: the first line begins with "Partial result:" when the call reached a limit or could not open a folder, and names the first image that was not searched. The answer then speaks of one place "among the images searched" and says that this does not show that it is the only one. An image that cannot be read, or that is too large for every size, has the same effect and is named with its reason.

Refusals: When the crop is not a readable image, or when no image could be searched, the call fails and gives the reason.

Limits:

- **Images:** 2,000 in one call and 500 in `files`. A folder may have up to 50,000 entries.
- **Bytes:** 64 MiB per file. After 2 GiB in one call, no further images are taken.
- **Pixels:** 64 million pixels per image.
- **Time:** After 4 minutes, no further images are taken. An image takes about one second, a large photograph one to three, and with a long strip three to five. When one place fits, the second search adds up to half a second for each. Two are searched at once.
- **Places:** The five best of each image, and up to 100 with the same pixels.
- **Formats and modes:** As for [`image_diff`](#image_diff-in-detail). Transparent parts of the crop are left out of the comparison, and those of a source are white. Of an animation, only the first frame counts, and the answer says so.
- **Calls:** As for `image_montage`, at most two workers at once across all image tools. A search uses both, with up to 16 images each, and another image call can run in between.

### Shared rules of the editing tools

`image_composite`, `image_warp` and `image_transfer_detail` change pixels and write them to a new file. Their sections name these rules and link here.

- **Output:** `output` names a new PNG file. Relative paths start in the workspace, or in `checkout`, and missing folders are created. A name without `.png` is refused, and on Windows one with a colon, such as `a.png:b.png`, which would write into `a.png`. So is an input, also through a link that points to one. An existing file needs `overwrite: true`, and an input is never replaced.
- **Protected pixels:** `protect` takes up to 64 boxes or polygons. Pixels outside the region and inside `protect` keep their exact bytes.
- **Feather:** `feather` softens the edge of the region inward, over up to 256 pixels, and no pixel outside the region changes. It is an input of `image_composite` and `image_transfer_detail`, not of `image_warp`.
- **Coordinates:** A box is `[left, top, right, bottom]` in pixel edges, where right and bottom are exclusive. A point is a pixel index, so `[8, 4]` is the center of the pixel in column 8 and row 4. A polygon covers its outline and its inside, and has 3 to 1,000 points. A coordinate beyond ±10,000,000 is refused. A box of `protect` must lie inside the image, while a polygon may reach beyond it.
- **Record:** `record: true` writes `<output>.json` beside the output. It holds the arguments, and the SHA-256 of each input and of the output, so the same call repeats the edit. An existing record needs `overwrite: true`, as an existing output does, and is refused before any image is read.
- **Picture:** `show: true` adds one picture to the answer, shrunk to at most 1,568 pixels on its long side.
- **Answer:** The text gives the size and mode of the new file, then the tool's own lines, then the change. The change says how many pixels changed, within which bounds, how many changed outside the region, where a protected pixel counts as outside, and how many pixels the region holds and `protect` keeps. Notes about converted inputs close the text.
- **Not read-only:** These tools write the output, and with `record` its record.

### `image_composite` in detail

What it does:

- **Patch:** It places `patch` into `box` of `base` and writes the result as a new PNG. The base is not changed. A patch of the size of `box` is copied without resampling. Any other size is resized to `box`, and a change of shape is refused unless `stretch` is true. The refusal names the box that keeps the shape.
- **Parts and turns:** `patchBox` takes a part of the patch, and `rotate` turns the placed patch counterclockwise about the center of `box`.
- **Blend:** `over` lets the base show through the transparent parts of the patch. `replace` takes the patch's pixels, alpha included on an RGBA base, as a crop that goes back. It needs `rotate` 0.
- **Limits of the change:** `polygon` or `mask` limit the change, `opacity` mixes the patch in, and `feather` and `protect` are [shared](#shared-rules-of-the-editing-tools).

When it beats the built-in way: [Haiku 5.5 placed a turned, resized sticker as exactly as without it, at 32 to 48 % less cost and in 53 to 64 % less time, against two batches without it](../evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25). A crop of the same size cost the same, in 37 % less time.

Requirement: `uv`, as for [`image_diff`](#image_diff-in-detail).

Inputs, where `*` marks a required one:

- **`base`\*:** Path of the image that the patch goes into.
- **`patch`\*:** Path of the image to place. It may be the same file as `base`.
- **`box`\*:** `[left, top, right, bottom]` in the base, where right and bottom are exclusive. It must be nonempty and inside the base.
- **`patchBox`:** `[left, top, right, bottom]` of the patch. It defaults to the whole patch.
- **`rotate`:** Degrees counterclockwise, from -360 to 360. It defaults to 0.
- **`polygon`:** A polygon `[[x, y], ...]` that limits the change.
- **`mask`:** Path of a gray image of the same size as the base: 0 keeps a pixel, 255 takes the edit fully, and values between mix them. A mask with alpha is multiplied by it, so a shape on a transparent ground cuts itself out.
- **`opacity`:** From 0 to 1. It defaults to 1.
- **`stretch`:** `true` or `false`, default `false`. Allows a `box` whose shape differs from the patch.
- **`blend`:** `over` or `replace`. It defaults to `over`.
- **`protect`, `feather`, `output`, `overwrite`, `record`, `show`:** As in the [shared rules](#shared-rules-of-the-editing-tools). `output` is required.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`.

Answer, for a logo placed into a box of a base. The numbers are invented, and the lines follow the text that the tool writes:

```text
Wrote out/logo.png: 640 × 480, RGB.
Placed patches/logo.png [0, 0, 120, 60] into box [400, 20, 520, 80]: scale 1 × 1, exact pixels.
Changed 3,912 pixels within [400, 20, 520, 80], none outside the region (region: 7,200 pixels, 288 pixels protected).
```

With `rotate`, the second line adds the turn, and with `blend` `replace` it ends in `replacing alpha`. With `show`, a line names the picture: the result on the left and its weights on the right, where white takes the patch and black keeps the base. A note follows when the turned patch reaches beyond the base and is cut off, when the patch was converted to gray because the base is gray, or when an input has another mode and became an 8-bit image.

Refusals:

- **Blend and turn:** "blend replace takes the patch's pixels as they are, so it needs rotate 0. Use blend over to turn a patch."
- **Stretched patch:** "The box is {width} × {height} but the patch region is {width} × {height}, so the patch would be stretched. Use box [l, t, r, b], which keeps its shape, or pass stretch: true."
- **Nothing to change:** "No pixel is left to change: the polygon or the mask does not overlap the placed patch. Move the box, or widen the polygon or the mask."
- **Box outside the image:** "The {name} [...] must be nonempty and inside {owner}, which is {width} × {height}. Right and bottom are exclusive."

Limits:

- **Bytes:** 64 MiB per file and 200 MiB per call.
- **Pixels:** 64 million pixels per image.
- **Time:** 60 seconds per call.
- **Calls:** As for `image_montage`, at most two image calls at once across all image tools.

### `image_warp` in detail

What it does:

- **Moves:** It moves the content at each point `from` to the point `to`, and bends the pixels around them. Its answer gives the moves, the method and the largest move.
- **Anchors and box:** `anchors` are points whose content stays where it is. `box` is the region whose pixels may move. Its outer ring of pixels stays fixed, and it defaults to the whole image. `protect` holds the warp still along the outlines of its regions.
- **Method:** `smooth`, a thin-plate spline, bends evenly and is the default. `mesh` maps each triangle between the points affinely, so straight lines stay straight inside it.
- **Sampling:** `interpolation` is `cubic`, `linear` or `nearest`. `nearest` mixes no colors, as for pixel art.

When it beats the built-in way: [Haiku 5.5 moved a chart marker as exactly as without it, at 55 % less cost and in 71 % less time](../evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25).

Requirement: `uv`, as for [`image_diff`](#image_diff-in-detail). The first call also installs SciPy.

Inputs, where `*` marks a required one:

- **`file`\*:** Path of the image to warp.
- **`moves`\*:** One to 64 entries, each with `from`\* and `to`\*, two-number points `[x, y]` in pixel indices.
- **`anchors`:** Up to 256 points that stay in place.
- **`box`:** `[left, top, right, bottom]`, at least 3 × 3 pixels, whose outer ring stays fixed. It defaults to the whole image.
- **`protect`, `output`, `overwrite`, `record`, `show`:** As in the [shared rules](#shared-rules-of-the-editing-tools). `output` is required. `feather` is not an input.
- **`method`:** `smooth` or `mesh`. It defaults to `smooth`.
- **`interpolation`:** `cubic`, `linear` or `nearest`. It defaults to `cubic`.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`.

Answer, for two moves. The numbers are invented, and the lines follow the text that the tool writes:

```text
Wrote out/face.png: 512 × 512, RGB.
Moved 2 points: [120, 80] → [124, 84], [200, 80] → [196, 84].
Method smooth, cubic sampling, 6 control points.
0 anchors. The edge of the box [0, 0, 512, 512] stays fixed.
Largest move 5.66 px, to [124, 84]. Landmark error below 0.001 px.
Changed 9,870 pixels within [100, 60, 230, 110], none outside the region (region: 245,760 pixels).
```

With `show`, one more line says that the picture shows the box before and after, side by side or one above the other, and that circles mark the moves and squares the anchors. A note says when pixels took the color of the image border because they came from beyond it, and when the points are not met exactly, which suggests a smaller `box` around them.

Refusals:

- **Moves out of range:** "Give 1 to 64 moves." and "Give up to 256 anchors."
- **Point outside the box:** The refusal names the move or the anchor and the box, and asks to correct the point or to widen the box.
- **Two moves to one place:** The refusal names both moves and asks to remove one, or to set their destinations further apart.
- **Destination on the fixed edge or on a protected pixel:** "The move {n} ends on the edge of the box, which stays fixed. End it further inside, or widen the box." A destination on a protected pixel is refused in the same way, because that pixel keeps its bytes.
- **Box too small:** "The box must be at least 3 × 3 pixels, because its outer ring stays fixed. Give a larger box."

Limits:

- **Bytes:** 64 MiB per file and 200 MiB per call.
- **Pixels:** 64 million pixels per image. Without a `box`, or with one as large as the image, the worker's memory of 6 GB reaches about 16 million pixels.
- **Time:** 60 seconds per call.
- **Calls:** As for `image_montage`, at most two image calls at once across all image tools.

### `image_transfer_detail` in detail

What it does:

- **Detail:** It moves the fine texture of `source` into the region of `base`. The detail is the part of the brightness that the blur of `radius` removes. The broad shading of the base stays, so the region keeps its light and its shadows.
- **Band:** `fineRadius` above 0 moves only the band between that blur and `radius`, and leaves the finest grain in the base.
- **Mode and channels:** `mode` `replace` swaps the base's own detail for the source's, so texture does not double. `add` lays the source's detail on top. `channels` `luminance` moves brightness only, and `color` moves the detail of each channel.
- **Alignment:** `offset` `[dx, dy]` says which source pixel belongs to each base pixel: the source pixel for (x, y) is (x + dx, y + dy). Fractions are sampled bilinearly. The answer warns when the detail matches better at another offset.

When it beats the built-in way: [Haiku 5.5 brought paper grain over without the shadow as often as without it, 2 of 3 runs each, at 51 % less cost and in 65 % less time](../evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25).

Requirement: `uv`, as for [`image_diff`](#image_diff-in-detail).

Inputs, where `*` marks a required one:

- **`base`\*:** Path of the image to edit. It keeps its broad shading and colors.
- **`source`\*:** Path of the image that has the detail, aligned with the base. It may be the base itself.
- **`offset`:** `[dx, dy]`, default `[0, 0]`.
- **`box`:** `[left, top, right, bottom]` of the base, right and bottom exclusive.
- **`polygon`:** A polygon `[[x, y], ...]` that limits the edit.
- **`mask`:** Path of a gray image of the same size as the base: 0 keeps a pixel, 255 takes the edit fully, and values between mix them. A mask with alpha is multiplied by it, so a shape on a transparent ground cuts itself out.
- **`radius`:** Blur sigma in pixels, above 0 and at most 64. Detail finer than it moves. It defaults to 2.
- **`fineRadius`:** From 0, and below `radius`. It defaults to 0.
- **`strength`:** Factor on the source's detail, from 0 to 4. It defaults to 1.
- **`mode`:** `replace` or `add`. It defaults to `replace`.
- **`channels`:** `luminance` or `color`. It defaults to `luminance`.
- **`protect`, `feather`, `output`, `overwrite`, `record`, `show`:** As in the [shared rules](#shared-rules-of-the-editing-tools). `output` is required.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`.

Answer, for a region of a photograph. The numbers are invented, and the lines follow the text that the tool writes:

```text
Wrote out/photo.png: 800 × 600, RGB.
Moved detail finer than a blur radius of 2 px from ref/texture.png (offset [0, 0]) into box [100, 100, 400, 300] of photos/base.png: mode replace, channels luminance, strength 1.
Texture in the region (standard deviation of the detail brightness): 6.1 → 9.8 (source: 9.9). Broad shading changed by 1.2 of 255 levels on average.
Changed 58,930 pixels within [100, 100, 400, 300], none outside the region (region: 60,000 pixels).
Notes:
- The new texture ends at a hard edge, which can show as a border. Pass feather, such as 8, to fade it out, unless the region ends where an object does.
```

Notes follow when the new texture ends at a hard edge, when channel samples were clipped at 0 or 255, when the detail doubles edges at the given offset and matches better at another one, and when the detail of the source hardly correlates with the base's. The last note asks to check the alignment, unless the source is meant to bring a new pattern. The note about the hard edge names `feather`. It comes when `box` or `polygon` ends the region inside the image without `feather` or `mask`, and the texture changed by at least 1 level.

Refusals:

- **Fine radius:** "fineRadius {n} must be below radius {n}. Lower fineRadius or raise radius."
- **Source too small:** "The source is {width} × {height} and does not cover the region after the offset: it needs the source box [...]. Change the offset or the region, or give a larger source."
- **No pixel to change:** "The region has no pixel that can change. Check box, polygon, mask and protect."
- **Mask size:** "The mask is {width} × {height} but the image is {width} × {height}."

Limits:

- **Bytes:** 64 MiB per file and 200 MiB per call.
- **Pixels:** 64 million pixels per image. Over a region as large as the image, the worker's memory of 6 GB reaches about 8 million pixels.
- **Time:** 60 seconds per call.
- **Calls:** As for `image_montage`, at most two image calls at once across all image tools.

### `image_mask` in detail

What it does:

- **Two masks from one selection:** It draws boxes and polygons on the upright size of `image` and writes the edit weights as a new gray PNG. With `binaryOutput` it also writes the allowed area in black and white.
- **Order:** It unites `regions`, expands them, takes the pixels of `protect` out, then feathers inward.
- **Saved weights:** Gray is the weight times 255, rounded half to even. The black-and-white mask is 255 exactly where the saved gray is above 0, and 0 elsewhere. A weight that rounds to 0 is therefore 0 in both.
- **Use:** The gray PNG is a `mask` for `image_composite` or `image_transfer_detail`. The black-and-white one is an `allowedMask` for `image_diff`, which takes only 0 and 255.

When it beats the built-in way: when a region with growth, a soft edge or left-out parts serves more than one step. With Pillow, NumPy and SciPy at hand, plain Claude Code saved the masks of a turned picture as the file is stored in 3 of 12 runs. The tool was right in all 12 and cost 18 % less ([results](../evals/RESULTS.md#image_mask-for-two-masks-of-one-area-2026-12-30)). A single edit that `box`, `polygon`, `protect` and `feather` already describe needs no mask file.

Requirement: `uv`, as for [`image_diff`](#image_diff-in-detail). The first call also installs SciPy.

Inputs, where `*` marks a required one:

- **`image`\*:** Path of the reference image. Only its upright size counts.
- **`regions`\*:** 1 to 64 boxes `[left, top, right, bottom]` or polygons `[[x, y], ...]`. They are united.
- **`expand`:** Whole pixels, from 0 to 256. It defaults to 0. It adds every pixel of the image whose center is at most this far, in a straight line, from the center of a selected pixel.
- **`protect`:** Up to 64 boxes or polygons that are 0 in both masks. `expand` never fills them.
- **`feather`:** From 0 to 256, default 0. The weight rises over this many pixels from the edge of the selection inward, also from a protected pixel, in the smooth S-curve of the editing tools. The border of the image is no edge.
- **`output`\*:** Path of the new PNG with the gray weights.
- **`binaryOutput`:** Path of a second new PNG, in black and white.
- **`checkout`:** Absolute path of another checkout or worktree, as in `file_inspect`.

Coordinates are those of the [editing tools](#shared-rules-of-the-editing-tools). A box ends before its right and bottom, and a polygon covers its outline. So the box `[2, 2, 6, 6]` and the polygon `[[2, 2], [5, 2], [5, 5], [2, 5]]` both select 16 pixels. A polygon that ends at 6 selects 25.

Answer, for that box on an image of 10 × 8 with `protect` `[[3, 3, 5, 5]]`:

```text
Wrote out/weights.png: 10 × 8, gray weights.
Wrote out/allowed.png: 255 where the weight is above 0, 0 elsewhere.
Allowed: 12 pixels within [2, 2, 6, 6], 12 with full weight and 0 with a part of it.
`protect` took 4 pixels out of the selection.
The picture is 10 × 8, at full size.
```

With `feather`, one line says how the weight rises: "The weight rises over 8 pixels from the edge inward in a smooth S-curve, as image_composite blends: half of it 4 pixels inside, all of it beyond 8." The picture shows the gray mask, shrunk to at most 1,568 pixels on its long side. A note follows when the image was turned upright or has several frames.

Files:

- **Only new files:** There is no `overwrite`. A name that is taken is refused, also by a link that leads nowhere. So is the input, and so are two outputs that are one file. Names that differ only in case count as one file.
- **Both or neither:** When one of two files cannot be written, the other one is removed again. A file that appeared meanwhile is not overwritten. Folders that the call created may remain.

Refusals, which write nothing:

- **Regions beyond the image:** "The regions lie outside the image, which is {width} × {height}."
- **All protected:** "`protect` covers all of the selected pixels ({count}), so none is left to allow."
- **Feather too wide:** "`feather` {value} is too wide for this region: every weight rounds to 0. Use a smaller value."
- **Box outside the image:** "The regions[0] [...] must be a nonempty box inside the image, which is {width} × {height}. Right and bottom are exclusive." A box of `protect` is named in the same way. A polygon may reach beyond the image.

Limits:

- **Bytes:** 64 MiB for the image.
- **Pixels:** 64 million pixels.
- **Time:** 60 seconds per call.
- **Calls:** As for `image_montage`, at most two image calls at once across all image tools.

## Planned

Each of these is built only when a measurement or a comparison speaks for it. The
linked issue holds the evidence. "To test", "to compare" and "to decide" mean that an
experiment comes before any building. "Deferred" means that the first results spoke
against it. The counts from session logs come from one computer and one author.

| Component | Lives in | State | What it does | When it beats the built-in way |
| --- | --- | --- | --- | --- |
| Output compression | LTCook: `ltcook_original_tool_output` reads the full text back | Deferred, [48](https://github.com/markur4/ltcook-pantry/issues/48) | Shortens long command output and keeps the full text readable. | Little to gain so far: in six days of session logs, only 4 % of the characters in long shell output came from checks, tests and builds. The rest was mostly text that the agent had asked to read. A test hook kept the first and last 10 lines and up to 40 error lines. Claude Haiku 5.5 got 1,201 of 19,469 characters and read the left-out fact from the saved file in 3 of 3 runs ([test](Design.md#shorten-long-shell-output-with-a-hook)). The saving in real work is not measured. |

## Not planned

| Component | Lives in | State | What it does | When it beats the built-in way |
| --- | --- | --- | --- | --- |
| Multi-line commands in WSL from a Windows session | Nowhere | Not planned, [56](https://github.com/markur4/ltcook-pantry/issues/56) | A [session inside WSL](How-To-User-Guides.md#run-a-session-inside-wsl) needs no detour, so no tool is planned. | In such a session, a command of ten lines ran on the first attempt. |
| Warning before a new script | Nowhere | Not planned, [7](https://github.com/markur4/ltcook-pantry/issues/7): the dev routine list already prevents nearly every case that was measured | Points an agent to an existing dev routine when it writes a script. | Little room is left: with the list, Haiku 5.5 ran a module's recipe in 15 of 15 runs and without the pantry in 0 of 15. A hook would start a program for every new file. Whether agents still rewrite dev routines in real sessions is not measured. |
| Instruction audit | LTCook: `ltcook eval audit` | Not planned, [19](https://github.com/markur4/ltcook-pantry/issues/19): Claude Code has an audit, and a user can [name the folders](Design.md#leave-instruction-audit-out) that it skips | Finds contradictions in instruction files. | It checks each quoted line against the file, and it can serve other harnesses. |
| BugHunter | LTCook: a background service, not a tool | Not planned: the author dropped it for the pantry | Investigates failures in LTCook and can propose or run repairs. | No evidence. |
| Summarize | LTCook: `ltcook_summarize` | Not planned: slower and no replacement for reading | Summarizes a text with a small local model. | In LTCook's measurement it took about 10 s longer, and a source read was still needed. |
| Session memory summaries | Nowhere: removed in LTCook | Not planned | Summarized a session continuously. LTCook still records the conversation, which the next row searches. | No evidence. |
| Conversation history | LTCook: `ltcook_conversation_history` | Not planned: it needs LTCook's stored conversations | Searches earlier messages of a chat and of its team. | Only inside LTCook. |
| Team, Workflow Documents, Restart | LTCook: `ltcook_team`, `ltcook_workflow_document_write`, `ltcook_restart` | Not planned: they belong to LTCook's managed sessions | Coordinate agents, write LTCook's planning documents, and restart LTCook. | Only inside LTCook. |
| Agent status for evals | LTCook: `ltcook_eval_agent_status` | Not planned: it serves LTCook's own evals | Reads the state of an agent in a team. | Only inside LTCook. |

## Names that mislead

- **`ltcook_worktree`** creates no worktree. It reports the path of one to LTCook's
  interface.
- **`ltcook_workspace`** is no tool. It is the name of an MCP server of LTCook.
- **`ltcook_ried`** is one tool with several sections: inventory, Git details, a
  directory map, a source outline and workflows. The outline is now part of `file_inspect`. The
  inventory, its programs and the workflows are what `repo_env_overview` shows in the
  pantry, and the repository state has a part of the Git details.

_LTCook's tools as of its commit `60ea417`, the open issues as of 2026-12-15._

<br>

# Use and settings

## Requirements

| Program | Needed for |
| --- | --- |
| Node.js 22.19 or newer | Every tool and the session-start hook |
| Git 2.38 or newer | Deliver and worktrees |
| [GitHub CLI](https://cli.github.com), logged in | Pull requests, `via: "gh"`, and the fetch for the repository state |
| [`just`](https://just.systems) | `just` recipes in the repository overview |
| [uv](https://docs.astral.sh/uv/) | The image tools, which install their Python packages on the first call, SciPy among them. Their [requirement](#image_diff-in-detail) lists where uv is found. |
| [direnv](https://direnv.net) | Nothing in the pantry. The overview tells an agent to run commands with it where a repository has an `.envrc`. |
| [ColGREP](https://github.com/lightonai/next-plaid) 1.8 or newer, as `colgrep` | Optional: the search by meaning in `code_trace`. It runs on your computer and downloads its model once. For an NVIDIA card it also needs cuDNN and the CUDA libraries, as [its documentation](https://github.com/lightonai/next-plaid/blob/main/colgrep/README.md) says. Without them it uses the processor. Without it, a question is answered by the words it shares with the code. |
| podman or Docker, or the address of a SearXNG instance | The six web tools. Without one of them, the `pantry-web` server offers no web tools. The browser for pages that need JavaScript needs podman or Docker, or the address of a Crawl4AI. |

For a repository in WSL, install them inside WSL. Node.js inside WSL is optional. With it,
commands that Windows sends there run through one
[small helper](Design.md#keep-one-helper-running-inside-wsl), which makes them much faster.
Without it, each command starts `wsl.exe`, and the tools work as before. On Windows the
SearXNG container runs in WSL too, so `pantry-web` offers the web tools as soon as WSL is
installed, and the first search reports a missing container engine.

On macOS and Linux, and for a repository in WSL, every command gets the `PATH` of
your interactive shell. A program that your terminal finds, for example one from
Homebrew, is therefore found by the tools too. A repository on Windows itself keeps
the `PATH` that Windows gives it.

## What each harness gets

| Part | Claude Code | Codex | Pi |
| --- | --- | --- | --- |
| `design`, `plan`, `goal`, `glossary`, `web-lookup` and `web-explore` skills | `/pantry:design` and so on | `pantry:design` and so on | `/skill:design` and so on |
| `html-report` skill | Only when you type `/pantry:html-report`. The model does not see it | `pantry:html-report`, which the model also chooses itself | Only when you type `/skill:html-report` |
| Deliver, worktree and web tools, `repo_env_overview`, `file_inspect` and `code_trace` | Yes | Yes, [since 0.62.1](How-To-User-Guides.md#find-a-tool-that-codex-does-not-offer) also for a model without tool search. Tried with `git_deliver_status`, `git_worktree_remove` and `repo_env_overview` | No |
| Repository overview and state at session start | Yes | No. Codex [loads no hook](Design.md#give-codex-a-manifest-of-its-own) of the pantry | No |
| A first line in the `pantry` server's instructions that names WSL | Yes | Passed on as instructions. Its effect is not tested | No |
| `web-researcher` subagent | Yes | No | No |
| LTCook icon | Named in the manifest for Anthropic's plugin directory, documented as its only reader. Each MCP server also announces the small icon. Display is not tested | Logo, composer icon and brand color, read by the Codex 0.171 app server. UI display not checked | No |

The hint after a search works in Claude Code only. Codex and Pi were not tried.

The session-start hook is a Claude Code file. Another harness can print the same
text by starting `node plugin/server/pantry.mjs session-start` in the repository.

`plugin/` also has an [Agent Plugins 1.0](https://agent-plugins.org/specification)
manifest, and its `skills/` folder follows [Agent Skills](https://agentskills.io).

## Tools and their inputs

Inputs marked with \* are required. `checkout` is the absolute path of a checkout or
worktree and defaults to the project directory. `target` is the branch to merge into and
defaults to `main`.

| Tool | Inputs | Changes something |
| --- | --- | --- |
| `git_deliver_status` | `checkout`, `target`, `pullRequest` with a number, `owner/repository#12` or an address, which defaults to the branch's, `commentsSince` with a time, which defaults to the last push | No |
| `git_deliver_commit` | `paths`\*, `message`\*, `checkout`, `unsigned` | The local branch |
| `git_deliver_push` | `checkout`, `target`, `via: "gh"` | The remote branch |
| `git_deliver_pr` | `title` to open one, `body`, `draft`, `checkout`, `target` | The pull request |
| `git_deliver_comment` | `name`\*, `body`\*, `pullRequest` with a number, which defaults to the branch's, `checkout` | The comment with that name |
| `git_deliver_merge` | `head`\*, the full ID of the verified commit, `message`, `checkout`, `target` | The target branch, then the merged branch is removed |
| `git_worktree_create` | `branch`\* as `<type>/<words-with-hyphens>`, `base`, `checkout`, `via: "gh"` | A new branch and folder |
| `git_worktree_remove` | `checkout`\*, `target`, `discard` with the ignored files that may go | The folder and its local branch |
| `repo_env_overview` | `checkout`, `parts` with any of `programs`, `variables`, `routines`, `docs` and `state`, which defaults to all except `state`, `filter`, which leaves `state` as it is | No file of the checkout. `state` fetches the branches that it compares, which updates only their remote-tracking branches. |
| `file_inspect` | `file`\*, one or a list, `checkout`, `question`, `paths`, `match`, `section`, `lines`, `mode`, `fields`, `depth`, `limit`, `maxOutputTokens`, `cursor`, `options` with `format`, `document` for YAML, and `delimiter`, `header` and `numericColumns` for CSV, of which `header` also works for Excel, and for code `names` and `around` ([examples](How-To-User-Guides.md#explore-a-large-structured-file), [for binary files](How-To-User-Guides.md#look-into-excel-sqlite-pdf-and-other-binary-files), [for code](How-To-User-Guides.md#read-code-in-parts), [for Git](How-To-User-Guides.md#see-what-changed-in-git)) | No |
| `code_trace` | `names` with up to eight, or 20 with `code: "whole"`, `question`, `steps` from 1 to 8, `follow` with `callers` or `calls`, `to`, `code` with `definition`, `callers`, `none` or `whole`, `paths` and `lines` with up to twelve, where `!` leaves out, `base`, `limit` up to 200, `checkout`. `lines` alone finds every line that matches ([examples](How-To-User-Guides.md#find-who-uses-a-function)) | No. A question writes an index below `~/.cache/ltcook-pantry/code-trace`. |
| `web_search` | `queries`\*, one to four, `language`, which defaults to `en`, `results` per query, 8 by default and 20 at most, `recencyFilter` with `day`, `week`, `month` or `year`, `domainFilter` with up to 20 sites, `includeContent` | No. The first call can start a container. |
| `web_fetch` | `url` or `urls` with up to five, `mode` with `readable`, `raw` or `rendered`, which asks the browser at once, `find` with up to ten texts, `findMode` with `case-insensitive`, `exact` or `fuzzy` | No. A page that needs a browser runs in a container for a few seconds. |
| `web_content` | `id`\* such as `s1` or `p2`, `queryIndex` for one query of a search, `offset`, `limit`, `find`, `findMode` | No |
| `web_verify` | `quotes`\*, one to ten, each with the `id` of its page and the `quote` | No |
| `web_code_search` | `query`\*, `regex`, `caseSensitive`, `wholeWords`, `repo`, `path`, `lang` | No. The query goes to grep.app. |
| `web_code_fetch` | `url`, or `repo` and `path` with `ref`, then `startLine`, `endLine` | No |
| `image_diff` | `before`\*, `after`\*, `allowedBox`, `allowedMask`, `threshold`, `heatmap`, `heatmapBox`, `checkout`. [Details](#image_diff-in-detail) | No |
| `image_diff_set` | `pairs`\* with `key`\*, `before`, `after`, `allowedBox` and `allowedMask` for each, or the path of a JSON file with them, `beforeFolder`, `afterFolder`, `maskFolder`, `from`, `cursor`, `checkout`. [Details](#image_diff_set-in-detail) | No |
| `image_montage` | `panels`\* with `file`\*, `label` and `box` for each, `layout`, `columns`, `box`, `scale`, `page`, `output`, `checkout`. [Details](#image_montage-in-detail) | With `output`, that new PNG. With two or more panels, a page in the pantry's data folder. |
| `image_inventory` | `folder` or `files`, `recursive`, `exclude`, `companions`, `rows`, `after`, `checkout`. [Details](#image_inventory-in-detail) | No |
| `image_crop_set` | `output`\*, `crops`\* with `file`\*, `box`\*, `name`\* and `sha256` for each, `preview`, `checkout`. [Details](#image_crop_set-in-detail) | Writes the new folder `output` with the PNG files and `manifest.json` |
| `image_replace_set` | `base`\*, `expected`\*, `replacements`\* with `name`\*, `file`\* and `sha256`\* for each, `output`\*, `preview`, `checkout`. [Details](#image_replace_set-in-detail) | Writes the new folder `output` with the complete set and `manifest.json` |
| `image_compare_set` | `left` and `right`, `pairs` with `left`, `right` and `key` for each, or all of them, `pageSize`, `cursor`, `checkout`. [Details](#image_compare_set-in-detail) | Read-only |
| `image_similarity` | `file`\*, `folder` or `files`, `recursive`, `exclude`, `mirror`, `top`, `picture`, `checkout`. [Details](#image_similarity-in-detail) | Read-only |
| `image_locate_crop` | `file`\*, `folder` or `files`, `recursive`, `exclude`, `scale`, `angle`, `picture`, `checkout`. [Details](#image_locate_crop-in-detail) | Read-only |
| `image_composite` | `base`\*, `patch`\*, `box`\*, `output`\*, `patchBox`, `rotate`, `polygon`, `mask`, `opacity`, `stretch`, `blend`, `protect`, `feather`, `overwrite`, `record`, `show`, `checkout`. [Details](#image_composite-in-detail) | Writes the new PNG `output`, and with `record` its `.json` |
| `image_warp` | `file`\*, `moves`\* with `from` and `to` for each, `anchors`, `box`, `protect`, `method`, `interpolation`, `output`\*, `overwrite`, `record`, `show`, `checkout`. [Details](#image_warp-in-detail) | Writes the new PNG `output`, and with `record` its `.json` |
| `image_transfer_detail` | `base`\*, `source`\*, `output`\*, `offset`, `box`, `polygon`, `mask`, `radius`, `fineRadius`, `strength`, `mode`, `channels`, `protect`, `feather`, `overwrite`, `record`, `show`, `checkout`. [Details](#image_transfer_detail-in-detail) | Writes the new PNG `output`, and with `record` its `.json` |
| `image_mask` | `image`\*, `regions`\*, `output`\*, `expand`, `protect`, `feather`, `binaryOutput`, `checkout`. [Details](#image_mask-in-detail) | Writes the new PNG `output`, and `binaryOutput` |

A call that did not do what it was asked carries MCP's `isError`, so a harness can count it as failed. That holds for every
refusal, and for every `status` below other than `success`. An answer that nothing was found is no error, and neither is one about
several files of which only some could be read ([decision](Design.md#mark-a-call-that-did-not-do-its-work-as-an-error)).

A change of Deliver or of a worktree answers with a `status`. `success` carries the
result. `blocked` and `failure` carry a code and mostly a message, and nothing was changed.
When Git or GitHub fails, the code says which one, and the message has its own words without
credentials: `GIT_FAILED`, `GIT_NO_ANSWER`, `GITHUB_UNAVAILABLE`, `GITHUB_NO_ANSWER` or
`GITHUB_ANSWER_UNKNOWN`. Only for an `UNEXPECTED_ERROR` the details stay in the server's log, because
they can contain credentials. `git_deliver_status` stays a `success` without GitHub: `pullRequest` or
`comments` is `null` then, and `pullRequestProblem` or `commentsProblem` has the `code` and the `message`.
After `partial` or `unknown`, look at the current state before you repeat the call.

## Permission names

Claude Code names a tool of this plugin `mcp__plugin_pantry_<server>__<tool>`, where
`<server>` is the part of the server that offers it. The plugin has four servers:

- `pantry`: the repository tools, `file_inspect`, `code_trace` and `repo_env_overview`.
- `pantry-git`: the Deliver tools and the worktree tools.
- `pantry-images`: `image_diff`, `image_diff_set`, `image_montage`, `image_inventory`, `image_crop_set`, `image_replace_set`, `image_compare_set`, `image_similarity`, `image_locate_crop`, `image_composite`, `image_warp`, `image_transfer_detail` and `image_mask`.
- `pantry-web`: the six web tools.

For example, `mcp__plugin_pantry_pantry__file_inspect` and
`mcp__plugin_pantry_pantry-git__git_deliver_merge`. An allow rule can end with `*`, as in
`mcp__plugin_pantry_pantry-git__git_deliver_*`. The
[settings example](EXAMPLES.md#claude-code-settings-for-everyday-use) uses them. Codex
lists the servers by their plain names.

## Environment variables

| Variable | Meaning | Default |
| --- | --- | --- |
| `AGENT_WORKTREES` | Absolute path of the folder for [worktrees](Explanations.md#worktrees). For a repository in WSL, a session on Windows asks `sh` in the distribution, which does not read `.bashrc` or `.zshrc`. | `~/_WORKTREES` |
| `PANTRY_SEARXNG_URL` | Address of your own SearXNG instance. Its settings must allow the JSON format in `search.formats`. The pantry then starts no container for it. | Not set |
| `PANTRY_OVERVIEW_SKIP` | Parts of the [repository overview](Explanations.md#repository-overview) to leave out, separated by commas: `programs`, `variables`, `routines`, `docs`, and `state` for the repository state at session start. The tool says which parts are switched off, and names a word that it does not know. A part that an agent names in `parts` is shown anyway. | Not set, so everything is shown |
| `PANTRY_CRAWL4AI_URL` | Address of your own Crawl4AI, which then reads pages in place of Lightpanda, or `off` for no browser. | Not set, so Lightpanda reads |
| `CRAWL4AI_API_TOKEN` | Token of the Crawl4AI at that address. | Not set |
| `PANTRY_WEB_ALLOW_RANGES` | Private address ranges that `web_fetch` may read, separated by commas, such as `127.0.0.0/8`. | None |
| `PANTRY_PUBLIC_CODE_SEARCH` | `off` removes `web_code_search` and `web_code_fetch`. | On |
| `CLAUDE_PROJECT_DIR` | Project directory of the session. Claude Code sets it. | The directory the server was started in. When that is the plugin's own folder, as in Codex, [a call without a folder is refused](Design.md#work-in-the-folder-that-codex-names) |
| `CLAUDE_PLUGIN_DATA` | Folder for the [Python environment](#image_diff-in-detail) of the image tools and for the [pages](#image_montage-in-detail) of `image_montage`. Claude Code sets it. | `~/.cache/ltcook-pantry` |

## Commands of the server

| Command | Result |
| --- | --- |
| `node plugin/server/pantry.mjs` | Starts the `pantry` server on standard input and output. |
| `node plugin/server/pantry-git.mjs` | Starts the `pantry-git` server on standard input and output. |
| `node plugin/server/pantry-images.mjs` | Starts the `pantry-images` server on standard input and output. |
| `node plugin/server/pantry-web.mjs` | Starts the `pantry-web` server on standard input and output. |
| `node plugin/server/search-hint.mjs`, or `pantry.mjs search-hint` with a slower start | Answers Claude Code's PostToolUse hook after a search, or after `cat`, `head`, `sed` or `wc`: the JSON that adds one line about `code_trace` or `file_inspect`, or nothing. It remembers a session in the empty files `pantry-search-hint-<session>` and `pantry-read-hint-<session>` in the folder for temporary files. A problem goes to standard error. |
| `node plugin/server/pantry.mjs session-start` | Prints the [repository overview](Explanations.md#repository-overview) and the [repository state](Explanations.md#repository-state) of the current directory, or of the `cwd` in a hook's JSON input. Leaves out the session that the input names in `session_id`. Prints nothing for a folder that does not exist, and leaves out what fails. The reason then goes to standard error. |
| `node plugin/server/pantry.mjs worktree-hook create` | Answers Claude Code's WorktreeCreate hook. |
| `node plugin/server/pantry.mjs worktree-hook remove` | Answers Claude Code's WorktreeRemove hook. |

## Limits

| What | Limit |
| --- | --- |
| Comments in `git_deliver_status` | The newest 100 comments, the newest 100 reviews and the first 100 line comments of each review are read. The newest 20 since the last push are shown, with 2,000 characters each. `moreNew` counts the other new ones, and `notRead` counts those beyond the 100. |
| Text of a pull request in `git_deliver_status` | 6,000 characters, shown when the call names `pullRequest` |
| Text for `git_deliver_comment` | 65,000 characters |
| Repository overview | 7,000 characters at session start, less when the repository state is long, and 14,000 from the tool. Above that the second level of headings goes first, then all headings, then the comments of the dev routines, then their parameters. Headings come back where this leaves room. The variables get at most 40 %, unless the dev routines are left out and no documents are shown. What is still too long is cut, and the text says so. |
| Repository overview, what is read | The root and the folder of the session. 150 documents of up to 1 MiB, in folders up to 4 levels below `docs/`. 60 files per script folder. Scripts and `.env` files up to 256 KiB. 40 names per `.env` file, or 12 or 4 when space is short. All names with a filter, and as many as fit when the dev routines are left out and no documents are shown. |
| Repository state | The 8 worktrees that changed last, 3 pull requests and 6 busy sessions. Further worktrees and sessions are counted. A name or title is cut at 90 characters. Asking the remote may take 4 seconds, the fetch 5, and at session start everything together 10.5. |
| `file_inspect`, whole file | Data and Markdown under 4,000 characters, code and other text under 12,000, when the call names only the file |
| `file_inspect`, answer | About 1,000 tokens and 20 entries by default. `maxOutputTokens` allows 256 to 10,000, and a number outside of that counts as the nearest one. Data stops at about 16 KB. `limit` goes up to 100 entries, and a larger number counts as 100. |
| `file_inspect`, largest file | 400 MiB for JSON, JSONL and CSV, 100 MiB for XML, and 20 MiB for YAML, TOML and Markdown. JSONL and CSV that hold only small values need too much memory near 400 MiB. 200 MiB worked. |
| `file_inspect`, several files at once | Up to 12 in one call, with up to 48 parts. They share about 13,000 tokens, and 8,000 with `question`. Each part gets at least 256, also when `maxOutputTokens` asks for less. Up to 4 files are read at the same time, but data files above 2 MiB are parsed one after the other. |
| `file_inspect`, part of a file in `file` | `path:name,name` for functions, `path:10-40,60` for lines, `path:key` for a path in data, `path#Heading` and `path?pattern`. For a binary file, `path:sheet`, `path:table`, `path:select ...` and `archive:path/inside`, with a further part behind the file inside. A file that has such a name is opened as it is. In a list, such a part takes the place of the inputs for all files, but `paths` still chooses the files of a folder. |
| `file_inspect`, `match` | About 3,000 tokens, and 2,000 for each of several files. RE2 without regard to case, which `(?-i)` at the start changes. `\\|` counts as `\|`, but two of them in a row look for `\|\|`. In data it is a plain text first, and without `paths` and `options.document` an expression when that finds nothing. A function or section of more than 60 lines is shown only near its matches. |
| `file_inspect`, names from Git in `file` | `A...B` is what B changed since it left A, and `A..B` the difference between the two. A missing side is `HEAD`. A single commit stands for what it changed, and a merge for what it brought in. `changes` compares what lies on the disk with `HEAD`, new files included. After `:` or ` -- ` stand files and folders with commas between them, or one file with lines as in `main...HEAD:src/order.ts:40-90`. A single commit takes only ` -- `, because `HEAD:src/order.ts` is the file itself. Such a file takes the same parts as one on the disk. An existing file always wins over a name from Git. |
| `file_inspect`, what changed in Git | About 10,000 tokens. Beside other files, a given `maxOutputTokens` is shared. Commits and the list of files get up to a quarter each. The newest 300 commits are read, and the lines of the first 100 files and of 100 new files that Git does not know. With paths, commits are looked up by the first 500 changed files. When there can be more commits, their number says `at least`. A function up to 6,000 characters is shown whole, and a longer one 3 lines around each change, as in tests, documents and data. A changed line is cut at 2,000 characters, and an unchanged one at 300. Of many lines that are gone in one place, the answer names the old version that has the rest. Generated files and files with a version above 512 KiB show their lines only when the call names them, and files that may hold secrets by their name never. Such a file counts by its old name too when Git sees a rename. After a plain `mv .env settings.txt`, Git sees a new file, and its lines are shown. New files that Git does not know are read up to 512 KiB. |
| `file_inspect`, `question` | About 4,000 tokens. Up to 8 parts with their text, and 12 more by name. Files up to 2 MiB. |
| `file_inspect`, parser | 10 seconds and 1 GB of memory for a file up to 2 MiB. Above that 60 seconds, and 6 GB or half of the computer's memory, whichever is less. A TOML file of 20 MiB needed 4.6 GB. |
| `file_inspect`, binary files | `.xlsx`, `.xlsm`, `.docx`, `.docm`, `.pptx`, `.pptm`, PDF, SQLite, PNG, JPEG, GIF, WebP, safetensors, ZIP, tar and gzip, known by how the file begins. Up to 200 MiB, but a SQLite database and weights in safetensors may have any size. 60 seconds, and 6 GB or half of the computer's memory, whichever is less. All that is read from one archive or Office file may unpack to 400 MiB, one file inside an archive to 50 MiB, and one file packed with gzip to 190 MiB. Except for SQLite databases, they are read one after the other. A workbook may have 3 million cells. A search in an archive reads texts up to 512 KiB each and 20 MiB together, leaves out files that may hold secrets by their name, and says how many files it did not search. |
| `file_inspect`, rows of Excel and SQLite | 20 rows of a sheet or table, or up to 100 with `limit`. 100 rows of a statement. About 4,000 tokens. A value is cut at 300 characters. Only statements that begin with `select` or `with`. A database above 1 GiB is listed without the number of its rows. |
| `file_inspect`, calls at the same time | 4 are read at once, and up to 32 more wait for their turn. All calls together parse at most 4 small data files at once. A workbook, document or picture that was read before does not wait, but SQL, a single sheet and an archive do. |
| `file_inspect`, code and other text | About 4,000 tokens, and 8,000 for up to 30 `names`. Files up to 20 MiB, and above 512 KiB they are read by their lines only. A folder that does not fit gives up signatures and public fields first, then short constants and re-exports, then methods, then lines, and says so. A signature is cut at 400 characters. It names other files up to 300 characters and counts the rest. |
| `code_trace`, answer | About 9,000 characters for the lists and 6,000 for code, shared by all names of a call. Entries give up details before that, and the answer counts them. Mentions, other spellings and longer names get about 4,000 of the 9,000: with the text of each line if it fits, else with line numbers. If that is too long too, longer names are only counted, and mentions and other spellings are listed or counted, whichever fits. |
| `code_trace`, answer with `code: "whole"` | About 30,000 characters of code for all names together. A part above 16,000 characters gets at most 7,000 characters. A part that is longer than its share of the room is shown in passages, and the longest parts give way first. For each name, two declarations, or three functions that contain it. Six callers and six calls for each part, or fewer with `limit`. The list of functions has about 4,500 characters for up to four parts, and 2,000 for more, and at most `limit` entries. `steps`, `follow` and `lines` have no effect. |
| Hint after a search | Once in a session for each tool. About `file_inspect`: for a shell command that searches a file, or reads at least two that exist. About `code_trace`: for at least two declared names such as `saveOrder`. It looks in the repository where the search ran, and from Windows also inside `wsl`. Up to 12 words of a search are looked up, and in a shell command only its quoted text. Only in Git repositories. It stops after 4 seconds. |
| `code_trace`, answer to a question without names | One line each for 15 places of the code, 8 sections of documents and 5 tests or examples. Beside code, at most two sections come from one document. A question that says "test" gets 15 tests, and where no code fits, the other lists have 15 places. `limit` shortens each list. |
| `code_trace`, tests of callers | Named up to 3 calls away and counted up to 8, on at most 12 ways and in at most 4 files for each. The search stops after 150 functions and tests, and the answer then says that more may reach it. This part gets only the room that the other lists leave, and at most a quarter of all room for the name. A way shows the number of its tests in place of their names when there are more than 12 or the room is short. |
| `code_trace`, evals and examples | Files below `eval`, `evals`, `benchmark`, `benchmarks`, `example`, `examples`, `fixture`, `fixtures` and `playground`, unless they are tests. They stand among the callers when the name is declared only there. |
| `code_trace`, tests | Files that go by the names of test files and folders. A Python file outside of such a folder whose name ends like a test, such as `_test.py`, `_spec.py` or `.test.py`, counts only if it declares a test. |
| `code_trace`, what is read | Text files of a Git repository, tracked or new, but none that Git ignores. Outside of a repository, all text files of the folder except those in `node_modules` and in hidden folders, which are not read at all. Generated files, data, files above 512 KiB and tracked folders such as `dist`, `vendor` and `node_modules` are only counted. Submodules are not read, and the answer says so. Files that often hold secrets, such as `.env` and keys, are searched for the name in any spelling, but not for longer names, and show line numbers without text. Other spellings of an everyday word are only counted in them. |
| `code_trace`, regular expressions | Those of [RE2](https://github.com/google/re2/wiki/Syntax), as in LTCook. They have no lookahead and no back reference, and never take long. |
| `code_trace`, search by meaning | 3 seconds. After that the answer comes from the words alone, and the index is completed in the background. No index above 20,000 pieces. Four workers build the index, and one on a Mac. On an NVIDIA card, ColGREP chooses larger batches. |
| Web page or stored answer, per call | 6,000 characters by default. `web_content` returns up to 100,000. Each page of a call gets an equal part of the 6,000, but at least 1,500, so five pages can return 7,500 characters. |
| Texts for `find` | Ten, with 500 characters each |
| Matches of `find` | About 8,000 characters, and 20,000 in the modes `exact` and `fuzzy` |
| Stored web answers | The newest 200, until the server stops |
| A quote for `web_verify` | At least three words |
| SearXNG container | Named `pantry-searxng`, answers on `127.0.0.1:8890`. After the start, the first search waits up to 60 seconds for it to answer. A start that downloads the image takes longer. A SearXNG on `127.0.0.1` that you named gets 10 seconds to become ready. It keeps its container across updates of the pantry, so `podman rm -f pantry-searxng` makes the next search start one from the pinned image. |
| Text that `web_fetch` keeps of a page | The main text when it holds at least 75 % of the page's letters, followed by what the reader dropped under "Left out by the reader". Else the whole page. Menus, footers, side columns, lists of comments and blocks with more than 90 % of their letters in links are left out. So are images that the reader dropped. A page with scripts and fewer than 2,000 letters is read by the browser too, and its text is taken when it has at least 1.5 times as many letters and arrives within 15 seconds. |
| Links before the text of a whole page | From 6,000 characters on, they follow the text under "Links before the text", when at least half of their letters are links |
| Time to turn a page into text | When the web program does not answer for 30 seconds, it is ended, and the page returns an error. Other pages of the call are read again. A call ends after 120 seconds. |
| Lightpanda | Version 1.0.9, pinned by digest, one container named `pantry-lightpanda-` and eight characters for each page. Four pages are read at once, with at most 512 MB of memory each. A page waits up to 30 seconds for the download of the image and up to 25 for its own text. A page with fewer than 500 characters gets a second read of up to 12 seconds, when its first read took under 10 seconds. Fewer than 20 words count as not read. |
| File for `web_code_fetch` | 2 MiB, text only |
| The image tools that decode pictures | 64 MiB per file, 200 MiB per call (`image_inventory`, `image_similarity` and `image_locate_crop` read up to 2,000 images and 2 GiB, in batches of 200 MiB), 64 million pixels per image (for `image_warp` and `image_transfer_detail` over a whole image, 16 and 8 million), 60 seconds per call or batch, two image calls at once across all of them, and on Linux 6 GB or half of the memory for the worker, whichever is smaller. An answer image has at most 1,568 pixels on its long side, and the sheet of `image_montage` at most 32 million pixels. `image_crop_set` writes up to 200 crops with 100 million pixels and 60 MiB together. `image_diff_set` checks up to 500 pairs, 2 GiB and 4 minutes per call, in batches of 200 MiB. `image_compare_set` compares up to 5,000 rows and shows 12 on a page. [Details](#image_diff-in-detail), [pairs](#image_diff_set-in-detail), [montage](#image_montage-in-detail), [inventory](#image_inventory-in-detail), [crops](#image_crop_set-in-detail), [sets](#image_compare_set-in-detail) and [search](#image_similarity-in-detail) |
| `image_replace_set` | 2,000 files and 2 GiB together, 500 replacements, and a `base` with up to 50,000 files and folders. It reads in parts of 1 MiB, starts no worker and has no time limit of its own. [Details](#image_replace_set-in-detail) |

<br>

# Project and origin

## Project paths

| Path | Responsibility |
| --- | --- |
| [README.md](../README.md) | Overview, installation and first use. |
| [AGENTS.md](../AGENTS.md) | Rules for coding agents in this repository. |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Shared conventions and the normal checks. |
| [CHANGELOG.md](../CHANGELOG.md) | Notable changes. |
| [PROVENANCE.md](../PROVENANCE.md) | What came from LTCook, and what changed on the way. |
| [plugin/](../plugin) | The [plugin](Explanations.md#the-plugin) that a harness installs. |
| [src/](../src) | Source of the [servers](Explanations.md#the-servers). The [repository layout](Development.md#repository-layout) names each file. |
| [build.ts](../build.ts) | Writes the built files of `plugin/`. |
| [tests/](../tests) | Automated checks. |
| [evals/](../evals/README.md) | Cases that compare Claude Code with and without the plugin, a count of the tools that agents choose, and the [results](../evals/RESULTS.md). |
| [justfile](../justfile) | Commands for checks and evals. |
| [docs/](.) | Documentation, following the [documentation rules](README.md#documentation-rules). |
| [Third-party notices](../plugin/THIRD_PARTY_NOTICES.md) | Licenses of the packages inside the server. |

## LTCook's Deliver actions in the pantry

LTCook's Deliver is one tool with 16 actions. This table shows where each of them went.
The [seam](Explanations.md#engine-host-and-seam) lets LTCook's own rules use the pantry's
engine.

| LTCook today | Pantry |
| --- | --- |
| `authorize(context, action, expected, mutation)` | `host.authorize`, with `scopeId` in place of comparing bindings |
| `DeliverBinding` (Session, Pass, Task, checkout, branch) | The host's own `Scope` type |
| `status`, `commit`, `push`, `pr` | The same actions |
| `integrate`, `cleanup`, `recover` | `merge`, which cleans up and can be repeated after an interruption |
| `sync` | `status` shows new comments and reviews. Whose comments count is up to the caller. |
| `publish-document`, `publish-index` | `comment`, which knows no document types. The caller chooses the name. |
| `diff`, `history`, `verify` | Left out. Plain Git and the repository's own checks do this. |
| `prepare`, `set-lifecycle`, `abandon` | Left out. They serve managed Passes. |
| `records` and `save` (operation journal) | Left out. Each action looks at the actual state first, so it can be repeated. |
| Repository lock | Calls to one server run one after another |
