---
id: plan.shared-local-runtime
title: Shared Local Runtime Delivery Plan
type: exec-plan
status: active
owner: project-governance
created: 2026-10-15
updated: 2026-10-15
summary: Orders shared exact installations, developer enrollment, native host conformance, stable patch selection and cold-clone qualification.
---

# Shared local runtime delivery plan

## Outcome and authorization

The [specification](../../specs/engine-shared-local-runtime.md) owns R1–R8. Deliver one user-local
runtime store and bootstrap, repository-owned selection/policy, thin Codex and Claude bindings, safe
stable patch adoption, and a real first-clone release gate. Keep project state and task ownership
with their existing owners. MCP is deferred and has no implementation dependency here.

The operator authorized this specification/plan, Claude Opus 5.5 high-effort review, reconciliation
and a final simplification pass. Implementation, installs, migration and publication have not started
under this plan. Delivery is local documentation only; no commits or adopter changes are implied.

This proposal follows the packaged plan template's batch/verification separation. It does not invent
machine verification pack IDs before the owning checks exist. B0 freezes actual check mappings and
adopts the versioned plan/specification declarations before implementation progress is recorded with
the normal typed updater. All implementation, verification and closeout boxes below are uncompleted.

## Source ownership and constraints

| Work | Existing source to extend |
| --- | --- |
| Shared immutable files | `components/engine/src/runtime-staging.ts`, artifact/dependency/payload validation owners |
| Selection and worktree coordination | `runtime-lock.ts`, `runtime-invocation.ts`, `runtime-generations.ts`, launcher/activation/backup owners |
| Entry/bootstrap and host binding | `components/engine/scripts/bootstrap-runtime.mjs`, packaged `assets/install.md`, Git hook and host-instruction owners |
| Patch discovery and admission | `startup-policy.ts`, `startup-discovery.ts`, `startup-compatibility.ts`, metadata cache and startup task owners |
| Durable generation obligations | Existing `RuntimeGenerations.reserveStartupTask`/retirement and `StartupTasks` bindings; worktree registry remains activation authority |
| Resolution evidence and resume | `components/harness/src/store/location.ts` and existing task/session/evidence owners, under scoped module instructions |
| Installed and cold proof | Existing `verify-package.mjs`, `verify-greenfield.mjs`, bootstrap download tests and native host qualification procedures |

Inspect exact owner names and current behavior at implementation start; this plan is not permission to
overwrite concurrent startup work. Preserve current schema-2 pins, source Git hooks and retained runtime
owners until deliberate migration. Store source work here; keep adopter identities and raw runtime,
review and release receipts outside the checkout. Do not add a second checked-in runtime implementation.

## Batch cadence

B0 → B1 → B2 establish the shared foundation. B3 (Claude) and B4 (patch selection) each depend on B2,
not on one another. Use one writer, normally in that order; continue B4 if B3 awaits live proof.
B5 consumes B4 proof and B3's recorded support disposition. Parallel agent work is not required.
Combine each batch's related source, host bindings and regression cases before its checkpoint. Run
earlier only for a named blocking uncertainty or focused reproducer. Preserve valid proof and rerun
only affected failed/invalidated owners. Follow the [validation strategy](../../governance/validation-strategy.md).

At each seam, record current/next action, exact candidate identity, original evidence and unresolved
coverage. A completed implementation is not verified behavior. Perform broad security/schema/package
proof at the affected boundary and final stable-candidate proof once at B5. Required normal hooks
remain effective. No public release, live provider call, device run or adopter migration is a test
prerequisite unless separately authorized for that proof.

### B0 — Freeze bootstrap, selection and proof interfaces

Requirements: R1–R8. Depends on operator acceptance of this reconciled design.

Implementation scope:

- Map existing package, generation, installer, task/session, source-hook and host ownership. Identify
  the smallest changes needed to share bytes without sharing mutable project state.
- Choose one supported user-space prerequisite/bootstrap route. Prove it works with no compatible
  Node, no governance checkout and a normal developer identity. Use existing distribution/auth tools;
  do not build a general toolchain manager. Freeze exact commands, prerequisites and update route.
- Freeze installation key and atomic publication layout, worktree entry/enrollment identity and protocol version.
  Separate shared payload integrity from worktree selector/resolution binding in staging, inspection,
  invocation, doctor, recovery and forward-repair callers. Enumerate all actual `lockDigest`/lock
  readers from source, including provider parent/child and startup/finalization paths; this table is
  not an exhaustive caller list. Preserve expected package layout, non-null
  execution archive identity and no-hardlink protection; add no global enrollment database.
  Define the discriminated next selector schema, exact seed and retained resolution fields. Specify
  old-client rejection, existing profile reconciliation and branch/worktree conflict behavior.
- Reuse durable worktree registry readers for task/session obligations, their terminal release,
  explicit abandoned-owner reconciliation and resume behavior. Keep harness resolution data as
  evidence only. Do not add a second cross-database activation guard or age-based retirement.
- Freeze current Codex event/trust readback and the missing Claude parent/child conformance work.
  Use existing native project bindings first. Require measured onboarding benefit before adding a
  plugin package; packaging is neither a prerequisite nor proof of Claude participation.
- Qualify the ordinary developer's access to an exact candidate through the existing distribution,
  distinguishing prepublication artifact execution from final published URL/permission readback.
  Maintainer-only draft access is insufficient. Stop for operator review if no authorized route
  exists; do not invent a distribution service or silently relax the cold-clone gate.
- Freeze Node retention through upgrades and safe re-enrollment; compatible Node patch versions do
  not duplicate pure-JavaScript payloads. Default to managed retained executables. Explicit external
  Node selection reports its removal risk and repair route rather than claiming retention control.
- Map the focused commands below to actual configured check owners, then bind this plan to the final
  specification criteria using the existing templates/inspector. No new plan updater or receipt store.

Checkpoint: a minimal disposable bootstrap/package experiment for the named prerequisite uncertainty,
plus deterministic selector/protocol fixtures and documentation validation. No broad runtime build or
provider call merely to fill an unknown. Retain experiment inputs/results and discard only owned
scratch data when safe. Stop dependent work if a fresh developer requires maintainer credentials,
administrator access or a new distribution service; bring the concrete tradeoff back for review.

- [ ] Implement B0 interface declarations, proof mappings and the isolated bootstrap experiment.
- [ ] Verify bootstrap feasibility and selector/ownership fixtures; reconcile material design changes.
- [ ] Close B0 with concrete commands, qualified platform targets and no unresolved dependent contract.

### B1 — Reuse an installation under unchanged exact pins

Requirements: R1, R2, R6. Depends on B0.

Implementation scope:

- Extend staging with a user-local content/recipe identity, per-key lock, temporary installation,
  verification and atomic publication. Preserve existing download/dependency/integrity boundaries.
- Make worktree generation records reference the shared immutable installation while retaining local
  current/readers/maintenance/write state. Keep exact schema-2 lock validation at every invocation.
- Retain the existing worktree launcher as enrollment/dispatch owner, referencing the shared payload.
  The machine bootstrap handles setup/repair only; it keeps no worktree-to-registry map.
  Retain the selected generation through child close and preserve managed process supervision.
- Generalize durable registry obligations for task/session/child entry and terminal disposition before
  host-specific additions. Use the existing transactional drained-reader guard; acquire before
  dependent work and retire after durable completion, with idempotent abandoned-owner reconciliation.
  Guard managed resume by the admitted worktree locator: refuse sibling-worktree execution of the
  same task; an explicit fork gets fresh admission and its own reader. Amend the owning continuation
  contract for this managed-mode boundary before cutover, preserving read-only history access.
- Add synthetic failure cases before correcting each changed boundary: partial/corrupt payload,
  collision, unsafe permissions/symlinks, two installers, interrupted writer, moved workspace,
  conflicting registry claims for one locator, valid differing sibling pins, project isolation,
  retained recovery references, engine-managed sibling resume refusal before bind/dispatch,
  successful explicit fork admission, same-locator moved-path repair, and non-null archive identity.

Checkpoint: focused staging, artifact, payload protection, launcher, invocation, generation and lock
tests together; module tests/typecheck if the harness boundary changes. This is a shared security
boundary: add the directly affected installed-archive proof once after source tests pass. Use the
existing archive verifier and record which constituent claims passed; do not repeat greenfield proof
as a separate equivalent run. Automatic garbage collection is excluded.

- [ ] Implement shared exact installation, machine dispatch and failure fixtures.
- [ ] Verify one payload is reused across independent projects with unchanged exact selection/state.
- [ ] Close B1 with review of isolation/activation and original installed evidence, preserving limits.

### B2 — Make developer setup and current Codex integration usable

Requirements: R3, R4, R8; R1/R2 remain exact. Depends on B1.

Implementation scope:

- Ship the B0 machine bootstrap and same-route entry update. Add clear diagnosis for unsupported
  Node/platform, missing release access, expired login and unsupported selector/adapter versions.
- Extend the existing enrollment/init/repair flow to install accepted Git bindings and preserve
  authored instructions, hook managers and dirty/staged files. Read back active owners and identities.
- Extend current Codex project-local bindings and native trust readback, with explicit enrollment,
  verified host/worktree/session identity and bound runtime guidance. No mandatory plugin distribution.
- Exercise idempotent enrollment, unenrolled-repository no-op, exactly-once event delivery, duplicate
  handler refusal, worktree-local Git configuration and unknown-hook-manager reconciliation. Runtime
  failures must remain visible. A moved path requires backed re-enrollment preserving the locator.
- Update shipped user guidance around one-time setup, clone/enroll, doctor and supported host reload.
  Preserve current direct integrations until a deliberate backed switch; do not add fallback copies.

Checkpoint: bootstrap-download, Git hook installation and host-instruction/entry tests plus focused
installation proof. Synthetic host events establish adapter behavior only. One attended Codex smoke
can resolve a blocking event/trust uncertainty here; reuse valid observations at B5.
Keep actual native host acceptance separate from source tests and require authorization for live work.

- [ ] Implement developer setup, enrollment, current Codex bindings and recovery guidance.
- [ ] Verify no manual configuration editing or duplicate owners in the declared synthetic journeys.
- [ ] Close B2 with host capability matrix, limitations and the remaining real cold-clone gate.

### B3 — Qualify Claude native participation

Requirements: R4, R6, R7. Depends on B2; this is a host-conformance boundary, not a packaging task.

Current `StartupTasks.bindOwner` accepts only Codex, and the owning startup specification withholds
Claude pending live parent/child conformance. Extend the existing native adapter/admission owners
for supported Claude events, root/child session identity, durable generation readers, continuation,
terminal retirement and required trust. Preserve the current Codex contract. Do not accept arbitrary
caller labels as host identity or bypass the existing deliberate tool/permission requirements.

Keep Claude startup disabled while implementing and testing the adapter. First prove wrong/missing
parent, child inheritance, replay, host restart, interrupted completion and duplicate event refusal
with synthetic fixtures. Then perform separately authorized native Claude parent/child and resume
proof using synthetic content. Only after it passes amend the owning startup spec and enable the
qualified host path. If host evidence is unavailable or contradicted, leave it disabled and return a
reduced-support release proposal for operator review. A working Git hook alone is not Claude conformance.

Record B3's disposition as qualified or withheld with its reason and missing proof. Withheld is a
usable planning input to B5, not a passing verification or permission to enable Claude. B4 can continue.
B5 can assess a Codex-only release scope only after operator acceptance of that reduced-support
proposal; otherwise both-host release readiness waits. Leave unproved B3 verification unchecked.
Record an accepted reduced scope as an explicit plan amendment that descopes the withheld item;
never mark the missing live proof as passed to close the plan.

Checkpoint: focused host admission, startup task/owner/reader and context tests; independent review
of the completed host boundary and its original live proof. Inspect supported host capability instead
of adding an emulation layer. If plugin packaging is justified by B2/B3 onboarding evidence, define
its small metadata package and lifecycle tests here; otherwise ship existing bindings. No plugin manager.

- [ ] Implement Claude native admission and bindings using the canonical lifecycle.
- [ ] Verify synthetic refusal cases and actual authorized parent/child, resume and trust conformance.
- [ ] Record B3's support disposition, proved host versions and explicit enablement or withholding;
      preserve unproved verification and obtain operator review for a reduced release scope.

### B4 — Enroll stable patch selection without routine pin commits

Requirements: R2, R5, R6, R8. Depends on B2, including B1's durable-obligation primitive.

Implementation scope:

- Implement the single selector's versioned exact/patch branches and explicit migration from schema 2.
  Reconcile legacy profile policy, with no second selector or inferred opt-in. Disable legacy
  commit-based compatible adoption in patch mode. Extend the existing compatibility predicate with
  the same-minor restriction. Amend D11 and the startup specification before cutover; preserve
  unrelated work. Follow R2's capable-runtime-first, maintained selector commit sequence.
- Reuse bounded discovery/cache and release metadata. Require same-minor stable progression,
  artifact/publisher identity, declared compatibility and unchanged schema/permissions/host contract.
- Prepare the shared artifact outside ordinary prompts/checks. Persist exact task/session/job
  resolutions and retained originals. Export exact schema-2 lock bytes plus policy/source/resolving
  runtime identity through existing CI evidence artifacts. Replay verifies originals against the
  selected repository policy and runs exact without rewriting it. Add no selector service or store.
- Use B1's durable registry obligations and transactional drained-reader guard without a second
  reader pattern. Prepare while active and defer same-worktree activation. Integrate qualified B3
  bindings when available; a withheld Claude adapter remains disabled.
- Integrate backup/readback, before-write failure behavior, post-write forward repair, stale/offline
  diagnosis and explicit host reload. Report selected/prepared/active/loaded versions separately.

Checkpoint: selector/startup/discovery/cache/compatibility tests with task/session/resume and maintenance
tests, then one changed schema/activation installed boundary proof. Include semver patch carrying an
incompatible schema, changed immutable metadata, branch switch, suspended task, unbound commit hook,
offline warm/cold, exact second project and concurrent maintenance. Seed fixtures locally; do not
publish a release or contact providers to produce test inputs.

- [ ] Implement deliberate patch enrollment, exact retained resolution and safe activation/deferral.
- [ ] Verify no mid-task switch, no automatic minor/RC selection, governed migration commits and old
      client recovery, tampered/foreign CI replay refusal, and no evidence rollback after writes.
- [ ] Close B4 with migration/recovery review and explicit separation of publication from adoption.

### B5 — Qualify the complete cold-clone release

Requirements: R1–R8. Depends on B4, B3's recorded support disposition and a frozen candidate.
Both-host support requires B3 live conformance; a reduced support matrix needs operator acceptance.
This is the release-readiness boundary.

Extend existing installed-package proof with a cold-clone constituent, using one controlled governed
sample repo and synthetic project content. Keep the existing warm/offline greenfield test because it
answers a different question. Publish no RC. Use B0's qualified prepublication access route when
separately authorized, binding proof to archive integrity and source identity. A draft URL is not the
production URL: final published URL, metadata, permissions and byte readback remain pending until
separately authorized publication. Do not claim end-to-end distribution qualification before readback.

Run the specification's R7 cases through shipped instructions on a clean macOS developer account/VM
and clean Linux CI environment. Use both claimed native coding hosts separately, with supported login
and trust. Remove inherited caches/env/credentials from the test boundary and demonstrate they were
absent. Clone through Git, fetch from actual distribution, enroll, deliver useful guidance, block a
known-bad change, pass its correction and create a governed commit. Retain native originals.

Then run second clone/worktree/move, active-work update, exact-pin isolation, concurrent/interrupted
installation, corrupt package, denied/expired access, offline states and exact CI replay. Share fixtures
where inputs are identical; host-specific delivery still needs separate proof. Old active work must
continue; same-worktree activation may correctly defer. Do not force-drain ownership to get a green gate.

Run the broad source/package suite once on the frozen candidate after focused batches pass, followed
by one independent review of code, migration and the original proof. Apply corrections in a coherent
batch and recheck affected claims. Count normal hook sign-off rather than duplicating it. Obtain
ordinary developer acceptance separately from synthetic correctness and report its actual conditions.

Acceptance: zero routine hand edits, zero maintainer credential sharing/help, clear native trust steps,
working CLI and all claimed hosts, blocked bad/passing corrected commit, exact execution identities,
safe deferral/recovery and clean project separation. Timing is observed, not an invented target.
Record manual steps, setup/auth retries and accepted-change time; do not equate byte reuse with savings.

- [ ] Implement the cold-clone constituent and complete shipped onboarding/recovery instructions.
- [ ] Verify exact-artifact source/package, actual-host, cold-clone and CI claims with original evidence.
- [ ] Close B5 with reconciled review, developer acceptance and a release proposal; unproved platforms
      or host journeys remain explicitly unqualified and prevent the corresponding support claim.

## Focused check ownership and release handling

At B0 record exact existing test filenames and commands after owner inspection. Source checkpoints use
the root qualified Node toolchain and `node --test` with explicit affected files, plus `npm run typecheck`.
Harness changes additionally use its scoped module test/typecheck commands. Package boundaries use
the root build/archive/installed verifier once per changed claim, following the README's current
commands. These are future checks, not executed proof in this design task.

For the present docs-only batch, use the retained source `documentation` pack at pre-push with
`--base-ref` set to the verified source HEAD and explicit authored paths, plus link/source-reference
checks. This is a working-tree comparison, not the staged pre-commit subject. Do not run runtime suites, provider probes
or builds to validate a proposal. Save raw review/validation artifacts outside the source checkout.

The implementation changes installation and selection architecture. Its eventual release/version and
adoption require operator review; routine patch-release automation does not authorize this migration.
Default to a stable release when publication is authorized. A qualified new release does not enroll
existing repositories. Local repair commits, pushes, tags and adoption retain their own authorization.

## Recovery and current state

Before enrollment cutover, existing authority remains usable. An interrupted staging attempt affects
only its owned temporary content. After cutover, use backed activation/readback and existing forward
repair for uncertain/new writes; do not reset databases or copy old runtime code into a new payload.
Leave ambiguous owners and conflicting worktrees untouched with the exact next reconciliation step.

Current: specification and plan reviewed by Claude Opus 5.5 at high effort; material findings reconciled
and focused rechecks closed. The separate simplification pass is complete. No B0–B5 implementation
or runtime proof has run. Next: operator discussion and acceptance of this proposed delivery scope.
