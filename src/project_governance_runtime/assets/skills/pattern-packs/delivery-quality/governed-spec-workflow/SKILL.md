---
name: governed-spec-workflow
description: Use when drafting or updating a technical spec from approved intent. Produces durable, traceable, implementation-oriented specifications without mixing in execution logs.
---

# Governed Spec Workflow

## Trigger

Use this skill when creating or updating a technical spec for architecture, API, workflow, integration, data model, validation, or platform behavior.

## Required Reads

- `AGENTS.md`
- `CHARTER.md`
- `docs/index.md`
- target docs governance, lifecycle and traceability rules
- approved discovery, PRD, decision, issue, or user intent
- related architecture, specs, and decisions

## Workflow

For a new specification or an explicitly authorized conversion, start with
`.governance/runtime/skills/resources/specification-template.md`. Save it as a `.md` file under
`docs`. Keep its stable criterion IDs
and typed declaration separate from readable rationale. Plans bind the whole specification digest
and own implementation progress, check mappings and evidence. Untouched older specifications do
not require conversion.

1. State the problem, goals, non-goals, constraints, and audience.
2. Define the contract: ownership, data shapes, APIs, lifecycle, states, failure modes, observability, instrumentation applicability, and validation.
3. Complete **Public API Impact**. Mark `None.` on its own when callers see no API change.
   Otherwise describe what changes for callers, give a concrete fenced caller example, and declare
   the exact before-and-after transitions in a closed `governance-api-changes` JSON fence
   (preferring `project-governance api-review diff --base-ref <ref> --format spec` to avoid
   hand-typed signature drift). Render the formatted Before/After table in chat with
   `project-governance api-review spec --spec <path> --format markdown`. Only the operator-facing
   session (never a delegated subagent) may set `status: approved`, introduce a new `status: current`
   specification with public API changes, or edit `governance-api-changes` on an `approved`/`current`
   spec, and only after explicit operator confirmation in chat. Once approved, implementation,
   commits, pushes, PRs, and releases proceed autonomously; transition the spec from `approved` to
   `current` upon merge/closeout to prevent replay.
4. Include implementation boundaries without turning the spec into a task log.
5. Add acceptance criteria, test strategy, and required evidence, including target observability
   proof or an explicit no-new-signal rationale.
6. Link related artifacts and update traceability when durable docs change.
7. Run the technical-authoring harness or quality gates for substantial prose.

## Validation

Run the documentation, link, frontmatter, and traceability checks the target configures.

## Evidence

Report created/updated spec path, source intent, major decisions, open questions, validation commands, and next artifact needed.
