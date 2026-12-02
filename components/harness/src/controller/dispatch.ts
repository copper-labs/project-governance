/** The task ledger owns dispatch intent, allowance and control. The resource registry owns the actual lease. */
import { contentAddress, type Store } from "../store/store.ts";
import { parsePlanReference } from "../model/plan-reference.ts";
import { selectRoute, type AssignmentRouting, type WorkClass, type Route } from "./routing.ts";
import { assertDesignAssignment, currentDesignApproval, designLaneKey, designRouteBinding, isDesignWorkClass,
    type DesignLane, type DesignSelection } from "./design-approval.ts";

type Scope = {
    id: string;
    taskId: string;
    taskVersion: number;
    grant: string;
    packetDigest: string;
} & ({ planDigest: string; design?: never } |
    { planDigest: null; design: { approval: string; briefDigest: string; selection?: DesignSelection } });

type ReviewAllowance = { kind: "lesson-review"; deadline: number };

export type DispatchIntent = Scope & {
    assignmentId: string;
    routeId: string;
    reason: string;
    authorization: string | null;
    resource: string;
    state: "intent" | "prepared" | "submitting" | "submitted" | "unknown" | "settling" | "settled" | "withdrawing" | "withdrawn";
    leaseGeneration: number | null;
    handle: string | null;
    receipt: string | null;
    cleanupReceipt?: string;
    notStarted?: true;
    refusal?: string;
    allowance?: ReviewAllowance;
};

export interface ControlState {
    control: "runnable" | "paused" | "stopped";
    intentRevision?: number;
    deadline: number;
    limit: number;
    used: number;
    lessonReviewUsed?: 1;
    dispatch: DispatchIntent | null;
}

type DispatchBudget = Pick<ControlState, "deadline" | "limit" | "used"> & { window?: string };
const designBudgetKind = "design-dispatch-budget";
const designControlKind = "design-task-control";
export const designDispatchMinimumMs = 15_000;
type TaskControl = Pick<ControlState, "control" | "intentRevision">;

type Admission = Scope & {
    resource: string;
    routes: readonly Route[];
    order: Readonly<Partial<Record<WorkClass, readonly string[]>>>;
    assignment: Omit<AssignmentRouting, "dispatchesRemaining">;
    allowance?: ReviewAllowance;
};

function remaining(state: ControlState, allowance?: ReviewAllowance) {
    return allowance ? Number(state.lessonReviewUsed !== 1) : state.limit - state.used;
}

function requestAddress(value: unknown) {
    return contentAddress(JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
        : item));
}

export class DispatchController {
    private readonly store: Store;
    private readonly now: () => number;
    private readonly designLane: DesignLane | undefined;
    private readonly controlKind: string;

    constructor(store: Store, now: () => number = Date.now, designLane?: DesignLane) {
        this.store = store;
        this.now = now;
        this.designLane = designLane && { ...designLane };
        this.controlKind = this.designLane ? `design-dispatch-control:${designLaneKey(this.designLane)}` : "dispatch-control";
    }

    read(taskId: string): ControlState | null {
        const state = this.store.latestEvent(taskId, this.controlKind)?.detail;
        if (!state) return null;
        if (!this.designLane) return state as ControlState;
        const controls = this.designControl(taskId);
        if (!controls) throw new Error("controller-design-budget-missing");
        return { ...controls, dispatch: (state as Pick<ControlState, "dispatch">).dispatch };
    }

    private designBudget(taskId: string) {
        const row = this.store.latestEvent(taskId, designBudgetKind);
        return row ? { value: row.detail as DispatchBudget, version: row.eventId } : null;
    }

    private taskControl(taskId: string): TaskControl {
        const plan = this.store.latestEvent(taskId, "dispatch-control")?.detail as TaskControl | undefined;
        const early = this.store.latestEvent(taskId, designControlKind)?.detail as TaskControl | undefined;
        return plan ?? early ?? { control: "runnable" };
    }

    private designControl(taskId: string): ControlState | null {
        const budget = this.designBudget(taskId)?.value;
        if (!budget) return null;
        const { control, intentRevision } = this.taskControl(taskId);
        const { deadline, limit, used } = budget;
        return { deadline, limit, used, control, ...(intentRevision === undefined ? {} : { intentRevision }), dispatch: null };
    }

    private publish(taskId: string, state: ControlState) {
        if (this.designLane) {
            const previous = this.designBudget(taskId)?.value;
            const { limit, deadline, used, dispatch } = state;
            if (previous?.used !== used) this.store.appendEvent(taskId, designBudgetKind, { limit, deadline, used,
                ...(previous?.window ? { window: previous.window } : {}) });
            this.store.appendEvent(taskId, this.controlKind, { dispatch });
            return state;
        }
        this.store.appendEvent(taskId, this.controlKind, state);
        return state;
    }

    initialize(taskId: string, limit: number, deadline: number) {
        return this.store.atomic(() => {
            if (!this.store.readTask(taskId)) throw new Error("controller-task-unavailable");
            const previous = this.read(taskId);
            if (previous) {
                if (previous.limit !== limit || previous.deadline !== deadline) throw new Error("controller-allowance-conflict");
                return previous;
            }
            const designBudget = this.designLane ? this.designBudget(taskId)?.value : undefined;
            if (designBudget && (designBudget.limit !== limit || designBudget.deadline !== deadline))
                throw new Error("controller-allowance-conflict");
            if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(deadline) || deadline <= this.now())
                throw new Error("controller-allowance-invalid");
            const observed = this.taskControl(taskId);
            return this.publish(taskId, { control: observed.control, deadline, limit,
                ...(observed.intentRevision === undefined ? {} : { intentRevision: observed.intentRevision }),
                used: designBudget?.used ?? 0, dispatch: null });
        });
    }

    controlSnapshot(taskId: string) {
        const state = this.read(taskId) ?? this.designControl(taskId);
        return state ? { revision: state.intentRevision ?? 0, state } : null;
    }

    designAllowance(taskId: string) {
        const budget = this.designBudget(taskId);
        if (!budget) return null;
        const { limit, used, deadline, window } = budget.value;
        const canRenew = this.taskControl(taskId).control === "runnable" &&
            (used >= limit || deadline - this.now() < designDispatchMinimumMs) &&
            !this.store.hasOutstandingDesignDispatch(taskId);
        return { limit, used, deadline, window: window ?? null, version: budget.version, canRenew };
    }

    /** Only an explicit, versioned renewal can replace an exhausted shared design allowance. */
    renewDesignAllowance(input: { taskId: string; taskVersion: number; expectedBudget: string; requestId: string;
        limit: number; durationMs: number; authority: string }, revalidate: () => void) {
        if (!/^[A-Za-z0-9._:-]{1,160}$/u.test(input.requestId) || !Number.isSafeInteger(input.limit) ||
            input.limit < 1 || input.limit > 64 || !Number.isSafeInteger(input.durationMs) ||
            input.durationMs < 30_000 || input.durationMs > 86_400_000)
            throw new Error("controller-design-allowance-invalid");
        return this.store.atomic(() => {
            const kind = "design-allowance-renewed", id = requestAddress([kind, input.requestId]), identity = requestAddress(input);
            const original = this.store.readEvent(id);
            if (original) {
                const row = original.detail as { identity: string; result: NonNullable<ReturnType<DispatchController["designAllowance"]>> };
                if (original.kind !== kind || original.taskId !== input.taskId || row.identity !== identity)
                    throw new Error("controller-design-allowance-request-conflict");
                return row.result;
            }
            revalidate();
            const task = this.store.readTask(input.taskId), budget = this.designAllowance(input.taskId);
            if (!task || task.status !== "open" || task.version !== input.taskVersion)
                throw new Error("controller-design-revision-changed");
            if (!budget || budget.version !== input.expectedBudget) throw new Error("controller-design-allowance-changed");
            if (!budget.canRenew) throw new Error("controller-design-allowance-not-renewable");
            this.store.appendEvent(input.taskId, designBudgetKind,
                { limit: input.limit, used: 0, deadline: this.now() + input.durationMs, window: id });
            const result = this.designAllowance(input.taskId)!;
            this.store.appendEvent(input.taskId, kind, { identity, result, previous: budget }, id);
            return result;
        });
    }

    /** Trusted host commands compare both task and control revisions before changing intent. */
    applyControl(input: { taskId: string; taskVersion: number; expectedControlRevision: number;
        commandId: string; command: "pause" | "resume" | "stop"; authority?: string }, revalidate?: () => void) {
        if (!/^[A-Za-z0-9._:-]{1,160}$/u.test(input.commandId) || !["pause", "resume", "stop"].includes(input.command))
            throw new Error("controller-command-invalid");
        return this.store.atomic(() => {
            const kind = "operator-control";
            const eventId = requestAddress([kind, input.commandId]), identity = requestAddress(input);
            const prior = this.store.readEvent(eventId);
            if (prior) {
                const detail = prior.detail as { identity: string; result: NonNullable<ReturnType<DispatchController["controlSnapshot"]>> };
                if (prior.taskId !== input.taskId || prior.kind !== kind || detail.identity !== identity)
                    throw new Error("controller-command-id-conflict");
                return detail.result;
            }
            revalidate?.();
            const task = this.store.readTask(input.taskId), current = this.controlSnapshot(input.taskId);
            if (!task || (task.status !== "open" && task.status !== "needs-input") || task.version !== input.taskVersion)
                throw new Error("controller-command-task-changed");
            if (!current || current.revision !== input.expectedControlRevision)
                throw new Error("controller-command-intent-changed");
            this.setControl(input.taskId, input.command);
            const result = this.controlSnapshot(input.taskId)!;
            this.store.appendEvent(input.taskId, kind, { identity, result }, eventId);
            return result;
        });
    }

    setControl(taskId: string, operation: "pause" | "resume" | "stop") {
        return this.store.atomic(() => {
            const planController = this.designLane ? new DispatchController(this.store, this.now) : this;
            const plan = planController.read(taskId);
            const state = plan ?? this.designControl(taskId);
            if (!state) throw new Error("controller-task-uninitialized");
            if (state.control === "stopped" && operation !== "stop") throw new Error("controller-stopped");
            const control: TaskControl["control"] = operation === "pause" ? "paused" : operation === "stop" ? "stopped" : "runnable";
            if (state.control !== control) {
                const intent = { control, intentRevision: (state.intentRevision ?? 0) + 1 };
                if (plan) planController.publish(taskId, { ...plan, ...intent });
                else this.store.appendEvent(taskId, designControlKind, intent);
            }
            return this.controlSnapshot(taskId)!.state;
        });
    }

    prepare(input: Admission): ControlState {
        const { taskId, taskVersion, planDigest, design, grant, id, packetDigest, resource, assignment, allowance } = input;
        return this.store.atomic(() => {
            const designLane = Boolean(this.designLane);
            if ((planDigest === null) !== designLane || Boolean(design) !== designLane || isDesignWorkClass(assignment.workClass) !== designLane ||
                design && Object.keys(design).some(key => key !== "approval" && key !== "briefDigest"))
                throw new Error("controller-dispatch-scope-changed");
            const key = requestAddress(["dispatch-intent", id]);
            const identity = requestAddress({ taskId, taskVersion, planDigest, grant, id, packetDigest, resource, assignment,
                ...(design ? { design, lane: this.designLane } : {}), ...(allowance ? { allowance } : {}) });
            const original = this.store.readEvent(key);
            if (original) {
                const originalState = original.detail as { identity: string; state: ControlState };
                if (original.taskId !== taskId || original.kind !== "dispatch-intent" || originalState.identity !== identity)
                    throw new Error("controller-operation-conflict");
                if (design) {
                    const current = this.read(taskId);
                    if (current?.dispatch?.id === id) return current;
                    const dispatch = this.settledOperation(taskId, id) ?? this.withdrawnOperation(taskId, id) ?? originalState.state.dispatch;
                    return { ...this.designControl(taskId)!, dispatch };
                }
                return originalState.state;
            }
            const state = this.current(taskId);
            const approval = this.assertCurrent(input);
            if (approval) assertDesignAssignment(approval, assignment);
            const now = this.now();
            if (Boolean(allowance) !== (assignment.workClass === "lesson-review") ||
                allowance && (allowance.kind !== "lesson-review" || !Number.isSafeInteger(allowance.deadline) || allowance.deadline > now + 90000))
                throw new Error("controller-allowance-invalid");
            if (state.control !== "runnable" || now >= (allowance?.deadline ?? state.deadline)) throw new Error("controller-not-runnable");
            if (state.dispatch && !["settled", "withdrawn"].includes(state.dispatch.state)) throw new Error("controller-dispatch-outstanding");
            const routes = approval ? input.routes.filter(route => route.id === approval.route.id && route.access === approval.route.access &&
                route.capabilities.every(capability => capability === "read") &&
                designRouteBinding(route).digest === approval.route.digest) : input.routes;
            const choice = selectRoute(routes, input.order, { ...assignment, dispatchesRemaining: remaining(state, allowance) });
            if (choice.state === "blocked") throw new Error(choice.reason);
            if (choice.reason === "escalate-once") {
                if (!choice.authorization) throw new Error("controller-escalation-authorization-required");
                const consumption = requestAddress(["dispatch-escalation", taskId, choice.authorization]);
                if (this.store.readEvent(consumption)) throw new Error("controller-escalation-authorization-used");
                this.store.appendEvent(taskId, "escalation-consumed", { authorization: choice.authorization, assignmentId: assignment.id,
                    operationId: id }, consumption);
            }
            const subject = approval && input.planDigest === null ? { planDigest: null,
                design: { approval: input.design.approval, briefDigest: input.design.briefDigest,
                    selection: { route: approval.route, destination: approval.destination } } }
                : { planDigest: input.planDigest! };
            const dispatch: DispatchIntent = { ...subject, id, taskId, taskVersion, grant, assignmentId: assignment.id,
                routeId: choice.route.id, reason: choice.reason, authorization: choice.authorization ?? null, packetDigest, resource,
                state: "intent", leaseGeneration: null, handle: null, receipt: null, ...(allowance ? { allowance } : {}) };
            this.store.appendEvent(taskId, "dispatch-intent", { identity, state: { ...state, dispatch } }, key);
            return this.publish(taskId, { ...state, dispatch });
        });
    }

    bindLease(taskId: string, id: string, acquire: (dispatch: DispatchIntent) => number) {
        return this.transition(taskId, id, (state, dispatch) => {
            if (dispatch.state !== "intent" || state.control !== "runnable" || this.now() >= (dispatch.allowance?.deadline ?? state.deadline) ||
                remaining(state, dispatch.allowance) < 1)
                return state;
            this.assertCurrent(dispatch, true);
            // A separate resource commit can survive a crash before this binding. Retry under the same key.
            const generation = acquire(dispatch);
            if (!Number.isSafeInteger(generation) || generation < 1) throw new Error("controller-invalid-lease");
            return { ...state, dispatch: { ...dispatch, state: "prepared", leaseGeneration: generation } };
        });
    }

    beginWithdrawal(taskId: string, id: string, refusal?: string) {
        return this.transition(taskId, id, (state, dispatch) => {
            if (dispatch.state === "withdrawing" || dispatch.state === "withdrawn") return state;
            if (!["intent", "prepared"].includes(dispatch.state))
                throw new Error("controller-dispatch-already-in-flight");
            if (!refusal && !this.canWithdraw(taskId, state)) throw new Error("controller-withdrawal-requires-pause");
            return { ...state, dispatch: { ...dispatch, state: "withdrawing", ...(refusal ? { refusal } : {}) } };
        });
    }

    withdraw(taskId: string, id: string, releaseUnsentLease: (dispatch: DispatchIntent) => void) {
        return this.transition(taskId, id, (state, dispatch) => {
            if (dispatch.state === "withdrawn") return state;
            if (dispatch.state !== "withdrawing") throw new Error("controller-withdrawal-unconfirmed");
            releaseUnsentLease(dispatch);
            const withdrawn = { ...dispatch, state: "withdrawn" } as const;
            if (dispatch.allowance || dispatch.design)
                this.store.appendEvent(taskId, "dispatch-withdrawn", withdrawn, requestAddress(["dispatch-withdrawn", id]));
            return { ...state, dispatch: withdrawn };
        });
    }

    claim(taskId: string, id: string, assertGrantAndLease: (dispatch: DispatchIntent) => void) {
        return this.transition(taskId, id, (state, dispatch) => {
            if (dispatch.state !== "prepared" || state.control !== "runnable" || remaining(state, dispatch.allowance) < 1 ||
                this.now() >= (dispatch.allowance?.deadline ?? state.deadline)) throw new Error("controller-dispatch-not-claimable");
            this.assertCurrent(dispatch, true);
            assertGrantAndLease(dispatch);
            return { ...state, ...(dispatch.allowance ? { lessonReviewUsed: 1 as const } : { used: state.used + 1 }),
                dispatch: { ...dispatch, state: "submitting" } };
        });
    }

    acknowledge(taskId: string, id: string, handle: string) {
        return this.transition(taskId, id, (state, dispatch) => {
            if (dispatch.state === "submitted" && dispatch.handle === handle) return state;
            if (!handle || !["submitting", "unknown"].includes(dispatch.state) || (dispatch.handle && dispatch.handle !== handle))
                throw new Error("controller-acknowledgement-conflict");
            return { ...state, dispatch: { ...dispatch, state: "submitted", handle } };
        });
    }

    unknown(taskId: string, id: string) {
        return this.transition(taskId, id, (state, dispatch) => {
            if (dispatch.state === "unknown") return state;
            if (!["submitting", "submitted"].includes(dispatch.state)) throw new Error("controller-not-in-flight");
            return { ...state, dispatch: { ...dispatch, state: "unknown" } };
        });
    }

    recordTerminal(taskId: string, id: string, receipt: string, cleanupReceipt: string | null, notStarted = false) {
        return this.transition(taskId, id, (state, dispatch) => {
            if (!receipt || (dispatch.receipt && dispatch.receipt !== receipt) ||
                (dispatch.cleanupReceipt && cleanupReceipt && dispatch.cleanupReceipt !== cleanupReceipt))
                throw new Error("controller-terminal-receipt-conflict");
            if (dispatch.state === "settled" || dispatch.state === "settling") return state;
            if (!["submitted", "unknown", "submitting"].includes(dispatch.state))
                throw new Error("controller-settlement-conflict");
            const spent = dispatch.allowance ? state.lessonReviewUsed === 1 : state.used > 0;
            if (notStarted && (!cleanupReceipt || !spent || dispatch.handle || dispatch.receipt || dispatch.state === "submitted"))
                throw new Error("controller-not-started-conflict");
            const { lessonReviewUsed, ...control } = state;
            return { ...control, used: state.used - Number(notStarted && !dispatch.allowance),
                ...(lessonReviewUsed && !(notStarted && dispatch.allowance) ? { lessonReviewUsed } : {}), dispatch: { ...dispatch,
                state: cleanupReceipt ? "settling" : "unknown", receipt,
                ...(notStarted ? { notStarted: true as const } : {}), ...(cleanupReceipt ? { cleanupReceipt } : {}) } };
        });
    }

    settledOperation(taskId: string, id: string): DispatchIntent | null {
        const kind = this.designLane ? "design-dispatch-settled" : "dispatch-settled";
        const event = this.store.readEvent(requestAddress([kind, id]));
        if (!event) return null;
        if (event.taskId !== taskId || event.kind !== kind)
            throw new Error("controller-operation-mismatch");
        return event.detail as DispatchIntent;
    }

    withdrawnOperation(taskId: string, id: string): DispatchIntent | null {
        const event = this.store.readEvent(requestAddress(["dispatch-withdrawn", id]));
        if (!event) return null;
        if (event.taskId !== taskId || event.kind !== "dispatch-withdrawn")
            throw new Error("controller-operation-mismatch");
        return event.detail as DispatchIntent;
    }

    settle(taskId: string, id: string) {
        return this.transition(taskId, id, (state, dispatch) => {
            if (dispatch.state === "settled") return state;
            if (dispatch.state !== "settling" || !dispatch.cleanupReceipt || !dispatch.receipt)
                throw new Error("controller-settlement-conflict");
            const settled = { ...dispatch, state: "settled" } as const;
            const kind = this.designLane ? "design-dispatch-settled" : "dispatch-settled";
            this.store.appendEvent(taskId, kind, settled, requestAddress([kind, id]));
            return { ...state, dispatch: settled };
        });
    }

    canWithdraw(taskId: string, state: ControlState) {
        if (!state.dispatch || !["intent", "prepared"].includes(state.dispatch.state)) return false;
        const task = this.store.readTask(taskId);
        return state.control === "stopped" || state.control === "paused" || this.now() >= (state.dispatch.allowance?.deadline ?? state.deadline) ||
            remaining(state, state.dispatch.allowance) < 1 ||
            !task || task.status !== "open" || task.version !== state.dispatch.taskVersion;
    }

    private current(taskId: string) {
        const state = this.read(taskId);
        if (!state) throw new Error("controller-task-uninitialized");
        return state;
    }

    private assertCurrent(scope: Scope, prepared = false) {
        const task = this.store.readTask(scope.taskId);
        if (this.designLane) {
            if (!task || task.status !== "open" || task.version !== scope.taskVersion)
                throw new Error("controller-design-revision-changed");
            if (scope.planDigest !== null || !scope.grant) throw new Error("controller-design-approval-required");
            const { approval: reference, briefDigest, selection } = scope.design;
            const approval = currentDesignApproval(this.store, scope.taskId, this.designLane,
                { id: scope.id, taskVersion: scope.taskVersion, packetDigest: scope.packetDigest, approval: reference, briefDigest });
            if (prepared && (!selection || requestAddress(selection.route) !== requestAddress(approval.route) ||
                selection.destination !== approval.destination))
                throw new Error("controller-design-route-changed");
            return approval;
        }
        const item = task?.items.find(value => value.kind === "plan-reference" && !value.revoked);
        if (!task || task.status !== "open" || task.version !== scope.taskVersion ||
            !item || item.provenance !== "operator" || parsePlanReference(JSON.parse(item.body)).definition_digest !== scope.planDigest)
            throw new Error("controller-task-plan-changed");
        if (!scope.grant) throw new Error("controller-grant-required");
    }

    private transition(taskId: string, id: string, update: (state: ControlState, dispatch: DispatchIntent) => ControlState) {
        return this.store.atomic(() => {
            const state = this.current(taskId);
            if (!state.dispatch || state.dispatch.id !== id) throw new Error("controller-operation-mismatch");
            const next = update(state, state.dispatch);
            return next === state ? state : this.publish(taskId, next);
        });
    }
}
