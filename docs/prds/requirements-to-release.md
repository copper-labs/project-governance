---
id: prd.requirements-to-release
title: Taking a requirement through release
type: prd
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Product requirements for turning agreed intent into reviewable work and tracing the result through release.
---

# Taking a requirement through release

A product lead should be able to answer three questions. What did we agree to build? How will we tell whether it works? Which version reached users? Today a meeting, a plan checkbox, a passing build and a release can each give a different answer.

## The operator journey

A product lead brings a meeting decision or a direct request into the IDE. The operator drafts a requirement with a concrete example and resolves any decision that changes the intended behavior. Engineering can then specify the design, divide it into independently verifiable work and carry the agreement forward even if the implementing worker changes.

| Product requirement | What the operator must be able to observe |
| --- | --- |
| D1. Capture intent | A draft identifies its source, proposed behavior, acceptance criteria and open questions. The owner can correct the draft before approving its revision. |
| D2. Bind work to the agreement | From an admitted task, open the exact plan item and spec revision, see the checks required at this stage and see who owns any outstanding decision. An exploratory task can begin without an approved product spec. |
| D3. Handle a changed requirement | A material edit identifies the affected plan items and evidence. The operator can see which claims remain historical and which checks or decisions the new version needs. |
| D4. Coordinate release | A release owner can inspect the candidate, covered requirements, required architecture, quality and device checks, missing results, approvals and target environment. Publication follows the project's configured authority. |
| D5. Inspect the task trace (accepted for 5.x) | Expand each governance stage to see its decision, the evidence it used and the harness steps underneath, including retries and waits. See elapsed time and reported input and output tokens by model and inference location. A provider session with limited visibility shows its known totals and labels the missing detail. [Task trace](../specs/engine-harness-telemetry.md#expand-a-task-to-see-time-and-tokens) |

## Acceptance example

A requirement says a restored chat must respect revoked permissions. A unit test passes on a fresh chat. The operator can still see that the restored-chat criterion is open. After a device test passes on the release candidate, the release owner can trace that result to the requirement revision. If deployment fails, the recorded state shows a verified candidate and an unsuccessful deployment.

The local workflow accepts versioned Markdown as its product source. A hosted company document owner can supply the same versioned references later. [Lifecycle specification](../specs/engine-requirement-lifecycle.md)
