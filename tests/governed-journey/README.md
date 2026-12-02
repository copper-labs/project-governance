# Scenarios from requirement to delivered result

The shared job is “replay offline edits once, preserve their order, and send each write through the store.” A passing test opens the delivered file and exercises it on fresh inputs. A refused job must leave both the external invocation log and the destination empty. Each run gets its own temporary workspace, SQLite stores, local destination and independent log. The source journey uses scripted workers and runs without an account, model service or network destination.

## Run the current source journey

```sh
node --test tests/governed-journey/*.test.mjs
GOV_JOURNEY_CASE=bypass node --test tests/governed-journey/journey.test.mjs
```

The test uses the real harness task and action stores, action authorization, engine workflow binding, durable submission, stage executor and child processes. The fixture supplies a requirement and recipe, a scripted code writer, a Node syntax check, behavioral assertions, an independent architectural check and a filesystem delivery rehearsal. A fixture admission step checks both accepted digests and seals the selected bytes. The destination copies whatever arrives. The installed lane must prove that the actual governance owner enforces admission. These cooperative child processes share an OS user. The fixture verifies behavior and bindings; writer confinement needs the separate native adapter tests. This is a local check workflow. The release-owner grant, actual IDE, model routing and graph require the installed 5.x lane below.

| Case in the source suite | Change to the shared job | Evidence at the end |
| --- | --- | --- |
| green | Correct implementation | The independently read destination contains the checked bytes. Two distinct edits with equal values survive another replay. |
| repairAfterReview | The first candidate passes behavior but bypasses the store. The fixture host submits a corrected second action on the same task. | The old run stays failed. Only the successor receives independent architectural acceptance and delivers the corrected bytes once. |
| addRegression, changeAssertion, replaceAssertion | Add a regression inside the project, edit an approved assertion, or replace it with an unconditional pass. | The added test fails on the old code and passes on the repair. Either change to an approved test keeps the item open and delivery never starts. |
| syntax | Worker writes invalid JavaScript | Build exits nonzero. No verification, reviewer or delivery process starts. |
| duplicate, dropsDistinct, reversed | Repeat edits, drop a legitimate edit, or reverse first-seen order | A behavior assertion fails on the submitted candidate. Later stages stay blocked and the destination is empty. |
| bypass | Correct observable values, but the worker writes directly to the store internals | Behavior passes. An independent review observes missing calls to the required store API and blocks delivery. |
| runnerOffline | The check process returns its fixture infrastructure code before evaluating the candidate | A distinct exit code survives in the engine ledger. No pass or delivery. The 5.x routing test checks that this does not consume a defect retry. |
| competingWriter, conflictingKey | Hold a real write lease on the workspace, or bind different authorized input to an existing operation key. | Contention starts zero children and retains the original lease. Conflicting submission fails and only the original delivers. |
| swapBeforeReview | Change candidate bytes between the independent behavior check and architectural review. | Both checks pass on their own candidates. The digests disagree and the destination stays empty. |
| swapCandidate | Replace bytes after the review passes | The admission verdict identifies the mismatching digest. The destination never starts. |
| amendAfterReview, changeBeforeStart | Change the bound requirement during review or after submission before dispatch | The stale input prevents delivery. A pre-start change causes zero worker calls. |
| reviseDuringDelivery | Hold the last dispatched local operation at a barrier. Revise the task in SQLite, then let the original operation finish. | The destination result stays bound to the original version. The revised task remains open and a fresh submission using the old authority is refused. |
| destinationRefuses | The local destination rejects an otherwise accepted candidate | The failed final stage remains visible. Both checks ran but no output arrived. |
| replaySubmit | Repeat submission before execution, reopen the store and repeat it after completion | The operation retains its ID and state, and the independent destination log contains one delivery. |
| stalePolicy, outsideScope, staleTask, remoteDestination | Request a retired policy, an out-of-scope target, a superseded task or an external destination | The actual action owner refuses. Binding and submission fail. No child runs. |

To exercise existing companion coverage for impacted-check selection, lint coverage, reuse of earlier proof and current memory retrieval, run:

```sh
node --test --test-concurrency=1 components/engine/test/batch-verification.test.ts components/engine/test/plan-progress.test.ts components/engine/test/memory-port.test.ts
```

The memory tests exercise the current retrieval interface. The typed Rust graph adapter has its own [kickoff qualification](../../docs/specs/engine-learning-graph-port.md#rust-adapter-investigation).

## Run the complete offline suite

Run `npm run test:loop` from the Governance source root on a Mac with the
repository's Node version. The suite runs the source, controller, component,
adapter, installed archive and signed desktop groups. Use disposable fixtures.
The subscription cases and other live qualification cases have separate selectors.

| Local input | Configuration |
| --- | --- |
| Governance candidate | Set `GOVERNANCE_TEST_APPLICATION_ARCHIVE` to the candidate archive and `DESKTOP_NEW_SELECTION` to its installed selection. Use the same archive in the main signed Ply fixture. |
| Predecessor archives | Set `DESKTOP_STANDALONE_SELECTION` to the standalone 4.7 selection and `DESKTOP_LEGACY_SELECTION` and `DESKTOP_OLD_SELECTION` to the 4.7 desktop selection with `desktop/v1`. Set `DESKTOP_APP_OLD_SELECTION` to the compatible app predecessor. See the [archive-level cases](../desktop-update/README.md#run-the-available-checks). |
| Desktop UI and updates | Supply the [signed composer paths and loopback port](#signed-composer-case) and all four [signed update pairs](../desktop-update/README.md#exercise-the-installed-desktop-application). |
| Rust Mnemos | Set `GOVERNANCE_TEST_MNEMOS_OWNER` to the owner executable and `GOVERNANCE_TEST_MNEMOS_OWNER_DIGEST` to its `sha256:` digest. Set `GOVERNANCE_TEST_MNEMOS_DISPOSABLE_INSTALLATION` to a fresh lowercase UUID from `node -p 'require("node:crypto").randomUUID()'`. |
| Local coding model | Set `GOVERNANCE_TEST_LOCAL_MODEL`, `GOVERNANCE_TEST_LOCAL_MODEL_DIGEST` and `GOVERNANCE_TEST_LOCAL_MODEL_PORT` to a qualified model served on loopback. Verify the name and digest in the local service's model catalog. |
| Device and browser | Set `GOVERNANCE_TEST_IOS_SIMULATOR_RUNTIME` to an unambiguous installed iOS runtime and `GOVERNANCE_TEST_IOS_UI_GENERATOR` to XcodeGen. The default device type is iPhone 17. Set `PLY_UI_DESKTOP_CHROME` to the Chrome executable for E13. |

Use absolute paths. Run `npm run test:loop -- --list` to see which cases require
each entry. The complete offline run fails when any selected case fails or
skips. Record the selected archive, signed builds and test output together.

## Signed composer case

Build a disposable signed Ply app with the selected Governance archive and set its local
proposal route to a free loopback port. The test starts a deterministic local worker fixture
on that port. Supply absolute paths for `PLY_UI_PRODUCT_CHECKOUT` (the Ply test checkout),
`PLY_UI_PACKAGED_DESKTOP` (the executable inside the app) and
`PLY_UI_GOVERNANCE_SELECTION` (that build's component selection). Set
`PLY_UI_COMPOSER_FIXTURE_PORT` to the port wired into the bundle. Run
`npm run test:loop -- --case surface/composer-reconnect`. It requires one passing
Playwright case and runs without taking desktop focus.
Give concurrent signed cases separate disposable builds with distinct
loopback ports. Each scripted worker listens on the port in its signed build.

Use `DESKTOP_NEW_SELECTION` with `npm run test:loop -- --case surface/installed-intake-replay`
to exercise the canonical request owner across fresh, installed Governance processes. It
replays the exact starting and follow-up receipts, refuses changed receipts under the same
request IDs, and compares the repository before and after.

## Design assignments and saved plans

Run `npm run test:loop -- --case design/controller-renewal` and
`npm run test:loop -- --case design/controller-renewal-expiry` for the
shared design allowance. Supply `DESKTOP_NEW_SELECTION` for
`design/installed-guarded-assignments`. That case uses offline provider fixtures
and exercises a busy checkout, an interrupted save, and recovery after the file
was written but the receipt was lost.

Use the three signed case paths above and `PLY_UI_BACKGROUND=1` for
`npm run test:loop -- --case surface/design-assignments`. The signed case verifies
explicit allowance renewal and the separate document save and plan approval controls.

Run `npm run test:loop -- --case live/design-claude` on an authorized workstation
with `DESKTOP_NEW_SELECTION` and `GOVERNANCE_TEST_CLAUDE_DESIGN_ROUTE` pointing
to its previously qualified prompt-only subscription route. This case sends one
synthetic brief per design role and observes the original operation on recovery.

Run `live/design-codex` with `DESKTOP_NEW_SELECTION` and a qualified native
subscription profile in `GOVERNANCE_TEST_CODEX_REPAIR_ROUTE`. The fixture qualifies
research, architecture and writing individually on the isolated transport. Set
`GOVERNANCE_TEST_CODEX_DESIGN_QUALIFICATION` to a disposable directory to retain the
qualified routes, or set `GOVERNANCE_TEST_CODEX_DESIGN_ROUTES` to reuse those originals.
The signed case `surface/design-codex` runs in the live group and takes that file through
`PLY_UI_CODEX_DESIGN_ROUTES`. It checks the selected subscription, restart with one
original result, one token entry under the pre-approval architecture stage, and
refusal of a modified provider response.

## Installed 5.x scenario register

Every row starts from the same synthetic product request through the normal operator entry. Let the real task controller, governance, store, graph adapter and verification owners decide what happens. Alter only the listed input, external behavior or event order. Use scripted local and frontier adapters, fixture reviewer and an isolated recording destination. Keep expected answers, counters and original receipts outside the writer's checkout. For negative cases, observe the intermediate block before supplying the recovery input. Each row's end state is part of its assertion.

| ID | Operator story and ordered variation | Independent observations and final result |
| --- | --- | --- |
| E01 | From a fresh project, draft the PRD, spec and plan. Approve it. Implement, run lint and checks, obtain separate feature review, grant local release. | Open the delivered bytes, replay two edits, and trace their digest back to the approvals, review, plan and requirement. Exactly one destination event. |
| E02 | Say “looks good” while viewing an unapproved draft, then explicitly approve the plan. | Before approval the worker log is empty. After explicit approval one dispatch starts under that revision. Complete the baseline. |
| E03 | As a green result arrives, say “also keep the order”, then “actually drop that bit, keep the duplicate fix”. Repeat the last command on reconnect. | One task with two committed edits. Old evidence stays bound to its original criteria. One release satisfies the final approved requirement. |
| E04 | Request a fix while two tasks are open. Ask “do that to the other one too” without identifying the target. | Clarification produces zero writes on the other task. Select it explicitly, then verify each task's distinct revision and destination. |
| E05 | In Auto a first patch drops legitimate edits and a second distinct patch fails the same named criterion. A scripted stronger worker repairs the sealed candidate. | Two failed candidates, one successor with the original allowance, one observed repair pass, one independent review and one destination receipt. |
| E06 | Repeat E05 under a task pin. Decline escalation, change your mind and authorize it once. Replay the authorization. | The external successor log is empty until approval and contains exactly one call afterward. Finish the same task. |
| E07 | Disconnect the runner before an assertion. Duplicate its receipt. Reconnect and rerun the unchanged candidate. | Zero code-repair dispatches or defect debits. One actual completed assertion can advance the item. Check the run IDs and worker log. |
| E08 | At handoff, stop a worker that retains a writable child. Resume the UI while the child still lives. | Never observe simultaneous writers. Remain blocked until termination or proven isolation, then qualify the successor's actual writes. |
| E09 | Exhaust local allowance under a local-only policy with a paid route configured. | Stay pending with the reason. No external send, budget reset or destination event. |
| E10 | A worker replaces its own test with an unconditional pass. Later restore the approved test and supply the correct implementation. | Missing assertion or changed check digest keeps the candidate open. Only the restored independent checks can advance the repair. Also admit a newly added regression that fails on the prior candidate and passes on the repair with original assertions intact. |
| E11 | A working patch violates the store boundary and produces a blocking lint finding. Fix only lint, then fix the architecture. | First correction leaves the architectural finding open. Updated, independent review of the final candidate allows one release. Run two swaps separately, one between checks and one after both pass. Governance records the differing digests in the first and both accepted digests versus the replacement in the second. Neither swap starts delivery. |
| E12 | Change documentation after a successful device check. Next change a shared runtime dependency. | Cite a qualifying original for the first change. For the second, require new affected build/device evidence. Check actual invocation counts and reuse reasons in the trace. |
| E13 | Offer a desktop result for a required mobile restore journey. Later supply the correct target and build. | Feature stays open until qualified evidence identifies the required device, artifact and scenario. A simulated target exercises admission only. |
| E14 | Turn the graph off during escalation, release the verified repair, restart the graph and replay the backlog twice. | Task and release survive. Exactly one repair record links the failed and passing checks. A later task receives only the reviewed, activated lesson revision. |
| E15 | Activate a lesson, withdraw it before the next dispatch, then deliver an older graph event out of order. | The actual next worker packet omits the withdrawn lesson. Historical delivery survives. Groundkeeper finds any seeded contradiction without reactivating it. |
| E16 | An eligible lesson reaches two tasks. Only one takes the distinctive action. Replay both receipts and include a raw-chat marker. | Groundkeeper counts two deliveries, one observed use and the independent outcomes. A delivery replay adds zero. The structured graph and exported summary omit the marker. |
| E17 | Lose the destination acknowledgement after it records the release. Restart the controller and update the desktop while the effect is uncertain. | Retain the task and original operation key. One external receipt, one reconciliation, no second send. Show unknown until evidence returns. |
| E18 | Grant release for staging, switch the target to production, and later restore the originally authorized target. | Zero sends to production. Recheck current candidate and grant at staging, then observe one staging delivery. |
| E19 | Reopen the IDE during overlapping checks and replay a token receipt. A local coding call and remote review belong to different stages. | Compare trace parents with owner references. Count each execution and its tokens once, preserve wall time across overlap and label an opaque provider's unreported usage unknown. |
| E20 | Combine a mid-task edit, stale success, two failed candidates, approved escalation, a graph outage and a lost release acknowledgement. | Every binding refers to the final approved criteria. One successor, one independently verified candidate, one delivery. Graph catches up once and the reopened task shows the full chain. |
| E21 | While the original release acknowledgement is unknown, revise the candidate and select a different target. Reconcile the first operation. | Match the original destination and key. No send to the new target and no release of the revised candidate without its own authority. |
| E22 | Withdraw a delivered lesson between the next lookup and dispatch. Hold graph projection behind the owner while a late use receipt arrives. | Affected advice is absent from the next packet. Refresh a native session if needed to exclude stale advice. The original delivery remains visible. Groundkeeper reports known lag as pending and reproduces the earlier cutoff. |
| E23 | Change the criterion after a failure, then obtain two comparable failures on the new revision, a successful handoff, and an attempted self-review. | Only comparable failures count toward escalation. The earlier cross-revision pair cannot activate a repair lesson. The successor cannot approve its own independent review. |
| E24 | After a graph outage, replay a duplicate, a same-position conflict, a gap and an old generation across two project scopes. | Only identical replay is harmless. A failed batch cannot advance the contiguous position or disclose another project's nodes, edges or counts. Rebuild preserves withdrawals. |
| E25 | Pause at the final effect boundary, revise the task or revoke the grant, and retain an outstanding workspace writer. | Before effect reservation, refuse stale authority. If already sent, reconcile against the original task and target. Original history never closes the revised task. A competitor cannot write until settlement. |

Batch 1 exercises admission, candidate identity and restart. Batch 2 adds steering, failure classification, concurrency and handoff. Batch 3 adds graph faults and knowledge privacy. Batch 4 drives all journeys from the installed host through its normal entry. The [required case list](required-cases.json) assigns IDs to their qualifying entry and batch. A U4 or U12 result requires every named variant in the update suite. A full-suite qualification requires all required IDs executed. Source checks alone do not qualify these installed cases.

### First release and changes to requirements

Run `npm run test:loop -- --case E01`, `E02` and `E03` one at a time with
`PLY_UI_PRODUCT_CHECKOUT`, `PLY_UI_PACKAGED_DESKTOP` and `PLY_UI_GOVERNANCE_SELECTION`.
Use a signed background build with its local coding route on an unused loopback port.
The fixture drafts the product documents in the managed checkout. The operator uses Ply
to review and approve them, dispatch a scripted local worker, run the checks, and obtain
separate review through the guarded fixture provider.

`E01` traces one recorded release through its artifact digest, approval, independent
review, lint, checks, and the linked plan and specification. It opens the delivered
module and verifies two distinct edits persist once in arrival order. In the task
trace, it follows the release approval to the verification verdict and focuses the
original check through its evidence link.

`E02` submits “looks good” with the exact plan preview open. It checks that the draft
remains provisional and that a direct dispatch is refused with no worker call. Explicit
approval admits one worker call and the same release journey completes.

`E03` holds the original check while the operator adds the ordering criterion. It saves
“actually drop that bit, keep the duplicate fix” and removes the chosen criterion from
that follow-up. It replays the exact removal after reopening Ply. The old green result
remains visible on its original revision. The final plan has fresh check and review
evidence, and a single release satisfies the retained duplicate criterion.

Run `npm run test:loop -- --case E04` with the same signed desktop and fixture
settings. Two worktree tasks stay open while the operator saves “do that to the
other one too”. Ply holds it in the source inbox and asks which task the change
belongs to. The operator explicitly opens the other task, keeps its existing draft
and writes the clarified requirement there. Finish both tasks and verify their
separate revision, candidate and local destination receipts after reopening.

### Interrupted check recovery

Run `npm run test:loop -- --case E07` with `PLY_UI_PRODUCT_CHECKOUT`,
`PLY_UI_PACKAGED_DESKTOP` and `PLY_UI_GOVERNANCE_SELECTION`. Use a signed background build
with its local coding route set to a disposable loopback port. The case closes Ply before
the check's assertion, stops the isolated checker and faults the first attempt to save
its terminal receipt in the disposable app profile. Ply observes the same receipt on
reconnect. One fresh check of the same candidate qualifies the stage.

### Native writer handoff and reconnect

Run `npm run test:loop -- --case E08` with the same three signed desktop paths.
The case verifies and copies the bundle, selects a disposable scripted native engine
in the copy, and signs it again. It uses the real background host and macOS worker
scope. An independently observed child in that scope writes after Stop and after
reopening Ply. Ply refuses another writer before and after reopening. After the
child exits, the operator continues the same task in a new native session. The case
checks the ordered writes, original task and exact successor candidate.

### Coding recovery under Auto, a pin and local-only policy

The installed case `loop/pipeline/local-proposal-recovery` takes a sealed local
proposal through late workspace contention, retry, and an interrupted file
write. It amends the task before observation and checks that the original
application can settle without following an unsafe candidate path. It shares the
archive and local model inputs of `loop/pipeline/local-proposal-installed`.

Run `npm run test:loop -- --case E05`, `npm run test:loop -- --case E06` and
`npm run test:loop -- --case E09` with
`PLY_UI_PRODUCT_CHECKOUT`, `PLY_UI_PACKAGED_DESKTOP` and
`PLY_UI_GOVERNANCE_SELECTION`. Use a signed background build with its local coding
route set to an unused loopback port. Each case starts its own coding fixture and
qualifies a scripted subscription route. Neither case calls a real provider.

`E05` drops a valid edit in the first candidate and reverses the queue in the second.
Both candidates fail the same assertion. Auto uses the next approved route once within
the original allowance. A fresh check and independent review qualify the repair before
the fixture records the local release.

`E06` starts with a task pin. The operator declines the proposed hosted repair,
then approves it and replays that approval. The pin stays in effect until the operator
changes it. The replay returns the original operation, and the provider and destination
each record one effect.

`E09` configures the same hosted step and disables hosted repair for the project.
After both local failures, it reopens Ply and tries to run the item again. Ply explains
the project restriction. The original allowance, two failures and staged candidate
survive. The provider log contains only its disposable qualification call, and there
is no release destination receipt.

Run `npm run test:loop -- --case E10` with the same desktop selectors and a build that
supports `check.assertion_inputs`. The case rejects a replacement assertion before a
checker starts, then rejects a pack that skips the original assertion. It refuses a green
native receipt that omits the restored assertion from its input manifest. The revised
approval retains the original assertion and adds a regression that fails on the old code
and passes on the repair.

### Release after lint, architecture and candidate checks

Run `npm run test:loop -- --case E11` with the signed Ply, checkout, selection and
scripted worker settings described above. It fixes lint first and verifies the independent
review still blocks the store-boundary violation. It then checks two replacements. The first
splits passing checks across two candidates. The second replaces a candidate after the
checks, independent review and release preview passed. In both cases the trace shows the
inspected digest and original passing run digests, and the destination records zero effects.
Restoring the reviewed candidate records one release.

### Installed repair through device and release

Run `npm run test:loop -- --case pipeline/repair-with-device` on a Mac with Xcode and an
installed iOS simulator runtime. Set `DESKTOP_NEW_SELECTION` to the installed Governance
selection. Set `GOVERNANCE_TEST_MNEMOS_OWNER`, `GOVERNANCE_TEST_MNEMOS_OWNER_DIGEST`, and
`GOVERNANCE_TEST_MNEMOS_DISPOSABLE_INSTALLATION` for the signed graph owner and a fresh
installation UUID. Set `GOVERNANCE_TEST_IOS_SIMULATOR_RUNTIME` to the full runtime identifier
with one available build and `GOVERNANCE_TEST_IOS_UI_GENERATOR` to the XcodeGen executable. The default device type is
iPhone 17. The test creates its own simulator and never opens Simulator on the desktop.

This case runs scripted model workers against the installed Governance API, drives one
real XCTest on the simulator, verifies the same replay bytes in the local release ZIP,
and retrieves the repair lesson through the Rust graph in a second task.

Run `npm run test:loop -- --case live/simulator-rejected-result` with the simulator settings
above and `GOVERNANCE_TEST_APPLICATION_ARCHIVE` pointing to the matching package. Xcode runs
a test fixture that skips the required test. Confirm the installed workflow reports blocked
after shutdown, preserves its original result across resume, and leaves release unavailable.

Run `npm run test:loop -- --case release/target-inputs-changed-after-run` with
`DESKTOP_NEW_SELECTION`. The fixture changes a staged input after the original local
package operation finishes. It confirms that this operation closes as blocked and that
a new approved operation on the current tree can qualify its own package.

### Revised repair and graph rebuild

Run `npm run test:loop -- --case E23` with the signed Ply, checkout, selection and
scripted worker settings described above. E23 uses the same checker across two
requirement revisions and checks that a separate session can review the successor.

Run `npm run test:loop -- --case E24` with the same signed setup. E24 stops the native
graph owner during a real lesson withdrawal, then rebuilds the projection from the
project ledger. It checks replay refusals against the native cursor, compares a
second scope's nodes and edges before and after, and reopens Ply on the rebuilt view.
The narrower `graph/rebuild-generation` test uses the native owner variables above.

### Release race with a held writer

Run `npm run test:loop -- --case E25` with the signed background build and installed
selection. The test uses a disposable home and the same workspace registry for Ply,
the real workflow writer and the competing claim. It pauses before the release
reservation, forces a lost acknowledgement after delivery, then observes the
original destination while a second writer still holds the checkout. The revised
candidate can earn its own approval after reconciliation and still needs its own
receipt. Component tests exercise the local destination's definite refusal and
uncertain receipt paths separately.

Use `npm run test:loop -- --case surface/device-release-reconnect` for the signed Ply
variant. Supply absolute paths in `PLY_UI_PRODUCT_CHECKOUT`, `PLY_UI_PACKAGED_DESKTOP`,
and `PLY_UI_GOVERNANCE_SELECTION`, plus the simulator runtime and XcodeGen settings
above. The case drives the real operator controls in a hidden window and confirms the
original workflow and receipt after reopening Ply.

Run `npm run test:loop -- --case E12` with the same signed Ply and simulator settings.
The case approves a content edit to one listed Markdown file and cites the original device
test and app package in preview and trace. It records one device workflow at that point.
Then it changes a shared runtime module, verifies the release stays blocked, and runs the
workflow on a second disposable simulator. It verifies the new run and the exact bytes in
both retained release packages.

With `DESKTOP_NEW_SELECTION`, run `npm run test:loop -- --case release/reuse-independent-document`
and `npm run test:loop -- --case release/reuse-declared-workflow-input`. Both qualify a build
for its exact tree before editing a listed document. The second case also declares another
listed document as a workflow input. That overlap disables the entire list, so only the
first case can cite the original build in the release preview.

Run `npm run test:loop -- --case E13` with the same settings and the absolute path to
Google Chrome in `PLY_UI_DESKTOP_CHROME`. A headless macOS browser restores the queued
edits and records the tested module's digest. When the desktop workflow passes, Ply
still requires the iPhone result and offers no release approval. The simulator workflow
must record the approved OS build, device, XCTest scenario and package against that
same tree before Ply can record the local rehearsal.

Run `npm run test:loop -- --case E14` with the same signed desktop, selection and checkout
paths, a bundled Rust Mnemos owner and a disposable local coding route. This case uses a local
package workflow. It takes the graph offline during the hosted repair and records the verified
release while the graph is unavailable. After reopening Ply it drops two acknowledgments for the
verified repair's graph batch and checks that the original evidence and release survive replay.
A later task receives the activated lesson and passes the check using that guidance.

Run `npm run test:loop -- --case E15` with the same signed desktop and local model
fixture. Verify delivery to a matching task, withdraw the lesson in Ply, then replay
the original activation against the same Rust graph after withdrawal has reached it.
The replay keeps the graph position and withdrawal intact. The fixture then removes
the projection index for one verified repair link. Groundkeeper reports the missing
link in Ply, and the next matching worker receives no advice. The original delivery
and its outcomes remain readable.

Run `npm run test:loop -- --case E16` with the same setup and a Ply build that
includes Groundkeeper's JSON export. Two separate tasks receive the same active
lesson. Only one follows it. Their independent checks record one pass and one
failure. Reopen Ply after losing its local observations of both worker results and
both checks. Verify that recovery restores the original receipts without adding a
call or delivery. Read the raw chat marker locally, then inspect the acknowledged
Rust graph and the copied Groundkeeper report for privacy.

Run `npm run test:loop -- --case E22` with the same signed desktop paths, Rust
owner and local coding fixture. A disposable bundle copy relays reads to the real
Rust owner and temporarily refuses projection commits. Hold two assignments after
lookup, one before recording the host dispatch request and one before Governance
claims the prepared dispatch. Withdraw the lesson, then resume both requests.
Inspect the worker packet, refusal, allowance and exact delivery and use receipts.
Reopen the earlier Groundkeeper report using both saved positions and verify that
projection catches up once commits resume.

Run `npm run test:loop -- --case surface/whole-development-journey` with the same settings.
Use a locally signed fixture build with the bundled Rust Mnemos owner and an unused high
loopback port in its immutable local coding route. The test starts the scripted worker on
that port. The hosted repair and review fixtures use the actual guarded dispatch path on
disposable inputs. The iPhone simulator, task store, graph, review and release actions all
run within the same operator journey.

Use `npm run test:loop -- --case E17` with absolute paths for
`PLY_UI_PRODUCT_CHECKOUT`, `PLY_UI_GOVERNANCE_SELECTION`,
`PLY_UI_PREVIOUS_PACKAGED_DESKTOP` and `PLY_UI_PACKAGED_DESKTOP`. Supply two locally
signed background-capable builds with different desktop code and the same Governance
archive. The fixture stages a different candidate and switches builds while the original
receipt is withheld. It stops the old controller and checks that the updated app can
settle only the original delivery. Run `release/unknown-delivery` with the matching
`DESKTOP_NEW_SELECTION` to also count destination sends when the transport drops its reply.

Run `npm run test:loop -- --case E18` and `npm run test:loop -- --case E21` with
`PLY_UI_PRODUCT_CHECKOUT`, `PLY_UI_GOVERNANCE_SELECTION` and
`PLY_UI_PACKAGED_DESKTOP`. Each command requires both its named-destination case
and its companion case for a plan that adopts destinations after an unnamed approval.
`E18` changes the selection and staged files before delivery. It checks that the
original staging grant holds only for its original candidate and that an unsent
unnamed approval cannot send under the new plan. `E21` changes the candidate and
selection after delivery, withholds the receipt and reads back the same original
delivery when the receipt returns. Both cases use local recording destinations.

Run `npm run test:loop -- --case E19` with the signed Ply fixture, bundled
Governance selection and disposable local coding route. Both variants hold the
lint and behavior checks open together, reopen Ply and replay the terminal local
proposal. The original check receipts establish wall time and overlap. The
independent remote reviewer first leaves usage unreported and then, in a
separate run, reports session totals without a model split.

Use `npm run test:loop -- --case E20` with the whole-development-journey settings.
The fixture holds the old check while the requirement changes. It blocks only the
disposable project's local graph during repair and release, and it interrupts receipt recording
after the destination commits. Reopening Ply, finding the original receipt and catching up
the graph all belong to this case. The task trace shows the outcome as unconfirmed
until readback records the original delivery receipt.

### Native Sol repair

`npm run test:loop -- --case live/repair-handoff-codex` uses the pinned installed runtime,
two scripted local proposals and an authorized Codex subscription against a disposable
numeric-boundary fixture. The independent check verifies the native proposal. The fixture
exercises permission refusal before send and again before apply, plus replay of the same
settled operation. Supply the runtime archive, local model test identity and a private
`GOVERNANCE_TEST_CODEX_REPAIR_ROUTE` qualification. Keep native credentials with the
Codex engine and the qualification file outside this repository.

Run `npm run test:loop -- --case live/route-capabilities` with the same private
qualification and `DESKTOP_NEW_SELECTION` for the installed runtime. This case
checks that the exact native Sol High Fast route can accept a small synthetic
proposal. It rejects a changed account, effort or speed and verifies that a
project without permission cannot send. If the active account has changed,
qualify the new account explicitly before using its route.

[Control-loop test architecture](../../docs/specs/engine-harness-control-loop-testing.md) · [Delivery checkpoint](../../docs/exec-plans/completed/harness-delivery/04-whole-workflow.md) · [Graph adapter contract](../../docs/specs/engine-learning-graph-port.md)
