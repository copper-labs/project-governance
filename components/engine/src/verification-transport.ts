/** Run one fixed client in its own process group. Only the bounded JSON reply crosses back. */
import { spawn } from "node:child_process";
import { dirname } from "node:path";

export async function verificationReply(executable: string, request: {version:1; operation:"verify"|"status"; workspace:string; candidate?:string}, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted();
  const bytes = await new Promise<Buffer>((resolve,reject) => {
    const child = spawn(executable,[],{cwd:dirname(executable),env:{PATH:"/usr/bin:/bin"},detached:true,stdio:["pipe","pipe","ignore"]});
    const chunks: Buffer[] = [];
    let size = 0, failed = false;
    const abort = () => {
      if (failed) return;
      failed = true;
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        try { process.kill(-child.pid,"SIGKILL"); } catch { /* The group may already have closed. */ }
      }
      child.stdout.destroy(); child.stdin.destroy();
      reject(new Error("Verification client interrupted"));
    };
    const timer = setTimeout(abort,request.operation === "status" ? 30_000 : 30 * 60_000);
    signal?.addEventListener("abort",abort,{once:true});
    child.stdout.on("data",(chunk:Buffer) => {
      size += chunk.length;
      if (size > 512 * 1024) abort(); else chunks.push(chunk);
    });
    child.once("error",abort);
    child.stdin.once("error",abort);
    child.stdout.once("error",abort);
    child.once("close",code => {
      clearTimeout(timer); signal?.removeEventListener("abort",abort);
      if (failed || code !== 0) reject(new Error("Verification client did not complete"));
      else resolve(Buffer.concat(chunks));
    });
    if (signal?.aborted) abort(); else child.stdin.end(JSON.stringify(request));
  });
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
