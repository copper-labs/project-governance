---
id: spec.engine-harness-telemetry
title: Measuring task health and harness performance
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Two local views tie task progress, route use and verification to existing owner records.
---

# Measuring task health and harness performance

The operator needs to know what a task is waiting for and whether the workflow produces verified work at an acceptable cost. Provide two local views using one read-only query path. The IDE displays the result and the experiment runner can export the same summary as JSON. Build fields as the corresponding workflow ships.

## What the operator sees

| View | Read from the owning records | Result |
| --- | --- | --- |
| One task | Task ID and revision, approved plan item, committed stage and transition times, attempt and assigned route, candidate identity, check definition/run, required coverage and verdict. | Show current stage, last confirmed progress, waiting reason, most recent attempt and next permitted action. Distinguish an assertion failure from a runner that could not execute. Show the candidate and revision each result covers. |
| One project | Join task and check records by stable references. Group by declared plan stage, route policy and runtime version. Use task class only if the plan owner or frozen fixture supplies it. Otherwise show “unclassified.” | Show all started and one current outcome per item. Break down verification history and reasons for waiting separately. Show the reporting window, cutoff, sample counts and missing coverage. Drill down to contributing tasks within the same authorized scope. |

Read the existing [local telemetry projection](../../components/engine/src/telemetry-projection.ts), [check summaries](../../components/engine/src/check-telemetry.ts) and [provider observations](../../components/engine/src/provider-telemetry.ts) where available. Task state, permission, verification and release decisions stay with their current owners. Add a missing stable reference at the owner that knows both ends of a link. Count entities by (owner, stable entity ID) and deduplicate observations by (owner, record ID, immutable owner revision or sequence). Compare the owner's canonical payload digest, or its schema-normalized fields when it supplies no digest. Equivalent field ordering or JSON whitespace is an identical replay and has no effect. A later authoritative revision can settle an earlier inconclusive observation for the same entity. A different payload at the same observation key is a conflict. Retain references to both, flag it and withhold the affected value until the owner resolves it. A missing receipt after transport loss does not settle an operation.

At Batch 1 kickoff, trace one real task revision and plan item through the controller's attempt ID, candidate manifest and verification owner's check-run ID and bound verdict. Record the actual join keys and any missing link. Add only missing references to the owning interfaces. Use operator command IDs in Batch 2, lesson delivery and use references in Batch 3, and update and release operation IDs in Batch 4. A mutable timestamp alone cannot order conflicting records. Missing or expired telemetry leaves the affected measure unknown. Opening a report never triggers dispatch or a model call.

## Expand a task to see time and tokens

**Accepted for 5.x on November 21, 2026.** The expandable trace is required in the operator’s task view. Include every workflow step the harness observes for that task. Show a provider session as a single step when the provider exposes only session-level evidence.

In the task view, expand a stage to see its worker attempts, model requests the adapter can observe, and checks. Show the parent operation, elapsed time, status, actual model when known, inference location and reported input/output tokens. Use existing IDs, start/finish observations and usage receipts. Add a parent reference only at a handoff that lacks one. Build the tree on demand. A missing parent leaves a visible unlinked operation. Per-function profiling and token-by-token events are outside this view.

Research, architecture and writing assignments before plan approval are grouped by
their original task revision and role. The trace binds the reviewed brief's identity,
the controller settlement and the original provider observation. It displays the model,
requested effort, speed when reported, elapsed time and available tokens. Work awaiting
a result remains visible with its controller status. An assignment that never ran adds
zero attempts to the total. Reopening or replaying the assignment leaves its totals
unchanged. Briefs, answers and account details stay with their private owners.

For a settled local coding call with its retained request, show the requested context, output ceiling and inference timeout beside actual usage. A ceiling and actual usage answer different questions. Earlier observations without the requested limits keep their original usage and duration.

- **Time.** Use elapsed wall time for the task and measured durations for its children. Show parallel children as overlapping. Show queue or operator wait only when the harness observed those boundaries. An opaque worker session can include inference, tool execution and waits. Label its duration as session elapsed. A running step shows elapsed so far.
- **Tokens.** Group by observed model and where inference ran: on this machine, remote, or unknown. A remote server running open weights counts as remote. A local proxy alone cannot establish where inference ran. Keep input and output separate and identify provider-reported cache or reasoning subsets. Sum each attributable usage record once, including failed attempts. Where a session supplies an aggregate and a model breakdown, use the aggregate for its total and the breakdown for attribution. Where only a session total exists, show it at that level and leave the per-model split unknown. Label partial coverage and exclude cumulative account counters from attributed totals.
- **Acceptance.** Batch 1 shows one task with an attempt and a timed check. In Batch 2 use a local worker, a remote review, two overlapping checks and one replayed usage receipt. Verify the task wall time, local and remote token subtotals, and that replay leaves them unchanged. Repeat with session-only usage and with missing usage. The display must expose the limit in each case.

The task clock starts at the first committed revision and stops at the start
of the current terminal status. A later revision that preserves that status
keeps the same endpoint. A task reopened for more work still measures wall time from
its original creation, including the closed interval. Check wall time spans the first timed start through
the last timed finish. It includes gaps between runs. Overlap counts each
interval with two or more live checks once. A running check requires a live
owner whose process identity matches its run record.

Native session totals retain the provider's input and output accounting.
Provider-reported cache counts appear separately on the session. A reported
model breakdown remains distinct from the session total. An unreadable
breakdown leaves valid session totals available and marks coverage incomplete.

### Governance stages around the harness trace

**Accepted for 5.x on November 21, 2026.** The task trace opens with the declared governance stages in order. Each stage expands into the harness work it governed. For each stage, show the applicable requirement or rule, its revision, the owner's recorded decision and reason, and the evidence used. Expand the stage to see its harness assignments, model calls, builds, checks and reviews. Keep admission and final verdict as separate events so an operator can see what authorized work and what established completion. A refused admission can appear with its reason and zero dispatches. Missing evidence leaves an outstanding decision visible.

Group rows using recorded task, stage and assignment bindings. Plans can loop back to the same stage. Preserve each visit and its original revision. A check used by two decisions appears once as an execution with links from both decisions. Unbound activity remains visible at task level. The harness continues to own execution, and the existing governance and release owners supply their verdicts.

The desktop reads the approval for each task revision and follows the order
in which the approved batch first declares its stages. The check and review
owners supply separate admission and verdict records. A verification links
to the original check run and, when required, the original independent review.
Release approval links to the stage verdicts it used. Its destination receipt
confirms delivery separately. Earlier release records can show the retained
aggregate fingerprint. New approvals retain the individual verdict IDs.

When the owner accepts earlier proof, link to the original check run and display the recorded reason it still applies. When an input change or freshness rule requires another run, show that reason and the new run. A stage duration includes elapsed work and waits. Attribute governance overhead only to separately measured decision evaluation. Count each execution and its tokens once, regardless of how many stages cite it. Historical proof contributes no new worker time or tokens. [Proof reuse rules](engine-work-batch-admission.md)

## Measures and counting rules

1. **Work completed.** Freeze the cohort of distinct plan items first started within the reporting window. For a closed reporting window, require the cutoff at or after its end. Read the governing owners' committed state at that cutoff. Classify each item once as verified, open, cancelled or closed unverified. A blocked item is open with a waiting reason. A later committed cancellation or reopening changes the current outcome and preserves earlier verification in history. A missing or contradictory owner state goes in a separate unknown count. The counts sum to all started. Show verified items divided by all started beside the counts. Telemetry reads the bound verification verdict. It never recomputes acceptance from green checks. Among currently verified items distinguish first submission verified on unchanged criteria, verified after an evidenced repair, and verified after a criteria change or other/unknown history. Give criteria change precedence and preserve any repair details. A change of requirements alone must never inflate the repair count.
2. **Routing and effort.** For each attempt retain the requested route, actual route or unknown, access path, pin or Auto, and reason for retry, fallback or escalation. Show local first-pass, local retry success, frontier-assisted success and unresolved local-first items. Count all confirmed frontier calls for the cohort, including unsuccessful work, divided by verified items. Display the fraction of assignments with observable call counts. A subscription session can contain an unknown number of model calls. Report observable frontier assignments separately and withhold a complete call ratio when counts are incomplete. A zero denominator is undefined. Keep reported per-attempt tokens, directly reported spend and local worker elapsed time in their original units with coverage per measure. Never attribute cumulative account totals to a task.
3. **Time and operator effort.** Report median elapsed time among verified items, measured from item start to the verdict that currently qualifies it. Label that population and show unresolved counts and item ages. For a paired experiment, predeclare the same observation horizon H for both arms of each task and measure all outcomes and resource use through start + H. Only include matched pairs for which H has elapsed on both arms. Show excluded immature pairs explicitly. A mature item unfinished at H stays in the denominator. Choose H in the experiment manifest from the task budget. The live operations view simply shows the actual cutoff. Show the age and waiting reason of unresolved work. Count distinct committed operator interventions such as a requested clarification answered, an escalation override or a manual recovery. Display time awaiting the operator when both transition boundaries are known.
4. **Learning.** Follow the [Groundkeeper counting rules](engine-groundkeeper.md#how-usage-is-counted) for each exact lesson revision. Show delivered tasks, observed use, last observed use, coverage and independent outcomes. A causal claim requires paired held-out trials with and without the lesson. [Learning experiment](engine-learning-graph.md)
5. **Updates and release.** Show selected runtime, last confirmed transition, pending operation and age of any unresolved acknowledgement from the [update journal](engine-desktop-updates.md) or release owner. A replay of an acknowledgement must leave the operation count unchanged.

## Privacy, experiments and acceptance

Scope each query to the local operator's authorized project. Serialize JSON from an explicit field allowlist of project-scoped opaque references, timestamps, numeric measures, enumerated states and validated version identities. Drop undeclared fields and mark malformed values unknown. The IDE can resolve an authorized title locally for drill-down. Titles, free-form reasons and diagnostics never enter the export. Keep the experiment manifest separate and join by an opaque trial reference. Exclude prompts, transcripts, source code, tool output, paths, account IDs and credentials from the summary and export. Keep raw conversations under existing local retention. Use existing bounded reads and retention. Show incomplete coverage when reads truncate. Use an on-demand report with no additional collector, hosted service or graph dependency.

Only experiment runs add a scenario/trial ID, variant and pinned configuration reference. Record the dataset, model and effort, runtime and policy versions, budget and hardware in the experiment manifest. Attach the independent grader's outcome by trial ID. Ordinary project activity needs no experiment metadata.

### Project work view

Ply reads one reporting window from the enrolled project's application store. The read takes a
SQLite snapshot at the requested cutoff. Started plan items retain their first dispatch or
check submission. A declared check can be the first observable work on a manual implementation
item. The report labels that start basis. A check submission and the implementation it
verifies are distinct planned items. Execution and usage measures count the original operation
once even when both items cite it.

A check passing by itself leaves the stage verdict open. The report counts verification only
when the stage owner binds every applicable check to one approval and candidate. Reapproving
an unchanged batch preserves its earlier verdict in the report if its requirements remain
unchanged and no newer check decision supersedes it. A changed definition breaks that link,
even if a subsequent approval restores the old definition. This report never grants permission
to dispatch, verify or release. Historical approvals that lack item relationships can leave an
outcome unknown.
The report marks bounded or unreadable histories as partial and withholds the verification share
when the cohort is incomplete. The project view groups by the runtime version recorded at the
first approval. A version absent from that record stays unrecorded.

The copied JSON contains opaque task and item references, fixed labels and measures. Ply resolves
chat titles for drill-down inside the selected project. Titles and chat links stay outside the
export. No report action starts a check, graph operation or model call.

Project usage uses the same normalized model observations as the task trace. Each reported
model observation must match a settled dispatch for a cohort item. Dispatched frontier call
counts exclude the host chat session. An opaque subscription assignment leaves the call count
unknown, as does an empty cohort. The display shows input and output separately and labels
incomplete usage. A proposal contributes to verification when its exact applied file identity
appears in the qualifying check evidence. This credits the matching contribution to the checked
candidate. The first-attempt and retry counts follow the same implementation item across plan
reapprovals.

Operator and release totals cover task events from the first cohort item until the first item on
that task in a later cohort, or the report cutoff when there is no later item. The report flags
the shortened interval as partial. Operator totals cover committed controls, amendments and
distinct escalation authorizations. Observed waiting time requires both status transitions in
the interval. A release intent counts in its original cohort and can reconcile against the
original destination result at any time through the report cutoff.

During a deferred store update, Project Work shows the active runtime's recovery phase even
if the predecessor cannot provide a project report. Missing history stays unavailable. The
release view still reads the original operation from its owner. After reconciliation and a
successful restart, Project Work reads the migrated store and clears the recovery notice.

Run `npm run test:loop -- --case routing/matched-policy-fixtures` for the deterministic three-policy
comparison. The [comparison runner](../research/task-steering-suite/routing-comparison.mjs) also
accepts a local version-1 JSON manifest of recorded arms. Each matched trial pins its fixture
and budget digests. Every arm carries its own start, a project report ending at start plus the
frozen horizon, and an independent grading receipt when available. The runner excludes a trial
until all arms have reached the horizon. An empty or partial cohort leaves an ungraded outcome
unknown and contributes no usage metrics. Missing grades in mature trials remain in the denominator.
A model usage total contributes only when the arm has complete model observation coverage.
An incomplete usage receipt leaves an independently graded outcome intact.

Groundkeeper can copy the completed lesson usage review for the selected project as
versioned JSON. The snapshot carries the reporting window, owner positions, exact lesson
revisions, delivery and observed-use counts, and independent check outcomes. It uses
the same bounded delivery-gap rows as the on-screen review. It marks a capped or
incomplete snapshot as partial. The export makes no model calls.

| Batch | Acceptance example |
| --- | --- |
| 1 | Close the IDE during a real check, reopen, and replay its terminal receipt twice. Recover the exact task, candidate and check with one attempt and one verdict. An unavailable runner first reads inconclusive. A later authoritative terminal record settles it. Reordered fields with identical values count once. Conflicting normalized values at the same owner revision produce an unknown. Seed a private marker in the prompt, path, title, check name, branch, diagnostic and free-text reason. Inspect the export for leaks. Force a truncated read and require incomplete coverage. Opening either view produces zero dispatches or model calls. |
| 2 | Compare frontier-only, stage routing and local-first with bounded escalation on identical tasks and handoffs. Include an unsuccessful frontier attempt, a native session with opaque call counts, an unanswered clarification and a cancelled item. Verify denominators, coverage, elapsed time and reasons. Independently test a changed criterion with no repair, verify-then-cancel, an item started before the window, a blocked open item and a pair too young for H. |
| 3 | Replay duplicate delivery and use receipts across restart. Confirm the project summary agrees with Groundkeeper at the same cutoff and preserves unknown visibility. |
| 4 | Lose a release acknowledgement and interrupt a desktop update. Reopen, observe the unresolved operation and reconcile it once. Compare the report with the independent destination and journal. |

## Design review

Opus 5.5 reviewed the draft at high effort and rechecked the revisions on November 21, 2026. All four findings closed. The changes covered exclusive outcome counts, equal observation time, replay and later corrections, and an explicit export field list. A changed requirement has its own verification history. Count a repair only when the evidence identifies one. The recheck also aligned the replay test with normalized payload equality.
