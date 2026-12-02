---
id: review.work-batch-admission-reconciliation
title: Work Batch Admission Design Reconciliation
type: review
status: current
owner: project-governance
created: 2026-10-17
updated: 2026-10-17
summary: Records Fable 5.1 high-effort design review and source-grounded reconciliation of work-batch admission.
---

# Work batch admission design reconciliation

This records the design-review state before operator implementation approval. The linked plan now
owns current authorization and B0 feasibility status; the historical review conclusions below remain
unchanged.

Owners: [specification](../specs/engine-work-batch-admission.md) and
[implementation plan](../exec-plans/active/2026-10-17-work-batch-admission.md).
The operator authorized these documents, independent review, reconciliation and a final
simplification pass. Runtime implementation, native qualification, migration and publication have
not started. The plan's active status identifies a live planning document, not execution approval.

## Review method

Claude Fable 5.1 (`claude-fable-5-1`) reviewed the frozen documents at **high effort**, with fallback
disabled, read-only plan permissions and artifact output. Native session metadata confirmed the
observed model. Effort and fallback settings are recorded by the consultation wrapper. Raw requests,
responses, source snapshots, session identities and wrapper audits remain outside this reusable
checkout. The reviewer inspected source contracts without running builds or runtime tests.

The first wrapper audit noticed five index/catalog changes made by the parent author while the
review ran; these were discovery links, not reviewer edits. The reviewed specification and plan
stayed frozen. Later audit outcomes and final document hashes are recorded with the external evidence.

## Findings and reconciliation

| Finding | Decision and resulting contract |
| --- | --- |
| F1 — Alternate harness check route (high) | Guard `submitCheck` and free-argv checks as well as engine dispatch. Refuse before saving execution or consuming the request slot. Guard public workflow/provider entries, not only CLI wrappers. |
| F2 — Workflow mapping absent from plan v1 (medium) | Keep v1. The item association proves readiness only; the immutable catalog recipe and existing action authority own operations. Workflow success cannot complete native-check proof. Review transport success cannot establish candidate acceptance. |
| F3 — Hook-origin exemption cannot be authenticated (medium) | Reject a blanket stage exemption because compiler checks could bypass readiness through a hook stage. Apply identical readiness to native and manual hook-stage calls. Resolve inherited exact session/task/plan/batch identity, without requiring a hook-stage plan item or inventing proof completion. Keep Git mutation authority separate. |
| F4 — Older runtimes ignore a new profile field (medium) | Use the existing configuration-schema lock discriminator with capable-runtime-first, backed migration and generation rebind. Compiled old launchers refuse the next schema; legacy Python executables need qualified host exclusion because their lock reader does not give that guarantee. |
| F5 — Retry reason could be caller prose (medium) | Require executor-recorded retryable failure and confirmed non-launch/termination/cleanup. Reject suggested unknown-outcome, unknown-cleanup or credential statuses as automatic retry authority. Consume one unchanged retry durably in the original failure lineage. An adapter without qualified failure evidence has no automatic retry cases. |
| F6 — Check reservation does not yet exist (low) | Add one local admission-key-to-run index before both inline and detached check execution, using existing exclusive-create primitives and recovery ownership. Workflows/providers reuse their current reservation. No new lock service. |
| F7 — Shared-runtime host integration overlap (low) | Select one integration owner at B0. Reuse shared-runtime bindings if delivered; otherwise add only required project-local integration through the existing installer. The other plan reuses it. |

The first focused recheck closed F1, F2, F4, F6 and F7, and accepted the F5 correction with a concrete
recording prerequisite. It identified a remaining F3 gap: source has no Git action class, and ordinary
hooks carry no verification item. Mapping Git to a check would blur mutation authority; requiring a
stage-specific item would block a ready batch from committing.

The final correction removes the proposed enclosing-Git batch action. Each hook-stage check gates its
own selected verification by batch readiness. Native and manual calls share that rule. The native
adapter must preserve and verify child binding, refuse removal/mismatch in controlled routes and
never infer a human caller from an absent environment variable. B0 proves that boundary or leaves the
host unqualified. No hook-origin token, process-name heuristic or special direct-hook denial is needed.

Source-fit checks used the current [plan/progress owner](../../components/engine/src/plan-progress.ts),
[harness submission](../../components/harness/src/ops/execution.ts),
[hook entry](../../components/engine/src/git-hooks.ts),
[session binding](../../components/engine/src/decision-task-binding.ts),
[compiled lock](../../components/engine/src/runtime-lock.ts),
[legacy lock](../../components/engine/src/legacy-runtime-lock.ts) and
[workflow reservation](../../components/engine/src/workflow-store.ts).
These are source observations, not runtime reproductions.

## Closure and remaining proof

The final focused check returned **READY**. It closed the required-mode terminal scope and nonzero
hook-refusal rules after the previous check accepted the simpler hook rule and other corrections.
Across the initial review and focused checks, F1–F7 are reconciled. All four consultations exited 0
without timeout. The three focused-check audits report no workspace changes.

The final reviewer inspected the correction diff without independently re-hashing the frozen files.
The parent verified every frozen document against its manifest and each correction diff against the
preceding/revised snapshots. Those checks passed, including the exact final correction. The initial
and final reviewed byte identities are:

| Review input | Specification SHA256 | Plan SHA256 |
| --- | --- | --- |
| Initial | `85bc99b655381f6c0e1d84b91574fc40509ffd12544fe6388f9b7803a0bfaa4e` | `938ad9cc2b786d7af77d2097ca57b3654ba0bb2b4011e0b0fe3001e7499974e1` |
| Final correction | `c58d92ffea2088d141ed7118b55fe450a2ed91010d6f73b73afb094eff0f8265` | `ae74e8ffd44ecac65877c9c2bf70ce4ae8eac327f1821a2f555f19c61c1a0ba4` |

Post-review edits only link this record and mark documentation progress inside existing commentary
regions. The final simplification pass adds no behavior change. Final artifact identities and
structural/link checks are retained with the external review evidence.


The [final simplification pass](2026-10-17-work-batch-admission-simplification.md) follows reconciliation.
The design still needs operator acceptance and B0 host feasibility. Runtime regressions, installed
archive proof, fresh-clone/two-developer qualification and matched accepted-outcome comparisons are
future implementation work. No reduced-cost, host-enforcement, release-readiness or adoption claim
follows from this document review.
