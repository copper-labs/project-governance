---
id: spec.engine-learning-glossary
title: Plain-English guide to checks, repairs and learning
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Explains the terms used in the proposed harness, verification and knowledge graph through one worked example.
---

# A plain-English guide to checks, repairs and learning

Imagine we fix a chat app. After someone loses permission to use a tool, restoring an old chat must keep that tool hidden.

## The three terms to know first

| Term | Everyday meaning | In the chat example |
| --- | --- | --- |
| **Check definition** | What to test and what counts as a pass. We can use the same definition many times. | Check T7 says “Restore a chat after revoking tool access. Pass if the tool stays hidden.” |
| **Check run** | One execution of one check definition on one version of the work. A tool can report several such runs in one job. | Run E1 found the tool still visible. Run E2 used the same check after the fix and found it hidden. |
| **Stage** | A named checkpoint in a plan. It says which checks or decisions the team needs before moving on. | Our verification stage requires the app to compile and the restored-chat test to pass. |

The **stage verdict** is the recorded answer for that checkpoint. The first fix compiled (run B1), but its restored-chat test failed (E1). The repaired code compiled (B2) and passed the test (E2), so it cleared this stage. A later release stage can still require a device test and release approval.

## Doing the work

| Term | What it means |
| --- | --- |
| **Requirement / PRD** | A requirement states a behavior the product needs. A product requirements document (PRD) collects requirements and explains why they matter. |
| **Specification / plan / task** | The specification describes the intended behavior in enough detail to build it. The plan organizes the work and checks. A task gives someone a bounded piece to carry out. |
| **Harness / governance** | The harness organizes work and chooses who acts next. Governance applies the project's rules and records what the evidence allows it to declare. The IDE is where the operator sees and directs that work. |
| **Worker / route** | A worker performs an assignment. A route identifies an allowed way to reach one, including the model, tools and account or local runtime it can use. |
| **Attempt / candidate** | An attempt is one worker's try at a task. A candidate is a particular version of the resulting work that we can inspect or test. The same worker can make another attempt. |
| **Retry / escalation / handoff** | A retry gives the current worker another try. Escalation selects another eligible route. A handoff passes the exact work, failure evidence and open questions to the successor. |
| **Suite / assertion / coverage** | A suite groups tests. An assertion says what must be true. Coverage here tells us which expected work actually ran, such as one required test on the intended device. |
| **Build / unit test / integration test** | A build checks whether the software can be put together. A unit test checks one small piece. An integration test checks how pieces work together, such as permissions and restored chats. |
| **Job** | A job is one launch by a tool such as a continuous integration (CI) service. It can run several checks. We can record separate results only when the tool tells us what happened for each. |
| **Runner / receipt** | The runner executes a check. Its receipt is the original record of what ran, on which inputs, and what happened. The graph’s check-run record points back to that receipt and its evidence, such as a compiler diagnostic. |
| **Failure / inconclusive result** | A failure means the check observed a violated condition. An inconclusive result means we lack a reliable answer, for example because the device disconnected before the test finished. |
| **Verification / acceptance / release** | Verification establishes which checks passed on this version. Acceptance records the owner's decision that the work meets its purpose. Release records what was actually shipped. |

## Keeping and reusing knowledge

| Term | What it means |
| --- | --- |
| **Knowledge graph / ontology** | A knowledge graph connects records so we can follow them. The ontology is the agreed vocabulary for record types and relationships. |
| **Node / field / edge** | A node is one record, such as a check run. A field is a fact inside it, such as “failed.” An edge is a named connection to another record, such as “this run checked candidate C1.” |
| **ID / revision / digest** | The ID names the thing. The revision names a particular version. The digest is a fingerprint used to confirm that the content still matches that version. |
| **Owner / provenance / lineage** | The owner can author or correct the record. Provenance tells us who asserted a fact and what supports it. Lineage is the path connecting facts, such as a requirement to a shipped change. |
| **Local-only / shareable / shared** | Local-only keeps a record on the machine. Shareable means the company service may receive it when project sync is enabled. Shared means the service has acknowledged that revision for its authorized audience. |
| **Projection / adapter** | A projection is a searchable view rebuilt from the owners' records. An adapter lets the harness use that view through the same interface whether SQLite, Mnemos or another system stores it. |
| **Candidate lesson / activation** | A candidate lesson is a proposed piece of advice. Activation records an operator's decision that the harness can offer this wording to a particular group of workers. |
| **Scope / freshness anchor / withdrawal** | Scope says where the advice applies. A freshness anchor names something that must still match, such as an adapter version. Withdrawal stops the harness offering the advice on future work. |
| [Groundkeeper](engine-groundkeeper.md) | The harness's background quality loop. It checks saved lessons and their evidence as things change and revisits older records over time. |
| **Delivery / observed use / transfer** | Delivery records that the harness sent the advice. Observed use means a worker then carried out its specific step. Transfer means the advice helped on a different task. A separate comparison measures that benefit. |

[See the actual records and relationships for the chat repair.](engine-learning-graph-model.md#what-lives-inside-a-node)
