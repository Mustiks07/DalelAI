"""Prepare the optional, portable Kazakh CPU speech pack for Windows."""

import argparse
import shutil
import tempfile
import urllib.request
import zipfile
from pathlib import Path

from .prepare import digest
from .voice_assets import MODEL_NAME, PACK_FILES, verify_pack

MODEL_ZIP = f"https://alphacephei.com/vosk/models/{MODEL_NAME}.zip"
MODEL_SHA = "b6d6bfe6195c866805bd18b1f56723e4d2ba4866e81df1481006d0c5704fda4f"
WHEEL = ("https://files.pythonhosted.org/packages/c0/4c/"
         "deb0861f7da9696f8a255f1731bb73e9412cca29c4b3888a3fcb2a930a59/vosk-0.3.45-py3-none-win_amd64.whl")
WHEEL_SHA = "6994ddc68556c7e5730c3b6f6bad13320e3519b13ce3ed2aa25a86724e7c10ac"
LICENSE_URLS = {
    "licenses/Vosk-Apache-2.0.txt": "https://raw.githubusercontent.com/alphacep/vosk-api/v0.3.45/COPYING",
    "licenses/GCC-GPL-3.txt": "https://raw.githubusercontent.com/gcc-mirror/gcc/releases/gcc-10.3.0/COPYING3",
    "licenses/GCC-runtime-exception.txt": "https://raw.githubusercontent.com/gcc-mirror/gcc/releases/gcc-10.3.0/COPYING.RUNTIME",
    "licenses/winpthreads.txt": "https://raw.githubusercontent.com/mingw-w64/mingw-w64/v10.0.0/mingw-w64-libraries/winpthreads/COPYING",
}


def download(url, target, expected):
    with urllib.request.urlopen(url, timeout=90) as response, target.open("wb") as stream:
        shutil.copyfileobj(response, stream)
    if digest(target) != expected:
        raise ValueError(f"Incorrect SHA-256: {target.name}")


def prepare_voice(pack_dir):
    try:
        verify_pack(pack_dir)
        return
    except ValueError:
        pass
    pack_dir.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(prefix=".dalel-voice-", dir=pack_dir.parent) as temp:
        temp = Path(temp)
        stage = temp / "pack"
        for url, checksum, directory in [(MODEL_ZIP, MODEL_SHA, MODEL_NAME), (WHEEL, WHEEL_SHA, "vosk")]:
            archive = temp / url.rsplit("/", 1)[-1]
            print(f"Downloading {archive.name}", flush=True)
            download(url, archive, checksum)
            with zipfile.ZipFile(archive) as z:
                for name in PACK_FILES:
                    if name.startswith(directory + "/"):
                        dest = stage / name
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        with z.open(name) as source, dest.open("wb") as output:
                            shutil.copyfileobj(source, output)
        (stage / "licenses").mkdir()
        for name, url in LICENSE_URLS.items():
            download(url, stage / name, PACK_FILES[name])
        verify_pack(stage)
        if not pack_dir.exists():
            try:
                stage.rename(pack_dir)
                return
            except FileExistsError:
                pass  # A concurrent preparation completed while we downloaded the pack.
        for name, checksum in PACK_FILES.items():
            target = pack_dir / name
            if target.is_file() and digest(target) == checksum:
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            (stage / name).replace(target)
        verify_pack(pack_dir)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"))
    args = parser.parse_args()
    pack = args.data.resolve() / "voice"
    try:
        prepare_voice(pack)
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        parser.exit(1, f"Cannot prepare the voice pack: {exc}\n")
    print(f"Verified voice pack: {pack}")


if __name__ == "__main__":
    main()
