---
id: exec-plan.project-agnostic-verification
title: Project-Agnostic Verification and Turnkey Onboarding Plan
type: exec-plan
status: active
owner: project-governance
created: 2026-12-16
updated: 2026-12-16
summary: Replace the compiled-in connector pin with a root-owned cross-platform trust registry, ship the root-anchored host provisioner and experimental project descriptor schema in 5.0.0, and document the companion multi-project cloud refactor.
---

# Project-Agnostic Verification and Turnkey Onboarding Plan

## Final State

**In-repository engine readiness (`B1`, targeting `5.0.0` alongside Public API Review `B2`):**
`@organta/project-governance` authenticates developer and protected verification connectors strictly
from a root-owned macOS/Linux trust root outside every checkout (zero compiled-in `releasePin`),
enforces single-read TOCTOU-free verification of separate `executableSha256` and `configSha256`
pins, ships the root-anchored administrator `verification-provision.mjs` host asset and strictly
offline `doctor --capability verify`, exports the experimental descriptor validator at
`@organta/project-governance/verification-project/experimental` backed by one canonical JSON
Schema, and proves dual-project routing and lane isolation in a clean temporary install.

**External cloud onboarding readiness (outside this repository):** Adopting infrastructure
repositories adopt the `verification-project` schema, partition cloud storage by `<projectId>`,
bind token-broker authorization to `(projectId, repositoryId, installationId, operationScope)`,
retire legacy multi-contract API-decision ledger keys, update both local connectors to read
verified in-memory `config`, and prove end-to-end onboarding on a greenfield repository (including
active task binding for protected release verification) before stabilizing the schema as `v1`.

Non-goals: bundling cloud SDKs or CDK stacks inside `@organta/project-governance`, freezing a
permanent `v1` project descriptor before greenfield proof, supporting forks or custom SSH host
aliases, or weakening developer-versus-protected lane separation.

## Delivery, Prerequisite, and Binding Lifecycle

- Delivery: local-only (staged locally; publication requires explicit authorization)
- Target release: `5.0.0` (co-shipped with Public API Review Batch `B2` so developer hosts perform
  one coordinated major migration)
- Owning specification: [Project-Agnostic Verification and Turnkey Onboarding](../../specs/project-agnostic-verification.md)
- Sequencing prerequisite: sequenced strictly after [Public API Review](../../specs/public-api-review.md)
  Batch `B1` (`4.12.0`), which enables `governance-api-changes` approval and lifecycle-invariant
  `specificationDefinitionDigest` (excluding `status` and `updated`).
- Binding discipline: once `4.12.0` lands and the operator approves this specification, set
  `status: approved` and proceed through `B1.I` -> `B1.V` -> `B1.C`; at `B1.C` closeout, transition
  the specification cleanly from `approved` to `current` (digest unchanged) and move only this
  plan's index entry under `## Completed` in `docs/exec-plans/README.md` while keeping the plan
  file at its original path.

## Machine Declaration

```governance-plan
{
  "version": 1,
  "specifications": [
    {
      "path": "docs/specs/project-agnostic-verification.md",
      "digest": "sha256:defe6f7dd5f95f43ee21270466f86a1fc86b24d1c0c37a87af8b7a0b0df1c8c8",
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
            {"path": "docs/specs/project-agnostic-verification.md", "id": "R1"},
            {"path": "docs/specs/project-agnostic-verification.md", "id": "R2"},
            {"path": "docs/specs/project-agnostic-verification.md", "id": "R3"},
            {"path": "docs/specs/project-agnostic-verification.md", "id": "R4"},
            {"path": "docs/specs/project-agnostic-verification.md", "id": "R5"},
            {"path": "docs/specs/project-agnostic-verification.md", "id": "R6"},
            {"path": "docs/specs/project-agnostic-verification.md", "id": "R7"}
          ]
        },
        {
          "id": "B1.V",
          "kind": "verification",
          "requires": ["B1.I"],
          "check": {"stage": "pre-push", "packs": ["documentation", "maintainability"]}
        },
        {
          "id": "B1.C",
          "kind": "closeout",
          "requires": ["B1.I", "B1.V"]
        }
      ]
    }
  ]
}
```

## Batch B1 (`5.0.0`): Cross-Platform Multi-Project Verification Engine & Experimental Schema

Deliver the root-owned multi-project registry, shared host-file reader, root-anchored host
provisioning entry, strictly offline doctor, packaged experimental `verification-project` schema
and validator, and clean-install verification suite inside `@organta/project-governance` (`5.0.0`).

- Depends on: Public API Review `B1` (`4.12.0`)
- Ownership: `components/engine/src/`, `components/engine/scripts/`, `components/engine/test/`, `src/project_governance_runtime/`, `package.json`, `docs/guides/`
- Fixed decisions: [Project-Agnostic Verification and Turnkey Onboarding](../../specs/project-agnostic-verification.md)
- Acceptance: R1–R7 proved across unit tests (including `release-verification.test.ts`), pin-absence audit, compiled native `check` proof, installed-archive import proof, and registered `verification` packaged suite.

### Planned Changes

1. **Shared host-file reader & cross-platform ownership guards (`components/engine/src/verification-host-files.ts`, `verification-registration.ts`, `verification-user-cli.ts`):**
   - Extract one shared bounded host-file reader enforcing canonical `realpath`, bounded parent
     traversal to `/` (`uid === 0`, `(mode & 0o022) === 0`, no symlinks, explicit `0755`
     directories under `<host-base>`), `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` single-read
     verification, canonical `sha256:<64-lowercase-hex>` verification matching `fileDigest()` in
     `core.ts`, macOS `/bin/ls -lde` Darwin ACL checks, and Linux POSIX `acl(5)` mode-mask checks
     (no external `getfacl` binary required on minimal containers).
   - Remove the compiled-in `releasePin` constant from `verification-user-cli.ts`.
   - Use one canonical root-owned `<host-base>` (`/Library/ProjectGovernance` on macOS;
     `/etc/project-governance` on Linux) for both `<host-base>/verification/providers.json`
     (`version: 2`, with separate `executableSha256` and `configSha256` pins read once into memory)
     and `<host-base>/registrations/<sha256(workspace)>/verification.json`.
   - Preserve v1 8-field `verification.json` unchanged at that single registration path and add
     strict v2 11-field `verification.json` (adding immutable content-addressed `executable` under
     `<host-base>/verification/connectors/<64-hex>` plus `config` and `configSha256`) alongside
     corrupt-registration fallback blocking.
   - Expose an explicit test-only trust seam injecting BOTH the test base directory AND trusted
     `uid` (never an ambient production env var or `HOME` lookup) so automated unit and packaged
     tests verify ownership checks cleanly without `sudo` or touching real system directories.
2. **Origin normalization, binding enforcement & in-memory `config` wire passing (`components/engine/src/verification-origin.ts`, `verification-command.ts`, `verification-developer.ts`, `verification-transport.ts`):**
   - Read local origins via `git config --local --no-includes --null --get-all remote.origin.url`
     (plus linked-worktree override checks), supporting 2+ path segments (`owner/repo` and
     subgroups) and rejecting conflicting/credentialed/non-standard-port URLs, SSH aliases, and
     forks.
   - Enforce `reply.project === entry.project` and case-insensitive canonical repository equality
     against `providers.json` while preserving `reply.repository` verbatim for downstream developer
     receipt comparisons (`verification-developer.ts:24`).
   - Preserve exact v1 stdin/FD3 payloads when `config` is absent; attach the already-verified
     in-memory `config` JSON object when pinned so connectors never reopen mutable config paths.
   - Refactor `doctor --capability verify` to verify trust root, permissions/Darwin ACLs, origin
     match, and SHA-256 pins for both protected and developer lanes strictly offline with zero
     connector child process spawns while allowing read-only Git and macOS ACL checks.
3. **Root-anchored self-contained host provisioning entry (`components/engine/scripts/verification-provision.mjs`, `components/engine/scripts/package-assets.mjs`):**
   - Package `verification-provision.mjs` under `dist/engine/assets/host/` as a **single
     self-contained Node ESM script importing strictly `node:` built-ins** (zero imports from
     engine packages, `.governance/runtime/**`, or `loadHost`, verified by a mechanical unit test)
     for administrator installation into root-owned `<host-base>/host/verification-provision.mjs`
     (`0555`).
   - Require startup self-anchor verification of BOTH `import.meta.url` and `process.execPath`
     through the shared root-owned host-file reader (refusing immediately if invoked from
     `.governance/runtime/**` or any non-root/writable tree).
   - Support `enroll-developer`, `enroll-protected`, `revoke-developer`, and `revoke-protected`;
     require explicit `--expected-sha256 sha256:<64-lowercase-hex>` (and
     `--expected-config-sha256 sha256:<64-lowercase-hex>` when configuring), reject files inside
     Git checkouts, install verified immutable content-addressed connectors into
     `<host-base>/verification/connectors/<64-hex>` (`0555`, never overwritten in place) and
     configs (`0644`, directories `0755`), and serialize `providers.json` writes with lockfile +
     temp-file + `fsync` + atomic `rename`.
4. **Canonical schema & experimental export (`src/project_governance_runtime/defaults/verification-project.schema.json`, `components/engine/src/verification-project.ts`, `package.json`):**
   - Ship one canonical JSON Schema and `parseVerificationProject` enforcing all cross-field rules
     (0 or 1 `developerDefault`, defined `requiredGroups`, project-scoped `secretRef` regex
     `^release-verification/projects/<projectId>/[a-z0-9][a-z0-9/_-]{0,127}$`, safe runners,
     timeouts `1..25` minutes preserving headroom below `verification-transport.ts:47`'s 30-minute
     deadline).
   - Expose `@organta/project-governance/verification-project/experimental` in `package.json`
     `exports` and bundle the schema in `package-assets.mjs` (deferred from permanent `v1` until
     proven on a greenfield repo in external blueprint step 6).
5. **Onboarding guide, superseded spec disposition, tests & packaged suite (`docs/guides/turnkey-verification-onboarding.md`, `docs/specs/user-local-verification-cli.md`, `src/project_governance_runtime/assets/skills/release-verification/SKILL.md`, `components/engine/test/`, `components/engine/scripts/verify-package.mjs`, `verify-suite.mjs`):**
   - Update onboarding documentation clearly distinguishing local engine readiness, developer
     receipts, protected task prerequisites, non-root Linux CI container execution, platform-specific
     root-owned Node paths (`/Library/ProjectGovernance/bin/node` on macOS, `/usr/bin/node` on
     Linux), provisioner checksum verification, and external cloud deployment.
   - Mark `docs/specs/user-local-verification-cli.md` as `superseded` (pointing to
     `project-agnostic-verification.md`) when `5.0.0` retires the compiled `releasePin` and
     user-local `connector.cjs` path.
   - Extend `components/engine/test/release-verification.test.ts` and add
     `components/engine/test/verification-project-agnostic.test.ts` covering all R1–R6 invariants
     (including self-anchor rejection, zero non-`node:` import audit on `verification-provision.mjs`,
     mixed-case/subgroup binding replies, and test-seam `uid` enforcement).
   - Register and dispatch a `verification` suite in `verify-package.mjs` (and `verify-suite.mjs`)
     proving clean-install enrollment via the test seam, dual-project routing, lane isolation,
     offline doctor, and `@organta/project-governance/verification-project/experimental` import from
     the installed archive.

| Trigger | Exact command | Affected scope and claim | Rerun only when |
| --- | --- | --- | --- |
| B1 implementation complete | `npm run build && npm run typecheck && node --test components/engine/test/release-verification.test.ts components/engine/test/verification-project-agnostic.test.ts` | Shared host reader, Darwin ACL + Linux mode mask, multi-project + subgroup routing, mixed-case binding check, self-anchored provisioner, v1/v2 wire, offline doctor, experimental schema validator (R1–R6) | Verification source or test edits |
| B1 no hardcoded pin audit | `{ RC=0; grep -rn "releasePin" components/engine/src/ || RC=$?; test "$RC" -eq 1; }` | Confirms zero compiled-in connector pin remains (R1) | Verification source edits |
| B1 packaged proof | `OUT=$(mktemp -d) && npm run pack:engine -- "$OUT" && ARCHIVE=$(find "$OUT" -maxdepth 1 -name 'organta-project-governance-*.tgz' | head -n 1) && test -f "$ARCHIVE" && node components/engine/scripts/verify-package.mjs "$ARCHIVE" . --suites staging,verification,installedLint` | Installed archive verification suite, host provisioner asset, and `./verification-project/experimental` import (R4, R6) | Package or verification edits |
| B1 compiled native check proof | `node dist/engine/src/cli.js check --summary --stage pre-push --mode impacted --base-ref "${GOVERNANCE_BASE_REF:-4.12.0}" --implementation-plan docs/exec-plans/active/2026-12-16-project-agnostic-verification.md --batch B1` | Produces original native check receipt required by `plan-proof.ts` for `B1.V` scoped cleanly after `4.12.0` (R7) | Pre-publication edits |
| B1 source hooks | `tools/run-source-governance.sh check --summary --stage pre-push --mode impacted --base-ref "${GOVERNANCE_BASE_REF:-4.12.0}"` | Retained Python source hook validation on repository checkout scoped cleanly after `4.12.0` | Pre-publication edits |

<!-- governance:item B1.I -->
- [ ] Implement shared host-file reader, root-owned multi-project registry, origin/subgroup routing, offline doctor, root-anchored `verification-provision.mjs`, experimental `verification-project` schema/export, onboarding docs, and verification test/package suites.
<!-- governance:evidence B1.I -->[]<!-- /governance:evidence -->
<!-- governance:item B1.V -->
- [ ] Run B1 unit, pin-absence, packaged `verification` suite, compiled native `check` proof, source pre-push hooks, and independent QA review.
<!-- governance:evidence B1.V -->[]<!-- /governance:evidence -->
<!-- governance:item B1.C -->
- [ ] Complete B1 closeout, transition specification to `current`, and move this plan's index entry to Completed in `docs/exec-plans/README.md` while keeping the file at its original path.
<!-- governance:evidence B1.C -->[]<!-- /governance:evidence -->

<!-- governance:notes B1-progress -->
Current/next: Passed Fable 5.2 Round 2 (zero critical or high issues) and closed all minor polish notes (P1 single-file node:-only self-contained provisioner, P2 macOS/Linux host Node paths + checksum step, P3 user-local-verification-cli.md superseded disposition, X1 non-cyclic Step 2a/2b sequencing); ready for operator approval.
<!-- /governance:notes B1-progress -->

## Companion External Infrastructure Refactor Blueprint (Outside This Repository)

Cloud infrastructure code, deployment stacks, and contributor rosters live in their owning
infrastructure repository (`AGENTS.md`). Generalizing an adopting cloud verification deployment
follows six clean steps outside this checkout (with Step 2a decoupled onto `4.12.0` so Public API
Review `B2` legacy removal has zero cyclic dependency on `5.0.0`):

1. **Parameterize deployment configuration:** Supply stack prefix, cloud account, region, evidence
   bucket name, and workforce roster path via deployment parameters instead of hardcoded constants.
2. **Split policy migration cleanly across `4.12.0` and `5.0.0` (zero cycle):**
   - **Step 2a (on `4.12.0`, prerequisite for Public API Review `B2`):** Retire legacy
     multi-contract API-decision ledger keys from the cloud verifier while keeping existing check
     selection intact, unblocking `5.0.0` legacy sign-off removal.
   - **Step 2b (with `5.0.0` RC / release):** Adopt
     `@organta/project-governance/verification-project/experimental` to load each enrolled
     project's repository ID, check recipes, developer default check, and reporting settings from
     `projects/<projectId>/policy/active.json`, removing legacy single-repo constants. Always
     include at least one always-applicable baseline/classification check row (for example,
     `changes`) in frozen plans when path-filtered required groups are `unaffected` so `accepted`
     observations remain compatible with `verification-response.ts` (and generalize subgroup
     `repository` path handling before stabilizing `v1`).
3. **Partition storage and IAM by `<projectId>`:** Scope policies, PR pointers, frozen plans,
   contributor submissions, accepted receipts, and developer receipts under `<projectId>` prefixes
   with least-privilege per-project contributor grants.
4. **Enforce OS build isolation and per-project broker authorization:** Keep protected builds
   strictly inside an unprivileged build OS account with zero credential/broker/evidence access;
   bind Git host token-broker authorization to `(projectId, repositoryId, installationId, operationScope)`
   from the deployed project registry rather than a shared caller ARN alone.
5. **Switch both local connectors to verified in-memory `config`:** Read endpoint, bucket, region,
   auth profile, canonical repository, and build account from the `config` object delivered over
   FD3 / stdin (verified against `configSha256` by Governance) — eliminating hardcoded accounts,
   endpoints, and repository regexes in connector code.
6. **Verify turnkey onboarding on a greenfield repository:** Enroll a brand-new project using only
   a `verification-project` descriptor, roster entry, and root-anchored
   `verification-provision.mjs`, proving passing developer receipts, task-scoped protected release
   proof with complete frozen-plan readback, cross-machine receipt reuse, and automated PR Check
   reporting with zero code edits to Governance or the verifier service. Promote the descriptor
   schema from `experimental` to `v1` only after greenfield proof passes.

## Migration and Rollback

- **Existing protected macOS installations (`verification.json` v1):** Continue working with zero
  re-enrollment required across `4.11.x` and `5.0.0`.
- **Upgrading to protected `verification.json` v2 and rollback:** A v2 (11-field) registration at
  `<host-base>/registrations/<sha256(workspace)>/verification.json` fails closed on `4.11.x`
  (which requires strictly 8 fields and a sibling `connector`). Rolling a host back from `5.0.0`
  to `4.11.x` after adopting v2 therefore requires re-enrolling the v1 registration (or removing
  the v2 registration before downgrading).
- **Existing macOS developer installations:** When upgrading to `5.0.0`, administrators install
  `<host-base>/host/verification-provision.mjs` and run `enroll-developer` once per project to
  move from the legacy user-writable `connector.cjs` into the root-owned multi-project
  `providers.json` registry. Rolling back to `4.11.x` reverts the developer lane to the prior
  runtime's compiled pin and user-local path without altering the root-owned registry.
- **Digest conventions:** All host file pins (`sha256`, `executableSha256`, `configSha256`) and
  protocol/evidence digests (`planDigest`, `recipeDigest`, `reportDigest`) consistently use
  canonical `sha256:<64-lowercase-hex>` matching `fileDigest()` in `core.ts`.
