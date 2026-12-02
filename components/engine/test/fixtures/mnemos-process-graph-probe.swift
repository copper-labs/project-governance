import Foundation
import Mnemos

struct ProbeFailure: Error { let code: String }

func reply(_ value: [String: String]) throws {
    let bytes = try JSONEncoder().encode(value)
    FileHandle.standardOutput.write(bytes + Data([10]))
}

@main
struct Probe {
    static func main() async {
        do { try await run() }
        catch let error as ProbeFailure { try? reply(["state": "refused", "code": error.code]) }
        catch { try? reply(["state": "fault", "code": "native-operation"]) }
    }

    static func run() async throws {
        let args = CommandLine.arguments
        guard (3...4).contains(args.count), args[1].hasPrefix("ply-graph-probe-") else { throw ProbeFailure(code: "invalid-startup") }
        let role = args[1], openMode = args[2]
        let scope = try Evidence.Scope(installation: Original(role), subject: Original("fixture-project"))
        let mnemos = Mnemos(policy: .init { _, requested, labels in requested == scope && labels.isEmpty })
        if openMode == "retire", args.count == 4 {
            let reference = try Mnemos.StoreReference(role: role, registrationId: args[3])
            guard case .success = try await mnemos.retireRegistration(reference) else { throw ProbeFailure(code: "retire") }
            try reply(["state": "retired"])
            return
        }
        let config = try Mnemos.StoreConfiguration(directory: mnemos.directory(named: role))
        let opened: Mnemos.StoreResult<Mnemos.Opened>
        if openMode == "create" {
            opened = try await mnemos.createRegistered(config, role: role,
                owner: .init(namespace: Original("ply-graph-probe"), installation: Original(role)))
        } else {
            opened = try await mnemos.openExisting(config)
        }
        let owned: Mnemos.Opened
        switch opened {
        case let .refused(reason): throw ProbeFailure(code: String(describing: reason))
        case let .success(result): owned = result
        }
        let core = owned.core
        try reply(["state": "ready", "registration": owned.reference?.registrationId ?? ""])
        let head = Original("proven-position")
        let label = Original("harness.edge")
        while let command = readLine() {
            switch command {
            case "project":
                let edge = try Evidence.Draft(scope: scope, id: Original("event-1"), producerId: Original("fixture-owner"),
                    sourceId: Original("incoming:checks:candidate@1"), recordType: label, schemaVersion: Original("1"),
                    occurredAtEpochMillis: 0, payload: .init(bytes: Data("check@1=>candidate@1".utf8), contentType: Original("text/plain")))
                let batch = try Evidence.CommitRequest(retryId: Original("batch-1"), drafts: [edge],
                    checkpoint: .init(scope: scope, slot: head,
                        value: .init(bytes: Data("1".utf8), contentType: Original("text/plain"))))
                guard case let .committed(receipt) = try await core.commit(batch) else { throw ProbeFailure(code: "commit") }
                try reply(["state": "committed", "identity": receipt.commitId.displayText])
            case "lookup":
                guard case let .found(saved) = try await core.checkpoint(scope: scope, slot: head),
                      case let .page(page) = try await core.query(.init(scope: scope, recordTypes: [label],
                        sourceIds: [Original("incoming:checks:candidate@1")], limit: 1)),
                      let record = page.records.first, page.nextCursor == nil
                else { throw ProbeFailure(code: "query") }
                try reply(["state": "read", "position": String(decoding: saved.value.bytes, as: UTF8.self),
                           "edge": String(decoding: record.draft.payload.bytes, as: UTF8.self)])
            case "close":
                try await core.close()
                try reply(["state": "closed"])
                return
            default: throw ProbeFailure(code: "command")
            }
        }
        try await core.close()
    }
}
