# Backlog

GitHub Issues hold the evidence for durable work. This file orders the planned Passes and
keeps deferred work at the end. Follow the
[issues and backlog rules](CONTRIBUTING.md#issues-and-backlog).

<br>

---

### Table of Contents

1. [Planned Passes](#planned-passes)
   1. [P2 / E2 - Find every place of a rename](#issue-85)
   2. [P3 / E2 - Make agents choose file_inspect and trust its list](#issue-86)
   3. [P3 / E2 - Test what the built-in instruction audit covers](#issue-19)
2. [Deferred](#deferred)
   1. [P3 / E2 - Shorten long shell output with a hook](#issue-48)

---

<br>

# Planned Passes

<a id="issue-85"></a>

## P2 / E2 [Feature] - _Find every place of a rename, also under another word_

- **Problem:** `code_trace` lists every place with the name since version 0.33.0, but it misses files
  that call the renamed thing by another word. Agents rarely used the tool for a rename, and no agent has tried the new answer.
- **Expected outcome:** The tool leads agents to those files, they choose it for most renames, and
  their plans become more complete or cheaper.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/85

<a id="issue-86"></a>

## P3 / E2 [Feature] - _Make agents choose `file_inspect` and trust its list_

- **Problem:** Agents choose the tool, but do not trust its list of a folder. With version 0.45.0, all 6 runs of Haiku 5.5 listed a
  folder with `file_inspect` first and then searched it again, although the list said that it is complete. They read 56 % less text than
  without the pantry. Two trials did not stop them: the names of the parameters in the list, and a sentence that names the
  search which the list replaces. Sonnet 5.6 searches again too ([results](evals/RESULTS.md#a-sentence-that-names-the-search-which-a-list-replaces-2026-12-26)).
- **Older results:**
  - _Recorded sessions of 2026-12-17, up to version 0.43.0:_ Agents chose the tool for 398 of 418 data and Markdown files and
    for all 8 looks at changes. 314 of the 418 are probably from tests of the pantry ([results](evals/RESULTS.md#choice-of-tools-counted-again-2026-12-20)).
  - _Version 0.40.0, what changed in Git:_ In a small trial, Haiku 5.5 needed fewer steps, and Opus 5.5 went on in the shell.
  - _Version 0.38.0, several files in one call:_ Opus 5.5 used it in 5 of 5 runs and Haiku 5.5 in 9 of 14. Haiku followed the
    hint after a shell command in 1 of 6 runs.
- **Expected outcome:** Real sessions show that agents choose the tool for files that they can name, and do not search again after
  its answer. `just tool-choice` counts both jobs, reading files and looking at changes, by version.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/86

<a id="issue-19"></a>

## P3 / E2 [Question] - _Test what the built-in instruction audit covers_

- **Problem:** The pantry has no instruction audit, because Claude Code has one. Its documentation
  does not say whether it reads imported files, linked skills, plugins, hooks or the instructions
  of other harnesses.
- **Expected outcome:** A test shows which of these the built-in audit reads. The Design then
  confirms the decision or plans checks for what is left out.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/19

<br>

# Deferred

<a id="issue-48"></a>

## P3 / E2 [Feature] - _Shorten long shell output with a plugin hook_

- **Problem:** Long command output fills the context. A test showed that a hook can shorten it and
  that the model can read the full text back, but long output in real sessions was
  [mostly reading, not logs](docs/Design.md#shorten-long-shell-output-with-a-hook).
- **Expected outcome:** A hook shortens long output, keeps the full text in a file and hides no
  line that an agent needs to decide. A Design first settles whether it is on by default.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/48
- **Revisit when:** Session logs show that checks, tests and builds cause a large part of the long
  shell output. In six days of logs from one computer, they made up 4 % of the characters of the
  169 shell outputs longer than 4,000 characters. The split is approximate.
