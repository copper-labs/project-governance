---
id: spec.engine-groundkeeper
title: Groundkeeper
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-25
summary: Defines the local background quality loop for saved lessons, their supporting evidence and use across tasks.
---

# Groundkeeper

Groundkeeper helps an operator answer four questions. Does the graph agree with the original evidence? Does a saved lesson still apply? What happened on tasks that received it? Where do failures stay open or recur across tasks, including tasks that received no advice? This draft specifies local behavior. The [learning architecture](engine-learning-graph.md) owns lesson eligibility, delivery and withdrawal.

## System view

```mermaid
flowchart LR
    G[Governance] -->|Authorized lesson revision| H[Harness dispatch]
    H -->|Advice for one attempt| W[Worker and runner]
    G -->|Owner records| K[Groundkeeper]
    A[Local graph adapter] -->|Scoped records and positions| K
    H -->|Delivery receipts| K
    W -->|Action and check receipts| K
    K -->|Findings| G
    G -->|Authorized finding| O[Operator]
    O -->|Disposition or correction| G
```

## Component view

These are responsibilities inside the local service. They can share one process. The service reads through the existing graph port and writes findings through governance.

```mermaid
flowchart TD
    E[Committed changes] --> S[Scheduler]
    T[Rotating sweep] --> S
    S <-->|Resume positions and pending work| P[(Local harness state)]
    S -->|Project, revision and cutoff| R[Scoped evidence reader]
    A[Graph port and owner records] --> R
    D[Dispatch, action and check receipts] --> R
    R --> C[Compare claims with evidence]
    R --> U[Count delivery, use and outcomes]
    C --> F[Record or update a finding]
    U --> V[Build authorized usage view]
    F --> G[(Local governance findings)]
    G --> O[Owner review]
    V --> O
```

[Standalone architecture diagram](figures/engine-groundkeeper.svg)

## Who does what

| Participant | Responsibility |
| --- | --- |
| Governance and the record owners | Keep approved lesson revisions, dispositions, original evidence and access scope. A trusted operator approves, narrows or withdraws advice through governance. |
| Harness, workers and check runners | The harness checks current authority at dispatch and records the lesson revision it sent to an attempt. Action and check receipts supply evidence of what happened on the receiving task. |
| Local graph adapter | The existing writer projects owner records. The adapter supplies bounded, authorized reads and reports how far it has caught up. The same contract applies to a local Mnemos instance or another backend. [Graph port](engine-learning-graph-port.md) |
| Groundkeeper | Reads those sources, compares them and gives the responsible owner a finding with evidence. It derives usage totals from receipts. A finding can lead the owner to change a lesson, its selection rule, or how the harness records an action. |

## When the loop runs

The service runs on the developer's machine while the local harness service is up, including between tasks and with the IDE closed. A committed change to a lesson, relevant dependency, delivery, action or check wakes it. It processes a bounded batch and sleeps when there is no work. Reserve a rotating sweep turn in each operating period. Change-driven work cannot consume those slots, so a busy project still checks quiet lessons. Routine comparisons require no model call.

Use existing durable owner events or receipts to resume after sleep, outage or restart. Save local progress for each authorized project and source only after recording the batch's findings and any work to revisit. Track the rotating sweep's place separately. Recheck a pending comparison when the graph reaches its required source positions. Revisit unknowns when supporting data or access changes, or on a later sweep with bounded retries. Retrying a batch must produce the same finding for the same comparison and must count each receipt once. A wake-up is only a hint to read committed records. A delayed checker cannot delay an authoritative withdrawal. Dispatch always checks current eligibility before sending advice.

## What it checks

| Check | How Groundkeeper decides |
| --- | --- |
| Graph integrity | Select expected records from an authorized owner at a fixed cutoff. Compare them with the graph at a comparable source position. Also follow graph claims back to their owners. Compare revision, subject, relation and candidate. A stage can point to a real test run on the wrong candidate. |
| Lesson accuracy | Compare the scope of the claim with the test's inputs, environment and actual result. A changed dependency can prompt the owner to request a targeted recheck through the existing authorized runner. Contradictory evidence or an overbroad explanation goes to the owner. A past pass stays attached to the environment in which it happened. |
| Delivery after a correction | Compare the exact advice supplied with the authoritative decision for that dispatch. The harness binds the eligibility decision and governance position to the committed dispatch authorization, then links the actual send receipt to that authorization. Governance orders that authorization against withdrawals. A stale preflight read cannot authorize a later dispatch. If the harness cannot establish that order, report unknown. A prior delivery remains historical. If an open attempt copied withdrawn advice into a plan, follow the existing affected-work review and fresh-context rules before the next governed handoff. [Withdrawal example](../research/2026-11-21-agent-memory-integrity.md#a-worked-example) |
| Recurring unresolved failures and retry hotspots | Revisit aged failures and areas with repeat mistakes, including zero-delivery tasks. Compare eligible past repairs with the actual lookup and worker evidence. [Scope, counting and owner follow-up](#recurring-review-of-unresolved-failures-and-retry-hotspots) |
| Delivery and observed use | Compare delivery, application and independent outcomes for the same lesson revision and group of tasks. Investigate unusual gaps, including whether the harness can see the relevant action. |

Report a **match** for the fields actually checked. Report a **mismatch** for a contradiction, or a missing expected record when the read is complete, authorized and comparable at the cutoff. **Pending** requires positive evidence of projection lag. **Unknown** covers incomplete or inaccessible evidence and unsupported comparisons. A bounded sample reports its coverage. The proposed graph port requires per-source positions and a safe reason for incomplete reads. [Graph port read contract](engine-learning-graph-port.md#interface) The checker also needs authorized owner records at a comparable cutoff. If either side cannot establish completeness at that cutoff, the comparison stays unknown. The bounds and storage capabilities need qualification on each adapter.

## How usage is counted

Select one authorized project scope, one exact lesson revision, a delivery period and a report cutoff. Use the distinct tasks that received that revision during the period as the denominator. Freeze both the event-time cutoff and each input source's committed position. Include only evidence available at those positions for events through the cutoff. A late receipt can change a new report at later source positions. The same cutoffs and visibility must reproduce the old counts. Follow the delivering attempt when grouping by worker class. A task that receives the lesson in two classes appears in both groups and once in the project total.

| Measure | Counting rule |
| --- | --- |
| Delivered | Count a task once when the harness records sending the revision. A search match or planned dispatch does not count. |
| Observed use | Count a delivered task once when a later, linked action demonstrates the lesson's distinctive step. An invocation of the versioned procedure or a new test exercising the advised sequence qualifies. A generic green build or an unsupported worker claim leaves use unknown. |
| Last observed use | Use the latest evidenced application time across the revision's visible history within the selected project through the cutoff, even if it falls outside the selected period. A replay keeps the original event time. When there is no such evidence, show “no observed use.” |
| Outcome | Link the relevant independent check to the specific attempt and candidate. Preserve pass, fail, inconclusive and missing results. Retries can yield several outcomes on one counted task. A failed application counts as use. A pass alone cannot show the advice caused the result. [Transfer evaluation](engine-learning-graph.md#evaluating-improvement) |

A length-limited reply from the pinned local model confirms delivery of its exact packet.
Use stays unconfirmed until separate evidence records an action. An inference timeout without
an attributable reply leaves delivery unconfirmed. If the original delivery authorization
is unavailable, the task retains its native model result and marks the delivery unconfirmed.

**Example.** A lesson reached 500 distinct tasks. One task shows the recommended action. The observed-use share is 1/500, or 0.2%. Inspect the evidence for the other 499. Explicit declines because the advice was irrelevant point to selection. A provider that hides the relevant actions leaves actual use unknown. An open task may still apply the advice. If a later receipt confirms application, the next report can reflect it. A resume or retry within one task cannot inflate either count. For each delivered task, use the first applicable label at the cutoff: observed use, still open, explicitly declined, action hidden by the provider, or no confirming evidence. A decline records what the worker reported. A later observed use takes precedence. The five counts must sum to the delivered total. With zero deliveries, report the share as unavailable.

Show these figures together with the revision's age, report period and as-of time. A frequently delivered lesson with a changed dependency deserves prompt attention. A rarely used annual procedure can still be correct. A high-delivery, low-observed-use pattern is a reason for deeper review. The example supplies no universal threshold. For phase one, show an owner-review list of lesson revisions with more delivered tasks than observed uses. Sort by the size of that gap and show the share and evidence breakdown beside it. This makes the 500/1 case discoverable without a preset notification threshold. Owners can see why a high-volume lesson rose in the list.

## Recurring review of unresolved failures and retry hotspots

Start from **all assigned tasks and independent failures**, including tasks that received zero advice. Committed events wake the existing local service. Reserve time in its rotating sweep for quiet cases. Reuse its checkpoint and owner queue. The source replay exercises classification. Wiring the installed service to the owners’ receipts and verifying restart and visibility remain delivery work.

| What to flag | Counting rule |
| --- | --- |
| A failure went quiet | Track one episode by task, current subject, criterion and check revision. Start at an independent failure. End as verified only on a later comparable independent pass on the accepted candidate. Show age since last material progress and distinct failed attempts. A single quiet case can reach the queue. |
| A task closed without proof | Retain the actual disposition. Keep paused, waived, superseded and explicitly incomparable episodes identifiable. Exclude those dispositions from the affected numerator. A different checker revision on its own cannot clear a failure. The owner can record lost comparability, request a comparison through the existing runner, or close with the actual disposition. |
| Several tasks struggled in one area | Use the reviewed area recorded at assignment. The denominator is all distinct tasks assigned to that area in the window, including tasks with no checks. Count the union of flagged open tasks, closures without proof and verified tasks with repeated failures. Show the three counts separately. A task can belong to multiple groups but counts once in the union. Older open cases remain visible outside this rate. Report unknown area separately. |

Detection works with assignment and check receipts alone. To explain a possible lookup failure, read the [original decision](engine-learning-feedback-loop.md#closing-the-loop) under current permissions. Require an independently identified precedent with a cue that could have bound at the time. Locate the first evidenced gap on each attempt: disabled or explicitly skipped lookup, search miss, selection rejection, budget omission, unconfirmed delivery, unknown use, or an observed diagnostic followed by another failure. A deliberately disabled search is a policy outcome. A missing trace, expired source or incomplete review leaves the cause unknown. A complete authorized review that finds no applicable lesson can identify a coverage gap. Preserve evidence pointing to the task, check or environment.

Keep one review item per authorized area and issue kind. Update its fraction, time window, evidence coverage and linked examples as receipts arrive. Preserve the prior report at its original cutoff and source positions. An incomplete sweep cannot clear a finding. A complete recheck can clear it or link a recurrence. The owner decides what to change.

Use project-specific quiet intervals and retry and area thresholds. Leave notifications off during qualification. Exercise duplicate events, a late pass, one heavily retried task, revocation and restart. Also bump the checker revision on ten open tasks in one area. A revision change alone cannot close them. Once the owner records lost comparability, a complete sweep drops those ten from the affected count and keeps them visible as unverified. [Source replay and outstanding installed checks](../../tests/learning-feedback/README.md)

The current repair-use witness requires a comparable failed attempt and evidence of the advised change. Limit its delivery-to-use gap ranking to exact repair instructions. An adjacent diagnostic may help the worker rule something out without making the old change. Report such deliveries and any separately witnessed diagnostic action under their own kind. Otherwise keep use unknown. Evaluate their benefit through independent pilot outcomes.

## What a finding contains

Keep the check performed, the affected revision and scope, compared source references and positions, report time, outcome, coverage and a short explanation. Keep findings with local governance and checkpoint state with the local harness service. Group an open finding by project and access scope, check, exact subject revision, field or relation being compared and issue kind. New source positions update the evidence on that item. After closure a recurrence can reopen it. After a correction, compare the affected records again and link the new result to the original finding. A check result, usage gap or age can prompt review. Only the authorized owner changes the lesson's disposition.

Keep raw transcripts local. Use scoped receipts for these checks. A finding and its counts can reveal sensitive relationships. Run as the local project's authorized harness principal. At read and display time, intersect that principal's permissions with the intended viewer's current access. Derive reports within that visible scope. Route a finding to the owner only if the owner can see all its sources and the affected scope. Otherwise, route the combined finding to an existing project reviewer authorized to see all of it. If none exists, keep it in local governance as restricted and unrouted. Reconsider routing on an access change. Offer the owner a separate finding only if their visible records independently support it. Omit restricted items before counting. Do not hint at hidden tasks through totals, last-use dates or restricted-item badges. A later company deployment can publish an eligible, scoped record under the existing sharing rules. Local operation needs no company service. [Sharing and publication](engine-learning-graph.md#later-company-service)

## Acceptance examples

| Exercise | Expected observation |
| --- | --- |
| Drop an expected delivery and its edges. Retarget a real check to a different candidate. | A comparable owner read exposes the omission. Candidate comparison exposes the incorrect relation. A lagging view stays pending and a truncated view stays unknown. |
| Deliver the same revision on a task, resume it twice and receive the action receipt late. | One task delivered. Use is initially unknown. After the receipt arrives, one task shows observed use. Its last-use time comes from the action. Reopening the first report at the original source positions reproduces its counts. |
| Withdraw advice midway through a task that copied it to a plan. Resume in a fresh worker. | The next governed handoff omits the retired advice and holds the known affected plan for recheck. Inject a faulty handoff authorized after withdrawal and confirm Groundkeeper flags it. An earlier authorized dispatch stays historical. A legacy receipt missing the ordering evidence returns unknown. |
| Restart halfway through a busy sweep. | Unfinished work resumes. Counts stay stable and duplicate findings collapse. With six fixed eligible records, a budget of two per sweep turn and continuous incoming changes, every record is visited within three completed sweep turns. A lagging comparison runs again after catch-up. |
| Run the 500-task example with explicit declines, then with an opaque provider. | One use plus 499 completed tasks reporting a decline yields 500. One use plus 499 completed tasks with hidden actions also yields 500. Both flag a review of the delivery gap, with different evidence about its cause. Restrict one source and verify the reviewer sees only independently supported, visible counts. An outside reader sees no project totals. |


## Initial integrity checkpoint

The local graph owner can compare typed task, plan, attempt and check links with their immutable assertions in the project ledger. It uses two bounded cursors. One advances through new changes. The other repeats a sweep up to a fixed cutoff. Pending projection keeps the comparison open. A complete mismatch opens one finding for that relationship. A later matching read closes it. The renderer receives an open finding count for the active local project.

With no open findings, the audit stays pending when the owner has committed batches beyond
the last acknowledged graph position. The pending status records that lag even when an individual
comparison is also unknown. A matching sample from earlier in the sweep cannot clear it.
When a read hits a size limit, the sweep can compare an edge it actually found at a
comparable position. It keeps a missing edge unknown, moves on and revisits it in the
next sweep. Groundkeeper remembers the latest position it could not verify. The summary stays
unknown until a complete sweep reaches that position.
For a saved usage report, each lesson's position comes from its last source receipt at
or before the saved ledger cutoff.

The first usage report reads one local lesson revision from its owner ledger. It counts distinct tasks from accepted worker receipts. An independently qualified check can add a separate outcome for the latest applied proposal when its assignment and file digest match. The report can replay an earlier source position even after a later outcome arrives. The report reads up to 4,096 of the most recent facts through its ledger position and marks truncated or inconsistent input as partial. It keeps the original accepted receipt when a derived copy conflicts.

The local desktop host starts a usage review for each open project using the last 30 days of deliveries. A page reads up to eight source batches and two lesson reports. It pins both the owner catalog and ledger positions across pages and shows up to 16 of the largest gaps found. A new pass starts at least five minutes after a completed report. The display names its interval and incomplete coverage. It shows lesson identifiers, disposition and counts. The report reads local owner receipts even when the graph backend is unavailable. It rebuilds this derived view on restart. Integrity checks keep their durable cursors.

The use count can cite a check marked `lesson_witness: true` in the approved plan. The lesson author selects a qualified passing witness from the original repair pair. The same declaration and execution context must have failed on the original candidate. A receiving task must also have a matching failure before applying its exact delivered proposal. The next qualified pass counts the distinctive action once for that delivered attempt. The task count keeps retries from inflating usage.

Groundkeeper matches the other changed files across the receiving task's failure and subsequent check. Changed neighboring files leave the outcome unconfirmed for that attempt. A contradictory baseline leaves use unconfirmed. The use receipt establishes the action in the repaired candidate. Causal benefit requires a separate comparison. The view ranks delivery gaps for review without changing lesson dispositions. An independent accuracy test across varied tasks remains a separate qualification.

For each active lesson revision, the background review also rechecks the
original repair pair at the report's saved ledger position. A contrary result
qualifies when it names the same candidate, check definition, environment,
plan and source task revision. The review lists both check references even if
the lesson has never been delivered. Incomplete originals appear separately.
The delivery window still controls usage counts. The review derives this
signal from retained governance evidence and places it ahead of delivery
gaps. It leaves any change in lesson disposition with its authorized owner.
