/** One private stdio connection to the bundled Mnemos evidence owner. The graph port has no native IDs. */
import { spawn, type ChildProcessByStdio } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import type { Readable, Writable } from "node:stream";
import { fileDigest, object } from "./core.ts";

const maximumFrame = 2 * 1024 * 1024;
type Owner = ChildProcessByStdio<Writable, Readable, null>;
export interface MnemosDraft { id: string; type: string; index: string; value: string }
export interface MnemosRecord { draft: MnemosDraft; revision: number }
export interface MnemosCheckpoint { slot: string; token?: string; value: string }
export type MnemosOperation =
  | { operation: "checkpoint"; slot: string }
  | { operation: "record"; record: string }
  | ({ operation: "query"; type: string; limit: number; cursor?: string } & ({ index: string } | { indexes: string[] }))
  | { operation: "commit"; retry: string; drafts: MnemosDraft[]; checkpoints: MnemosCheckpoint[];
      removals: { id: string; revision: number }[] };
export interface MnemosReply {
  state: "ok" | "absent" | "refused";
  code?: string;
  checkpoint?: MnemosCheckpoint;
  records?: MnemosRecord[];
  cursor?: string;
  commit?: string;
}
export interface MnemosOwnerArtifact { executable: string; digest: string; installation: string }

/** Disconnecting an evidence owner cannot establish whether an interrupted commit took effect. */
export class MnemosConnectionLost extends Error {}
export class MnemosOwnerRefused extends Error {}
const unavailable = () => new MnemosConnectionLost("mnemos-owner-connection-lost");

async function* frames(stream: Readable) {
  let fragments: Buffer[] = [], bytes = 0;
  for await (const segment of stream) {
    let chunk = Buffer.from(segment);
    while (chunk.length) {
      const newline = chunk.indexOf(10);
      const part = newline < 0 ? chunk : chunk.subarray(0, newline);
      bytes += part.length;
      if (bytes > maximumFrame) throw unavailable();
      fragments.push(part);
      if (newline < 0) break;
      yield object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(fragments, bytes))));
      fragments = [];
      bytes = 0;
      chunk = chunk.subarray(newline + 1);
    }
  }
  if (bytes) throw unavailable();
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(unavailable());
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).then(
      () => signal.removeEventListener("abort", abort),
      () => signal.removeEventListener("abort", abort),
    );
    if (signal.aborted) abort();
  });
}

export class MnemosEvidenceClient {
  #process: Owner;
  #frames: ReturnType<typeof frames>;
  #closed: Promise<void>;
  #tail = Promise.resolve();
  #closing = false;
  #ended = false;

  private constructor(process: Owner) {
    this.#process = process;
    this.#frames = frames(process.stdout);
    this.#closed = new Promise(resolve => process.once("close", () => { this.#ended = true; resolve(); }));
    process.once("error", () => { this.#ended = true; });
    process.stdin.on("error", () => { this.disconnect(); });
  }

  static async open(artifact: MnemosOwnerArtifact, signal: AbortSignal): Promise<MnemosEvidenceClient> {
    if (signal.aborted) throw unavailable();
    if (realpathSync(artifact.executable) !== artifact.executable ||
        !lstatSync(artifact.executable).isFile() || fileDigest(artifact.executable) !== artifact.digest ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(artifact.installation))
      throw new Error("mnemos-owner-artifact-mismatch");
    const process = spawn(artifact.executable, [artifact.installation], {
      stdio: ["pipe", "pipe", "ignore"], env: { PATH: "/usr/bin:/bin", LANG: "en_US.UTF-8" },
    });
    const client = new MnemosEvidenceClient(process);
    try {
      const hello = await client.receive(signal);
      if (hello.id !== undefined) throw unavailable();
      if (hello.state === "refused") throw new MnemosOwnerRefused(String(hello.code));
      if (hello.state !== "ready") throw unavailable();
      return client;
    } catch (error) { client.disconnect(); throw error; }
  }

  private async receive(signal: AbortSignal) {
    const next = await abortable(this.#frames.next(), signal);
    if (next.done || next.value.version !== 1) throw unavailable();
    return next.value;
  }

  async request(project: string, operation: MnemosOperation, signal: AbortSignal): Promise<MnemosReply> {
    if (this.#closing || this.#ended || signal.aborted) throw unavailable();
    const id = randomUUID(), frame = JSON.stringify({ ...operation, version: 1, id, project }) + "\n";
    if (Buffer.byteLength(frame) > maximumFrame) throw new Error("mnemos-owner-request-bound");
    const execution = this.#tail.then(async () => {
      if (this.#ended || signal.aborted) throw unavailable();
      let reply: Record<string, unknown>;
      try {
        this.#process.stdin.write(frame);
        // The response stream stays ordered when an individual caller withdraws.
        reply = await this.receive(AbortSignal.timeout(30000));
        if (reply.id !== id || !["ok", "absent", "refused", "unknown"].includes(String(reply.state))) throw unavailable();
      } catch {
        this.disconnect();
        throw unavailable();
      }
      if (reply.state === "unknown") throw unavailable();
      return reply as unknown as MnemosReply;
    });
    this.#tail = execution.then(() => {}, () => {});
    return abortable(execution, signal);
  }

  async close() {
    this.#closing = true;
    try {
      await abortable(this.#tail, AbortSignal.timeout(3000));
      if (!this.#ended) this.#process.stdin.end();
      await abortable(this.#closed, AbortSignal.timeout(3000));
    } catch {
      this.#ended = true;
      this.#process.kill("SIGKILL");
      await abortable(this.#closed, AbortSignal.timeout(3000));
    }
  }

  private disconnect() {
    if (this.#ended) return;
    this.#ended = true;
    this.#process.stdin.destroy();
    this.#process.kill("SIGTERM");
  }
}
