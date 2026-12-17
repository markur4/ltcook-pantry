# Plan: <Title>

<!--
Delete this block from the finished Plan.
(required) sections appear in every Plan. (conditional) sections appear only
when their condition applies. Omit a field that has nothing to record.
Under Integration & Delivery, write `Repository default` with a link where the
repository's contribution rules already decide the item.
After approval, keep the content in sync with the Design and raise the revision.
Progress and evidence go in `TODO.md`, not in this Plan.
-->

- **Design:** <Authoritative Design reference and revision>
- **Issue:** <With several Passes: the Plan's own issue, whose number stands in the title of every pull request. Otherwise the issue that the Pass closes, if there is one>
- **Revision:** <Exact revision of this text>
- **Status:** <Draft / Presented for approval / Approved>
- **Approved revision:** <After approval: the revision, and the commit or comment that keeps it. Inside a Goal: the user's request to pursue it>

## Overview

### Outcome & Change Scope (required)

- **Outcome:** <What the complete Plan should accomplish>
- **Expected file changes:** <Agreed tree with repository-qualified file paths, estimates, and totals>
- **Included:** <Which parts of the Design are implemented>
- **Excluded:** <Deferred functionality and protected behavior>
- **Repositories:** <Affected repositories and coordinated changes>
- **Boundaries:** <Affected components, protected files, external services, and data>
- **Documentation:** <README, guides, reference pages, changelog and glossary entries to update, each with its Pass. Always keep this field: write `None` and the reason when nothing changes>

### Implementation (conditional: there is something to record)

- **Prerequisites:** <Required dependencies, tools, refactors, or unfinished work>
- **Compatibility:** <Compatibility layers and migrations that implement the Design's decisions>
- **Cleanup:** <Obsolete code and dependencies to remove>
- **Constraints:** <Time limits, environment limitations, and other restrictions>

### Feature Comparison (conditional: the work ports, rewrites, replaces or removes existing code)

- **Old version:** <Repository, path and revision of the code that was read>
- **Route:** <Copied and adapted, or rewritten, with the reason for a rewrite>
- **Old tests:** <Which ones run against the new version, and which are left out and why>

| Feature of the old version | Kept, changed or lost | Reason, and the user's approval of a loss |
| --- | --- | --- |
| <One row for every feature, taken from the old code> | | |

### Settled Questions (draft only: move each answer to its place and delete this section before presenting the Plan)

- <Question, its answer, the source (evidence, user, or inferred default), and where the answer belongs: the Design or a field of this Plan>

### Verification & Validation (required)

- **Verification:** <Required checks and expected coverage>
- **Validation:** <Required real-world use cases or simulations>
- **Frequency:** <When verification should occur>
- **Limitations:** <Unavailable platforms, hardware, services, or tests>

### Integration & Delivery (required)

- **Git Strategy:** <Branch and worktree strategy; worktree path, by default `$AGENT_WORKTREES/<repo>/<branch>`>
- **Commits:** <Commit boundaries, conventions, and signing requirements>
- **Push:** <Remote, branch, and push strategy>
- **PR:** <Title, draft PR and review strategy>
- **Merge:** <Merge conditions and authorization>
- **Release:** <Versioning, changelog, migration, and deployment decisions>
- **User Availability:** <Required approvals, signing, and expected interaction>

## Completion (required)

- <Required delivery and cleanup completed for every included Pass>
- <All included Passes and required Tasks complete before reporting Done>

## Planned Agents (conditional: more than one agent takes part)

- **Main:** <Responsibilities>
- **Explorer:** <Responsibilities>
- **Worker A:** <Responsibilities and ownership>
- **Worker B:** <Responsibilities and ownership>
- **Reviewer:** <Intermediate and final review responsibilities, where required>

## Passes (required)

List the Passes in dependency order and repeat this block for each one.

### Pass 1: <Title>

- **Goal:** <What this Pass delivers>
- **Repository & target:** <Repository, checkout, and integration target>
- **Depends on:** <Earlier Passes or external prerequisites>
- **Acceptance:** <Expected functionality, the documentation that describes it, and the checks that must pass>
- **Review & delivery:** <Required review, merge route, and cleanup for this Pass>

#### P1 Tasks

List only the Tasks this Pass needs, in order. Keep this order where the Tasks
exist:

- Candidate assembly combines the implementation scopes. Before the final review,
  it puts the final Design and Plan in their lasting place, and the evidence from
  `TODO.md` in the pull request. Then it removes the tracked working copies of the
  three files. Later Tasks record their evidence in the pull request.
- Final verification runs after the review and its fixes.
- Cleanup follows confirmed target integration and preserved records.

1. **P1-T1 — <Task title>**
   - Agent: <Agent>
   - Work: <What the Task does>
   - Adds: <New classes, functions and commands that code outside the Task uses, each with its file>
   - Uses: <Existing classes, functions and commands it builds on, linked to their file>
   - Dependencies: <Prerequisite Tasks>
   - Parallel with: <Tasks that can run at the same time>
   - Done when: <Expected result>

   <!-- (conditional: several Tasks build on the pattern, or its API is new to the repository) -->

   <details>
   <summary>Core pattern: [name]</summary>

   Checked with `<command>` at `<revision>`: <result>

   ```text
   <Code example>
   ```

   </details>
