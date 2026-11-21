---
id: spec.desktop-governance-interface
title: Desktop governance component interface
type: spec
status: draft
owner: project-governance
created: 2026-11-15
updated: 2026-11-16
summary: Versioned native desktop component entry with explicit project binding and canonical task ownership.
---

# Desktop governance component interface

The desktop adapter exposes canonical governance operations to an application-owned process. It
is independent of Electron and native model engines. It must not impersonate a Cowork session,
copy the harness implementation or maintain another task/evidence database. Existing installations
retain authority until an explicit consuming-host migration.

## Implemented foundation

`./desktop/v1` exports protocol 1, explicit project enrollment and task operations. The executable
`project-governance-desktop` takes a verified generation directory, workspace root,
host-owned project ID and central generation registry path. An isolated launch also supplies the
expected checker policy digest. It refuses to execute outside that generation's installed package. The
existing package inspector verifies the original archive, dependency graph and installed tree;
its archive digest and exact runtime version identify the initial capability announcement.

Capabilities now include project binding, task start/resume/show/checkpoint, local context delivery,
captured-candidate check start/status/output/cancel and selected local commit/status. Native engine
startup-hook coordination remains unimplemented. Capability negotiation must refuse
consumers requiring unavailable methods. Advertising a method does not qualify an installed
consumer journey; the consuming host must prove the exact package pair.

The trusted caller enrolls an actual repository root. Enrollment captures worktree filesystem
identity, Git common-directory identity and the existing canonical database location. Every operation
revalidates enrollment. The async operation scope supplies that explicit context to existing harness
owners; a mismatched path fails instead of rediscovering a sibling or falling back to `.harness`.
No existing project store is relocated by this interface.

Trusted applications can call `initializeDesktopRuntime` from the verified installed public export.
It initializes an empty central registry, returns the exact executable/entry/archive identities and
refuses an implicit generation replacement. Repeating the same selection is safe. This setup surface
does not appear in desktop operation capabilities or model-callable methods.
`upgradeDesktopRuntime` is a separate trusted-host setup export, never a model capability. It
requires the exact prior generation, a persisted UUID operation identity and a private backup
directory. It reuses canonical maintenance, reader drain, consistent registry backup and backed
activation. Live readers refuse before ordinary maintenance begins; no reader is cleared by
assumption. A backup failure before activation releases owned maintenance and returns
`desktop-upgrade-not-activated`; the host may retire only that refused intent and retry with a new
backup directory. A reader racing admission is retained and ordinary old-generation admission is
restored. The target package/entry identity is read back while maintenance is still held. An
interruption or failed readback after activation retains maintenance and can resume the same backed
operation. Completed replay cannot activate again. This replaces only the generation registry;
project task/evidence stores keep their existing owners and locations. There is no automatic
post-write downgrade or implicit alternate runtime.

Initialization returns the selected registry revision. Enrollment replaces a verified hook set for
the same project and registry when a newer generation takes over or the selected Node path changes
within the same private hook root. It publishes a complete hook set before switching Git's pointer.
It can reuse a verified hook directory for the same Node, enrollment, runtime and policy. Authored
or modified hooks refuse. Old hooks fail closed after registry activation until the host re-enrolls
the project. The host prepares the project before admitting work.
The trusted `observeDesktopHookLauncher` read reports the executable selected by verified managed
Git hooks. A linked checkout can still select the primary checkout's earlier hook directory after
the primary moves to a newer one. Observation verifies both managed owners in that case. It does
not run the hook, change Git configuration or grant permission to remove an installation.
After activation, restoring only an older application bundle is unsupported: resume/repair the
selected operation instead. No automatic pre-write rollback is exposed by this setup API.

`prepareDesktopProject` reuses that selected generation and the existing hook installer. It refuses
projects with a project-local runtime marker or lock until the consuming application performs its
explicit cutover. These trusted calls let an application set up the canonical component without
importing private registry or installer modules, copying package code or opening its database.
The enrollment response includes `repository.commonDirectory`, `repository.filesystemIdentity`
and `repository.storeDirectory`. Linked checkouts of the same repository share those values. The
consumer protects the whole returned store directory against native-engine writes, including newly
created files. Enrollment refuses unexpected aliases for the database, its SQLite sidecars and the
desktop request directory. The private stdio handshake attests to the same `repositoryIdentity`.

Desktop chat can route local context in an unborn checkout whose file inventory exceeds the
first-commit capture bound. It uses current workspace inventory and verifies the source identities
it delivers. This context receipt has no candidate digest. Staged and committed verification keep
their original capture rules.

Requests bind protocol, request ID, project, worktree, operation and parameters. Task-bound requests
also carry the task identity and expected revision for mutation. Unknown fields, reserved parameter
overrides and wrong session prefixes are rejected. Shared task handlers preserve normal Cowork
behavior; the desktop entry uses its own validated session namespace. No model-callable authorization
or arbitrary command operation is exposed.

The executable uses bounded UTF-8 JSON lines on private stdio. Before dispatch it persists a command
receipt beneath the canonical harness directory. The receipt stores request identity/digest and the
original result, not another task implementation. A repeated completed request returns that result.
Changed input under the same ID is rejected. An interrupted dispatch remains unknown and must be
reconciled; it is never automatically executed again. These receipts need lifecycle/retention work
with their owning storage batch before normal long-lived operation is qualified.

### Project instructions

The enrolled private desktop channel advertises `instructions.read`, `instructions.save`,
`instructions.replace` and `instructions.remove`. These operations target the Git common store and
take no task or session. `read` takes empty parameters. The host supplies `expectedRevision` for
each mutation and generates entry IDs. `save` takes `instruction`, `replace` takes the complete
`instructions` list, and `remove` takes `id`. Each entry supplies `id`, `text` and an optional
`source` with `chatId` and `messageId`. The store sets repository scope and operator origin.

The result includes repository ID, set revision, digest and remaining capacity. `read` also returns
the active rows and is the only operation that returns their text.
Conflicts and invalid requests return a definite `failed` response. A write with an unconfirmed
outcome returns `unknown` over stdio. These four operations bypass the persistent request cache.
Reads return the current set and accepted writes consume one revision. The host owns authorization,
pending-intent recovery and message-reference validation. The desktop export exposes the shared
set parser, digest and change calculation. A desktop host can validate the bounded response and
predict the committed set without opening the database.

## Context and check behavior

Context uses the canonical router under the explicit desktop task/session binding. Required project
instructions remain required; missing or unready routing is not converted to a successful packet.
The initial desktop route accepts `none` and `local` retrieval, with no inference API prerequisite.
It rejects semantic-selection requests until that optional consumer journey is separately qualified.
Native prompt hooks still need session-scoped ownership coordination before automatic delivery.

A consuming host may bind `context.read` to its validated set with `project_instructions` containing
`repository_id`, `revision`, `digest` and `maximum_optional_bytes`. The route verifies the current
canonical set and records the matching set and item references in its receipt. It applies the caller's
optional byte ceiling and returns the references without instruction text. Repeated bound reads
recheck the current set instead of replaying a cached response. The host owns trusted input
rendering. Existing calls without a set reference keep the original context behavior.

Checks reuse the existing captured-candidate and detached check owners. Candidate bytes and their
expected identities are verified before dispatch. An empty staged index cannot substitute for the
unstaged candidate. Status, output and cancellation require the original task/worktree binding;
a new task cannot observe another task’s run. Cancellation requests the native owner to stop;
only the terminal native receipt confirms interruption and cleanup. Check output uses its existing
canonical stream/receipt owner, not a copied desktop result.

When a terminal run has a result-bound availability record, `check.status` and `check.output`
include `payload_availability.state` alongside the recorded outcome. The states are `offline`,
`expired`, `missing` and `retirement-pending`. `unknown` includes a reason for invalid identity or
shape, contention, unreadable storage, or an unsupported version or state. Future versions keep `run_id`
and `result_digest` so older readers can verify the binding before reporting an unsupported state.
`check.output` returns the compact result without original streams in these cases. Runs without
an availability record use the existing output path. Use a fresh request ID to observe current
availability. A saved response under an earlier request ID describes that earlier observation.
An unavailable payload cannot qualify new plan proof. The historical gate checks retained originals
and accepts a declared absence of the captured plan only under a recognized, result-bound state.
The retirement owner must establish reader exclusion and persist `retirement-pending` before
removing payloads. Keep run, result, dispatch and native command control receipts for the history
and recovery readers. This read path confers no retirement authority.

The check runner records `verification-payload.json` for a completed run when it can bind exact
owner-created files to the result and confirm native command cleanup. The inventory covers
captured packet files and the three native streams per recorded command. Packet identities come
from capture before execution. Log identities come from the native owner's open descriptors.
The inventory leaves checker-owned
artifacts and control receipts with their original owners. It records file identities and apparent
bytes for inspection. A missing inventory, changed identity or uncertain result leaves the payload
unqualified for retirement. A missing recorded workspace is reported as unavailable. Observation
gives no consent to reclaim files. Version 3 inventories are published before the terminal result.
They bind the machine, payload parent directories and original check and dispatch controls. The ordering lets readers
observe the inventory before opening payload files. Earlier inventories remain outside retirement.

Explicit output and new plan proof register readers before accessing a managed payload. The plan
writer retains its reader through durable publication of the updated plan. A retention writer
defers while readers or another writer have a claim. It keeps the inventory and control receipts,
including after retirement. Older runs without an inventory remain outside retirement. Historical
plan validation remains read-only. It checks a
retained snapshot or explains a known absence through the availability record. Ordinary status reads
the terminal record without opening the payload.
Live output and fresh proof need write access to register a claim in a managed run. If registration
cannot access the store, explicit output reports `unknown` with reason `unreadable`.

The runtime can record separate operator, acceptance and release holds for a run. A trusted caller
provides the exact inventory identity and changes one named hold with other writes excluded. Readers
can continue while a hold changes. Releasing
one hold preserves the other claims. The hold record is bound to the original result digest.
Reading an invalid record fails inspection. These controls remain internal to the runtime until
the host's authorization and retention policy are integrated.

The internal retirement operation requires the exact inventory identity and a stable operation ID.
It verifies that the check runner has exited and the recorded runtime reservation has been released.
Contending operations can clear an empty claim from the same machine after observing that its PID
is absent. An unknown or reused PID continues to protect the payload. The operation rechecks holds and file identities under
exclusion, then durably records the intent. It moves each inventoried file to a private quarantine on
the same volume. The file must still match its recorded identity before the owner unlinks it.
Retirement checks the original parent and the file's device, inode, creation time, size,
modification time and single-link ownership. Metadata-only changes can pass these checks.
This check establishes file identity within the private local allocation.

Retry the same operation after an interruption. The pending record binds the quarantine and the
unchanged inventory and records that the original owner checks passed. A substituted file stays
in quarantine for reconciliation. After removal and
directory synchronization, the record reports `expired` while the original result remains available.
The receipt counts the apparent bytes unlinked in that attempt. Files already absent on recovery and
physical space reclaimed are separate observations. Retirement remains internal until the host
connects its policy and qualifies the installed reader and writer together.

The desktop check owner enrolls standalone `check.start` runs launched with a managed desktop
generation and its registered isolated check policy. The dispatch binds the worktree's Git directory and the runtime registry's file
identity. Recreating a worktree at the same path leaves the former worktree's payloads out of scope.
Replacing the registry cannot prove its original reservations were released. Earlier runs, Git
hooks, release checks and standalone CLI checks remain outside this policy.

Per worktree, the owner proposes retirement at 30 days, or earlier to keep up to 50 managed run
payloads and 512 MiB of apparent bytes. Count and byte pressure leave the first 24 hours available
for diagnostics. The owner fills each batch with up to 16 runs, oldest first,
after offering to resume any pending operations from this policy. It keeps the newest available
passing original, named holds and payloads with uncertain availability. Read-only checks of
claims and original or quarantined file identities keep unavailable runs from filling the batch.
Protected payloads can keep the worktree over budget. The preview reports that overage and
counts invalid inventories and unconfirmed run scopes separately. The bounds cover inventoried
originals. Compact history and files owned by checkers or other producers have their own lifecycles.

The trusted desktop controller advertises two optional G1 operations. Both use its enclosed
project and worktree, selected runtime registry and private check store. The request carries
neither a task binding nor an alternate path, run ID, clock or policy.

| Operation | Parameters | Result |
| --- | --- | --- |
| `check.retention.preview` | Empty object | `empty` before the store is initialized, or a live `preview` with identity, candidates and protected totals. Repeating the request reads current conditions. |
| `check.retention.apply` | The `preview` digest | `applied` with each candidate's outcome and the apparent bytes confirmed removed by this batch. The durable dispatch records completion for identical request replay. |

An unavailable controller or evidence root that fails scope validation refuses admission.
A changed preview asks the caller to refresh. Other failures can leave the delivery unknown.
After a lost reply, the caller can recover a
completed receipt with the original request or refresh to observe the owner journal. Only an
authorized request can resume a pending removal. The app keeps these operations out of tool
calls made by models and uses a dedicated retention connection so cleanup cannot delay chat.
On macOS reconnect, the component can release its exact local controller reservation after the OS
confirms the process is gone. Detached checks retain their own runtime reservations.
Older runtimes can continue to serve ordinary chat and check operations.
Run-level history remains on `check.status` and `check.output`.

The owner recalculates the selection and then
checks each candidate under the same exclusion and identity rules as single-run retirement. A
reader protects the newest passing original during a fresh batch. Changes discovered while
revalidating the preview require a fresh selection. A late change under writer admission defers
that candidate. A later sweep resumes only this policy's exact journaled operations.
An operation already in progress can resume after removal or replacement of its original worktree
or registry. The host uses the canonical paths recorded at enrollment for recovery.
Ply's host authorization, scheduling and product proof remain separate from this runtime policy.
Acceptance and release consumers that still need an original must record their named hold before
the host can schedule reclamation of that producer's files.
The [structured plan updater](engine-4-verification-feedback.md#2a-update-plan-progress-deterministically)
owns acceptance holds for items that explicitly require an original. The release consumer owns
any separate release hold.

Compiled public-export proof uses a real temporary project: required local context, an unstaged
valid/fault/corrected checker sequence, stale candidate rejection, cross-task run rejection and
cancellation of a running checker. The checker reads the captured packet and emits its real protocol.
The fixture waits for detached workers to finish before reclaiming its generated files.
The installed desktop proof also launches real check runs against a disposable project. It checks
the policy with a controlled clock and tests recovery after an interrupted retirement.

## Central execution and local Git hooks

The desktop entry acquires the existing immutable-generation registry before serving requests.
Detached checks and commits retain their own readers. An unresolved child blocks activation;
normal component exit releases only its own reader. Selection uses the app-managed generation,
not a repository-local launcher or lock. Legacy CLI and provider paths keep their existing selection.

Trusted enrollment can install a complete external hook set and deliberately select it through
Git's local/worktree configuration. It replaces recognized generated wiring only; authored hooks
are preserved and require explicit reconciliation. A linked checkout can reuse the existing shared
hook owner after verifying the common Git directory, its local hook configuration and the current
generation. The hook executes in the linked checkout with its own worktree binding. Conflicting
owners are refused before changing Git configuration. A complete registration is written before
switching Git. Every commit and hook
revalidates the registration, generation, project identity and executable hook bytes. Changed hooks
block execution rather than bypass checks or fall back to an older runtime.

After trusted setup verifies the hook owner, the macOS runtime can record the checkout root,
Git administrative directory and common Git directory by volume UUID, inode and creation time.
These records live beside the selected runtime registry. They preserve the original worktree
locator and common repository key so a device renumbering does not create a new task workspace
or switch the check policy. Every use with that registry verifies the saved filesystem objects.
A different object at the same path refuses entry. Setup can record an older registration while
its original binding still verifies. For a primary checkout that already lost that binding,
`previewDesktopCheckoutRepair` checks the managed hook owner, selected or immediately previous sealed
generation, and original filesystem objects. It returns the prior host identity and a digest of
the exact proposed repair. The trusted host matches the identity to its saved project and asks the
operator to confirm the original checkout. It then supplies the digest to `prepareDesktopProject`,
which verifies it again, preserves the original keys and renews the generated hooks. Later setup
uses the recorded volume identity. A different checkout, owner or changed preview requires
reconciliation.
If trusted creation is retrying a reserved branch at a missing destination, it can clear the
old checkout identity after confirming the old Git administrative object is gone. The new checkout
gets its own identity. Existing tasks, check results and holds retain their original keys.

Local commits reuse canonical selected-file commit handlers and original preservation checks.
Unrelated staging remains untouched. Native pre-commit and commit-message handlers remain enabled;
failed checks prevent commits. The desktop task identity and explicit state root propagate into
those hooks. Trusted setup is not a model-callable operation and does not itself drain an old
adopter installation: the consuming application must perform its declared cutover before real use.

On macOS, a trusted desktop launcher can supply the project check Seatbelt profile using
`PROJECT_GOVERNANCE_CHECK_SANDBOX`. The stdio entry captures it at launch and binds it to that
runtime invocation. An in-process trusted consumer can bind it explicitly. The detached check
dispatch records the exact profile and the native process owner launches each pack command under it.
The profile can allow output under `(subpath (param "checkEvidence"))`, bound to the pack's evidence
directory. The generated Git hook path uses the same profile for a desktop-started commit. Pack
commands receive their ordinary check environment and evidence location. A Seatbelt initialization
error appears as a failed command with the native error output. This option alone does not require
a profile for an independently started Git commit. Before enabling broader controller access, the
host must qualify the Git configuration and hook boundary, bind the required policy to managed
operations, and launch the check owner where the child can apply its profile.

Trusted enrollment can require one checker policy by passing the SHA-256 digest of the UTF-8
profile. The canonical repository store records the requirement independently of the Git hook pointer.
The protected hook registration and launcher must match it. A legacy registration can add the
requirement by installing a complete new hook directory, publishing the requirement, then switching
the Git pointer. Prepare checks the repository Git configuration before switching a policy or hook
owner. It preserves an existing authored hook owner, including one inherited from Git configuration
outside the repository. Re-enrollment and component upgrades preserve the policy. Linked checkouts
use the primary registration through the common config or their own worktree config. Trusted
preparation can replace a previously verified primary or worktree registration in the same registry
when the primary has advanced. Runtime operations still require the active registration.
Managed checks, commits and the commit hooks refuse missing or different profiles. Native push
and PR hooks keep their existing authority. The managed entry accepts the digest as a fifth
argument and announces it only after verifying the profile and registration. The legacy hello omits
the field. Check records include the applied profile digest. The scoped host uses the returned
digest to select and verify this entry.

The isolated desktop entry uses the system Git with global and system Git configuration disabled.
It removes inherited overrides for Git metadata, helper executables, configuration and the macOS
toolchain selector. It turns off automatic fetch and maintenance and ignores user-global attribute
and ignore files. An in-process caller must establish the same Git environment before dispatch.
Project checks keep their selected
tools inside their own sandbox. Before operations that resolve context, check a candidate or commit,
the component reads the shared repository config and the selected checkout's enabled worktree config.
It uses Git's parser without expanding includes. Repository settings outside the supported set cause
a definite refusal. This includes executable filters, filesystem monitors, configuration includes and
commit signing. Managed commits require repository author and committer configuration. Global identity
and signing settings are unavailable in this mode. Detached owners recheck admission before using the
candidate. A commit owner that refuses before launch reports any new intent-to-add entries it was told
about and leaves preservation unverified. The managed commit checks the registered hooks immediately
before launching Git. A later configuration refusal leaves the original commit outcome readable and
marks its current tree verification as unverified. The host must deny writes by project processes to
the admitted Git metadata throughout the operation. Use the legacy path for independently
configured installs until the consuming host qualifies and selects this mode.

A packaged fixture without any project-local runtime proves hook rejection, corrected selected
commit, preservation of unrelated staging, authored-hook refusal, hook-tampering refusal, retained
readers, verified stdio startup and durable task response replay. The consuming application's
private client separately proves check and native commit through its actual macOS write envelope,
including denial of attempted app-state writes by project code.

If the desktop host's Node path changes, trusted enrollment verifies the prior generated hooks in
the same private hook root. It checks the project and runtime binding and prepares a complete new
hook directory for the current executable before switching Git's pointer. The host enrolls the
primary checkout before linked checkouts adopt its verified registration. A stale shared owner in
the same hook root returns `desktop-hook-primary-reenrollment-required`. A foreign hook root
requires reconciliation. Hook execution requires the exact registered Node path.

### Apply a checked worktree integration

The trusted host confirms the source and destination tips, checks their combined tree in an isolated
candidate worktree, and persists both checkout writer reservations before dispatching the update.
Git checks the destination and source refs under a native ref transaction. The runtime checks for
changes to the index and local files before writing the checked tree. Results bind to the original
command and candidate receipts. A refused request ends that candidate's apply attempt.

Keep the reservations while the effect or process cleanup remains unknown. Read-only observation
can use a relocated runtime. Recovery uses the recorded checkout identity, mutation intent, current
tip and retained native reflog. Observe promptly after restart because Git can expire reflog entries.
The host reservations cover managed writers. Editors and build tools outside the host can still race
the update.

## Read-only macOS process observation

macOS refuses the setuid `/bin/ps` executable inside the local execution envelope. The package
therefore includes a small read-only process observer built from canonical C source on macOS.
It only reads the kernel process table and reports snapshot/list data in the existing observer's
formats. It cannot launch commands, signal processes, change permissions or write files. It runs
inside the same envelope, with no escape or elevated helper permission. Existing unconstrained
hosts keep `/bin/ps`; the native path is used only when macOS reports EPERM for that executable.

The compiled helper is part of the verified payload and protected launch inputs. A missing or
unsupported helper leaves observation unavailable; it cannot establish process absence or cleanup.
Build requires the macOS developer compiler, while consuming the packaged helper does not. The
current enclosed qualification is macOS arm64; additional platform recipes remain explicit work.
Tests prove matching process fingerprints, caller enumeration and rejection of unsupported inputs.
TypeScript still owns execution, policy, task state and all application logic.

## Qualification limits

These tests do not qualify automatic native context delivery, model-engine startup-hook deferral,
the complete desktop user journey, external-service isolation, adopter cutover or app packaging. The transport's
verified-generation requirement uses the existing immutable package staging contract. Plain source
execution cannot provide a non-null archive identity or impersonate a staged package. Local source
exports support independent deterministic tests; installed and consumer proofs remain separate.
