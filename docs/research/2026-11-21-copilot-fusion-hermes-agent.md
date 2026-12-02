---
id: research.copilot-fusion-hermes-agent
title: What Project Governance can learn from Copilot Fusion and Hermes Agent
type: research
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Compares how GitHub coordinates models, how Hermes retains experience, and which changes our existing runtime can test against independent outcomes.
---

# What we can learn from Copilot Fusion and Hermes Agent

The architecture map compares the three systems at the same boundary. This companion collects the engineering reports, release details and published results behind that comparison. [Three agent harness architectures](2026-11-21-agent-harness-architectures.md)

GitHub uses results across many tasks to improve how Copilot spends effort on the next request. Its separate Copilot Memory feature can also carry cited facts into later tasks. Hermes can turn one user's experience into a procedure that another session can retrieve. This makes it possible to ask whether a **later task went better** and what it cost to acquire that improvement. [GitHub's orchestration research][hydrafusion] · [Copilot Memory][copilot-memory] · [Hermes background review][hermes-review] · [PAST-Bench][past]

## What Fusion's 71.2% buys

The November 17 Terminal-Bench 4.1 leaderboard compares complete agent configurations. The table uses the maintainers' submission records. All three entries had 330 trials across the same 66 tasks. Mean cost divides the reported total by all trials. Cost per solve divides that same total, including failed work, by successful trials. Duration is mean wall time per trial. [Official leaderboard][tb-board] · [Scoring implementation][tb-metrics]

| Configuration at maximum effort | Successful trials | Resolution, official 95% interval | Mean cost per trial | Cost per solve | Mean duration |
| --- | ---: | ---: | ---: | ---: | ---: |
| GitHub Copilot CLI 1.0.111, Fusion | 235/330 | 71.2% ± 2.9 points | $6.02 | $8.46 | 70.6 min |
| Codex CLI 0.169.0, GPT-6.2 Astra | 205/330 | 62.1% ± 2.3 points | $4.27 | $6.87 | 22.5 min |
| Codex CLI 0.169.0, GPT-6.2 Sol | 203/330 | 61.5% ± 2.8 points | $1.06 | $1.72 | 20.2 min |

The exact reported totals were $1,987.33, $1,409.14 and $349.16 respectively. GitHub also reports Fusion beating Claude Code with Opus 5.5 Max by 5.4 points at 57% lower cost. Both comparisons matter. Fusion bought 32 additional successful trials over Codex with Sol, while Sol delivered a successful trial for about one fifth of Fusion's cost. Which point is better depends on the value of the extra solves and the wait. [Fusion submission][fusion-row] · [Astra submission][astra-row] · [Sol submission][sol-row] · [GitHub's comparison][fusion-nov]

**Where the wins occurred.** I checked the public trial IDs against both submissions, matched the 66 task names and content digests, and counted the five binary outcomes per task. Fusion succeeded more often than Codex with Sol on **17 tasks**, equally often on **43**, and less often on **6**. [Fusion trials][fusion-job] · [Sol trials][sol-job]

Fusion solved 35 tasks on every attempt, 20 intermittently, and 11 on none. Its 83.3% pass@5 means 55 tasks succeeded at least once in five tries. The single-attempt estimate on this suite is 71.2%. Taking advantage of retries in practice requires a way to recognize the better answer and a budget for the extra work. The records establish the distribution of outcomes. The internal cause of each win is unknown. [Fusion submission][fusion-row] · [Scoring method][tb-metrics]

**The ranking changes with the work.** Artificial Analysis tested Fusion Max through Copilot CLI on an index that also includes maintainability-oriented coding and repository questions. Fusion scored 60 overall, two points behind Opus 5.5 Max in Claude Code, at $5.59 versus $11.42 per task. Its underlying scores were 71 on Terminal-Bench **4.0**, 51 on FrontierCode and 57 on SWE-Atlas-QnA-AA. Those costs and scores belong to the three-suite index. GitHub's own harness-only comparison uses exact model matches at medium effort and explicitly excludes Fusion. [Artificial Analysis evaluation][aa] · [GitHub launch figures][fusion-launch] · [Matched-harness methodology][gh-matched]

## How GitHub builds and operates the harness

1. **One runtime owns the action loop.** Copilot clients use the SDK to supply the agent with context and tools, run edits or tests, and feed results back. Clients such as VS Code supply their editor integrations. Permissions and sandbox policies apply in the runtime. A fix to the shared loop can reach multiple clients, while each client still needs its own delivery and reliability tests. [VS Code engineering report][vscode] · [Copilot SDK][sdk]
2. **The router chooses both the model and the shape of the work.** Standard selects one model. High and Max can use a single solver, a cascade in which a judge accepts an economical first attempt or escalates it, or independent parallel critics whose findings go back to the original writer. Model and effort can vary by step. Allowed models, availability, task demands and cache boundaries constrain those choices. October's design let critics inspect the actual workspace. The original preview had relied more on isolated, tool-free review. [Fusion product contract][fusion-docs] · [October workflow changes][hydra-oct]
3. **They learn where extra capability changes the result.** The published HyDRA router predicts the need for reasoning, code generation, debugging and tool use. A separate configuration maps those needs to available models and costs. GitHub describes training on differences between cheaper and stronger responses. For the HydraFusion preview, the team used beam search, which keeps several promising policies at each step, and compared candidates against a frozen baseline. Production routing weights, per-trial decisions and the contribution of each workflow to the November score remain unknown. [HyDRA paper][hydra-paper] · [Router engineering][tokens] · [HydraFusion experiments][hydrafusion]
4. **Every extra step has a price and an exit.** GitHub described preflighting model bindings, bounding each step's runtime, charging retries and fallbacks, and withholding a patch on cancellation or failed validation. Related harness work reuses stable prompt prefixes and loads tool definitions on demand. In a separate Copilot CLI experiment, repeated searches and a coordinator idling behind a reader prompted a change in delegation guidance. GitHub tested the change offline and then with users. These are plausible levers for us. The public leaderboard does not price their effects individually. [Workflow execution][hydrafusion] · [Context and tool handling][tokens] · [Delegation experiment][delegation]
5. **They test public tasks, real trajectories and rollout behavior.** GitHub's internal CheckpointBench reconstructs multi-turn sessions against public repositories at immutable commits. In its best-tuned preview at medium effort, HydraFusion gained 4.9 quality points on Terminal-Bench 2.1 at 67% lower estimated cost than Opus 5. On DeepSWE it lost 1.5 points while saving 36%. On CheckpointBench it lost 0.1 point while saving 65%. Separately, VS Code's paired long-task evaluation across seven models saw completion rise from 54.8% to 61.2% and hangs or crashes fall from 3.1% to 0.2% when moving to the shared harness. Reliability alone deserves an experiment before increasing model spend. [Preview evaluation][hydrafusion] · [VS Code offline and field methods][vscode]

## How Hermes improves between sessions

I checked Nous Research's **Hermes Agent v0.23.3**. Its everyday learning loop changes material the next session can read. Model training and offline optimization have separate owners. [Examined release][hermes-release] · [Self-evolution project][hermes-evolution]

| Mechanism | What happens | What we could borrow |
| --- | --- | --- |
| Review after meaningful work | Counters track user turns for memory review and tool iterations for skill review. When due, a background agent examines a snapshot with a restricted tool set. Its instructions recognize corrections and reusable techniques and prefer improving an existing skill. [Review cadence][hermes-signals] · [Review implementation][hermes-review] | Start with a verified correction, reopened task or repeated failure. Record the condition, the correction and the original evidence. Charge the review even when its suggestion is discarded. |
| Retrieval in a fresh session | Hermes takes a session-start snapshot of its compact memory and user notes. It can search older conversations when needed. Skills advertise a short description and load their instructions on demand. Memory and skill writes each have a configurable approval mode. [Memory][hermes-memory] · [Skills][hermes-skills] | Deliver a scoped procedure only when the current task matches. Preserve the source revision and the means to withdraw it. A receipt can establish delivery. A later independent check establishes usefulness. |
| Maintaining the library | The curator tracks usage, can mark managed skills stale and archive them reversibly, and can consolidate overlaps during idle time. Operators can pin or lock important skills. The learning graph also infers some links from word overlap. Neither a view count nor a link shows a procedure helped. [Curator][hermes-curator] · [Learning graph source][hermes-graph] | Look for obsolete or conflicting guidance and preserve its replacement history. A rarely used release procedure can still be essential. Use a changed source or a failed transfer case to justify revision. |
| Multiple models during a task | In Hermes' optional Mixture of Agents, reference models advise, by default once per user turn. One acting model owns tool calls and the answer. Nous reports 0.8202 mean reward with an Opus 4.8 actor and GPT-5.5 adviser versus 0.7607 for Opus alone on HermesBench. This measures a particular model combination on Nous's suite. [Mixture of Agents][hermes-moa] | Start with one independent reader on a concrete uncertainty. Compare against the same writer alone and against an equally budgeted second pass by that writer. This isolates the value of a different perspective. |

Nous also has a separate **self-evolution** project. It uses evaluation traces to propose and test variants of skill text through DSPy and GEPA. Its public roadmap marks skill optimization implemented and the continuous pipeline and code evolution planned. The Hermes Index, meanwhile, compares **models inside Hermes** on four suites. Its in-house Hermes Bench awards partial credit across 150 tasks. A high index score alone tells us little about whether yesterday's lesson improved today's task. [Self-evolution implementation and roadmap][hermes-evolution] · [Hermes Index methodology][hermes-index]

**Evidence that learning transfers.** PAST-Bench tests 26 scenarios across 204 episodes. It uses fresh sessions and compares persistence on and off. With MiniMax-M2.7 fixed, the researchers report an overall Hermes gain of **0.13 on a 0–1 scale**. The memory gain was 0.26 and procedural reuse gained 0.05. [PAST-Bench, Table 3][past] · [Benchmark implementation][past-code]

Their experimental Hermes+ averaged 0.15 overall, with a procedural gain of −0.02 relative to its own persistence-off arm. The authors report that the 0.02 difference in overall gain between Hermes and Hermes+ was smaller than run-to-run variation. Remembering facts, reusing procedures and replacing outdated advice need separate scores. [PAST-Bench results][past]

SkillsBench supplies another control. Its original study found no average benefit from skills generated by the agent in its tested setup. The later v1.1 evaluation reports that curated skills raised mean resolution from 33.9% to 50.5% across 18 model–harness configurations. The two studies use different rosters. A reviewed procedure and an automatically written one deserve independent measurements on the same future tasks. [Original SkillsBench study][skills-original] · [SkillsBench 1.1 results][skills-new]

## What the Ignite video adds

Sam Witteveen's account of Ignite makes a practical argument about ownership. A team can take its task examples, procedures, tool contracts and evaluators to a new model. Microsoft describes jointly tuning the product, harness, tools and model, and says it post-trained the earlier MAI Code 1 Flash inside Copilot. My inference is that a harness improvement can depend on the model it was tuned with. A portability claim deserves one repeat on another model. [Video supplied for this research][video] · [Microsoft keynote][keynote] · [Microsoft's post-training account][mai-training]

**Try changing the tool description.** The video describes an airline demo in which Foundry revised the instructions and tool descriptions. Microsoft's optimizer documentation confirms that a fixed dataset and evaluators can compare configurations and that a developer can promote a selected version. The documented portal workflow applies to prompt agents running without the Copilot harness. Its tool-description evaluator can judge function calls but cannot execute those client-side tools. For us, that suggests a cheap experiment before adding a model call. Rewrite one ambiguous description, keep the model fixed, then verify the actual resulting action on an unseen task. [Agent Optimizer contract][optimizer] · [Prompt-agent quickstart][optimizer-start]

**Keep the product and price attached to the claim.** The cited 96% of Opus 5.5 performance at 5% of cost belongs to **MAI Code 2** across four coding benchmarks at maximum effort. Microsoft used its internal platform with Copilot CLI and subagents disabled for three suites. FrontierCode scores and costs came from Artificial Analysis. The calculation used MAI Code 2's 50% promotional price. GitHub's November release added MAI Code 2 to Fusion Standard and Sonnet 5.5 to Max. Those facts do not disclose which model ran a given Terminal-Bench trial. [Microsoft's benchmark footnote][mai-code] · [GitHub's tier changes][fusion-nov]

**Hosting and harness ownership can be independent.** Foundry offers a managed Copilot loop and sandbox where the customer brings skills, knowledge and tools. It also hosts customer-selected agent runtimes. Nous announced Hermes in Teams, Desktop distribution through the Microsoft Store, and execution on Azure Container Apps Sandboxes. This establishes an operational partnership. The two systems' scoring and learning mechanisms still have their own evidence. Our portable assets are the cases, graders, permission rules and original results that let us test another host. [Foundry service announcement][foundry] · [Nous partnership][nous-partnership]

## Where Project Governance stands

This comparison uses the current source checkout, based on `799e9f28`, with local work in progress. The root package declares 4.2.0. An individual adopter's exact installed archive and active host integration must be established from that run. [Package](../../package.json) · [Runtime ownership](../../CHARTER.md#runtime-authority)

| Area | What we already have | Where an experiment adds information |
| --- | --- | --- |
| Execution and recovery | The host edits. Governance selects and runs checks. The continuity module records task revisions, pending actions and a bounded resume. The model cannot grant an exception. [Module contract](../../components/harness/AGENTS.md) · [Resume implementation](../../components/harness/src/ops/continuity.ts) | Run the same host with and without the package. Count solved tasks, stalls, successful recovery and wrong-source reuse. A public ranking attaches to the complete host configuration. |
| Model routing and review | The fixed binding is the default. The optional DL08 classifier maps a guarded Claude child assignment to an operator-defined, previously qualified model/effort pair. A trusted override wins. Shadow mode records a choice while dispatching the baseline. Existing delegation guidance describes one writer and bounded readers. [Routing code](../../components/engine/src/decision-model-routing.ts) · [Selective readers](../reference/selective-reader-research.md) | Replay failed cases with a fixed writer, then one bounded repair or reader. Keep permissions, input and spending comparable. Automatic primary-model orchestration would be a new capability. |
| Context and retained lessons | The packaged Capture skill already records a reusable condition, consequence and correction at closeout. Local history searches recent task references. Opted-in procedure sources can deliver sections with original ranges. The memory contract distinguishes a proposal from a reviewed procedure and describes withdrawal. [Capture skill](../../src/project_governance_runtime/assets/skills/capture/SKILL.md) · [History lookup](../../components/engine/src/context-history.ts) · [Procedure delivery](../../components/engine/src/context-procedures.ts) · [Memory boundary](../specs/engine-memory-boundary.md#what-memory-can-contribute) | Join a real correction to an applicable future task and an independent outcome. Check unnecessary retrieval and supersession. This tests the existing path before funding another memory store or background service. |
| Evaluation | Release evaluation captures source-bound evidence, keeps failed work in spending, distinguishes task-owner acceptance from a green check and reports missing coverage. Its existing controlled comparisons cover release changes and optional decision assistance. [Evaluation contract](../specs/engine-release-evaluation.md) · [Reporter](../../components/engine/src/release-evaluation.ts) | Add a market task runner as an external evaluator and test sequences of fresh sessions. Preserve its original grade alongside our receipts. A bare host, a competing host and a learning treatment need their own honest comparison. |

Our document checker already recognizes lessons with evidence links, provenance, a refresh date and a promotion state such as note, pattern, skill, check or retired. That gives us a place to record a candidate and retire it. The checker verifies the record's shape. The fresh-session experiment supplies the missing evidence about its value. [Lesson metadata owner](../../components/engine/src/checkers/document-metadata.ts)

We already have an example of why outcomes and side effects both matter. An earlier installed comparison covered seven frozen development cases in four conditions. It fixed an irrelevant delivery but lost an optional next action on one short prompt. A separate multilingual review surfaced all eight seeded defects while producing two false findings and five unsupported judgments. Those are established cases worth replaying. The missing evidence is whether a developer finishes more fresh tasks correctly at an acceptable cost. [Recorded scope and findings](../exec-plans/active/2026-10-04-release-evaluation.md#current-implementation-checkpoint)

[tb-board]: https://www.tbench.ai/
[tb-metrics]: https://github.com/harbor-framework/terminal-bench/blob/d2cc3f368dd453fac7d7492c6e9a458a9ebb3ebc/leaderboard/src/leaderboard/core/metrics.py
[fusion-row]: https://github.com/harbor-framework/terminal-bench/blob/d2cc3f368dd453fac7d7492c6e9a458a9ebb3ebc/leaderboard/submissions/2026-11-14-4-1-0-fusion-none-copilot-cli.json
[astra-row]: https://github.com/harbor-framework/terminal-bench/blob/d2cc3f368dd453fac7d7492c6e9a458a9ebb3ebc/leaderboard/submissions/2026-11-17-4-1-0-gpt-6-2-astra-max-codex.json
[sol-row]: https://github.com/harbor-framework/terminal-bench/blob/d2cc3f368dd453fac7d7492c6e9a458a9ebb3ebc/leaderboard/submissions/2026-11-17-4-1-0-gpt-6-2-sol-max-codex.json
[fusion-job]: https://hub.harborframework.com/jobs/d69355d0-4b3f-5c85-81ee-59b345787b29
[sol-job]: https://hub.harborframework.com/jobs/599de402-853f-5d2a-ba01-99dd7095987f
[fusion-nov]: https://github.blog/changelog/2026-11-17-github-copilot-fusion-updates-more-availability-benchmarks-and-models/
[aa]: https://artificialanalysis.ai/articles/github-copilot-fusion-orchestrates-anthropic-and-openai-models-to-balance-performance-and-cost
[fusion-launch]: https://github.blog/changelog/2026-10-28-route-and-orchestrate-models-with-github-copilot-fusion/
[gh-matched]: https://github.blog/changelog/2026-11-17-github-copilot-benchmarks-site-adds-harness-comparisons/
[vscode]: https://code.visualstudio.com/blogs/2026/11/18/copilot-harness
[sdk]: https://github.com/microsoft/copilot-sdk
[fusion-docs]: https://docs.github.com/en/copilot/concepts/models/copilot-fusion
[copilot-memory]: https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-memory
[hydra-oct]: https://github.blog/changelog/2026-10-14-hydrafusion-updates-and-new-max-option/
[hydra-paper]: https://arxiv.org/abs/2605.17106
[tokens]: https://github.blog/ai-and-ml/github-copilot/getting-more-from-each-token-how-copilot-improves-context-handling-and-model-routing/
[hydrafusion]: https://github.blog/ai-and-ml/project-hydrafusion-frontier-quality-via-multi-model-orchestration/
[delegation]: https://github.blog/ai-and-ml/how-we-made-github-copilot-cli-more-selective-about-delegation/
[hermes-release]: https://github.com/NousResearch/hermes-agent/releases/tag/v0.23.3
[hermes-review]: https://github.com/NousResearch/hermes-agent/blob/v0.23.3/agent/background_review.py
[hermes-signals]: https://github.com/NousResearch/hermes-agent/blob/v0.23.3/agent/review_signals.py
[hermes-memory]: https://hermes-agent.nousresearch.com/docs/user-guide/features/memory
[hermes-skills]: https://hermes-agent.nousresearch.com/docs/user-guide/features/skills
[hermes-curator]: https://hermes-agent.nousresearch.com/docs/user-guide/features/curator
[hermes-graph]: https://github.com/NousResearch/hermes-agent/blob/v0.23.3/agent/learning_graph.py
[hermes-moa]: https://hermes-agent.nousresearch.com/docs/user-guide/features/mixture-of-agents
[hermes-evolution]: https://github.com/NousResearch/hermes-agent-self-evolution/tree/0a929e3aa20e15cf04dc7c28492a7d41a5139125
[hermes-index]: https://portal.nousresearch.com/bench
[past]: https://arxiv.org/html/2608.04003v1
[past-code]: https://github.com/Gen-Verse/PAST-Bench
[skills-original]: https://arxiv.org/abs/2602.12670v1
[skills-new]: https://www.skillsbench.ai/blogs/skillsbench-1-1
[video]: https://www.youtube.com/watch?v=iVm3lsgxH64
[keynote]: https://msthesource.thesourcemediaassets.com/2026/11/Nadella_TRANSCRIPT_Ignite-Keynote_Nov-2026.pdf
[mai-training]: https://microsoft.ai/news/hill-climbing-mai-models-for-github-copilot-and-excel/
[optimizer]: https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/agent-optimizer-overview
[optimizer-start]: https://learn.microsoft.com/en-us/azure/foundry/agents/quickstarts/quickstart-optimize-prompt-agent
[mai-code]: https://microsoft.ai/news/introducing-mai-code-2-and-mai-code-2-flash/
[foundry]: https://devblogs.microsoft.com/foundry/whats-new-in-foundry-agent-service-at-ignite-2026/
[nous-partnership]: https://nousresearch.com/press/hermes-enterprise-in-microsoft-teams
