"""Measure local model repairs with independent Node assertions in a disposable macOS sandbox."""
import argparse
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from time import monotonic
from urllib.request import Request, build_opener, ProxyHandler

from run_local import NoRedirect


def evaluate(model, case, node, harness_root):
    """Run the fixture's independent evaluator against a proposed source file."""
    props = {"source": {"type": "string"}}
    schema = {"type": "object", "properties": props, "required": list(props)}
    client = build_opener(ProxyHandler({}), NoRedirect())
    message = {key: case[key] for key in ("goal", "candidate", "diagnostic")}
    request = Request("http://127.0.0.1:11434/api/chat", data=json.dumps({
        "model": model, "stream": False, "think": False, "format": schema,
        "options": {"temperature": 0, "num_ctx": 4096, "num_predict": 600},
        "messages": [{"role": "system", "content": "Return the complete repaired ECMAScript module as the JSON source field. Keep all exported function names. Do not add new dependencies or use any I/O."},
                     {"role": "user", "content": json.dumps(message)}],
    }).encode(), headers={"Content-Type": "application/json"})
    started = monotonic()
    with client.open(request, timeout=90) as response:
        received = json.load(response)
    source = json.loads(received["message"]["content"])["source"]
    elapsed = round((monotonic() - started) * 1000)
    if not isinstance(source, str) or len(source.encode()) > 32 * 1024:
        raise ValueError("invalid source response")
    with tempfile.TemporaryDirectory(dir=harness_root) as directory:
        root = Path(directory).resolve()
        (root / "candidate.mjs").write_text(source)
        (root / "checks.mjs").write_text("import assert from 'node:assert/strict';\nimport * as mod from './candidate.mjs';\n"
                                       "const { replay,mergeHeaders,mergeRanges }=mod;\n" + case["checks"])
        profile = Path(__file__).with_name("node-evaluator.sb")
        execution = subprocess.run(
            ["/usr/bin/sandbox-exec", "-D", f"node={node}", "-D", f"fixture={root}", "-f", str(profile),
             node, "--permission", f"--allow-fs-read={root}", "checks.mjs"],
            cwd=root, env={"PATH": "/usr/bin:/bin"}, timeout=15, capture_output=True, text=True)
    return {"passed": execution.returncode == 0, "elapsed_ms": elapsed, "input_tokens": received.get("prompt_eval_count"),
            "output_tokens": received.get("eval_count"), "check_exit_code": execution.returncode}



def main():
    """Request and grade proposals for the selected synthetic coding fixtures."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model")
    model = parser.parse_args().model
    node = str(Path(shutil.which("node")).resolve())
    with tempfile.TemporaryDirectory(prefix="local-worker-trial-") as root:
        for line in Path(__file__).with_name("worker_cases.jsonl").read_text().splitlines():
            case = json.loads(line)
            try:
                result = evaluate(model, case, node, root)
            except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as exc:
                result = {"passed": False, "error": type(exc).__name__}
            print(json.dumps({"model": model, "id": case["id"], **result}), flush=True)


if __name__ == "__main__":
    main()
