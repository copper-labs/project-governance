---
id: spec.engine-learning-graph
title: Learning from repairs with a local knowledge graph
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-25
summary: Proposed architecture for capturing verified repairs, retrieving scoped lessons across models, and later publishing eligible knowledge to a company service.
---

# Learning from repairs with a local knowledge graph

## Decision and scope

The proposed development engine owns learning across workers. Its first learning implementation includes a durable, queryable **local knowledge graph**. A graph represents records and named relationships between them. It connects product intent, the work undertaken, the proof obtained and the lessons inferred. The same task can move between a local model, a subscription agent and a directly accessed frontier model without moving ownership of those records.

The operator works through an IDE or another client. The harness schedules and supplies context. Governance owns the current task revision, permitted actions and original check evidence. Project documents own requirements and rule-change decisions. Models may propose explanations. Only a trusted operator action activates inferred advice under the existing learning design. This draft extends the proposed architecture. Existing installations retain their current contracts. [Engine responsibilities](unified-development-engine.md#recommended-shape) · [Rule authority](../../CHARTER.md#executable-policy-boundary) · [Memory boundary](engine-memory-boundary.md)

[Plain-English glossary](engine-learning-glossary.md) · [Check, routing and graph semantics](engine-repair-evidence.md) · [Knowledge graph adapter contract](engine-learning-graph-port.md) · [Architecture diagram](figures/engine-learning-graph.svg)

The [learning PRD](../prds/learning-from-repairs.md) describes the operator outcome. The [task intake and retrieval walkthrough](engine-task-intake-recall.md) follows a loosely worded request into a later worker’s context.

## One repair, three claims

1. **Record the observation.** The first candidate failed a named check, or the worker stopped for a recorded reason. A later candidate passed specified checks. Preserve what each worker inherited and what remained unknown.
2. **Propose an explanation.** A diagnostic or action might explain the difference. The two workers may have had different tools, time, context, starting code or new operator instructions. A frontier success alone cannot identify the cause.
3. **Test transfer.** Does a different task go better when a worker receives the lesson? Record the receiving model, tools, task class and independent outcome. A passing original repair, approval to deliver advice and positive transfer are separate facts.

## State and graph contract

Governance owns durable lesson revisions, operator dispositions and assertions that lack another owner. The harness owns dispatch and delivery receipts. Project documents own their declared versioned links. A repository installation has one local project identity and governance store across its authorized worktrees. Another clone does not implicitly join that scope.

The harness acknowledges the digest and scope of an activated lesson separately from required operator instructions. Governance commits the operator disposition first. The harness then records its acknowledgement against that exact revision and can retry it after a crash. Delivery requires both plus current access and matching validity anchors. Governance withdrawal takes effect immediately for future dispatch even if the harness or graph lags.

Use one writer to project committed owner records through the graph interface. The first adapter targets Rust Mnemos on the developer’s machine. Qualify it against the local graph contract, including offline reads, replay and withdrawal. The existing operational store retains tasks and check evidence. The graph projection can be rebuilt. Recovery replays the owners' durable assertions and withdrawals. Include declared product links as soon as they exist and leave missing ones unknown. A disconnected checkout can capture, review, retrieve, withdraw and resume. [Operational and projection ownership](engine-memory-boundary.md#durable-projection-and-failure-handling)

| Object | Content the owner must retain | Relationships to expose |
| --- | --- | --- |
| Product revision | Stable project/document identity, kind, revision or digest, and source locator. Existing PRD, specification, plan and release records remain readable in their existing formats. An unavailable or uncommitted artifact is labelled accordingly. | Spec **refines** requirement. Plan **implements** spec. Task **executes** plan. Release **includes** candidate. |
| Attempt and evidence | Task revision, ordered attempt IDs, worker route, starting and resulting candidate identities, reason for handoff, known context/tool differences, checks and observed outcome. Preserve partial work. Infrastructure failures and unobserved outcomes have distinct labels. | Attempt **addresses** task, **continues** prior attempt and **produced** candidate. Evidence **checks** a particular candidate under particular inputs. |
| Lesson revision | ID, revision, owner/scope, source pair, trigger, diagnostic, recommended action, exclusions, independent verification method, required capability, registered consumer class, validity anchors and evidence references. Governance keeps current disposition in a separate append-only record. Keep author attribution and uncertainty. | Lesson **derived from** attempts and evidence, carries a declared applicability scope, and optionally **supersedes** an earlier revision. |
| Later use | Receiving task/attempt, delivered lesson ID/revision, delivery reference, any observable use or rejection, and independent outcome. Use existing delivery and check records where possible. | Delivery **cites** lesson and **belongs to** an attempt. A controlled comparison **evaluates** the exact lesson and **compares** attempts in a named consumer class. |

Use stable IDs independent of local paths, accounts and model names. Every edge binds exact endpoint revisions, carries scope and attribution, and identifies its source assertion. Assertions originating from a model remain proposals until reviewed. A reference to a missing or restricted endpoint yields incomplete knowledge. Git history or retained artifacts must resolve a cited revision before the system claims its contents were inspected. A current version can supersede an old record without changing the historical answer. Avoid copying raw transcripts, hidden reasoning, credentials, large logs and source trees into the graph. Keep sanitized excerpts only when their owner permits retention.

Example local queries are “which requirement and tests did this repair touch?”, “which approved procedure addresses this failure on this adapter?” and “which previous deliveries used the lesson that was withdrawn?” Traversing from a lesson to a release records lineage. It does not prove that lesson caused the release to pass.

## Capture, propose and activate

**At escalation.** Before the successor can write, the harness creates a handoff ID, binds it to the task and predecessor, and freezes the candidate. Governance retains an access-controlled, bounded snapshot or base plus patch, including authorized untracked inputs. Its terminal receipt says complete, partial with omissions, or failed. The harness persists the receipt with its dispatch intent before releasing the workspace. Resume capture under the same ID only while that workspace is still held. After release never reconstruct the predecessor from the live checkout. A partial or failed capture remains history-only for repair learning. A successor can still work. Record the triggering observation and which inputs it inherits. Capture adds no model call.

**At settlement.** Retain the successor candidate under the same evidence rules. Bind its result and check evidence to its own candidate and environment. Acceptance remains a distinct owner decision. Preserve the check that failed and its rerun where available. A changed test, toolchain or requirement is explicit. Preserve partial fixes made by the first worker. Multiple escalations form a chain. A later correction attaches to the appropriate attempt.

**During review.** On a requested review of settled work, a reviewer receives the bounded before/after evidence. It finds the earliest observable decision that mattered, explains alternatives and may abstain. Store only a candidate. If missing context caused the failure, propose a context fix. A material tool, access or instruction difference bars a procedural inference unless independent evidence isolates it. Record a capability, context or routing correction where the facts support one. A mechanically testable defect can become a regression test or a declared rule through its normal owner. Product decisions go back to their document owner. Retain ambiguous cases as history. Include successful first attempts in later analysis to avoid learning only from escalations. [Mechanical finding promotion](engine-4-verification-feedback.md#4-convert-repeated-mechanical-findings-into-checks)

The desktop previews the original failed and passing snapshots, the requirements and the check's recorded coverage. A hosted reviewer uses a separately enabled project route outside the repository. The operator approves the exact packet and route. The controller rechecks them before launch and uses an isolated prompt-only session with neither tools nor session persistence. The reviewer receives bounded source and check facts. Raw conversation, check output and the live checkout stay local. A detected secret, changed policy or unavailable original snapshot prevents dispatch.

The deployment owner uses the application's private `lesson-review-routes.json` policy, keyed by project ID. Its route uses the same subscription and prompt-only qualification as [independent feature review](engine-model-routing.md#independent-feature-review). The lesson reviewer requires its own project entry and approval.

The controller owns the same dispatch slot and workspace lease as other task operations. One explicit review has a short allowance of its own so it can happen after coding or release work has used the ordinary allowance. Pause, stop and task revision still apply before launch. After launch, reopening observes the original native receipt. The reviewer can suggest wording or abstain. The suggestion stays in task evidence. Ply can copy it into the editor when the task and repair match, with separate operator actions for saving and activating.

**Activation and revision.** A trusted operator sees the wording, source evidence, prerequisites, exclusions and verification method. They can edit and activate the scoped advice, dismiss it, or leave it pending. Bind activation to repository, trigger, required tool and compatible consumer class. The harness owns the operator-configured route and consumer-class registry. A consumer class is a stable registry key for a qualified combination of model family or version, adapter behavior and tools. Changing that combination requires renewed qualification. Mark the initial delivery as operator-approved, transfer untested. An operator edit creates a new revision with operator origin. The episode motivates the edit and its previous transfer evidence stays attached to the old wording. The reviewer has candidate-only access. Active advice remains optional and cannot authorize an action or weaken a check. Replacement or withdrawal uses expected-revision comparison and fails on a stale edit. Delivery consults the latest authoritative revision at dispatch. A withdrawal suppresses future delivery. Already dispatched turns retain their historical receipt. If a continuing native session still carries withdrawn text, mark the affected attempt, flag previously derived work for rechecking and send a retraction notice without repeating the advice. Start a fresh execution context without the old advice when the provider cannot clear it. A prior delivery stays in the audit record.

In Ply, **Repair lessons** in the task plan shows the changed file and both independent runs.
**Inspect repair evidence** opens their original source snapshots from the check runner.
Governance verifies the retained bytes, failed and passing receipts, and exact check definition.
Missing or replaced snapshots leave the preview unavailable. The bounded packet includes the
approved criteria and declared check coverage. It excludes raw prompts, native checker messages
and logs. The task and repair must still match when the preview returns.
Recording a new verified repair also requires both original source snapshots. Governance
holds the runner's read claims while it records the pair. Later payload retirement preserves
the recorded history and leaves source inspection unavailable.
The operator writes a draft from that evidence and can edit it before activation. The task
ledger keeps each saved revision while the graph is offline. Activation names the reviewed
revision and records a separate acknowledgment. If Ply stops between those writes, it can
finish the original activation after reopening and checking the original repair. A changed
task revision cannot stand in for that proof. Dismissal leaves a draft out of retrieval.
Withdrawal takes effect at the owner before the graph catches up.

An active lesson can have a replacement draft under the same lesson ID. Saving or dismissing
it leaves the acknowledged revision eligible. When Governance acknowledges the approved
replacement, the owner switches eligibility and commits one projection batch that retires
the old node and asserts the new revision. A lagging graph can still return an old locator.
The dispatch owner checks the acknowledged revision and drops stale advice from a new packet.
Delivery and use history remains attached to the revision actually sent. Groundkeeper can
show a superseded revision at a later cutoff and reproduce the earlier view.
If a prepared lesson becomes ineligible before the worker receives its packet, the task
trace records the omission on the affected plan item.

## Reviewing a coding technique

Phase one adopts two practices within the existing lesson record.

1. **Describe the required behavior and its boundary.** Use the action and exclusions to explain what must hold at the point where the code changes state. Give an implementation example only when useful. If the project already has a helper, inspect its contract or tests before recommending it. Cite the owning file or contract revision as a freshness anchor. A changed anchor calls for revalidation. A matching file digest alone cannot establish that a dependency still behaves the same way.
2. **Verify that the check can tell a good fix from a plausible wrong one.** The reviewer chooses a near miss grounded in the requirement and a legitimate outcome the implementation must preserve. Reuse an existing check and its receipts if they distinguish both. For a new regression test, use the existing [repair verification procedure](engine-repair-evidence.md#what-verifies-the-repair). If several edits landed together and attributing the fix to one matters, vary that edit alone when practical. Otherwise record that the combined repair passed and that the individual technique’s contribution is uncertain. Lesson review adds no separate stage gate. Evidence that a later worker benefits comes from the [transfer comparison](#evaluating-improvement).

**Example.** A callback may update the active panel only if its request still owns that panel when the write commits. Force a switch from A to B before A completes and verify B stays untouched. Then let the current request complete and verify its result appears. Dropping every completion fails the second case. If A also owns a history entry, its valid result can still be recorded there after the switch. Use the identity or generation that distinguishes requests in this project, including overlapping requests on one task revision when supported.

## Retrieval and feedback during work

The proposed [learning feedback loop](engine-learning-feedback-loop.md) owns the journey from a verified repair to the next worker's first brief and the comparison that measures transfer. This specification owns the lesson's lifecycle and dispatch eligibility.

Select only within the actor's permitted scope. Match the issue stage, current failure or contract and available tools. Follow links to scope and source. Check current applicability, withdrawal and source freshness. Simple indexed lookups precede optional ranking. Supply a short trigger, diagnostic, action, exception, verification and reference. Recover a full example only when the worker needs it. Required current instructions and evidence take priority over optional advice. Missing, stale, disputed or over-budget advice can be omitted with a recorded reason. Record narrow freshness anchors such as a relevant file blob digest, adapter contract version or tool version. A changed anchor withholds that lesson. Only the operator reactivates after reviewing the current anchors. An anchor edit creates a new immutable revision. Prior transfer results remain on the old revision. The new revision begins transfer-untested even when the wording is unchanged. An unrelated commit leaves it eligible. On withdrawal show the owner separately adopted derivative checks or instructions for review. Revalidate relevance on a changed task.

The worker and receiving provider need no direct database access. The engine records what it sent. Only observed provider acceptance or subsequent action supports a stronger claim. Store unknown use as unknown. Activation and later verified use have separate records. When the operator confirms that an independently verified case meets the trigger and contradicts the lesson, governance records a scoped hold in the disposition history. That hold blocks delivery to that consumer class until the operator narrows or reactivates the advice. A single unexplained later failure is a signal for investigation. Widening a default to another consumer class or project requires its own transfer evidence. Do not silently promote heavily used lessons. A versioned procedure can stay useful for one local model and harmful to another. A deterministic check, once accepted, keeps its normal project scope independently of model behavior.

## Groundkeeper

Groundkeeper is the harness's continuous local quality loop. It checks saved lessons and their evidence, compares delivery with observed use, and routes findings to the owner. Its sub-spec defines the operating model, counting rules and acceptance examples. [Groundkeeper specification](engine-groundkeeper.md) · [Architecture diagram](figures/engine-groundkeeper.svg)

## Worked example

A local worker changes how an editor exposes tools. Fresh-chat tests pass. A restored chat still offers a tool the project can no longer use. A frontier worker discovers that this provider fixes its tool list at session creation. It refreshes the execution session when eligibility changes and keeps the visible chat and draft. A restored-session test on the final candidate verifies the remedy. This is an illustrative assignment of model roles.

**Example lesson.** When changing tool eligibility for an existing chat, exercise a restored session and inspect its advertised tools. If the adapter snapshots them at creation, refresh the execution session while preserving the chat and draft. If it updates tools in place, verify the update there. A change to the account’s permissions can retrieve the diagnostic even when the original patch touched a different feature. An unrelated change to button styling should receive no lesson. An adapter that supports live tool updates supplies a counterexample to always restarting the session.

## Evaluating improvement

Fix the receiving model, available tools, base revision, budget and ordinary guidance. Use fresh sessions and disjoint teaching and evaluation tasks. Compare paired attempts with and without the frozen lesson. Include a related unseen task, an irrelevant lookalike and a task where the prior advice became obsolete. Interleave and repeat trials when output varies. Separate genuine worker capability limits from missing advice by optionally supplying an ideal diagnostic to that same worker. Keep the grader, held-out answers and final teaching patch outside evaluation inputs. Record the state of native memory and treat unobservable leakage as a limit.

Measure independent acceptance, repeated errors, unnecessary changes, missed or unnecessary escalations, operator effort and complete incremental cost. Count costs of failed runs, extraction and retrieval. Report harm as well as gain for each worker/task class. A controlled comparison supports a transfer claim only for its measured scope. A poor outcome can justify narrowing delivery without erasing the historical repair. Training a local model's weights would require a separate cleared corpus and evaluation. [Evaluation boundary](engine-release-evaluation.md)

## Later company service

The proposal puts the local graph in phase one. Later an internal company deployment can receive shareable revisions from the local publisher and serve authorized clients. The local instance continues to work offline. The company could use Mnemos behind the same graph contract and expose selected reads or writes through MCP or another authenticated interface. The publication rules below govern which revisions move between deployments regardless of the client interface. Keep operational work, check receipts and repository-authored rules with their existing owners. The company can own centrally authored records such as approved product specs and retain permissioned, durable copies or resolvable immutable versions of shared source documents. For example, a company-owned meeting record can be cited by a draft PRD. An authorized product owner approves its version. The plan and later release link to that revision. Other authorized teams can resolve the same approved bytes when the original employee is offline. [Memory-provider boundary](engine-memory-boundary.md#responsibilities)

In phase one each graph record carries its owner’s sharing classification. Raw developer transcripts default to `local-only`. Other project knowledge defaults to `shareable`. Owners may narrow the classification. Classify a relationship as local-only if its assertion or either endpoint is local-only. Phase one keeps all records on the machine. A lesson’s activation governs whether workers receive it as advice, independently of its sharing classification.

Once company sync is enabled for a project, its publisher uses the same policy for existing eligible records and new revisions. It checks current classification, permitted fields and audience and records the exact published revision after acknowledgement. Changing a published record to local-only withdraws the company copy through the existing withdrawal path.

The publication writer builds the company record locally from permitted fields. For a check result these can include the shared project and check revisions, candidate reference, observed outcome and an authorized evidence reference. A failure can be published before a repair exists. A lesson adds its reviewed trigger, action, exceptions and applicability. Publish links only between shared records. If the original receipt must remain private, the publisher can issue a scoped statement of what the runner observed. Label that statement so readers know which evidence they can inspect.

Raw prompts, assistant replies, chat identifiers and private source locators stay outside this publication path. Treat assertion messages, logs and model-written summaries as free text that may quote a prompt or expose customer data. A standing project policy can automatically share the structured fields it authorizes. A record can remain shareable while the publisher omits a private diagnostic field or a link to a local chat.

Use a durable replay cursor after local commit, stable event and source-revision IDs, idempotent apply and explicit withdrawal records. A central record exposes its visibility and freshness. Online authorized colleagues can discover it after acknowledgement. Offline devices reconcile on reconnect. Disagreement on a shared edit returns a revision conflict to the owner. A centrally visible lesson becomes eligible for local retrieval only after a current scope, access, source and compatibility check. A company-wide entitlement to discover knowledge and evidence of cross-project applicability are different properties. When current access or revocation cannot be verified, omit company advice while local execution and locally owned knowledge continue.

## November 2026 evidence behind the design

- XRepoSkill verified candidate rules drawn from divergent successful and unsuccessful trajectories and tested on unseen repositories. It reported a 10.3 percentage point mean DeepSWE gain over its baseline. Its same-agent comparisons control for more differences than a local/frontier handoff. [XRepoSkill](https://arxiv.org/html/2609.36807v1)
- Across five domains, different model pairs gained or suffered from generated skills. Experiments comparing task-level and subtask-level skills favored narrow, reusable subtask instructions on average. Test on intended consumers. [Skill consumption study](https://arxiv.org/html/2605.23899v1) · [Cross-task transfer](https://arxiv.org/html/2608.20274v1)
- REM reported 17% fewer cost-weighted tokens with structured experience. Its resolution change from 24.9% to 27.6% was statistically inconclusive. PAST-Bench found Hermes gained 0.26 on factual memory and 0.05 on procedural reuse with one fixed model. Retrieval and actual ability need separate evidence. [REM](https://arxiv.org/html/2610.27377v1) · [PAST-Bench](https://arxiv.org/html/2608.04003v1)
- SkillCommit tested generalizations against related cases and retained the originals. Hermes documents review-driven memory and skills. Copilot Memory documents rechecking citations against current code. These are grounds to preserve evidence and revision history, and hypotheses to test in this engine. [SkillCommit](https://arxiv.org/html/2608.15165v1) · [Hermes review](https://hermes-agent.nousresearch.com/docs/user-guide/features/memory) · [Copilot Memory](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-memory)

## Acceptance and failure cases

| Boundary | Demonstration expected of an implementation |
| --- | --- |
| Local graph and restart | Offline, create the product-to-task-to-evidence-to-lesson chain. Recover it after a crash. Rebuild the projection with the same authorized answers. Duplicate handoff capture yields one logical transition. |
| Integrity and authority | A model can create a candidate only. A stale operator edit conflicts. A forged edge or stale projection cannot substitute another project, revision, acceptance or policy. |
| Retrieval and withdrawal | An applicable local model receives the exact active revision. Irrelevant, incompatible or withdrawn advice is absent. Record omitted required context separately and block only under the owning instruction contract. |
| Outcome and transfer | Original repair and independent unseen transfer are reported separately. A harmful lookalike or stale case remains visible. Measure full cost and preserve unknown outcomes. |
| Publication privacy | Put a distinctive private phrase in both a developer prompt and a failing assertion message. Publish the allowed failure, verification and reviewed lesson. An authorized teammate can trace their shared links. The phrase and private chat reference are absent from the outgoing payload, company search and resolved shared evidence. |
| Hosted extension | Two authorized clients can see the same eligible publication after acknowledgement. Duplicate and out-of-order delivery cannot revive a withdrawal. Restricted clients cannot retrieve the content or infer protected links. An offline worker can continue local work. |
