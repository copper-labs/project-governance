---
id: plan.harness-delivery-local-task
title: Batch 1 — One working local task
type: exec-plan
status: completed
owner: project-governance
created: 2026-11-21
updated: 2026-11-22
summary: Build one observable local journey and the reusable test fixture.
---

# Batch 1 · One working local task

**Exit demonstration.** From the public command entry, submit “replaying a queued edit must apply it once.” Approve the resulting plan revision. A scripted worker makes a real change. A separate runner proves that replay is harmless and a different edit still applies. Reopen the task and trace its check to the exact file tree. [Master plan](../2026-11-21-development-harness.md)

Run I1 on the reference archives. In the proposed binding tests, registration/fresh and registration/existing-enrollment exercise both registration paths. In loop/controller/graph-offline, complete an eligible local task and retain its owner events while the graph is unavailable. First register a clean checkout with the desktop binding, select its shared runtime and store task evidence in application data. Prove that enrollment and reopen leave both repository files and Git configuration untouched. [Desktop registration contract](../../../specs/engine-desktop-project-registration.md)

## Build together

1. Extend the continuity store and governance plan binding. Persist task ID, message ID, expected revision, approved plan and criteria, workflow grant reference and progress. Exercise an existing store opened with older task records. Keep a raw message local under host retention.
2. Extend the existing workflow executor, provider job and check owners. Dispatch one bounded assignment to one isolated writer. Commit intent and task allowance, acquire the existing workspace lease under that operation ID, bind its acknowledgement, then claim the send. Revalidate the workflow grant at dispatch. Seal the candidate and run its required checks from an independent checkout. Advance only covered claims.
3. Connect the first local graph adapter through the [graph port](../../../specs/engine-learning-graph-port.md). Project the links from task to plan and from a check run to its definition and candidate. Query them locally. Target the Rust implementation of Mnemos on the developer machine. Start the [adapter investigation](../../../specs/engine-learning-graph-port.md#rust-adapter-investigation) at kickoff in parallel with the task controller. An uncovered capability becomes an explicit integration issue. Keep the provider-neutral interface and one backend for this slice. Advertise only supported behavior. Retain ordered owner events for catch-up.
4. Build the reusable fixture as part of this work. Start production components against temporary SQLite and Git. Put the scripted worker and its durable operation log in another process. Keep expected criteria and runner assertions outside the writable checkout. Add stable scenario names, one-case selection and failure diagnostics to the Node runner. The control loop and storage remain real.

**Desktop check observation.** Reuse the desktop host's current check observer for the chat tool.
Keep the engine's status and evidence contracts as the source of truth. Run the compact observation
fixture when the real check runner and reconnect path are in place. Exercise it again in Batch 4
during the installed journey. Compare the immediate, delayed, failed and unconfirmed scenarios
with model-driven polling by counting delivered responses, serialized bytes, native status reads
and time to evidence separately. The bundled governance integration now runs a real delayed
check. The wait returns pending, the host reconnects, and the original run and candidate return
one passing result. The model-facing fixtures cover foreign, missing and stale run IDs, and
exclude the seeded private diagnostic.

The matched scripted-provider test ran immediate success, delayed success, failure and
an unknown outcome through the same host sessions code. Model polling produced twelve
responses across the four cases. The host-owned wait produced four. Serialized fixture
responses totaled 1,064 and 632 bytes respectively, including the baseline's seeded
diagnostic. Both paths made eight native status reads and started one check per case.
The same terminal outcomes survived and the unknown operation stayed unresolved.
The test reports elapsed time for the in-process fixture. Provider token usage and
live latency remain unmeasured in this comparison.

## Tests to author at this checkpoint

| Test and boundary | Set up and act | Observe independently |
| --- | --- | --- |
| Task revision and approval · component/store | Open a pre-change task, approve plan v1, change a criterion to v2 and replay the same message twice. | The old task remains readable. One edit commits. Approval v1 cannot authorize the affected v2 item. |
| Candidate and coverage · component/runner | Supply a passing receipt for yesterday's tree, a skipped assertion, an unconditional-pass replacement test and then the sealed correct tree. | The first three leave the criterion open. The real check includes both named assertions on the expected digest. |
| Check observation · host connection | Wait for an immediate or delayed verdict and inject an unknown outcome and a private marker in the native diagnostic. Reopen the run after the wait expires. | One canonical start. Matching run and candidate IDs. Pending and unknown remain unresolved. Diagnostic text stays out of the model-facing observation. |
| Graph projection · adapter contract | Project a check twice, disconnect the graph, finish the task, then replay the backlog. | The owner keeps the verified result. A scoped lineage query returns one check linked to its exact candidate and definition after catch-up. |
| Public entry · pipeline | Run the specification's `loop/pipeline/green`, then disconnect the client and reopen. | The external log contains one operation, the checkout shows the change, and current status identifies the same task and outstanding independent review. |
| Selector · runner contract | Select one known case, an unknown case, and a required set with a skipped or duplicate ID. | One declared case executes for the first input. The other selections fail with their missing or duplicate identity. |

**Telemetry acceptance.** Read the task and project views after reopening the client during a real check. Expand the task and verify the stage, worker attempt and check against their recorded parent and elapsed time. Replay the same terminal receipt and verify one counted attempt. Inspect the JSON for a seeded private marker. [Counting rules and fixtures](../../../specs/engine-harness-telemetry.md)

Run the local governed journey and the plan-progress tests. Include a candidate swap between two independently passing checks and a correction after architectural refusal. Preserve original evidence across both cases. Restart once with independent proof of the original effect and once without it. The first can reconcile by its original key. The second stays unknown with its reservation held. [Scenario register](../../../../tests/governed-journey/README.md)

**Checkpoint.** After the public journey and regressions exist, run the new owner tests using Node's file selector plus the proposed `npm run test:loop -- --case loop/pipeline/green`. Run `npm --prefix components/harness run typecheck` and `npm run test:continuity` on the changed store boundary. Review the serialized task and external effect log together. Report the parallel graph probe separately. The task checkpoint must pass with the graph offline. The first blocking adapter checkpoint is Batch 3. Defer the larger race matrix to batch 2. If a real SQLite migration would discard existing task identity, resolve that with a focused migration fixture before building on it.

[Control loop](../../../specs/engine-harness-control-loop.md) · [Requirement lifecycle](../../../specs/engine-requirement-lifecycle.md) · [Shared fixture and selection](../../../specs/engine-harness-control-loop-testing.md)

### Controller checkpoint

Run `npm run test:loop -- --batch 1 --entry controller` with the sealed
`DESKTOP_NEW_SELECTION`, the compatible bridge `DESKTOP_LEGACY_SELECTION`, and the
disposable Mnemos owner variables from the [adapter checkpoint](03-learning.md#installed-repair-to-lesson-checkpoint).

All five cases passed together. Fresh registration and repeated opening kept the primary
and linked checkout, authored hooks, Git metadata and ignored files intact. The old bridge
reopened the exact legacy task after the bundled path refused conversion. The green path
used one confined writer across distinct client processes. Two behavioral assertions
passed and the combined feature still needed its independent review. The offline case
verified the candidate while the native graph owner was closed. Reopening the owner
projected the check, candidate and definition once. The existing workflow recovery case
also passed in the group.
