---
id: spec.device-workflow-continuity
title: Device tests survive contention
type: spec
status: current
owner: project-governance
created: 2026-12-07
updated: 2026-12-07
summary: Keep a device request and its owner visible through ordinary waits, cleanup and checkout retirement.
---

# Device tests survive contention

Submit one authorized test. If the device is busy, the workflow keeps its place and runs once when its complete resource set is available. Closing the submitting chat does not cancel it. Codex and Claude use the same workflow submission and observation commands.

## Public API Impact

Contract digest: `sha256:9fcc7172b7a8c00bcf5ece0d0361df8c5493c72c7dbf630c70ef989d87124b2b`

`workflow-submit retains device waits; recipe.takeCustodyFrom?: UUID; workflow-device-offer --receiver RUN [--authorization RECEIPT] --archive DIRECTORY; workflow-status.deviceWait: {blocker: string, recovery?: string}; harness worktree pre-remove --path PATH`

Existing submit, status and wait commands keep the run ID, outcome and pending exit convention. A pending device request reports why it is waiting. Ordinary non-device resource conflicts keep their previous behavior. A compatible runner startup can recover a demonstrably undispatched wait. Waiting acquires no subset of the requested resources. Timeout or cancellation affects the waiting task only.

A retained physical iOS install-and-launch can offer the exact device and app to an authenticated receiving task. A matching accepted handoff fences the old owner and records a receipt. The receiving workflow declares every inherited resource and its intended cleanup. Archive inputs can identify a vanished checkout, but never execute from it. Bind original command receipts, current exact grants, app container and process observations. No bulk release, forced uninstall, timer-based unlock or synthetic successful test.

For example, a second test uses its ordinary workflow-submit request. Status reports the pending run and the blocking owner. After the first test releases the device, observe the same run. For a deliberate live demo, offer and accept the handoff using the two current bound tasks. When the supported worktree ready check sees a wait or hold for that checkout it returns the run and recovery action.

```sh
project-governance workflow-status --database "$LEDGER" --run "$WAITING_RUN"
project-governance workflow-device-offer --receiver "$RECEIVER" --authorization "$BOUND_DONOR_RECEIPT" --archive "$ARCHIVED_INPUT_ROOT"
project-governance harness worktree pre-remove --path "$CHECKOUT"
```

The receiving task binds the exact original run in `takeCustodyFrom` and declares its cleanup stage. The offering task binds one exact claim, `Offer device custody from DONOR_RUN to RECEIVER_RUN`, and the original pair of resources. The existing host binding mechanism owns these two decisions. An ordinary wait needs neither field nor a new approval. For an abandoned run the receiving agent uses the same command without a donor receipt. Its exact current task must belong to the same repository. Require a terminal donor task, its ownership record and original run or task-attempt binding to the exact Git checkout in the original common directory, confirmed removal of both the checkout and its Git registration, and all of the ordinary live app evidence. The receiving session must be bound to its exact open task. A kept or offered checkout and an explicit handoff to another recipient block this route. The first valid automatic offer holds its place until its receiving request ends or expires. Recheck the recorded retirement and current authority inside the claim transaction before transferring the pair. The receiving run owns cleanup. Missing proof keeps the device reserved and reports a reason without a prompt.

## Execution rules

Use the existing workflow ledger, host resource registry and native worker. Persist enough information to restart the pre-dispatch wait without trusting a chat or creating a second service. Serialize admission for overlapping device requests, allow unrelated work, and claim the full set atomically. Revalidate the exact task revision, action, recipe, inputs, cancellation and deadline at dispatch. Resume only a wait with affirmative proof that no stage started. A crash with uncertain effects uses ordinary recovery. Keep the original release or handoff evidence even when a newer generation exists.

The project recipe owns any operation that stops the app it launched. Normal cleanup accepts an installed app when its process is gone. Leaving a demo running requires custody to remain with its original owner or move to an accepting recipient. Check the live workflow ledger and host reservations when a registered checkout is marked ready. Report unknown when a required store is unreadable. The host rechecks immediately before Git removal.

## Acceptance

```governance-spec
{"version":1,"criteria":[{"id":"R1","claim":"One waiting request survives interruption and dispatches at most once with current authority while unrelated devices make progress.","verification":"mechanical"},{"id":"R2","claim":"Physical handoff fences the exact device and app, preserves historical outcomes, and requires current authority and matching original and live evidence.","verification":"mechanical"},{"id":"R3","claim":"Checkout readiness retains outstanding device waits and holds and reports an unavailable ledger.","verification":"mechanical"}]}
```

## Compatibility and recovery

A compatible device submission, worker completion, queued cancellation or installed Harness task create/resume can wake an interrupted pre-dispatch wait. The shared host registry locates the original repository ledger. For a different installation the original retained generation and worker bytes must match. The pinned worker entry and request must match. A run that needs credentials must re-enter through its original authorized submission. If the whole host is stopped, the next compatible execution entry can resume waits. A parked request expires at its original deadline. Older engines honor existing lease generations but can enter ahead of newer waiters. An unreadable original, ambiguous process, stopped device or changed receiver keeps the original reservations.

Marking a checkout ready and admitting new workflows share the task database transaction. New device submissions to a registered ready checkout require its owner to reclaim it. Hosts recheck before removal. Raw Git removal and older clients bypass that check. Keep original receipts and input copies outside the checkout.
