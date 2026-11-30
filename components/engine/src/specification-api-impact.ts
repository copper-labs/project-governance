/** Read the API section that the spec approver will see and bind it to the full spec revision. */
import { normalizedDeliveryNotes } from "./delivery-notes.ts";

export const SPECIFICATION_REVIEW_MAX_BYTES = 2 * 1024 * 1024;

const publicApiHeading = /^##[ \t]+Public API Impact[ \t]*#*[ \t]*$/iu;
const contractLine = /^Contract digest: `(sha256:[a-f0-9]{64})`$/u;
const fenceStart = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/u;
const fenceEnd = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/u;
const exampleStart = /^```(?!governance-)[a-z][a-z0-9_+-]*[ \t]*$/iu;
const sectionHeading = /^[ ]{0,3}#{1,2}[ \t]+/u;

export type SpecificationPublicApiImpact =
  { kind: "none"; markdown: string } |
  { kind: "changed"; markdown: string; contractDigest: string };

export function specificationPublicApiImpact(source: string): SpecificationPublicApiImpact {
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
  for (const line of lines.slice(frontmatterEnd + 1)) {
    if (fence) {
      section?.push(line);
      const close = fenceEnd.exec(line)?.[1];
      if (close?.[0] === fence.marker && close.length >= fence.length) {
        if (fence.example && fence.nonempty) foundExample = true;
        fence = undefined;
      } else if (line.trim() && !/^\s*(?:<[^>]+>|TODO|TBD)\s*$/iu.test(line)) fence.nonempty = true;
      continue;
    }
    if (inComment || /^\s*<!--/u.test(line)) {
      inComment = !line.includes("-->");
      continue;
    }
    const open = fenceStart.exec(line)?.[1];
    if (open) {
      fence = { marker: open[0]!, length: open.length, example: !!section && exampleStart.test(line), nonempty: false };
      section?.push(line);
      continue;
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
  const digests = prose.filter(line => line.startsWith("Contract digest:"));
  const contractDigest = digests.length === 1 ? contractLine.exec(digests[0]!)?.[1] : undefined;
  const description = prose.some(line => !line.startsWith("Contract digest:") && !/^(?:#+\s|<|TODO\b|TBD\b|None\.$)/iu.test(line));
  if (!contractDigest || !description || !foundExample) {
    throw new Error("Public API Impact requires None. or an exact contract digest, caller-facing description, and fenced caller example");
  }
  return { kind: "changed", markdown, contractDigest };
}
