---
id: prd.worker-routing-and-repair
title: Choosing a worker and verifying a repair
type: prd
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Defines operator outcomes for provider choice, bounded retries, handoff and independent verification.
---

# Choosing a worker and verifying a repair

A developer wants routine work handled economically and difficult work handed to someone equipped to finish it. They need to know why the harness changed routes, what partial work survived, and which evidence establishes that the fix worked.

## What the operator controls

The operator enables worker routes and their allowed accounts, data destinations, tools and spend. Local inference, a subscription worker and a direct API worker are separate routes. The initial policy can prefer a qualified local route for bounded work. The project can allow one retry, choose another allowance or pin a route. The execution record exposes which policy applied.

| Product requirement | Acceptance case |
| --- | --- |
| R1. Choose an eligible worker | A task requires device access. A cheaper worker lacking access is excluded. If every route is excluded, the operator sees the missing prerequisite and can resume when it changes. |
| R2. Respond to the actual outcome | A compiler diagnostic goes back to a worker with its receipt. A disconnected device triggers bounded runner recovery. An unresolved timeout leaves the outcome unknown. |
| R3. Preserve progress through a handoff | The next worker can identify the task, inputs it inherited, changes already attempted, failing assertion and remaining allowance. Restarting the host preserves the same handoff and budget. |
| R4. Verify independently | The operator can see fresh results for the failing condition and every other required stage check on the repaired candidate. The repairer's report alone cannot clear the stage. |

## Model choice throughout a feature

| Product requirement | What the operator should experience |
| --- | --- |
| R5. Choose from the prompt box | The composer shows **Auto by stage** or the pinned route beside Send. Switching preserves the unsent draft. A pin can cover the next assignment or the whole task. An unavailable pin explains the blocker. |
| R6. Choose collaborators and writer separately | A research lead can receive independent contributions from other frontier models. The writer can be a different model. The operator can trace decisions and outstanding disagreements into the plan. |
| R7. Start local once work is ready | An approved plan item with scoped inputs, feasible tools and checkable criteria goes to a qualified local coding worker. Quick QA and named checks run locally where supported. An unresolved design decision returns to its owner. |
| R8. See trouble before a third candidate | When two distinct local candidates fail the same criterion, Auto routes to a stronger qualified worker within the approved budget. A pin presents **Escalate once**. The operator sees both attempts, the reason, and what evidence will verify the successor. A verified repair can yield a lesson for review. |
| R9. Review the assembled feature | An independent frontier reviewer receives the integrated candidate, requirements, contracts, diff and local results even when every individual item passed. A missing required review stays visible. |
| R10. Keep routine operations local | Local runners handle builds and housekeeping. A local coordinator can prepare a release. Deployment, required external checks and publication use the project's existing authorities. |

**Acceptance journey.** Choose a frontier lead, a second reviewer and a separate writer. Approve a plan, then return the composer to Auto. A local worker and local QA handle the first item. Force two candidates to fail the same reconnect test. Exercise Auto escalation and a pinned replay of the same case. Inspect the handoff and verified correction. Finally review the assembled feature with a frontier reviewer. The operator can see who did each job, what it cost where observable, and which checks passed on the final candidate. [Routing specification](../specs/engine-model-routing.md) · [Loop ownership](../specs/engine-harness-control-loop.md)

## Product success

For the same class of accepted tasks, compare accepted outcomes, elapsed time, cash spend, subscription usage, local compute, unsuccessful attempts and operator interventions. Show unobserved usage explicitly. Count failed local runs and handoff overhead. A lower token count only helps when the resulting work still meets its checks. There is no assumed savings target for this draft. [Repair and routing specification](../specs/engine-repair-evidence.md)

Give each local step enough space to read its required inputs and return a complete proposal. The operator can see a context refusal, an output cutoff, a timeout or a failed check as distinct outcomes. A cutoff or timeout spends one submitted call and keeps the current position in the recovery sequence. Only check evidence can advance that sequence. [Local allowance and recovery settings](../specs/engine-model-routing.md#coding-recovery-settings-and-local-allowance)
