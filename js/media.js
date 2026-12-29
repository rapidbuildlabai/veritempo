// Estrae l'audio nel browser e lo converte in WAV mono a 16 kHz.
export const MAX_SECONDS = 720, MAX_BYTES = 150 * 1024 * 1024;
export async function toWav(file) {
  if (file.size > MAX_BYTES) throw new Error("big");
  const rate = 16000;
  let audio;
  try { audio = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await file.arrayBuffer()); } catch { throw new Error("decode"); }
  if (audio.duration > MAX_SECONDS) throw new Error("long");
  const n = audio.length, out = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); out.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); str(36, "data"); out.setUint32(40, n * 2, true);
  const ch = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  for (let i = 0; i < n; i++) { let v = 0; for (const c of ch) v += c[i]; v = Math.max(-1, Math.min(1, v / ch.length)); out.setInt16(44 + i * 2, v * 32767, true); }
  return { blob: new Blob([out.buffer], { type: "audio/wav" }), duration: audio.duration };
}
