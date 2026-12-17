---
name: plan
description: Turn an agreed design or request into an implementation plan with scope, tasks, checks and delivery. Use when asked for a plan before multi-step work.
---

# Plan method

Use Plan to decide how to implement the Design autonomously. A complete Plan
anticipates foreseeable issues and is clear enough to execute. It does not try
to predict _all_ possible issues or prescribe every Action.

The [`glossary`](../glossary/SKILL.md) skill defines the work terms that this
method uses.

## Size the Plan to the change

The [Plan template](references/plan-template.md) marks each section as required
or conditional, so a small change produces a short Plan.

- Omit a conditional section when its condition does not apply.
- Write `Repository default` with a link where the repository's contribution
  rules already decide a delivery item. Describe the item yourself only where
  the Plan deviates from those rules or they leave a choice open.
- Start with one Pass. The [glossary](../glossary/SKILL.md#choose-the-size-of-a-pass) says
  when to split it, and how its issues and pull requests are named.
- Combine work that shares an owner and an expected result into one Task.

## Plan inside a Goal

When the user asked you to pursue a Goal, that request approves the Plan and its
later revisions. Show the Plan and the expected file changes, but do not wait for an
answer where this method or its checklists ask for approval or agreement. Only the
questions in the [goal skill](../goal/SKILL.md#work-without-asking-for-approval) still
need one. Set the status of the Plan to `Approved` and name the request as the approval.

## Start from the Design

Reuse an agreed Design and its scope when they still match the request. If no
Design document is present, create the minimum necessary Design first.

Settle the questions that the Design deferred to Planning together with the
gaps you find below.

## Keep the Design and the Plan in sync

`DESIGN.md` says what was decided and why. `PLAN.md` says how it is implemented.
A reader finds each decision in one of them and never has to compare the two.

- **In the Design:** every decision that still matters to someone who reads the
  code after the merge, whenever it was made. Examples are a data format, an
  interface, a name, a dependency or a security rule.
- **In the Plan:** everything that stops mattering once the work is delivered.
  Examples are the order of work, branches, one-time moves and who does what.

Planning and implementation can both bring up a new decision or show that an
earlier one was wrong. Whatever the reason, update the Design first, then the
parts of the Plan that depend on it, and only then continue the affected work.
Raise the Plan's revision whenever its content changes. The final text of the two
documents then describes what was actually built and how.

A change of the authorization needs the user's approval again. So does a material
change to the Design or the change scope, except inside a [Goal](#plan-inside-a-goal).
Report every other change in your next message and continue.
Keep the revision that the user approved retrievable, for example in a commit or
a posted comment, and name that place in the Plan.

Both documents outlive the work. Before their working copies leave the branch,
put the Design's decisions where the repository keeps its decisions, for example
in `docs/Design.md`, and the final Plan in the pull request. When the repository
has no such place, the final Design goes into the pull request too. If the branch
has no pull request yet, open the one that the Plan describes. Whoever assembles
the candidate checks that both texts are there.

## Investigate the repository

1. _Analyze_ the current state:
    - Check the repository's Git state. The current checkout might be `main` or an existing branch related to the Session; verify instead of assuming.
    - Check for uncommitted changes, relevant branches, and remote divergence. Preserve unrelated user work.
    - Double-check that the discussion, Design, and actual code are in sync. Pull relevant information into context.
    - If the checkout is outdated, record the required synchronization. Synchronize through an authorized preparation or execution step under the active native permissions.
    - Inspect relevant source code, existing tests, documentation, dependencies, and project policies.
    - Search the open issues for work on the same files. Include small ones whose solution is clear as Tasks, and name the others.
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

(1) and (2) are primarily addressed by the `design` skill; the rest is addressed here. Fill remaining gaps in (1) and (2) while planning, and record the answers in the Design.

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

### Ported and replaced features

When you port, rewrite or replace code, every feature that the new version lacks counts
as removed. The user often assumes that a port keeps everything, so say plainly what happens.

1. Read the old code and its tests, also when they live in another repository.
2. Say whether the Plan copies and adapts the old code or rewrites it. Copy by default.
   A rewrite needs a reason that the user approves.
3. List every feature of the old version under Feature Comparison in the template:
   kept, changed or lost, each with its reason. Take the list from the code, because
   descriptions are often incomplete.
4. Ask the user about each loss before you present the Plan. A list of what the new
   version can do does not show what it lacks.
5. Plan to run the old tests against the new version, and name each test that is left
   out.

A feature that the work removes without a replacement belongs in the same table. When it
lost a comparison, that is a reason to advise its removal. The user decides.

### Tasks & Delegation

1. Which Tasks are necessary?
2. What are the dependencies between Tasks?
3. What is the implementation order?
4. Which Tasks can be executed in parallel?
5. Which Tasks have conflicting file ownership?
6. Which Tasks should be delegated to workers?
7. What responsibilities and boundaries should each worker have?
8. How will independently implemented Tasks be integrated?
9. What cleanup is necessary?
10. Which documentation does the change make wrong or incomplete? Check the README, guides, reference pages, changelog and glossary. Plan each update in the Pass that causes it.

### Names

Name the code that each Task adds and uses, so that a reader can follow the names
from the Plan into the code.

- **Adds:** the new classes, functions and commands that code outside the Task
  will use, each with its file.
- **Uses:** the existing ones that the Task builds on, linked to their file. Give
  the name and no line number, because line numbers go stale.

Take the names from the Design's naming schemes and the repository's glossary. A
name that needs a new term is a Design decision. The names under Adds are binding.
Whoever implements the Task chooses the names that only the Task itself uses.

### Core patterns

Show a core pattern as a code example when several Tasks build on it, or when it
uses an API that is new to the repository. Leave out examples of routine code,
because they make the Plan long and go stale.

Put the example in a `<details>` block in the Task that introduces the pattern,
and let later Tasks refer to it. Run or type-check it against the real code before
you present the Plan. State the command, the revision and the result above the
example. Do not present an example that you could not check; name the pattern in
the Task's Work field instead.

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
integrable Passes. Link the Design, and move the agreed file tree from the Design
to the Plan, near the outcome and scope. Give each Pass its own heading and list
its Tasks under it, with IDs that name the Pass, such as `P1-T3`. Manage a Task
within its existing Pass and checkout.

If the proposed scope changes materially before presentation, update the tree
and resolve the changed scope. Explain minor estimate adjustments with the
Plan. Use line estimates only to communicate expected scope. Judge completed
work against the agreed outcomes and acceptance criteria.

A Plan that is presented for approval has no open questions. Ask them before you
present it. Do not ask the user to confirm an inferred default, because approving
the Plan covers it. Mark it as an inferred default where it stands, so that the
user can object. When an answer depends on a result of the implementation, plan a
Task that obtains it and say what each outcome changes.

Settled Questions is a working section of the draft. Before you present the Plan,
move each answer to the Design or to the Plan field that it affects, by the rule
[above](#keep-the-design-and-the-plan-in-sync). Then delete the section, and delete
Questions Deferred to Planning from the Design. The user then approves exactly the
text that stays.

Present the complete revision for approval of the included Passes. Present a
fresh revision if the contents, scope or binding change before approval. After
approval, keep the Plan in sync with the Design, and track progress and evidence
in the active checklist (`TODO.md`). Use the accepted scope to advance eligible
work.

Use the harness's own plan approval when it has one. Drafting a Plan grants no
permission to implement it. Inside a [Goal](#plan-inside-a-goal), the request to pursue
the Goal has granted it.
