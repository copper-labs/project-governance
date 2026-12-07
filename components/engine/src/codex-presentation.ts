import { isDisplayTitle } from "./provider-display.ts";

const NAME = "governance-name", LIST = "governance-sections", MOVE = "governance-move";
const SECTION = "Delegated work";

/** Optional presentation replies have their own correlation and never gate a turn. */
export class CodexPresentation {
  private pending = new Set<string>();
  private threadId?: string;

  begin(threadId: string, title: string) {
    if (!isDisplayTitle(title)) return [];
    this.threadId = threadId;
    this.pending.add(NAME); this.pending.add(LIST);
    return [
      { id: NAME, method: "thread/name/set", params: { threadId, name: title } },
      { id: LIST, method: "threadSection/list", params: { limit: 100 } },
    ];
  }

  response(item: Record<string, unknown>): Record<string, unknown>[] | undefined {
    if (typeof item.id !== "string" || !this.pending.delete(item.id)) return undefined;
    if (item.id !== LIST || item.error || !this.threadId) return [];
    const result = item.result as { data?: unknown; nextCursor?: unknown } | null;
    if (!Array.isArray(result?.data) || result.nextCursor != null || result.data.length > 100) return [];
    const matches = result.data.filter(section => section?.name === SECTION);
    const id = matches[0]?.id;
    if (matches.length !== 1 || typeof id !== "string" || !id || id.length > 256) return [];
    this.pending.add(MOVE);
    return [{ id: MOVE, method: "thread/section/move", params: { threadId: this.threadId, sectionId: id } }];
  }
}
