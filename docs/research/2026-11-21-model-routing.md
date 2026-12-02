---
id: research.model-routing-2026-11-21
title: Choosing the model at the start of a task
type: research
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Proposes operator pins and workflow-based routing for frontier planning and qualified local execution.
---

# Choosing the model at the start of a task

**Proposal for discussion, November 21, 2026.** Give the operator two controls. **Pin** chooses a specific worker route for the next assignment or until released for this task. **Auto** chooses from the project's ordered routes for the current kind of work. A route names the model, supported effort, adapter, account or local runtime, tools and execution environment. The IDE shows what will run, where, and why. The harness owns the decision at each assignment boundary.

The [routing specification](../specs/engine-model-routing.md) carries this proposal into the [worker routing PRD](../prds/worker-routing-and-repair.md). The companion [control-loop design](../specs/engine-harness-control-loop.md) describes how the harness executes a routing decision.

## What the evidence suggests

| Precedent | What we can use |
| --- | --- |
| Claude Code's `opusplan` uses Opus during planning and Sonnet during execution. Hermes documents a frontier planner delegating defined jobs to less expensive workers, including configured provider and model overrides. | The planning-to-execution boundary is understandable to operators and already exposed in products. Both worker classes still need local qualification for our tasks. [Claude Code model configuration](https://code.claude.com/docs/en/model-config#opusplan-model-setting) · [Hermes delegation](https://hermes-agent.nousresearch.com/docs/user-guide/features/delegation) |
| Copilot Auto considers task characteristics, availability and administrator policy. Operators can select a model manually and inspect what ran. GitHub says Auto switches at natural cache boundaries and offers cost/quality preferences. | Preserve operator control and explain each route. Keep one worker pinned through its tool calls. [GitHub task-aware routing](https://github.blog/changelog/2026-05-20-auto-model-selection-now-routes-based-on-your-task-in-vs-code/) · [Auto preferences](https://github.blog/changelog/2026-09-14-configure-cost-and-quality-in-copilot-auto-model-selection/) |
| A November 18 preprint studied 36 open-weight models. A bounded small-model-first cascade reduced total GPU-hours by 16.4% across SWE-bench Verified while preserving reported accuracy. | Bound the local attempt and count the full cost of a handoff. Their hardware, models and GPU-hours give no direct forecast for local machines, subscriptions or API bills. [Timeout Cascades](https://arxiv.org/abs/2611.24324) |
| A separate November 18 study revision compared routing among four frontier fixers after a small model inspected the repository. On 266 Python tasks, the cheapest fixer with the same verified handoff tied the router. | Invest first in the handoff. When testing a smarter router, give the simple route exactly the same handoff. The study used frontier fixers and leaves the performance of a local implementer open. [Scrouting, v2](https://arxiv.org/abs/2608.04804v2) |

## System view

```mermaid
flowchart LR
    UI[IDE operator] -->|Request and optional pin| H[Harness]
    G[Governance] -->|Task, approved plan and constraints| H
    H -->|Assignment and scoped context| W[Selected worker adapter]
    W -->|Candidate or work product| V[Check runner or reviewer]
    V -->|Evidence| G
    G -->|Outcome for next assignment| H
    H -->|Chosen route and reason| UI
```

## Component view

```mermaid
flowchart TD
    I[Task intake] -->|Kind of work and plan readiness| R[Route selection]
    O[Operator pin or project route table] --> R
    A[Allowed accounts, tools, budget and route availability] --> R
    R -->|No eligible route and reason| UI[IDE]
    R -->|Selected route and policy revision| D[Dispatch and attempt receipt]
    D --> L[Local runtime adapter]
    D --> S[Subscription host adapter]
    D --> P[Enabled API adapter]
    V[Check runner or independent reviewer] -->|Candidate result and diagnostic| N[Harness retry or handoff decision]
    D -->|Current attempt and remaining budget| N
    N -->|Repair or escalation request| R
```

The adapters are alternatives. Each dispatch selects one. A worker's ability to use a subscription depends on the host supporting that access path. An exact pin requires a host that can honor it. Show the actual provider-reported model when available and label it unknown otherwise.

## Proposed starting policy

| Work admitted by the harness | Auto default | When the default changes |
| --- | --- | --- |
| Research, requirements, architecture and design iteration | Frontier lead with separately selectable frontier contributors or reviewers | Use another perspective when the operator requests one or the plan calls for independent review. Give each contributor the question and source material. The lead records disagreements and reconciles them against the evidence. One research assignment can stay with one worker. |
| Write the specification or implementation plan | Separately selectable frontier writer | Pass the agreed decisions, supporting evidence and open questions to the writer. A different model may write the final document. A material new design choice goes back to the lead. Plan approval follows the project's existing workflow. |
| Execute an approved, bounded plan item | First qualified local worker in project order | The input package must fit its context window and include the relevant interfaces, permitted changes and checks. An unresolved product or architecture decision sends that question back to planning. Other ready items may continue. |
| Quick QA on an item | Local runner for named checks, local QA worker for a focused review | Capture the exact candidate and result. An actionable defect enters the bounded repair path. [Repair and escalation](../specs/engine-repair-evidence.md) |
| Completed feature or other major integration boundary named in the plan | Independent frontier QA reviewer | Trigger on the assembled feature candidate, even if every item passed locally. Give the reviewer the acceptance criteria, full feature diff, interface contracts and local check results. Record findings against that candidate. After a correction, recheck affected behavior and review findings on the revised candidate. |
| Builds, housekeeping and release management | Local tooling by default, with a local worker for coordination that needs judgment | The local runner can prepare artifacts, assemble evidence and coordinate release steps. Use a required CI, device or deployment target through its existing route. Publication follows the release owner's authorization. [Release evidence](../specs/engine-requirement-lifecycle.md) |

Apply project access, budget, role independence and operator pin rules to each assignment. If a required frontier review cannot run under those constraints, show the review as outstanding.

For a messy initial request, use the operator's selected activity and the current task or plan stage first. A single request can contain both design and execution. Admit the design question first and create a separate execution assignment when its prerequisites exist. If there is no declared stage and the request leaves an important design decision open, use the configured discovery route. In a local-only workspace the same destination limits apply even to classification. Phase one needs no extra model call to label every prompt.

**Manual control.** A one-assignment pin expires at the declared boundary. A task pin persists across retries until the operator releases it. An unavailable or ineligible pinned route pauses that assignment with an explanation. Auto may choose only a pre-authorized fallback. A subscription route cannot silently become paid API traffic. A change requested during a tool call applies after the attempt stops at a safe checkpoint. Preserve the candidate, receipts and outstanding work before transferring write ownership.

**Example.** “Support offline edits and make sync reliable” starts on the frontier discovery route. After the team settles conflict resolution, a plan item names the retry contract and the duplicate-delivery test. A local worker implements that item. If the test exposes an unspecified ordering guarantee, the harness returns that question and its evidence to the planner. Giving the same ambiguous decision to a more expensive coding worker would leave the specification gap open.

## The control in the prompt box

Use one keyboard-accessible routing picker beside Send. Its closed label shows the mode and route, for example **Auto · Local worker** or **Pinned · Architecture reviewer**. When the request has yet to be classified, show **Auto by stage** until a route is known. Put **Auto by stage** first in the menu. Choosing a specific route pins it. Default the pin to the next assignment and offer **Keep for this task**. Changing the selection preserves the draft and never submits it. Show which route actually ran and why beside the resulting attempt.

If an active pin prevents a recommended escalation, keep the pin and offer **Escalate once** with the proposed route, access path and reason. That choice authorizes one eligible successor assignment. A standing task pin resumes afterward. A change made during an active tool call takes effect at a safe handoff.

## Detecting poor output and choosing a stronger worker

GitHub Copilot Fusion's Cascade performs a quality check after the first draft and can escalate to a stronger repair model. Anthropic recommends feedback from the environment and bounded iterations. For output that requires judgment, its evaluator workflow calls for explicit criteria. These are precedents for checking the result before switching. The retry allowance below is our proposed starting policy. [GitHub Copilot Fusion](https://github.blog/changelog/2026-10-28-route-and-orchestrate-models-with-github-copilot-fusion/) · [Anthropic’s agent design guidance](https://www.anthropic.com/research/building-effective-agents)

| What the harness observes | What happens next |
| --- | --- |
| The candidate fails a named test, compilation or a required output-format check. | Attach the exact diagnostic. Give the original worker one bounded repair attempt when it has the tools and a materially different next step. If the same defect persists without progress, Auto selects the next eligible route qualified for that work. A known capability gap can skip the retry. |
| A research report or design looks plausible, but an important claim lacks support or conflicts with a requirement. | Have the designated reviewer identify the exact passage, criterion and evidence. Return a concrete correction to the author or hand it to a qualified specialist. If the underlying requirement is undecided, send that decision to its owner. A model's confidence alone cannot verify or reject the work. |
| A device disconnects, a provider times out or a required check never runs. | Record the work as inconclusive and recover the missing dependency. Availability fallback follows the existing route policy. It carries no judgment about the quality of the candidate. |

The harness makes this decision as part of the active attempt. Groundkeeper can examine the evidence later. Preserve the candidate, work already tried, failed criterion and remaining budget for the successor. Rerun the failing check and the stage's required checks on the resulting candidate. For a reviewed document, rerun the review against the same criteria. Stop with the unresolved evidence when the task allowance runs out or no permitted route qualifies. [Repair, routing and verification contract](../specs/engine-repair-evidence.md)

**Oversight before a third attempt.** Count distinct submitted candidates for the same plan item and unresolved acceptance criterion. If the initial local implementation and one local repair leave it failing, flag the issue before dispatching attempt three. In Auto, send a bounded diagnosis or repair to a stronger eligible route. With an active pin, offer **Escalate once** and show the failed criterion and both receipts. Rerunning a check on unchanged code, an offline runner or starting the next planned item does not increment this counter. An observed capability gap can justify earlier escalation.

**Capture what changed.** For example, a local worker's retry passes in isolation but still duplicates a queued edit after reconnect. Preserve the failing candidate and assertion. If a successor changes the deduplication key and the reconnect case and required checks pass, propose a scoped lesson covering the trigger, change, verifying check and limits. Record any extra tools or context the successor received. The operator reviews the explanation before future delivery, and Groundkeeper can track subsequent use and outcomes. An unresolved escalation retains its evidence for investigation. [Learning from repairs](../specs/engine-learning-graph.md#one-repair-three-claims)

## A small first implementation

1. Reuse intake, the project route configuration, dispatch receipts and the repair handoff. The current compiled routing entry classifies eligible guarded Claude child submissions against configured model/effort pairs and honors a trusted override. Cross-provider routing for the main request is an extension of that boundary. [Current routing source](../../components/engine/src/decision-model-routing.ts) · [Existing routing use case](../specs/engine-decision-use-cases.md#dl08--assignment-and-model-routing)
2. Run Auto in preview against representative work. Show the proposed model, effort, access path, reason and fallback beside the operator's choice. Then enable local execution on bounded items whose route has passed representative checks. Keep one time and spend allowance across retries and escalation.
3. Compare frontier-only, the stage table, and local-first with bounded escalation on the same tasks and handoffs. Track acceptance, rework, time to acceptance, operator intervention, tokens and cache use, cash spend, subscription usage where observable, and local compute time. Missing provider telemetry stays unknown. Selection history can support a later policy review. Groundkeeper counts lesson use and outcomes independently.
4. Consider a learned classifier only if it beats the stage table at comparable accepted quality after adding its own time and cost. The earlier greenfield research proposed a resident local classifier and several routing tiers. This proposal leaves them as experiments until evidence from our workload warrants them. [Greenfield routing proposal](2026-11-21-greenfield-engine-architecture.md)

## Decision models for the task controller · November 21, 2026

A decision model answers a bounded question about supplied evidence. A choice can identify which current requirement the operator is correcting. A yes/no question can flag a second intent in the same message. A request such as “keep semicolons but undo UTF-16” still needs the actual field and replacement value. Carry those values from a verified state change, a structured extraction checked against the source, or a targeted clarification. A label on its own cannot reconstruct the edit.

The first trial belongs at message intake in batch 2. Send the latest message, relevant accepted requirements, current revision and recent worker receipts to a local adapter. Offer a clarification outcome and allow multiple edits. Explicit controls such as Stop and Pin already identify the intended action. Code owns grants, dispatch, budget and check verdicts. Compare model advice in shadow mode before it influences live work. If it times out, preserve explicit controls and ask when the interpretation materially changes scope. Hosted comparison can use synthetic messages or separately permitted, scoped inputs. Raw developer conversations stay local by default. [Routing specification](../specs/engine-model-routing.md) · [Existing decision adapters](../../components/engine/src/decision-providers.ts)

| Candidate | Role in a comparison | Published evidence |
| --- | --- | --- |
| Liquid d1-2B, local | Small first trial on Apple Silicon; the publisher supplies 8-bit MLX weights. | Liquid reports 85.2 on Decision Bench and 51.1 on its public Decision Index suite for the released model. Measure the Mac build independently. [Model release](https://www.liquid.ai/blog/lfm3) · [MLX weights](https://huggingface.co/LiquidAI/d1-2B-MLX-8bit) |
| Perplexity Decider Flash v1.3 and Decider v1.3, local or hosted | Test the 4B specialist first. The 27B sibling is useful if the small model misses multi-edit instructions. | Artificial Analysis reports 64 and 70 respectively. Perplexity releases the weights and supports extraction of source spans. [Model card](https://huggingface.co/perplexity-ai/pplx-decider-flash-v1.3) · [Flash results](https://artificialanalysis.ai/decision-models/pplx-decider-flash-v1-3) · [27B results](https://artificialanalysis.ai/decision-models/pplx-decider-v1-3) |
| TypeSafe Jev 1.14, hosted | Existing engine provider and inexpensive integration baseline. | Artificial Analysis reports 66. [Benchmark](https://artificialanalysis.ai/decision-models/jev-1-14) |
| Microsoft Decision-1.1, hosted | Widely used family and a close precedent for the same class of decisions. | Artificial Analysis reports 68. Microsoft made 1.1 generally available on November 17 and reported more than 4,000 customers across the family since launch. [Benchmark](https://artificialanalysis.ai/decision-models/microsoft-decision-1-1) · [Microsoft announcement](https://commandline.microsoft.com/microsoft-decision-model-ga/) |
| Liquid d1.2-ultra, hosted | Strong quality reference for difficult, permitted inputs. | Artificial Analysis reports 75. Liquid offers it through its API. [Benchmark](https://artificialanalysis.ai/decision-models/d1-2-ultra) · [Release](https://www.liquid.ai/blog/d1-2) |

The Artificial Analysis figures use one index rewarding both correct answers and confidence that matches accuracy. Liquid's local figures use different evaluations. None measures our conversations or our hardware. Keep the existing local chat model as a control. Review the worst incorrect action, complete-scenario accuracy, needless clarifications, and end-to-end latency on the developer's machine. Record both wrong confident predictions and correct abstentions. The [steering suite](task-steering-suite/README.md) measures recognition among supplied candidates; introduce unseen, unprompted edits before claiming production extraction quality.

Two later uses earn a separate test. Rank already eligible lessons for semantic relevance using a known-relevant case and a near miss. For escalation, attribute an ambiguous diagnostic to a likely failure category for further investigation. Independent comparable failures, pin and stage rules still determine whether a handoff is allowed. An explicit release request still requires the existing release authority.
