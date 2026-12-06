/** An authenticated contributor's report is useful local feedback. Release gates use their own reader. */
import { sessionId } from "../../harness/src/store/location.ts";
import { join } from "node:path";
import { safeSubjectPath } from "./change-subject.ts";
import { digest, fields, identifier, requireValid } from "./verification-response.ts";
import { currentVerificationTask, permitsCheck, verificationGit } from "./verification-task.ts";
import { verificationReply } from "./verification-transport.ts";
import type { bindUserProvider } from "./verification-user-cli.ts";

type DeveloperBinding = Awaited<ReturnType<typeof bindUserProvider>>;
type Operation = "verify" | "status";

function commitId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{40}$/u.test(value) && !/^0+$/u.test(value);
}

export function developerObservation(value: unknown, binding: Pick<DeveloperBinding, "project"|"repository">,
  head: string, operation: Operation): number {
  const row = fields(value, ["version","kind","state","selection","receipt","reason"]);
  requireValid(row.version === 1 && row.kind === "developer" && typeof row.state === "string" &&
    ["passed","failed","missing","blocked","unknown"].includes(row.state));
  requireValid(row.reason === null || (typeof row.reason === "string" && row.reason.length <= 1024 &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(row.reason)));
  if (row.selection !== null) {
    const selected = fields(row.selection, ["project","repository","head","check","recipeDigest"]);
    requireValid(selected.project === binding.project && selected.repository === binding.repository &&
      commitId(head) && selected.head === head && identifier(selected.check) && digest(selected.recipeDigest));
  }
  if (row.state === "passed" || row.state === "failed") {
    const receipt = fields(row.receipt, ["id","producer","result","reportDigest","recordedAt"]);
    requireValid(row.selection !== null && identifier(receipt.id) && identifier(receipt.producer) &&
      receipt.result === row.state && digest(receipt.reportDigest) && typeof receipt.recordedAt === "string" &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(receipt.recordedAt) &&
      new Date(receipt.recordedAt).toISOString() === receipt.recordedAt);
    return operation === "status" || row.state === "passed" ? 0 : 1;
  }
  requireValid(row.receipt === null && (row.state !== "missing" || row.selection !== null));
  return operation === "status" && row.state === "missing" ? 0 : 1;
}

function report(state: "blocked" | "unknown", reason: string) {
  console.log(JSON.stringify({version:1,kind:"developer",state,selection:null,receipt:null,reason}));
  return 1;
}

function checkTaskScope(workspace: string, head: string) {
  // A direct contributor invocation has no chat task. Named sessions must use their bound task.
  if (!sessionId()) return;
  const task = currentVerificationTask(workspace);
  if (permitsCheck(task, workspace, [workspace])) return;
  const changed = verificationGit(workspace,
    ["diff-tree","--root","-m","-r","--no-renames","--no-commit-id","--name-only","-z",head,"--"]);
  if (!changed.endsWith("\0")) throw new Error("No scoped paths");
  const paths = changed.slice(0,-1).split("\0").map(name => join(workspace,safeSubjectPath(name)));
  if (!permitsCheck(task,workspace,paths)) throw new Error("Check exceeds task scope");
}

export async function developerVerification(binding: DeveloperBinding, workspace: string, operation: Operation,
  candidate?: string, signal?: AbortSignal) {
  let head: string;
  try {
    head = candidate ?? verificationGit(workspace, ["rev-parse","--verify","HEAD^{commit}"]).trim();
    if (!commitId(head)) return report("blocked","Use a full commit ID for developer verification.");
    if (operation === "verify") {
      if (candidate && candidate !== verificationGit(workspace, ["rev-parse","--verify","HEAD^{commit}"]).trim())
        return report("blocked","Run verify from the selected commit or inspect its receipt with verify status.");
      checkTaskScope(workspace,head);
    }
  } catch { return report("blocked","Check the committed HEAD and the current session's task scope."); }
  try {
    const request = {version:1,operation:operation === "verify" ? "developer-verify" : "developer-status",workspace,head} as const;
    const value = await verificationReply(binding.executable,request,signal);
    const code = developerObservation(value,binding,head,operation);
    console.log(JSON.stringify(value));
    return code;
  } catch {
    return report("unknown",`Could not confirm the developer receipt. Run verify status --candidate ${head}.`);
  }
}
