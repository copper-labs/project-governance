"""Run blind steering packets against a local Ollama chat or System One decision endpoint."""
import argparse
import ipaddress
import json
import sys
from time import monotonic
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler


class NoRedirect(HTTPRedirectHandler):
    """Keep requests on the explicitly selected endpoint."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        """Reject a redirected request to preserve its original destination."""
        return None


def request_for(packet, backend, model, think=None):
    """Build a tool-free routing request for one synthetic test case."""
    state = json.dumps({"context": packet["context"], "history": packet["history"]}, ensure_ascii=False)
    instruction = packet["instruction"]
    choices = packet["choices"]
    if backend == "system-one":
        return {"state": state, "questions": {"route": {"type": "choice", "instructions": instruction,
                                                        "criteria": choices}}}
    return {"model": model, **({"think": think} if think is not None else {}), "stream": False, "options": {"temperature": 0},
            "format": {"type": "object", "properties": {"choice": {"type": "string", "enum": list(choices)}},
                       "required": ["choice"]},
            "messages": [{"role": "system", "content": instruction + " Return JSON with the chosen letter in choice."},
                         {"role": "user", "content": state + "\nChoices: " + json.dumps(choices, ensure_ascii=False)}]}


def _parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backend", choices=["ollama", "system-one"])
    parser.add_argument("--url", required=True, help="Full HTTP endpoint on a loopback IP")
    parser.add_argument("--model", help="Ollama model tag. System One uses the model loaded by the endpoint.")
    parser.add_argument("--think", choices=["on", "off"], help="Set Ollama thinking mode explicitly; omitted uses the model default")
    parser.add_argument("--timeout", type=float, default=120)
    args = parser.parse_args()
    url = urlsplit(args.url)
    try:
        loopback = ipaddress.ip_address(url.hostname or "").is_loopback
    except ValueError:
        loopback = False
    if url.scheme != "http" or not loopback:
        parser.error("--url requires an HTTP loopback IP such as 127.0.0.1")
    if (args.backend == "ollama") != bool(args.model):
        parser.error("--model is required for ollama only")
    if args.think is not None and args.backend != "ollama":
        parser.error("--think applies only to ollama")
    return args


def main():
    """Run the selected synthetic packets against the loopback model."""
    args = _parse_args()
    think = args.think == "on" if args.think is not None else None
    client = build_opener(ProxyHandler({}), NoRedirect())
    errors = 0
    for line in sys.stdin:
        if not line.strip():
            continue
        packet = json.loads(line)
        row = {"id": packet["id"]}
        if args.backend == "ollama":
            row.update(model=args.model, thinking=args.think or "runtime-default")
        request = Request(args.url, data=json.dumps(request_for(packet, args.backend, args.model, think)).encode(),
                          headers={"Content-Type": "application/json"})
        started = monotonic()
        try:
            with client.open(request, timeout=args.timeout) as response:
                body = json.load(response)
            if args.backend == "ollama":
                choice = json.loads(body["message"]["content"])["choice"]
            else:
                choice = body["answers"]["route"]["choice"]
            if choice not in packet["choices"]:
                raise ValueError("unsupported choice")
            row["choice"] = choice
        except (KeyError, ValueError, OSError, TypeError) as exc:
            row.update(choice=None, error=str(exc))
            errors += 1
        row["elapsed_ms"] = round((monotonic() - started) * 1000)
        print(json.dumps(row), flush=True)
    return int(bool(errors))


if __name__ == "__main__":
    sys.exit(main())
