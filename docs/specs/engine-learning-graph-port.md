---
id: spec.engine-learning-graph-port
title: Knowledge graph adapter contract for lifecycle and learning
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-25
summary: Defines the provider-neutral write, read, authorization and recovery semantics needed for local repair learning and later authorized company knowledge.
---

# Knowledge graph adapter contract

The harness uses this interface to find guidance for a worker. An IDE or other client uses it to trace an artifact back to its sources. The [learning architecture](engine-learning-graph.md) owns lesson review and use. The graph receives committed owner assertions. It has no operation to activate a lesson, edit a PRD, accept a task or grant access. Those commands go to the respective owners. In the hosted design, an authorized company document service can own versioned specs or approved lesson publications. Its graph presents links to those resources.

## Interface

Illustrative type shapes below define responsibilities and results. This is a proposed revision of the existing memory-provider boundary. The current implementation has version-1 reference retrieval and lifecycle methods. It lacks typed edge projection and lineage queries. Negotiate a new contract major for these operations. Existing v1 clients use their current integration until deliberate cutover. A v1-only provider cannot claim phase-one graph support. [Current interface](../../components/engine/src/memory-port.ts) · [Existing provider semantics](engine-memory-boundary.md#proposed-operation-set)

```ts
interface KnowledgeGraph {
  capabilities(): GraphCapabilities
  open(binding: TrustedBinding, signal: AbortSignal): Promise<void>
  project(batch: OwnerEventBatch, signal: AbortSignal): Promise<ProjectionAck>
  retrieve(query: LessonLookup | LineageLookup, signal: AbortSignal): Promise<LookupResult>
  close(): Promise<void>
}
```

**Binding.** The owning engine or authenticated service opens a handle for a particular issuer, principal, tenant/project scope, permitted data classes and actions. The server derives authority from authenticated identity and current grants. A model-supplied filter can only narrow that scope. Only a trusted projection writer can call `project`. Readers have no write access. Local authentication can be in-process trust with process/file permissions. Transport, credentials and choice of database are adapter details.

**Capabilities.** The local profile requires one installation with trusted local bindings. The hosted profile adds multiple authenticated origins, current per-reader grants and revocation checks across requests. A local-only adapter may decline the hosted profile. Return contract major, support for both query variants, typed edge projection, ordered withdrawal, bounded responses and cancellation. Advertise hard limits so the caller can choose tighter limits. A required capability that cannot be implemented gives an explicit unsupported result before graph use. Vector search, embeddings, public query languages, subscriptions and native graph traversal are optional implementation choices.

The [node and relation vocabulary](engine-learning-graph-model.md#what-goes-in-the-graph) defines the core endpoint kinds and meanings.

**Writes.** One engine-owned writer maps committed owner rows into events. Derive each event ID from a canonical encoding of the origin, owner record ID/revision, assertion identity, operation and exact endpoints. Persist the event envelope and its per-stream position together in the owner's projection outbox or rebuild them from its ordered durable journal. Retry by the same ID and position. For file-based owners or runners without a journal, the engine ingests the exact versioned document or original receipt and durably records its descriptor and ordering in the governance outbox before projecting it. A file watcher notification alone cannot establish an assertion or a withdrawal. The local adapter projects references and declared relationships into the developer’s graph instance through this same write path. Its storage layout is private to the backend. A rebuild uses a consistent owner snapshot through a declared cutoff and then replays subsequent events. Live lookup checks the owner before delivering advice.

An event stream is scoped to one authenticated origin and project. A batch contains that stream's generation, expected prior contiguous sequence, and ordered events with stable IDs, sequence numbers and payload digests. Each event asserts or retracts a versioned node or typed edge. A node reference contains origin, stable object ID, immutable revision, kind, content digest, visibility class and an opaque owner locator. An edge contains stable ID/revision, relation, exact endpoints, asserting owner and source record. Supersession links revisions. Withdrawal is a normal ordered event. Both survive rebuild. Both references and edges carry the owner’s sharing classification alongside visibility. Local queries can use both classes within the caller’s permissions. Company publication admits only shareable records and edges whose assertion and endpoints can all be shared with that audience.

The adapter commits a batch and its watermark atomically or returns an error with no partial acknowledgement. A byte-identical replay returns the original committed position. Reuse of an event ID or sequence with a different digest is a conflict. A gap returns the required prior position. A generation mismatch requests reconciliation. A cancellation or timeout after submission means the commit is unknown. Replay the same batch. A complete rebuilt generation replaces the old one atomically. The engine retains the source of current eligibility and withdrawals regardless of projection lag. Multiple origins have separate positions. A company client cannot use a single local counter as proof of global freshness.

**Reads.** Both query variants carry scope, generation/freshness requirements, result and byte limits, deadline, and an authorized visit limit.

| Variant | Request | Result that earns the operation |
| --- | --- | --- |
| Lesson lookup | Current task/attempt and work stage, observed symptom or failed check, affected contract, available capabilities and consumer class. Use exact declared trigger/check, scope, stage, contract and capability keys. Match at least one declared trigger alternative. Each fact required by that alternative must be observed. Unknown facts leave that alternative unmatched. Access, capability and consumer restrictions always apply. See [lookup during a task](engine-task-intake-recall.md#what-counts-as-a-match). A free-text description alone cannot match a lesson in the first version. | Matching lesson revision references, ordered by stable ID in the first version, with match reasons, provenance and applicable source anchors. The engine resolves the bytes and rechecks eligibility before delivery. |
| Lineage lookup | Exact starting revision, enumerated relation types, incoming/outgoing direction, bounded depth and optional target kinds. | Nodes and asserted edges sufficient to explain a path, including their revisions and assertion sources. Paths are claims with provenance. The caller can narrow a truncated query. |

A lookup returns the contract version, state (ready, degraded or unavailable), generation, contiguous coverage for the relevant source streams, results, and a safe omission reason when incomplete. Unsupported, stale, budget-limited and unavailable must be distinguishable from a complete empty answer. Phase one returns one bounded response, without a cursor. A narrower follow-up query gets its own watermark and fresh access decision. Visit each revision once per traversal, use a stable tie-break on IDs, and stop on depth, visit, time or byte limits. A cancelled read returns no reusable partial proof. Restrict traversal to the authorized project and visibility partitions before expansion or counting. Charge visit budgets only for visible items. If the adapter cannot enforce this, decline the profile. Unauthorized and nonexistent resources are indistinguishable, including in omissions and counts.

**Content resolution.** A trusted resolver uses the reference's owner and locator to fetch immutable bytes, enforce the caller's access and verify the digest. A missing or altered artifact is unresolved. Phase one reads local versioned documents, retained snapshots and evidence. A company publication references a company-accessible immutable artifact or carries a separately authorized redacted attestation. A local path alone is insufficient. Content retention and authoritative writes stay with the owning service. This interface needs no unrestricted content-write or arbitrary query operation.

The proposed [learning feedback loop](engine-learning-feedback-loop.md) describes a separate, optional discovery read for adjacent cases. Its bounded result contains the authorized index entry references, selected versioned nodes and the typed, sourced edges explaining how each contribution was reached. Several entry points share one visit, byte and time budget. An incomplete search reports its coverage using the existing omission semantics. For a vector-assisted read, return opaque index generation, encoder profile, visible coverage watermark and a stable reference to the selected shortlist. Internal vector values, physical storage IDs and inaccessible candidates stay inside the adapter. The [embedding trial](engine-learning-feedback-loop.md#proposed-local-encoder-trial) owns the offline experiment. The current exact lookup retains its trigger semantics. An adapter must explicitly support the new read before a client requests it.

## Two example calls

- **After a local failure.** In the [worked graph](examples/repair-graph.json), E1 records a failed run of T7 on C1. A2 produces C2 and E2 records a passing run of T7 there. Lesson lookup for another restored-session failure can return L1 at revision 1, its validity anchor and evidence references. The engine checks L1 is still active and the receiving adapter matches, then records delivery D9.
- **After a requirement changes.** Lineage lookup starts at the prior specification revision and follows declared plan, task, candidate and evidence edges. It can explain exactly which release included that candidate. A separate lookup from the new revision reports only its own evidence. The client can display missing coverage without borrowing the older pass.

## Rust adapter investigation

At kickoff run the local adapter investigation in parallel with the first controller slice. Select and pin the Rust artifact and public binding used on the developer machine. Exercise an isolated local store and a small versioned subset of the [worked graph](examples/repair-graph.json). Open, project and reopen it, then traverse from a check run to its exact candidate and from that candidate back to its checks. Use the same published API the desktop adapter will call.

Default to a local Rust process owned by the harness. Qualify the Rust web binding as an alternative only if it meets the same lifetime, backup and access requirements. The web candidate requires a dedicated browser worker, origin-private storage, Web Locks and suitable isolation headers. Test the packaged app with its actual origin and profile, then close all windows and reopen it while the background harness remains active. Verify record persistence and single-writer ownership. A browser fixture does not qualify a headless Node process. Try the existing Rust/WASM consumer graph fixture in the target Electron runtime, then under the packaged host’s actual storage and security policy. With all windows closed, write an event and read the check-to-candidate path. Kill the harness while the store process survives, reconnect and verify one writer. Kill and reopen the store owner, compare the contiguous position and lineage, then open the same profile on the successor build. Run the same contract through Node and the packaged host, recording the actual entry. Report the probe in Batch 1 and require it for Batch 3. Ship one store owner.

Probe duplicate replay and conflicting payloads, a sequence gap, interruption before/after commit, ordered withdrawal, disconnected operation, and a cross-project read at a strict visit limit. Seed incoming and outgoing edges of the same type plus one protected endpoint. Request one direction at a tight visit limit and confirm the other direction or protected records cannot consume the allowance or leak counts. Confirm the graph changes and contiguous source position recover together through the public binding. Verify that a lagging or unavailable projection cannot expose withdrawn advice. Record artifact identity, binding, observed results and any missing primitive outside this checkout. Resolve gaps in the Rust adapter or raise an explicit backend decision. Broader company deployment is a later qualification.

### Atomic storage probe

The local macOS Rust candidate passed a public Core commit that wrote two versioned node records, a typed edge record, matching incoming and outgoing index slots, and the source position together. The same retry ID returned the same commit. A stale position rejected the new record and index slot together. Reopening the store returned both directions and the original position. This used synthetic records through the Swift binding to the Rust engine. To repeat the probe, copy the [Swift fixture](../../components/engine/test/fixtures/mnemos-atomic-graph-probe.swift) into the pinned distribution's Tests/MnemosTests directory in a disposable SDK checkout. Run `swift test --filter GraphEnvelopeProbe` there with the same bundled native framework.

The direct graph selection surface currently accepts relation filters and node, edge, depth and byte bounds. Its request has no direction or visit limit. For the adapter, use scoped index slots over the public transaction surface if the native graph surface cannot enforce the port contract. Store one versioned graph batch, the index changes and the expected position in one commit. Use separate incoming and outgoing keys. Apply current access before traversal and before consuming the visit allowance. This keeps one local store and lets a future implementation replace the physical layout behind the same port.

A second native test exercised the public paged record query. It stored each direction as an adjacency record with an exact source ID. A query for a shareable incoming relation with a limit of one returned the permitted edge and no continuation. A protected incoming edge and an outgoing edge under the same anchor used other source IDs. An atomic removal of the previous edge's two entries published the replacement indexes and position. Replaying the earlier commit did not restore the retired entries. This is a candidate for bounded paging without rewriting a long checkpoint list. Derive each index source ID from a canonical tuple of generation, origin, project, direction, relation, exact anchor and effective visibility and sharing. Use record IDs for durable event replay. Mnemos retry IDs help recover unknown submission but supply no indefinite replay guarantee.

### Separate-process storage probe

Node launched a Swift executable that used the public Mnemos binding and its Rust engine. The helper registered a disposable plain store with the public application-support configuration. It committed an incoming edge and its contiguous position together. A second process received `busy`. After Node killed the first owner, a fresh process opened the store and read both values. Resending the exact batch returned the original commit ID. The fixture retired its registration and removed its own store.

The tested macOS Arm64 native slice had SHA-256 `6af66e976821d57cf2fcb527c601599cb3ed2f9fe21869f47b343c990dd9d8ed`. In a temporary copy of the matching Swift SDK, add a `HarnessGraphProbe` executable target depending on `Mnemos`. Put the [Swift fixture](../../components/engine/test/fixtures/mnemos-process-graph-probe.swift) in that target as `main.swift`. Build the target and pass its binary path to the [Node driver](../../components/engine/test/fixtures/mnemos-process-graph-probe.mjs). It uses one randomly named fixture role under macOS Application Support.

The probes establish native storage and process recovery primitives. The adapter still has to implement authenticated scope, bounded projection and queries, durable event identity, and eligibility readback against the owner. Verify those behaviors through the packaged host before enabling graph reads in the harness.

### Local implementation checkpoint

```mermaid
flowchart LR
    Plan[Approved plan owner] --> Ledger[(Local task ledger)]
    Check[Qualified check owner] --> Ledger
    Ledger -- Ordered assertions --> Pump[Graph projection pump]
    Pump -- Private local pipe --> Owner[Mnemos store owner]
    Owner --> Graph[(Rust Mnemos)]
    Owner -- Committed position --> Pump
    Reader[Authorized lineage lookup] --> Owner
```

The macOS evidence owner uses the public Swift binding to open the local Rust store. Node checks the selected helper binary and exchanges bounded messages over the child’s private pipes. A store lock excludes a second native process. The trusted engine supplies the project binding. A timed out write can be replayed with the same batch identity.

The adapter handles scoped lineage, declared-trigger lesson lookup, and ordered assertion and withdrawal. It stores the contiguous position, event identities and directional indexes in one transaction. A lookup opens only the index partitions the caller may read. The native fixtures cover both directions, visibility at a one-visit limit, conflicting replay, exact lesson triggers and reopen. A node withdrawal takes effect in one transaction even when many edges reach it. A bounded maintenance pass prunes the retired index rows. The fixture confirms that the traversal reports an incomplete scan under a backlog and reaches the live edge once the backlog drains. The write limit is sixteen owner events per batch.

Desktop plan approvals and qualified check receipts append projection records to their own SQLite ledger in the same transaction. A local pump advances its cursor only after exact acknowledgement. An offline graph therefore leaves ordered work for catch-up. An installed Governance fixture completes the check with no graph process running. It then starts the selected native helper, projects both committed batches and finds the exact check from its candidate. The same pump invocation can run again at the saved position.

The trusted desktop host can rebuild one registered project's projection using a stable operation ID. The regular pump also starts a bounded rebuild when the native position falls behind a durable acknowledgement. This identifies lost projection writes, which the owner ledger can replay. Ordinary lag continues to catch up on the active generation.

Each rebuild call replays up to eight ordered batches from the canonical ledger into a separate generation in the same Rust store. Readers continue to see the active generation. The owner can publish the replacement after replay through the observed ledger position, including withdrawals. One native transaction checks both checkpoints and switches the active generation. The new position cannot be behind the active one. A replay resumes the same operation. A superseded rebuild cannot replace a later generation. The regular pump and Groundkeeper follow the active generation. Old and abandoned projection data stay outside the active view. Their physical cleanup needs a separate retention operation.

The signed Ply preview owns the native helper across window changes and reopens it after an application restart. The disposable preview runs its background projection at the registered project boundary. The installed engine also indexes an approved lesson from a real failed and passing check pair. A new task queries the exact trigger and contract keys. The authoritative owner orders permission to deliver against withdrawals. The native request and its receipt confirm delivery, and the graph keeps the operator's advice text out of the lookup result. To repeat the live fixture, compile the [evidence owner](../../components/engine/native/mnemos-evidence-owner.swift) as a Swift executable target with the pinned `Mnemos` package. Run the [native adapter tests](../../components/engine/test/mnemos-learning-graph.test.ts) with the executable, its `sha256:` digest and a fresh disposable installation ID. The installed engine fixture accepts the same three variables.

## Adapter qualification

Run the applicable local or hosted profile of the same observable fixtures against the local Rust Mnemos adapter and any alternative provider. Qualify local operation on a developer machine with networking to company services disabled. A later company deployment also has to pass the hosted profile. Use the backend's supported public SDK or service API. One provider may use ordinary SQL joins and another native graph operations. Both must return the same authorized references and asserted paths on a fixed fixture. Before limits, every implementation returns the same eligible set for the same declared keys. For phase one, use the same stable ID ordering under a limit and report truncation. Any future semantic ranking needs a separate optional capability.

| Fixture | Required observation |
| --- | --- |
| Commit, crash, duplicate, gap and generation rebuild | Contiguous acknowledgement only. Replay adds no duplicate edges. A conflicting replay fails. An old generation cannot resurrect withdrawn advice. |
| Cyclic lineage and changed source | Traversal terminates, respects budgets and reproduces a known directed path. Old and new revisions remain distinct. Independently resolved bytes match the digest or are reported unavailable. |
| Scope and revocation | A reader cannot learn a protected endpoint or edge through search, traversal, truncation, counts or errors. Revoked access between requests or before content resolution suppresses disclosure. |
| Offline, stale projection and withdrawal | Local operations work offline. Provider loss degrades optional advice. A lagging projection cannot override an authoritative withdrawal. An interrupted write can be replayed safely. |
| Provider replacement | Reproject from owned records into a fresh adapter generation. Compare the same fixture's lineage, eligibility, withdrawals, omissions and access outcomes. Switch at a known committed stream position. Keep one active projection route per caller. |

A backend missing atomic acknowledgement may implement it inside its own adapter with a durable equivalent, or report unsupported. No engine code may depend on its physical node IDs, embeddings, database tables, vendor query dialect or deployment location. No claim of Mnemos compatibility is made until that adapter passes these fixtures.
