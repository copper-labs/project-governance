---
id: plan.harness-delivery-whole-workflow
title: Batch 4 — Whole workflow and release rehearsal
type: exec-plan
status: completed
owner: project-governance
created: 2026-11-21
updated: 2026-11-22
summary: Qualify the integrated operator, provider, test, device and release boundaries against a disposable product.
---

# Batch 4 · Whole workflow and release rehearsal

**Exit demonstration.** Start with a product request, amend it during implementation, switch workers after two real failures, retrieve a previous lesson and verify the result on the required target. From a freshly reopened client, identify which requirement revision, candidate and review reached the release destination. Use a local recording destination and synthetic grant. [Master plan](../2026-11-21-development-harness.md)

## Build together

Connect the consuming IDE's prompt control and task timeline to the same command and event interface as the CLI. Complete one realistic lifecycle fixture through PRD revision, specification, approved work items, architecture review, local code-quality and unit checks, end-to-end or device checks, independent feature review and release preparation. Drive release through the existing owner and target-specific grant. A project decides which check kinds and devices its product requires. A verified feature and a successful publication have distinct receipts.

Use the [governed journey scenario register](../../../../tests/governed-journey/README.md) for end-to-end variations, deterministic injections and independent expected results.

## Tests to author at this checkpoint

| Named case and boundary | Steps | Pass condition |
| --- | --- | --- |
| `surface/composer-reconnect` · real consuming host | Type a draft with attachment; toggle Auto, pin next, then task pin. Send, switch tasks, edit twice, close the host during handoff, reopen. | Draft and attachment survive the toggles. Each command is attached to its selected task and exact revision. The UI shows actual pending vs acknowledged steering, route and override reason. One writer. |
| `pipeline/requirements-to-release` · installed entry, offline | Start the queue-replay fixture from a PRD. Add ordering during an old green run. Amend and approve the affected plan, deliver a failed local fix, retry once, repair via successor and obtain independent review on the combined candidate. Then rehearse publication to a local destination. | Latest criteria hold; unaffected work survives; old green cannot advance the amended stage. Trace release → candidate → required check runs and review, then back through the plan and specification. A separate log records one authorized publication. |
| `pipeline/review-finding` · governance and runner | Make unit tests pass but return an architectural objection (writer bypasses the store) and a code-quality finding. Fix both and swap the reviewed tree before closing the feature. | Findings hold their owning claims. Revised evidence and a review bound to the combined tree are required. Swapped-tree review cannot close the feature. |
| `pipeline/target-evidence` · offline integration plus live target | Supply a green unit check and desktop UI result for a required mobile restoration journey. Then run the scripted UI journey on its named target; interrupt and rerun. | Missing or interrupted device proof stays open. Verified result identifies target, build, candidate, test and observation. The offline stub proves admission logic. Only an actual target run qualifies that device path. |
| `pipeline/repair-with-device` · installed Governance and live target | Carry the revised queue requirement through two failed repairs, a verified successor and independent review. Build and test the iOS app with the corrected module. Interrupt result recording after the local destination commits. Restore the Rust graph and use the lesson in a second task. | Release requires the exact native result. The tested app and the retained ZIP contain the same module, executable and manifest. Recovery waits for the original receipt and never creates another one. The later worker uses the reviewed lesson. |
| `release/unknown-delivery` · release adapter | Run with missing grant, wrong target, valid grant, destination failure and lost ACK after the destination records success. Reopen the task and reconcile. | Zero outbound effects for missing or wrong authority. Preserve verified candidate on failure. Resolve the original operation through destination evidence or surface unknown; no automatic duplicate publication. |
| `loop/pipeline/whole-feature` · model independence | Replay with scripted workers and graph offline, then restore the graph. Separately qualify one actual permitted local route and one native subscription route for their advertised capabilities. | Offline decision and receipt assertions are repeatable; learning catches up once. Live records state observed model or opaque identity, supported steering, cancellation and settlement. No claimed capability rests on a simulated host alone. |

**Telemetry acceptance.** In the installed desktop, reopen the task and expand its trace from stage to attempt and check. Show an admission refusal with zero dispatches, two decisions citing one qualifying check, and an input change requiring a fresh run. Confirm the reasons and original evidence links. Verify the shared check counts once and only the fresh run adds elapsed work and usage, if any. Read the unresolved release operation and update phase in the project report, then reconcile and reopen. Verify both against the original destination receipt and journal. [Counting rules and fixtures](../../../specs/engine-harness-telemetry.md)

The signed desktop passed `surface/composer-reconnect` in the background. Both the
draft text and its image survived the routing changes. The starting image and saved
follow-up stayed with their own chat. After two edits and a restart, the original
dispatch settled once. Its old result could not apply on the revised task. The current
proposal applied and passed the independent check with both revisions visible in the
trace. The captured worker requests carried the approved requirements. Image bytes and
names stayed in the local attachment store. [Run the signed case](../../../../tests/governed-journey/README.md#signed-composer-case)

Run every installed case E01–E25. Give E17, E20, E21 and E25 deterministic crash and authority-change barriers. After an ambiguous external effect, change the candidate or target and verify that recovery can settle only the original operation. Retain the external send count and receipt. [Scenario register](../../../../tests/governed-journey/README.md)

`E01` passed in 69 seconds through the signed desktop. The operator approved the new
replay plan, applied one local proposal, and passed lint, replay checks and an independent
review for the same candidate. The recording destination retained one receipt and the
exact module. The test ran the retained module and traced its digest to the candidate,
the two verification stages, the approved plan, the specification bytes and the PRD.

`E02` passed in 70 seconds. “Looks good” stayed in the follow-up inbox while the exact
plan preview was open. A dispatch through the host was refused and the worker recorded
no calls. Explicit approval admitted one proposal and the release completed.

`E03` passed in 83 seconds through the signed desktop. The operator added ordering
with the original uniqueness check pending, then removed it from the next reviewed
follow-up. Replaying the same removal after reconnect returned the original revision.
The old passing check stayed on the original revision. Fresh lint, checks and independent
review qualified the final revision, and one local release retained the uniqueness claim.
Opus 5.5 High reviewed the action's task and revision binding, exact retry and undo, with
no high or medium finding.
[Run E01 through E03](../../../../tests/governed-journey/README.md#first-release-and-changes-to-requirements)

`E04` passed in 74 seconds through signed Ply. With two worktree tasks open,
Ply kept the ambiguous note in the source inbox and asked the operator to choose
its target. Selecting the other task preserved its draft and left both revisions
and checkouts unchanged. The host refused a request carrying the wrong task ID.
The operator entered and approved a clear requirement in the chosen task. Each
task ran its own proposal, checks and independent review. Revision 3 reached the
local staging destination and revision 4 reached the local production destination.
The original candidates and receipts matched the owner records after restarting.
The signed single-task follow-up test also passed. Opus 5.5 High rechecked the
scope, source reference and separate delivery evidence with no high or medium
finding remaining.
[Run E04](../../../../tests/governed-journey/README.md#first-release-and-changes-to-requirements)

`E07` passed in 24 seconds in the signed desktop. Ply disconnected before the assertion, and the
isolated checker stopped with confirmed process cleanup. The next two host instances
observed the same failed receipt. The first terminal write was lost and the second
settled the original reference. Neither observation consumed a dispatch or qualified a
defect. A new run of the same candidate passed and produced the only verification event.

`E08` passed in 29 seconds through signed Ply on the qualified macOS build. A
fresh native chat received the project rules through its bound Governance context
read. Task and revision validation opened the task store read-only. The old
worker stopped and its child kept writing in the original checkout.
Ply refused the successor before and after reopening. It offered Continue once the
child exited and the original job was removed. The successor wrote the expected
candidate in a new native session on the same canonical task. The test matched the
file bytes, input receipts, and order of writes. Opus 5.5 High rechecked the
ownership proof, fixture cleanup, and read-only binding. No high or medium findings
remained. [Run E08](../../../../tests/governed-journey/README.md#native-writer-handoff-and-reconnect)

`E10` reproduced a passing stage on still-broken code after replacing the in-repo
assertion. With `check.assertion_inputs` in the approved plan, the signed case passed in
30 seconds. The runtime refuses
the changed assertion and a modified check pack before dispatch. A passing receipt that
omits the approved file also leaves the stage open. The operator adds a regression to
the plan and approves it alongside the original. A green run before reproducing the
declared failure cannot close the stage. Both the named failure on the old candidate
and the pass on the repair must cite the approved assertions. The final run is the only
one accepted to verify the stage. [Assertion input contract](../../../specs/engine-4-verification-feedback.md)

`E11` passed in 100 seconds through signed Ply. The first proposal passed the replay
checks and failed lint. Fixing lint alone left the independently observed store-boundary
issue open. Checks then passed on two different staged candidates. After all checks and
review passed on one candidate, a second replacement also invalidated its release preview.
Both replacements produced zero delivery effects. The persisted trace named the exact
inspected Git commits, selected-file digests and original passing runs, with their runtime
lock, archive and check policy. Restoring the reviewed candidate recorded one local receipt.
Opus 5.5 High rechecked the complete-receipt rule, scope and signed assertions with no
remaining high or medium finding.
[Run E11](../../../../tests/governed-journey/README.md#release-after-lint-architecture-and-candidate-checks)

`E13` passed in 113 seconds through signed Ply. A headless macOS Chrome workflow
restored the queued edits in order and recorded the replay module's digest. Ply
refused release with only that desktop result. The iPhone 17 simulator on iOS 27.0
then produced the named XCTest result and tested app package for the same staged
tree. Ply recorded one local release and reopened its original receipt.
[Run E13](../../../../tests/governed-journey/README.md#installed-repair-through-device-and-release)

**Checkpoint.** Run the proposed full offline command `npm run test:loop`, then the existing `npm run build` and `npm run test:greenfield` at the installed-package seam. Exercise the host UI in its own test runner and the relevant actual device journey using the [workflow/device runbook](../../../specs/engine-workflow-and-device-contract.md). Keep real-provider qualification and actual device evidence separate from deterministic CI; retain candidate, host/model/runtime version, inputs, observations and unsupported behavior. Requalify the affected adapter or target when that contract changes.

A missing host, account or device leaves its live claim open. Developers can still run all offline cases. Record outstanding capability gaps next to the affected route or target at closeout. No real upload, tag or product release is part of this rehearsal.

[Requirements through release](../../../prds/requirements-to-release.md) · [Workflow and device contract](../../../specs/engine-workflow-and-device-contract.md) · [Release evaluation](../../../specs/engine-release-evaluation.md)

### Simulator release checkpoint

The installed `pipeline/target-evidence` case ran in the background on an iPhone 17 simulator
with iOS 27.0. It passed the ordinary and feature-review checks, then confirmed release refusal
before a device run and after cancellation. The next approved run restored both queued edits
once and in arrival order. It produced one native XCTest result and confirmed simulator shutdown.
Removing the result bundle or changing its contents refused release. The same result could not
qualify a different staged tree, even after both checks passed on that tree. Restoring the first
tree and its matching evidence allowed one local release effect and exact replay. The installed release rehearsal
without device requirements also passed. The offline parser fixtures cover wrong destinations,
runtime builds, skipped tests and multiple executions.

The native fixture calls the installed desktop API. The combined product proof below uses
that same entry.

Run the case with the compiled archive path in `GOVERNANCE_TEST_APPLICATION_ARCHIVE`, the
installed simulator runtime identifier in `GOVERNANCE_TEST_IOS_SIMULATOR_RUNTIME` and the
XcodeGen executable in `GOVERNANCE_TEST_IOS_UI_GENERATOR`. Then run
`npm run test:loop -- --case pipeline/target-evidence`. The fixture creates one disposable
simulator and deletes it after the test. It never opens Simulator on the desktop.

### Product artifact checkpoint

The installed `pipeline/release-artifact` case built a gzip product from an approved staged
tree. The release gate refused missing bytes, modified output and an older build on another
tree. After delivery it found the retained bytes with the original build output gone. Replacing
the retained bytes changed availability while the historical receipt still resolved. A newer
failed build on the same tree blocked a fresh release.

The installed `live/simulator-release-artifact` case built and tested a SwiftUI app on an
iPhone 17 simulator with iOS 27.0. A later stage packaged the app from that same native build.
The gate required both the original XCTest result and the ZIP for the checked tree. Hiding
either refused release. The local destination kept the ZIP after the original was removed.
The test verified its digest, app executable and Info.plist and read one original release
receipt. Use the simulator invocation above with `--case live/simulator-release-artifact`.

The source tests kill a destination process during a multi-file copy and confirm the incomplete
set stays outside the final path. With a receipt, the original delivery settles even if a file
subsequently disappears. The history view checks the exact receipt and current retained bytes
before listing the artifact as available.

The installed `release/unknown-delivery` case checks missing authority, a wrong destination,
a failure before delivery and a lost reply after delivery. The reopened owner can reconcile
only the original request at its original destination. It observes one recorded release and
sends neither request again.

### Desktop release workflow checkpoint

Ply now starts a declared release workflow from the task plan. The operator inspects the staged
tree and commands before approving. The managed checkout's base supplies the recipe and catalog.
A changed candidate or staged execution policy blocks the request. Reopening the task observes
the original run by operation ID. A critical admission check prevents an approval retired before
dispatch from starting later. A confirmed artifact remains available for separately approved
local release.

The signed background UI fixture approves a real build, closes Ply before its result,
reconnects and checks the one retained file against the staged candidate. The installed native
`live/simulator-operator-workflow` case exercises the same operator API with an iPhone 17
simulator. It refuses a foreign simulator ID and binds one native test, the packaged app and
the original release receipt. Use the simulator environment above.

The `surface/device-release-reconnect` case also drives the iPhone simulator
through an ad hoc signed Ply test build. The operator approves the recipe for a staged tree
and closes Ply during the run. The reopened app observes the original workflow, shows its test, package and
shutdown results, and records one local release. A second reopen shows the original
receipt and the retained app includes the verified replay module.

### Independent feature-review checkpoint

The installed `live/feature-review` case qualified the mechanical checks on a replay function
that silently dropped one specific ID. Opus 5.5 High caught the defect through a fresh native
subscription session. Its finding blocked the same tree and a repeat review request. The corrected
tree passed its own checks and separate review. Governance rejected a send after a staged change
invalidated the preview, then accepted the restored packet and recorded one local release effect.
The host recovered the original review operation and read back its verdict.

Ply's background UI test covered an approved plan and the unavailable-route state.
The installed offline `pipeline/review-finding` case drives the same guarded transport using a
local scripted process. Green mechanical checks cannot clear either a store bypass or a
dropped valid edit. The fixture verifies that a changed tree invalidates review approval and
that retries on the rejected tree produce no extra review invocation. The corrected tree
needs its own checks and verdict before one local release.

The installed offline `pipeline/requirements-to-release` case amends the ordering requirement
while an earlier check runs. The late green result cannot qualify the new plan. Two scripted
local proposals fail the current ordering check on different candidates. A scripted hosted
successor supplies the verified repair. The repaired candidate earns a fresh independent
verdict, an approved package build and one local release receipt. The fixture reopens the
receipt and runs the retained gzip contents after removing the original build output.
An injected conflict on the exact passing candidate blocks a new review and release preview.
It uses the installed Governance API, guarded provider transport and real independent checks.
Run it with `DESKTOP_NEW_SELECTION` and `npm run test:loop -- --case pipeline/requirements-to-release`.
The [native graph variant](03-learning.md#installed-repair-to-lesson-checkpoint) repeats
the same release with Mnemos shut down, then activates and delivers a lesson from the original
repair to a new task.

The installed `pipeline/repair-with-device` case adds the simulator and its native app to the
repair-to-lesson journey. The app bundles and executes the repaired replay module. The XCTest
asserts that two queued edits survive a restart, apply in arrival order and do not apply again
when one is queued a second time. The release gate requires the exact candidate's native
result. The case verifies the module in both the tested build and the retained ZIP, then
opens a second task and observes use of the lesson after graph recovery. Publication stays
unknown while the original receipt is withheld. Restoring it settles the same operation.

The `surface/whole-development-journey` case runs the combined journey through a locally
signed Ply build. The operator sends a short follow-up, adopts an arrival-order requirement
and approves its linked specification and plan. The local coding route tries once without
thinking and retries with thinking. Both distinct candidates fail the same independent check.
An approved scripted hosted repair passes, and a separate reviewer clears the exact staged
candidate. Ply reopens during the real simulator workflow and reads back the retained release.
An operator activates a lesson from the failed and passing check pair. A second task receives
the lesson in its actual local worker packet and passes the order check without another
hosted repair.

The registered case passed in 159 seconds. It verified that both the operator control and
Governance refuse the same hosted repair while paused. After resume, one repair ran under
the original operation ID. The reopened trace kept separate local token counts and hosted
model names. The second task retained distinct delivery, passing-check and observed-use
receipts for the same local attempt. The separate installed repair-pair case also passed
with draft advice withheld.

`E17` passed in 59 seconds using two locally signed Ply builds with different desktop code and the same
Governance archive. The destination saves the release, then the fixture interrupts the
controller's result write and withholds the receipt. It stages a different candidate,
stops the old controller and opens the successor in the same profile. The successor
keeps the earlier task and release operation unconfirmed until the receipt returns.
It then records that receipt and retains the original artifact. The companion
`release/unknown-delivery` case also passed. It drops the transport reply and verifies
that only the intent remains. The destination sees no second send even if the grant
remains current and the receipt is unavailable.

The registered `E20` case passed through the locally signed Ply build in 184 seconds. It holds a
check on the previous approved plan until the operator changes the requirement. The old
green result stays on revision 2. Revision 4 requires its own candidate, checks and review.
During the approved successor repair, the fixture blocks its disposable Rust graph store.
The failed and passing check pair and the lesson draft are retained while the graph is
unavailable. Governance loses its release result after the local destination records delivery.
After reopening Ply, an unavailable original receipt keeps the operation unknown. Restoring
the receipt settles the original operation once. The graph catches up in order, and the
next task receives and uses the activated lesson.

The installed cases use scripted providers and a local recording destination. Projects can
carry qualified local evidence into a protected merge under the
[local CI contract](../../../specs/engine-local-ci-and-merge-contract.md). Real publication uses the
project's [release owner](../../../governance/release-process.md#current-publication-owners) and
separate authorization.

`E12` passed in 196 seconds through signed Ply. After a content edit to the listed operator
note, Ply ran fresh ordinary checks on that tree and reused the original iPhone XCTest and
app package. Preview and trace named that run for both requirements and the workflow
count stayed at one. A staged edit to the shared replay module blocked release until
a new test and package passed on a second disposable simulator. Both retained ZIPs held
the exact replay module from their respective tested candidates.
Two installed artifact cases used the same document edit. The independent-document case
passed in 45 seconds and the preview cited the original run and tree. The declared-input
case required a fresh build because a listed document was also an explicit workflow input.
Both cases stopped at preview and recorded no delivery. Opus 5.5 High rechecked the
matched cases, parser refusals and signed desktop evidence with no finding left open.
[Run E12](../../../../tests/governed-journey/README.md#installed-repair-through-device-and-release)

An installed repeat of `E12` and `E13` exposed two iOS 26.5 builds under one runtime
identifier. XCTest ran on build `23F77` while the plan required `23F73`. The worker
confirmed shutdown and the release gate withheld evidence. Ply did not record a terminal
workflow result. The regression checks cover refusal when the inventory is ambiguous,
the desktop's blocked state after reopening, and a native XCTest skip that closes the
operation after verified cleanup without producing release evidence. The first fix passed
signed `E12` and `E13` on the single-build iOS 27.0 runtime. The exact 5.0.0 package passed
the native skip case. The final candidate also handles a known tree or toolchain change
after cleanup. Its packaged regression must qualify a fresh operation while the original
remains blocked.

`E14` passed in 146 seconds through signed Ply with the bundled Rust Mnemos owner.
Ply recorded the verified release while the disposable graph was offline. After
reopening, the first two acknowledgments for the verified repair's graph batch were
lost. Two newer batches waited for that acknowledgment. The final cursor covered
the whole backlog, with one recorded acknowledgment for the repair and one durable
repair record linking the failed and passing checks. A later task received the activated
lesson, passed its independent check, and recorded delivery and observed use. Opus
5.5 High rechecked the retry proof against the actual batch order and withdrew the
remaining medium finding.
[Run E14](../../../../tests/governed-journey/README.md#installed-repair-through-device-and-release)

`E15` passed in 127 seconds through signed Ply with bundled Rust Mnemos. After the
operator withdrew an active lesson, replaying the original activation left the Rust
graph at the same position and returned no match. A later task reproduced the same
independent check failure and its actual worker packet omitted the lesson. The
original delivery, observed use and passing check survived and appeared in the
installed lesson usage report. Groundkeeper reported the one missing repair link
at the expected source and graph positions. The reopened app showed that finding
and the lesson stayed withdrawn. Opus 5.5 High rechecked the scenario with no
remaining high or medium finding.
[Run E15](../../../../tests/governed-journey/README.md#installed-repair-through-device-and-release)

`E16` passed in 147 seconds through signed Ply with bundled Rust Mnemos. Two tasks
received the same active lesson revision and only one followed it. Governance
retained one passing and one failing independent check. After the fixture lost
Ply's terminal observations, reopening recovered the original worker and check
receipts without adding an operation or changing either candidate. Groundkeeper
showed two deliveries, one observed use and both check outcomes. The raw follow-up
stayed in the local task inbox and did not appear in the graph or copied review JSON.
Opus 5.5 High rechecked the scenario with no remaining high or medium finding.
[Run E16](../../../../tests/governed-journey/README.md#installed-repair-through-device-and-release)

`E22` passed in 137 seconds through signed Ply. The graph still held the active
lesson when Ply prepared two matching assignments. The operator withdrew that revision
before dispatch. Ply sent one assignment without advice. Governance withdrew the
already prepared dispatch before it reached the worker. Its allowance stayed unused.
With Rust projection commits held, Groundkeeper reported pending with zero findings.
An independent check confirmed use on the earlier delivered attempt. The new report
counted it and the saved report reproduced the original row at its exact positions.
Releasing the projection commits drained the backlog and returned the audit to ready.
The component tests also confirmed that a read limit does not stall the audit or
clear an unknown before a complete sweep reaches it. Opus 5.5 High rechecked the
dispatch, report and coverage findings.
[Run E22](../../../../tests/governed-journey/README.md#installed-repair-through-device-and-release)

`E23` passed in 101 seconds through signed Ply. The fixture changed the requirement
after a failed check and kept the checker fixed. The first failure on the current
revision stayed local. Two comparable failures on that revision triggered one
approved successor. The passing repair could verify a lesson only against the
current failure. Both review preview and approval refused the repair operation
before creating review storage. A clean prompt-only session used the same model
and reviewed the exact staged tree. The two provider invocations independently
recorded their session IDs. Release waited for the second session's verdict.
Opus 5.5 High rechecked refusal ordering and the review session evidence.
[Run E23](../../../../tests/governed-journey/README.md#revised-repair-and-graph-rebuild)

`E24` passed in 131 seconds through signed Ply with bundled Rust Mnemos.
The app committed a lesson withdrawal while the native owner was unavailable.
After restart, the owner caught up once. A duplicate replay left the position
unchanged. A same-position conflict and a gap also left it unchanged and returned
explicit refusals. The replacement replayed the owner ledger and switched active
generations. Old-generation replay was refused. The surviving repair edge kept
its exact endpoints. The other project scope retained the same visible nodes,
edge and lesson match. After Ply reopened, Groundkeeper resumed and the new
generation accepted later events. The next worker packet omitted the withdrawn
rule. Native fixtures also checked atomic refusal with stale and missing
checkpoint tokens and automatic recovery from lost active and staging positions.
[Run E24](../../../../tests/governed-journey/README.md#revised-repair-and-graph-rebuild)

`E25` passed in 65 seconds through signed Ply. The pre-reservation pause and an
outstanding workflow each refused release while a real writer still held the
workspace. After the writer settled, one release reached the original destination
and the fixture withheld its acknowledgement. The operator approved a new plan
revision and another real writer acquired the workspace. Ply restarted, reported
the original effect as unconfirmed while the receipt was withheld, and reconciled
it when the receipt returned. The writer and competing claim used the app's
disposable resource registry. The competing claim stayed blocked until settlement.
The current task stayed open and its separate production approval had no receipt.
The local adapter tests also confirm a terminal refusal for a failed pre-marker
preparation with no committed receipt. Ambiguous publication remains observable.
Opus 5.5 High rechecked the shared registry, separate production approval and
outstanding dispatch gate.
[Run E25](../../../../tests/governed-journey/README.md#release-race-with-a-held-writer)

`E18` and `E21` each passed two journeys through signed Ply. The tests use separate
local recording destinations named staging and production. A staging approval could
send only to its saved destination and after the staged candidate matched again.
When staging had already recorded delivery, Ply reopened the same operation across
a changed candidate and selection and used the original receipt. The companion
cases adopted a named plan over the unnamed record format. The unsent approval
required fresh proof and approval. The already delivered operation settled against
its original unnamed receipt. Opus 5.5 High rechecked destination validation,
stale evidence and the compatibility tests, with no remaining high or medium finding.
[Run E18 and E21](../../../../tests/governed-journey/README.md#installed-repair-through-device-and-release)

`E19` passed both signed Ply variants in 88 seconds. The lint and behavior checks
were still running under their original owner identities when Ply reopened.
Their original timestamps matched the displayed wall time and overlap. Replaying
the terminal local proposal kept one worker call and the original input and output
counts. The trace matched both model runs to their dispatch records and their own
stages. One remote review left usage unknown. The other reported session-level
input and output counts. Focused tests also verified that
a missing observation or unreadable breakdown marks usage incomplete and that
a later revision leaves the terminal task clock fixed. Opus 5.5 High cleared the
two accounting findings. The same archive passed the clean-install test.
[Run E19](../../../../tests/governed-journey/README.md#installed-repair-through-device-and-release)

To run the live check, use the installed selection in `DESKTOP_NEW_SELECTION` and a qualified
native prompt-only route in `GOVERNANCE_TEST_FEATURE_REVIEW_ROUTE`. Run
`npm run test:loop -- --case live/feature-review`. It transmits only the disposable fixture.

### Major-version coexistence and rollback

Use two disposable projects on the same machine. Add both through the desktop UI and verify that the app resolves the same installed generation, keeps separate policy and task records, and preserves repository files and Git configuration. Start a task, update the app once and start fresh tasks in both projects. Check the exact generation for new and resumed work, including after a host restart. Test a pre-existing 4.x pin and store on a populated fixture: adding or updating a 5.x desktop project must leave both intact. This coexistence test requires no external agent login or standalone host installation.

For a legacy desktop enrollment, open a populated fixture and require the named conversion refusal. Reopen its original task through 4.x. Verify the old hook target resolves and the directory snapshots and task store count are unchanged. A separate fresh desktop registration may coexist with a standalone 4.x pin. Hold a legacy write lease and require the new desktop writer to wait. Exercise storage migration and rollback between supported desktop generations on disposable copies. Preserve the original state and exact archive identities.

Run the [desktop update regression suite](../../../../tests/desktop-update/README.md) at the installed desktop checkpoint. Record the archive digests and which lanes actually ran. The [update specification](../../../specs/engine-desktop-updates.md) defines recovery on either side of the first successor write.

`U4` passed in 71 seconds with two signed builds. A corrupt archive, unsupported
protocol, low staging space, failed task reopen and low backup space each left the
registry, host pointer and activation history intact. The probe ran with its own
resource registry, and the refusals left no maintenance claim or backup. The previous
build reopened the original task and started new work after each refusal. A separate
cut in the same test removed the registry and confirmed that the successor refused to
create a replacement. Restoring the registry let the previous build reopen the same
task again. Both repository inventories matched throughout.
Opus 5.5 High reviewed the isolation and pre-backup checks, then rechecked the fixes.
The same signed pair also passed compatible renewal, lost host acknowledgement and
offline activation (`U2`, `U5`, `U10`).
[Run U4](../../../../tests/desktop-update/README.md#exercise-the-installed-desktop-application)

`U5` passed in 18 seconds with two signed builds and distinct compatible
archives. An immutable fixture pointer delayed the host acknowledgement after
the registry recorded activation. After the host exited, the next launch used
the same upgrade intent and activation record, committed the selection and
reopened both original tasks. A fresh task used the successor, and both
repositories retained their original contents and Git metadata.
Opus 5.5 High rechecked the fault boundary and operation identity.
[Run U5](../../../../tests/desktop-update/README.md#exercise-the-installed-desktop-application)

`U6` passed in 70 seconds with two signed compatible archives. The new
runtime accepted verified work and a local release reached its destination.
The fixture withheld the acknowledgement, drained the host and verified
that no readers remained. The installed registry refused rollback because
the successor had written new work. Ply reopened that successor and
reconciled the original release operation with one recorded result and one
destination receipt. Both repositories retained their inventories across
each update and recovery boundary.
[Run U6](../../../../tests/desktop-update/README.md#exercise-the-installed-desktop-application)

`U7` passed both installed variants in 71 seconds using signed builds with
distinct compatible archives. Both projects saw the new bundled hosted step.
One inherited the ladder and the other kept its local override and required
device workflow. Both kept hosted permission disabled even with an eligible
route. Toggling permission independently proved each project's gate. The device
preview required a simulator and the ordinary preview succeeded. The second
variant inherited the hosted step, failed two real checks on different local
proposals and refused hosted dispatch without spending another attempt.
Opus 5.5 High reviewed and rechecked these boundaries.
[Run U7](../../../../tests/desktop-update/README.md#exercise-the-installed-desktop-application)

`U8` passed in 34 seconds. Two signed launches shared one app profile and one host.
The second launch arrived after staging and before activation. Both windows opened
after readiness and reported the same archive digest and activation revision. They
each resumed an original task and started new work. The first window started
preparing a draft attachment and opened another chat. The second window stayed
read-only and its stale draft write was refused. When attachment preparation
finished, a delayed read of an older snapshot could not replace it. The second
window reloaded the saved text and exact attachment bytes. Closing the first
window left the same host running. Both repositories matched their original
inventories. Opus 5.5 High reviewed the editor ownership and retry behavior.
[Run U8](../../../../tests/desktop-update/README.md#exercise-the-installed-desktop-application)

`U9` passed with two signed builds. The successor's final readback returned a bad
identity after canonical activation while admissions were held. The registry restored
the verified predecessor, then the fixture killed the host before its acknowledgement.
The unmodified successor app showed the recovery notice, reopened both tasks and
started new work on the prior digest. A second launch did the same with the rejected
staging directory and backup unavailable. Both launches retained the same activation
and rollback records. Both repositories matched their original inventories. The
focused registry cases also refused rollback with an admitted reader or a successor
write. Opus 5.5 High reviewed and rechecked the rollback guard. The source regression
releases that guard during compatibility checking and confirms the registry refuses
the rollback without acquiring a new hold.
[Run U9](../../../../tests/desktop-update/README.md#exercise-the-installed-desktop-application)

`U10` passed in 34 seconds with the packaged update process and its children
denied outbound IP connections. A signed copy missing the runtime archive left
the previous registry and host selection intact. The previous build reopened its
task. The complete successor installed from bundled bytes and started work on
both projects. The repository contents and Git metadata matched the originals.
[Run U10](../../../../tests/desktop-update/README.md#exercise-the-installed-desktop-application)

The compatible variant of `U12` passed in 68 seconds. The predecessor's
writer had settled and its destination acknowledgement remained unknown.
The successor activated once, preserved the original operation and
displayed the same unknown result until the receipt became available.
It then reconciled that receipt once under the original key. Both
repositories retained their inventories across activation and recovery.

The incompatible-store variant of `U12` kept the predecessor available while
the original release receipt was missing. No migration backup appeared during
the wait. After Ply reconciled that receipt, the successor converted the stores
and activated once. The combined runner passed both variants.
[Run U12](../../../../tests/desktop-update/README.md#exercise-the-installed-desktop-application)

The signed Project Work rerun passed both variants. The compatible update
counted one pending release, then one published release. The schema-6
predecessor lacked a project report. Ply still showed the deferred update,
then read one published release and cleared the notice after reopening on
the migrated store.

`U3` passed between signed builds with continuity schemas 6 and 7. Ply waited
for an active writer and showed which task needed to settle. The fixture killed
the host after the verified copies were ready. The next launch activated once,
reopened the original tasks and directed fresh writes to the copies. The original
database bytes, registered repositories and managed worktree files were preserved.
The installed rollback and copy recovery cases restored the predecessor before
successor writes and recovered from an interrupted copy.
[Run U3](../../../../tests/desktop-update/README.md#exercise-the-installed-desktop-application)

Opus 5.5 High identified an acknowledgement loss after rollback as a separate
interruption point. The installed regression reproduced a missing copy receipt
in the earlier archive. The corrected archive preserved the receipt and backup,
replayed the existing rollback and then completed a new upgrade. The corrected
copy-recovery case also withheld an original database after interruption and
resumed the same operation after restoring access. The installed workflow
renewal case used the active migrated store. It replayed the original receipt,
refused fresh work under the old grant and recorded one new effect under the
successor's grant.

The installed `update/installed-workflow-renewal` case passed on two compatible archives.
The successor reopened the original task and returned the original receipt. A fresh command
with the old grant produced no effect. Renewing authority against the successor produced one
new effect and preserved the original task deadline and dispatch limit.

The signed desktop `U2` case passed in 38 seconds with two compatible archives. It
reopened both projects and the first workflow's original receipt. A fresh operation
was refused by the superseded runtime and again by the successor using the old grant.
Ply approved one successor workflow against the same task, plan, session and candidate.
The original deadline and limit held, and the dispatch count advanced from one to two.
The ledger retained both grants with their respective archive digests. Both projects
started fresh tasks through the successor's controller. A further restart showed both
original receipts and only one runtime activation. [Run U2](../../../../tests/desktop-update/README.md#exercise-the-installed-desktop-application)

`U1` passed across two signed Ply builds with different UI content and the same
Governance archive. Two projects reopened their original tasks, private unsent text,
image bytes and distinct recovery settings. Both repository inventories, the app
catalog version and the active runtime selection matched their original values. One
edit entered just before quitting. Reopening restored that final text without a send.
An explicit Send then captured the selected draft once and cleared its composer.
`U11` passed in 27 seconds with two signed builds carrying the same Governance
archive. The test successor had one fixture-only catalog schema step. An independent
writer was blocked at the verified copy's publication boundary. Killing the host there
left the original catalog bytes and a private backup. Restarting published the new
catalog once, reused the backup, and reopened the original task, unsent draft and image.
Only explicit Send added a follow-up. Another restart kept that single follow-up and
the same catalog inode. Governance registry schema, selection and activation history
matched the previous records. Both registered repositories retained their inventories.
Opus 5.5 High identified the source lock release on the first copy implementation.
The signed test reproduced it with a competing process. The corrected build kept
the lock until publication, and Opus rechecked the descriptor lifetime.
[Run U11](../../../../tests/desktop-update/README.md#exercise-the-installed-desktop-application)
