/** Read the API section that the spec approver will see and validate structured or legacy declarations. */
import { parseDocument } from "yaml";
import { canonical, object } from "./core.ts";
import { normalizedDeliveryNotes } from "./delivery-notes.ts";
import {
  declarationsEqual,
  parsePublicApiDeclaration,
  validateSymbolId,
  type PublicApiChangeKind,
  type PublicApiDeclaration,
} from "./public-api-manifest.ts";

export const SPECIFICATION_REVIEW_MAX_BYTES = 2 * 1024 * 1024;

const publicApiHeading = /^##[ \t]+Public API Impact[ \t]*#*[ \t]*$/iu;
const contractLine = /^Contract digest: `(sha256:[a-f0-9]{64})`$/u;
// Recognize attempted labels even when Markdown decoration makes the canonical line invalid.
const digestLabel = /^[\s>*_+`#\d.)-]*contract[\s_-]+digest[*_`\s]*:/iu;
const noImpactLine = /^none\.$/iu;
const fenceStart = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/u;
const fenceEnd = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/u;
const exampleStart = /^```(?!governance-)[a-z][a-z0-9_+-]*[ \t]*$/iu;
const sectionHeading = /^[ ]{0,3}#{1,2}[ \t]+/u;
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
const ENTRY_KEYS = new Set(["change", "id", "before", "after", "summary"]);
const HIDDEN_API_FENCE = /(?:`{3,}|~{3,})[ \t]*governance-api-changes(?:\s|$)/u;

export interface SpecApiChange {
  change: PublicApiChangeKind;
  id: string;
  before?: PublicApiDeclaration;
  after?: PublicApiDeclaration;
  summary: string;
}

export type SpecificationPublicApiImpact =
  { kind: "none"; markdown: string } |
  { kind: "changed"; markdown: string; contractDigest: string };

export type AuthoredImpact =
  SpecificationPublicApiImpact |
  { kind: "structured"; markdown: string; changes: SpecApiChange[] } |
  { kind: "pending" };

export const impactRequirements =
  "Public API Impact requires None. or an exact contract digest or governance-api-changes declaration, caller-facing description, and fenced caller example";

function parseChangeEntry(rawEntry: unknown, index: number): SpecApiChange {
  const label = `governance-api-changes.changes[${index}]`;
  const entry = object(rawEntry, label);
  for (const key of Object.keys(entry)) {
    if (!ENTRY_KEYS.has(key)) throw new Error(`${label} contains unsupported field: ${key}`);
  }
  const change = entry["change"];
  if (change !== "added" && change !== "changed" && change !== "removed") {
    throw new Error(`${label}.change must be added, changed, or removed`);
  }
  const id = validateSymbolId(entry["id"], `${label}.id`);
  const summaryRaw = entry["summary"];
  if (typeof summaryRaw !== "string" || !summaryRaw.trim() || summaryRaw.trim().length > 500 || CONTROL_CHARS.test(summaryRaw)) {
    throw new Error(`${label}.summary must be a non-empty string`);
  }
  const hasBefore = entry["before"] !== undefined;
  const hasAfter = entry["after"] !== undefined;
  if (change === "added" && (hasBefore || !hasAfter)) throw new Error(`${label} added entry requires after and forbids before`);
  if (change === "removed" && (!hasBefore || hasAfter)) throw new Error(`${label} removed entry requires before and forbids after`);
  if (change === "changed" && (!hasBefore || !hasAfter)) throw new Error(`${label} changed entry requires both before and after`);
  const before = hasBefore ? parsePublicApiDeclaration(entry["before"], `${label}.before`) : undefined;
  const after = hasAfter ? parsePublicApiDeclaration(entry["after"], `${label}.after`) : undefined;
  if (change === "changed" && declarationsEqual(before, after)) {
    throw new Error(`${label} changed entry must have distinct canonical before and after declarations`);
  }
  return { change, id, ...(before ? { before } : {}), ...(after ? { after } : {}), summary: summaryRaw.trim() };
}

export function parseGovernanceApiChangesBlock(rawJson: string): SpecApiChange[] {
  if (parseDocument(rawJson, { schema: "json", uniqueKeys: true }).errors.length) {
    throw new Error("governance-api-changes declaration contains duplicate or ambiguous JSON keys");
  }
  let raw: unknown;
  try { raw = JSON.parse(rawJson); }
  catch { throw new Error("governance-api-changes fence must contain valid JSON"); }
  const doc = object(raw, "governance-api-changes");
  for (const key of Object.keys(doc)) {
    if (key !== "version" && key !== "changes") throw new Error(`governance-api-changes contains unsupported field: ${key}`);
  }
  if (doc["version"] !== 1 || !Array.isArray(doc["changes"]) || !doc["changes"].length) {
    throw new Error("governance-api-changes requires version 1 and a non-empty changes array");
  }
  const seenTransitions = new Set<string>();
  const changes: SpecApiChange[] = [];
  for (let i = 0; i < doc["changes"].length; i++) {
    const parsed = parseChangeEntry(doc["changes"][i], i);
    const key = canonical({ change: parsed.change, id: parsed.id, before: parsed.before ?? null, after: parsed.after ?? null });
    if (seenTransitions.has(key)) throw new Error(`governance-api-changes contains duplicate transition for ${parsed.id}`);
    seenTransitions.add(key);
    changes.push(parsed);
  }
  return changes;
}

function stripHtmlCommentTokens(line: string, inComment: boolean): { line: string; inComment: boolean } {
  const visible: string[] = [];
  const hidden: string[] = [];
  let start = 0;
  let state = inComment;
  for (const token of line.matchAll(/<!--|-->/gu)) {
    if (!state && token[0] === "<!--") {
      visible.push(line.slice(start, token.index), " ");
      start = token.index + token[0].length;
      state = true;
    } else if (state && token[0] === "-->") {
      hidden.push(line.slice(start, token.index));
      start = token.index + token[0].length;
      state = false;
    }
  }
  if (state) hidden.push(line.slice(start));
  else visible.push(line.slice(start));
  if (hidden.some(chunk => HIDDEN_API_FENCE.test(chunk))) {
    throw new Error("governance-api-changes fence cannot be hidden inside an HTML comment");
  }
  return { line: visible.join(""), inComment: state };
}

function scanImpactDocument(lines: readonly string[]) {
  const sections: string[][] = [];
  const prose: string[] = [];
  const apiChangeBlocks: string[] = [];
  let strayApiChangeBlocks = 0;
  let foundExample = false;
  let section: string[] | undefined;
  let fence: { marker: string; length: number; example: boolean; nonempty: boolean; apiChanges: boolean; inSection: boolean; body: string[] } | undefined;
  let inComment = false;

  for (let line of lines) {
    if (fence) {
      section?.push(line);
      const close = fenceEnd.exec(line)?.[1];
      if (close?.[0] === fence.marker && close.length >= fence.length) {
        if (fence.example && fence.nonempty) foundExample = true;
        if (fence.apiChanges) {
          if (fence.inSection) apiChangeBlocks.push(fence.body.join("\n"));
          else strayApiChangeBlocks++;
        }
        fence = undefined;
      } else {
        if (fence.apiChanges) fence.body.push(line);
        if (line.trim() && !/^\s*(?:<[^>]+>|TODO|TBD)\s*$/iu.test(line)) fence.nonempty = true;
      }
      continue;
    }
    const openMatch = !inComment ? fenceStart.exec(line) : null;
    if (openMatch) {
      const marker = openMatch[1]!;
      const info = openMatch[2]!.trim();
      const apiChanges = /^governance-api-changes(?:\s|$)/u.test(info);
      if (apiChanges && info !== "governance-api-changes") throw new Error("governance-api-changes fence must have no extra attributes");
      fence = {
        marker: marker[0]!, length: marker.length, example: !!section && !apiChanges && exampleStart.test(line),
        nonempty: false, apiChanges, inSection: !!section, body: [],
      };
      section?.push(line);
      continue;
    }
    if (inComment || line.includes("<!--")) {
      const stripped = stripHtmlCommentTokens(line, inComment);
      inComment = stripped.inComment;
      line = stripped.line;
      if (!line.trim()) continue;
    }
    if (sectionHeading.test(line)) {
      section = publicApiHeading.test(line.trimStart()) ? [] : undefined;
      if (section) sections.push(section);
      continue;
    }
    if (section) {
      section.push(line);
      if (line.trim()) prose.push(line.trim());
    }
  }
  if (fence) throw new Error("Specification review contains an unclosed code fence");
  if (inComment) throw new Error("Specification review contains an unclosed HTML comment");
  if (strayApiChangeBlocks > 0) throw new Error("governance-api-changes fence must appear strictly inside Public API Impact");
  return { sections, prose, apiChangeBlocks, foundExample };
}

export function readAuthoredImpact(source: string): AuthoredImpact {
  if (typeof source !== "string" || source.length > SPECIFICATION_REVIEW_MAX_BYTES ||
      new TextEncoder().encode(source).byteLength > SPECIFICATION_REVIEW_MAX_BYTES) {
    throw new Error("Specification review must be text of at most 2 MiB");
  }
  if (CONTROL_CHARS.test(source)) throw new Error("Specification review contains unsupported control characters");
  const lines = normalizedDeliveryNotes(source).split(/\r\n|\n|\r/u);
  const frontmatterEnd = lines[0]?.replace(/^\ufeff/u, "") === "---" ? lines.indexOf("---", 1) : -1;
  if (lines[0]?.replace(/^\ufeff/u, "") === "---" && frontmatterEnd < 1) throw new Error("Specification frontmatter is not closed");
  const { sections, prose, apiChangeBlocks, foundExample } = scanImpactDocument(lines.slice(frontmatterEnd + 1));
  if (sections.length !== 1) throw new Error("Specification requires exactly one Public API Impact section");
  const body = sections[0]!.join("\n").trim();
  const markdown = `## Public API Impact\n\n${body}`;
  if (body === "None.") return { kind: "none", markdown };
  if (apiChangeBlocks.length > 1) throw new Error("Public API Impact may contain at most one governance-api-changes fence");
  const digests = prose.filter(line => digestLabel.test(line));
  if (apiChangeBlocks.length === 1 && digests.length > 0) {
    throw new Error("Public API Impact cannot mix legacy Contract digest with governance-api-changes");
  }
  const description = prose.some(line => !digestLabel.test(line) && !/^(?:#+\s|<|TODO\b|TBD\b|None\.$)/iu.test(line));
  const hasNoneLine = prose.some(line => noImpactLine.test(line));
  if (apiChangeBlocks.length === 1) {
    const changes = parseGovernanceApiChangesBlock(apiChangeBlocks[0]!);
    if (!description || !foundExample || hasNoneLine) throw new Error(impactRequirements);
    return { kind: "structured", markdown, changes };
  }
  const contractDigest = digests.length === 1 ? contractLine.exec(digests[0]!)?.[1] : undefined;
  if (description && foundExample && digests.length === 0 && !hasNoneLine) return { kind: "pending" };
  if (!contractDigest || !description || !foundExample || hasNoneLine) throw new Error(impactRequirements);
  return { kind: "changed", markdown, contractDigest };
}
