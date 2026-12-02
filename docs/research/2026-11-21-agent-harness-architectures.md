---
id: research.agent-harness-architectures
title: Three agent harness architectures
type: research
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Maps the Copilot runtime and Fusion, Hermes Agent, and a coding host with Project Governance. Compares who acts, what persists and how corrections reach later work.
---

# Three agent harness architectures

**Microsoft and Hermes run the agent. We govern an agent that runs in a host such as Codex.** That changes the meaning of “harness.” In Copilot and Hermes, the harness asks the model what to do, dispatches tools and feeds results back. In our system, the host owns that conversation and edits the project. Project Governance supplies context, runs declared work and keeps the evidence needed to verify or resume it. [Copilot agent loop][copilot-loop] · [Hermes architecture][hermes-arch] · [Our module contract][ours-module]

## Inside one task

| Architectural question | Microsoft Copilot with Fusion | Nous Research Hermes Agent | Coding host with Project Governance |
| --- | --- | --- | --- |
| Where does a request enter? | Copilot CLI, the Copilot app or VS Code's Copilot harness. The SDK connects clients to the shared runtime. | CLI, desktop or messaging gateway. The entry point sends the request to the Hermes agent loop. | The user speaks to the coding host. A native Codex prompt hook or an explicit governance command brings the package into the task. |
| Who decides what to do next? | The Copilot runtime owns the tool loop. With Fusion selected, its router chooses the model and work pattern for a request. | The Hermes loop calls the configured provider, dispatches requested tools, and returns their results to the acting model. | The host's model chooses its next coding action. The engine uses project declarations to select required guidance, checks and permitted workflow steps. |
| What can another model do? | Standard picks one model. High and Max can also have a judge escalate a draft or parallel critics advise the original writer before it revises. | An optional Mixture of Agents preset sends a request to advisers. One acting model receives their advice and issues the tool calls. By default the advisers run once per user turn. | Optional models can rank eligible context or review evidence. A narrow routing path can choose a qualified model for a delegated Claude task. The host still owns its primary model. |
| Who executes and who has authority? | The runtime dispatches built-in or client-provided tools. Runtime permissions, host approvals and sandbox settings constrain their effects. | The tool registry dispatches enabled tools. The operator configures approvals and the execution environment. A terminal can run locally or in an isolated backend. | The host edits product files. Governance executes declared checks and approved workflows. Each machine rule has one accepted implementation. The task owner accepts the result through the host. |
| What survives an interruption or task boundary? | The client/runtime retains session context. Where enabled, Copilot Memory carries cited repository facts and personal preferences across supported surfaces. | A searchable SQLite session history, compact profile memory and separately loadable skills. Later sessions can recover facts or an entire procedure. | The continuity module stores task revisions, actions and evidence in SQLite. Bounded resume reconstructs the current task. Past-task references and project-owned procedures can also inform a new one. |

Microsoft documents the shared runtime, its public SDK boundary and Fusion's three work patterns. Its published material leaves the exact production routing thresholds and the route taken on an individual task undisclosed. [Shared runtime][copilot-runtime] · [SDK loop][copilot-loop] · [Fusion routing][fusion] · [Copilot Memory][copilot-memory]

For Hermes, the runtime architecture, provider model and source are public. The implementation reference here is release **v0.23.3**. Our column describes the **4.2.0 source checkout**, based on `799e9f28` with local changes. Each adopting project pins its runtime and configures its host integration. [Hermes release][hermes-release] · [Tool runtime][hermes-arch] · [Mixture of Agents][hermes-moa] · [Local package][ours-package] · [Host integration][ours-host] · [Governance execution][ours-exec] · [Delegated model routing][ours-routing]

## What they have in common

- **A tool result can change the next decision.** All three assembled systems can read a file, act, see what happened and continue. In ours, that loop crosses a process boundary when the host calls governance for context or verification. [Copilot loop][copilot-loop] · [Hermes loop][hermes-arch] · [Host and engine responsibilities][ours-shape]
- **The model asks for actions. Software controls what can run.** Copilot and Hermes apply tool and execution settings. Our engine also decides which checks apply and records the inputs and results. A passed check is evidence for the task owner to weigh. [Copilot runtime controls][copilot-runtime] · [Hermes tool runtime][hermes-tools] · [Governance authority][ours-charter] · [Evidence and acceptance][ours-acceptance]
- **Each can bring information into a fresh session.** The important difference is the unit it can carry forward. Copilot can carry a cited fact, Hermes can carry an agent-written procedure, and we can carry a verified task record or a reviewed project instruction. [Copilot Memory][copilot-memory] · [Hermes memory][hermes-memory] · [Hermes skills][hermes-skills] · [Our continuity implementation][ours-resume] · [Project procedures][ours-procedures]

## What “self-improvement” means in each one

Suppose an agent changes an adapter, runs the unit tests and misses a required integration test. You point out the mistake. Here is what can happen on the next task.

| System | Where that correction can go | What makes it matter next time |
| --- | --- | --- |
| **Copilot** | With Memory enabled on a supported surface, Copilot can save the repository's test convention with a citation to the code or configuration that supports it. | When the fact is relevant, Copilot is instructed to check its citation on the current branch. That check is a model judgment. Separately, GitHub engineers use results across tasks to refine Fusion's routing. The repository memory and routing policy have different owners. [Copilot Memory][copilot-memory] · [Fusion engineering][fusion-engineering] |
| **Hermes** | A background review can turn the correction into a profile note or a reusable skill. The operator's settings control writes. A skill can carry several steps, such as finding the affected adapter and running the right test. | A new session loads compact memory and can open the skill when relevant. The Curator can consolidate or reversibly archive aging skills. These mechanisms change the instructions available to the agent. Changes to model weights or runtime code belong to a different process. [Review implementation][hermes-review] · [Profile memory][hermes-memory] · [Skills][hermes-skills] · [Curator][hermes-curator] |
| **Project Governance** | The original task can retain the unit-test result and a record of the missing integration evidence. In the Capture workflow the host can record the condition, its consequence and the correction in the project's own guidance. | An opted-in procedure can reach a future prompt. If the requirement is repeatable and mechanically decidable, the rule owner can accept a declared check with passing and failing examples. Future verification can then require evidence from the integration test even if the model forgets. [Capture workflow][ours-capture] · [Procedure delivery][ours-procedures] · [Promoting a repeated finding][ours-promote] |

**The closest fit for us is a combination.** Hermes shows how to capture a correction while the reason is fresh. Copilot Memory shows how to revisit the source before reusing a remembered fact. Our existing rule and evidence owners give us a third option when the correction is objective enough to check. Fusion-style routing is a different architectural choice because it changes who reasons during the live task. [Hermes review][hermes-review] · [Copilot Memory][copilot-memory] · [Our history boundary][ours-history] · [Fusion routing][fusion]

## Where the Ignite video fits

The video brings together three Microsoft offerings that sit at different layers. **Copilot Fusion** chooses a model workflow inside Copilot. **Foundry Agent Service** can provide a managed Copilot harness and sandbox, or host a team's own agent runtime. Nous separately documents Hermes running in Teams with execution on Azure Container Apps Sandboxes. A Microsoft deployment can therefore still have Hermes in charge of the agent loop. [Supplied video][video] · [Fusion][fusion] · [Foundry deployment options][foundry] · [Nous deployment announcement][nous]

**Foundry Agent Optimizer** is a separate development tool. It uses example tasks or traces to try changes to an agent's configuration, including instructions and tool descriptions. Microsoft currently documents the portal optimization wizard for prompt agents that run without the Copilot harness. The airline demo changes the instructions between runs. Fusion makes model-routing decisions during a run. [Foundry Agent Optimizer][optimizer] · [Microsoft keynote][keynote]

[copilot-loop]: https://github.com/microsoft/copilot-sdk/blob/main/docs/features/agent-loop.md
[copilot-runtime]: https://code.visualstudio.com/blogs/2026/11/18/copilot-harness
[fusion]: https://docs.github.com/en/copilot/concepts/models/copilot-fusion
[fusion-engineering]: https://github.blog/ai-and-ml/project-hydrafusion-frontier-quality-via-multi-model-orchestration/
[copilot-memory]: https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-memory
[hermes-release]: https://github.com/NousResearch/hermes-agent/releases/tag/v0.23.3
[hermes-arch]: https://hermes-agent.nousresearch.com/docs/developer-guide/architecture
[hermes-tools]: https://hermes-agent.nousresearch.com/docs/developer-guide/tools-runtime
[hermes-memory]: https://hermes-agent.nousresearch.com/docs/user-guide/features/memory
[hermes-skills]: https://hermes-agent.nousresearch.com/docs/user-guide/features/skills
[hermes-review]: https://github.com/NousResearch/hermes-agent/blob/v0.23.3/agent/background_review.py
[hermes-moa]: https://hermes-agent.nousresearch.com/docs/user-guide/features/mixture-of-agents
[hermes-curator]: https://hermes-agent.nousresearch.com/docs/user-guide/features/curator
[ours-module]: ../../components/harness/AGENTS.md
[ours-shape]: ../specs/unified-development-engine.md#recommended-shape
[ours-package]: ../../package.json
[ours-host]: ../guides/rc6-prompt-context.md#install-and-check-the-entry-path
[ours-exec]: ../../components/engine/src/check-execution.ts
[ours-routing]: ../../components/engine/src/decision-model-routing.ts
[ours-charter]: ../../CHARTER.md#executable-policy-boundary
[ours-acceptance]: ../specs/engine-release-evaluation.md
[ours-resume]: ../../components/harness/src/ops/continuity.ts
[ours-capture]: ../../src/project_governance_runtime/assets/skills/capture/SKILL.md
[ours-procedures]: ../../components/engine/src/context-procedures.ts
[ours-promote]: ../specs/engine-4-verification-feedback.md#4-convert-repeated-mechanical-findings-into-checks
[ours-history]: ../specs/engine-memory-boundary.md#what-memory-can-contribute
[video]: https://www.youtube.com/watch?v=iVm3lsgxH64
[foundry]: https://devblogs.microsoft.com/foundry/whats-new-in-foundry-agent-service-at-ignite-2026/
[nous]: https://nousresearch.com/hermes-enterprise-in-microsoft-teams
[optimizer]: https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/agent-optimizer-overview
[keynote]: https://msthesource.thesourcemediaassets.com/2026/11/Nadella_TRANSCRIPT_Ignite-Keynote_Nov-2026.pdf
