---
id: prd.release-verification-connector
title: Put a change through release verification
type: prd
status: draft
owner: project-governance
created: 2026-12-05
updated: 2026-12-05
summary: Give a freshly installed agent one route from a committed change to its independent verification receipt.
---

# Put a change through release verification

A developer should be able to say **“Put this change through verification.”** Their agent should find the project's verifier, run only outstanding work and return the service receipt for the exact change. If the service cannot accept it, the agent should say where work stopped and how to resume.

An agent planning tests found local check commands and a release scorecard, then proposed setting up hosted CI. The missing piece was a discoverable connection between the installed runtime and the organization's existing service.

## The experience

1. **Set up once.** The project's normal onboarding provisions the trusted verification client using the contributor's existing access. Governance discovers it. A missing registration or expired sign-in gives the agent a specific next step before any expensive work starts.
2. **Verify.** The agent runs `project-governance verify`. The service identifies the current change and required checks. Accepted work costs no second run. The existing project recipe produces the evidence for any missing check.
3. **Read the result.** The agent reports the environment, candidate, check and receipt. A second authorized developer can inspect the same result. After a lost reply, the original uploader can resume using its saved report.

**Acceptance test.** Start with a clean, enrolled checkout and one real changed file committed. Give a fresh agent only the request above. It must reach confirmed central acceptance without a service URL in the prompt, a new CI workflow or duplicate execution. Repeat in an unenrolled checkout. It must identify the missing setup and leave local checks available.

## Who owns what

Governance supplies the front door. Infrastructure owns the trusted connector, service and identities. Each project owns its test recipes and required coverage. Prove the connection on one existing integration, then one check in a second language. Use existing run and receipt references for evidence. Release approval, GitHub reporting and package publication remain separate.

[Proposed specification](../specs/release-verification-connector.md) · [Implementation plan](../exec-plans/deferred/2026-12-05-release-verification-connector.md)
