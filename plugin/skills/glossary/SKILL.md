---
name: glossary
description: Defines the work terms Design, Plan, Pass-Preparation, Pass, Task, Step and Action. Read it before planning, assigning, reviewing or reporting work, and when instructions use one of these terms.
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
| Pass | A predefined, authorized and autonomous unit of changes, including implementation, verification, review, and integration. |
| Task | An assigned unit of work with an expected result. |
| Step | A logical part of a Task. |
| Action | An individual operation, such as a tool call. |

A Plan contains one or more Passes, a Pass contains Tasks, a Task contains Steps,
and a Step consists of Actions.

## Use the terms

- Keep each meaning fixed in instructions, skills, plans, assignments and reports.
  Use the same word every time, not a synonym.
- Map the labels of a harness to these terms. A harness may, for example, call each
  entry of its progress list a task, although the entry is a Step.
- Do not call a large Task or a checkpoint a new Pass. A Pass ends when its changes
  are integrated.
- Point other instructions to this glossary and do not repeat the table, because
  copies drift apart.

## Terms of a project

A repository's own glossary defines the terms of that project, such as its data
objects and commands. It is separate from this one. The `design` skill says how to
use and extend it.
