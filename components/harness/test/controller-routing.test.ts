import { test } from "node:test";
import assert from "node:assert/strict";
import { selectRoute, repairDisposition, type AssignmentRouting, type Route, type RepairReceipt } from "../src/controller/routing.ts";

const local: Route = { id: "local", model: "local-worker", access: "local", session: "author", evidence: "receipt-local",
    available: true, contextLimit: 8192, capabilities: ["read", "write"], maximumCharge: 0 };
const frontier: Route = { id: "reviewer", model: null, access: "subscription", session: "review", evidence: "receipt-review",
    available: true, contextLimit: 32000, capabilities: ["read"], maximumCharge: null };
const paid: Route = { ...frontier, id: "paid", model: "frontier-worker", access: "api", maximumCharge: 15 };
const routes = [local, frontier, paid];
const order = { implementation: ["local", "paid"], "feature-review": ["local", "reviewer", "paid"] };
const request: AssignmentRouting = { id: "item-1", workClass: "implementation", authorizedRoutes: ["local", "reviewer"],
    permittedAccess: ["local", "subscription"], contextUnits: 4000, dispatchesRemaining: 3, chargeRemaining: null,
    authorSessions: [], requiredCapabilities: ["read"], requiresExactModel: false };

test("Auto follows a qualified project stage order and can consider only explicitly authorized alternatives", () => {
    assert.deepEqual(selectRoute(routes, order, request), { state: "selected", route: local, reason: "auto" });
    const unavailable = routes.map(route => route.id === "local" ? { ...route, available: false } : route);
    assert.deepEqual(selectRoute(unavailable, order, request), { state: "blocked", reason: "no-eligible-auto-route" });
    assert.deepEqual(selectRoute(routes, order, { ...request, dispatchesRemaining: 0 }),
        { state: "blocked", reason: "dispatch-allowance-exhausted" });
});

test("pins keep precedence only for their assignment and can surface an independent reviewer conflict", () => {
    const reviewer = { ...request, workClass: "feature-review" as const, authorSessions: ["author"] };
    assert.deepEqual(selectRoute(routes, order, reviewer), { state: "selected", reason: "auto", route: frontier });
    assert.deepEqual(selectRoute(routes, order, { ...reviewer, taskPin: "local" }),
        { state: "blocked", routeId: "local", reason: "independent-review-required" });
    assert.deepEqual(selectRoute(routes, order, { ...reviewer, taskPin: "reviewer" }),
        { state: "blocked", routeId: "reviewer", reason: "model-identity-unconfirmed" });
    assert.deepEqual(selectRoute(routes, order, { ...reviewer, chargeRemaining: 20 }),
        { state: "blocked", reason: "no-eligible-auto-route" });
    const allowed = { ...reviewer, authorizedRoutes: ["paid"], permittedAccess: ["api"] as const };
    const escalateOnce = { assignmentId: request.id, routeId: "paid", authorization: "authority" };
    assert.deepEqual(selectRoute(routes, order, { ...allowed, taskPin: "local", escalateOnce }),
        { state: "selected", route: paid, reason: "escalate-once", authorization: "authority" });
    assert.deepEqual(selectRoute(routes, order, { ...allowed, taskPin: "local", escalateOnce: { ...escalateOnce, assignmentId: "other" } }),
        { state: "blocked", routeId: "local", reason: "route-unauthorized" });
});

test("research, independent design input, and specification writing select separately authorized routes", () => {
    const lead = { ...frontier, id: "research-lead", model: "research-model", session: "research-session" };
    const contributor = { ...frontier, id: "design-contributor", model: "design-model", session: "design-session" };
    const writer = { ...frontier, id: "spec-writer", model: "writing-model", session: "writing-session" };
    const designRoutes = [lead, contributor, writer];
    const designOrder = { research: [lead.id], architecture: [lead.id, contributor.id], writing: [writer.id] };
    const inquiry = { ...request, id: "research", workClass: "research" as const, requiresExactModel: true,
        authorizedRoutes: designRoutes.map(route => route.id) };
    assert.deepEqual(selectRoute(designRoutes, designOrder, inquiry), { state: "selected", route: lead, reason: "auto" });
    const critique = { ...inquiry, id: "architecture", workClass: "architecture" as const, authorSessions: [lead.session] };
    assert.deepEqual(selectRoute(designRoutes, designOrder, critique), { state: "selected", route: contributor, reason: "auto" });
    assert.deepEqual(selectRoute(designRoutes, designOrder, { ...critique, taskPin: lead.id }),
        { state: "blocked", reason: "independent-review-required", routeId: lead.id });
    const writing = { ...inquiry, id: "write-specification", workClass: "writing" as const };
    assert.deepEqual(selectRoute(designRoutes, designOrder, writing), { state: "selected", route: writer, reason: "auto" });
    assert.deepEqual(selectRoute(designRoutes, designOrder, { ...writing, permittedAccess: ["local"] }),
        { state: "blocked", reason: "no-eligible-auto-route" });
});

test("only two independent comparable failed candidates exhaust the local repair allowance", () => {
    const receipt: RepairReceipt = { candidate: "first", itemId: "implementation", criterionId: "reconnect", criterionRevision: "v1",
        checkRevision: "r1", environment: "local", outcome: "defect", independentlyObserved: true };
    const current = { ...receipt, candidate: "second" };
    const policy = { pinned: false, escalationUsed: false, remainingDispatches: 2 };
    assert.equal(repairDisposition(current, [current], policy), "retry-local");
    assert.equal(repairDisposition(current, [{ ...receipt, criterionRevision: "v2" }], policy), "retry-local");
    assert.equal(repairDisposition(current, [{ ...receipt, independentlyObserved: false }], policy), "retry-local");
    assert.equal(repairDisposition(current, [{ ...receipt, outcome: "inconclusive" }], policy), "retry-local");
    assert.equal(repairDisposition(current, [receipt], policy), "escalate");
    assert.equal(repairDisposition(current, [receipt], { ...policy, pinned: true }), "ask-escalation");
    assert.equal(repairDisposition(current, [receipt], { ...policy, escalationUsed: true }), "needs-operator");
    assert.equal(repairDisposition(current, [{ ...current, outcome: "pass" }], policy), "diagnose-check");
    assert.equal(repairDisposition({ ...current, outcome: "pass" }, [receipt], policy), "verified-criterion");
});
