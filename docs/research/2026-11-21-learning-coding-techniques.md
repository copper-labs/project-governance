---
id: research.learning-coding-techniques-2026-11-21
title: What a coding agent can learn from a specific repair
type: research
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Research and independent design review of how to teach a code-level technique, recognize where it applies and test whether it transfers.
---

# What a coding agent can learn from a specific repair

**Decision, November 21, 2026.** Phase one adopts points 1 and 2 in the [coding lesson specification](../specs/engine-learning-graph.md#reviewing-a-coding-technique). Point 3, using an advisory on a passing edit to retrieve a historical lesson, is deferred. Its benefit beyond showing the advisory itself remains unproven.

The [learning design](../specs/engine-learning-graph.md) already separates a successful repair, a proposed explanation and demonstrated transfer. It covers scoped activation, exclusions, freshness, observed delivery, counterexamples and held-out comparisons. The [intake spec](../specs/engine-task-intake-recall.md) admits new evidence during a task. The [repair spec](../specs/engine-repair-evidence.md#what-verifies-the-repair) already requires a new regression test to fail on the earlier candidate for the intended reason and pass on the repair. The recommendations below build on those decisions.

## What the evidence changes

| Primary evidence available by November 21, 2026 | What it tells us here |
| --- | --- |
| **SWE-Skills-Bench** paired skills-on and skills-off runs on pinned repositories. Across 98 skills, average pass ratio moved from 76.6% to 76.9%. One configuration-library skill gained 17.7 percentage points, while an async-patterns skill lost 17.0 points. The authors observed workers copying template conventions that conflicted with task requirements. Requirements were synthesized from the skills. [Paper, results and limitations](https://arxiv.org/html/2603.15401v2) | Naming a project library can prevent unnecessary reinvention. A detailed template can also steer a competent worker into the wrong change. Treat the local helper as a reference and grade the required behavior. |
| **Getafix** learned from 1,268 human fixes in six Java warning categories. Code surrounding the edit helped rank different fixes for the same warning. Top-choice agreement with the human patch ranged from 12% to 91% by category. [Peer-reviewed paper](https://software-lab.org/publications/oopsla2019_Getafix.pdf) | A diagnostic can identify a family of problems. Facts about the surrounding code determine whether a particular fix applies. This is evidence from automated Java repair, with human-patch agreement as its metric. |
| **CODESKILL** found a positive counterexample to the near-flat average. With a trained skill manager and a frozen Qwen coding worker, average pass rate across three benchmark groups rose from 29.32% to 40.35%. The manager trained on repair trajectories. [Paper, main results](https://arxiv.org/html/2605.25430v2) | Coding experience can transfer when curated for downstream performance. This result combines training, selection and maintenance. It gives us no estimate for a single human-reviewed lesson. |
| **Skill Transfer** found that spelling out steps a strong agent supplied implicitly could help a weaker one. It tested spreadsheet, document reasoning and data-analysis tasks. Gains depended on whether the smaller model could perform the underlying work. **SkillPlumber** investigated whether the relevant instruction was reached and followed before revising it. It used model judgments over traces. [Skill Transfer](https://arxiv.org/html/2611.18624v1) · [SkillPlumber](https://arxiv.org/html/2611.25429v1) | If the local worker misses one operation, try clarifying that operation. Use the check or tool evidence we actually observe. A hidden step in a subscription worker remains unknown. Neither paper establishes this effect on our coding routes. |
| **Teaching Agents to Code Reliably** tested reproductions against patched and reverted code and evaluated whether verifiers rejected incorrect alternatives. **SkillBuffBench** proposed comparing absent, explicitly supplied and automatically discovered skills. Its November 17 version describes a protocol with results pending. [Repair verification study](https://arxiv.org/html/2610.03984v1) · [Skill access protocol](https://arxiv.org/abs/2611.22017) | Test whether a check distinguishes the fix from a plausible wrong edit. Separately test whether the harness can find an otherwise useful lesson. The latter paper supplies an experimental design only. |

## How directly do the studies support points two and three?

**Point two has direct evidence for the testing principle.** Just and colleagues studied 357 real faults across five open-source Java applications. A suite’s ability to catch deliberately faulty program variants correlated with its ability to detect real faults even after accounting for code coverage. A 2026 coding-agent preprint tested verifiers against the same bank of incorrect repairs and correct alternatives. Holding the repair generator fixed and replacing only its verifier increased issue resolution from 31.9% to 36.5% in their experiment. These findings support checking whether a test rejects a plausible wrong implementation and accepts a legitimate one. The incremental benefit of attaching such a test to a reusable lesson for another worker is still unmeasured. [Just et al., FSE 2014](https://homes.cs.washington.edu/~mernst/pubs/mutation-effectiveness-fse2014-abstract.html) · [Teaching Agents to Code Reliably, Tables 4 and 15](https://arxiv.org/html/2610.03984v1)

**Point three has evidence for immediate feedback and mixed evidence for memory injection.** On SWE-bench Lite, GPT-4 Turbo with SWE-agent’s lint-enabled editor resolved 18.0% of issues, versus 15.0% with its editor alone. The editor could reject an error-introducing edit. That experiment bundled prevention and feedback. REM tested timing of a retrieved implementation record on 99 coding tasks. Adding it at the first source edit yielded 25.3% resolution. Adding it on observed struggle and later removing it yielded 27.6%. The reported difference was statistically inconclusive (p = 0.17). Supplying only the initial context document yielded 26.9%. Neither study isolates a non-blocking diagnostic on passing code that retrieves a historical lesson. [SWE-agent, Table 3](https://arxiv.org/html/2405.15793v3) · [REM, Table 3](https://arxiv.org/html/2610.27377v1)

For the proposed pilot, hold the named advisory and all ordinary context constant. Randomize whether the worker receives the linked historical lesson. Score unseen defects fixed, correct behavior preserved, extra edits and total cost. This isolates whether the lesson adds value beyond what the advisory itself already tells the worker.

## Disposition of the three proposals

1. **State the behavior first.** For a late callback, the rule might be “a completion can update the active panel only while that panel still belongs to the request.” The implementation might use a generation token, a task ID plus revision, or an existing guarded update. Name the project helper after inspecting what it actually guarantees. Anchor the reference to its owning contract or file. A historical patch can be useful to an authorized reader, but the ordinary worker prompt needs only the short diagnostic. A helper that checks only identity cannot establish freshness after an edit to the same task.
2. **Give the lesson a test that distinguishes plausible implementations.** Force the completion order. Check both the wrong late write and the valid write that should still succeed. For a multi-edit repair, if a lesson claims one edit caused the fix, try removing just that edit in an isolated check when cheap. Otherwise preserve the narrower claim that the complete repair passed. The ordinary work can clear its stage while the proposed explanation stays unconfirmed.
3. **Deferred experiment: surface a historical lesson on a passing edit.** A green build may contain a new late-write risk that the prompt never mentioned. Let a project-owned advisory check return a stable finding against the current diff, with the check owner, rule ID and exact candidate digest it inspected. Explicitly admit this evidence in the lesson lookup request even when the check passed with an advisory. A new edit makes that observation stale until rechecked. Feed it through the existing authorized-observation path before the next editable turn. A general match for the word `await` would be too noisy. If no trustworthy detector exists, keep manual lookup available. Measure unwanted suggestions before commissioning a detector.

## What a four-case check caught

I ran a small deterministic model of the callback example. The first three cases target an active panel. The fourth writes a completed result to A's own history after the operator has moved to B. The history destination is already keyed to A in this model. It tests whether the update is allowed, with no simulation of storage. The example assumes at most one relevant request per task revision. A UI that permits overlapping requests in one revision may also need a request generation.

| Implementation in the model | Current result appears | Switching to B protects B | New revision of A stays protected | A's history still receives its result |
| --- | --- | --- | --- | --- |
| Always write | Pass | Fail | Fail | Pass |
| Drop every result | Fail | Pass | Pass | Fail |
| Check task ID everywhere | Pass | Pass | Fail | Fail |
| Check task ID and revision everywhere | Pass | Pass | Pass | Fail |
| Check ownership for active-panel writes and address history by original task | Pass | Pass | Pass | Pass |

A test that only checks “B was unchanged” rewards dropping *every* result. Even the ID-and-revision technique from our conversation breaks history if applied to every destination. A useful lesson says which state the callback may write and when. This was a truth-table exercise with no agent, runtime concurrency or measured transfer. For threaded or asynchronous writes, the ownership check must still hold when the write commits.

## Possible future pilot

Use one frozen lesson, one configured local worker and fresh sessions. Give it unseen tasks with different names and code layouts, including one where the destination has changed and the old action would lose a legitimate result. Use the same base code, available helper, tool permissions and budget. Keep the teaching patch, known answers, grader and derived solution material outside the evaluation context. Freeze the behavioral checks before comparing runs.

| Comparison | What we can learn |
| --- | --- |
| Ordinary context, lesson withheld | What the worker already does correctly. |
| Same context, lesson supplied directly | Whether the worker can use this wording when it receives it. |
| Same context, normal harness retrieval | Whether the right task receives the lesson in time and an inapplicable task avoids it. |

Record which required behaviors passed, harmful changes, when advice arrived, and total cost including checks and retries. Repeat across fresh runs before treating stochastic differences as evidence. If direct delivery helps but ordinary retrieval repeatedly misses, investigate the trigger. If both struggle, inspect observable actions for a missing step or a capability limit before rewriting the lesson. Repeat on a second worker configuration before widening the claim. Keep private evidence local and the existing publication rules intact.

## Independent review

Fable 5.2 at high effort reviewed the current learning PRD, architecture and intake flow in parallel with the literature search. It identified three issues: code can gain a relevant shape before any named test fails, a green test can pass vacuously, and a general rule can be conflated with one project's helper.

The repair spec already covers before/after verification, and the intake spec already accepts project observations. The smaller changes are to reuse a qualified advisory finding and to test a plausible wrong implementation when the causal claim matters. Use the existing file or contract anchor for a helper. A new matcher language, mandatory symbol-level hashing and a searchable library of historical patches have no demonstrated need here.

On recheck, Fable judged the behavior/helper split and the new-regression-test clarification resolved at the proposal level. It judged early retrieval conditional. The graph request currently names an observed symptom or failed check. Explicit support for a named advisory on a green candidate is the one interface clarification worth piloting. It can catch a problem before settlement, but only after some source or plan fact exists. A maintainer familiar with the destination contract should choose the counterexample and check whether an existing test can distinguish it. File anchors are a cheap starting point. Changes in helper dependencies can still alter semantics without changing the helper file.

There is already a practical precedent for the timing issue in this repository. A source test changes the observed UI generation during grounding and verifies that the stale operation performs zero mutations. It illustrates how to force the bad ordering deterministically. It supplies no evidence yet about one worker teaching another. [Existing test fixture](../../components/engine/test/optional-computer-use.test.ts)
