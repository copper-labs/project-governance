---
id: spec.delegated-chat-organization
title: Find delegated work across hosts
type: spec
status: current
owner: project-governance
created: 2026-12-07
updated: 2026-12-07
summary: Give new delegated jobs short display names and organize them using each host's supported features.
---

# Find delegated work across hosts

A developer using Claude Code or Codex can start the same managed provider job and find it again. The parent supplies a short, display-safe title, such as `Review checkout cleanup`. The job and its result live in the existing provider store. The title is presentation only. Use the job digest and native conversation ID for verification and follow-up.

## Public API Impact

Contract digest: `sha256:64eb2d6316ee93bbdfdbdfcbfec06f94459a4f9aaa3d9eda164e551ce42f9913`

`assignment.title?: display-safe string (1..96 UTF-8 bytes); provider-list.jobs[].title: string`

Add optional `assignment.title` to provider submissions. Managed `provider-list` rows expose a display title. Old requests remain readable. Omission uses a neutral label with a short digest of the job ID. Never derive display text from prompts, paths, free-form roles, evidence or context. Accept 1–96 UTF-8 bytes, beginning with a letter or number. Allow letters, numbers, ordinary spaces and common title punctuation. Reject controls and invisible formatting. Titles appear in the job record, native history and potentially synced sidebar. Claude names also appear in process arguments. The request digest binds the title. The model prompt and telemetry omit the display field. The submitting agent must select text suitable for display.

```json
{"role":"review","constraints":"","context":"","title":"Review checkout cleanup"}
```

## Host behavior

Give new Claude Code sessions a native name where the installed client supports it. Give new Codex sessions a native title and place them in the single sidebar section named `Delegated work` where supported. Reuse that section across projects. The developer creates the section once. Move only when one complete bounded native lookup finds exactly one match. A native move acknowledgment and desktop readback are distinct. The desktop parent can organize a verified fresh conversation using its own control. Fresh Claude sessions use the native name on identifiable supported installations. Custom clients and older versions can always use the shared listing. A missing optional host feature must leave the job runnable and discoverable through Governance. Gemini and hosts without a known sidebar API can use the shared listing. A named session is still resumable. Follow-up uses the existing identity and respects manual renames or moves. Existing history is outside this migration.

## Acceptance

1. A fresh, explicitly titled job has the same display label in Governance from either parent. A legacy request lists without exposing its contents.
2. Native presentation failures never resubmit, block or change work, permissions, admission, requests already in flight or completion evidence. Malformed execution protocol still fails closed.
3. Only new sessions are organized. Exercise supported host contracts, a missing capability, duplicate/absent sections, concurrent submissions, and exact conversation follow-up.

```governance-spec
{"version":1,"criteria":[{"id":"R1","claim":"Shared listing binds a display-safe title or neutral fallback to the existing job.","verification":"mechanical"},{"id":"R2","claim":"Native presentation is fresh-session-only and optional.","verification":"mechanical"},{"id":"R3","claim":"Legacy replay, guarded execution and exact-session follow-up remain usable.","verification":"mechanical"}]}
```
