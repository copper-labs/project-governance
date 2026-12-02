---
id: research.task-steering-suite
title: Task steering scenarios for local decision models
type: guide
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Replayable synthetic operator conversations, blind choices and a scorer for comparing model steering advice.
---

# Task steering scenarios

Can a model understand how the operator just changed a running task? This suite gives a model the visible task state, conversation so far, observed worker events and four possible interpretations. It chooses one. The correct choice says what should happen to the task and its surviving requirements. The harness still validates the revision, checks authority and owns execution.

The [full decision-model suite](pipeline.md) adds assignment, repair diagnosis and lesson matching to these intake cases and compares candidate models side by side.

## Cases

| Set | Cases / turns | Includes |
| --- | --- | --- |
| [Development](dev.jsonl) | 12 / 32 | Straight start, status, a suggested cause, a separate deliverable, the same “nice, that works” in two contexts, partial undo, repeated edits of the same sent message including a deleted clause, a within-message self-correction with a partially ambiguous request, and a paused task resuming with a narrower scope. |
| [Reserved evaluation](holdout.jsonl) | 11 / 30 | Independent product contexts with mixed requests and active work. Reserve the messages and their answer keys for the frozen comparison. |

**Example.** The operator changes invoice export from comma to semicolon, then from UTF-8 to UTF-16. They say “scratch the utf16 thing, back to utf-8. keep the semicolons.” The next worker must preserve the header and two-decimal amounts as well. When a worker reports a green test against the original comma fixture, the feature stays open. The [pipeline example](regression-example.json) spells out the state after every turn and the external observations a controller test must make.

Opus 5.5 at high effort drafted 16 scenarios in two independent runs with fallback disabled. Editorial reconciliation shortened the expected choices, corrected a conversational plan-agreement case to respect its explicit approval control, and added the sent-message edit case. Gemini 4 Carbon at high effort reviewed all 43 original turns. The Carbon-reviewed intake revision contained 46 turns after reconciliation. It includes the two new compound requests, explicit prior clarification questions where a later reply refers to them, and choices revised to remove a punctuation shortcut. All examples are synthetic. Gemini found that a rule reading only the answer choices could score 21/21 on the original reserved set. On that 22-turn reserved revision the same rule got 4/22 with seed 17. This is a fixture check, not a candidate-model score. Freeze the reserved set before comparing candidates. Its answer key is in this repository; tuning against it consumes it as a holdout.

Four later conversations add 16 turns of informal steering. Each opens with an operator's substantial, loosely worded request. Later messages use the original wording, an ordinal (“the second one”), a nickname or a pronoun. Two conversations use the exact same follow-up with different correct referents. The right response sometimes changes the task, sometimes confirms a surviving requirement, and sometimes asks one question. These additions were authored after the Carbon review.

## Run the same comparison

Run the fixture and scorer regressions with `python3 test_suite.py`. They check blind export, scoring and how often trivial length or punctuation rules select the key. Run the comparison from this directory with Python 3. The endpoint must already be running locally. Use a model tag installed on that endpoint. For System One, point the adapter at the local endpoint serving the specific candidate. The exported IDs belong to the evaluator and stay out of model input.

```sh
python3 evaluate.py export --split dev > /tmp/steering-dev.jsonl
python3 run_local.py ollama --model qwen3.8:27b-mlx --url http://127.0.0.1:11434/api/chat < /tmp/steering-dev.jsonl > /tmp/steering-qwen.jsonl
python3 evaluate.py score --split dev --predictions /tmp/steering-qwen.jsonl
```

```sh
python3 run_local.py system-one --url http://127.0.0.1:8000/v1/systemone < /tmp/steering-dev.jsonl > /tmp/steering-decision.jsonl
python3 evaluate.py score --split dev --predictions /tmp/steering-decision.jsonl
```

Both adapters pass the same instructions, task, history and option text. Chat uses a constrained JSON reply. System One uses its native choice operation. A custom adapter can emit one JSON object per line with the envelope ID and a single letter, for example `{"id":"<exported id>","choice":"C"}`. The scorer has no model dependencies. [Decision model operation](https://huggingface.co/vllm-sr/Decision-1.0-Lux-9B) · [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)

For the comparison, use `--split holdout` on both export and score. Option order changes reproducibly with `--seed` (default 17). Each turn gets only its observed history, including the current message. No future turns, rationales, case names or labels reach the model. Record model revision, quantization, runtime, hardware and seed. Use `--think off` or `--think on` to reproduce an Ollama thinking setting; omitting it uses the model default. The runner preserves per-turn elapsed time. Separate cold startup when comparing speed.

## Read the results

- **Turn accuracy** counts each turn once. **Whole scenarios correct** requires every turn in that scenario to pass. Each intent group reports whole-turn accuracy on examples carrying that label. A mixed turn contributes to each group and once to the whole-turn compound count. Inspect a wrong choice to see which part it missed.
- **High-consequence errors** count specifically marked wrong choices that breach authority, privacy or a required verification gate, falsify evidence or worker settlement, or discard protected work. Ordinary interpretation mistakes such as choosing the wrong duration still count against accuracy. Report the count and the number of turns offering such a choice. Missing or malformed answers count against accuracy and are reported separately. The scorer prints the full report and exits nonzero for missing or invalid responses. Unknown or duplicate IDs prevent scoring.
- The report identifies failed turns and explains the expected disposition. Inspect those explanations and compare paired misses on the same turns. Use the development cases to refine prompts or the choice vocabulary; keep a fixed reserved comparison.
- This is a small recognition benchmark with author-supplied choices and a fixed history. It measures neither free-form extraction of a new requirement nor the effects of a wrong earlier prediction on later state. Before adopting a default model, add a free-response check on unseen examples and replay critical cases against the real controller. Include a deterministic explicit-command baseline and compare against chance (one in four). No model has been qualified by this suite yet.

[Implementation checkpoint for steering](../../exec-plans/completed/harness-delivery/02-steering-routing.md) · [Control-loop test architecture](../../specs/engine-harness-control-loop-testing.md)
