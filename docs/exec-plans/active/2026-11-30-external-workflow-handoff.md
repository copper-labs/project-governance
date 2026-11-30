---
id: plan.external-workflow-handoff
title: Qualify a typed external workflow handoff
type: exec-plan
status: active
owner: project-governance
created: 2026-11-30
updated: 2026-11-30
summary: Bind one approved external change to protected dispatch and exact provider readback while retaining local workflow behavior.
---

# Qualify a typed external workflow handoff

[Capability specification](../../specs/external-workflow-handoff.md)

The existing command runner correctly refuses external effects. A trusted integration needs one
versioned call that can hand off an already prepared, approved operation to its protected owner.
Reuse the capability grant and observation, then keep the actual provider and journal in their
owning integration. Do not introduce general external command execution.

## Implementation and verification batch

- [x] Reproduce exact released behavior with a synthetic local/external recipe pair and grant checks.
- [x] Add the package entry, digest-bound approval, reservation and receipt checks.
- [x] Verify the new behavior, existing workflow/device regressions, and exact installation import.
- [ ] Complete independent review of the frozen source, installed archive and scoped gateway proof.
- [ ] Obtain publication authorization and publish with the normal stable process.
- [ ] Read back release identity and checksums. Enable an adopter only after its own scoped proof.

The checkpoint carries one focused test batch for exact scope, revoked grants, duplicate dispatch,
lost response and malformed receipts. The package verification checks the public entry and type
declarations. A protected integration fixture must prove durable intent and provider observation
after restart before release qualification. A live deployment and its acceptance are separate,
operator-authorized adoption evidence.

The focused source and installed handoff checks pass, including exact scope, revoked approval,
adapter replacement, and one dispatch after replay. A separate process reads the original fixture
receipt after interruption. The adapter integration fixture verifies the prepared asset and original
provider operation token. This evidence uses simulated provider responses and does not grant live
deployment authority. The remaining release gates are integration review, complete release proof,
and publication authorization.

Independent review identified an interruption gap in the written contract. Specify recovery through
an adapter's conditional retirement of an expired, unconsumed claim. Existing-binding retries keep
the observation-only rule. A consumed claim requires original provider evidence. Verify the archived
entry accepts the journal settlement and the protected adapter fences the previous writer.
