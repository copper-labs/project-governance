/** Spec-driven transition eligibility, exact canonical chain coverage, and Before/After chat rendering. */
import { execFileSync, spawnSync } from "node:child_process";
import { parse } from "yaml";
import { canonical } from "./core.ts";
import { safeSubjectPath, type ChangeScope, type ValidationSubject } from "./change-subject.ts";
import {
  declarationKey,
  type PublicApiChangeKind,
  type PublicApiDeclaration,
  type PublicApiDiffEntry,
} from "./public-api-manifest.ts";
import { readAuthoredImpact, type SpecApiChange } from "./specification-authored-impact.ts";

export interface EligibleTransition {
  specPath: string;
  change: SpecApiChange;
}

export interface TransitionCollection {
  eligible: EligibleTransition[];
  drafts: EligibleTransition[];
}

export interface RenderableApiChange {
  change: PublicApiChangeKind;
  id: string;
  before?: PublicApiDeclaration;
  after?: PublicApiDeclaration;
  summary?: string;
}

interface ParsedSpec {
  isSpec: boolean;
  status: string;
  changes: SpecApiChange[];
}

const MAX_RELEASE_WINDOW_COMMITS = 10_000;
const GIT_ENV = () => ({ ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" });

function transitionKey(entry: Pick<SpecApiChange, "change" | "id" | "before" | "after">): string {
  return canonical({
    change: entry.change,
    id: entry.id,
    before: entry.before ?? null,
    after: entry.after ?? null,
  });
}

/** Extract frontmatter type/status and structured governance-api-changes; throws on malformed spec when strict. */
export function parseSpecificationApiState(source: string, strict = false): ParsedSpec {
  const lines = source.split(/\r\n|\n|\r/u);
  const first = lines[0]?.replace(/^\ufeff/u, "");
  if (first !== "---") return { isSpec: false, status: "", changes: [] };
  const end = lines.indexOf("---", 1);
  if (end < 1) {
    if (strict) throw new Error("unclosed specification frontmatter");
    return { isSpec: false, status: "", changes: [] };
  }
  let meta: unknown;
  try { meta = parse(lines.slice(1, end).join("\n")); }
  catch (error) {
    if (strict) throw new Error(`invalid specification frontmatter: ${(error as Error).message}`);
    return { isSpec: false, status: "", changes: [] };
  }
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return { isSpec: false, status: "", changes: [] };
  const rec = meta as Record<string, unknown>;
  const docType = String(rec["type"] ?? rec["doc_type"] ?? "").trim();
  const status = String(rec["status"] ?? "").trim();
  if (docType !== "spec") return { isSpec: false, status, changes: [] };
  try {
    const impact = readAuthoredImpact(source);
    return { isSpec: true, status, changes: impact.kind === "structured" ? impact.changes : [] };
  } catch (error) {
    if (strict) throw error;
    return { isSpec: true, status, changes: [] };
  }
}

function underRoots(path: string, roots: readonly string[]): boolean {
  if (!path.toLowerCase().endsWith(".md")) return false;
  return roots.some(root => path === root || path.startsWith(`${root}/`));
}

/** Distinguish genuine tree-path absence from corrupt/missing Git blobs (fail closed on missing blobs). */
function gitReadOptionalFile(root: string, ref: string, path: string): string | null {
  const treeCheck = spawnSync("git", ["ls-tree", "-z", ref, "--", `:(literal)${path}`], {
    cwd: root,
    timeout: 10_000,
    stdio: ["ignore", "pipe", "pipe"],
    env: GIT_ENV(),
  });
  if (treeCheck.status !== 0) {
    const errText = new TextDecoder("utf-8").decode(treeCheck.stderr ?? Buffer.alloc(0)).trim();
    throw new Error(`Unable to inspect historical tree ${ref} for ${path}: ${errText || `exit ${treeCheck.status}`}`);
  }
  const treeEntry = new TextDecoder("utf-8").decode(treeCheck.stdout ?? Buffer.alloc(0)).trim();
  if (!treeEntry) return null;
  const bytes = execFileSync("git", ["show", `${ref}:${path}`], {
    cwd: root,
    timeout: 10_000,
    maxBuffer: 4 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: GIT_ENV(),
  });
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function collectReleaseWindowTransitions(
  root: string,
  baseRef: string,
  candidateRef: string,
  specRoots: readonly string[],
  out: EligibleTransition[],
  seen: Set<string>,
): void {
  let rawLines: string[];
  try {
    // --full-history prevents TREESAME pruning of merged side branches that added and retired a spec before merging.
    const raw = execFileSync(
      "git",
      ["rev-list", "--full-history", "--reverse", "--parents", `${baseRef}..${candidateRef}`, "--", ...specRoots],
      {
        cwd: root,
        timeout: 30_000,
        maxBuffer: 16 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
        env: GIT_ENV(),
      },
    );
    rawLines = new TextDecoder("utf-8").decode(raw).trim().split("\n").filter(Boolean);
  } catch (error) {
    throw new Error(`Unable to traverse release-window specification history (${baseRef}..${candidateRef}): ${(error as Error).message}`);
  }
  if (rawLines.length > MAX_RELEASE_WINDOW_COMMITS) {
    throw new Error(`Release window contains ${rawLines.length} spec-touching commits, exceeding limit ${MAX_RELEASE_WINDOW_COMMITS}; history is incomplete`);
  }
  const add = (specPath: string, change: SpecApiChange) => {
    const key = `${specPath}\0${transitionKey(change)}`;
    if (!seen.has(key)) { seen.add(key); out.push({ specPath, change }); }
  };
  for (const line of rawLines) {
    const [oid, ...parents] = line.trim().split(/\s+/u);
    if (!oid) continue;
    let changedFiles: string[];
    try {
      // -m ensures merge commits report every file differing from any parent (catching merge-only changes).
      const raw = execFileSync("git", ["diff-tree", "-m", "--no-commit-id", "--name-only", "-r", "-z", oid, "--", ...specRoots], {
        cwd: root,
        timeout: 10_000,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
        env: GIT_ENV(),
      });
      changedFiles = [...new Set(new TextDecoder("utf-8").decode(raw).split("\0").filter(Boolean).map(safeSubjectPath))];
    } catch (error) {
      throw new Error(`Unable to inspect release-window commit ${oid}: ${(error as Error).message}`);
    }
    for (const path of changedFiles) {
      if (!underRoots(path, specRoots)) continue;
      const afterText = gitReadOptionalFile(root, oid, path);
      if (afterText === null) continue;
      const afterSpec = parseSpecificationApiState(afterText);
      if (!afterSpec.isSpec || !afterSpec.changes.length) continue;
      if (afterSpec.status === "approved") {
        for (const change of afterSpec.changes) add(path, change);
      } else if (afterSpec.status === "current") {
        if (!parents.length) {
          for (const change of afterSpec.changes) add(path, change);
          continue;
        }
        const parentSpecs: Array<ParsedSpec | null> = parents.map(parentOid => {
          const text = gitReadOptionalFile(root, parentOid, path);
          return text === null ? null : parseSpecificationApiState(text, true);
        });
        for (const change of afterSpec.changes) {
          const key = transitionKey(change);
          const alreadyCurrentInAnyParent = parentSpecs.some(
            p => p && p.isSpec && p.status === "current" && p.changes.some(c => transitionKey(c) === key),
          );
          if (!alreadyCurrentInAnyParent) add(path, change);
        }
      }
    }
  }
}

/** Collect eligible transitions for base..candidate across active approved, newly closed/edited current, and release-window specs. */
export function collectEligibleTransitions(
  subject: ValidationSubject,
  scope: ChangeScope,
  specRoots: readonly string[],
  stage: string,
): TransitionCollection {
  const eligible: EligibleTransition[] = [];
  const drafts: EligibleTransition[] = [];
  const seenEligible = new Set<string>();
  const addEligible = (specPath: string, change: SpecApiChange) => {
    const key = `${specPath}\0${transitionKey(change)}`;
    if (!seenEligible.has(key)) { seenEligible.add(key); eligible.push({ specPath, change }); }
  };
  const specPaths = subject.paths([...specRoots]).filter(path => underRoots(path, specRoots)).sort();
  for (const path of specPaths) {
    let sourceText: string;
    try { sourceText = new TextDecoder("utf-8", { fatal: true }).decode(subject.read(path)); }
    catch { continue; }
    const spec = parseSpecificationApiState(sourceText);
    if (!spec.isSpec || !spec.changes.length) continue;
    if (spec.status === "draft") {
      for (const change of spec.changes) drafts.push({ specPath: path, change });
      continue;
    }
    if (spec.status === "approved") {
      for (const change of spec.changes) addEligible(path, change);
      continue;
    }
    if (spec.status === "current") {
      const baseMeta = subject.baseSource(path);
      if (baseMeta === null) {
        // Spec genuinely did not exist in base.
        for (const change of spec.changes) addEligible(path, change);
        continue;
      }
      if (baseMeta.file_type !== "regular") {
        throw new Error(`Prior specification ${path} in base is not a regular file; refusing to reactivate current transitions`);
      }
      let baseText: string;
      let baseSpec: ParsedSpec;
      try {
        baseText = new TextDecoder("utf-8", { fatal: true }).decode(subject.readBase(path));
        baseSpec = parseSpecificationApiState(baseText, true);
      } catch (error) {
        throw new Error(`Prior specification ${path} in base is unreadable or malformed; refusing to reactivate current transitions: ${(error as Error).message}`);
      }
      if (!baseSpec.isSpec || baseSpec.status !== "current") {
        for (const change of spec.changes) addEligible(path, change);
      } else {
        const priorKeys = new Set(baseSpec.changes.map(transitionKey));
        for (const change of spec.changes) {
          if (!priorKeys.has(transitionKey(change))) addEligible(path, change);
        }
      }
    }
  }
  if (stage === "release" && scope.base_ref && scope.candidate_ref) {
    collectReleaseWindowTransitions(subject.root, scope.base_ref, scope.candidate_ref, specRoots, eligible, seenEligible);
  }
  return { eligible, drafts };
}

/** Exact canonical state-graph reachability supporting single-PR and multi-PR A -> B -> C composition. */
export function isDiffCovered(entry: PublicApiDiffEntry, eligible: readonly EligibleTransition[]): boolean {
  const start = declarationKey(entry.before ?? null);
  const goal = declarationKey(entry.after ?? null);
  if (start === goal) return true;
  const adjacency = new Map<string, Set<string>>();
  for (const item of eligible) {
    if (item.change.id !== entry.id) continue;
    const from = declarationKey(item.change.before ?? null);
    const to = declarationKey(item.change.after ?? null);
    let next = adjacency.get(from);
    if (!next) { next = new Set(); adjacency.set(from, next); }
    next.add(to);
  }
  const visited = new Set<string>([start]);
  const queue: string[] = [start];
  while (queue.length) {
    const current = queue.shift()!;
    const neighbors = adjacency.get(current);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (next === goal) return true;
      if (!visited.has(next)) { visited.add(next); queue.push(next); }
    }
  }
  return false;
}

export function matchingDraftSpecs(entry: PublicApiDiffEntry, drafts: readonly EligibleTransition[]): string[] {
  const paths = new Set<string>();
  const targetFrom = declarationKey(entry.before ?? null);
  const targetTo = declarationKey(entry.after ?? null);
  for (const item of drafts) {
    if (item.change.id !== entry.id) continue;
    const from = declarationKey(item.change.before ?? null);
    const to = declarationKey(item.change.after ?? null);
    if (from === targetFrom && to === targetTo) paths.add(item.specPath);
  }
  return [...paths].sort();
}

function escapeCell(text: string): string {
  return text.replace(/\r?\n/gu, " ").replaceAll("|", "\\|").trim();
}

function formatDeclCell(decl: PublicApiDeclaration): string {
  const tags: string[] = [decl.kind];
  if (decl.platform) tags.push(decl.platform);
  if (decl.deprecated) tags.push("deprecated");
  return `\`${escapeCell(decl.signature)}\` [${escapeCell(tags.join(", "))}]`;
}

/** Render grouped, pipe-escaped Before/After Markdown tables ready to paste into chat. */
export function renderBeforeAfterMarkdown(entries: readonly RenderableApiChange[]): string {
  if (!entries.length) return "No public API changes.";
  const removed = entries.filter(item => item.change === "removed").sort((a, b) => a.id.localeCompare(b.id));
  const changed = entries.filter(item => item.change === "changed").sort((a, b) => a.id.localeCompare(b.id));
  const added = entries.filter(item => item.change === "added").sort((a, b) => a.id.localeCompare(b.id));
  const sections: string[] = [];
  if (removed.length) {
    const rows = removed.map(item =>
      `| \`${escapeCell(item.id)}\` | ${escapeCell(item.before!.surface)} | ${formatDeclCell(item.before!)} | ${escapeCell(item.summary ?? "")} |`,
    );
    sections.push(["### Removed (Breaking)", "", "| Symbol | Surface | Before | Summary |", "| --- | --- | --- | --- |", ...rows].join("\n"));
  }
  if (changed.length) {
    const rows = changed.map(item => {
      const surfaceLabel = item.before!.surface === item.after!.surface
        ? escapeCell(item.after!.surface)
        : `${escapeCell(item.before!.surface)} -> ${escapeCell(item.after!.surface)}`;
      return `| \`${escapeCell(item.id)}\` | ${surfaceLabel} | ${formatDeclCell(item.before!)} | ${formatDeclCell(item.after!)} | ${escapeCell(item.summary ?? "")} |`;
    });
    sections.push(["### Changed", "", "| Symbol | Surface | Before | After | Summary |", "| --- | --- | --- | --- | --- |", ...rows].join("\n"));
  }
  if (added.length) {
    const rows = added.map(item =>
      `| \`${escapeCell(item.id)}\` | ${escapeCell(item.after!.surface)} | ${formatDeclCell(item.after!)} | ${escapeCell(item.summary ?? "")} |`,
    );
    sections.push(["### Added", "", "| Symbol | Surface | After | Summary |", "| --- | --- | --- | --- |", ...rows].join("\n"));
  }
  return sections.join("\n\n");
}

/** Emit a normalized governance-api-changes JSON block ready to embed inside a specification. */
export function renderSpecChangesBlock(entries: readonly RenderableApiChange[]): string {
  const ordered = [...entries].sort((a, b) => {
    const rank = (k: PublicApiChangeKind) => k === "removed" ? 0 : k === "changed" ? 1 : 2;
    const diff = rank(a.change) - rank(b.change);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });
  const payload = {
    version: 1,
    changes: ordered.map(item => ({
      change: item.change,
      id: item.id,
      ...(item.before ? { before: item.before } : {}),
      ...(item.after ? { after: item.after } : {}),
      summary: item.summary?.trim() || `Describe caller-visible impact of ${item.change} ${item.id}.`,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

/** Concise inline finding message fitting cleanly inside check-summary's 4 KiB per-finding limit. */
export function formatInlineFindingMessage(entry: PublicApiDiffEntry, draftPaths: readonly string[] = []): string {
  const draftSuffix = draftPaths.length ? ` (declared in draft spec awaiting approval: ${draftPaths.join(", ")})` : "";
  if (entry.change === "added") {
    return `Uncovered public API addition ${entry.id} (${entry.after!.surface}): (absent) -> ${entry.after!.signature}${draftSuffix}`;
  }
  if (entry.change === "removed") {
    return `Uncovered breaking public API removal ${entry.id} (${entry.before!.surface}): ${entry.before!.signature} -> (removed)${draftSuffix}`;
  }
  const metaDiffs: string[] = [];
  if (entry.before!.surface !== entry.after!.surface) metaDiffs.push(`surface: ${entry.before!.surface} -> ${entry.after!.surface}`);
  if (entry.before!.platform !== entry.after!.platform) metaDiffs.push(`platform: ${entry.before!.platform ?? "none"} -> ${entry.after!.platform ?? "none"}`);
  if (entry.before!.kind !== entry.after!.kind) metaDiffs.push(`kind: ${entry.before!.kind} -> ${entry.after!.kind}`);
  if (entry.before!.deprecated !== entry.after!.deprecated) metaDiffs.push(`deprecated: ${entry.before!.deprecated} -> ${entry.after!.deprecated}`);
  const metaNote = metaDiffs.length ? ` [${metaDiffs.join("; ")}]` : "";
  return `Uncovered public API change ${entry.id} (${entry.after!.surface}): ${entry.before!.signature} -> ${entry.after!.signature}${metaNote}${draftSuffix}`;
}
