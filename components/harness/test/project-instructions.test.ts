import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { applyProjectInstructionChange, parseProjectInstructionSet, projectInstructionSetDigest } from "../src/model/project-instructions.ts";
import { Store } from "../src/store/store.ts";
import { SCHEMA_VERSION } from "../src/store/schema.ts";

test("operator instructions retain source and revisions through edit, replacement, reopen and removal", t => {
    const root = mkdtempSync(join(tmpdir(), "instructions-")), path = join(root, "harness.db");
    let store = new Store(path);
    t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
    const task = store.createTask("Keep the canonical task", []);
    const initial = store.readProjectInstructions();
    assert.equal(initial.repositoryId, store.repositoryId());
    assert.equal(initial.revision, 0);
    assert.equal(initial.remainingBytes, 16 * 1024);
    const a = { id: randomUUID(), text: "Keep parity with the declared targets.", source: { chatId: randomUUID(), messageId: randomUUID() } };
    const b = { id: randomUUID(), text: "Re-run the focused checks.", source: null };
    const first = store.changeProjectInstructions(0, { kind: "replace", instructions: [b, a] });
    assert.equal(first.revision, 1);
    assert.equal(first.digest, projectInstructionSetDigest(first.instructions.toReversed()));
    assert.deepEqual(first.instructions.find(item => item.id === a.id), { ...a, revision: 1, scope: "repository", origin: "operator" });
    const edit = { kind: "save", instruction: { ...a, text: "Check parity for each configured target.\nReport missing checks." } } as const;
    const predicted = applyProjectInstructionChange(first, 1, edit);
    const second = store.changeProjectInstructions(1, edit);
    assert.deepEqual(second, predicted);
    assert.notEqual(second.digest, first.digest);
    const reaffirmed = store.changeProjectInstructions(2, { kind: "replace", instructions: [edit.instruction] });
    assert.deepEqual(reaffirmed.instructions.map(item => [item.id, item.revision]), [[a.id, 2]]);
    store.close();
    store = new Store(path);
    assert.deepEqual(store.readProjectInstructions(), reaffirmed);
    assert.equal(store.readTask(task.taskId)?.version, task.version);
    const empty = store.changeProjectInstructions(3, { kind: "remove", id: a.id });
    assert.deepEqual(empty, { ...initial, revision: 4 });
    assert.throws(() => store.changeProjectInstructions(0, { kind: "save", instruction: a }), /instruction-conflict/);
    assert.throws(() => store.changeProjectInstructions(4, { kind: "remove", id: b.id }), /instruction-missing/);
    assert.deepEqual(store.readProjectInstructions(), empty);
    const db = new DatabaseSync(path, { readOnly: true });
    try {
        assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value, String(SCHEMA_VERSION));
        assert.equal(db.prepare("SELECT count(*) AS remaining FROM project_instruction").get()?.remaining, 0);
    } finally { db.close(); }
});

test("failed aggregate, count and UTF-8 limits preserve the entire current set", () => {
    const store = new Store(":memory:");
    try {
        const entry = (text: string) => ({ id: randomUUID(), text, source: null });
        const max = Array.from({ length: 16 }, () => entry("🧵".repeat(256)));
        const filled = store.changeProjectInstructions(0, { kind: "replace", instructions: max });
        assert.equal(filled.remainingBytes, 0);
        assert.throws(() => store.changeProjectInstructions(1, { kind: "save", instruction: entry("x") }), /instruction-capacity/);
        assert.throws(() => store.changeProjectInstructions(1, { kind: "save", instruction: entry("🧵".repeat(257)) }), /instruction-size/);
        assert.throws(() => store.changeProjectInstructions(1, { kind: "save", instruction: entry("x\uD800") }), /instruction-invalid/);
        assert.throws(() => store.changeProjectInstructions(1, { kind: "replace", instructions: [max[0]!, max[0]!] }), /instruction-invalid/);
        assert.deepEqual(store.readProjectInstructions(), filled);
        const small = Array.from({ length: 32 }, () => entry("x"));
        const count = store.changeProjectInstructions(1, { kind: "replace", instructions: small });
        assert.equal(count.remainingItems, 0);
        assert.throws(() => store.changeProjectInstructions(2, { kind: "save", instruction: entry("x") }), /instruction-capacity/);
        assert.deepEqual(store.readProjectInstructions(), count);
    } finally { store.close(); }
});

test("a consumer validates text, identity, revisions and allowance against the canonical transport digest", () => {
    const store = new Store(":memory:");
    try {
        const saved = store.changeProjectInstructions(0, { kind: "save", instruction: { id: randomUUID(), text: "Use the configured target", source: null } });
        assert.deepEqual(parseProjectInstructionSet(JSON.parse(JSON.stringify(saved))), saved);
        const [item] = saved.instructions;
        for (const fault of [{ digest: "sha256:changed" }, { remainingItems: 0 }, { repositoryId: "foreign" }, { revision: 0 },
            { instructions: [{ ...item, scope: "other-repository" }] }, { instructions: [item, item] }, { instructions: [{ ...item, text: "Changed" }] }]) {
            assert.throws(() => parseProjectInstructionSet({ ...saved, ...fault }), /instruction-invalid/u);
        }
    } finally { store.close(); }
});

test("bounded repeated corrections reuse SQLite pages and retain no instruction history", t => {
    const root = mkdtempSync(join(tmpdir(), "instruction-growth-")), path = join(root, "harness.db");
    const store = new Store(path);
    t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
    const id = randomUUID();
    for (let revision = 0; revision < 2500; revision++) {
        store.changeProjectInstructions(revision, {
            kind: "save", instruction: { id, text: `${revision}: ${"x".repeat(1000)}`, source: null },
        });
    }
    assert.equal(store.readProjectInstructions().instructions.length, 1);
    assert.equal(store.changeProjectInstructions(2500, { kind: "remove", id }).instructions.length, 0);
    const bytes = [path, `${path}-wal`, `${path}-shm`].reduce((sum, file) => sum + (statSync(file, { throwIfNoEntry: false })?.size ?? 0), 0);
    assert.ok(bytes <= 5 * 1024 * 1024, `SQLite and journals occupied ${bytes} bytes`);
});
