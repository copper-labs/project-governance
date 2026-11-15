---
id: spec.desktop-governance-interface
title: Desktop governance component interface
type: spec
status: draft
owner: project-governance
created: 2026-11-15
updated: 2026-11-15
summary: Versioned native desktop component entry with explicit project binding and canonical task ownership.
---

# Desktop governance component interface

The desktop adapter exposes canonical governance operations to an application-owned process. It
is independent of Electron and native model engines. It must not impersonate a Cowork session,
copy the harness implementation or maintain another task/evidence database. Existing installations
retain authority until an explicit consuming-host migration.

## Implemented foundation

`./desktop/v1` exports protocol 1, explicit project enrollment and task operations. The executable
`project-governance-desktop` takes exactly a verified generation directory, workspace root and
host-owned project ID. It refuses to execute outside that generation's installed package. The
existing package inspector verifies the original archive, dependency graph and installed tree;
its archive digest and exact runtime version identify the initial capability announcement.

Initial capabilities are project binding and task start/resume/show/checkpoint. Context, check,
local-commit and native-hook integration remain unimplemented. Capability negotiation must refuse
consumers requiring unavailable methods. Advertising a method does not qualify an installed
consumer journey; the consuming host must prove the exact package pair.

The trusted caller enrolls an actual repository root. Enrollment captures worktree filesystem
identity, Git common-directory identity and the existing canonical database location. Every operation
revalidates enrollment. The async operation scope supplies that explicit context to existing harness
owners; a mismatched path fails instead of rediscovering a sibling or falling back to `.harness`.
No existing project store is relocated by this interface.

Requests bind protocol, request ID, project, worktree, operation and parameters. Task-bound requests
also carry the task identity and expected revision for mutation. Unknown fields, reserved parameter
overrides and wrong session prefixes are rejected. Shared task handlers preserve normal Cowork
behavior; the desktop entry uses its own validated session namespace. No model-callable authorization
or arbitrary command operation is exposed.

The executable uses bounded UTF-8 JSON lines on private stdio. Before dispatch it persists a command
receipt beneath the canonical harness directory. The receipt stores request identity/digest and the
original result, not another task implementation. A repeated completed request returns that result.
Changed input under the same ID is rejected. An interrupted dispatch remains unknown and must be
reconciled; it is never automatically executed again. These receipts need lifecycle/retention work
with their owning storage batch before normal long-lived operation is qualified.

## Qualification limits

This foundation does not qualify automatic context delivery, native hook deferral, project check or
commit execution, external-service isolation, runtime activation or app packaging. The transport's
verified-generation requirement uses the existing immutable package staging contract. Plain source
execution cannot provide a non-null archive identity or impersonate a staged package. Local source
exports support independent deterministic tests; installed and consumer proofs remain separate.
