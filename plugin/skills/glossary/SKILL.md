---
name: glossary
description: Defines the work terms Design, Plan, Pass-Preparation, Job, Pass, Task, Step and Action, the size of a Pass, the effort labels of issues and the titles of pull requests. Read it before planning, assigning, reviewing or reporting work, before opening an issue or a pull request, and when instructions use one of these terms.
---

<!-- Built from "Domain terminology" in docs/Explanations.md by `bun run build`. Change that page, never this file. -->

# Glossary of the work terms

These terms say how work is organized. The `design`, `plan` and `goal` skills use
them with exactly these meanings.

| Term | Definition |
| --- | --- |
| Design | What to implement, why, and whether it is feasible. |
| Plan | How to implement the Design autonomously, including foreseeable prerequisites, dependencies, and Passes. |
| Pass-Preparation | Design and Planning, including the investigations and validations needed before autonomous implementation. |
| Job | Everything from the user's approval until the work is Done, Failed or cancelled. An interruption only pauses it. |
| Pass | A change that is merged on its own. The target branch works with it, and one of two things is true: it is useful even if nothing else of the Plan follows, or the next Pass needs it on the target branch. It is authorized and autonomous, and it includes implementation, verification, review, and integration. |
| Task | A part of a Pass with a result that can be checked. It has one owner, and it is merged together with the rest of the Pass. |
| Step | A logical part of a Task. |
| Action | An individual operation, such as a tool call. |

A Job carries out a Plan. A Plan contains one or more Passes, a Pass contains Tasks, a
Task contains Steps, and a Step consists of Actions. A Job is Done when every Pass of its
Plan is finished. When a Job fails, another Job can continue the same Plan.

## Use the terms

- Keep each meaning fixed in instructions, skills, plans, assignments and reports.
  Use the same word every time, not a synonym.
- Map the labels of a harness to these terms. A harness may, for example, call each
  entry of its progress list a task, although the entry is a Step.
- Do not call a Job a turn. Harnesses use that word for different things. Write "CI job"
  for a job of a build server.
- Do not call a large Task or a checkpoint a new Pass. A Pass ends when its changes
  are integrated.
- Point other instructions to this glossary and do not repeat the table, because
  copies drift apart.

## Choose the size of a Pass

Start with one Pass. Split it only when both parts fit the definition of a Pass and at
least one of these reasons applies:

- The second part needs the first on the target branch, for example because the first
  must be installed or measured there.
- One review could not cover both parts well.
- One part may have to be rejected or reverted without the other.

Otherwise keep the work in one Pass, also when its parts are useful separately. Each Pass
costs a branch, a review and a pull request.

## Issues and pull requests

The rules of a repository come first. Where it uses effort labels, they mean:

| Label | The issue | How it is done |
| --- | --- | --- |
| `effort/E1` | Needs several Passes, for example because a first result must be merged, installed or measured before the rest can start | A Plan of its own |
| `effort/E2` | Fits in one Pass, but is too large or too open to join another one. An issue that asks only for an answer or a decision is E2, also when no file changes | A Pass. When no file changes, the answer in the issue takes the place of the Pass |
| `effort/E3` | Is small, and its solution is clear. At most routine choices are left | A Task in a related Pass |

Effort is an estimate. It does not say how urgent the issue is.

- **One Pass has one pull request and one issue.** That is the normal case. A Pass that
  changes several repositories has one pull request in each of them. It can also close
  several related issues, and it needs no issue when none exists.
- **Take small issues along.** When you plan a Pass, look for open E3 issues about the same
  files or the same part, and add them as Tasks. An urgent one does not wait for a related
  Pass and becomes a small Pass of its own.
- **Give a Plan with several Passes an issue**, labelled E1. Open one when there is none,
  because its number names the Plan. Every pull request of the Plan mentions it in its text,
  from another repository by the full address, so GitHub lists all of them in the issue. The
  last one to be merged closes it.
- **Name the Plan and the Pass in the title** of each pull request of such a Plan, before
  the usual title. The number after "of" counts all Passes of the Plan. When it changes,
  correct the titles.

```text
[Plan #84 | Pass 2 of 4] feat(soup): keep the soup warm
[Plan kitchen#84 | Pass 2 of 4] docs(menu): describe the warm soup
```

In the first line, the pull request and the issue are in the same repository. In the second,
the issue is in `kitchen` and the pull request is elsewhere. The name of the repository is
enough in a title. A Plan with a single Pass keeps the usual title.

## Terms of a project

A repository's own glossary defines the terms of that project, such as its data
objects and commands. It is separate from this one. The `design` skill says how to
use and extend it.
