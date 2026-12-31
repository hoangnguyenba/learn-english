// Compares what the recognizer heard with the script. Pure functions, shared by the app, the tools and the tests.
const HOMOPHONES = ["your you're", "there their they're", "its it's", "to too two", "see sea", "know no", "our hour", "for four",
  "right write", "by buy bye", "here hear", "new knew", "whole hole", "weather whether", "won one", "whose who's", "ok okay",
  "would wood", "wear where", "road rode", "week weak", "through threw", "night knight", "meet meat", "mail male", "ate eight",
  "sun son", "eye i", "aye i", "rows rose", "weather's weathers whether's", "bored board", "passed past", "read red", "tale tail", "cash cache", "sink sync", "rye wry", "sight site", "favourite favorite", "honour honor", "colour color", "kilometres kilometers"];
const CANON = new Map(HOMOPHONES.flatMap(g => { const w = g.split(" "); return w.map(x => [x.replace(/'/g, ""), w[0].replace(/'/g, "")]); }));

const SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "x x twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
export function numberWords(n) {
  if (n < 20) return [SMALL[n]];
  if (n < 100) return [TENS[Math.floor(n / 10)], ...(n % 10 ? [SMALL[n % 10]] : [])];
  if (n < 1000) return [SMALL[Math.floor(n / 100)], "hundred", ...(n % 100 ? ["and", ...numberWords(n % 100)] : [])];
  if (n < 1e6) return [...numberWords(Math.floor(n / 1000)), "thousand", ...(n % 1000 ? numberWords(n % 1000) : [])];
  return [String(n)];
}

// "forty-five" -> ["forty", "five"], "45" -> the same, "You're," -> ["you're"]
export function tokens(word) {
  return word.toLowerCase().replace(/[’‘]/g, "'").replace(/(\d),(?=\d)/g, "$1").split(/[^a-z0-9']+/)
    .map(t => t.replace(/^'+|'+$/g, "")).filter(Boolean)
    .flatMap(t => /^\d+$/.test(t) ? numberWords(Number(t)) : [t]);
}
const key = t => { const k = t.replace(/'/g, ""); return CANON.get(k) ?? k; };
export const soundsSame = (a, b) => key(a) === key(b);

const FULL = { "'re": ["are"], "'ll": ["will"], "'ve": ["have"], "'d": ["would", "had"], "'m": ["am"], "'s": ["is", "has", "us"] };
// Is `short` ("you'll") the contraction of the pair a b ("you will")? Compounds count too ("heads up" / "headsup").
function joins(short, a, b) {
  if (short.replace(/'/g, "") === (a + b).replace(/'/g, "")) return true;
  if (short === "can't") return a === "can" && b === "not";
  if (short === "won't") return a === "will" && b === "not";
  if (short === "gonna") return a === "going" && b === "to";
  if (short.endsWith("n't")) return a === short.slice(0, -3) && b === "not";
  const cut = short.lastIndexOf("'");
  return cut > 0 && a === short.slice(0, cut) && (FULL[short.slice(cut)] ?? []).includes(b);
}

function similarity(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] = Math.min(up + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = up;
    }
  }
  return 1 - row[b.length] / Math.max(a.length, b.length, 1);
}

// Cheapest alignment of two token lists. Returns steps { a: [indexes], b: [indexes], ok }.
export function align(a, b) {
  const n = a.length, m = b.length, W = m + 1, GAP = 0.75;
  const cost = new Float64Array((n + 1) * W).fill(Infinity), from = new Uint8Array((n + 1) * W);
  const same = (x, y) => key(x) === key(y);
  cost[0] = 0;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    const c = cost[i * W + j];
    const go = (di, dj, add, move) => {
      if (i + di > n || j + dj > m) return;
      const at = (i + di) * W + j + dj;
      if (c + add < cost[at] - 1e-9) { cost[at] = c + add; from[at] = move; }
    };
    if (i < n && j < m) {
      const aHundred = a[i + 1] === "hundred" || a[i + 1] === "thousand";
      if (same(a[i], b[j]) || (aHundred && a[i] === "a" && b[j] === "one")) go(1, 1, 0, 1);
      else go(1, 1, 0.5 + 0.7 * (1 - similarity(a[i], b[j])), 2);
      if (j + 1 < m && joins(a[i], b[j], b[j + 1])) go(1, 2, 0, 5);
      if (i + 1 < n && joins(b[j], a[i], a[i + 1])) go(2, 1, 0, 6);
    }
    go(1, 0, GAP, 3);
    go(0, 1, GAP, 4);
  }
  const steps = [];
  for (let i = n, j = m; i || j;) {
    const move = from[i * W + j], di = [0, 1, 1, 1, 0, 1, 2][move], dj = [0, 1, 1, 0, 1, 2, 1][move];
    i -= di; j -= dj;
    steps.push({ a: di === 2 ? [i, i + 1] : di ? [i] : [], b: dj === 2 ? [j, j + 1] : dj ? [j] : [], ok: move === 1 || move > 4 });
  }
  return steps.reverse();
}

// script: "How was your flight?"   heard: [{ text, start, end }]
// skip: indexes of words the recognizer cannot judge (Vietnamese names, or words it mishears in the model voice).
export function compare(script, heard, skip = []) {
  const words = script.split(/\s+/).filter(Boolean).map((text, i) => ({ text, status: skip.includes(i) ? "skip" : "ok", heard: [] }));
  const a = [], b = [];
  words.forEach((w, i) => tokens(w.text).forEach(t => a.push({ t, i })));
  heard.forEach((w, i) => tokens(w.text).forEach(t => b.push({ t, i })));
  const extra = [];
  let last = null;
  for (const s of align(a.map(x => x.t), b.map(x => x.t))) {
    const said = s.b.map(j => b[j].t);
    if (!s.a.length) { if (last?.status !== "skip") extra.push(...said); continue; }
    for (const i of new Set(s.a.map(k => a[k].i))) {
      const w = last = words[i];
      w.heard.push(...said);
      if (s.b.length) w.at ??= heard[b[s.b[0]].i].start;
      if (!s.ok && w.status !== "skip") w.status = s.b.length || w.status === "changed" ? "changed" : "missed";
    }
  }
  for (const w of words) if (w.status === "missed" && w.heard.length) w.status = "changed";
  const judged = words.filter(w => w.status !== "skip"), right = judged.filter(w => w.status === "ok").length;
  return { words, extra, right, total: judged.length, score: judged.length ? Math.round(100 * right / judged.length) : 0 };
}

// Where each sentence is in a recording of the whole script: [from, to] in seconds, or null if none of it was heard.
// sizes: number of words in each sentence. words: from compare().
export function sentenceTimes(sizes, words, seconds) {
  let n = 0;
  const starts = sizes.map(size => {
    const part = words.slice(n, n += size), k = part.findIndex(w => w.at != null);
    return k < 0 ? null : Math.max(0, part[k].at - 0.15 - 0.3 * k); // words missed at the start still took time
  });
  return starts.map((from, i) => from == null ? null : [from, Math.max(from + 0.4, starts.slice(i + 1).find(s => s != null) ?? seconds)]);
}

// The sentences to practice first: the lowest scores, then the longest ones not tried yet, then the rest. In script order.
export function hardest(sentences, best, count = 3) {
  const rank = (s, i) => best[i] == null ? 90 - Math.min(s.words.length, 60) / 100 : best[i];
  return sentences.map((s, i) => [rank(s, i), i]).sort((a, b) => a[0] - b[0]).slice(0, count).map(x => x[1]).sort((a, b) => a - b);
}

// A guess, from spelling, at which sound went wrong. Only says something for patterns it knows.
export function hint(expected, heard) {
  const e = tokens(expected).join("").replace(/'/g, ""), h = heard.join("").replace(/'/g, "");
  if (!e || !h || e === h) return "";
  if (/th/.test(e) && !/th/.test(h)) return "Check the “th”: put the tip of your tongue between your teeth and blow.";
  if (/sh/.test(e) && !/sh/.test(h) && /s/.test(h)) return "Check the “sh”: round your lips and pull your tongue back a little.";
  if (/(s|es)$/.test(e) && e.replace(/e?s$/, "") === h.replace(/e$/, "")) return "The final “s” was not heard. Say it clearly.";
  if (/ed$/.test(e) && e.replace(/e?d$/, "") === h.replace(/e$/, "")) return "The “-ed” ending was not heard.";
  const vowels = s => s.replace(/e$/, "").replace(/[^aeiouy]/g, "");
  const start = e.replace(/[aeiouy].*$/, "");
  if (/[^aeiouy]e?$/.test(e) && h.startsWith(start) && h.length <= e.length && (/[aeiouyw]$/.test(h) || e.startsWith(h))) return "The end of the word was not heard. Finish the last consonant.";
  if (start && h.startsWith(start) && e.at(-1) !== h.at(-1) && vowels(e) === vowels(h)) return "Check the last sound of the word.";
  if (start && h.startsWith(start) && e.at(-1) === h.at(-1) && vowels(e) !== vowels(h)) return "Check the vowel: listen for how long it is.";
  return "";
}
