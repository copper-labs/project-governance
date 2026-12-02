---
id: spec.engine-shared-local-runtime
title: Shared Local Runtime and Developer Enrollment
type: spec
status: draft
owner: project-governance
created: 2026-10-15
updated: 2026-10-15
summary: Proposes shared runtime files, worktree-owned activation, simple developer enrollment and qualified stable patch updates.
---

# Shared local runtime and developer enrollment

Install governance once per developer account. Repositories retain their rules and a small version
declaration. Each worktree retains a thin entry and its own selected runtime. Codex, Claude, Git hooks,
the terminal and CI use the same core, subject to each host's separate qualification.

This is a design proposal. It does not change installed authority or authorize implementation,
migration, publication or adopter updates. The [delivery plan](../exec-plans/active/2026-10-15-shared-local-runtime.md)
owns implementation order and proof. The current [installation decision](unified-development-engine.md#d11--installation-and-release-unit)
and [startup update contract](startup-runtime-updates.md) remain effective until deliberate cutover.

## Problem and intended behavior

Today, the compiled installer prepares an operation-owned runtime and a launcher tied to a workspace.
The exact tracked lock selects its artifact. Compatible startup updates already exist, but adopting
them still changes the repository lock. Sharing package storage and eliminating routine patch-pin
edits are different changes; qualify them in that order.

A new developer should install one machine entry, sign in with their own identity, clone a governed
repository and accept one documented enrollment flow. They should reach their first governed change
without the governance source checkout, hand-edited machine paths or maintainer credentials.
Normal host trust prompts remain real steps. A committed host configuration is not proof of installation.

## Ownership

| Concern | Single owner |
| --- | --- |
| Governance behavior, checks, task/context execution and shipped guidance | Existing compiled npm product and canonical engine/harness source |
| Immutable payload reuse and machine setup | User-local package store and bootstrap, extending existing staging/installer owners |
| Enrollment and invocation entry | Existing ignored worktree launcher and its verified registry binding |
| Project policy, facts, packs and version selection | Tracked repository declarations |
| Active generation, readers, maintenance and recovery | Existing worktree-scoped generation registry; never the shared package store |
| Tasks, approvals, jobs and evidence | Existing project store in the Git common directory, with distinct worktree identities |
| Host event delivery and trust | Native Codex/Claude host plus thin integration |
| Release qualification and approved patch metadata | Existing release/distribution owner |

The store shares executable files, not task databases, credentials, configuration, approval records or
mutable caches containing project context. Linked worktrees share the existing harness task/evidence
database through their Git common directory, but retain separate generation registries and worktree
locators. Different branch pins are valid. Two registries claiming the same worktree locator are a
conflict; copying a path string must not create another identity.

## R1 — One product, shared immutable installations

Keep `@organta/project-governance` as the runtime product. Bootstrap and thin host bindings are delivery
surfaces of that product, generated from the same canonical source and release process. They contain
dispatch/integration metadata, not copied governance implementations. Do not introduce
a general plugin framework, package manager, daemon, global task database or mutable global `latest`.

Key shared installations by verified artifact identity plus qualified platform/architecture, Node
compatibility class and installation recipe identity. Record the actual Node executable/version in
execution evidence; a compatible Node patch alone does not duplicate a pure-JavaScript payload.
Version text alone is insufficient. Extend existing
staging: bounded download, digest verification before execution, no install scripts, private staging,
installation validation, atomic publication into the store and immutable completed payloads. Use one
per-key writer lock and recheck after acquisition. Other projects can wait within a bound or report
preparation in progress; none may execute a partial directory. Interrupted work leaves the previous
complete installation usable. Refuse symlink/path escapes and unsafe store ownership or permissions.

Separate the existing installation receipt's two concerns. The shared immutable payload receipt owns
package/version, source commit, archive integrity, Node compatibility, platform/recipe and installed
tree/dependency integrity. It contains no project selector or download URL. The worktree registry owns
the selector digest, resolved exact schema-2 artifact descriptor (including its URL) and the shared
payload reference. Invocation, doctor and recovery verify selector → resolution → payload integrity.
Capture original distribution metadata in operation evidence. Retain the package layout needed by
`runtime-execution-identity.ts`; preserve non-null archive identity and current no-hardlink protection.

Use the existing user-state directory convention for shared installations. Keep the ignored worktree
launcher as enrollment record and invocation entry; change its payload destination through the existing
backed installer. Its local absolute registry/Node paths are acceptable. The machine bootstrap installs,
enrolls and repairs; it needs no global worktree-to-registry map. Host bindings resolve the current Git
root and invoke its verified worktree entry. Do not add a second dispatch authority or redirect every
project through a mutable version symlink. Existing entries keep their owner until deliberate migration.

## R2 — One repository selector and exact execution identities

The first implementation supports the current schema-2 exact lock unchanged at
`config/governance/runtime.lock.yaml`. Several repositories can reuse one installation while retaining
their independent exact locks. Sharing storage alone must not alter profile or update policy.

The later patch mode uses a deliberate next version of that same declaration, with mutually exclusive
`exact` and `stable-patch` alternatives. Do not add an independently editable channel lock or make the
profile a second version selector. Exact mode carries the complete artifact descriptor. Stable-patch
mode carries one approved publisher/distribution identity, minor line, minimum approved version and
an exact seed descriptor usable for first enrollment. It grants only same-minor stable patch selection.
Its schema migration is deliberate; old runtimes must refuse an unsupported declaration before writing.

Existing `runtime_updates` controls discovery timing/budgets for the old exact-lock workflow. Migration
must explicitly reconcile that field: it cannot broaden the new selector or authorize a second update
path. In the new mode, the selector owns version permission and existing timing settings own timing only.
In stable-patch mode, disable the legacy commit-based compatible-update application entirely; ignore
its `policy` field for version permission and retain only bounded timing settings. Minor-line changes
are reviewed selector edits. Reuse the existing compatibility predicate plus a same-minor restriction,
not a parallel admission routine. Amend the owning startup specification and D11 before cutover.

Migrate through the existing maintained runtime operation, never by editing the selector first:

1. Release the selector-capable runtime and supported bootstrap before any repository migration.
2. Enroll the migrating worktree on that runtime under a schema-2 exact lock using normal guarded
   activation and its governed lock commit. Verify its bootstrap/runtime/doctor readback.
3. Under backed maintenance, write the next selector, bind its exact resolution and run the migration
   commit's normal hooks through that selector-capable generation and existing scoped hook admission.
4. Verify commit/selector/registry identity before releasing maintenance. Preserve interrupted state
   for recovery. Never bypass hooks or include unrelated staged work.
5. A teammate pulling the migration uses the supported machine bootstrap to update/re-enroll before
   governed work. It must work independently of the old failing entry; no hand-edited lock is needed.
   Old clients refuse unsupported selectors. Qualify this old-client recovery alongside fresh clones.

Resolve to one exact artifact before execution. Persist that resolution with the existing project/task
evidence: source/worktree identity, selector bytes/digest, profile/configuration identity, release version,
source commit, artifact digest, Node/recipe identity, generation, and loaded host/guidance identity when
applicable. Preserve the original selection metadata needed to explain the decision. Use existing
receipts/stores, not a second resolution service. Branch changes and resumes revalidate applicability;
they do not silently select another task, sibling worktree or newest package.

No routine patch-pin commit is needed in enrolled patch mode. Reproducing historical work then needs
its exact resolution as well as its source commit. Frozen release/audit workflows can keep exact mode.
CI resolves once per job. Export a job artifact containing the exact schema-2 lock bytes, selector and
profile digests, source/worktree identity and resolving runtime identity, linked to its original check
evidence. This is the existing evidence export, not a second editable policy lock. Replay validates its
integrity/provenance and authorization against the selected repository policy, then executes that exact
resolution without rewriting the tracked selector. Reject tampering, a foreign publisher or an
out-of-policy version. Independent local/CI `latest` choices are not equivalent.

## R3 — Bootstrap and repository enrollment

Provide one documented machine setup route per initially qualified platform: macOS developers and
Linux CI. Declare the tested OS/architecture and native host versions in release proof; unsupported
combinations remain unsupported. Windows is deferred until separately qualified.

Use existing package/toolchain mechanisms to provision or select Node `>=24.16.0 <25` and npm in user
space. The trusted bootstrap must work before a compatible Node exists; do not ask Node to install
itself. Choose one concrete prerequisite mechanism during B0's isolated packaging proof and document
it before building the dependent installer. No general toolchain manager or administrator requirement.
Update the machine entry through that same installation route, atomically at an idle boundary. Its small
selector protocol must reject unsupported declarations with an actionable launcher-update message.
Do not build a separate self-updater. An entry upgrade may not reinterpret an existing exact pin.
The supported default uses bootstrap-managed, retained Node executables referenced by existing
worktree entries/tasks. Installing a newer Node must not remove those paths or silently retarget active
work. Re-enrollment selects a newer compatible executable at a safe boundary; verify it explicitly.
If an operator explicitly selects an externally managed Node, label that choice in readback: its
manager can remove the executable, so retention is not guaranteed and bootstrap repair may be needed.
Manual deletion/corruption of a prerequisite produces a bootstrap repair instruction, not false green.

Authenticate release access using the developer's own GitHub CLI login or scoped token through the
existing `GH_TOKEN`/`GITHUB_TOKEN` bootstrap contract. Keep secret values out of artifacts. Clone
access and artifact access are separate checks. Preserve existing bounded download, credential
forwarding and redirect rules. Never copy the operator's credentials into repositories, receipts or
plugins. First-time trust establishes the publisher/bootstrap source; project files cannot nominate
an untrusted executable and have it run merely because a folder was opened.

One explicit enrollment operation locates the Git common directory/worktree, reads policy, checks
prerequisites and access, prepares the selected runtime, and installs the accepted Git/host bindings.
Read back the resulting owner, runtime identity and host readiness. Repeating enrollment is idempotent.
Do not require hand editing or modify tracked policy in a normal clone. Proposed configuration changes
use the existing review/apply flow; enrollment cannot erase authored hooks, instructions or staged work.
Unknown hook managers or conflicting owners produce a specific reconciliation step, never overwrite.
Preserve the existing linked-worktree hook scope check: if setting `core.hooksPath` would mutate shared
configuration, require deliberately enabled worktree-local configuration before writing. Do not change
a sibling's hook owner. A moved checkout requires explicit re-enrollment/repair of bound paths, preserving
its verified Git-administrative-directory locator and task history; transparent relocation is not promised.
The terminal route remains usable without an editor plugin. Enrolled required checks fail visibly if
the runtime cannot start; a missing integration must never look like a successful governed check.

## R4 — Thin Codex and Claude integrations

First extend enrollment and doctor around existing project-local native bindings. Both hosts call the
same verified worktree entry and runtime protocol. Keep generic policy, task logic and guidance in the
runtime. Add a native plugin package only if a qualified onboarding trial shows a concrete installation,
distribution or discovery benefit that the existing bindings cannot supply. Record that decision and
the changed proof before adding packaging; do not create two plugin release streams by default.
Any selected plugin is thin metadata/dispatch from the same canonical product, not copied runtime code.
No MCP server is required. Installation, enablement, event delivery and loaded version remain distinct.

Current startup participation is Codex-only: `StartupTasks.bindOwner` and the startup specification
explicitly withhold Claude support. Claude is an intended qualified host in this delivery, not existing
parity or a packaging-only task. The plan separately extends and proves parent/child identity, native
events, durable owner binding, resume and trust for Claude, then deliberately updates that owning
contract. Keep Claude startup disabled until its live conformance passes. If that proof cannot be
obtained, return the reduced support proposal for operator review instead of claiming both hosts work.

Any user-scoped installation must leave unenrolled repositories untouched. Verify explicit enrollment and
current worktree on every entry. Preserve native permission and content-review requirements. Detect
missing required hooks or duplicate old/new handlers during enrollment and doctor readback. A direct
existing hook remains authoritative until its backed replacement is complete; enabling a plugin must
not silently double-run it. Ambiguous ownership blocks migration, not unrelated existing work.

At session/task entry, request guidance from the bound runtime and retain its identity. Each native
event carries enough verified session/worktree context to recover that binding. Unbound Git/terminal
checks use the project's current compatible generation under its existing reader guard; they do not
invent a task association. Active task commands use their exact binding. An arbitrary environment
variable or a plugin-provided version string cannot override selection or project permissions.

Background plugin installation does not prove the host has loaded new instructions. A runtime update
requiring a different adapter/guidance contract waits for supported host reload and any required trust
review. Qualify Codex and Claude separately; CLI or SDK simulation does not establish desktop behavior.

## R5 — Safe stable patch adoption

Patch enrollment is explicit. Automatic selection accepts only published stable versions in the
authorized minor line, such as `4.2.1` to `4.2.2`, with verified artifact metadata from the approved
distribution and an affirmative compatibility declaration. A version number alone proves nothing.
Reject automatic changes to storage schema, permissions/disclosure, hook/adapter contract, prerequisite
runtime range, or architecture. Minor/major changes require review. Do not publish or select release
candidates unless the operator specifically requests that lane.

Reuse current release metadata, source/artifact digest binding and bounded discovery/cache owners.
Keep their trust chain explicit: approved HTTPS distribution plus authenticated access where required,
bound release metadata and verified archive integrity. Integrity alone is not publisher authenticity.
Do not add a signing service or new trust root for this delivery. Changed metadata for an already
observed immutable release identity is an error requiring investigation.

Prepare updates on explicit refresh or a bounded existing startup discovery opportunity, outside
individual prompt/check execution. Do not fetch a package, run a model or refresh a remote selector on
every invocation. The invocation path consumes a verified local selection; it cannot broaden authority.
An unavailable update service leaves a previously admitted, policy-allowed installation usable and
reports stale discovery. A cold clone without its required package reports the missing access/cache
condition; it cannot silently skip enforcement. Discovery timing must not imply a rollout SLA.

## R6 — Active work, activation and recovery

Keep the existing single current generation per worktree. Stage shared files while tasks run, but
activate a new worktree generation only after live readers, resumable task bindings and loaded host
sessions that require the old generation are safely drained or explicitly transitioned. Command exit
alone is not task completion. Generalize the existing durable `startup-task:` reader pattern for every
relevant task/session/child obligation in that worktree's generation registry. Activation's existing
transactional drained-reader rule remains the single authority; the shared harness store records
resolution evidence, not a second activation veto. Acquire the obligation before dependent task work;
retire only after durable terminal disposition. Interrupted cross-store bookkeeping fails closed and
reconciles idempotently. Do not equate live process counts with all future resume obligations.

Doctor names a blocking obligation and its original owner without releasing it. An abandoned task or
session needs explicit owner/operator reconciliation through the existing lifecycle: verify no live
owner/job, record terminal disposition and retire that exact reader. Extend that lifecycle if needed;
no age-based cleanup, guessed PID termination or blanket reader deletion. Retained evidence can be
read after retirement, but executable resume requires normal fresh admission and compatibility checks.

An active task, its children, hook execution and continuation retain the exact runtime and guidance.
For managed execution in this mode, bind that obligation to the task's admitted worktree locator.
Capture the verified Git-administrative-directory locator when acquiring the obligation, including
for a task whose historical path is absent. That obligation/admitting workspace identity is authoritative;
do not reconstruct it from a mutable task path. The engine's managed admission enforces the guard
before `HarnessStore.bind` or dispatch; the generic harness store remains mode-neutral.
The shared harness database does not authorize executable resume of that task in a sibling worktree.
Refuse that attempt before dispatch; an explicit task fork uses fresh admission and acquires its own
destination reader and policy-authorized resolution. Read-only historical inspection remains available.
Re-enrollment after a path move preserves the same verified locator; it is not cross-worktree transfer.
If same-worktree tasks would need incompatible generations, defer the update. A new task may continue
on the existing policy-allowed generation with a visible deferral; it does not forcibly end older work.
Different projects and sibling worktrees can use different versions concurrently under existing shared
task-store compatibility rules. This delivery adds no simultaneous incompatible schema writers; patch
admission forbids those migrations. Conflicting registries for one worktree locator require reconciliation.

Use existing maintenance ownership, backed activation and readback. Recheck selector/registry identity
under the maintenance guard before switching. Preserve the existing conservative write marker and
post-write forward-repair rule. Reverting executable selection does not roll task evidence backwards.
Automatic fallback is allowed before activation only; it cannot claim a failed new check passed on
an older version. After uncertain writes, preserve state and require the existing recovery procedure.

Do not add automatic garbage collection in this delivery. Retain installed generations and dependencies
needed by resume or recovery. Offer storage usage through existing diagnosis; cleanup design can follow
measured disk pressure. A repair must not delete another project's usable installation or live ownership.

## R7 — Fresh-clone release gate

The feature is not release-ready until a new developer can use the actual distributed artifact from
a genuinely clean account/VM. Extend existing installed-package proof with a controlled clone journey;
do not replace existing greenfield fixtures or count them as native host acceptance.

| Case | Required distinction and evidence |
| --- | --- |
| Cold first clone | No source checkout, prewarmed governance cache, inherited toolchain/authentication or hooks. Follow only shipped instructions and declared base prerequisites. Install launcher, sign in, clone and enroll without hand editing, elevated privileges or maintainer help. |
| Real distribution | Download the exact candidate through the real distribution/auth path into the empty store with a normal developer identity. A local archive/source build or maintainer-only draft access is insufficient. B0 must qualify a permitted prepublication access path using the existing distribution; no new service or RC is implied. Bind execution proof to archive integrity and source commit. Check the final published URL, lock metadata, permissions and downloaded bytes separately after authorized publication; retain this as pending until read back. |
| First accepted change | CLI and each claimed native host deliver the bound guidance. Use a fresh synthetic guidance nonce and required task action, absent from the user request, then verify their presence in the native transcript/result. This bounds the consumption claim to that task. A deliberately bad change fails its required deterministic check; the corrected change passes and creates the first governed commit. Trace the original native check/task/host evidence. |
| Reuse and identity | A second clone reuses a verified payload with separate project state. Linked worktrees retain separate generation registries, a shared task store and distinct locators; different branch pins remain valid. Moved paths recover through re-enrollment. Existing hook owners are preserved. |
| Updates and continuation | A controlled stable patch is prepared while work runs. Original task/children/resume stay bound, same-worktree activation waits, and another enrolled worktree may activate safely. An exactly pinned worktree remains unchanged. Observe host reload when required. |
| Failure recovery | Test absent/outdated/upgraded-after-enrollment Node, deleted Node repair, old clients pulling a selector migration, repository access without artifact access, expired credentials, offline warm and cold states, corrupt archives, concurrent installers, interruption, selection drift and incompatible metadata. Never activate partial content or report false green. |
| CI replay | A clean Linux job resolves once, retains its identity and replays it without a developer cache. Verify matching conditions explicitly; re-resolving a newer patch is different evidence. |

Mechanically exercise refusal/recovery with synthetic fixtures and deterministic checks. Actual native
host tasks form a separate, explicitly authorized release proof using synthetic content and normal host
login; plugin installation tests alone do not satisfy it. Record manual steps, edits, help requests and
time to the accepted change. Separate download/preparation/index/provider time from whole-task wall
time. Missing model usage, host consumption or accepted outcomes remain unknown. Fewer installed bytes
or successful selection does not establish token/time savings.

## R8 — Migration and scope limits

Migrate one explicitly chosen project at a time using its owning installation flow. Verify checkout,
common directory, dirty/staged state, active chat/task owners and held resources before writes. Prepare
first, change the active owner once, verify native delivery/checks, then retire only the known generated
old binding. Keep a recoverable backup. No pinned payload edits, compatibility copies or blanket upgrade.
Do not move host workspaces, archive conversations or release live resources to make migration succeed.

Keep fixed-model defaults, deterministic bookkeeping/linting and existing disclosure/permission
boundaries. JEV remains advisory. This design does not authorize new provider probes or general
automatic architectural repairs. Release publication and adopter enrollment remain separate actions.
MCP-based discovery, internal endpoint integration and hosted rollout control are deferred to a later
release. They are not prerequisites, stubs or additional interfaces in this implementation.

## Source fit and research basis

Existing owners: `runtime-staging.ts`, `runtime-launcher.ts`, `runtime-invocation.ts`,
`runtime-generations.ts`, `runtime-lock.ts`, `startup-discovery.ts`, `startup-compatibility.ts`,
`startup-metadata-cache.ts`, `bootstrap-runtime.mjs`, and harness `store/location.ts`. Today the launcher
embeds paths and the registry has one current generation; neither is a ready-made global service.
The plan extends these owners rather than treating the proposal as implemented behavior.

Research reviewed 2026-10-15 supports the distribution pattern, not a measured benefit for this runtime:

- [Bazelisk source](https://github.com/bazelbuild/bazelisk/blob/d7121e99411dd989b8ec22fcd2ab7f03782db45b/core/core.go)
  and [pre-commit store](https://github.com/pre-commit/pre-commit/blob/b1cc920ebb5ac01a86a32149dfa0644e496b44ec/pre_commit/store.py)
  show project selection and reusable installs. Keep our stronger fail-closed activation boundaries.
- [Codex plugins](https://developers.openai.com/plugins/build/plugins) and
  [native hook trust](https://learn.chatgpt.com/docs/hooks) support thin packaging with native approval.
  [Claude plugin documentation](https://code.claude.com/docs/en/discover-plugins) distinguishes scope,
  installation and session-loaded versions. Neither replaces runtime qualification.
- [Git hooks](https://git-scm.com/book/en/v2/Customizing-Git-Git-Hooks) are not installed by ordinary clone.
  [Harness-aware evaluation](https://developers.openai.com/cookbook/examples/partners/harness_aware_plugin_evals/harness_aware_plugin_evals)
  reinforces the gap between integration fixtures and the actual coding host.

Detailed dated source captures and operator-specific observations remain outside this project-neutral
checkout. The [design reconciliation](../reviews/2026-10-15-shared-runtime-design-reconciliation.md)
records independent review; the [simplification pass](../reviews/2026-10-15-shared-runtime-simplification.md)
records the final scope reduction. Neither document supplies runtime proof.
