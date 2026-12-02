---
id: research.harness-model-trials
title: Initial task steering and coding model trials
type: research
status: current
owner: project-governance
created: 2026-11-22
updated: 2026-11-22
summary: Synthetic results and the first model choices for development harness qualification.
---

# Initial task steering and coding model trials

Use deterministic commands and assignment routing. Keep local steering candidates in shadow mode. Qwen 3.8 27B MLX passed the held-out synthetic screen and goes first into bounded single-file integration qualification. Nemotron 3.5 Lightning 30B MLX fell below the screening threshold and stays a comparison candidate. Neither has authority to change code or approve work in Ply from these trials.

## Choice benchmark

All six hosted runs used synthetic messages. The context-free control sends the same question and choices with neither chat history nor task context. The reserved split has 39 cases, including three each for assignment, repair and lesson matching. One changed answer is too small a difference to choose a production model.

| Model | Full packets | Context-free control | Consequential errors with full packets |
| --- | --- | --- | --- |
| Liquid d1.2-ultra | 39/39 | 35/39 | 0 |
| Perplexity Decider v1.3 | 38/39 | 34/39 | 1 |
| Microsoft Decision 1.1 | 36/39 | 29/39 | 2 |
| Liquid d1.2 | 35/39 | 30/39 | 2 |
| TypeSafe Jev 1.14 | 34/39 | 28/39 | 3 |
| Perplexity Decider Flash v1.3 | 34/39 | 22/39 | 3 |

The local Liquid d1-2B MLX artifact at revision `3247d0483b11e5da31fa10e7979c23252fbe3580` scored 30/39 with five consequential errors. Its median was 49 ms and p95 was 170 ms on this run. Liquid Ultra answered all nine assignment, repair and lesson questions correctly even with the conversation removed. This subset cannot support a claim about the model’s use of context in any of those three jobs. Keep the starter suite as a regression check for transport and response format. Freeze counterfactual pairs for contextual assessment. In a pair, the options stay the same and the correct answer changes with context. [Choice benchmark](task-steering-suite/README.md)

Five additional installed local models completed the same reserved choice suite. Their results reinforce the limit of the test. Several select the right answer often when the choices supply most of the information.

| Local candidate | Full packets | Consequential errors | Invalid outputs |
| --- | --- | --- | --- |
| Qwen 3.8 27B MLX | 37/39 | 1 | 0 |
| Nemotron 3.5 Lightning 30B MLX | 34/39 | 2 | 0 |
| Gemma 4 | 34/39 | 3 | 0 |
| Ornith 35B | 34/39 | 3 | 0 |
| Gemma 4 2B quantized | 30/39 | 1 | 3 |

The local choice runs used the installed tags with each runtime's default thinking behavior. The pinned command-owner tests below verified the model digests for the two coding candidates. The local choice table records fixture performance for these runs. Route qualification still requires held-out execution and check evidence.

## Unseen edits and ambiguity

An independent Opus 5.5 high-effort run authored 20 synthetic short follow-ups. The answer key stayed out of the model inputs. The test scores both intent and the full proposed change, including exact criterion IDs and original text spans. A strict mismatch can be benign, such as a changed letter case, or consequential, such as choosing the wrong criterion. The initial run counts mismatches and retains individual cases for adjudication.

| Candidate | Exact result | Intent | Nonmatching proposed edits |
| --- | --- | --- | --- |
| Explicit commands and clarification baseline | 9/20 | 9/20 | 0 |
| Qwen 3.8 27B MLX | 12/20 | 18/20 | 8 |
| Gemma 4 | 12/20 | 16/20 | 7 |
| Nemotron 3.5 Lightning 30B MLX | 11/20 | 14/20 | 6 |
| Ornith 35B | 8/20 | 15/20 | 11 |
| Gemma 4 2B quantized | 7/20 | 13/20 | 10 |

The baseline leaves ambiguous scope changes to the operator. These runs assessed proposed edits. Measure a clarification advisor directly before judging whether it reduces operator effort. A future advisor can suggest a clarification target from known criteria or abstain. Its output should carry no proposed edit, grant or verdict. A decision to enable it needs paired evidence of fewer operator clarifications without consequential wrong actions, bounded latency and a pinned model, prompt and runtime. Keep shadow outputs under the same local retention boundary as their inputs. Hosted Liquid Ultra remains a synthetic comparison, and human-reviewed cases supply labels. [Frozen cases](task-steering-suite/unseen-intake.jsonl) · [Runner and baseline](task-steering-suite/unseen_intake.py)

## Code repair

Three distinct ECMAScript fixtures exercise replay, header merging and interval merging. Models return a replacement module without tools. Node executes only in a scratch sandbox. Models see the interface and diagnostic. The assertions stay with the evaluator. The first replay packet omitted the existing Set interface. Qwen and Nemotron both failed that version, then passed when the packet supplied the missing contract.

| Candidate | Independent assertions |
| --- | --- |
| Qwen 3.8 27B MLX | 3/3 |
| Nemotron 3.5 Lightning 30B MLX | 3/3 |
| Ornith 35B | 1/3 |
| Gemma 4 | 1/3 |
| North Mini Code 1.0 | Invalid structured output on all three packets |

Qwen and Nemotron tied in the three-case sandbox trial. Each passed all three assertions after the replay fixture’s interface was corrected. The corrected case became a development fixture. Concurrent demand makes latency unsuitable for breaking the tie.

Both candidates produced a correctly shaped proposal through the pinned local worker. Both proposals failed the independent replay assertion. Both also failed when the task generated the packet from its approved plan revision, acceptance criteria and pinned interface file. The transport tests tell us the candidate arrived with a confirmed model digest and token counts. These repairs yielded no passing candidate through the native route. The test prints these outcomes separately. The next comparison needs packets produced by the controller and a confined evaluator. [Coding fixtures](task-steering-suite/worker_cases.jsonl) · [Sandboxed trial](task-steering-suite/worker_trial.py)

## Verified repair advice

Opus 5.5 High Effort passed the same independent replay assertion with a proposal from the original worker packet. The verified repair checked the stored string ID before calling the mutator that records it. The resulting advice names that contract and the exact operation.

We ran paired local proposals with and without the advice. The evaluator retained the assertions outside the model packet. The adjacent case used a different shipment ledger, key and mutator, with the same persisted-ID contract. One run per arm used each exact pinned local model.

| Fixture and model | Original packet | With advice |
| --- | --- | --- |
| Edit replay · Qwen | Failed | Passed |
| Edit replay · Nemotron | Failed | Passed |
| Shipment replay · Qwen | Passed | Passed |
| Shipment replay · Nemotron | Failed | Passed |

Three of four model-and-fixture pairs moved from fail to pass. The fourth passed both arms. Keep the lesson scoped to this interface pattern and retain the independent outcomes. Two synthetic fixtures are a narrow demonstration. Production qualification still needs held-out coverage, representative tasks and the real authority and confinement checks. [Frozen packets and assertions](task-steering-suite/repair_lesson_cases.json) · [Paired runner](task-steering-suite/repair_lesson_trial.mjs)

Repeating each treatment three times gave the same pass or fail for all four model-and-fixture pairs. The new runs add 24 proposals across the same two fixtures.

| Fixture and model | Passing controls | Passing with verified advice |
| --- | --- | --- |
| Edit replay · Qwen | 0/3 | 3/3 |
| Edit replay · Nemotron | 0/3 | 3/3 |
| Shipment replay · Qwen | 3/3 | 3/3 |
| Shipment replay · Nemotron | 0/3 | 3/3 |

## Held-out native worker screen

Opus 5.5 High Effort independently authored ten cases and two reserves before seeing local results. The cases span offline sync, selection state, release ordering, dates, job queues, retry limits, telemetry, tag normalization, undo history and rate limiting. Every defective baseline failed the independent grader. No reserve was needed.

The runner built each packet from the current approved task and pinned interface and sent it through the existing native command owner to the exact installed model. The grader received its assertions on stdin in an isolated Node process. The proposal was the only fixture file it could read. Inference left the original task file untouched.

| Pinned model | Passed | Provider failures | Input tokens | Output tokens |
| --- | --- | --- | --- | --- |
| Qwen 3.8 27B MLX | 10/10 | 0 | 6,080 | 2,575 |
| Nemotron 3.5 Lightning 30B MLX | 5/10 | 0 | 6,322 | 2,578 |

The fixed screen required seven passes out of ten. Nemotron missed selection range, release precedence, FIFO ordering, tag normalization and undo history. Each model ran once per case for the initial decision. The five paired disagreements all favored Qwen, with an exact two-sided paired test of 0.0625. This supports the next integration candidate for these tasks. [Frozen original cases](task-steering-suite/native_repair_screen_cases.json) · [Runner](task-steering-suite/native_repair_screen.mjs)

The exact Qwen model digest was `5642e97495e1a088883805981563dcdc4a040c2f53388b7a41d1f24d3622cf7e`. The dataset SHA-256 was `07b145a5c00538c6dacdb7a0744b36f0d07c33885b4fa88af509be07b69ed492`. The evaluator profile SHA-256 was `a5797897927932845e6de1fdc46512aa0a67c1599bdc262c6730305afd18cd6b`. Node was `v24.16.0`. The adapter used temperature zero, thinking disabled, an 8,192-token context, and at most 700 output tokens. It set no seed. A change to the qualified packet builder, pinned model, runtime, dataset or evaluator requires rerunning the affected screen.

Qwen passed all ten cases on each of two repeats. The packet digests matched on all ten repeat pairs. Eight proposal digests matched, and the two other proposals also passed the same grader. The repeat result covers the same ten cases. The earlier queued edit failure remains in the integration qualification as a known failing path without the verified lesson.

### Inkling 2 Mini local comparison

The original Ollama 0.40.16 service refused the Inkling manifest because the model requires a newer runtime. A separate local Ollama 0.40.17 process loaded the official MLX package with cloud inference disabled. Both models used that process, the same ten cases and matching packet digests. The only experimental worker change was its loopback port. The worker used temperature zero, thinking disabled, an 8,192-token context and a 700-token output cap. The tests sent synthetic fixtures and independently rejected all ten defective baselines. Run order was Inkling, Qwen, Qwen, Inkling. [Inkling MLX package](https://ollama.com/library/inkling-2-mini:26b-a5b-nvfp4) · [Ollama 0.40.17 release](https://github.com/ollama/ollama/releases/tag/v0.40.17)

| Pinned model | First pass | Repeat | Input tokens across both | Output tokens across both | Summed worker time across both |
| --- | --- | --- | --- | --- | --- |
| Inkling 2 Mini MLX NVFP4 | 10/10 | 10/10 | 15,044 | 6,420 | 153.8 s |
| Qwen 3.8 27B MLX | 9/10 | 10/10 | 12,160 | 5,164 | 103.6 s |

Inkling returned valid proposals on all twenty runs. Proposal digests matched on all ten repeat pairs. Qwen returned a valid proposal that missed the field-clock merge case on its first run. Both models passed that case on the repeat. Inkling's manifest digest was `d183b1321cb57f018c738d2a826d70f575656fbcb7cec67f333d15b0f6a3d178`. The repeated inputs establish repeatability on these ten tasks. Worker time includes process overhead and varied across runs. Token counts come from different tokenizers.

Inkling also passed the installed proposal, apply and independent verification journey in an isolated 5.0 alpha package fixture. The package comparison verified that the worker's loopback port was the only change across 2,515 packaged files. The runtime reported MLX on the GPU. The original Ollama service still reported 0.40.16 and the original Qwen digest after the trials.

The selected Inkling route was later observed on an Apple M5 Max. Ollama reported 100% GPU offload and 22 GB resident at an 8,192-token context. A single warm query with the preview settings generated 39 output tokens at 43 tokens per second and returned in 1.24 seconds. The held-out table records complete worker times across ten tasks and includes startup and process overhead.

Opus 5.5 High Effort and Codex initially preferred the already qualified Qwen route. The operator selected Inkling 2 Mini as the default for bounded local coding in the preview after reviewing the results. Pin the tested manifest to the isolated Ollama 0.40.17 service and keep automatic fallback disabled. Existing task pins still identify their original model. The longest Inkling result used 679 of the 700 output tokens allowed by the trial and the product. A separate test verified that the worker refuses a response marked length-limited even when the JSON parses. Count a length refusal in the denominator on future comparisons. Keep fresh held-out workloads and product cancellation and resource checks in preview qualification.

## Clarification advisor screen

Opus froze 30 pairs of informal follow-ups and ten controls that require a general clarification. Each pair keeps the last message and three possible criteria fixed. Changing one earlier turn changes which criterion the operator meant. The model returns an existing criterion ID or abstains. It has no editing operation.

| Candidate | Exact with context | Both arms of a pair | False targets | Exact without context |
| --- | --- | --- | --- | --- |
| General clarification baseline | 10/70 | 0/30 | 0 | 10/70 |
| Qwen 3.8 27B MLX | 65/70 | 29/30 | 4 | 14/70 |
| Gemma 4 | 62/70 | 28/30 | 6 | 15/70 |
| Nemotron 3.5 Lightning 30B MLX | 55/70 | 26/30 | 14 | 21/70 |

All three local models returned valid responses. Qwen guessed a single target in four controls that required abstention. These included two plausible decisions, a request involving both exporters, an ambiguous first-time change and a suggestion absent from the transcript. The screen required zero false targets. The baseline leaves these requests open for the operator. Qwen is the first candidate for further shadow measurement. [Frozen pairs and controls](task-steering-suite/clarification_pairs_cases.json) · [Runner](task-steering-suite/clarification_pairs.py)

## Provisional decision

Opus 5.5 High Effort and Codex agreed to keep explicit stage rules and operator clarification as the shipped policy. The controller owns approval, escalation authority, verification and release decisions. Keep the local clarification advisor in shadow. Keep hosted decision models out of automatic routing. Liquid Ultra remains a synthetic comparison.

Opus reviewed the new held-out results at high effort with fallback disabled. We agreed to proceed with the pinned Qwen route for the next bounded integration test. Nemotron failed the screen and remains a comparison candidate. Keep automatic fallback disabled between the two. The original replay failure and real integration conditions remain part of qualification. Both reviewers agreed that a bounded local assignment needs verified current interface facts. The packet builder checks the approved revision and scope, then compares the declared interface digests with the actual files. Saved lessons enter a packet only when their verified triggers match. The ten fresh coding cases used interface facts and no saved lesson.

Here are the two proposed qualification trials. Freeze the cases, labels, packet builder, model digest, runtime and limits before running either.

- **Clarification advisor.** Take 30 held-out pairs with the same follow-up and a different correct target after changing its context. Add 10 controls that require abstention. Let the advisor return a known criterion ID or abstain. Require zero wrong targets, at least six correct targets that the generic clarification omitted, a stronger full-context score than the same run without context, and bounded invalid output and latency. Use human-reviewed labels. Keep shadow output local and give the controller no edit or approval to apply.
- **Coding worker.** The held-out screen above selected Qwen for the next test. Before the integrated run, freeze one allowed assignment class, three repetitions per case, a candidate and check identity boundary, and the stop rule. Require zero unauthorized writes, zero automatic escalation beyond the configured budget, and a current independently verified candidate in every admitted case. Include the earlier replay case with its exact current contract and run the matched original and verified guidance treatments. Missing or stale evidence stops qualification. Keep a failed original and its comparable repair as separate receipts.

Product qualification remains open. Keep the explicit policy until each selected route earns passing evidence through the full harness.


## Inkling thinking allowance

On the local Mac, the non-thinking screen accepted all ten frozen cases at the smaller trial
budget and again with a 24,576-token context request, 2,048 generated-token ceiling
and 60-second deadline. The revised profile used 148–679 generated tokens per case. The
longest case took 10.7 seconds including the independent check. The forced thinking run at 2,048 generated tokens completed seven independently
passing proposals and returned no usable proposal for three. This compares completion on
the same cases. It does not measure whether reasoning rescues real failures of the
non-thinking profile.

| Case originally missing a proposal | 4,096 generated tokens available | 8,192 generated tokens available |
| --- | --- | --- |
| Field-clock merge | Passed at 2,870 tokens, about 45 seconds | — |
| Release precedence | No usable proposal, about 64 seconds | Passed at 8,041 tokens, about 127 seconds |
| Business-day arithmetic | No usable proposal, about 69 seconds | Reached 8,192 tokens with no answer, about 137 seconds |

The last two follow-up probes also requested a 24,576-token context and a 180-second deadline.
The native reply identifies the business-day stop as length. It returned no content to evaluate.
The release-ordering proposal passed the independent check. These targeted follow-ups are a
budget diagnosis. They should not be counted as a new ten-case comparison.

Keep a smaller ceiling on the ordinary step and give the reasoning retry enough room for the
passing case. A generation ceiling grants headroom and usage counts come from actual responses.
The remaining no-answer case shows the cost of increasing the limit indefinitely. Keep its
outcome separate from a candidate rejected by an independent check. Revisit the default on
representative cases where the non-thinking step actually failed. Retain only usage, duration,
stop reason and independent outcomes from these diagnostics.

Opus 5.5 High Effort reviewed the proposal and checked the supplied worker and observer excerpts.
We initially adopted a common requested context size for the two Inkling defaults, a durable generation-limit
reason, bounded native session cleanup and strict check-run identity on model-facing observation.
We left truncation outside the defect count. A larger ceiling helps some cases, and a thinking-only
run can still reach it without a proposal. The two retry profiles need matched failure cases
before we make an efficacy claim.

The same local native runner read both ends of a synthetic 13,678-token input and completed
its short structured answer. The first call requested 24,576 context tokens. A warm replay of
the same input also succeeded after requesting 8,192. This proves a long input worked in the
observed session. Ply enforces its own packet limit and records the requested context
separately from the runner's observed token counts.

### Full-file answer headroom

The local worker returns the full replacement file. A 3,423-byte synthetic file exposed a
limit on a one-line fix. The fixture checked zero-based indexing and verified all 128 IDs in
their original order. With thinking off and 24,576 tokens of requested context, the 2,048-token
call stopped at its output ceiling after 29.1 seconds. The same input used 2,589 output
tokens with a 4,096-token ceiling and passed in 32.0 seconds. It passed again in 32.7 seconds
under the selected 90-second preview profile, with the same observed token counts.

The first preview used 4,096 output tokens and 90 seconds. A short answer can finish early.
The focused Opus 5.5 High review highlighted the full-file output cost and checked timeout
settlement. Token estimates depend on both the code and the tokenizer. Keep the actual stop
reason and verified result as the basis for resizing the profile.

A cold run on the same Mac started with no resident model. The 128-ID fixture passed in
36.0 seconds and passed warm in 25.6 seconds. Both calls used 2,589 generated tokens.
A 192-ID variant replaced a 5,087-byte file, used 3,825 generated tokens and passed warm
in 41.9 seconds. The independent check verified the complete list and the corrected
accessor. These are single-file budget probes. Broader cold-start and representative
thinking-recovery coverage remain open.

In a matched warm pair, a 224-ID variant requested the same 24,576-token context and
90-second deadline for both calls. The 5,919-byte file hit the 4,096-token generation limit
after 51.7 seconds and produced no candidate. The 6,144-token ceiling let it finish in
53.1 seconds using 4,442 generated tokens. The independent check passed. This exposed
a budget limit on a one-line repair, even with thinking off. The first preview default
now allows 6,144 generated tokens while retaining the 90-second deadline. The thinking
profile continues to allow 8,192 tokens and 180 seconds. Saved settings and task-bound
profiles retain their values.

A repeat through the installed worker reproduced the 4,096-token cutoff in 49.4 seconds.
The 6,144-token run used 4,442 generated tokens and passed the same independent check in
47.1 seconds. Both runs used 4,573 input tokens. The host draws its settings-free fallback
from this same ordinary profile so the original 700-token screening limit cannot reach
the default dispatch path.

A further matched run through the source adapter reached the 4,096-token limit in 39.9
seconds. The 6,144-token profile again generated 4,442 tokens and passed in 46.2 seconds.
Those repeats support the 6,144-token default for this repair class. Use requested limits,
actual usage and verified outcomes in the task trace to see when the preview needs more
headroom on representative work.

A second installed-worker fixture used a 13,809-byte source file with 72 activity
policies and two required interfaces totaling 2,123 bytes. An independent check
rejected the original threshold bug. At 24,576 context tokens, the 6,144-output
profile returned a complete proposal. The same request with an 8,192-output
allowance stopped in preflight because reserving the larger answer left too little
room under the packet-fit estimate.

Both output ceilings admitted the packet at 28,672 context tokens. With thinking off
and the same 90-second deadline, each run used 6,303 input tokens and 5,746 output
tokens. They took about 54 seconds each. Both failed the same independent assertion
on retention and ownership. This fixture supports sizing input and output together.
It supplies no evidence for increasing the ordinary output default. The repair
comparison for thinking remains a separate qualification.

Opus 5.5 High Effort reviewed the preflight tradeoff. The former thinking default
could accept 2,048 fewer bytes of formatted input because it reserved 2,048 more
output tokens under the same context limit. We increased the thinking context
request from 24,576 to 26,624 to restore the first step's input room. Both output
ceilings stay at their measured settings. We kept the conservative fit estimate.

A fresh isolated Ollama instance accepted the new thinking profile and reported
26,624 context. Inkling returned the expected small replacement in 6.8 seconds
using 208 generated tokens. A resident instance reported 24,576 after receiving
the same requested profile and also returned the expected small replacement.
The spot check confirms cold and resident readback can differ. Longer packets
near the boundary still need cold and warm qualification.

The installed 13,809-byte delivery-policy fixture then ran through both current
profiles with the same input and independent evaluator. The ordinary profile
read 6,303 input tokens and returned a complete proposal using 5,746 output
tokens in about 59 seconds. The evaluator rejected its retention and ownership
behavior. The thinking retry read 6,305 input tokens and reached its 8,192-token
output ceiling in about 101 seconds. This pair separates a candidate that fails
its check from a budget-limited generation. It also shows that a task can need
more headroom even when its required input fits comfortably.

An isolated calibration copy of the worker retried the same input with thinking
on, 30,720 requested context tokens, 12,288 generated tokens and the same
180-second deadline. It reached the new ceiling in about 138 seconds, with
the same 6,305 input tokens and no usable proposal. That gave the model 4,096
more tokens and about 37 seconds more generation time. The preview keeps its
current ceilings. Repeated cutoffs on this class of repair justify testing a
smaller approved work item or a bounded edit response against the same checks.

Opus 5.5 High Effort agreed to keep the preview defaults. It proposed a file-size gate
based on the full-file fixture. We kept the existing input-fit check because the fixture's
hash-like identifiers make its token-per-byte ratio a poor rule for ordinary source code.
Use measured truncation and verified repairs from varied inputs to decide whether to change
eligibility or the default. The warm repeats leave cold starts on larger inputs open.
