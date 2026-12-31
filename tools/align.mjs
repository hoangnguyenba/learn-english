// Prepares lessons: finds where each sentence and word is in the MP3, and which words the recognizer cannot judge.
//   npm run align                        all lessons
//   npm run align lessons/day-21.json    one lesson
// Each MP3 holds the script at normal speed, then slowly (add "takes" to a lesson if its MP3 is different).
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { loadEngine, readAudio } from "./node-engine.mjs";
import { align, compare, tokens } from "../score.js";

const RATE = 16000, dir = new URL("../lessons/", import.meta.url);
const files = process.argv.slice(2).length ? process.argv.slice(2).map(f => new URL(f.split("/").pop(), dir))
  : readdirSync(dir).filter(f => /^day-\d+\.json$/.test(f)).map(f => new URL(f, dir));
const transcribe = await loadEngine();
const round = x => Math.round(x * 100) / 100;

// Sentences, with very short ones joined to a neighbour: the recognizer needs a few words to work with.
function split(text) {
  const out = [];
  for (const s of text.match(/[^.!?]+[.!?]+/g).map(s => s.trim())) {
    const prev = out.at(-1), short = t => t.split(/\s+/).length < 4;
    if (prev && (short(s) || short(prev))) out[out.length - 1] = prev + " " + s;
    else out.push(s);
  }
  return out;
}
// The middle of the longest quiet stretch between two times.
function quiet(pcm, from, to) {
  const step = 160, level = [];
  for (let i = Math.floor(from * RATE); i + step < to * RATE; i += step) {
    let e = 0;
    for (let k = 0; k < step; k++) e += pcm[i + k] ** 2;
    level.push(Math.sqrt(e / step));
  }
  let best = [0, 0];
  for (let i = 0, run = 0; i < level.length; i++) { run = level[i] < 0.004 ? run + 1 : 0; if (run > best[1]) best = [i - run + 1, run]; }
  return best[1] ? from + (best[0] + best[1] / 2) * 0.01 : (from + to) / 2;
}

for (const url of files) {
  const lesson = JSON.parse(readFileSync(url));
  if (!lesson.audio) continue;
  const takes = lesson.takes ?? ["normal", "slow", "normal"];
  const pcm = readAudio(new URL("../" + lesson.audio, import.meta.url).pathname), seconds = pcm.length / RATE;
  const sentences = split(lesson.text).map(text => ({ text }));
  const words = takes.flatMap((take, k) => sentences.flatMap((s, i) => s.text.split(/\s+/).map((w, j) => ({ k, i, j, w }))));
  const a = words.flatMap((w, n) => tokens(w.w).map(t => ({ t, n })));
  const b = transcribe(pcm).flatMap(w => tokens(w.text).map(t => ({ t, at: w.start })));
  for (const s of align(a.map(x => x.t), b.map(x => x.t))) if (s.a.length && s.b.length) words[a[s.a[0]].n].at ??= b[s.b[0]].at;
  words.forEach((w, n) => { if (w.at === undefined) { // not heard: halfway between its neighbours
    const next = words.slice(n).find(x => x.at !== undefined)?.at ?? seconds; w.at = ((words[n - 1]?.at ?? 0) + next) / 2; } });

  const names = new Set((lesson.names ?? []).map(n => n.toLowerCase())), notes = [];
  for (const take of ["normal", "slow"]) {
    const k = takes.indexOf(take);
    if (k < 0) continue;
    sentences.forEach((s, i) => {
      const first = words.findIndex(w => w.k === k && w.i === i), count = s.text.split(/\s+/).length;
      const start = first ? quiet(pcm, words[first - 1].at, words[first].at + 0.05) : 0;
      const after = words[first + count], end = after ? quiet(pcm, words[first + count - 1].at, after.at + 0.05) : seconds;
      s[take] = [round(start), round(end)];
      if (take === (takes.includes("slow") ? "slow" : "normal")) s.words = words.slice(first, first + count).map(w => round(w.at));
      const got = compare(s.text, transcribe(pcm.slice(start * RATE, end * RATE)));
      got.words.forEach((w, j) => {
        const name = names.has(tokens(w.text)[0]);
        if (!name && w.status === "ok") return;
        if (!name) notes.push(`${take}: "${w.text}" heard as "${w.heard.join(" ")}"`);
        s.skip = [...new Set([...(s.skip ?? []), j])].sort((x, y) => x - y);
      });
    });
  }
  lesson.sentences = sentences;
  writeFileSync(url, JSON.stringify(lesson, null, 1).replace(/\[\s+([-\d.,\s]+?)\s+\]/g, (_, x) => `[${x.replace(/\s+/g, " ")}]`) + "\n");
  console.log(`day ${lesson.day}: ${sentences.length} sentences. ${notes.join("; ")}`);
}
const index = readdirSync(dir).filter(f => /^day-\d+\.json$/.test(f)).sort()
  .map(f => { const { day, title, topic, review } = JSON.parse(readFileSync(new URL(f, dir))); return { day, title, topic, file: "lessons/" + f, ...(review && { review }) }; });
writeFileSync(new URL("index.json", dir), JSON.stringify(index, null, 1) + "\n");
