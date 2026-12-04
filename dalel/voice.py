"""Local Kazakh dictation using Vosk's CPU C API. Audio stays in memory."""

import ctypes
import io
import json
import os
import struct
import threading
import wave
import weakref
from pathlib import Path

from .ollama import ServiceError
from .voice_assets import MODEL_NAME, verify_pack

SAMPLE_RATE = 16_000
MAX_SECONDS = 60
MAX_AUDIO_BYTES = 2 * SAMPLE_RATE * MAX_SECONDS + 65_536


def too_large():
    return ServiceError("audio_too_large", "Дыбыс жазбасы 60 секундтан аспауы керек.", 413)


def pcm_frames(audio):
    invalid = "16 кГц, моно, 16 биттік PCM WAV жазбасы қажет."
    if not isinstance(audio, bytes) or len(audio) < 12:
        raise ServiceError("invalid_audio", invalid, 400)
    if len(audio) > MAX_AUDIO_BYTES:
        raise too_large()
    if audio[:4] != b"RIFF" or int.from_bytes(audio[4:8], "little") != len(audio) - 8:
        raise ServiceError("invalid_audio", invalid, 400)
    try:
        with wave.open(io.BytesIO(audio)) as reader:
            if (reader.getnchannels(), reader.getsampwidth(), reader.getframerate(), reader.getcomptype()) != (1, 2, SAMPLE_RATE, "NONE"):
                raise ServiceError("invalid_audio", invalid, 400)
            count = reader.getnframes()
            if count > SAMPLE_RATE * MAX_SECONDS:
                raise too_large()
            raw = reader.readframes(count + 1)
            if not count or len(raw) != count * 2:
                raise ServiceError("invalid_audio", invalid, 400)
            return raw
    except (wave.Error, EOFError, struct.error, RuntimeError) as exc:
        raise ServiceError("invalid_audio", invalid, 400) from exc


def _native_model_path(path):
    # The Windows Vosk wheel uses narrow CRT filenames. A relative ASCII
    # path also works when Windows' own working directory contains Kazakh.
    try:
        relative = os.path.relpath(path)
        if relative.isascii():
            return relative.encode("ascii")
    except ValueError:  # Different drive from the working directory.
        pass
    name = str(path)
    if not name.isascii():
        short_path = ctypes.WinDLL("kernel32", use_last_error=True).GetShortPathNameW
        short_path.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint32]
        short_path.restype = ctypes.c_uint32
        needed = short_path(name, None, 0)
        if needed:
            buf = ctypes.create_unicode_buffer(needed)
            if 0 < short_path(name, buf, needed) < needed:
                name = buf.value
    return name.encode("mbcs", errors="strict")


class VoskModel:
    def __init__(self, pack):
        if os.name != "nt" or struct.calcsize("P") != 8:
            raise OSError("The portable voice runtime requires 64-bit Windows.")
        verify_pack(pack)
        native = (pack / "vosk").resolve()
        # Resolve the wheel's adjacent runtime libraries without changing PATH.
        with os.add_dll_directory(str(native)):
            lib = ctypes.CDLL(str(native / "libvosk.dll"))
        self.lib = lib
        ptr, char, integer = ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int
        for name, result, args in [
            ("vosk_model_new", ptr, [char]),
            ("vosk_model_free", None, [ptr]),
            ("vosk_recognizer_new", ptr, [ptr, ctypes.c_float]),
            ("vosk_recognizer_accept_waveform", integer, [ptr, char, integer]),
            ("vosk_recognizer_result", char, [ptr]),
            ("vosk_recognizer_final_result", char, [ptr]),
            ("vosk_recognizer_free", None, [ptr]),
            ("vosk_set_log_level", None, [integer]),
        ]:
            func = getattr(lib, name)
            func.restype, func.argtypes = result, args
        lib.vosk_set_log_level(-1)
        self.handle = lib.vosk_model_new(_native_model_path((pack / MODEL_NAME).resolve()))
        if not self.handle:
            raise OSError("Vosk could not open the acoustic model.")
        weakref.finalize(self, lib.vosk_model_free, self.handle)

    def recognize(self, frames, disconnected):
        rec = self.lib.vosk_recognizer_new(self.handle, SAMPLE_RATE)
        if not rec:
            raise OSError("Vosk could not create a recognizer.")
        parts = []
        try:
            for offset in range(0, len(frames), 8_000):
                if disconnected():
                    raise ServiceError("client_disconnected", "", 499)
                chunk = frames[offset:offset + 8_000]
                state = self.lib.vosk_recognizer_accept_waveform(rec, chunk, len(chunk))
                if state < 0:
                    raise OSError("Vosk decoding failed.")
                if state == 1:
                    parts.append(json.loads(self.lib.vosk_recognizer_result(rec))["text"])
            parts.append(json.loads(self.lib.vosk_recognizer_final_result(rec))["text"])
        finally:
            self.lib.vosk_recognizer_free(rec)
        return " ".join(part.strip() for part in parts if part.strip())


class LocalVoice:
    def __init__(self, pack: Path):
        self.pack = pack
        self._model = None
        self._load_lock = threading.Lock()
        self._recording_lock = threading.Lock()

    def _load(self):
        with self._load_lock:
            if self._model is None:
                try:
                    self._model = VoskModel(self.pack)
                except (OSError, ValueError, AttributeError) as exc:
                    raise ServiceError("voice_unavailable", "Қазақша дауыстық енгізу пакеті қолжетімсіз.", 503) from exc
            return self._model

    def status(self):
        try:
            self._load()
            ready = True
        except ServiceError:
            ready = False
        return {"ready": ready, "language": "kk", "model": MODEL_NAME, "max_seconds": MAX_SECONDS, "sample_rate_hz": SAMPLE_RATE}

    def transcribe(self, audio, disconnected=lambda: False):
        if not self._recording_lock.acquire(blocking=False):
            raise ServiceError("voice_busy", "Алдыңғы дыбыс жазбасы өңделуде. Сәлден соң қайталаңыз.", 429)
        try:
            frames = pcm_frames(audio)
            model = self._load()
            try:
                text = model.recognize(frames, disconnected)
            except (OSError, ValueError, KeyError) as exc:
                raise ServiceError("voice_unavailable", "Дыбысты өңдеу мүмкін болмады. Қайталап көріңіз.", 503) from exc
            if not text:
                raise ServiceError("voice_no_speech", "Сөз танылмады. Микрофонға жақынырақ сөйлеп, қайталаңыз.", 422)
            return {"text": text, "language": "kk", "model": MODEL_NAME}
        finally:
            self._recording_lock.release()
