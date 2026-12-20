# Backlog

GitHub Issues hold the evidence for durable work. This file orders the planned Passes and
keeps deferred work at the end. Follow the
[issues and backlog rules](CONTRIBUTING.md#issues-and-backlog).

<br>

---

### Table of Contents

1. [Planned Passes](#planned-passes)
   1. [P2 / E2 - Find every place of a rename](#issue-85)
   2. [P2 / E2 - Show labeled regions together](#issue-142)
   3. [P2 / E2 - Measure changes outside an allowed region](#issue-143)
   4. [P3 / E2 - Make agents choose file_inspect and trust its list](#issue-86)
   5. [P3 / E2 - Test what the built-in instruction audit covers](#issue-19)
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

<a id="issue-142"></a>

## P2 / E2 [Feature] - _Show labeled regions together_

- **Problem:** The Python function can arrange panels, but an agent still needs a way to ask for crops
  and receive the resulting image directly.
- **Expected outcome:** Test whether agents find the tool, identify the right detail and use less
  context. Compare it with plain Claude Code before adding it to the plugin.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/142

<a id="issue-143"></a>

## P2 / E2 [Feature] - _Measure changes outside an allowed region_

- **Problem:** An agent cannot yet request the Python comparison through the plugin. A similarity
  score alone can hide a single changed pixel outside a selection.
- **Expected outcome:** Evaluate a compact exact report and optional visual metrics against plain
  Claude Code. Check whether agents find unintended changes more reliably or at lower cost.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/143

<a id="issue-86"></a>

## P3 / E2 [Feature] - _Make agents choose `file_inspect` and trust its list_

- **Problem:** With version 0.45.0, all 6 runs of Haiku 5.5 listed a folder with `file_inspect` first and then searched it
  again, although the list said that it is complete. They read 56 % less text than without the pantry. Their searches
  return whole signatures, which the list does not show. Since version 0.38.0, one call of `file_inspect` searches and reads several files. In a small test, Opus 5.5 used it
  in 5 of 5 runs and Haiku 5.5 in 9 of 14. Haiku followed the hint after a shell command in only 1 of 6 runs, and
  it searched for the declarations of a folder again in 8 of 8 older runs. Since version 0.40.0 the tool also shows what changed in Git.
  In a small trial Haiku 5.5 needed fewer steps with it, and Opus 5.5 went on in the shell. In real sessions from 2026-12-17 on,
  agents with the pantry chose it for 106 of 122 data and Markdown files and for 6 of 6 looks at changes
  ([issue 65](https://github.com/markur4/ltcook-pantry/issues/65)).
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
