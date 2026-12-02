---
id: spec.engine-desktop-project-registration
title: Use the desktop harness without installing into projects
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: The desktop application owns the runtime and project registrations. Opening a project or updating the app requires zero installation writes in its repository.
---

# Use the desktop harness without installing into projects

## Operator experience

Choose **Add project**, select a checkout, and see its detected build and test commands. The project follows the desktop application's governance and harness version. Updating the application once makes the new default available to every registered project. A source repository needs no governance package, lockfile, generated instructions, marker, hidden runtime directory or Git configuration change to participate.

This is the proposed 5.x desktop path. The existing standalone installation contract still serves projects that deliberately use it. Standalone 4.x availability is a distribution concern. The 5.x desktop journey has no external-host dependency. [Standalone installation contract](engine-shared-local-runtime.md) · [Delivery plan](../exec-plans/completed/2026-11-21-development-harness.md)

## What Add Project does automatically

1. Resolve the chosen folder to its checkout and worktree identity. Reuse its registration on a second add. Prepare a project-specific external state location and bind the app's active runtime.
2. Read the checkout's ordinary build manifests, scripts, test configuration and existing project instructions. For example, a project already declaring `npm test` can expose that command in its Ply profile. Discovery only reads files. Execution happens later through the task's normal grant.
3. Apply shared defaults and save just this project's exceptions in the desktop registry. Open the project immediately for planning and show detected checks. If two plausible test commands cover different targets, show the choices when the task needs that check. An unresolved check leaves that claim open.
4. If implementing the product actually needs a missing script, new dependency or new test, show the specific proposed source change in the normal task diff. Adding a project does not itself authorize edits to authored files, package installation, or hook replacement.

The initial product supports operations launched through the desktop app only. A native model worker launched by the app inherits the same bound task and allowed operations. No separate host enrollment, terminal shim, machine-wide hook or CI connection is needed for this path. Removing the registration releases the app binding without uninstalling anything from the checkout.

Before sending a native chat turn, the host reads project context through the registered
project's desktop interface. The request names the current task, session and revision.
Validation reads the task store without writing to it.

## Where things live

| Owner | What it keeps | When it changes |
| --- | --- | --- |
| Application installation and existing runtime registry | One verified runtime generation per version, its host protocol and the active default | Install or update the app. Retain a previous generation while a task or rollback needs it. |
| Existing desktop project catalog | Project ID, approved checkout, Git common-directory and worktree identities, selected project profile and exceptions | Add, move or remove a project, change a project-specific rule, or attach another checkout. Registration belongs to the machine in phase one. |
| Governance and harness application data | Per-project task and graph state, policy revisions, grants, evidence and exact runtime used | Work progresses. The host accesses these through the existing public interface. No new shared database authority is needed. |
| Source repository | Product source, tests, build scripts, and any versioned project instructions, PRDs or plans the team chooses to author | Ordinary product work. Reference the existing scripts and documents. Keep shared machine policy in one place. |

New registrations inherit the app defaults. Project exceptions record just the differences, such as a device check required before release. An app update cannot silently add authority to send data, spend money or publish. Effective policy records which shared revision and project exceptions governed each attempt. Phase one needs no sync service. Later a team can distribute the same profile by stable ID from a shared service; local paths, private transcripts and credentials stay machine-specific.

## What the implementation must do

1. **Split registration from hook installation.** Accept the chosen checkout through the existing public desktop API. Read Git identity, bind it to the existing project record, and resolve application-owned paths. Opening, updating, or removing a registration must not write into the worktree, its Git common directory, linked-worktree configuration, package files or user-global Git settings. A moved checkout can be rebound after identity verification. A fresh clone at an old path requires explicit association. Normal product edits and deliberate creation of working trees are separate operations.
2. **Pass the binding into every runtime operation.** The host handshake supplies the verified runtime reference, project/worktree identity and approved external state root. Resolve task storage, check output, graph, context index and policy through that binding. An unavailable binding stops the affected operation. The desktop path cannot silently fall back to a database under Git or resolve an executable from the repository. Reuse the existing store and registry implementations.
3. **Run checks at the boundary the app owns.** Before accepting a change, committing on the operator's behalf or releasing a candidate, the existing governance executor evaluates the applicable rules against the exact candidate and records the receipt. A worker can edit its isolated checkout. It cannot use a generic tool to exercise protected commit, publication or release authority outside the governed operation. A native provider whose tools cannot meet that boundary is eligible for narrower work only. Preserve authored Git hooks during ordinary Git operations. Honor existing required check evidence where it can be bound to the same candidate and avoid dispatching the same effect twice.
4. **Update once and resume safely.** Stage the verified generation and check protocol and storage compatibility before activating it. Select it for new eligible work across the registry. In-flight work resumes on its recorded compatible generation, or waits for an explicit migration when the old and new state formats cannot safely coexist. Preserve a recoverable copy for a storage migration. A single update must not visit every repository to rewrite integration files. Version 1 can deliver the runtime with the app; a separate component updater is unnecessary.
5. **Make the coverage visible.** In the desktop app show the effective version, policy and which operations it can enforce. A terminal, another IDE, or a remote CI runner can act while the app is closed. External terminal and remote CI enforcement are outside the desktop-only release scope.

## Acceptance examples

- Register two clean repos, one with authored hooks and a linked worktree. Open and reopen them, exercise a task with its evidence stored externally, update the app and remove one registration. Compare tracked, untracked and ignored paths, Git configuration and hooks before and after registration and update. Neither those operations nor removal change repository content or Git setup. Reopening the remaining project resolves its own task and policy.
- Run two projects with different test commands. Both inherit a new compatible default. Only the mobile project runs its device requirement. Each receipt resolves the actual code revision, check, policy and runtime. A renamed or replaced checkout cannot inherit another project's grant by matching its path.
- Keep a task idle during a compatible update. Restart the host. Its earlier receipts keep the old executable digest and its next attempt uses the new one. A live worker delays activation until a safe boundary. Interrupt update or migration and prove recovery from the retained generation and state.
- Open a repo used by a pinned standalone 4.x integration. Read its instructions and detect its hook owner. Preserve the pin, hook target and 4.x state. Where the two integrations cannot establish exclusive ownership of a protected operation, show the conflict and withhold that operation.
- Attempt the same failing candidate through the app's commit operation, through a native worker's raw tool path, and from another terminal. The app blocks its commit, constrains or refuses the raw worker path, and makes no claim to have intercepted the external terminal. External merge enforcement would need its own future qualification.

Batch 1 proves registration, external state and a governed check on a clean fixture. Batch 4 proves actual desktop update, provider capabilities, version coexistence and rollback across two disposable projects.

See [desktop updates and recovery](engine-desktop-updates.md) for what happens to registered projects and open tasks when the installed version changes.

## Desktop bridge baseline and 5.0 decisions

The planning checkout starts at `799e9f28` (4.2.0). The desktop bridge reference is commit `b5dbc30b454f43fa37ddbf8b910cd77f79d319f0`. The corresponding reference archive is `organta-project-governance-4.7.0.tgz` with SHA-256 `058b2ffe53d4036612f6b05907fab42c4449564cda6e2b269ace901ab4bbedb9`. Use the pinned tree when locating the existing API. The implementation branch must incorporate the recorded owners before extending them. [Versioned desktop contract](https://github.com/copper-labs/project-governance/blob/b5dbc30b454f43fa37ddbf8b910cd77f79d319f0/docs/specs/desktop-governance-interface.md) · [Installed archive-pair test](../../tests/desktop-update/installed-runtime.test.mjs)

| Existing behavior | Decision for the bundled desktop |
| --- | --- |
| Task store in the Git common directory and managed hook enrollment | New registrations use application data and leave Git untouched. If enrollment already owns a task store or managed hooks, refuse conversion with reason `existing-desktop-enrollment`. Leave the original tasks and hook targets usable. Opening an empty parallel store would lose the apparent history. An explicit migration can come later. |
| Standalone runtime lock refuses desktop enrollment | A standalone marker alone permits a new external registration. Preserve its own hooks and pin. When a live writer holds the same checkout, the desktop must withhold writes until exclusive access is proven. |
| Request receipts, check sandbox, applying a verified change and committing | Extend the public bridge operations and their existing owners. Keep replay, conflict, unknown outcomes and sandbox checks. Bind each protected action to the approved candidate. |
| Upgrade drains live readers and the prior bridge lacks verified rollback | Keep one active runtime. Drain active operations and the background reader. Add recovery before successor writes only when the previous combination reopens and the successor issued no effective or uncertain request. A predecessor effect can survive a compatible update only if the reopened owner can still reconcile its original key. |

Batch 1 first exercises both a freshly registered checkout and a populated legacy enrollment. For the latter, snapshot Git state, verify the specific refusal, reopen the same task through the old entry and resolve the hook target. Require zero changed files and zero new task stores. Batch 4 repeats this on the installed app with an independently held legacy writer lease.
