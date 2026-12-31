// Playing parts of a lesson, and recording the microphone.
const session = type => { try { navigator.audioSession.type = type; } catch { /* only Safari has it */ } };

const RATE = 24000, decoded = new Map();
export function loadAudio(url) {
  if (!decoded.has(url)) {
    if (decoded.size > 3) decoded.delete(decoded.keys().next().value);
    const p = fetch(url).then(r => { if (!r.ok) throw new Error("Could not load the audio."); return r.arrayBuffer(); })
      .then(b => new OfflineAudioContext(1, 1, RATE).decodeAudioData(b)).then(b => b.getChannelData(0));
    p.catch(() => decoded.delete(url));
    decoded.set(url, p);
  }
  return decoded.get(url);
}
export function wav(samples, rate) {
  const v = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, "data"); v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
  return new Blob([v], { type: "audio/wav" });
}

const player = new Audio();
let finish = null, blobUrl = null, turn = 0;
export function stopPlaying() { turn++; player.pause(); finish?.(); finish = null; }
// Resolves when the sound ends or something else starts. onTime gets the position in the original file.
export async function play(url, [from, to] = [0, Infinity], onTime) {
  stopPlaying();
  const mine = turn;
  const all = await loadAudio(url);
  if (mine !== turn) return;
  await playBlob(wav(all.subarray(from * RATE, Math.min(to * RATE, all.length)), RATE), t => onTime?.(from + t));
}
export async function playBlob(blob, onTime) {
  stopPlaying();
  if (!recording) session("playback");
  if (blobUrl) URL.revokeObjectURL(blobUrl);
  player.src = blobUrl = URL.createObjectURL(blob);
  const done = new Promise(r => { finish = r; player.onended = () => { finish = null; r(); }; });
  let on = true;
  const tick = () => { if (on) { onTime?.(player.currentTime); requestAnimationFrame(tick); } };
  if (onTime) tick();
  try { await player.play(); await done; } catch (e) { if (e.name !== "AbortError") throw e; } finally { on = false; }
}

let recording = false;
// Returns { stop() -> { pcm (16 kHz), blob, seconds }, cancel() }. autoStop: called once you have spoken and gone quiet.
export async function record({ onLevel, autoStop, maxSeconds = 60, onLimit } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot record here. Open the app over https.");
  recording = true;
  session("play-and-record");
  const ctx = new AudioContext(); // before the first await, so that phones accept it as part of the tap
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    await ctx.resume();
    await ctx.audioWorklet.addModule("recorder-worklet.js");
  } catch (e) {
    recording = false;
    stream?.getTracks().forEach(t => t.stop());
    ctx.close();
    throw new Error(e.name === "NotAllowedError" ? "The microphone is blocked. Allow it for this site in your browser settings, then try again."
      : e.name === "NotFoundError" ? "No microphone was found." : e.message);
  }
  const chunks = [], node = new AudioWorkletNode(ctx, "recorder", { numberOfOutputs: 1 });
  let size = 0, loud = 0, quietSince = 0, fired = false;
  node.port.onmessage = ({ data }) => {
    chunks.push(data); size += data.length;
    const level = Math.sqrt(data.reduce((s, x) => s + x * x, 0) / data.length), now = size / ctx.sampleRate;
    onLevel?.(level, now);
    if (level > 0.02) { loud += data.length / ctx.sampleRate; quietSince = now; }
    if (fired) return;
    if (now > maxSeconds) { fired = true; (onLimit ?? autoStop)?.(); }
    else if (autoStop && loud > 0.25 && now - quietSince > 1.6) { fired = true; autoStop(); }
  };
  ctx.createMediaStreamSource(stream).connect(node).connect(ctx.destination); // the node outputs silence
  const close = () => { recording = false; node.port.onmessage = null; stream.getTracks().forEach(t => t.stop()); return ctx.close(); };
  return {
    cancel: close,
    async stop() {
      const rate = ctx.sampleRate;
      close();
      const all = new Float32Array(size);
      let at = 0;
      for (const c of chunks) { all.set(c, at); at += c.length; }
      if (!size) return { pcm: all, blob: null, seconds: 0 };
      const off = new OfflineAudioContext(1, Math.ceil(size * 16000 / rate), 16000), src = off.createBufferSource();
      src.buffer = off.createBuffer(1, size, rate);
      src.buffer.copyToChannel(all, 0);
      src.connect(off.destination); src.start();
      const pcm = (await off.startRendering()).getChannelData(0);
      return { pcm, blob: wav(pcm, 16000), seconds: size / rate };
    },
  };
}
