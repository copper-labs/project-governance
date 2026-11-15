---
id: exec-plan.desktop-governance-interface
title: Desktop governance component delivery
type: exec-plan
status: active
owner: project-governance
created: 2026-11-15
updated: 2026-11-15
summary: Deliver one desktop component boundary over canonical governance handlers in focused batches.
---

# Desktop governance component delivery

Implement the [component contract](../../specs/desktop-governance-interface.md) without replacing
existing installed host owners. Product UI, pilot choices and machine evidence belong to the
consuming application. This plan records generic runtime implementation only.

## Batches

1. Task/store/transport foundation: explicit enrollment, desktop session identity, canonical task
   operations, bounded stdio, original package identity and durable dispatch receipts.
2. Context/check/commit integration: canonical candidates, one task/context owner, supported central
   package invocation and qualified existing project hooks. No repository-local runtime requirement.
3. Consumer cutover proof: version/capability mismatch, actual installed pair, native session hook
   ownership and interruption/recovery. Keep existing hosts unchanged outside deliberate enrollment.

## Checkpoints

At batch 1, run root and harness typechecks, harness tests, focused desktop and existing host binding/
request/check tests, compiled build and impacted source governance. Preserve prior failed attempts.
At batch 2, run the changed operation owners and relevant check/commit/hook tests. Full executor and
installed-package proof belongs to the completed boundary before consumer adoption. Do not publish,
activate another project or claim a complete desktop loop from source tests.

## Progress

- [x] Task/store/transport foundation implemented.
- [x] Batch 1 final focused proof; normal source hooks gate its local commit.
- [ ] Context/check/commit implementation and proof.
- [ ] Consumer/installed cutover proof.

Current: the task/store/transport foundation is implemented. Root and harness typechecks, the
compiled build, all 82 harness tests and 11 focused desktop/Cowork binding/request/check tests
passed. Recovery tests cover completed-result replay, changed-request rejection and partial
intent files remaining unknown. The first source pre-commit check had comment advisories; file
context was added, while the source comment adapter's planned/native-coverage warning remains
an explicit coverage limit. Normal source hooks gate the local commit of this snapshot.

Initial root typecheck failed because this clean worktree lacked the Cowork module dependencies;
installing its pinned lock resolved that prerequisite. Existing root/Cowork dependency audits report
inherited advisories; no dependency version was changed or automatically upgraded. Installed/archive
proof and consumer adoption remain open. No host installation or release is certified here.
Next: add context and governed local execution through this boundary, then qualify hook ownership,
exact installed package pairing and consumer cutover. Preserve existing host paths until that proof.
