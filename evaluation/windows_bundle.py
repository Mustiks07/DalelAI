"""Package a committed DalelAI version for a second Windows computer.

python -m evaluation.windows_bundle --out DalelAI-Windows.zip
The compiled UI is built from the archived commit. Verified partner data is
copied from --data. The recipient supplies Python 3.11+ and local Ollama weights.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

from dalel.contracts import SNAPSHOT
from dalel.prepare import FILES
from dalel.retrieval import LegalIndex
from dalel.windows import check_index
from .common import sha256_file
from .official import KIT_FILES


def include_licenses(web: Path, output: Path) -> None:
    packages = json.loads((web / "package-lock.json").read_text(encoding="utf-8"))["packages"]
    notices = []
    for relative, info in packages.items():
        if not relative or info.get("dev"):
            continue
        package = web / relative
        if not package.is_dir():
            continue
        name = relative.removeprefix("node_modules/")
        notices.append(f"{name} {info['version']}  {info.get('license', '')}")
        for file in package.iterdir():
            if file.is_file() and file.name.lower().startswith(("license", "licence", "notice", "ofl", "copyright")):
                target = output / name / file.name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(file, target)
    output.mkdir(parents=True, exist_ok=True)
    (output / "packages.txt").write_text("\n".join(notices) + "\n", encoding="utf-8")


def bundle(data: Path, output: Path, *, with_voice: bool = False) -> str:
    root = Path(__file__).resolve().parents[1]
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    extra = {path: digest for _, path, digest in FILES}
    extra.update({f"evaluation/kit/{name}": digest for name, digest in KIT_FILES.items()})
    if with_voice:
        from dalel.voice_assets import PACK_FILES
        extra.update({f"voice/{path}": digest for path, digest in PACK_FILES.items()})
    for path, expected in extra.items():
        if sha256_file(data / path) != expected:
            raise ValueError(f"Checksum mismatch: {path}")
    if not (data / "search.sqlite3").is_file():
        raise ValueError("Missing data/search.sqlite3")
    with LegalIndex(data / "search.sqlite3") as index:
        check_index(index, data / "corpus.jsonl")
    if output.exists():
        raise FileExistsError(f"Choose a new archive name: {output}")
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise FileNotFoundError("npm is required on the packaging computer")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="dalel-bundle-", dir=output.parent) as temp:
        stage = Path(temp) / "DalelAI"
        archive = Path(temp) / "commit.zip"
        subprocess.run(["git", "archive", "--format=zip", "-o", str(archive), commit], cwd=root, check=True)
        with zipfile.ZipFile(archive) as source:
            source.extractall(stage)
        web = stage / "web"
        subprocess.run([npm, "ci", "--prefer-offline", "--no-audit", "--no-fund"], cwd=web, check=True)
        subprocess.run([npm, "run", "build"], cwd=web, check=True)
        subprocess.run([npm, "run", "check:offline"], cwd=web, check=True)
        include_licenses(web, stage / "THIRD-PARTY")
        for path in [*extra, "search.sqlite3"]:
            dest = stage / "data" / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(data / path, dest)
        (stage / "VERSION.txt").write_text(f"git {commit}\ncorpus {SNAPSHOT}\n", encoding="utf-8")
        (stage / "НАЧАТЬ.txt").write_text(
            "Дәлел — комплект для проверки на Windows\n\n"
            "Распакуйте ZIP целиком. Нужны Python 3.11+ и Ollama. Один раз при наличии интернета "
            "получите веса командой ollama pull qwen3.5:4b-q4_K_M.\n\n"
            "Откройте PowerShell в распакованной папке DalelAI. Проверка файлов и весов:\n"
            "powershell -NoProfile -ExecutionPolicy Bypass -File .\\DalelAI.ps1 -Action Check\n\n"
            "Запуск на компьютере с RTX 3050:\n"
            "powershell -NoProfile -ExecutionPolicy Bypass -File .\\DalelAI.ps1\n"
            "На CPU добавьте -Device CPU. Откройте http://127.0.0.1:8070/ в браузере. "
            "Для просмотра сохранённого испытания откройте Зертхана. Ctrl+C завершает сервер.\n\n"
            "Полная оценка A/B/C на 122 вопросах партнёра. В новом окне PowerShell из папки DalelAI:\n"
            "powershell -NoProfile -ExecutionPolicy Bypass -File .\\DalelAI.ps1 -Action Evaluate -Out .\\runs\\abc\n"
            "Для продолжения после прерывания повторите эту команду с -Resume. Для CPU укажите "
            "-Device CPU в обеих командах. Папка прогона и точная команда продолжения выводятся до генерации. "
            "Итоговая таблица находится в runs\\abc\\report\\report.md. Для просмотра по вопросам "
            "откройте runs\\abc\\report\\scorecard.html. Пример отчёта на тестовых данных лежит в "
            "evaluation\\demo\\scorecard-diagnostic.html.\n\n"
            "Сравнение частичных ответов 4B и 8B на этом ПК: при работающем Ollama один раз скачайте "
            "ollama pull qwen3:8b-q4_K_M, затем запустите py -3 -m evaluation.compare_partials. "
            "Исходные ответы и протокол для чтения появятся в runs\\partial-models.\n",
            encoding="utf-8-sig")
        if with_voice:
            with (stage / "НАЧАТЬ.txt").open("a", encoding="utf-8") as guide:
                guide.write(
                    "\nГолосовой ввод на казахском (Windows x64)\n"
                    "Распознаватель уже в комплекте. Откройте приложение на этом компьютере, "
                    "нажмите микрофон в поле вопроса и разрешите браузеру доступ. "
                    "Произнесите вопрос, остановите запись и проверьте расшифровку. "
                    "Исправьте имена, числа и пропуски перед отправкой. "
                    "Голос обрабатывается локально на CPU.\n"
                )
        if not (stage / "DalelAI.ps1").is_file():
            raise ValueError("The selected commit has no Windows launcher")
        files = sorted(file for file in stage.rglob("*") if file.is_file()
                       and "node_modules" not in file.relative_to(stage).parts and file.suffix != ".tsbuildinfo")
        manifest = stage / "SHA256SUMS.txt"
        manifest.write_text("".join(f"{sha256_file(f)}  {f.relative_to(stage).as_posix()}\n" for f in files), encoding="utf-8")
        result = Path(temp) / "bundle.zip"
        with zipfile.ZipFile(result, "w", zipfile.ZIP_DEFLATED, compresslevel=5) as packed:
            for file in [*files, manifest]:
                packed.write(file, "DalelAI/" + file.relative_to(stage).as_posix())
        with zipfile.ZipFile(result) as packed:
            for file in files:
                name = "DalelAI/" + file.relative_to(stage).as_posix()
                with packed.open(name) as stream:
                    if hashlib.file_digest(stream, "sha256").hexdigest() != sha256_file(file):
                        raise ValueError(f"Packaged content differs: {name}")
        result.rename(output)
    return sha256_file(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--with-voice", action="store_true", help="Include the prepared Windows x64 Kazakh speech recognizer")
    args = parser.parse_args()
    print(bundle(args.data.resolve(), args.out.resolve(), with_voice=args.with_voice), args.out)
