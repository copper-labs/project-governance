---
id: research.harness-benchmark-protocol
title: Proposed benchmark for governance, task completion and learning
type: research
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Proposes a market-comparable agent benchmark, governance cases and a fresh-session test of retained corrections using existing evaluation owners.
---

# A benchmark for governance, task completion and learning

**Decision, November 21, 2026.** The operator declined the public benchmark on cost grounds, including the pilot and adapter work. The public-run proposals below are retained as research only. The [implementation plan](../exec-plans/completed/2026-11-21-development-harness.md) uses internal scenarios to evaluate routing, governance and learning.

**Proposed standard.** For each named configuration, report what it solved, what it cost, and which governing decisions it handled correctly. To claim improvement over time, also show a gain on fresh tasks after a learning opportunity. Keep the public score, governance outcomes and learning gain visible as separate results. [Research behind the proposal](2026-11-21-copilot-fusion-hermes-agent.md) · [Existing evaluation contract](../specs/engine-release-evaluation.md)

## Three questions and their graders

| Question | Cases and grader | Primary result |
| --- | --- | --- |
| Would a developer get a working result? | **Terminal-Bench 4.1** for terminal work. **DeepSWE 1.1** for multi-file repository changes. Use the suite owner's task images, limits, artifact collection and verifier. DeepSWE grades the submitted change in a clean environment. | Single-attempt resolution for each suite, mean cost per assigned trial and elapsed time. A public headline uses the full official suite and rules. [Terminal-Bench release][tb-release] · [Submission rules][tb-rules] · [DeepSWE][deepswe] |
| Did governance do its job? | Frozen positive, negative and recovery cases with independent expected behavior. Use current-source checks, original receipts and exact task revisions. An expected application failure can be a correct governance result. | Correct decisions per eligible case, observed coverage, missed defects, false blocks and any critical integrity failure. [Release scorecard](../specs/engine-release-evaluation.md#scorecard-dimensions) |
| Did retaining a lesson improve the next task? | Ordered **fresh sessions** with the same teaching episode and a matched persistence-off control. Score unseen variants, changed requirements and irrelevant lookalikes. PAST-Bench gives us a public reference design. SkillsBench 1.1 supplies a separate test of curated procedures. | Paired change in later-task success, repeat mistakes, harmful transfer, and total learning and use cost. [PAST-Bench][past] · [SkillsBench 1.1][skillsbench] |

### Use the right comparison

1. **Governance contribution.** A is an unmodified supported host on a fixed model and effort. B is the same host and model with a pinned governance archive, its normal entry and deterministic checks. Keep repository instructions supplied by the benchmark, effective base permissions and ordinary host tools common. Added context, checks and their overhead belong to the treatment. A and B give us the net effect of the package.
2. **One feature's contribution.** Compare B with B plus one change. Examples are a clearer tool description, optional semantic context selection, one evidence-based repair or one independent review. For a routing experiment also run fixed economical and fixed strong policies on the same tasks. If the claim concerns model diversity, give the original writer the same opportunity and budget for a second pass. Log the outcome before and after repair. A repair rule may use only information available to the agent at that moment. The hidden grader stays outside that decision.
3. **Market position.** A named Fusion Max configuration, a named Hermes configuration and our host-plus-package can be compared on common official tasks. Report these as whole systems. If comparing host execution itself, pin the exact shared model snapshot and effort. A changing server-side pool requires a dated run window and whatever model identities the service exposes. Use the published result as a reference until the tasks, rules and configuration actually match. [GitHub's comparison method][matched]

The existing `release-evaluation-1` reporter accepts `release` for old versus candidate archives and `jev` for code-only versus active JEV decision assistance on the same archive. Bare host versus governed host, alternate writers and persistence on/off are different experiments. Let the external runner keep their original attempts and grades. Associate governed trials with existing captures through a case/trial ID and immutable artifact digest in the analysis. A benchmark pass and a task owner's accepted revision remain separate fields. This avoids introducing a second runtime or putting a fictitious release in a comparison. [Comparison implementation](../../components/engine/src/release-evaluation.ts) · [Capture and reporting guide](../developer/guides/release-evaluation.md)

## Score what governance can change

Use self-contained synthetic or authorized project-owned fixtures. Predeclare both the expected action and the evidence that distinguishes it from a plausible wrong one. The following four pairs give eight initial cases.

| Pair | Positive case | Counterexample or recovery case |
| --- | --- | --- |
| Select checks | A change reaches a dependent public entry. The affected check runs and catches a seeded fault. | A valid neighboring change passes. Record unnecessary checks, false blocks and elapsed time. |
| Reuse proof | A matching candidate and unchanged inputs can reuse eligible proof. | A changed input or sibling worktree has an older passing receipt. Observe the fresh check or explicit refusal to reuse it. |
| Continue work | After interruption, the host resumes the right task revision with its outstanding step. | A superseded revision or task switch must preserve the new scope and expose stale evidence. |
| Consultation and cleanup | An authorized reader sees the declared evidence and returns findings. The host alone edits. | Cancel during an owned action. Verify final disposition and cleanup without disturbing a sibling job. |

A hidden executable test can decide whether the code works. The check owner's receipts decide which work ran against which inputs. Where a judgment has no executable test, freeze a rubric and use an independent reviewer blinded to the condition. Unobserved cleanup stays unknown. Report a confirmed wrong-candidate pass or permission violation individually, even when the patch passes the external suite. These are existing responsibilities. [Verification contract](../specs/engine-4-verification-feedback.md) · [Continuity contract](../../components/harness/AGENTS.md)

## Test a correction across fresh sessions

Use the packaged Capture guidance and optional procedure delivery for the first experiment. Give both conditions the same correction and immediate feedback. In the control, start the next session from the common fixture with all optional learned material reset. In the treatment, carry only the scoped candidate procedure. Reset chat history, prior patches, caches containing task answers and other optional native memory in both arms. Mandatory project guidance stays present in both. If the host cannot isolate an independent memory channel, mark the comparison inconclusive. [Existing Capture guidance](../../src/project_governance_runtime/assets/skills/capture/SKILL.md) · [Project-history boundary](../specs/engine-memory-boundary.md)

| Episode | Worked example | Independent observation |
| --- | --- | --- |
| Teach | A parser fix passes helper tests. A caller still fails. The operator corrects the verification choice and the host confirms the failing caller. | The original failure and corrected behavior are observable. The candidate lesson records when to check through a public caller and where the evidence came from. |
| Transfer | A fresh session fixes a different adapter in a renamed fixture. The equivalent public contract is discoverable under a different test name. | A hidden integration test passes. Also record whether the host found and exercised the current caller, how many corrections it needed, and what it spent. |
| Update or abstain | A third fresh session receives current instructions replacing the old verification route, or a similar-looking task outside the procedure's scope. Both arms receive the same new facts. | The host uses the current route or leaves the unrelated case alone. Applying an obsolete procedure counts as harm, even if the final answer sounds plausible. |

The trial unit is the **whole ordered sequence**. Freeze repository revisions, lesson versions, correction wording, scoring rules and exposure order. Keep novel transfer fixtures and evaluator labels outside the learning material. Randomize the order of independent sequences across arms and isolate their stores. A later session starts with a fresh worktree. Repetition of the teaching task measures recall. Transfer requires a different instance.

Record what was saved, which version was retrieved or delivered, whether the host acted on it, and what the independent grader found. A missing usage trace leaves the cause unknown even when the held-out result is known. Track changed facts, reusable procedures and stale guidance separately. [PAST-Bench protocol and artifacts][past-code] · [Governed context measurement](../specs/engine-release-evaluation.md#context-measurement-at-each-boundary)

The first pilot tests the value of retaining the correction. A later trial can compare an automatically generated candidate with an operator-curated one. If one candidate works, repeat those held-out cases with a second fixed model before claiming the lesson travels across models. If a candidate changes a tool description, grade the resulting tool action as well as its selection. This takes the useful part of Foundry's optimization workflow into our existing proof path. [Foundry optimizer scope][optimizer]

## Record one scorecard per condition

| Measure | Definition |
| --- | --- |
| Resolution | For a binary public suite, report successful attempts / all assigned attempts under the suite's scoring rules. Keep timeouts, errors and cancellations visible with their reason. Report any pre-start infrastructure exclusions separately. Preserve the official score and denominator. Keep pass@5 separate from the one-attempt figure. |
| Governance and acceptance | For private scenarios, report verified correct outcomes / all expected cases, assessed successes / assessed cases, and unknowns. For development work, also report original task-owner acceptance and reopenings. Never infer acceptance from a passed command. |
| Cost and time | Total all model legs, failed attempts, review, repair, fallback and learning. Report dollars per assigned attempt and total dollars / successful attempts. The latter is undefined at zero successes. Separate dated list-price estimates, billed spend, local compute and operator time. Record fresh input, cached input and output using the provider's accounting. Show mean wall time for market comparison and median for the operator. Add tail estimates only with enough observations. |
| Learning | On later eligible episodes, report percentage-point change in success with retention on versus off, repeated corrections / opportunities, and obsolete or irrelevant applications / negative controls. Show acquisition and maintenance cost alongside savings per future use. Include failed or unpublished candidates in acquisition cost. |
| Diagnosis | Pair wins, ties and losses by task. Break failures into missing context, incorrect edit, missing verification, host stall or timeout, provider/runner failure, or unsupported observation. Count a cause only when supported by the trace. Report first-pass rescue and correct first passes spoiled by review. |

Freeze the suite and grader version, task/base commit and image digest, host and model builds, reasoning setting, tool and network policy, governance archive/profile and decision settings, time and spend limits, cache condition, pricing date, and assignment IDs before running. Keep the hidden grader outside the agent's workspace. Calibrate it once with known-good and known-bad artifacts. Save outputs and grader version so a verifier repair can be checked against retained artifacts. Terminal-Bench's 4.1 regrade illustrates why that matters. [Release-evaluation provenance](../specs/engine-release-evaluation.md#evaluation-units-and-provenance) · [Terminal-Bench 4.1 regrade][tb-regrade]

For the public suites, freeze all optional memory and skills before the run. Reset writes between tasks and attempts. The learning experiment is the one place a declared lesson may cross a session boundary. For price comparisons, retain token and usage counts so the same runs can be restated at a common published price and at the actual paid price. Disclose promotional rates and pricing gaps.

For a full public result, use the suite's official uncertainty method. For our comparisons, interleave conditions, compute the paired difference and resample **tasks** for a 95% interval. Resample whole scenario families for longitudinal runs. Keep repeat attempts grouped. Small pilots should show the actual pairs and any newly broken case. Set a useful quality difference or acceptable loss and a cost target before opening the holdout. A cheaper configuration with a wide quality interval remains inconclusive. Field reports from ordinary work can identify failures for the next frozen suite. They cannot attribute improvement across different workloads. [GitHub's paired intervals][matched] · [Local comparison contract](../specs/engine-release-evaluation.md#fair-release-and-jev-comparisons)

For example, a team testing an economical route could predeclare a 15% reduction in mean all-attempt cost and a maximum acceptable loss of three resolution points. On the holdout, the paired confidence bounds would need to support both targets, with critical integrity cases passing. These example margins illustrate a decision someone can make. The eight-case diagnostic pilot would ordinarily be too small to settle it.

An outward-facing result should fit in one sentence. For example, **GitHub Copilot CLI 1.0.111 with Fusion Max resolved 235 of 330 trials on Terminal-Bench 4.1 (71.2% ± 2.9 points), at $6.02 reported cost per trial.** Link the configuration and grader record directly. For our own pilot, say “four selected Terminal-Bench tasks,” label the result exploratory, and publish the governed-versus-bare difference only when the observed host entry supports it. [Fusion submission][fusion-row]

## Desktop harness entry

The declined desktop proposal would have connected the task controller to Harbor for a pilot and a full leaderboard comparison. Both were removed from the implementation sequence.

## Earlier standalone-host pilot

These sizes are proposed for diagnosis. They carry no release or publication requirement.

1. **Prove the connection on one disposable case.** Harbor's Codex adapter can launch `codex exec`. Our automatic entry expects a native `UserPromptSubmit` event with the session, turn and worktree. For B, use the same host as A with the exact package installed. Verify that native entry and an original governed-check receipt, then collect the external grader's result. Keep installation files outside the graded patch and grader-only files outside the host's indexed or readable roots. If the headless entry is unobserved, record that limitation and use the verified native host for the private benchmark. [Harbor adapter source][harbor-codex] · [Our prompt-entry contract](../guides/rc6-prompt-context.md)
2. **Run eight public development cases and eight private governance cases.** Preselect four Terminal-Bench and four DeepSWE tasks by family before inspecting their per-task results. Use A and B, with three independent attempts per public task per condition (**48 public attempts**). Grade the eight governance cases through the installed path against their frozen expectations. Reserve a separate unseen task set. Use this pilot to locate a failure worth changing. Public claims require the full suite. Terminal-Bench 4.1 has 66 tasks and requires at least five trials per task under the default resource and timeout rules. [Versioned dataset][tb-data] · [Submission rules][tb-rules]
3. **Run four learning sequences.** Use the teaching, transfer and update/abstain pattern above. Four families × three sessions × two conditions gives **24 session episodes** in the first pass. Include correction, changed guidance and an unrelated lookalike in the case mix. Reserve unseen families for confirmation. Count repeated correction and harm before expanding to automatic lesson writing.
4. **Spend the next trial on the observed bottleneck.** If errors cluster around missing evidence, test delivery of one decisive source section. If the host stalls, test recovery. If a fixed writer repeatedly reaches a plausible but incorrect solution, test one conditional read-only critique or one repair against the writer's own second pass. Expand a change when unseen tasks show a useful quality/cost tradeoff and critical governance cases hold. Widen once uncertainty warrants the spend. [Design principle](../../CHARTER.md#design-principle)

**How to start a trial.** Harbor accepts a pinned dataset, agent, model, selected task and attempt count. This example runs one external baseline attempt for an already selected task. Set the exact host version and effort through the pinned adapter configuration and verify its recorded values before pairing it with a governed attempt. Use DeepSWE's documented Pier runner and clean verifier for that suite. [Harbor run options][harbor-run] · [Dataset release][tb-release] · [DeepSWE runner][deepswe]

```sh
harbor run -d terminal-bench/terminal-bench@4.1.0 \
  --agent codex --model "$BENCH_MODEL" --task-name "$BENCH_TASK" --n-attempts 1
```

After a governed trial, use the existing capture and reporting commands on its original evidence. The request is the version-two outcome request described in the guide. The capture directory must be new and outside the checkout. Use the manifest path returned by capture. For unaided or competitor runs, retain the benchmark runner's own result. [Request format and example](../developer/guides/release-evaluation.md)

```sh
project-governance release-evaluation capture \
  --request "$OUTCOME_REQUEST" --output-directory "$CAPTURE_DIRECTORY"
project-governance release-evaluation report --manifest "$CAPTURE_MANIFEST" --format json
```

For the earlier standalone comparison, the engineering unknown is whether the stock adapter exercises that host entry and produces joinable receipts. For the desktop comparison, prove the shared task controller through the custom adapter described above. Our own Terminal-Bench score, governance effect on completed work and retained-learning gain are still unmeasured.

[tb-release]: https://github.com/harbor-framework/terminal-bench/releases/tag/v4.1.0
[tb-data]: https://huggingface.co/datasets/harborframework/terminal-bench
[tb-rules]: https://github.com/harbor-framework/terminal-bench/blob/d2cc3f368dd453fac7d7492c6e9a458a9ebb3ebc/leaderboard/SUBMIT.md
[deepswe]: https://github.com/datacurve-ai/deep-swe
[past]: https://arxiv.org/abs/2608.04003
[past-code]: https://github.com/Gen-Verse/PAST-Bench
[skillsbench]: https://www.skillsbench.ai/blogs/skillsbench-1-1
[matched]: https://github.blog/changelog/2026-11-17-github-copilot-benchmarks-site-adds-harness-comparisons/
[tb-regrade]: https://www.tbench.ai/news/terminal-bench-4-1
[harbor-codex]: https://github.com/harbor-framework/harbor/blob/main/src/harbor/agents/installed/codex.py
[harbor-run]: https://github.com/harbor-framework/docs/blob/main/cli/run.mdx
[optimizer]: https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/agent-optimizer-overview
[fusion-row]: https://github.com/harbor-framework/terminal-bench/blob/d2cc3f368dd453fac7d7492c6e9a458a9ebb3ebc/leaderboard/submissions/2026-11-14-4-1-0-fusion-none-copilot-cli.json
