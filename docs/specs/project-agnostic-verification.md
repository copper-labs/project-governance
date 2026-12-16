---
id: spec.project-agnostic-verification
title: Project-Agnostic Verification and Turnkey Onboarding
type: spec
status: draft
owner: project-governance
created: 2026-12-16
updated: 2026-12-16
summary: Replace the compiled-in connector pin with a root-owned cross-platform multi-project trust registry, a self-verifying host provisioner, an experimental project descriptor schema, and a turnkey multi-project cloud blueprint.
---

# Project-Agnostic Verification and Turnkey Onboarding

## Problem and Intended Behavior

The verification CLI protocol (`verify`, `verify --protected`, `verify status`, and
`doctor --capability verify`) was designed to be project-neutral, yet three implementation
constraints prevent a brand-new repository or independent cloud deployment from using it without
code edits:

1. **Compiled-in single provider pin:** `verification-user-cli.ts` authenticates the per-user
   developer connector against one hardcoded 64-hex SHA-256 constant (`releasePin`). Any new
   project, independent cloud deployment, or connector update fails unless a new governance runtime
   release is cut with a replaced hash.
2. **Single-connector, macOS-only host storage:** both developer (`verification-user-cli.ts`) and
   protected (`verification-registration.ts`) registrations hardcode macOS paths, Darwin ACL
   checks, and a single global developer connector, preventing one workstation from verifying
   multiple unrelated projects and blocking Linux workstations and build hosts.
3. **Single-project backend and connector assumptions:** existing cloud verifier stacks and local
   connectors hardcode one repository identity, check list, developer recipe, deployment account,
   endpoint, and legacy API-decision key dependencies instead of loading declarative per-project
   definitions.

This specification establishes a **100% project-agnostic, cross-platform verification foundation**
without weakening any existing trust boundary:

1. **Root-owned multi-project host trust root (macOS and Linux):** replace the compiled-in
   `releasePin` with a single administrator-provisioned, root-owned host trust base outside every
   checkout (`/Library/ProjectGovernance/` on macOS; `/etc/project-governance/` on Linux). Both
   developer multi-project provider entries (`verification/providers.json`) and protected
   workspace registrations (`registrations/<hash>/`) live under that read-only root, preventing
   repo-driven connector tampering and cross-project substitution. (Trust boundary: in the
   developer lane, the developer owns their local runtime, Node binary, and personal credentials;
   strong isolation against untrusted candidate builds lives strictly in the protected lane.)
2. **Root-anchored host provisioning entry (never from a writable checkout):** install
   `verification-provision.mjs` into root-owned `<host-base>/host/verification-provision.mjs`
   (paired with root-owned host Node — OS `/usr/bin/node` or `<host-base>/bin/node`), never
   executing it as root from `.governance/runtime/**` or any developer-writable tree. At startup,
   the script verifies BOTH its own canonical path and `process.execPath` through the shared
   root-owned host-file reader before accepting an explicit deployment-issued expected
   `sha256:<64-lowercase-hex>` digest.
3. **TOCTOU-free verified execution:** pin both connector executable and non-secret config file
   digests separately using canonical `sha256:<64-lowercase-hex>`, read configs and developer
   connectors once into memory through one shared host-file reader (passing verified config objects
   in memory over FD3/stdin), and install v2 protected executables at immutable content-addressed
   paths so an in-flight upgrade can never swap bytes between verification and launch.
4. **Experimental declarative project descriptor (`verification-project`):** ship one canonical
   JSON Schema and experimental validator (`@organta/project-governance/verification-project/experimental`)
   so adopting cloud verification backends and generic local connectors can prove greenfield
   configuration-only onboarding before freezing a permanent `v1` public contract, while preserving
   strict OS build isolation, per-project broker authorization, and independent receipt readback.

## Ownership and Boundaries

### 1. Root-Owned Cross-Platform Host Trust Root (Replaces Hardcoded `releasePin`)

Governance never reads connector binaries, SHA-256 pins, endpoints, or project grants from inside
a candidate checkout or a developer-writable directory. Every supported host uses one canonical
root-owned base directory (`<host-base>`):

- **macOS (`darwin`):** `<host-base>` = `/Library/ProjectGovernance`
- **Linux (`linux`):** `<host-base>` = `/etc/project-governance`
- **Canonical layout under `<host-base>` (identical on both platforms):**
  - Root-anchored host provisioner: `<host-base>/host/verification-provision.mjs` (`0555`, installed
    by an administrator from an integrity-verified release archive)
  - Optional root-owned host Node binary: `<host-base>/bin/node` (or OS root-owned `/usr/bin/node`)
  - Developer multi-project registry: `<host-base>/verification/providers.json`
  - Immutable content-addressed connectors: `<host-base>/verification/connectors/<64-hex>`
  - Pinned non-secret project configs: `<host-base>/verification/configs/<project>.json`
  - Protected workspace registrations (both legacy v1 and strict v2 share this single path):
    `<host-base>/registrations/<sha256(workspace)>/verification.json`
- **Unsupported platforms:** fail closed with
  `RegistrationError("Verification provisioning requires macOS or Linux")`.

#### Host Protection Invariants (One Shared Host-File Reader)

All trust-root reads (registry, connectors, configs, and protected registrations) share one
bounded reader enforcing:

1. Canonical path resolution (`realpath`) with bounded ancestor traversal from the target file up
   to `/`: every ancestor directory is a real directory (zero symlinks), owned by `uid 0`, with
   `(mode & 0o022) === 0`; directories provisioned under `<host-base>` use explicit mode `0755` so
   ordinary non-root developers can traverse and read non-secret registries without write access.
2. Target file opened via `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, verified via `fstat` as a single
   regular file (`nlink === 1`, `uid === 0`, `(mode & 0o6022) === 0`, bounded size: max 64 KiB for
   JSON registries/configs, max 32 MiB for developer connector source, max 128 MiB for protected
   executables), and verified against `sha256:<64-lowercase-hex>` (matching `fileDigest()` in
   `core.ts`). Developer connector source and all JSON registries/configs are read **once** from
   that descriptor into memory.
3. Platform ACL verification (fail closed on unknown or unsupported results):
   - **macOS:** `/bin/ls -lde` rejecting any non-deny Darwin ACL entry on every path in the chain
     (required because macOS ACLs can grant write access independently of POSIX mode bits).
   - **Linux:** POSIX `acl(5)` defines the group permission bits (`mode & 0o070`) as the effective
     `ACL_MASK` whenever extended POSIX ACLs exist, so the existing `uid === 0` and
     `(mode & 0o022) === 0` checks on every file and directory in the ancestor chain already rule
     out effective group/other or extended-ACL write grants without requiring the optional `acl`
     (`getfacl`) package on minimal Debian/Alpine/Docker images. (Default ACLs on root-owned `0755`
     directories cannot be triggered by non-root accounts, and `verification-provision.mjs` sets
     explicit `0755` / `0644` / `0555` modes on every created entry.)
4. **Zero secrets in host registry or config files:** Files under `<host-base>` are root-owned
   (`0644` for registries/configs, `0555` for protected executables) so ordinary non-root
   developers can read them while never modifying them. Contributor authentication credentials
   (for example, MFA cloud sessions or OS keychain entries) remain strictly in the contributor's
   own private account outside `<host-base>`. (Note: `verify` continues rejecting `uid === 0` per
   `verification-command.ts`; Linux CI containers must invoke `verify` as a non-root user.)

#### Multi-Project Developer Registry (`providers.json`, `version: 2`)

Stored at `<host-base>/verification/providers.json`:

```json
{
  "version": 2,
  "providers": [
    {
      "project": "example-service",
      "repository": "github.com/example-org/example-service",
      "executable": "/etc/project-governance/verification/connectors/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "executableSha256": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "config": "/etc/project-governance/verification/configs/example-service.json",
      "configSha256": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    }
  ]
}
```

- `executableSha256` and optional `configSha256` use canonical `sha256:<64-lowercase-hex>`
  matching `fileDigest()` in `core.ts`. `config` and `configSha256` must appear together or both
  be omitted.
- Both `executable` and optional `config` must resolve inside `<host-base>/verification/` and pass
  the shared host-file reader and exact `sha256:` verification before execution.

#### Protected Release Registrations (`v1` Preserved, Strict `v2` Added)

- **Existing v1 (`verification.json`, 8 fields):** preserved 100% unchanged at
  `<host-base>/registrations/<sha256(workspace)>/verification.json` (`version: 1`, `workspace`,
  `workspaceDevice`, `workspaceInode`, `registry`, `project`, `environment`, `sha256` as
  `sha256:<64-hex>` matching `fileDigest()` with fixed sibling `connector` executable).
- **Strict v2 (`verification.json`, 11 fields):** lives at the exact same registration path (no
  dual-location ambiguity) and binds an immutable content-addressed executable path
  (`executable`: `<host-base>/verification/connectors/<64-hex>`, never overwritten in place — an
  upgrade writes a new content-addressed file first and atomically swaps `verification.json` so
  launch-by-pathname cannot execute different bytes!) plus `config` (inside
  `<host-base>/verification/configs/`) and `configSha256` (`sha256:<64-hex>`), while retaining all
  8 v1 fields (`version: 2`, `workspace`, `workspaceDevice`, `workspaceInode`, `registry`,
  `project`, `environment`, `sha256`, `executable`, `config`, `configSha256`).
- **Corrupt registration blocks fallback:** if `<host-base>/registrations/<sha256(workspace)>/`
  exists and is corrupt or invalid, `verify` fails closed and never falls back to the developer
  lane (`verification-command.ts`).

### 2. Origin Routing Hint and Independent Repository Verification

- Read local origin strictly via:
  `git config --local --no-includes --null --get-all remote.origin.url`
  (also checking for conflicting worktree-local overrides when inside a linked worktree).
- Reject zero values, multiple conflicting values, embedded credentials (`user:pass@`), query
  strings, fragments, non-standard ports, and ambiguous percent-encodings.
- Normalize SSH (`git@host:owner/repo.git`, `ssh://git@host/owner/repo.git`) and HTTPS
  (`https://host/owner/repo.git`) into canonical lowercase `<host>/<path>` supporting 2 or more
  path segments (`<owner>/<repo>` as well as nested subgroups such as `<org>/<group>/<repo>`).
- **Routing hint only — never sole identity:**
  - Forks whose `origin` differs from the enrolled repository return `blocked` (never silently
    mapped to an upstream project).
  - Duplicate entries in `providers.json` matching the same case-folded canonical `repository` fail
    closed.
  - After invoking the matched developer connector's `binding` operation, Governance asserts
    `reply.project === entry.project` AND case-insensitive canonical repository equality
    (`canonicalRepo(reply.repository) === canonicalRepo(entry.repository)`), closing the
    `verification-user-cli.ts:36-45` gap while preserving existing mixed-case or subgroup v1
    connector replies verbatim for downstream receipt checks (`verification-developer.ts:24`).
  - The central verification service independently verifies the repository's authoritative
    `repositoryId` before accepting or reporting receipts.

### 3. Exact Wire Protocol Compatibility (v1 Preserved, Optional Verified `config`)

No existing v1 connector breaks: when a registry entry omits `config`, Governance sends the exact
existing v1 JSON object without a `config` key. When `config` is pinned and verified, Governance
parses the verified UTF-8 JSON object once in memory and attaches it directly as `config` (never
a raw filesystem path for the connector to reopen):

- **Developer lane** (checked connector bytes written to `stdin`; UTF-8 JSON request sent on **FD3**):
  - `binding`: `{ version: 1, operation: "binding", workspace, ...(config ? { config } : {}) }`
    -> `{ version: 1, kind: "developer", workspace, project, repository }`
  - `developer-verify` / `developer-status`:
    `{ version: 1, operation, workspace, head, ...(config ? { config } : {}) }`
    -> exact `developerObservation` (`version: 1`, `kind: "developer"`, `state`, `selection`,
    `receipt`, `reason`).
- **Protected lane** (root-owned executable invoked directly; UTF-8 JSON request sent on **stdin**):
  - `status` (including task-scope preflight):
    `{ version: 1, operation: "status", workspace, ...(candidate ? { candidate } : {}), ...(config ? { config } : {}) }`
  - `verify`:
    `{ version: 1, operation: "verify", workspace, ...(candidate ? { candidate } : {}), ...(config ? { config } : {}) }`
  - Response validated by existing strict `verifyObservation` (`verification-response.ts`).

### 4. Root-Anchored Host Provisioning Entry and Truly Offline Doctor

- **Root-anchored self-contained provisioning (`<host-base>/host/verification-provision.mjs`):**
  - Packaged in `dist/engine/assets/host/verification-provision.mjs` as a **single self-contained
    Node ESM file importing strictly `node:` built-in modules** (zero imports from
    `.governance/runtime/**`, engine packages, or `loadHost`, so running under `root` never loads
    developer-writable modules). Administrators verify the release archive digest and install it
    into root-owned `<host-base>/host/verification-provision.mjs` (`0555`, directories `0755`) —
    **never** executing it as root from `.governance/runtime/**`, a checkout, or any
    developer-writable path.
  - **Self-anchor check at startup:** before reading arguments or writing any file,
    `verification-provision.mjs` validates BOTH its own canonical script path (`import.meta.url`)
    and `process.execPath` through the shared root-owned host-file reader (root `uid 0`,
    `(mode & 0o022) === 0`, no symlinks, Darwin ACL check on macOS), refusing immediately if
    invoked from a non-root or developer-writable location.
  - Operations: `enroll-developer`, `enroll-protected`, `revoke-developer`, `revoke-protected`.
  - Requires explicit `--expected-sha256 sha256:<64-lowercase-hex>` (and
    `--expected-config-sha256 sha256:<64-lowercase-hex>` when `--config` is supplied) sourced from
    the signed/reviewed deployment record; refuses source files inside any Git repository, installs
    verified immutable copies into `<host-base>/verification/connectors/<64-hex>` (`0555`, never
    overwriting an existing content-addressed file in place) and `<host-base>/verification/configs/`
    (`0644`, directories `0755`), and serializes `providers.json` writes under an exclusive
    lockfile + temp-file + `fsync` + atomic `rename`.
- **Offline `project-governance doctor --capability verify`:**
  - Strictly offline and **never executes any connector child process** (fixing the current
    behavior where developer doctor invoked `bindUserProvider`!).
  - Reports host platform (`darwin` / `linux`), canonical checkout repository, protected lane
    status (if registered) and developer lane status (if matched in `providers.json`), dual-lane
    precedence (`protected` takes precedence over `developer` on bare `verify`; `--protected`
    requires protected registration only), exact file/ACL/SHA-256 verification status, and one
    actionable next command.

### 5. Experimental Declarative Project Descriptor (`verification-project`)

Governance ships **one canonical JSON Schema** (`verification-project.schema.json`) and an
experimental validator exported at `@organta/project-governance/verification-project/experimental`
(kept experimental until proven end-to-end on a greenfield repository in the companion cloud
refactor before stabilizing as `v1`):

```json
{
  "schemaVersion": 1,
  "projectId": "example-service",
  "repository": {
    "host": "github.com",
    "owner": "example-org",
    "name": "example-service",
    "repositoryId": 123456789,
    "defaultBranch": "main"
  },
  "checks": [
    {
      "id": "contracts",
      "group": "contracts",
      "runner": ["node", "tools/verify-contracts.mjs"],
      "timeoutMinutes": 10,
      "developerDefault": true
    },
    {
      "id": "integration-suite",
      "group": "integration",
      "runner": ["node", "tools/verify-integration.mjs"],
      "timeoutMinutes": 25,
      "pathGlobs": ["src/**", "package-lock.json"]
    }
  ],
  "reporting": {
    "provider": "github",
    "installationId": 987654,
    "secretRef": "release-verification/projects/example-service/github-app",
    "requiredGroups": ["contracts", "integration"]
  }
}
```

- **Single schema owner & cross-field invariants (`parseVerificationProject`):**
  - Rejects unknown fields, empty check arrays, duplicate `checks[].id`, invalid identifiers,
    unsafe runner executables (relative traversal `..`, shell wrappers like `sh -c`, or empty
    args), and out-of-range timeouts (`1..25` minutes, preserving 5 minutes of headroom beneath
    `verification-transport.ts:47`'s 30-minute transport kill deadline).
  - At most **one** check may declare `developerDefault: true` (0 allowed — if 0, foreground
    developer verification returns `blocked` stating no developer default check is configured).
  - Every `reporting.requiredGroups` entry must match at least one defined `checks[].group`, and
    `reporting.secretRef` must match
    `^release-verification/projects/<projectId>/[a-z0-9][a-z0-9/_-]{0,127}$` (zero `..` segments),
    scoping credentials strictly under the project's own namespace.
  - Canonical `recipeDigest` is defined as `sha256:<64-lowercase-hex>` of the canonical JSON projection of
    `{ projectId, checkId, runner, timeoutMinutes, pinnedInputs? }` frozen by the trusted service.
  - **Baseline check & unaffected groups (preserves `verification-response.ts`):** When path-filtered
    required groups match zero changed paths for a commit, the trusted service records those groups
    as `unaffected` AND always includes at least one always-applicable baseline/classification
    check row (for example, `changes`) in the frozen plan so `accepted` observations always carry
    at least one `accepted` check receipt compatible with `verification-response.ts` (never an
    empty check list or an unrecognized `unaffected` wire state).

### 6. Trust & Isolation Contract for Any Multi-Project Cloud Backend

This contract defines the security invariants required of any verification service (leaving
deployment topology — such as serverless functions vs containers — to the companion infrastructure
blueprint):

1. **OS build isolation for protected checks:** Protected execution MUST run candidate builds and
   tests (including any package scripts) inside a **separate unprivileged OS build account** that
   has zero read/write access to contributor credentials, cloud sessions, private report stores,
   or token brokers (preserving `docs/specs/release-verification-connector.md`).
2. **Per-project storage and IAM isolation:** Partition policies, PR pointers, frozen plans,
   contributor submissions, accepted receipts, and developer receipts strictly by `<projectId>`.
   Contributors can write only to their own scoped submission prefix for granted projects; only
   the authoritative verifier writes accepted receipts.
3. **Scoped token broker authorization:** When reporting Git host checks, the token broker MUST
   bind authorization to `(projectId, repositoryId, installationId, operationScope)` from the
   trusted deployed project registry — a shared caller ARN alone is insufficient to distinguish
   projects or authorize cross-project tokens.
4. **Complete frozen-plan readback:** Acceptance requires independent readback matching the
   service's frozen `planDigest`, every required check row (never any arbitrary passing subset),
   exact `commit`, `producer`, `reportDigest` (`sha256:<64-lowercase-hex>`), and opaque `objectVersion`.
5. **No legacy API-decision ledger coupling:** Verification plans do not depend on retired
   multi-contract API-decision ledgers; public API checks run through
   [Public API Review](public-api-review.md).

## Public API Impact

Shipped as part of the `5.0.0` major release (bundled alongside Public API Review Batch `B2` so
hosts perform a single major migration), this specification replaces the compiled-in developer
connector `releasePin` with a root-owned cross-platform (macOS and Linux) multi-project trust
registry, ships a root-anchored administrator provisioning entry
(`dist/engine/assets/host/verification-provision.mjs` installed into `<host-base>/host/`), adds
strict v2 protected registration support alongside unchanged v1 registrations, makes
`doctor --capability verify` strictly offline without invoking connectors, and exports an
experimental descriptor validator at
`@organta/project-governance/verification-project/experimental`. (`project-governance` itself uses
`governance-api-changes` for structured spec/chat review and schema validation rather than an
automated TS AST extractor.)

```sh
# 1. Administrator verifies the staged provisioner digest and installs into root-owned host trust root
#    macOS: HOST_BASE=/Library/ProjectGovernance  HOST_NODE=/Library/ProjectGovernance/bin/node
#    Linux: HOST_BASE=/etc/project-governance     HOST_NODE=/usr/bin/node
shasum -a 256 /tmp/verified-release/verification-provision.mjs   # compare with signed release checksum
sudo install -d -o root -m 0755 "$HOST_BASE/host"
sudo install -o root -m 0555 /tmp/verified-release/verification-provision.mjs \
  "$HOST_BASE/host/verification-provision.mjs"

# 2. Administrator enrolls a project using root-owned host Node + root-anchored provisioner
sudo "$HOST_NODE" "$HOST_BASE/host/verification-provision.mjs" enroll-developer \
  --project example-service \
  --repository github.com/example-org/example-service \
  --connector /tmp/staged/developer-connector.cjs \
  --expected-sha256 "$CONNECTOR_SHA256" \
  --config /tmp/staged/example-service.json \
  --expected-config-sha256 "$CONFIG_SHA256"

# 3. Ordinary non-root developer checks enrollment offline and runs foreground verification
.governance/runtime/bin/project-governance doctor --capability verify
.governance/runtime/bin/project-governance verify
```

```governance-api-changes
{
  "version": 1,
  "changes": [
    {
      "change": "added",
      "id": "asset:host:verification-provision.mjs",
      "after": {
        "surface": "host-assets",
        "platform": "node",
        "kind": "export",
        "signature": "dist/engine/assets/host/verification-provision.mjs enroll-developer|enroll-protected|revoke-developer|revoke-protected",
        "deprecated": false
      },
      "summary": "Root-anchored administrator host provisioning entry pinning verified connectors and configs into the root-owned trust directory."
    },
    {
      "change": "added",
      "id": "export:verification-project/experimental:parseVerificationProject",
      "after": {
        "surface": "verification-project/experimental",
        "platform": "typescript",
        "kind": "function",
        "signature": "parseVerificationProject(value: unknown): VerificationProjectDescriptor",
        "deprecated": false
      },
      "summary": "Experimental validator checking declarative verification-project manifests against the packaged JSON schema prior to v1 stabilization."
    },
    {
      "change": "added",
      "id": "export:verification-project/experimental:VerificationProjectDescriptor",
      "after": {
        "surface": "verification-project/experimental",
        "platform": "typescript",
        "kind": "type",
        "signature": "type VerificationProjectDescriptor",
        "deprecated": false
      },
      "summary": "Experimental typed project-neutral verification descriptor exported from @organta/project-governance/verification-project/experimental."
    },
    {
      "change": "changed",
      "id": "cli:verify:developer-registration",
      "before": {
        "surface": "cli",
        "platform": "darwin",
        "kind": "command",
        "signature": "project-governance verify (single user-writable macOS connector.cjs checked against compiled releasePin)",
        "deprecated": false
      },
      "after": {
        "surface": "cli",
        "platform": "node",
        "kind": "command",
        "signature": "project-governance verify (root-owned macOS/Linux multi-project providers.json registry with separate executableSha256 and configSha256)",
        "deprecated": false
      },
      "summary": "Removes compiled releasePin, adds Linux support, and enables multi-project routing under a root-owned trust registry."
    },
    {
      "change": "changed",
      "id": "cli:verify:protected-registration",
      "before": {
        "surface": "cli",
        "platform": "darwin",
        "kind": "command",
        "signature": "project-governance verify --protected (macOS v1 8-field verification.json only)",
        "deprecated": false
      },
      "after": {
        "surface": "cli",
        "platform": "node",
        "kind": "command",
        "signature": "project-governance verify --protected (macOS and Linux v1 8-field preserved + strict v2 11-field with immutable executable and pinned configSha256)",
        "deprecated": false
      },
      "summary": "Adds Linux support and pinned config support while preserving existing macOS v1 protected registrations."
    },
    {
      "change": "changed",
      "id": "cli:doctor:verify",
      "before": {
        "surface": "cli",
        "platform": "darwin",
        "kind": "command",
        "signature": "project-governance doctor --capability verify (invokes developer provider binding; reports preferred lane only)",
        "deprecated": false
      },
      "after": {
        "surface": "cli",
        "platform": "node",
        "kind": "command",
        "signature": "project-governance doctor --capability verify (strictly offline static verification of trust root, ACLs, pins, and both lanes without executing connectors)",
        "deprecated": false
      },
      "summary": "Makes verification doctor genuinely offline and reports both protected and developer enrollment status."
    }
  ]
}
```

## Failure Cases

- **Unanchored provisioner or non-root trust store:** Running `verification-provision.mjs` from a
  non-root or developer-writable path, with a non-root Node binary, without root privilege,
  passing a source file inside a Git repository, or presenting a user-writable trust directory
  fails closed. Running the checkout launcher (`verify`) as `uid === 0` remains rejected.
- **Pin mismatch, missing expected hash, or TOCTOU swap:** Any mismatch against
  `executableSha256` or `configSha256`, missing `--expected-sha256` during provisioning, symlinked
  ancestor, or non-deny Darwin ACL on macOS fails closed.
- **Ambiguous, mutated, or mismatched origin:** Missing `origin`, conflicting multi-value
  `origin`, credentialed/non-standard-port URL, SSH host alias, fork origin, duplicate case-folded
  registry entries, or a connector binding reply whose `(project, canonicalRepo(repository))`
  disagrees with the enrolled entry fails closed.
- **Corrupt protected registration:** Blocks execution and refuses to fall back to the developer
  lane.
- **Invalid `verification-project` descriptor:** Unknown fields, >1 `developerDefault`, unmatched
  `requiredGroups`, shell wrapper commands, out-of-range timeouts (`>25` min), unscoped
  `secretRef`, or duplicate check IDs fail schema validation.

## Non-Goals

- Bundling cloud provider SDKs, credentials, or infrastructure CDK stacks inside
  `@organta/project-governance`.
- Prescribing one cloud vendor or Lambda count inside the core Governance contract (cloud
  topology belongs to the companion infrastructure blueprint).
- Allowing foreground developer receipts to satisfy protected release gates or GitHub required
  checks.
- Supporting Git forks, custom SSH config host aliases, or non-standard Git ports as implicit
  project routes (blocked by design).
- Freezing a permanent `v1` project descriptor contract prior to greenfield cloud onboarding proof.
- Delivering external cloud stack deployment inside this repository's engine batch (documented
  and gated separately).

## Acceptance Criteria

```governance-spec
{
  "version": 1,
  "criteria": [
    {
      "id": "R1",
      "claim": "Zero compiled-in connector SHA-256 releasePin remains in the engine; developer connectors authenticate strictly from a root-owned multi-project providers.json registry with separate executableSha256 and configSha256 pins read once into memory.",
      "verification": "mechanical"
    },
    {
      "id": "R2",
      "claim": "One shared host-file reader enforces bounded parent-chain root ownership, no-symlink O_NOFOLLOW reads, POSIX mode mask checks on Linux, and fail-closed Darwin ACL checks on macOS while keeping existing macOS v1 protected registrations working unchanged.",
      "verification": "mechanical"
    },
    {
      "id": "R3",
      "claim": "Origin normalization reads local NUL-delimited origins with includes disabled, rejects conflicting or malformed URLs and forks, routes two distinct unrelated projects cleanly on one host (supporting subgroups), and enforces case-insensitive canonical repository equality against connector binding replies while preserving reply casing downstream.",
      "verification": "mechanical"
    },
    {
      "id": "R4",
      "claim": "The root-anchored, self-contained verification-provision.mjs entry (importing only node: built-ins) self-verifies its own path and host Node binary, enforces explicit expected SHA-256 verification, checkout exclusion, and locked atomic registry writes, while doctor --capability verify diagnoses both lanes strictly offline without executing connectors.",
      "verification": "mechanical"
    },
    {
      "id": "R5",
      "claim": "Existing v1 stdin and FD3 wire envelopes stay byte-compatible for legacy connectors while verified v2 configs are passed in-memory in the request payload rather than as mutable reopened paths.",
      "verification": "mechanical"
    },
    {
      "id": "R6",
      "claim": "The packaged JSON schema and experimental @organta/project-governance/verification-project/experimental export validate project descriptors (single developer default, required group coverage, project-scoped secretRef regex, safe runners, 1..25 min timeouts) and pass clean-install verification in verify-package.mjs.",
      "verification": "mechanical"
    },
    {
      "id": "R7",
      "claim": "Onboarding documentation and the companion infrastructure refactor blueprint clearly separate local engine readiness from external cloud deployment, preserving OS build isolation, per-project broker authorization, task prerequisites, non-root CI requirements, and complete frozen-plan readback.",
      "verification": "semantic"
    }
  ]
}
```

## Verification Strategy

- **R1–R5:** Focused engine tests (`components/engine/test/release-verification.test.ts` and
  `verification-project-agnostic.test.ts`) using an explicit test-only trust seam injecting BOTH
  the test trust root AND trusted `uid` (never touching real `/Library/ProjectGovernance` or
  `/etc/project-governance`, never requiring `sudo` in automated suites, and never exposing an
  ambient runtime override in production) covering root-owned reads, Darwin ACL and Linux POSIX
  mode failure modes, dual-repo + subgroup routing, mixed-case binding reply compatibility,
  self-anchor rejection on writable provisioner/Node paths, TOCTOU single-read config passing,
  v1/v2 wire compatibility, offline doctor (proving zero connector child process spawns while
  allowing read-only Git and macOS ACL checks), and locked atomic provisioning.
- **R6:** Schema validation unit tests, installed-archive import proof of
  `@organta/project-governance/verification-project/experimental`, and a registered `verification`
  suite in `verify-package.mjs` / `verify-suite.mjs`.
- **R7:** Documentation review of the onboarding guide and external infrastructure blueprint plus
  native compiled governance checks (`node dist/engine/src/cli.js check`).

## Related Artifacts and Open Decisions

- Execution plan: indexed in [Execution Plans](../exec-plans/README.md) (`2026-12-16-project-agnostic-verification.md`)
- Release sequencing: ships in `5.0.0` alongside [Public API Review](public-api-review.md) Batch
  `B2`, sequenced strictly after Public API Review Batch `B1` (`4.12.0`).
- Related specifications:
  - [Release verification connector](release-verification-connector.md)
  - [Verify from the developer's own account](user-local-verification-cli.md)
- Open decisions: None — root-anchored provisioning, `5.0.0` major-release bundling, and
  experimental descriptor staging before greenfield proof are finalized.
