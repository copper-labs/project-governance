# Desktop update regression harness

Use a different lane for each boundary. The [journeys](../../docs/prds/desktop-updates.md) describe what the operator sees. The [specification](../../docs/specs/engine-desktop-updates.md) defines the recovery rules.

## Run the available checks

Run from the governance source root with the repository's Node version and Git. All test state goes in temporary directories. Supply absolute paths for the host checkout and both installed selection descriptors. Each descriptor identifies an already extracted runtime generation.

```sh
node --test components/engine/test/runtime-backup.test.ts components/engine/test/runtime-staging.test.ts components/engine/scripts/verify-continuity-upgrade.test.mjs
DESKTOP_HOST_SOURCE=/path/to/desktop-source node --test tests/desktop-update/host-journal.test.mjs
DESKTOP_OLD_SELECTION=/path/to/previous-selection.json DESKTOP_NEW_SELECTION=/path/to/successor-selection.json node --test tests/desktop-update/installed-runtime.test.mjs
```

The five journal cases exercise operation reuse, refused activation, candidate replacement, interrupted selection and ambiguous readback against the actual host module. The installed-runtime case creates a task through the earlier archive, upgrades the disposable registry and reopens the original task through its successor. It checks the revision directly in SQLite. This lane exercises legacy archive enrollment on a disposable checkout. The zero-repository-write requirement belongs to the 5.x desktop journeys below.

Set `DESKTOP_STANDALONE_SELECTION` to an installed 4.7.0 archive and `DESKTOP_NEW_SELECTION` to the selected 5.x archive to run `npm run test:loop -- --case registration/installed-coexistence`. The same disposable repository has a 4.7.0 runtime lock and a 5.x app registration. The scenario keeps both tasks independently usable across restarts and compares the old store, lock and Git configuration immediately after the first app task. This case uses managed CLI invocation for 4.7.0 and the compiled desktop boundary for 5.x.

Set `DESKTOP_LEGACY_SELECTION` to an installed 4.7.0 desktop archive that exports
`@organta/project-governance/desktop/v1` for the two existing enrollment cases.
They use the previous desktop owner to create and resume an enrolled task.

Set `DESKTOP_APP_OLD_SELECTION` and `DESKTOP_NEW_SELECTION` to two compatible application archives to run `npm run test:loop -- --case update/installed-reader-and-rollback`. The test holds a real private desktop process while the successor attempts activation. After that process exits, it exercises the installed registry's pre-write rollback, reopens the original task, and starts new work in the successor. It verifies that canonical activation refuses a fresh extraction of the predecessor after the write. The app-level recovery screen and migration of incompatible storage have their own journeys.

Use the same selectors with `npm run test:loop -- --case update/installed-workflow-renewal`.
This case reopens an approved task in the successor, replays its settled local operation,
and refuses a fresh send with the predecessor's grant. A grant for the successor lets one
new command run within the original dispatch count and deadline. The disposable repository
keeps its original files and Git configuration.

## Exercise the installed desktop application

For a grouped run, set the three paths for each update pair. Each prefix takes
the suffixes `PREVIOUS_PACKAGED_DESKTOP`, `PACKAGED_DESKTOP` and
`GOVERNANCE_SELECTION`, such as `PLY_UI_MIGRATION_PACKAGED_DESKTOP`.
The selection describes the successor's installed archive.

| Prefix | Fixture pair | Scenarios |
| --- | --- | --- |
| `PLY_UI_APP_ONLY_` | Same archive and catalog schema. Give the builds different renderer JavaScript and CSS bytes. | U1, E17 |
| `PLY_UI_COMPATIBLE_` | Distinct compatible archives. The predecessor uses a local-only default ladder. | U2, U4, U5, U7–U10, U12 compatible |
| `PLY_UI_MIGRATION_` | Schema-6 predecessor and schema-7 successor. | U3, U6, U12 migration |
| `PLY_UI_CATALOG_` | Same archive with the fixture-only catalog migration in the successor. | U11 |

Set the usual `PLY_UI_PACKAGED_DESKTOP` and `PLY_UI_GOVERNANCE_SELECTION`
for the other installed scenarios in the group. Then run
`npm run test:loop -- --batch 4 --entry installed` with the simulator, graph
and runner fixture paths from the [scenario register](../governed-journey/README.md).
An individual case accepts the original unprefixed paths when its prefix is
absent. U12 always needs an explicit migration pair for its second run.
Both builds in each pair need the signed background-test configuration.
Use successors with Project Work reporting for both U12 pairs. The test reads
the pending and settled release counts from that surface after activation.
Verify the store schema in the bundled archives when choosing the pairs.
The compatible U12 pair needs matching schemas. A schema increase exercises
the migration behavior, which waits for the original receipt.

Run the app-only case directly through `npm run test:loop -- --case U1`. Supply absolute
paths for `PLY_UI_PRODUCT_CHECKOUT`, `PLY_UI_PREVIOUS_PACKAGED_DESKTOP`,
`PLY_UI_PACKAGED_DESKTOP` and `PLY_UI_GOVERNANCE_SELECTION`. Use two signed Ply
builds with different UI content, the same app catalog schema and the same sealed Governance
archive. The case runs in the background and compares the original runtime selection, task
links, per-project settings, unsent text and attachment bytes. It compares both full repository
inventories across the update and checks that the drafts submit only on explicit Send.

Use `npm run test:loop -- --case U2` with the same selectors and two signed Ply builds
that carry compatible, distinct Governance archives. Both builds need the release workflow
entry. The first build registers two projects and runs an approved local package workflow.
The successor reopens the original task and receipt, rejects a new operation under the old
grant, and records one new run after approval. The task keeps its original limit and
deadline. Both projects start fresh tasks on the successor. The test compares repository
inventories across registration and across the update after the managed checkout exists.

Use `npm run test:loop -- --case U3` with the same paths and a signed
schema-6 predecessor and schema-7 successor. A real local workflow holds the
predecessor's writer scope. The successor opens the verified predecessor and
names the blocked task. After the writer settles, a disposable signed copy
pauses after both migrated stores have been verified and before registry
activation. Kill that host. The unmodified successor activates once and
opens both tasks, the original workflow outcome and fresh work in the copies.

Use the same selectors for `npm run test:loop -- --case U4`. The fixture alters a
disposable signed successor's archive, reports an unsupported protocol, simulates
low space at both staging and backup, and interrupts the candidate's second health
probe connection after creating its disposable task. Each refusal leaves the registry
and host pointer on the previous archive. The previous build then reopens the original
task and starts new work. A missing live registry also blocks the successor from creating
a replacement. Both repositories keep their original inventories.

Use the same selectors for `npm run test:loop -- --case U5`. The signed successor
reaches canonical activation while a fixture-only immutable flag prevents
replacement of the host selection pointer. The test checks the existing upgrade
journal and activation record, then restarts the host and verifies both tasks,
one activation, and successful new work on the successor.

Use the same selectors for `npm run test:loop -- --case U6`. Activate the
successor, grant work and let it write a real local release. Withhold the
destination acknowledgement. After the host exits, ask the installed runtime
to roll back the exact upgrade. The registry keeps the successor because it
accepted writes. Reopen Ply and reconcile the original key once the
destination receipt becomes available.

Use `npm run test:loop -- --case U7` with those selectors. Build the predecessor with the same
recovery settings owner and a local-only bundled ladder. Build the successor
with the hosted step in its default ladder and a distinct compatible archive.
The installed case registers two projects, saves their permissions and approves
their plans. After activation each project sees the new defaults. The device
project keeps its explicit local override and refuses a simulator-free workflow
preview. Explicit permission changes confirm that each project's gate controls
access to the configured fixture route. The second variant runs through two
failed local repair attempts after the update. It refuses the inherited hosted
step and retains both attempts and the original allowance.

Use the same selectors for `npm run test:loop -- --case U8`. Pause the first signed
launch after staging and recording its update intent. Start a second real process
against the same disposable profile while activation is still pending. Verify one
host, no ready windows before activation and the same verified digest and revision
in both windows after activation. The case resumes existing tasks and starts new
ones from both windows. Hold an attachment read while the editor changes chats.
The other window cannot overwrite the draft. Hold an older saved read while the
attachment finishes and verify that it cannot replace the new edit. Once the
editor leaves, the second window can reload the saved text and attachment.

Use the same selectors for `npm run test:loop -- --case U9`. A disposable signed
successor returns an incorrect identity only during final activation readback. The
fixture stops the host after the canonical rollback and before it records the host
acknowledgement. The unmodified successor build then resumes on the verified prior
runtime, displays the recovery notice, reopens both tasks and starts new work.
The registry must contain exactly one activation and one rollback for the update.

Use the same selectors for `npm run test:loop -- --case U10`. Disposable signed
copies deny outbound IP connections from the installed update host and its
children. The missing-archive variant leaves the original selection and activation
records intact. The previous build reopens its task, then the complete successor
installs from bundled bytes. Both projects can start new tasks on that generation.

Use the same selectors for `npm run test:loop -- --case U11`. Both signed builds
carry the same Governance archive. Build the test successor with one fixture-only
schema step in the app store's migration list, `CREATE INDEX catalog_upgrade_fixture
ON chats(created_at)`. The test holds the catalog just before the verified copy
replaces the old file, checks that an independent process cannot acquire a writer,
then kills the host and restarts with the unmodified signed successor. It compares
the prior backup, saved draft and attachment bytes, task binding, project inventories
and runtime activation history. After the repair it opens the catalog again and
checks that no second migration occurred.

Run `npm run test:loop -- --case U12` with two distinct compatible archives in
the usual selectors or under `PLY_UI_COMPATIBLE_`. Supply the signed schema-6/schema-7 pair and successor
selection in `PLY_UI_MIGRATION_PREVIOUS_PACKAGED_DESKTOP`,
`PLY_UI_MIGRATION_PACKAGED_DESKTOP` and `PLY_UI_MIGRATION_GOVERNANCE_SELECTION`.
The combined test requires both paths to pass.

```sh
node --test --test-name-pattern '^U12 compatible$' tests/governed-journey/installed-desktop-surface.test.mjs
node --test --test-name-pattern '^U12 migration$' tests/governed-journey/installed-desktop-surface.test.mjs
```

Direct variants accept either their pair's prefix or the usual selectors. Both withhold the
receipt before the update and confirm the writer has exited. The compatible
update activates with the release still unknown. The incompatible update
keeps the old selection until the original operation settles, then converts
the task stores and preserves the confirmed result. Each records one receipt.

The installed-runtime suite also exercises interruption before the copy
receipt, temporarily unavailable original storage, cleanup of a refused
unpublished attempt, and pre-write rollback after migration. It repeats the
upgrade request after an interrupted rollback acknowledgement and verifies
that the pending rollback can still read its original backup and copy receipt.
Use the schema-6 and schema-7 installed selection files in
`DESKTOP_APP_OLD_SELECTION` and `DESKTOP_NEW_SELECTION`.

```sh
node --test --test-name-pattern '^update/installed-storage-' tests/desktop-update/installed-runtime.test.mjs
```

```sh
DESKTOP_UPDATE_DRIVER=/path/to/installed-app-test-driver node --test tests/desktop-update/product-journeys.mjs
```

The journey suite defines twelve scenarios and sixteen test cases. Running it requires the consuming desktop to supply an installed-app test driver and matching previous/successor builds. An absent driver fails the suite. The journal and archive checks above can run independently.

| Journey | Cases | Observable result |
| --- | --- | --- |
| D1, app-only change | U1, U11 | Open task, conversation, saved text and attachment survive. An app-catalog migration can run once while the runtime migration count stays zero. |
| D2, compatible runtime | U2 | Both projects start new work on the new digest. An idle task resumes on the new digest. A settled attempt still cites the old digest. |
| D3–D4, busy or incompatible storage | U3, U6, U12 | Active work delays migration. Interrupt the copy, restart, and see one activation. An uncertain release retains its operation key. |
| D5, refused or interrupted update | U4, U5 | Bad digest, unsupported protocol, low space and failed health check each retain a usable previous version. A lost host acknowledgement recovers one activation. |
| D6, rollback | U6, U9 | A pre-write rollback reopens the old version. After successor writes, evidence survives and an independent destination records one release. |
| D7, project restrictions | U7 | Project-specific checks and grants survive a change in defaults. |
| D8, concurrent or offline start | U8, U10 | Two real clients observe one activation. Offline update succeeds with bundled bytes and preserves the old selection if bytes are missing. |

Each case compares both repositories before registration and after shutdown. It compares content, modes and symlink targets, including ignored files, Git metadata and existing standalone settings.

## Driver contract

The runner invokes the driver executable once per action. It sends one JSON object on stdin with `op`, `args`, `state`, `projects`, `effectLog` and `pair`. Return one JSON observation on stdout or exit nonzero on failure. The case file defines the operation arguments and asserted response fields. The driver must preserve the installed app's profile between invocations in the supplied disposable state directory.

- For `initialize`, start the old build, add both projects through the registration entry point and read the installed artifact digests. The fixture pair selects app-only, compatible, migration or app-catalog-only builds.
- Drive `start`, `resume`, drafts, policy and task operations through the actual host. Read counts and identities back from durable owner records. Use `settle` to let an active writer reach a proven safe boundary.
- For `update` crash cases, stop the host at the named write boundary and return only after it exits. Use `restart` to launch a fresh process. For concurrency, start two clients against the same profile. For offline cases, disable network access in the fixture.
- `run-attempt` runs a bounded local operation to completion and reports its ID and digest. U2 uses `renew-grant` through the ordinary authority entry and checks consumed dispatches and deadline across restart. U3 uses its named writer-active barrier to hold the worker until settle. `lookup` reads durable attempt history and outstanding effect keys. U12 uses an unknown remote effect with a settled local writer. Its migration pair requires that effect to settle before conversion.
- For `record-effect`, send to a local destination that independently appends its accepted key to the supplied log. Drop the acknowledgement after the destination records it. Reconcile the original key through the product recovery path.
- Shut down background processes before returning from `shutdown`. Fault injection belongs at package, filesystem, process and transport boundaries. The production host owns update decisions.
