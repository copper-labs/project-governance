import { contentAddress, type Store } from "../store/store.ts";
import type { AssignmentRouting, Route, RouteAccess } from "./routing.ts";

export type DesignWorkClass = "research" | "architecture" | "writing";
export type DesignLane = { workClass: DesignWorkClass; slot: number };
export type DesignSelection = {
    route: { id: string; access: RouteAccess; digest: string };
    destination: "local-only" | "cloud-allowed";
};
export type DesignApproval = DesignLane & {
    operation: string;
    taskVersion: number;
    briefDigest: string;
    packetDigest: string;
} & DesignSelection;

const kind = "design-assignment-approved";
const sha = /^sha256:[a-f0-9]{64}$/u;
const operationId = /^[A-Za-z0-9._:-]{1,160}$/u;

export function designRouteBinding(route: Route): DesignSelection["route"] {
    return { id: route.id, access: route.access, digest: contentAddress(JSON.stringify([
        route.id, route.access, route.model, route.session, route.evidence, route.contextLimit, route.maximumCharge,
        [...route.capabilities].sort(),
    ])) };
}

export function isDesignWorkClass(workClass: string): workClass is DesignWorkClass {
    return workClass === "research" || workClass === "architecture" || workClass === "writing";
}

export function designLaneKey({ workClass, slot }: DesignLane) {
    if (!isDesignWorkClass(workClass) || !Number.isSafeInteger(slot) || slot < 0)
        throw new Error("controller-design-lane-invalid");
    return `${workClass}:${slot}`;
}

/** The host records a reviewed payload identity here after its operator confirmation. */
export function recordDesignApproval(store: Store, taskId: string, approval: DesignApproval) {
    const { workClass, slot, operation, taskVersion, briefDigest, packetDigest, route, destination } = approval;
    designLaneKey(approval);
    if (typeof operation !== "string" || !operationId.test(operation) || !sha.test(briefDigest) || !sha.test(packetDigest) ||
        typeof route?.id !== "string" || !operationId.test(route.id) || !sha.test(route.digest) ||
        !["local", "subscription", "api"].includes(route.access) || (destination === "local-only" && route.access !== "local") ||
        !Number.isSafeInteger(taskVersion) || taskVersion < 1 ||
        (destination !== "local-only" && destination !== "cloud-allowed"))
        throw new Error("controller-design-approval-invalid");
    // Persist only the reviewed identity and destination. Packet text belongs to its private owner.
    const detail = { workClass, slot, operation, taskVersion, briefDigest, packetDigest, destination,
        route: { id: route.id, access: route.access, digest: route.digest } };
    const id = contentAddress(JSON.stringify([kind, operation]));
    return store.atomic(() => {
        const original = store.readEvent(id);
        if (original) {
            if (original.kind !== kind || original.taskId !== taskId || JSON.stringify(original.detail) !== JSON.stringify(detail))
                throw new Error("controller-design-approval-conflict");
            return original.eventId;
        }
        const task = store.readTask(taskId);
        if (task?.status !== "open" || task.version !== taskVersion)
            throw new Error("controller-design-revision-changed");
        store.appendEvent(taskId, kind, detail, id);
        return id;
    });
}

export function currentDesignApproval(store: Store, taskId: string, lane: DesignLane, authority: {
    id: string; taskVersion: number; approval: string; briefDigest: string; packetDigest: string;
}) {
    const { id, taskVersion, approval, briefDigest, packetDigest } = authority;
    const event = store.readEvent(approval);
    const detail = event?.detail as DesignApproval | undefined;
    if (event?.kind !== kind || event.taskId !== taskId ||
        !detail || detail.workClass !== lane.workClass || detail.slot !== lane.slot ||
        detail.operation !== id || detail.taskVersion !== taskVersion || detail.briefDigest !== briefDigest ||
        detail.packetDigest !== packetDigest ||
        (detail.destination !== "local-only" && detail.destination !== "cloud-allowed"))
        throw new Error("controller-design-approval-required");
    return detail;
}

export function assertDesignAssignment(approval: DesignApproval, assignment: Omit<AssignmentRouting, "dispatchesRemaining">) {
    if (assignment.workClass !== approval.workClass || assignment.requiredCapabilities.length !== 1 ||
        assignment.requiredCapabilities[0] !== "read")
        throw new Error("controller-design-assignment-invalid");
    if (approval.destination === "local-only" && assignment.permittedAccess.some(access => access !== "local"))
        throw new Error("controller-design-destination-refused");
}
