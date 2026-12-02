---
id: prd.learning-from-repairs
title: Reusing what a repair taught us
type: prd
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-25
summary: Product requirements for turning an evidenced repair into scoped guidance and testing its value on later work.
---

# Reusing what a repair taught us

A developer should be able to correct a worker once and have a later worker benefit, even when the later request uses different words or a different model. The operator needs control over which advice becomes reusable and a way to retire advice that has stopped working.

## From a repair to reusable advice

| Product requirement | Acceptance case |
| --- | --- |
| L1. Preserve what happened | Inspect the original failure, partial work, handoff and verified outcome. If inputs were lost or tools changed, the record identifies what can still be concluded. |
| L2. Review a specific lesson | The operator sees the proposed diagnostic, the condition where it applies, an exception and a way to verify it. They can edit, activate, dismiss or withdraw a revision. |
| L3. Help a future worker | On an eligible task, the harness supplies concise advice, why it matched and an evidence reference through the worker's normal context. On unrelated work, the worker gets no extra instruction. |
| L4. Distinguish delivery from improvement | The operator can tell whether advice was offered, whether use was observed and whether an independent comparison found it helpful for that worker class. Unknown outcomes stay visible. |

## Coding techniques in phase one

The proposed [learning feedback loop](../specs/engine-learning-feedback-loop.md) expands L3 and L4 to cover a first attempt on adjacent work, including how to surface a possible comparison and how to measure the cost of a false match.

When reviewing a coding lesson, the operator can see which behavior the code must preserve, where it applies and one case where a similar-looking change needs different behavior. The lesson can point to an existing project helper that provides the required behavior.

The operator can inspect a check that catches a plausible wrong fix and also exercises a valid outcome. For example, dropping every callback keeps a stale result off screen but also hides the current result. Evidence for the repair and evidence that another worker benefited from the lesson remain separate. [Coding lesson review](../specs/engine-learning-graph.md#reviewing-a-coding-technique)

## Acceptance example

A repair reveals that a session captures its tools when it starts. One week later an operator asks about changing account roles in an open chat. If the task touches the same session contract and the active advice covers that worker, the harness offers the diagnostic. The worker still runs the appropriate checks. A change to the toolbar's color should retrieve nothing from this episode.

Capture and review must work offline. Review effort, unnecessary advice, repeated mistakes and accepted task outcomes matter alongside cost. Widening a lesson's default audience requires evidence for the wider scope. [Learning specification](../specs/engine-learning-graph.md) · [Task intake and lesson retrieval](../specs/engine-task-intake-recall.md)
