---
id: plan.harness-delivery-learning
title: Batch 3 — Verified learning and Groundkeeper
type: exec-plan
status: completed
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Turn the verified repair into retrievable local advice and independently monitor its evidence.
---

# Batch 3 · Verified learning and Groundkeeper

**Exit demonstration.** A new task encounters a replay bug with different wording. Its worker receives the applicable, owner-activated lesson from the earlier repair. The operator can see the earlier failed and passing checks, whether the new worker received the lesson, whether its actions show use, and what the new check found. [Master plan](../2026-11-21-development-harness.md)

## Next work on adjacent recall and recurring failures

The [learning feedback implementation plan](../../active/2026-11-25-learning-feedback.md) tracks current delivery and qualification for this work.

1. **Connect Groundkeeper.** Feed assignment, disposition and independent-check receipts into the existing local sweep. Verify zero-delivery cases, late evidence and restart on the installed service. Start with its owner review queue and notifications off.
2. **Shadow the first brief and changed findings.** First add the exhaustive direct-cue control and event-scoped cases to the source replay. Exercise the installed path with structured observations, a compact decision record and zero worker deliveries. Compare direct cues alone with the same cues plus words and bounded graph links. Inspect why any useful lesson fell out.
3. **Choose the cheapest search that earns a worker trial.** Freeze a time- and lineage-separated field holdout and decision limits. Score local EmbeddingGemma 2 against the cheap controls offline. Screenshots, an approximate index or a database change each need evidence of incremental value or an observed device limit.
4. **Pilot one optional diagnostic.** Inspect actual worker packets, revocation and recovery first. Compare ordinary work, exact advice and the qualifying adjacent path under the same constraints. Widen only on better independently verified outcomes within the agreed harm and cost bounds. [Evaluation and stop decisions](../../../specs/engine-learning-feedback-loop.md#how-we-decide-whether-to-use-it)

## Build together

Extend the batch 1 projection with attempts, candidate inputs, repair links, evidence and versioned lessons. Use the [graph vocabulary](../../../specs/engine-learning-graph-model.md) and [provider-neutral port](../../../specs/engine-learning-graph-port.md). Governance owns activation, scope and withdrawal. Compare the failed and passing evidence on the same criterion before proposing a technical lesson. A reviewer can narrow when it applies and record counterexamples.

Query only current, authorized, compatible advice during packet preparation. Record the exact delivered revision. Groundkeeper runs locally in the background with incremental reads and periodic bounded sweeps. Compare projections against independent owner records, retain checkpoints across restart and route supported findings to an authorized owner. Keep the worker path functional while the graph is down.

## Tests to author at this checkpoint

| Named case | Arrangement and action | Observable result |
| --- | --- | --- |
| `graph/contract-replay` | Use a trusted writer and a scoped reader. Send duplicate, out-of-order, conflicting and withdrawn events. Ask for an unauthorized edge and cancel an in-flight bounded lookup. | Stable event identity, explicit conflict or gap, no revived withdrawal or hidden endpoint, bounded cancellation. Run the same contract for every supported adapter. |
| `graph/rebuild-generation` and `graph/recover-lost-projection` | Interrupt a replacement, force stale native checkpoint tokens, and restore a projection whose native position is behind its durable ledger acknowledgement. | Only the complete replacement becomes active. A failed two-checkpoint commit changes neither slot. Restart resumes the bounded replay, and the new generation accepts later events. |
| `groundkeeper/recurring-hotspots` | On each recurring sweep, start from assigned tasks and failed checks, including tasks with zero lesson deliveries. Age an open failure, close one without proof, verify another after several retries and deliver a late passing receipt. | One durable owner-review item per affected area and scope, with distinct-task counts, coverage, separate unresolved and high-retry counts, historical lookup evidence and closure or recurrence on recheck. The source replay exercises the counting rules. Periodic desktop integration and owner-visible findings remain scheduled delivery work. [Recurring sweep](../../../specs/engine-groundkeeper.md#recurring-review-of-unresolved-failures-and-retry-hotspots) |
| `learning/recall-replay` | Replay labeled briefs and changed findings against the same historical library. Compare lexical, check-linked and local vector search. | Report useful leads, wrong leads and correct abstentions. Exercise context limits, hidden neighbors and misleading screenshots. Run the [replay suite](../../../../tests/learning-feedback/README.md) before the independent field pilot. |
| `learning/repair-pair` | Compare two sealed candidates under the same check revision. Then substitute a changed test, missing input snapshot or a skipped run. | Only the evidenced pair supports a verified repair. Weaker pairs remain historical. A candidate lesson stays out of prompts until activated. |
| `learning/transfer` | Fresh task, paraphrased trigger, compatible environment. Repeat with identical words in an incompatible environment, then withdraw the lesson before handoff. | Exact active revision delivered only in scope. A later handoff excludes the withdrawn advice and exposes the affected plan for review. An operator can inspect the original evidence. |
| `groundkeeper/use-gap` | Seed 500 distinct delivered tasks, one observed action, 499 hidden actions. Replay events, resume a task, deliver late evidence at its original timestamp and restrict the viewer. | One observed use initially, 499 unknown; retries cannot inflate distinct counts. Recompute as of each cutoff. Last-use time and totals reflect only visible evidence. Outcomes include failed uses. |
| `groundkeeper/integrity` | Drop an edge, point a check at the wrong candidate, lag a projection and restart mid-sweep while new work arrives. | Confirmed mismatches produce one open finding per issue. Lag stays pending. With six eligible records and two per sweep turn, each is visited within three completed turns. |
| `groundkeeper/lesson-evidence` | Record a comparable result that contradicts an active lesson's original repair. Run an earlier pinned report and a report with a changed environment. | The current review includes both check references even with zero deliveries. The earlier report stays reproducible. A result from a different environment does not establish a contradiction. |
| `pipeline/learn-after-repair` | Disable the graph during batch 2's repair. Restart and catch up twice; open a fresh task and inspect the actual worker packet. Seed a raw transcript marker. | Original verification survives; one evidenced lesson is available after activation. Output and shareable structured projection omit the marker. Raw local history remains under host retention. |

**Telemetry acceptance.** Compare the project report and Groundkeeper at the same cutoff. Replay delivery and use receipts and retain the visibility denominator. Measure transfer using the paired unseen-task experiment below. [Counting rules and fixtures](../../../specs/engine-harness-telemetry.md)

Exercise E22 and E24 with the actual local adapter. Force withdrawal between retrieval and dispatch, out-of-order events, generation conflicts, protected neighbours and a lagging Groundkeeper sweep. Recheck the actual packet and immutable reporting cutoff. [Scenario register](../../../../tests/governed-journey/README.md)

Current 5.x lesson delivery uses the direct proposal packet. Native subscription repairs
use isolated prompt-only sessions. Before qualifying lesson delivery to a continuing
native session, exercise the retraction and fresh context path for that session.

**Checkpoint.** Add these cases to the existing Node runner. At batch completion run each named group through the proposed `npm run test:loop -- --case <id>`, then replay `loop/pipeline/escalate` and `loop/pipeline/whole-feature` against the enabled local adapter. Review a lesson, its source receipts and a Groundkeeper finding from the same run. Keep capability results specific to the adapter exercised. An adapter that cannot preserve ordered withdrawals must be resolved before delivering advice.

To evaluate *improvement*, freeze a lesson, consumer model and unseen task variants. Pair runs with and without advice under comparable budgets. Compare verified solutions, repeat errors, total cost and regressions. Record insufficient evidence where appropriate. Successful projection, retrieval or one successful repair alone cannot establish a benefit.

[Learning requirements](../../../prds/learning-from-repairs.md) · [Repair evidence](../../../specs/engine-repair-evidence.md) · [Groundkeeper](../../../specs/engine-groundkeeper.md)

Before accepting the local adapter, run the packaged, windows-closed and restart fixture in the [graph port](../../../specs/engine-learning-graph-port.md#rust-adapter-investigation). Run learning/transfer through the harness command entry with the IDE closed. Read the delivery receipt from the harness and verify the actual packet independently.

### Installed repair-to-lesson checkpoint

`pipeline/learn-after-repair` uses the queue-replay release fixture, the installed Governance
API and the native Rust Mnemos owner from the signed Ply preview. Scripted workers keep the
repair and the review repeatable. The native graph owner closes before escalation. Governance
retains the verified repair and releases the checked package while projection is unavailable.
After reopening, every pending projection reaches its original position once.

A fresh task uses different words and reproduces the same ordering defect under the same
interface. The inactive draft yields no match. After approval, acknowledgment and another
graph restart, a lookup returns the exact active revision. The fixture checks the actual
worker packet and distinguishes one delivery from one independently observed use. The
raw follow-up marker stays in the local ledger. Graph projection and the worker packet omit it.
Groundkeeper reports no open integrity findings on the recovered fixture.

Run `npm run test:loop -- --case pipeline/learn-after-repair` with `DESKTOP_NEW_SELECTION`,
`GOVERNANCE_TEST_MNEMOS_OWNER`, `GOVERNANCE_TEST_MNEMOS_OWNER_DIGEST` and a fresh lowercase UUID in
`GOVERNANCE_TEST_MNEMOS_DISPOSABLE_INSTALLATION`. Generate it with
`node -p 'require("node:crypto").randomUUID()'`. This checks integration and evidence. The
paired model trial above measures improvement on unseen tasks.

The three remaining adapter cases use the same disposable setup and installed entry.
Run `npm run test:loop -- --case learning/repair-pair`,
`npm run test:loop -- --case learning/transfer` and
`npm run test:loop -- --case groundkeeper/use-gap` with the same variables.
Give concurrent runs separate disposable installation IDs. The grouped adapter entry
runs its test files serially so the same native graph owner is released between files.

- `learning/repair-pair` rejected a changed checker, a different qualified check,
  a skipped assertion and missing or replaced source. A real worker packet omitted the
  inactive draft. The exact recorded repair remained available after source removal.
- `learning/transfer` delivered the active revision for a paraphrased task. The same
  words with a changed interface produced no advice. A subsequent withdrawal kept the
  prepared lesson out of the worker packet even while the graph still held the match.
  The task trace identified the affected item. A generation cutoff counted one delivery
  with use unconfirmed. Loss of the original authorization kept the native result
  readable and left delivery unconfirmed.
- `groundkeeper/use-gap` returned 500 distinct delivered tasks and one observed use.
  The restricted test view withheld 499 other action receipts. The installed report
  reproduced the earlier counts after reopening and retained a later independent failure.

The three cases passed individually. The combined Batch 3 adapter checkpoint then
passed all six cases with the same sealed archive and native graph owner. The original
repair-to-release replay, signed background lesson workflow, and greenfield installation
also passed. The [whole workflow checkpoint](04-whole-workflow.md) records the
installed release and lesson reuse journeys.

### Operator review and activation in Ply

Ply's task plan can show the comparable failed and passing runs for the applied proposal.
The operator authors a lesson, edits or dismisses the draft, and activates the inspected
revision. They can later withdraw it from the same task. Governance owns every draft and
decision. The graph receives only acknowledged active revisions and withdrawals.

The signed background journey covers a real local repair and independent check, a full
Ply restart with the draft saved, an edit, activation and withdrawal. The installed native
graph variant exercises a crash between the activation decision and its acknowledgment.
It finishes acknowledgment using the original repair evidence after the task changes,
and verifies the exact delivered revision in a later worker's receipt and packet.

The signed background case also replaces an active revision. The native graph case
keeps the earlier revision available while a replacement is drafted, dismissed or waiting
for acknowledgment. After acknowledgment it refuses a stale graph match at preparation
and checks that an already prepared proposal omits the old advice at dispatch. One outbox
batch retires the earlier node and adds the replacement. The next worker receives the
replacement's exact wording. Groundkeeper reproduces the earlier report at its pinned
position and marks that revision superseded in the later view. Withdrawing during a
pending activation also blocks a late acknowledgment.

**Inspect repair evidence** shows the original failed and passing source snapshots under
the same check definition. The preview uses the check runner's retained payload and
refuses a missing or replaced snapshot. Its checks keep a private marker out of the
packet even when it appears in a follow-up and a native checker message.

The operator can author wording or request an advisory review from the inspected evidence.
An independently enabled project route identifies the hosted reviewer. Exercise a changed
snapshot or route between preview and approval, an unsent request reopened after the route
changes, and a changed source snapshot or admission before claim. Exercise concurrent
approval of one request, an editable suggestion and an abstention. Verify replay uses the original receipt,
the review leaves the normal dispatch count intact, and the operator must still save and
activate the wording. The installed repair-to-lesson checkpoint exercises the scripted
transport. The signed background lesson journey takes a qualified subscription route for
the synthetic fixture when `PLY_UI_LESSON_REVIEW_POLICY` is present.

The installed checkpoint passed with the Rust-backed graph and the scripted prompt-only
transport. Changed route bytes, a missing snapshot or a changed grant withdrew the
unsent review after reopening. Concurrent approvals produced one provider invocation.
The next task exercised abstention. The signed background Ply journey used a live
Opus 5.5 High subscription on a disposable repair and recovered the lesson after
restarting. Opus also checked the launch guard and confirmed the revised refusal behavior.
[Learning requirements](../../../prds/learning-from-repairs.md)
