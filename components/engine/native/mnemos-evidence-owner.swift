import Foundation
import Mnemos

private let maximumFrame = 2 * 1024 * 1024
private let maximumPayload = 32 * 1024

private struct Refusal: Error {
    let code: String
}

private struct FrameReader {
    private var buffered = Data()

    mutating func read() throws -> Data? {
        while true {
            if let newline = buffered.firstIndex(of: 10) {
                guard newline - buffered.startIndex <= maximumFrame else { throw Refusal(code: "frame-bound") }
                let frame = buffered.prefix(upTo: newline)
                buffered.removeSubrange(...newline)
                return Data(frame)
            }
            guard buffered.count <= maximumFrame else { throw Refusal(code: "frame-bound") }
            let chunk = FileHandle.standardInput.availableData
            if chunk.isEmpty {
                guard buffered.isEmpty else { throw Refusal(code: "partial-frame") }
                return nil
            }
            buffered.append(chunk)
        }
    }
}

private struct Draft: Codable {
    let id, type, index: String
    let value: Data
}
private struct Record: Encodable {
    let draft: Draft
    let revision: Int64
}
private struct Removal: Decodable {
    let id: String
    let revision: Int64
}
private struct Checkpoint: Codable {
    let slot: String
    let token: String?
    let value: Data
}
private struct Request: Decodable {
    let version: Int
    let id, project, operation: String
    let record, slot, retry, type, index, cursor: String?
    let indexes: [String]?
    let limit: Int?
    let drafts: [Draft]?
    let removals: [Removal]?
    let checkpoints: [Checkpoint]?
}
private struct Reply: Encodable {
    let version = 1
    let id: String?
    let state: String
    var code: String? = nil
    var checkpoint: Checkpoint? = nil
    var records: [Record]? = nil
    var cursor: String? = nil
    var commit: String? = nil
}

private func emit(_ reply: Reply) throws {
    let frame = try JSONEncoder().encode(reply)
    guard frame.count <= maximumFrame else { throw Refusal(code: "reply-bound") }
    FileHandle.standardOutput.write(frame + Data([10]))
}

private func key(_ value: String?) throws -> Original {
    guard let value, (1...256).contains(value.utf8.count),
          value.utf8.allSatisfy({ (48...57).contains($0) || (65...90).contains($0) ||
              (97...122).contains($0) || [45, 46, 58, 95].contains($0) })
    else { throw Refusal(code: "key-invalid") }
    return Original(value)
}

private func payload(_ bytes: Data) throws -> Evidence.Payload {
    guard bytes.count <= maximumPayload else { throw Refusal(code: "payload-bound") }
    return try .init(bytes: bytes, contentType: Original("application/json"))
}
private func record(_ value: Evidence.Record) -> Record {
    .init(draft: .init(id: value.draft.id.displayText, type: value.draft.recordType.displayText,
        index: value.draft.sourceId.displayText, value: value.draft.payload.bytes), revision: value.generation)
}

@main
private struct MnemosEvidenceOwner {
    static func main() async {
        do { try await run() }
        catch let error as Refusal { try? emit(.init(id: nil, state: "refused", code: error.code)) }
        catch { try? emit(.init(id: nil, state: "fault", code: "store-unavailable")) }
    }

    static func run() async throws {
        let args = CommandLine.arguments
        guard args.count == 2, let identity = UUID(uuidString: args[1]), identity.uuidString.lowercased() == args[1]
        else { throw Refusal(code: "identity-invalid") }
        let installation = Original(args[1]), role = "organta-ply-graph-" + args[1]
        let native = Mnemos(policy: .init { operation, scope, labels in
            guard scope.installation == installation && labels.isEmpty else { return false }
            switch operation {
            case .admit, .read, .remove: return true
            default: return false
            }
        })
        let configuration = try Mnemos.StoreConfiguration(directory: native.directory(named: role))
        var opened = try await native.openExisting(configuration)
        if case .refused(.resourceMissing) = opened {
            opened = try await native.createRegistered(configuration, role: role,
                owner: .init(namespace: Original("organta-ply-graph"), installation: installation))
        }
        let core: Core
        switch opened {
        case let .success(result): core = result.core
        case let .refused(reason): throw Refusal(code: String(describing: reason))
        }
        try emit(.init(id: nil, state: "ready"))
        var frames = FrameReader()
        do {
            while let frame = try frames.read() {
                let request = try JSONDecoder().decode(Request.self, from: frame)
                do { try emit(try await perform(request, core: core, installation: installation)) }
                catch let error as Refusal { try emit(.init(id: request.id, state: "refused", code: error.code)) }
                catch { try emit(.init(id: request.id, state: "unknown", code: "native-operation")) }
            }
        } catch {
            _ = try? await core.close()
            throw error
        }
        try await core.close()
    }

    static func perform(_ command: Request, core: Core, installation: Original) async throws -> Reply {
        guard command.version == 1 else { throw Refusal(code: "protocol-unsupported") }
        _ = try key(command.id)
        let scope = try Evidence.Scope(installation: installation, subject: key(command.project))
        let id = command.id
        switch command.operation {
        case "checkpoint":
            let slot = try key(command.slot)
            switch try await core.checkpoint(scope: scope, slot: slot) {
            case let .found(value):
                return .init(id: id, state: "ok", checkpoint: .init(slot: slot.displayText, token: value.token.displayText, value: value.value.bytes))
            case .notFound: return .init(id: id, state: "absent")
            case .accessDenied: throw Refusal(code: "access")
            }
        case "record":
            switch try await core.get(scope: scope, id: key(command.record)) {
            case let .found(value): return .init(id: id, state: "ok", records: [record(value)])
            case .notFound: return .init(id: id, state: "absent")
            case .accessDenied: throw Refusal(code: "access")
            }
        case "query":
            guard let limit = command.limit, (1...32).contains(limit) else { throw Refusal(code: "query-bound") }
            let indexes = try command.indexes.map { values in try Set(values.map { try key($0) }) } ?? [key(command.index)]
            guard (1...32).contains(indexes.count) else { throw Refusal(code: "query-bound") }
            let selection = try Evidence.Query(scope: scope, recordTypes: [key(command.type)], sourceIds: indexes,
                limit: limit, cursor: command.cursor.map { Original($0) })
            switch try await core.query(selection) {
            case let .page(page):
                return .init(id: id, state: "ok", records: page.records.map(record), cursor: page.nextCursor?.displayText)
            case .accessDenied: throw Refusal(code: "access")
            case .invalidCursor, .staleCursor: throw Refusal(code: "cursor")
            case .boundsExceeded: throw Refusal(code: "query-bound")
            }
        case "commit":
            let staged = command.drafts ?? [], removed = command.removals ?? [], checkpoints = command.checkpoints ?? []
            guard staged.count + removed.count + checkpoints.count <= 256, !checkpoints.isEmpty
            else { throw Refusal(code: "commit-bound") }
            let drafts = try staged.map { entry in
                try Evidence.Draft(scope: scope, id: key(entry.id), producerId: Original("project-governance"), sourceId: key(entry.index),
                    recordType: key(entry.type), schemaVersion: Original("2"), occurredAtEpochMillis: 0, payload: payload(entry.value))
            }
            let removals = try removed.map { entry in
                try Evidence.Removal(scope: scope, id: key(entry.id), generation: entry.revision)
            }
            let updates = try checkpoints.map { entry in
                try Evidence.CheckpointUpdate(scope: scope, slot: key(entry.slot), expectedToken: entry.token.map { Original($0) },
                    value: payload(entry.value))
            }
            let request = try Evidence.CommitRequest(retryId: key(command.retry), drafts: drafts, checkpoint: updates.first,
                additionalCheckpoints: Array(updates.dropFirst()), removals: removals)
            switch try await core.commit(request) {
            case let .committed(receipt): return .init(id: id, state: "ok", commit: receipt.commitId.displayText)
            case .retryConflict, .evidenceConflict, .checkpointConflict: throw Refusal(code: "conflict")
            case .accessDenied: throw Refusal(code: "access")
            }
        default: throw Refusal(code: "operation-unsupported")
        }
    }
}
