/** Operator and agent CLI helpers for chat-ready Before/After tables and normalized governance-api-changes generation. */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import { resolveChangeScope, ValidationSubject } from "./change-subject.ts";
import {
  PUBLIC_API_POLICY_PATH,
  PUBLIC_API_POLICY_SYMBOL_ID,
  declarationsEqual,
  diffPublicApiManifests,
  parsePublicApiManifest,
  parsePublicApiPolicy,
  stripId,
  synthesizePolicySymbol,
  type PublicApiDiffEntry,
} from "./public-api-manifest.ts";
import {
  isDiffCovered,
  matchingDraftSpecs,
  parseSpecificationApiState,
  renderBeforeAfterMarkdown,
  renderSpecChangesBlock,
  type EligibleTransition,
} from "./public-api-review.ts";
import { readAuthoredImpact } from "./specification-authored-impact.ts";

export interface ApiReviewCliResult {
  exitCode: number;
  output: string;
}

function collectMarkdownFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) collectMarkdownFiles(full, out);
    else if (st.isFile() && name.toLowerCase().endsWith(".md")) out.push(full);
  }
  return out;
}

function readTransitionsFromDirectory(specDir: string): { eligible: EligibleTransition[]; drafts: EligibleTransition[] } {
  const eligible: EligibleTransition[] = [];
  const drafts: EligibleTransition[] = [];
  for (const file of collectMarkdownFiles(specDir)) {
    const source = readFileSync(file, "utf8");
    const state = parseSpecificationApiState(source);
    if (!state.isSpec || !state.changes.length) continue;
    if (state.status === "approved") {
      for (const change of state.changes) eligible.push({ specPath: file, change });
    } else if (state.status === "draft") {
      for (const change of state.changes) drafts.push({ specPath: file, change });
    }
  }
  return { eligible, drafts };
}

function runSpecSubcommand(args: string[], cwd: string): ApiReviewCliResult {
  const { values, positionals } = parseArgs({
    args,
    strict: true,
    allowPositionals: false,
    options: {
      spec: { type: "string" },
      format: { type: "string", default: "markdown" },
    },
  });
  if (positionals.length || !values.spec) throw new Error("api-review spec requires --spec <path>");
  if (!["markdown", "json"].includes(values.format)) throw new Error("api-review spec --format must be markdown or json");
  const specPath = resolve(cwd, values.spec);
  const impact = readAuthoredImpact(readFileSync(specPath, "utf8"));
  if (impact.kind === "none") {
    return {
      exitCode: 0,
      output: values.format === "json"
        ? JSON.stringify({ version: 1, spec: values.spec, kind: "none", changes: [] }, null, 2)
        : "No public API changes.",
    };
  }
  if (impact.kind === "structured") {
    return {
      exitCode: 0,
      output: values.format === "json"
        ? JSON.stringify({ version: 1, spec: values.spec, kind: "structured", changes: impact.changes }, null, 2)
        : renderBeforeAfterMarkdown(impact.changes),
    };
  }
  throw new Error(`Specification ${values.spec} does not declare a structured governance-api-changes block (status: ${impact.kind})`);
}

function diffFromGitRef(cwd: string, baseRef: string, policyPath: string): PublicApiDiffEntry[] {
  const scope = resolveChangeScope(cwd, { baseRef });
  const subject = new ValidationSubject(cwd, scope);
  const currentPolicy = parsePublicApiPolicy(parse(new TextDecoder("utf-8", { fatal: true }).decode(subject.read(policyPath))), policyPath);
  const basePolicy = subject.baseSource(policyPath)
    ? parsePublicApiPolicy(parse(new TextDecoder("utf-8", { fatal: true }).decode(subject.readBase(policyPath))), `base:${policyPath}`)
    : null;
  const currentManifest = parsePublicApiManifest(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(subject.read(currentPolicy.manifest))),
    currentPolicy.manifest,
  );
  const baseManifest = basePolicy && subject.baseSource(basePolicy.manifest)
    ? parsePublicApiManifest(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(subject.readBase(basePolicy.manifest))), `base:${basePolicy.manifest}`)
    : { schemaVersion: 1 as const, symbols: [] };
  const entries = diffPublicApiManifests(baseManifest, currentManifest);
  if (basePolicy) {
    const baseSym = synthesizePolicySymbol(basePolicy, path => subject.readBase(path));
    const currentSym = synthesizePolicySymbol(currentPolicy, path => subject.read(path));
    if (!declarationsEqual(stripId(baseSym), stripId(currentSym))) {
      entries.push({
        change: "changed",
        id: PUBLIC_API_POLICY_SYMBOL_ID,
        before: stripId(baseSym),
        after: stripId(currentSym),
      });
    }
  }
  return entries;
}

function runDiffSubcommand(args: string[], cwd: string): ApiReviewCliResult {
  const { values, positionals } = parseArgs({
    args,
    strict: true,
    allowPositionals: false,
    options: {
      base: { type: "string" },
      current: { type: "string" },
      "base-ref": { type: "string" },
      policy: { type: "string" },
      "spec-dir": { type: "string" },
      format: { type: "string", default: "markdown" },
    },
  });
  if (positionals.length) throw new Error("Unexpected arguments for api-review diff");
  if (!["markdown", "json", "spec"].includes(values.format)) {
    throw new Error("api-review diff --format must be markdown, json, or spec");
  }
  const fileMode = Boolean(values.base || values.current);
  const gitMode = Boolean(values["base-ref"]);
  if (fileMode === gitMode) {
    throw new Error("api-review diff requires either (--base <path> and --current <path>) or --base-ref <ref>");
  }
  let entries: PublicApiDiffEntry[];
  if (fileMode) {
    if (!values.base || !values.current) throw new Error("api-review diff requires both --base and --current");
    if (values.policy) throw new Error("api-review diff --policy requires --base-ref mode and cannot combine with --base/--current");
    const baseManifest = parsePublicApiManifest(JSON.parse(readFileSync(resolve(cwd, values.base), "utf8")), values.base);
    const currentManifest = parsePublicApiManifest(JSON.parse(readFileSync(resolve(cwd, values.current), "utf8")), values.current);
    entries = diffPublicApiManifests(baseManifest, currentManifest);
  } else {
    entries = diffFromGitRef(cwd, values["base-ref"]!, values.policy ?? PUBLIC_API_POLICY_PATH);
  }
  if (values.format === "spec") return { exitCode: 0, output: renderSpecChangesBlock(entries) };
  if (values.format === "markdown") return { exitCode: 0, output: renderBeforeAfterMarkdown(entries) };
  const coverage = values["spec-dir"] ? readTransitionsFromDirectory(resolve(cwd, values["spec-dir"])) : null;
  const jsonEntries = entries.map(entry => ({
    ...entry,
    ...(coverage ? { covered: isDiffCovered(entry, coverage.eligible), draftSpecs: matchingDraftSpecs(entry, coverage.drafts) } : {}),
  }));
  return { exitCode: 0, output: JSON.stringify({ version: 1, diagnostic: true, changes: jsonEntries }, null, 2) };
}

export function apiReviewCommand(args: string[], cwd: string): ApiReviewCliResult {
  const subcommand = args[0];
  if (subcommand === "spec") return runSpecSubcommand(args.slice(1), cwd);
  if (subcommand === "diff") return runDiffSubcommand(args.slice(1), cwd);
  throw new Error("api-review requires subcommand: spec or diff");
}
