"""Supplementary metrics with explicit numerators and denominators.

Definitions follow the partner evaluator: fragment ids are reduced to article
ids with its `art`, retrieved articles are de-duplicated keeping the first rank,
and a refusal is `abstain` or the evaluator's own `REFUSAL` phrase pattern.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from .common import percentile
from .gold import LEVELS, NOISE_TYPES, GoldRow, level_of, pairs

# Same definitions as eval_rag.py at the pinned revision; the report checks they agree.
REFUSAL = re.compile(r"корпуст[аы]\s+(жауап|ақпарат|норма)\w*\s+жоқ|жауап\s+бере\s+алмаймын|ақпарат\s+жеткіліксіз|нормасы\s+жоқ|нет\s+(ответа|информации)", re.I)


def art(value) -> str:
    return str(value).split("#")[0].strip()


@dataclass(frozen=True)
class Ratio:
    numerator: int
    denominator: int

    @property
    def value(self) -> float | None:
        return self.numerator / self.denominator if self.denominator else None

    def __str__(self) -> str:
        return f"{self.numerator}/{self.denominator}"

    def as_dict(self) -> dict:
        return {"numerator": self.numerator, "denominator": self.denominator, "value": self.value}


def ranked_articles(row: dict | None) -> list[str]:
    return list(dict.fromkeys(art(x) for x in (row or {}).get("retrieved", [])))


def any_hit(row: dict | None, gold: GoldRow, k: int = 5) -> bool:
    return bool(set(ranked_articles(row)[:k]) & set(gold.gold_articles))


def all_hit(row: dict | None, gold: GoldRow, k: int = 5) -> bool:
    return set(gold.gold_articles) <= set(ranked_articles(row)[:k])


def abstained(row: dict | None) -> bool:
    row = row or {}
    return bool(row.get("abstain")) or bool(REFUSAL.search(row.get("answer", "") or ""))


def pair_stability(gold: list[GoldRow], preds: dict[str, dict], k: int = 5) -> dict:
    """Pairs where at least one reference article is in the top-k for both versions."""
    out: dict[str, dict] = {}
    groups = {"all": None, **{noise: noise for noise in NOISE_TYPES}}
    all_pairs = pairs(gold)
    for label, noise in groups.items():
        chosen = [(clean, noisy) for clean, noisy in all_pairs if noise is None or noisy.noise_type == noise]
        both = sum(any_hit(preds.get(c.id), c, k) and any_hit(preds.get(n.id), n, k) for c, n in chosen)
        clean_only = sum(any_hit(preds.get(c.id), c, k) and not any_hit(preds.get(n.id), n, k) for c, n in chosen)
        noisy_only = sum(not any_hit(preds.get(c.id), c, k) and any_hit(preds.get(n.id), n, k) for c, n in chosen)
        out[label] = {"stable": Ratio(both, len(chosen)).as_dict(), "lost_by_noise": clean_only, "gained_by_noise": noisy_only}
    return out


def self_test() -> Ratio:
    """Mandatory check: pairs ranked (2,5) and (1,6) give exactly 1/2."""
    gold = [
        GoldRow("T-1", "q", "simple", None, ("X:1",), ""), GoldRow("T-1_typo", "q", "noise", "typo", ("X:1",), ""),
        GoldRow("T-2", "q", "simple", None, ("X:2",), ""), GoldRow("T-2_typo", "q", "noise", "typo", ("X:2",), ""),
    ]

    def at(rank: int, target: str) -> dict:
        fillers = [f"F:{i}#0" for i in range(1, 10)]
        fillers.insert(rank - 1, f"{target}#3")
        return {"retrieved": fillers}

    preds = {"T-1": at(2, "X:1"), "T-1_typo": at(5, "X:1"), "T-2": at(1, "X:2"), "T-2_typo": at(6, "X:2")}
    stable = pair_stability(gold, preds)["all"]["stable"]
    return Ratio(stable["numerator"], stable["denominator"])


def _slices(gold: list[GoldRow]) -> dict[str, list[GoldRow]]:
    by_id = {row.id: row for row in gold}
    slices: dict[str, list[GoldRow]] = {"all": list(gold), "clean": [r for r in gold if not r.is_noise],
                                        "noise": [r for r in gold if r.is_noise]}
    for level in LEVELS:
        slices[level] = [r for r in gold if not r.is_noise and r.level == level]
        slices[f"noise:{level}"] = [r for r in gold if r.is_noise and level_of(r, by_id) == level]
    for noise in NOISE_TYPES:
        slices[f"noise:{noise}"] = [r for r in gold if r.noise_type == noise]
    return {name: rows for name, rows in slices.items() if rows}


def latency_summary(values: list[float]) -> dict:
    return {"n": len(values), "mean": sum(values) / len(values) if values else None,
            "p50": percentile(values, 0.5), "p95": percentile(values, 0.95), "max": max(values) if values else None}


def supplementary(gold: list[GoldRow], preds: dict[str, dict], mode: str) -> dict:
    """All supplementary numbers for one mode. Retrieval figures for A are not interpretable."""
    result: dict = {"mode": mode, "retrieval_interpretable": mode != "A", "slices": {}}
    for name, rows in _slices(gold).items():
        present = [r for r in rows if r.id in preds]
        empty = [r.id for r in present if not preds[r.id].get("retrieved")]
        multi = [r for r in rows if len(r.gold_articles) > 1]
        latencies = [float(preds[r.id]["latency_s"]) for r in present if isinstance(preds[r.id].get("latency_s"), (int, float))]
        calls = [float(preds[r.id]["llm_calls"]) for r in present if isinstance(preds[r.id].get("llm_calls"), (int, float))]
        recall_strict = [len(set(ranked_articles(preds.get(r.id))[:5]) & set(r.gold_articles)) / len(r.gold_articles)
                         for r in rows if r.gold_articles]
        result["slices"][name] = {
            "n": len(rows),
            "predicted": Ratio(len(present), len(rows)).as_dict(),
            "empty_retrieval": Ratio(len(empty), len(present)).as_dict(),
            "empty_retrieval_ids": empty[:20],
            "any_reference_top5": Ratio(sum(any_hit(preds.get(r.id), r) for r in rows), len(rows)).as_dict(),
            "recall@5_empty_as_zero": sum(recall_strict) / len(recall_strict) if recall_strict else None,
            "all_references_top5_multi": Ratio(sum(all_hit(preds.get(r.id), r) for r in multi), len(multi)).as_dict(),
            "all_references_cited_multi": Ratio(
                sum(set(r.gold_articles) <= {art(c) for c in preds.get(r.id, {}).get("citations", [])} for r in multi),
                len(multi)).as_dict(),
            "abstain": Ratio(sum(abstained(preds.get(r.id)) for r in present), len(present)).as_dict(),
            "abstain_field": Ratio(sum(bool(preds[r.id].get("abstain")) for r in present), len(present)).as_dict(),
            "latency_s": latency_summary(latencies),
            "latency_missing": len(present) - len(latencies),
            "llm_calls_mean": sum(calls) / len(calls) if calls else None,
            "llm_calls_zero": sum(c == 0 for c in calls),
        }
    if mode != "A":
        result["pairs"] = pair_stability(gold, preds)
    return result


def generation_evidence(preds: dict[str, dict], manifest_mode: dict | None) -> dict:
    """Decide whether a file can be presented as generation quality."""
    calls = [row.get("llm_calls") for row in preds.values()]
    reasons = []
    if manifest_mode is None:
        reasons.append("no evaluation.batch manifest: provenance of the file is unknown")
    if calls and all(isinstance(c, (int, float)) and c == 0 for c in calls):
        reasons.append("every row reports llm_calls=0: retrieval-only output, not generation")
    if calls and all(c is None for c in calls):
        reasons.append("llm_calls absent in every row: generation is not evidenced")
    return {"generation": not reasons, "reasons": reasons}
