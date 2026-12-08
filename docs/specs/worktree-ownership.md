---
id: spec.worktree-ownership
title: Temporary worktree ownership
type: spec
status: current
owner: project-governance
created: 2026-12-07
updated: 2026-12-07
summary: Reuse checkouts and keep responsibility for every extra worktree visible through cleanup or accepted handoff.
---

# Temporary worktree ownership

Reuse the current checkout for a coherent effort, including reviews and retries, whenever concurrent writes or a required clean build do not require isolation. Follow project approval rules for creating another checkout. Its creating task records the extra checkout immediately, including copies made by its delegates. A chat attachment is useful for navigation. It does not establish who owes cleanup.

## Public API Impact

Contract digest: `sha256:3e7e44f6178f233683d6dfb424e9cef59057127a28b0c858909067f53def2947`

The installed CLI adds a worktree group. Run changes from the task’s bound session. Git supplies the registered path and branch or detached commit. The default cleanup point is task closeout.

```sh
project-governance harness worktree claim --path /path/to/extra --reason "isolated integration"
project-governance harness worktree list [--sizes]
project-governance harness worktree ready --path /path/to/extra
project-governance harness worktree keep --path /path/to/extra --reason "integration pending" --until YYYY-MM-DD
project-governance harness worktree offer --path /path/to/extra --to NEXT_TASK
project-governance harness worktree accept --path /path/to/extra
```

Run mutations from a checkout where the session is bound to its current task revision. This is host-reported accountability. A delegate returns the path to its parent for registration. Raw Git and older runtimes can create unattributed worktrees. A crash between host creation and registration leaves the checkout visible in the inventory.

A claim becomes ready, dated keep, or an offer to another open task. An offer only transfers when its named recipient accepts. The owner can supersede an offer. Both accepted and cancelled task revisions require a disposition or Git-confirmed retirement. A terminal owner may still update housekeeping and offer its retained checkout from its current binding. The next Harness CLI task create or resume returns a bounded reminder for ready and overdue records. The optional sizes flag orders the inventory by observed disk usage; an unavailable size is unknown. Usage does not predict how much shared storage deletion would release.

The additive ownership table shares the existing continuity transaction and store version. Older runtimes can read the store but do not enforce this newer rule. The record uses the Git administrative directory's filesystem identity. It survives checkout moves and offline volumes. Removing and recreating the checkout starts a new identity. A copied repository-local store does not transfer ownership from its original repository. A read-only inventory against an incompatible store reports ownership as unknown. A missing checkout with a registered administrative entry remains outstanding. The primary, locked, stale and unclaimed entries remain visible in the inventory. Sessions, retained receipts, jobs and uncommitted changes must be checked against their own evidence before the host removes anything.

One repository-local ownership record per Git worktree identity. Never claim the primary checkout, infer responsibility from age, or transfer ownership on an offer alone. Older checkouts start unattributed. Task closeout requires an explicit disposition for every owned extra checkout. The next Harness CLI task create or resume surfaces outstanding cleanup. A retained checkout has a review date. Unknown, offline and locked registrations remain visible.

The host performs supported Git removal from a surviving directory. Before removing anything, check current identity, affirmative absence of active users, approved preservation of all source including detached commits, and retention of needed untracked or ignored evidence outside the checkout. Retain on uncertainty. Ready is a request to inspect, never evidence of safety. Keep required receipts outside disposable checkouts. Branch retirement is separate and requires the intended integration target to contain the work and the branch to be unused.

## Acceptance criteria

```governance-spec
{"version":1,"criteria":[{"id":"R1","claim":"A bound task can record responsibility for an extra registered worktree. A different bound task cannot take ownership without an offer.","verification":"mechanical"},{"id":"R2","claim":"Ordinary closeout accounts for owned checkouts and a recipient must accept transfer.","verification":"mechanical"},{"id":"R3","claim":"Read-only inventory distinguishes registered legacy, retained, pending and unavailable worktrees without deleting user data.","verification":"mechanical"}]}
```

For workflow reservation checks at readiness and immediately before removal, follow [device workflow continuity](device-workflow-continuity.md).
