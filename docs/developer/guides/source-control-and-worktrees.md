---
id: developer-guide.source-control-and-worktrees
title: Work Safely Across Git Worktrees and Codex Chats
type: guide
status: current
owner: project-governance
created: 2026-09-25
updated: 2026-11-10
summary: A practical workflow for owning changes, using Codex worktrees, integrating reviewed commits, adopting governance and cleaning up without disturbing other agents.
---

# Work safely across Git worktrees and Codex chats

Use one active writing owner per worktree. Give independent implementation tasks separate worktrees,
and bring reviewed changes into one project-designated integration branch. Reuse an existing task's
worktree when continuing it; a new prompt, review or governance upgrade does not need another checkout.

These are operating practices, not a new locking service. Governance's recorded intentions help
detect overlap; they do not stop an unrelated process from editing files. The
[RC6 contract](../../specs/engine-rc6-linked-retrieval.md#multiple-worktrees-and-coordinated-upgrades)
owns runtime/index behavior. Its expanded index and cross-version qualification remain planned
until the implementation plan records proof.

## Choose where the work belongs

| Work | Recommended place |
| --- | --- |
| Continue an existing feature or fix | Its current chat and worktree, after checking identity and state |
| Start independent implementation while another writer is active | A separate worktree with an explicit base commit and scope |
| Review changes without editing | A frozen commit or captured diff; another writer must not silently change the reviewed input |
| Integrate completed work or approve a governance pin | The designated integration worktree, with one integration owner |
| Run a device, simulator or local CI lane | The owning task's checkout, with explicit ownership of shared machine resources |

The integration branch may be `main`, `develop`, a release branch or another project choice. Name it
in the project instructions; do not infer it from a folder name. This role does not require a new
worktree if a suitable existing checkout is available.

## Start or resume a Codex task

1. Select the intended project and location. For parallel implementation, choose **Worktree** and
   verify its starting branch. Codex can start with detached HEAD; create a named branch when retaining
   or sharing that work. For an existing task, confirm its actual checkout instead of creating another.
   These controls are described in [OpenAI's worktree guide](https://learn.chatgpt.com/docs/environments/git-worktrees).
2. Verify the directory, branch/commit, dirty files and other linked checkouts. Inspection commands:

   ```sh
   git rev-parse --show-toplevel
   git rev-parse --git-common-dir
   git rev-parse HEAD
   git branch --show-current
   git status --short
   git worktree list --porcelain
   ```

   An empty branch name means detached HEAD. A brand-new repository may have no HEAD yet. Neither
   case is permission to guess a branch, discard files or borrow another checkout's runtime.
3. Read the applicable `AGENTS.md`, scoped guidance and any local overrides. Check for conflicting
   old commands, hard-coded sibling paths, automatic delegation or stale release instructions. Keep
   the root instructions short and link this guide; do not copy it into every agent file.
4. State the goal, owned paths, base/integration target and validation boundary in the existing task
   brief. Use one fixed coding model by default. Extra reviewers or delegated implementation need a
   clear assignment; they do not inherit permission to edit the parent's checkout.
5. Use the project's normal pinned runtime and task/context entry. Inspect readiness through the
   local launcher, for example `.governance/runtime/bin/project-governance doctor`. If it is absent,
   use that project's documented exact-version bootstrap. Do not copy a sibling's `.governance`
   directory or invent new installation commands.

Codex chats and filesystem isolation are different things. Several Local chats can point at the same
checkout; a conversation fork alone is not proof of a separate worktree. Read back the path before
writing. Pinning or naming a chat does not reserve files, a branch, a port or a simulator.

Use project-owned [local environment setup](https://learn.chatgpt.com/docs/environments/local-environment)
for repeatable worktree preparation. Our recommended setup installs declared dependencies and the
already approved governance pin; it does not discover a newer release, merge branches, run full CI
or launch devices on every new chat. Keep credentials in the approved local environment, not Git.

## Prepare the first push

For a named branch without an upstream, use the remote-tracking integration target already declared
by the task or project. Set `declared_target` to that exact `<remote>/<integration-branch>` and run
this preparation in the owning checkout before its first push:

```sh
git branch --set-upstream-to="$declared_target"
```

Git validates the target and records it as this branch's upstream. Missing or invalid targets stop
preparation. Keep an existing upstream unless its change is deliberate. This command preserves the
branch tip, index and files, including dirty work and divergent local integration branches.

Use the project's ordinary authorized `git push --set-upstream <remote> <topic>:refs/heads/<topic>` afterward. During
the first push, the explicit topic refspec selects the feature destination, and the managed hook resolves the declared upstream into the exact comparison commit
and takes the candidate from Git's ref-update input. After success, Git records the published topic
as its upstream. Existing remote branches continue to use Git's supplied old remote commit.

A missing comparison returns `pre-push-base-unavailable` before dispatch. The explicit
`GOVERNANCE_BASE_REF` invocation remains available for a deliberately selected comparison. The
packaged Work skill supplies the same preparation at implementation entry.

## Keep parallel work from colliding

Separate worktrees protect source edits, not every resource on the computer. Assign a distinct port,
output directory and test identity where supported. For shared Metro processes, build daemons,
simulators, physical devices or databases, use the project's governed workflow and ownership records.
Two tasks cannot independently reset the same resource safely.

Before stopping a process or clearing a cache, establish its owner and scope. Do not use global
`killall`, port killing or broad cache deletion to repair one task. Release only resources the task
owns, and retain unresolved cleanup ownership until reconciled. An idle chat is not proof its build
or device job has stopped.

If two tasks need the same source area, agree on a small interface or land the shared change first.
Otherwise serialize that portion. Independent branches can still produce logically incompatible
changes even when Git reports no textual conflict.

## Save and review a coherent change

1. Finish one small, reviewable slice. Run the relevant focused checks using the project's governed
   commands and keep their source identity and result references.
2. Inspect both working-tree and staged diffs. Stage only owned files or hunks; avoid `git add -A`
   when unrelated edits are present. Never stash, reset, revert or amend another owner's work.
3. Follow the [change narrative contract](../../specs/change-narrative-contract.md), then commit when
   authorized. Keep hooks enabled. A failing check is a diagnosis/recovery task, not a reason to use
   `--no-verify` or claim the work is accepted.
4. Record the exact reviewed commit or captured subject. Later edits invalidate only the affected
   review/proof; do not attach an old passing result to new source without checking applicability.

Review may happen in Codex's diff view or through another explicitly requested reviewer. A reviewer
gets a fixed input and returns findings. The implementation owner applies fixes and records which
revision was rechecked. A successful model response is not test evidence or operator acceptance.

## Integrate without disturbing another task

Use the project's existing PR or local integration process. Local CI and remote CI may produce the
required evidence; both must bind to the candidate being integrated. Publishing, pushing and release
actions keep their existing authorization rules.

1. The source owner supplies its branch and exact commit, scope, checks and unresolved issues.
2. The destination owner confirms no other writer or active job will be disrupted by changing that
   checkout. Preserve any unfinished destination work before integration; do not silently stash it.
3. Integrate one coherent batch. Prefer the project's normal merge policy for shared branches.
   Rebase only a branch whose owner has agreed to rewriting it and whose collaborators are paused.
   Cherry-pick deliberately when only selected commits belong in the target, preserving provenance.
4. Resolve conflicts from both changes' intent, not by choosing all of “ours” or “theirs.” Recheck
   shared APIs, dependency locks, migrations, generated outputs and tests affected by the combination.
5. Validate the resulting destination subject. Source-branch results remain history; a clean textual
   merge is not proof of correct behavior. Follow the [validation strategy](../../governance/validation-strategy.md)
   for focused checks and the required integration boundary, without repeating unrelated full CI.
6. Resume other tasks from their own trees. A merge does not move their task bindings, close their
   tasks, copy a retrieval cache or authorize them to continue against a different checkout.

```mermaid
flowchart LR
  A[Approved base] --> B[Task A worktree]
  A --> C[Task B worktree]
  B --> D[Reviewed commits]
  C --> D
  D --> E[One integration owner]
  E --> F[Validate merged result]
```

Codex **Hand off** moves a chat and its work between Local and Worktree. It is useful when changing
where that same task runs; it is not our substitute for reviewing and integrating an independent
feature. Verify destination ownership first and recheck task/runtime identity afterward. Ignored
local state may not transfer; bootstrap the destination deliberately. See
[OpenAI's handoff description](https://learn.chatgpt.com/docs/environments/git-worktrees#working-between-local-and-worktree).

## Adopt governance once, install it in each worktree

Use one integration owner to qualify and commit a governance version, profile and hook change. Keep
manual adoption for this coordinated workflow. Other worktrees receive the approved tracked files
through Git at their own stopping point, then reconcile their own local installation to that pin.
An upgrade in one tree must not switch another tree's active job to a different runtime.

| State | Boundary |
| --- | --- |
| Version pin, profile and managed instructions/hooks | Tracked source distributed through Git |
| Installed runtime selection and active runtime readers | Owned by each worktree |
| Native startup receipts | `startup.sqlite` beside each worktree's installation registry |
| Codex project hook definitions in linked worktrees | The RC8 adapter uses the observed main-checkout source; verify actual discovery for the current host/version |
| Default task/history database | Shared by linked worktrees under the Git common directory; task/session/workspace bindings remain distinct |
| Maintained RC6 source index | Disposable per-worktree cache; never merge or copy its database |

Git shares repository configuration by default, while HEAD and the staging index belong to each
worktree. A normal branch should not be checked out by two active worktrees. Preserve the governance
installer's relative `.githooks` path and worktree-configuration guards; do not write a shared
absolute hook path into one sibling. See [Git's worktree documentation](https://git-scm.com/docs/git-worktree)
and [hook-path configuration](https://git-scm.com/docs/git-config#Documentation/git-config.txt-corehooksPath).
The tracked Codex hook resolves its current Git root, then calls that tree's ignored launcher. If
an older managed hook still names one checkout by absolute path, reconcile it at the cutover seam;
do not carry it into a linked worktree or share its receipt database.

Codex's hook **definition source** is different from the command's execution root. The RC8 adapter
uses the observed main-checkout source for linked worktrees, even if the linked `.codex/hooks.json`
was updated. This is version-qualified adapter behavior, not a guarantee about every Codex host.
RC8 reports that expected source through `doctor --capability context` and the migration plan;
native hook discovery must confirm what the current host actually selected.
A stale main-checkout hook must be repaired through that checkout's backed installation first,
with affected active agents paused at a seam. Then reconcile each active tree's own runtime.
No extra branch is required, and an installer in one tree never implicitly edits its siblings.
See the [RC8 contract](../../specs/engine-rc8-hook-sources.md).

RC10 prompt output names the actual execution workspace/locator and the shared definition source
separately. Its `context-route --entry <id>` reference only replays a validated packet in that same
worktree and session. A missing entry does not search siblings or silently choose a different task.
If a chat is attached to the wrong directory, correct that host attachment first; changing AGENTS
or copying another tree's receipt cannot repair it. See the
[current context-use contract](../../specs/engine-rc10-context-use.md).

After changing the shared definitions, review their normal host trust and inspect native hook
discovery from each active worktree. Confirm the selected source, command and timeout, then a
normal prompt receipt. A correct local file or successful `doctor` is not proof of host execution.
Restarting an old conversation cannot repair a stale shared source on disk. Reconcile inactive
older trees before reopening them; do not assume a compatible hook implies a compatible runtime.

If a merge brings a new pin, resolve the installation footprint, drain that destination's readers,
manually reconcile its installation, and verify tracked managed files match the resolved merge
index before its commit hook. Do not bypass a lock/runtime mismatch. The RC6 plan requires proof of
this sequence; automatic startup adoption remains forbidden during an in-progress merge.

SQLite transactions protect shared history writes, not compatibility between different runtime
versions. RC6 keeps schema 6 but uses a clean cutover: finish RC5 jobs and reconcile each linked
worktree before it resumes shared-history writes. Mixed RC5/RC6 writes are not a release claim. An
incompatible future migration requires all shared-store users to pause and an explicit backed-up
migration. Pausing only the integration tree is insufficient. See the
[authoritative worktree contract](../../specs/engine-rc6-linked-retrieval.md#multiple-worktrees-and-coordinated-upgrades).

## Close work and recover disk space

Before removing a checkout, confirm its work is integrated or intentionally preserved, its dirty and
ignored artifacts have been assessed, its jobs/resources are finished, and no active chat still needs
it. Use the managing application's cleanup or Git's worktree removal, not a recursive directory
deletion. Removing a worktree and deleting its branch are separate decisions.

Codex-managed worktrees can be cleaned up when chats are archived; permanent worktrees have a
different lifecycle. Preserve deliverables and evidence before archiving, and use permanent storage
for long-lived work. Do not treat the chat archive as the only backup of runtime evidence. Current
behavior is described in [OpenAI's cleanup guidance](https://learn.chatgpt.com/docs/environments/git-worktrees#worktree-cleanup).

Reuse immutable dependency downloads when supported, but do not share mutable build directories or
runtime registries merely to save disk. Start by removing qualified obsolete checkouts, rather than
making active tasks depend on one another's caches.

## A short task handoff

Keep this in the existing task brief or handoff; it is not another mandatory tracking database:

```text
Goal and acceptance:
Repository / actual worktree:
Branch or detached commit / intended integration target:
Writing owner / scope:
Governance pin and installed version:
Reviewed commit or source subject / check evidence:
Active jobs, ports, devices and unresolved cleanup:
Next action and work that must be preserved:
```

The next owner verifies this against the checkout before acting. Folder names, old chat messages and
previous adoption receipts are useful leads, not proof of the current worktree or installed runtime.

## Keep an existing conversation usable after an upgrade

A runtime upgrade changes the installation and managed hooks. It does not change a Codex chat's
working directory. A chat started in the main checkout can still run shell commands in a linked
worktree; that does not move its prompt hook or its default file access to that worktree.

During upgrade preparation, compare the chat's actual directory with the intended task checkout,
its explicit continuity binding and the most recent native packet's execution workspace. Perform
this comparison before releasing idle startup reservations; archiving and restoring a chat preserves
its directory and does not repair a mismatch. Record the saved checkpoint and next action in the
existing handoff. A mismatch found before installation remains a separate continuation problem.

When choosing a different implementation checkout, prefer establishing its host attachment before starting
work there when the host supports it; prefer host-managed creation when a new isolated checkout is
needed. Reuse an existing checkout rather than create another copy to repair attachment. Check this
at the checkout transition, not before every command. Git registration alone does not attach a chat.

If these locations differ, automatic context remains local to the chat's folder. The alignment
notice is not a blanket stop-work instruction. Independently authorized work can continue in a
target checkout explicitly selected by the operator or an existing assignment. Verify that checkout
and follow its own admission, using its pinned runtime and task binding where required. Recorded
bindings do not select a target. Host permissions, required guidance and review disclosure limits
still apply. Do not consume the original folder's entry as
target context or bypass a host access denial. Runtime admission never overrides host permissions: do not reach a denied target another way.
An unsupported or failed attachment alone does not invalidate independently authorized work. Restore automatic prompt context through a supported host operation
when available, or resume a saved checkpoint in a chat already attached to the existing directory.
These restore automatic context, not authority for other work. If user action is necessary, explain
that specific limitation without stopping unaffected work. Do not run competing reattachment attempts or modify host ownership records.

For a CLI fork, verify the returned new conversation id and its actual working directory before
continuing. Sending another message to the original desktop chat does not address the fork. A
read-only resume owned by another host is a conversation-ownership issue, not evidence that all
other agents must stop. Do not recommend quitting the whole app to repair one task.
The [official conversation API](https://learn.chatgpt.com/docs/app-server#start-or-resume-a-thread)
distinguishes resume from fork and permits explicit directory configuration; the available desktop
controls remain host-dependent. Governance diagnoses identity and never edits the host's session
database to simulate reattachment.

After restoring attachment, verify the exact runtime pin, local task binding and normal context entry in that directory.
An installation/version/doctor pass proves installation health, not successful task continuation.
Keep that distinction in the upgrade report until the continuing conversation produces a normal native
prompt receipt in the intended checkout and resumes its saved task without repeating completed
work. A direct shell context command or unchanged chat metadata does not establish this host proof;
do not synthesize a prompt event to claim it. Keep the prior receipts and spending intact. A passing
focused check does not clear an unrelated full-hook failure, and an expired project proof record
needs evidence-backed project maintenance.

## Temporary checkout closeout

Reuse the existing checkout when safe. Record the creating task immediately for each extra checkout, including delegated work. See the [ownership contract](../../specs/worktree-ownership.md) for claim, retention, handoff and the read-only inventory. Store evidence needed after removal in durable storage. Retire a local branch separately once its work is integrated and no user, worktree or pull request still needs it.
