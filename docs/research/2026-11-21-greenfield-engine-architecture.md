---
id: research.greenfield-engine-architecture-2026-11-21
title: Greenfield Engine Architecture — Unifying Harness and Governance Behind Client Surfaces
type: research
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Proposes a greenfield go-forward architecture that unifies harness orchestration and deterministic governance into one client-agnostic Engine behind Ply, CLI, and external host bridges, adding local System-1 decision routing, hybrid local/frontier cascades, opportunistic verification, and continuous release readiness.
---

# Greenfield Engine Architecture

Exploratory proposal for review and iteration. Following [research index policy](README.md) and the
[charter](../../CHARTER.md), this note proposes a target architecture and phased qualification plan;
it does not alter active specifications, installed runtimes, or `G1` host authority until a separate
specification and migration plan are accepted.

The [product requirements and focused specifications](../prds/README.md#development-engine-proposals) carry this proposal into reviewable product behavior.

The [learning and local knowledge graph specification](../specs/engine-learning-graph.md) expands this proposal. Phase one includes a local, queryable graph of product revisions, attempts, evidence and lessons. A later company service can share permitted revisions across projects. The [knowledge graph adapter contract](../specs/engine-learning-graph-port.md) defines what a local or hosted provider must support.

## Why Look With Fresh Eyes Now

Three shifts make our current split worth rethinking from first principles:

1. **We now own our primary desktop client (Ply) while still supporting CLI and external hosts.**
   Historically, `project-governance` lived outside the coding loop because the operator worked
   inside third-party hosts such as Codex or Claude Code. As mapped in
   [Three agent harness architectures](2026-11-21-agent-harness-architectures.md),
   Microsoft and Nous Research run the agent loop, whereas we governed an external host from the
   side. Building Ply (`G1` protocol, execution segments, multi-provider subscription adapters,
   delegated review chats, and managed worktrees) forced generic orchestration logic to grow inside
   the desktop host. If that orchestration stays inside Ply's host, neither a headless CLI nor an
   external Codex/Claude session can use it.
2. **Model routing and local inference change where the loop must live.** Explicit model switching
   in a UI composer is useful, but automatic cost and latency optimization—routing bounded steps to
   local open-weight models, running a fast local System-1 decision model on every turn boundary,
   and escalating to frontier models only when needed—cannot live inside one provider's native CLI
   or inside an Electron UI layer. It belongs in a shared, client-agnostic runtime.
3. **Our real differentiator is governed end-to-end lifecycle automation, not just code editing.**
   Competitor harnesses optimize single-prompt or issue-to-PR coding loops. Our target spans
   developing a product idea, authoring specifications and prescribed architecture rules, compiling
   and executing structured implementation plans, running builds and tests opportunistically, and
   tying deterministic check evidence directly into release management.

## 1. Standardizing Terms: Product vs. Architecture

A recurring ambiguity across the repositories is whether **governance** and **harness** are two
products, two modules, or two names for the same thing.

In a greenfield design:

- **As a runtime and product boundary, they are ONE system: the Engine.** As argued in
  [Decision-First Harness](2026-09-18-decision-first-harness.md), *"the harness and the governance
  system are the same system read in two directions."* Read forward, the durable state store drives
  **orchestration**: what context to assemble, which worker or model tier to invoke, which impacted
  checks to run, and how to recover after interruption. Read backward, the exact same ledger is
  **governance**: why an action was permitted, which exact source and check digests produced a
  verdict, and whether a release gate is satisfied. Splitting them into two separate runtimes forces
  duplicate state stores, extra IPC hops, and split process ownership.
- **Inside the Engine's architecture, they remain TWO strictly separated planes.** Merging the
  runtime must never blur [CHARTER.md](../../CHARTER.md#executable-policy-boundary)'s N11 boundary:
  models and orchestration heuristics may narrow work, draft code, and propose lessons, but only
  deterministic code and explicit operator grants can enforce rules, certify proof, or authorize a
  release transition.

### Standardized Vocabulary

| Term | Kind | Responsibility | Never Owns |
| --- | --- | --- | --- |
| **Surface** *(Client)* | Product front end | User interaction, conversation/document views, native account sign-in UI, and explicit operator approval dialogs over the versioned Engine protocol (`G2`). Includes **Ply** (macOS desktop + Android companion), the **Engine CLI** (headless/CI/benchmarks), and **Host Bridges** (thin Mode-1 hooks/relays for standalone Codex or Claude Code). | Policy evaluation, task/evidence SQLite writes, model-routing policy, or build/test selection logic. |
| **Engine** | Standalone backend product & SDK | Single headless TypeScript/Node daemon and library consolidating `@organta/project-governance` (`components/engine` + [components/harness](../../components/harness/AGENTS.md)) with generic session, worktree, delegation, and worker coordination lifted out of Ply's host. | UI rendering, Electron window state, or product-specific deployment scripts. |
| **Harness Plane** | Internal Engine plane *(mutable / evolvable)* | Lifecycle state machine, bounded context packet assembly, `DecisionRuntime` (`DL01`–`DL13`), model and topology routing, worktree/build locks, failure triage, worker dispatch, and candidate lesson capture. | Waiving required checks, rewriting active policy schemas, or approving release gates. |
| **Governance Plane** | Internal Engine plane *(deterministic / invariant)* | Machine-enforced rule schemas, prescribed-architecture boundary checks, impacted check planning, SHA-bound evidence receipts, external-effect reservation/settlement, and release gate verification. | Generative code edits or uncalibrated heuristic pass/fail judgments. |
| **Worker** | Execution driver under the Harness Plane | Bounded execution backend consuming a prepared context packet and tool scope: **Native Subscription Workers** (`codex app-server`, `claude` structured stream, `antigravity` ACP), **Direct Local/API Workers** (Engine-owned tool loop over `llama.cpp`, Ollama, MLX, or authorized APIs), and **System-1 Decision Models**. | Canonical task state, permanent unreviewed memory, or direct release authority. |

```mermaid
flowchart TB
  subgraph Surfaces["Client Surfaces (Presentation & Explicit Consent)"]
    Ply["Ply Desktop & Android"]
    CLI["Headless Engine CLI (CI / Benchmarks)"]
    Bridge["External Host Bridge (Codex / Claude Mode 1)"]
  end

  Ply <-->|"Versioned G2 JSON-RPC"| Daemon
  CLI <-->|"Versioned G2 JSON-RPC"| Daemon
  Bridge <-->|"Versioned G2 JSON-RPC"| Daemon

  subgraph Engine["Unified Development Engine (Single Headless Runtime)"]
    Daemon["Admission, Session & Worktree Coordinator"]
    subgraph HarnessPlane["Harness Plane (Orchestration, Context & Routing)"]
      Context["Context Packet Assembler + H1a Corrections"]
      Router["DecisionRuntime (Local System-1 + Topology Router)"]
      BuildLadder["Build Lock, Canary Ladder & Failure Triage"]
    end
    subgraph GovPlane["Governance Plane (Deterministic Authority & Proof)"]
      Rules["Typed Policy & Prescribed Architecture Checks"]
      Ledger[("Task, receipt and effect ledger")]
      Graph[("Local learning and lifecycle graph")]
      ReleaseGate["Continuous Release Readiness & Gate Verifier"]
    end
  end

  Daemon --> HarnessPlane
  Daemon --> GovPlane
  HarnessPlane -->|"Candidate & Check Requests"| GovPlane
  Ledger -->|versioned evidence| Graph
  Graph -->|scoped lesson references| Context
  Graph -.->|later, eligible publications| Company[Company knowledge service]
  Router --> S1["Local System-1 Driver (4B-9B, ~25ms)"]
  Router --> LocalW["Local Worker Loop (Qwen / Gemma via llama.cpp / MLX)"]
  Router --> SubW["Native Subscription Drivers (Codex / Claude / Gemini)"]
```

## 2. Synthesis of Competitor Research and Internal Baselines

Our companion analyses—[What we can learn from Copilot Fusion and Hermes Agent](2026-11-21-copilot-fusion-hermes-agent.md)
and [Three agent harness architectures](2026-11-21-agent-harness-architectures.md)—highlight
where external systems succeed, where their economics break down, and what we should borrow versus
avoid:

| Architectural Dimension | Microsoft / GitHub Copilot (Nov 2026) | Nous Research Hermes Agent (`v0.23.3`) | Greenfield Engine Direction |
| --- | --- | --- | --- |
| **Client-Runtime Split** | Shared **Copilot SDK** running in an out-of-process **Agent Host** across VS Code, CLI, and GitHub Actions; moving VS Code to the shared harness raised 7-model DeepSWE completion from `54.8%` to `61.2%`, cut crashes/hangs from `3.1%` to `0.2%`, and cut device tokens `14.2%` ([VS Code Copilot harness][vscode-harness], [Copilot SDK][copilot-sdk]). | Single synchronous Python `AIAgent` loop backing CLI, TUI, ACP IDE server, Messaging Gateway, and cron jobs ([Hermes architecture][hermes-arch], [ACP internals][hermes-acp]). | Adopt an out-of-process **Engine Daemon** speaking `G2` so Ply window closes, CLI invocations, and external Codex sessions share one resilient loop and state owner. |
| **Model & Topology Routing** | **Copilot Fusion** routes across `Single`, `Cascade` (economical draft + judge escalation), and `Critique` (parallel workspace-aware critics) plus local Flash/Ollama offload ([Copilot Fusion][fusion-docs], [HydraFusion][hydrafusion]); **`Microsoft-Decision-1`** (`Qwen3.5-9B` single-pass decision model) routes CLI/VS Code turns 35x faster at P50 while pinning models across tool chains ([Decision routing][ms-decision-1]). On Terminal-Bench 4.1, Fusion Max hit `71.2%` (`235/330`) at **$8.46/solve and 70.6 min** vs. Codex + GPT-6.2 Sol at `61.5%` (`203/330`) for **$1.72/solve and 20.2 min** ([Terminal-Bench][tb-board]). | Static `model_map` subagent delegation, optional Mixture-of-Agents (`moa`), local Ollama/vLLM/`llama.cpp` providers (64K context floor), and optional `jev-approvals` command gate ([Hermes providers][hermes-providers], [Hermes delegation][hermes-delegation]). | Invert Fusion's Cascade downward: use **Local System-1** + **Local Workers** to drive routine/mechanical cost toward `$0.00`, use pinned Subscription Workers for standard work, and reserve **Cross-Provider Critique** for specs and architectural seams. |
| **Prompt & Cache Physics** | Per-model tool schema adaptation (`apply_patch` vs. `replace_string_in_file`), tail-placed volatile edits in the 3-in-1 inline model, and switching models only at natural prompt-cache boundaries ([VS Code coding harness][vscode-coding-harness], [Auto model selection][copilot-auto], [Inline model][copilot-nes]). | Frozen 3-tier system prompt (`Stable -> Context -> Volatile`) never mutated mid-session, plus dual compaction (`50%` / `85%`) writing pruned tool outputs to `cache/pruned/` disk stubs ([Hermes caching][hermes-cache]). | Freeze prefix tiers per Worker session, keep state outside the conversation in the Engine ledger, store raw build/tool logs on disk with compact assertions in packets, and never switch models mid-turn. |
| **Memory & Self-Improvement** | Scoped citation-checked **Copilot Memory**, `.github/instructions/**`, deterministic `PreToolUse` / `PostToolUse` hooks, and offline **VSC-Bench** / **Foundry Agent Optimizer** prompt/tool tuning ([Copilot Memory][copilot-memory], [Copilot hooks][copilot-hooks], [Agent Optimizer][foundry-optimizer]). | Bounded `MEMORY.md` + SQLite FTS5 `session_search`, progressive `SKILL.md` tiers, background review forks, and offline **DSPy + GEPA** trace evolution ([Hermes memory][hermes-memory], [Hermes self-evolution][hermes-evol]). On [PAST-Bench][past-bench], Hermes gained `+0.13` overall (`+0.26` memory, `+0.05` procedures, `-0.02` procedural transfer in `Hermes+`); on [SkillsBench 1.1][skillsbench], curated skills lifted resolution `33.9% -> 50.5%` while unreviewed auto-generated skills showed zero average gain ([SkillsBench original][skillsbench-orig]). | Separate three tiers strictly: (1) operator-curated corrections (`H1a`) active immediately, (2) repeatable mechanical lessons promoted into deterministic Governance checks, and (3) candidate procedures/tool edits gated by held-out [benchmark sequences](2026-11-21-harness-benchmark-protocol.md). |
| **SDLC & Release Governance** | Issue -> Plan Mode -> Cloud Actions container -> Playwright MCP + self-review -> draft PR -> **Agent Merge** CI repair ([Coding agent][copilot-coding-agent], [Agent Merge][agent-merge]). Lacks project-neutral spec-to-production environment promotion gates. | Profile isolation, container/SSH backends, and `/review` subagents ([Hermes security][hermes-security]). Coding-loop focused rather than full product-to-release governance. | Extend our existing spec/plan/evidence spine ([Unified Development Engine](../specs/unified-development-engine.md)) into a full typed DAG from Product Idea through Staging/Production release runbooks. |

## 3. What We Carry Forward vs. Retire

### Carry Forward into the Greenfield Core

- **Executable policy boundary ([CHARTER.md](../../CHARTER.md)):** Typed schemas and code own machine
  rules; Markdown owns rationale, judgment, and rule-change authority; model output never weakens
  enforcement or grants exceptions.
- **Zero-LLM continuity and SHA-bound receipts:** Task revisions, work-batch readiness
  ([work batch admission](../specs/engine-work-batch-admission.md)), `subject_digest` candidate
  capture, and immutable check/effect receipts remain durable in SQLite without requiring a model
  call.
- **Subscription-first provider discipline:** Native subscription execution for Codex, Claude, and
  Gemini remains a first-class Worker path with explicit 1% quota-floor pauses, clean execution-segment
  handoffs, and zero silent fallback to paid API billing unless an operator explicitly configures an
  API route.
- **Typed `DecisionRuntime` contract ([decision-providers.ts](../../components/engine/src/decision-providers.ts)):**
  The existing `noul` (predicate), `choice` (categorical distribution + `"unknown"`), and `score`
  (ordered expectation) schema with shadow-mode evaluation, budget caps, and deterministic fallbacks
  is already the right abstraction—it just needs a local System-1 provider and broader Harness
  consumers.
- **Memory port and provenance readiness ([engine-memory-boundary.md](../specs/engine-memory-boundary.md), [memory-port.ts](../../components/engine/src/memory-port.ts)):**
  Keep SQLite + content-addressed artifact files as the operational ledger on day one while
  projecting their versioned relationships through the graph adapter. A Mnemos instance running on
  the developer’s machine is the preferred phase-one graph. A later company deployment can expose
  authorized knowledge through MCP or another service interface.

### Retire or Consolidate

- **Dual Python/TypeScript runtime split:** Complete the transition away from legacy 2.x Python hook
  and provider-agent wrappers so one compiled TypeScript/Node runtime owns all Engine behavior.
- **Orchestration trapped in the desktop host:** Lift generic session segmentation, Worker adapter
  management, worktree leasing, and read-only/writable delegation out of Ply's Electron host into
  the shared Engine so Ply, CLI, and external hosts exercise one implementation and one test suite.
- **Per-vendor instruction shims:** Keep repo-root `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` files
  as one-line pointers into the Engine's context entry rather than maintaining parallel prose rules.

## 4. Hybrid Model Routing & Local System-1 Architecture

Today, [decision-model-routing.ts](../../components/engine/src/decision-model-routing.ts) (`DL08`)
only classifies guarded Claude child assignments across operator-defined `(model, effort)` pairs,
while Ply's UI lets the operator pick models manually. The greenfield Harness Plane introduces
**automatic 4-tier routing** across both **model capabilities** and **workflow topologies**, driven
by a local System-1 engine.

### 4.1 Local System-1 Decision Provider (`local-s1`)

Extend `DecisionProviderId` in [decision-providers.ts](../../components/engine/src/decision-providers.ts)
from `"jev" | "openai"` to `"local-s1" | "jev" | "openai"`.

- **Runtime footprint:** Runs a quantized 4B–9B open-weight model (`Qwen3.5-9B` or `Gemma-4-E4B` via
  `llama.cpp` or Apple Silicon MLX, with optional middle-layer linear exit gates per
  [NestOne][nestone]) kept warm by the Engine daemon when local RAM/GPU headroom permits, with zero
  outbound network traffic and `$0.00` marginal token cost.
- **Single-pass calibration:** Evaluates bounded structured state (up to 8–16 KiB of Tier 0 facts,
  never raw repositories) to emit calibrated `noul`, `choice`, and `score` distributions in roughly
  `15–40 ms`, always including an explicit `"unknown"` abstention option and deterministic fallback
  when the local model is unloaded or confidence/margin falls below calibrated cutoffs.
- **Six bounded local System-1 jobs (where single-pass judgment earns its keep):**
  1. **Work-unit tier & topology routing (`DL08` v2):** Classifying an admitted plan batch or user
     turn into `zero-llm`, `local-cascade`, `single-frontier`, or `seam-critique` against operator
     policy and calibrated confidence margins (avoiding uncalibrated zero-shot model-ability
     guessing, which scored `51.3%` in [September JEV testing](2026-09-21-jev-agentic-development.md)).
  2. **Pre-read candidate & excerpt narrowing (`DL03`):** Ranking Tier 0 lexical/AST candidate files
     and declaration spans before assembling a Worker's context packet so frontier models stop
     spending most of their input budget on exploratory file reads ([flow.md](decision-first-harness/flow.md)).
  3. **Build, test, and runtime failure triage (`DL13`):** Classifying failing build/test slices
     into closed fault classes (`compile_error`, `stale_cache`, `daemon_oom`, `simulator_flake`,
     `toolchain_mismatch`, `arch_boundary_violation`, `test_assertion_failure`, `unknown`) before
     any generative LLM sees a verbose log ([builds-and-checks.md](decision-first-harness/builds-and-checks.md)).
  4. **Tool & procedure shortlist pruning (`DL04`):** Narrowing available MCP/service connectors and
     opted-in procedures to the minimal set relevant to the current batch, with an independent
     `noul` no-match check so irrelevant procedures stay out of context.
  5. **Untrusted output & action-risk screening:** Flagging prompt-injection patterns in retrieved
     external/web/log content ([Fast Models, Slow Evidence][fast-models-slow-evidence]) and
     triaging unfamiliar shell/tool requests for operator confirmation alongside hard deterministic
     blocklists.
  6. **Seam-drift detection:** Scoring whether an uncommitted diff touches public contracts,
     security/credential boundaries, or cross-module architecture rules that warrant escalating to
     an independent cross-provider review.

### 4.2 Four Execution Topologies & Prompt-Cache Discipline

When the Harness Plane dispatches work, it chooses both **who executes** and **the shape of the
workflow**, obeying two hard rules: **(a) never silently cross an operator's billing boundary**
(subscription vs. local vs. explicit API), and **(b) never switch models mid-turn inside an active
tool loop**, preserving 75–90% prompt-cache locality ([Decision routing][ms-decision-1],
[Hermes caching][hermes-cache]):

1. **Topology 0 — Deterministic Engine Execution (`Zero-LLM`):** Impacted check selection, plan
   checkbox/receipt updates ([implementation-plan.ts](../../components/engine/src/implementation-plan.ts)),
   stale-cache cleanups, worktree provisioning, and release-packet assembly run purely in Engine
   code.
2. **Topology 1 — `Local-First Cascade` (Engine-Owned Direct Tool Loop):** For bounded, verifiable
   subtasks—leaf implementation items with explicit file/assertion targets, unit-test additions,
   boilerplate/schema wiring, commit narratives, and documentation sync—the Engine invokes a local
   generative Worker (`Qwen` or `Gemma` 7B–32B via a native `InferenceTransport` driver) inside an
   isolated checkout with a narrow context packet, then runs fast Stage A deterministic checks:
   - **Pass:** Keep the candidate receipt; frontier token and subscription quota spend is **zero**.
   - **Failure or stall:** Preserve the candidate and native receipt. Recover an unavailable runner,
     retry an actionable defect within the task budget, or hand off to the next qualified route.
     The [repair decision specification](../specs/engine-repair-evidence.md) defines these choices.
3. **Topology 2 — `Single Pinned Frontier`:** For open-ended debugging, multi-file behavioral
   changes, and interactive exploration, dispatch to one qualified Subscription Worker (`Codex`,
   `Claude`, or `Gemini`) with an Engine-narrowed context packet and keep that model pinned across
   all tool continuations in the turn.
4. **Topology 3 — `Seam Critique` (Writer + Scoped Cross-Provider Readers):** Reserved for high-leverage
   seams—specification sign-off, prescribed-architecture changes, security/credential boundaries,
   and pre-release integration. One primary Frontier Writer produces the candidate while 1–2
   isolated, read-only cross-provider Workers inspect the sealed capture/diff packet and return
   structured findings—generalizing Ply's delegated project-chat review contract into an Engine-level
   primitive available to CLI and headless runs too.

## 5. End-to-End Lifecycle Automation: From Product Idea to Release

To make the Engine a complete software delivery system rather than a code-completion wrapper, model
the development lifecycle as **one provenance-linked DAG of governed artifacts and gates**:

| Stage | Artifact & Owner | How Harness + Governance Automate It | Default Routing |
| --- | --- | --- | --- |
| **1. Product Idea & Discovery** | `docs/prds/<slug>.md` + conversation `Goal` | Interactive dialogue captures problem framing, target user journeys, explicit non-goals, and measurable acceptance outcomes linked to a stable feature ID. | `Single Frontier` |
| **2. Specification & Prescribed Architecture** | `docs/specs/<slug>.md` + machine architecture declarations | Generates behavioral specifications **and** compiles prescribed architecture into deterministic Governance rules: allowed package/layer dependency edges, schema owners, public contract boundaries, and critical-file coverage thresholds (such as 90% critical-path gates). | `Seam Critique` (Writer + cross-family Reader) |
| **3. Executable Implementation Plan** | `docs/exec-plans/active/<date>-<slug>.md` | Compiles approved specs into a dependency DAG of coherent batches ([work batch admission](../specs/engine-work-batch-admission.md)), tagging each batch with owned paths, required specification criteria, worktree isolation policy, and initial routing tier. | `Single Frontier` + `Zero-LLM` schema validation |
| **4. Autonomous Plan Execution** | Isolated `ply/` or Engine-managed Git worktrees + task revisions | Admits ready DAG batches automatically (parallelizing read-only analysis and disjoint worktree writers while avoiding concurrent writers on overlapping paths), hands Workers narrow context packets, and handles 1%-quota or interruption handoffs seamlessly across providers because task state lives in the Engine ledger. | `Local-First Cascade` for leaf batches; `Single Frontier` for core logic |
| **5. Opportunistic Builds, Tests & Checks** | Content-addressed check & build receipts (`subject_digest`) | Runs only what the change can affect via a single workspace **Build Lock** and a staged **Canary Ladder** (below), triaging failures via `local-s1` before invoking any repair Worker. | `Zero-LLM` + `local-s1` triage + targeted escalation |
| **6. Continuous Release Management** | Release readiness packet + Staging/Prod runbook receipts | Continuously evaluates environment promotion gates (`branch -> merged -> staged -> validated -> promotion_candidate -> released -> verified`) over accumulated dev-loop receipts and scoped service connectors (GitHub, AWS, Vercel, Supabase, Notion). | `Zero-LLM` packet + `local-s1` env scoring + **Explicit Human Gate** |

### 5.1 Opportunistic Build, Test, and Check Architecture

Running full test suites or broad CI on every agent edit wastes runner minutes and floods frontier
context windows; skipping required checks risks regressions. Carrying forward the design in
[Applied To Builds And Checks](decision-first-harness/builds-and-checks.md) and our existing
impacted-pack planner solves both:

1. **Workspace Build Identity & Single Build Lock:** Every build/check target computes a
   deterministic `subject_digest` over its resolved source closure, lockfile, and toolchain identity.
   If an identical digest already passed, the Engine returns the recorded receipt immediately; if an
   identical build is in flight, concurrent callers await the active lock instead of spawning
   colliding compiler/Gradle/Node daemons.
2. **Four-Rung Opportunistic Verification Ladder (Inner Loop vs. Seam Boundary):**
   - **Rung A — Instant Structural & Prescribed-Architecture Gate (milliseconds, every edit batch):**
     Incremental typecheck/LSP diagnostics, focused lint ([focused linting](../specs/engine-linting-mvp.md)),
     and **prescribed-architecture boundary checks** (verifying touched imports, module visibility,
     and schema ownership rules declared in Stage 2).
   - **Rung B — Impacted Unit & Critical-File Gate (seconds, every batch checkpoint):** Runs only
     unit tests mapped to touched modules/callers plus enforced line-coverage floors on critical
     files, alongside **one `local-s1`-selected canary integration lane** most likely to break for
     the touched surface (for example, KMP `expect/actual` bridges or host-renderer IPC contracts).
   - **Rung C — Affected Integration & UI/Device Lanes (minutes, batch closeout / merge seam only):**
     Fans out remaining impacted multiplatform, simulator, or Playwright UI checks only after Rungs
     A and B are green, skipping unaffected packages and reusing valid candidate-bound proof (`D9`).
   - **Rung D — Release & Reconciliation Gate (never narrowed by a model):** Full release-candidate
     verification, secret/dependency scans, and environment smoke tests run deterministically at
     promotion boundaries. **Heuristic or System-1 test narrowing applies strictly to the inner
     development loop—never to a merge or release gate.**
3. **Pre-LLM Failure Triage & Flake Quarantine:** When any rung fails, `local-s1` classifies the
   compact error block first. Infrastructure/cache faults (`stale_cache`, `daemon_oom`, known
   `simulator_flake`) execute at most one deterministic cleanup/retry with zero LLM tokens; genuine
   code or architecture faults assemble a minimal packet containing only the failing assertion,
   violated spec/architecture rule, and touched span for a single targeted Worker repair.

### 5.2 Tying Governance Receipts into Continuous Release Management

Extending [Release Management As A Plugin](decision-first-harness/release-management.md), release
orchestration becomes an optional domain capability over the same Engine ledger rather than a
separate deployment product:

- **Live Promotion Readiness:** Because Rungs A–D, seam reviews, and behavior-change dispositions
  write candidate-bound receipts continuously, the Engine maintains a live readiness projection
  answering *"Can commit `X` promote to Staging or Production right now, and which exact proof,
  migration check, or approval is missing?"* without manual two-day runbook archeology.
- **Two Release Shapes on One State Machine:** Package/SDK repositories (such as
  `@organta/project-governance` or Rust/KMP libraries) and multi-service environment cutovers (such
  as web + worker staging-to-production promotions) declare their own states, deterministic gate
  predicates, transition scripts, and scoped broker connectors under one invariant: **a release
  plugin or model may raise a gate or assemble a runbook, never lower a gate or self-authorize
  production execution.**

## 6. Learning from repairs and company knowledge

The [learning architecture](../specs/engine-learning-graph.md) owns the detailed proposed design.
Capture the failed or partial attempt, the handoff and the independently verified successor.
Distinguish the observed repair from a proposed explanation and evidence that it helps another
worker. A trusted operator can activate scoped optional advice. Accepted mechanical checks
continue through the existing project rule owner. The target worker receives a short diagnostic
with a source reference. Test transfer on fresh cases and retain counterexamples and withdrawals.

From phase one a local graph connects the product requirement, spec, plan, task, attempts, candidate,
checks and lesson revisions. The company service is a later deployment. Eligible reviewed lessons
can flow to authorized colleagues as soon as publication succeeds. Research use, including training
a local model, requires a separately qualified corpus and evaluation.

## 7. Pragmatic Greenfield Rollout Sequence

In keeping with *"Diagnose first. Add the smallest change that earns its cost. Remove what no longer
helps"* ([CHARTER.md](../../CHARTER.md#design-principle)), build the greenfield architecture in five
measurable increments rather than an all-at-once rewrite:

| Phase | Scope | Exit Evidence |
| --- | --- | --- |
| **Phase 0 — Boundary & Vocabulary Alignment** | Freeze the **Surface / Engine / Harness Plane / Governance Plane / Worker** split and draft the `G2` Engine protocol uniting `@organta/project-governance` with Ply's generic host orchestration. | Approved `G2` architecture specification; module ownership map showing zero duplicated task/worktree/adapter state between Ply and the Engine. |
| **Phase 1 — Standalone Engine Daemon + Surfaces** | Include the local lifecycle and learning graph. Extract generic execution segments, native subscription drivers (`Codex`, `Claude`, `Gemini`), worktree leases, and scoped delegation into the standalone Engine; re-point Ply desktop, a thin Engine CLI, and a Mode-1 Codex bridge at `G2`. | An offline repair can be traced to its requirement and retrieved lesson revision after restart. Ply, CLI, and standalone Codex execute the same governed edit/check/commit/resume fixture against one Engine daemon; Python hook legacy retired on migrated repos. |
| **Phase 2 — Build Lock, Canary Ladder & `local-s1` Shadow -> Active** | Ship `subject_digest` Build Lock + Rungs A–C opportunistic execution + `"local-s1"` in `decision-providers.ts` (`llama.cpp` / MLX). Run `local-s1` in shadow mode against JEV and ground-truth outcomes before activating failure triage (`DL13`) and pre-read narrowing (`DL03`). | Duplicate workspace builds eliminated; calibration curves recorded per decision ID; measurable drop in frontier log/exploration input tokens with zero regression on held-out governance cases. |
| **Phase 3 — `InferenceTransport` Local Workers & `Local-First Cascade`** | Implement the Engine-owned direct tool loop for local `Qwen`/`Gemma` Workers; enable `DL08` v2 routing across `Zero-LLM`, `Local-Cascade`, `Single Frontier`, and `Seam Critique`. | Paired [benchmark run](2026-11-21-harness-benchmark-protocol.md) demonstrating >= 25–40% frontier quota/cost reduction on leaf batches within predeclared resolution bounds and zero critical governance integrity failures. |
| **Phase 4 — End-to-End Lifecycle DAG & Continuous Release Plugin** | Connect structured PRD -> Spec + Prescribed-Architecture Checker -> Exec-Plan DAG batch execution into the continuous release-readiness state machine for both package publishing and staged service promotion. | One complete Idea -> Spec -> Plan -> Opportunistic Execution -> Evidenced Staging Promotion completed end-to-end through Ply and CLI with auditable SHA-bound receipts. |

## Open Decisions for Iteration

1. **Repository topology for the Engine:** Keep the unified Engine source in `project-governance`
   (evolving `@organta/project-governance` into the headless Engine daemon + SDK consumed by
   `project-ide`), or create a clean greenfield workspace that imports governance check packs while
   retiring the 2.x Python tree cleanly?
2. **Primary local inference substrate on macOS:** Standardize `local-s1` and `InferenceTransport`
   local Workers on a pinned `llama.cpp` server binary (matching existing GGUF grammar/logit
   workflows across macOS and Linux CI), Apple Silicon MLX for maximum local prefill/decode
   bandwidth on Mac desktops, or an adapter supporting both behind one local driver?
3. **Prescribed-architecture declaration format:** Express Stage 2 architectural boundaries as
   declarative YAML/JSON module-graph rules inside existing governance packs (fast, zero-new-DSL),
   or pair structural rules with explicit ADR/spec contract links enforced on touched exports?
4. **First end-to-end pilot target:** Run Phase 1–3 self-hosted on Ply + `project-governance` first
   before piloting Stage 6 environment release management on a multi-service deployment repo?

[vscode-harness]: https://code.visualstudio.com/blogs/2026/11/18/copilot-harness
[copilot-sdk]: https://github.com/microsoft/copilot-sdk
[vscode-coding-harness]: https://code.visualstudio.com/blogs/2026/05/15/agent-harnesses-github-copilot-vscode
[fusion-docs]: https://docs.github.com/en/copilot/concepts/models/copilot-fusion
[hydrafusion]: https://github.blog/ai-and-ml/project-hydrafusion-frontier-quality-via-multi-model-orchestration/
[ms-decision-1]: https://techcommunity.microsoft.com/blog/azuredevcommunityblog/beyond-one-size-fits-all-decision-routing-for-github-copilot-in-cli--vs-code/4564778
[tb-board]: https://www.tbench.ai/
[copilot-auto]: https://docs.github.com/en/copilot/concepts/models/auto-model-selection
[copilot-nes]: https://code.visualstudio.com/blogs/2026/09/16/building-the-github-copilot-inline-suggestions-model-part-one
[copilot-memory]: https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-memory
[copilot-hooks]: https://docs.github.com/en/copilot/how-tos/copilot-sdk/hooks
[foundry-optimizer]: https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/agent-optimizer-overview
[copilot-coding-agent]: https://github.blog/ai-and-ml/github-copilot/whats-new-with-github-copilot-coding-agent/
[agent-merge]: https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/watch-and-fix-pull-requests
[hermes-arch]: https://hermes-agent.nousresearch.com/docs/developer-guide/architecture
[hermes-acp]: https://hermes-agent.nousresearch.com/docs/developer-guide/acp-internals
[hermes-providers]: https://hermes-agent.nousresearch.com/docs/integrations/providers
[hermes-delegation]: https://hermes-agent.nousresearch.com/docs/user-guide/features/delegation
[hermes-cache]: https://hermes-agent.nousresearch.com/docs/developer-guide/context-compression-and-caching
[hermes-memory]: https://hermes-agent.nousresearch.com/docs/user-guide/features/memory
[hermes-evol]: https://github.com/NousResearch/hermes-agent-self-evolution
[hermes-security]: https://hermes-agent.nousresearch.com/docs/user-guide/security
[past-bench]: https://arxiv.org/html/2608.04003v1
[skillsbench]: https://www.skillsbench.ai/blogs/skillsbench-1-1
[skillsbench-orig]: https://arxiv.org/abs/2602.12670v1
[nestone]: https://arxiv.org/html/2611.16321v1
[fast-models-slow-evidence]: https://arxiv.org/html/2610.02267v1
