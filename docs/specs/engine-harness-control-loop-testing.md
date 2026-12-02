---
id: spec.engine-harness-control-loop-testing
title: Testing the development control loop
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Defines repeatable component, contract and pipeline regression tests for the first local task controller.
---

# Testing the development control loop

Run one rule, one real boundary, or the entire local workflow from the same test suite. A loop change should be testable on a laptop without a model account. A separately qualified provider lane verifies the native host behaviors that an offline fixture cannot establish. This is a design for the proposed [control loop](engine-harness-control-loop.md).

## Test architecture

```mermaid
flowchart TD
    T[Node test runner and named scenarios] -->|Operator commands| C[Production controller entry]
    C <-->|Real transactions| S[(Temporary project database)]
    C --> R[Production routing and governance]
    C --> A[Production worker adapter]
    A -->|Model or native protocol| W[Scripted external worker]
    C --> V[Production verification workflow]
    V --> F[Real fixture check in temporary workspace]
    O[Independent assertions] --> S
    O -->|Candidate hashes and check receipts| F
    O -->|Count actual calls and operations| W
```

Use the existing Node test runner, temporary repositories and store. Script the world outside the controller. Run production admission, selection, dispatch, persistence, verification and recovery through their ordinary interfaces in the pipeline test. Keep the fixture worker in a separate process with its invocation and side-effect log outside the controller database. Flush the external log durably before acknowledging an effect. Count submissions separately from effects. Start the native fixture with no deduplication, uncertain identity and an ignored interrupt. Opt into each stronger guarantee in its own case. A controller that reports one dispatch after sending twice must fail the test.

## Select a test boundary

| Suite | What runs | What a failure tells us |
| --- | --- | --- |
| Component | One selector, state transition, budget calculation, packet builder, evidence matcher or handoff decision. Table-driven inputs use fixed IDs and time. | Which rule accepted the wrong input or picked the wrong next action. |
| Contract | Each adapter against the same submit, observe, interrupt and reconcile cases. Include delayed, duplicate and conflicting acknowledgements, absent handles, opaque identity and a surviving writer. | Which capability this adapter can actually guarantee. Fixtures can return unknown. Live qualification records support for the actual route and host version. |
| Integration | Real SQLite transactions and two processes, real workspace isolation, real check runner with fixture commands. Pair selected components, including controller plus adapter, or controller plus runner. | Which boundary lost an event, admitted a stale writer, overspent a cap or accepted the wrong evidence. |
| Full offline pipeline | Drive one operator request through the public entry and inspect the final operator-visible result. Use scripted providers, real local checks and isolated artifacts. Exercise the actual transport framing: a native subprocess with a child writer and a loopback stub for a direct endpoint when supported. | Whether the parts work together across success, escalation and restart. |
| Live adapter qualification | Use an authorized disposable project and account to exercise only claimed provider capabilities. Include actual cancellation and child-process cleanup. | Whether a real integration may participate in that class of work. Record an unsupported or unobservable guarantee explicitly. |

**Selection contract.** Implement named Node tests grouped by component, adapter contract, integration and pipeline. Give each scenario a stable ID. A developer can choose a file, one scenario by test name, or the whole offline set. For example, the proposed name `loop/pipeline/lost-ack` can be selected with Node's `--test-name-pattern` on its owning test file. Expose one offline package script when implemented. Compare discovered and executed IDs with the required case list for the selected suite. Missing, skipped or duplicate required IDs, an unknown selector or an empty selection fail the run. Existing starting points include the [workflow executor tests](../../components/engine/test/workflow-executor.test.ts), [provider job tests](../../components/engine/test/provider-job.test.ts), [continuity store tests](../../components/harness/test/store.test.ts) and [installed-entry fixture](../../components/engine/scripts/verify-greenfield.mjs).

Use the current runner to list registered entries or select one case or boundary. The offline set can require local test fixtures, signed app builds and a simulator. The live group includes signed tests that use a real subscription. Select those explicitly. The runner fails a selected boundary if a required case lacks an entry or skips.

| Developer intent | Invocation |
| --- | --- |
| See all required test IDs and entry status | `npm run test:loop -- --list` |
| Run the steering and routing components | `npm run test:loop -- --batch 2 --entry component` |
| Reproduce the lost workflow acknowledgement | `npm run test:loop -- --case loop/controller/recover-real-workflow` |
| Rehearse release recovery using a local destination | `npm run test:loop -- --case release/rehearsal-recovery` |
| Run all required offline regressions | `npm run test:loop` |

Use the owning test's expected outcomes as the oracle. When a direct driver is enabled, assert tool arguments, authorization, output limits and the external invocation count. For native adapters, assert normalized handle, observed identity, interruption and settlement separately. For the verifier, substitute a receipt from the previous candidate and require an open stage. For the public control surface, submit the same command twice and reconnect from a saved revision; check the acknowledgement and visible status. For a later learning integration, assert a candidate lesson references the failed and passing evidence while remaining inactive. Graph failure must still allow the controller to finish verified work.

## A small shared fixture

Use a disposable project with a single observable requirement: replaying a queued edit must apply it once, while a different edit must still apply. Give the local worker and the successor scripted patches for the baseline defect, a plausible wrong fix and a correct fix. Pin the test suite and expected assertion identifiers outside the writer's workspace. A real check executes the fixture on a fresh copy of the sealed candidate and records both observations. Try replacing the test with an unconditional pass: the suite digest or missing observation must keep the stage open. Retain the exact patch and candidate references. A changed test or a missing assertion invalidates the comparison. The full journey starts with a synthetic requirement. A scripted planner returns its plan through the worker boundary. The fixture operator approves that exact revision through the ordinary command interface. A feature reviewer receives the sealed combined candidate. The first pipeline ends at the feature verdict. A later release-owner integration can use a local recording target under an explicit synthetic grant. Shorter tests may seed an approved item when plan approval is outside their scope.

Select inputs through ordinary configuration. Inject only time, stable identifiers, external model/host behavior and explicitly named crash points. Start each scenario with isolated storage, a fresh workspace and no provider credentials or outbound routes. On restart reuse the same workspace, database and external operation log. Use barriers or a scripted scheduler to choose event order; kill the controller subprocess without cleanup at each dispatch cut. Wait for the named barrier before killing it. Keep the fixture host alive across the controller restart. Real elapsed time serves only as a watchdog. On failure retain the scenario ID, ordered events, requested cuts, public status and redacted receipt references for reproduction.

The [governed journey suite](../../tests/governed-journey/README.md) runs the current local workflow from a task through observable delivery, and defines the installed 5.x variations that join these boundaries.

## Minimum regression scenarios

The short IDs below use the prefix `loop/pipeline/` in the scenario selector. Each scenario may reuse a focused component or contract fixture.

| Scenario | Fault or sequence | Independent pass condition |
| --- | --- | --- |
| Green path (`green`) | Local worker produces the valid change on its first dispatch. | One operation, two behavior assertions pass, current candidate advances. A feature awaiting independent review remains open. |
| Escalation (`escalate`) | Two distinct local candidates fail the same criterion. Exercise Auto and a task pin. | Auto binds one permitted successor, or the pin blocks until one authorized override. Check unchanged budget identity, packet contents and actual worker calls. The failure/pass evidence remains available for later learning. |
| Lost acknowledgement (`lost-ack`) | Cut before the dispatch claim, after claim before send, and after external effect before acknowledgement. Restart the controller. | No duplicate external operation or unintended successor. When proof is unavailable, show unknown and retain ownership/reservations. |
| Pause and stop races (`control-race`) | Commit pause immediately before claim and immediately after it. Include stop racing with resume and a worker that ignores interrupt. | Before claim there are zero external sends. After claim there is at most one active worker. No overlapping writer or false settlement. A completed stop cannot be resumed. |
| Stale and duplicate input (`stale-input`) | Deliver a repeated command, key reuse with different content, an old check result and conflicting terminal observations. | At most one effect for the original command. Reject conflicting reuse. Superseded evidence cannot clear the current stage. |
| Resource and privacy boundary (`resource-scope`) | Two clients contend for the same workspace and last budget slot. Seed a local-only marker in the predecessor packet. | One reservation wins. Independent accounting stays within its cap. Inspect actual outgoing bytes and attachments: the remote fixture receives no marker, including through an untracked file or a symlink escaping the allowed root. |
| Commit failure (`commit-failure`) | Fail the intent transaction, then separately fail saving the acknowledgement after an external effect. Kill a governed command after it changes its isolated checkout and before acknowledgement. Add the equivalent mid-tool-call cut when the direct driver is enabled. | A failed intent produces zero external calls. A lost acknowledgement reconciles against the original operation. The local effect is never replayed into a successor workspace. |
| Inconclusive check (`inconclusive`) | Runner disconnects, skips the check or reports contradictory results on unchanged inputs. | Stage stays open. Runner recovery preserves evidence. No candidate-quality escalation or false pass. |
| Seal and settle (`seal-settle`) | Stop the controller after sealing and after recording a verdict but before advancing the stage. Kill a runner while its child still writes, reconnect during settling and restart beyond the original deadline. | Verify the same sealed digest. The stage advances at most once. A surviving worker cannot mutate the sealed candidate or successor. An uncertain scope stays blocked, and the deadline never resets. |
| Mid-task follow-up (`follow-up`) | Add a criterion while verification for the old task revision is running. Deliver a later correction during a native turn that cannot acknowledge steering. Replay the amendment after reconnect. | One task and one application per message. The old green verdict cannot complete the revised task. Unaffected evidence survives when applicable. The current requirement reaches the next safe worker boundary; the IDE shows the real delivery state. A status-only question starts no new attempt. |
| Whole feature (`whole-feature`) | Public intake → approved plan → local implementation and quick QA → verified repair → independent feature review. Interrupt and reopen the UI/client at a handoff. | The same task survives. Review covers the integrated candidate. A current independent review allows feature verification. Withhold that review and the feature must stay open. Publication belongs to its separate integration suite. |

The recovery fixture must also demonstrate an exit from unknown. First return no evidence and assert that the workspace and allowance remain held. Then either observe a terminal operation through its original key, or qualify isolation and abandon the checkout with conservative accounting. Have the surviving child try to write to the successor and the sealed artifact. Both writes must fail under the route's actual OS boundary. Repeat under a plain same-user checkout without confinement and require abandonment to remain unavailable. Repeat with a permitted unmetered subscription and a lost handle. Quarantine the writer, show unknown usage, keep new sends on that account at zero, then complete on a separately budgeted local route. Repeat with a mandatory hard cap: admission must refuse the unbounded route before the first send. Also present an honest unsupported or unknown interrupt or isolation capability to a task that requires it. Admission must return the missing guarantee and the external log must stay empty. Separately test an adapter that advertises a guarantee it violates and require qualification to fail.

## Coverage from project registration through release

Use one shared scenario register and one ordinary entry per boundary. The table identifies which observation can disprove a reported success. The E numbers refer to the [installed journey scenarios](../../tests/governed-journey/README.md). The component, contract and full-pipeline selectors above are implementation targets.

| Checkpoint and owner | Focused test boundary | Integrated observation |
| --- | --- | --- |
| 1 · Desktop project registration and identity | Register, reopen, move or rebind a worktree through the host. Compare both repositories and Git setup, including ignored files, to the original snapshot. | Registration points to the same governed task. Resolve an ambiguous move before dispatch. Exercise pre-existing standalone metadata in the [desktop suite](../../tests/desktop-update/README.md). |
| 1 · Requirements, specifications and plan approval | Replay the operator approval against its exact revision. Refuse unapproved or superseded work and preserve independently applicable prior evidence. | At checkpoint 1 run the approval component. E01–E04 exercise that component through the installed entry in Batch 4. Compare worker log, effective criteria and document history after a correction or clarification. |
| 1 · Writer, build, lint and governance | Run an actual build and independent behavior and architecture checks. Include a green check with zero applicable sources and changed dependencies outside the edited file. | Run the source journey and owning plan-progress tests. E10–E13 and E25 extend this through the installed host. Cross-candidate passes cannot combine into one accepted verdict. |
| 1 then 3 · Rust graph adapter | Investigate real local commit/reopen, exact directed links, scoped limits, replay and rollback of a rejected batch at kickoff. Test owner and graph lag after learning lands. | E14–E16, E22 and E24. Read worker packets, source positions and graph results separately. The [graph-model diagram](engine-learning-graph-model.md#initial-local-schema) names the records traversed. |
| 2 · Steering, routing, worker lifecycle and budgets | Replay the decision suite per role. Use scripted native and direct adapters with concurrent calls, stale input, denied tools, opaque identity, unknown spend and an uncooperative child. | E03–E09, E23 and E25. Count actual sends and writers and inspect which revision each worker received. |
| 3 · Groundkeeper and transfer | Seed one known mismatch, known lag and an unknown comparison. Inject late or repeated delivery/use receipts. Repeat at fixed source positions. | E14–E16, E22–E24. Match findings and visibility to source records. Use paired unseen trials separately for claims about improvement. |
| 4 · Independent review, target proof, release and updates | Withhold the required reviewer or device, switch an artifact, interrupt migration and lose a destination acknowledgement. | E11–E13, E17–E18, E20–E21 and the update suite. Reopen the installed app and check original grants, target evidence, destination and current selection. |
| 1–4 · Trace, export and privacy | Check hierarchy, clock overlap, missing usage, shared check references and export allowlist in the owner batch. | E12, E16 and E19. Reconcile the installed trace and JSON with independent receipts. Replaying a receipt must add zero executions and tokens. |

At each batch exit record the stable case IDs actually executed, tested entry, fixture revision, failures and outstanding installed or live coverage. Exercise cases individually during diagnosis and together at the owning checkpoint. Stop a regression run on an empty or unknown selection. A deliberately blocked negative case passes only if its independent observer sees the expected absence of effects.

## When to run which set

During implementation run the affected component and contract cases. At the controller batch checkpoint run the full offline pipeline plus the crash/race cases whenever transition logic, storage, dispatcher, handoff or adapter bindings change. On a provider or host change, rerun the relevant live capability cases before relying on that route. Use the existing installed-entry proof at its normal package boundary. Report pass, fail, skipped, unsupported and unknown separately. CI records test IDs, fixture revision, exercised boundary and the first unexpected observation.

The first implementation earns acceptance when every required offline scenario passes and the selected real routes meet the capabilities the slice claims. A high rate of successful LLM answers cannot compensate for duplicate effects, overlapping writers, an unauthorized data destination, exhausted budgets being reset, or acceptance without current evidence. Model quality and cost comparisons remain a separate evaluation.

The [batch case list](../../tests/governed-journey/required-cases.json) groups the named integration cases by first required entry. Each installed E case runs in Batch 4 even when a component covers one of its boundaries earlier. The selector compares reported case identities with the requested group and fails for missing, skipped or duplicate executions. The development-side selector also runs against an empty group as a negative test. A fixture entry cannot satisfy an installed case.

For check integrity, add a project with an approved in-repository test and a plan item requiring a new regression. Save the approved assertions at plan approval. Run the proposed new test against the old and repaired candidates. Require an observed failure and pass plus unchanged original assertions. Modifying an approved assertion or replacing it with an unconditional pass keeps the criterion open for its owner. For both candidate-swap cases, the installed governance verdict must record the relevant check and candidate digests before dispatch. The accepting destination only logs what arrives. Zero delivery launches and an empty destination prove the refusal.
