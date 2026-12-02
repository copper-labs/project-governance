---
id: spec.engine-learning-feedback-loop
title: How a verified repair helps the next worker
type: spec
status: approved
owner: project-governance
created: 2026-11-25
updated: 2026-11-25
summary: Proposes first-attempt recall of verified repairs on adjacent tasks, bounded worker context and independent evaluation of transfer.
---

# How a verified repair helps the next worker

When a task arrives, the harness looks for prior work that could change the worker's first useful move. A worker can get help even when the file, symptom wording and failing check differ. Showing a precedent means the old repair worked under stated conditions. The new worker still has to establish whether those conditions apply here.

## First delivery target

Keep exact lookup on its current path. For adjacent tasks, first exercise the installed adapter in shadow. Start by matching approved cues directly against current task facts. Compare what words and short graph paths add to that result. Bind every cue to the **current subject, event and failing criterion** where a check exists. For example, a ticket can accurately describe a keyboard overlap in yesterday’s sample while today's failure is a contrast check. That overlap earns no advice for the contrast task. Use the same decision at intake and whenever a materially different finding arrives.

The 66-case source replay found 29 useful leads among 36 positives with words and graph links. Adding EmbeddingGemma 2 found 30, with four wrong leads across 66 cases in either arm. On the separate public challenge families the simpler method found one more useful lead. Supplying pixels increased neither the number of useful leads nor correct abstentions in the 11 visual cases. These are fixture results. Keep Gemma available as a local comparison. Introduce it into a worker path only if the field comparison shows enough additional useful guidance at an acceptable cost. A database change, image index and further encoders can wait. [Dataset, methods and results](../../tests/learning-feedback/README.md)

Groundkeeper can ship its unresolved-case review independently of adjacent delivery. First feed the existing sweep from assignment and independent check receipts, including tasks that received zero advice. Link any available lookup trail when an owner investigates. [Groundkeeper review](engine-groundkeeper.md#recurring-review-of-unresolved-failures-and-retry-hotspots)

## One trip through the loop

1. **Save what worked.** Keep the failed and passing candidates under the same criterion, the original symptom, the change and the observed worker model and effort. Credit a bundle of changes unless the evidence isolates one.
2. **Review what travels.** The owner approves one diagnostic, the observations that make it worth trying, an exception and the original evidence.
3. **Look before the worker starts.** Search from the new task and its available facts. A first attempt needs no prior failure.
4. **Give one useful check or stay quiet.** The worker tests the idea on its candidate and may open the earlier failure trail.
5. **Learn from the result.** Record what was offered, delivered, tried and independently verified. A different finding can earn a different diagnostic on the next attempt. Normal retry and escalation policy still applies. A verified local or frontier repair starts the loop again.

## Proposed graph structure

The graph keeps versioned relationships between records owned by the harness, the runner and governance. The vector index is a rebuildable way into that graph. Several search entries may point to one lesson revision. The encoder profile identifies how an entry was indexed. The observed worker model identifies who attempted the task. They are separate identities. A similarity score alone never creates a durable relationship.

```mermaid
flowchart LR
    A1["Earlier attempt"] -->|addresses| K["Original task"]
    A2["Repair attempt"] -->|addresses| K
    A1 -->|produced| C1["Earlier candidate"]
    A2 -->|continues| A1
    A2 -->|startsFrom| C1
    A2 -->|produced| C2["Repaired candidate"]
    A1 -->|usedModel| M1["Observed model version A"]
    A2 -->|usedModel| M2["Observed model version B"]
    F["Failed check run"] -->|checks| C1
    P["Passing check run"] -->|checks| C2
    F -->|runs| T["Check definition and revision"]
    P -->|runs| T
    L["Approved lesson revision"] -->|derivedFrom| F
    L -->|derivedFrom| P
    D["Later delivery"] -->|cites| L
    D -->|belongsTo| N["New task's worker attempt"]
    U["Reviewed transfer cue"] -->|forLesson| L
    D -->|usedCue| U
    D -.->|triggeredBy on retry| H["Current assertion result"]
    H -->|fromRun| CR["Current check run"]
```

Dashed retry linkage applies when a current finding prompted delivery. Intake delivery instead records the observed intake fact references. The model, cue and assertion links are proposed extensions to the current projected vocabulary. For readability this drawing shows one failed attempt. A local retry adds another attempt, candidate and check run. If the same model ran with reasoning off and then on, both attempts link to the same observed model revision. Each keeps its own requested and observed settings. Follow the edges in either direction. A reviewer or provider alias alone cannot establish repair authorship. The [graph vocabulary](engine-learning-graph-model.md) owns edge semantics and the [graph interface](engine-learning-graph-port.md) owns access and retrieval limits.

| Keep with the lesson revision | Example or purpose |
| --- | --- |
| Symptom and behavior family | Existing session retains obsolete actions after a role change. Preserve reviewed wording the reporter would recognize. |
| Reusable part and stage | A diagnostic for intake, a technique after confirming the cause, or a regression check for verification. |
| Observed environment and actual prerequisite | A repair was verified on desktop. Only the native helper requires that adapter. A web worker may still use the diagnostic. |
| Applicability and disproof | Record the comparison that earns the lead, any exclusion, the deciding check and the outcome that rules it out. |
| References | Bind the original candidate, attempts, check runs and owner-reviewed lesson revision. Resolve full history on demand. |

## Which earlier repairs can reach the worker?

An approved exact instruction keeps its existing trigger. The owner may attach a **transfer cue** to a lesson revision for adjacent tasks. It specifies the observations, exclusions, deciding check, disproof and permitted audience. An edit creates a separately reviewed cue revision and preserves exact advice and its receipts. Re-review the cue when its parent changes materially. A cue can be paused independently. Begin with recurring or costly repairs and measure authoring time.

For each eligible assignment, apply one rule: offer a reviewed diagnostic only when its prerequisites bind, no exception applies and its answer could change the next move. The question can investigate one unknown fact. For example, two completed writes for one business operation can justify comparing request IDs. Retry-specific advice needs evidence that ties the writes to a retry. A broad topic match supplies no diagnostic.

**Which facts can satisfy a cue.** In the first installed shadow, the assignment builder uses structured intake, plan or authorized observation fields and runner assertions. A new task can have these facts before its first check. Raw prose and images can nominate candidates. If a plain-text task has no such binding, count the opportunity missed at intake and continue. Test owner-approved phrase patterns later only if missing intake coverage warrants them. Bind each fact to its source revision and span or assertion, subject, event, time relation and polarity. For a later phrase-pattern trial, the unit is one unambiguously attributed observation about the active task. A change of subject, time frame or quoted incident starts another unit. For checks, use the identified assertion occurrence on the current candidate. A multi-observation cue can span distinct readings only when an authorized comparison explicitly links both subjects and states. An old session and a fresh session can therefore supply a genuine comparison. Mere proximity in text or in the graph cannot join them. Unclear references remain unknown.

A graph neighbor can nominate a diagnostic. The current observations must independently satisfy that diagnostic's own reviewed cue. One unresolved fact may be the question a diagnostic asks. Every prerequisite for asking it still has to bind to the current observation. Freeze any phrase patterns on development inputs before their field evaluation. Test a valid restored/fresh comparison alongside cases that split the same words between two accounts, yesterday's incident and today's task, or the current assertion and a historical neighbor.

### From an index hit to a useful group of records

1. **Start inside the permitted records.** Bind the actor, worker, project, destination, current grants and withdrawals before searching, ranking, counting or charging visits. An identifier can find an exact check, words can find a symptom, and a vector can find a paraphrase. Evaluate all visible eligible cues against bound facts before any ranked shortlist cap. An indexed predicate lookup may implement this if it returns the same eligible set. Preserve direct candidates and exact advice independently of rank fusion. Compare the final single diagnostic under the same selection rule. When scope cannot be isolated, use a bounded search over the authorized subset if available. Otherwise omit adjacent recall. Hidden and absent records must produce the same observable counts, omissions and packet.
2. **Follow a path that explains the connection.** From a check definition, follow incoming `runs` edges to earlier runs, then incoming `derivedFrom` edges to their reviewed lessons. A neighboring case may supply a disproof, an applicability limit or an independently authorized reference. Sharing a platform or model adds no evidence. Retain the source and direction of each contributing relationship. Bound visits, depth, time and bytes across the lookup. [Graph port](engine-learning-graph-port.md)
3. **Choose one diagnostic or leave the space empty.** Apply the approved cue, exclusions, capabilities and freshness to each candidate. Prefer a diagnostic that distinguishes the current alternatives, then the lower stated cost. Count each underlying observation once. Abstain when equally supported checks conflict. Use stable revision identity to break a remaining equivalent tie. Skip advice already present in required instructions. Supporting records can qualify or document one owner's diagnostic. A new diagnostic needs owner review.

For example, two repairs can share the same role-change test. One refreshed a stale session. The other fixed a menu that kept showing an action after the session revoked it. The worker can start by comparing what the session grants with what the menu displays. Its own result determines which branch to inspect.

### Proposed local encoder trial

Use one reviewed text summary per lesson revision in offline trials. The first installed shadow needs no embedding index. Run direct eligible-cue lookup and words plus bounded graph links as cheap controls. Compare EmbeddingGemma 2 against that baseline offline, with E5-small as the compact text reference. Keep one encoder and one similarity space per run. Pin the artifact, tokenizer or processor, query and document prompts, normalization, dimension, inputs and index generation. The public replay used Gemma at 768 dimensions and E5 at 384. [Reproduction instructions](../../tests/learning-feedback/README.md) · [Neo4j retrieval research](../research/2026-11-25-matching-prior-repairs.md#neo4j-and-vector-indexes)

Use exact local cosine search over the authorized rows for the comparison. Collapse entries to one rank per lesson revision in each channel before capping or combining ranks. Keep the check-entry budget and final distinct-lesson budget equal across methods. Compare graph depth on development data. Freeze the simplest ranking settings before field evaluation. Approximate indexes earn a trial only if exact search misses the measured device budget. Use the existing graph port.

Only if a vector arm earns installed evaluation, build its entries asynchronously from approved fields. Bind each to its scope, lesson revision and content digest. Publish complete, compatible generations and enforce current revocations on active, rebuilt and restored generations. Purge retired derivatives. Reads and embedding stay local. Timeouts, absent encoders or incomplete index authorization leave ordinary scoped lookup available.

Screenshots remain a separate, optional UI experiment. Use only authorized before-fix captures available at the time, with their digest, view state, preprocessing and source check. Apply permission and retirement rules to the image and its derivatives. Compare the same historical corpus and profile with and without the current screenshot. Pixels can nominate a case. A current observation must still earn its diagnostic. Measure useful and misleading leads on lookalikes as well as cost on the target device. Open approved images on demand.

## What the first worker sees

The pilot may add **one diagnostic under 100 words**, including its label and evidence reference. Exact advice and the lead share the existing optional allowance. Keep the clue, deciding check and exception together. When they will not fit, omit the whole lead. The worker may inspect the historical repair and decide what to test on its own candidate.

> **Related prior repair.** An older window kept its previous actions after a role change. Refreshing the session fixed that case. Your report also says old and new windows disagree. Compare the actions each session grants. If the lists agree, inspect the display layer instead. See the earlier repair and its verification check.

Render approved wording and bounded fact labels in a delimited, escaped data section. Keep raw logs, chats and unreviewed summaries outside it. Recheck every contributor at dispatch commitment and evidence open, including on a change of worker or destination. If a contributor is withdrawn before send, send only a self-contained eligible lead or omit it. After delivery, preserve the original receipt, mark the affected advice withdrawn, block further opens and exclude it from new context. Protect detailed omission reasons under the original scope.

Use the controller's existing recovery rules. An unchanged authorized operation with identical packet bytes reuses its receipt. Reconcile an unconfirmed send before authorizing any separately identified replacement. Disablement or a withdrawal applies before a resend. An optional lead never restarts a running worker. [Controller recovery](engine-harness-control-loop.md#recovery-and-concurrent-operations)

### Looking again after a failed fix

Compare the independent assertions for this candidate with those for its actual parent under the same criterion, checker revision and execution conditions. Link a retry to the exact run, assertion occurrence, outcome and candidate. A skipped assertion, a parallel branch or a changed checker leaves progress unknown. A different error string alone cannot establish a new cause.

Search again on a materially new observation. Suppress a tried or disproved diagnostic by task, lesson lineage, stable diagnostic identity and material facts. A wording edit cannot erase a disproof. Genuinely different evidence can reopen it. Replace the optional lead in the next eligible brief. Keep earlier deliveries in history.

**Acceptance example.** On attempt one the session wrongly grants Edit, so the worker receives the session diagnostic. After its fix the session rejects Edit, but the menu still displays it. Attempt two receives the display diagnostic. On the third candidate both assertions pass. Replaying the same check receipt creates no new attempt or delivery.

### Following a reference into the failure trail

An authorized reference opens the original failed assertion, the candidate it tested, the change tried and the subsequent passing check. Preserve interrupted and parallel attempts, actual model revision and observed effort. A model can appear on several failed attempts. A reviewer or requested model pin does not establish authorship. Follow individual receipts on demand and show when a retained payload has expired. Each open uses current permissions. Historical commands remain subject to the new task’s plan and permissions.

## Closing the loop

The failure trail can be opened from a lesson or from a [specific model version](engine-learning-graph-model.md#what-lives-inside-a-node). Show who produced each candidate, which inputs or partial repair they inherited, and which check failed or passed. Count retries as attempts on the same task. Keep the model and effort in the drill-down unless they change what the next worker should do. A single verified repair can justify consulting that precedent. Changing default model routing requires the existing evaluation.

Exercise a synthetic trail with two failed candidates from the same confirmed local version at different reasoning settings, followed by a passing candidate from a confirmed frontier version. Starting from the local version must find both attempts. Starting from the lesson must find the accepted candidate, its check and the preceding failures. Also try an unfulfilled model pin, a transport timeout and a reviewer-only model. None may acquire repair authorship from those records.

**Keep the lookup decision with the assignment.** At initial dispatch and each material re-evaluation, append a scoped decision to the existing assignment or attempt trace. In shadow, mark it simulated and record zero deliveries. Link the trigger, bound observation references, outcome, remaining context budget, and applicable policy, cue and index revisions. On completed search retain the bounded shortlist and selection or omission reason under its original scope. Record disabled, unavailable, timed out and completed with no eligible lead explicitly. Correlate an actual send and any observed use or independent pass with their existing receipts. A retry of the same decision reuses its identity. If the optional decision cannot be recorded, omit the adjacent lead, run the ordinary assignment and leave diagnosis unknown.

Groundkeeper reads the decision at the original event-time and committed source positions through the viewer's **current** access. Expired or revoked evidence leaves that part unknown. If the decision was never recorded, its disposition is unknown. Explicitly skipped requires affirmative evidence that an enabled lookup was bypassed. Enforce source retention on the references and any derived detail. Expected evidence may disappear without revealing its former existence to an unauthorized reader.

A read proves inspection. A witnessed diagnostic proves use. A passing independent check proves the new result. An observed, task-linked diagnostic can count as use when its defining action has a qualifying witness. Keep adjacent deliveries out of the exact-repair witness gap ranking. A diagnostic can help by ruling a cause out without reproducing the earlier patch. Record a cheap disproof and a costly detour separately. Neither anecdotes nor clicks change lesson rank.

- **Wrong match.** If the comparison is refuted or distracts the worker, attach evidence to this match and cue. The lesson can still be correct on its original contract. The owner can pause or narrow adjacent delivery while preserving exact use.
- **Wrong lesson.** If independent evidence contradicts the repair advice where its original conditions hold, use the existing [lesson hold and withdrawal process](engine-learning-graph.md). Groundkeeper surfaces evidence for the owner's decision. Neither popularity nor a model's vote expands eligibility.
- **Missed match.** If a verified repair or worker report later identifies an earlier precedent we missed, record the missed pair. Establish what facts were available before dispatch. Fix indexing, cue wording or insufficient intake coverage according to the cause. Keep retrospective labels out of the original packet and replay inputs. Separate failure to retrieve an eligible candidate from rejection during selection and omission for lack of packet space.

Groundkeeper can flag an unresolved case with no recorded lookup. Use the decision trace to explain where a precedent was lost only when the evidence supports it. [Recurring review and counting rules](engine-groundkeeper.md#recurring-review-of-unresolved-failures-and-retry-hotspots)

## How we decide whether to use it

Use one field comparison to decide which lookup, if any, earns a worker trial. The public synthetic corpus is a regression suite. Its answers are visible. Record open, abandoned and zero-delivery tasks alongside successful repairs to avoid sampling only past wins.

1. **Fix the decision before reading the field holdout.** Use earlier tasks to fit cues and ranking and estimate sample size. Have two reviewers label acceptable first checks using only evidence available at the decision, blinded to the eventual fix and retrieval arm. Resolve disagreements and report unknowns. Separate tuning and confirmation by repair lineage and time. A retrospective cue authored later can be tested in a labeled simulation. Historical-as-run claims require a cue already active at the time.
2. **Run shadow through the installed assignment path.** First add the direct eligible-cue control and event-bound, positive and negative cases to the source replay. Its existing bound-check control queries a named check. Then compare direct cues alone with direct cues plus words and short graph paths on frozen field inputs. Score text vectors offline over the same authorized, frozen cases. Hold task facts, candidate capacity, context budget and direct exact advice fixed. Record the share of labeled tasks with a useful eligible precedent and the share of positive tasks whose cue can be bound. Score useful would-be packets per 100 assigned tasks, wrong leads per labeled lookalike, and omissions. A correct guess from different subjects or a deciding fact already settled is a wrong lead. The shortlist and bound-cue counts explain where a loss occurred.
3. **Stop when the extra search adds too little.** The project owner predeclares minimum prevalence and cue coverage, worthwhile packet gain, maximum wrong-lead rate, sample needed in each cohort and a collection deadline. Compare direct adjacent cues with existing exact advice. Extra graph or vector search must then earn its own gain over the cheapest qualifying control. Include cold and warm p95 lookup time and peak memory with the worker resident. Compare the baseline and challenger under the same tuning allowance. Freeze the settings before opening untouched tasks. Require complete disclosure tests and zero unauthorized disclosures. A tie keeps the cheaper method. An insufficient sample or an inconclusive gain leaves the addition in shadow.
4. **Test actual worker benefit before widening.** Compare ordinary execution, exact advice alone and exact plus the single qualifying adjacent method on equivalent isolated tasks. Keep worker, tools, routing, budgets and retry policy fixed and blind the acceptance reviewer. Disable worker-requested adjacent lookup for this comparison. Count independent first-attempt passes per assigned task, wrong turns and time lost, escalation and total cost including curation. Report uncertainty by task family and worker class. Set the minimum gain over exact, tolerated harm on lookalikes against ordinary execution, cost limits and harm-check schedule in advance. Stop on disclosure or the declared harm limit. Keep exact lookup available if the adjacent section is disabled.

## Scope and acceptance

The [design review record](../reviews/2026-11-25-learning-feedback-loop.md) explains the critiques, the changes made and what the pilot still needs to establish.

This specification is approved for implementation. Worker exposure still requires the field evidence above. [Intake and exact recall](engine-task-intake-recall.md), [lesson lifecycle](engine-learning-graph.md), [repair evidence](engine-repair-evidence.md), [routing](engine-model-routing.md) and the [controller](engine-harness-control-loop.md) retain their existing responsibilities. The addition requires a versioned discovery capability, a scoped cue on a lesson revision and a distinguishable optional packet entry. An older adapter or lesson can still use exact lookup.

In shadow inspect the would-be brief and its decision. Before worker exposure, inspect the actual packet and receipts through the normal worker entry.

| Case | Required result |
| --- | --- |
| First brief and graph neighbors | A task with no current failure can receive a diagnostic. Start one search at a check definition and reach two earlier cases. One reviewed lesson supplies the diagnostic. A neighbor supplies independently authorized evidence. A same-platform distractor contributes nothing. Remove one source and verify every remaining claim stands on its own. |
| Lookalikes and limited context | A loosely similar task can receive zero leads. If required evidence leaves insufficient space, keep the entire optional lead out. Required tools, checks and instructions are unchanged. |
| Deterministic replay | Identical task facts, owner records, encoder and index generation, vocabulary, policy, destination and completed input produce the same selection and worker-visible bytes. Charge fixed visit limits only to visible records in stable order. A deadline, cancellation or incomplete authorization omits adjacent advice. |
| Disclosure boundaries | Exercise untrusted text, local-to-hosted handoff, withdrawal before send and revoked access on open. Grow the inaccessible partition near the deadline. Equivalent authorized inputs must produce the same selection and observable counts. An adapter that cannot isolate the scope omits adjacent lookup. |
| Disablement and recovery | Deliver, disable adjacent lookup, then crash and recover. The original receipt remains immutable. Any actual replacement has fresh authorization and its own packet identity. A replacement after disablement contains no adjacent lead. Rollback must reject stale lesson or text digests. |
| Changed failures and history | Run the three-candidate worked example. A superseded or disproved lead is absent on retry unless new facts warrant it. Open the original failed assertion and its candidate from the brief. A restricted or retired payload cannot be obtained through an alternate path. Unopened history contributes no raw payload to the brief. |
| Benefit of graph expansion | Compare index-only retrieval with the same shortlist plus bounded traversal. Hold the worker and context budget fixed. Use the controlled pilot above to evaluate whether either improves first-attempt success. |

Harness² inspired the distinction between a specific fix and the circumstances in which it can help again. Its experiment also edits and reruns the worker's setup on the current task. The proposed first-worker recall can be evaluated independently. Any future experiment that changes prompts, tools or routing needs its own comparison against the unchanged setup. [Harness², sections 2.2–2.3](https://arxiv.org/html/2610.14224v1#S2)
