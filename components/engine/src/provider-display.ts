import { digest } from "./core.ts";

/** Only explicitly public labels may reach host history, process listings or sidebar sync. */
export function isDisplayTitle(value: unknown): value is string {
  return typeof value === "string" && Buffer.byteLength(value) <= 96 && value.trim() === value && !/\p{Default_Ignorable_Code_Point}/u.test(value) &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,:'’()&+_–-]*$/u.test(value);
}

export function jobDisplayTitle(id: string, value?: unknown): string {
  if (value === undefined) return "Delegated work " + digest(id).slice(7, 15);
  if (!isDisplayTitle(value)) throw new Error("Supply a short display-safe job title");
  return value;
}
