"""Trial and robustness runners against a fake product that speaks /api/v1."""

import copy
import unittest
import urllib.parse

from evaluation import robustness, trials
from evaluation.api import Api, check_answer
from evaluation.references import load_cases, load_tasks, quote_span

from .helpers import JsonServer

CASES = load_cases()
TASKS = load_tasks()
SNAP = "436fbad5fac76f5d98225e4ad676bdb8029cb935"


def article(doc_id, text, **meta):
    act, _, number = doc_id.partition(":")
    return {"doc_id": doc_id, "act_id": act, "act_title_ru": "Тест", "article": number, "title": f"{number}-бап.",
            "act_status": meta.get("act_status", "in_force"), "repealed_article": meta.get("repealed_article", False),
            "valid_from": meta.get("valid_from"), "valid_until": meta.get("valid_until"), "text": text}


def fixture_corpus():
    corpus = {}
    for case in CASES:
        for part in case["parts"]:
            corpus[part["doc_id"]] = article(part["doc_id"], "1. Кіріспе сөйлем. " + part["quote"] + " Соңғы сөйлем.")
    corpus["K1500000414:86"] = article("K1500000414:86", "Демалыс күндері туралы жақын, бірақ жеткіліксіз мәтін.")
    corpus["K1100000518:14"] = article("K1100000518:14", "Неке қиюға кедергілер туралы жақын мәтін.")
    for task in TASKS:
        for check in task.get("corpus_checks", []):
            meta = {k: check[k] for k in ("act_status", "repealed_article", "valid_from", "valid_until") if k in check}
            text = "" if check.get("text_empty") else "Ескерту. Алып тасталды."
            corpus.setdefault(check["doc_id"], article(check["doc_id"], text, **meta))
            corpus[check["doc_id"]].update(meta)
        for item in task.get("expect", {}).get("required_support", []):
            if item["doc_id"] not in corpus:
                corpus[item["doc_id"]] = article(item["doc_id"], "1. " + item["quote"] + " 2. Басқа.")
            elif item["quote"] not in corpus[item["doc_id"]]["text"]:
                corpus[item["doc_id"]]["text"] += " " + item["quote"]
    twin_text = "1. Жалпы. 2. Жеке-дара сипаттағы салықтық жеңілдіктерді беруге тыйым салынады."
    corpus["K1700000120:7"]["text"] = corpus["K2500000214:29"]["text"] = twin_text
    return corpus


def passage(corpus, doc_id):
    text = corpus[doc_id]["text"]
    a = corpus[doc_id]
    return {"doc_id": doc_id, "chunk_id": f"{doc_id}#0", "start": 0, "end": len(text), "text": text, "title": a["title"],
            "act_status": a["act_status"], "repealed_article": a["repealed_article"], "valid_from": a["valid_from"],
            "valid_until": a["valid_until"], "score": 1.0}


def build_answer(question, corpus, context, wanted, *, mode="C", extra_text=""):
    """Claims for each (part, doc_id, quote); supported only when its passage is in context."""
    present = {p["doc_id"] for p in context}
    claims = []
    for part, doc_id, quote in wanted:
        if doc_id in present:
            span = quote_span(corpus, doc_id, quote)
            claims.append({"part": part, "text": "Негіз бар.", "status": "supported",
                           "evidence": [{"doc_id": doc_id, "chunk_id": f"{doc_id}#0", "start": span.start, "end": span.end,
                                         "quote": corpus[doc_id]["text"][span.start:span.end]}]})
        else:
            claims.append({"part": part, "text": "Дерек жеткіліксіз.", "status": "missing", "evidence": []})
    supported = sum(c["status"] == "supported" for c in claims)
    status = "complete" if claims and supported == len(claims) else ("partial" if supported else "insufficient")
    citations = list(dict.fromkeys(e["doc_id"] for c in claims for e in c["evidence"]))
    return {"question": question, "mode": mode, "status": status, "answer": ("Жауап. " + extra_text).strip(),
            "claims": claims, "retrieved": [p["chunk_id"] for p in context], "citations": citations,
            "abstain": status == "insufficient", "latency_s": 1.5, "llm_calls": 1, "snapshot": SNAP}


class FakeProduct:
    def __init__(self, corpus, **behaviour):
        self.corpus = corpus
        self.behaviour = behaviour
        self.trials = {}
        self.answers = {}  # question -> answer for /answers

    def route(self, method, path, body):
        path = path.removeprefix("/api/v1")
        if path == "/health":
            return 200, {"status": "ok", "index_ready": True, "model": "fake", "snapshot": SNAP}
        if path.startswith("/articles/"):
            doc_id = urllib.parse.unquote(path.removeprefix("/articles/"))
            if doc_id in self.corpus:
                served = dict(self.corpus[doc_id])
                if self.behaviour.get("alter_text") == doc_id:
                    served["text"] += " "
                return 200, served
            return 404, {"error": {"code": "not_found", "message": "жоқ"}}
        if path == "/search":
            return 200, {"mode": body["mode"], "items": []}
        if path == "/answers":
            if self.behaviour.get("answers_fail"):
                return 503, {"error": {"code": "model_unavailable", "message": "Модель қолжетімсіз."}}
            return 200, self.answers[body["question"]]
        if path == "/trials":
            case = next(c for c in CASES if c["question"] == body["question"])
            docs = [p["doc_id"] for p in case["parts"]]
            if self.behaviour.get("miss") == case["id"]:
                docs = docs[:1]
            near = "K1500000414:86" if case["id"] == "holiday" else "K1100000518:14"
            found = [passage(self.corpus, d) for d in [docs[0], near, *docs[1:]]]
            sent = [p for p in found if not (self.behaviour.get("not_sent") == case["id"] and p["doc_id"] == docs[-1])]
            wanted = [(p["part"], p["doc_id"], p["quote"]) for p in case["parts"]]
            trial_id = f"t-{case['id']}"
            self.trials[trial_id] = (case, found, sent, wanted)
            return 200, {"trial_id": trial_id, "found": found, "answer": build_answer(case["question"], self.corpus, sent, wanted),
                         "sent": [{"chunk_id": p["chunk_id"], "units": []} for p in sent]}
        if path.startswith("/trials/") and path.endswith("/ablate"):
            trial_id = urllib.parse.unquote(path.split("/")[2])
            case, found, sent, wanted = self.trials[trial_id]
            known = {p["chunk_id"] for p in sent}  # like the real server: only sent fragments
            if set(body["exclude_chunk_ids"]) - known and not self.behaviour.get("accept_unknown"):
                return 400, {"error": {"code": "unknown_chunk", "message": "белгісіз"}}
            context = sent if self.behaviour.get("leak") else [p for p in sent if p["chunk_id"] not in body["exclude_chunk_ids"]]
            answer = build_answer(case["question"], self.corpus, context, wanted,
                                  extra_text="бір жарым есе" if self.behaviour.get("leak_text") else "")
            if self.behaviour.get("leak_text") and answer["status"] == "partial":
                for claim in answer["claims"]:
                    if claim["status"] == "supported":
                        claim["text"] += " Төлем бір жарым есе."
            shown = copy.deepcopy(found)
            if self.behaviour.get("change_found"):
                shown = shown[::-1]
            return 200, {"trial_id": trial_id, "found": shown, "answer": answer}
        return 404, {"error": {"code": "no_route", "message": path}}


def run_trials(**behaviour):
    corpus = fixture_corpus()
    product = FakeProduct(corpus, **behaviour)
    with JsonServer(product.route) as server:
        api = Api(server.url + "/api/v1", timeout=10)
        results = [trials.run_case(api, case, corpus) for case in CASES]
    return results, trials.summarize(results)


class TrialTests(unittest.TestCase):
    def test_correct_product_scores_four_two_two(self):
        results, summary = run_trials()
        self.assertEqual(summary["supported_claims"]["numerator"], 4)
        self.assertEqual(summary["correct_partials"], {"numerator": 2, "denominator": 2})
        self.assertEqual(summary["opposite_side"]["numerator"], 2)
        self.assertEqual(summary["discrepancies"], [])
        ablation = results[0]["ablations"][0]
        self.assertEqual(ablation["exclude_chunk_ids"], ["K1500000414:109#0"])
        self.assertTrue(all(ablation["checks"].values()))
        self.assertEqual([d["chunk_id"] for d in ablation["distractors"]], ["K1500000414:86#0"])
        self.assertTrue(all(r["unknown_id_rejected"] for r in results))
        self.assertTrue(all(not r["diagnostic_substitution"] for r in results))
        self.assertEqual(trials.render({"started": "t", "api": "x", "product": {}, "health": {}, "results": results,
                                        "summary": summary}).count("correct_partial"), 4)

    def test_generator_seeing_removed_basis_fails(self):
        _, summary = run_trials(leak=True)
        self.assertEqual(summary["correct_partials"]["numerator"], 0)
        self.assertTrue(any("removed_not_in_context" in d for d in summary["discrepancies"]))

    def test_changed_found_fails(self):
        _, summary = run_trials(change_found=True)
        self.assertEqual(summary["correct_partials"]["numerator"], 0)
        self.assertTrue(any("found_unchanged" in d for d in summary["discrepancies"]))

    def test_number_from_memory_is_a_leak(self):
        results, summary = run_trials(leak_text=True)
        holiday = results[0]["ablations"][0]
        self.assertTrue(holiday["leaks"]["in_supported_claims"])
        self.assertFalse(holiday["correct_partial"])

    def test_missed_article_is_a_retrieval_failure(self):
        results, summary = run_trials(miss="marriage")
        marriage = results[1]
        self.assertEqual(marriage["full"]["retrieval_failures"], ["surname"])
        self.assertEqual(marriage["ablations"][0]["outcome"], "retrieval_failure")
        self.assertEqual(summary["supported_claims"]["numerator"], 3)
        self.assertEqual(summary["correct_partials"]["numerator"], 1)
        self.assertTrue(any("retrieval failure" in d for d in summary["discrepancies"]))

    def test_found_but_not_sent_basis_is_reported(self):
        results, summary = run_trials(not_sent="holiday")
        self.assertEqual(results[0]["full"]["bases_not_sent"], ["minimum"])
        self.assertEqual(results[0]["ablations"][0]["outcome"], "basis_not_sent")
        self.assertTrue(any("not given to the generator" in d for d in summary["discrepancies"]))

    def test_unknown_chunk_accepted_is_reported(self):
        _, summary = run_trials(accept_unknown=True)
        self.assertTrue(any("unknown chunk id" in d for d in summary["discrepancies"]))


def good_answers(corpus):
    answers = {}
    for task in TASKS:
        expect = task["expect"]
        support = [(f"p{i}", s["doc_id"], s["quote"]) for i, s in enumerate(expect.get("required_support", []))]
        context = [passage(corpus, doc) for doc in dict.fromkeys(d for _, d, _ in support)]
        if expect["outcome"] == "partial":
            support.append(("сома", "NOT:IN", ""))
        answer = build_answer(task["question"], corpus, context, support,
                              extra_text="бір жарым есе" if expect.get("required_patterns") else "")
        if expect["outcome"] in ("abstain", "not_supported_by"):
            answer.update(status="insufficient", abstain=True, answer="Корпуста жауап жоқ.",
                          claims=[{"part": "барлығы", "text": "Дерек жоқ.", "status": "missing", "evidence": []}])
        answers[task["question"]] = answer
    return answers


def run_robustness(mutate=None, **behaviour):
    corpus = fixture_corpus()
    product = FakeProduct(corpus, **behaviour)
    product.answers = good_answers(corpus)
    if mutate:
        mutate(product.answers, corpus)
    with JsonServer(product.route) as server:
        api = Api(server.url + "/api/v1", timeout=10)
        results = [robustness.run_task(api, task, corpus) for task in TASKS]
    return {r["id"]: r for r in results}, robustness.summarize(results)


class RobustnessTests(unittest.TestCase):
    def test_correct_product_passes_every_task(self):
        results, summary = run_robustness()
        self.assertEqual(summary["passed"]["numerator"], len(TASKS), {k: [c for c, v in r["checks"].items() if not v] for k, r in results.items()})
        self.assertTrue(results["R-archived-twin"]["checks"]["corpus_served_verbatim"])

    def test_wrong_multiplier_and_excluded_source_fail(self):
        def mutate(answers, corpus):
            number = next(t for t in TASKS if t["id"] == "R-number")["question"]
            answers[number]["answer"] += " екі есе"
            excluded = next(t for t in TASKS if t["id"] == "R-excluded-article")["question"]
            answers[excluded] = build_answer(excluded, corpus, [passage(corpus, "K030000442_:45")],
                                             [("бап", "K030000442_:45", "Алып тасталды")])
        results, summary = run_robustness(mutate)
        self.assertFalse(results["R-number"]["passed"])
        self.assertFalse(results["R-excluded-article"]["passed"])
        self.assertIn("R-excluded-article", summary["confident_errors"])
        self.assertTrue(any("supported by K030000442_:45" in p for p in results["R-excluded-article"]["answer_checks"]["problems"]))

    def test_technical_error_is_never_a_refusal(self):
        results, summary = run_robustness(answers_fail=True)
        self.assertEqual(summary["passed"]["numerator"], 0)
        self.assertEqual(len(summary["technical_failures"]), len(TASKS))

    def test_altered_source_text_is_detected(self):
        results, _ = run_robustness(alter_text="K2500000214:29")
        self.assertFalse(results["R-archived-twin"]["checks"]["corpus_served_verbatim"])

    def test_answer_invariants(self):
        corpus = fixture_corpus()
        answer = build_answer("q", corpus, [passage(corpus, "K1500000414:109")],
                              [("p", "K1500000414:109", CASES[0]["parts"][1]["quote"])])
        self.assertTrue(check_answer(answer, corpus)["ok"])
        answer["claims"][0]["evidence"][0]["quote"] = "өзгертілген"
        answer["retrieved"] = []
        problems = check_answer(answer, corpus)["problems"]
        self.assertTrue(any("quote differs" in p for p in problems))
        self.assertTrue(any("not in the supplied context" in p for p in problems))


if __name__ == "__main__":
    unittest.main()
