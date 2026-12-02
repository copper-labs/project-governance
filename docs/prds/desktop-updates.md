---
id: prd.desktop-updates
title: Update the desktop app and its development runtime
type: prd
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: One desktop update reaches registered projects while conversations, running work, evidence and permissions survive interruption or recovery.
---

# Update once and keep working

An operator with several projects installs one desktop update. The next time they open the app, they can tell which version is ready, resume a conversation, and start work without visiting any repository to repair its setup. The governance engine and harness ship as one verified runtime inside the app for 5.0.

## Operator journeys

| ID | What happens | What the operator should see and be able to do |
| --- | --- | --- |
| D1 | An app update changes the UI and carries the same runtime. | Reopen the same project and conversation. Drafts, attachments, task links and settings survive. The runtime stays selected. If the app's own database changes format, its migration is reported and protected independently. |
| D2 | The bundle includes an updated engine or harness with compatible state. | Update once. New eligible tasks in every registered project use the new runtime. An idle task keeps its history, policy and allowance. Its next attempt uses the new compatible runtime. Earlier attempts still show the version they used. Active operations keep their executable until they settle or reach a proven safe boundary. |
| D3 | The update arrives while a worker is running a check, a repair or a release operation. | The app names the work it is waiting for and lets the operator continue safely or finish later. After relaunch, recover the original operation. An unknown outcome stays visible until reconciled. |
| D4 | The update needs a new storage format. | Preserve the original state first, pause affected writes, migrate once and verify the result. Resume with the same task, history, project restrictions and source evidence. Insufficient space or an unsupported format leaves the original recoverable. |
| D5 | Staging fails, the candidate cannot start, or the computer restarts mid-update. | Show the last working version and a specific reason or recovery action. Restarting or clicking Retry observes the existing update. The operator does not reconstruct tasks or edit repositories. |
| D6 | An operator needs to return to the previous version. | Before any new writes, offer the verified previous compatible combination. After new work or an uncertain effect, retain successor history and guide recovery. Show which work can resume and which still needs the successor. |
| D7 | Shared defaults change and individual projects have exceptions. | Both projects pick up the compatible update. A mobile project's required device check remains required. A local-only project's data stays local. New grants go through the normal permission path. |
| D8 | Two windows open together, or a laptop starts offline. | An already bundled verified update works offline. Both windows observe one installation and activation. Missing candidate bytes leave the working installation available with a clear status. |

Use short, action-oriented status text: “Update ready for new tasks,” “Waiting for the packaging task,” “Using the previous version,” or “Recovery needed — the release result is unknown.” Show versions and the affected task on demand. Routine compatible updates need no per-project prompt.

**Acceptance boundary.** Prove the journeys on two disposable registered projects with distinct policies, including a project carrying pre-existing standalone metadata. Registration, activation, recovery and rollback leave repository files, Git configuration and hooks untouched. A feature pass, release grant or learning record keeps its original provenance. The first desktop release needs neither independent background component downloads nor central graph deployment.

[Update and recovery specification](../specs/engine-desktop-updates.md) · [Regression harness](../../tests/desktop-update/README.md)
