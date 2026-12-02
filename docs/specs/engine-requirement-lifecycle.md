---
id: spec.engine-requirement-lifecycle
title: From approved intent to release evidence
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Defines artifact ownership and revision handoffs from an initial request through a recorded release.
---

# From approved intent to release evidence

This draft specifies the handoffs for [D1–D4](../prds/requirements-to-release.md). The IDE presents the work. Each document or execution owner records its own decisions. The graph makes those decisions traceable.

| Handoff | What the receiving owner needs | What changes when it succeeds |
| --- | --- | --- |
| Source to requirement | Operator request or authorized source reference, intended behavior, acceptance example and unresolved choices | The product owner accepts a specific requirement revision. A meeting excerpt alone stays source material. |
| Requirement to specification | Approved intent and constraints, affected interfaces, failure cases and how a reviewer can recognize the behavior | The spec author records which requirements this revision refines. A reviewer can request changes before work relies on it. |
| Specification to plan | Exact spec revision, work boundaries, dependencies, stage checks and required human judgments | The plan owner declares the independently verifiable items. A batch can name only the relevant parts of a larger spec. |
| Plan to work | Bound plan item and revision, authorized workspace, inputs, limits, assigned worker and stage | The harness opens or resumes the task. Governance verifies admission and records candidate-specific results. |
| Verified work to release | Candidate identity, target, named required checks, approvals and current release policy | The release owner records readiness. Only an authorized deployment and its outcome establish what reached that target. |

## Revision changes and interrupted work

At admission bind the task to the applicable plan and spec revisions. At verification compare these bindings with the current declarations. If acceptance criteria change, preserve completed runs on their original inputs. Highlight the affected items and let the plan owner revise them. Reuse old evidence only where the existing verification contract explicitly establishes applicability.

Keep verification and deployment outcomes separate. After a lost deployment acknowledgement, the release owner reconciles the original operation with the target before any retry. The UI can show that delivery is unresolved while retaining the stage's valid verification evidence.

## Acceptance walkthrough

A product owner approves a restored-session permission requirement. The plan declares a compile and a restored-session test. A fresh-chat test alone leaves an uncovered obligation. When both required checks pass on one candidate, governance can mark the stage verified. If a new requirement then extends the behavior to offline sessions, the updated plan names that case and shows its missing evidence. A release record names the exact candidate actually deployed.

The existing [structured verification contract](engine-4-verification-feedback.md) owns plan-item evidence. [Batch admission](engine-work-batch-admission.md) owns readiness for execution. [Workflow and device verification](engine-workflow-and-device-contract.md) and [local CI and merge](engine-local-ci-and-merge-contract.md) own their respective execution boundaries. A future hosted document service may resolve product references through the [knowledge interface](engine-learning-graph-port.md).
