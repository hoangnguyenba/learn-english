// Loads the recognizer in Node, for the lesson tools and tests.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { createEngine } from "../engine.js";

const file = name => readFileSync(new URL(`../vendor/tinyasr/${name}`, import.meta.url));
export const loadEngine = () => createEngine({
  wasm: file("tinyasr.wasm"),
  model: gunzipSync(file("en-ru-uk.tzf.gz")),
  vad: gunzipSync(file("silero_vad.onnx.gz")),
});
// Needs ffmpeg.
export function readAudio(path) {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], { maxBuffer: 1 << 28 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}
