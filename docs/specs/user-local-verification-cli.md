---
id: spec.user-local-verification-cli
title: Verify from the developer's own account
type: spec
status: draft
owner: project-governance
created: 2026-12-06
updated: 2026-12-06
summary: Use a release-pinned CLI provider across checkouts while protecting contributor credentials and original evidence.
---

# Verify from the developer's own account

The developer installs the service owner's CLI provider once, signs in as their usual contributor and runs the existing verification command in each governed clone. The [service observation and acceptance contract](release-verification-connector.md) still applies.

## Public API Impact

Contract digest: `sha256:b58011f06d9d3cc7f16c5b458f0b27ca99730dedbd90722fb7be3b911999c4ba`

Existing commands and status envelopes stay compatible. The optional per-user provider adds an offline binding request before status or verification. For example, doctor sends the following request on file descriptor 3.

```json
{"version":1,"operation":"binding","workspace":"/work/example"}
```

The provider returns one object on stdout.

```json
{"version":1,"workspace":"/work/example","project":"example","repository":"git.example.org/team/example","environment":"rehearsal"}
```

The provider resolves the canonical checkout and its supported repository locally. A matching origin identifies a repository. Only the authenticated service grants access or selects work. The provider must recheck the protected selection and exact source before a claim.

The contract digest covers this exact UTF-8 projection without a trailing newline.

```json
{"format":"commonjs","code":"stdin","requestFd":3,"version":1,"operations":["binding","status","verify"],"bindingRequest":["version","operation","workspace"],"bindingResponse":["version","workspace","project","repository","environment"],"environments":["qualified","rehearsal"]}
```

## Loading and capture

An existing managed registration takes precedence. A broken registration yields a diagnostic. For a checkout without a managed registration, Governance obtains the account's home from the OS and opens `Library/Application Support/ProjectGovernance/verification/connector.cjs` under it. The digest of the exact self-contained CommonJS file must occur in the installed Governance release. No checkout setting supplies a pin or program. Updating the provider bytes requires a new reviewed pin.

Governance runs the verified bytes with its own Node executable, outside the checkout. The program arrives on stdin. All three operations receive one JSON request on file descriptor 3. Status and verify return the existing v1 envelope. Provider installation and authentication belong to the service owner.

Only the trusted provider may claim, preserve an original, submit or read back a result. It must preflight the exact toolchain, offline dependencies and a working process sandbox before claiming. Candidate programs and their descendants may only access the intended build inputs and working files. They cannot reach contributor credentials, the network or the protected original. A missing or ineffective sandbox blocks capture. The trusted runner must preserve diagnostic output, including after a failed check.

## Acceptance

```governance-spec
{"version":1,"criteria":[
  {"id":"R1","claim":"Two clean clones bind offline using the same provider under ordinary user permissions.","verification":"mechanical"},
  {"id":"R2","claim":"Unknown provider bytes, a mismatched binding and a damaged managed enrollment cannot dispatch a verification.","verification":"mechanical"},
  {"id":"R3","claim":"An ordinary developer runs a selected check and independently reads the matching original receipt through the installed CLI.","verification":"semantic"}
]}
```

The [delivery plan](../exec-plans/active/2026-12-06-user-local-verification-cli.md) tracks release qualification.
