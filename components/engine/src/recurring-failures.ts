/** Reduce comparable evidence as of a frozen owner window. */
export type FailureEvidence =
  | { type: "owner-disposition"; task: string; opened: string; state: "open" | "waived" | "superseded";
      event: string; sequence: number; time: number }
  | { type: "unknown"; task: string; event: string; sequence: number; time: number }
  | { type: "assigned"; task: string; area: string; event: string; sequence: number; time: number }
  | { type: "disposition"; task: string; state: "open" | "closed" | "paused" | "waived" | "superseded";
      event: string; sequence: number; time: number }
  | { type: "failed" | "verified"; task: string; criterion: string; checker: string; subject: string;
      candidate: string; attempt: string; event: string; sequence: number; time: number };

export interface FailureWindow {
  start: number;
  cutoff: number;
  position: number;
  quietMs: number;
  repeatFailures: number;
}

type Episode = {
  task: string; criterion: string; checker: string; subject: string; opened: string;
  lastFailure: string; lastProgress: number; area: string | null; failed: string[]; accepted?: string;
};

export function recurringFailures(events: readonly FailureEvidence[], window: FailureWindow) {
  const assignments = new Map<string, { areas: Set<string>; current: string }>();
  const dispositions = new Map<string, Extract<FailureEvidence, { type: "disposition" }>["state"]>();
  const ownerDispositions = new Map<string, "open" | "waived" | "superseded">();
  const pending = new Map<string, Episode>();
  const history: Episode[] = [];
  const seen = new Set<string>();
  const unknown = new Set<string>();
  const ordered = events.filter(event => event.sequence <= window.position && event.time <= window.cutoff)
    .sort((left, right) => left.sequence - right.sequence);
  for (const event of ordered) {
    if (seen.has(event.event)) continue;
    seen.add(event.event);
    if (event.type === "unknown") { unknown.add(event.task); continue; }
    if (event.type === "assigned") {
      let record = assignments.get(event.task);
      if (!record) {
        record = { areas: new Set(), current: event.area };
        assignments.set(event.task, record);
      }
      record.current = event.area;
      if (event.time >= window.start) record.areas.add(event.area);
      continue;
    }
    if (event.type === "disposition") { dispositions.set(event.task, event.state); continue; }
    if (event.type === "owner-disposition") { ownerDispositions.set(event.opened, event.state); continue; }
    const key = JSON.stringify([event.task, event.criterion, event.checker, event.subject]);
    const active = pending.get(key);
    if (event.type === "verified") {
      if (active) {
        active.accepted = event.event;
        pending.delete(key);
      }
      continue;
    }
    if (active) {
      if (!active.failed.includes(event.attempt)) {
        active.failed.push(event.attempt);
        active.lastProgress = Math.max(active.lastProgress, event.time);
        active.lastFailure = event.event;
      }
    } else {
      const opened = { task: event.task, criterion: event.criterion, checker: event.checker, subject: event.subject,
        opened: event.event, lastFailure: event.event, lastProgress: event.time,
        area: assignments.get(event.task)?.current ?? null, failed: [event.attempt] };
      pending.set(key, opened);
      history.push(opened);
    }
  }

  const episodes = history.map(({ failed, ...episode }) => {
    const override = ownerDispositions.get(episode.opened);
    const state = override && override !== "open" ? override : dispositions.get(episode.task) ?? "open";
    const closed = state === "closed" && !episode.accepted;
    const quiet = state === "open" && !episode.accepted && window.cutoff - episode.lastProgress >= window.quietMs;
    return { ...episode, state, quiet, closed, repeated: failed.length >= window.repeatFailures,
      failedAttempts: failed.length };
  });
  const areaRows = new Map<string, {
    assigned: Set<string>; unknown: Set<string>; affected: Set<string>; open: Set<string>; closed: Set<string>; repeatedVerified: Set<string>;
  }>();
  for (const [task, assignment] of assignments) for (const area of assignment.areas) {
    if (!areaRows.has(area)) areaRows.set(area, { assigned: new Set(), unknown: new Set(), affected: new Set(),
      open: new Set(), closed: new Set(), repeatedVerified: new Set() });
    const row = areaRows.get(area)!;
    row.assigned.add(task);
    if (unknown.has(task)) row.unknown.add(task);
  }
  for (const episode of episodes) {
    const row = episode.area === null ? null : areaRows.get(episode.area);
    if (!row?.assigned.has(episode.task) || ["paused", "waived", "superseded"].includes(episode.state)) continue;
    if (episode.quiet) row.open.add(episode.task);
    if (episode.closed) row.closed.add(episode.task);
    if (episode.accepted && episode.repeated) row.repeatedVerified.add(episode.task);
    if (episode.quiet || episode.closed || episode.accepted && episode.repeated) row.affected.add(episode.task);
  }
  const areas = [...areaRows].sort(([left], [right]) => left.localeCompare(right))
    .map(([area, row]) => ({ area, assigned: row.assigned.size, unknown: row.unknown.size, affected: row.affected.size, open: row.open.size,
      closed: row.closed.size, repeatedVerified: row.repeatedVerified.size }));
  const unknownTasks = [...unknown].sort();
  const unassignedUnknownTasks = unknownTasks.filter(task => !assignments.has(task));
  const unknownAreas = [...new Set(unknownTasks.flatMap(task => {
    const assignment = assignments.get(task);
    return assignment ? [assignment.current, ...assignment.areas] : [];
  }))].sort();
  const unknownArea = new Set([...unassignedUnknownTasks, ...episodes.filter(row => row.area === null).map(row => row.task)]).size;
  return { episodes, areas, unknownTasks, unknownArea, unknownAreas, unassignedUnknownTasks };
}
