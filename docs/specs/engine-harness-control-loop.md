---
id: spec.engine-harness-control-loop
title: Who controls the development loop
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-22
summary: Proposed task controller, worker boundaries and recovery behavior for local, subscription and API routes.
---

# Who controls the development loop

**The harness owns the task loop.** It admits work, assigns one bounded job, observes the result, obtains independent evidence and chooses the next permitted action. Governance decides which actions and stage transitions the rules allow. The IDE is the operator's control surface. The model's conversation is replaceable. The task, candidate and evidence survive a change of worker.

**The worker loop has two owners depending on the route.** In a native subscription session, the provider host drives model calls and its own tools. In a direct local or authorized API session, a harness driver can call the model, execute allowed tools and return their results until the assignment stops. Both routes return the same kind of attempt outcome. Owning the outer loop lets one task use both access paths. The native adapter must support the assignment's actual controls under the operator's authorized account.

The task view and project report read the same committed state and receipts. The [telemetry specification](engine-harness-telemetry.md) defines their fields, counting rules and coverage.

## System view

```mermaid
flowchart LR
    UI[IDE or CLI] -->|Start, pause, resume, stop, pin| H[Harness task controller]
    H -->|Proposed action and stage evidence| G[Governance]
    G -->|Authorization or verdict| H
    H -->|Bounded assignment| N[Native subscription host]
    H -->|Bounded assignment| D[Direct local or API driver]
    N -->|Observed outcome and candidate| H
    D -->|Observed outcome and candidate| H
    H -->|Exact candidate and checks| V[Runner or independent reviewer]
    V -->|Receipts| G
    H <-->|Attempts, commands and progress| S[(Local task store)]
    H -->|Status, evidence and available controls| UI
```

## Component view

```mermaid
flowchart TD
    E[Operator command or worker event] --> C[Task controller]
    C <-->|Current revision and committed action| S[(Continuity store)]
    C -->|Ready assignment| R[Route selector]
    R -->|Selection| C
    C -->|Action within grant| X[Worker adapter]
    X --> N[Native turn]
    X --> L[Direct model turn]
    L -->|Requested tool and arguments| B[Tool executor]
    B -->|Authorized result or refusal| L
    X -->|Candidate and terminal or unknown status| C
    C --> V[Existing verification workflow]
    V -->|Bound check receipts| G[Governance evaluator]
    G -->|Verdict for sealed candidate| C
```

These are logical components in the local harness service. The store records dispatch intent before a worker can act. The IDE subscribes to committed state and can reconnect. The learning graph and Groundkeeper consume evidence afterward. A graph outage can withhold optional advice while ordinary governed work continues.

## One trip through the loop

| Current condition | Controller action | Evidence needed to move on |
| --- | --- | --- |
| Plan item is ready | Read its current revision, goal, scope, checks and remaining allowance. Resolve the operator's pin or stage policy. | Eligible route, permitted tools and authoritative dispatch grant for this assignment. |
| Dispatch authorized | Reserve the attempt and budget together. Record its request ID and who can write to the working copy. Submit once. | Bound provider/job handle or explicit unknown delivery. |
| Worker active | Observe supported events and record candidate changes at declared boundaries. The worker can finish, request input or report a capability gap. | A terminal observation and sealed candidate for verification, or a specific unresolved state. |
| Candidate ready | Run admitted checks and required independent review on the identified candidate. | Verdict tied to the exact candidate, plan and coverage. Missing evidence stays open. |
| Evidence available | Advance a verified item, request a bounded repair, hand off to a qualified successor, or ask the owner to resolve an open decision. | A recorded reason, allowance and any current operator instruction. The same event cannot consume the allowance twice. |
| Feature or release boundary | Obtain the required integrated review or release decision. | A verified feature can advance. An actual publication requires its own authority and receipt. |

For example, two submitted candidates fail the same reconnect criterion. The task controller reads the two receipts, seals the partial fix and routes the next assignment through the pin or Auto rules. A stronger worker receives the failing case and inherited code. The runner checks its repair. A successful repair can enter lesson review. Each step can be reconstructed without the raw provider conversation. [Model routing](engine-model-routing.md) · [Repair evidence](engine-repair-evidence.md)

## What control the adapter must actually provide

| Control | Native subscription host | Direct local or API driver |
| --- | --- | --- |
| Select a worker | Use the supported signed-in host path. Bind the account, route and requested model to its observed handle. Record requested and observed identities separately. If identity is opaque, qualify only the host path for assignments that permit it. | Select the configured endpoint, model and tool set under the registered access path. |
| Bound work | Grant only a workspace, permissions and effects the native host can enforce. Hidden tool calls remain unobserved. Reject a route when the assignment requires interception, hard spend limits or isolation the host cannot enforce. | Validate each tool request against the current scope and budget, execute through the existing owner and return its result. Bound elapsed time, tool turns, tokens where enforceable and output size. Keep credentials outside model context. |
| Stop or switch | Request interruption using the bound native handle. Confirm terminal state and loss of write capability, including spawned processes, before transferring that workspace. Where this is impossible, mark the attempt unresolved. | Stop scheduling calls, cancel work owned by the attempt, settle outstanding effects and revoke write ownership before any successor starts. |
| Verify | Use independently captured candidate evidence and project checks for either route. A worker's completion message can trigger verification. | Same contract. |

Pause prevents new dispatches and requests a checkpoint or interrupt on active work. Show **pausing** until outstanding work reaches a safe boundary. Stop also closes further scheduling for the task. Neither operation can reverse an already executed effect. Resume revalidates authority, workspace state, plan revision and unspent allowance. A pin change goes through the same boundary. A stopped task requires a new authorized start to do more work.

Release rehearsal checks pause and stop in the ledger transaction that reserves the effect.
It also waits for the task's outstanding dispatch to settle.
When the operation has already crossed that boundary, Ply can check the original destination
while a workspace writer is still settling. Governance's observation entry can record an
original receipt. It requires an existing intent at the time of the call.

The local destination can report a terminal refusal when preparation fails before the marker
link and it confirms there is no receipt. Preparation includes copying and sealing artifacts
and writing the pending marker. A refused request retains its original approval and rejection.
A later release needs fresh qualifying evidence. A loss during or after marker publication
leaves the original operation open for reconciliation when readback cannot confirm the outcome.

## When the operator follows up during work

Bind a new message to the task the operator is viewing when they press Send. Keep the same task ID when the operator is continuing the same outcome. Record the message ID, expected task revision, ordered disposition and a concise statement of what changed. Keep any raw message under the host's local retention policy. A question about progress can be answered from current state while execution continues.

| Operator intent | Effect on running work |
| --- | --- |
| New observation or clarification within the accepted goal | Record the fact with its source. Queue it for the relevant worker at the next supported input boundary. Show whether the host acknowledged delivery. An unconfirmed hint cannot be treated as known to the worker. |
| Addition to the same deliverable | Revise the task and identify the added criterion or plan item. Carry forward compatible requirements and partial work. Independent work can finish within its existing grant. Send only the affected plan or specification change through its existing approval path. |
| Correction, withdrawal or changed constraint | Supersede the affected instruction, block new affected actions and stage advancement immediately on commit, and request interruption if an active worker could continue in conflict. Settle or isolate outstanding effects before resuming affected writes under the new revision. |
| Separate deliverable, or a genuinely ambiguous instruction | Create a linked work item for an independent request. If two readings materially change behavior or authority, ask one targeted question and hold only the disputed part. |

For a follow-up that could refer to another task, retain the original in the
source inbox. The host can open the operator's selected task and display the source
wording for reference. A new send and requirement approval use the selected
task's own revision, workspace and authority. Choosing a destination by itself
only changes the active conversation.

Commit the disposition before acknowledging it in the IDE. Show plain status such as “Added to this task,” “Queued for the worker,” or “Worker acknowledged,” with the changed requirement beside it. A worker acknowledgement establishes delivery. Verification still establishes whether the result satisfies the change. If a host lacks reliable mid-turn steering, send the current requirements at the next safe handoff. Keep one writer. Multiple queued messages apply in commit order, and the worker receives the latest effective requirements alongside the original goal. On replay, the same message ID and content returns its recorded disposition. A competing edit based on an old revision must be reconciled with the intervening change.

An attempt and its receipts remain bound to their original inputs. At the next checkpoint the harness evaluates the sealed candidate against the current task. Reuse a prior check only where its candidate and relevant inputs, criterion, environment and required coverage still match under the existing proof rules. Run added or invalidated checks before declaring completion. An operator amendment is a change of intent and does not itself count as a failed repair. Keep the existing pin scope and remaining task allowance. A material design change can return the affected item to planning under the same routing rules. [Task intake](engine-task-intake-recall.md) · [Requirement and plan revisions](engine-requirement-lifecycle.md)

## Recovery and concurrent operations

Use an expected task revision and a stable command ID for each mutation. Atomically claim the next transition, record its intent and reserve its share of the task budget before calling an adapter. A repeated UI submission or duplicate callback reads the same decision. Competing writers cannot both advance from the same revision. Keep one active writer per overlapping workspace scope. Independent reviews can read the same immutable candidate.

A crash after submission can leave the provider working. On restart, reconcile the original request or handle with the adapter and workspace before any replay. A durable intent by itself proves neither success nor absence of effects. Resume a confirmed live attempt, settle a confirmed terminal one, or show **outcome unknown** and block overlapping work. For a lost release acknowledgement, query the target through the release owner before considering another deployment. Retain late receipts on their original attempt. They cannot advance a newer plan or handoff.

A safe handoff requires a sealed candidate, confirmed settlement of outstanding effects and proof that the old worker can no longer write to the transferred scope. Check an ownership generation before each controller-managed effect. A lease timeout alone cannot stop an external process. Use actual host termination or enforceable workspace isolation for native writers, and retain reservations for any unresolved spend. Reject routes that cannot enforce required limits.

Before crossing an access or provider boundary, construct a fresh packet from permitted fields and destination-authorized immutable artifacts. Include the approved inputs, candidate or permitted patch, relevant diagnostics and remaining work. Keep raw conversation and local-only material local. If a necessary input cannot be sent, explain the blocked dependency or choose an eligible local route. Bind the packet digest and destination to the dispatch so a retry cannot broaden it.

## First iteration contract

One local controller can run a single plan item at a time per writable workspace. Start with one local coding route, one permitted native successor, the existing check runner and a local status view. Include the success path, the bounded repair path, pause/stop and restart from the first build. Feature review uses an ordinary read-only assignment on a sealed candidate. Keep company sync, learned routing, parallel writers and automatic release publication outside this increment. The [regression harness](engine-harness-control-loop-testing.md) specifies how to exercise each part and the complete path.

### State and command ownership

Keep operator intent (run, pause or stop) separate from the observation of an attempt. A request to stop is durable immediately. An attempt may still be running. Return the latest committed revision and both facts to the IDE. On reopen, read a snapshot and subsequent committed changes. Duplicate notifications cannot repeat an action.

| Attempt state | What the controller knows | Next legal action |
| --- | --- | --- |
| Prepared | The grant, packet digest, destination, budget reservation, workspace generation and request ID are durable. | A single dispatcher may claim submission, or cancel before claim and release the reservation. |
| Submitting | A sender claimed the effect. The host might already have received it. | Bind an acknowledged handle, record a definite refusal before execution, or reconcile uncertainty. |
| Running | A bound worker or job exists. | Observe, interrupt, or accept a terminal report. A change of pin affects future dispatch. |
| Settling | The worker has reported completion or interruption. Cleanup, usage or the final candidate may still be outstanding. | Confirm effect disposition, writer isolation and snapshot integrity. Preserve unresolved reservations. |
| Settled | The attempt's outcome and scope of evidence are durable. | Run verification on an eligible immutable candidate, request repair, or stay paused/stopped. An interrupted or partial candidate carries its actual coverage. |
| Unknown | Evidence cannot distinguish whether the operation started, ended or retained write access. | Query the original operation. Recover to the observed state. Retain the write claim and outstanding budget while these facts remain uncertain. |

Verification and stage acceptance belong to governance. An attempt can settle successfully while the feature still fails. Keep the task open until its required checks and review have a current verdict. A verified item and a released product have separate receipts.

### Commit and effect boundary

1. In the task store transaction compare the expected revision, check run intent, reference the workflow grant, reserve task allowance and record the assignment intent. Acquire the workspace lease through the host-wide resource registry under the same operation ID. Bind its acknowledgement and generation to the intent before it becomes prepared. On restart find the original lease or acquire it once. A conflicting owner blocks dispatch. Give the command a stable ID and digest. An identical replay returns the recorded answer. Conflicting content under that ID is rejected. The same rule applies to provider events within their bound operation.
2. Claim the prepared dispatch once before contacting its adapter. Recheck pause, stop, grant and writer generation at that claim. Pause or stop wins if committed first. If the claim wins, the attempt is in flight and the UI must allow for interruption and settlement. A terminal stop supersedes a pending pause. Resume never clears a stop. Stale commands return the current revision for the client to reconcile.
3. Use the original external request key to submit or query. A crash after claim and before recording an acknowledgement is ambiguous, even when no handle is available locally. Resubmit only if the target guarantees deduplication for that key or can establish definitively that the original can no longer execute. Otherwise stay unknown. Apply the same rule to a side-effecting tool or workflow operation.
4. Accept receipts against the bound attempt, candidate, plan/criterion revision and evidence source. Ignore duplicate effects, keep historical late observations, and quarantine contradictory terminal evidence for reconciliation. On restart drive the next action from durable state. Each automatic dispatch consumes the same task-wide allowance, including failed repairs. Link the successor once to its predecessor and work item.
5. On a blocked or unknown attempt, show the missing fact, owner and available recovery action. An operator can supply authoritative evidence or terminate/isolate the old workspace. A button press alone cannot prove an external effect stopped. Continue independent read-only inspection within its permissions. Preserve evidence through cleanup.

Every v1 task has a finite integer dispatch limit and a persisted wall-clock deadline. Charge each committed dispatch claim once, including an uncertain send. Track any configured, enforceable token, API or subscription limit in its own units. A deadline stops new scheduling and triggers interruption; it cannot prove remote compute has stopped. Use real time limits in production. Inject time into scheduling tests. Restarts cannot extend a persisted deadline or reset a reservation. Enforce finite retry/deadline limits on adapter reconciliation. Exhausting a polling allowance leaves an inspectable unresolved attempt and permits a later authorized reconciliation.

The workflow store owns executable grants. Plan approval, a one-time route override and release authority each cover a different decision. Reference each required approval when issuing or validating its bounded workflow grant. For desktop work, bind runtime identity to the selected installed artifact and approved external project binding. Standalone work keeps its existing lock and launcher checks. The session ID identifies the trusted execution session that issued the grant. A UI reconnect alone need not replace that session. An artifact change, execution session change, revocation or expiry (at most 24 hours per grant) requires fresh executable authority before the next send. Multi-day tasks keep their approval history and consumed allowance. A grant refresh cannot authorize a different release target. [Grant owner](../../components/engine/src/workflow-grant.ts) · [Workspace lease owner](../../components/engine/src/resources.ts)

### Verification has its own recovery boundary

The application may briefly wait on an already acknowledged check and pass a compact observation
to the model. Use the original check ID, captured candidate identity and canonical outcome. The
host owns this read-only wait. The runner and governance retain verdict authority. A pending,
expired or unconfirmed wait cannot advance a stage, count as a defect, or authorize another run.

The attempt may be settled while the work item is still **verifying**. Persist the verification intent, request ID, sealed candidate digest, plan and suite revisions, and environment binding before launch. Bind the workflow handle when the owner acknowledges. Reconcile a missing acknowledgement under the same request key. Use the existing workflow executor for checks. The runner supplies receipts. Governance evaluates them. The controller advances the work item once against the current candidate and decision revision. Keep transition decisions testable as ordinary functions of committed state, event and time. The transaction owner persists those decisions before the executor performs effects.

On restart, query the original verification run before scheduling more checks. Reuse a complete matching verdict, wait for a live run, or retain the unresolved run for reconciliation. Pause/stop suppresses new verification work and requests interruption of active checks through their owner. A completed late verdict can be retained while advancement remains paused. A dead runner with an active descendant cannot supply a clean result. A new run gets its own identity and requires evidence that retrying its effects is safe. A partial or tampered suite leaves the stage open.

### Workspace isolation and sealing

Give a write-capable attempt a disposable, controller-created checkout. An ordinary Git worktree shares repository metadata and is insufficient as an isolation boundary. To abandon a live writer, require a demonstrated OS-enforced boundary, such as a sandbox or container that exposes only its own writable checkout. An ordinary process running as the same OS user in another directory cannot qualify this capability. Without that boundary keep the affected scope blocked until termination is confirmed. Qualify the host's effective permissions over parent paths, shared metadata, other workers, credentials and external effects, including child processes. For the first direct worker, permit scoped local reads, edits and declared commands in its sandbox. Its tools have no outbound network or publication authority. The provider transport, when needed, is separately authorized. If the direct driver dies between a tool effect and its reply, end that turn. Quiesce or isolate the sandbox and recover from a known sealed candidate. Any partial snapshot is diagnostic until independently verified. Never reconstruct and repeat a mutating tool call from the conversation. Defer arbitrary external tool side effects in this slice. Reuse the governed command runner for commands. Direct model calls still need a bounded turn driver.

After writes are quiescent, freeze the authorized inputs and outputs. Use an immutable snapshot with a manifest covering relative paths, file types, content and executable modes, authorized untracked files, declared exclusions and evidence of omissions. Resolve link targets only within permitted scope. Detect capture races or reject the snapshot as partial. Store the manifest digest and artifact references before verification. Verify from a clean copy of that snapshot. The next worker starts from that snapshot or a previously known-good one. The latter choice explicitly records discarded partial work.

For an unresolved native host, query the original operation first. Keep workspace safety, other external effects and billing as separate facts. An operator may abandon an isolated attempt once the old worker cannot affect shared state or the successor and any external effect other than usage is settled or contained. Quarantine the checkout. Continue from a sealed snapshot. The original attempt remains visibly unresolved and cannot verify the work.

For a finite reservation, charge its full enforceable bound conservatively and record actual usage as unknown until reconciled. A mandatory spend cap excludes a route with no enforceable upper bound at admission. Where governance explicitly permits unmetered subscription usage, there may be no number to write off. Freeze further dispatches against that shared account/budget in the harness and retain its outstanding charge as unknown. Freezing dispatch does not stop the external host or cancel a charge. After proven isolation, an independently budgeted local route can continue if there is time and dispatch allowance left. Resume use of the frozen budget only on authoritative reconciliation or proof that further charges on the original operation are impossible. An independent route shares no affected account, credential, rate pool or capped parent allowance whose spend is uncertain. Check all applicable limits at admission. Show a persistent budget freeze and its evidence in operator status. An observed bound violation also freezes the route pending reconciliation. Record the authority and reason for any release of the freeze.


## What exists and what to build

| Start with existing source | Proposed addition |
| --- | --- |
| Task versions, action transitions, evidence and usage records, plus bounded resume. [Action authorization](../../components/harness/src/ops/actions.ts) · [Store](../../components/harness/src/store/store.ts) · [Resume](../../components/harness/src/ops/continuity.ts) | Add the controller that turns these records into the next authorized *assignment*. Bind operator commands, candidate ownership and task-wide allowance to the same durable transitions. |
| Guarded provider submissions and an operator override for a qualified, narrower Claude child route. [Provider job](../../components/engine/src/provider-job.ts) · [Model routing](../../components/engine/src/decision-model-routing.ts) | Add the stage table and a common worker adapter contract for submit, observe, interrupt and reconcile. Qualify each access path separately. |
| Local execution, cancellation and recovery for declared command workflows. [Workflow executor](../../components/engine/src/workflow-executor.ts) · [Recovery](../../components/engine/src/workflow-worker-recovery.ts) | Connect verified candidate and stage receipts to retry, handoff and review. Build a bounded direct tool loop only for routes that need harness-owned tool execution. |
| Existing IDE prompt and worker session controls | Connect the picker, pause, stop and resume to controller commands. Display the acknowledged state, active writer, next checkpoint and any unresolved operation. |

**First two batches.** Batch 1 drives one approved item through a local worker and its checks. Batch 2 adds a failing check followed by one authorized native handoff, interruption, and the full crash matrix. Reuse provider-job submission for the native lane and workflow-executor for governed commands. Use a qualified bounded local worker behind the same job interface first. Only build the small direct model-turn driver if the selected local route lacks a suitable host. Reuse the store’s short write transaction for the new dispatch records and per-unit reservations. Its current context-byte budget cannot account for runtime spend. A provider-job submission digest supports local replay checks; it does not establish remote request-key deduplication. Include one green case and one handoff that fails to acknowledge. Prove restart during dispatch does not launch a duplicate worker, pause during a tool call cannot release a live writer, and a stale receipt cannot verify a newer candidate. Then qualify local QA and a separate feature reviewer. This is a proposed integration. Live host control and end-to-end release qualification require their own evidence.
