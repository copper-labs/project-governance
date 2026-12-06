/** Verify the human-visible API section and its staged documentation boundary. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ValidationSubject, resolveChangeScope } from "../src/change-subject.ts";
import { checkDocumentation } from "../src/documentation.ts";
import { specificationPublicApiImpact } from "../src/specification-api-impact.ts";

const digest = "sha256:" + "a".repeat(64);
const heading = "## Public API Impact\n\n";
const input = heading + "Contract digest: `" + digest + "`\n\n" +
  "Callers can now pass a server timeout.\n\n```ts\nrequest({ timeout: 200 });\n```\n";

test("copying the actual specification template cannot declare API impact by default", () => {
  const template = readFileSync(new URL(
    "../../../src/project_governance_runtime/assets/skills/resources/specification-template.md", import.meta.url,
  ), "utf8");
  assert.throws(() => specificationPublicApiImpact(template), /caller-facing description/);
  const replaceImpact = (section: string) => template.replace(
    /^## Public API Impact\n[\s\S]*?(?=^## )/mu, section + "\n\n",
  );
  assert.equal(specificationPublicApiImpact(replaceImpact(heading + "None.")).kind, "none");
  assert.equal(specificationPublicApiImpact(replaceImpact(input)).kind, "changed");
  assert.throws(() => specificationPublicApiImpact(
    template.replace(/^## Failure Cases/mu, input.split("\n\n").slice(1).join("\n\n")
      .replace("Callers can now pass a server timeout.\n\n", "") + "\n## Failure Cases"),
  ), /caller-facing description/);
});

test("traceable API changes state a digest, caller-visible behavior and an example", () => {
  assert.deepEqual(specificationPublicApiImpact(input), {
    kind: "changed", markdown: input.trimEnd(), contractDigest: digest,
  });
  assert.deepEqual(specificationPublicApiImpact(heading + "None.\n"),
    { kind: "none", markdown: heading + "None." });
  assert.throws(() => specificationPublicApiImpact("x".repeat(2 * 1024 * 1024 + 1)), /at most 2 MiB/);
  assert.throws(() => specificationPublicApiImpact(input + "\u202e"), /unsupported control characters/);
  for (const bad of [
    input.replace("Callers can now pass a server timeout.", "<Describe the change>"),
    input.replace("request({ timeout: 200 });", "TODO"),
    input.replace(digest, "bad-digest"),
    input.replace("```ts", "```governance-spec"),
    input.replace("Callers", "Contract digest: `" + digest + "`\n\nCallers"),
  ]) assert.throws(() => specificationPublicApiImpact(bad), /caller-facing description/);
});

test("ambiguous declarations and comment-hidden review sections are refused", () => {
  for (const extra of ["contract digest: x", "- Contract digest: x", "**Contract digest:** x",
    "> contract_digest: x", "Contract  digest: x", "none.", "NONE."]) {
    assert.throws(() => specificationPublicApiImpact(input.replace("Callers can", extra + "\nCallers can")));
  }
  for (const prefix of ["Intro <!--", "<!-- closed --> <!--"]) {
    assert.throws(() => specificationPublicApiImpact(prefix + "\n" + input + "\n-->"), /exactly one/);
  }
  assert.throws(() => specificationPublicApiImpact(input + "\n<!-- closed --> <!-- unclosed"), /unclosed HTML/);
});

test("an unfinished example or comment cannot swallow the rest of an approval", () => {
  assert.throws(() => specificationPublicApiImpact(input + "\n```ts\nmore();"), /unclosed code fence/);
  assert.throws(() => specificationPublicApiImpact(input + "\n<!-- pending"), /unclosed HTML comment/);
});

test("a duplicate or hidden heading cannot supply the approved API section", () => {
  for (const bad of [
    input + "\n" + heading + "None.\n",
    "<!--\n" + input + "\n-->",
    "<!-- governance:notes commentary -->\n" + input + "\n<!-- /governance:notes commentary -->\n",
    "````markdown\n" + input + "\n````\n",
  ]) assert.throws(() => specificationPublicApiImpact(bad), /exactly one Public API Impact section/);
});

test("ordinary staged documentation checks require API impact for modified specs", () => {
  const root = mkdtempSync(join(tmpdir(), "governed-spec-api-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  const doc = join(root, "docs", "spec.md");
  const source = "---\nid: spec.sample\ntitle: Sample\ntype: spec\nstatus: draft\nowner: fixture\n" +
    "created: 2026-11-30\nupdated: 2026-11-30\nsummary: Valid fixture\n---\n\n# Sample\n";
  const check = () => {
    const scope = resolveChangeScope(root, { staged: true });
    return checkDocumentation(new ValidationSubject(root, scope), scope);
  };
  try {
    git("init", "-q");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    mkdirSync(join(root, "docs"));
    writeFileSync(doc, source);
    git("add", ".");
    git("commit", "-qm", "legacy fixture");
    writeFileSync(doc, source + "\nA changed spec.\n");
    git("add", "docs/spec.md");
    writeFileSync(doc, source + "\n" + input);
    assert.ok(check().findings.some(row => String(row.message).includes("exactly one Public API Impact section")));
    git("add", "docs/spec.md");
    assert.equal(check().status, "passed");

    const draft = source + "\n" + input.replace("Contract digest: `" + digest + "`", "");
    const stage = (content: string) => { writeFileSync(doc, content); git("add", "docs/spec.md"); };
    stage(draft);
    assert.equal(check().status, "passed", "a pending contract can be authored as a draft");
    stage(draft.replace("Callers can now", "Contract digest will be bound after extraction. Callers can now"));
    assert.equal(check().status, "passed");
    assert.throws(() => specificationPublicApiImpact(draft), /exact contract digest/);
    for (const invalid of [
      draft.replace("status: draft", "status: approved"),
      draft.replace("Callers can", "- Contract digest: invalid\nCallers can"),
      draft.replace("Callers can", "NONE.\nCallers can"),
      draft.replace("request({ timeout: 200 });", "TODO"),
      draft.replace("Callers can now pass a server timeout.", "TODO"),
      input.replace(digest, "invalid"),
    ]) {
      stage(invalid.startsWith("---") ? invalid : source + "\n" + invalid);
      assert.ok(check().findings.some(row => String(row.message).includes("Public API Impact requires")));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
