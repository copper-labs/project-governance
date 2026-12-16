---
id: exec-plan.public-api-review
title: Public API Review Implementation and Legacy Removal
type: exec-plan
status: active
owner: project-governance
created: 2026-12-16
updated: 2026-12-16
summary: Deliver candidate-exact, spec-driven public API review in 4.12.0 and remove all legacy API sign-off machinery cleanly in 5.0.0 after external adopter cutover.
---

# Public API Review Implementation and Legacy Removal

## Final State

Public API changes are declared once using one canonical before-and-after declaration shape in the
owning specification's `## Public API Impact` section, rendered directly in chat for operator
confirmation, and verified autonomously against candidate-exact declaration manifests across
commits, pushes, pull requests, and releases. Pure internal bug fixes pass silently, unspecced or
drifted public API changes halt at enforcing boundaries, central release verification stays intact,
and every legacy local and shared API sign-off module, host script, native window asset, test,
fixture, export, and superseded document is removed in `5.0.0` with zero stale artifacts in the
shipped archive.

Non-goals: retaining compatibility shims after cutover, adding confirmation popups or external
approval ledgers, hashing internal implementation files, or modifying central release verification
(`verification-command.ts` and workflow staging).

## Delivery and Binding Lifecycle

- Delivery: local-only (branch `codex/public-api-review-spec`; publication requires explicit authorization)
- Owning specification: [Public API Review](../../specs/public-api-review.md)
- Approval bootstrap and lifecycle: transitioning `docs/specs/public-api-review.md` from `draft` to
  `approved` prior to `4.12.0` works cleanly because this repository's source Git hooks are still
  Python-owned (`tools/run-source-governance.sh`) and do not enforce the compiled engine's legacy
  `Contract digest:` requirement. Once `B1` (`4.12.0`) implements lifecycle-invariant
  `specificationDefinitionDigest` (excluding `status` and `updated`), rebind this plan's bound
  specification digest **before** recording `B1.V` proof (retaining read-side acceptance of
  pre-`4.12.0` full-file digests so untouched historical completed/deferred plans keep valid
  proofs); `docs/specs/public-api-review.md` then transitions cleanly from `approved` to `current`
  at `B2.C` closeout without invalidating retained `plan-proof.ts` receipts. Keep this plan's file
  path (`docs/exec-plans/active/2026-12-16-public-api-review.md`, `status: active`) unchanged after
  `B1.V` proof is recorded and move only its index entry under `## Completed` in
  `docs/exec-plans/README.md` at `B2.C`.

## Machine Declaration

```governance-plan
{
  "version": 1,
  "specifications": [
    {
      "path": "docs/specs/public-api-review.md",
      "digest": "sha256:660ae3b99c840ffc1584b6cfb7d31e64bd47c351d4b19ee85bbf93bd3c16ad00",
      "criteria": ["R1", "R2", "R3", "R4", "R5", "R6", "R7"]
    }
  ],
  "batches": [
    {
      "id": "B1",
      "depends_on": [],
      "items": [
        {
          "id": "B1.I",
          "kind": "implementation",
          "criteria": [
            {"path": "docs/specs/public-api-review.md", "id": "R1"},
            {"path": "docs/specs/public-api-review.md", "id": "R2"},
            {"path": "docs/specs/public-api-review.md", "id": "R3"},
            {"path": "docs/specs/public-api-review.md", "id": "R4"},
            {"path": "docs/specs/public-api-review.md", "id": "R5"},
            {"path": "docs/specs/public-api-review.md", "id": "R6"}
          ]
        },
        {
          "id": "B1.V",
          "kind": "verification",
          "requires": ["B1.I"],
          "check": {"stage": "public-api-review-source", "packs": ["public-api-review-source"]}
        },
        {
          "id": "B1.C",
          "kind": "closeout",
          "requires": ["B1.I", "B1.V"]
        }
      ]
    },
    {
      "id": "B2",
      "depends_on": ["B1"],
      "items": [
        {
          "id": "B2.I",
          "kind": "implementation",
          "criteria": [
            {"path": "docs/specs/public-api-review.md", "id": "R7"}
          ]
        },
        {
          "id": "B2.V",
          "kind": "verification",
          "requires": ["B2.I"],
          "check": {"stage": "public-api-review-source", "packs": ["public-api-review-source"]}
        },
        {
          "id": "B2.C",
          "kind": "closeout",
          "requires": ["B2.I", "B2.V"]
        }
      ]
    }
  ]
}
```

## Batch B1 (Phase 1): Additive Spec-Driven Public API Review (`4.12.0`)

Ship the complete replacement engine as a strictly additive minor release (`4.12.0`) while keeping
`./specification-api/v1` and `./host/v1` 100% backward-compatible for in-flight adopters.

- Depends on: none
- Ownership: `components/engine/src/`, `components/engine/scripts/`, `components/engine/test/`, `src/project_governance_runtime/`, `package.json`
- Fixed decisions: [Public API Review](../../specs/public-api-review.md)
- Acceptance: R1–R6 proved via unit, hook, dirty-worktree, multi-PR composition, and packaged-archive checks.
- Review boundary: secondary independent QA review at B1 completion before tagging `4.12.0`.

### Planned Changes

1. **Canonical manifest & structural diff (`components/engine/src/public-api-manifest.ts`):**
   - Implement `PublicApiDeclaration` (`surface`, optional `platform`, `kind` including `policy`,
     `signature`, `deprecated`), deterministic whitespace normalization (`trim` and collapse
     consecutive whitespace), `public-api-manifest-v1` validation, and deterministic structural
     diffs (`added`, `changed`, `removed`) across every declaration field.
2. **Additive spec-impact parser & lifecycle-invariant digest (`components/engine/src/specification-authored-impact.ts`, `specification-contract.ts`, `delivery-notes.ts`, `checkers/document-links.ts`):**
   - Update `specificationDefinitionDigest` (`specification-contract.ts`) to exclude lifecycle-only
     frontmatter keys (`status`, `updated`) while still hashing all normative frontmatter, body,
     `governance-spec` criteria, and `governance-api-changes` so `4.12.0+` specs transition
     `approved -> current` at closeout without breaking retained `plan-proof.ts` receipts. Preserve
     immutable pre-`4.12.0` proof records by accepting either the lifecycle-invariant digest OR the
     legacy full normalized-delivery-notes digest inside `validateSpecificationReferences` (while
     new `implementation-plan inspect` bindings emit strictly the lifecycle-invariant digest).
   - Extend `delivery-notes.ts` (`normalizedDeliveryNotes`) to reject hidden `governance-api-changes`
     fences inside delivery-note commentary regions (matching `governance-plan` and `governance-spec`).
   - Parse closed `governance-api-changes` JSON blocks using canonical `PublicApiDeclaration`
     `before`/`after` entries; reject malformed, duplicate, wildcard, or hidden declarations.
   - Keep `status: draft` pending allowance while failing invalid blocks; require `None.` or a
     complete valid declaration on non-`draft` changed specs; skip whole-repo `--mode all` debt.
   - Preserve existing `./specification-api/v1` (`specificationPublicApiImpact` returning
     `markdown` and `contractDigest`) untouched for legacy callers throughout `4.12.0`.
3. **Transition matcher, chain composer & Before/After renderer (`components/engine/src/public-api-review.ts`):**
   - Collect eligible transitions from active `status: approved` specs, newly closed/edited
     `status: current` specs, and (on `release`) transitions that reached `approved` or `current`
     at any commit along `base..candidate` even if superseded or deleted later in the window
     (refusing `draft`, historical `current`, and prose-only typo edits on `pre-push`/`ci-pr`).
   - Verify exact canonical transition reachability (`baseVal -> ... -> currentVal`) supporting
     single-PR, multi-PR partial delivery, and release-window `A -> B -> C` aggregation.
   - Format pipe-escaped, grouped Markdown tables (**Removed (Breaking)**, **Changed**, **Added**,
     omitting empty groups), JSON output, and normalized `governance-api-changes` blocks (`--format spec`).
4. **Extractor contract, policy self-protection & built-in checker (`components/engine/src/checkers/public-api-review.ts`, `builtin-checks.ts`, `change-subject.ts`, `check-run.ts`, `api-review-command.ts`, `cli.ts`, `package.json`):**
   - Add `project-governance api-review spec` (pure chat-ready renderer) and `api-review diff`
     (`--base/--current` or `--base-ref` + optional `--policy`, `--format markdown|json|spec`
     generating normalized manifest and `policy:public-api-review` blocks).
   - Add explicit direct two-dot comparison (`--direct-base`) in `change-subject.ts` for `release`
     comparisons across diverged release branches.
   - Wire opt-in built-in checker `public-api-review` with `run_when: always` and silent no-op when
     unconfigured (default policy/schema under `src/project_governance_runtime/defaults/`).
   - Enforce the clean worktree invariant (zero tracked or untracked divergences under monitored
     paths) at enforcing stages (`pre-push`, `ci-pr`, `release`) so the declared `extractor` runs
     at repo root with warm dependencies (`--candidate-ref <oid>`, bounded `timeout_seconds`),
     synthesize reserved symbol `policy:public-api-review` with a compact digest summary covering
     both policy YAML and SHA-256 digests of `base.extractor_paths`, skip running the extractor on
     advisory `pre-commit`, keep `pre-pr` focused on narrative checks, keep `--mode all` advisory,
     and emit concise inline `before -> after` findings without extra report files.
   - Update `package.json` `build` script to clean `dist/engine` and `dist/harness` before `tsc`.
5. **Templates, skills & proof (`src/project_governance_runtime/assets/skills/`, `components/engine/test/`, `components/engine/scripts/verify-package.mjs`):**
   - Update `specification-template.md`, `implementation-plan-template.md`, and
     `governed-spec-workflow/SKILL.md` so operator-facing sessions (never delegated subagents)
     generate normalized `governance-api-changes` blocks, present the Before/After chat table,
     mark `approved` only after explicit confirmation, and transition to `current` at closeout.
   - Add unit tests (`public-api-review.test.ts`, expanded `specification-api-impact.test.ts`,
     `specification-contract.test.ts`) and a `publicApiReview` suite in `verify-package.mjs`.

| Trigger | Exact command | Affected scope and claim | Rerun only when |
| --- | --- | --- | --- |
| B1 focused unit proof | `npm run build && npm run typecheck && node --test components/engine/test/public-api-review.test.ts components/engine/test/specification-api-impact.test.ts components/engine/test/specification-contract.test.ts components/engine/test/delivery-notes.test.ts components/engine/test/plan-history.test.ts components/engine/test/document-links.test.ts components/engine/test/git-hooks.test.ts` | Canonical diff, lifecycle-invariant digest + pre-4.12 historical acceptance, parser, chain composition, clean-worktree extractor, `policy:public-api-review`, legacy v1 compatibility (R1–R5) | B1 source or test edits |
| B1 full suite & packaged release proof | `npm test && OUT=$(mktemp -d) && npm run pack:engine -- "$OUT" && ARCHIVE=$(find "$OUT" -maxdepth 1 -name 'organta-project-governance-*.tgz' | head -n 1) && test -f "$ARCHIVE" && node components/engine/scripts/verify-package.mjs "$ARCHIVE" .` | Full engine/harness test suite and full installed-archive proof before cutting `4.12.0` (covers `change-subject.ts`, `check-run.ts`, `specification-contract.ts`, `publicApiReview`, `apiSignoff`, and clean `dist` build) | Pre-release `4.12.0` qualification |
| B1 compiled native check proof | `node dist/engine/src/cli.js check --summary --stage pre-push --mode impacted --base-ref "${GOVERNANCE_BASE_REF:-4.11.13}" --implementation-plan docs/exec-plans/active/2026-12-16-public-api-review.md --batch B1` | Produces original native check receipt required by `plan-progress.ts` for `B1.V` | Pre-publication edits |
| B1 source hooks | `tools/run-source-governance.sh check --summary --stage pre-push --mode impacted --base-ref "${GOVERNANCE_BASE_REF:-4.11.13}"` | Repo hooks, docs, maintainability, secrets | Pre-publication edits |

<!-- governance:item B1.I -->
- [x] Implement canonical manifest/diff, lifecycle-invariant spec digest, additive spec parser, transition chain matcher, `api-review` CLI (`--format spec`), clean-worktree extractor & `policy:public-api-review` protection, two-dot release base, clean `dist` build, templates/skills, and focused tests.
<!-- governance:evidence B1.I -->[{"kind":"caller-declaration","request":{"expected_digest":"sha256:a3e52e35dffd5309ecaddc636dcd0b3dfce6e4808f62609564748b7d70d3eae9","id":"B1.I","completed":true}}]<!-- /governance:evidence -->
<!-- governance:item B1.V -->
- [x] Run B1 unit, packaged-runtime, compiled native `check` proof, and source pre-push verification plus independent QA review; publish `4.12.0` once authorized.
<!-- governance:evidence B1.V -->[{"kind":"native-check","run_id":"de118471-99a7-46b6-abbe-4fb6376997ec","result_digest":"sha256:49819cc5d746863538c72f58d6f81d786d9dcc30793bf4a80ee04edf853f7fd9","subject_digest":"sha256:4ce2ac780a281ca84d68bbf8798bc077b6dc6a7e430e7afac8ad408f0df067f1","stage":"public-api-review-source","packs":["public-api-review-source"],"declaration_digest":"sha256:bea488603c179225225b76dd3b7f9280d7a470575ff8adb4be720033133b1e5b","task_id":null,"task_revision":null,"limits":"Executed declared checks; built-in claims use the original check-run result. Product acceptance and current candidate freshness remain separate.","request":{"expected_digest":"sha256:a3e52e35dffd5309ecaddc636dcd0b3dfce6e4808f62609564748b7d70d3eae9","id":"B1.V","completed":true,"run_id":"de118471-99a7-46b6-abbe-4fb6376997ec"}}]<!-- /governance:evidence -->
<!-- governance:item B1.C -->
- [x] Complete B1 closeout and release notes for `4.12.0`.
<!-- governance:evidence B1.C -->[{"kind":"caller-declaration","request":{"expected_digest":"sha256:a3e52e35dffd5309ecaddc636dcd0b3dfce6e4808f62609564748b7d70d3eae9","id":"B1.C","completed":true}}]<!-- /governance:evidence -->

<!-- governance:notes B1-progress -->
Current/next: B1 implemented, Astra 6.3 Round 5 passed (0 critical/high), full engine/harness/packaged suites passed, and 4.12.0 release qualified for authorized publication.
<!-- /governance:notes B1-progress -->

## External Adopter Cutover Checkpoint (Between B1 and B2)

Adopter migration, adopter identities, and cutover receipts stay outside this repository
(`AGENTS.md`). Do **not** begin `B2` until the operator confirms:

1. External adopters have migrated to `4.12.0` and retired all callers of legacy `./host/v1`
   sign-off exports and legacy `Contract digest:` parsers, with end-to-end proof across three
   journeys: internal bug fix passes silently, spec-approved feature ships autonomously, and
   unspecced/drifted public API change halts cleanly with the Before/After diff.
2. Adopting cloud verification backends have completed External Blueprint **Step 2a** (retiring
   legacy multi-contract API-decision ledger keys while still on `4.12.0`, decoupled from
   `5.0.0`'s experimental project descriptor adoption in Step 2b so there is zero sequencing cycle).

`B2` ships in the `5.0.0` major release alongside Project-Agnostic Verification so hosts perform a
single coordinated major upgrade.

## Batch B2 (Phase 3): Complete Legacy Removal and Clean Release (`5.0.0`)

Once external cutover is confirmed, remove every legacy local and shared API sign-off artifact from
this repository and verify zero legacy files or symbols remain in the clean-built `5.0.0` archive.

- Depends on: B1 (`4.12.0`) + operator confirmation of External Adopter Cutover Checkpoint (including cloud verifier ledger retirement)
- Ownership: `components/engine/`, `docs/`, `package.json`
- Acceptance: R7 verified via clean build, full test suite, tarball absence check, expanded symbol/reference audit, compiled native check proof, and full `verify-package.mjs` proof.

### Complete Legacy Removal & Migration Inventory

1. **Delete legacy engine modules:**
   - `components/engine/src/api-signoff.ts`
   - `components/engine/src/api-signoff-store.ts`
   - `components/engine/src/shared-api-signoff.ts`
   - `components/engine/src/specification-approval-snapshot.ts`
2. **Delete legacy host scripts and native window:**
   - `components/engine/scripts/api-signoff.mjs`
   - `components/engine/scripts/api-review-page.mjs`
   - `components/engine/scripts/api-review-window.swift`
3. **Delete legacy tests and fixtures:**
   - `components/engine/test/api-signoff.test.ts`
   - `components/engine/test/shared-api-signoff.test.ts`
   - `components/engine/test/fixtures/api-signoff-preview3.json`
   - `components/engine/scripts/api-signoff.test.mjs`
   - `components/engine/scripts/api-review-page.test.mjs`
4. **Update active wiring, tests & package boundaries:**
   - Remove `ApiSignoffStore`, `apiSignoffSubject`, `apiSignoffPredecessor`,
     `apiSignoffSubjectDigest`, `verifySharedApiSignoff`, `specificationApprovalSnapshot`, and
     their types from `components/engine/src/host-api-v1.ts`.
   - Remove `api-signoff.mjs`, `api-review-page.mjs`, and `api-review-window.swift` from
     `components/engine/scripts/package-assets.mjs`.
   - In `components/engine/scripts/verify-package.mjs`: remove the `apiSignoff` suite registration
     and legacy `Contract digest:` / host sign-off assertions inside `verifyCoreSurface`, re-home
     the staging parent-package preservation assertion (`beforeStaging` vs `pkg/package.json`)
     directly into the `staging` suite so it is preserved, and keep `staging`, `workflowBinding`,
     and `verification-command.ts` intact.
   - Remove the transitional `Contract digest:` branch from `specification-authored-impact.ts`,
     update `specification-api-impact.ts` (`./specification-api/v1`) to export `SpecApiChange`
     alongside structured `changes`, and update `components/engine/test/specification-api-impact.test.ts`.
5. **Retire superseded docs while preserving untouched historical completed specs:**
   - Remove superseded specs (`docs/specs/api-signoff.md`, `docs/specs/shared-api-signoff.md`,
     `docs/specs/spec-first-api-approval.md`) and 4 legacy active execution plans
     (`2026-11-08-api-signoff-restoration.md`, `2026-11-09-api-review-page.md`,
     `2026-11-30-shared-api-signoff.md`, `2026-11-30-spec-first-api-approval.md`).
   - Clean up legacy entries in `docs/specs/README.md`, `docs/exec-plans/README.md`, and
     `docs/index.md`.
   - Leave untouched historical completed specs carrying old `Contract digest:` lines unmodified so
     their completed plans' retained verification digests remain valid; `document-links.ts` enforces
     `governance-api-changes` only when a spec is deliberately edited in future work.
   - At `B2.C` closeout, transition `docs/specs/public-api-review.md` cleanly from `approved` to
     `current` (preserving its bound digest via lifecycle-invariant `specificationDefinitionDigest`)
     and move only this plan's index entry under `## Completed` in `docs/exec-plans/README.md` so
     `plan-proof.ts` retains exact snapshot lookup for both `B1.V` and `B2.V`.

| Trigger | Exact command | Affected scope and claim | Rerun only when |
| --- | --- | --- | --- |
| B2 deletions complete | `npm run build && npm run typecheck && npm test` | Clean-dist rebuild plus full engine, continuity, script, and cowork suites (R7) | Any cleanup edit |
| B2 archive & reference audit | `OUT=$(mktemp -d) && npm run pack:engine -- "$OUT" && ARCHIVE=$(find "$OUT" -maxdepth 1 -name 'organta-project-governance-*.tgz' | head -n 1) && test -f "$ARCHIVE" && ENTRIES=$(tar -tzf "$ARCHIVE") && node -e 'if (/api-signoff|api-review-page|api-review-window|shared-api-signoff|specification-approval-snapshot/.test(process.argv[1])) process.exit(1);' "$ENTRIES" && { RC=0; grep -rqnE "api-signoff|api-review-page|api-review-window|shared-api-signoff|specification-approval-snapshot|apiSignoff|ApiSignoff|contractDigest|Contract digest" components/ src/ package.json docs/specs/README.md docs/exec-plans/README.md docs/index.md || RC=$?; test "$RC" -eq 1; }` | Exact freshly packed tarball readable, zero legacy files inside archive, and isolated grep exit-1 verification covering all legacy filenames and symbols (R7) | Any cleanup edit |
| B2 full packaged proof | `node components/engine/scripts/verify-package.mjs "$ARCHIVE" .` | All remaining packaged verification suites including workflow staging and verification connector (R7) | Archive or asset edits |
| B2 compiled native check proof | `node dist/engine/src/cli.js check --summary --stage pre-push --mode impacted --base-ref "${GOVERNANCE_BASE_REF:-4.12.0}" --implementation-plan docs/exec-plans/active/2026-12-16-public-api-review.md --batch B2` | Produces original native check receipt required by `plan-progress.ts` for `B2.V` (R7) | Pre-publication edits |
| B2 source hooks | `tools/run-source-governance.sh check --summary --stage pre-push --mode impacted --base-ref "${GOVERNANCE_BASE_REF:-4.12.0}"` | Repo hooks, docs, maintainability, secrets | Pre-publication edits |

<!-- governance:item B2.I -->
- [ ] Delete all legacy API sign-off source files, host scripts, native window assets, exports, tests, fixtures, fallbacks, and superseded docs while preserving untouched historical specs.
<!-- governance:evidence B2.I -->[]<!-- /governance:evidence -->
<!-- governance:item B2.V -->
- [ ] Verify clean build, full test suite, fresh-archive absence check, scoped reference audit, full packaged verification, and independent QA review; publish `5.0.0` once authorized.
<!-- governance:evidence B2.V -->[]<!-- /governance:evidence -->
<!-- governance:item B2.C -->
- [ ] Complete B2 closeout and move this plan's index entry to Completed in `docs/exec-plans/README.md` without invalidating retained proof.
<!-- governance:evidence B2.C -->[]<!-- /governance:evidence -->

<!-- governance:notes B2-progress -->
Current/next: Blocked on B1 completion and operator confirmation of External Adopter Cutover Checkpoint.
<!-- /governance:notes B2-progress -->

## Stable-Candidate Proof

For both `4.12.0` (`B1`) and `5.0.0` (`B2`), execute clean-dist package building, isolated
`verify-package.mjs` verification, source pre-push hooks, independent secondary QA review, and
byte-and-checksum asset readback verification upon authorized publication.

## Rollback

- Roll back runtime version and repository policy configuration together to the previously verified
  release pin and commit; never weaken or delete an enrolled policy file in-place to bypass a check.
- Never reintroduce compatibility shims or dual-authority sign-off paths; Git history preserves
  removed implementation.
