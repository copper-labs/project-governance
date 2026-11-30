---
id: plan.preserve-generated-license-notices
title: Preserve Generated License Notices
type: exec-plan
status: active
owner: project-governance
created: 2026-11-30
updated: 2026-11-30
summary: Preserve the exact known generated notice name through the existing provenance and byte checks.
---

# Preserve generated license notices

The compiled formatter rejects a common generated third-party license notice before it can
compare the registered original bytes. Because the checker reads every declared notice, it can
block unrelated staged changes. Accept the exact basename `3rdpartylicenses.txt` using the
existing path, HTTPS provenance and SHA-256 checks. Keep ordinary text formatting strict.

[Preservation guide](../../guides/preserve-upstream-notices.md) ·
[Original generator](https://github.com/angular/angular-cli/blob/21.2.x/packages/angular/build/src/builders/application/execute-build.ts#L247-L254)

- [x] Reproduce rejection of a valid registered name on the stable source.
- [x] Admit the exact name through the existing compiled checker and cover nearby refusals.
- [x] Verify the focused format suite and exact local archive.
- [x] Complete independent review and stable archive qualification.
- [ ] Publish and read back the stable release when authorized.

The source checkpoint runs `node --test components/engine/test/format.test.ts` and root
typecheck. The archive checkpoint compares the unchanged registry in an isolated staged
fixture against the two published packages and the candidate. It confirms a checksum mismatch
continues to block. Legacy checker owners and adopter installations retain their current policy.

The five focused format cases and root typecheck passed. The exact installed preview passed
format checks on the preserved staged policy where the published runtime rejected it. The
fixture rejects a changed notice, a lookalike filename and missing HTTPS provenance.

The stable archive passed the installed release verifier. Independent review accepted the
formatter correction. The release waits for the recorded publication decision.
