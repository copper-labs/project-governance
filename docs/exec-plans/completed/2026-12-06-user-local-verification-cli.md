---
id: plan.user-local-verification-cli
title: Deliver CLI verification from an ordinary account
type: exec-plan
status: completed
owner: project-governance
created: 2026-12-06
updated: 2026-12-06
summary: Qualify the developer CLI against a frozen service provider and an independently observed check.
---

# Deliver CLI verification from an ordinary account

The [specification](../../specs/user-local-verification-cli.md) defines the provider request and the developer experience. Governance owns discovery and dispatch. The service owner delivers the provider, foreground execution and authenticated developer receipt readback.

- [x] Implement release-pinned loading, offline binding and compatibility with managed enrollment. Exercise both transports, reject changed provider bytes and validate the checkout and returned protocol.
- [x] Review the boundary and reconcile findings. Build the package. Qualify the exact service-owner artifact from two clean checkouts on a supported host, including a failed check, an unknown submission and rejection of each receipt class by the other reader.
- [x] Exercise one ordinary local check with the installed CLI and ordinary user permissions. Match the independent service readback to the original. Record the environment and any remaining limits before publishing the reviewed archive.

Keep project identities, service receipts and host-specific measurements in the external integration ledger. A rehearsal receipt qualifies the developer path only within its declared environment.

Stable 4.11.0 shipped after an installed foreground check and matching receipt reads from two checkouts. The installed protected command refused the developer receipt. The published archive and release metadata matched the qualified originals.
