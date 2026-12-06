---
id: spec.release-verification-connector
title: Release verification connector
type: spec
status: draft
owner: project-governance
created: 2026-12-05
updated: 2026-12-05
summary: Give agents one installed entry for project verification with authoritative receipt readback.
---

# Release verification connector

## First use

For “put this change through verification”, an enrolled agent runs `project-governance verify`. It reports the checks the service accepts for the current committed change. Release approval and GitHub reporting remain separate. Unenrolled projects retain ordinary local checks.

The installed host instructions, README, CLI help and skill catalog all point to one packaged guide. Index it under “CI”, “verification”, “publish checks” and “release verification”. The guide includes copyable commands, a worked readback, and recovery. Route existing release-readiness and CI skills there and distinguish the Governance `release-evaluation` scorecard. Project policy selects execution placement. Missing enrollment never authorizes adding hosted CI.

## Ownership and trust

- **Governance** resolves the protected binding and forwards two operations. Use the [existing candidate and observation rules](engine-local-ci-and-merge-contract.md#implemented-first-slice-seam) where they apply. The harness can retain a receipt reference through its existing evidence mechanism.
- **Infrastructure** provisions the connector and its pin as part of the existing trusted uploader setup. Its deployment record supplies service address, granted project, connector identity, protocol version and artifact checksum. The installed Governance runtime reads the binding from a fixed host-controlled location outside the checkout. For v1 the uploader provisioning owner writes one verification binding alongside the protected installed runtime registration; the trusted bootstrap supplies that location to the installed runtime. Resolve it without consulting the candidate or caller environment. It verifies repository identity, ownership and pin before dispatch. Provision the binding and executable so candidate code cannot replace them between validation and launch. Project configuration may request a provider and project. Candidate bytes cannot supply an executable, endpoint, grants or credentials.
- **Project owners** declare the check, toolchain, target and original evidence their verifier will accept. The connector uses the existing claim, isolated capture, submit and status client. For the first Mac pilot the uploader and build run under separate OS accounts. Use a protected launcher and connector in the uploader context. Never run candidate-controlled launchers, hooks or package scripts with uploader privileges. Prove the build account cannot access the contributor session, private report store or a publisher broker. A filtered environment alone is insufficient. Unsupported host boundaries block the check.

## Public API Impact

Contract digest: `sha256:5835e8e2dd32a990bdf0e9f3a604a3498b0ef816bfd9e4319cee49f4cdf95718`

The repository's installed entry gains the commands below. Codex, Claude Code and terminal users get the same behavior. Diagnostics use the existing capability doctor. It checks registration, compatibility and the local artifact offline, then points to `verify status` for live authentication, current selection and reachability. Help runs offline. Normal connected use needs no provider URL, second model, or new per-run approval.

```sh
pg=.governance/runtime/bin/project-governance
"$pg" verify --help
"$pg" doctor --capability verify
"$pg" verify
"$pg" verify status --candidate example-42
```

The connector reads one UTF-8 JSON request from stdin and writes one UTF-8 JSON response to stdout. Invoke its fixed executable directly, outside the candidate working directory. Pass the canonical workspace as data. No executable arguments, shell, credential fields or arbitrary service requests. The v1 public field and command projection follows. Its digest is SHA-256 of the UTF-8 JSON with the displayed key order, no insignificant whitespace and no final newline.

```json
{
  "version": 1,
  "cli": ["verify [--candidate ID]","verify status [--candidate ID]","verify --help","doctor --capability verify"],
  "request": {"required":["version","operation","workspace"],"optional":["candidate"],"operation":["verify","status"]},
  "response": {"required":["version","state","environment","current","selection","checks","reason","next"],"state":["accepted","pending","failed","conflict","blocked","unknown","superseded"],"environment":["qualified","rehearsal","unknown"],"current":[true,false,null],"selection":["project","candidate","base","head","tested","planDigest"],"check":["id","state","receipt"],"receipt":["id","producer","reportDigest","objectVersion"],"checkState":["accepted","missing","claimed","pending","failed","conflict","unknown"]},
  "exit": {"verify":"0 only for accepted, qualified, current; otherwise 1","status":"0 for a validated service observation; otherwise 1","doctor":"0 for a valid local installation; otherwise 1","help":"0"}
}
```

`workspace` is an absolute path. An optional candidate is an opaque service ID. Selection contains exact commit IDs, the tested commit (integration commit when applicable) and the service plan digest. It is null until resolved. Checks list each protected required row, each with an ID, state and nullable receipt. A receipt identifies the service record, attributed producer, report digest and object version (nullable on services without versioned objects). Use `state` for program decisions. The nullable strings `reason` and `next` explain the outcome to a person. Validate required fields, types and enums. Bound input/output and wait times. An interrupted, malformed, unrecognized or oversized response yields unknown. A credentialed connector validates its caller's project authority independently of the request.

## Execution and recovery

1. **Select.** Infrastructure must expose a contributor-readable lookup for the protected *current* selection by repository and exact commit. A status lookup by candidate ID alone cannot establish freshness. If several match, list eligible IDs and allow `--candidate` to disambiguate. An explicit ID still needs the freshness check to run. When the lookup is unavailable, `verify` returns blocked before it claims work. Candidate-less status exits 1 and explains “Current selection unavailable. Inspect a known candidate with `verify status --candidate ID`.” Explicit status may still return a validated observation, including a pending or historical result. Never stage a plan as a contributor. Tell the agent when uncommitted changes are outside the selected input.
2. **Claim and capture.** Read the frozen plan before executing. Reuse results the service already accepts. Only a successful atomic claim on a missing row may launch its approved recipe. Capture a clean immutable copy of the selected commit and approved dependencies. Exclude local edits and untracked inputs. The connector's isolated capture is the only execution path for connected proof. Ordinary `plan` and `check --json-output` remain useful locally. Running either is unnecessary for uploading a report. Keep the original protected report and its identity before submission.
3. **Confirm.** Submit the original, then independently read status and verify that the selected plan is still current. Match every required check and its passing receipt to the candidate, plan, producer, digest and object version when applicable. Existing evidence from another authorized contributor may count under the service's reuse policy. Never infer acceptance from an upload acknowledgement, an absent row, or an empty check list without an explicit service decision. Surface conflicts. A qualified service environment comes from trusted configuration and matching service readback. An unknown environment stays unknown.
4. **Recover.** Read-only status by explicit ID may show superseded work (`current:false`). It cannot authorize a new run. On lost capture/claim response, observe the service claim. Respect its original owner and expiry. Release or reclaim only through the service's rules after confirming the prior capture has stopped. After a lost submit reply, first look for the exact receipt. If definitively absent, with a current selection, no conflicting result and service support for deduplication, only the original uploader may resend the same saved bytes under the same producer. Read back again. Another host can observe. An outage, pending result or ambiguous ownership returns promptly with the next read-only command.

**Worked example** (illustrative). A clean candidate changes `src/parser.rs`. The protected plan needs one check, `parser-unit`. The connector captures it locally once and the service returns a matching receipt on the subsequent status read.

| Observation | Agent reports |
| --- | --- |
| Current qualified environment, row passed, receipt matches | `accepted · example-42 · parser-unit · receipt 90df…` |
| Same evidence accepted on a rehearsal service | `rehearsal · example-42 · parser-unit accepted · qualification pending`; verify exits 1 |
| Reply lost and status cannot confirm receipt | `unknown · example-42 · run verify status --candidate example-42`; no second capture |

Always display environment and candidate alongside the outcome. Doctor success means the local installation is ready. Status success means the service answered with a valid observation. Only verify success establishes completed check verification in the configured qualified environment. Sign-in, missing project grant, unavailable service, missing candidate and rejected evidence have distinct reasons and one recovery action each. Redact provider diagnostics and preserve the original outcome.

## Acceptance criteria

```governance-spec
{"version":1,"criteria":[
  {"id":"R1","claim":"A fresh agent finds verification from installed guidance and diagnoses missing registration offline.","verification":"mechanical"},
  {"id":"R2","claim":"Governance dispatches only the enrolled connector. The service checks the exact selected input and candidate code cannot reach credentials or alter evidence.","verification":"mechanical"},
  {"id":"R3","claim":"Only missing, successfully claimed checks execute. Accepted work and competing claims cause no duplicate run.","verification":"mechanical"},
  {"id":"R4","claim":"Acceptance requires matching independent readback. Loss, stale selection, failed or conflicting evidence and rehearsal cannot produce qualified success.","verification":"mechanical"},
  {"id":"R5","claim":"Given only the ordinary request, a fresh agent reaches and reports a real accepted verification receipt for a changed file.","verification":"semantic"}
]}
```

The [delivery plan](../exec-plans/deferred/2026-12-05-release-verification-connector.md) distinguishes local contract tests, an existing service integration and second-project acceptance. The [product brief](../prds/release-verification-connector.md) owns the user outcome. The [capability boundaries](engine-capability-boundaries.md) keep installation optional. One exact spec approval covers this interface. This draft records the proposed API and awaits operator review.
