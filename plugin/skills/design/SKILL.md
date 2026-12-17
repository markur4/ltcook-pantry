---
name: design
description: Work out what to build, why, and whether it is feasible before planning or coding. Use for brainstorming, requirements, architecture and comparing alternatives.
---

# Design method

Use Design to decide what to implement, why, and whether it is feasible. Start
with the user's intended outcome and acceptance criteria. Explore ideas and
alternatives incrementally, and settle questions as they come up. Design also
serves requests for advice on their own. The [`glossary`](../glossary/SKILL.md)
skill defines Design, Plan, Pass, Task and the other work terms.

The numbered questions below are prompts for finding gaps. Answer the ones that
affect a decision in this Design and skip the rest. The [Design
template](references/design-template.md) marks each section as required or
conditional, so a small change produces a short Design.

## Design: User Intent

1. What parts are important for the user? Which outcomes have priority?
2. Does the user want advice, an architectural Design, a Plan, or implementation?
3. What functionality is in or out of scope?
4. What existing functionality must remain unchanged?
5. What constraints or preferences matter? Simplicity, maintainability, performance, platform support, time, etc.

## Requirements & Specifications

**Requirements**: Required machine behavior, capabilities, and constraints expressed in stakeholder vocabulary.

**Specifications**: Precise machine behavior and technical contracts that satisfy the Requirements without prescribing their implementation.

1. Which existing Requirements and Specifications must be preserved, changed, or removed?
   - Existing functionality, compatibility, guarantees.
2. How must conflicting, incomplete, or ambiguous Requirements be resolved?
   - Competing expectations, conflicting constraints, undefined behavior.
3. What functionality and behavior must be provided?
   - Capabilities, workflows, user interactions, state transitions.
4. What constraints and guarantees must be satisfied?
   - Performance, reliability, security, usability, maintainability.
5. What interfaces and contracts must be established?
   - APIs, inputs, outputs, data schemas, formats, invariants.
6. How must exceptional conditions be handled?
   - Edge cases, invalid inputs, failures, recovery, error reporting.
7. Under which conditions is the Design considered successfully realized?
   - Observable and measurable acceptance criteria.

Answer questions 4 and 6 in proportion to the project's stage. For a prototype, cover failures that have been observed or would lose user data, and record other risks as considered but not required.

Express each decision as a Requirement, a Specification, or both, wherever necessary. Avoid duplicating decisions merely to express them in different vocabulary.

## Architecture

1. Directory structure:
    - Which existing directories and modules are relevant?
    - Are structural changes necessary?
    - Are new modules or abstractions needed?
2. Naming schemes:
    - Which terms does the repository already define? Read its glossary or terminology section before naming anything.
    - What is the relevant terminology? APIs, module names, CLI commands, data objects, etc.
    - Are existing naming schemes consistent?
    - Are new naming schemes necessary?
    - Do naming schemes reflect the architecture and component responsibilities?
    - Which terms does this Design add or change?
3. Components:
    - Which components are involved?
    - What are their responsibilities and boundaries?
    - How do they interact?
4. Dependencies:
    - Which existing libraries and implementations can be reused?
    - Are additional dependencies necessary?
5. Alternatives:
    - What alternative Designs are available?
    - What are their advantages and disadvantages?
    - Which Design was chosen, and why?

Treat each new or changed term as a Design decision, because code, commands and
documents will repeat it. Use one term for one thing. Add the term to the
repository's glossary in the same change, and list that file in the expected file
changes. When the repository has no glossary, define the term in the Design.

## Design Validation

**Design Validation**: Investigation of proposed Design decisions to reduce uncertainty and avoid committing to unsuitable or infeasible Designs.

1. Mandatory: Can the Requirements be satisfied by a simpler Design?
   - Existing functionality, reusable components, unnecessary abstractions, unnecessary complexity, reduced scope.
2. Is the proposed Design compatible with existing Requirements and system constraints?
   - Existing behavior, architectural constraints, dependencies, external APIs, backward compatibility.
3. Which high-risk Design assumptions require experimental validation?
   - Proofs of concept, validation scripts, temporary code, agent evaluations, performance benchmarks, capability tests.

Investigate where uncertainty could materially affect a Design decision. Write
temporary code and run short experiments on your own initiative, and report
what they showed. Ask first only when an experiment is extensive and the user
does not expect it, for example a long benchmark or a large agent evaluation.
Resolve Design-critical uncertainties before proceeding to Planning.

## Settle questions while designing

Settle each question when it comes up, before writing the decisions that depend
on it. Take the first route that applies:

1. **Look it up.** Check the user's request, the code, documentation, earlier
   decisions and established conventions.
2. **Test it.** Run a check or an experiment.
3. **Decide it.** Make routine choices yourself and record them as inferred
   defaults.
4. **Ask the user.** Ask when different answers would materially change the
   Design and only the user can supply the missing preference, approval or
   evidence. Say what you checked, why the question is still open, which options
   exist, and which one you recommend. Inside a
   [Goal](../goal/SKILL.md#work-without-asking-for-approval), decide it yourself and
   report it, unless the goal skill lists it among the questions that need an answer.
5. **Defer it to Planning.** Defer a question only when no answer would change
   what the Design decides. It usually concerns how or when to build something.

Ask in the conversation instead of collecting questions in the document. Keep
working on the parts that do not depend on the answer.

A decision is either an inferred default or a question for the user, never both.
Do not ask the user to confirm an inferred default. Name it in your message, so
that the user can object.

While a question waits for the user, mark the decision it affects as `Waiting
for user`. The mark keeps the question visible if the Design continues in
another session. A completed Design has no such mark left.

## Develop the Design

Use the [Design template](references/design-template.md). Update the Design as
the discussion and evidence evolve. Record alternatives, material decisions and
their rationale.

- Keep one authoritative `DESIGN.md`. Use the location the repository prescribes for working documents. When there is none, choose one and say where it is. In a read-only mode, present the document in chat and report that it is unsaved.
    - It summarizes Requirements, Specifications where needed, Architecture, Design Decisions and their rationale.
    - Update it when meaningful information changes; avoid duplicating the same information in several places.
    - It records every decision that still matters after the merge, also one that comes up while planning or implementing. `PLAN.md` says how it is implemented. The [Plan method](../plan/SKILL.md#keep-the-design-and-the-plan-in-sync) says which decision belongs where.
- Always provide a concise _Design Summary_:
    - The Design Summary is a summary of what was discussed and decided, not an implementation mini-Plan.
    - The full Design can grow over multiple discussions and may later inform multiple Plans.
- Mark each decision as confirmed by the user or as an inferred default, so the user can see which decisions the agent made.

## Complete the Design

Set the Design to `Completed` when every question is settled or deferred to
Planning. Planning answers the deferred questions and deletes their section from
the Design. Completing a Design does not start its implementation.

A later decision updates the completed Design. Set the Design back to `Draft`
only while such a decision waits for the user.

When the Design prepares an implementation, agree on the [change
scope](references/change-scope.md) once the architecture is settled and before
completing the Design. Continue with the `plan` skill once the user agrees to
the Design. Inside a [Goal](../goal/SKILL.md#work-without-asking-for-approval), show the
Design and continue without waiting.
