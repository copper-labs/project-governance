---
id: review.shared-runtime-design-reconciliation
title: Shared Local Runtime Design Reconciliation
type: review
status: current
owner: project-governance
created: 2026-10-15
updated: 2026-10-15
summary: Records Opus 5.5 high-effort review, source-verified corrections and focused closure of the shared runtime design.
---

# Shared local runtime design reconciliation

Owners: [specification](../specs/engine-shared-local-runtime.md) and
[delivery plan](../exec-plans/active/2026-10-15-shared-local-runtime.md).
Authorization covers documentation, the requested independent review, reconciliation and a final
simplification pass. It does not cover implementation, installation, migration or publication.
MCP is deferred to a later release and was excluded from review scope.

## Review evidence

Claude Opus 5.5 (`claude-opus-5-5`) reviewed both documents at **high effort**, with fallback disabled,
read-only plan permissions and artifact output. The initial review and two focused rechecks each
finished with exit 0 and no timeout. Raw requests, responses, source snapshots and wrapper audits
remain outside this reusable checkout.

The first audit observed a change to the release-process document while the review ran. That was
the parent author adding the proposed gate link, not a Claude change. Its reviewed spec and plan
remained frozen. Both subsequent audits report no workspace changes. The parent independently
verified that the pre-existing unrelated startup source/specification changes were preserved.

| Captured review input | Specification SHA256 | Plan SHA256 |
| --- | --- | --- |
| Initial | `defe786698029470a18ce4d87c8c1f5710f5919dbf123f51399ea66947722319` | `a31ae8321d44ed6f456d350da76e08549e476bf8cdad2bbf2af82ac18719c92d` |
| First focused recheck | `d9e347aa5c974df9281a59d6ab7d16768de918821726816155cf428e66aa91d1` | `3e36191e21913248d7be91820f3cf284a1fc9d2b8977c93799fbf5d37cc4bc24` |
| Final focused recheck | `1698c67fd7de4ac63ac5b03d31da8d0eec0f2178d63c1e734b643a6c1f5c9b29` | `82c278b2e2dd838f56583333ca382d7d9dac34b107a2d5990f6aabfa0b87a7fc` |

## Original findings and decisions

| Finding | Reconciliation |
| --- | --- |
| SLR-01 — Registry scope | Corrected the draft's source claim. Generation/maintenance ownership is per worktree; only the harness task database is shared through the common directory. Differing sibling branch pins remain valid. |
| SLR-02 — Two activation authorities | Reuse durable registry reader obligations, including resumable work. Harness records resolution evidence. Activation retains one transactional drained-reader guard, with explicit abandoned-owner reconciliation. |
| SLR-03 — Claude readiness | Existing startup support is Codex-only. Added a distinct Claude parent/child, resume and trust conformance batch before enablement; packaging cannot substitute for it. |
| SLR-04 — Selector migration blocks its own commit | Require the capable runtime first under the existing exact lock, then a backed selector migration with normal maintenance-scoped hooks. Add old-client pull/bootstrap recovery. |
| SLR-05 — Competing update paths | In patch mode disable legacy commit-based compatible adoption, reuse its admission predicate with a same-minor restriction, and make minor-line changes reviewed selector edits. |
| SLR-06 — Shared payload bound to project lock/URL | Split immutable payload provenance from the worktree selector/exact resolution. Invocation, diagnosis and recovery verify the chain; candidate integrity proof and final published URL readback remain distinct. |
| SLR-07 — Global enrollment map | Removed that implied new subsystem. Keep the existing ignored worktree entry as enrollment/dispatch owner; machine bootstrap only installs/enrolls/repairs. |
| SLR-08 — Node lifetime and deduplication | Key pure-JavaScript payloads by Node compatibility, not every patch binary. Retain managed executables referenced by work. Corrected the review's blanket failure claim: breakage depends on removal, not every Node upgrade. |
| SLR-09 — Mandatory plugin distribution | Use existing native bindings first. A plugin package needs concrete onboarding/distribution benefit; no two release streams or plugin manager by default. |
| SLR-10 — CI resolution transfer | Export exact schema-2 lock bytes and selector/source/resolver provenance through existing evidence artifacts. Replay verifies policy and originals without rewriting the tracked selector. |
| SLR-11 — D11 amendment | Explicitly require the owning installation decision and startup contract to change before deliberate selector cutover. |
| SLR-12 — Path relocation | Require backed re-enrollment preserving the verified locator. Do not promise transparent movement of path-bound installation records. |
| SLR-13 — Layout and identity capture | Preserve existing layout/no-hardlink protection and require non-null archive identity from the shared store. |
| SLR-14 — Context consumption proof | Use a synthetic guidance nonce plus required action absent from the user request, and verify the native result. Limit the claim to that observed task. |
| SLR-15 — Oversized host batch | Split current Codex enrollment from the missing Claude conformance work. |
| SLR-16 — Credential route | Use the developer's GitHub CLI login or scoped token through the existing environment contract; no new auth service. |

Source checks used the current [runtime operation](../../components/engine/src/runtime-operation-command.ts),
[generation registry](../../components/engine/src/runtime-generations.ts),
[payload inspection](../../components/engine/src/runtime-inspection.ts),
[invocation](../../components/engine/src/runtime-invocation.ts),
[Git hook installation](../../components/engine/src/git-hook-installation.ts) and
[harness location](../../components/harness/src/store/location.ts) owners. The current dirty startup
files were read only. These are source-fit observations, not runtime reproductions.

## Focused rechecks and closure

The first focused recheck closed SLR-01 through SLR-16 and found two additional material seams:

- **NEW-1:** a shared task store permits sibling-worktree binding. The spec now guards engine-managed
  executable admission by the original worktree locator, before binding/dispatch. A deliberate fork
  receives its own destination obligation and resolution; history reads and same-locator moves remain valid.
- **NEW-2:** Claude work depended on a reader primitive scheduled later. Moved that primitive into B1.
  Claude conformance and patch selection depend independently on B2. Final qualification consumes
  Claude's proved or withheld disposition. Reduced support needs an explicit operator-approved scope
  amendment; missing proof is never marked passed.

The final focused recheck closed both and found **no remaining material contradictions**. It also
closed the caller-inventory and managed/external Node clarifications. Optional wording was incorporated:
capture the locator in the admitting obligation/workspace, keep generic harness binding mode-neutral,
and amend the plan explicitly when support is deliberately reduced. These clarify the accepted guard
and completion semantics; they add no subsystem or new proof claim. Documentation validation also
corrected frontmatter to the existing draft/active vocabulary and added the owning plan-index route.
The active plan status identifies a live planning document, not implementation authorization.

The [final simplification pass](2026-10-15-shared-runtime-simplification.md) follows this closure.
Bootstrap mechanism/access feasibility, runtime implementation, actual host conformance, cold-clone
acceptance and published URL readback remain future proof. No release or adoption readiness is claimed.
