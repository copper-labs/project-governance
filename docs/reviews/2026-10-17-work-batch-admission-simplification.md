---
id: review.work-batch-admission-simplification
title: Work Batch Admission Simplification Pass
type: review
status: current
owner: project-governance
created: 2026-10-17
updated: 2026-10-17
summary: Records the final simplification pass after Fable review closure, retaining one admission gate and existing state and execution owners.
---

# Work batch admission simplification pass

This separate author pass follows the Fable 5.1 high-effort
[review closure](2026-10-17-work-batch-admission-reconciliation.md). It examines the complete
[specification](../specs/engine-work-batch-admission.md) and
[implementation plan](../exec-plans/active/2026-10-17-work-batch-admission.md) against the charter's
smallest-useful-change principle. No runtime behavior was implemented or exercised.

## Decisions

| Potential complexity | Final simpler approach and preserved function |
| --- | --- |
| Another plan format or mutable batch state | Keep plan v1, current task references and criterion mappings. Derive readiness from existing progress. No per-file or per-edit completion protocol. |
| A new scheduler to enforce cadence | Add one deterministic admission function before existing executors. The executors keep dispatch, cancellation and cleanup. |
| Four admission actions or another proof cache | Keep `start`, `existing`, `refuse`. Existing proof qualification decides whether an original is useful; native build tools keep artifact caching. |
| New Git action authority or authenticated-hook protocol | Let hook-stage checks apply batch readiness directly from their verified session binding. No Git action type, origin token or special direct-hook exemption. |
| A verification item for every Git hook in every batch | Hook-stage checks require readiness but no item mapping and complete no missing item. Mandatory selection and nonzero refusal remain intact. |
| A new locking system | Workflow/provider owners reuse current reservation. Checks need only one local key-to-run index before inline and detached execution, with existing exclusive-create/recovery primitives. |
| Retry policy based on an agent's explanation | Use executor facts. No evidence means no automatic retry; confirmed transient failures have one durable unchanged retry. Unknown outcomes remain recovery work. |
| New discovery or model decision machinery | Use existing explore mode for inspection and current task facts for concise entry/resume guidance. No classifier call or transcript replay to decide readiness. |
| Two host integration projects or a new distribution layer | Pick one existing/native binding owner at B0 and coordinate with shared-runtime work. No dependency on shared storage, floating versions, plugins or MCP. |
| More reviews and proof after each small edit | Five coherent implementation batches, with integrated executor review and final candidate review. Reuse valid evidence and rerun only failed or invalidated proof. |

These reductions were incorporated during reconciliation and confirmed in this final pass. No further
subsystem or behavior change is needed. The three final rules remain explicit: required mode refuses
unbound terminal hooks, refusal exits nonzero before verification launches, and intended deferred
commits/session setup count as adoption costs.

## Complexity that earns its cost

Keep native host qualification first. A hook suggestion alone cannot prevent another execution route
or protect policy/state from modification. B0 either proves the real boundary or stops that host's
rollout; no custom sandbox or command parser is added to rescue an unsupported host.

Keep exact binding, duplicate prevention and recovery. Removing them would allow sibling-worktree
confusion, repeated builds/provider calls, or replay after an unknown outcome. Keep the next
configuration-schema discriminator because an older runtime can otherwise ignore the required policy.
These are correctness requirements for the proposed hard gate, not extra approval stages.

Keep the five batches: native feasibility and mappings; bound check admission; workflow/review and
recovery; inherited guidance and native integration; installed and developer qualification. Each ends
at a complete integration boundary. Combining feasibility with implementation risks building a gate
the host cannot enforce; splitting the others by helper/file would recreate the original problem.

The remaining decisions belong to those checkpoints: exact supported host profiles, registered check
mappings and the schema owner's next value. Required-mode terminal-session friction must be measured
before adoption. Operator acceptance, implementation, native proof and accepted-outcome cost evidence
remain outstanding. This simplification pass does not turn a reviewed design into an enforced runtime.
