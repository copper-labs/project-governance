---
id: spec.public-api-review
title: Public API Review
type: spec
status: approved
owner: project-governance
created: 2026-12-16
updated: 2026-12-16
summary: Review exact before-and-after public API changes once in the specification via a formatted chat diff and enforce candidate-exact spec coverage autonomously without approval ceremonies.
---

# Public API Review

## Problem and Intended Behavior

Whenever a public API is added, changed, or removed, the operator needs to see a clear, formatted
before-and-after list of the exact items changing before those changes ship. Legacy approval flows
required pre-implementation SHA-256 contract digests, native confirmation popups, local SQLite
sign-off ledgers, external remote ledgers, and byte-for-byte hashing of internal implementation
files. That machinery blocked routine bug fixes with zero public API impact, disrupted autonomous
agent workflows, and forced manual release workarounds.

This specification replaces that entire ceremony with one lean, spec-driven review loop:

1. When planning a feature or bug fix that modifies a public API, the author or agent declares the
   exact before-and-after public API changes in the specification's `## Public API Impact` section
   and renders a formatted before-and-after review table directly in chat.
2. The operator reviews the formatted list in plain conversation and approves it (for example,
   confirming the spec may move to `approved`). No native popup, local sign-off database, or remote
   approval ledger is used.
3. Once approved, implementation, manifest refresh, commits, pushes, pull requests, and releases
   run autonomously without a second review ceremony, while emitting the formatted before-and-after
   diff whenever public APIs change.
4. If a change modifies a public API without a covering approved specification — or deviates from
   the approved declaration — governance halts at push, pull request, and release boundaries with
   the exact uncovered before-and-after diff.
5. Internal bug fixes, refactors, and test edits that alter no public API declarations produce an
   empty diff and pass silently.

### Explicit Trust Boundary

Markdown frontmatter (`status: approved` or `status: current`) records workflow review intent; it
does not cryptographically authenticate which human typed approval in chat (see `CHARTER.md`).
Policy and the `governed-spec-workflow` skill prohibit agents — and strictly forbid delegated
subagents or background workers — from making **any eligibility-granting edit** (including setting
`status: approved`, introducing a new `status: current` specification with public API changes, or
adding/modifying any `governance-api-changes` entry on an `approved` or `current` specification).
Only the operator-facing session may apply an eligibility-granting edit, and only after explicit
operator confirmation in chat. Repositories requiring independent human-identity enforcement before
merge pair this guardrail with standard Git host protections (branch protection and required
code-owner review on `docs/specs/**`), rather than custom approval windows or external ledgers.

## Ownership and Boundaries

### 1. Unified Canonical Declaration Shape (`public-api-manifest-v1`)

Manifest symbols, specification `before`/`after` entries, coverage equality, and report formatting
share **one canonical declaration shape** (`PublicApiDeclaration`):

- `surface`: nonempty string naming the logical package, module, or product boundary.
- `platform`: optional nonempty string naming the language, runtime, or target platform.
- `kind`: one of `type`, `class`, `interface`, `function`, `method`, `property`, `enum`,
  `constant`, `export`, `command`, `wire`, or `policy`.
- `signature`: normalized caller-visible declaration stripped of comments and source line numbers.
  Each adopting repository's extractor owns language-specific formatting; the Governance engine
  applies deterministic whitespace normalization (trim leading/trailing whitespace and collapse
  consecutive whitespace to single spaces) to both manifest symbols and spec declarations so
  cosmetic spacing never causes false drift.
- `deprecated`: boolean (optional; normalized to `false` when omitted).

An adopting repository tracks its caller-visible API in one sorted JSON manifest (default
`config/api/public-api.json`):

```json
{
  "schemaVersion": 1,
  "symbols": [
    {
      "id": "ts:client:Session.prepare",
      "surface": "client",
      "platform": "typescript",
      "kind": "method",
      "signature": "Session.prepare(options?: PrepareOptions): Promise<void>",
      "deprecated": false
    }
  ]
}
```

- Every symbol `id` must be unique within the manifest and free of control characters.
- The manifest must never bind internal implementation paths, test files, line numbers, timestamps,
  or raw source-file SHA-256 hashes. Behavioral invariants belong in automated tests.
- Deterministic structural diff between `base` and `current` manifests:
  - `added`: `id` absent in `base` and present in `current` (`before: undefined`, `after: currentDecl`).
  - `removed`: `id` present in `base` and absent in `current` (`before: baseDecl`, `after: undefined`, always breaking).
  - `changed`: `id` present in both `base` and `current` where canonical `PublicApiDeclaration` differs (`before: baseDecl`, `after: currentDecl`).

### 2. Spec-Authored Public API Impact

On changed specifications (`type: spec` under `docs/**` in non-`all` mode), the documentation
checker enforces exactly one `## Public API Impact` section outside HTML comments, nested fences,
and explicit delivery-note commentary regions (`delivery-notes.ts`):

- **No public API change:** write `None.` on its own line.
- **Public API change:** provide:
  1. A concise caller-facing prose summary.
  2. At least one nonempty fenced caller example with a language tag.
  3. One closed `governance-api-changes` JSON fence with `version: 1` and a nonempty `changes`
     array using the exact same `PublicApiDeclaration` shape for `before` and `after`:

```json
{
  "version": 1,
  "changes": [
    {
      "change": "added",
      "id": "ts:client:Session.prepare",
      "after": {
        "surface": "client",
        "platform": "typescript",
        "kind": "method",
        "signature": "Session.prepare(options?: PrepareOptions): Promise<void>",
        "deprecated": false
      },
      "summary": "Adds optional pre-session preparation hook."
    },
    {
      "change": "changed",
      "id": "ts:client:Session.start",
      "before": {
        "surface": "client",
        "platform": "typescript",
        "kind": "method",
        "signature": "Session.start(config: SessionConfig): Promise<void>",
        "deprecated": false
      },
      "after": {
        "surface": "client",
        "platform": "typescript",
        "kind": "method",
        "signature": "Session.start(config: SessionConfig, options?: StartOptions): Promise<void>",
        "deprecated": false
      },
      "summary": "Accepts optional per-start overrides."
    },
    {
      "change": "removed",
      "id": "ts:client:Session.legacyReset",
      "before": {
        "surface": "client",
        "platform": "typescript",
        "kind": "method",
        "signature": "Session.legacyReset(): void",
        "deprecated": false
      },
      "summary": "Replaced by Session.reset(options)."
    }
  ]
}
```

- Validation rules:
  - `added` requires `after` and forbids `before`.
  - `changed` requires both `before` and `after`, and canonical `before` must differ from `after`.
  - `removed` requires `before` and forbids `after`.
  - `id` must be an exact canonical symbol ID (wildcards forbidden); `summary` must be nonempty.
  - Duplicate `(change, id, before, after)` transitions in one spec are rejected.
- **Draft vs. finalized rules:** While `status: draft`, a specification with prose and a fenced
  example may omit `governance-api-changes` (`pending`) or include a valid block early for chat
  review; a malformed block always fails even in `draft`. Any non-`draft` specification
  (`approved`, `current`, etc.) requires either `None.` or a complete valid declaration. Whole-repo
  inventory (`--mode all`) continues to skip legacy spec impact rewrites, matching
  `document-links.ts`.
- **Transitional compatibility (4.12.0 only):** During the additive Phase 1 release, existing
  `Contract digest:` specs continue to parse cleanly through `./specification-api/v1` without
  changing its return shape (`markdown` and `contractDigest` preserved for legacy callers). Phase 3
  removes the `Contract digest:` fallback completely.

### 3. Replay-Safe Spec Lifecycle, Exact Transition Matching, and Multi-PR Composition

To prevent approved specifications from becoming permanent replayable grants after merge without
breaking retained execution-plan proof (`plan-proof.ts`), `specificationDefinitionDigest`
(`specification-contract.ts`) excludes lifecycle-only frontmatter fields (`status` and `updated`)
while continuing to bind all normative frontmatter (`id`, `title`, `type`, `owner`, `summary`),
prose body, `governance-spec` criteria, and `governance-api-changes`. Newly bound plans and
`implementation-plan inspect --specification` emit only this lifecycle-invariant digest; to
preserve immutable historical proof records bound prior to `4.12.0` without breaking `--mode all`
or re-proving completed plans, `validateSpecificationReferences` accepts a bound digest matching
either the lifecycle-invariant digest OR the pre-`4.12.0` full normalized-delivery-notes digest.
A `4.12.0+` specification therefore remains `status: approved` while in flight across commits,
pushes, and PRs, and transitions cleanly to `status: current` upon merge/closeout without
invalidating bound plan digests.

For any compared subject `base..candidate`, governance collects eligible approved transitions from
specifications under `spec_roots` (default `["docs/specs"]`) in `ValidationSubject`:

- A declaration entry in a specification is **eligible** if and only if:
  1. **Active approved spec:** the specification has `status: approved` in `candidate` (stays
     active across partial/multi-PR delivery and separate spec-then-code pushes until transitioned
     to `current` at closeout); or
  2. **Newly closed or newly edited declaration on `current`:** the specification has
     `status: current` in `candidate` AND either (a) the specification was absent or not `current`
     in `base`, or (b) that specific `governance-api-changes` entry was added or modified in
     `base..candidate`; or
  3. **Release-window transition (`release` stage only):** the transition belonged to a
     specification that reached `approved` or `current` (or added/edited that entry) at any commit
     along `base..candidate`, even if a later commit inside the same release window superseded,
     archived, or deleted that specification — so already-merged PRs never make a release halt.
- `draft`, `archived`, `superseded`, untouched historical `current` specs, and prose-only edits
  (such as typo fixes) to an already-`current` spec never authorize public API changes on
  `pre-push` or `ci-pr` (closing replay of removed APIs and silent `A <-> B` flips). When an
  uncovered diff item matches an entry in a `draft` spec, the finding explicitly names that draft
  spec as awaiting operator approval.
- **Exact canonical binding & multi-PR chain composition:**
  - Each eligible entry defines an exact directed transition for symbol `id`:
    - `added`: `∅ -> canonical(after)`
    - `changed`: `canonical(before) -> canonical(after)`
    - `removed`: `canonical(before) -> ∅`
  - A net diff `baseVal -> currentVal` for symbol `id` is **covered** if and only if there exists a
    contiguous path `baseVal -> v1 -> ... -> currentVal` composed strictly from eligible transitions
    for `id`.
  - Single-PR direct match (`A -> B`) is a 1-step chain; multi-PR and release-window aggregation
    (`A -> B` in PR 1 followed by `B -> C` in PR 2, producing net diff `A -> C` at release) composes
    cleanly without re-approval; any signature, `kind`, `surface`, `platform`, or `deprecated`
    mismatch breaks the chain and halts as uncovered.

### 4. Extractor Contract, Policy Protection, Freshness, and Stage Enforcement

Enrolled repositories declare one compact policy file (`config/policies/public-api-review.yaml`):

```yaml
version: 1
manifest: config/api/public-api.json
source_globs:
  - src/**
spec_roots:
  - docs/specs
extractor_paths:
  - tools/api/extract-public-api.mjs
extractor:
  - node
  - tools/api/extract-public-api.mjs
timeout_seconds: 60
```

- **Exact extractor contract (fast warm-dependency execution with candidate-exact integrity):**
  - `argv`: executes `base.extractor` directly (never through a shell) with
    `--candidate-ref <candidate_oid>` appended.
  - `cwd`: repository root (`root`), keeping installed dependencies (`node_modules`, toolchains,
    incremental build caches) warm so pure bug fixes verify in seconds rather than failing in an
    empty temp export.
  - `stdout`: strict `public-api-manifest-v1` JSON (`exit 0`), bounded by `timeout_seconds`
    (default `60`, valid `1..300`).
  - **Clean worktree invariant (no dirty-worktree bypass):** At enforcing stages
    (`pre-push`, `ci-pr`, `release`), whenever any path matching `base.source_globs`,
    `base.manifest`, `base.extractor_paths`, or `config/policies/public-api-review.yaml` changes,
    the checker FIRST verifies that `HEAD` equals `candidate_ref` and that zero tracked or
    untracked files under those monitored paths diverge from `candidate_ref` (failing closed if
    dirty so worktree edits or untracked files cannot spoof a committed snapshot). The extractor
    then runs against that verified clean checkout, and its canonical output must equal the
    candidate's committed `manifest`. A missing, failing, or stale extractor halts fail-closed — an
    empty manifest diff is never trusted while source declarations are stale.
- **Policy and extractor self-protection via reserved manifest symbol (zero extra schema):**
  - Once `config/policies/public-api-review.yaml` exists in `base`, the engine evaluates
    applicability, `source_globs`, `manifest`, `extractor_paths`, and `extractor` from **`base`**.
  - The engine synthesizes one reserved manifest symbol `policy:public-api-review`
    (`surface: "governance"`, `platform: "all"`, `kind: "policy"`, `deprecated: false`) whose
    compact canonical `signature` is
    `sha256:<digest-of-canonical-policy-plus-extractor-file-digests> (manifest=<path>, globs=<count>, extractors=<count>)`
    (always well under 256 bytes so it never triggers summary truncation).
  - Any candidate edit that deletes or modifies `config/policies/public-api-review.yaml` OR any
    file in `base.extractor_paths` (preventing an extractor edit from hiding an API break) produces
    a standard `changed` or `removed` diff on `policy:public-api-review` that flows through the
    exact same `governance-api-changes` before/after review and chat table (and both `base` and
    `candidate` policies must still pass freshness). Authors generate the exact normalized
    `policy:public-api-review` entry via `api-review diff --base-ref <ref> --format spec` (or
    `--policy <path>`).
- **Stage enforcement and pack selection:**
  - The built-in `public-api-review` pack registers with `run_when: always` and exits cleanly as a
    silent no-op whenever neither `base` nor `candidate` contains
    `config/policies/public-api-review.yaml` (zero custom planner plumbing).
  - `pre-commit`: **advisory and fast** — skips running the extractor completely so local commits
    never slow down; validates changed spec declarations and reports an advisory diff only if
    `manifest` itself is staged.
  - `pre-push`: merge-base of resolved upstream/remote ref and pushed `candidate_ref` vs immutable
    full-scope `candidate_ref` (**halts**; fails closed if no common ancestor exists).
  - `ci-pr`: merge-base(PR base, PR head) vs immutable full-scope PR head `candidate_ref`
    (**halts**). (`pre-pr` remains focused on `pr-description` narrative checks; `pre-push` and
    `ci-pr` already enforce every PR push and merge.)
  - `release`: exact direct two-dot comparison (`--direct-base` in `change-subject.ts`) from
    previous release tag/commit to immutable full-scope release `candidate_ref` (**halts**; never
    silently rewritten to a merge-base when release branches diverge).
  - Enforcing stages (`pre-push`, `ci-pr`, `release`) reject worktree-only subjects, restricted
    `--changed-path` scopes, and missing comparison bases fail-closed. Whole-repo `--mode all`
    checks run static manifest/spec validation in advisory mode so whole-repo reconciliation never
    halts for lack of a comparison base.
- **Initial baseline adoption (no persistent escape hatch):**
  - If neither `config/policies/public-api-review.yaml` nor `manifest` exists in `base` (genuine
    first-time enrollment or unborn repo) and both are added cleanly with fresh extraction, the
    initial manifest is accepted as the one-time baseline without requiring retrospective specs.
  - Once enrolled (`manifest` existed in `base`), deleting, renaming, or corrupting the manifest,
    or providing an unreadable base, halts fail-closed so baselines cannot be reset.

### 5. Rendering, Spec-Generation CLI, and Inline Findings

- `project-governance api-review spec --spec <path> [--format markdown|json]`
  Pure rendering command that parses a specification's `## Public API Impact` and prints the
  grouped Before-and-After review tables (**Removed (Breaking)**, **Changed**, **Added** — omitting
  empty sections and escaping Markdown pipes `|`) ready to paste directly into chat before coding.
- `project-governance api-review diff (--base <manifest> --current <manifest> | --base-ref <ref>) [--policy <path>] [--spec-dir <dir>] [--format markdown|json|spec]`
  Diagnostic comparison and spec-generation helper: `--format markdown|json` renders grouped
  Before/After diffs, while `--format spec` emits an exact normalized `governance-api-changes` JSON
  block (including synthesized `policy:public-api-review` changes when `--base-ref` or `--policy`
  is supplied) so authors and agents never hand-type fragile signatures. Authoritative enforcement
  runs strictly through `project-governance check` over `ValidationSubject`.
- **Inline Before/After findings (no extra report artifact):** The built-in checker emits one
  concise finding per uncovered or mismatched symbol whose `message` directly states the symbol ID,
  change kind, compact `before -> after` summary, and optional `draft` spec path (fitting cleanly
  within `check-summary.ts`'s 4 KiB per-finding limit without extra report files). When zero public
  API declarations change and freshness passes, the checker is completely silent (0 findings).

### 6. Complete Legacy Retirement (Phase 3 — `5.0.0`)

After adopters complete Phase 2 migration off legacy sign-off APIs, a clean breaking release
(`5.0.0`) removes every legacy local and shared API sign-off module, host asset, export, test,
fixture, transitional `Contract digest:` fallback, and superseded spec/plan — building from a
clean `dist/` output and asserting zero legacy files remain inside the packed tarball. Central
release verification (`verification-command.ts` and workflow staging) remains untouched.

## Public API Impact

Phase 1 (`4.12.0`) is strictly additive: it adds the `project-governance api-review` CLI (`spec`
and `diff` including `--format spec`), the built-in `public-api-review` checker and policy schema,
lifecycle-invariant `specificationDefinitionDigest` (excluding `status` and `updated` so specs can
close out cleanly), and additive support for `governance-api-changes` in
`specification-authored-impact.ts` while preserving existing `./specification-api/v1` and
`./host/v1` contracts untouched. Phase 3 (`5.0.0`) removes the legacy sign-off exports from
`./host/v1`, `./specification-api/v1` contract-digest parsing, and the packaged native review
window host scripts. (`project-governance` itself uses `governance-api-changes` for structured
spec/chat review and schema validation and does not enroll a custom TypeScript AST extractor in
`4.12.0`.)

```sh
# Render a chat-ready Before/After table directly from a drafted specification before implementation
project-governance api-review spec --spec docs/specs/example-feature.md --format markdown

# Authoritative enforcement through the compared-subject governance engine
project-governance check --stage pre-push --mode impacted --base-ref origin/main --candidate-ref "$HEAD_OID"
```

```governance-api-changes
{
  "version": 1,
  "changes": [
    {
      "change": "added",
      "id": "cli:api-review:spec",
      "after": {
        "surface": "cli",
        "platform": "node",
        "kind": "command",
        "signature": "project-governance api-review spec --spec <path> [--format markdown|json]",
        "deprecated": false
      },
      "summary": "Renders a specification's Public API Impact into grouped chat-ready Before/After tables."
    },
    {
      "change": "added",
      "id": "cli:api-review:diff",
      "after": {
        "surface": "cli",
        "platform": "node",
        "kind": "command",
        "signature": "project-governance api-review diff (--base <path> --current <path> | --base-ref <ref>) [--policy <path>] [--spec-dir <dir>] [--format markdown|json|spec]",
        "deprecated": false
      },
      "summary": "Diagnostic manifest/policy diff, Before/After renderer, and normalized governance-api-changes generator."
    },
    {
      "change": "added",
      "id": "cli:check:direct-base",
      "after": {
        "surface": "cli",
        "platform": "node",
        "kind": "command",
        "signature": "project-governance check --base-ref <ref> --candidate-ref <oid> --direct-base",
        "deprecated": false
      },
      "summary": "Enables exact direct two-dot comparison (without merge-base rewriting) for release checks."
    },
    {
      "change": "added",
      "id": "checker:builtin:public-api-review",
      "after": {
        "surface": "engine",
        "platform": "node",
        "kind": "export",
        "signature": "builtin: public-api-review (config/policies/public-api-review.yaml)",
        "deprecated": false
      },
      "summary": "Opt-in built-in checker verifying candidate-exact manifest freshness and approved-spec transition coverage."
    },
    {
      "change": "removed",
      "id": "export:host/v1:ApiSignoffStore",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "class",
        "signature": "export { ApiSignoffStore } from './api-signoff-store.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires local SQLite API sign-off store."
    },
    {
      "change": "removed",
      "id": "export:host/v1:apiSignoffSubject",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "function",
        "signature": "export { apiSignoffSubject } from './api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires local API sign-off subject builder."
    },
    {
      "change": "removed",
      "id": "export:host/v1:apiSignoffPredecessor",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "function",
        "signature": "export { apiSignoffPredecessor } from './api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires local API sign-off predecessor builder."
    },
    {
      "change": "removed",
      "id": "export:host/v1:ApiSignoffSubject",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "export type { ApiSignoffSubject } from './api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires ApiSignoffSubject type export."
    },
    {
      "change": "removed",
      "id": "export:host/v1:ApiSignoffReceipt",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "export type { ApiSignoffReceipt } from './api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires ApiSignoffReceipt type export."
    },
    {
      "change": "removed",
      "id": "export:host/v1:ApiSignoffLocator",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "export type { ApiSignoffLocator } from './api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires ApiSignoffLocator type export."
    },
    {
      "change": "removed",
      "id": "export:host/v1:ApiSignoffHostObservation",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "export type { ApiSignoffHostObservation } from './api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires ApiSignoffHostObservation type export."
    },
    {
      "change": "removed",
      "id": "export:host/v1:ApiSignoffPredecessor",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "export type { ApiSignoffPredecessor } from './api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires ApiSignoffPredecessor type export."
    },
    {
      "change": "removed",
      "id": "export:host/v1:apiSignoffSubjectDigest",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "function",
        "signature": "export { apiSignoffSubjectDigest } from './shared-api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires shared API sign-off subject digest helper."
    },
    {
      "change": "removed",
      "id": "export:host/v1:verifySharedApiSignoff",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "function",
        "signature": "export { verifySharedApiSignoff } from './shared-api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires shared remote API sign-off verifier."
    },
    {
      "change": "removed",
      "id": "export:host/v1:SharedApiSignoffQuery",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "export type { SharedApiSignoffQuery } from './shared-api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires SharedApiSignoffQuery type export."
    },
    {
      "change": "removed",
      "id": "export:host/v1:SharedApiSignoffReader",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "export type { SharedApiSignoffReader } from './shared-api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires SharedApiSignoffReader type export."
    },
    {
      "change": "removed",
      "id": "export:host/v1:SharedApiSignoffResult",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "export type { SharedApiSignoffResult } from './shared-api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires SharedApiSignoffResult type export."
    },
    {
      "change": "removed",
      "id": "export:host/v1:SharedApiSignoffSnapshot",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "export type { SharedApiSignoffSnapshot } from './shared-api-signoff.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires SharedApiSignoffSnapshot type export."
    },
    {
      "change": "removed",
      "id": "export:host/v1:specificationApprovalSnapshot",
      "before": {
        "surface": "host/v1",
        "platform": "typescript",
        "kind": "function",
        "signature": "export { specificationApprovalSnapshot } from './specification-approval-snapshot.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires legacy specification approval snapshot helper."
    },
    {
      "change": "removed",
      "id": "asset:host:api-signoff.mjs",
      "before": {
        "surface": "host-assets",
        "platform": "node",
        "kind": "export",
        "signature": "dist/engine/assets/host/api-signoff.mjs",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires legacy native API sign-off CLI host asset."
    },
    {
      "change": "removed",
      "id": "asset:host:api-review-page.mjs",
      "before": {
        "surface": "host-assets",
        "platform": "node",
        "kind": "export",
        "signature": "dist/engine/assets/host/api-review-page.mjs",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires legacy native HTML review page renderer host asset."
    },
    {
      "change": "removed",
      "id": "asset:host:api-review-window.swift",
      "before": {
        "surface": "host-assets",
        "platform": "swift",
        "kind": "export",
        "signature": "dist/engine/assets/host/api-review-window.swift",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): retires legacy macOS WebKit confirmation window host asset."
    },
    {
      "change": "changed",
      "id": "export:specification-api/v1:specificationPublicApiImpact",
      "before": {
        "surface": "specification-api/v1",
        "platform": "typescript",
        "kind": "function",
        "signature": "specificationPublicApiImpact(source: string): { kind: 'none'; markdown: string } | { kind: 'changed'; markdown: string; contractDigest: string }",
        "deprecated": false
      },
      "after": {
        "surface": "specification-api/v1",
        "platform": "typescript",
        "kind": "function",
        "signature": "specificationPublicApiImpact(source: string): { kind: 'none'; markdown: string } | { kind: 'changed'; markdown: string; changes: SpecApiChange[] }",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): replaces legacy SHA-256 contractDigest return field with structured changes."
    },
    {
      "change": "changed",
      "id": "export:specification-api/v1:SpecificationPublicApiImpact",
      "before": {
        "surface": "specification-api/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "type SpecificationPublicApiImpact = { kind: 'none'; markdown: string } | { kind: 'changed'; markdown: string; contractDigest: string }",
        "deprecated": false
      },
      "after": {
        "surface": "specification-api/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "type SpecificationPublicApiImpact = { kind: 'none'; markdown: string } | { kind: 'changed'; markdown: string; changes: SpecApiChange[] }",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): updates exported SpecificationPublicApiImpact union to match structured changes."
    },
    {
      "change": "added",
      "id": "export:specification-api/v1:SpecApiChange",
      "after": {
        "surface": "specification-api/v1",
        "platform": "typescript",
        "kind": "type",
        "signature": "export type { SpecApiChange } from './specification-authored-impact.ts'",
        "deprecated": false
      },
      "summary": "Phase 3 (5.0.0): exports structured SpecApiChange type alongside updated SpecificationPublicApiImpact."
    }
  ]
}
```

## Failure Cases

- **Uncovered or mismatched declaration:** manifest diff contains a change not reachable via exact
  canonical transitions in eligible approved specs (including parameter, `kind`, `surface`,
  `platform`, or `deprecated` drift). Advisory on `pre-commit`; halts on `pre-push`, `ci-pr`, and
  `release`.
- **Draft-only or prose-only historical spec:** symbol declared only in `status: draft`, or inside
  an untouched `governance-api-changes` block of a `status: current` spec edited only for prose
  typos. Treated as uncovered; draft specs are explicitly named as awaiting approval.
- **Stale manifest or dirty worktree:** `source_globs`, `extractor_paths`, or `manifest` changed
  without a matching fresh extraction on a verified clean worktree matching `candidate_ref`, or the
  extractor exited non-zero/timed out. Fails closed rather than trusting an empty manifest diff.
- **Policy weakening, extractor tampering, or baseline reset:** deleting or modifying
  `config/policies/public-api-review.yaml` or any file in `base.extractor_paths` without an
  approved `policy:public-api-review` transition, deleting/renaming an enrolled manifest, or
  supplying a worktree-only/restricted subject or missing comparison base at an enforcing stage
  halts fail-closed.
- **Malformed declarations or hidden fences:** invalid JSON, duplicate symbol IDs, wildcards,
  empty `changes`, or `governance-api-changes` placed inside HTML comments or `governance:notes`
  regions fails validation.

## Non-Goals

- Cryptographic confirmation popups, native WebKit windows, or manual button clicks.
- Local SQLite sign-off ledgers or remote API-decision approval ledgers.
- Byte-for-byte SHA-256 hashing of internal implementation or unit-test files.
- Language-specific AST extraction inside `project-governance` itself (each adopting repository
  supplies its own fast extractor emitting `public-api-manifest-v1`).
- Altering or removing central release verification (`verification-command.ts` or workflow staging).

## Acceptance Criteria

```governance-spec
{
  "version": 1,
  "criteria": [
    {
      "id": "R1",
      "claim": "One canonical PublicApiDeclaration shape (including policy kind and deterministic whitespace normalization) validates declaration-only manifests and produces deterministic added, changed, and removed diffs without hashing internal files.",
      "verification": "mechanical"
    },
    {
      "id": "R2",
      "claim": "Changed specifications enforce None. or caller prose, a fenced example, and valid governance-api-changes using the canonical before/after shape (permitting pending drafts while rejecting malformed or hidden declarations), preserve 4.12.0 legacy parser compatibility, and exclude status/updated frontmatter from specificationDefinitionDigest so specs close out cleanly without breaking plan proof.",
      "verification": "mechanical"
    },
    {
      "id": "R3",
      "claim": "Coverage enforces exact canonical transition matching and multi-PR/release chain composition across active approved specs, newly closed/edited current specs, and release-window transitions while refusing draft specs, untouched historical current specs, and prose-only edits.",
      "verification": "mechanical"
    },
    {
      "id": "R4",
      "claim": "Candidate-exact freshness verifies clean-worktree extractor output against candidate_ref (protecting both policy YAML and base.extractor_paths via the reserved policy:public-api-review symbol), supports direct two-dot release comparisons, skips extractor runs on advisory pre-commit, halts on pre-push/ci-pr/release, keeps --mode all advisory, and keeps empty diffs silent.",
      "verification": "mechanical"
    },
    {
      "id": "R5",
      "claim": "The api-review CLI (spec and diff with markdown/json/spec formats) and built-in checker produce grouped, Markdown-escaped Before/After output, normalized governance-api-changes generation, and concise inline before->after findings without extra report files.",
      "verification": "mechanical"
    },
    {
      "id": "R6",
      "claim": "The specification template and governed spec workflow skill instruct authors and operator-facing sessions (never delegated subagents) to generate normalized before/after API changes, present the formatted table in chat, mark approved only after explicit operator confirmation, and transition to current at merge/closeout.",
      "verification": "semantic"
    },
    {
      "id": "R7",
      "claim": "After external adopter cutover and cloud ledger removal complete, Phase 3 builds from clean dist output, removes all legacy local and shared API sign-off source modules, host scripts, native window assets, exports, tests, fixtures, and superseded docs while leaving untouched historical completed specs and their bound plans intact, and verifies zero legacy files or symbols remain.",
      "verification": "mechanical"
    }
  ]
}
```

## Verification Strategy

- **R1, R2, R3, R5:** Focused unit tests covering canonical `PublicApiDeclaration` diffing (including
  `policy`, `deprecated`, `kind`, and whitespace normalization), `specificationDefinitionDigest`
  invariance across `status`/`updated` lifecycle updates, exact transition matching, multi-PR and
  release-window `A -> B -> C` chain composition (including superseded/deleted specs inside a
  release window), prose-typo non-reactivation, hidden-comment/`governance:notes` rejection, legacy
  `./specification-api/v1` backward compatibility in 4.12.0, `api-review diff --format spec`
  generation, pipe-escaped Markdown rendering, and inline `before -> after` findings.
- **R4:** Integration tests covering `pre-commit` (fast advisory with zero extractor run),
  `pre-push`, `ci-pr`, direct two-dot `release` comparisons (`change-subject.ts`), dirty tracked
  worktree refusal, stale-manifest refusal on source-only edits, policy and `extractor_paths`
  tampering via `policy:public-api-review`, genuine initial baseline vs baseline-reset refusal,
  advisory `--mode all`, and packaged runtime proof.
- **R6:** Review of the updated specification template and `governed-spec-workflow` skill wording
  plus documentation pack validation.
- **R7:** Clean-build full test suite (`npm run build && npm run typecheck && npm test`),
  tarball content audit asserting zero legacy sign-off files in `dist/engine/**`, expanded symbol
  and reference audit, and full `verify-package.mjs` run preserving workflow staging and
  verification connector suites.

## Related Artifacts and Open Decisions

- Execution plan: indexed in [Execution Plans](../exec-plans/README.md) (`2026-12-16-public-api-review.md`)
- Supersedes upon Phase 3 completion: `api-signoff.md`, `shared-api-signoff.md`, and
  `spec-first-api-approval.md`.
- Open decisions: None — enforcement stages are fixed once enrolled (`pre-commit` fast advisory;
  `pre-push`, `ci-pr`, and `release` halt fail-closed).
