---
name: goal
description: Pursue an explicitly requested objective until its agreed success evidence or stopping conditions are met. Use only when the user asks to pursue a goal.
---

# Goal pursuit

Use this method when the user explicitly wants an objective pursued through its
agreed stopping conditions. Record the objective, pursuit strategy,
constraints, success evidence, and stopping conditions in `GOAL.md` using the
[Goal template](references/goal-template.md). Passes and Tasks are defined in the
[Plan method](../plan/SKILL.md). Ask about consequential
ambiguity and reuse decisions the user has already made.

1. Choose the simplest pursuit strategy the objective requires.
   - **Sequential** work advances as its approved prerequisites finish.
   - **Conditional** work uses named evidence and an explicit condition.
     Record branches that do not apply without counting them as successful work.
   - **Bounded iteration** declares allowed actions, a maximum, the test for
     continuing, and the evidence that ends the loop. Identify the approved
     iteration slots and their Tasks.
2. Enter the necessary Pass-Preparation. Use one ordinary `PLAN.md` for the
   implementation, verification and delivery Tasks of all included Passes.
   Track progress in the harness's task list when it has one, otherwise in `TODO.md`.
   Preserve historical documents as evidence.
3. Present the exact Plan, Goal revision, and pursuit rules that affect
   authority. Use the authenticated approval and start operation where
   supported. At the user's request, attach a compatible already approved Plan
   and pursue only its authorized scope. Obtain revised approval for a
   material change to the objective, pursuit rules, Design, Change Scope, or
   authorization.
4. Advance eligible work through the existing authorized workflow. A completed
   model turn can make an agent available. A Task awaiting its report remains
   unresolved. Record the missing evidence and the condition for recovery.
   Require acceptance of the Tasks and evidence for the Plan’s required review,
   verification, integration, and cleanup before recording completion.
   Continue independent authorized Tasks while other Tasks wait on blockers.
5. Honor authenticated Pause, Resume, and Abandon actions. Persist the reason
   for waiting and preserve recoverable state. Pause stops new dispatch and
   closes admission to new mutations at the safe boundary. Resume rechecks
   current authorization and recovers pending operations using their recorded
   identities. Reconcile uncertain outcomes before a retry. Abandon ends
   future pursuit and leaves resource retirement to authorized cleanup.
6. Complete the Goal when accepted evidence satisfies the objective and
   required delivery is complete. Stop pursuit when the approved bound is
   exhausted. When a decision or missing prerequisite affects only part of
   the Plan, stop that work and its dependents. Report the stopping reason
   and any outstanding Tasks.

Use the harness's own goal, loop or continuation feature when it has one. Where
it has none, follow the same preparation and authorization rules with the Plan,
checklist, and user controls.
