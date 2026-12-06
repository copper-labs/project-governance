/** Validate the service observation before exposing it to either a human or an agent. */
import { object } from "./core.ts";

type Operation = "verify" | "status";
export type VerificationEnvironment = "qualified" | "rehearsal";
export interface VerificationProject { project: string; environment: VerificationEnvironment }
export function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_./:@+=-]{0,511}$/u.test(value);
}
/** Service-assigned object versions are opaque. Preserve their exact text for receipt matching. */
function validObjectVersion(value: unknown): boolean {
  return value === null || (typeof value === "string" && value.length > 0 &&
    Buffer.byteLength(value, "utf8") <= 1024 && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value));
}
const commit = (v: unknown) => typeof v === "string" && !/^0+$/u.test(v) && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(v);
export const digest = (v: unknown) => typeof v === "string" && /^sha256:[a-f0-9]{64}$/u.test(v);
const prose = (v: unknown) => v === null || (typeof v === "string" && v.length <= 1024 && !/[\p{Cc}\p{Cf}]/u.test(v));
export function fields(value: unknown, keys: string[]) {
  const record = object(value,"verification record");
  if (Object.keys(record).length !== keys.length || keys.some(k => !Object.hasOwn(record,k))) throw new Error("Invalid verification fields");
  return record;
}
export function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid verification observation");
}
export function verifyObservation(value: unknown, binding: VerificationProject, operation: Operation,
  candidate: string | undefined, head: string | null): number {
  const r = fields(value, ["version","state","environment","current","selection","checks","reason","next"]);
  requireValid(r.version === 1 && typeof r.state === "string" && ["accepted","pending","failed","conflict","blocked","unknown","superseded"].includes(r.state)
    && (r.environment === binding.environment || r.environment === "unknown") && [true,false,null].some(v => v === r.current)
    && prose(r.reason) && prose(r.next) && Array.isArray(r.checks) && r.checks.length <= 4096);
  const selection = r.selection === null ? null : fields(r.selection,["project","candidate","base","head","tested","planDigest"]);
  if (selection) requireValid(selection.project === binding.project && identifier(selection.candidate)
    && (!candidate || candidate === selection.candidate) && commit(selection.base) && commit(selection.head)
    && commit(selection.tested) && digest(selection.planDigest));
  const seen = new Set<string>();
  for (const entry of r.checks) {
    const row = fields(entry,["id","state","receipt"]);
    requireValid(selection && identifier(row.id) && !seen.has(row.id)
      && typeof row.state === "string" && ["accepted","missing","claimed","pending","failed","conflict","unknown"].includes(row.state));
    seen.add(row.id);
    if (row.receipt !== null) {
      const receipt = fields(row.receipt,["id","producer","reportDigest","objectVersion"]);
      requireValid(identifier(receipt.id) && identifier(receipt.producer) && digest(receipt.reportDigest)
        && validObjectVersion(receipt.objectVersion));
    }
    requireValid(row.state !== "accepted" || row.receipt !== null);
    requireValid(r.state !== "accepted" || row.state === "accepted");
  }
  if (r.state === "superseded") requireValid(r.current === false);
  if (r.state === "accepted") requireValid(selection && seen.size > 0);
  if (!selection || r.environment === "unknown" || ["unknown","blocked"].includes(r.state)) return 1;
  if (operation === "status") return candidate || r.current === true && selection.head === head ? 0 : 1;
  if (r.state === "accepted" && r.current === true) requireValid(selection.head === head);
  return r.state === "accepted" && r.current === true && r.environment === "qualified" && selection.head === head ? 0 : 1;
}
