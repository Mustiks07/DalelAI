export const VOICE_RATE = 16_000;

// decodeAudioData resamples the complete browser recording to the context's rate.
// Some devices still deliver stereo even when the microphone requested one channel.
export async function recordingToWav(recording: Blob, maxSeconds: number): Promise<Blob> {
  const decoder = new OfflineAudioContext(1, 1, VOICE_RATE);
  const buffer = await decoder.decodeAudioData(await recording.arrayBuffer());
  const frames = Math.min(buffer.length, maxSeconds * VOICE_RATE);
  if (!frames || !buffer.numberOfChannels) throw new Error("empty_audio");

  const wav = new ArrayBuffer(44 + frames * 2);
  const view = new DataView(wav);
  function label(offset: number, text: string) {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  }
  label(0, "RIFF");
  view.setUint32(4, wav.byteLength - 8, true);
  label(8, "WAVE");
  label(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, VOICE_RATE, true);
  view.setUint32(28, VOICE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  label(36, "data");
  view.setUint32(40, frames * 2, true);
  const channels = Array.from({length: buffer.numberOfChannels}, (_, n) => buffer.getChannelData(n));
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (const channel of channels) sum += channel[i]!;
    const sample = Math.max(-1, Math.min(1, sum / channels.length));
    view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return new Blob([wav], {type: "audio/wav"});
}
