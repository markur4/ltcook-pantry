# Backlog

GitHub Issues hold the evidence for durable work. This file orders the planned Passes and
keeps deferred work at the end. Follow the
[issues and backlog rules](CONTRIBUTING.md#issues-and-backlog).

<br>

---

### Table of Contents

1. [Planned Passes](#planned-passes)
   1. [P2 / E2 - Export crops with their source coordinates and hashes](#issue-181)
   2. [P2 / E2 - Compare two folders of image revisions page by page](#issue-182)
   3. [P3 / E2 - Test what the built-in instruction audit covers](#issue-19)
   4. [P3 / E2 - Rank images that look alike](#issue-183)
2. [Deferred](#deferred)
   1. [P3 / E2 - Shorten long shell output with a hook](#issue-48)

---

<br>

# Planned Passes

<a id="issue-181"></a>

## P2 / E2 [Feature] - _Export crops with their source coordinates and hashes_

- **Problem:** To turn regions of an image into separate files, an agent writes a cropping script.
  Nothing records which revision of the source supplied each crop.
- **Expected outcome:** A comparison with plain Claude Code shows whether `image_crop_set` is worth
  keeping. It would write exact crops and a manifest with their boxes and hashes, or nothing at all.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/181

<a id="issue-182"></a>

## P2 / E2 [Feature] - _Compare two folders of image revisions page by page_

- **Problem:** To review two versions of an image collection, an agent matches the names itself. A
  missing file shifts all later pairs, and a large sheet hides small differences.
- **Expected outcome:** A comparison with plain Claude Code shows whether `image_compare_set` is
  worth keeping. It would pair images by path, keep a place for a missing one, and page the rest.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/182

<a id="issue-19"></a>

## P3 / E2 [Question] - _Test what the built-in instruction audit covers_

- **Problem:** The pantry has no instruction audit, because Claude Code has one. Its documentation
  does not say whether it reads imported files, linked skills, plugins, hooks or the instructions
  of other harnesses.
- **Expected outcome:** A test shows which of these the built-in audit reads. The Design then
  confirms the decision or plans checks for what is left out.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/19

<a id="issue-183"></a>

## P3 / E2 [Feature] - _Rank images that look alike_

- **Problem:** A resized, recompressed or mirrored copy has other bytes than its original, so a
  checksum does not find it, and a pixel comparison needs equal sizes.
- **Expected outcome:** A comparison with plain Claude Code shows whether `image_similarity` is
  worth keeping. It would rank candidates for a person to look at, and decide nothing.
- **Issue:** https://github.com/markur4/ltcook-pantry/issues/183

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
