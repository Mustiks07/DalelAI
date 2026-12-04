import copy
import unittest

from dalel.ollama import GENERATION_OPTIONS
from evaluation.compare_partials import contexts


class MatchedContexts(unittest.TestCase):
    def response(self):
        return {"http_status": 200, "response": {
            "trial_id": "random-id", "found": [{"chunk_id": "example#0", "start": 0, "end": 7}],
            "sent": [{"chunk_id": "example#0", "citable": True, "units": [{"quote": "example"}]}],
            "generation": {"model": "example:small", "digest": "digest", "options": dict(GENERATION_OPTIONS)},
        }}

    def test_ignores_random_trial_ids_but_not_a_change_to_transmitted_evidence(self):
        results = [{"case": "case", "question": "question", "full": self.response(), "ablations": []}]
        baseline = contexts(results, "example:small", "digest")
        changed = copy.deepcopy(results)
        changed[0]["full"]["response"]["trial_id"] = "another"
        self.assertEqual(baseline, contexts(changed, "example:small", "digest"))
        changed[0]["full"]["response"]["sent"][0]["citable"] = False
        self.assertNotEqual(baseline, contexts(changed, "example:small", "digest"))

    def test_missing_modes_weights_errors_and_incomplete_runs_are_not_equal_inputs(self):
        run = self.response()
        results = [{"case": "case", "question": "question", "full": run, "ablations": []}]
        self.assertEqual(contexts(results, "example:other", "digest"), {})
        self.assertEqual(contexts(results, "example:small", "changed"), {})
        run["response"]["generation"]["options"]["seed"] = 100
        self.assertEqual(contexts(results, "example:small", "digest"), {})
        run["http_status"] = 503
        run["response"] = {"error": {"code": "model_unavailable"}}
        self.assertEqual(contexts(results, "example:small", "digest"), {})
