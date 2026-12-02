import Foundation
import XCTest
@testable import Mnemos

@MainActor
final class GraphEnvelopeProbe: XCTestCase {
    struct Refused: Error { let operation: String }
    private let scope = try! Evidence.Scope(installation: Original("local-harness"), subject: Original("fixture-project"))

    private func record(_ id: String, _ json: String, type: String = "harness.graph.event",
                        source: String = "owner-events") throws -> Evidence.Draft {
        try .init(scope: scope, id: Original(id), producerId: Original("task-owner"), sourceId: Original(source),
                  recordType: Original(type), schemaVersion: Original("2"), occurredAtEpochMillis: 1000,
                  payload: .init(bytes: Data(json.utf8), contentType: Original("application/json")))
    }

    private func slot(_ name: String, _ json: String, expected: Original? = nil) throws -> Evidence.CheckpointUpdate {
        try .init(scope: scope, slot: Original(name), expectedToken: expected,
                  value: .init(bytes: Data(json.utf8), contentType: Original("application/json")))
    }

    func testPublicAtomicGraphEnvelopeReplayAndReopen() async throws {
        let fixture = try AppleDomainFixture(encrypted: false, policy: .init { _, _, _ in true })
        defer { try? fixture.cleanup() }
        let opened = try await fixture.open(), core = opened.core
        let watermark = Original("graph:watermark"), outgoing = Original("graph:out:T1@2"), incoming = Original("graph:in:P1@3")
        let initial = try Evidence.CommitRequest(retryId: Original("batch-1"), drafts: [
            record("task@2", #"{"kind":"Task","id":"T1","revision":"2"}"#),
            record("plan@3", #"{"kind":"Plan","id":"P1","revision":"3"}"#),
            record("edge@1", #"{"relation":"executes","from":"T1@2","to":"P1@3"}"#)
        ], checkpoint: slot("graph:watermark", #"{"position":3}"#), additionalCheckpoints: [
            slot("graph:out:T1@2", #"["edge@1"]"#), slot("graph:in:P1@3", #"["edge@1"]"#)
        ])
        guard case let .committed(first) = try await core.commit(initial),
              case let .committed(replay) = try await core.commit(initial) else { throw Refused(operation: "commit or replay") }
        XCTAssertEqual(first.commitId, replay.commitId)
        let conflicting = try Evidence.CommitRequest(retryId: Original("stale-edges"),
            drafts: [record("stale-edge", #"{"relation":"executes","from":"T1@1","to":"P1@3"}"#)],
            checkpoint: slot("graph:watermark", #"{"position":4}"#),
            additionalCheckpoints: [slot("graph:uncommitted", #"["stale-edge"]"#)])
        guard case .checkpointConflict = try await core.commit(conflicting),
              case .notFound = try await core.get(scope: scope, id: Original("stale-edge")),
              case .notFound = try await core.checkpoint(scope: scope, slot: Original("graph:uncommitted")) else {
            throw Refused(operation: "stale compare-and-set or atomic rollback")
        }
        try await core.close()
        guard let reference = opened.reference,
              case let .success(reopened) = try await fixture.mnemos.reopen(reference, options: fixture.options) else {
            throw Refused(operation: "reopen")
        }
        guard case let .found(savedPosition) = try await reopened.core.checkpoint(scope: scope, slot: watermark),
              case let .found(from) = try await reopened.core.checkpoint(scope: scope, slot: outgoing),
              case let .found(to) = try await reopened.core.checkpoint(scope: scope, slot: incoming),
              case let .found(edge) = try await reopened.core.get(scope: scope, id: Original("edge@1")) else {
            throw Refused(operation: "recovered graph envelope")
        }
        XCTAssertEqual(savedPosition.value.bytes, Data(#"{"position":3}"#.utf8))
        XCTAssertEqual(from.value.bytes, Data(#"["edge@1"]"#.utf8))
        XCTAssertEqual(to.value.bytes, from.value.bytes)
        XCTAssertEqual(edge.draft.payload.bytes, Data(#"{"relation":"executes","from":"T1@2","to":"P1@3"}"#.utf8))
        try await reopened.core.close()
    }

    func testBoundedDirectionalReadsAndWithdrawal() async throws {
        let fixture = try AppleDomainFixture(encrypted: false, policy: .init { _, _, _ in true })
        defer { try? fixture.cleanup() }
        let opened = try await fixture.open(), core = opened.core
        let label = "harness.graph.adjacency"
        func adjacency(_ id: String, _ source: String) throws -> Evidence.Draft {
            try record(id, "{\"edge\":\"" + id + "\"}", type: label, source: source)
        }
        let head = Original("projection:head")
        let incoming = "g1:in:C@1:checks:shareable"
        let outgoing = "g1:out:R@1:checks:shareable"
        let restricted = "g1:in:C@1:checks:local-only"
        let firstBatch = try Evidence.CommitRequest(retryId: Original("indexed-1"), drafts: [
            adjacency("in-edge-v1", incoming), adjacency("out-edge-v1", outgoing),
            adjacency("private-edge", restricted), adjacency("other-direction", "g1:out:C@1:checks:shareable")
        ], checkpoint: slot("projection:head", #"{"position":4}"#))
        guard case let .committed(first) = try await core.commit(firstBatch),
              case let .found(marker) = try await core.checkpoint(scope: scope, slot: head) else {
            throw Refused(operation: "initial indexes")
        }
        func ids(_ anchor: String) async throws -> [Original] {
            guard case let .page(page) = try await core.query(.init(scope: scope, recordTypes: [Original(label)],
                  sourceIds: [Original(anchor)], limit: 1)) else { throw Refused(operation: "bounded lookup") }
            XCTAssertNil(page.nextCursor)
            return page.records.map(\.draft.id)
        }
        let firstVisible = try await ids(incoming)
        XCTAssertEqual(firstVisible, [Original("in-edge-v1")])
        let firstOutgoing = try await ids(outgoing)
        XCTAssertEqual(firstOutgoing, [Original("out-edge-v1")])

        let nextIncoming = "g1:in:C@2:checks:shareable"
        let second = try Evidence.CommitRequest(retryId: Original("indexed-2"), drafts: [
            adjacency("in-edge-v2", nextIncoming), adjacency("out-edge-v2", outgoing)
        ], checkpoint: slot("projection:head", #"{"position":7}"#, expected: marker.token), removals: [
            .init(scope: scope, id: Original("in-edge-v1"), generation: first.generation),
            .init(scope: scope, id: Original("out-edge-v1"), generation: first.generation)
        ])
        guard case .committed = try await core.commit(second),
              case let .committed(replay) = try await core.commit(firstBatch) else {
            throw Refused(operation: "withdrawal and replay")
        }
        XCTAssertEqual(replay.commitId, first.commitId)
        let withdrawn = try await ids(incoming)
        XCTAssertEqual(withdrawn, [])
        let replacement = try await ids(outgoing)
        XCTAssertEqual(replacement, [Original("out-edge-v2")])
        let incomingReplacement = try await ids(nextIncoming)
        XCTAssertEqual(incomingReplacement, [Original("in-edge-v2")])
        try await core.close()
    }

}
