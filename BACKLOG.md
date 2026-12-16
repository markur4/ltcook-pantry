# Backlog

GitHub Issues hold the evidence for durable work. This file orders the planned Passes and
keeps deferred work at the end. Follow the
[issues and backlog rules](CONTRIBUTING.md#issues-and-backlog).

<br>

---

### Table of Contents

1. [Planned Passes](#planned-passes)
   1. [P1 / E2 - Count which tools agents choose](#issue-65)
   2. [P2 / E1 - Run the checks on macOS](#issue-60)
   3. [P2 / E1 - Find code by a question](#issue-84)
   4. [P2 / E1 - Find every place of a rename](#issue-85)
   5. [P3 / E2 - Make agents trust the list of a folder](#issue-86)
   6. [P3 / E2 - Test what the built-in instruction audit covers](#issue-19)
2. [Deferred](#deferred)
   1. [P3 / E2 - Shorten long shell output with a hook](#issue-48)

---

<br>

# Planned Passes

<a id="issue-65"></a>

## P1 / E2 [Feature] - _Count in real sessions which tools agents choose_

- **Problem:** Agents had `git_deliver_status` and `file_inspect` and did not use them, although
  each tool costs context in every session. Both tools have changed since, and `code_trace` is
  new, but nobody has counted real sessions again.
- **Expected outcome:** `just tool-choice` shows, after about a week of work, whether agents
  choose each tool in most of the cases it is made for. The count removes no tool.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/65

<a id="issue-60"></a>

## P2 / E1 [Tooling] - _Run the checks on macOS_

- **Problem:** The documentation says that commands get the user's `PATH` on macOS, but no
  run of the tests on macOS is recorded.
- **Expected outcome:** The checks have run on macOS, and the result is recorded. The other part
  of the issue, a test of the Deliver engine as a library, is done.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/60

<a id="issue-84"></a>

## P2 / E1 [Feature] - _Find code by a question, without knowing its name_

- **Problem:** `code_trace` with only a `question` often ranks the wrong files first and shows at
  most four lines of each place, so agents open the files anyway and are not faster with it.
- **Expected outcome:** Agents that ask `code_trace` a question need fewer turns or less text for
  equally good answers, measured with questions that nobody used to tune the ranking.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/84

<a id="issue-85"></a>

## P2 / E1 [Feature] - _Find every place of a rename, also under another word_

- **Problem:** `code_trace` misses files that call the renamed thing by another word. Agents
  rarely use it for a rename, and their plans are equally good without it.
- **Expected outcome:** The tool leads agents to those files, they choose it for most renames, and
  their plans become more complete or cheaper.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/85

<a id="issue-86"></a>

## P3 / E2 [Feature] - _Make agents choose and trust the list of a folder_

- **Problem:** `file_inspect` lists what every file of a folder declares. Agents often overlook
  it, and those who use it search for the same exports again.
- **Expected outcome:** Agents choose it in most runs of its eval case and do not search again
  afterwards.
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
  shell output. It was 4 % of the characters in six days of logs.
