---
id: review.shared-runtime-simplification
title: Shared Local Runtime Simplification Pass
type: review
status: current
owner: project-governance
created: 2026-10-15
updated: 2026-10-15
summary: Checks the reconciled design for unnecessary owners, distribution mechanisms, state and proof duplication.
---

# Shared local runtime simplification pass

This separate author pass followed the final Opus 5.5 high-effort
[recheck closure](2026-10-15-shared-runtime-design-reconciliation.md). It examined the
[specification](../specs/engine-shared-local-runtime.md), especially R1/R4/R6, and
[plan](../exec-plans/active/2026-10-15-shared-local-runtime.md), especially B1/B2/B3.
It applies the charter's smallest-useful-change principle, not another approval layer.

| Question | Final decision and function preserved |
| --- | --- |
| Does every invocation need a new global resolver? | No. Keep the existing worktree entry and its registry. A machine bootstrap supplies setup/repair; shared files deliver reuse without an enrollment database. |
| Must the first delivery build two plugins? | No. Qualify existing native bindings first. Package a thin plugin only when measured setup/distribution benefit justifies it. Both hosts still have explicit readiness proof. |
| Does active-work protection need a new coordinator? | No. Generalize existing durable registry readers. The harness records evidence; it does not become a second activation authority. |
| Must every Node patch create another payload? | No. Retain executable lifetimes separately and record actual execution identity. Shared JavaScript bytes use a compatibility key. |
| Does CI need another lock service? | No. Export the existing exact descriptor plus policy/provenance in check evidence. The tracked selector remains the only editable version policy. |
| Can one model label prove host readiness? | No. Keep deterministic checks and a small native synthetic task with a nonce/action. Avoid a new model evaluation service or claims beyond observed consumption. |
| Can unavailable Claude proof stop unrelated work? | No. Patch selection reuses the foundation independently. Claude stays disabled until qualified; reduced release scope requires operator review. |
| Is automatic cleanup necessary now? | No. Retain installations and referenced prerequisites. Defer collection until actual storage pressure justifies its ownership/lifetime complexity. |
| Is MCP necessary for setup or rollout? | No. Explicitly deferred to a later release with no stubs, endpoint dependency or hosted control plane. |

These reductions were incorporated during reconciliation and confirmed in this final pass. No further
architecture was added. Final edits only clarified locator provenance, the engine's managed admission
boundary and explicit reduced-scope amendment. One core product, one worktree activation authority,
one repository selector and existing evidence owners remain sufficient.

Keep six coherent batches: prerequisite/interface feasibility, shared exact installations, developer
enrollment, Claude conformance, patch selection and integrated cold-clone qualification. Combining
the two host batches would hide a real unresolved host boundary. Repeating unchanged source or
installed proof at every small edit would add cost; the plan retains proof at the owning checkpoints.

The remaining B0 decisions are concrete feasibility work: choose the prerequisite mechanism and prove
ordinary-developer artifact access. If either needs a new service or wider authority, return that
specific tradeoff for review. This pass does not run those experiments or certify runtime behavior.
