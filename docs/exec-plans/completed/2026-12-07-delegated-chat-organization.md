---
id: plan.delegated-chat-organization
title: Deliver shared delegated job names
type: exec-plan
status: completed
owner: project-governance
created: 2026-12-07
updated: 2026-12-07
summary: Implement the smallest shared title and native presentation bindings, then qualify the archived package.
---

# Deliver shared delegated job names

## Outcome

Implement the [delegated chat specification](../../specs/delegated-chat-organization.md) on the current stable line. Keep one shared title, the existing workspace listing and the existing continuation identity.

## One delivery batch

<!-- governance:item B1.I -->
- [x] Implementation. Reproduce the generic title, verify the installed native protocol and CLI, and reconcile Gemini Neon High and Opus 5.5 High before changing code. Extend the existing submission, listing and native adapters. Update the packaged provider guide.
<!-- governance:evidence B1.I -->[{"kind":"caller-declaration","request":{"expected_digest":"sha256:ca501bacaf453c3337198593451822d8e56b7917f99ceed4054f5ae52c9cbe6b","id":"B1.I","completed":true}}]<!-- /governance:evidence -->
<!-- governance:item B1.V -->
- [x] Verification. Test fresh and legacy input, exact follow-up, fallback, unsupported hosts, collisions and nonblocking protocol replies. Exercise real installed clients without private data. Qualify the source and exact release archive.
<!-- governance:evidence B1.V -->[{"kind":"native-check","run_id":"eb8a1ab8-4d7a-4435-99cb-97854d1f2b23","result_digest":"sha256:6748c3994f793a8c913b78b234a718f41ca031781ea6b0b66e071ba5e64a97bf","subject_digest":"sha256:6b47866ab4df9456b9d0e61d76ed7fe7f1907f3ff7cdbb26379412f3fe235d29","stage":"delegated-chat-organization","packs":["delegated-chat-organization"],"declaration_digest":"sha256:d36f366b07ad9d61cfc3b8a5364d2f0a58c2bdb8de8fb6f584c4b1db62460d12","task_id":null,"task_revision":null,"limits":"Executed declared checks; built-in claims use the original check-run result. Product acceptance and current candidate freshness remain separate.","request":{"expected_digest":"sha256:ca501bacaf453c3337198593451822d8e56b7917f99ceed4054f5ae52c9cbe6b","id":"B1.V","completed":true,"run_id":"eb8a1ab8-4d7a-4435-99cb-97854d1f2b23"}}]<!-- /governance:evidence -->
<!-- governance:item B1.C -->
- [x] Closeout. Confirm the reviewed artifacts are ready for the normal release hooks. After publication, retain the independent tag, archive, metadata and latest-channel readback in the release evidence.
<!-- governance:evidence B1.C -->[{"kind":"caller-declaration","request":{"expected_digest":"sha256:ca501bacaf453c3337198593451822d8e56b7917f99ceed4054f5ae52c9cbe6b","id":"B1.C","completed":true}}]<!-- /governance:evidence -->

## Review decisions

Opus 5.5 High and Gemini Neon High identified replay compatibility, private data in host titles, metadata replies arriving outside the execution handshake, and concurrent creation of duplicate sections. Use the existing job store. Give optional replies their own IDs and leave follow-up presentation alone. Choose one-time native section setup over a lock, cached section ID or background job. Detect supported Claude versions from the resolved versioned executable path. A mutable package manifest could change during replay. Other installations use the shared listing. Keep older jobs visible even if their original assignment contains an unvalidated title. Unknown historical assignment fields supply no display text.

```governance-plan
{
  "version": 1,
  "specifications": [
    {
      "path": "docs/specs/delegated-chat-organization.md",
      "digest": "sha256:ee29b4be85e8dbf450c277c17b56150caaac2dbe57f104a9f6f0514a1f34585d",
      "criteria": [
        "R1",
        "R2",
        "R3"
      ]
    }
  ],
  "batches": [
    {
      "id": "B1",
      "depends_on": [],
      "items": [
        {
          "id": "B1.I",
          "kind": "implementation",
          "criteria": [
            {
              "path": "docs/specs/delegated-chat-organization.md",
              "id": "R1"
            },
            {
              "path": "docs/specs/delegated-chat-organization.md",
              "id": "R2"
            },
            {
              "path": "docs/specs/delegated-chat-organization.md",
              "id": "R3"
            }
          ]
        },
        {
          "id": "B1.V",
          "kind": "verification",
          "requires": [
            "B1.I"
          ],
          "check": {
            "stage": "delegated-chat-organization",
            "packs": [
              "delegated-chat-organization"
            ]
          }
        },
        {
          "id": "B1.C",
          "kind": "closeout",
          "requires": [
            "B1.I",
            "B1.V"
          ]
        }
      ]
    }
  ]
}
```
