interface TraceInterval {
  startedAt: string | null;
  endedAt: string | null;
  state: string;
}

export function traceWallMs(startedAt: string | null | undefined, end: number) {
  const start = startedAt ? Date.parse(startedAt) : NaN;
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
}

/** One clock bounds every running check. Report the interval with at least two active runs once. */
export function traceCheckTiming(checks: readonly TraceInterval[], observedAt: number) {
  const changes = checks.flatMap(({ startedAt, endedAt, state }) => {
    const start = startedAt ? Date.parse(startedAt) : NaN;
    const end = endedAt ? Date.parse(endedAt) : state === "running" ? observedAt : NaN;
    return Number.isFinite(start) && Number.isFinite(end) && start <= end && end <= observedAt
      ? [{ time: start, delta: 1 }, { time: end, delta: -1 }] : [];
  }).sort((left, right) => left.time - right.time);
  if (!changes.length) return { wallMs: null, overlapMs: null, timed: 0 };
  let previous = changes[0]!.time, active = 0, overlapMs = 0;
  for (const { time, delta } of changes) {
    if (active > 1) overlapMs += time - previous;
    active += delta;
    previous = time;
  }
  return { wallMs: previous - changes[0]!.time, overlapMs, timed: changes.length / 2 };
}

type TokenUsage = { model: string; inputTokens: number | null; outputTokens: number | null };
type Usage = TokenUsage & { state: string; startedAt: string | null };
type RemoteUsage = Usage & { provider: "claude" | "codex"; modelUsage?: TokenUsage[] };

export function traceModelUsage(local: readonly Usage[], remote: readonly RemoteUsage[]) {
  const totals = new Map<string, {
    basis: "model" | "session" | "breakdown";
    access: "local" | "remote"; model: string; attempts: number; inputTokens: number | null;
    outputTokens: number | null; inputReported: number; outputReported: number;
  }>();
  const add = (access: "local" | "remote", basis: "model" | "session" | "breakdown",
      { model, inputTokens, outputTokens }: TokenUsage) => {
    const key = JSON.stringify([access, basis, model]);
    const row = totals.get(key) ?? { access, basis, model, attempts: 0, inputTokens: null, outputTokens: null,
      inputReported: 0, outputReported: 0 };
    row.attempts++;
    if (inputTokens !== null) {
      row.inputTokens = (row.inputTokens ?? 0) + inputTokens;
      row.inputReported++;
    }
    if (outputTokens !== null) {
      row.outputTokens = (row.outputTokens ?? 0) + outputTokens;
      row.outputReported++;
    }
    totals.set(key, row);
  };
  for (const span of local) if (span.state !== "not-started" && span.startedAt) add("local", "model", span);
  for (const span of remote) {
    add("remote", span.provider === "claude" ? "session" : "model", span);
    for (const usage of span.modelUsage ?? []) add("remote", "breakdown", usage);
  }
  return [...totals.values()].map(row => ({
    ...row, inputTokens: Number.isSafeInteger(row.inputTokens) ? row.inputTokens : null,
    outputTokens: Number.isSafeInteger(row.outputTokens) ? row.outputTokens : null,
  }));
}
