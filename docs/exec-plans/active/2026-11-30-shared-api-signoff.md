---
id: plan.shared-api-signoff
title: Qualify Shared API Signoff
type: exec-plan
status: active
owner: project-governance
created: 2026-11-30
updated: 2026-11-30
summary: Qualify live decision readback without changing existing local approval.
---

# Qualify shared API signoff

[Shared API signoff design](../../specs/shared-api-signoff.md)

A local approval works in one Git common directory. A distributed release needs a fresh,
authenticated decision for the same API scope and needs withdrawals to take effect everywhere.
Reuse the normalized subject and host API. Keep the authority, interactive confirmation and
persistent decision state with the adopting integration.

- [x] Implement readback and its exact versioned subject binding in the host API.
- [x] Run the shared and existing local signoff suites and typecheck at the source checkpoint.
- [x] Verify the compiled host API path and local preview installation.
- [ ] Qualify the stable archive and obtain independent review before publication.
- [ ] Connect the readback to the reviewed protected authority for the adopting integration.
- [ ] Rehearse authenticated writes, competing replacements, revocation, outage, import, cutover
  and rollback across independent clones and a hosted verifier.

The first checkpoint runs both signoff test files and the root typecheck. The package checkpoint
checks the declaration, real packaged module import and existing native adapter proof. Offline
fixtures establish only binding, response validation and refusal. The hosted test must show that
only an authorized interactive confirmation can change protected state, that an in-flight retired
writer loses authority, and that all clients observe the same current decision. Keep the hosted
gate pending until these results exist.

The source checkpoint passed 25 focused cases and root typecheck. The exact local preview
installed successfully. Its 18 shared and native-adapter cases passed. Continue when an
adopter has reviewed and selected the protected confirmation and current-read transport.
