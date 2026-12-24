---
id: spec.governance-kernel
title: Governance Runtime Specification
type: spec
status: current
owner: project-governance
created: 2026-03-02
updated: 2026-11-10
summary: Contract for the package runtime, its configuration boundary, focused execution model, and bounded local telemetry.
---

# Governance Runtime Specification

## Unified engine migration boundary

This remains the current runtime contract. The [migration inventory](../reference/2026-09-20-engine-migration-inventory.md)
assigns C02/C06–C10/C14 to preserve selection, checks, immutable subjects and finding/exception semantics. The
[transition plan](../exec-plans/active/2026-09-20-unified-development-engine.md) replaces implementation
only after category proof and accepted changes. It does not silently remove this contract's obligations.

## Purpose

`project-governance-runtime` is a Python package exposing the `project-governance` CLI. It runs
generic repository checks without absorbing product policy or duplicating build systems.

## Commands

```text
project-governance --version
project-governance check --stage <stage> --mode impacted
project-governance check --stage <stage> --mode impacted --summary
project-governance check --pack <pack-id>
project-governance check --pack <pack-id> --stage <stage> --mode impacted
project-governance check --stage pre-pr --mode all
project-governance plan --stage <stage> --mode impacted --json
project-governance plan --pack <pack-id> --stage <stage> --mode impacted --json
project-governance context --task <description> --json-output <ignored-result.json>
project-governance doctor
project-governance telemetry status
project-governance init
project-governance init --refresh-launchers
project-governance docs init --dry-run
project-governance docs route --capability <id-or-alias> --json
project-governance docs route --symbol <exact-symbol> --json
project-governance update --to <version> --dry-run|--apply
```

`check` emits normalized findings and a stable exit code. `plan` explains selected and omitted
packs without running them. Their optional `--summary` projection omits path inventories, command
lines, and process output while retaining bounded active findings; default output and
`--json-output` remain full machine receipts. `doctor` reports the running package version, locked
version, their match state, invalid configuration, and tracked launcher drift plainly. `init`
creates missing integration files and refreshes only marked harness-routing sections in host
agent instructions. `init --refresh-launchers` deliberately replaces only the
tracked bootstrap and hook launchers with the installed wheel's versions; it does not change
project configuration. `update` advances the runtime lock only after required
target-owned configuration is ready; schema changes remain blocked in dry-run output until an
operator deliberately applies the reviewed lock. The runtime does not carry historical
configuration migrations or predecessor-cleanup rules.

`context` selects and materializes exact route-owned context and skill bytes. Every selected skill
is canonicalized or explicitly target-declared, copied into the packet, and included in its budget.
Each packet is capped at 256 KiB including skills. Selected skills use at most 16 KiB and at most
half the configured total context allowance; a required skill outside that bound blocks explicitly.
Target files and skills are read only through their remaining byte allowance. The runtime retains
at most eight ignored packets, rebuilds a corrupted cache entry, and removes interrupted staging
under one blocking local materialization lock rather than imposing an elapsed-time policy.
Delegation decisions remain a host-agent concern. The governance kernel owns no launch state,
provider catalog, role receipt, retry loop, or per-skill closeout workflow. The separately invoked
[optional provider helper](provider-agent-skills.md) owns the lifecycle of jobs explicitly submitted
to it. Checks, routing, and core doctor never import that helper or invoke a provider.

Stages remain command boundaries, not selectable profiles:

| Stage | Subject |
| --- | --- |
| `commit-msg` | Commit-message policy only |
| `pre-commit` | Staged index subject, including staged-only secret bytes |
| `pre-push` | Native hook: exact pushed commit against the remote comparison; committed candidate plus live publishable worktree-and-index secret scan |
| `pre-pr`, `ci-pr` | Branch-aware impacted subject; live publishable worktree-and-index secret scan |
| `release` | Explicit all-mode checkout-wide subject |

`--mode all` is the explicit exception to packet-only file reads: it authorizes selected packs to
inspect the current checkout across their declared full scope. It is not a lifecycle profile or a
repair shortcut, and a named pack does not expand into all packs.

The installed pre-PR hook composes `--pack pr-description` with `--stage pre-pr --mode all`.
Because that checker reads only its title and body inputs, the all-subject envelope removes an
irrelevant branch-comparison dependency without widening pack selection. This keeps local
pull-request authoring fail-closed without replaying the branch-aware pre-push sign-off. The
generic stage remains available for a deliberate adopter-owned boundary.

Native pre-push accepts one bounded Git ref update and captures committed before/after blobs.
The candidate comes from Git's stdin, even when it differs from HEAD. Existing remote updates use
the supplied remote commit's merge base. A new branch requires the configured or upstream comparison;
an unavailable base, multiple updates, deletions and noncommit objects refuse before dispatch.
The maintained Work entry records an explicitly declared remote-tracking integration target as the
new branch's upstream before its first ordinary push. The existing resolver consumes that declaration;
Git records the published topic upstream only after the normal managed hook succeeds.
A zero-argument manual hook proof pins HEAD and requires the configured or upstream comparison.
An unavailable configured or upstream comparison returns the fixed public code
`pre-push-base-unavailable` and corrective guidance before check dispatch. The diagnostic never
reflects the supplied reference, remote or Git stderr, and does not guess a project branch,
configure an upstream, alter checkout state or authorize a different comparison.
Ordinary manual checks keep their current worktree scope unless an exact `--candidate-ref` is supplied.
Committed capture never imports unrelated staged, unstaged or untracked inputs. Required inputs still
come from the immutable base plus candidate overlay; restored local files cannot fill a committed gap.
Native project commands execute in the live checkout, so this packet does not claim isolated committed
build proof. Source body/materialization limits remain unchanged, including for committed archives.

Packet preparation failure records a fixed cause, source kind, side, record index, path digest and
known size/limit. It records that commands did not start and leaves acceptance absent. The detached
worker preserves the owning diagnostic and resolves only its own pre-command runtime reader.
Execution exceptions continue retaining ownership when side effects or cleanup are uncertain.

`check-reconcile` also resolves stopped preparation readers from one qualified published 4.2.0
archive/tree/worker identity. It requires original dispatch, running intent, failure and empty regular
worker claim bindings, recorded worker PID absence, no packet or command evidence, and a stable
streamed input hash proving that a pinned regular file exceeded that original reader's limit. Packet
absence alone grants no recovery. It rechecks original bytes, identity, witness and exact reservation
before releasing only that reader. A separate preparation recovery receipt preserves all originals;
check/task outcome remains unknown and no terminal check result is created. Other generations refuse.
Remove this finite legacy lane after affected reservations are drained and supported installations no
longer need it; new preparation failures resolve their own readers through the typed phase owner.

The native pre-push secret scan unions the whole committed candidate graph with live worktree and
index content, reusing identical pinned blob scans. A secret repaired only in a later HEAD, staged
index or worktree cannot hide an earlier pushed candidate. Unchanged candidate blobs remain covered.
The later-stage built-in secret scan is also a deliberate live exhaustive surface. Its pack result
has no `subject_digest`; it is never attributed to the branch-aware changed digest shared by the
other selected packs.

Immutable secret-scan blobs use bounded groups in one Git batch stream per group, rather than a
process per blob. Each response must match its requested object ID, blob type, exact byte count
and delimiter, with no trailing output. Bodies remain streamed through the existing detector and
hash owner; large binary inputs are not buffered as a whole. Replacement refs remain disabled,
identical index/candidate objects share only their in-run scan, and any malformed, missing,
failed or timed-out batch yields blocking unavailable-input findings. This optimization changes
neither exhaustive coverage nor deadlines, waiver identity, hook selection or cross-run proof reuse.

## V1.1 Evidence-Integrity Contract

The [completed V1.1 plan](../exec-plans/completed/2026-08-15-governance-v1.1-evidence-integrity.md)
records the implementation and clean-wheel release proof for this source contract.

- Changed and staged execution consumes the immutable packet's materialized changed bytes. A
  subject-aware authority validator may additionally read unchanged blobs and file modes only from
  the exact base commit named by that packet, then apply its deletion, rename, and after-image
  overlay; it never falls back to the live index or checkout. A deterministic `subject_digest`
  hashes sorted logical change records containing path status, normalized and previous paths,
  before/after identities and file types, and exact ranges without depending on temporary paths.
  In compiled-engine worktree capture, added payloads have no before-image and their entire streamed
  line count is in scope, including a last line without a newline; an empty payload has no ranges.
  Their ranges and digest do not change merely because the same bytes enter or leave the index.
  The retained Python source-hook owner keeps its existing range behavior until deliberate cutover;
  evidence digests are compared only within their owning runtime. Corrected 4.2.2 added-file digests
  cannot reuse evidence bound to different 4.2.1 digests. The field and schema remain unchanged.
  Staged scope still selects the actual staged images and rejects index drift. All mode is explicitly
  checkout-wide and has no content-bound digest.
- Findings use `blocking`, `advisory`, `accepted`, `waived`, or `suppressed`. A result may pass
  with nonempty accepted, waived, or suppressed findings; those findings remain visible. Nonzero
  exit, timeout, interruption, malformed output, missing required evidence, or an unknown state
  remain blocking regardless of a child's finding labels or the pack's enforcement posture.
- Detector IDs are stable contract identifiers. Secret waivers match one detector ID,
  normalized path, exact after-image SHA256, owner, rationale, and expiry. A
  wildcard, expired, unknown-detector, moved, or byte-mismatched waiver will not authorize a pass.
- Deterministic lexical test-quality findings are advisory. Detector/configuration/process
  failures are blocking infrastructure findings. Semantic review remains an ordinary target-owned
  pack; the core never invokes a model or encodes product risk.
- A pack may optionally emit one bounded, versioned evidence manifest beneath its isolated
  per-run/per-pack evidence root. The manifest is `subject_digest`-bound and contains bounded claim
  IDs, outcomes, and inert artifact-digest strings. The runtime will not resolve artifact paths,
  read artifact contents, compose evidence across packs, checkpoint work, resume results, or infer
  proof relationships. A temporary active marker protects concurrent runs while the runtime
  reclaims inactive empty pack and run scaffolding. Any target-written file leaves its directory
  untouched.

## Built-In Packs

The runtime provides formatting, naming, maintainability, comments, documentation, secrets,
dependencies, test quality, context routing, commit-message, prose, and Apple-dependency packs. A
repository may add target-owned packs and commands. One active target pack may explicitly declare
repository-wide ownership of a non-supplemental built-in through `replaces_builtin_packs` and
`change_packet_contract: 1`. The planner then selects only the target owner in impacted and all
modes, reports uncovered impacted paths once per replacement pair, and retains direct named
built-in execution for diagnosis. Silent, partial, duplicate, or supplemental replacement remains
invalid.

The wheel also provides the `kmp-surface-validation` built-in command without a built-in pack. Only
the adopter-owned pack defined by the [KMP Surface Validation specification](kmp-surface-validation.md)
activates it; installation alone changes no selection or lifecycle behavior.

Replacement is the only built-in ownership override. V1.1 adds no profile layer: target packs keep
their existing per-command `stages`, path selection, dependencies, and optional
`replaces_builtin_packs` declarations. Every active pack must have at least one applicable command
for each stage it declares. Planning blocks a selected blocking pack when that requested-stage
claim is empty, and execution fails the pack if it still resolves to zero runnable commands.

Python source checks consume the maintained Python AST for captured current and historical bytes.
The bridge normalizes expression bodies and absent names into its existing typed tree, retaining
positive source-location defaults. Valid conditional expressions, lambdas and unnamed exception
handlers must reach normal policy.
This normalization preserves declaration bounds, docstrings, decorators and existing metrics.
Invalid current-source syntax, malformed trees and parser infrastructure failures still block.
Invalid historical syntax retains the existing unavailable symbol comparison; this repair grants
no comment waiver or change to documentation enforcement.

## Selection And Execution

The planner accepts changed paths, one or more named packs, or an explicit all-files boundary. It
resolves dependencies, rejects cycles, and emits one selector finding for an unmapped path. Normal
work is changed-path based. Named pack selection is independent from lifecycle stage and change
scope, so focused repair can retain the same staged, branch-aware, explicit-path, or all subject
without admitting unrelated packs or commands.

The runner owns process groups, interruption, child cleanup, finding normalization, and JSON
output. Duration policy belongs to the target repository or operator. The runner imposes no default
deadline, but an explicitly supplied timeout remains blocking and terminates the owned process
group. It does not maintain a second cache around a repository's build, test, device, or language
tool. It resolves one immutable change packet before execution and supplies one run ID and one
isolated evidence root per selected pack. Ordinary checker failures (valid findings with a normal
exit of zero or one) remain failures but do not prevent independent packs from running on that
same packet. A failed pack blocks its declared dependents, including transitive dependents;
`blocked_packs` names those omitted checks and their failed prerequisites. Blocking dependents
keep the run failed. Malformed output, packet or evidence integrity failures, crashes, abnormal
exits, cancellation, and timeouts still stop execution immediately. Command-level `fail_fast`
within a pack is unchanged. No completed result is reused across runs.

The runtime owns no evidence-retention policy. It prunes only its empty directory scaffolding;
nonempty evidence remains target-owned and must be retained or removed by target policy.

Every pack command emits exactly one JSON object with a string `status` and a `findings` array.
Malformed or missing envelopes block; a target wraps an ordinary tool command in its own adapter.

The universal maintainability policy combines blocking function-level complexity limits (`100`
lines, cyclomatic `15`, cognitive `25`, nesting `5`) with a two-tier architectural size model: a
shared 500-line cohesion review trigger (`file_lines_review_trigger` / `type_lines_review_trigger`,
legacy aliases `file_lines_blocking` / `type_lines_blocking`) and a shared 1,000-line hard safety
cap (`file_lines_hard_cap` / `type_lines_hard_cap`). Bundled compilers and SHA-256-verified WASM
grammars identify types, functions, complexity, external module fan-out, and same-package sibling
coupling (covering implicit-visibility Kotlin, Java, and Swift siblings without requiring explicit
imports). Physical file size remains the parser-free fallback, and declarative data files
(YAML/JSON/JSONL and configured `declarative_data_paths`) remain exempt from code-size blocking.
Between `500` and `1,000` lines, cohesive units emit advisory `quality.cohesion-review` signals and
only block when measurable coupling or responsibility-bloat thresholds trip; pre-existing offenders
above `1,000` lines are baselined (allowed to shrink or stay flat, blocked from material growth).
Vague wrapper stems and coupled multi-file split bursts surface advisory anti-fragmentation signals.

A `cohesion-accepted` decision is keyed by finding, normalized repository path, and qualified
symbol. For file and type size findings (`quality.large-file` and `quality.large-type`), new or
modified decisions require a structurally bound independent `attestation` from an external review
provider (`provider_receipt_digest`) or human PR reviewer (`review_reference`) distinct from the
author, answering the cognitive-load question and binding the active `rule_version` plus verified
`structural_profile` so minor bug fixes and comments pass without re-approval while material growth
or upgraded rule versions automatically reopen review. A temporary
waiver remains bound to exact bytes, current metric, expiry, and remediation plan. When necessary
work changes waived source without resolving the finding, an explicit reviewed replacement may
bind the new exact bytes and metric only by naming the superseded fingerprint and including the
governed source in the immutable change packet. Completed
remediation exits through an inert reviewed `waiver-resolved` record that names the same exact
waiver fingerprint and never authorizes a future finding. Both transitions preserve responsibility
and carry a named reviewer, valid non-older approval date, and rationale. Unbound refresh, silent
deletion, ambiguous replacement, expiry, stale evidence, and unreviewed weakening remain blocking.
A selected source with no remaining matching finding must take the reviewed resolution exit. A
version-1 decision never authorizes a pass and produces one grouped migration obligation.

Comment checks are a changed-code ratchet. New files are fully governed. In an existing file, only
a new declaration or a declaration whose header or public signature intersects the packet's exact
changed range receives blocking declaration enforcement; old overview debt remains advisory.
Parser-backed waivers use normalized path, rule, and qualified declaration name, with `<file>` for
overview rules. Kotlin declarations are externally public only when the declaration and every
enclosing named class, interface, or object are public; a public-by-default member inside an
`internal`, `private`, or `protected` container is not part of the public documentation surface.

Dependency freshness compares normalized `(ecosystem, name, version, artifact_type)` tuples from
the packet's exact before- and after-images. Only introduced or updated after-image tuples require
coordinate-keyed evidence or an operator override. Removed and unchanged tuples require nothing.
Changed and staged execution also ratchets npm entry defects: an unchanged manifest defect is
identified by its group, package name, and exact offending literal; an unchanged lock defect is
identified without its entry path by package identity and its exact offending version, source, or
integrity literal. Removed defects are repairs, while new or content-changed defects block. Invalid
JSON, document shapes, and structural errors always block, and all mode stays strict because it has
no before-image authority. A non-`node_modules` lock package with no resolved tarball is a local
workspace member, not a registry coordinate; linked `node_modules` entries are also skipped.

In modern npm lockfiles, a bundled entry may omit its own resolved URL and integrity only when
its installation path is reachable through the enclosing archive's declared `bundleDependencies`
and the bundled children's declared dependencies or optional dependencies. Resolve that closure
inside the enclosing archive, including dependencies hoisted within it; never escape to another
package tree. The enclosing package must be a non-link exact registry coordinate with its own
trusted tarball URL and valid SHA-512 integrity. A bare `inBundle` flag, undeclared child or linked
parent supplies no exemption. Explicit child URLs or hashes still receive the ordinary checks,
and every child retains exact-version checks. Bundle handling does not change freshness evidence,
registry trust, defect ratchets, legacy-lock interpretation or production dependency versions.

An exact npm manifest dependency needs no external publication evidence when its consumer is the
root or a declared root npm workspace, and its name and version match one unique declared local
workspace package. Resolve membership from the validation subject (immutable base plus packet
images for changed/staged checks), never from unstaged replacements. Root `workspaces` arrays and
`workspaces.packages` lists support exact paths and ordinary `*`, `?`, and `**` patterns. Unsupported
patterns cannot establish membership. Missing, ambiguous, unsafe, or mismatched local packages
retain external evidence checks. Organization prefixes confer no exemption. Overrides, toolchains,
and external lock entries keep their existing checks; publication evidence schemas do not change.

### Explicit npm Registry Trust

Public npm remains the default. A target may add an optional `npm_registries` mapping to its
version-1 `config/policies/dependency-freshness.yaml`:

```yaml
npm_registries:
  "@example": https://packages.example.test/registry/npm/
```

Each exact lowercase scope selects one HTTPS registry base for that scope. This is source trust,
not a freshness exemption. No wildcard scopes, credentials, ports, query strings, fragments,
encoded base paths, or traversal segments are accepted. Unconfigured scopes and unscoped packages
continue to use public npm. New or changed lockfile source defects block when they do not match
that binding. Unchanged source defects retain the existing changed/staged ratchet described above;
adding a registry declaration does not retroactively audit every existing lock entry. Use an explicit
all-mode dependency check when adopting a binding to audit the complete selected dependency surface.

The npm lockfile parser requires the exact configured origin, base path, package, version, and
SHA-512 integrity. Evidence and operator overrides must use that same registry's exact
`<base>/<package>/<version>` metadata URL. Existing release-age limits and override expiry remain
unchanged. Invalid policy blocks even when dependency coordinates did not change.

Scoped `.npmrc` registry declarations use the same binding; global registry redirects and existing
credential-bearing or transport-weakening settings remain prohibited. This extension does not
add private Yarn configuration support or new lockfile formats. Those still fail closed under the
existing parser contract. The target owns registry choice; the reusable wheel contains no adopter
registry names or package scopes.

## Configuration And Distribution

An adopting repository tracks:

- `config/governance/runtime.lock.yaml`
- `config/governance/profile.yaml`
- `config/governance/facts.lock.yaml`
- target-owned extension and pack definitions

The lock names one wheel and SHA256. Bootstrap verifies that hash, installs the wheel in ignored
repository-local state, and materializes generic skills there for discovery. Hooks never install or
upgrade software.

The wheel contains generic runtime code, default packs, schemas, generic skills, and references.
It contains no product identities, paths, target evidence, copied adopter code, or inactive
implementation.

## Maintenance Boundary

The installed system works without a Project Governance source checkout. Routine checks, planning,
context selection, local maintenance, and telemetry do not search for or mutate one. Target-owned
mechanical governance defects may be repaired under the active task's write authority. Policy
weakening, ownership changes, and ambiguous repairs are proposed before application. Runtime-owned
defects are reported without vendoring or patching package code into the target.

Upstream feedback is optional and operator-triggered. No report is created by default. An agent may
prepare a concise redacted Markdown report under `.governance/runtime/feedback/` only after an
explicit request. Direct source-repository work requires an explicit source-work request and then
follows that repository's instructions. Accepted generic changes return to adopters through the
normal pinned-wheel update path.

## Telemetry

Telemetry is one ignored JSONL file for validation and bounded Test Execution observations, limited
by both 1,000 records and one mebibyte. Each
append reads at most the newest one mebibyte, including when stale or externally modified state is
larger. It records only run identity, runtime version, stage, mode, non-reversible scope and subject
digests, changed-path and selected-pack counts, terminal status and reason, total duration, total pack
duration, planning duration, and the ten slowest pack IDs with durations. Schema 3 also retains
the caller-declared trigger (`manual`, `hook`, or `test`), an optional test-only expected status,
a total blocking-finding count, bounded counts of observed failure kinds, and at most ten failed pack IDs. Failure kinds distinguish
reported check findings, timeouts, cancellation, invalid output, execution errors, packet or
manifest integrity errors, configuration errors, selection blockers, and runtime exceptions.
Counts represent failed commands and separate invalid-manifest observations; one pack can
contribute multiple observations. Invalid CLI argument combinations are not validation runs.
A nonzero exit code accompanied by a valid blocking finding is a check rejection, not evidence
of a crash. Selection blockers are terminal observations even when no pack executes; planning
duration is separate from execution duration. Argument parsing and process startup are not timed.
It never records paths, commands, output,
findings, prompts, documentation activity, general agent activity, or source content. Schema 4 adds
only the two content-free Test Execution events defined in the
[Test Execution contract](test-execution.md#skill-routing-and-telemetry): a reported decision and an
observed batch result. Fixed skill/host/choice/reason enums, opaque decision identity, outcomes,
duration and already-available aggregate token counts support later evaluation. Native session IDs,
model configuration and job evidence stay private. This is not automatic observation of skill reads.
Writes are concurrency-safe and fail open; telemetry cannot weaken or approve a check. The single
`telemetry status` view reports retained bytes, outcomes, durations, runner overhead, modes, broad
runs, repeated scopes and subjects, unmatched starts, and slow packs. Filters select runtime version,
stage, trigger, and an ISO date or timezone-aware timestamp. Legacy metadata remains unknown.
Test expectations are compared with actual outcomes only for reporting; an expected failure still
fails the command. `telemetry review --run-id <id> --disposition <value>` appends an explicit
`confirmed-issue`, `false-positive`, `mixed`, or `unreviewed` annotation to the same bounded stream.
Only retained runs can be annotated, and the latest retained annotation wins. Reviews do not change
the observed outcome or run timestamp. A passing retry never automatically classifies a prior
failure. The view does not declare a run hung or a repeat unnecessary.

The same on-demand view includes at most five `repeat_examples` from impacted runs, each with the
latest pair of distinct run IDs for one known runtime version, stage, trigger, mode, scope digest,
and subject digest. Explicit test triggers and incomplete identities are excluded. Filters apply
before pairing; file order defines the latest retained observation. Examples prioritize the
longest current-run durations and expose only retained timestamps, outcomes, termination reasons,
and durations beside the pair's identity. Missing durations remain absent. These references help
locate original logs; they do not establish unchanged build inputs, redundant work, or permission
to reuse evidence. No extra event, persistent index, or execution-time history lookup is added.

## Compatible Startup Adoption

The optional `startup` command family follows the [startup update contract](startup-runtime-updates.md).
It adds once-authorized compatible selection and an isolated local commit at a native top-level
task boundary. Existing `update --to` semantics remain deliberate. Ordinary Git hooks never discover
or apply updates; hooks invoked by the updater may join only its validation transaction.
