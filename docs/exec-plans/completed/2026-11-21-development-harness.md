---
id: plan.development-harness
title: Development harness implementation plan
type: exec-plan
status: completed
owner: project-governance
created: 2026-11-21
updated: 2026-11-23
summary: Four build checkpoints take a local task from an approved requirement through verified delivery, learning and release rehearsal.
---

# Development harness implementation plan

The first milestone is a real, small job. An operator approves a version of a requirement, a worker changes a disposable project, a real check verifies it, and the operator can reopen the task and trace what happened. Build that whole path before the first integrated checkpoint.

## Adapt the existing runtime and ship version 5

The release target is **5.0.0** of the existing governance package. Build the task controller into the existing harness. Reuse continuity for task identity, revisions and recovery, the governance engine for permission and evidence, and the workflow and check runners for execution. Extend the decision-provider interface with a local option. The IDE owns the operator controls and displays committed task state. The new work connects these owners and adds steering, verified learning and Groundkeeper. [Control loop](../../specs/engine-harness-control-loop.md) · [Decision model use cases and comparison](../../research/task-steering-suite/pipeline.md)

**Install once for the desktop.** Version 5 desktop projects register with the app and inherit its verified runtime. Per-project policy and task state live in application data. The initial 5.x delivery targets projects operated entirely through the desktop app. Add Project performs discovery and registration automatically. An existing standalone 4.x installation remains independently available. The app needs no standalone host integration to onboard or run a project. [Desktop registration and update contract](../../specs/engine-desktop-project-registration.md)

**Starting baseline.** The planning checkout is 4.2.0 at `799e9f28`. The [desktop bridge reference](../../specs/engine-desktop-project-registration.md#desktop-bridge-baseline-and-50-decisions) pins the 4.7.0 reference commit and archive digest. Implementation starts from its descendant `77687e70` with four bundled desktop lint and context fixes. Reconcile other supported fixes before packaging 5.0. The [final batch](harness-delivery/04-whole-workflow.md) exercises coexistence and rollback.

## Build order

| In order | Deliverable | Why this boundary |
| --- | --- | --- |
| [1. One working local task](harness-delivery/01-local-task.md) | Intake, plan approval, one bounded writer, real checks, bounded model-facing check observation, reconnection and a parallel Rust graph probe. Graph qualification gates Batch 3. | Produces the real events, candidate identities and receipts every other feature consumes. |
| [2. Steering, routing and recovery](harness-delivery/02-steering-routing.md) | Amend running work, select and change workers, recover interrupted operations and review the assembled feature. | A second writer and a changed requirement introduce the hardest ownership and stale-evidence problems. Exercise them together. |
| [3. Learn from verified repairs](harness-delivery/03-learning.md) | Reconstruct a repair, deliver applicable advice and run Groundkeeper against local evidence. | Consumes the failure, handoff and independent verdict from batch 2. An outage here must leave verified work intact. |
| [4. Whole product journey](harness-delivery/04-whole-workflow.md) | Exercise the operator surface, architecture and quality reviews, device evidence and a release rehearsal. Qualify each real integration for its claimed capabilities. | Shows where independent parts pass but their handoffs lose an edit, a grant or a receipt. |

Batches 2 and 3 reuse the same failure-and-repair fixture. Work on the review interface or a local graph adapter can proceed against the contracts, but the batch exits depend on the preceding observed behavior. Use one implementation owner per batch. The host owns the composer and native session. Source changes there belong in the host's own delivery plan.

## How we build and check

Write the test fixtures and assertions alongside each batch. Run the named group when its behavior can be exercised end to end. Keep earlier runs for a failed reproducer or an uncertainty that would change the design, such as whether a worker can still write after interruption. Reuse passing evidence whose inputs still match. Group independent QA and fixes at the batch boundary. [Validation strategy](../../governance/validation-strategy.md)

Use the existing Node runner for deterministic components and pipeline tests. The [test architecture and scenario register](../../specs/engine-harness-control-loop-testing.md) owns the existing scenario IDs, required failure cases and proposed selection interface. The subplans assign those cases to build checkpoints and add the graph, operator and release tests. The separate [model steering suite](../../research/task-steering-suite/README.md) grades interpretation of messages. A model score cannot establish dispatch safety or close a stage.

Keep real accounts, device identities, raw chats and execution receipts outside this repository. Version the synthetic inputs and expected observations here. Store exact run references in the task evidence. Phase one includes a local graph. A company service, sync, company permissions and cross-project transfer qualify in a later plan once there is a service to test. The first adapter targets local Rust Mnemos. Start compatibility work alongside the first controller slice and qualify its public interface before depending on graph reads.

The [workflow coverage map](../../specs/engine-harness-control-loop-testing.md#coverage-from-project-registration-through-release) assigns each owner an isolated test and an integrated observation. Use the [scenario register](../../../tests/governed-journey/README.md) to exercise cross-component failures. Batch 1 includes candidate drift and pre-dispatch refusal. Batch 2 adds stale authority, competing writers and repair boundaries. Batch 3 adds cross-project graph visibility, withdrawal during handoff and late evidence. Batch 4 combines ambiguous release delivery, changed targets and desktop recovery. Count a case as qualified only at the entry actually exercised. The [scenario review decisions](../../reviews/2026-11-21-workflow-scenario-reconciliation.md) explain the coverage changes.

## Measuring the four batches

Ship the [local task and project views](../../specs/engine-harness-telemetry.md) in slices. The accepted 5.x task trace groups harness work under expandable governance stages. Each stage shows its decision, reason and supporting evidence. Batch 1 proves its hierarchy, timings and restart counting. Batch 2 proves token attribution across models. Batch 4 verifies the operator can expand the trace in the installed desktop. Batch 2 adds the paired routing comparison once the handoff works. Batch 3 measures lesson use and transfer. Batch 4 reconciles recovery with the destination. These comparisons use our own scenarios.

## Progress and handoff

| Batch | Implementation | Verification | Closeout |
| --- | --- | --- | --- |
| 1. One working task | Implemented | Installed registration, local controller, reconnection and graph-outage cases pass | Qualified with the 5.0.0 archive |
| 2. Steering and recovery | Coding, review, recovery and pre-approval design assignments implemented with original governance decisions around the task trace | Installed proposal recovery, design renewal and both live design routes pass. Signed trace cases passed evidence navigation and overlapping checks. | Source and signed evidence reconciled |
| 3. Learning and Groundkeeper | Implemented | All eight Batch 3 cases pass, including the installed learning path with the Rust graph owner | Qualified with the bundled Rust Mnemos owner |
| 4. Whole product journey | Implemented | Installed repair-to-release, E13 desktop and mobile evidence, E17 release recovery, E20 combined fault recovery, signed composer restart and [all twelve desktop update cases](harness-delivery/04-whole-workflow.md#major-version-coexistence-and-rollback) have passing checkpoints | Signed local candidate and project telemetry qualified |

This draft sequences implementation. At engineering kickoff, bind the agreed specification revisions and the actual check stages and packs in the structured plan. Each subplan names the commands that exist today or identifies proposed selectors to implement. At each batch boundary update the three progress claims here, record the tested revision and remaining limits, and rerun only invalidated proof. Delivery is local. Real publication remains subject to the release owner's authority.

**Start with batch 1.** Trace one existing task, workflow and check receipt through the compiled engine and continuity store. Extend the owning interfaces where the local journey breaks. The first model comparison can run independently once the internal steering scenarios, model revisions and runtime settings are frozen.

The installed desktop checkpoint covers the [operator update journeys](../../prds/desktop-updates.md), [upgrade and recovery contract](../../specs/engine-desktop-updates.md) and [executable upgrade scenarios](../../../tests/desktop-update/README.md).

The desktop unit run passed all 688 tests. Overall line coverage reached 81.8%,
and each critical file met its 90% gate. The renderer tests drive plan approval,
follow-up recovery, hosted repair approval, lesson review and release recovery
through the existing desktop bridge with a synthetic host.

The signed upgrade cases passed incompatible storage conversion after a writer
drains (`U3`), and both variants of recovery while a release needs its original
destination receipt (`U12`). The storage tests verified pre-write rollback,
interrupted copy recovery and preservation of the original databases and managed
worktrees. After additional review, the focused source tests passed overlapping
rollback retries. A signed rerun passed `U3`, `U6`, both `U12` variants and the
installed copy recovery and rollback cases. The grouped runner accepts the
separate fixture pairs those tests require.

The installed subscription route refused the wrong account before model dispatch
and refused a permission for a different authorized project through the real
repair entry. It completed a synthetic repair using the selected Sol High Fast
profile.

The first local 5.0.0 package passed a clean installation, standalone 4.7
coexistence, live Inkling coding and a Codex subscription repair. The signed
desktop migrated active work stores and recovered an outstanding release across
both compatible and incompatible updates. A subsequent Groundkeeper change
adds comparable contradictory evidence to the periodic lesson review. Its
component and desktop tests passed, as did the installed 500-delivery case and
signed `E16`. Opus 5.5 High reviewed the review-page cutoff and check references.
The follow-up pins the owner catalog to the same ledger position and validates
check references in both the view and export. The signed `E12` and `E13` waits stalled
after successful device cleanup. Diagnostic readback showed that Xcode used a different
OS build under the same simulator runtime identifier. The candidate now refuses ambiguous
runtime inventory and closes an unqualified native result as blocked after verified
cleanup. The reconciled 5.0.0 runtime passed signed `E12` and `E13` on a single-build
runtime. The installed skip and changed-input cases withheld release proof. The rebuilt
desktop included the selected Rust Mnemos owner and passed signed `E20` and the
whole development journey.

The project work view now reads the existing owner ledger at one cutoff. Its component
tests cover an explicit stage verdict, later defects and cancellation, record limits, and
privacy-safe export. The desktop view groups started items by stage, route and approval
version. It resolves chat links separately from the JSON report. The installed runtime
reported the verified items and isolated a second application project. Signed `E01`
reported four verified items in Ply without another reviewer call. A signed repeat
counted one local assignment and one hosted assignment. Hosted call counts remain unknown.
The project totals now use original model and operator receipts and retain reconciliation
state for the original release. The matched routing runner uses an equal horizon for
frontier-only, stage routing and local-first. The deterministic comparison passed without
provider calls. This establishes the policy and reporting behavior on the fixture.

The signed recovery run showed one pending release after a lost acknowledgement
and one published release after reading the original receipt. Opus 5.5 High
identified incorrect project totals when an unchanged batch was reapproved or
when the reporting window was empty. The focused regression tests now cover
preserved verdicts, retry attribution, non-overlapping task activity, unknown
usage and unchanged authority for dispatch and release. Opus rechecked those
findings. The signed reruns passed the project report and lost-receipt cases.
A later desktop change makes deferred store migration visible in Project Work
even when the predecessor cannot return a report. The upgrade checkpoint verifies
this through publication reconciliation and a fresh launch.

The 5.0.0 regression run exposed four cleanup fixture failures under load.
The fixture now waits for the real supervisor's membership record before exiting.
All four cases then passed with that synchronization. The subsequent 5.0.0
regression completed with 1,955 engine passes, 48 engine skips and zero failures.
Continuity, package-script and Cowork checks also completed. The [pre-approval design checkpoint](harness-delivery/02-steering-routing.md)
covers both live subscription routes and signed desktop recovery. Signed Ply
reopened a pre-approval architecture assignment after restart and showed its
original model, effort, speed and reported tokens once in the task trace. The
trace preserves the task revision and flags unavailable or dropped entries.
The verification badge requires a passing check bound to an approved plan.
Ply typecheck and all 694 unit tests passed. Host entry line coverage
reached 92.96% against its 90% gate. A fresh installed rehearsal passed from
requirements to the local release destination. Clean installation and 4.7
coexistence passed on the design-trace checkpoint archives.

Opus 5.5 High reviewed the task trace and rechecked the two display findings.
The badge now requires a passing result and matching approval-bound check
evidence. The trace marks itself partial when it drops or caps rows. The signed
loopback test verified the writing stage before plan approval, then saved the
draft and approved its plan. Signed `E01` passed requirements, checks, review
and local release with the same runtime archive. Signed `E20` recovered an
amendment, the original release receipt and local graph projection after a
combined fault. Signed `E11` and `surface/composer-reconnect` also passed with
the same archive. These integrated cases used a disposable loopback model fixture.

The [governance trace](../../specs/engine-harness-telemetry.md#governance-stages-around-the-harness-trace)
now shows original approvals, admissions and verdicts at their task
revisions. The signed requirements replay opened the review stage from its
release approval and reached the original check from the stage verdict.
Both signed overlap variants retained one execution per check. The focused
fixtures preserve earlier approvals and shared check links, distinguish a
withdrawn review from an outstanding one, and withhold an inconsistent verdict
when a different file set was reviewed or the obligation list is incomplete.
Opus 5.5 High rechecked those bindings against the existing check writer.
The reconciled archive passed clean installation, standalone 4.7 coexistence
and the installed task trace. The signed `E01` run passed the evidence navigation.
On the same archive, signed `E20` reopened an unconfirmed delivery and changed
the trace to confirmed only after reading the original destination receipt.
The Ply unit and coverage gates passed with 695 tests. A second signed build
used the normal Inkling configuration and passed the design-to-plan smoke test.

Ply's source component pin now selects the exact local 5.0.0 archive. The
canonical runtime CLI staged that archive from the checked-in pin in a fresh
checkout snapshot. Ply's regular packager embedded the same bytes and the
signed application passed the design-to-plan smoke test. The current archive
keeps its verified local installation path.

Ply passed all 695 unit tests and its coverage gates with the final pin.
Integration passed 212 tests on APFS, including canonical task start and
reopen with the pinned archive. The optional old-hook upgrade case skipped.
The separate signed U1–U12 cases exercise the desktop update and recovery
contract. The app signature and bundled archive checksum both passed
verification, and current package inputs match their build snapshots.

The scenario inventory has a passing record for each of its 143 named
cases. It retains the qualifying batch and entry for each record, including
actual provider and device runs, signed upgrade pairs and offline fixtures.
The exact final archive independently passed clean installation, 4.7
coexistence, the offline requirements-to-release rehearsal, and the signed
E01, E19 and E20 paths. Both E19 variants passed with overlapping checks
and reopened their original receipts. All eight Batch 3 cases passed. The
native graph contract and installed learning cases used the selected local
Rust Mnemos owner. The signed Codex design test runs in the live group
because it sends a reviewed brief through a real
subscription. The offline group uses the scripted design case.

The full Governance run found a deadline fixture that assumed provider
admission before its short cutoff. The fixture now covers expiry before
admission and expiry after a provider starts, including cleanup of its budget
reservation. The two directed cases passed. The runtime deadline behavior and
the qualified archive bytes stayed the same.

The corrected full source regression passed typecheck and 1,981 engine
tests with 49 skips. It also passed 93 continuity tests, 161 engine
script tests with five skips, and the Cowork check. All four suites
completed with zero failures.

The final signed archive passed interrupted store migration (U3), recovery
after a refused rollback (U6), shared coding defaults (U7), and both
variants of update with the original release receipt pending (U12). The
compatible fixture uses a signed schema-7 predecessor with local-only
coding defaults. The migration fixture starts from a signed schema-6
predecessor. Both successors expose Project Work reporting.

The final archive passed signed E13 with Chrome and the iOS 27.0
simulator. An earlier combined attempt held at an unresolved native
restore result. The directed rerun observed the original zero exit
and an independent cleanup receipt 1.4 seconds later. The workflow
qualified that original command, shut down the simulator, and packaged
the verified app without dispatching another restore.

### Local delivery closeout

All 123 required offline cases have passing evidence. The combined
`npm run test:loop` run reported 115 passing named cases. The other eight
passed in directed reruns. U1 and E17 required distinct signed app assets
with identical Governance archive bytes. U3, U6 and U12 required signed
background fixtures with the right storage schemas and reporting support.
The composer assertion now expects the approved revision order. E13 held
at an unresolved native result. E20 timed out before independent review.
The signed reruns of both device cases passed using the same Governance
archive. The E20 rerun used a separate loopback port.

All 20 live cases have retained passing evidence from their required
provider or device paths. After the combined run, `npm run build` and
`npm run test:greenfield` passed at the installed-package boundary.
Ply typecheck passed after the composer assertion changed. The local
delivery contains the signed app, its identical standalone 5.0.0 archive,
and a case results index for the 143 required scenarios. The approved
release rehearsal used local recording destinations.

Before implementing the first dispatch, use the [recorded desktop baseline and 5.0 decisions](../../specs/engine-desktop-project-registration.md#desktop-bridge-baseline-and-50-decisions). Align the public binding with shared-runtime and work-batch admission owners. Agree on the installed host driver operations and named fault boundaries with the desktop owner before Batch 4 depends on them. A native route needs actual evidence of child confinement or termination for overlapping work. The current same-user test fixture cannot establish this. The [case list](../../../tests/governed-journey/required-cases.json) separates controller, adapter and installed coverage.

The [initial model trials](../../research/2026-11-22-harness-model-trials.md) select deterministic steering, a local shadow comparison and a first coding candidate for route qualification.


### First 5.0 alpha evidence

The isolated alpha registers an application project, binds a continuity task and accepts the exact plan revision. An installed fixture runs a scripted single-file repair through the authorized workflow owner, observes completion, and qualifies a separate native check against the repaired bytes. A replay retrieves the original run. A fresh qualification refuses changed inputs. The package tests also exercise incomplete candidate refusal, candidate preservation, reopening, and legacy ownership. The focused continuity suite passed all 89 cases. The later engine checkpoint ran 1,907 cases. It passed 1,871 and skipped 36 with inherited Git configuration variables removed. Changes after that checkpoint have separate focused and installed verification. The signed desktop preview retains the approved plan across a full application restart, runs its declared check, and projects the receipt to local Rust Mnemos in the background. The two-archive I1 test reopens the same legacy task after activating the new package. It uses a compatible 4.7 desktop baseline with the required public export.

The installed trace groups local tooling, checks and stage verification under the exact plan and task revision. It shows a local model's elapsed command time and observed input and output token counts under the same stage. An exact replay contributes one receipt. A stopped or paused task retains an unresolved earlier dispatch until the owner reports settlement. A historical receipt covers only the candidate and policy it records. The focused workspace lease tests and installed script fixture cover different entry points. A controller test holds the workspace while a real workflow acknowledgment is lost, then reconnects to the same process and releases the original lease after native cleanup evidence.

The early graph investigation exercised the public Swift binding backed by the Rust engine with a local graph, typed links and reopen. Node then launched a separate helper through the same public binding. The native store turned away a second process and restored the edge, source position and original retry identity after the first owner was killed. A second probe established an atomic public Core commit for graph records, directional index slots and position. The direct graph selection surface still lacks direction and visit arguments. The adapter can use the public transaction to maintain scoped directional indexes, subject to its own qualification. Keep graph work optional through this checkpoint and carry these gaps into the adapter qualification. The [graph port](../../specs/engine-learning-graph-port.md) owns that contract.

Canonical plan approvals and check qualifications now enqueue graph assertions in the same local transaction. The native adapter reads exact candidate lineage, applies visibility before traversal and preserves order across replay and withdrawal. The graph pump test proves catch-up after a lost acknowledgment. The [graph port](../../specs/engine-learning-graph-port.md#local-implementation-checkpoint) records the implementation boundaries.

The first installed local model path sends a pinned, approved single-file packet and seals the proposal in the native command receipt. It can reopen the result after interface drift. It records the original candidate and interface digests. The installed fixture applies a sealed proposal to a managed checkout and runs the original independent check on both versions. It rejects changed interfaces and keeps both native outcomes. It verifies that the checker cannot write to the primary checkout or its Git metadata. The [model trials](../../research/2026-11-22-harness-model-trials.md) record the baseline, scores and reviewer decision.

The installed Rust-backed journey indexes a lesson after its owner approves it and the harness acknowledges it. A second task matches the same observed defect and interface. It receives the saved advice in its actual local model request. Withdrawal stops a new dispatch even if an old graph match still exists. The earlier delivery remains readable. Use and impact need separate evidence.

Groundkeeper compares a bounded set of immutable relationship assertions with the local graph. It saves a position for new events and a position for its rotating sweep. The source tests cover restart, dropped edges, changed endpoints and projection lag. The local per-lesson report records accepted delivery and independent outcomes at a fixed ledger position. The desktop host builds a periodic review of the largest gaps by reading the owner catalog and scoped receipts. The [later learning checkpoint](harness-delivery/03-learning.md#operator-review-and-activation-in-ply) covers observed-action witnesses and comparable evidence.

The desktop fixture can create a managed worktree, run the local worker, apply its sealed proposal and verify the candidate with no native provider or account configured. The installed coexistence case keeps the official 4.7.0 standalone archive and the 5.x desktop archive live against the same repository. Their task stores stay separate, and the desktop operation preserves the existing lock and Git configuration. The [upgrade checkpoint](harness-delivery/04-whole-workflow.md#major-version-coexistence-and-rollback) exercises active writer contention and rollback.

The repair trace records a second comparable failure using native check receipts. It retains the original observations and leaves successor route admission with the controller. The local release rehearsal binds one request to one destination effect. After an unknown reply, a fresh reader can recover the effect using the destination's original receipt. The rehearsal also retains refusals and detects corrupt or foreign receipts. The whole-workflow checkpoint below adds independent review and device evidence.

The native apply fixture interrupts the writer after its intent commits and after the candidate file is renamed. A second caller sees the original live owner at the earlier cut. After the stop, the original candidate bytes prove no apply. At the later cut the already-written bytes prove the original effect. Both results replay without a second file write. The stage verification fixture refuses an independent defect on the same candidate recorded after an earlier pass.

Plan approval and trusted workflow grants bind exact linked specification definitions. The signed desktop refuses approval after a spec edit with unchanged plan bytes. The installed check owner also refuses dispatch on a changed spec. The Rust adapter returns the Plan to Specification edge. A two-archive installed update test holds an actual desktop runtime reader during activation, rolls back before writes and refuses the older archive after successor writes. These runs cover the registry and signed compatible update journeys at different boundaries.

A separate installed host test submits a guarded, read-only repair review to Opus 5.5 High through an existing subscription. It checks the proposed fix, unchanged source file, exact model identity, confirmed process cleanup and stable request replay. The installed desktop and evidence checkpoints below cover successor dispatch and independent review.

### Installed desktop and evidence reconciliation

An application-owned task keeps informal drafts in its local inbox across a restart. The operator can add or replace a requirement, dismiss a follow-up, or undo a requirement change and recover its original draft. The approval and follow-up commands name the exact task and revision. The app host refuses to send a local task message to an account-backed chat.

The signed desktop release rehearsal refused an incomplete feature, recorded the checked candidate at a private local destination, and read the same receipt after restart. The installed replay fixture also checks a stale staged candidate, changed approval evidence, duplicate approval, and recovery of the original publication record. This path qualifies a Git candidate and the declared checks. Actual device results and product artifact retention are separate obligations.

The installed rehearsal also exercises a mid-task change to the offline replay requirement. An informal follow-up becomes an explicit requirement after operator review. The revised specification and plan add an ordering check. The old green check remains readable and cannot qualify the amended candidate. A sorted candidate passes the original unit and architecture checks, then fails the independent ordering check. The corrected candidate passes all three and reaches the local destination with its amended PRD, specification and plan.

The controller regression suite now runs pause and stop at both sides of the dispatch claim. A competing writer remains blocked until the original worker's cleanup receipt. A separate test reopens the controller before claim, after claim before send, and after an effect with a lost reply. It checks the original allowance and counts writes in a separate destination log. An operation without a receipt stays unknown with its lease held.

The installed application workflow entry grants and runs the mobile restoration fixture against a freshly created iPhone simulator. It holds the workspace and simulator leases until the original native command receipts and device shutdown are confirmed. The release owner requires that native XCTest result for the exact staged tree when the approved batch declares the target. The installed case confirmed refusal for missing, cancelled and wrong-tree evidence, then replayed one authorized local release effect. The primary fixture repository stayed clean. The [whole-workflow subplan](harness-delivery/04-whole-workflow.md#simulator-release-checkpoint) records this proof and the remaining operator journey.

The Rust-backed installed lesson test observed one delivered attempt, a distinct use witness, and independently qualified outcomes. The witness uses a plan check declared to exercise the specific advised action. An ordinary passing check supplies an outcome. The review tightened attribution to the original defect, exact single-file change and subsequent check receipt.

An installed task dispatched Qwen locally and then handed a repeated numeric boundary failure to Opus 5.5 High through an explicitly approved native subscription. The worker received the exact file, approved interface and criteria, and the check's plan-declared guidance. The independent check passed after application of the hosted proposal. The trace placed both calls under the same task, plan and stage, with separate timing and token observations. The experiment used a disposable project and synthetic code. It exercises the installed runtime. The signed app also passed live Auto and pinned hosted-repair journeys. The pinned journey showed no hosted operation before operator confirmation and retained its original pin. Separate signed journeys passed follow-up recovery, plan approval, local proposal and release rehearsal.

For a batch that requires independent feature review, the installed gate now needs a separate verdict for the exact staged tree. The native review fixture found a defect that the mechanical checks missed, held release, and reviewed the correction in a fresh session. A background Ply test exercised the operator control and the unavailable reviewer route. The [whole-workflow subplan](harness-delivery/04-whole-workflow.md#independent-feature-review-checkpoint) records the covered boundaries and the integrated journey that remains.

The installed simulator workflow now pairs its passing restoration test with the ZIP of the
same app build. The release gate requires both for the approved tree. The recording destination
retains verified product files and records one receipt. Delivery history and current file
availability have separate evidence. An offline independent-review case now also exercises
blocking findings and a changed review candidate through the installed guarded adapter.
[Product and device checkpoint](harness-delivery/04-whole-workflow.md#product-artifact-checkpoint)

Ply's task plan now starts operator-approved project build and device workflows and resumes
observation by original operation ID. Governance pins executable policy to the managed
checkout's base and holds the exact staged candidate through the existing workflow owner.
[Desktop release workflow checkpoint](harness-delivery/04-whole-workflow.md#desktop-release-workflow-checkpoint)

The installed repair-to-device scenario carries the amended requirement through local failures,
scripted escalation, independent review and a real iPhone simulator run. The simulator executes
the repaired module inside the app. Release uses the tested build and retains one artifact and
receipt. A later task uses the repair lesson after the local Rust graph catches up.
[Whole workflow and release rehearsal](harness-delivery/04-whole-workflow.md)

The locally signed Ply journey exercises the same handoffs through the operator controls.
The task plan names the stage when one implementation item has multiple coding actions.
The hosted repair confirmation shows the selected stage and honors pause and stop.
The journey checks the retained artifact after restart and observes one lesson in a later
local worker's input.
