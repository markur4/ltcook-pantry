# Glossary of the work terms

These terms say how work is organized. The `design`, `plan` and `goal` skills use
them with exactly these meanings, and only this page defines them. Other
instructions should point here and not repeat the table, because copies drift
apart.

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

## Terms of a project

A repository's own glossary defines the terms of that project, such as its data
objects and commands. It is separate from this page. The
[Design method](../SKILL.md#architecture) says how to use and extend it.
