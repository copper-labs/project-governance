import JavaScriptCore
import SwiftUI

@main
struct RestoreApp: App {
    var body: some Scene {
        WindowGroup {
            RestoreQueue()
        }
    }
}

private struct RestoreQueue: View {
    @AppStorage("gov-pending") private var pending = ""
    @AppStorage("gov-applied") private var applied = ""
    @State private var restoreFailed = false

    var body: some View {
        VStack {
            Text(pending.isEmpty ? "No queued edits" : "Queued: \(pending)")
            Text(applied.isEmpty ? "No applied edits" : "Applied: \(applied)")
            if restoreFailed { Text("Queue replay failed") }
            Button("Queue first edit") { queue("first") }
            Button("Queue second edit") { queue("second") }
            Button("Reconnect", action: restore)
        }.padding()
    }

    private func restore() {
        // This fixture executes the staged module bundled by the governed build.
        guard let url = Bundle.main.url(forResource: "replay", withExtension: "mjs"),
              let source = try? String(contentsOf: url, encoding: .utf8),
              source.hasPrefix("export function replay("),
              let context = JSContext() else {
            restoreFailed = true
            return
        }
        let module = String(source.dropFirst("export ".count))
        guard let replay = context.evaluateScript("(function () {\n\(module)\nreturn replay;\n})()"),
              context.exception == nil else {
            restoreFailed = true
            return
        }
        let drive = context.evaluateScript("""
            (function (replay, original, pending) {
                const persisted = Array.from(original);
                const seen = new Set(persisted);
                replay({ ids: seen, write(id) { persisted.push(id); seen.add(id); } }, Array.from(pending));
                return persisted.join(",");
            })
            """)
        let output = drive?.call(withArguments: [
            replay, applied.split(separator: ",").map(String.init), pending.split(separator: ",").map(String.init)
        ])
        guard context.exception == nil, let output, output.isString, let restored = output.toString() else {
            restoreFailed = true
            return
        }
        applied = restored
        pending = ""
        restoreFailed = false
    }

    private func queue(_ edit: String) {
        let previous = pending.split(separator: ",").map(String.init)
        guard !previous.contains(edit) else { return }
        pending = (previous + [edit]).joined(separator: ",")
    }
}
