---
id: review.engine-learning-feedback-loop
title: Learning feedback loop review and decisions
type: review
status: draft
owner: project-governance
created: 2026-11-25
updated: 2026-11-25
summary: Reconciles two independent critiques of first-attempt recall and identifies what the pilot must establish.
---

# Learning feedback loop review and decisions

Two reviewers independently read the same initial draft. Gemini 4 Neon used XHIGH through Google's Gemini Developer API after the configured key received a 403 from Vertex AI. Claude Fable 5.2 used High with fallback disabled. The first draft allowed two leads, left the adjacent-match decision underspecified, and required reporting results without setting a rollout decision. The [revised proposal](../specs/engine-learning-feedback-loop.md) incorporates the decisions below.

| Review finding | Decision for the proposal |
| --- | --- |
| Both reviewers found an unowned leap from different words to an asserted match. Fable identified a route around lesson activation. | Let search suggest broadly. Require owner-approved observable transfer cues and a trace from each matched fact to the assignment or an authorized observation. Use a fixed rendering. A lesson without an adjacent-use cue remains eligible for its existing exact use. |
| Both flagged scarce intake evidence. Fable suggested trying worker-requested lookup. | Measure the fraction of real tasks with usable intake facts. Allow lookup after a first observation and test the value of a proactive first brief against exact lookup. An ambiguous case can proceed with no lead. |
| Both flagged misleading advice, unknown benefit and leakage from hindsight. | Keep cutoff-correct historical replay distinct from a simulation with newly authored cues. Use a frozen holdout, repeated controlled runs, blind labels and a predeclared gain, harm and cost decision. |
| Both flagged disclosure through snippets, private graph records and omission logs. | Scope the search before ranking. Verify the destination before transmitting the summary. Send reviewed fields only. Fail closed on advice if eligibility cannot be checked. Exercise withdrawal before and after send. |
| Both distinguished a wrong analogy from an incorrect lesson. Neon proposed automatic demotion. | Attribute a miss or detour to the individual match and its cue. Retain independent proof for the original repair. Suspend a pilot cohort at its declared harm limit. The existing owner decides whether to revise or withdraw advice. |
| Neon separated crash recovery from a new retry and identified small-context bias. | Recover the same authorized brief on restart. Suppress tried leads on a fresh attempt unless new evidence changes the comparison. Report omissions and escalation by worker class. |
| Both challenged the second lead and the worker-setup experiment. Neon also raised curation cost. | Start with one optional lead. Measure authoring time on recurring or costly repairs. Defer a second lead, meaning-based indexing and experiments that alter the worker's setup until evidence justifies them. |

Fable rechecked the revision. It kept one blocker open until the specification named the component that binds intake facts, the vocabulary owner, the intake coverage floor and the conditions for opening a worker-visible pilot. Its final focused review closed that blocker. We also named who sets the lookalike cap and included the lesson and vocabulary revisions explicitly in byte-for-byte replay.

The remaining product decisions require data. The project owner must set the minimum useful lift, tolerable wrong-lead rate, time and cost ceilings, and evaluation size before reading the relevant results. A good result on one worker or one family of tasks qualifies only that measured scope.


## Second review of the graph and local embeddings

The second pair independently reviewed the same expanded draft (SHA-256 `bf07d672763351ecca777a13943684e253ca69c3810f843c3e6a33b12f371d55`). This round supersedes the earlier deferral of vector indexing for shadow evaluation. The pilot compares scoped lookup with two local encoder profiles. Worker-visible adoption still depends on measured benefit.

| Finding and disposition | Change in the specification |
| --- | --- |
| Fable found that fuzzy search could improve the shortlist without changing any worker input. | Score the whole path from retrieval through eligible cue, selected lead and actual packet. Include direct lookup of eligible cues as a cheaper control. A useful neutral diagnostic may have its own reviewed, observable trigger. |
| Fable found that visibility, holdout leakage and ambiguous denominators could invalidate the comparison. | Freeze the vocabulary, cue, encoder and decision rules before the holdout. Count prevalence, cue coverage and lookalike harm with separate denominators. Compare candidate generation, packet quality and actual task success. |
| Fable challenged the authority of a diagnostic composed at dispatch. | One owner-reviewed diagnostic supplies the question and expected outcomes. Neighboring records can explain or qualify it through authorized references. Their presence never invents new advice. |
| Fable challenged failure identity, repair attribution and crash replay. | Bind each finding to the exact check, assertion, candidate and outcome. Suppress disproved diagnostics by stable identity across wording edits. Refresh authority before resending. A different packet gets a separately authorized, linked dispatch. Earlier receipt and observed model identity remain intact. |
| Neon independently found that a predicate lookup can already return all bound cues. | Preserve direct candidate retrieval and compare it head to head. A fuzzy-only hit with no qualifying diagnostic stays out of the packet. Offline vocabulary discovery remains an option if vectors yield no extra useful packets. |
| Neon found bias from mixing node types and two-vector lessons, and contamination from worker-requested searches. | Fuse lesson ranks only, deduplicate each channel before capping, and give check entry points the same separate budget in every arm. Compare proactive and worker-requested recall separately. |
| Neon challenged withdrawal and changing access inside one otherwise valid index partition. | Mask ineligible IDs before scoring or charging visits. Apply live revocations to every active and restored generation. Test a high-scoring withdrawn or hidden row against its complete absence. |
| Neon asked for independently traceable cues, assertion outcomes and composed checks. | Add separately reviewed cue revisions and per-run assertion-result links. Keep the diagnostic under one existing review owner. Defer a separate library of composable checks until actual cases require it. Keep failure as a candidate outcome and authorship as an evidenced role. |

The reviews used Gemini 4 Neon with XHIGH on the Gemini Developer API and Claude Fable 5.2 with High and fallback disabled. Neon's initial request reached its generation limit; the retry completed at the same model and effort on the same reviewed input. Fable rechecked the evaluation denominators, neutral diagnostics, delivery replay and cue identity. Its focused closure found its remaining blockers resolved. We applied its final wrong-lead wording correction and made omission after disablement explicit. Neon reviewed the frozen expanded draft. Its dispositions above are the author's reconciliation.

At the close of the second round the team had specification reviews. The subsequent synthetic replay and final review below update that evidence.

## Final review and decisions

Gemini 4 Neon at Extra High and Claude Opus 5.5 at High independently reviewed the revised learning spec, Groundkeeper spec and replay report. The common packet had SHA-256 `38d3230bc8a58f249fec7df2c09697b281656d56df27f1f9dcbe19bbc3c9726a`. Vertex AI denied the request. Neon completed on the Gemini Developer API with XHIGH after a shorter response format resolved a generation-limit failure. Opus ran with fallback disabled. Its focused recheck closed its four substantive findings. The final simplification and the choices below are the author’s reconciliation.

| Finding | Disposition and how to check it |
| --- | --- |
| Both reviewers found that flat cue tags can join unrelated events. | Use structured, event-bound facts at intake or on retry in the first installed shadow. Prose and pixels can find candidates. Only an explicit authorized comparison can join separate readings. Exercise the same words on two different subjects, the same subject yesterday and today, and a valid two-window comparison. Defer prose-binding rules until field coverage shows a need. |
| Neon found that the check-only reference run never compared all eligible cues. | Add a direct-cue control before field shadow. An inspection of the fixture found an acceptable flat-cue candidate on 35 of 36 positives. For six of those 35 the acceptable candidate was missing from the capped words-and-graph shortlist. This measures candidate availability. Selection, event eligibility and correct silence still need testing. |
| Opus found that purging an index could erase or expose the explanation of an old decision. | Record each lookup decision in the existing assignment trace, including disabled and no-lead outcomes, input references, applicable revisions and budget. Review it at its old cutoff under current access. Missing and revoked evidence cannot establish a search miss. Test revocation followed by purge and recovery. |
| Neon challenged reuse of the exact-patch witness for adjacent diagnostics. | Keep those diagnostics out of exact-repair gap rankings. An action specific to a diagnostic can establish use. A missing patch witness leaves use unknown. Verify that a worker who rules out a cause without editing code is not flagged as ignoring a repair. |
| Opus found ambiguity after checker revision changes and in the area denominator. | Keep assignment-based rates so zero-check tasks remain visible. Only an explicit owner decision marks lost comparability or supersession. Keep the case in the unverified queue and outside the affected numerator. A silent checker change cannot settle an old failure. The installed acceptance case covers ten affected tasks and a single area finding. |
| Both reviewers challenged the cost of the proposed search. Opus also asked for a fair gate and an end to inconclusive trials. | Ship the unresolved-case review independently. Compare the direct control with words and a shallow graph. Keep one local text representation. Freeze costs, harm, opportunity, worthwhile gain and a collection deadline before the field holdout. Keep the cheaper qualifying method on a tie. Defer images, split embeddings, approximate indexes and a separate worker-requested experiment. |

Neon suggested dropping embeddings entirely. The synthetic evidence supports keeping them out of the first installed path. The offline Gemma comparison preserves the opportunity to find differently worded prior repairs. Opus proposed removing the separate rule for a neutral diagnostic. The final design uses one rule for all diagnostics. Every prerequisite for asking the question must bind, and the one fact the question would resolve can remain open. The graph, model/effort history and on-demand failure trail remain part of the design.

The [batch plan](../exec-plans/completed/harness-delivery/03-learning.md#next-work-on-adjacent-recall-and-recurring-failures) owns delivery order. The [replay report](../../tests/learning-feedback/README.md) owns the synthetic measurements. Installed shadow, field benefit and worker-visible acceptance remain open.
