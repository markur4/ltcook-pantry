# Backlog

GitHub Issues hold the evidence for durable work. This file orders the planned Passes and
keeps deferred work at the end. Follow the
[issues and backlog rules](CONTRIBUTING.md#issues-and-backlog).

<br>

---

### Table of Contents

1. [Planned Passes](#planned-passes)
   1. [P1 / E2 - Count which tools agents choose](#issue-65)
   2. [P2 / E2 - Explain how the parts that an agent names work together](#issue-90)
   3. [P2 / E2 - Find every place of a rename](#issue-85)
   4. [P3 / E2 - Make agents choose file_inspect and trust its list](#issue-86)
   5. [P3 / E2 - Show that a question saves agents work](#issue-84)
   6. [P3 / E2 - Test what the built-in instruction audit covers](#issue-19)
2. [Deferred](#deferred)
   1. [P3 / E2 - Shorten long shell output with a hook](#issue-48)

---

<br>

# Planned Passes

<a id="issue-65"></a>

## P1 / E2 [Feature] - _Count in real sessions which tools agents choose_

- **Problem:** In two days of real sessions on one computer, agents chose the tools for pushes and merges always, but `file_inspect` in 6 of 340
  cases and `git_deliver_status` in 24 of 86. No log of them names a version newer than 0.31.0, with which its session started, so
  nobody knows yet what agents do with the tools of today.
- **Expected outcome:** `just tool-choice` shows, after about a week of work, whether agents
  choose each tool in most of the cases it is made for. The count removes no tool.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/65

<a id="issue-90"></a>

## P2 / E2 [Feature] - _Explain how the parts that an agent names work together_

- **Problem:** Since version 0.34.0, `code_trace` with `code: "whole"` returns the code of several known
  parts and lists the functions around them. In a test of a draft, agents used it more often and read
  more text than before. Their steps fell from 10.6 to 8.9, which is not certain.
- **Expected outcome:** Agents need fewer steps or less text to explain how named parts work together, shown by
  a test against version 0.33.0. The first things to look at are the files that they still open after the
  second call, and long sessions.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/90

<a id="issue-85"></a>

## P2 / E2 [Feature] - _Find every place of a rename, also under another word_

- **Problem:** `code_trace` lists every place with the name since version 0.33.0, but it misses files
  that call the renamed thing by another word. Agents rarely used the tool for a rename, and no agent has tried the new answer.
- **Expected outcome:** The tool leads agents to those files, they choose it for most renames, and
  their plans become more complete or cheaper.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/85

<a id="issue-86"></a>

## P3 / E2 [Feature] - _Make agents choose `file_inspect` and trust its list_

- **Problem:** Since version 0.38.0, one call of `file_inspect` searches and reads several files. In a small test, Opus 5.5 used it
  in 5 of 5 runs and Haiku 5.5 in 9 of 14. Haiku followed the hint after a shell command in only 1 of 6 runs, and
  it searched for the declarations of a folder again in 8 of 8 older runs. Since version 0.40.0 the tool also shows what changed in Git.
  In a small trial Haiku 5.5 needed fewer steps with it, and Opus 5.5 went on in the shell. Nobody has counted real sessions yet.
- **Expected outcome:** Real sessions show that agents choose the tool for files that they can name, and do not search again after
  its answer. `just tool-choice` counts both jobs, reading files and looking at changes, by version.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/86

<a id="issue-84"></a>

## P3 / E2 [Feature] - _Show that a question saves agents work_

- **Problem:** Told to ask `code_trace` a question first, Haiku 5.5 needed a third fewer turns than without the
  pantry, with no measurable difference to the answer before 0.31.0. Since version 0.35.0, the server
  instructions begin with this advice, and 8 of 8 agents followed it. Whether this saves work is not shown yet:
  the test had eight questions, one model and only tasks that look for code.
- **Expected outcome:** Agents that ask `code_trace` a question need fewer turns or less text for
  equally good answers, measured with questions that only ask where something is.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/84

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
