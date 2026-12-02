---
id: spec.engine-learning-graph-model
title: Records and relationships in the learning graph
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-25
summary: Defines the meanings, owners and versioned links of knowledge graph records using a worked repair.
---

# Records and relationships in the learning graph

Use this specification when implementing an adapter or asking what a stored fact means. The [product requirement](../prds/project-knowledge.md) defines the questions the graph must answer. The [repair specification](engine-repair-evidence.md) defines how the underlying work and verification happen.

## Initial local schema

The local Rust Mnemos adapter projects these logical records with their exact revisions. The Batch 1 investigation exercises the task-to-plan and check-to-candidate paths. The learning and release branches fill in as their owners ship. Comparison is optional and requires a controlled trial. A source record can reference a shareable decision from a meeting. Raw developer chats stay under local host retention.

```mermaid
flowchart LR
    Q((Requirement)) -->|citesSource| O((Source record))
    S((Specification)) -->|refines| Q
    S -->|citesSource| O
    P((Plan)) -->|implements| S
    T((Task)) -->|executes| P
    P -->|requiresCheck| K((Check definition))
    A((Attempt)) -->|addresses| T
    A -->|usedModel, when confirmed| I((Model identity))
    A -->|continues| A
    A -->|startsFrom / produced| C((Candidate))
    R((Check run)) -->|runs| K
    R -->|checks| C
    V((Stage verdict)) -->|forTask| T
    V -->|usesRun| R
    V -->|checksCandidate| C
    L((Lesson)) -->|derivedFrom / motivatedBy| R
    L -->|derivedFrom / motivatedBy| A
    L -->|supersedes / motivatedBy| L
    D((Delivery)) -->|cites| L
    D -->|belongsTo| A
    X((Release)) -->|includes| C
    M((Comparison)) -.->|evaluates| L
    M -.->|compares| A
```

## What goes in the graph

An arrow reads from subject to object. Each instance binds **exact revisions**, including its own source assertion and visibility. The graph adapter exposes these names in both traversal directions. A client asking “what did this requirement lead to?” follows incoming edges. Stable IDs in the diagram abbreviate immutable revision references. Multiple check executions are separate nodes even when they ran identical test code. [Graph interface and access rules](engine-learning-graph-port.md) · [Worked graph diagram](figures/engine-repair-instance.svg)

| Subject → relationship → object | Meaning and multiplicity |
| --- | --- |
| Specification → `refines` → Requirement · Plan → `implements` → Specification · Task → `executes` → Plan | Versioned, source-declared product links. Any can be many-to-many. A missing declaration is unknown. |
| Attempt → `addresses` → Task · Attempt → `continues` → Attempt | Exactly one owning task per attempt. At most one direct predecessor on this sequential repair path. A handoff records the reason and route. Two attempts may use the same model. |
| Attempt → `startsFrom` → Candidate · Attempt → `produced` → Candidate | The first edge identifies the input snapshot. The second names an output snapshot. An interrupted attempt may have none. A successor can inherit all or part of a failed change. If the input snapshot could not be captured, omit the edge, mark inputStatus as uncaptured on the attempt and keep the repair comparison history-only. |
| Attempt → `usedModel` → ModelIdentity (proposed extension) | Assert from an execution receipt for this attempt. Use the issuer and reported model identifier, with its immutable snapshot or local artifact digest when available. A reported alias with unknown revision is distinguishable from every confirmed version. Store the requested pin, effort or reasoning mode and any observed settings separately on the attempt or call. An opaque host with no observed model leaves the edge absent. |
| CheckRun → `runs` → CheckDefinition · CheckRun → `checks` → Candidate | Exactly one check revision and one candidate input identity per run. Combined inputs use a manifest. Pass/fail and diagnostics belong to that execution. Repeated runs remain distinct. |
| Lesson → `derivedFrom` → Attempt or CheckRun · Lesson → `motivatedBy` → earlier evidence or Lesson | The first links a proposed explanation to the observations it uses. The second records inspiration where a human edit makes a different claim. Neither asserts causation. |
| Lesson → `supersedes` → Lesson · Delivery → `cites` → Lesson · Delivery → `belongsTo` → Attempt | Supersession points to the previous revision. One delivery links one exact lesson to one receiving attempt. Delivery proves the harness supplied it. Actual use can be unknown. |
| Comparison → `evaluates` → Lesson · Comparison → `compares` → Attempt | Optional controlled evaluation names one frozen lesson and the held-out treatment and control attempts with their roles. The comparison owns the outcome, consumer and uncertainty. A later passing check alone supplies no transfer claim. |
| Release → `includes` → Candidate | A release owner explicitly identifies shipped inputs. A passed check alone never creates this edge. |

Keep ordinary values as fields. The worker route, routing reason, result, failure signature, required capabilities, activation scope, source anchors and withdrawal disposition do not need their own graph nodes. The task and document owners assert lifecycle links. The harness asserts attempt and delivery links, check runners supply check facts, and governance records verified evidence and lesson revisions. A model can propose relationships within a candidate lesson. Only the relevant owner commits an assertion the graph may expose as established.

**Example query.** For a restored-session failure, start at lesson L1. Follow its source links to attempts A1 and A2 and check runs E1 and E2. Both cite native receipts and point to check T7 at the same revision. E1 failed on C1. E2 passed on C2. A2 started from C1 and produced C2. That path establishes the observed repair. Querying downstream deliveries of L1 finds a third attempt, A9, if the harness actually supplied it. Only a separate controlled comparison can measure how much L1 helped A9's consumer.

### Proposed links for feedback during a task

The optional discovery capability introduces these versioned references. The evidence runner owns assertion outcomes, governance owns cue activation and the dispatch owner binds origins to a particular delivery. Existing graph clients keep their supported vocabulary.

| Direction | Meaning |
| --- | --- |
| CueRevision → `forLesson` → Lesson | Separately reviewed cue revision attached to one immutable lesson revision. A pause or wording edit leaves the exact instruction intact. Keep a stable cue lineage for disproof and comparison. |
| AssertionResult → `fromRun` → CheckRun | The assertion ID, criterion, observed outcome and occurrence identify an observation on the exact candidate checked by this run. Retain incomparable or unavailable evidence as unknown. |
| Delivery → `usedCue` → CueRevision | Identifies the reviewed trigger for advice actually sent. Multiple source citations do not grant additional delivery credit. |
| Delivery → `triggeredBy` → AssertionResult | Added when a specific current finding prompted the advice. For first-attempt lookup without a current finding, retain authorized intake or plan fact references on the delivery. |

The [learning feedback loop](engine-learning-feedback-loop.md#proposed-graph-structure) illustrates these relationships. Keep author, contributor and independent reviewer roles with the evidenced attempt or call. A failed check describes the candidate's outcome. It does not change the model's role.

## What lives inside a node

**Looking up work by model version.** Follow incoming `usedModel` links to the authorized attempts, their roles, the candidates they produced and the checks on each candidate. Distinct attempts can use the same model version with different effort or evidence. If an attempt used several models, retain call-level provenance and roles where known. An aggregate report can establish participation while leaving authorship unknown. Only attribute a verified repair to a model when the record links its implementation work to the checked candidate. Preserve inherited changes, human edits and separate reviewers. An infrastructure timeout or missing verification leaves the candidate outcome unknown. Historical attempts without model receipts remain readable. The existing protocol requires an explicit adapter capability or protocol revision before exposing this extension.

The [complete worked graph in JSON](examples/repair-graph.json) includes synthetic owner records, every directed link and a lesson activation. It expands the payload so a reader can inspect the contents. The deployed graph stores the identity, limited lookup fields and a pointer to the owner's record. Access checks still apply to the underlying evidence.

Every node has an origin/project, stable ID, immutable revision, kind, owner, visibility, owner locator and content digest. Nodes and edges also carry a sharing classification, independent of who can read them today. The example header supplies the common origin, project, current visibility and default sharing classification. A node's payload carries its particular facts. An edge has its own ID and revision, a named relation, exact source and target revisions, an asserting owner and an assertion source. A few relationships need a qualifier, such as the stage in which a check is required. The [glossary](engine-learning-glossary.md) explains these terms.

| Node kind | What its owner keeps inside | Example |
| --- | --- | --- |
| SourceRecord, Requirement, Specification | Respectively the captured decision with attribution and source, the required behavior with acceptance criteria, and the design that satisfies it. | M1 records the meeting decision. R1 requires revoked tools to disappear. S2 defines the session behavior. |
| Plan, Task | The plan owns stages, obligations, sequencing and acceptance policy. The task names the bounded item, its project and current stage. | P3 requires a successful compile and restored-session test. K4 asks a worker to implement the change. |
| Attempt | Worker route, reason for dispatch, policy version, start/stop status, handoff and observed limits. | A2 inherited the partial fix after the prior worker's allowance ran out. |
| Candidate | Content identity, exact input manifest, base or snapshot reference and retention status. | C1 contains the partial fix. C2 includes the session refresh. |
| CheckDefinition | Kind, runner and version constraints, target or selector, applicability, pass condition and expected coverage. | B4 compiles the editor. T7 tests revocation after restoring a session. |
| CheckRun | Unique execution ID, native parent and command IDs, lifecycle/terminal state, normalized outcome, native status/signal, observed environment, coverage and evidence locator. Capture timing and diagnostics when available. | E1 ran T7 on C1. One test ran. It failed because the revoked tool was still present. An assertion failure and a runner crash retain different evidence. |
| StageVerdict | Task, named stage in a frozen plan/policy, exact candidate, applicable obligations, receipts considered, decision and unresolved reasons. Persist as a projection of the existing governance decision. | G1 failed verification. G2 verified the repaired candidate for that stage. |
| Lesson, Delivery | A lesson holds its trigger, action, exceptions, verification method, consumer class and freshness anchors. Delivery holds what the harness actually sent, when and to whom. Activation/withdrawal is a separate owner record. | L1 describes when to refresh the session. D9 records its delivery to a later attempt. |
| Comparison, Release | A comparison holds its experimental design, scope and measured or unknown outcome. A release record identifies what the release owner actually shipped. | V1 has no scored result yet. Z1 records a synthetic shipment of C2. |

### Check granularity and stage relationships

A **CheckDefinition** describes one independently judged obligation. Its kind might be a compile, unit test, integration test, end-to-end UI journey, device test, lint or architecture rule. Its tool can execute hundreds of cases in one invocation. Use a suite-level run when that suite is the plan obligation. Cite a particular case by its native case ID in the receipt. Give it its own versioned definition only when the plan or learning query needs that case judged separately. One native job can produce several logical check runs if it exposes separate subjects, criteria and outcomes. An opaque CI job yields just the aggregate outcome its evidence supports.

A **stage** is a named checkpoint within a plan. Phase one identifies it by plan revision and stage key. A **StageVerdict** records a decision at that checkpoint for one task and candidate. It can combine many check kinds. Human sign-off, if required, has a separately attributed decision receipt. A model review can supply a finding. Only the authorized reviewer or rule can give that finding gate authority.

The initial desktop stage record describes the checks it verified. Its owner event is `stage-checks-verified`. Treat it as one source of evidence when a transition also requires independent review or sign-off. Release authority still comes from the governing gate and its own receipt.

| Additional directed relation | Meaning |
| --- | --- |
| Requirement or Specification → `citesSource` → SourceRecord | The product owner records the meeting, decision or other source supporting this particular version. |
| Plan → `requiresCheck` → CheckDefinition | Stage key and obligation are edge fields. The plan names the exact required check revision. A different stage can require the same check. |
| StageVerdict → `forTask` → Task · StageVerdict → `checksCandidate` → Candidate | One exact task and candidate per decision. The verdict also pins the plan revision and its stage key. |
| StageVerdict → `usesRun` → CheckRun | One link for each run the owner considered. All counted passes must cover the same candidate and the right check revisions. Native evidence distinguishes missing, skipped, repeated and conflicting outcomes. |

| Plan P3, stage `verify` | Compile B4 | Restored-session test T7 | Governance decision |
| --- | --- | --- | --- |
| Partial fix C1 | Run B1 passed | Run E1 failed | G1 failed the stage. |
| Repaired code C2 | New run B2 passed | New run E2 passed | G2 verified C2 for this stage. |

In the JSON, E1 carries the result, diagnostic and native receipt locator. Its outgoing edges identify the definition T7 and candidate C1. Someone reading E1 can distinguish a real assertion failure from an unavailable runner and find the original report.

The [existing engine check summary](../../components/engine/src/check-summary.ts) already exposes native run identity, subject digest, status, packs, command termination and evidence references. These proposed graph names describe how to connect that evidence across tasks, attempts and time. Projectors must preserve the native parent job, command and case identities. They cannot manufacture a passing child from a green parent or infer which candidate a job tested.
