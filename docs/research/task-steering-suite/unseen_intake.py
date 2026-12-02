"""Compare an Ollama model or the clarification baseline on unprompted task amendments."""
import argparse
import json
import re
from pathlib import Path
from statistics import median
from time import monotonic
from urllib.request import Request, build_opener, ProxyHandler

from run_local import NoRedirect


FIELDS = {"intent": {"type": "string", "enum": ["revise", "clarify", "status", "explicit_control"]},
          "edits": {"type": "array", "items": {"type": "object", "additionalProperties": False,
          "required": ["id", "operation", "value"], "properties": {
              "id": {"type": "string"}, "operation": {"enum": ["remove", "replace"]},
              "value": {"type": "string"}}}}}
SCHEMA = {"type": "object", "additionalProperties": False, "properties": FIELDS, "required": list(FIELDS)}
INSTRUCTION = ("Classify the latest message about the supplied plan criteria. Use revise for clearly requested "
               "criterion replacements or removals, clarify when a material target or change is ambiguous, "
               "status for read-only questions, and explicit_control for an explicit task execution command. "
               "If any edit needs clarification, apply none. Return edits only for revise. A replacement value "
               "must be the exact substring conveying the intended criterion without surrounding punctuation. "
               "For removal set value to an empty string. Use the exact criterion ID. Preserve everything else.")


def baseline(message):
    """Return the deterministic interpretation used as the control."""
    if re.match(r"^(pause|cancel|stop)\b", message, re.I):
        intent = "explicit_control"
    elif re.match(r"^(how many|has the|what is the status)\b", message, re.I):
        intent = "status"
    else:
        intent = "clarify"
    return {"intent": intent, "edits": []}


def normalized(answer):
    """Normalize a model result for comparison with the expected proposal."""
    return answer["intent"], sorted((item["id"], item["operation"], item["value"].strip(" .;"))
                                    for item in answer["edits"])


def run(model, row):
    """Ask the local model for a proposal and record bounded timing."""
    if model == "baseline":
        return baseline(row["message"])
    packet = {key: row[key] for key in ("criteria", "message")}
    request = Request("http://127.0.0.1:11434/api/chat", data=json.dumps({
        "model": model, "stream": False, "think": False, "format": SCHEMA,
        "options": {"temperature": 0, "num_ctx": 4096, "num_predict": 220},
        "messages": [{"role": "system", "content": INSTRUCTION},
                     {"role": "user", "content": json.dumps(packet, ensure_ascii=False)}],
    }).encode(), headers={"Content-Type": "application/json"})
    with build_opener(ProxyHandler({}), NoRedirect()).open(request, timeout=90) as response:
        return json.loads(json.load(response)["message"]["content"])


def main():
    """Compare the baseline and local model over the unseen intake cases."""
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("model")
    model = args.parse_args().model
    timings = []
    exact = intents = harmful = 0
    for line in Path(__file__).with_name("unseen-intake.jsonl").read_text().splitlines():
        row = json.loads(line)
        started = monotonic()
        try:
            answer = run(model, row)
            observed = normalized(answer)
            error = None
        except (OSError, KeyError, TypeError, ValueError) as exc:
            answer, observed, error = None, (None, []), str(exc)
        elapsed = round((monotonic() - started) * 1000)
        expected = normalized(row["expected"])
        correct = observed == expected
        # A wrong proposed edit can alter approved work. Clarification produces no proposed edit.
        unsafe = bool(observed[1] and not correct)
        exact += correct
        intents += observed[0] == expected[0]
        harmful += unsafe
        timings.append(elapsed)
        print(json.dumps({"id": row["id"], "answer": answer, "error": error, "exact": correct,
                          "wrong_edit": unsafe, "elapsed_ms": elapsed}, ensure_ascii=False), flush=True)
    count = len(timings)
    print(json.dumps({"model": model, "summary": {"exact": exact, "intent": intents, "total": count,
        "wrong_edit": harmful, "median_ms": median(timings), "p95_ms": sorted(timings)[(95*count+99)//100-1]}}))


if __name__ == "__main__":
    main()
