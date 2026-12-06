/** Read the API section that the spec approver will see and bind it to the full spec revision. */
import { normalizedDeliveryNotes } from "./delivery-notes.ts";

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

export type SpecificationPublicApiImpact =
  { kind: "none"; markdown: string } |
  { kind: "changed"; markdown: string; contractDigest: string };

export type AuthoredImpact = SpecificationPublicApiImpact | { kind: "pending" };

export const impactRequirements = "Public API Impact requires None. or an exact contract digest, caller-facing description, and fenced caller example";

export function readAuthoredImpact(source: string): AuthoredImpact {
  if (typeof source !== "string" || source.length > SPECIFICATION_REVIEW_MAX_BYTES ||
      new TextEncoder().encode(source).byteLength > SPECIFICATION_REVIEW_MAX_BYTES) {
    throw new Error("Specification review must be text of at most 2 MiB");
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(source)) {
    throw new Error("Specification review contains unsupported control characters");
  }
  const sections: string[][] = [];
  const prose: string[] = [];
  let foundExample = false;
  let section: string[] | undefined;
  let fence: { marker: string; length: number; example: boolean; nonempty: boolean } | undefined;
  let inComment = false;
  const lines = normalizedDeliveryNotes(source).split(/\r\n|\n|\r/u);
  // Frontmatter metadata, comments and fenced examples cannot declare review headings.
  const frontmatterEnd = lines[0]?.replace(/^\ufeff/u, "") === "---" ? lines.indexOf("---", 1) : -1;
  if (lines[0]?.replace(/^\ufeff/u, "") === "---" && frontmatterEnd < 1) throw new Error("Specification frontmatter is not closed");
  for (let line of lines.slice(frontmatterEnd + 1)) {
    if (fence) {
      section?.push(line);
      const close = fenceEnd.exec(line)?.[1];
      if (close?.[0] === fence.marker && close.length >= fence.length) {
        if (fence.example && fence.nonempty) foundExample = true;
        fence = undefined;
      } else if (line.trim() && !/^\s*(?:<[^>]+>|TODO|TBD)\s*$/iu.test(line)) fence.nonempty = true;
      continue;
    }
    const open = !inComment && fenceStart.exec(line)?.[1];
    if (open) {
      fence = { marker: open[0]!, length: open.length, example: !!section && exampleStart.test(line), nonempty: false };
      section?.push(line);
      continue;
    }
    if (inComment || line.includes("<!--")) {
      const visible: string[] = [];
      let start = 0;
      for (const token of line.matchAll(/<!--|-->/gu)) {
        if (!inComment && token[0] === "<!--") {
          visible.push(line.slice(start, token.index), " ");
          inComment = true;
        } else if (inComment && token[0] === "-->") {
          start = token.index + token[0].length;
          inComment = false;
        }
      }
      if (!inComment) visible.push(line.slice(start));
      line = visible.join("");
      if (!line.trim()) continue;
    }
    if (sectionHeading.test(line)) {
      section = undefined;
      if (publicApiHeading.test(line.trimStart())) {
        section = [];
        sections.push(section);
      }
      continue;
    }
    if (section) {
      section.push(line);
      if (line.trim()) prose.push(line.trim());
    }
  }
  if (fence) throw new Error("Specification review contains an unclosed code fence");
  if (inComment) throw new Error("Specification review contains an unclosed HTML comment");
  if (sections.length !== 1) throw new Error("Specification requires exactly one Public API Impact section");
  const body = sections[0]!.join("\n").trim();
  const markdown = `## Public API Impact\n\n${body}`;
  if (body === "None.") return { kind: "none", markdown };
  const digests = prose.filter(line => digestLabel.test(line));
  const contractDigest = digests.length === 1 ? contractLine.exec(digests[0]!)?.[1] : undefined;
  const description = prose.some(line => !digestLabel.test(line) && !/^(?:#+\s|<|TODO\b|TBD\b|None\.$)/iu.test(line));
  if (description && foundExample && digests.length === 0 &&
      !prose.some(line => noImpactLine.test(line))) return { kind: "pending" };
  if (!contractDigest || !description || !foundExample || prose.some(line => noImpactLine.test(line))) {
    throw new Error(impactRequirements);
  }
  return { kind: "changed", markdown, contractDigest };
}
