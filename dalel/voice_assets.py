"""Pinned contents of the portable Windows Kazakh dictation add-on."""

from pathlib import Path

from .prepare import digest

MODEL_NAME = "vosk-model-small-kz-0.42"
PACK_FILES = {
    "licenses/GCC-GPL-3.txt": "8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903",
    "licenses/GCC-runtime-exception.txt": "9d6b43ce4d8de0c878bf16b54d8e7a10d9bd42b75178153e3af6a815bdc90f74",
    "licenses/Vosk-Apache-2.0.txt": "bb618af833c817ab01c1564bd3ec75ba4b4f9cf30910a4a2168e30a674ee8cc6",
    "licenses/winpthreads.txt": "63263614cdd29f2f93cba85e992f041b31f9fc7b4033692f31269489a8a1b177",
    "vosk-model-small-kz-0.42/README": "fbd3d0a02763566bc7fdda6086101ca9c4baaf7f6038f34c52a560f73c66ffa4",
    "vosk-model-small-kz-0.42/am/final.mdl": "e6fb91f33a9b7a958434f36e244a8a546a56bc73293afb4d533ba5de638a0e04",
    "vosk-model-small-kz-0.42/conf/mfcc.conf": "cdb0d516e5b8886092f1d840c628107703a65b571dc3b16b888a9a3978958b96",
    "vosk-model-small-kz-0.42/conf/model.conf": "0dc8a54d695213538447bfb64d89114c651d9d7dd407bde59c6c68ddd22fca7c",
    "vosk-model-small-kz-0.42/graph/Gr.fst": "a75e73747dc1ef68e02a535ea54cee4f44b10528201a6b35e1af9da5eb5f63bd",
    "vosk-model-small-kz-0.42/graph/HCLr.fst": "0ff225370ce0b648e5175b3c9ceaaf87c2a1a53e737ca3210eab8152b8b72123",
    "vosk-model-small-kz-0.42/graph/disambig_tid.int": "32d37c456e7611b95e33c8305f6ae863685608e3a2f0bcf8b6131132863bb722",
    "vosk-model-small-kz-0.42/graph/phones/word_boundary.int": "27ee15c155e843da2c0f0d1af2cd6425e50d84f8ec8edd2a66ed6792dc08f69f",
    "vosk-model-small-kz-0.42/ivector/final.dubm": "7dffe22bd992d7274fba925632bded4756d82dfd9b962d3c703110251fdf35b8",
    "vosk-model-small-kz-0.42/ivector/final.ie": "94f2558d00fe199ac01409281352eb16707ec075baaf9cc0d7b53011583cfa0e",
    "vosk-model-small-kz-0.42/ivector/final.mat": "956577d396b636fe359b4321f10df5ed6a76bdfdec366b4a2b7d3242e524f04f",
    "vosk-model-small-kz-0.42/ivector/global_cmvn.stats": "c600cbf4acfbfac99d587040d48dc31129cd635b112ff15bfa2e9d3b0cece1f8",
    "vosk-model-small-kz-0.42/ivector/online_cmvn.conf": "a2f3571754b64297cb7efb2e7ca3df61995c5a45fcbb97188f90613552bb2dfe",
    "vosk-model-small-kz-0.42/ivector/splice.conf": "9f0c5f7c82d18eaf25d8bce470efa9f7741f88411fe428774bc0a9bb69a24756",
    "vosk/libgcc_s_seh-1.dll": "201bf8a54ebb490f93ea4beb20740a483bf67036b90b5720f32d0c746a72d1e9",
    "vosk/libstdc++-6.dll": "a1d96a848a567d7657e152cfe92e2fd62da412968cc11ec8bdb04bf20ebc5747",
    "vosk/libvosk.dll": "9331c2f6a32cf77141af27c9750e79532718f51bbc2e3cea3c60f14ca4251e4e",
    "vosk/libwinpthread-1.dll": "92caeb8a4ea281c674003462a233f3b445b685b0a6f93eb11254feda2dda9cde"
}


def verify_pack(pack_dir: Path) -> None:
    """Validate every file before loading native code or redistributing the pack."""
    for name, expected in PACK_FILES.items():
        path = pack_dir / name
        if not path.is_file() or digest(path) != expected:
            raise ValueError(f"Missing or damaged voice asset: {name}")
