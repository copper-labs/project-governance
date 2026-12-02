---
id: plan.harness-delivery-steering-routing
title: Batch 2 — Steer, route and recover a running task
type: exec-plan
status: completed
owner: project-governance
created: 2026-11-21
updated: 2026-11-22
summary: Handle corrections, switch workers and recover without repeating effects or accepting stale evidence.
---

# Batch 2 · Steer, route and recover a running task

**Exit demonstration.** While the queue fix is running, an operator adds “also preserve the order of distinct edits,” asks for status, then retracts only the ordering change. The task and its original criteria survive. Two distinct candidates fail the original replay check. Auto hands off the sealed partial fix to a stronger qualified worker. The independent feature review covers the combined result. [Master plan](../2026-11-21-development-harness.md)

## Build together

1. Extend command intake with revision-aware amendments, status, pause, resume and stop. Bind the task at Send. Show committed, queued and worker-acknowledged states independently. A model may propose a disposition. Code checks the task revision, grants, active writer and current evidence. On an ambiguous material change ask one targeted question and hold only the disputed action.
2. Add Pin and Auto by stage to the route selector. Preserve the task budget and explicit pin across repairs. Offer separate frontier leads, contributors and writers for design, a qualified local implementer for approved bounded work and independent frontier review at the feature seam. Local tools handle quick QA and housekeeping. Expose selections and reasons to CLI and IDE clients.
3. Exercise a native subscription adapter and a direct worker adapter through their common contract. For a direct tool call enforce allowed operation, scoped arguments, limits and grant on each invocation. Persist unknown deliveries, late receipts and the operation key. A successor gets a workspace only once the earlier writer is settled or demonstrably isolated.
4. Add the local interpretation model behind the existing advisory boundary. Start with explicit task actions and deterministic fallback when the model is absent, unavailable or uncertain. Compare the candidates on the [steering suite](../../../research/task-steering-suite/README.md) before letting their advice influence an operator-visible default. Keep qualification for each route and capability distinct.

### Pre-approval routing checkpoint

The coding and feature-review dispatches reach their approved routes through Ply.
Ordinary chat follows the selected chat model. The task plan has its own operator entry
for the research lead, architecture contributor and specification writer.
Use an explicit assignment stage to select the existing route. Bind any manual choice
to an exact eligible model and preserve it across restart. Keep native credentials and
delivery receipts with the existing provider owner.

In the installed fixture, start with a rough product request and select research. Record
the provider and draft. Choose a different eligible contributor to review a design choice.
Send only the selected decisions and sources to the specification writer. Capture a short
follow-up before dispatch and show which revision the worker received. The writer's draft
needs the operator's existing plan approval before coding can start. Exercise a missing
route, a local-only destination, and a lost acknowledgement. Compare the actual sends
with the retained selections and verify that recovery observes the original operation.

Opus 5.5 High confirmed the controller currently requires an approved plan for every
dispatch. Add authority for a reviewed design brief scoped to an exact task revision.
Reuse the existing guarded prompt-only job, receipt and restart path. Keep design spending
separate from coding and keep design pins scoped to their assignment. Use one ordered route
table for the three roles. Independently owned read-only contributions may overlap within
their approved resource limits. A design assignment has no worktree write authority.

A specification proposal starts as private evidence. Applying its draft to the managed
checkout takes a separate operator action. The existing plan approval still binds the
actual specification and plan bytes for implementation. Qualify each native adapter
for its actual design role and account identity. A model choice that requires another
provider must have a corresponding qualified route.

The controller checkpoint now records a design approval for one operation, task revision,
role and data destination. It binds the reviewed brief, exact provider packet and selected
read-only route. Independent design assignments can overlap and debit one shared design
allowance. The task's Pause and Stop apply across those assignments and implementation.
Implementation keeps its own allowance and exact plan approval. The component fixture
reopens an uncertain design operation and reads its original result.

The installed archive passed `design/installed-guarded-assignments` for three separately
configured roles with an offline provider fixture. It refused a changed brief, a changed
routing file and a local-only destination before a send. It retained one submission and
one token receipt per role. The signed `surface/design-assignments` case exercised pinning,
confirmation and restart from the task plan. It reopened the original draft and its input
and output token counts. The design adapter review added verification for narrowed task
scope and old pending assignments.

The installed handoff test now forces a lost intent before acquisition and a lost
result after writing the draft. Retrying an uncommitted intent uses the same request.
Recovering the original saved bytes preserves the file's inode and modification time.
A separate plan approval binds the saved definition. The test refuses an expired task
revision and keeps the primary checkout untouched.
Opus 5.5 High found that a failed intent write could leave the old request unable
to retry. The revised save records the intent before taking a writer lease. The
follow-up reviewed exact retry, a busy checkout and a retired lease. The installed
test also holds the original owner alive between acquisition and write, then
reconciles its operation after exit.

Design allowance renewal requires its own preview and confirmation. The installed
test holds the last allowed assignment in flight, refuses renewal, then settles that
assignment and renews under the exact policy. It rejects altered terms and any dispatch
preview from the prior window. The controller cases `design/controller-renewal` and
`design/controller-renewal-expiry` also cover a queued or withdrawing assignment,
a pause or stop, and an operator revision between preview and renewal.
The signed background case confirms renewal, observes the lost document result,
recovers the original save and approves the saved plan without another file write.

The installed `live/design-claude` case passed with Claude Opus 5.5 High through
its subscription. Research, architecture and writing each received one reviewed
synthetic brief in a separate tool-free turn. The fixture recovered all three
original answers.
The installed `live/design-codex` case passed research, architecture and writing
through the isolated Sol High Fast subscription. It refused an unqualified role,
recorded the original usage for each assignment and saved the exact writing
answer in the managed checkout. The signed `surface/design-codex` case confirmed
the subscription label and reopened the same result after restart. A modified
result lost its evidence link. The installed coding-repair case also passed
with the same access-only authentication, and the design fixture confirmed
the saved account file was unchanged.

Coding proposal application now records the exact intent before taking the
writer lease. A failed intent write leaves the same sealed proposal ready to
retry. A refused acquisition can defer application once the resource registry
confirms that it issued no writer lease.
Ply can check the exact original application after the task advances to a newer
revision. If the original bytes cannot be verified, the runtime records an
unknown outcome and releases the settled writer. That observation carries no
authority to edit the new revision.

The signed `E11` case forced a failed intent write and a lost result after the
file changed. Ply applied the same sealed proposal on retry, then read the
original result with the file's inode and modification time intact. The
installed `loop/pipeline/local-proposal-recovery` case forced a competing writer
after the intent commit and recovered an interrupted application after an
amendment. An unsafe candidate read yielded an unknown outcome and released
the original writer. Storage upgrade waited for the pending application and
accepted the settled ledger.
Opus 5.5 High rechecked the recovery after amendment, late contention and
unreadable candidate. The follow-up identified a remaining acquisition refusal
case without a competing writer. The same no-lease proof now makes that case
retryable, and the installed fixture covers it.

## Tests to author at this checkpoint

| Group | Inputs and required observations |
| --- | --- |
| Steering component and store | Replay identical ID and content, reuse its ID with different text, submit two edits based on the same stale revision, undo only the last edit, and switch the selected task between compose and Send. Assert precise criteria, task and order, idempotent replay, explicit conflict and no unrelated mutation. An unanswered question or status request creates zero dispatches. |
| Route selector | Table-test stage, pin scope, named writer reviewing its own work, local-only access, exhausted budget and unauthorized paid fallback. Compare exact route/reason or explicit block. Rerunning the same check, a flaky check or an edited requirement cannot count as a second distinct failed candidate. Two comparable candidate failures in Auto trigger one permitted successor. A pin requires an explicit one-time override. |
| Native and direct adapter contracts | Try missing handles, identity mismatch, duplicate and delayed responses, ignored interrupt and surviving child writer. Compare actual external sends and effects with controller state. For direct tools, denied arguments cause zero tool invocations. For unobservable identity or settlement, retain the unknown state and its reservation. |
| Recovery integration | Kill the controller at the claim, send and acknowledgement cuts. Contend for the last budget slot from two processes. Retry recovery with a worker still writing. An eligible successor never shares a writable scope. No double debit, duplicate effect or leak of local-only prompt material. |
| Mid-task regression | Drive a multi-edit benchmark case through the production entry with a scripted disposition. Record effective criteria after each turn, the actual packet received by the next worker, and whether old receipts still apply. Repeat with a model unavailable. A valid amendment must still be possible. |
| Repair and feature pipeline | Make two different patches fail one independent assertion. Inject a disconnected runner separately. Only comparable candidate failures count toward escalation. Verify the successor's repair on the same criterion, then withhold the independent feature review and confirm the feature stays open. |

**Telemetry acceptance.** Once handoff works, compare frontier-only, fixed stage routing and local-first with bounded escalation on matching tasks and budgets. Include opaque native usage and unresolved items. Compare verified outcomes, time and total route use. In the task trace, verify per-model local and remote input/output subtotals, two overlapping checks and a replayed usage receipt. Repeat with session-only or missing usage. [Counting rules and fixtures](../../../specs/engine-harness-telemetry.md)

Exercise E23 and E25 at the controller boundary. Change criteria or authority on either side of dispatch and count writes independently. Require comparable failed candidates and a reviewer independent of the successful author. [Scenario register](../../../../tests/governed-journey/README.md)

**Checkpoint.** At completion, use the proposed selectors `npm run test:loop -- --component controller`, `npm run test:loop -- --contract native`, the corresponding direct contract, then `npm run test:loop -- --suite pipeline`. The pipeline register requires `green`, `escalate`, `lost-ack`, `control-race`, `stale-input`, `resource-scope`, `commit-failure`, `inconclusive`, `seal-settle`, `follow-up` and `whole-feature`, including the recovery variants. Keep the independent log through restart. Review the reconciled state and every unknown result. Earlier probes are warranted if the actual host's ability to interrupt or isolate a writer determines eligibility.

[Routing rules and effort](../../../specs/engine-model-routing.md) · [Control and recovery](../../../specs/engine-harness-control-loop.md) · [Mandatory faults and oracles](../../../specs/engine-harness-control-loop-testing.md)

### Combined regression for an edit arriving during escalation

Add a variant of `loop/pipeline/escalate` at the batch 2 checkpoint. Give a task four dispatches and a standing local pin. An operator adds two separate criteria for a sequence identifier and compression. The original reconnect criterion keeps its revision. Two distinct submitted candidates fail that original criterion under comparable conditions and consume two dispatches. The harness offers a one-time escalation. Then deliver these events in order.

1. Edit the first message at a stale task revision to remove compression. The controller rejects the stale write and returns the current revision. Reconcile it and apply the withdrawal once. The identifier stays required. Its passing evidence is reusable only if the candidate and all its relevant inputs and coverage still match. The two failures of the unaffected original criterion survive.
2. Replay the reconciled edit, first identically, then with different content under the same command ID. Assert no extra revision, budget debit or external call on exact replay, and an explicit conflict on changed content. The remaining allowance is two.
3. Authorize **Escalate once** and replay that authorization after reconnect. The external worker log shows one successor after the predecessor settles or is isolated. One dispatch remains. Require independent receipts on the current candidate, restore the standing pin after the one-time assignment, and block a conflicting pinned author from signing its own independent feature review.

Kill the controller immediately after the task intent commits and again after the lease is acquired but before it is bound. Inspect the independent registry and worker log before recovery. Expect zero sends and at most one lease for the operation. After recovery expect one binding and one eligible dispatch. Repeat in loop/controller/expired-grant and loop/controller/changed-session. Each refuses with a reason, zero sends and unchanged allowance. For a discovered command, the registered check adapter must distinguish an observed assertion failure from infrastructure failure. An unexplained nonzero exit is inconclusive. The fixture's exit 75 is specific to its runner.

Exercise the in-repository test variant in the [test architecture](../../../specs/engine-harness-control-loop-testing.md). A legitimately added regression must fail on the old candidate and pass on the repair. Changing an approved assertion requires check-owner review. Before adopting a decision model, freeze a separate unseen set outside its input, compare against deterministic routing under a declared latency and token budget, and require zero unauthorized actions plus improved decisions in the target role. The current small reserved set supports screening.


### Installed local proposal checkpoint

The packaged entry `loop/pipeline/local-proposal-installed` uses the selected local coding model. It tests exact assignment and interface admission, one dispatch, wrapper timing and token counts, and recovery against the sealed original request. It checks that the project file stays unchanged and that a paused controller can still observe its earlier call. The source recovery case also covers stale input after a lease was acquired and a definite pre-submit refusal. Both preserve the unused dispatch allowance. A missing native owner record remains an unresolved observation until the engine can prove the outcome.

The installed workload applies a sealed local proposal to a managed checkout. Its repeat-defect lane then dispatches a previously qualified native subscription, reopens the same attempt, applies the exact successor proposal and qualifies the result. The lane verifies hosted/local usage and blocks a changed packet, a disabled route and Auto under an active pin. A separate architecture or feature-review assignment remains required at the product milestone.


## Configurable coding recovery

The desktop settings keep the project opt-in separate from the ordered profiles. The accepted
defaults use Inkling with thinking off, then Inkling with thinking on, then Sol High Fast through
a qualified native subscription. The first requests 24,576 context tokens, allows 6,144
output tokens and has a 90-second deadline. The retry requests 26,624 context tokens,
allows 8,192 output tokens and has a 180-second deadline. Test that the retry can accept
the same required input as the first step. Test the ordinary default both with and without
saved routing settings so a host cannot fall back to the old 700-token screening budget.
The same full-file repair stopped at 4,096 and passed its independent check with the larger
allowance. The project can override the sequence. The operator can approve a single switch
while keeping their pin. A local generation-limit receipt retains usage and stays outside
the defect count. Reopen the host or observe the earlier failed check again after a truncated
thinking retry. Confirm that the same item still has two local dispatches and no hosted successor.
Show the exact requested limits next to observed use, including for
truncated calls, and leave the limits absent on older receipts. An optional lesson that
cannot fit leaves the approved input and answer allowance intact. Exercise the absence
of a delivery receipt for dropped advice in the
installed lesson journey. [Routing and budget contract](../../../specs/engine-model-routing.md#coding-recovery-settings-and-local-allowance)

The signed desktop exercised settings persistence across restart and verified an applied
Inkling candidate without a native account. The installed-governance recovery case used two
scripted local proposals and real independent checks, then completed and checked the actual
Sol High Fast subscription proposal. It also rejected hosted permission before send and at
apply. The synthetic native proof does not establish production account refresh or the value
of thinking on representative non-thinking failures. Keep those qualifications visible next
to the test receipts.

`live/route-capabilities` passed with the installed runtime and a qualified,
isolated native subscription. Sol reported the selected High effort and Fast
tier and returned the synthetic proposal. The old qualification refused the
changed account before a turn started. A separate private qualification for
the connected account passed. The test also rejects changes to the account,
effort, speed and project permission. [Run the capability case](../../../../tests/governed-journey/README.md#native-sol-repair)

`E05` passed in 81 seconds in signed Ply. The initial patch dropped a valid edit and the
thinking retry reversed the queue. Both candidates failed the same approved assertion.
Auto dispatched one scripted hosted repair within the original limit and deadline.
The repaired candidate passed the check and could reach the local destination only
after the independent review and approved build.

`E06` passed in 89 seconds on the same signed build. The original task pin held when
the operator declined the hosted proposal. The subsequent approval started one hosted
repair, and replaying that approval returned its original operation without another
dispatch. The task retained its allowance and completed through the local release path.

`E09` reproduced a misleading retry message on the signed app. With the wording fixed,
it passed in 36 seconds. The operator reopens the task after two different local
candidates fail the same check. Ply explains that the project disables hosted repair.
The policy keeps the original deadline and allowance, and the configured hosted route
records no repair invocation. [Run the recovery scenarios](../../../../tests/governed-journey/README.md#coding-recovery-under-auto-a-pin-and-local-only-policy)

Before broadening local coding beyond the bounded preview, replay representative failures of
the ordinary local step. Include larger source files, longer required interfaces and repairs
that need a long answer. Compare the current profile and a roomier one on the same approved
inputs and independent checks. Change one limit at a time. Test both a cold start
and a thinking retry after the ordinary profile leaves the model resident.
Record the requested and observed context, packet fit, output-limit stops,
timeouts, verified repairs and elapsed time.
Measure the thinking retry on cases where the ordinary profile returned a complete
proposal that failed an independent check. Keep preflight refusals and generation or
time limits visible as separate outcomes. Confirm that they cannot advance the sequence.
Keep the current ceiling when a larger allowance produces the same passing candidates
at comparable cost. Raise the relevant limit when matched runs show that extra room
recovers verified work often enough to justify the added wait.
Include a short answer under the roomier profile to check that the model stops when it finishes.
If full-file responses repeatedly consume the allowance on small edits, compare a bounded edit
format against the current worker on the same cases before adding broader budgets. Reuse the
13,809-byte delivery-policy fixture as a baseline. Its thinking retry hit both the current
8,192-token ceiling and an experimental 12,288-token ceiling with no usable proposal.
[Matched results](../../../research/2026-11-22-harness-model-trials.md#full-file-answer-headroom)

### Installed controller scenarios

The sealed 5.x package passed `loop/pipeline/stale-input`, `loop/pipeline/inconclusive`,
`loop/pipeline/whole-feature` and `loop/pipeline/follow-up`. The stale-input case kept
the original task and refused outdated check and dispatch evidence. Infrastructure
exit, a skipped assertion and contradictory checks left the stage open with spare
dispatch capacity. The whole-feature case applied and independently checked a repair
after two local defects. It required a separate feature review to finish that stage.
During the follow-up case, a hosted proposal was already in flight when the operator
changed a criterion. The original result settled under its original revision and
could no longer be applied. The operator approved the revised plan and resumed the
same task with its remaining allowance. The next local packet carried the amended
criterion and the repaired candidate passed the independent check.

- `loop/pipeline/commit-failure` fails the intent transaction before a native launch.
  It then rejects the acknowledgement while a confined command holds after writing.
  A fresh client observes the original command after interruption, settles its
  original lease and leaves the successor checkout untouched.
- `loop/pipeline/resource-scope` runs two separate clients with one dispatch remaining.
  An exclusive workspace lease holds both launches. The elected request uses the
  last slot after release. The hosted fixture records its actual input and launch
  arguments. The packet contains the approved source and interface and excludes a
  marker in the local check output, an untracked file and a link to an outside file.
  The hosted proposal passes the original independent check after apply.
- `loop/pipeline/seal-settle` recovers an original check after the client dies with
  its candidate already sealed. It retries the settlement and stage transactions
  against the original receipts, producing one verified-stage event. A separate
  run kills the workflow owner while the writer remains alive. The real sandbox
  rejects writes to the sealed evidence and successor checkout. The controller holds
  the original lease and dispatch allowance past the original deadline while the
  outcome remains unknown.

The pinned escalation variant withdraws an unrelated requirement after two
independently failing local candidates. The engine checks the original receipts against
the same approved plan, active prerequisite criteria, checkout, candidate, runner
policy and reported inputs. It reuses those failures for routing with their original
revision and sends the successor the current approved requirements. It requires
explicit approval for the new packet and records the original source of the
handoff. The repair must pass native checks before feature review. The installed
checkpoint also covers an active pin that conflicts with independent review.

The thirteen controller cases passed together on the rebuilt, sealed 5.x package.
The three retained-evidence guard cases also passed individually. They cover a
changed linked criterion, a single earlier failure, and a later verdict on the
same candidate. The later verdict blocked an already confirmed request before
the provider was called and preserved the remaining allowance. The Batch 1
controller group passed on the same archive.
