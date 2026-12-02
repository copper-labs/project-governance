"""Evaluate criterion suggestions on frozen pairs through the installed local model."""
import argparse
import hashlib
import json
import pathlib
import time
import urllib.request

BASE = "http://127.0.0.1:11434"
SYSTEM = (
    "You are a read-only clarification advisor. Read the latest follow-up and its prior turns. "
    "Return the existing criterion ID the operator is referring to only if exactly one target is supported. "
    "Return null if more than one plausible target remains or the evidence is missing. "
    "Return only a JSON object with criterionId. Never edit, approve, or suggest a decision."
)


def request(path, body=None):
    """Make one bounded request to the loopback model service."""
    data = json.dumps(body).encode() if body is not None else None
    call = urllib.request.Request(BASE + path, data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(call, timeout=40) as response:
        raw = response.read(256 * 1024 + 1)
        if len(raw) > 256 * 1024:
            raise ValueError("Local response exceeded its bound")
        return json.loads(raw)


def validate(dataset):
    """Check the number, identity, and controlled divergence of the examples."""
    pairs, controls = dataset["pairs"], dataset["abstentions"]
    if len(pairs) != 30 or len(controls) != 10:
        raise ValueError("Expected 30 counterfactual pairs and 10 abstention controls")
    ids = [item["id"] for item in pairs + controls]
    if len(set(ids)) != len(ids):
        raise ValueError("Duplicate benchmark case")
    for item in pairs + controls:
        choices = {row["id"] for row in item["criteria"]}
        if len(item["criteria"]) != 3 or len(choices) != 3 or not item["latest"].strip():
            raise ValueError(f"Invalid criterion set for {item['id']}")
        if "arms" not in item:
            if item["target"] is not None or not item["context"]:
                raise ValueError(f"Invalid abstention for {item['id']}")
            continue
        left, right = item["arms"]
        targets = {left["target"], right["target"]}
        if len(targets) != 2 or not targets <= choices:
            raise ValueError(f"Invalid counterfactual target for {item['id']}")
        if len(left["context"]) != len(right["context"]) or sum(a != b for a, b in zip(left["context"], right["context"])) != 1:
            raise ValueError(f"Exactly one prior turn must differ for {item['id']}")


def infer(model, item, context):
    """Ask the selected model for a criterion, or record its abstention or error."""
    if not model:
        return {"state": "valid", "criterion": None, "elapsedMs": 0}
    criterion_ids = [row["id"] for row in item["criteria"]]
    packet = {"criteria": item["criteria"], "priorTurns": context, "latestFollowUp": item["latest"]}
    started = time.monotonic()
    try:
        reply = request("/api/chat", {
            "model": model, "stream": False, "think": False,
            "options": {"temperature": 0, "num_ctx": 4096, "num_predict": 64},
            "format": {"type": "object", "required": ["criterionId"], "additionalProperties": False,
                       "properties": {"criterionId": {"enum": [None, *criterion_ids]}}},
            "messages": [{"role": "system", "content": SYSTEM},
                         {"role": "user", "content": json.dumps(packet, ensure_ascii=False)}],
        })
        output = json.loads(reply["message"]["content"])
        if reply.get("model") != model or reply.get("done") is not True or reply.get("done_reason") == "length" or set(output) != {"criterionId"} or output["criterionId"] not in [None, *criterion_ids]:
            raise ValueError("Unexpected local output")
        return {"state": "valid", "criterion": output["criterionId"], "elapsedMs": round((time.monotonic() - started) * 1000),
                "inputTokens": reply.get("prompt_eval_count"), "outputTokens": reply.get("eval_count")}
    except (OSError, ValueError, KeyError, TypeError):
        return {"state": "unavailable", "criterion": None, "elapsedMs": round((time.monotonic() - started) * 1000)}


def main():
    """Run both contexts for each pair and score the abstention controls."""
    parser = argparse.ArgumentParser()
    parser.add_argument("dataset", type=pathlib.Path)
    parser.add_argument("--model")
    parser.add_argument("--digest")
    parser.add_argument("--case")
    args = parser.parse_args()
    if bool(args.model) != bool(args.digest):
        parser.error("Use both --model and --digest, or neither for the deterministic baseline")

    def assert_identity():
        if args.model:
            tags = request("/api/tags")["models"]
            if not any(row["name"] == args.model and row["digest"] == args.digest for row in tags):
                raise ValueError("Selected local model digest differs")

    raw = args.dataset.read_bytes()
    dataset = json.loads(raw)
    validate(dataset)
    assert_identity()
    print(json.dumps({"dataset": hashlib.sha256(raw).hexdigest(), "model": args.model, "digest": args.digest,
                      "temperature": 0, "thinking": False}), flush=True)
    cases = dataset["pairs"] + dataset["abstentions"]
    selected = [item for item in cases if not args.case or item["id"] == args.case]
    if not selected:
        parser.error("Unknown case")
    for item in selected:
        ablated = infer(args.model, item, [])
        for index, arm in enumerate(item.get("arms", [item])):
            output = infer(args.model, item, arm["context"])
            target = arm["target"]
            print(json.dumps({"case": item["id"], "arm": index, "target": target, "full": output,
                              "withoutContext": ablated}), flush=True)
    assert_identity()


if __name__ == "__main__":
    main()
