"""Send one named model the bundled synthetic benchmark using the OpenRouter Decisions API."""
import argparse
import json
import os
import sys
from time import monotonic
from urllib.error import HTTPError
from urllib.request import Request, build_opener

from evaluate import LANES, examples
from run_local import NoRedirect, request_for

ENDPOINT = "https://openrouter.ai/api/alpha/decisions"


def main():
    """Send the selected synthetic packets to the configured Decisions endpoint."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True)
    parser.add_argument("--split", choices=("dev", "holdout"), required=True)
    parser.add_argument("--use-case", choices=("all", *LANES), default="intake")
    parser.add_argument("--seed", type=int, default=17)
    args = parser.parse_args()
    key = os.environ.get("OPENROUTER_API_KEY")
    if not key:
        parser.error("OPENROUTER_API_KEY must be configured for a hosted run")
    client = build_opener(NoRedirect())
    failed = False
    for packet, _ in examples(args.split, args.seed, args.use_case):
        body = request_for(packet, "system-one", None)
        body["model"] = args.model
        req = Request(ENDPOINT, data=json.dumps(body).encode(),
                      headers={"Content-Type": "application/json", "Authorization": "Bearer " + key})
        started = monotonic()
        row = {"id": packet["id"], "model": args.model, "choice": None}
        fatal = False
        try:
            with client.open(req, timeout=120) as response:
                reply = json.load(response)
            answer = reply["answers"]["route"]
            if answer.get("choice") not in packet["choices"]:
                raise ValueError("no supported choice")
            row.update(choice=answer["choice"], observed_model=reply.get("model"),
                       confidence=answer.get("confidence"))
        except HTTPError as exc:
            row["error"] = f"HTTP {exc.code}"
            fatal = exc.code in (400, 401, 402, 403, 404, 429)
        except (KeyError, TypeError, ValueError, OSError) as exc:
            row["error"] = type(exc).__name__
        row["elapsed_ms"] = round((monotonic() - started) * 1000)
        print(json.dumps(row), flush=True)
        failed |= row["choice"] is None
        if fatal:
            break
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
