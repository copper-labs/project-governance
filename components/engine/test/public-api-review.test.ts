/** Unit tests for Public API Review canonical manifest, parser, lifecycle-invariant digest, and transition chain coverage (R1, R2, R3, R5). */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveChangeScope, ValidationSubject } from "../src/change-subject.ts";
import { normalizedDeliveryNotes } from "../src/delivery-notes.ts";
import {
  PUBLIC_API_POLICY_SYMBOL_ID,
  diffPublicApiManifests,
  normalizeSignature,
  parsePublicApiManifest,
  parsePublicApiPolicy,
} from "../src/public-api-manifest.ts";
import {
  isDiffCovered,
  renderBeforeAfterMarkdown,
  renderSpecChangesBlock,
} from "../src/public-api-review.ts";
import { readAuthoredImpact } from "../src/specification-authored-impact.ts";
import {
  legacySpecificationDefinitionDigest,
  specificationDefinitionDigest,
  validateSpecificationReferences,
} from "../src/specification-contract.ts";

function makeTempRepo(prefix = "public-api-unit-") {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q");
  git("config", "user.name", "Test Author");
  git("config", "user.email", "author@example.invalid");
  return { root, git };
}

function writeRepoFile(root: string, relPath: string, content: string) {
  const full = join(root, relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
}

function makeSpecMarkdown(options: {
  id?: string;
  status: string;
  updated?: string;
  changes?: unknown[];
  extraProse?: string;
  quotedKeys?: boolean;
}) {
  const block = options.changes
    ? `\n\`\`\`governance-api-changes\n${JSON.stringify({ version: 1, changes: options.changes }, null, 2)}\n\`\`\`\n`
    : "\nNone.\n";
  const statusLine = options.quotedKeys ? `"status": ${options.status}` : `status: ${options.status}`;
  const updatedLine = options.quotedKeys ? `'updated': ${options.updated ?? "2026-12-16"}` : `updated: ${options.updated ?? "2026-12-16"}`;
  return [
    "---",
    `id: ${options.id ?? "spec.sample-api"}`,
    "title: Sample API",
    "type: spec",
    statusLine,
    "owner: team",
    "created: 2026-12-16",
    updatedLine,
    "summary: Sample specification for testing.",
    "---",
    "",
    "# Sample API",
    "",
    "## Problem and Intended Behavior",
    "",
    options.extraProse ?? "Sample behavior description.",
    "",
    "## Public API Impact",
    "",
    ...(options.changes ? ["Callers receive updated signatures.\n\n```ts\nclient.run();\n```"] : []),
    block.trim(),
    "",
    "## Acceptance Criteria",
    "",
    "```governance-spec",
    JSON.stringify({ version: 1, criteria: [{ id: "R1", claim: "Observable behavior.", verification: "mechanical" }] }, null, 2),
    "```",
    "",
  ].join("\n");
}

test("R1: canonical manifest validation, reserved policy guards, shell/env/path argument rejection, and structural diffing", () => {
  assert.equal(normalizeSignature("  run( a:   string,\n  b?: number ):  void  "), "run( a: string, b?: number ): void");

  const base = parsePublicApiManifest({
    schemaVersion: 1,
    symbols: [
      { id: "ts:core:alpha", surface: "core", platform: "typescript", kind: "function", signature: "alpha(x:   number): void" },
      { id: "ts:core:legacy", surface: "core", platform: "typescript", kind: "function", signature: "legacy(): void" },
    ],
  });
  const current = parsePublicApiManifest({
    schemaVersion: 1,
    symbols: [
      { id: "ts:core:alpha", surface: "core", platform: "typescript", kind: "function", signature: "alpha(x: number): void", deprecated: true },
      { id: "ts:core:beta", surface: "core", platform: "typescript", kind: "function", signature: "beta(): string" },
    ],
  });

  const diff = diffPublicApiManifests(base, current);
  assert.equal(diff.length, 3);
  assert.equal(diff[0]!.change, "changed");
  assert.equal(diff[0]!.before!.deprecated, false);
  assert.equal(diff[0]!.after!.deprecated, true);
  assert.equal(diff[1]!.change, "added");
  assert.equal(diff[2]!.change, "removed");

  // Rejects wildcards, reserved policy symbols/kinds, shell/env wrappers, unlisted scripts, flags, and traversal.
  assert.throws(() => parsePublicApiManifest({ schemaVersion: 1, symbols: [{ id: "ts:*", surface: "core", kind: "function", signature: "x()" }] }), /wildcards/);
  assert.throws(() => parsePublicApiManifest({
    schemaVersion: 1,
    symbols: [{ id: PUBLIC_API_POLICY_SYMBOL_ID, surface: "governance", kind: "export", signature: "spoof" }],
  }), /reserved policy symbol/);
  assert.throws(() => parsePublicApiManifest({
    schemaVersion: 1,
    symbols: [{ id: "custom:p", surface: "governance", kind: "policy", signature: "spoof" }],
  }), /reserved kind: policy/);
  assert.throws(() => parsePublicApiPolicy({
    version: 1, manifest: "config/api/public-api.json", source_globs: ["src/**"], extractor_paths: ["tools/e.mjs"], extractor: ["sh", "-c", "echo hi"],
  }), /shell or env wrapper/);
  assert.throws(() => parsePublicApiPolicy({
    version: 1, manifest: "config/api/public-api.json", source_globs: ["src/**"], extractor_paths: ["tools/e.mjs"], extractor: ["/usr/bin/env", "FOO=1", "bash", "-c", "echo hi"],
  }), /shell or env wrapper/);
  assert.throws(() => parsePublicApiPolicy({
    version: 1, manifest: "config/api/public-api.json", source_globs: ["src/**"], extractor_paths: ["tools/e.mjs"], extractor: ["env", "-u", "FOO", "sh", "-c", "echo hi"],
  }), /shell or env wrapper/);
  assert.throws(() => parsePublicApiPolicy({
    version: 1, manifest: "config/api/public-api.json", source_globs: ["src/**"], extractor_paths: ["tools/new.mjs"], extractor: ["node", "tools/old.mjs"],
  }), /must be listed in extractor_paths/);
  assert.throws(() => parsePublicApiPolicy({
    version: 1, manifest: "config/api/public-api.json", source_globs: ["src/**"], extractor_paths: ["tools/e.mjs"], extractor: ["node", "-r", "tools/preload.cjs", "tools/e.mjs"],
  }), /dynamic code\/loader flag/);
  assert.throws(() => parsePublicApiPolicy({
    version: 1, manifest: "config/api/public-api.json", source_globs: ["src/**"], extractor_paths: ["tools/e.mjs"], extractor: ["node", "--config=tools/other.mjs", "tools/e.mjs"],
  }), /must be listed in extractor_paths/);
  assert.throws(() => parsePublicApiPolicy({
    version: 1, manifest: "config/api/public-api.json", source_globs: ["src/**"], extractor_paths: ["tools/e.mjs"], extractor: ["node", "--config=../other.json", "tools/e.mjs"],
  }), /parent-directory traversal/);
  assert.throws(() => parsePublicApiPolicy({
    version: 1, manifest: "config/api/public-api.json", source_globs: ["src/**"], extractor_paths: ["tools/e.mjs"], extractor: ["node", "--config=/absolute/path", "tools/e.mjs"],
  }), /absolute filesystem paths/);
  assert.throws(() => parsePublicApiPolicy({
    version: 1, manifest: "config/api/public-api.json", source_globs: ["src/**"], extractor_paths: ["tools/e.mjs"], extractor: ["node", "sub/../tools/e.mjs"],
  }), /parent-directory traversal/);
  assert.throws(() => parsePublicApiPolicy({
    version: 1, manifest: "config/api/public-api.json", source_globs: ["src/**"], extractor_paths: ["tools/e.mjs"], extractor: ["node", "-f./other.mjs", "tools/e.mjs"],
  }), /cannot embed unverified paths/);
});

test("R2: structured governance-api-changes parsing, hidden fence rejection, quoted/flow YAML lifecycle digest, and pre-4.12 compatibility", () => {
  const validSpec = makeSpecMarkdown({
    status: "draft",
    updated: "2026-12-16",
    changes: [{
      change: "added",
      id: "ts:core:greet",
      after: { surface: "core", platform: "typescript", kind: "function", signature: "greet(name: string): string", deprecated: false },
      summary: "Adds greet helper.",
    }],
  });
  assert.equal(readAuthoredImpact(validSpec).kind, "structured");

  const approvedSpec = validSpec.replace("status: draft", "status: approved").replace("updated: 2026-12-16", "updated: 2026-12-17");
  const quotedApproved = makeSpecMarkdown({
    status: "approved",
    updated: "2026-12-19",
    quotedKeys: true,
    changes: [{
      change: "added",
      id: "ts:core:greet",
      after: { surface: "core", platform: "typescript", kind: "function", signature: "greet(name: string): string", deprecated: false },
      summary: "Adds greet helper.",
    }],
  });
  const currentSpec = approvedSpec.replace("status: approved", "status: current").replace("updated: 2026-12-17", "updated: 2026-12-18");
  assert.equal(specificationDefinitionDigest(validSpec), specificationDefinitionDigest(approvedSpec));
  assert.equal(specificationDefinitionDigest(approvedSpec), specificationDefinitionDigest(quotedApproved));
  assert.equal(specificationDefinitionDigest(approvedSpec), specificationDefinitionDigest(currentSpec));
  assert.notEqual(legacySpecificationDefinitionDigest(validSpec), legacySpecificationDefinitionDigest(approvedSpec));
  assert.notEqual(
    specificationDefinitionDigest(validSpec),
    specificationDefinitionDigest(validSpec.replace("Sample behavior description.", "Changed normative requirement.")),
  );

  // Flow-style YAML frontmatter ignores status/updated while keeping normative fields bound.
  const flowBase = "---\n{ id: spec.flow, title: Flow, type: spec, status: draft, updated: 2026-12-16, owner: team-a, summary: s }\n---\n\n# Flow\n";
  const flowApproved = "---\n{ id: spec.flow, title: Flow, type: spec, status: approved, updated: 2026-12-17, owner: team-a, summary: s }\n---\n\n# Flow\n";
  const flowOwnerChanged = "---\n{ id: spec.flow, title: Flow, type: spec, status: approved, updated: 2026-12-17, owner: team-b, summary: s }\n---\n\n# Flow\n";
  assert.equal(specificationDefinitionDigest(flowBase), specificationDefinitionDigest(flowApproved));
  assert.notEqual(specificationDefinitionDigest(flowApproved), specificationDefinitionDigest(flowOwnerChanged));

  // Hidden governance-api-changes inside delivery notes or HTML comments (even spaced and alongside None.) are rejected.
  const hiddenNotes = `${validSpec}\n<!-- governance:notes sneaky -->\n\`\`\`governance-api-changes\n{"version":1,"changes":[]}\n\`\`\`\n<!-- /governance:notes sneaky -->\n`;
  assert.throws(() => normalizedDeliveryNotes(hiddenNotes), /machine declarations/);
  const commentHiddenWithNone = makeSpecMarkdown({ status: "approved" }).replace(
    "None.",
    "None.\n<!--\n``` governance-api-changes\n{\"version\":1,\"changes\":[]}\n```\n-->",
  );
  assert.throws(() => readAuthoredImpact(commentHiddenWithNone), /HTML comment/);

  const { root, git } = makeTempRepo("spec-digest-compat-");
  try {
    writeRepoFile(root, "docs/specs/historical.md", approvedSpec);
    git("add", ".");
    git("commit", "-qm", "add spec");
    const subject = new ValidationSubject(root, resolveChangeScope(root, { all: true }));
    const legacyDigest = legacySpecificationDefinitionDigest(approvedSpec);
    const modernDigest = specificationDefinitionDigest(approvedSpec);
    const planDecl = (digestValue: string) => ({
      specifications: [{ path: "docs/specs/historical.md", digest: digestValue, criteria: ["R1"] }],
      batches: [{ id: "B1", items: [{ id: "B1.I", criteria: [{ path: "docs/specs/historical.md", id: "R1" }] }] }],
    });
    assert.deepEqual(validateSpecificationReferences(subject, planDecl(legacyDigest)), []);
    assert.deepEqual(validateSpecificationReferences(subject, planDecl(modernDigest)), []);
    writeRepoFile(root, "docs/specs/historical.md", currentSpec);
    const closedSubject = new ValidationSubject(root, resolveChangeScope(root, { all: true }));
    assert.deepEqual(validateSpecificationReferences(closedSubject, planDecl(modernDigest)), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("R3 & R5: multi-PR chain composition, metadata-visible Before/After Markdown rendering, and spec block generation", () => {
  const declA = { surface: "core", platform: "typescript", kind: "function" as const, signature: "run(a: string | number): void", deprecated: false };
  const declB = { surface: "core", platform: "typescript", kind: "function" as const, signature: "run(a: string | number, b?: boolean): void", deprecated: false };
  const declC = { surface: "runtime", platform: "typescript", kind: "method" as const, signature: "run(a: string | number, b?: boolean): Promise<void>", deprecated: false };

  const transitions = [
    { specPath: "docs/specs/pr1.md", change: { change: "changed" as const, id: "ts:core:run", before: declA, after: declB, summary: "Add flag" } },
    { specPath: "docs/specs/pr2.md", change: { change: "changed" as const, id: "ts:core:run", before: declB, after: declC, summary: "Make async method" } },
  ];
  assert.equal(isDiffCovered({ change: "changed", id: "ts:core:run", before: declA, after: declC }, transitions), true);
  assert.equal(isDiffCovered({ change: "changed", id: "ts:core:run", before: declA, after: { ...declC, deprecated: true } }, transitions), false);

  const md = renderBeforeAfterMarkdown([
    { change: "changed", id: "ts:core:run", before: declA, after: declC, summary: "Accept union | async" },
  ]);
  assert.ok(md.includes("### Changed"));
  assert.ok(md.includes("core -> runtime"));
  assert.ok(md.includes("[function, typescript]"));
  assert.ok(md.includes("[method, typescript]"));
  assert.ok(md.includes("string \\| number"));

  const generated = JSON.parse(renderSpecChangesBlock([
    { change: "changed", id: "ts:core:run", before: declA, after: declC },
  ]));
  assert.equal(generated.version, 1);
  assert.equal(generated.changes[0].after.kind, "method");
});
