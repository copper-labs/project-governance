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
- [x] Context/check source integration and compiled public-export proof.
- [x] Central generation retention, local commits and native Git-hook source/installed fixture proof.
- [ ] Native model startup-hook ownership and consuming application cutover.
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

## Context/check checkpoint

The component now reuses canonical local context and captured-candidate check handlers. Root
TypeScript checking and 11 focused tests pass, including the compiled public desktop export with
an actual native checker. Proof covers required project guidance, unstaged valid/fault/corrected
inputs, an empty staged index, stale candidate rejection, check output delivery, cross-task run
rejection and confirmed native cancellation. Worker exit is checked before fixture cleanup.

Initial attempts exposed a test profile with no selected route and a checker that emitted no
structured result. Those fixtures were corrected to use an explicit default route and the captured
packet/checker protocol. A TypeScript result-shape mismatch was corrected with runtime handle
validation. Failed fixture evidence was preserved; the passing journey uses the normal owners.

Next: qualify generation retention for central execution, implement local commit without the old
project-local runtime requirement, and coordinate native hooks. The consuming app remains disabled
for incomplete G1-core; no installed app/provider or isolation claim follows from this checkpoint.

## Central runtime / local commit checkpoint

The central component now reuses the existing generation registry for parent and detached reader
ownership and the existing selected-file commit owner for local commits. Trusted setup installs
external, validated Git hooks without a project-local runtime. Unknown authored hooks are refused
without modification. Changed hook bytes block commits. Full application cutover is still open.

The packaged fixture passed native hook rejection and corrected commit, preservation of unrelated
staging, no project-local runtime/lock, authored-hook refusal, tamper refusal, active-generation
refusal, verified stdio startup, durable response replay and reader drain. A separate consuming
client passed the same check/commit path inside its real macOS write envelope with project-code
attempts to overwrite app state denied. Private fixture paths and raw receipts remain with the caller.

The first enclosed run exposed macOS refusing setuid ps. A narrow read-only native process observer
was added without an envelope escape; its fingerprint is compatible with the existing observer.
The next run exposed detached hooks dropping the explicit state root; propagating XDG_STATE_HOME
fixed that write failure. Preserve both failed fixture histories. The repaired candidate passes the
installed and enclosed paths. Thirty-one affected supervision/check/hook tests pass, including
native observer coverage; existing generation selection remains effective for other hosts.

Next: finish frozen source checks and connect the candidate to the desktop host. Native engine
configuration precedence, one startup/context owner, signed application packaging and the actual
adopter cutover remain explicit phase-owned proof. A synthetic installed loop is not the complete
product and does not certify external-service credential isolation.

## Source freeze proof

The complete engine suite finished successfully: 1,810 tests discovered, 1,781 passed, 29 skipped,
zero failures. The native observer and captured-source compiler tests also pass. Captured valid,
compiler-fault, corrected and hash-drift cases exercise the native validation owner. No skipped case
is represented as passing installed/consumer proof. Normal source hooks gate the local commit.

The initial source selector had no owner for the new C file. A narrow target-owned native compile
pack now validates captured bytes with warnings treated as errors; the existing runner still owns
selection and evidence. The source remains TypeScript-owned with one read-only native observer.
The consuming client's 14 foundation tests and repaired enclosed fixture pass separately. App host,
native engine integration and operator pilot cutover remain incomplete.

## Trusted application setup batch

The consuming host needs to initialize its central generation and enroll a new project without
private module imports. Add two narrow trusted public calls around the existing generation registry
and hook installer; do not expose registry administration through model operations. Existing local
runtime owners remain untouched and require deliberate cutover. At this batch checkpoint, run
root typecheck, affected desktop/hook tests, archive and clean installed consumer proof. Keep full
application/native-session qualification with the consuming host. This extends the local candidate;
it does not publish a release or upgrade an adopter.

## Mixed captured dependency candidate correction

A selected dependency pack previously rejected ordinary source and freshness-evidence paths in an
explicit captured candidate as unsupported dependency formats. Normalize explicit selection to
changed-mode evaluation at the built-in dependency pack boundary, preserving the original captured
subject, records, comparison base and digest. Required-policy removal, malformed governed manifests
and missing exact freshness evidence still fail. Unsupported ecosystems remain outside the declared
pack coverage; the retained Python owner is unchanged.

The focused regression reproduced the source/evidence-path rejection before the fix. Seven affected
built-in/dependency tests passed afterward; the final mixed-candidate case also pins each blocking
status. Root typecheck and compiled build passed. A newly built bundled archive passed clean installed
desktop proof through its public export: rejected/accepted native commits preserve unrelated staging,
the verified stdio handshake succeeds, and graceful shutdown completes. The consuming application's
mixed-candidate reproduction still needs its separate archive-bound check before adopter qualification.

Opus 5.5 high reviewed this narrow correction and rechecked its material documentation finding.
No high/medium issue remains in the reviewed change. The final wording does not promise a standalone
compiled checker entry that does not exist. No release, publication or adopter cutover is claimed.

## Existing-generation upgrade batch — 2026-11-16

A consuming host exposed a real upgrade gap: setup correctly rejects replacing an existing central
generation, but no trusted public migration operation exists. Add the smallest explicit setup API,
reuse canonical maintenance/backed activation and make verified desktop hooks move to revisioned
directories. This is a generic component change, not an adopter-specific migration script.

- [x] Source: trusted upgrade export; exact prior/target binding; consistent registry backup; reader
  refusal; interruption/completed replay; same-registry verified managed-hook replacement.
- [x] Focused checkpoint: `node --test components/engine/test/desktop-upgrade.test.ts` (seven cases)
  and compiled build. Task/evidence stores are not relocated or opened by this upgrade operation.
- [x] Independent source review and material-fix reconciliation. Opus 5.5 high closed all five
  findings after backup/refusal, admission-race and held-readback corrections. No model fallback.
- [ ] Built archive, clean staged installation and public-export consumer proof for an existing
  generation, a real managed-hook handover and preserved task/evidence identity.
- [ ] Consuming host upgrade/readback against existing application state. Evidence and product
  identities remain with that consuming host. No publication, tag or other-adopter update is implied.

Keep old hooks fail-closed after activation until enrollment installs their verified successor.
The API does not clear a stale reader, reset registry identity or perform an implicit downgrade.
The consuming host owns its selection-pointer journal; it must not import private implementation
or write the generation registry. Consolidate package proof once this source batch is reviewed.
