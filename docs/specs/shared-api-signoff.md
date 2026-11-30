---
id: spec.shared-api-signoff
title: Shared API Signoff
type: spec
status: draft
owner: project-governance
created: 2026-11-30
updated: 2026-11-30
summary: Verify the current exact API decision from a protected authority across independent clones.
---

# Shared API signoff

The [local signoff](api-signoff.md) approves an exact semantic API subject and keeps it in the
Git-common ledger. Its native confirmation is a local trust boundary. A copied receipt, local
username, agent claim or developer login alone cannot establish human confirmation for another
machine. A shared project requires one current authority for each project and contract lineage.

## Public API Impact

Contract digest: `sha256:50466cca1a67443545597e1c22b189b7130a7a2d770769dff09c14285c9b8223`

A trusted release verifier can look up a current decision for an exact API subject from either
a local developer machine or a hosted runner. Ordinary verification opens no confirmation
window. The result remains pending if the authenticated authority cannot return a current match.

```ts
import { verifySharedApiSignoff } from "@organta/project-governance/host/v1";

const decision = await verifySharedApiSignoff(projectId, approvedApiSubject, protectedReader);
if (decision.status !== "approved") holdRelease();
```

The digest above binds the generic entry, public methods and query field projection.

## Read the decision

The trusted host selects the project mapping and authenticates the configured decision authority.
The trusted project plan supplies the expected API subject. The adopting project extracts the
candidate's semantic API and checks it against that subject before it credits signoff.

Use `verifySharedApiSignoff(projectId, expectedSubject, authority)` from
`@organta/project-governance/host/v1`. The authority implements
`readCurrent({version: 1, readId, projectId, contractId})`. It authenticates the reader's scope
and returns a fresh, consistently read view of the current protected pointer. Both the request
and response carry the fresh read ID. Return these fields and one of the following:

- `state: "missing"` only when an authoritative read found no decision.
- `state: "approved" | "revoked"`, `decisionId`, `revision` and `subjectDigest` from the
  immutable event currently referenced by the pointer. Use an integer revision greater than zero.
  The revision must advance on every current decision transition.

Normalize and hash the full approval subject with `apiSignoffSubjectDigest(subject)`. It includes
the covered product, language and platform cells, section digests and the exact review digest.
Reads transmit project and contract identifiers and a fresh read ID. They do not need review text,
raw API names, checkout paths, or local receipt details. Authenticated service failures must reject
or throw. Hosts own the transport timeout, identity, endpoint and authorization. A challenge echo
rejects replayed responses. It cannot prove freshness if a configured authority serves stale data
with a new echo. The adapter must validate the current pointer and immutable event together and
avoid cached results. Malformed, mismatched, unavailable, missing or revoked decisions stay pending.
A shared read never falls back to a local ledger.

Read immediately before qualification and again at publication admission. Record the decision ID,
revision, subject digest and check time with the exact artifact. A successful check is point-in-time
evidence. The publishing integration owns reconciliation if approval is revoked during an external
write. A mobile, hosted or unattended read opens no confirmation surface.

## Confirm and change the decision

The protected host owns write authority. It must present the complete frozen review in a trusted
human confirmation surface. It binds the authenticated approver, action, project, lineage, exact
subject and review bytes, expected predecessor, current writer generation, one-use request and
expiry. Both approval and withdrawal require current authority. Recheck role and writer generation
at commit time. An agent or ordinary build may prepare or read a request within its granted scope.

The writer persists an immutable event before a conditional advance of the current pointer.
Unreferenced events cannot grant approval. Concurrent replacements from the same predecessor
cannot both advance it. Exact retries recover their original outcome and never restore a revoked
approval. Current reads follow the committed pointer and verify the referenced event. If a writer
generation is separate from the pointer, enforce it through a transaction or a protected write
role with a proven drain and fence. A separate preflight read of the generation cannot fence a
paused writer.

Prefer an existing protected interactive confirmation service when it can show the complete
review and enforce the same subject, approver and one-use operation. Account authentication and
interactive decision capture are separate checks. The service may use its existing trusted
browser identity. A user-verifying credential assertion is another option when the service can
bind the challenge to the exact review and operation. [WebAuthn assertion verification](https://www.w3.org/TR/2026/REC-webauthn-3-20260825/#sctn-verifying-assertion)
Storage with conditional object writes can support one current pointer if protected writer
permissions, race fencing and fresh reads are independently demonstrated. [Amazon S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)

## Move authority and prove it

Before cutover, use a migrated copy for comparison and keep it in preview. Pause local writers,
reconcile decisions and revocations against original history, and accept each active subject with
the agreed authenticated migration policy. Preserve original attribution and record the migration
separately. Switch readers and writers together, then prove a retired writer cannot advance state.
Rollback preserves newer decisions and withdrawals and excludes the superseded writer.

The runtime readback is transport-independent. The adopter owns service identity, authentication,
confirmation, persistence, and deployment. Qualify two independent clones and an authorized
hosted verifier against the live protected service before any release gate relies on it.


## Acceptance criteria

```governance-spec
{
  "version": 1,
  "criteria": [
    { "id": "R1", "claim": "An exact current decision can be verified through a protected reader.", "verification": "mechanical" },
    { "id": "R2", "claim": "Missing, withdrawn, mismatched and unavailable decisions hold the gate.", "verification": "mechanical" }
  ]
}
```
