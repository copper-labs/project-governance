---
id: review.development-harness-scenarios
title: Development harness scenario review and decisions
type: review
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Records which cross-workflow review findings changed the regression suite and which need production integration.
---

# Development harness scenario review and decisions

## Gemini 4 Carbon, high effort

| Finding | Decision and evidence |
| --- | --- |
| A clean local delivery could hide stale task authority or a competing writer. | Added executable workspace contention and mid-delivery revision cases. The losing writer starts no child. The original delivery can complete after revision while the revised task stays open and a new send under the old authority is refused. E25 checks revision and grant changes on either side of effect reservation. A historical success may remain true on its original revision. Only the current owner can close the revised task. |
| Ordinary resubmission misses a conflicting operation key and a release acknowledgement lost during a target change. | Added an executable conflicting-key case with one actual delivery. E21 requires reconciliation against the original destination. Keep existing stopped-worker recovery and cleanup tests as component proof. A successful command receipt alone cannot settle a business release. |
| A lesson withdrawal can race dispatch, and late receipts can distort a Groundkeeper report. | E22 controls the gap between lookup and dispatch and fixes the source cutoffs. E24 exercises conflicting replay, gaps and protected neighbours with the actual adapter. When a continuing native session carries the withdrawn lesson, the retraction path must exclude it and start a fresh context if needed. |
| Running the same behavior checks inside review could mask two different candidates passing different gates. A changed criterion could also produce a misleading repair lesson. | Split the runnable review and behavior assertions. Bind both observations to captured candidate bytes and test replacing the file between them. E23 requires an independent reviewer and comparable criteria for repair learning. A candidate revision change alone is expected during repair. |

Carbon's follow-up proposed changing workflow completion and settling every recovered non-cleanup run before Batch 1. Keep the existing ownership semantics. A command outcome can be historically correct after a task changes. Recovery can also lack proof of the effect or cleanup. Batch 1 must demonstrate both a proven exit from uncertainty and preservation of unknown when evidence is insufficient. A broader runtime change requires a failing owner-level regression. [Workflow store tests](../../components/engine/test/workflow-store.test.ts) · [Recovery tests](../../components/engine/test/workflow-executor.test.ts)

The deterministic source journey and companion owner tests exercise the current engine. The E-series is an installed 5.x acceptance register. Results from the Rust public binding, native sessions and actual devices qualify only the integration and environment exercised. [Scenario cases](../../tests/governed-journey/README.md) · [Coverage by owner and batch](../specs/engine-harness-control-loop-testing.md#coverage-from-project-registration-through-release)

## Claude Fable 5.2, extra-high effort

The reviewer read the 30 program files covering five PRDs, fourteen specifications, the master plan and four subplans, two model-evaluation guides, two journey guides and the two source fixture scripts. It also inspected the existing desktop bridge, grant and registry owners. This was an architecture review. The implementation checks were run separately.

| Finding | Decision |
| --- | --- |
| The planning checkout predates the desktop bridge. | Pin the source and archive. Specify exactly what is reused or changed. Fresh registrations use external state. A populated legacy desktop enrollment gets an explicit, zero-write refusal in 5.0. Automatic migration is deferred so existing task history and hook ownership remain intact. Test the original task and hook after refusal. |
| Two update tests disagree about idle tasks. | Keep one writable generation. In-flight operations pin their executable. An idle task resumes on a compatible successor with its history and allowance intact. U2 verifies old and new attempt digests. U12 distinguishes an unknown remote outcome with settled local writes from a migration that depends on settling that outcome. Concurrent writable generations add unnecessary complexity. |
| Window lifetime could break the graph owner. | Default to a harness-owned local Rust process. Keep the web binding eligible if the same Node and packaged tests pass, including write/query with all windows closed, restart and upgrade. Begin in Batch 1 and gate graph-dependent learning in Batch 3. Controller acceptance includes graph outage. |
| Dispatch crosses two databases. | Persist task intent, acquire the existing workspace lease by operation ID, bind its acknowledgement and claim dispatch. Keep executable grants with their workflow owner. Exercise crashes between writes, changed sessions and expired grants. The harness owns dispatch and delivery receipts. |
| Scenario IDs and required checkpoints disagree. | Keep one small data file for batch and entry membership. Correct the first local slice, bounded-lookup cancellation, criterion revision and installed-suite scope. Source and installed results remain distinguishable. One selector over the existing test runner suffices. |
| A smart destination could hide a broken controller. | Move fixture admission before delivery. Both swap cases require zero destination starts. Preserve the expected distinction between checks on different candidates and a swap after both checks. The installed gate must exercise the actual governance owner. Add a positive in-repository regression with red-old/green-new proof and two negative edits to approved tests. |

The packaged desktop driver, OS-level native writer containment and packaged Rust owner each require their own integration proof. The master and subplans identify the owner and earliest checkpoint. Decision model evaluation uses a frozen unseen sample and a deterministic baseline before enabling a model for a role. None of these requires a paid public benchmark.

Fable rechecked the revised decisions. It found four remaining test gaps. The case list now names the registration, graph-outage, grant and installed-archive checks. U2 requires a current grant on the new executable and compares consumed dispatches and deadlines. U12 distinguishes a live writer from an unknown remote effect, reconciles against the original destination and completes the migration once. Both candidate-swap assertions now verify their specific digest pattern and use a run-specific admitted artifact. The graph contract also covers a surviving store process after the harness restarts. A UI reconnect only needs a new grant if the underlying execution session or another grant binding changed.

In the final focused check, Fable confirmed the grant and allowance assertions, reconciliation after a missing acknowledgement, and the distinct candidate-swap assertions. Its remaining concern about empty or duplicated groups came from a filtered list of the affected IDs that omitted batch numbers. The full inventory uses the pair (batch, entry), and all groups contain cases. The runnable [coverage check](../../tests/governed-journey/case-coverage.test.mjs) now exercises omitted, duplicate, skipped and wrong-entry results. The source suite applies that same check to its completed results. U2 also explicitly tries the previous runtime binding before renewal. The installed lanes will use the assertion when their entries ship.
