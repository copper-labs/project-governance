import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { text } from "./core.ts";
import { providerBinding, type NativeProvider } from "./provider-binding.ts";
import { claudeCommand } from "./claude-command.ts";
import { geminiCommand, geminiInput } from "./gemini-command.ts";
import type { CommandRequest } from "./process-owner.ts";
import { resourceRegistryPath } from "./resources.ts";
import { workspaceClaim } from "./workspace-claims.ts";
import { providerAssignment, type ProviderAssignment } from "./provider-assignment.ts";
import type { ProviderGuard } from "./provider-guard.ts";

/** Retain a native worker's tool stream independently of its bounded public completion summary. */
export const DEFAULT_PROVIDER_OUTPUT_LIMIT = 4 * 1024 * 1024;
export function providerOutputRetention(outputLimit?: number) {
  const limitBytes = outputLimit === undefined ? DEFAULT_PROVIDER_OUTPUT_LIMIT : outputLimit;
  if (!Number.isSafeInteger(limitBytes) || limitBytes < 1 || limitBytes > 64 * 1024 * 1024) throw new Error("Invalid provider output limit");
  return { limitBytes, source: outputLimit === undefined ? "default" : "explicit", scope: "whole-native-stream",
    summary: "separately-bounded", warning: limitBytes < 64 * 1024 ? "small-worker-stream-allowance" : null };
}

/** Plan native transport only. The job admission layer must establish assignment authority and workspace claims. */
export function providerCommand(request: {
  id: string; provider: NativeProvider; workspace: string; additionalRoots?: string[];
  prompt: string; model?: string; effort?: string; executable?: string; config?: string;
  promptOnly?: true;
  subscriptionIdentity?: string;
  approvalFile?: { path: string; digest: string };
  conversationId?: string; requiredTools?: string[]; deadlineMs: number; outputLimit?: number;
  access?: "reader" | "writer" | "exclusive"; registry?: string;
  idleTimeoutMs?: number;
  assignment?: { role: string; constraints: string; context: string };
}, directory: string, guard?: ProviderGuard): Omit<CommandRequest, "version" | "ownerDigest"> {
  text(request.id, "provider job id", 256);
  text(request.prompt, "provider assignment", 500000);
  if (Buffer.byteLength(request.prompt) > 500000) throw new Error("Provider assignment exceeds 500 KB");
  if (!Number.isSafeInteger(request.deadlineMs) || request.deadlineMs < 0 || request.deadlineMs > 604800000) throw new Error("Invalid provider deadline");
  if (request.idleTimeoutMs !== undefined && (!Number.isSafeInteger(request.idleTimeoutMs) || request.idleTimeoutMs < 0 || request.idleTimeoutMs > 604800000)) throw new Error("Invalid provider idle timeout");
  const outputRetention = providerOutputRetention(request.outputLimit);
  const canonicalDirectory = (path: string) => {
    const canonical = realpathSync(text(path, "provider workspace"));
    if (!statSync(canonical).isDirectory()) throw new Error("Provider workspace must be a directory");
    return canonical;
  };
  const workspace = canonicalDirectory(request.workspace);
  if (request.additionalRoots && (!Array.isArray(request.additionalRoots) || request.additionalRoots.length > 64)) throw new Error("Too many provider workspace roots");
  const additionalRoots = [...new Set((request.additionalRoots ?? []).map(canonicalDirectory))].filter(root => root !== workspace);
  const requiredTools = request.requiredTools ?? [];
  if (!Array.isArray(requiredTools) || requiredTools.length > 128) throw new Error("Invalid required provider tools");
  for (const tool of requiredTools) text(tool, "required provider tool", 256);
  if (request.promptOnly !== undefined) {
    const folder = lstatSync(request.workspace);
    if (request.promptOnly !== true || !guard || request.provider !== "claude" || request.access !== "reader" ||
        request.conversationId || additionalRoots.length || requiredTools.length || !request.assignment ||
        request.workspace !== workspace || !folder.isDirectory() || folder.uid !== process.getuid?.() ||
        (folder.mode & 0o077) !== 0 || readdirSync(workspace).length)
      throw new Error("A prompt-only assignment requires an empty private worker workspace and no tools or session");
  }
  if (request.subscriptionIdentity !== undefined &&
      (request.promptOnly !== true || !/^sha256:[a-f0-9]{64}$/u.test(request.subscriptionIdentity)))
    throw new Error("A stable subscription identity requires guarded prompt-only work");
  const binding = providerBinding(request.provider, request);
  const session = request.conversationId === undefined ? {} : { conversationId: text(request.conversationId, "provider conversation", 256) };
  if (session.conversationId?.startsWith("-")) throw new Error("Invalid provider conversation");
  if (guard && (request.provider !== "claude" || request.access !== "reader" || requiredTools.some(tool =>
    !guard.tools.includes(tool === "read" ? "Read" : tool)))) throw new Error("Assignment is incompatible with guarded read tools");
  const common = { executable: binding.backend, ...(request.promptOnly ? { promptOnly: true as const } : {}), model: binding.model, effort: binding.effort, additionalRoots, ...session, ...(guard ? { guard } : {}) };
  // Codex's full-access session receives authorized roots in its assignment, not a native CLI flag.
  if (request.provider === "codex" && additionalRoots.length && !request.assignment) throw new Error("Codex additional roots require a structured assignment");
  const argv = request.provider === "claude" ? claudeCommand(common)
    : request.provider === "gemini" ? geminiCommand({ ...common, workspace, timeoutSeconds: request.deadlineMs / 1000 }, resolve(directory))
    : [binding.backend, "app-server", "--stdio"];
  const assignment: ProviderAssignment | undefined = request.assignment ? { ...request.assignment,
    task: request.prompt, workspace, additionalRoots, requiredTools: [...new Set(requiredTools)], access: request.access ?? "exclusive" } : undefined;
  const prompt = request.promptOnly && assignment
    ? JSON.stringify({ task: assignment.task, role: text(assignment.role, "role", 256), constraints: assignment.constraints, evidence: assignment.context })
    : assignment ? providerAssignment(assignment) : request.prompt;
  if (request.promptOnly && (typeof assignment?.constraints !== "string" || typeof assignment?.context !== "string" ||
      Buffer.byteLength(prompt) > 64 * 1024)) throw new Error("Prompt-only input exceeds the approved packet envelope");
  return {
    id: request.id, operation: { argv, cwd: workspace, env: { ...guard?.environment }, expectedExitCodes: [0], effect: "local" },
    deadlineMs: request.deadlineMs, outputLimit: outputRetention.limitBytes,
    ...(request.idleTimeoutMs !== undefined ? { idleTimeoutMs: request.idleTimeoutMs } : {}),
    stdin: request.provider === "gemini" ? geminiInput(prompt) : prompt,
    ...(assignment ? { assignment } : {}),
    provider: { kind: request.provider, model: binding.model, effort: binding.effort, ...session, requiredTools: [...new Set(requiredTools)], additionalRoots, access: request.access ?? "exclusive", ...(guard ? { guard } : {}) },
    coordination: { registry: resolve(request.registry ?? resourceRegistryPath()), resources: [workspaceClaim([workspace, ...additionalRoots], request.access ?? "exclusive", request.id,
      session.conversationId ? { provider: request.provider, conversationId: session.conversationId } : undefined)] },
  };
}
