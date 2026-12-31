// Runs the recognizer off the main thread. Nothing recorded ever leaves the device.
import { createEngine } from "./engine.js";

const BASE = "vendor/tinyasr/";
let ready;

async function download(name, onBytes) {
  const res = await fetch(BASE + name);
  if (!res.ok) throw new Error(`Could not download ${name} (${res.status})`);
  const parts = [], reader = res.body.getReader();
  for (let r; !(r = await reader.read()).done;) { parts.push(r.value); onBytes?.(r.value.length); }
  let blob = new Blob(parts);
  const magic = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  // some servers already unpack .gz files on the way
  if (name.endsWith(".gz") && magic[0] === 0x1f && magic[1] === 0x8b) blob = await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).blob();
  return new Uint8Array(await blob.arrayBuffer());
}
async function pickWasm() {
  const fast = await download("tinyasr-relaxed.wasm").catch(() => null);
  return fast && WebAssembly.validate(fast) ? fast : download("tinyasr.wasm");
}
function load() {
  const TOTAL = 33400935;
  let got = 0, shown = -1;
  const progress = n => { got += n; const p = Math.min(99, Math.floor(100 * got / TOTAL)); if (p !== shown) postMessage({ type: "progress", percent: shown = p }); };
  return Promise.all([pickWasm(), download("en-ru-uk.tzf.gz", progress), download("silero_vad.onnx.gz")])
    .then(([wasm, model, vad]) => createEngine({ wasm, model, vad }));
}
const engine = () => ready ??= load().then(e => { postMessage({ type: "ready" }); return e; }, e => { ready = null; throw e; });

onmessage = async ({ data }) => {
  try {
    const transcribe = await engine();
    if (data.pcm) postMessage({ type: "result", id: data.id, words: transcribe(data.pcm) });
  } catch (e) { postMessage({ type: "error", id: data.id, message: e?.message || String(e) }); }
};
