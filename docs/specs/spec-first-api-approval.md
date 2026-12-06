---
id: spec.spec-first-api-approval
title: Spec-First API Approval
type: spec
status: draft
owner: project-governance
created: 2026-11-30
updated: 2026-11-30
summary: Confirm an exact specification once and reuse its API approval through release verification.
---

# Spec-first API approval

A specification with a public API change should show the operator the practical caller impact
before recording approval. Later verification compares the implementation against that exact
decision. A matching implementation continues without another human confirmation.

## Public API Impact

Contract digest: `sha256:5bd3ebd90fd901289de181c6c8304d35216b83da45d1b32a00f7a510c1063842`

A trusted host can approve a specification with the existing native API adapter. The operator
sees the API description and sample first, then the full exact specification. The host can verify
the same approval as part of a routine pre-commit, pull request or release check.

```sh
node "$selected_host_assets/api-signoff.mjs" approve-spec --workspace "$workspace" --request "$approve_request" --receipt "$receipt"
node "$selected_host_assets/api-signoff.mjs" verify-spec --workspace "$workspace" --request "$verify_request"
```

The example uses existing package selection and confirmation on macOS. Verification and the
shared parser require no local UI. The digest above is the canonical request-field projection
for the two new modes in this specification.

## Specification and decision

The standard spec template uses one Public API Impact section. Use `None.` when there is no
API change. Otherwise include a normalized contract digest, caller-facing description and a
nonempty fenced caller example. State the relevant platforms and expected parity when applicable.
The ordinary documentation check enforces the section's structure on changed specs. An inventory
check does not require rewriting untouched historical specs. Human review judges the accuracy of
the example and the stated behavior.

A spec with a public API change uses the native confirmation once. Approve requests contain
`requestId`, `specification`, `subject` and `supersedes`. Verify requests contain `locator`,
`specification` and `subject`. The specification path is relative to the workspace under `docs/`.
The existing version-1 subject binds the expected normalized contract, covered platform cells,
covered section digests and a SHA-256 of the full spec bytes. The spec's contract digest
must match the subject's normalized contract digest. The adopter derives and checks the semantic
contract with its existing trusted extractor and release policy.

The adapter records `local-spec-confirmation` in the existing approval envelope. A legacy local
API page review cannot satisfy the spec-mode gate even if it covered identical file bytes.
The receipt records approval of the exact revision. Changing spec frontmatter or other bytes
afterward changes that revision. An API change that differs from the approved spec must first
update the spec and receive an exact decision for its new revision. Separate PR confirmation is
outside this workflow. Checks and release use read-only verification.

To withdraw a spec-mode decision, use the existing `revoke` command with the locator and
expected revision. No reviewed-file input is required. The selected runtime must recognize
`local-spec-confirmation` to read or revoke a spec-mode receipt. Older versions still read
independent legacy lineages. Move affected gates to the selected runtime before recording a
spec-mode decision for a shared lineage.

## Verification and failure handling

```governance-spec
{
  "version": 1,
  "criteria": [
    { "id": "R1", "claim": "Changed specifications explicitly describe public API impact or declare none.", "verification": "mechanical" },
    { "id": "R2", "claim": "The native page shows the API impact and example before an exact specification decision is recorded.", "verification": "mechanical" },
    { "id": "R3", "claim": "Read-only verification refuses a different or revoked specification revision without a prompt.", "verification": "mechanical" }
  ]
}
```

A changed draft may omit the contract fingerprint while it explains the intended caller impact and shows a concrete example. An invalid supplied fingerprint fails the document check. Before a spec can leave draft with a changed API or enter approval, the expected contract must be bound. Finalize the spec bytes, including its status, before recording the decision. Track subsequent implementation progress in the plan. The single recorded spec decision covers the described API across affected batches and releases. Verification checks its scope and current validity.

A missing, ambiguous or incomplete section refuses the approval. A change while the native page
is open refuses before recording. A missing or stale receipt blocks the downstream project gate.
The no-impact path uses the ordinary specification review and has no API receipt to reuse.
The parser is available from `@organta/project-governance/specification-api/v1` for clients
and browsers. It accepts the UTF-8 spec text and returns the normalized API section and contract
digest. The host adapter separately computes the review digest from the unmodified spec bytes.
Hosted consumers require separately authenticated current decisions and revocation.
