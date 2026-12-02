import { createHash } from "node:crypto";
import { parseDocument } from "yaml";
import { object, text } from "./core.ts";
import { safeSubjectPath, type ValidationSubject } from "./change-subject.ts";
import { commandApplies } from "./planning.ts";
import type { Packs } from "./pack-configuration.ts";
import type { Finding } from "./checker-results.ts";
import { validateSpecificationReferences } from "./specification-contract.ts";
import { normalizedDeliveryNotes } from "./delivery-notes.ts";
import { releaseArtifactName } from "./release-artifact-file.ts";

export interface PlanItem {
  id: string; kind: "implementation" | "verification" | "closeout"; requires: string[];
  criteria?: Array<{ path: string; id: string }>;
  worker?: { candidate: string; interfaces: Array<{ path: string; digest: string }> };
  check?: { stage: string; packs: string[]; task_id?: string; task_revision?: string; retain_original?: true; lesson_witness?: true;
    repair_guidance?: string; assertion_inputs?: Array<{ path: string; digest: string }>;
    regression?: { path: string; pack: string; rule: string } };
}
export interface ReleaseTarget {
  id: string;
  kind: "ios-simulator-xctest";
  item: string;
  workflow: string;
  stage: string;
  test: string;
  os_version: string;
  os_build: string;
}
export interface ReleaseArtifactRequirement {
  id: string; kind: "build-file"; item: string; workflow: string; stage: string; name: string;
}
export interface PlanDeclaration {
  version: 1; specifications: Array<{ path: string; digest: string; criteria: string[] }>;
  batches: Array<{ id: string; depends_on: string[]; items: PlanItem[]; release_targets?: ReleaseTarget[];
    release_artifacts?: ReleaseArtifactRequirement[]; release_destinations?: string[]; release_reuse_docs?: string[]; independent_review?: true }>;
}
export interface PlanSlot { item: PlanItem; completed: boolean; evidence: unknown[]; stateOffset: number; evidenceStart: number; evidenceEnd: number }
export interface ParsedImplementationPlan { path: string; content: string; digest: string; declaration: PlanDeclaration; slots: Map<string, PlanSlot> }
export const planBytesDigest = (bytes: string | Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
export const decodePlanBytes = (bytes: Buffer) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
export const isNamedRehearsalDestination = (value: unknown): value is string =>
  typeof value === "string" && value !== "desktop-rehearsal" && /^[a-z][a-z0-9-]{0,63}$/u.test(value);
const identifier = (value: unknown) => {
  const result = text(value, "plan identifier", 100);
  if (!/^[A-Za-z][A-Za-z0-9._-]*$/u.test(result)) throw new Error("Invalid plan identifier");
  return result;
};
function keys(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new Error("Unknown plan declaration field");
}
function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value) || value.length > 4096) throw new Error(`Invalid ${label}`);
  return value;
}
function unique(values: string[]) {
  if (new Set(values).size !== values.length) throw new Error("Duplicate plan reference");
  return values;
}

interface MarkdownFence { start: number; end: number; info: string; body: string; closed: boolean }
/** Keep source offsets while excluding fenced examples from declaration and progress ownership. */
function markdownFences(content: string): MarkdownFence[] {
  const fences: MarkdownFence[] = [];
  let open: { start: number; body: number; marker: string; length: number; info: string } | null = null;
  for (const line of content.matchAll(/([^\r\n]*)(?:\r\n|\n|\r|$)/gu)) {
    const source = line[1]!, start = line.index!, end = start + line[0].length;
    if (open) {
      const closing = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/u.exec(source);
      if (closing && closing[1]![0] === open.marker && closing[1]!.length >= open.length) {
        fences.push({ start: open.start, end, info: open.info, body: content.slice(open.body, start), closed: true });
        open = null;
      }
    } else {
      const opening = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/u.exec(start === 0 ? source.replace(/^\ufeff/u, "") : source);
      if (opening) open = { start, body: end, marker: opening[1]![0]!, length: opening[1]!.length, info: opening[2]!.trim() };
    }
  }
  if (open) fences.push({ start: open.start, end: content.length, info: open.info, body: content.slice(open.body), closed: false });
  return fences;
}
export function hasImplementationPlanDeclaration(content: string): boolean {
  return markdownFences(content).some(fence => /^governance-plan(?:\s|$)/u.test(fence.info));
}

/** Parse one item and protect its plan, specifications and declared inputs from its worker. */
function parsePlanItem(entry: unknown, protectedPaths: string[], itemIds: Set<string>): PlanItem {
  const raw = object(entry); keys(raw, ["id", "kind", "requires", "criteria", "check", "worker"]);
  const id = identifier(raw.id), kind = raw.kind;
  if (itemIds.has(id) || typeof kind !== "string" || !["implementation", "verification", "closeout"].includes(kind)) throw new Error("Invalid or duplicate item"); itemIds.add(id);
  const item: PlanItem = { id, kind: kind as PlanItem["kind"], requires: unique(list(raw.requires ?? [], "prerequisites").map(identifier)) };
  if (raw.criteria !== undefined) item.criteria = list(raw.criteria, "item criteria").map(entry => {
    const criterion = object(entry); keys(criterion, ["path", "id"]);
    return { path: safeSubjectPath(text(criterion.path, "specification path")), id: identifier(criterion.id) };
  });
  if (raw.worker !== undefined) {
    if (kind !== "implementation") throw new Error("Only an implementation item can declare worker inputs");
    const worker = object(raw.worker); keys(worker, ["candidate", "interfaces"]);
    const candidate = safeSubjectPath(text(worker.candidate, "candidate path", 1024));
    const inputs = list(worker.interfaces, "worker interface files");
    if (!inputs.length || inputs.length > 8) throw new Error("Worker requires one to eight verified interface files");
    const interfaces = inputs.map(value => {
      const input = object(value); keys(input, ["path", "digest"]);
      const path = safeSubjectPath(text(input.path, "interface path", 1024));
      const digest = text(input.digest, "interface digest", 71);
      if (!/^sha256:[a-f0-9]{64}$/u.test(digest)) throw new Error("Invalid worker interface digest");
      return { path, digest };
    });
    const normalized = (file: string) => file.normalize("NFC").toLowerCase();
    unique([candidate, ...interfaces.map(input => input.path)].map(normalized));
    if ([...protectedPaths, ...item.criteria?.map(spec => spec.path) ?? []]
        .some(protectedPath => normalized(protectedPath) === normalized(candidate)))
      throw new Error("Worker candidate cannot be its plan or specification");
    item.worker = { candidate, interfaces };
  }
  if (kind === "verification") {
    const check = object(raw.check); keys(check, ["stage", "packs", "task_id", "task_revision", "retain_original", "lesson_witness",
      "repair_guidance", "assertion_inputs", "regression"]);
    item.check = { stage: text(check.stage, "check stage", 100), packs: unique(list(check.packs, "check packs").map(identifier)) };
    if (check.assertion_inputs !== undefined) {
      const inputs = list(check.assertion_inputs, "assertion inputs");
      if (!inputs.length || inputs.length > 32) throw new Error("A check can protect one to 32 assertion inputs");
      item.check.assertion_inputs = inputs.map(value => {
        const input = object(value); keys(input, ["path", "digest"]);
        const path = safeSubjectPath(text(input.path, "assertion input path", 1024));
        const digest = text(input.digest, "assertion input digest", 71);
        if (!/^sha256:[a-f0-9]{64}$/u.test(digest)) throw new Error("Invalid assertion input digest");
        return { path, digest };
      });
      unique(item.check.assertion_inputs.map(input => input.path.normalize("NFC").toLowerCase()));
    }
    if (check.regression !== undefined) {
      const regression = object(check.regression); keys(regression, ["path", "pack", "rule"]);
      const path = safeSubjectPath(text(regression.path, "regression assertion path", 1024));
      const pack = identifier(regression.pack);
      const rule = text(regression.rule, "regression assertion rule", 160);
      if (!item.check.assertion_inputs?.some(input => input.path === path) || !item.check.packs.includes(pack))
        throw new Error("A regression must reference a protected assertion input and selected pack");
      item.check.regression = { path, pack, rule };
    }
    if (check.repair_guidance !== undefined) {
      item.check.repair_guidance = text(check.repair_guidance, "repair guidance", 1200);
    }
    if (check.lesson_witness !== undefined) {
      if (check.lesson_witness !== true) throw new Error("A lesson witness must be explicitly enabled");
      item.check.lesson_witness = true;
    }
    if (!item.check.packs.length) throw new Error("Verification requires packs");
    if ((check.task_id === undefined) !== (check.task_revision === undefined)) throw new Error("Task identity requires its revision");
    if (check.task_id !== undefined) { item.check.task_id = text(check.task_id, "task identity", 200); item.check.task_revision = text(check.task_revision, "task revision", 100); }
    if (check.retain_original !== undefined) {
      if (check.retain_original !== true) throw new Error("Original proof retention must be explicitly enabled");
      item.check.retain_original = true;
    }
  } else if (raw.check !== undefined) throw new Error("Only verification items declare checks");
  return item;
}

/** Resolve the declared batch and item dependencies before reading progress. */
function parsePlanBatches(path: string, value: unknown, specifications: PlanDeclaration["specifications"],
  itemIds: Set<string>): PlanDeclaration["batches"] {
  const batchIds = new Set<string>();
  const protectedPaths = [path, ...specifications.map(spec => spec.path)];
  const batches = list(value, "batches").map(entry => {
    const batch = object(entry); keys(batch, ["id", "depends_on", "items", "release_targets", "release_artifacts", "release_destinations",
      "release_reuse_docs", "independent_review"]);
    const id = identifier(batch.id);
    if (batchIds.has(id)) throw new Error("Duplicate batch identifier"); batchIds.add(id);
    const items = list(batch.items, "items").map(entry => parsePlanItem(entry, protectedPaths, itemIds));
    if (!items.length) throw new Error("Empty implementation batch");
    if (batch.independent_review !== undefined && (batch.independent_review !== true ||
        !items.some(item => item.check?.stage === "feature-review") ||
        !items.some(item => item.check && item.check.stage !== "feature-review")))
      throw new Error("Independent review requires a feature-review stage and another verification stage");
    const targets = batch.release_targets === undefined ? [] : list(batch.release_targets, "release targets");
    if (targets.length > 8) throw new Error("Too many required release targets");
    const releaseTargets: ReleaseTarget[] = targets.map(value => {
      const target = object(value);
      keys(target, ["id", "kind", "item", "workflow", "stage", "test", "os_version", "os_build"]);
      const item = identifier(target.item);
      if (target.kind !== "ios-simulator-xctest" || !items.some(entry => entry.id === item && entry.kind === "implementation"))
        throw new Error("Release target requires a supported device and implementation item in this batch");
      const test = text(target.test, "XCTest identifier", 200);
      const os_version = text(target.os_version, "simulator OS version", 24), os_build = text(target.os_build, "simulator OS build", 24);
      if (!/^[A-Za-z0-9._/-]+(?:\(\))?$/u.test(test) || !/^\d+(?:\.\d+){0,3}$/u.test(os_version) ||
          !/^[0-9]+[A-Z][0-9]+[a-z]?$/u.test(os_build)) throw new Error("Invalid release target identity");
      return { id: identifier(target.id), kind: target.kind, item, workflow: identifier(target.workflow),
        stage: identifier(target.stage), test, os_version, os_build };
    });
    const artifacts = batch.release_artifacts === undefined ? [] : list(batch.release_artifacts, "release artifacts");
    if (artifacts.length > 4) throw new Error("Too many required release artifacts");
    const releaseArtifacts: ReleaseArtifactRequirement[] = artifacts.map(value => {
      const artifact = object(value);
      keys(artifact, ["id", "kind", "item", "workflow", "stage", "name"]);
      const item = identifier(artifact.item);
      if (artifact.kind !== "build-file" || !items.some(entry => entry.id === item && entry.kind === "implementation"))
        throw new Error("Release artifact requires a build file and implementation item in this batch");
      return { id: identifier(artifact.id), kind: artifact.kind, item, workflow: identifier(artifact.workflow),
        stage: identifier(artifact.stage), name: releaseArtifactName(artifact.name) };
    });
    unique([...releaseTargets, ...releaseArtifacts].map(target => target.id));
    unique(releaseTargets.map(target => `${target.item}/${target.workflow}`));
    unique(releaseArtifacts.map(artifact => `${artifact.item}/${artifact.workflow}`));
    unique(releaseArtifacts.map(artifact => artifact.name.toLowerCase()));
    const destinations = batch.release_destinations === undefined ? undefined : list(batch.release_destinations, "local release destinations");
    if (destinations && (!destinations.length || destinations.length > 8 || !destinations.every(isNamedRehearsalDestination)))
      throw new Error("Invalid local release destinations");
    const reuse = batch.release_reuse_docs === undefined ? undefined : list(batch.release_reuse_docs, "release reuse documents");
    if (reuse && (!reuse.length || reuse.length > 16 || (!releaseTargets.length && !releaseArtifacts.length)))
      throw new Error("Release reuse requires one to 16 documents and a device or artifact requirement");
    const reuseDocs = reuse && unique(reuse.map(value => {
      const document = safeSubjectPath(text(value, "release reuse document", 512));
      const spelling = document.toLowerCase();
      if (!/^docs\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.md$/u.test(document) ||
          /^docs\/(?:exec-plans|specs)\//u.test(spelling) || specifications.some(spec => spec.path.toLowerCase() === spelling) ||
          items.some(item => item.worker?.interfaces.some(file => file.path.toLowerCase() === spelling)))
        throw new Error("Release reuse documents must be outside plan, specification and worker interface paths");
      return document;
    })).sort();
    if (reuseDocs) unique(reuseDocs.map(document => document.toLowerCase()));
    return { id, depends_on: unique(list(batch.depends_on ?? [], "batch dependencies").map(identifier)), items,
      ...(batch.independent_review === true ? { independent_review: true as const } : {}),
      ...(releaseTargets.length ? { release_targets: releaseTargets } : {}),
      ...(releaseArtifacts.length ? { release_artifacts: releaseArtifacts } : {}),
      ...(destinations ? { release_destinations: unique(destinations as string[]) } : {}),
      ...(reuseDocs ? { release_reuse_docs: reuseDocs } : {}) };
  });
  if (!batches.length) throw new Error("Empty implementation plan");
  const visiting = new Set<string>(), visited = new Set<string>();
  function visit(id: string) {
    if (visiting.has(id)) throw new Error("Plan dependency cycle"); if (visited.has(id)) return;
    const batch = batches.find(batch => batch.id === id); if (!batch) throw new Error("Unknown batch dependency");
    visiting.add(id); batch.depends_on.forEach(visit); visiting.delete(id); visited.add(id);
  }
  batches.forEach(batch => { visit(batch.id); for (const item of batch.items) if (item.requires.some(id => id === item.id || !itemIds.has(id))) throw new Error("Unresolved item prerequisite"); });
  visiting.clear(); visited.clear();
  const itemMap = new Map(batches.flatMap(batch => batch.items).map(item => [item.id, item]));
  const visitItem = (id: string) => {
    if (visiting.has(id)) throw new Error("Item prerequisite cycle"); if (visited.has(id)) return;
    visiting.add(id); itemMap.get(id)!.requires.forEach(visitItem); visiting.delete(id); visited.add(id);
  };
  [...itemIds].forEach(visitItem);
  return batches;
}

/** Bind machine-owned progress markers to declared items and their exact Markdown offsets. */
function parseProgressSlots(content: string, fences: MarkdownFence[], batches: PlanDeclaration["batches"],
  itemCount: number): Map<string, PlanSlot> {
  const slots = new Map<string, PlanSlot>();
  const outsideFence = (start: number, length: number) => !fences.some(fence => start < fence.end && start + length > fence.start);
  const markers = [...content.matchAll(/^<!-- governance:item ([A-Za-z][A-Za-z0-9._-]*) -->\r?\n- \[([ x])\][^\r\n]*\r?\n<!-- governance:evidence \1 -->([^\r\n]*?)<!-- \/governance:evidence -->[ \t]*\r?$/gmu)]
    .filter(match => outsideFence(match.index!, match[0].length));
  for (const match of markers) {
    const item = batches.flatMap(batch => batch.items).find(item => item.id === match[1]);
    if (!item || slots.has(item.id)) throw new Error("Unknown or duplicated progress slot");
    const evidence = JSON.parse(match[3]!); if (!Array.isArray(evidence)) throw new Error("Invalid progress evidence");
    const stateOffset = match.index! + match[0].indexOf("- [") + 3;
    const evidenceStart = match.index! + match[0].indexOf(`<!-- governance:evidence ${item.id} -->`) + `<!-- governance:evidence ${item.id} -->`.length;
    slots.set(item.id, { item, completed: match[2] === "x", evidence, stateOffset, evidenceStart, evidenceEnd: evidenceStart + match[3]!.length });
  }
  const ownerMarkers = (expression: RegExp) => [...content.matchAll(expression)].filter(match => outsideFence(match.index!, match[0].length)).length;
  if (slots.size !== itemCount || ownerMarkers(/^<!-- governance:item /gmu) !== slots.size || ownerMarkers(/^<!-- governance:evidence /gmu) !== slots.size) throw new Error("Missing, ambiguous or malformed progress slots");
  return slots;
}

/** Only a deliberately adopted fence and marked slots are machine owned; other Markdown stays opaque. */
export function parseImplementationPlan(path: string, content: string): ParsedImplementationPlan {
  safeSubjectPath(path);
  normalizedDeliveryNotes(content); // Refuse ambiguous notes before adopting any machine-owned slots.
  if (!/^docs\/exec-plans\/.+\.md$/u.test(path)) throw new Error("Implementation plan must live under docs/exec-plans");
  const fences = markdownFences(content), declarations = fences.filter(fence => /^governance-plan(?:\s|$)/u.test(fence.info));
  if (declarations.length !== 1 || declarations[0]!.info !== "governance-plan" || !declarations[0]!.closed) throw new Error("Exactly one closed governance-plan declaration without attributes is required");
  const raw = declarations[0]!.body, parsed = parseDocument(raw, { schema: "json", uniqueKeys: true });
  if (parsed.errors.length) throw new Error("Ambiguous plan declaration");
  const value = object(JSON.parse(raw)); keys(value, ["version", "specifications", "batches"]);
  if (value.version !== 1) throw new Error("Unsupported plan format");
  const specifications = list(value.specifications ?? [], "specifications").map(entry => {
    const spec = object(entry); keys(spec, ["path", "digest", "criteria"]);
    const path = safeSubjectPath(text(spec.path, "specification path")), digest = text(spec.digest, "specification digest");
    if (!/^sha256:[a-f0-9]{64}$/u.test(digest)) throw new Error("Invalid specification digest");
    return { path, digest, criteria: unique(list(spec.criteria, "criteria").map(identifier)) };
  });
  const itemIds = new Set<string>();
  const batches = parsePlanBatches(path, value.batches, specifications, itemIds);
  const slots = parseProgressSlots(content, fences, batches, itemIds.size);
  return { path, content, digest: planBytesDigest(content), declaration: { version: 1, specifications, batches }, slots };
}

/** Erase explicit commentary and parsed progress only; requirements and check declarations retain their identity. */
export function normalizedPlanContent(plan: ParsedImplementationPlan): string {
  const replacements = [...plan.slots.values()].flatMap(slot => [{ start: slot.stateOffset, end: slot.stateOffset + 1, text: " " }, { start: slot.evidenceStart, end: slot.evidenceEnd, text: "[]" }]).sort((a, b) => b.start - a.start);
  return normalizedDeliveryNotes(replacements.reduce((text, replacement) => text.slice(0, replacement.start) + replacement.text + text.slice(replacement.end), plan.content));
}
export function implementationPlanFindings(subject: ValidationSubject, path: string, packs: Packs): Finding[] {
  try {
    const plan = parseImplementationPlan(path, decodePlanBytes(subject.read(path)));
    const findings = validateSpecificationReferences(subject, plan.declaration);
    for (const batch of plan.declaration.batches) for (const item of batch.items) if (item.check) for (const id of item.check.packs) {
      const pack = packs[id];
      if (!pack || (pack.implementation_status ?? "active") !== "active" || !pack.stages.includes(item.check.stage) || !pack.commands.some(command => commandApplies(command, item.check!.stage))) findings.push({ rule_id: "implementation-plan.check-unavailable", severity: "blocking", path, item_id: item.id, pack_id: id, message: "Declared verification needs an available pack at its declared stage." });
    }
    return findings;
  } catch { return [{ rule_id: "implementation-plan.invalid", severity: "blocking", path, message: "Structured plan declaration, references or progress slots are invalid; ordinary legacy plans remain exempt." }]; }
}
