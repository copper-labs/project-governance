/** Route advice consumes observed capabilities and allowance. The dispatcher reserves resources separately. */
export type WorkClass = "research" | "architecture" | "writing" | "implementation" | "local-qa" | "feature-review" | "lesson-review" | "tooling";
export type RouteAccess = "local" | "subscription" | "api";
export interface Route {
    id: string;
    model: string | null;
    access: RouteAccess;
    session: string;
    evidence: string | null;
    available: boolean;
    contextLimit: number;
    capabilities: readonly string[];
    /** Enforceable limit in the account's configured spend unit. */
    maximumCharge: number | null;
}

export interface AssignmentRouting {
    id: string;
    workClass: WorkClass;
    authorizedRoutes: readonly string[];
    permittedAccess: readonly RouteAccess[];
    requiredCapabilities: readonly string[];
    contextUnits: number;
    dispatchesRemaining: number;
    chargeRemaining: number | null;
    authorSessions: readonly string[];
    requiresExactModel: boolean;
    escalateOnce?: { assignmentId: string; routeId: string; authorization: string };
    next?: { assignmentId: string; routeId: string };
    taskPin?: string;
}

export type RoutingResult =
    | { state: "selected"; route: Route; reason: "escalate-once" | "next-pin" | "task-pin" | "auto"; authorization?: string }
    | { state: "blocked"; reason: string; routeId?: string };

function ineligible(route: Route | undefined, request: AssignmentRouting, exact: boolean): string | null {
    if (!route || !route.evidence) return "route-unqualified";
    if (!request.authorizedRoutes.includes(route.id) || !request.permittedAccess.includes(route.access))
        return "route-unauthorized";
    if (!route.available) return "route-unavailable";
    if ((exact || request.requiresExactModel) && route.model === null) return "model-identity-unconfirmed";
    if (request.authorSessions.includes(route.session)) return "independent-review-required";
    if (route.contextLimit < request.contextUnits) return "context-limit";
    if (request.requiredCapabilities.some(capability => !route.capabilities.includes(capability))) return "missing-capability";
    if (request.chargeRemaining !== null && route.access !== "local" &&
        (route.maximumCharge === null || route.maximumCharge > request.chargeRemaining)) return "charge-limit";
    return null;
}

export function selectRoute(routes: readonly Route[], order: Readonly<Partial<Record<WorkClass, readonly string[]>>>,
    request: AssignmentRouting): RoutingResult {
    if (request.dispatchesRemaining < 1) return { state: "blocked", reason: "dispatch-allowance-exhausted" };
    const choices = new Map(routes.map(route => [route.id, route]));
    if (choices.size !== routes.length) throw new Error("duplicate project route identity");
    const select = (routeId: string, reason: Extract<RoutingResult, { state: "selected" }>["reason"], authorization?: string): RoutingResult => {
        const route = choices.get(routeId), reasonBlocked = ineligible(route, request, reason !== "auto");
        return route && !reasonBlocked ? { state: "selected", route, reason, ...(authorization ? { authorization } : {}) }
            : { state: "blocked", routeId, reason: reasonBlocked ?? "route-unqualified" };
    };
    if (request.escalateOnce?.assignmentId === request.id)
        return select(request.escalateOnce.routeId, "escalate-once", request.escalateOnce.authorization);
    if (request.next?.assignmentId === request.id) return select(request.next.routeId, "next-pin");
    if (request.taskPin) return select(request.taskPin, "task-pin");
    for (const routeId of order[request.workClass] ?? []) {
        const result = select(routeId, "auto");
        if (result.state === "selected") return result;
    }
    return { state: "blocked", reason: "no-eligible-auto-route" };
}

export interface RepairReceipt {
    candidate: string;
    itemId: string;
    criterionId: string;
    criterionRevision: string;
    checkRevision: string;
    environment: string;
    outcome: "pass" | "defect" | "inconclusive";
    independentlyObserved: boolean;
}

export function repairEvidence(current: RepairReceipt, history: readonly RepairReceipt[]) {
    const comparable = history.filter(other => other.itemId === current.itemId && other.criterionId === current.criterionId &&
        other.criterionRevision === current.criterionRevision && other.checkRevision === current.checkRevision &&
        other.environment === current.environment && other.independentlyObserved);
    if (!current.independentlyObserved || current.outcome === "inconclusive" ||
        comparable.some(other => other.candidate === current.candidate && other.outcome !== "inconclusive" && other.outcome !== current.outcome))
        return "diagnose-check";
    if (current.outcome === "pass") return "verified-criterion";
    const failed = new Set([current, ...comparable].filter(other => other.outcome === "defect" &&
        !comparable.some(receipt => receipt.candidate === other.candidate && receipt.outcome === "pass")).map(other => other.candidate));
    return failed.size < 2 ? "first-defect" : "repeated-defect";
}

export function repairDisposition(current: RepairReceipt, history: readonly RepairReceipt[],
    policy: { pinned: boolean; escalationUsed: boolean; remainingDispatches: number }) {
    const observed = repairEvidence(current, history);
    if (observed === "diagnose-check" || observed === "verified-criterion") return observed;
    if (policy.remainingDispatches < 1) return "needs-operator";
    if (observed === "first-defect") return "retry-local";
    if (policy.escalationUsed) return "needs-operator";
    return policy.pinned ? "ask-escalation" : "escalate";
}
