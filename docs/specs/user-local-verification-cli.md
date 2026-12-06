---
id: spec.user-local-verification-cli
title: Verify from the developer's own account
type: spec
status: current
owner: project-governance
created: 2026-12-06
updated: 2026-12-06
summary: Record a signed-in developer’s foreground check separately from protected release evidence.
---

# Verify from the developer's own account

A developer signs in once and runs the existing verification command in a governed clone. The service records who reported the result for a specific commit and check. Protected release decisions use the [managed verification contract](release-verification-connector.md).

## Public API Impact

Contract digest: `sha256:d5f05faff293c67dc67987050927a7a3ba5ea7564c8a9af9425e5eb2fc82b863`

Run these commands in a checkout using the per-user provider.

```sh
.governance/runtime/bin/project-governance verify
.governance/runtime/bin/project-governance verify status
```

Release scripts can require managed enrollment with `verify --protected` and inspect it with `verify status --protected --candidate ID`. Missing enrollment blocks the explicit protected command. A successful developer receipt means that the named contributor reported a passing check. A failure also gets a receipt. Protected release gates must read their managed service observations. A developer receipt cannot satisfy those gates, register a GitHub required check, or authorize publication.

The provider reads one v1 request on file descriptor 3. Offline binding returns the canonical workspace, project and repository. Both developer operations take a 40-character lowercase Git commit ID. The producer authenticates to the service and runs the selected recipe in the foreground for that exact source. The service binds the authenticated producer to the reported commit, check, recipe and report digest. On submission the provider independently reads the matching receipt before returning a pass or failure. Safe progress uses stderr. The final observation uses stdout.

```json
{"version":1,"kind":"developer","state":"missing","selection":{"project":"example","repository":"git.example.org/team/example","head":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","check":"parser","recipeDigest":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"receipt":null,"reason":null}
```

The digest covers this exact UTF-8 projection with no trailing newline.

```json
{"version":1,"kind":"developer","requestFd":3,"operations":["binding","developer-verify","developer-status"],"binding":["version","kind","workspace","project","repository"],"run":["version","operation","workspace","head"],"response":["version","kind","state","selection","receipt","reason"],"states":["passed","failed","missing","blocked","unknown"],"selection":["project","repository","head","check","recipeDigest"],"receipt":["id","producer","result","reportDigest","recordedAt"],"protectedFlag":"--protected"}
```

A direct developer invocation uses the contributor’s service grant. In a named agent session the checkout-wide check also needs a current task covering that checkout. Status never executes a check. Verify exits zero only for a matching passed receipt. Status exits zero for a valid passed, failed or missing observation. An interruption or ambiguous submission prompts a read-only lookup by commit.

## Installation and compatibility

Use the service owner's one-time CLI installer. Governance reads the exact provider bytes from the OS account’s home and authenticates them against its installed release. It executes the checked bytes on stdin with its own Node executable and passes only the protocol request on descriptor 3. The service owner supplies the fixed recipe, sign-in and deployment. Keep release publisher credentials outside the ordinary contributor flow.

Existing managed registrations retain their protected behavior. A damaged managed registration blocks dispatch. There is no automatic fallback between receipt types. Installation of this release leaves adopter pins and hosted release checks under their owning policies.

## Acceptance

```governance-spec
{"version":1,"criteria":[
  {"id":"R1","claim":"Two clean clones bind to the same authenticated CLI installation under ordinary user permissions.","verification":"mechanical"},
  {"id":"R2","claim":"Developer and protected readers reject each other's results, and stale or mismatched receipts cannot pass.","verification":"mechanical"},
  {"id":"R3","claim":"An ordinary developer runs a real selected check and reads its recorded result through the installed CLI.","verification":"semantic"}
]}
```

The [delivery plan](../exec-plans/completed/2026-12-06-user-local-verification-cli.md) tracks release qualification.
