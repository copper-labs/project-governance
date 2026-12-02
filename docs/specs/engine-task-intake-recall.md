---
id: spec.engine-task-intake-recall
title: How a messy request becomes a task and a later worker finds the lesson
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-25
summary: Defines task admission, exact resume, evidence-based lesson lookup and delivery through normal worker context.
---

# How a messy request becomes a task and a later worker finds the lesson

The chat preserves the conversation. The task store preserves the work someone asked us to do. The knowledge graph connects committed records so future workers can find relevant guidance. A single sentence may lead to all three at different times. This draft specifies the entry and lookup behavior for [learning requirements L1–L3](../prds/learning-from-repairs.md).

## Day one — capture the work

Imagine an operator says, “I switched to read-only, went for lunch, came back to the old chat and it still offered Edit. A new chat seems fine. Can you look? Also the toolbar looks odd.”

1. **Identify the assignment.** In the current project the actionable request is to investigate tool availability in a restored chat. Record the reported symptom, the fresh-chat comparison and the unknown that matters: seeing Edit does not establish that editing succeeded. The toolbar remark stays in the conversation until someone asks for that work. If both were requested as independent changes, create separate tasks.
2. **Open or revise the task.** The harness uses the existing continuity owner to record the goal and its success condition, the project/workspace and the originating request reference where retention allows. For this investigation, success means reproducing or narrowing the discrepancy and reporting what was observed. A model may draft that summary. The operator's request supplies the assignment. If two plausible readings would change the action or permission, ask one targeted question before admitting that part. A discussion alone stays provisional. A duplicate submission of the same request and work item reuses its admission record. Repeated wording in a new request never identifies the old task by itself.
3. **Project the committed record.** The task receives a stable ID, for example K4. The engine's projection writer sends its authorized reference and any declared links to the local graph. If there is no plan yet, K4 has no plan link. If indexing is delayed, K4 still exists and can be resumed from the continuity store. The originating host controls chat retention. Company publication of the engineering result excludes the raw conversation and its private reference. [Project knowledge privacy requirement](../prds/project-knowledge.md#developer-privacy)
4. **Gather better facts.** The first attempt might show the stale button while confirming that the provider rejected the action. It might instead find an actual session-permission mismatch. Record which outcome the evidence supports. If the operator authorized only investigation, follow the normal change in task scope before repairing code.
5. **Learn from a verified repair.** Suppose evidence points to the restored session and a later repair passes the required checks. An operator can activate a narrow lesson to inspect the tools reported by the existing session after permissions change. The lesson carries its trigger, eligible adapters/workers, exception, source and verification method. Until activation the episode remains available as history.

When Ply shows a saved follow-up, the operator can use it to add, replace or remove a
criterion on that task. For “actually drop that bit,” the operator chooses the exact
criterion and removes it. Governance records the new revision and resolves the draft
in the same transaction. Sending the original command again returns its original
result. Undo restores the criterion and reopens the same draft. A plan affected by
the edit requires approval for the new revision.

## Day two — decide what the worker should see

| New request or observation | How the harness finds context | What the worker gets |
| --- | --- | --- |
| “Continue the permission investigation” in the bound workspace and task | Resolve the existing task and attempt by identity. In a new session, use an explicit task selection or reference. If several tasks fit, ask which one. | The task goal, relevant attempts, last check results and outstanding question. This works even if the operator rephrases the request. |
| “Switching roles leaves an old window with yesterday's actions” on a new task | At first the sentence may be too vague. A bound plan item may already name the session-permissions contract. Otherwise, a later qualified check or authorized tool observation can supply the trigger before the next worker turn. | A short, scoped diagnostic from the approved lesson, the reason it matched and a reference to its evidence. The new task keeps its own identity. |
| “The Edit button is the wrong color in restored chats” | Similar words, different work. No relevant permission-change trigger has been established. | The ordinary task context. No permission lesson. |
| Exactly the original words in another project | The words supply neither the original task binding nor current permission to read its records. | Context from the permitted project. Company sharing later requires an authorized publication and a local applicability check. |

## What counts as a match

The rules below govern activated instructions with a proven trigger. The proposed [learning feedback loop](engine-learning-feedback-loop.md) also lets the first worker see a related repair as a diagnostic lead when its cause is still uncertain. It defines when to include that lead and how to measure whether it helped.

The harness obtains facts from the bound plan or spec, current check receipt, adapter registry and authorized observations. The project or lesson owner declares trigger keys. For example, one lesson could declare the alternatives “this named check failed” **or** “this task touches the session-permissions contract during restore.” Every condition within the chosen alternative must be observed. Access scope, consumer class, capabilities, lesson revision and freshness apply to either alternative.

A model can suggest where to look. Vague text or an unconfirmed model label cannot satisfy a required condition. If a required fact is unknown, omit the lesson. Reconsider lookup when a material fact arrives, such as a bound requirement or a new failing check. Multiple appearances of the same evidence should not inject the same lesson repeatedly into an unchanged execution context.

The harness adds the advice when it prepares the next eligible worker input. For example, **“This task changes permissions on an existing session. Compare its reported tools with a fresh session before revising the UI. Verify both paths.”** The harness records which revision it supplied and to which attempt. A provider that accepts only a fresh session or cannot confirm delivery gets its actual adapter outcome recorded. The worker can request supporting details through the harness. It needs no database credentials.

Ordinary authorized history lookup remains available when someone asks to find past tasks. Historical matches can aid investigation. Only a currently eligible lesson enters the automatic advice path. [Existing task binding and resume rules](engine-task-context-entry.md) · [Graph read contract](engine-learning-graph-port.md) · [Lesson approval and withdrawal](engine-learning-graph.md)
