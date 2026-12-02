---
id: research.decision-model-use-cases
title: Where a decision model helps in the development harness
type: guide
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Four plain-language decisions, realistic scenarios and one scorecard for comparing local and hosted models.
---

# Where we would ask a decision model

A decision model gets a short description of a situation and a bounded question. It proposes an answer. The controller owns the task and decides whether an action can run. Most steps already have their answer in the workflow state.

| When | Plain-language question | Example | What happens next |
| --- | --- | --- | --- |
| When an operator starts or updates a task | What did they just ask to change? | “Back to UTF-8, but keep the semicolons.” | Propose changing the encoding on the existing task. Preserve the delimiter. If one part is unclear, ask about that part. The controller checks revision and authority. |
| Before assigning work, if the request is unclear | What kind of work is this? | “Can you check this?” can mean reviewing one patch or reviewing the finished feature. | Use the current plan and attachments to identify the requested work. Code applies the stage table, pin, access and budget. An explicit stage or named control already answers the question. |
| After a confusing failure | What seems to have gone wrong? | A device disconnected before the test ran. A different case records the same failure on two distinct candidate builds. | Propose recovering the device, requesting missing evidence or investigating the code. The runner supplies the verdict. Code counts comparable failures and applies the escalation rule. |
| When preparing the next worker's input | Which previous lesson fits this problem? | “It shows up twice after reconnect” could mean duplicate writes or duplicate screen updates. | After permissions, activation and scope checks, compare the remaining lessons with the trace. Deliver the applicable one or omit advice. The graph records delivery separately from observed use. |

**Rollout.** Start with intake in batch 2. Compare advice against the expected interpretation while the regular controller continues to operate. Test assignment and repair offline to see whether a model adds value over the stage table or existing evidence rules. Try lesson matching once batch 3 has real local repair records. Stop, Pin, build execution, approval, feature verification and publication remain explicit controls or code-driven checks.

## One suite, four scores

The [steering fixtures](README.md) contain 23 conversations with 62 scored turns. The [pipeline fixtures](pipeline-cases.jsonl) add 18 scenarios, six each for assignment, repair and lesson matching. Together there are **41 scenarios and 80 decisions**. The development split has 41 decisions and the reserved split has 39. Gemini Carbon reviewed the initial intake fixtures. The 18 pipeline scenarios were authored separately. Each fixture supplies the observed context, one expected choice, three alternatives and the reason. Some cases deliberately have a deterministic answer; the model score on those is a comparison against the code baseline.

Every candidate gets identical questions and shuffled option text with the same seed. The published model leaderboard measures other tasks. Here each row in the comparison has four job scores, whole conversations correct, consequential errors and missing or invalid answers. Examine which errors matter before adopting a default. The larger intake set dominates the overall count. Each additional use case has only three reserved examples, so one miss changes that lane's count from 3/3 to 2/3. These are smoke and regression cases. For qualification add independent unseen examples, especially free-form extraction and ambiguity, then measure on the intended hardware.

## Run a comparison

From this directory, export the packets once for a local candidate. Use the Ollama adapter for a compatible chat model or the System One adapter for a locally served decision model. Native MLX weights require a compatible decision runtime or a small adapter returning the same ID/choice format.

```sh
python3 evaluate.py export --split holdout --use-case all > /tmp/pipeline-packets.jsonl
python3 run_local.py system-one --url http://127.0.0.1:8000/v1/systemone < /tmp/pipeline-packets.jsonl > /tmp/pipeline-local.jsonl
```

For a supported hosted model, the hosted runner uses the bundled synthetic fixtures and the model ID you supply. It requires a configured OpenRouter key and makes one paid inference call per decision. Run it once per model and keep a separate output file for each. The local suite requires no account. [OpenRouter Decisions reference](https://openrouter.ai/docs/api/api-reference/alphadecisions/submit-a-decisions-request)

```sh
python3 run_hosted.py --model liquid/d1.2-ultra --split holdout --use-case all > /tmp/pipeline-hosted.jsonl
python3 evaluate.py compare --split holdout --use-case all --run local /tmp/pipeline-local.jsonl --run hosted /tmp/pipeline-hosted.jsonl
```

Select `--use-case intake`, `assignment`, `repair` or `lesson` to export and compare one job on its own. Use `score` with one prediction file for per-error rationales. Keep split, seed, fixture revision, model revision and settings together. Responses from any other runtime can be scored as JSON Lines with the exported ID and a choice from A through D. Hosted transport examples were exercised with recorded-shape test responses. The [trial report](../2026-11-22-harness-model-trials.md) records live synthetic comparisons and a context-free control. Use that report for interpretation and route qualification status.

[Published benchmarks and model shortlist](../2026-11-21-model-routing.md#decision-models-for-the-task-controller--november-21-2026) · [Version 5 implementation plan](../../exec-plans/completed/2026-11-21-development-harness.md)
