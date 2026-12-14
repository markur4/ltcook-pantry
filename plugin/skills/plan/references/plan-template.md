# Plan: <Title>

<!--
Delete this block from the finished Plan.
(required) sections appear in every Plan. (conditional) sections appear only
when their condition applies. Omit a field that has nothing to record.
Under Integration & Delivery, write `Repository default` with a link where the
repository's contribution rules already decide the item.
Progress and evidence go in `TODO.md` after approval, not in this Plan.
-->

- **Design:** <Authoritative Design reference and revision>
- **Revision:** <Exact Plan revision presented for approval>
- **Status:** <Draft / Presented for approval>

## Overview

### Outcome & Change Scope (required)

- **Outcome:** <What the complete Plan should accomplish>
- **Expected file changes:** <Agreed tree with repository-qualified file paths, estimates, and totals>
- **Included:** <Which parts of the Design are implemented>
- **Excluded:** <Deferred functionality and protected behavior>
- **Repositories:** <Affected repositories and coordinated changes>
- **Boundaries:** <Affected components, protected files, external services, and data>

### Implementation (conditional: there is something to record)

- **Prerequisites:** <Required dependencies, tools, refactors, or unfinished work>
- **Compatibility:** <Compatibility layers and migrations that implement the Design's decisions>
- **Cleanup:** <Obsolete code and dependencies to remove>
- **Constraints:** <Time limits, environment limitations, and other restrictions>

### Settled Questions (conditional: the Design deferred questions or Planning raised some)

- <Question, its answer, and the source: evidence, user, or assumption>

### Verification & Validation (required)

- **Verification:** <Required checks and expected coverage>
- **Validation:** <Required real-world use cases or simulations>
- **Frequency:** <When verification should occur>
- **Limitations:** <Unavailable platforms, hardware, services, or tests>

### Integration & Delivery (required)

- **Git Strategy:** <Branch and worktree strategy; worktree path, by default `$AGENT_WORKTREES/<repo>/<branch>`>
- **Commits:** <Commit boundaries, conventions, and signing requirements>
- **Push:** <Remote, branch, and push strategy>
- **PR:** <Draft PR and review strategy>
- **Merge:** <Merge conditions and authorization>
- **Release:** <Versioning, changelog, migration, and deployment decisions>
- **User Availability:** <Required approvals, signing, and expected interaction>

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
- **Acceptance:** <Expected functionality and the checks that must pass>
- **Review & delivery:** <Required review, merge route, and cleanup for this Pass>

#### Tasks

List only the Tasks this Pass needs, in order. A Task belongs to one Phase:
Preparation, Implementation, Verification, Candidate Assembly, Review,
Delivery, or Cleanup. Keep this order where the Tasks exist:

- Candidate Assembly combines the implementation scopes and retires tracked
  planning artifacts before the final review.
- Final verification runs after the review and its fixes.
- Cleanup follows confirmed target integration and preserved records.

1. **P1-T1 — <Task title>**
   - Phase: <Phase>
   - Agent: <Agent>
   - Work: <What the Task does>
   - Dependencies: <Prerequisite Tasks>
   - Parallel with: <Tasks that can run at the same time>
   - Done when: <Expected result>

## Completion (required)

- <Required delivery and cleanup completed for every included Pass>
- <All included Passes and required Tasks complete before reporting Done>
