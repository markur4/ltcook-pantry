---
name: goal
description: Pursue an explicitly requested objective until it is reached or a stopping condition is met, without asking for approval in between. Use only when the user asks to pursue a goal.
---

# Goal pursuit

Use this method when the user explicitly wants an objective pursued until it is
reached or a stopping condition is met. Record the objective, pursuit strategy,
constraints, success evidence, and stopping conditions in `GOAL.md` using the
[Goal template](references/goal-template.md). The
[`glossary`](../glossary/SKILL.md) skill defines Pass, Task and the other work
terms. Before you start, ask only when the objective itself is unclear in a way
that matters. Reuse decisions the user has already made.

## Work without asking for approval

A user starts a Goal so that the work goes on without them. The request to pursue
the Goal is therefore the approval. It covers the Goal, its Plan, and every later
revision of both.

- **Begin at once.** Show the Goal and the Plan in a message and start, without
  waiting for an answer. Wait only when the user asked for a draft.
- **Change the approach yourself.** Each result teaches you something that the Plan
  could not know. When the evidence calls for it, change the strategy, the Design, or
  the Plan with its change scope. This also holds for a Plan that the user approved
  before the Goal. Update the documents, say in your next message what changed and why,
  and continue.
- **Let only the user's limits bind you.** A number of attempts, a time or a budget is
  a limit when the user named it. So is anything that they told you to leave
  unchanged. A number, time or budget covers the work for which they named it. When
  their later feedback asks for more, that is new work. A number that you chose
  yourself is a checkpoint: report the results there and continue.
- **Write a new permission down at once.** When the user widens what you may do, change
  every sentence in `GOAL.md` and `PLAN.md` that says otherwise. A summary of a long
  conversation can lose the permission, and the old sentence would stop you again.

Ask the user before you:

- change the objective or weaken its success evidence
- remove a feature, or rewrite code where the
  [Plan method](../plan/SKILL.md#ported-and-replaced-features) asks for approval
- delete data of the user
- spend money
- publish, release or deploy something that the user or their instructions have not
  authorized
- do anything else for which the user's or the repository's instructions require
  permission

Writing such a step into the Plan does not authorize it. Other changes need no
question. While a question waits, continue with all work that does not depend on
the answer.

## Pursue the Goal

1. Choose the simplest pursuit strategy the objective requires.
   - **Sequential** work advances as its prerequisites finish.
   - **Conditional** work uses named evidence and an explicit condition.
     Record branches that do not apply without counting them as successful work.
   - **Iteration** repeats attempts. State the allowed actions, the test for
     continuing, and the evidence that ends the loop. State a maximum only when
     the user named one. Add a Task for each attempt when you start it.
2. Enter the necessary Pass-Preparation. Use one ordinary `PLAN.md` for the
   implementation, verification and delivery Tasks of all included Passes.
   Track progress in the harness's task list when it has one, otherwise in `TODO.md`.
   Preserve historical documents as evidence.
3. Show the Goal and the Plan, then start. At the user's request, attach a
   compatible Plan that they already approved.
4. Advance eligible work through the existing workflow. A completed
   model turn can make an agent available. A Task awaiting its report remains
   unresolved. Record the missing evidence and the condition for recovery.
   Require acceptance of the Tasks and evidence for the Plan’s required review,
   verification, integration, and cleanup before recording completion.
   Continue independent Tasks while other Tasks wait on blockers.
5. Follow the user when they pause, resume or abandon the Goal.
   - **Pause:** Start nothing new, finish or stop current work at a safe point,
     and record the reason and what is needed to continue.
   - **Resume:** Continue without a new approval. Check the actual state of
     anything uncertain before retrying it.
   - **Abandon:** End the pursuit. Remove resources only with permission.
6. Complete the Goal when accepted evidence satisfies the objective and
   required delivery is complete. Otherwise stop when a limit of the user is
   reached, or when several different approaches in a row brought no improvement and no
   promising one is left. When a decision or missing prerequisite affects only
   part of the Plan, stop only that work and its dependents. Report the
   stopping reason, the best result so far and any outstanding Tasks.

Use the harness's own goal, loop or continuation feature when it has one. Where
it has none, follow the same rules with the Plan, checklist, and user controls.
