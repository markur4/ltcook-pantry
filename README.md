<!-- README EDITING CONTRACT
This README follows the scaffold of buildben. Adapt it in place and keep its
structure. Guides, tables and explanations belong in docs/. Before editing, read
"README navigation" in docs/README.md.
-->

<!-- ====================================================================== -->
<!-- == Header -->
<div align="center">

<a id="project-overview"></a>

<img src="plugin/assets/icon-128.png" alt="LTCook icon" width="96">

# LTCook Pantry 🥫

[![CI](https://github.com/markur4/ltcook-pantry/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/markur4/ltcook-pantry/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Node.js 22.19+](https://img.shields.io/badge/node-22.19%2B-339933.svg)](https://nodejs.org)
[![Claude Code · Codex · Pi](https://img.shields.io/badge/for-Claude%20Code%20%7C%20Codex%20%7C%20Pi-FCD902.svg)](docs/References.md#what-each-harness-gets)
[![Stage: prototype](https://img.shields.io/badge/stage-prototype-orange.svg)](docs/Design.md)

[![Bun](https://img.shields.io/badge/tested%20with-Bun-fbf0df.svg)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/written%20in-TypeScript-3178c6.svg)](https://www.typescriptlang.org)

<img src="docs/assets/let-them-cook-graffiti-jam.webp" alt="Let Them Cook: graffiti lettering surrounded by monsters coding on laptops">

</div>

<!-- ====================================================================== -->
<!-- --- Abstract -->

Ingredients for any coding agent: planning skills and tool building blocks taken
from [LTCook](https://github.com/markur4/LTCook-classic) and made independent of it.
The skills guide an agent from an idea to an approved plan. The tools commit, push and
merge by fixed rules, show the commands that a repository already has, and read large
files and the web in small portions.

> [!NOTE]
> This is an early prototype.

#### What is inside

| Part | State |
| --- | --- |
| 📐 [`design`](docs/Explanations.md#the-three-methods): decide what to build, why, and whether it is feasible | Ready |
| 🗺️ [`plan`](docs/Explanations.md#the-three-methods): turn an agreed design into an implementation plan | Ready |
| 🎯 [`goal`](docs/Explanations.md#the-three-methods): pursue an objective until its stopping conditions | Ready |
| 📖 [`glossary`](docs/Explanations.md#domain-terminology): one definition of Pass, Task and the other work terms, for people and for agents | Ready |
| 🚚 [`git_deliver_*`](docs/Explanations.md#deliver): commit, push, open pull requests, comment on them and merge by fixed rules | Ready, [kept after a trial on real pull requests](docs/Design.md#keep-all-five-deliver-tools) |
| 🌳 [`git_worktree_*`](docs/How-To-User-Guides.md#give-a-branch-its-own-worktree): create a worktree at one agreed place, and remove it only when nothing is lost | Ready, not compared with plain Git |
| 🧭 [`repo_env_overview`](docs/How-To-User-Guides.md#see-the-overview-of-a-repository): show the system, programs, names of environment variables, dev routines and documents of a repository, and on request what others are doing in it now | Ready, [the dev routines and the documents help Haiku 5.5](evals/RESULTS.md), the other parts are not measured |
| 🔬 [`file_inspect`](docs/How-To-User-Guides.md#explore-a-large-structured-file): explore a huge JSON, JSONL, YAML, TOML, XML, CSV or Markdown file, read exact values, search, filter and count. Look into [Excel, SQLite, PDF, Word and PowerPoint files, images and archives](docs/How-To-User-Guides.md#look-into-excel-sqlite-pdf-and-other-binary-files) without a script. For [code](docs/How-To-User-Guides.md#read-code-in-parts), open a short file whole, list the classes and functions of a long one or of a folder, and read some of them. Search several files in one call, with the function or section around each match. [See what changed in Git](docs/How-To-User-Guides.md#see-what-changed-in-git), with the whole function around each change | Ready, [tried on JSON up to 400 MiB and on smaller files of the other formats](evals/RESULTS.md#file-explorer-from-ltcook-2026-12-15). Its list of a folder was [no better than a search in the shell](evals/RESULTS.md#code_trace-and-code-in-file_inspect-2026-12-16) |
| 🕸️ [`code_trace`](docs/How-To-User-Guides.md#find-who-uses-a-function): show in one call where a name is defined, who calls it, its tests and every other place of the name, follow calls over several steps, or find code by a question | Ready, [a third fewer steps and less text than Claude Opus 5.5 needs without it](evals/RESULTS.md#code_trace-and-code-in-file_inspect-2026-12-16), but no gain when the name was unknown, measured before version 0.31.0 |
| 🌐 [`web_search`, `web_fetch`, `web_content`, `web_verify`](docs/How-To-User-Guides.md#search-and-read-the-web): search through your own SearXNG, read pages as Markdown, with a browser where they need JavaScript, and check quotes | Ready, LTCook's code since 0.25.0, compared only through the research subagent |
| 🐙 [`web_code_search`, `web_code_fetch`](docs/How-To-User-Guides.md#find-public-code): find code in public repositories and read files from GitHub | Ready, LTCook's tools, not compared |
| 🔭 [`web-lookup`, `web-explore`](docs/How-To-User-Guides.md#search-and-read-the-web): skills for checking one source and for comparing several | Ready, LTCook's skills, not compared |
| 📱 [`html-report`](docs/How-To-User-Guides.md#read-an-html-report-on-your-phone): a skill that makes Codex show an HTML report in the conversation, so that you can read and filter it on your phone | Ready for Codex only, [a preview in 8 of 8 runs against 0 of 3 without it](evals/RESULTS.md#html-report-in-codex-2026-12-25). The status filter also worked on an iPhone |
| 🖼️ [`image_diff`](docs/References.md#image_diff-in-detail): compare two images pixel for pixel and report where the changes lie, with a heatmap on request. The image tools need [uv](https://docs.astral.sh/uv/) | Ready, [as exact as plain Claude Code, 38 % faster and 4 % cheaper](evals/RESULTS.md#image_diff-for-stray-changes-2026-12-21), measured on plain PNG files only |
| 🚦 [`image_diff_set`](docs/References.md#image_diff_set-in-detail): check many before/after pairs in one call, each with its own area that may change, and name every pair with changes elsewhere and every pair that could not be checked | Ready, [finds what plain Claude Code finds with its own script, 15 % cheaper](evals/RESULTS.md#image_diff_set-for-24-cards-with-new-prices-2026-12-30) |
| 🗂️ [`image_inventory`](docs/References.md#image_inventory-in-detail): check a folder of images in one call for damaged files, copies, wrong suffixes, unusual sizes and missing companion files, such as descriptions | Ready, [found every fault among 160 images and was 40 % cheaper than plain Claude Code, which missed a damaged photo in 2 of 4 runs](evals/RESULTS.md#image_inventory-on-folders-of-picture-cards-2026-12-27) |
| ✂️ [`image_crop_set`](docs/References.md#image_crop_set-in-detail): save regions of images as PNG files with their exact pixels and without metadata, with a manifest that says where each one comes from | Ready, [as exact as plain Claude Code with Pillow and 23 % cheaper](evals/RESULTS.md#image_crop_set-for-twelve-regions-of-three-pictures-2026-12-27) |
| 👯 [`image_compare_set`](docs/References.md#image_compare_set-in-detail): look through two versions of a set of images side by side, paired by their names, page by page, with an empty place where one is missing | Ready, [finds what plain Claude Code finds with its own contact sheets, 15 % cheaper](evals/RESULTS.md#image_compare_set-for-two-versions-of-26-cards-2026-12-27) |
| 🔎 [`image_similarity`](docs/References.md#image_similarity-in-detail): find the other versions of one picture among many, such as resized, saved again or mirrored ones, ranked by how little they differ and shown in one picture | Ready, [40 % cheaper than plain Claude Code with Pillow](evals/RESULTS.md#image_similarity-for-the-versions-of-one-sign-2026-12-27) |
| 📍 [`image_locate_crop`](docs/References.md#image_locate_crop-in-detail): find out which image a crop was taken from and where it lies in it, also when it was resized, saved again or turned by a few degrees | Ready, [right in 12 of 12 runs, where plain Claude Code finished 1 of 4 in time](evals/RESULTS.md#image_locate_crop-for-five-pieces-of-20-sheets-2026-12-28) |
| 🧩 [`image_montage`](docs/References.md#image_montage-in-detail): show labeled regions of one or more images as one sheet at one scale, with the place of each panel | Ready, [a label in three maps read in 4 of 4 runs at 26 % less cost than plain Claude Code, which lost points in two, after two earlier rounds without a gain, and its picture saved for a printer at half the cost where no image library is installed, and at 31 % more where Pillow is](evals/RESULTS.md#image_montage-with-a-png-file-2026-12-30) |
| 🩹 [`image_composite`](docs/References.md#image_composite-in-detail): place a patch image into a box of another image and write the result to a new PNG, with a report of the change | Ready, [as exact as plain Claude Code and 32 to 48 % cheaper for a turned, resized patch](evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25), the same cost for a crop of the same size |
| 🎭 [`image_mask`](docs/References.md#image_mask-in-detail): draw boxes and polygons as a reusable edit mask, grown, with a soft edge and without protected parts, and write the exact area that may change beside it | Ready, [right in 12 of 12 runs and 18 % cheaper than plain Claude Code, which was right in 9 of 12](evals/RESULTS.md#image_mask-for-two-masks-of-one-area-2026-12-30) |
| 🌀 [`image_warp`](docs/References.md#image_warp-in-detail): move points of an image and bend the pixels around them, writing a new PNG | Ready, [as exact as plain Claude Code and 55 % cheaper](evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25) |
| 🔬 [`image_transfer_detail`](docs/References.md#image_transfer_detail-in-detail): move fine texture from one image into a region of another and keep its broad shading | Ready, [as exact as plain Claude Code and 51 % cheaper](evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25) |
| 🔎 [`web-researcher`](docs/How-To-User-Guides.md#research-a-question-with-checked-quotes): a Claude Code subagent that answers with quotes found in the pages | Ready, [as correct as Claude Code's subagent with `WebFetch` in 9 questions, one run each, for less than half the cost](evals/RESULTS.md#web-research-subagent-2026-12-15) |

<br>

---

<!-- ====================================================================== -->
### Table of Contents

1. [LTCook Pantry](#project-overview)
2. [Installation](#installation)
   1. [Requirements](#requirements)
   2. [Claude Code](#claude-code)
   3. [Codex](#codex)
   4. [Pi](#pi)
3. [Usage](#usage)
   1. [Plan before you build](#plan-before-you-build)
   2. [Let the agent deliver](#let-the-agent-deliver)
   3. [Show what the repository can already do](#show-what-the-repository-can-already-do)
   4. [Ask a question with sources](#ask-a-question-with-sources)
4. [Documentation](#documentation)

---

<!-- ====================================================================== -->
<br>

# Installation

## Requirements

The tools need Node.js 22.19 or newer and Git 2.38 or newer. Pull requests need the
[GitHub CLI](https://cli.github.com), and recipes need [`just`](https://just.systems).
The web tools need podman or Docker, or the address of your own SearXNG instance. For a
repository in WSL, install them inside WSL. The image tools need [uv](https://docs.astral.sh/uv/). The
[full table](docs/References.md#requirements) says what happens when one is missing.

## Claude Code

```shell
claude plugin marketplace add markur4/ltcook-pantry
claude plugin install pantry@ltcook-pantry
```

This installs the plugin for your user, and new sessions on your computer load it. The
[guide](docs/How-To-User-Guides.md#install-it-in-claude-code) covers the desktop app on
Windows and cloud sessions, then shows how to [check that it loaded](docs/How-To-User-Guides.md#check-that-it-loaded),
[update it](docs/How-To-User-Guides.md#update-it) and
[run a session inside WSL](docs/How-To-User-Guides.md#run-a-session-inside-wsl).

## Codex

```shell
codex plugin marketplace add markur4/ltcook-pantry
codex plugin add pantry@ltcook-pantry
```

Codex gets the skills and the tools. They work on the project that the session has open.
Only two read-only tools were tried so far.
[More about Codex](docs/How-To-User-Guides.md#install-it-in-codex)

## Pi

```shell
pi install git:github.com/markur4/ltcook-pantry
```

Pi gets the skills only. [More about Pi](docs/How-To-User-Guides.md#install-it-in-pi)

<!-- ====================================================================== -->
<br>

# Usage

After the installation, an agent finds the tools by itself. You call the skills by name
or ask for that kind of work.

## Plan before you build

Start `/pantry:design` with an idea. The agent works out what to build and why, and
records it in `DESIGN.md`. `/pantry:plan` turns the agreed Design into Passes and Tasks
that you approve before anything is implemented. `/pantry:goal` pursues an objective until
it is reached or a stopping condition is met, without asking for approval in between. In Codex and Pi the
[names differ slightly](docs/How-To-User-Guides.md#design-plan-or-pursue-a-goal).

All of them use the same [work terms](docs/Explanations.md#domain-terminology). Point your
own instructions to the `pantry:glossary` skill
[instead of copying them](docs/How-To-User-Guides.md#use-the-work-terms-in-your-own-instructions).

## Let the agent deliver

Ask the agent to commit, push, open a pull request or merge. It commits only the files it
names, never forces a push, and merges only the commit that was verified. Claude Code asks
you before each of these calls, unless you
[allow them](docs/How-To-User-Guides.md#let-deliveries-run-without-prompts). The
[delivery example](docs/EXAMPLES.md#a-change-from-worktree-to-merge) shows a whole change,
including the removal of its worktree.

## Show what the repository can already do

In Claude Code, every session starts with an
[overview of the repository](docs/Explanations.md#repository-overview). It lists the `just`
recipes, package scripts and other scripts, so that the agent runs an existing command
instead of writing a new one. It also names the system, the installed programs, the
environment variables without their values, and the documents with their headings. You do
not have to do anything for it, and you can switch off single parts.
[See an overview](docs/How-To-User-Guides.md#see-the-overview-of-a-repository)

## Show where the repository stands

A Claude Code session that starts in a Git checkout also gets the
[state of the repository](docs/Explanations.md#repository-state): how far the branch is
from the remote, which worktrees and pull requests are open, and which other Claude Code
sessions are busy. The agent can then see that its checkout is outdated or that another
agent is working on the same thing. [See an example](docs/EXAMPLES.md#the-repository-state-at-session-start)

## Ask a question with sources

Ask Claude Code a question that needs sources. The subagent `pantry:web-researcher`
searches, reads the pages and answers with each fact's address and a quote that was found
in the page word for word.
[How it works](docs/How-To-User-Guides.md#research-a-question-with-checked-quotes)

<!-- ====================================================================== -->
<br>

# Documentation

### Using the pantry
- [Documentation](docs/README.md) — Start here and find the right page.
- [How-to user guides](docs/How-To-User-Guides.md) — Complete specific tasks.
  - [Deliver changes](docs/How-To-User-Guides.md#deliver-changes)
  - [Find and read](docs/How-To-User-Guides.md#find-and-read)
- [Examples](docs/EXAMPLES.md) — Follow complete setups and sequences.
- [Explanations](docs/Explanations.md) — Understand the terms, the parts and their connections.
  - [Domain terminology](docs/Explanations.md#domain-terminology)
- [References](docs/References.md) — Look up tools, settings, limits and planned parts.
  - [Components](docs/References.md#components)
  - [What each harness gets](docs/References.md#what-each-harness-gets)

### Contributing and maintaining
- [Contributing](CONTRIBUTING.md) — Propose changes and prepare a contribution.
- [Development](docs/Development.md) — Work on the code and maintain the project.
  - [Repository layout](docs/Development.md#repository-layout)
  - [Add or change a tool](docs/Development.md#add-or-change-a-tool)
  - [Publish a version](docs/Development.md#publish-a-version)
- [Design](docs/Design.md) — Read the scope and the decisions.
- [Backlog](BACKLOG.md) — See what is planned, and in which order.
- [Evals](evals/README.md) — Measure whether a part helps, and read the [results](evals/RESULTS.md).
- [Changelog](CHANGELOG.md) — See what changed.
- [Provenance](PROVENANCE.md) — See what came from LTCook.
- [Third-party notices](plugin/THIRD_PARTY_NOTICES.md) — Read the licenses of the packages inside the servers.
