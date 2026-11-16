import type { DatabaseSync } from "node:sqlite";
import { applyProjectInstructionChange, isInstructionId, parseProjectInstructionEntry, projectInstructionSet,
    type ProjectInstructionChange, type ProjectInstructionSet } from "../model/project-instructions.ts";

const feature = "project_instructions_schema";
const setRevision = "project_instructions_revision";
const schemaVersion = "1";

function unavailable(): never { throw new Error("project instruction store unavailable"); }

function featureState(db: DatabaseSync) {
    return db.prepare(`SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name = 'project_instruction' AND type = 'table') AS installed,
        (SELECT value FROM meta WHERE key = ?) AS feature, (SELECT value FROM meta WHERE key = ?) AS revision,
        (SELECT value FROM meta WHERE key = 'repository_id') AS repositoryId`).get(feature, setRevision)!;
}

export function readProjectInstructions(db: DatabaseSync): ProjectInstructionSet {
    const state = featureState(db);
    if (!isInstructionId(state.repositoryId)) unavailable();
    if (state.installed === 0 && state.feature === null && state.revision === null)
        return projectInstructionSet(state.repositoryId, 0, []);
    if (state.installed !== 1 || state.feature !== schemaVersion) unavailable();

    // Read the revision and the rows in the same SQLite snapshot, including for an empty set.
    const rows = db.prepare(`SELECT meta.value AS setRevision, item.id, item.revision, item.scope, item.origin,
        CASE WHEN length(CAST(item.text AS BLOB)) <= 1024 THEN item.text END AS text,
        item.chat_id AS chatId, item.message_id AS messageId
        FROM meta LEFT JOIN project_instruction AS item ON 1 = 1 WHERE meta.key = ? ORDER BY item.id LIMIT 33`).all(setRevision);
    const value = rows[0]?.setRevision, revision = Number(value);
    if (!Number.isSafeInteger(revision) || revision < 1 || String(revision) !== value) unavailable();
    const items = [];
    for (const row of rows) {
        if (row.id === null) continue;
        if (typeof row.revision !== "number" || !Number.isSafeInteger(row.revision) || row.revision < 1 || row.revision > revision ||
            row.scope !== "repository" || row.origin !== "operator") unavailable();
        let entry;
        try {
            entry = parseProjectInstructionEntry({ id: row.id, text: row.text,
                source: row.chatId === null && row.messageId === null ? null : { chatId: row.chatId, messageId: row.messageId } });
        } catch { unavailable(); }
        items.push({ ...entry, revision: row.revision, scope: row.scope, origin: row.origin } as const);
    }
    const result = projectInstructionSet(state.repositoryId, revision, items);
    if (result.remainingItems < 0 || result.remainingBytes < 0) unavailable();
    return result;
}

/** Called with the existing store's write transaction held. */
export function writeProjectInstructions(db: DatabaseSync, expectedRevision: number, change: ProjectInstructionChange): ProjectInstructionSet {
    const before = readProjectInstructions(db), next = applyProjectInstructionChange(before, expectedRevision, change);
    if (before.revision === 0) {
        db.exec(`CREATE TABLE project_instruction (
            id TEXT PRIMARY KEY,
            revision INTEGER NOT NULL CHECK (revision > 0),
            text TEXT NOT NULL CHECK (length(CAST(text AS BLOB)) BETWEEN 1 AND 1024),
            chat_id TEXT,
            message_id TEXT,
            scope TEXT NOT NULL CHECK (scope = 'repository'),
            origin TEXT NOT NULL CHECK (origin = 'operator'),
            CHECK ((chat_id IS NULL) = (message_id IS NULL))
        ) STRICT`);
        db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run(feature, schemaVersion);
    }
    const nextIds = new Set(next.instructions.map(item => item.id));
    const drop = db.prepare("DELETE FROM project_instruction WHERE id = ?");
    for (const item of before.instructions) if (!nextIds.has(item.id)) drop.run(item.id);
    const previous = new Map(before.instructions.map(item => [item.id, item.revision]));
    const write = db.prepare(`INSERT INTO project_instruction (id, revision, text, chat_id, message_id, scope, origin)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, text = excluded.text,
        chat_id = excluded.chat_id, message_id = excluded.message_id`);
    for (const item of next.instructions) {
        if (previous.get(item.id) !== item.revision)
            write.run(item.id, item.revision, item.text, item.source?.chatId ?? null, item.source?.messageId ?? null, item.scope, item.origin);
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(setRevision, String(next.revision));
    const stored = readProjectInstructions(db);
    if (stored.repositoryId !== next.repositoryId || stored.revision !== next.revision || stored.digest !== next.digest) unavailable();
    return stored;
}
