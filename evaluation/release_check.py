"""Read-only check of the competition package against a submission manifest.

    python -m evaluation.release_check --manifest submission.json --out runs/release-check
    python -m evaluation.release_check --manifest submission.json --launch   # also run tests and preflight

The manifest (template: evaluation/submission.template.json) names the final
SHA/tag and the team's actual files. Nothing here creates, edits or replaces
those files: it measures them (SHA-256, size, PDF pages, video duration) and
lists what is present, missing or must be checked by a person.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
import zlib
from datetime import datetime, timezone
from pathlib import Path

from .common import atomic_write_json, atomic_write_text, git, load_jsonl, sha256_file
from .gold import OFFICIAL_GOLD_SHA256
from .validate import validate_predictions

CORPUS_SHA256 = "dcbe58cb4ee6c9b2862102d05d1543035f0806576fb5d9aee56155d759f1d0e0"
STREAM = re.compile(rb"stream\r?\n(.*?)\r?\nendstream", re.S)
PAGES_COUNT = re.compile(rb"/Type\s*/Pages\b(?:(?!>>).){0,400}?/Count\s+(\d+)|/Count\s+(\d+)(?:(?!>>).){0,400}?/Type\s*/Pages\b", re.S)
PAGE = re.compile(rb"/Type\s*/Page(?![A-Za-z])")


def pdf_pages(path: Path) -> tuple[int | None, str]:
    try:
        from pypdf import PdfReader  # type: ignore
        return len(PdfReader(str(path)).pages), "pypdf"
    except ImportError:
        pass
    except Exception as exc:  # noqa: BLE001
        return None, f"pypdf failed: {exc}"
    data = Path(path).read_bytes()
    if not data.startswith(b"%PDF"):
        return None, "not a PDF"
    chunks = [data]
    for match in STREAM.finditer(data):
        try:
            chunks.append(zlib.decompress(match.group(1)))
        except zlib.error:
            continue
    counts = [int(a or b) for chunk in chunks for a, b in PAGES_COUNT.findall(chunk)]
    if counts:
        return max(counts), "page-tree /Count"
    pages = sum(len(PAGE.findall(chunk)) for chunk in chunks)
    return (pages or None), "page objects"


def video_duration(path: Path, ffprobe: str | None = None) -> tuple[float | None, str]:
    exe = ffprobe or shutil.which("ffprobe")
    if not exe:
        return None, "ffprobe not found: check duration by hand"
    try:
        done = subprocess.run([exe, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                              capture_output=True, text=True, timeout=60)
        return float(done.stdout.strip()), "ffprobe"
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        return None, f"ffprobe failed: {exc}"


def journal_entries(path: Path) -> dict:
    if path.suffix == ".jsonl":
        rows = load_jsonl(path)
        keys = lambda r, names: any(str(r.get(n, "")).strip() for n in names)
        complete = sum(keys(r, ("decision", "решение")) and keys(r, ("check", "verification", "проверка")) for r in rows)
        return {"entries": len(rows), "with_decision_and_check": complete}
    text = path.read_text(encoding="utf-8", errors="replace")
    blocks = [b for b in re.split(r"(?m)^#{2,3}\s", text)[1:] if b.strip()]
    complete = sum(bool(re.search(r"решени|decision", b, re.I)) and bool(re.search(r"провер|check|verif", b, re.I)) for b in blocks)
    return {"entries": len(blocks), "with_decision_and_check": complete}


def http_status(url: str) -> int | None:
    try:
        request = urllib.request.Request(url, method="GET", headers={"User-Agent": "dalel-release-check"})
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.status
    except urllib.error.HTTPError as exc:
        return exc.code
    except OSError:
        return None


class Checklist:
    def __init__(self) -> None:
        self.items: list[dict] = []
        self.artifacts: list[dict] = []

    def add(self, area: str, status: str, detail: str) -> None:
        self.items.append({"area": area, "status": status, "detail": detail})

    def artifact(self, name: str, path: Path | None, **facts) -> dict:
        row = {"name": name, "path": str(path) if path else None, **facts}
        if path and path.is_file():
            row.update(size=path.stat().st_size, sha256=sha256_file(path),
                       modified=datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
        self.artifacts.append(row)
        return row


def check(manifest: dict, root: Path, *, offline: bool, launch: bool, ffprobe: str | None = None) -> Checklist:
    c = Checklist()
    arts = manifest.get("artifacts", {})
    sha, ref, repo = manifest.get("sha"), manifest.get("ref"), manifest.get("repository")
    head = git(root, "rev-parse", "HEAD")
    if not sha:
        c.add("SHA", "FAIL", "manifest has no final sha")
    else:
        c.add("SHA", "PASS" if head == sha else "FAIL", f"declared {sha}, checkout HEAD {head}")
        if ref:
            resolved = git(root, "rev-parse", f"{ref}^{{commit}}")
            c.add("Тег/ветка", "PASS" if resolved == sha else "FAIL", f"{ref} -> {resolved}")
        dirty = git(root, "status", "--porcelain")
        c.add("Чистое дерево", "PASS" if dirty == "" else "FAIL", "no uncommitted changes" if dirty == "" else f"{len((dirty or '').splitlines())} changed paths")
        if offline:
            c.add("SHA на GitHub", "NOT CHECKED", "--offline")
        else:
            remote = git(root, "ls-remote", repo or "origin") or ""
            on_remote = [line.split("\t")[1] for line in remote.splitlines() if line.startswith(sha)]
            c.add("SHA на GitHub", "PASS" if on_remote else "FAIL", f"remote refs at sha: {on_remote}" if on_remote else "no remote branch or tag tip points at this sha; tag the final commit")
    if offline or not repo:
        c.add("Доступ без входа", "NOT CHECKED", "offline or no repository url")
    else:
        status = http_status(repo)
        tree = http_status(f"{repo.rstrip('/')}/tree/{sha}") if sha else None
        c.add("Доступ без входа", "PASS" if status == 200 and tree == 200 else "FAIL",
              f"repository HTTP {status}, tree at sha HTTP {tree}")

    data = root / arts.get("demo_data", "data")
    for name, rel, expected in (("corpus.jsonl", "corpus.jsonl", CORPUS_SHA256),
                                ("dev_questions.jsonl", "evaluation/dev_questions.jsonl", OFFICIAL_GOLD_SHA256)):
        path = data / rel
        row = c.artifact(f"Демоданные: {name}", path)
        ok = row.get("sha256") == expected
        c.add(f"Демоданные {name}", "PASS" if ok else "FAIL", f"sha256 {row.get('sha256')} expected {expected}")

    readme = root / arts.get("readme", "README.md")
    if readme.is_file():
        text = readme.read_text(encoding="utf-8", errors="replace")
        needs = [w for w in ("run.py", "dalel.prepare", "dalel.server") if w not in text]
        c.artifact("README", readme)
        c.add("Инструкция запуска", "PASS" if not needs else "FAIL", f"missing mentions: {needs}" if needs else "prepare, server and run.py documented")
    else:
        c.add("Инструкция запуска", "FAIL", f"{readme} absent")

    for key, label, low, high in (("description_pdf", "Описание", 1, 5), ("slides_pdf", "Слайды PDF", 5, 7)):
        value = arts.get(key)
        path = (root / value) if value else None
        if not path or not path.is_file():
            c.add(label, "FAIL", f"{value or 'not declared'}: file absent")
            continue
        pages, method = pdf_pages(path)
        c.artifact(label, path, pages=pages, page_method=method)
        if pages is None:
            c.add(label, "MANUAL", f"pages not determined ({method})")
        else:
            c.add(label, "PASS" if low <= pages <= high else "FAIL", f"{pages} pages (allowed {low}–{high}), {method}")

    video = arts.get("video")
    if not video:
        c.add("Видео", "FAIL", "not declared")
    elif re.match(r"https?://", video):
        status = None if offline else http_status(video)
        c.artifact("Видео (ссылка)", None, url=video, http_status=status)
        c.add("Видео", "MANUAL", f"link HTTP {status}; open without login and confirm duration ≤ 3:00")
    else:
        path = root / video
        if not path.is_file():
            c.add("Видео", "FAIL", f"{video} absent")
        else:
            duration, method = video_duration(path, ffprobe)
            c.artifact("Видео", path, duration_s=duration, duration_method=method)
            c.add("Видео", "MANUAL" if duration is None else ("PASS" if duration <= 180.0 else "FAIL"),
                  f"{duration if duration is not None else '?'} s (limit 180), {method}")

    journal = arts.get("ai_journal")
    jpath = (root / journal) if journal else None
    if not jpath or not jpath.is_file():
        c.add("Журнал ИИ", "FAIL", f"{journal or 'not declared'}: file absent")
    else:
        stats = journal_entries(jpath)
        c.artifact("Журнал ИИ", jpath, **stats)
        ok = stats["entries"] > 0 and stats["entries"] == stats["with_decision_and_check"]
        c.add("Журнал ИИ", "PASS" if ok else "MANUAL",
              f"{stats['entries']} entries, {stats['with_decision_and_check']} with decision and check")

    gold = data / "evaluation/dev_questions.jsonl"
    gold_ids = [str(r["id"]) for r in load_jsonl(gold)] if gold.is_file() else None
    for mode in ("A", "B", "C"):
        value = arts.get("predictions", {}).get(mode)
        path = (root / value) if value else None
        if not path or not path.is_file() or gold_ids is None:
            c.add(f"Предсказания {mode}", "FAIL", f"{value or 'not declared'} absent or gold missing")
            continue
        result = validate_predictions(path, gold_ids, mode)
        c.artifact(f"Предсказания {mode}", path, rows=result.rows, errors=len(result.errors))
        c.add(f"Предсказания {mode}", "PASS" if result.ok else "FAIL",
              f"{len(result.accepted)}/{len(gold_ids)} valid rows, errors {result.summary()['by_code']}")
    for key, label in (("metrics_report", "Отчёт метрик"), ("trial_report", "Отчёт испытания")):
        value = arts.get(key)
        path = (root / value) if value else None
        if path and path.is_file():
            c.artifact(label, path)
            c.add(label, "PASS", str(path))
        else:
            c.add(label, "FAIL", f"{value or 'not declared'} absent")

    if launch:
        for label, command in (("Тесты продукта", [sys.executable, "-m", "unittest", "discover", "-s", "tests"]),
                               ("Тесты оценки", [sys.executable, "-m", "unittest", "discover", "-s", "evaluation/tests", "-t", "."]),
                               ("Предзапуск", [sys.executable, "-m", "dalel.doctor", "--require-ready"]),
                               ("CLI --help", [sys.executable, "run.py", "--help"])):
            try:
                done = subprocess.run(command, cwd=root, capture_output=True, text=True, encoding="utf-8",
                                      errors="replace", timeout=1800)
                c.add(label, "PASS" if done.returncode == 0 else "FAIL",
                      f"exit {done.returncode}: {(done.stderr or done.stdout).strip()[-300:]}")
            except (OSError, subprocess.SubprocessError) as exc:
                c.add(label, "FAIL", str(exc))
    else:
        c.add("Запуск", "NOT CHECKED", "run with --launch on the release checkout")
    return c


def render(manifest: dict, c: Checklist, started: str) -> str:
    lines = ["# Проверка конкурсной комплектации · DalelAI", "",
             f"Время (UTC): {started}. Репозиторий `{manifest.get('repository')}`, ref `{manifest.get('ref')}`, SHA `{manifest.get('sha')}`.",
             "Проверка только читает файлы; финальные материалы команды не изменялись.", "",
             "| Область | Итог | Детали |", "|---|---|---|"]
    lines += [f"| {i['area']} | **{i['status']}** | {i['detail']} |" for i in c.items]
    lines += ["", "## Фактические артефакты", "", "| Артефакт | Путь | Размер | SHA-256 | Факты |", "|---|---|---:|---|---|"]
    for a in c.artifacts:
        facts = {k: v for k, v in a.items() if k not in ("name", "path", "size", "sha256")}
        lines.append(f"| {a['name']} | `{a['path'] or a.get('url')}` | {a.get('size', '—')} | `{(a.get('sha256') or '—')[:16]}` | {facts} |")
    lines += ["", "Пункты MANUAL и NOT CHECKED проходит человек по docs/evaluation/RELEASE_CHECKLIST.md.", ""]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--root", type=Path, default=Path("."))
    parser.add_argument("--out", type=Path, default=Path("runs/release-check"))
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--launch", action="store_true")
    parser.add_argument("--ffprobe")
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    started = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    c = check(manifest, args.root, offline=args.offline, launch=args.launch, ffprobe=args.ffprobe)
    out = args.out / started.replace(":", "")
    atomic_write_json(out / "release-check.json", {"started": started, "manifest": manifest, "items": c.items, "artifacts": c.artifacts})
    atomic_write_text(out / "release-check.md", render(manifest, c, started))
    for item in c.items:
        print(f"{item['status']:12s} {item['area']}: {item['detail']}")
    print(f"written {out}")
    raise SystemExit(1 if any(i["status"] == "FAIL" for i in c.items) else 0)


if __name__ == "__main__":
    main()
