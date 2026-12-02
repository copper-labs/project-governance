---
id: spec.engine-work-batch-admission
title: Work Batch Admission
type: spec
status: approved
owner: project-governance
created: 2026-10-17
updated: 2026-10-17
summary: Makes declared implementation readiness a deterministic prerequisite for governed verification and preserves bounded correction, native enforcement and honest proof reuse.
---

# Work batch admission

## Decision and scope

Make completion of a coherent implementation batch a condition for starting its verification.
The agent chooses implementation details. The existing runtime decides whether a requested check,
verification workflow or milestone review may start. Required Git hooks retain their authority.

The operator approved this design and its complete implementation, followed by a stable minor
release once the declared gates pass. The
[delivery plan](../exec-plans/active/2026-10-17-work-batch-admission.md) owns implementation order,
including the native feasibility gate before dependent work. Publication does not enroll adopters
or change their settings or pins. Existing installations retain their current authority.

## Problem and existing owners

The current template and [validation strategy](../governance/validation-strategy.md) already call for
outcome-sized batches, planned checkpoints and narrow correction runs. Stronger prose alone does
not prevent a host from invoking a compiler or review after each small edit.

Current `components/engine/src/cli.ts` accepts optional plan/batch arguments and validates selected
checks. `plan-progress.ts` validates prerequisites when recording completion, after execution.
An incomplete prerequisite can therefore refuse a progress update without preventing the work.
Unstructured plans remain exempt from machine checks. These are source observations, not a claim
that every repeated check is waste: actual failures and changed inputs require correction proof.

| Concern | Existing owner extended by this change |
| --- | --- |
| Outcomes, rationale, batch boundaries and exception authority | Specification and Markdown implementation plan |
| Typed criteria, dependencies and progress | `implementation-plan.ts`, `specification-contract.ts`, `plan-progress.ts` |
| Exact task, revision, worktree and plan association | Harness task/plan reference and existing work-context identity |
| Process launch, durable jobs, cancellation and cleanup | Existing check, workflow and provider dispatch owners |
| Exclusive shared resources and conflicting workspace claims | Existing resource registry |
| Main-model context at entry and continuation | Task facts and prompt/context delivery |
| Host tool coverage and protected settings | Native host, thin adapter and explicit host qualification |
| Accepted outcome and total cost | Existing acceptance authority and release-evaluation scorecard |

There is one admission function, used by existing executors. It is not another executor, task store,
workflow scheduler, build cache or acceptance service. No model call is needed for admission.

## R1 Choose a complete deliverable

A batch delivers one meaningful outcome with settled prerequisites. Combine work that shares a
contract, native artifact and verification setup. Split unrelated outcomes or a named uncertainty
that must be resolved before dependent implementation. Do not impose time, file, method or line quotas.

| Work | Suitable default boundary |
| --- | --- |
| Multiplatform API integration | One product surface for one framework/OS cell, including its required shared/native dependencies |
| Behavior correction | One diagnosed cause, its correction and regression cases |
| Contract refactor | One settled contract and all directly affected consumers |
| Uncertain integration | A bounded investigation with a question and exit decision, followed by the dependent implementation batch |
| Documentation or design | A complete intended reader outcome and its document/review checkpoint |

For a platform cell, cover its approved commands, types, events, lifecycle, errors, bindings,
examples, documentation and test source before verification. Shared dependencies need implementation
once; each cell still needs its distinct integration proof. Establish shared contracts before
dependent cells when otherwise the platform sequence would cause avoidable rework.

Use the plan's existing criterion mapping to show coverage. Where a project already has an API or
target catalog, reference that owner; do not copy it into governance. Stable criterion coverage and
review establish the intended boundary. Code cannot determine from file counts that a batch is useful.

## R2 Bind one plan and inherit it

Retain `governance-plan` version 1 for the initial implementation. It already supplies stable batch
IDs, implementation/verification/closeout items, prerequisites and specification references. Do not
create another plan document or a parallel checklist. Explanatory batch details remain Markdown.

Add a deliberate, schema-validated `batch_admission.mode` setting to the existing project profile:
`off` preserves legacy behavior; `required` requires the qualified path below. Its absence means
`off` for existing repositories. Reviewed enrollment can select `required` for new projects without
repeating instructions in every conversation. Do not enable it through a package update alone.

In required mode, a coding or design task binds an existing structured plan and active batch through
the current task create/revise operation. A small task can have one batch and one implementation
item. Existing explore-mode discovery and status do not need a fabricated implementation batch. This
is not permission to execute arbitrary scripts under an explore label. Missing binding
blocks governed verification, not useful source reading, editing or inspection of retained evidence.

Use the existing normalized plan-definition digest and exact specification references. Progress
updates and explicitly marked commentary do not silently revise requirements. A changed definition,
moved plan, changed criterion or foreign worktree requires normal task revision/reconciliation.
Do not infer a binding from a path, most recent task, transcript or caller-supplied task ID alone.

At native task entry and continuation, provide compact facts: active batch, incomplete prerequisites,
next action, permitted checkpoint and retained evidence references. Refresh on a new prompt using
existing task facts; do not rerun tests on resume or reload a whole execution log. Already authorized
children inherit the declared batch limits through their verified assignment. This grants no delegation.

## R3 Separate readiness from successful verification

Readiness is derived from the bound declaration and current progress; do not add a second mutable
batch-status machine. All implementation items in the active batch and declared prerequisite batches
must be complete before its default checkpoint. Implementations carry caller declarations and
source/test references in existing evidence. Resolve references and detect missing items, but label
them as declarations rather than independently proven behavior.

A successful check, independent review and accepted task are separate facts. Never require a green
verification slot in order to permit that same verification. A milestone review may require earlier
verification, through existing dependencies. Its result does not itself accept the task.

Bind supported execution to existing items:

- A declared verification check names an item and must satisfy its stage and pack selection. Infer an
  unambiguous item from the active batch and existing check arguments; otherwise request an explicit
  item ID. Configured Git-hook stages use the same readiness gate without an item mapping under R6.
- Harness `check run`, including its free-argv form and `submitCheck` library entry, is also a check
  operation. Resolve the same item/binding before submitting to an execution owner; missing mapping
  refuses in required mode. A retained external executor does not acquire an exemption.
- A verification workflow binds a verification item for readiness and an existing immutable recipe
  for execution. Its operations come from the existing project operation catalog and authorized
  task/action scope. Plan v1's stage/packs do not describe workflow operations. The item reference
  neither broadens the recipe nor lets workflow success mark that item's native-check proof complete.
  Existing recipe claims and workflow evidence retain their own qualification and acceptance.
- A milestone review binds an existing closeout item and prepared review assignment, with explicit
  dependencies on the needed verification items/batches. The existing provider contract retains
  model, effort, disclosure, approval and cleanup ownership. Standalone document reviews can use a
  document batch; they do not acquire unrelated compiler requirements.

Provider transport success does not mean a review accepted the candidate. Retain its findings and
disposition through the existing review owner. Material corrections can request a focused recheck
bound to the original review and changed relevant inputs, even when that provider job exited normally.

Extend existing command/request schemas only where an item reference is missing; use the same
optional `plan_item` semantic across adapters. It becomes required when inference is ambiguous.
Do not invent a verification pack to disguise a provider review as a native check. Existing v1
closeout remains a declaration; record review originals in their existing provider evidence owner.

Removing an item, narrowing the batch or changing its verification invalidates the bound definition.
Use the existing authorized task/plan revision. The agent cannot silently rename a helper as a
complete deliverable or weaken operator requirements to obtain permission. Ordinary source edits
within the settled scope do not require another operator approval.

## R4 Decide before dispatch

The common admission function takes verified worktree/task/revision/plan/batch identity, the resolved
operation and checkpoint, effective policy/host coverage, candidate inputs, and existing run references.
It returns one of `start`, `existing` or `refuse`, plus bounded reason codes. `existing` points to a
live operation or a qualifying original result; it does not create another proof or acceptance owner.
Read-only inspection returns the same explanation without reserving work or starting providers.

| Condition | Required result |
| --- | --- |
| Missing/stale binding, unsupported declaration, foreign worktree | Refuse with the owning repair action |
| Incomplete implementation/dependency | Refuse and list incomplete IDs; no process/provider launch |
| Undeclared or broadened operation/check selection | Refuse; retain required native check selection |
| Valid first checkpoint, authority and host coverage | Reserve and start through the existing executor |
| Matching live operation | Observe its original ID; never start a duplicate |
| Qualifying original success | Reuse only under R6; do not manufacture a fresh run |
| Failed/invalidated proof with a valid correction request | Permit the selected correction under R5 |
| Admission state unavailable or host no longer qualified | Refuse the controlled execution; inspection remains available |

Perform admission after resolving the actual operation and before any build, check, review/provider
dispatch or paid preparation. Persist the decision and binding in the existing run intent before
launch. Revalidate task/plan identity, candidate validity, cancellation and held resources at the
executor's existing immediate pre-launch boundary. Long workflows recheck before later normal stages.
Cleanup is always permitted under its original owner; an invalidated plan must not prevent cleanup.

Guard public library routes as well as CLI wrappers: harness `submitCheck`, `WorkflowStore.submit`
and `authorizeProviderAssignment` must not launch unbound work through the exported host API.
For `submitCheck`, decide before saving execution or exclusively creating the request file: refusal
must not consume the action's submission slot. Worker-only dispatch validates its persisted admission
instead of trusting a caller flag.

Use existing workflow/provider reservation and ownership to make identical submissions converge.
Both inline `runChecks` and detached `dispatchChecks` currently generate fresh random IDs: add one
local admission-key-to-run index beside their existing run records using the current exclusive-create
pattern, and reserve before either execution path.
Bind reservation recovery to the same check owner. Do not add a separate lock service or require a
transaction spanning task, provider and check databases. A reservation interrupted before launch follows that executor's
existing recovery contract. Uncertain process or cleanup state is not permission to launch again.

An admission key includes worktree/task revision, normalized plan/checkpoint definition, resolved
operation identity, candidate/input identity and relevant runtime/host policy. It is not just command
text, HEAD or a caller-chosen string. Different worktrees do not deduplicate each other's mutable jobs.
Resource claims still prevent conflicting work that has a different key but shares an output.

Candidate capture and build-tool isolation retain their existing owners. If a command reads a live
checkout, concurrent relevant edits invalidate its proof unless the executor establishes the actual
inputs. An initial hash does not prove a long-running command read only those bytes.

## R5 Corrections and early investigations

Default verification starts after implementation readiness. After a failed checkpoint, record the
original run/failed claim, diagnosed cause, changed relevant inputs and selected correction target
in existing task/run evidence. Group related repairs before reproof. A fix that invalidates an
implementation declaration must restore readiness before the correction runs.

The runtime verifies original failure identity, resolved scope and input changes. It does not
pretend to prove a free-text diagnosis. The project/build owner selects affected dependents; a model
cannot suppress required checks or declare a failing result acceptable. Run all independent checks
the existing executor permits; do not replace its failure/cleanup semantics to collect more errors.

An unchanged retry requires an executor-observed, specifically retryable failure with confirmed
termination/non-launch and cleanup. Initially qualify definite temporary pre-launch failure, such
as an observed operating-system resource-unavailable error, and provider overload only when its
owning adapter proves the request was not accepted. Caller prose, a generic nonzero exit, missing
credentials, `outcome-unknown` and `cleanup-unknown` do not grant an automatic retry. Credential repair
is a changed external prerequisite, not an unchanged retry. Preserve unknown outcomes for recovery.

Permit at most one automatic unchanged retry in the original failure's lineage; record consumption
durably before launch so restart or a new retry result cannot reset it. A further unchanged attempt
needs existing exception authority and still cannot override unresolved outcome or cleanup. This
limit does not cap corrections with relevant changed inputs. Routine reassurance is not a rerun reason.

An early reproducer or blocking uncertainty is a predeclared investigation batch/checkpoint with a
named question, permitted operation and exit decision. Unexpected material risk uses the existing
authorized plan revision/exception path before an early diagnostic. A recorded reason alone does
not grant authority. Project/operator rules may forbid early diagnostics; generic guidance must not
weaken them. Required native Git hooks and automatic editor feedback keep their current contracts.
An agent-invoked compiler is not editor feedback.

## R6 Preserve useful proof without building another cache

Distinguish live-job identity, build artifact reuse and acceptance evidence. Each has a different owner.
Reuse native build-system caching; do not infer complete dependencies from changed paths or create
a governance artifact cache. Preserve exact original run IDs and declared cold/warm conditions.

The existing evidence qualifier decides whether an original result establishes the same claim on
the relevant inputs: source/consumer closure, dependencies, configuration, toolchain, target,
environment/external state, permissions, runtime/check definition, freshness and cleanup as applicable.
Unknown closure or missing originals prevents proof reuse. It does not mean all unrelated suites
must run or that the historical result was false. A fresh run remains limited to the claim it proves.

Changed prose or test registration invalidates a native artifact only if it is actually an input.
Changed shared contracts invalidate their affected consumers even when those consumers were not edited.
Different platform cells retain their distinct integration obligations. Build time, summed command
time and whole-task elapsed time remain separate.

Required hook, merge and release freshness rules override optional reuse. Git supplies no authenticated
hook-origin signal. Neither `trigger=hook`, a hook command name nor selecting `pre-commit` exempts a
manual request from admission. Do not add a hook token protocol or infer origin from process names.

Git permissions and commit/push authorization stay with their existing host and governance owners.
Do not add a Git operation to the harness or authorize a mutation by labelling it a `check` action.
The Git command needs no new batch action: its hook check applies the common readiness gate before
launching selected verification.

Within a required-mode governed session, resolve each configured hook-stage check through the native
session's exact task/worktree and its existing plan/batch reference. Extend the current session-binding
resolver, which reads `HARNESS_SESSION` or `CODEX_THREAD_ID`; the host adapter must preserve and verify
that context across child processes. An environment string alone is not authority. Missing or mismatched
binding refuses controlled execution; do not infer a human caller from a missing session variable.

Hook-stage admission requires implementation readiness or an already authorized early checkpoint.
It does not require a plan verification item at that stage and does not complete one. This permits
a ready batch with only a `batch`-stage item to commit through normal hooks. Manual hook-stage checks
receive exactly the same decision, including calls through the public `hook` subcommand. There is no
origin exemption and no need for a special direct-hook denial rule. Preserve mandatory hook selection.
A refusal exits nonzero before selected verification launches; it must never become a successful hook
or a successful skipped check.

B0 proves child binding, removal/mismatch refusal and this no-hook-item case on the actual native
profile. In a required-mode repository, a hook-stage check with no verified session binding refuses
regardless of caller. Terminal commits there need a bound session or the project stays in `off` mode.
Human terminals in unenrolled or off-mode repositories retain their existing hook contract and are
outside the enforcement claim. If a host cannot preserve the required boundary, required mode remains
unqualified. Cleanup always remains available under its original owner.

When required selection is broader than a checkpoint, surface the conflict and preserve authoritative
selection; never narrow a mandatory check to fit a batching preference.

## R7 Qualify actual host enforcement

Three reported states describe observed coverage, not selectable bypass modes:

| Coverage | Meaning |
| --- | --- |
| Executor-only | Admission protects routed operations; other host routes remain outside coverage |
| Guarded | Hooks intercept demonstrated ordinary routes, but bypass/failure paths remain |
| Enforced | The specific host/version/tool profile prevents uncontrolled execution and policy tampering for the declared operation class |

Required mode needs enforced coverage for its declared checks/workflows/reviews. It must not silently
fall back to executor-only or guarded operation. Changing the selected host/version/profile makes
its qualification stale until compatibility is established. A cooperative fixture is insufficient.

Use native host permissions, protected settings and existing process restrictions. Keep source
read/edit available while routing controlled execution through the trusted runtime. Prevent alternate
shell/interpreter commands, continued interactive shell input, indirect tool routes and editable
runtime/policy files from bypassing that route. Match actual resolved operation identities rather
than maintaining a blacklist of `gradle`, `npm` and similar command names. Do not implement a shell
parser, custom sandbox, general proxy or MCP service for this feature.

Hooks deliver context and quick denials; they are not the sole enforcement owner. Codex documents
that continued `write_stdin` input is not a new PreToolUse event and some tool paths opt out. Claude
documents fail-block hook handling on supported versions, but host settings and alternate routes
still need native proof. Qualify actual installed versions and settings rather than copying a
documentation claim into a release receipt.

The first implementation batch is a feasibility gate. If a host cannot provide this boundary without
removing capabilities necessary for ordinary development, retain a specific design decision for
operator review. Do not market a guarded fallback as enforcement or silently replace the user's host.
Protection of admission state and allowed executables is part of this boundary; a hash alone does
not authenticate an operator or prevent a worker from modifying its own policy.

## R8 Enrollment and compatibility

Implement in the canonical compiled engine/harness and shipped shared guidance. Thin Codex/Claude
adapters call the same function and worktree entry. If shared-local-runtime R4 has landed, reuse its
bindings. Otherwise this plan adds only admission integration to project-local native settings and
hook entries through the existing installation owner. B0 names that concrete owner once; the shared
runtime plan subsequently reuses it instead of building another adapter. Package distribution and
general enrollment remain with their current/shared-runtime owner. Internal MCP remains deferred.

Do not make shared package storage or floating patch selection prerequisites. The
[shared local runtime proposal](engine-shared-local-runtime.md) owns those separate changes. This
feature must work through an exact pinned installation and deliberate project enrollment first.

Required mode refuses an unstructured plan with an actionable conversion path; conversion preserves
authored scope and is never automatic. Preserve normal behavior for older plans in off mode. Old
profile loaders ignore unknown keys, so a new setting alone cannot enforce compatibility.

Use the exact lock's existing `configuration_schema` field: the capable runtime supports the current
schema and a next schema for required admission; older compiled launchers already reject unsupported
values. Allocate that next value with the existing schema owner in B0. Do not add another version
selector. Enroll the capable runtime under the old configuration contract first. Then use backed
maintenance to apply the profile plus new configuration-schema lock as one coherent candidate,
rebind the generation's lock identity, and run normal hook/readback proof through that capable owner.
Do not change the profile alone or write the new lock through an old entry and hope it can recover.

Qualified host controls also exclude direct calls to obsolete executables; an unrestricted old
program cannot be retroactively made aware of this setting. Test older launcher refusal and recovery
through the supported installation entry, including a teammate pulling the changed declarations.
Interrupted migration retains its backed maintenance state and previous complete generation.

Rollback requires deliberate restoration of the prior supported profile/runtime at a safe boundary;
retain running jobs, original evidence, approvals and cleanup ownership. Do not switch active work
mid-command. This policy/host integration change is not eligible for automatic patch publication.
No part of publication authorizes changing adopter pins or managed host settings.

Enrollment accepts a concrete workflow cost: ordinary commits inside an incomplete batch are blocked,
except at an already authorized early checkpoint. Required mode does not silently exempt terminal
users. Include session setup and deferred commits in the developer-friction trial before adoption.

## R9 Measure accepted work and developer friction

Extend existing observations, not a monitoring service. Record admission outcome/reason, original or
new job ID, policy/host coverage, preparation/admission overhead, relevant input identity and the
eventual native result. Retain compact facts in context and originals outside source repositories.

Use release-evaluation-1 with matched task/source, model/effort, permission, toolchain, profile and
cache conditions. Include failed tasks and repair spending, actual host/model consumption, additional
reads and false blocks. Missing usage or acceptance remains unknown. No savings claim follows from
fewer calls, smaller packets, successful decisions or summed parallel timings alone.

Compare complete platform integrations and a different task class. Acceptance and defect outcomes
must not worsen to buy lower cost. Predeclare the comparison and acceptable false-block/latency bounds
before collecting results; do not tune them to produce a positive report. A clean developer trial
starts with no runtime, task store or warm build outputs and a fresh clone. Count trust/login/setup
steps and demonstrate first work, interruption/resume, a correction and a second developer's setup.
Synthetic trials qualify behavior; they are not ordinary accepted development.

## Acceptance criteria

```governance-spec
{
  "version": 1,
  "criteria": [
    {"id":"BA1","claim":"The agreed batch covers one meaningful deliverable and cannot be silently narrowed to unlock verification.","verification":"semantic"},
    {"id":"BA2","claim":"Required-mode verification resolves the exact task revision, worktree, plan definition, batch and checkpoint; missing or stale identity refuses before execution.","verification":"mechanical"},
    {"id":"BA3","claim":"Incomplete implementation prerequisites prevent process/provider launch while readiness remains distinct from verification and acceptance.","verification":"mechanical"},
    {"id":"BA4","claim":"Check, workflow and milestone-review entry paths use the same admission decision and preserve their existing required selection, permissions and cleanup owners.","verification":"mechanical"},
    {"id":"BA5","claim":"Duplicate and interrupted submissions converge on the original durable operation without duplicate processes or abandoned ownership.","verification":"mechanical"},
    {"id":"BA6","claim":"Corrections and bounded transient retries bind original failures and applicable inputs; early diagnostics require declared or existing authorized exception scope.","verification":"mechanical"},
    {"id":"BA7","claim":"Proof reuse requires qualifying originals and relevant input/claim compatibility; unknown closure never becomes a cache hit or task acceptance.","verification":"mechanical"},
    {"id":"BA8","claim":"Entry, continuation and already authorized assignments receive compact current batch facts without running verification or inventing task bindings.","verification":"mechanical"},
    {"id":"BA9","claim":"Each host claimed as enforced demonstrates native refusal of premature and alternate-route execution, policy tampering and fail-open behavior.","verification":"mechanical"},
    {"id":"BA10","claim":"Session-bound hook-stage checks require batch readiness without needing a stage-specific plan item; manual hook-stage arguments cannot bypass the gate, required selection or cleanup ownership.","verification":"mechanical"},
    {"id":"BA11","claim":"Deliberate enrollment, unsupported-client refusal, fresh-clone setup and rollback preserve existing pins, jobs, approvals and worktree ownership.","verification":"mechanical"},
    {"id":"BA12","claim":"Matched accepted-outcome comparisons account for total work, missing data and false blocks without claiming improvement from command counts alone.","verification":"semantic"}
  ]
}
```

## Qualification and source references

The delivery plan maps each criterion to a focused checkpoint and exact native proof. Denial tests
must observe zero underlying command/provider launches. Test opposing staged/unstaged inputs,
changed plans during dispatch, same task on sibling worktrees, missing originals, unknown cleanup,
hook failure and forbidden tool routes. Model-reported obedience is not an enforcement test.

Sources reviewed 2026-10-17; rolling documentation below does not expose a reliable publication date.
These sources motivate the design, not measured benefit for this runtime:

- [Stripe Minions part 2](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2),
  2026-02-19: deterministic workflow stages around agent implementation; reported production practice.
- [OpenHands action dispatch](https://github.com/OpenHands/software-agent-sdk/blob/9e76fe72b43f7be65b48a243486c2e30b5104a22/openhands-sdk/openhands/sdk/agent/agent.py#L283),
  file commit 2026-10-09: blocked actions are removed before executor invocation; source-level pattern.
- [Anthropic harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps),
  2026-03-24: remove intermediate machinery when experiments show it unnecessary; reported experiment.
- [Are Harnesses Worth the Cost](https://www.martinfowler.com/articles/are-harnesses-worth-the-cost.html),
  2026-10-13: a narrow application experiment illustrates overhead without stronger-model acceptance
  gains; it does not predict this runtime's savings or justify removing required verification.
- [Codex hooks](https://learn.chatgpt.com/docs/hooks) and
  [Claude hooks](https://code.claude.com/docs/en/hooks): native event and failure semantics. Current
  documentation requires actual host qualification, especially interactive input and hook failures.
- [Gradle build cache](https://docs.gradle.org/current/userguide/build_cache.html): declared inputs
  and outputs own artifact reuse; path selection alone is not complete input identity.

<!-- governance:notes commentary -->
Fable 5.1 high-effort review and focused rechecks are reconciled in the
[review record](../reviews/2026-10-17-work-batch-admission-reconciliation.md).
The separate [final simplification pass](../reviews/2026-10-17-work-batch-admission-simplification.md)
preserves the reviewed contract. Operator approval now covers complete implementation and a
qualified stable minor release. B0 native feasibility is in progress; the plan records the open
host-integration decision. Runtime implementation and installed qualification have not started.
<!-- /governance:notes commentary -->
