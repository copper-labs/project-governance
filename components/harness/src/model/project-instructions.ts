import { createHash } from "node:crypto";

const maxItemBytes = 1024;
const maxItems = 32;
const maxTextBytes = 16 * 1024;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;

export const projectInstructionOperations = ["instructions.read", "instructions.save", "instructions.replace", "instructions.remove"] as const;
type InstructionOperation = typeof projectInstructionOperations[number];

export function isDesktopInstructionOperation(operation: unknown): operation is InstructionOperation {
    return projectInstructionOperations.some(candidate => candidate === operation);
}

export interface ProjectInstructionEntry {
    id: string;
    text: string;
    source: { chatId: string; messageId: string } | null;
}

export interface ProjectInstruction extends ProjectInstructionEntry {
    revision: number;
    scope: "repository";
    origin: "operator";
}

export interface ProjectInstructionSet {
    repositoryId: string;
    revision: number;
    digest: string;
    instructions: ProjectInstruction[];
    remainingItems: number;
    remainingBytes: number;
}

export interface ProjectInstructionReference {
    repositoryId: string;
    revision: number;
    digest: string;
    items: { id: string; revision: number }[];
}

export type ProjectInstructionChange =
    | { kind: "save"; instruction: ProjectInstructionEntry }
    | { kind: "replace"; instructions: ProjectInstructionEntry[] }
    | { kind: "remove"; id: string };

export class ProjectInstructionRefusal extends Error {
    readonly code: "invalid" | "scope" | "size" | "capacity" | "conflict" | "missing";
    readonly allowance: Pick<ProjectInstructionSet, "revision" | "remainingItems" | "remainingBytes"> | undefined;

    constructor(code: ProjectInstructionRefusal["code"], allowance?: ProjectInstructionRefusal["allowance"]) {
        super(`desktop-instruction-${code}`);
        this.code = code;
        this.allowance = allowance;
    }
}

export function isInstructionId(id: unknown): id is string {
    return typeof id === "string" && uuid.test(id);
}

function fields(value: unknown, keys: string[]): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key)))
        throw new ProjectInstructionRefusal("invalid");
    return value as Record<string, unknown>;
}

function instructionId(value: unknown): string {
    if (!isInstructionId(value)) throw new ProjectInstructionRefusal("invalid");
    return value;
}

export function parseProjectInstructionEntry(raw: unknown): ProjectInstructionEntry {
    const value = fields(raw, ["id", "text", "source"]);
    const id = instructionId(value.id), text = value.text;
    // A lone UTF-16 surrogate would be replaced by SQLite's UTF-8 encoding.
    if (typeof text !== "string" || !text.trim() || /[\0\uD800-\uDFFF]/u.test(text))
        throw new ProjectInstructionRefusal("invalid");
    if (Buffer.byteLength(text) > maxItemBytes) throw new ProjectInstructionRefusal("size");
    if (value.source == null) return { id, text, source: null };
    const source = fields(value.source, ["chatId", "messageId"]);
    return { id, text, source: { chatId: instructionId(source.chatId), messageId: instructionId(source.messageId) } };
}

export function parseProjectInstructionChange(operation: InstructionOperation, raw: unknown): ProjectInstructionChange | null {
    switch (operation) {
        case "instructions.read": fields(raw, []); return null;
        case "instructions.save": return { kind: "save", instruction: parseProjectInstructionEntry(fields(raw, ["instruction"]).instruction) };
        case "instructions.replace": {
            const value = fields(raw, ["instructions"]).instructions;
            if (!Array.isArray(value)) throw new ProjectInstructionRefusal("invalid");
            if (value.length > maxItems) throw new ProjectInstructionRefusal("capacity");
            return { kind: "replace", instructions: value.map(parseProjectInstructionEntry) };
        }
        case "instructions.remove": return { kind: "remove", id: instructionId(fields(raw, ["id"]).id) };
    }
}

/** Deterministic format shared with trusted consumers for persisted authorization anchors. */
export function projectInstructionSetDigest(instructions: readonly ProjectInstruction[]): string {
    const tuples = [...instructions].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(item => [
        item.id, item.revision, item.text, item.source?.chatId ?? null, item.source?.messageId ?? null, item.scope, item.origin,
    ]);
    return `sha256:${createHash("sha256").update(JSON.stringify(tuples)).digest("hex")}`;
}

export function projectInstructionSet(repositoryId: string, revision: number, instructions: ProjectInstruction[]): ProjectInstructionSet {
    const remainingItems = maxItems - instructions.length;
    const remainingBytes = maxTextBytes - instructions.reduce((total, item) => total + Buffer.byteLength(item.text), 0);
    return { repositoryId, revision, digest: projectInstructionSetDigest(instructions), instructions, remainingItems, remainingBytes };
}

/** Validate a transport result before using it as the source of operator instructions. */
export function parseProjectInstructionSet(raw: unknown): ProjectInstructionSet {
    const value = fields(raw, ["repositoryId", "revision", "digest", "instructions", "remainingItems", "remainingBytes"]);
    const repositoryId = instructionId(value.repositoryId), revision = value.revision;
    if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 ||
        !Array.isArray(value.instructions) || value.instructions.length > maxItems)
        throw new ProjectInstructionRefusal("invalid");
    const ids = new Set<string>();
    const instructions = value.instructions.map(rawItem => {
        const item = fields(rawItem, ["id", "text", "source", "revision", "scope", "origin"]);
        const entry = parseProjectInstructionEntry({ id: item.id, text: item.text, source: item.source });
        if (ids.has(entry.id) || typeof item.revision !== "number" || !Number.isSafeInteger(item.revision) ||
            item.revision < 1 || item.revision > revision || item.scope !== "repository" || item.origin !== "operator")
            throw new ProjectInstructionRefusal("invalid");
        ids.add(entry.id);
        return { ...entry, revision: item.revision, scope: item.scope, origin: item.origin } as const;
    });
    const result = projectInstructionSet(repositoryId, revision, instructions);
    if (result.remainingBytes < 0 || value.remainingBytes !== result.remainingBytes || value.remainingItems !== result.remainingItems || value.digest !== result.digest)
        throw new ProjectInstructionRefusal("invalid");
    return result;
}

function sameEntry(before: ProjectInstructionEntry, next: ProjectInstructionEntry): boolean {
    return before.text === next.text && before.source?.chatId === next.source?.chatId && before.source?.messageId === next.source?.messageId;
}

/** Calculate the exact committed set before touching storage. Every accepted mutation consumes its revision. */
export function applyProjectInstructionChange(current: ProjectInstructionSet, expectedRevision: number, change: ProjectInstructionChange): ProjectInstructionSet {
    const { repositoryId, revision, remainingItems, remainingBytes } = current;
    const allowance = { revision, remainingItems, remainingBytes };
    if (revision !== expectedRevision) throw new ProjectInstructionRefusal("conflict", allowance);
    const before = new Map(current.instructions.map(item => [item.id, item]));
    if (change.kind === "remove" && !before.has(change.id)) throw new ProjectInstructionRefusal("missing", allowance);
    const items = change.kind === "replace" ? change.instructions : current.instructions.filter(item =>
        item.id !== (change.kind === "save" ? change.instruction.id : change.id));
    const desired = change.kind === "save" ? [...items, change.instruction] : [...items];
    if (desired.length > maxItems) throw new ProjectInstructionRefusal("capacity", allowance);
    if (new Set(desired.map(item => item.id)).size !== desired.length) throw new ProjectInstructionRefusal("invalid", allowance);
    desired.sort((a, b) => a.id < b.id ? -1 : 1);
    const next = projectInstructionSet(repositoryId, revision + 1, desired.map(item => {
        const entry = parseProjectInstructionEntry({ id: item.id, text: item.text, source: item.source });
        const existing = before.get(entry.id);
        return { ...entry, revision: existing ? existing.revision + Number(!sameEntry(existing, entry)) : 1,
            scope: "repository", origin: "operator" };
    }));
    if (next.remainingBytes < 0) throw new ProjectInstructionRefusal("capacity", allowance);
    if (!Number.isSafeInteger(next.revision)) throw new Error("project instruction revision exhausted");
    return next;
}
