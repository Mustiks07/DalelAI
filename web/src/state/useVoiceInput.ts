import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api/client";
import { recordingToWav, VOICE_RATE } from "../lib/voiceAudio";

type Phase = "idle" | "preparing" | "recording" | "transcribing";
interface Capture {
  controller: AbortController;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  ticker?: number;
  deadline?: number;
}

function release(capture: Capture) {
  window.clearInterval(capture.ticker);
  window.clearTimeout(capture.deadline);
  const recorder = capture.recorder;
  if (recorder) {
    recorder.ondataavailable = null;
    recorder.onerror = null;
    recorder.onstop = null;
    if (recorder.state !== "inactive") recorder.stop();
  }
  capture.stream?.getTracks().forEach(track => track.stop());
}

const unavailable = "Қазақша дауысты тану модулі дайын емес. Сұрақты теріп жаза аласыз.";
function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    if (error.code === "voice_unavailable" || error.status === 404) return unavailable;
    if (error.code === "voice_no_speech") return "Сөз естілмеді. Микрофонға жақынырақ сөйлеп, қайталап көріңіз.";
    if (error.code === "voice_busy") return "Дауыс модулі қазір бос емес. Сәлден кейін қайталаңыз.";
    if (error.code === "audio_too_large") return "Жазба тым ұзақ. Қысқаша қайта жазыңыз.";
    if (error.kind === "network") return "Жергілікті сервермен байланыс үзілді. Қайта көріңіз.";
  }
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") return "Микрофонға рұқсат берілмеді. Браузердің сайт баптауларынан рұқсат бере аласыз.";
    if (error.name === "NotFoundError") return "Микрофон табылмады. Микрофонды қосып, қайта көріңіз.";
    if (error.name === "NotReadableError") return "Микрофон қолжетімсіз. Оны пайдаланып жатқан қолданбаны жауып көріңіз.";
  }
  return "Жазбаны тану мүмкін болмады. Микрофонды тексеріп, қайта көріңіз.";
}

export function useVoiceInput(onTranscript: (text: string) => void) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [notice, setNotice] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [limit, setLimit] = useState(60);
  const active = useRef<Capture | null>(null);

  function cancel(message = "Жазба тоқтатылды.") {
    const capture = active.current;
    if (!capture) return;
    active.current = null;
    capture.controller.abort();
    release(capture);
    setPhase("idle");
    setNotice(message);
  }
  useEffect(() => {
    const onHide = () => { if (document.hidden) cancel(); };
    const onPageHide = () => cancel();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      const capture = active.current;
      active.current = null;
      if (capture) { capture.controller.abort(); release(capture); }
    };
  }, []);

  function stop() {
    const recorder = active.current?.recorder;
    if (recorder?.state === "recording") {
      recorder.stop();
      setPhase("transcribing");
    }
  }
  async function start() {
    if (active.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined" || typeof OfflineAudioContext === "undefined") {
      setNotice("Бұл браузерде микрофон қолжетімсіз. Қолданбаны осы құрылғыда localhost арқылы немесе HTTPS арқылы ашыңыз.");
      return;
    }
    const capture: Capture = {controller: new AbortController()};
    active.current = capture;
    const signal = capture.controller.signal;
    setNotice("");
    setElapsed(0);
    setPhase("preparing");
    const fail = (error: unknown) => { if (!signal.aborted) cancel(errorMessage(error)); };
    try {
      const status = await api.voiceStatus(signal);
      if (signal.aborted) return;
      if (!status.ready || status.language !== "kk" || status.sample_rate_hz !== VOICE_RATE ||
          !Number.isInteger(status.max_seconds) || status.max_seconds < 1) { cancel(unavailable); return; }
      const maxSeconds = Math.min(status.max_seconds, 60);
      setLimit(maxSeconds);
      const stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: true}, video: false});
      capture.stream = stream;
      // Browsers can grant a pending permission prompt after the user leaves the page.
      if (signal.aborted) { release(capture); return; }
      const recorder = new MediaRecorder(stream, {audioBitsPerSecond: 64_000});
      capture.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = fail;
      recorder.onstop = async () => {
        release(capture);
        if (signal.aborted) return;
        setPhase("transcribing");
        try {
          const wav = await recordingToWav(new Blob(chunks, {type: recorder.mimeType}), maxSeconds);
          if (signal.aborted) return;
          const result = await api.transcribe(wav, signal);
          if (signal.aborted) return;
          if (result.language !== "kk" || typeof result.text !== "string" || !result.text.trim()) {
            cancel("Сөз танылмады. Қайта жазып көріңіз.");
            return;
          }
          active.current = null;
          setPhase("idle");
          setNotice("Мәтін қосылды. Оны тексеріп, қажет болса түзетіңіз.");
          onTranscript(result.text.trim());
        } catch (error) { fail(error); }
      };
      recorder.start();
      const started = performance.now();
      capture.ticker = window.setInterval(() => setElapsed(Math.min(maxSeconds, Math.floor((performance.now() - started) / 1000))), 250);
      capture.deadline = window.setTimeout(stop, maxSeconds * 1000);
      setPhase("recording");
    } catch (error) { fail(error); }
  }
  return {phase, elapsed, limit, notice, start, stop, cancel};
}
