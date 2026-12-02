---
id: spec.engine-desktop-updates
title: Desktop update, compatibility and recovery
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: A bundled host and development runtime activate through verified readback, durable task bindings and recoverable state.
---

# Desktop update, compatibility and recovery

## How the update fits the development workflow

```mermaid
flowchart TD
  ADD["Add project once"] --> PROFILE["App stores project settings and permissions"]
  UPDATE["Update app and bundled runtime"] --> READY{"Compatible and verified?"}
  READY -->|Yes| PROFILE
  READY -->|Needs migration| WAIT["Wait for affected work, back up, migrate and verify"]
  WAIT -->|Verified| PROFILE
  READY -->|Failed or interrupted| REC["Recover last durable selection and task state"]
  WAIT -->|Interrupted| REC

  PROFILE --> CTRL["Harness task controller"]
  REC --> CTRL
  INPUT["Prompt or follow-up in the IDE"] --> CTRL
  CTRL -->|New goal or changed scope| PLAN["Research, PRD, spec and approved plan"]
  CTRL -->|Existing approved work| ROUTE["Assign next item using Auto by stage or operator pin"]
  CTRL -->|Question or unclear edit| ASK["Answer from task state or clarify"]
  PLAN --> ROUTE
  ROUTE --> WORK["Implement bounded item, usually with a local model"]
  WORK --> CHECK{"Build, tests and required checks on this candidate"}
  CHECK -->|Runner inconclusive| DIAG["Diagnose the check and rerun"]
  DIAG --> CHECK
  CHECK -->|Verified defect| FIX["Retry or escalate with failing evidence"]
  FIX --> ROUTE
  CHECK -->|Pass, more items| ROUTE
  CHECK -->|Feature assembled| REVIEW{"Independent frontier feature review"}
  REVIEW -->|Changes required| FIX
  REVIEW -->|Accepted| REL["Prepare release and verify target and authority"]
  REL -->|Authorized| RECEIPT["Publish and record destination receipt"]

  CHECK -.->|Failed case and verified repair| LESSON["Review a proposed lesson"]
  LESSON -->|Approved| GRAPH[("Local knowledge graph")]
  GRAPH -.->|Relevant advice| WORK
  GRAPH -.-> GK["Groundkeeper monitors integrity, delivery, use and outcomes"]
  GK -.->|Flag for owner review| LESSON
```

An operator can amend a task while it runs. A committed correction blocks conflicting actions and invalidates affected verification. Compatible work can continue. Decision models interpret ambiguous messages and rank eligible advice. Explicit controls and evidence govern execution. A human or authorized policy approves the plan and publication at their applicable stages. [Task loop](engine-harness-control-loop.md) · [Routing](engine-model-routing.md) · [Registration](engine-desktop-project-registration.md)

## One update operation

Use one app-owned installation and the existing canonical runtime registry. The host's journal reconciles its selection with that registry. Give each update an operation ID and record old and new artifact digests, host/protocol compatibility, persistent schema versions, backup reference, phase and health/readback result. A release number alone cannot identify the bits. Keep these records in application data.

| Boundary | Required behavior |
| --- | --- |
| Open or stage | Verify app distribution through its platform update path. Verify the bundled archive and dependency tree against its trusted descriptor. Stage in an immutable location. Detect the same artifact and compatible schema as a no-op for that component. Check disk space for staging, backup and migration before affected writes. |
| Plan compatibility | Check host protocol/capabilities, runtime, app catalog, task/evidence store, graph and policy formats. New app with unchanged runtime can still require an app-catalog migration. A new engine or harness ships as a new revision of the same runtime package. Accept only a published compatible combination. |
| Protect active work | Pin each executing check, worker or release to its executable, task revision and store. Stage and wait while an old operation can still write. Drain the background reader. An idle task resumes through the active compatible generation. Before a new send, renew the executable grant for the active artifact and execution session. The existing trusted policy or operator can authorize renewal within the original scope. Keep the consumed allowance and deadline. Recovery queries an earlier effect under its original key without granting another send. Give each new attempt its own digest and preserve historical receipts. An unknown remote outcome with proven local quiescence remains unknown across a compatible update. An affected migration waits until its owner can prove safe conversion and names the blocking task. |
| Migrate if required | Drain all writers sharing the affected store, including background graph processing. Flush/checkpoint or take a SQLite-consistent backup including WAL data. Snapshot permissions, catalog and referenced evidence; preserve the original. Migrate a private copy. Check integrity, representative task IDs, revisions, attempt and receipt links, grants, pending effects and projection cursor. Publish migrated state and runtime selection as one recoverable operation. |
| Verify and activate | Start a candidate session using isolated fixture state. Verify exact runtime identity, handshake, capabilities and the ability to read and reopen a representative task. Complete canonical activation, then update the host selection and read both back. Start new governed work only after readback. Clients racing an update join or observe the same operation. |
| Retain and retire | Preserve the old generation, its compatible host path and required backup while tasks, effects or rollback depend on them. Prove no active or resumable owner refers to them before ordinary retention can remove them. Rebuild optional graph projections from their owner journals if necessary; preserve source receipts and approved lessons. A lagging projection must not grant stale advice. |

The current engine registry requires drained readers for activation. The [desktop bridge baseline](engine-desktop-project-registration.md#desktop-bridge-baseline-and-50-decisions) supplies staging, upgrade intent, activation and pointer readback. 5.0 uses one writable generation. Preserve the receipt references needed to reconcile outstanding remote effects. [Registry](../../components/engine/src/runtime-generations.ts) · [Shared runtime design](engine-shared-local-runtime.md)

The desktop activation records the superseded archive digest in the same registry transaction as the new selection. Extracting that archive to another directory leaves its identity unchanged. An exact pre-write rollback can reopen the previous generation. It can retry the backed-out archive at that registry revision. A later activation closes that exception. Ordinary desktop upgrades require a version at least as recent as the active version.

For a staged successor, open the existing registry without replacing missing state.
Run the installed handshake and reopen a synthetic task in a second process. Keep the
probe's home, temporary files, evidence and resource registry in its disposable directory.
Check the verified predecessor and available backup space before beginning maintenance.
An unreadable predecessor requires explicit recovery before ordinary upgrade can proceed.

An app-only update reopens the application's private, per-chat composer drafts under the
same profile. Draft text, local task intent and attachment identities belong to the app.
Loading a draft grants no dispatch authority. The app catalog and canonical Governance
registry keep their independent version and recovery rules.

The app profile runs one host. A second launch during startup joins the same operation
and requests an additional window. Both windows wait for host readiness and read the
verified archive digest and registry revision from that host. Closing a window leaves
the shared host running. Each chat has one composer editor while its draft is open.
Another window can view that draft and reload it for editing after ownership releases
and earlier draft writes settle. Leaving a chat while an attachment or send is
in progress keeps the editor until the action has submitted its last draft edit.

A shared recovery ladder inherited from the app follows the new bundle at the
next assignment. Explicit shared settings, project overrides and hosted
permission remain separate. Preserve a saved shared value when an older profile
has no record of whether the operator chose it. A bundled hosted step still
requires the project's explicit permission and a qualified route.

For an incompatible task-store update, the registry enumerates the registered
application projects. The predecessor keeps admission while those projects
finish active work or reconcile an original effect. The waiting notice names
the tasks when their owners can identify them. Restarting the app retries the
same staged update.

After work drains, take SQLite-consistent backups and migrate a verified copy
of each affected store in its private application directory. The original
database and the directory that holds its evidence stay in place. One
registry transaction selects the verified copies and successor executable.
The registry records the copy and source snapshot digests with that
selection. An older runtime refuses admission while it cannot interpret the
selected stores. A verified pre-write rollback restores the previous
selection and protocol together.
If recovery cannot read an original store while it holds maintenance, preserve
the update journal, copy and backup. Retry the same operation after restoring
access to the original store.

## Restart and rollback

| Last durable observation | On relaunch |
| --- | --- |
| Staging incomplete or candidate refused before activation | Keep the known-good runtime. Explain the failure, preserve diagnostics and retry with the original operation where applicable. No repository visit is required. |
| Old writes settled, candidate state copied, activation uncommitted | Recheck ownership and original snapshot identity. Discard or resume the private copy. Never expose a partially migrated store. |
| Canonical activation committed, host acknowledgement missing | Read the registry, operation ID and digests, finish host readback once and reopen. With contradictory identities, stop new dispatch and show recovery status. |
| Candidate has a verified fault before any successor write or external effect | Revert to the verified compatible host/runtime/state combination and retain the failed candidate receipt. An older app binary must understand its selected catalog or open the preserved compatible one. |
| Successor has accepted writes, issued a possibly effective request, or cannot prove no write | Keep both histories. Stop affected dispatch, reconcile original operation keys and prefer repair forward. A manual switch can open the older preserved state only with its scope and limitations visible. Never replace newer tasks with a stale backup or resend a release to find out what happened. |

Final startup readback runs after activation while the registry still blocks admissions.
On a verified readback failure, the host records its rollback decision in the existing
update journal. The registry verifies the original activation
and backup. The host checks the predecessor's archive, protocol and required application
capabilities before the registry restores it. The rollback transaction requires the
same maintenance token and owner. An admitted reader or successor write
blocks rollback. A lost rollback acknowledgement replays the same registry operation,
and the update retains its original copy receipt and backup until that replay
finishes. The host opens the verified predecessor and displays the recovery status. Once
acknowledged, subsequent launches bind the preceding archive and exact registry
revision directly from the restored selection. A later distinct verified bundle
can stage another update after the previous rollback has been acknowledged.

Backups and rollout stay local. Shared defaults apply at a new assignment boundary without granting new permissions. Current revocations and withdrawn advice still constrain old tasks. The app can repair or retry its installation without changing a project's Git setup. [Product journeys](../prds/desktop-updates.md) · [Regression cases and installed proof](../../tests/desktop-update/README.md)
