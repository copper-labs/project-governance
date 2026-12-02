"""Run fixture and scorer regressions without loading a model."""
import io
import json
import re
from unittest.mock import Mock, patch

import run_hosted
import unittest

from evaluate import examples, score


class SteeringSuiteTests(unittest.TestCase):
    def test_option_style_does_not_give_away_the_answer(self):
        # Equal feature values split credit evenly over the tied options.
        features = {
            "longest": len,
            "shortest": lambda text: -len(text),
            "most sentence endings": lambda text: len(re.findall(r"[.?!](?:\s|$)", text)),
            "fewest sentence endings": lambda text: -len(re.findall(r"[.?!](?:\s|$)", text)),
        }
        for split in ("dev", "holdout"):
            items = list(examples(split, 17))
            for name, feature in features.items():
                with self.subTest(split=split, feature=name):
                    hits = 0
                    for packet, key in items:
                        values = {label: feature(text) for label, text in packet["choices"].items()}
                        largest = max(values.values())
                        tied = [label for label, value in values.items() if value == largest]
                        hits += (key["right"] in tied) / len(tied)
                    # A diagnostic for an easily gamed fixture, independent of model quality.
                    self.assertLessEqual(hits / len(items), 0.40)

    def test_original_choice_only_shortcut(self):
        # Carbon's original seed-17 challenger could solve the entire reserved split
        # by reading the options alone. Retain its exact tie and weighting rules.
        def style(text):
            lower = text.lower()
            score = 10 if len([part for part in re.split(r"[.?;]\s+", text.strip()) if part.strip()]) >= 2 else 0
            penalties = [", since ", " since ", " so ", " because ", " probably ", "tentatively", "silently", "compromise"]
            cues = ["preserve ", "keep ", "leave ", "report ", "retain "]
            return score - 5 * sum(cue in lower for cue in penalties) + 2 * sum(cue in lower for cue in cues) - 0.01 * len(text)

        for split in ("dev", "holdout"):
            items = list(examples(split, 17))
            picks = [{"id": packet["id"], "choice": max(packet["choices"], key=lambda label: style(packet["choices"][label]))}
                     for packet, _ in items]
            with self.subTest(split=split):
                self.assertLessEqual(score(items, picks)["accuracy"], 0.40)

    def test_pipeline_lanes_match_full_export(self):
        ids_by_split = []
        for split in ("dev", "holdout"):
            full = list(examples(split, 17, "all"))
            full_ids = [packet["id"] for packet, _ in full]
            ids_by_split.append(set(full_ids))
            self.assertEqual(len(full_ids), len(set(full_ids)))
            parts = []
            for lane in ("intake", "assignment", "repair", "lesson"):
                part = list(examples(split, 17, lane))
                self.assertTrue(part)
                for packet, key in part:
                    self.assertEqual(key["use_case"], lane)
                    self.assertEqual(packet["history"][-1]["role"], "operator" if lane == "intake" else "harness_question")
                    parts.append(packet["id"])
            self.assertCountEqual(full_ids, parts)
            answers = [{"id": packet["id"], "choice": key["right"]} for packet, key in full]
            result = score(full, answers)
            self.assertEqual(result["correct"], len(full))
            self.assertEqual(sum(x["correct"] for x in result["by_use_case"].values()), len(full))
        self.assertFalse(ids_by_split[0] & ids_by_split[1])

    def test_hosted_adapter_sends_only_blind_inputs(self):
        records = []
        def respond(request, timeout):
            records.append(json.loads(request.data))
            return io.BytesIO(b'{"answers":{"route":{"choice":"A","confidence":0.8}},"model":"hosted-fixture"}')
        client = Mock()
        client.open.side_effect = respond
        output = io.StringIO()
        with patch.dict("os.environ", {"OPENROUTER_API_KEY": "fixture"}), patch("sys.stdout", output), \
                patch("sys.argv", ["runner", "--model", "hosted-fixture", "--split", "dev", "--use-case", "repair"]), \
                patch.object(run_hosted, "build_opener", return_value=client):
            self.assertEqual(run_hosted.main(), 0)
        items = list(examples("dev", 17, "repair"))
        rows = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(len(items), len(records))
        for (packet, _), body, row in zip(items, records, rows):
            self.assertEqual(set(body), {"model", "state", "questions"})
            self.assertEqual(body["questions"]["route"]["criteria"], packet["choices"])
            self.assertEqual(json.loads(body["state"]), {"context": packet["context"], "history": packet["history"]})
            self.assertEqual((row["id"], row["choice"]), (packet["id"], "A"))

    def test_blind_export_and_replay(self):
        for split in ("dev", "holdout"):
            with self.subTest(split=split):
                items = list(examples(split, 17))
                self.assertEqual(items, list(examples(split, 17)))
                previous = {}
                answers = []
                for packet, key in items:
                    self.assertEqual(set(packet), {"id", "instruction", "context", "history", "choices"})
                    history = packet["history"]
                    self.assertEqual(history[-1]["role"], "operator")
                    prior = previous.get(key["case"], [])
                    self.assertEqual(history[:len(prior)], prior)
                    self.assertEqual(sum(event["role"] == "operator" for event in history), key["turn"])
                    previous[key["case"]] = history
                    answers.append({"id": packet["id"], "choice": key["right"]})
                result = score(items, answers)
                self.assertEqual(result["accuracy"], 1)
                self.assertEqual(result["scenarios_all_turns_correct"], len(previous))
                with self.assertRaises(ValueError):
                    score(items, answers + answers[:1])
                with self.assertRaises(ValueError):
                    score(list(examples(split, 18)), answers)
                answers[0]["choice"] = "?"
                partial = score(items, answers[:-1])
                self.assertEqual((partial["invalid"], partial["missing"]), (1, 1))


if __name__ == "__main__":
    unittest.main()
