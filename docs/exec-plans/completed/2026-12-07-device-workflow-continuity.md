---
id: plan.device-workflow-continuity
title: Make device workflows resumable
type: exec-plan
status: completed
owner: project-governance
created: 2026-12-07
updated: 2026-12-07
summary: Review, implement and qualify durable device waits and exact custody handoff.
---

# Make device workflows resumable

Target the [device workflow specification](../../specs/device-workflow-continuity.md). Preserve existing outcomes and runtime pins.

## Follow-up for a borrowed Android app missing before dispatch

Keep this correction in ordinary worker cleanup and the existing continuation. Verify the
published worker's blocked-stage ordering using an isolated original-generation run. Cover
an already dispatched stage, partial device inventories, identity changes and repeated recovery.
Verify that only the original pair is released and that the blocked test retains its outcome.

## Follow-up for uninstall after a successful test

Use the same Android identity proof during normal finish and stopped-run recovery. Bind it to the
confirmed native command and original leases, then verify current device state on every retry.
Exercise the packaged workflow through successful uninstall, interrupted cleanup, rotated history
and changed identity. Keep device test outcomes separate from release verification.

## Implementation, verification and closeout

<!-- governance:item B1.I -->
- [x] Implement durable admission, a bounded physical handoff and a worktree retirement check. Put the agent instructions in the existing test guide.
<!-- governance:evidence B1.I -->[{"kind":"caller-declaration","request":{"expected_digest":"sha256:80988e8e42776ca850d471aee7f90389bdb171b8f0bfac17ccf54733ec0229ae","id":"B1.I","completed":true}}]<!-- /governance:evidence -->
<!-- governance:item B1.V -->
- [x] Verify interrupted and concurrent submissions, exact custody across checkout removal, stale ownership, revoked authority and safe retirement. Check the source suite and installed archive.
<!-- governance:evidence B1.V -->[{"kind":"native-check","run_id":"01ac0f11-7bcf-48e9-a541-93d3082975e6","result_digest":"sha256:b4506aefc80f8d2b04318b87cb072da02a7416392e94153c446d5b64e16797dc","subject_digest":"sha256:f3a9d1ba52fd881692babba97d0d2e5b8746e5c897b7d1d2ef59e700ef7193ee","stage":"device-workflow-continuity","packs":["device-workflow-continuity"],"declaration_digest":"sha256:f3b870b41d05a3c8c788f08be2693a59f6af614a61524127af607c33d489d383","task_id":null,"task_revision":null,"limits":"Executed declared checks; built-in claims use the original check-run result. Product acceptance and current candidate freshness remain separate.","request":{"expected_digest":"sha256:80988e8e42776ca850d471aee7f90389bdb171b8f0bfac17ccf54733ec0229ae","id":"B1.V","completed":true,"run_id":"01ac0f11-7bcf-48e9-a541-93d3082975e6"}}]<!-- /governance:evidence -->
<!-- governance:item B1.C -->
- [x] Reconcile review findings and qualify the stable artifact. Retain the downloaded bytes and tag readback after publication.
<!-- governance:evidence B1.C -->[{"kind":"caller-declaration","request":{"expected_digest":"sha256:80988e8e42776ca850d471aee7f90389bdb171b8f0bfac17ccf54733ec0229ae","id":"B1.C","completed":true}}]<!-- /governance:evidence -->

## Review and simplification

Gemini Neon High and Opus 5.5 High agreed on a single SQLite resource queue and acquiring the complete reservation set together. Use the existing detached worker and task records. Keep status and wait passive. Use a per-run SQLite lock for worker death and a recorded stage intent as the no-replay boundary. No always-running scheduler is required.

Opus recommended shipping live handoff separately unless both parties could prove their authority. The narrow implementation uses the two tasks' existing exact action bindings, both original generations and an independent live observation. Reuse the original acquisition and permission models. Keep the original outcome intact. Worktree readiness doubles as the fence against new device submissions. The normal host still owns removal.

The implementation review tightened cross-repository wakeup, nested checkout detection, donor loss and interrupted custody transfer. The abandoned route uses the same receiving binding, archived input and live-app checks. Both reviewers examined retirement, same-repository ownership and competing receivers. Recheck the positive retirement evidence at acceptance. Preserve the last explicit donor choice across automatic retries and surface refusals through the waiting run. A normal host shutdown also preserves a pre-dispatch wait. Explicit task cancellation still closes it. A cancelled or expired request that already inherited a live app keeps the receiving owner and its original cleanup stage.

For abandoned runs, reuse the same handoff command and receiving action. Verify the original task ended and its owned checkout was retired in the same Git repository. Test live, moved, missing, replaced and retired checkouts, missing historical identity, stale task revisions and competing recipients before allowing the transfer.

The architecture review kept one transaction owner for workflow claims and offers. A simulated database failure verified that a wait and its status update roll back together. Incomplete offer records preserve the hold.

Next action: publish the qualified archive and read back its four release assets.

```governance-plan
{
  "version": 1,
  "specifications": [
    {
      "path": "docs/specs/device-workflow-continuity.md",
      "digest": "sha256:d9e049990011c48b7ad51442d0fd46c14e5bac73a59ec8831709e19c7acb9f12",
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
              "path": "docs/specs/device-workflow-continuity.md",
              "id": "R1"
            },
            {
              "path": "docs/specs/device-workflow-continuity.md",
              "id": "R2"
            },
            {
              "path": "docs/specs/device-workflow-continuity.md",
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
            "stage": "device-workflow-continuity",
            "packs": [
              "device-workflow-continuity"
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
