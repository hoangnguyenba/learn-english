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

export const SILENT = 0.002; // below this peak the microphone gives nothing
const player = new Audio();
let finish = null, blobUrl = null, turn = 0;
export function stopPlaying() { turn++; player.pause(); finish?.(); finish = null; }
// Resolves when the sound ends (true) or something else stops it (false). onTime gets the position in the original file.
export async function play(url, [from, to] = [0, Infinity], onTime) {
  stopPlaying();
  const mine = turn;
  const all = await loadAudio(url);
  if (mine !== turn) return false;
  return playBlob(wav(all.subarray(from * RATE, Math.min(to * RATE, all.length)), RATE), t => onTime?.(from + t));
}
export async function playBlob(blob, onTime) {
  stopPlaying();
  if (!recording) session("playback");
  if (blobUrl) URL.revokeObjectURL(blobUrl);
  player.src = blobUrl = URL.createObjectURL(blob);
  const done = new Promise(r => { finish = () => r(false); player.onended = () => { finish = null; r(true); }; });
  let on = true;
  const tick = () => { if (on) { onTime?.(player.currentTime); requestAnimationFrame(tick); } };
  if (onTime) tick();
  try { await player.play(); return await done; } catch (e) { if (e.name !== "AbortError") throw e; return false; } finally { on = false; }
}

let recording = false;
const MIC = "shadowing-mic";
const chosenMic = () => { try { return localStorage.getItem(MIC) || undefined; } catch { return undefined; } };
export const chooseMic = id => { try { localStorage.setItem(MIC, id); } catch { /* private mode */ } };
// Names are only known after the microphone has been allowed once.
export const listMics = async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audioinput" && d.deviceId && d.label);
const peakOf = pcm => { let m = 0; for (const x of pcm) m = Math.max(m, Math.abs(x)); return m; };
// Returns { mic: { id, name }, stop() -> { pcm (16 kHz), blob, seconds, peak }, cancel() }. autoStop: called once you have spoken and gone quiet.
export async function record({ onLevel, autoStop, maxSeconds = 60, onLimit } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot record here. Open the app over https.");
  recording = true;
  session("play-and-record");
  const ctx = new AudioContext(); // before the first await, so that phones accept it as part of the tap
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, deviceId: chosenMic() } });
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
  let size = 0, loud = 0, quietSince = 0, fired = false, smooth = 0, floor = 1, peak = 0;
  node.port.onmessage = ({ data }) => {
    chunks.push(data); size += data.length;
    const level = Math.sqrt(data.reduce((s, x) => s + x * x, 0) / data.length), now = size / ctx.sampleRate;
    for (const x of data) peak = Math.max(peak, Math.abs(x));
    onLevel?.(level, now, peak);
    // "speaking" is well above the room noise, so that quiet microphones work too
    smooth += (level - smooth) * 0.05;
    if (now > 0.3) floor = Math.min(floor, smooth);
    if (level > Math.min(0.02, Math.max(0.003, floor * 4))) { loud += data.length / ctx.sampleRate; quietSince = now; }
    if (fired) return;
    if (now > maxSeconds) { fired = true; (onLimit ?? autoStop)?.(); }
    else if (autoStop && loud > 0.25 && now - quietSince > 1.6) { fired = true; autoStop(); }
  };
  const source = ctx.createMediaStreamSource(stream), track = stream.getAudioTracks()[0];
  source.connect(node).connect(ctx.destination); // the node outputs silence
  const close = () => { recording = false; source.disconnect(); // (also keeps the source alive until now: some browsers drop unused ones)
    node.port.onmessage = null; stream.getTracks().forEach(t => t.stop()); return ctx.close(); };
  return {
    mic: { id: track.getSettings().deviceId, name: track.label || "default microphone" },
    cancel: close,
    async stop() {
      const rate = ctx.sampleRate;
      close();
      const all = new Float32Array(size);
      let at = 0;
      for (const c of chunks) { all.set(c, at); at += c.length; }
      if (!size) return { pcm: all, blob: null, seconds: 0, peak: 0 };
      const off = new OfflineAudioContext(1, Math.ceil(size * 16000 / rate), 16000), src = off.createBufferSource();
      src.buffer = off.createBuffer(1, size, rate);
      src.buffer.copyToChannel(all, 0);
      src.connect(off.destination); src.start();
      const pcm = (await off.startRendering()).getChannelData(0);
      const top = peakOf(pcm);
      if (top > SILENT && top < 0.25) for (let i = 0; i < pcm.length; i++) pcm[i] *= 0.5 / top; // a quiet microphone
      return { pcm, blob: wav(pcm, 16000), seconds: size / rate, peak: top };
    },
  };
}
