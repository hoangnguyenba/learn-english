// Small wrapper around the tinyasr WebAssembly build. Works in a browser worker and in Node.
// Audio in: mono Float32Array at 16 kHz. Out: [{ text, start, end }], times in seconds.
export async function createEngine({ wasm, model, vad }) {
  const env = { now: () => performance.now() / 1000 };
  const { instance } = await WebAssembly.instantiate(wasm, { env });
  const x = instance.exports;
  const mem = () => new Uint8Array(x.memory.buffer); // memory can grow, so never keep a view
  const put = bytes => { const p = x.tinyasr_alloc(bytes.length); mem().set(bytes, p); return p; };
  const str = p => { const m = mem(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.slice(p, e)); };
  const ERR = 512;
  const withError = make => {
    const err = x.tinyasr_alloc(ERR);
    mem()[err] = 0;
    const result = make(err), text = str(err);
    x.tinyasr_dealloc(err, ERR);
    if (!result) throw new Error(text || "tinyasr failed");
    return result;
  };

  const mp = put(model), vp = put(vad);
  const models = withError(err => x.tinyasr_load(mp, model.length, vp, vad.length, err, ERR));
  x.tinyasr_dealloc(mp, model.length);
  x.tinyasr_dealloc(vp, vad.length);

  const BEAM = 1; // greedy: less "auto-correct" than a wide beam, and faster on phones
  const PAD = 8000; // half a second of silence on both sides: words at the very edge are lost without it
  return function transcribe(audio) {
    const pcm = new Float32Array(audio.length + 2 * PAD);
    pcm.set(audio, PAD);
    const lang = new TextEncoder().encode("en\0"), lp = put(lang), words = [];
    const file = withError(err => x.tinyasr_file_new(models, lp, BEAM, err, ERR));
    x.tinyasr_dealloc(lp, lang.length);
    const drain = () => { for (let r; (r = x.tinyasr_file_next(file));) words.push(...JSON.parse(str(r))); };
    try {
      for (let i = 0; i < pcm.length; i += 80000) {
        const part = pcm.subarray(i, i + 80000), p = x.tinyasr_alloc(part.length * 4);
        new Float32Array(x.memory.buffer, p, part.length).set(part);
        x.tinyasr_file_push(file, p, part.length);
        x.tinyasr_dealloc(p, part.length * 4);
        drain();
      }
      x.tinyasr_file_finish(file);
      drain();
    } finally { x.tinyasr_file_free(file); }
    return words.filter(w => w.text.trim())
      .map(w => ({ text: w.text, start: Math.max(0, w.start - PAD / 16000), end: Math.max(0, w.end - PAD / 16000) }));
  };
}
