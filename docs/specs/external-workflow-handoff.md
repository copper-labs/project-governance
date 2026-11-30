---
id: spec.external-workflow-handoff
title: External Workflow Handoff
type: spec
status: current
owner: project-governance
created: 2026-11-30
updated: 2026-11-30
summary: Defines exact authority, protected dispatch and recovery for one prepared external change.
---

# External workflow handoff

The versioned `@organta/project-governance/external-workflow/v1` entry is for a trusted host.
It takes one pre-existing, approved provider change and returns the exact operation's status
and original evidence reference. Ordinary command recipes retain the read/local effect boundary.
The entry neither loads project plugins nor runs shell commands or accepts credentials.

- `externalWorkflowRequest(intent)` validates the immutable intent and computes its binding digest.
  The intent identifies one operation, project, worktree, task revision, policy revision, approval
  reference and expiry. It also includes the capability ID, implementation digest, artifact digest,
  provider target normalized by the configured gateway, and a reference and digest for the prepared operation. The prepared record binds
  provider-specific prerequisites such as the execution role, expected current target state, exact
  provider operation, and immutable child artifacts. A digest calculation grants no authority.
- `applyExternalWorkflow(intent, host)` resolves the current exact approval, validates the named
  capability and requests a durable target reservation. The host resolves the grant from the
  existing trusted task/profile approval owner and returns a validated typed grant with an explicit
  operation list. The caller cannot submit its own grant. Only a new reservation of the exact binding
  can dispatch. The host checks approval again after reservation.
  The gateway must enforce current authority, fixed target and original artifact at dispatch and
  consume the one-use claim before provider mutation. A second call for an existing binding observes
  it. A changed binding, approval or invalid claim never provides permission to dispatch.
- `observeExternalWorkflow(binding, gateway)` checks operation identity and binding digest and
  never dispatches. The gateway checks the observer's project and scope using its authenticated
  host context, independently of whether the original mutation approval is still current. Pending
  and unknown observations retain custody. The gateway verifies the original provider evidence or
  reservation settlement record. The package checks the returned binding and receipt reference and
  digest shape. Malformed results, adapter refusals and lost responses can surface as unknown. Use
  the authoritative journal to resolve whether the operation was admitted.

The gateway is trusted deployment code, installed and authenticated independently of candidate
code. It owns the shared durable journal, atomic target reservation, one-use claim, transport
deadlines, scoped provider identity, original receipts and reconciliation. It must commit
the applicable terminal evidence and state before allowing a new operation on the target. The
host retains the returned binding and result as references in its existing task evidence. This entry does not introduce a second action store,
publish provider artifacts, or certify the adopter's code, service state or deployment role.

A qualifying adapter must verify the prepared operation and its inputs against the approved exact
binding, including current provider identity and target state.

## Recover an interrupted reservation

A lost reserve acknowledgement, caller exit, or revoked approval can leave a claim reserved
without dispatch. A retry observes the original binding and cannot obtain another dispatch claim.
The gateway must support observing and retiring an expired, provably undispatched claim:

1. Read the authoritative record for the exact binding. Use the gateway's clock and confirm the
   claim is still reserved and unconsumed. Expiry alone cannot settle a consumed claim.
2. Retain an original settlement record identifying the binding, journal version and expiry.
   Conditionally transition that same version from reserved to settled. The transition must
   fence any paused writer that held the old claim. If it loses the race, reread or return unknown.
3. After the transition succeeds, return `cancelled` with `outstandingEffects: false` and the
   reference and SHA-256 digest of that original gateway record. The record proves no dispatch.
   The retired claim stays retired. A new operation needs its own approval.

Once the claim is consumed, observe the exact provider operation and retain its original evidence.
Expiry, revocation, local process exit or a missing observation cannot establish the outcome.
Observe and reconcile the same operation before creating a follow-up approval. The entry does
not request provider-side cancellation or automatically replay a mutation.

The core protocol is proved with synthetic protected-gateway responses and exact-package tests.
A specific adapter requires review and separate scoped live qualification before enablement. Existing
trusted runtime and local test behavior remain available on adopters that do not call this API.
