---
name: plan
description: Turn an agreed design or request into an implementation plan with scope, tasks, checks and delivery. Use when asked for a plan before multi-step work.
---

# Plan method

Use Plan to decide how to implement the Design autonomously. A complete Plan
anticipates foreseeable issues and is clear enough to execute. It does not try
to predict _all_ possible issues or prescribe every Action.

A **Pass** is a unit of changes that can be integrated on its own. A **Task** is
one assigned piece of work inside a Pass. A Plan contains one or more Passes.

## Size the Plan to the change

The [Plan template](references/plan-template.md) marks each section as required
or conditional, so a small change produces a short Plan.

- Omit a conditional section when its condition does not apply.
- Write `Repository default` with a link where the repository's contribution
  rules already decide a delivery item. Describe the item yourself only where
  the Plan deviates from those rules or they leave a choice open.
- Use one Pass unless parts of the change can be integrated independently.
- Combine work that shares an owner and an expected result into one Task.

## Start from the Design

Reuse an agreed Design and its scope when they still match the request. If no
Design document is present, create the minimum necessary Design first.

Settle the questions that the Design deferred to Planning together with the
gaps you find below.

## Investigate the repository

1. _Analyze_ the current state:
    - Check the repository's Git state. The current checkout might be `main` or an existing branch related to the Session; verify instead of assuming.
    - Check for uncommitted changes, relevant branches, and remote divergence. Preserve unrelated user work.
    - Double-check that the discussion, Design, and actual code are in sync. Pull relevant information into context.
    - If the checkout is outdated, record the required synchronization. Synchronize through an authorized preparation or execution step under the active native permissions.
    - Inspect relevant source code, existing tests, documentation, dependencies, and project policies.
2. _Identify_ the gaps, meaning every unresolved decision that matters for the user's intent.
3. _Settle_ each gap by the first route that applies:
    - Look it up in the user's request, the code, documentation, earlier decisions and repository policy.
    - Test it with a check or an experiment.
    - Decide routine matters yourself and record them as inferred defaults.
    - Ask the user when a consequential choice or conflict remains that only the user can settle, including compatibility or migration trade-offs and any verification permission the applicable policy leaves unresolved.

## Cover the planning topics

Use these topics to find gaps. A planning topic does not always require a
separate Decision.

1. _User Intent_: Advice or implementation? What outcome does the user expect?
2. _Design_: Requirements, Specifications, Architecture, naming schemes, extra validation code, etc.
3. _Change Scope_: What repositories and components may be changed? What must remain unchanged?
4. _Implementation_: Required refactors, Tasks, dependencies, parallelization, worker delegation, implementation order, compatibility layers, migration, cleanup of old code, etc.
5. _Verification & Validation_: Formatting, type-checking, tests, integration tests, real-world use cases, and how to check acceptance criteria.
6. _Integration & Delivery_: Branches, worktrees, commits, PRs, pushing, merging, releasing, deployment, and rollback when necessary.

(1) and (2) are primarily addressed by the `design` skill; the rest is addressed here. Fill remaining gaps in (1) and (2) while planning.

## Change Scope

Use the [change scope checklist](../design/references/change-scope.md).
Reuse matching agreement from Design. If Plan started directly, resolve the
minimum Design and complete the scope checkpoint before drafting the full Plan.
Identify the affected repositories, dependencies across them, protected work
and external services or data outside Git. Set out any exclusions or deferred
work.

## Implementation and feasibility

### Prerequisites

1. Are additional dependencies or tools necessary?
2. Are prior refactors necessary?
3. Are compatibility layers required?
4. Are migrations necessary?
5. Can obsolete code, dependencies, or compatibility layers be removed?
6. Are credentials, services, or additional environments required?
7. Are there dependencies on other repositories or unfinished work?

### Tasks & Delegation

1. Which Tasks are necessary?
2. What are the dependencies between Tasks?
3. What is the implementation order?
4. Which Tasks can be executed in parallel?
5. Which Tasks have conflicting file ownership?
6. Which Tasks should be delegated to workers?
7. What responsibilities and boundaries should each worker have?
8. How will independently implemented Tasks be integrated?
9. What cleanup or documentation updates are necessary?

### Validate the Plan

**Veto:** Check for overengineering and unnecessary complexity before
presenting the Plan. Remove whatever the agreed outcome does not need.

Revisit Design assumptions where a material uncertainty affects the feasibility
of the Plan. Validate high-risk areas with short experiments and throwaway code
on your own initiative. Ask first only when an experiment is extensive and the
user does not expect it, for example a long benchmark or a large agent
evaluation.

## Verification and delivery

Identify the formatting, type, unit, integration, system and real-world checks
needed to demonstrate acceptance. Use existing checks and extend the relevant
existing suite when necessary. Decide when checks run, what must pass for each
Pass, and which hardware, services or participation affect coverage. Follow
the repository's verification policy and reuse decisions for the same scope.

Record the branch, checkout, commit boundaries, integration target, PR and
merge route, and who performs the work. Resolve foreseeable authentication or
signing prerequisites. Include migrations, rollback, cleanup and release or
deployment only where relevant.

## Draft and present the Plan

Use one [Plan template](references/plan-template.md) for the proposed independently
integrable Passes. Link the Design and include the agreed file tree near the
outcome and scope. Give each Pass its own heading and list its Tasks under it,
with IDs that name the Pass, such as `P1-T3`. Manage a Task within its existing
Pass and checkout.

If the proposed scope changes materially before presentation, update the tree
and resolve the changed scope. Explain minor estimate adjustments with the
Plan. Use line estimates only to communicate expected scope. Judge completed
work against the agreed outcomes and acceptance criteria.

A Plan that is presented for approval has no open questions. Ask them before you
present it. Do not ask the user to confirm an inferred default, because approving
the Plan covers it. When an answer depends on a result of the implementation,
plan a Task that obtains it and say what each outcome changes.

Present the complete revision for approval of the included Passes. Present a
fresh revision if the contents, scope or binding change before approval. The
approved revision stays unchanged, so track progress and evidence in the active
checklist (`TODO.md`). Use the accepted scope to advance eligible work.

Use the harness's own plan approval when it has one. Drafting a Plan grants no
permission to implement it.
