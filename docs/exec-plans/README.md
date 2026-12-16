---
id: exec-plans.index
title: Execution Plans
type: guide
status: current
owner: project-governance
created: 2026-02-16
updated: 2026-12-16
summary: Active and completed execution plans for the current source repository.
---

# Execution Plans

[Release verification connector](deferred/2026-12-05-release-verification-connector.md) tracks source qualification and service deployment.

Active plans are short-lived work records. Completed plans retain concise source closeout context;
Git remains the implementation history and recovery mechanism.

Use the [implementation-plan template](../../src/project_governance_runtime/assets/skills/resources/implementation-plan-template.md)
and [validation strategy](../governance/validation-strategy.md) for meaningful batches, narrow check
cadence, seam checkboxes and local commits. The [early-feedback guide](../developer/guides/batch-verification.md)
shows existing project-owned checks; it does not require a check after every edit.

## Active

- [Public API Review implementation and legacy removal](active/2026-12-16-public-api-review.md)
  replaces native and shared approval ceremonies with spec-driven public API diffs, stage guardrails, and complete legacy removal.
- [Project-Agnostic Verification and Turnkey Onboarding](active/2026-12-16-project-agnostic-verification.md)
  removes compiled-in connector pins, adds cross-platform multi-project enrollment, and defines the turnkey cloud onboarding contract.
- [Typed external workflow handoff](active/2026-11-30-external-workflow-handoff.md)
- [Preserve generated license notices](active/2026-11-30-preserve-generated-license-notices.md)
- [Shared API signoff](active/2026-11-30-shared-api-signoff.md)
- [Spec-first API approval](active/2026-11-30-spec-first-api-approval.md)
- [Qualify the 4.9.0 candidate](active/2026-11-30-qualify-4-9-0-rc-1.md)
  binds an approved external operation to protected dispatch and exact provider readback.

- [Batched immutable secret scans](active/2026-11-10-batched-secret-scan.md)
  retains exhaustive coverage while removing per-blob Git process overhead.

- [Pre-push comparison diagnostics](active/2026-11-10-pre-push-base-diagnostic.md)
  explains missing comparison input and carries declared first-push targets through native Git.

- [Native check observation and push budget](active/2026-11-09-native-check-observation.md)
  preserves original check observation across publication races and supports a bounded native push budget.

- [Native API decision restoration](active/2026-11-08-api-signoff-restoration.md)
  restores verification of existing exact approvals and qualifies the shipped adapter.

- [Local build reservation lifecycle](active/2026-11-03-build-reservation-lifecycle.md)
  closes normal and interrupted local build reservations through one native cleanup owner.

- [Bundled dependency metadata](active/2026-11-02-bundled-dependency-metadata.md)
  qualifies the prepared npm bundle parser correction and its maintained stable patch.

- [Never-acquired cleanup](active/2026-11-02-never-acquired-cleanup.md)
  qualifies two failed-setup cases through existing explicit cleanup adapters and preserves original custody evidence.

- [Demand-driven context delivery](active/2026-10-30-demand-driven-context.md)
  owns explicit optional retrieval, bounded semantic spending, effectiveness telemetry and stable 4.5 qualification.

- [Minimum useful governance](active/2026-10-27-minimum-useful-governance.md)
  owns deliberate task-based local workflow binding, proportionate development guidance,
  independent review and stable 4.4 qualification. Adopter activation remains separate.

- [Committed pre-push capture repair](active/2026-10-10-committed-pre-push-capture.md)
  binds native checks to the actual pushed commit and preserves bounded preparation diagnostics.
  Qualification and deliberate local candidate adoption remain separate from publication.

- [Optional computer use and combined visual testing](active/2026-10-06-optional-computer-use-testing.md)
  plans model-free integration, local Holo setup and realistic combined Decisions scenarios as
  separate proof checkpoints. Design and review do not authorize implementation or live experiments.

- [Decision providers and image evaluation](active/2026-10-06-decision-providers-and-image-evaluation.md)
  owns approved 4.2 implementation for provider adapters, supplied-image evaluation and agent/test
  integration. B1 starts from published 4.1; live qualification and publication remain separate work.

- [4.1 context quality and ordinary-work evidence](active/2026-10-05-4-1-context-quality.md)
  owns deterministic task snapshots, selection quality, outcome links and exact caller recovery.
  Source implementation and qualified release proof remain separate batch claims.

- [Next major verification and semantic review](active/2026-10-04-major-verification-feedback.md)
  records the published 4.0.0 implementation, installed journeys, multilingual JEV advice,
  early checks and known-fault detection. Deliberate field adoption remains separate.

- [Release evaluation delivery](active/2026-10-04-release-evaluation.md) adds the major's reporting
  workstream: stable scorecards, full-chain context labels and outcome-linked comparisons using
  existing receipts. The major plan retains release ownership.

- [Focused linting MVP delivery](active/2026-10-05-linting-mvp.md) records qualified Ruff and ESLint
  starter backends, language-neutral extensions, safe setup, coverage diagnosis and narrow normal-gate
  enforcement in 4.0.0. Adoption remains deliberate; the major plan retains release ownership.

- [RC10.9 prompt entry and context references](active/2026-10-04-rc10-9-prompt-entry.md)
  repairs advisory native continuation, inherited session receipts and reference diagnostics.

- [RC10.8 Claude consultation reliability](active/2026-10-03-rc10-8-consult-reliability.md)
  repairs large retained context receipts at native launch and distinguishes context refusal from
  approval refusal. Candidate qualification precedes publication and deliberate adopter updates.

- [RC10 reliable context and procedure selection](active/2026-09-29-rc10-context-use.md) is the
  published prerelease: correct entry/worktree use, visible semantic coverage, exact packet/answer
  reuse, optional procedure sections, recent telemetry and a deliberately scoped development pilot.
  Implementation, qualification and publication are complete; field adoption remains deliberate.

- [RC9 context quality and parallel selection](active/2026-09-27-rc9-parallel-context.md) retains
  the published release's implementation/proof and remaining field-adoption work. It delivered
  bounded parallel dispatch and shared local pacing within a 30-second operation envelope.
  The published [RC9.1 deadline correction](active/2026-09-28-rc9-1-context-deadlines.md) removes
  the redundant per-request cutoff. RC10 owns the current context implementation and adoption work.

- [RC8 hook and context repair](active/2026-09-25-rc8-hook-sources.md) resolves Codex's main-checkout
  definitions, prevents incomplete cutovers, speeds repository preparation and checks context budgets.

- [RC7 prompt reliability](active/2026-09-25-rc7-prompt-reliability.md) separates preparation
  from JEV selection and refreshes context after explicit task changes without resetting spending.

- [RC6 maintained context](active/2026-09-23-rc6-linked-retrieval.md) owns automatic prompt entry,
  the local SQLite index, basic relationships, bounded JEV selection/expansion and real-task release
  qualification. Its expanded slices remain distinct from the earlier transient-index candidate.

- [Decision-layer delivery, release and pilot measurement](active/2026-09-21-major-adoption-and-measurement.md)
  is the finalized delivery order and progress checklist after explicit-preview closeout: implement useful JEV consumers,
  publish an RC, deliberately adopt it, compare real work with decisions off/enabled, and repeat for
  successive batches before the selected stable-major launch. The prerelease publication extension
  is proposed; existing release policy remains effective until changed.

- Supporting [decision-layer technical packages](../reference/2026-09-20-decision-layer-work-packages.md)
  preserve P0–P8 requirements and future qualification detail. They are a reference, not a second
  active plan, schedule or progress checklist. The S0–S10 plan above owns their delivery boundaries.

- [Unified development engine transition](active/2026-09-20-unified-development-engine.md) retains
  the E0–E5 requirements and explicit-preview implementation closeout. Its earlier pending entries
  are historical checkpoints. Use the adoption plan above for the next delivery sequence; preserve
  the [architecture decisions](../specs/unified-development-engine.md) and
  [migration category decisions](../reference/2026-09-20-engine-migration-inventory.md) as context.

- [Continuity agent handoff](active/2026-09-19-continuity-agent-handoff.md) records scope, evidence and the next authorized work boundary.

- [Decision-first development loop](active/2026-09-19-decision-first-development-loop.md) records
  the retained decision map and rationale. The [earlier adoption plan](../../components/harness/docs/exec-plans/active/2026-09-19-governance-codex-adoption.md)
  supplies requirements carried into the unified transition; existing contracts govern current behavior.

- [Return test completion to the initiating agent](active/2026-09-10-test-completion-return.md)

- [Optional provider agent skills](active/2026-09-06-provider-agent-skills.md) builds and releases
  Gemini, Claude, and Codex wrappers independently of later implementation-plan improvements.

## Completed

- [Device workflow continuity](completed/2026-12-07-device-workflow-continuity.md)

- [Delegated chat organization](completed/2026-12-07-delegated-chat-organization.md)

- [Temporary worktree ownership](completed/2026-12-07-worktree-ownership.md)

- [Verify from the developer account](completed/2026-12-06-user-local-verification-cli.md)

- [Multilingual source extraction](completed/2026-11-14-multilingual-source-extraction.md) adds six-language syntax, KMP clues and build-file discovery.

- [Cowork host plugin](completed/2026-11-10-cowork-host-plugin.md)
  delivered the qualified native development loop and distributable plugin in stable 4.6.0.

- [RC10.4 large-evidence and review reliability](completed/2026-10-02-rc10-4-evidence-capture.md)
  published the streamed identity and automatic artifact correction after local, independent and
  installed release proof; immutable readback matched the qualified archive.

- [RC10.3 documentation evidence repair](completed/2026-10-01-rc10-3-documentation-evidence.md)
  removes saved-snapshot and raw-report false positives while preserving live-guidance checks.
  The immutable prerelease passed independent qualification and exact archive/metadata readback.

- [RC10.2 new-project operational proof](completed/2026-10-01-rc10-2-new-project.md) repairs first-task
  selection, provider diagnostics and context presentation. The immutable prerelease passed its
  installed greenfield suite, separately labelled live inference proof and exact asset readback.

- [RC10.1 Python parser repair](completed/2026-09-30-rc10-1-python-parser.md) repairs valid scalar
  expression bodies and absent names while preserving policy. The immutable prerelease is published;
  its exact source, archive and metadata passed independent release readback.

- [Shared test execution](completed/2026-09-10-shared-test-execution.md) delivers deterministic
  batches, Codex and Claude CLI handoff, proactive skill routing, and bounded usage observations.
- [Efficient execution](completed/2026-09-10-efficient-execution.md) closes long-running command
  supervision gaps through existing policy and packaged skills.
- [Evidence-first efficiency](completed/2026-09-07-evidence-first-efficiency.md) adds on-demand repeat
  diagnosis and a project-wide principle of evidence-led simplicity.
- [Selective read-only support](completed/2026-09-06-selective-readers.md) adds bounded reader
  assignments to planning and a cooperating writer mode to the optional provider helper.
- [Automatic governance updates at top-level task startup](completed/2026-09-06-top-level-startup-updates.md)
  implements compatible updates with contextual worktree assessment and isolated local commits.

- [Lean Governance Operating Model](completed/2026-08-27-lean-governance-operating-model.md)
  removed the runtime control plane, bounded workspace and telemetry overhead, and aligned hooks
  with one affected local sign-off plus one narrow pull-request narrative check.
- [Commit and pull request change narratives](completed/2026-08-24-change-narrative-enforcement.md)
  installed and enforced compact product-level narratives and useful titles across commits and
  ready pull requests, followed by audited Claude Opus 5 reconciliation.
- [KMP Skill Library V0](completed/2026-08-24-kmp-skill-library-v0.md) delivered the governed
  seven-entry provider-neutral core, proactive matched-route selection, exact materialization,
  cross-provider evaluation, legacy-payload retirement, and clean-wheel proof. Publication,
  adopter changes, and the wearable overlay remain separately gated.
- [Reader-first authoring and on-demand developer documentation](completed/2026-08-21-on-demand-developer-documentation.md)
  delivered the minimal shared human and agent corpus, governed research handoff, exact routing,
  validation, telemetry, semantic pilots, Opus review reconciliation, and the `1.3.0` release.
- [Release candidate efficiency](completed/2026-08-20-release-candidate-efficiency.md) moved
  complete release proof before integration and kept repair loops on one stable publication
  candidate.
- [Temporary-waiver transitions](completed/2026-08-20-temporary-waiver-transitions.md) added one
  exact reviewed refresh path and one inert reviewed resolution exit for source-bound waivers.
- [Single affected sign-off](completed/2026-08-20-single-affected-signoff.md) made one branch-aware
  impacted pre-push pass the local completion boundary and made QA evidence-consuming by default.
- [Execution efficiency controls](completed/2026-08-20-execution-efficiency.md) closed the gap
  between narrow-proof policy, native-host delegation, and telemetry needed to spot repeated work.
- [Governance V1.1 evidence integrity](completed/2026-08-15-governance-v1.1-evidence-integrity.md)
  completed packet identity, finding lifecycle, exact waivers, bounded evidence indexing,
  telemetry, and clean-wheel proof.
- [Governance streamlining](completed/2026-08-14-governance-streamlining.md) completed its source
  implementation and proof. Any shadow adoption is target-owned work outside this checkout.

- [Ordinary task context and selection adoption](active/2026-09-22-task-context-entry.md) — post-RC4 integration repair under the major-adoption programme.

- [Reusable workflow approval and execution diagnostics](active/2026-10-26-workflow-approval-repair.md) owns the bounded 4.3.0 release.

- [Cooperative startup relinquishment](active/2026-11-02-cooperative-startup-relinquishment.md): explicit owning-chat handoff for shared native hosts.

- [Original removed physical tester cleanup](completed/2026-11-03-original-physical-cleanup.md): published4.5.5 with exact archive readback; adoption remains separate.

- [Original native local cleanup](completed/2026-11-03-native-local-cleanup.md): published4.5.6; explicit local-host selection reuses original native closure without a duplicate wrapper report.

- [Confirmed failed-spawn cleanup](active/2026-11-08-failed-spawn-cleanup.md): repairs local-build release when the original supervisor confirms a failed spawn with no child identity.

- [Workspace context guidance](active/2026-11-09-workspace-context-guidance.md) scopes attachment notices without changing admission.

- [Readable local API review](active/2026-11-09-api-review-page.md) — complete local review and exact decision binding.

- [Bounded diff header capture](active/2026-11-09-streamed-diff-context.md)
