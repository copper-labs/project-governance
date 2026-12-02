---
id: research.graph-quality-checks-2026-11-21
title: Checking the accuracy of graph records
type: research
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Proposes local checks for factual claims and a small review path for claims that need judgment.
---

# Checking the accuracy of graph records

An accurate record says only what its evidence supports. Consider a receipt showing that a restored chat hid a revoked tool. It supports a claim about the displayed tool list. It leaves open whether a direct attempt to invoke the tool would have been refused.

| Question | Proposed check | Example finding |
| --- | --- | --- |
| Does the record connect to the intended source? | Resolve the authorized reference and compare its revision, digest and subject. | The receipt belongs to yesterday’s candidate. |
| Does the structured claim agree with the source? | Compare the stated check, result, candidate, environment and coverage with fields in the original receipt. For a stage verdict, also consult the plan’s required checks. | The summary claims a device pass. The receipt shows simulator coverage only. |
| Does the explanation go beyond the observation? | During existing lesson review, show the claim beside the supporting and contrary evidence. Ask which part the evidence establishes and where it stops. | A reviewer narrows “access was revoked” to “the restored chat hid the tool.” A separate invocation check could support the broader claim. |

Run the first two checks locally on new or changed records. Revisit a small rotating set of older records while the host runs. Include records selected from the original source so that a missing graph entry can be found. Record the checked revision, source, coverage and outcome. Distinguish an explicit contradiction from a claim with insufficient evidence and from a source that is temporarily unavailable. Recheck the latter when it becomes accessible.

For free text, start with the existing operator review of new lessons. For previously active advice, surface a confirmed counterexample or review a small sample to catch problems that produced no warning. Show which records were examined and how many had each outcome. Only the record owner can narrow or correct its wording. Use locally authorized evidence and keep transcript retention optional.

This is a proposal for discussion. It reuses the [repair evidence](../specs/engine-repair-evidence.md) and [lesson review criteria](../specs/engine-learning-graph.md#reviewing-a-coding-technique). The [agent-memory integrity research](2026-11-21-agent-memory-integrity.md) follows a corrected lesson through to the next worker. Whether an accurate lesson improves another worker’s results remains a separate [transfer evaluation](../specs/engine-learning-graph.md#evaluating-improvement).
