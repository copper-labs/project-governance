import { parseArgs } from "node:util";
import { configuredDecisionProvider } from "./decision-providers.ts";
import { fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { parse } from "yaml";
import { FirstCommitInventoryLimit, resolveChangeScope, safeSubjectPath, ValidationSubject, worktreeBytes } from "./change-subject.ts";
import { object, text, digest } from "./core.ts";
import { routeContext } from "./context-routing.ts";
import { materializeRoutedContext } from "./routed-context.ts";
import { loadSkillCatalog, type CatalogSkill } from "./skill-catalog.ts";
import { contextWorkspaceIdentity } from "./context-workspace-identity.ts";
import { contextStateRoot } from "./context-command.ts";
import { buildContextPacket } from "./context-packet.ts";
import { JevDecisionAdapter, type DecisionProvider, type DecisionOptions, type Candidate } from "./decisions.ts";
import { profileDecisionConfig } from "./decision-configuration.ts";
import { discoverContext } from "./context-discovery.ts";
import { profileDecisionSettings } from "./decision-settings.ts";
import { DecisionRuntime } from "./decision-runtime.ts";
import { contextAdvice, type ContextAdvice } from "./decision-context-advice.ts";
import { resolveDecisionScope } from "./decision-scope.ts";
import { resolveWorkflowCandidates, workflowAdvice } from "./decision-workflow-advice.ts";
import { resolveTaskContext, taskBindingReceipt } from "./decision-task-binding.ts";
import { decisionTaskPurpose, type DecisionTaskContext } from "./decision-task-context.ts";
import { automaticContextCandidates, contextCandidateInventory, contextCaptureOrder } from "./context-candidates.ts";
import { recordEntryExposure } from "./decision-episodes.ts";
import { ContextRouteError, recordContextFailure } from "./context-route-errors.ts";
import { contextMetadataCatalog, selectContextMetadata } from "./context-metadata.ts";
import { selectContextPassages, wholeFileExclusionPreview } from "./context-passage-advice.ts";
import { capturedSourceSpans } from "./context-source-facts.ts";
import { matchesPackPath } from "./planning.ts";
import type { BudgetScope } from "./decision-budget.ts";
import { openContextFamily, type ContextFamilyIdentity } from "./decision-budget.ts";
import { skippedContextProjection, maintainContextProjection } from "./context-projection.ts";
import { expansionIdentity, beginContextSelection, finishContextSelection, nextContextExpansion, nextSemanticStep } from "./context-family.ts";
import { ContextTiming, CONTEXT_DELIVERY_RESERVE_MS } from "./context-timing.ts";
import { CONTEXT_PATH_LIMIT, CONTEXT_PROMPT_LIMIT } from "./context-limits.ts";
import { currentTaskRefresh, latestSessionPrompt } from "./context-observations.ts";
import { readPreparedPrompt } from "./context-packet-replay.ts";
import { workContext } from "../../harness/src/store/location.ts";
import { inspectStartupHookSource } from "./startup-hook-source.ts";
import { projectContextMetric } from "./telemetry-projection.ts";
import { runtimeExecutionIdentity } from "./runtime-execution-identity.ts";
import { readTaskFacts } from "./task-facts.ts";
import { contextExcerptBudget } from "./checkers/context-router.ts";
import { sessionId } from "../../harness/src/store/location.ts";
import { declaredDocuments } from "./checkers/document-links.ts";
import { SOURCE_CAPTURE_MAX_BYTES, SOURCE_CAPTURE_BATCH_MAX_BYTES } from "./source-capture-limits.ts";
import { lexicalContextOrder } from "./context-ranking.ts";
import { writeContextRecord } from "./context-records.ts";
import type { ProjectInstructionReference } from "../../harness/src/model/project-instructions.ts";

export interface ContextRouteOptions extends DecisionOptions {
  operationStartedAt?: number;
  session?: string;
  workspaceCatalog?: boolean;
  /** Desktop chat can read current sources when a new checkout exceeds commit capture limits. */
  allowUnbornWorkspace?: boolean;
  provisionalScope?: BudgetScope;
  maximumOptionalBytes?: number;
  projectInstructions?: ProjectInstructionReference;
  historyHints?: string[];
  promptEntry?: boolean;
  retrievalEvent?: string;
  /** Storage-degraded native entry: deterministic context remains usable without paid advice or a durable receipt. */
  localOnly?: boolean;
  family?: { id: string; entryId?: string; step: number; scope: BudgetScope; revision: string; identity?: ContextFamilyIdentity;
    transitionId?: string | null; automaticRefresh?: boolean; nativeSteering?: boolean };
}

type MetadataSelection = Awaited<ReturnType<typeof selectContextMetadata>>;
type ContextSettings = ReturnType<typeof profileDecisionSettings>;
type CapturedScope = ReturnType<typeof resolveChangeScope>;

/** Optional source capture keeps explicit failures visible and records automatic misses. */
function readOptionalCandidates(subject: ValidationSubject, paths: string[], explicit: Set<string>,
  automatic: ReturnType<typeof automaticContextCandidates>, readCaptured: (path: string, limit: number) => Buffer, deadlineAt: number): Candidate[] {
  const candidates: Candidate[] = [];
  let remaining = SOURCE_CAPTURE_BATCH_MAX_BYTES;
  for (const path of paths) {
    try {
      if (Buffer.byteLength(path) > CONTEXT_PATH_LIMIT || subject.source(path)?.file_type !== "regular") throw new Error("Optional source unavailable");
      if (performance.now() >= deadlineAt) throw new ContextRouteError("source-capture-deadline", "Source capture reached the context operation deadline; current originals remain available.");
      if (remaining === 0) throw new ContextRouteError("source-capture-byte-limit", "Selected originals exceed the 32 MiB local capture allowance; use fewer explicit originals in a declared expansion.");
      const bytes = readCaptured(path, Math.min(SOURCE_CAPTURE_MAX_BYTES, remaining));
      remaining -= bytes.length;
      if (bytes.includes(0)) throw new Error("Binary optional source");
      candidates.push({ id: path, excerpt: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
        sourceDigest: `sha256:${createHash("sha256").update(bytes).digest("hex")}` });
    } catch (error) {
      if (explicit.has(path)) throw error;
      automatic.excluded.push({ path, reason: error instanceof ContextRouteError ? error.code : "source-unavailable-or-not-bounded-text" }); automatic.excludedCount++;
    }
  }
  return candidates;
}

/** Keep the optional provider policy separate from required routing and captured-source checks. */
function routedDecisionProvider(input: { supplied: DecisionProvider | undefined; options: ContextRouteOptions; settings: ContextSettings;
  metadata: MetadataSelection | null; profile: Record<string, unknown>; root: string; scope: CapturedScope;
  decisionScope: BudgetScope | null; configDigests: Record<string, string>; task: string; revision: string;
  onAdvice: (advice: ContextAdvice) => void; deadlineAt: number }): DecisionProvider {
  const { supplied, options, settings, metadata, profile, root, scope, decisionScope, configDigests, task, revision, onAdvice } = input;
  // Injected adapters are still downstream of the caller's disclosure policy.
  if (supplied && !options.family) return {
    async decide(request) {
      const runtime = new DecisionRuntime(settings, contextStateRoot(root), options);
      if (runtime.eligibility("DL03").providerUse !== "eligible" ||
          request.candidates.some(candidate => !matchesPackPath(candidate.id, settings.legacy.allowedSourcePaths ?? [])))
        throw new Error("Supplied context adapter is outside the approved source policy");
      return supplied.decide(request);
    },
  };
  if ((options.promptEntry || settings.questionIds.DL03.includes("context.metadata-relevance/1")) && metadata) return {
    async decide(request) {
      const available = new Set(request.candidates.map(item => item.id));
      const order = [...new Set([...metadata.order.filter(path => available.has(path)), ...available])];
      return { version: 3, kind: request.kind, inputDigest: digest(request), delivered: order, suggested: metadata.delivered ? order : null,
        ...(metadata.decisions.some(item => item.providerCalled === true) ? { providerCalled: true }
          : metadata.decisions.every(item => typeof item.providerCalled === "boolean") ? { providerCalled: false } : {}),
        provider: metadata.decisions[0]?.provider ?? configuredDecisionProvider(settings.provider, settings.legacy.model, settings.configDigest),
        method: metadata.delivered ? "provider" : "baseline", reason: metadata.reason, model: metadata.decisions.find(item => item.model)?.model ?? null,
        questionVersion: "context.metadata-relevance/1", confidence: null, latencyMs: metadata.decisions.reduce((sum, item) => sum + item.latencyMs, 0),
        usage: { inputTokens: null, outputTokens: null } };
    },
  };
  if (settings.questionIds.DL03.includes("context.relevance/1")) return {
    async decide(request) {
      const policyDigest = digest({ captured: configDigests, decisions: settings.configDigest });
      const advice = await contextAdvice(new DecisionRuntime(settings, contextStateRoot(root), options), request.candidates, decisionScope, {
        purpose: task, eventId: digest({ revision, purpose: task, source: scope.subject_digest,
          candidates: request.candidates, policyDigest }),
        policyDigest, environment: scope.mode, revision, subjectDigest: scope.subject_digest ?? digest(configDigests),
        excerptBytes: settings.legacy.evidenceBytes, deadlineAt: input.deadlineAt,
      });
      onAdvice(advice);
      const decision = advice.decision;
      return { version: 3, kind: request.kind, inputDigest: digest(request), delivered: advice.order,
        ...(decision ? typeof decision.providerCalled === "boolean" ? { providerCalled: decision.providerCalled } : {} : { providerCalled: false }),
        suggested: advice.delivered ? advice.order : null,
        provider: decision?.provider ?? configuredDecisionProvider(settings.provider, settings.legacy.model, settings.configDigest), method: advice.delivered ? "provider" : "baseline",
        reason: advice.reason, model: decision?.model ?? null, questionVersion: "context.relevance/1",
        confidence: null, latencyMs: decision?.latencyMs ?? 0, usage: decision?.usage ?? { inputTokens: null, outputTokens: null } };
    },
  };
  return new JevDecisionAdapter(profileDecisionConfig(profile), join(contextStateRoot(root), "provider-health.json"), { scope: decisionScope, settings });
}

/** Receipts are previews; full decisions and source facts remain with their owning records. */
function metadataReceiptPreview(metadata: MetadataSelection | null) {
  if (!metadata) return null;
  const { cursor: _cursor, ...fields } = metadata;
  return { ...fields,
    catalog: { ...metadata.catalog, candidates: metadata.catalog.candidates.slice(0, 64), previewOnly: metadata.catalog.candidates.length > 64 },
    catalogDigest: digest(metadata.catalog.candidates), order: metadata.order.slice(0, 64), assessed: metadata.assessed.slice(0, 64),
    assessedCount: metadata.assessed.length, excluded: metadata.excluded.slice(0, 64),
    sourceIndex: { ...metadata.sourceIndex, descriptionOmissions: metadata.sourceIndex.descriptionOmissions.slice(0, 64) },
    decisions: metadata.decisions.map(({ receiptId, reason, mode, delivered, providerCalled, provider, model, latencyMs, usage, transport, tokenEstimate }) =>
      ({ receiptId, reason, mode, delivered, providerCalled, provider, model, latencyMs, usage, ...(transport ? { transport } : {}), tokenEstimate })) };
}

function projectionReceiptPreview(projection: ReturnType<typeof maintainContextProjection>, admitted: Set<string>) {
  return { ...projection.status, generation: projection.generation, priority: projection.priority.slice(0, 64),
    links: projection.links.filter(link => admitted.has(link.source) || link.resolved && admitted.has(link.resolved)).slice(0, 64),
    declarations: projection.catalogLinks.filter(link => admitted.has(link.source)).slice(0, 64) };
}

export type RoutedContextPacket = Awaited<ReturnType<typeof capturedContextRoute>>;

/** Mandatory routing runs without a provider. Only captured project configuration selects requirements. */
export async function contextRouteCommand(args: string[], root: string,
  assetRoot = fileURLToPath(new URL("../assets/skills/", import.meta.url)), suppliedProvider?: DecisionProvider, options: ContextRouteOptions = {}, taskContext?: DecisionTaskContext): Promise<RoutedContextPacket & { reuse?: { status: string; turn: string; submittedAt: string; ageMs: number } }> {
  const timing = new ContextTiming(options.operationStartedAt), controller = new AbortController();
  const timer = setTimeout(() => controller.abort("context-operation-deadline"), Math.max(0, timing.deadline - performance.now()));
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  let replayOnly = false;
  try {
    root = workContext(root).worktree;
    const replayEntry = args.length === 2 && args[0] === "--entry" ? args[1]
      : args.length === 1 && args[0]!.startsWith("--entry=") ? args[0]!.slice("--entry=".length) : undefined;
    if (replayEntry !== undefined && !options.family && !taskContext) {
      replayOnly = true;
      const reused = readPreparedPrompt(root, replayEntry, assetRoot, options.session);
      if (!reused.route) throw new ContextRouteError("entry-packet-unavailable", "This entry has no reusable route. Use its required originals or a declared expansion.");
      return { ...reused.route, reuse: { status: "validated-entry-replay", turn: String(reused.entry.turn),
        submittedAt: String(reused.entry.submittedAt), ageMs: Math.max(0, Date.now() - Date.parse(String(reused.entry.submittedAt))) } };
    }
    return await capturedContextRoute(args, root, assetRoot, suppliedProvider, { ...options, signal }, timing, taskContext);
  }
  catch (error) {
    throw recordContextFailure(root, error, replayOnly ? false : null);
  } finally { clearTimeout(timer); }
}

async function capturedContextRoute(args: string[], root: string, assetRoot: string,
  suppliedProvider: DecisionProvider | undefined, options: ContextRouteOptions, timing: ContextTiming, taskContext?: DecisionTaskContext) {
  const { values } = parseArgs({ args, strict: true, allowPositionals: false, options: {
    retrieval: { type: "string" }, task: { type: "string" }, revision: { type: "string" }, staged: { type: "boolean" },
    "decision-task": { type: "string" },
    "decision-context": { type: "string" },
    "workflow-candidates": { type: "string" },
    "base-ref": { type: "string" }, "include-expansion": { type: "boolean" }, "include-evaluation-skills": { type: "boolean" },
    "optional-excerpt-bytes": { type: "string" },
    "changed-path": {type:"string",multiple:true},
    "optional-path": { type: "string", multiple: true }, "discover-path": { type: "string", multiple: true },
    entry: { type: "string" }, expansion: { type: "string" }, links: { type: "string", multiple: true },
  } });
  if (!values.task && !options.family && !taskContext)
    throw new ContextRouteError("entry-turn-unobserved", "A shell command cannot identify the current host turn. Use context-route --entry <id> from this prompt's packet for validated reuse, or --task <current request> for refresh.");
  const requestedRetrieval = values.retrieval ?? (options.promptEntry ? "none" : "local");
  if (!["none", "local", "semantic"].includes(requestedRetrieval))
    throw new ContextRouteError("invalid-retrieval-mode", "Use --retrieval none|local|semantic.");
  if (requestedRetrieval === "none" && ["optional-path", "discover-path", "links", "optional-excerpt-bytes", "workflow-candidates", "expansion"].some(key => values[key as keyof typeof values] !== undefined))
    throw new ContextRouteError("conflicting-retrieval-inputs", "Optional inputs require local or semantic retrieval.");
  if (values["workflow-candidates"] && requestedRetrieval !== "semantic")
    throw new ContextRouteError("workflow-advice-not-requested", "Workflow advice requires explicit --retrieval semantic.");
  const nativePrompt = options.promptEntry === true;
  const activeSession = sessionId(options.session);
  if (requestedRetrieval === "semantic" && (values.staged || values["decision-task"] || values["decision-context"] || taskContext) && activeSession && latestSessionPrompt(root, activeSession).entry)
    throw new ContextRouteError("native-semantic-scope-required", "Use --task with the current native entry for semantic retrieval; explicit decision scopes cannot bypass its allowance.");
  let automaticRefresh = false, entryAnchorUnready = false;
  // A deliberate bind can refresh the same turn through the ordinary command, without retry diagnosis.
  if (!values.entry && !options.family && !values.staged && !values["decision-task"] && !values["decision-context"] && !taskContext) {
    const session = sessionId(options.session);
    if (session) {
      const latest = latestSessionPrompt(root, session).entry;
      const current = taskBindingReceipt(resolveTaskContext(root, { session }));
      if (latest && (currentTaskRefresh(root, latest, current) || requestedRetrieval === "semantic")) {
        automaticRefresh = Boolean(currentTaskRefresh(root, latest, current));
        values.entry = String(latest.entryId);
        if (requestedRetrieval !== "semantic") values.expansion = String(nextContextExpansion(root, values.entry));
      }
    }
  }
  if (values.entry || values.expansion) {
    if (!values.entry || (values.expansion !== undefined && !["1", "2"].includes(values.expansion)) || options.family || values.staged || values["decision-task"] || values["decision-context"] || taskContext)
      throw new Error("Use context-route --entry <entry-id> --task <purpose>, then --expansion 1|2 for semantic continuation");
    const selected = expansionIdentity(root, values.entry, options.session, requestedRetrieval === "semantic");
    if (requestedRetrieval === "semantic" && !selected.current)
      throw new ContextRouteError("entry-superseded", "Semantic retrieval requires the current native entry.");
    entryAnchorUnready = !selected.anchorReady;
    options = { ...options, session: selected.session, promptEntry: true, workspaceCatalog: true,
      localOnly: options.localOnly || !selected.anchorReady,
      family: { id: selected.familyId, entryId: values.entry, step: Number(values.expansion ?? 0), scope: selected.scope, revision: selected.revision, ...(selected.identity ? { identity: selected.identity } : {}), transitionId: selected.transitionId, automaticRefresh } };
  }
  const binding = resolveTaskContext(root, { ...(taskContext ? { context: taskContext } : {}),
    ...(values["decision-context"] ? { path: values["decision-context"] } : {}),
    ...(values["decision-task"] ? { taskId: values["decision-task"] } : {}), ...(values.revision ? { revision: values.revision } : {}),
    ...(options.session ? { session: options.session } : {}) });
  const nativeBinding = options.family?.nativeSteering
    ? taskBindingReceipt(resolveTaskContext(root, options.session === undefined ? {} : { session: options.session })) : null;
  if (nativeBinding && (nativeBinding.taskId !== (binding.context?.taskId ?? null) || nativeBinding.revision !== (binding.context?.revision ?? null)))
    throw new ContextRouteError("entry-task-changed", "The task changed before preparing the current native input.");
  if (!binding.context && (!values.task || !values.revision && !options.family)) throw new Error(`Task context unavailable (${binding.status}); create or resume this session's harness task, or supply explicit --task and --revision.`);
  const task = text(values.task ?? (binding.context ? decisionTaskPurpose(binding.context) : undefined), "task", CONTEXT_PROMPT_LIMIT),
    revision = text(values.revision ?? binding.context?.revision ?? options.family?.revision, "task revision");
  if (values.staged && values["base-ref"]) throw new Error("Staged context cannot select another base");
  root = realpathSync(root);
  const captureStarted = performance.now();
  let scope: CapturedScope;
  try { scope = resolveChangeScope(root, values.staged ? { staged: true } : { baseRef: values["base-ref"] ?? "HEAD" }); }
  catch (error) {
    if (!(error instanceof FirstCommitInventoryLimit) || !options.allowUnbornWorkspace || values.staged ||
        values["base-ref"] || requestedRetrieval === "semantic") throw error;
    // Required and ranked sources are still read and checked individually. No candidate proof is implied.
    scope = resolveChangeScope(root, { all: true });
  }
  timing.sourceCaptureMs = performance.now() - captureStarted;
  let workingInventory: string[] | undefined;
  if (scope.mode === "all") {
    try {
      workingInventory = new ValidationSubject(root, scope).paths();
      if (workingInventory.length > 100_000) throw new Error("Context inventory exceeds its bound");
    } catch {
      throw new ContextRouteError("context-inventory-unavailable", "The workspace inventory could not be read within the context limit.");
    }
  }
  const subject = new ValidationSubject(root, scope, { workingTree: !values.staged, ...(workingInventory && { workingInventory }) });
  const configDigests: Record<string, string> = {};
  const capturedSubjectPaths = new Set<string>();
  const liveDigests = scope.mode === "all" ? new Map<string, string>() : undefined;
  const sourceDigest = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  const readCaptured = (path: string, limit: number) => {
    const bytes = subject.read(path, limit);
    capturedSubjectPaths.add(path);
    if (liveDigests && !liveDigests.has(path)) liveDigests.set(path, sourceDigest(bytes));
    return bytes;
  };
  const load = (path: string) => {
    if (subject.source(path)?.file_type !== "regular") throw new Error("Context configuration unavailable");
    const bytes = readCaptured(path, 1024 * 1024);
    configDigests[path] = digest(bytes.toString("base64"));
    return object(parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), "context configuration");
  };
  const profile = load("config/governance/profile.yaml"), factsDocument = load("config/governance/facts.lock.yaml");
  if (profile.profile_id && factsDocument.profile_id && profile.profile_id !== factsDocument.profile_id) throw new Error("Context profile identity mismatch");
  const facts = object(factsDocument.facts ?? {}), contextFacts = facts.skill_context == null ? null : object(facts.skill_context);
  const requestedPaths=values["changed-path"];
  if(requestedPaths && requestedPaths.length>64)throw new Error("Too many explicit routing paths");
  const emptyScope = !!binding.context && !binding.context.sourcePaths.length && !requestedPaths;
  const pathScopes = requestedPaths ? [...new Set(requestedPaths.map(safeSubjectPath))].sort()
    : binding.context?.sourcePaths.length ? binding.context.sourcePaths : scope.records.map(record => record.path);
  const settings = profileDecisionSettings(profile);
  const inventory = contextCandidateInventory(subject, pathScopes, scope.records.map(record => record.path));
  const paths = inventory.routingPaths;
  // Incidental Git changes are ranking signals. Only explicit routing/task paths are exact pins.
  const priorityPaths = requestedPaths ? pathScopes : binding.context?.sourcePaths ?? [];
  const changedPriorities = scope.unborn ? [] : scope.records.map(record => record.path);
  const routingPaths={mode:requestedPaths?"explicit":workingInventory&&!pathScopes.length?"workspace-inventory":emptyScope?"bound-task-empty-scope":binding.context?"bound-task":"captured-changes",paths};
  if (profile.context_router === undefined) throw new ContextRouteError("router-missing",
    "Configure context_router in config/governance/profile.yaml, including a default_route for prompts without a path match.");
  const route = routeContext(profile.context_router, task, paths);
  const localSkillDigests = new Map<string, string>();
  const targetSkill = (id: string): CatalogSkill | null => {
    const path = `.governance/runtime/skills/${id}/SKILL.md`;
    const source = subject.source(path);
    let bytes: Buffer;
    if (source?.file_type === "regular") {
      bytes = readCaptured(path, 16000);
    } else {
      // Staged proof must never import ignored/live guidance outside its selected Git subject.
      if (source || values.staged || scope.records.some(record => record.path === path)) return null;
      try {
        const captured = worktreeBytes(root, path, 16000);
        if (captured.type !== "regular") return null;
        bytes = captured.bytes;
        localSkillDigests.set(path, digest(bytes.toString("base64")));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    }
    const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { id, path, content, sourceDigest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
      packId: null, activationMode: "governed", defaultLevel: "required", capabilityOwner: null,
      applicability: {}, conflicts: [], references: [], routerFor: [] };
  };
  const packet = materializeRoutedContext(subject, route, values["include-expansion"], {
    index: loadSkillCatalog(assetRoot), task, changedPaths: paths, facts: contextFacts, includeEvaluation: values["include-evaluation-skills"] ?? false, targetSkill,
  });
  if (inventory.unavailable) {
    packet.blockers.push("context-inventory-unavailable"); packet.filesReady = false; packet.ready = false;
  }
  const discovery = values["discover-path"]?.length ? discoverContext(subject, values["discover-path"]) : null;
  const mandatoryPaths = new Set([...route.primary, ...route.active, ...route.expansion]);
  const decisionScope = resolveDecisionScope(root, { ...(values["decision-task"] === undefined ? {} : { taskId: values["decision-task"] }), revision }, binding.context ?? undefined)
    ?? (options.provisionalScope ? resolveDecisionScope(root, {}, { workspace: options.provisionalScope.workspace, taskId: options.provisionalScope.taskId, revision: options.provisionalScope.taskRevision }) : null);
  const retrieve = requestedRetrieval !== "none";
  const aligned = requestedRetrieval !== "semantic" || contextWorkspaceIdentity(root, options.session, { deadlineAt: timing.deadline }).paidSelectionAllowed;
  let providerPermitted = requestedRetrieval === "semantic" && aligned && !options.localOnly && !!(options.family?.scope ?? decisionScope);
  const allCandidatePaths = !retrieve ? [] : options.workspaceCatalog || settings.questionIds.DL03.includes("context.metadata-relevance/1") || !pathScopes.length
    ? workingInventory ?? subject.paths() : inventory.relevant;
  const candidateInventory = allCandidatePaths;
  const requestedOriginals = [...(values["optional-path"] ?? []), ...(values.links ?? [])].map(safeSubjectPath);
  const catalog: ReturnType<typeof contextMetadataCatalog> = retrieve
    ? contextMetadataCatalog(candidateInventory, task, [...priorityPaths, ...requestedOriginals], changedPriorities, mandatoryPaths, options.historyHints, declaredDocuments(subject))
    : { version: "metadata-index-2", inventoryCount: 0, eligibleCount: 0, excludedCount: 0, excluded: [], requiredCount: 0, omittedCount: 0, candidates: [] };
  const projection = !retrieve ? skippedContextProjection() : maintainContextProjection(subject, catalog.candidates.map(item => item.path), contextStateRoot(root),
    { purpose: task, exact: [...priorityPaths, ...(values.links ?? []).map(safeSubjectPath)], deadlineAt: timing.deadline - CONTEXT_DELIVERY_RESERVE_MS });
  const priorities = new Map(projection.priority.map((path, index) => [path, index]));
  catalog.candidates.sort((a, b) => Number(b.pinned) - Number(a.pinned) ||
    (priorities.get(a.path) ?? Infinity) - (priorities.get(b.path) ?? Infinity) || b.matches - a.matches || a.path.localeCompare(b.path));
  const familyRequest = digest({ retrieval: requestedRetrieval, purpose: task, revision: options.family?.revision ?? revision, configDigests,
    source: scope.subject_digest, originals: requestedOriginals, workflow: values["workflow-candidates"] ?? null, continuation: values.expansion ?? null });
  if (options.family && providerPermitted) options.family.step = values.expansion === undefined ? nextSemanticStep(root, options.family.id, familyRequest) : Number(values.expansion);
  if (performance.now() >= timing.deadline) options = { ...options, signal: AbortSignal.abort("context-operation-deadline") };
  const metadataRuntime = new DecisionRuntime(settings, contextStateRoot(root), options);
  const inactiveSelection = !!options.family &&
    (!settings.questionIds.DL03.includes("context.metadata-relevance/1") || !settings.legacy.allowedDataClasses.includes("metadata") ||
      !(settings.allowedMetadataPaths ?? []).length || metadataRuntime.eligibility("DL03", "context.metadata-relevance/1").providerUse !== "eligible");
  let familyReason: string | null = null;
  if (options.family && providerPermitted && options.family.step > 2) familyReason = "family-exhausted";
  if (!familyReason && options.family?.identity && providerPermitted && !inactiveSelection) {
    const opened = openContextFamily(contextStateRoot(root), options.family.identity);
    if (!["opened", "existing"].includes(opened)) familyReason = `family-${opened}`;
  }
  if (familyReason) options = { ...options, localOnly: true };
  const admission = options.family && providerPermitted && !options.localOnly && !inactiveSelection ? beginContextSelection(root, options.family.id, options.family.step, familyRequest) : null;
  if (admission && !admission.paid && !admission.replay) options = { ...options, localOnly: true };
  providerPermitted = providerPermitted && !options.localOnly && !inactiveSelection;
  let failureCursor: Parameters<typeof finishContextSelection>[4] = { version: 1, generation: projection.generation, batches: [] };
  let deferredInvocation: { scope: BudgetScope; id: string } | null = null;
  try {
  const selectionDeadline = timing.beginSelection();
  const passageEnabled = providerPermitted && settings.questionIds.DL03.includes("context.metadata-relevance/1") &&
    ["context.passage-evidence/1", "context.passage-role/1"].every(id => settings.questionIds.DL03.includes(id));
  const passageEligible = passageEnabled &&
    metadataRuntime.eligibility("DL03", "context.metadata-relevance/1").providerUse === "eligible" &&
    metadataRuntime.eligibility("DL03").providerUse === "eligible" &&
    catalog.candidates.some(item => matchesPackPath(item.path, settings.legacy.allowedSourcePaths ?? []));
  const metadataDeadline = selectionDeadline;
  const metadata = packet.ready && providerPermitted ? await selectContextMetadata(subject, catalog, task,
    metadataRuntime, options.family?.scope ?? decisionScope, scope.subject_digest ?? digest(configDigests),
    options.family?.id ?? options.retrievalEvent ?? randomUUID(), options.signal, metadataDeadline, projection,
    options.family ? { id: options.family.id, revision: options.family.revision,
      ...(admission?.previous ? { previous: admission.previous } : {}), replayOnly: admission?.replay ?? false,
      expand: options.family.step > 0 && !admission?.replay } : undefined,
    { deferBudgetClose: passageEligible, reservePassageBudget: passageEligible }) : null;
  if (passageEligible && metadata && !options.family && decisionScope) deferredInvocation = { scope: decisionScope, id: metadata.invocationId };
  failureCursor = metadata?.cursor ?? failureCursor;
  const localMatches = new Set([...route.procedureSources, ...projection.priority, ...catalog.candidates.filter(item => item.exact || item.matches > 0).map(item => item.path)]);
  const supported = new Set([...localMatches, ...(metadata?.positivePaths ?? [])]);
  const procedurePaths = retrieve ? route.procedureSources.filter(path => !mandatoryPaths.has(path) && supported.has(path)) : [], procedureSet = new Set(procedurePaths);
  const sourceInventory = candidateInventory.filter(path => !procedureSet.has(path) && supported.has(path));
  const automatic = automaticContextCandidates(subject, sourceInventory, mandatoryPaths,
    ["**"], settings.legacy.maxCandidates,
    { purpose: task, exact: priorityPaths, changed: changedPriorities,
      ordered: (metadata?.order ?? catalog.candidates.map(item => item.path)).filter(path => !procedureSet.has(path) && supported.has(path)) });
  automatic.excluded.push(...catalog.excluded.slice(0, Math.max(0, 64 - automatic.excluded.length)));
  automatic.excludedCount += catalog.excludedCount;
  automatic.omittedCount += allCandidatePaths.length - candidateInventory.length;
  const declaredFiles = !retrieve ? [] : binding.context?.sourcePaths.filter(path => { try { return subject.source(path)?.file_type === "regular"; } catch { return false; } }) ?? [];
  const linkSeeds = new Set((values.links ?? []).map(safeSubjectPath));
  const expandedLinks = [...projection.links.flatMap(link => link.resolved ? linkSeeds.has(link.source) ? [link.resolved] : linkSeeds.has(link.resolved) ? [link.source] : [] : []),
    ...projection.catalogLinks.filter(link => linkSeeds.has(link.source)).map(link => link.resolved)];
  const explicitOptional = new Set([...(values["optional-path"] ?? []), ...(discovery?.paths ?? []), ...expandedLinks.slice(0, 32)].filter(path => !mandatoryPaths.has(path)));
  if (explicitOptional.size > 64) throw new Error("Too many explicit optional context inputs");
  const combinedPaths = contextCaptureOrder(explicitOptional, declaredFiles.filter(path => !mandatoryPaths.has(path)),
    procedurePaths, automatic.paths, metadata?.order ?? catalog.candidates.map(item => item.path));
  const optionalPaths = combinedPaths.slice(0, 64);
  for (const path of combinedPaths.slice(64)) { automatic.excluded.push({ path, reason: "candidate-limit" }); automatic.excludedCount++; }
  const candidates = readOptionalCandidates(subject, optionalPaths, explicitOptional, automatic, readCaptured, timing.deadline);
  const capturedFacts = passageEnabled ? capturedSourceSpans(candidates, projection.facts, selectionDeadline) : null;
  const sourceSpans = capturedFacts?.spans ?? Object.fromEntries(candidates.flatMap(candidate => {
    const fact = projection.facts.get(candidate.id);
    return fact?.digest === candidate.sourceDigest ? [[candidate.id, fact.spans]] : [];
  }));
  const optionalExcerptBytes = contextExcerptBudget(values["optional-excerpt-bytes"] !== undefined ? Number(values["optional-excerpt-bytes"])
    : route.optionalExcerptBytes ?? (passageEnabled ? 3072 : 2048));
  const optionalBudget = Math.max(0, Math.min(packet.limits.expansion - packet.used.expansion, packet.limits.total - packet.used.total,
    options.maximumOptionalBytes ?? Infinity));
  const procedureBytes = Math.max(0, Math.min(65536, optionalBudget,
    settings.legacy.evidenceBytes - Buffer.byteLength(task) - 1024));
  let passageAdvice = null;
  try {
    if (packet.ready && metadata && passageEligible && !options.localOnly && candidates.length) passageAdvice = await selectContextPassages(metadataRuntime, candidates, {
      purpose: task, scope: options.family?.scope ?? decisionScope, subjectDigest: scope.subject_digest ?? digest(configDigests),
      revision: options.family?.revision ?? revision, environment: scope.mode, invocationId: metadata.invocationId,
      policyDigest: settings.configDigest, deadlineAt: selectionDeadline, ...(options.signal ? { signal: options.signal } : {}),
      family: !!options.family, excerptBytes: optionalExcerptBytes, sourceSpans, procedurePaths, procedureBytes,
    });
  } finally {
    if (deferredInvocation) {
      metadata!.budgetFinalized = metadataRuntime.closeContextInvocation(deferredInvocation.scope, deferredInvocation.id);
      deferredInvocation = null;
    }
  }
  timing.endSelection(passageAdvice?.reason ?? metadata?.reason, options.signal,
    metadata?.reason === "deadline" && metadata.decisions.some(decision => decision.failureStage === "budget"));
  const admittedPaths = new Set(candidates.map(candidate => candidate.id));
  const excludedReasons = new Map(automatic.excluded.map(item => [item.path, item.reason]));
  automatic.priorityPreview = automatic.priorityPreview.map(item => {
    if (admittedPaths.has(item.path)) return explicitOptional.has(item.path) ? { ...item, disposition: "explicit-optional" }
      : declaredFiles.includes(item.path) ? { ...item, disposition: "task-declared" } : item;
    return item.disposition === "seeded" || item.disposition === "discovered"
      ? { ...item, disposition: excludedReasons.get(item.path) ?? "candidate-not-materialized" } : item;
  });
  let relevanceAdvice: ContextAdvice | null = null;
  const localProvider: DecisionProvider = { async decide(request) { return {
    version: 3, kind: request.kind, inputDigest: digest(request), delivered: lexicalContextOrder(request), suggested: null,
    method: "baseline", reason: requestedRetrieval === "local" ? "local-requested" : "semantic-local-fallback",
    providerCalled: false, model: null, questionVersion: "local-context-1", confidence: null, latencyMs: 0,
    usage: { inputTokens: null, outputTokens: null } }; } };
  const provider = !providerPermitted ? localProvider : routedDecisionProvider({ supplied: suppliedProvider, options, settings, metadata, profile, root, scope,
    decisionScope, configDigests, task, revision, deadlineAt: timing.deadline - CONTEXT_DELIVERY_RESERVE_MS,
    onAdvice: advice => { relevanceAdvice = advice; } });
  // Invalid mandatory context prevents any optional provider call or source transmission.
  const optional = packet.ready && candidates.length && optionalBudget >= 2 ? await buildContextPacket({
    taskRevision: revision, purpose: task, required: [], optional: candidates, maximumBytes: optionalBudget,
    priorityIds: [...new Set([...explicitOptional, ...declaredFiles, ...catalog.candidates.filter(item => item.pinned).map(item => item.path)])].filter(path => admittedPaths.has(path)),
    procedurePaths, procedureBytes, sourceSpans,
    sourceLinks: projection.links.flatMap(link => link.resolved && link.targetDigest && admittedPaths.has(link.source) &&
      admittedPaths.has(link.resolved) && ["import", "require"].includes(link.kind)
      ? [{ source: link.source, target: link.resolved, sourceDigest: link.sourceDigest, targetDigest: link.targetDigest }] : []),
    ...(passageAdvice ? { passageJudgments: passageAdvice.judgments, passageUnitOrder: passageAdvice.unitOrder,
      passageExclusions: passageAdvice.exclusions } : {}),
    optionalExcerptBytes,
  }, provider, options.localOnly ? { signal: AbortSignal.abort() } : options) : null;
  let workflowRecommendation = null;
  if (packet.ready && providerPermitted && !nativePrompt && values["workflow-candidates"]) {
    const manifestPath = values["workflow-candidates"] === undefined ? null : safeSubjectPath(values["workflow-candidates"]);
    const supplied = manifestPath ? resolveWorkflowCandidates(load(manifestPath), root, subject) : null;
    const workflowPaths = [...new Set([...(manifestPath ? [manifestPath] : []), ...(supplied?.sourcePaths ?? [])])];
    for (const path of workflowPaths) if (subject.source(path)?.file_type === "regular") {
      configDigests[path] = digest(readCaptured(path, 1024 * 1024).toString("base64"));
    }
    workflowRecommendation = await workflowAdvice(new DecisionRuntime(settings, contextStateRoot(root), options), supplied, options.family?.scope ?? decisionScope, {
      ...(options.family ? { familyId: options.family.id } : {}), task, eventId: digest({ task, revision, supplied, source: scope.subject_digest }), policyDigest: digest(configDigests),
      environment: scope.mode, revision, subjectDigest: scope.subject_digest ?? digest(configDigests), sourcePaths: workflowPaths,
    });
  }
  const staleSources: string[] = [];
  const requiredDigests = new Map(packet.entries.map(entry => [entry.path, entry.sourceDigest]));
  // Re-read every captured candidate, including omitted sources, after optional advice returns.
  for (const path of new Set([...capturedSubjectPaths, ...requiredDigests.keys()])) {
    try {
      const bytes = subject.read(path, SOURCE_CAPTURE_MAX_BYTES);
      if (liveDigests) {
        const current = sourceDigest(bytes);
        if ((liveDigests.get(path) ?? current) !== current || (requiredDigests.get(path) ?? current) !== current) staleSources.push(path);
      }
    } catch { staleSources.push(path); }
  }
  for (const [path, expected] of localSkillDigests) {
    try {
      const current = worktreeBytes(root, path, 16000);
      if (current.type !== "regular" || digest(current.bytes.toString("base64")) !== expected) staleSources.push(path);
    } catch { staleSources.push(path); }
  }
  const receiptId = randomUUID();
  if (options.family && (options.family.step > 0 || options.family.nativeSteering || requestedRetrieval === "semantic")) {
    const changed = options.family.nativeSteering
      ? digest(taskBindingReceipt(resolveTaskContext(root, options.session === undefined ? {} : { session: options.session }))) !== digest(nativeBinding)
      : (() => { const final = expansionIdentity(root, options.family.entryId ?? options.family.id, options.session, requestedRetrieval === "semantic");
        return digest(final.scope) !== digest(options.family!.scope) || final.revision !== options.family!.revision; })();
    if (changed)
      throw new ContextRouteError("entry-task-changed", "The task changed while preparing context; refresh against the current binding.");
  }
  const identity = { retrievalMode: requestedRetrieval, revision, taskDigest: digest(task), configDigests, routingPaths, route: route.selected?.id ?? null,
    contextBudget: route.budget, contextBudgetAuthority: route.budgetAuthority,
    ...(options.projectInstructions ? { projectInstructions: options.projectInstructions } : {}),
    source: { mode: scope.mode, base: scope.base_ref, changes: scope.subject_digest },
    context: packet.entries.map(({ content, ...entry }) => entry),
    skills: packet.skills?.entries.map(({ content, reasons, ...entry }) => entry) ?? [],
    optionalSources: candidates.map(({ excerpt, ...entry }) => entry),
    localSkillSources: Object.fromEntries(localSkillDigests) };
  const procedureReferences = procedurePaths.map(path => ({ path, sourceDigest: candidates.find(candidate => candidate.id === path)?.sourceDigest ?? null,
    status: optional?.entries.some(entry => entry.id === path) ? optional.unitOrdering[path] || !passageAdvice?.judgments[path]?.procedure ? "delivered-unconfirmed-sections" : optional.omittedJudgedUnits.some(unit => unit.path === path)
      ? "delivered-subset-of-selected-sections" : "delivered-complete-selected-sections"
      : !admittedPaths.has(path) ? "source-unavailable-or-capture-limit"
      : !matchesPackPath(path, settings.legacy.allowedSourcePaths ?? []) || !settings.legacy.allowedDataClasses.includes("source") ? "source-scope-disabled"
      : passageAdvice?.omitted.find(item => item.path === path)?.reason ?? passageAdvice?.reason ?? "procedure-selection-unavailable" }));
  const retrieval = { requested: requestedRetrieval, effective: requestedRetrieval === "none" ? "none" : metadata?.delivered || passageAdvice?.decisions.some(decision => decision.delivered) || optional?.decision?.method === "provider" ? "semantic" : "local",
    providerAttempted: [...(metadata?.decisions ?? []), ...(passageAdvice?.decisions ?? []), ...[(relevanceAdvice as ContextAdvice | null)?.decision], ...(workflowRecommendation?.decision ? [workflowRecommendation.decision] : [])].some(decision => decision?.providerCalled === true) || optional?.decision?.providerCalled === true,
    trigger: nativePrompt ? "native-prompt" : "explicit-request",
    reason: requestedRetrieval === "none" ? "retrieval-not-requested" : requestedRetrieval === "local" ? "local-requested"
      : !aligned ? performance.now() >= timing.deadline ? "operation-deadline" : "native-workspace-alignment-required" : !(options.family?.scope ?? decisionScope) ? "semantic-scope-unavailable" : !providerPermitted ? familyReason ?? admission?.status ?? (entryAnchorUnready ? "entry-anchor-unready" : null) ?? (inactiveSelection ? metadataRuntime.eligibility("DL03", "context.metadata-relevance/1").reasons[0] ?? "metadata-policy-disabled" : "semantic-local-only") : metadata?.reason ?? "semantic-requested" };
  const selection = { retrieval, binding: taskBindingReceipt(binding), candidateCount: candidates.length, inventoryUnavailable: inventory.unavailable,
    capturedSourceFacts: capturedFacts?.coverage ?? null,
    metadataStage: { reason: metadata?.reason ?? "not-attempted", deadlineOffsetMs: metadataDeadline - timing.started,
      passageReserveMs: 0 },
    reason: !packet.ready ? "required-context-unavailable" : !retrieve ? "retrieval-not-requested" : !candidates.length && !supported.size ? projection.status.complete ? "no-local-match" : "no-local-match-index-incomplete" : !candidates.length ? automatic.excludedCount ? "no-permitted-candidates" : "no-optional-candidates"
      : optionalBudget < 2 ? "optional-budget-empty" : optional?.reason ?? "selection-unavailable",
    optionalDelivery: optional ? optional.entries.length ? "delivered" : "none" : "not-attempted",
    optionalClippedPaths: optional?.entries.filter(entry => entry.sourceRange || entry.sourceRanges).map(entry => entry.id) ?? [],
    passageAdvice: passageAdvice ? { reason: passageAdvice.reason, assessedCount: passageAdvice.assessed.length,
      procedures: passageAdvice.procedures, eligibleUnitCount: passageAdvice.eligibleUnitCount, preparedUnitCount: passageAdvice.preparedUnitCount,
      assessedUnitCount: passageAdvice.assessedUnitCount, elapsedMs: passageAdvice.elapsedMs,
      preparationMs: passageAdvice.preparationMs, packingMs: passageAdvice.packingMs,
      classificationBytes: passageAdvice.classificationBytes, deliveryExcerptBytes: optionalExcerptBytes,
      positiveCount: Object.values(passageAdvice.judgments).filter(item => item.interpretation === "positive").length,
      ...wholeFileExclusionPreview(passageAdvice.exclusions, optional?.omissionReasons ?? {}),
      uncertainOrderedCount: Object.keys(passageAdvice.unitOrder).length,
      suggestedCount: Object.keys(passageAdvice.judgments).length, omitted: passageAdvice.omitted.slice(0, 64),
      readings: passageAdvice.readings.slice(0, 64),
      readingCount: passageAdvice.readings.length, readingsTruncated: passageAdvice.readings.length > 64,
      omittedCount: passageAdvice.omitted.length, omissionsTruncated: passageAdvice.omitted.length > 64,
      receiptIds: passageAdvice.decisions.map(item => item.receiptId).filter(Boolean) } : null,
    optionalOmissionReasons: optional?.omissionReasons ?? {},
    optionalJudgmentLimitations: optional?.judgmentLimitations ?? {},
    automatic: { ...automatic, prefilter: "local ranked shortlist before bounded JEV advice; complete local inventory remains searchable" } };
  // Full decisions already have individual receipts. A normal command returns bounded previews,
  // never the entire index it was meant to keep out of the coding model's context.
  const metadataSummary = metadataReceiptPreview(metadata);
  const familyCompleted = options.family && admission?.paid ? finishContextSelection(root, options.family.id, options.family.step, familyRequest,
    metadata?.cursor ?? { version: 1, generation: projection.generation, batches: [] }) : null;
  const currentEntryId = options.family?.entryId ?? options.family?.id ?? null;
  const expansion = options.family ? { entry: currentEntryId, familyId: options.family.id, step: options.family.step, status: admission?.status ?? "local-only", completed: familyCompleted,
    transitionId: options.family.transitionId ?? null,
    nextStep: requestedRetrieval === "semantic" && options.family.step < 2 ? options.family.step + 1 : null, sharedAllowance: true, originalReadsAvailable: true } : null;
  const ambientSession = options.session ?? sessionId();
  const nativeSession = options.session ?? (binding.source === "session" ? ambientSession : null);
  let promptLink: { status: string; reason: string; entryId: string | null } = options.family
    ? { status: "linked", reason: "native-entry", entryId: currentEntryId }
    : { status: "unlinked", reason: ambientSession ? "binding-not-session-owned" : "session-unavailable", entryId: null };
  if (!options.family && binding.source === "session" && nativeSession) {
    try {
      const latest = latestSessionPrompt(root, nativeSession);
      promptLink.reason = latest.entry ? "explicit-request-outside-native-packet" : latest.reason;
      if (latest.entry) promptLink = { status: "observed", reason: "latest-session-observation-not-consumption", entryId: String(latest.entry.entryId) };
    }
    catch (error) {
      promptLink.reason = error instanceof ContextRouteError && /^[a-z][a-z0-9-]{0,79}$/u.test(error.code)
        ? error.code : "native-entry-inspection-unavailable";
    }
  }
  const execution = { workspace: root, worktreeLocator: workContext(root).locator,
    nativeSession, entryId: currentEntryId, familyId: options.family?.id ?? null, promptLink,
    definitionSource: inspectStartupHookSource(root).definitionRoot };
  const taskFacts = nativeSession ? readTaskFacts(root, nativeSession, {
    deadlineAt: timing.deadline, qualifyHistoricalChecks: false,
    ...(binding.context ? { expected: { taskId: binding.context.taskId, revision: binding.context.revision,
      ...(binding.attemptId ? { attemptId: binding.attemptId } : {}) } } : {}),
  }) : null;
  const receipt = { version: 3, ...runtimeExecutionIdentity(), workspace: root, receiptId, execution, createdAt: new Date().toISOString(), ...identity, selection, expansion,
    timing: timing.snapshot(providerPermitted ? metadata?.providerCallMs ?? 0 : null, retrieve ? projection.status.elapsedMs : null),
    projection: retrieve ? projectionReceiptPreview(projection, admittedPaths) : { ...projectionReceiptPreview(projection, admittedPaths), cache: "skipped", generation: null, extractedCount: null, reusedCount: null, pendingCount: null, elapsedMs: null, timing: null },
    procedureReferences: procedureReferences.slice(0, 64), procedureReferenceCount: procedureReferences.length,
    inputDigest: digest(identity), ready: packet.ready && !staleSources.length, blockers: packet.blockers,
    omissions: packet.omissions, skillOmissions: packet.skills?.omissions ?? [],
    optional: optional ? { selected: optional.entries.map(entry => entry.id), omitted: optional.omitted,
      omissionReasons: optional.omissionReasons,
      judgmentLimitations: optional.judgmentLimitations,
      unitOrdering: optional.unitOrdering,
      omittedJudgedUnits: optional.omittedJudgedUnits,
      decision: optional.decision, measurement: optional.measurement, reason: optional.reason } : null,
    relevanceAdvice, metadata: metadataSummary, workflowAdvice: workflowRecommendation, discovery, staleSources, outcome: staleSources.length ? "refused-stale-source" : packet.ready ? "delivered" : "blocked" };
  let receiptPersisted = true;
  try { writeContextRecord(join(contextStateRoot(root), "routes", `${receiptId}.json`), receipt); }
  catch (error) { if (!options.localOnly || !options.promptEntry) throw error; receiptPersisted = false; }
  if (receiptPersisted) projectContextMetric(contextStateRoot(root), { id: receiptId, workspace: root, capturedAt: receipt.createdAt,
    kind: "route", entryId: currentEntryId, familyId: options.family?.id ?? null, routeId: receiptId,
    taskId: binding.context?.taskId ?? null, taskRevision: binding.context?.revision ?? null, status: receipt.outcome,
    reason: metadata?.reason ?? selection.reason, counts: {
      eligible: metadata?.coverage.eligibleCount ?? null, permitted: metadata?.coverage.permittedCount ?? null,
      submitted: metadata?.coverage.submittedCount ?? null, answered: metadata?.coverage.answeredCount ?? null,
      cachedDescriptors: metadata?.sourceIndex.descriptorCoverage.cachedCount ?? null,
      permittedDescriptors: metadata?.sourceIndex.descriptorCoverage.descriptorPermittedCount ?? null,
      submittedDescriptors: metadata?.sourceIndex.descriptorCoverage.descriptorSubmittedCount ?? null,
      answeredDescriptors: metadata?.sourceIndex.descriptorCoverage.descriptorAnsweredCount ?? null,
      pathOnlyAnswered: metadata?.sourceIndex.descriptorCoverage.pathOnlyAnsweredCount ?? null,
      procedureFiles: procedurePaths.length, procedureUnits: passageAdvice?.procedures.eligibleUnits ?? null,
      procedureAssessed: passageAdvice?.procedures.assessedUnits ?? null, deliveredFiles: optional?.entries.length ?? 0,
      deliveredBytes: optional?.bytes ?? 0, totalMs: receipt.timing.totalMs, httpWorkMs: metadata?.httpTotalMs ?? null,
      admissionWorkMs: metadata?.admissionTotalMs ?? null, replayedBatches: metadata?.coverage.replayedBatches ?? 0,
      familyByteLimit: settings.contextBudget.maxRequestBytes, familyCallLimit: settings.contextBudget.maxCalls,
      operationBudgetMs: receipt.timing.operationBudgetMs,
    } });
  // The route receipt owns per-path diagnostics. Repeating its preview in every immutable
  // exposure episode would exhaust the bounded outcome reader during an adoption study.
  const { priorityPreview: _preview, ...automaticExposure } = selection.automatic;
  if (receiptPersisted) recordEntryExposure(contextStateRoot(root), { caller: options.promptEntry ? "prompt-context-route" : "context-route", entryKind: "context-delivery", scope: decisionScope,
    native: { receiptId, inputDigest: receipt.inputDigest }, exposure: { ...selection, automatic: automaticExposure, reached: true,
      delivered: receipt.ready, used: null, acceptedOutcome: "unknown", totalModelTokens: null, outsideEntryActivity: "unknown" },
    decisions: [(relevanceAdvice as ContextAdvice | null)?.decision?.receiptId, optional?.decision?.receiptId,
      ...(metadata?.decisions.map(item => item.receiptId) ?? []), ...(passageAdvice?.decisions.map(item => item.receiptId) ?? [])].filter((id): id is string => typeof id === "string") });
  if (staleSources.length) throw new Error("Context sources changed while preparing the routed packet");
  return { ...packet, execution, taskFacts, route, routingPaths, receiptId, receiptPersisted, inputDigest: receipt.inputDigest, revision, source: identity.source,
    ...(identity.projectInstructions ? { projectInstructions: identity.projectInstructions } : {}),
    timing: receipt.timing,
    projection: receipt.projection,
    expansion: expansion ? { ...expansion, argv: expansion.nextStep ? ["project-governance", "context-route", "--entry", expansion.entry,
      "--expansion", String(expansion.nextStep), "--retrieval", "semantic", "--task", task, "--revision", revision] : null } : null,
    procedureReferences: receipt.procedureReferences, procedureReferenceCount: receipt.procedureReferenceCount,
    optional, metadata: metadataSummary, relevanceAdvice: relevanceAdvice as ContextAdvice | null, workflowAdvice: workflowRecommendation,
    optionalBudget, optionalOmitted: optional?.omitted ?? optionalPaths, discovery, selection };
  } catch (error) {
    if (deferredInvocation) metadataRuntime.closeContextInvocation(deferredInvocation.scope, deferredInvocation.id);
    // A failed delivery must not strand the remaining allowance or erase already-paid batches.
    if (options.family && admission?.paid) finishContextSelection(root, options.family.id, options.family.step, familyRequest, failureCursor);
    throw error;
  }
}
