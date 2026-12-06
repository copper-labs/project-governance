---
id: plan.release-verification-connector
title: Deliver the release verification connector
type: exec-plan
status: draft
owner: project-governance
created: 2026-12-05
updated: 2026-12-05
summary: Verify the Governance entry from an installed archive and qualify it against two independently owned project integrations.
---

# Deliver the release verification connector

[Product brief](../../prds/release-verification-connector.md) · [API and acceptance criteria](../../specs/release-verification-connector.md)

**Decision pending.** These are proposed implementation batches. Obtain the operator's approval of the final specification once, showing its command example and exact public interface. The checks below verify that decision. This design task authorizes no implementation or deployment.

## B1. Deliver one usable Governance entry

Governance owns dispatch, protocol validation and installed guidance. Infrastructure owns connector provisioning, protected candidate lookup and the credentialed client. Use the protected binding and isolated worker described in the spec.

| Work | Check at the batch boundary |
| --- | --- |
| Add `verify`, `verify status` and `doctor --capability verify`. Classify status, diagnostic and help as reads. The mutating run requires existing task and contributor authority. Hand off to the trusted connector and preserve its result. | Focused CLI and original client tests. Cover absent registration, unsupported version, bad pin, candidate-supplied path or endpoint, denied grant, dirty/untracked candidate inputs and changed selection. Assert zero dispatches for diagnostic paths. |
| Wire one shipped guide into the managed instructions, README, skill catalog, CLI help and related release/CI skills. Include enrollment, recoverable failures, a changed-file example and central readback. Release notes identify the guide and service-owner setup. | Extend the existing [greenfield installer proof](../../../components/engine/scripts/verify-greenfield.mjs). From an exact archive and clean home without an Infrastructure checkout, exercise the same discovery route in each supported host. All shipped links resolve. |
| Connect one existing supported recipe using Infrastructure's original claim, isolated capture, submit and status operations. Simulate current-selection lookup in the controlled provider. | Exercise the installed entry with lookup missing, multiple matches and a superseded explicit ID. An unavailable lookup permits inspection by ID only. Verify zero claims until a current selection is resolved. Test concurrent claims, stopped capture, pending/rehearsal, rejection, changed plan, wrong receipt and lost upload reply. Inspect original executions and sends to detect duplicates. Pass with an exact readback, fail with a deliberately altered one. |

<!-- governance:item B1.I -->
- [ ] Implement the entry, package guidance and focused regression coverage.
<!-- governance:evidence B1.I -->[]<!-- /governance:evidence -->
- [ ] **Functional verification.** Run the new focused cases, then the archive greenfield exercise. Save original receipts with the exact archive and connector digests.
<!-- governance:item B1.C -->
- [ ] Close only after the controlled verification proves R1–R4 to the extent possible offline. Keep live claims open.
<!-- governance:evidence B1.C -->[]<!-- /governance:evidence -->

The draft declaration tracks the implementation and closeout. When activating the plan, bind the functional verification checkbox to the real focused pack/stage that runs these new cases. A documentation-pack pass cannot complete it.

## B2. Prove first use with the service owners

**First, the existing project.** Infrastructure must supply its real contributor-readable current-selection lookup before the first qualified run. On the existing grant, use the approved recipe and named contributor. Validate the separate build account with a credential-access canary. Observe the current plan and a matching receipt through the deployed service, with a second authorized observer. Record its actual environment. A rehearsal receipt proves integration at that tier and leaves qualified acceptance open. A candidate-explicit status rehearsal is useful until protected discovery is available.

**Then, the second project.** Its owner supplies one fixed Rust test and input/target rules. Infrastructure supplies its project grant, protected candidate lookup, isolated capture and server-side validation of the original Rust report. The first project’s recipe cannot validate a Rust report. These deliverables stay in their owning projects. Governance consumes their evidence references.

Use a fresh checkout, the pinned released or qualification archive, provisioned connector and approved service environment. Give one fresh agent only **“Put this change through verification.”** Retain the exact source, plan, check, original capture and accepted receipt. Have the other supported host read the result without rerunning the check. Keep workstation-specific qualification separate from host-UI parity.

<!-- governance:item B2.I -->
- [ ] Assemble the clean-install exercise after the external owners supply their qualified prerequisites.
<!-- governance:evidence B2.I -->[]<!-- /governance:evidence -->
- [ ] **Live verification.** Confirm the acceptance test on the second project. Include a previously accepted row, working access and an unenrolled control. Rehearsal, pending or missing selection cannot close R5.
<!-- governance:item B2.C -->
- [ ] Record qualification by environment and platform against R1–R5. Identify remaining dependencies before release or rollout.
<!-- governance:evidence B2.C -->[]<!-- /governance:evidence -->

## Delivery and recovery

Update progress at a batch boundary, a material blocker or handoff. Keep the check receipts with their owners and reference them once. Reuse them unless the candidate, contract, recipe, service policy, connector or tested environment changed. If a connector breaks, disable it or deliberately restore its prior qualified pin through trusted provisioning. Observe outstanding submissions before resuming. Existing release gates still apply.

## Machine declaration

```governance-plan
{
  "version": 1,
  "specifications": [{"path":"docs/specs/release-verification-connector.md","digest":"sha256:f5f3a220d8940b83d23f00195bf28ef132a10a8aa471edc90e16d1d1ef605f7e","criteria":["R1","R2","R3","R4","R5"]}],
  "batches": [
    {"id":"B1","depends_on":[],"items":[
      {"id":"B1.I","kind":"implementation","criteria":[{"path":"docs/specs/release-verification-connector.md","id":"R1"},{"path":"docs/specs/release-verification-connector.md","id":"R2"},{"path":"docs/specs/release-verification-connector.md","id":"R3"},{"path":"docs/specs/release-verification-connector.md","id":"R4"}]},
      {"id":"B1.C","kind":"closeout","requires":["B1.I"]}]},
    {"id":"B2","depends_on":["B1"],"items":[
      {"id":"B2.I","kind":"implementation","criteria":[{"path":"docs/specs/release-verification-connector.md","id":"R2"},{"path":"docs/specs/release-verification-connector.md","id":"R3"},{"path":"docs/specs/release-verification-connector.md","id":"R4"},{"path":"docs/specs/release-verification-connector.md","id":"R5"}]},
      {"id":"B2.C","kind":"closeout","requires":["B2.I"]}]}
  ]
}
```
