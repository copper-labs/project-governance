---
id: plan.worktree-ownership
title: Account for temporary worktrees
type: exec-plan
status: completed
owner: project-governance
created: 2026-12-07
updated: 2026-12-07
summary: Deliver ownership, closeout and a read-only inventory in the existing continuity runtime.
---

# Account for temporary worktrees

## Final State

Implement the [worktree ownership specification](../../specs/worktree-ownership.md) in one batch. Use repository-local continuity state and Git’s own inventory. Preserve host responsibility for physical deletion. Reconcile both design reviews before coding.

## Review and simplification

Gemini Neon High and Fable 5.2 High independently identified the mixed-version store, path reuse, terminal owners and incomplete transfers. Use one additive table keyed by Git registration, ordinary task create/resume for reminders and the existing terminal revision transaction for the gate. A closed owner can still arrange cleanup. The host handles physical removal. Keeping the inventory read-only and sizing opt-in avoids a daemon, a new permission prompt, and a disk walk at each turn.

Final code review covered Git path aliases, copied stores, older schemas, and the distinction between host cleanup and Harness CLI reminders. Repository-local claims stay on their original filesystem. The inventory never infers a new owner after a restore.

## Delivery

Operator requested implementation and a stable patch publication. Publish only after independent review and exact package qualification.

<!-- governance:item B1.I -->
- [x] Implement the task-bound lifecycle, agent guidance, closeout enforcement and legacy inventory. Review the design for removable machinery.
<!-- governance:evidence B1.I -->[{"kind":"caller-declaration","request":{"expected_digest":"sha256:54a8c4db2ce840dc617de8ddd5b684583fba238811d718a67a8762220a8d3621","id":"B1.I","completed":true}}]<!-- /governance:evidence -->
<!-- governance:item B1.V -->
- [x] Verify the normal CLI in disposable repositories, including detached and recreated checkouts, competing owners, handoff, closed tasks and retained evidence. Typecheck, test the module and exercise the exact package through a clean install.
<!-- governance:evidence B1.V -->[{"kind":"native-check","run_id":"ca66dc2e-dd22-4ddc-b973-cdc7684e327b","result_digest":"sha256:8703226011645230f60fef756f01ef61bd44d21337b72791123542bfb6047ad4","subject_digest":"sha256:258c99a101721c55fd23447b10a266c8191092ecae093387136657c9e45362fb","stage":"worktree-ownership","packs":["worktree-ownership"],"declaration_digest":"sha256:e2d72144a9ba4298e5a3e1a118712a42703c271bb0fdce7d559e8aab47a8dff8","task_id":null,"task_revision":null,"limits":"Executed declared checks; built-in claims use the original check-run result. Product acceptance and current candidate freshness remain separate.","request":{"expected_digest":"sha256:54a8c4db2ce840dc617de8ddd5b684583fba238811d718a67a8762220a8d3621","id":"B1.V","completed":true,"run_id":"ca66dc2e-dd22-4ddc-b973-cdc7684e327b"}}]<!-- /governance:evidence -->
<!-- governance:item B1.C -->
- [x] Reconcile the delivered code and qualify the exact archive. Publication follows source closeout. Publish through the normal hooks and verify the tag, four assets and latest channel.
<!-- governance:evidence B1.C -->[{"kind":"caller-declaration","request":{"expected_digest":"sha256:54a8c4db2ce840dc617de8ddd5b684583fba238811d718a67a8762220a8d3621","id":"B1.C","completed":true}}]<!-- /governance:evidence -->

Use the current stable release as the base. Leave adopter installations under their owners. Reuse this checkout for development and retire the local release branch after its work has a verified durable reference and no active owner.

## Machine declaration

```governance-plan
{
  "version": 1,
  "specifications": [
    {
      "path": "docs/specs/worktree-ownership.md",
      "digest": "sha256:0fede90945858836be993d7a1da628f918f079ac9557e6bf8971b13e6fadf059",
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
              "path": "docs/specs/worktree-ownership.md",
              "id": "R1"
            },
            {
              "path": "docs/specs/worktree-ownership.md",
              "id": "R2"
            },
            {
              "path": "docs/specs/worktree-ownership.md",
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
            "stage": "worktree-ownership",
            "packs": [
              "worktree-ownership"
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
