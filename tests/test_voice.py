import io
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from dalel.ollama import ServiceError
from dalel.server import LocalServer, WebApp, handler_for
from dalel.voice import LocalVoice, MAX_AUDIO_BYTES, SAMPLE_RATE, pcm_frames
from dalel.voice_assets import PACK_FILES, verify_pack
from dalel.voice_setup import prepare_voice


def wav(frames=b"\x00\x00" * 16_000, *, rate=SAMPLE_RATE, channels=1, width=2):
    output = io.BytesIO()
    with wave.open(output, "wb") as file:
        file.setparams((channels, width, rate, 0, "NONE", ""))
        file.writeframes(frames)
    return output.getvalue()


class VoiceTests(unittest.TestCase):
    def test_pcm_validates_format_and_duration_before_model_is_loaded(self):
        raw = b"\x01\x00\xfc\xff"
        self.assertEqual(pcm_frames(wav(raw)), raw)
        # Normal duration, with a forged number of samples in the data chunk.
        truncated = bytearray(wav(raw))
        struct.pack_into("<I", truncated, 40, 8000)
        for bad in [wav(b"abc"), bytes(truncated), wav(raw)[:-2], wav(rate=48000), wav(channels=2), wav(width=1), b"invalid", wav(b"")]:
            with self.subTest(size=len(bad)), self.assertRaises(ServiceError) as err:
                pcm_frames(bad)
            self.assertEqual(err.exception.code, "invalid_audio")
        self.assertEqual(len(pcm_frames(wav(b"\0\0" * SAMPLE_RATE * 60))), SAMPLE_RATE * 120)
        for too_long in [wav(b"\0\0" * (SAMPLE_RATE * 60 + 1)), bytes(MAX_AUDIO_BYTES+1)]:
            with self.assertRaises(ServiceError) as err:
                pcm_frames(too_long)
            self.assertEqual(err.exception.http_status, 413)

    def test_missing_pack_can_be_added_without_restarting(self):
        with tempfile.TemporaryDirectory() as folder:
            voice = LocalVoice(Path(folder))
            self.assertFalse(voice.status()["ready"])
            with self.assertRaises(ServiceError) as err:
                voice.transcribe(wav())
            self.assertEqual(err.exception.code, "voice_unavailable")
            with patch("dalel.voice.VoskModel") as load:
                model = load.return_value
                model.recognize.return_value = ""
                self.assertTrue(voice.status()["ready"])
                with self.assertRaises(ServiceError) as err:
                    voice.transcribe(wav())
                self.assertEqual(err.exception.code, "voice_no_speech")
                model.recognize.return_value = "еңбек ақысы"
                self.assertEqual(voice.transcribe(wav())["text"], "еңбек ақысы")
                load.assert_called_once()

    def test_simultaneous_recordings_and_cancellation(self):
        started = threading.Event()
        release = threading.Event()
        def recognize(frames, cancelled):
            started.set()
            release.wait(4)
            if cancelled():
                raise ServiceError("client_disconnected", "", 499)
            return "сұрақ"
        voice = LocalVoice(Path("unused"))
        voice._model = SimpleNamespace(recognize=recognize)
        with self.assertRaises(ServiceError) as outer:
            result = []
            def run():
                try:
                    voice.transcribe(wav(), disconnected=lambda: True)
                except ServiceError as exc:
                    result.append(exc.code)
            worker = threading.Thread(target=run)
            worker.start()
            try:
                self.assertTrue(started.wait(2))
                voice.transcribe(wav())
            finally:
                release.set()
                worker.join(3)
        self.assertEqual(outer.exception.code, "voice_busy")
        self.assertEqual(result, ["client_disconnected"])
        self.assertEqual(voice.transcribe(wav())["text"], "сұрақ")

    def test_raw_http_has_its_own_size_and_media_limits(self):
        with tempfile.TemporaryDirectory() as folder:
            voice = LocalVoice(Path(folder))
            app = WebApp(SimpleNamespace(model=object()), voice=voice)
            payload = wav()
            with LocalServer(("127.0.0.1", 0), handler_for(app)) as server:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                root = f"http://127.0.0.1:{server.server_port}/api/v1/voice/"
                try:
                    with urlopen(root + "status", timeout=3) as r:
                        self.assertFalse(json.load(r)["ready"])
                    for audio, mime, status in [(payload, "application/json", 415), (b"bad", "audio/wav", 400),
                                                (payload, "audio/wav", 503)]:
                        req = Request(root + "transcribe", data=audio, headers={"Content-Type": mime})
                        with self.assertRaises(HTTPError) as err:
                            urlopen(req, timeout=3)
                        self.assertEqual(err.exception.code, status)
                        err.exception.close()
                    with patch("dalel.voice.VoskModel") as load:
                        load.return_value.recognize.return_value = "сынақ"
                        req = Request(root + "transcribe", data=payload, headers={"Content-Type": "audio/wav"})
                        with urlopen(req, timeout=3) as r:
                            self.assertEqual(json.load(r)["text"], "сынақ")
                finally:
                    server.shutdown()
                    thread.join()

    @unittest.skipUnless(os.environ.get("DALEL_TEST_VOICE_PACK"), "requires prepared native voice pack")
    def test_windows_pack_in_path_with_kazakh_letters_and_silence(self):
        pack = Path(os.environ["DALEL_TEST_VOICE_PACK"])
        verify_pack(pack)
        with patch("dalel.voice_setup.download", side_effect=AssertionError("prepared packs work offline")):
            prepare_voice(pack)
        with tempfile.TemporaryDirectory(dir=pack.parent) as folder:
            copy = Path(folder) / "Дәлел дауысы" / "voice"
            for name in PACK_FILES:
                target = copy / name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(pack / name, target)
            # This Vosk wheel reads its model using narrow Windows filenames.
            # Windows holds loaded DLLs until the host process exits.
            code = (
                "import sys; from pathlib import Path; from dalel.voice import LocalVoice; "
                "from dalel.ollama import ServiceError; v=LocalVoice(Path(sys.argv[1])); "
                "assert v.status()['ready'];\ntry: v.transcribe(sys.stdin.buffer.read())\n"
                "except ServiceError as e: assert e.code == 'voice_no_speech'\n"
                "else: raise AssertionError('Silence must not yield a transcript')"
            )
            subprocess.run([sys.executable, "-c", code, str(copy)], input=wav(), check=True, timeout=60)
