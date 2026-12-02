---
id: spec.engine-repair-evidence
title: Repair decisions and verification
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Defines what constitutes a failed check, how a successor is selected, how repairs are verified, and how those outcomes bind to the candidate.
---

# From a failed check to a verified repair

A plan declares what success means. A runner reports what happened. The harness decides who acts next. These are three different jobs. This proposal uses the existing [verification evidence rules](engine-4-verification-feedback.md) and extends the existing, narrower [model-routing design](engine-decision-use-cases.md#dl08--assignment-and-model-routing).

## How the harness knows

Before work starts, the plan or project policy selects the checks for this task and stage. Each check has an identity, a version and an observable pass condition. The runner binds its receipt to the exact candidate inputs, check definition, toolchain/environment, scope and run ID. It preserves native status, relevant diagnostics, coverage and any missing inputs. The check adapter interprets native results. A model can explain a diagnostic. Its explanation cannot set the result.

| What actually happened | Recorded outcome | Next action |
| --- | --- | --- |
| The compiler ran against the candidate and rejected a type. A test runner executed the named test and its assertion failed. An architecture checker found a forbidden dependency under an active rule. | Failed check, with diagnostic and subject. A failure on the original baseline may predate this attempt. | Give the worker the failing assertion and relevant evidence. Compare with the baseline when attribution matters. |
| Build tool could not start, the device disconnected, a job timed out, the test was skipped, or zero applicable tests ran. | Blocked, inconclusive or missing coverage, with the reason. Distinguish a declared product performance deadline from an infrastructure timeout. | Recover the environment or repeat the check within its allowance. Keep all contradictory outcomes on flaky checks. |
| A reviewer or operator saw a defect with no executable test. The worker stopped or reported being stuck. | Attributed finding or stopped attempt. A model claiming success likewise has no verification effect. | Capture reproduction steps, obtain independent observation, or add a regression test. Unconfirmed claims stay open. |
| The build passed but the device journey remains red or unrun. | Partial result. Each check run keeps its own outcome. | Continue the task against the missing or failed criterion. |

## How the harness chooses the next attempt

These are proposed defaults for the local-first workflow. The project can bind a different retry or spend budget to a task class. Keep one budget across the whole task, including handoffs. Record each routing decision on the existing dispatch record with the policy revision, reason, remaining allowance, eligible routes and selected route.

1. **Recover the runner first.** For an unavailable runner, missing entitlement or flaky device, try the declared recovery. Switching language models cannot supply a disconnected device. If the evidence is insufficient to choose, stop with the specific missing input.
2. **Retry a worker for an actionable defect.** As an initial policy, allow one same-worker repair when it has the needed tools, a new diagnostic or a materially different proposed fix, and enough remaining budget. Use a stable failure signature made from check definition/revision, native assertion or diagnostic ID and affected target. If those keys are absent, treat identity as unknown and apply the overall attempt limit. The same failure signature on a changed candidate with no progress consumes the allowance. Before a worker overwrites a candidate cited by a failed run, retain its immutable manifest and bytes under the capture rules. A same-worker retry starts a new attempt. Keep both receipts. A worker can also report a missing capability immediately.
3. **Escalate at an attempt boundary.** Escalate when the worker lacks a required capability, exhausts its allowance, or the operator explicitly requests a handoff. Seal the current candidate first. A successor inherits the identified partial work, current task/check revisions, compact failure evidence, previous actions and unresolved questions. Start a new execution turn.
4. **Select an eligible route.** Filter the operator's configured worker routes by permitted data destination, access/billing mode, tools, environment, model availability and remaining task budget. Among routes qualified for this task class, use the configured priority, preferring the least costly adequate route and a stable tie-break. A stronger local worker, an authorized subscription agent or an explicitly enabled API model may qualify. With no measured capability history, use the configured fallback order. With no eligible route or allowance left, stop and surface the reason. Learning may later inform reviews of the route table. A lesson cannot enable a provider or authorize spending.

For example, a local worker with one retry can fix a missing import itself. If the same restored-session assertion still fails after that retry, the harness can hand the partial fix to the next eligible debugging route. Choosing a frontier route is a recorded dispatch decision. It supplies no evidence that the repair worked.

## What verifies the repair

1. **Reproduce.** Keep the failing candidate and failure receipt. If the issue began as an observation, try the regression check on that candidate. A changed specification or test starts a new comparison. Where possible run the revised check on both candidates.
2. **Repair.** The same worker or a successor proposes a new candidate. The receipt names the code and inputs it actually inherited. A different model is optional. The repairer cannot declare its own work verified.
3. **Run the checks.** The trusted runner repeats the failure-producing check on the new candidate under comparable inputs. It also runs every applicable check in the stage's declared verification set, including architecture, device, UI or independent review where required. If a regression test is new, confirm it fails on the old candidate for the intended reason and passes on the new one. Changes that remove coverage or relax an assertion require explicit disposition by the check owner.
4. **Decide.** Governance verifies the receipts match the candidate, plan, check versions, environment requirements and required coverage. All required checks must have valid passes, and any required human decision must have its own receipt. A single unrelated green check, a skipped check, stale evidence or contradictory unresolved results leave verification open. Record “verified for this stage.” Acceptance, merge and release follow their own gates.
5. **Learn.** A comparable failure/pass pair can support a candidate explanation. If the original failure is unreproducible, still record that the new candidate passed its specified checks. Mark the repair comparison unconfirmed. A later independent task tests whether another model benefits from the lesson.

## What goes in the graph

The [graph record specification](engine-learning-graph-model.md#what-goes-in-the-graph) owns the typed relationships produced by these decisions.

## What lives inside a node

See the [node contents and worked check records](engine-learning-graph-model.md#what-lives-inside-a-node). The [product requirements](../prds/worker-routing-and-repair.md) describe the operator outcomes.
