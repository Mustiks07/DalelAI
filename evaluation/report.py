"""Build the A/B/C report: official tables, noise slices and supplementary metrics.

    python -m evaluation.report --run runs/evaluation/<run-id> \
        --gold data/evaluation/dev_questions.jsonl --kit data/evaluation/kit

Without a batch manifest, files can be given explicitly (`--pred C=path`); they are
then labelled as files of unknown provenance and never presented as generation
quality. The self-test (pairs at ranks (2,5) and (1,6) must give 1/2) runs first.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .common import atomic_write_json, atomic_write_jsonl, atomic_write_text, load_jsonl
from .gold import DEFAULT_GOLD, LEVELS, NOISE_TYPES, gold_provenance, load_gold
from .metrics import REFUSAL, generation_evidence, self_test, supplementary
from .official import DEFAULT_KIT, kit_provenance, load_module, run_official
from .validate import validate_predictions

OFFICIAL_COLUMNS = ["recall@5", "mrr@10", "cit_f1", "cit_precision", "cit_recall", "cit_not_retrieved",
                    "token_f1", "token_f1_stem6", "judge_correctness", "judge_faithfulness", "false_abstain",
                    "n_fragments", "llm_calls", "latency_s"]
RETRIEVAL_COLUMNS = {"recall@5", "mrr@10", "cit_not_retrieved", "n_fragments"}


class ReportError(RuntimeError):
    pass


def check_definitions(kit: Path) -> None:
    module = load_module(kit)
    if module.REFUSAL.pattern != REFUSAL.pattern or module.art("A:1#2") != "A:1":
        raise ReportError("supplementary definitions diverge from the pinned evaluator")


def collect(args: argparse.Namespace) -> tuple[dict[str, Path], dict | None]:
    preds: dict[str, Path] = {}
    manifest = None
    if args.run:
        manifest = json.loads((args.run / "manifest.json").read_text(encoding="utf-8"))
        for mode in manifest["modes"]:
            preds[mode] = args.run / f"mode-{mode}" / "predictions.jsonl"
    for spec in args.pred or []:
        name, _, path = spec.partition("=")
        if name not in ("A", "B", "C") or not path:
            raise ReportError(f"--pred expects A=path, B=path or C=path, got {spec!r}")
        preds[name] = Path(path)
    if not preds:
        raise ReportError("nothing to report: give --run or --pred")
    return dict(sorted(preds.items())), manifest


def fmt(value, *, na: bool = False) -> str:
    if na:
        return "н/и"
    if value is None:
        return "—"
    return f"{value:.3f}" if isinstance(value, float) else str(value)


def ratio(r: dict) -> str:
    return f"{r['numerator']}/{r['denominator']}"


def official_table(results: dict, group: str, modes: list[str]) -> list[str]:
    lines = ["| Режим | n | " + " | ".join(OFFICIAL_COLUMNS) + " |", "|---|---:|" + "---:|" * len(OFFICIAL_COLUMNS)]
    for mode in modes:
        data = results.get(mode, {}).get(group, {})
        n = data.get("n", "—") if group != "MACRO" else "—"
        cells = [fmt(data.get(c), na=(mode == "A" and c in RETRIEVAL_COLUMNS)) for c in OFFICIAL_COLUMNS]
        lines.append(f"| {mode} | {n} | " + " | ".join(cells) + " |")
    return lines


def provenance_lines(mode: str, manifest: dict | None, evidence: dict) -> list[str]:
    if manifest is None or mode not in manifest.get("modes", {}):
        return [f"- **{mode}**: файл без манифеста `evaluation.batch`; происхождение не подтверждено."]
    entry = manifest["modes"][mode]
    cfg = entry["config"]
    attempts = entry["attempts"]
    wall = sum(a.get("wall_s") or 0 for a in attempts)
    codes = [a.get("exit_code") for a in attempts]
    errors = [a.get("technical_error") for a in attempts if a.get("technical_error")]
    lines = [
        f"- **{mode}**: продукт `{cfg['product_sha']}`{' (+незакоммиченные изменения ' + cfg['product_dirty_diff'][:12] + ')' if cfg['product_dirty_diff'] else ''}, "
        f"модель `{cfg['model']}` digest `{cfg['model_digest']}`, индекс sha256 `{(cfg['index_sha256'] or '—')[:16]}`, "
        f"вход sha256 `{cfg['questions_sha256'][:16]}`, отпечаток `{entry['fingerprint'][:16]}`.",
        f"  Попыток {len(attempts)}, коды выхода {codes}, суммарное время батча {wall:.1f} с, "
        f"модель загружена до старта: {[a.get('cache_state_before') for a in attempts]}.",
        f"  Команда: `{' '.join(attempts[-1]['command']) if attempts else '—'}`.",
    ]
    if errors:
        lines.append(f"  Технические ошибки: {errors}.")
    if not evidence["generation"]:
        lines.append(f"  **Не является результатом генерации:** {'; '.join(evidence['reasons'])}.")
    return lines


def build(args: argparse.Namespace) -> dict:
    selftest = self_test()
    if (selftest.numerator, selftest.denominator) != (1, 2):
        raise ReportError(f"pair self-test gave {selftest}, expected 1/2")
    kit = kit_provenance(args.kit, allow_unpinned=args.allow_unpinned_kit)
    if kit["pinned"]:
        check_definitions(args.kit)
    gold = load_gold(args.gold)
    gold_ids = [row.id for row in gold]
    preds_paths, manifest = collect(args)
    out: Path = args.out or ((args.run / "report") if args.run else Path("runs/evaluation/report"))
    out.mkdir(parents=True, exist_ok=True)

    validations, preds, evidence = {}, {}, {}
    for mode, path in preds_paths.items():
        check = validate_predictions(path, gold_ids, mode)
        validations[mode] = check.to_dict()
        preds[mode] = check.accepted
        evidence[mode] = generation_evidence(check.accepted, (manifest or {}).get("modes", {}).get(mode))
        # Only validated rows reach the official evaluator; rejected rows count as missing there.
        atomic_write_jsonl(out / f"accepted-{mode}.jsonl", [check.accepted[k] for k in gold_ids if k in check.accepted])
    accepted_paths = {mode: out / f"accepted-{mode}.jsonl" for mode in preds_paths}
    judge = ["--corpus", str(args.corpus), "--judge-url", args.judge_url, "--judge-model", args.judge_model] \
        if args.judge_url else []
    official = run_official(args.kit, args.gold, accepted_paths, out / "official-all.json", judge)
    slices = {}
    for noise in NOISE_TYPES:
        subset = out / f"gold-noise-{noise}.jsonl"
        atomic_write_jsonl(subset, [row for row in load_jsonl(args.gold) if row.get("noise_type") == noise])
        slices[noise] = run_official(args.kit, subset, accepted_paths, out / f"official-noise-{noise}.json", judge)["results"]
    extra = {mode: supplementary(gold, preds[mode], mode) for mode in preds_paths}
    report = {
        "self_test": selftest.as_dict(),
        "kit": kit,
        "gold": gold_provenance(args.gold),
        "run": str(args.run) if args.run else None,
        "manifest": manifest,
        "validation": validations,
        "generation_evidence": evidence,
        "official": official["results"],
        "official_stdout": official["stdout"],
        "official_stderr": official["stderr"],
        "official_noise_slices": slices,
        "supplementary": extra,
    }
    atomic_write_json(out / "report.json", report)
    atomic_write_text(out / "report.md", render(report))
    return report


def render(report: dict) -> str:
    modes = sorted(report["official"])
    gen_modes = [m for m in modes if report["generation_evidence"][m]["generation"]]
    other = [m for m in modes if m not in gen_modes]
    lines = ["# Отчёт A/B/C · DalelAI", ""]
    if not report["kit"]["pinned"]:
        lines += ["> **Оценщик не закреплён — числа не являются официальными.**", ""]
    lines += [f"Оценщик партнёра: ревизия `{report['kit']['revision']}`, eval_rag.py sha256 `{report['kit']['files'].get('eval_rag.py')}`.",
              f"Эталон: `{report['gold']['path']}` sha256 `{report['gold']['sha256']}` (официальный: {report['gold']['official']}).",
              f"Самотест пар (ранги (2,5) и (1,6)): **{ratio(report['self_test'])}**.", ""]
    if other:
        lines += [f"> Режимы {', '.join(other)} не подтверждены как генерация и показаны отдельно; их Token-F1 и Citation F1 "
                  "нельзя выдавать за качество ответа.", ""]
    lines += ["## Проверка входа", "", "| Режим | строк | принято | ошибок | предупреждений | коды |", "|---|---:|---:|---:|---:|---|"]
    for mode in modes:
        v = report["validation"][mode]
        codes = ", ".join(f"{k}:{n}" for k, n in sorted(v["by_code"].items())) or "—"
        lines.append(f"| {mode} | {v['rows']} | {v['accepted']}/{v['expected']} | {v['errors']} | {v['warnings']} | {codes} |")
    lines += ["", "Отклонённые строки поданы оценщику как отсутствующие (он считает их пустыми ответами).", ""]
    for title, chosen in (("Генерация", gen_modes), ("Без подтверждённой генерации", other)):
        if not chosen:
            continue
        lines += [f"## Официальные таблицы · {title}", "", "Для режима A поисковые метрики не интерпретируются (н/и).", ""]
        for group in ("MACRO", *LEVELS, "noise"):
            lines += [f"### {group}", "", *official_table(report["official"], group, chosen), ""]
        for noise, results in report["official_noise_slices"].items():
            lines += [f"### Шум `{noise}` (официальный оценщик на подмножестве эталона)", "",
                      *official_table(results, "noise", chosen), ""]
    lines += ["## Дополнительные показатели", "", "Числитель/знаменатель указаны явно. Пустая выдача исключается официальным recall@5; "
              "столбец `recall@5 (пусто=0)` её учитывает.", ""]
    head = "| Режим | Срез | n | предсказано | пустая выдача | ≥1 эталон в топ‑5 | recall@5 (пусто=0) | все эталоны в топ‑5 (составные) | все эталоны процитированы (составные) | отказы | задержка p50/p95, с | нет задержки |"
    lines += [head, "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for mode in modes:
        for name, s in report["supplementary"][mode]["slices"].items():
            na = mode == "A"
            lat = s["latency_s"]
            lines.append(
                f"| {mode} | {name} | {s['n']} | {ratio(s['predicted'])} | {'н/и' if na else ratio(s['empty_retrieval'])} | "
                f"{'н/и' if na else ratio(s['any_reference_top5'])} | {fmt(s['recall@5_empty_as_zero'], na=na)} | "
                f"{'н/и' if na else ratio(s['all_references_top5_multi'])} | {ratio(s['all_references_cited_multi'])} | "
                f"{ratio(s['abstain'])} | {fmt(lat['p50'])}/{fmt(lat['p95'])} | {s['latency_missing']} |")
    lines += ["", "## Устойчивость пар (B/C)", "", "Пара успешна, если хотя бы одна эталонная статья в топ‑5 и у исходного, и у зашумлённого вопроса.", "",
              "| Режим | все | lat | nokz | typo | потеряно шумом | приобретено шумом |", "|---|---:|---:|---:|---:|---:|---:|"]
    for mode in modes:
        p = report["supplementary"][mode].get("pairs")
        if p:
            lines.append(f"| {mode} | {ratio(p['all']['stable'])} | {ratio(p['lat']['stable'])} | {ratio(p['nokz']['stable'])} | "
                         f"{ratio(p['typo']['stable'])} | {p['all']['lost_by_noise']} | {p['all']['gained_by_noise']} |")
    lines += ["", "## Происхождение и окружение", ""]
    manifest = report["manifest"]
    for mode in modes:
        lines += provenance_lines(mode, manifest, report["generation_evidence"][mode])
    if manifest:
        env = manifest["environment"]
        lines += ["", f"Python {env['python']}, {env['platform']}, GPU: {env['gpu'] or 'не обнаружен'}, "
                      f"Ollama: {env.get('ollama', {}).get('version') or env.get('ollama', {}).get('error')}, переменные: {env['env']}."]
    lines += ["", "Доля неподтверждённых утверждений и корректные частичные ответы в формат партнёра не входят; "
                  "они считаются по объектам Answer в `evaluation.trials` и `evaluation.robustness`.", ""]
    return "\n".join(lines)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--run", type=Path)
    parser.add_argument("--pred", action="append", help="MODE=path for a file outside evaluation.batch")
    parser.add_argument("--gold", type=Path, default=DEFAULT_GOLD)
    parser.add_argument("--kit", type=Path, default=DEFAULT_KIT)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--corpus", type=Path, default=Path("data/corpus.jsonl"))
    parser.add_argument("--judge-url")
    parser.add_argument("--judge-model")
    parser.add_argument("--allow-unpinned-kit", action="store_true", help="tests only; marks the report as unofficial")
    return parser


def main() -> None:
    args = build_parser().parse_args()
    try:
        report = build(args)
    except (ReportError, OSError, ValueError, RuntimeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(2)
    print(json.dumps({mode: v["ok"] for mode, v in report["validation"].items()}))
    print(report["official_stdout"])
    raise SystemExit(0 if all(v["ok"] for v in report["validation"].values()) else 1)


if __name__ == "__main__":
    main()
