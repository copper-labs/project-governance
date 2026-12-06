/** Run one fixed client in its own process group. Only the bounded JSON reply crosses back. */
import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { dirname } from "node:path";
import type { Writable } from "node:stream";

export type VerificationClient = string | { source: Buffer; checkout?: { dev: bigint; ino: bigint } };

type VerificationRequest = {version:1;workspace:string} & (
  {operation:"verify"|"status"|"binding";candidate?:string} |
  {operation:"developer-verify"|"developer-status";head:string}
);

export async function verificationReply(client: VerificationClient, request: VerificationRequest, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted();
  if (typeof client !== "string" && client.checkout) {
    const current = statSync(request.workspace, {bigint:true});
    if (current.dev !== client.checkout.dev || current.ino !== client.checkout.ino)
      throw new Error("Verification checkout changed");
  }
  const bytes = await new Promise<Buffer>((resolve,reject) => {
    const packaged = typeof client !== "string";
    const foregroundCheck = request.operation === "developer-verify";
    const child = spawn(packaged ? process.execPath : client, packaged ? ["--disable-sigusr1","--no-addons","--no-global-search-paths","--input-type=commonjs","-"] : [], {
      cwd: packaged ? "/" : dirname(client), env:{PATH:"/usr/bin:/bin"}, detached:true,
      stdio: packaged ? ["pipe","pipe",foregroundCheck ? "inherit" : "ignore","pipe"] : ["pipe","pipe","ignore"]
    });
    const input = child.stdin!;
    const output = child.stdout!;
    const protocol = packaged ? child.stdio[3] as Writable : input;
    const chunks: Buffer[] = [];
    let size = 0, failed = false, closed = false;
    let teardown: NodeJS.Timeout | undefined;
    const interrupted = () => reject(new Error("Verification client interrupted"));
    const abort = () => {
      if (failed) return;
      failed = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (child.pid && !closed) {
        try { process.kill(-child.pid,"SIGKILL"); } catch { /* The group may already have closed. */ }
      }
      output.destroy(); input.destroy();
      if (packaged) protocol.destroy();
      teardown = setTimeout(interrupted, 2000);
    };
    const timer = setTimeout(abort,(foregroundCheck || request.operation === "verify") ? 30 * 60_000 : 30_000);
    signal?.addEventListener("abort",abort,{once:true});
    output.on("data",(chunk:Buffer) => {
      size += chunk.length;
      if (size > 512 * 1024) abort(); else chunks.push(chunk);
    });
    child.once("error",abort);
    input.once("error",abort);
    output.once("error",abort);
    child.once("close",code => {
      closed = true;
      clearTimeout(timer); signal?.removeEventListener("abort",abort);
      clearTimeout(teardown);
      if (failed) interrupted();
      else if (code !== 0) reject(new Error("Verification client did not complete"));
      else resolve(Buffer.concat(chunks));
    });
    if (packaged) protocol.once("error",abort);
    if (signal?.aborted) abort();
    else {
      protocol.end(JSON.stringify(request));
      if (packaged) input.end(client.source);
    }
  });
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
