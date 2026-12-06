/** Run one fixed client in its own process group. Only the bounded JSON reply crosses back. */
import { spawn } from "node:child_process";
import { dirname } from "node:path";
import type { Writable } from "node:stream";

export type VerificationClient = string | { source: Buffer };

export async function verificationReply(client: VerificationClient, request: {version:1; operation:"verify"|"status"|"binding"; workspace:string; candidate?:string}, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted();
  const bytes = await new Promise<Buffer>((resolve,reject) => {
    const packaged = typeof client !== "string";
    const child = spawn(packaged ? process.execPath : client, packaged ? ["--no-global-search-paths","--input-type=commonjs","-"] : [], {
      cwd: packaged ? "/" : dirname(client), env:{PATH:"/usr/bin:/bin"}, detached:true,
      stdio: packaged ? ["pipe","pipe","ignore","pipe"] : ["pipe","pipe","ignore"]
    });
    const input = child.stdin!;
    const output = child.stdout!;
    const protocol = packaged ? child.stdio[3] as Writable : input;
    const chunks: Buffer[] = [];
    let size = 0, failed = false;
    const abort = () => {
      if (failed) return;
      failed = true;
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        try { process.kill(-child.pid,"SIGKILL"); } catch { /* The group may already have closed. */ }
      }
      output.destroy(); input.destroy(); protocol.destroy();
      reject(new Error("Verification client interrupted"));
    };
    const timer = setTimeout(abort,request.operation === "verify" ? 30 * 60_000 : 30_000);
    signal?.addEventListener("abort",abort,{once:true});
    output.on("data",(chunk:Buffer) => {
      size += chunk.length;
      if (size > 512 * 1024) abort(); else chunks.push(chunk);
    });
    child.once("error",abort);
    input.once("error",abort);
    output.once("error",abort);
    child.once("close",code => {
      clearTimeout(timer); signal?.removeEventListener("abort",abort);
      if (failed || code !== 0) reject(new Error("Verification client did not complete"));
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
