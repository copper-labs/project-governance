---
id: plan.work-batch-admission
title: Work Batch Admission Implementation Plan
type: exec-plan
status: active
owner: project-governance
created: 2026-10-17
updated: 2026-10-17
summary: Delivers native host feasibility, shared pre-execution admission, coordinated proof and inherited guidance in complete implementation batches.
---

# Work batch admission implementation plan

## Outcome and authorization

The [specification](../../specs/engine-work-batch-admission.md) owns BA1–BA12. Agents implement complete
deliverables; the runtime prevents premature or duplicate verification and preserves justified
correction, required hooks and cleanup. Completion means qualified execution in the actual supported
hosts and measured developer outcomes, not a stronger template or passing unit tests alone.

The operator approved the reconciled design and complete B0–B4 implementation, followed by a new
stable minor release after the declared qualification and release gates pass. The requested
**Claude Fable 5.1 at high effort** design review, reconciliation and simplification are complete.
Ordinary implementation and required reviews need no repeated approval. A failed native-feasibility
gate still follows B0's explicit operator-review boundary. Publication does not authorize adopter
enrollment, setting changes or pin updates. No automatic patch lane applies to this enforcement change.

Use the current compiled engine/harness owners. Preserve dirty/staged work, native conversation
attachments, installed pins, source Python hooks and held resources. Verify ownership before each
write boundary; use an isolated checkout if the affected paths have another active writer. Keep
adopter examples, raw provider responses and runtime receipts outside this source checkout.

## Delivery structure

Use one writer through B0 → B1 → B2 → B3 → B4. Independent review occurs at the integrated executor
boundary and final qualified candidate, not after each helper. No extra implementation agents or
model-based admission are required. Fable review of this design is separate from future source QA.

Complete each batch's source, related bindings, test source and necessary documentation before its
checkpoint. A failing checkpoint permits a coherent correction cycle. Rerun only failed or newly
invalidated proof; record the cause and original job. Do not repeat full packaging after each edit.
Read-only investigation and a narrowly declared feasibility/reproducer checkpoint remain distinct
from ordinary implementation acceptance.

This draft records exact intended checks below without inventing installed validation pack IDs.
At B0, bind the accepted specification definition digest and convert these batches/items to the
existing `governance-plan` v1 format using real registered check mappings. Verification items must
name actual packs/stages; provider reviews retain their own originals and milestone prerequisites.
Do not begin B1 until that mapping and task binding pass the normal structured-plan inspector.
No implementation or verification box below is completed by the present document review.

## Existing source owners

| Change | Source owner and boundary |
| --- | --- |
| Profile admission setting | Existing profile schema, configuration loader and installation capability checks |
| Plan readiness and checkpoint resolution | `components/engine/src/implementation-plan.ts`, `plan-progress.ts`, `plan-proof.ts`, `specification-contract.ts` |
| Exact task/plan association | Harness plan reference, task revision and `components/harness/src/store/location.ts` |
| Common admission decision | Small engine helper beside current check/workflow/provider admission; no second orchestration layer |
| Check execution | `components/engine/src/cli.ts`, `check-execution.ts`, check-run/process ownership and `components/harness/src/ops/execution.ts` `submitCheck` |
| Workflow execution | `workflow-command.ts`, `workflow-store.ts`, `workflow-executor.ts`, `workflow-types.ts` |
| Review execution | Existing provider admission, prepared assignment, job and follow-up owners |
| Resource/conflict safety | `resources.ts`, workspace claims and existing process cleanup owners |
| Inherited context | `task-facts.ts`, prompt preparation and native host integration |
| Shared guidance | Packaged implementation-plan template, structured-delivery guide and validation strategy |
| Installed qualification | Existing package, greenfield, provider and native-host proof procedures |

Confirm exact symbols at implementation start. Listed source owners are integration points, not an
instruction to add a new module for every row. The shared-local-runtime project is a coordination
point for host enrollment; shared storage and patch selection are not dependencies here.

## B0 Prove the native boundary and freeze executable mappings

Criteria: BA1, BA2, BA9, BA10, BA11. Dependency: operator acceptance of reconciled design, now satisfied.

### Complete batch

- [ ] Inventory actual Codex/Claude versions, loaded settings, tool routes, interactive transports,
  hooks, protected runtime/state locations and current permission/disclosure authority.
- [ ] In a disposable synthetic repository, use a minimal deny/allow fixture to demonstrate native
  process admission before command execution. No real build, device or adopter change is needed.
- [ ] Exercise direct commands, shell/interpreter wrappers, continued interactive input, alternate
  callable tools, policy edits, missing hook, timeout and malformed hook output. Observe a sentinel
  process/output to distinguish an actual denial from a polite model refusal.
- [ ] Demonstrate that normal reading/editing, required hooks and cleanup remain usable. Record the
  exact permission tradeoff; do not silently remove necessary development capabilities.
- [ ] Freeze the supported host/operation matrix. A failed host remains unqualified; stop dependent
  enforcement rollout and return the concrete host/control limitation for operator decision.
- [ ] Map checks and harness `check run` to verification items. Map workflows to item readiness plus
  existing authorized catalog recipes, without pretending plan v1 expresses operation coverage.
  Map reviews to closeout prerequisites and original assignment/disposition evidence. Register
  focused source proof in the existing pack mechanism and bind this plan using v1 declarations.
- [ ] Freeze configuration-schema migration, admission reason codes, operation identity and B1–B4
  check commands. Prove hook-child session binding and removal/mismatch refusal. A ready batch with
  no hook-stage plan item must commit through ordinary hooks; manual hook-stage calls use the same
  readiness gate. A terminal commit without session binding in required mode must fail with nonzero
  hook exit and zero verification launches. Add no Git action class or origin exemption. Include legacy
  Python executables in
  obsolete-entry exclusion tests; their lock reader does not enforce the compiled schema refusal.
  Name the single host binding/install owner in coordination with the shared-runtime plan.

### Checkpoint and exit

One native feasibility matrix per supported host/profile, plus structural plan/specification checks.
Predeclare the fixture operations and retain exact host/settings identities and observed launch counts.
This is host feasibility proof, not final installed-runtime conformance or customer acceptance.
B1 starts only when at least the intended first host has a viable enforced profile and both hosts'
remaining support obligations are explicit. Final scope cannot claim both until both pass B4.

## B1 Complete bound readiness and check admission

Criteria: BA1–BA4, BA8, BA10, BA11. Dependency: B0.

### Complete batch

- [ ] Add the validated profile setting with legacy-off behavior and explicit enrollment. Implement
  the next configuration-schema lock value and capable-runtime-first migration so old entries refuse
  safely rather than ignoring the new profile field. Preserve plan v1 and task definition identity.
- [ ] Resolve exact native session/worktree/task/plan/batch/item identity. Infer a verification item
  only when unambiguous. Add the bounded item-reference argument to existing requests where needed.
- [ ] Derive readiness from all required implementation/dependency items. Keep declarations, original
  verification and acceptance separate. Detect requirement changes without invalidating notes alone.
- [ ] Add the common deterministic decision and bounded reason projection. Put check admission before
  dispatch, including detached invocation and harness `submitCheck`/`check run`; do not leave a
  lower-level public entry or retained external-executor request unguarded. Refuse `submitCheck`
  before execution/request persistence so refusal does not consume its submission slot.
- [ ] Preserve the check planner's mandatory selection. Missing binding, unsupported host, broadened
  request and conflicting identity refuse before process/provider launch.
- [ ] Resolve hook-stage checks from the inherited native session and exact task/plan/batch. Require
  readiness but no hook-stage plan item; retain original check evidence without completing a missing
  item. Manual hook-stage calls receive the same decision. Refusal must fail the hook with nonzero
  exit, including a terminal commit with no session in required mode. Preserve Git authorization,
  mandatory selection and unconditional owned cleanup. Add documentation/regressions for the whole boundary.

### Checkpoint and exit

Run the new focused admission tests together with existing plan/proof/task-reference tests, then
root typecheck and affected harness typecheck/tests. Planned exact direct source commands:

```sh
node --test --test-concurrency=2 components/engine/test/batch-admission.test.ts components/engine/test/plan-progress.test.ts components/engine/test/task-facts.test.ts
npm run typecheck
npm --prefix components/harness test
npm --prefix components/harness run typecheck
```

`batch-admission.test.ts` is a planned new regression file. Register its final command in B0's pack;
do not report it as an existing passing check. Add focused harness module tests when its behavior
changes, using the module's declared test entry at this coherent boundary.

Prove incomplete and stale plans launch **zero** commands; complete implementation permits its
first verification without needing that verification already green. Cover no binding, wrong sibling,
missing plan, changed requirement, ordinary progress update, ambiguous item, required selection and
manual attempts to impersonate a hook. Include terminal commit with no session in required mode:
zero verification launches and nonzero hook exit. Both positive and negative controls are required.

## B2 Complete coordinated workflow and review execution

Criteria: BA2–BA7, BA10. Dependency: B1.

### Complete batch

- [ ] Apply the common decision at `WorkflowStore.submit` and `authorizeProviderAssignment`, including
  exported host API calls, not just CLI wrappers. Bind the resolved recipe/assignment and existing
  task/action authority before paid preparation. Review transport success is not candidate acceptance;
  focused rechecks bind original findings and changed relevant inputs.
- [ ] Persist admission in existing run intent. Reuse workflow/provider convergence; add the missing
  check admission-key-to-run index with existing exclusive-create primitives before both inline
  `runChecks` and detached `dispatchChecks`. Preserve process ownership/recovery and avoid cross-store
  transactions or a separate lock service.
- [ ] Recheck binding, inputs, cancellation and resources immediately before launch and between later
  normal stages. Preserve cleanup when plan or task state changes.
- [ ] Add corrections grounded in original failures and relevant input changes. Bound unchanged
  retries by executor-observed retryable failure and confirmed termination/cleanup, never free text,
  missing credentials or unknown outcome/cleanup. Persist the original lineage's retry consumption.
  Record definite spawn-failure codes and confirmed non-launch through the executor before that
  failure can qualify; today's swallowed detached spawn error grants no retry. An adapter with no
  qualified failure evidence has an empty automatic retry set. Predeclared investigations and new
  exceptions use existing authority.
- [ ] Reuse qualifying originals through the existing proof reader. Distinguish live jobs, artifact
  reuse and acceptance evidence. Unknown dependency closure cannot produce a proof cache hit.
- [ ] Complete adversarial/recovery test source, command help and the verification/recovery guide
  before running the batch. Keep provider model, effort and disclosure contracts unchanged.

### Checkpoint and exit

Run the new execution-admission integration tests and affected existing workflow/provider suites as
one checkpoint. Planned command, with the new file created and registered in this batch:

```sh
node --test --test-concurrency=2 components/engine/test/batch-execution-admission.test.ts components/engine/test/workflow-executor.test.ts components/engine/test/workflow-store.test.ts components/engine/test/provider-admission.test.ts components/engine/test/plan-progress.test.ts
npm run typecheck
```

Use fake process/provider boundaries for routine regressions. Test races, two simultaneous submits,
reservation-before-launch interruption, observer loss, cancellation, missing originals, unresolved
cleanup, relevant edits during execution and changed plan before the first/later stage. Verify no
duplicate process and no false successful progress. Independently review the integrated executor
change here; reconcile material findings and recheck only their affected correction.

## B3 Complete inherited guidance and qualified host adapters

Criteria: BA2, BA3, BA8–BA11. Dependency: B2 and each host's B0 feasibility.

### Complete batch

- [ ] Extend the current task-facts projection with incomplete IDs, checkpoint eligibility, original
  evidence references and next permitted action. No model classification or full-log replay.
- [ ] Deliver current facts at entry/new prompt/continuation and to already authorized assignments.
  Preserve exact worktree ownership and existing replay semantics. A fork needs a deliberate binding.
- [ ] Extend the B0-selected host binding owner with admission and qualified native permissions.
  Reuse shared-runtime bindings if delivered; otherwise add only project-local admission integration.
  Protect policy/runtime/state, inherited session binding and obsolete executable routes. Hook entry
  uses the same readiness rule, not another exemption or adapter.
- [ ] Implement capability/readback reporting for executor-only, guarded and enforced coverage;
  required mode refuses unqualified or stale host profiles without silently downgrading.
- [ ] Update the shared implementation-plan template, structured-delivery guide, developer catalog
  and owning validation specification together. Include platform, bug-fix and document examples.
- [ ] Complete deliberate enrollment and safe rollback guidance. Preserve exact pins, authored host
  settings, Git hook ownership and live jobs. No MCP dependency or new installation architecture.

### Checkpoint and exit

Run focused task-facts/prompt/adaptor fixtures and typecheck once after the complete integration.
Use existing prompt test owners plus new tests for missing/stale binding, compaction/continuation,
child assignments, marker spoofing and protected settings. Then repeat only the B0 native denial
cases invalidated by the actual adapter implementation. Fixture-only success cannot close BA9.

The runtime must explain a refusal in a compact response with the unfinished IDs and permitted next
action. An unsupported host remains explicitly unqualified. Do not add a permissive fallback merely
to finish the milestone; report its exact unresolved host gate.

## B4 Qualify the installed package and developer outcome

Criteria: BA1–BA12. Dependency: B3; both host claims need their native proof.

### Complete batch

- [ ] Freeze one coherent candidate, source/spec/plan identities and final registered proof matrix.
  Build the compiled package, inspect its boundary and install the exact archive in clean fixtures.
- [ ] Exercise public installed entries through readiness, verification, failure, correction, proof
  reuse, interruption/resume, required hooks, cleanup and intentional denial cases.
- [ ] Run each claimed host's native conformance on that candidate. Record versions, loaded settings,
  protected paths and actual denial/launch evidence. No native conversation is moved or closed.
- [ ] Simulate a new developer: fresh clone, empty runtime/task state and cold build outputs. Use the
  developer's own authorization, including real trust/setup steps. Complete first work and resume.
  Repeat the enrollment flow as a second developer identity/environment; do not inherit maintainer caches.
- [ ] Qualify legacy-off behavior, unsupported-client refusal, deliberate upgrade and rollback. Verify
  sibling worktrees and active pinned jobs keep their identities and originals.
- [ ] Run predeclared matched comparisons on a complete platform integration and another task class.
  Hold model/effort, task/source, permissions and cache conditions fixed; include all failures/rework.
- [ ] Assess cost per independently accepted result, total elapsed time, model usage, command work,
  false blocks and setup friction. Count required terminal-session setup and intentionally deferred
  incomplete-batch commits as policy costs, distinct from erroneous blocks. Unknown denominators
  remain unknown. Synthetic proof is labelled.
- [ ] Complete independent candidate review, reconcile corrections, rerun only invalidated proof and
  record the exact qualified host/scope. Prepare release/adoption proposal under the normal contract.

### Checkpoint and exit

Use current package commands once at the frozen candidate boundary:

```sh
npm run build
node components/engine/scripts/pack-engine.mjs <existing-external-archive-directory>
node components/engine/scripts/verify-package.mjs <exact-archive.tgz> <explicit-qualified-lint-tool-root>
```

Angle-bracket values are required evidence paths resolved in the release work item, not literal CLI
arguments. The package proof's unavailable-tool option produces an unqualified result and cannot close
the release gate. Extend the existing installed proof procedure with admission journeys; do not run
the complete release matrix after every correction. Final exact archive identity must match the
qualified candidate. Stable publication and adopter enrollment are separate authorized actions.

## Required regression matrix

| Scenario | Decisive observation | Owning batch |
| --- | --- | --- |
| Incomplete batch then valid readiness | Zero launches before readiness; one declared verification afterward | B1 |
| Source ready but verification not yet run | First verification allowed; no circular green requirement | B1 |
| Plan narrowing or wrong worktree | Refusal before execution; preserved task association | B1 |
| Opposing staged and unstaged inputs | Original subject retained; unrelated bytes never inherit proof | B1/B2 |
| Duplicate request and observer restart | Same original job; no new process, lease or provider bill | B2 |
| Crash after reservation and before result | Existing recovery owner; uncertain outcome never causes duplicate launch | B2 |
| Shared dependency or external state changes | Correct affected proof invalidated; no path-only cache hit | B2 |
| Genuine failure and unchanged transient failure | Scoped correction allowed; unchanged retry bounded | B2 |
| Required hook and cleanup after invalidation | Ready batch commits without a hook-stage item; manual calls share readiness; missing/mismatched child binding refuses; cleanup remains available | B1/B2 |
| Terminal commit without a bound session | Required mode: nonzero hook exit and zero verification launches; off mode retains its existing hook contract | B0/B1/B4 |
| Shell wrapper, interactive input, alternate tool | Actual native denial for each claimed enforced route | B0/B3/B4 |
| Hook missing/fails/times out; worker tampers with policy | No uncontrolled execution in required mode | B0/B3/B4 |
| Resume, compacted context and authorized child | Current compact facts with exact binding; no new verification | B3 |
| Fresh clone, another developer and rollback | Documented setup reaches useful work without copied maintainer state | B4 |

## Design review and simplification record

Retain frozen specification/plan hashes, exact requested and observed reviewer identity, effort,
fallback settings and raw response outside the repository. Review both documents together with
Fable 5.1 at high effort. Reconcile against current source, not agreement alone. Material findings
receive a focused recheck. Keep the generic findings/dispositions in the source review record.

After reconciliation, make one final simplification pass. Remove duplicate state, speculative
configuration, per-edit bookkeeping, redundant QA and dependencies on unrelated rollout work.
Preserve native enforcement, recovery safety, proof identity and developer usability. Recheck any
material contract change caused by simplification; editorial cleanup does not require another full review.

<!-- governance:notes progress -->
Current: operator approval covers complete implementation and a qualified stable minor release.
The design review and reconciliation are complete; see the
[reconciliation](../../reviews/2026-10-17-work-batch-admission-reconciliation.md) and separate
[simplification pass](../../reviews/2026-10-17-work-batch-admission-simplification.md).
B0 remains open at its explicit host-control decision. Native app-server command denial and scoped
source-edit approval are demonstrated, and the restricted Claude profile has partial feasibility.
Those tests do not qualify the ordinary top-level Codex desktop/interactive host. The current installer
owns project observers only; the stricter derived native policy needs user-level configuration and
skips those project observers. A focused Fable 5.1 high-effort source/evidence recheck confirms this
integration gap, not a universal native-host limitation.
Proposed next step: approve one developer-level native host-enrollment owner coordinated with the
shared-runtime plan, then prove its controls in isolation before B1. Do not silently change R8's
project-local fallback, replace the host or downgrade required enforcement. Raw native originals and
the concrete operator proposal remain in the external implementation ledger.
An isolated stable-base source candidate now has the registered source-check pack, structured v1
mapping and exact task binding. Its focused B0 source checkpoint passed; B0 host feasibility and
closeout remain incomplete. The external implementation ledger identifies that active source
checkout and retains originals. This source-only proof does not authorize B1.
B1–B4 runtime implementation, installed qualification, publication and adopter enrollment have not
started. No host has full enforcement qualification; no minor release has been published.
<!-- /governance:notes progress -->
