// Progress lives in this browser only.
const KEY = "shadowing-progress";
const empty = () => ({ days: {}, dates: [], words: {}, drills: {} });
let data = empty();
try { data = { ...empty(), ...JSON.parse(localStorage.getItem(KEY)) }; } catch { /* first visit, or storage is off */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* private mode */ } };

export const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export function streakOf(dates, today = new Date()) {
  const set = new Set(dates), d = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
  if (!set.has(localDate(d))) d.setDate(d.getDate() - 1); // today is not over yet
  let n = 0;
  while (set.has(localDate(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
export const progress = {
  day: n => data.days[n] ?? {},
  streak: () => streakOf(data.dates),
  practised() { const t = localDate(); if (!data.dates.includes(t)) data.dates.push(t); save(); },
  setDone(n, done) { data.days[n] = { ...this.day(n), done: done ? localDate() : undefined }; if (done) this.practised(); else save(); },
  sentence(n, i, result) {
    const day = data.days[n] = { ...this.day(n) };
    day.best = { ...day.best, [i]: Math.max(day.best?.[i] ?? 0, result.score) };
    for (const w of result.words) {
      const k = w.text.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
      if (!k || w.status === "skip") continue;
      if (w.status === "ok") { if (data.words[k] && --data.words[k].n <= 0) delete data.words[k]; }
      else data.words[k] = { n: Math.min(3, (data.words[k]?.n ?? 0) + 1), day: n, i };
    }
    this.practised();
  },
  shadow(n, score) { data.days[n] = { ...this.day(n), shadow: Math.max(this.day(n).shadow ?? 0, score) }; this.practised(); },
  // the guided session: where you are, and how often you shadowed this script today
  step: n => { const s = data.days[n]?.step; return s?.on === localDate() ? s.at : 0; },
  setStep(n, at) { data.days[n] = { ...this.day(n), step: { at, on: localDate() } }; save(); },
  reps: n => { const r = data.days[n]?.reps; return r?.on === localDate() ? r.n : 0; },
  addRep(n) { data.days[n] = { ...this.day(n), reps: { n: this.reps(n) + 1, on: localDate() } }; this.practised(); },
  focus: () => data.focus,
  setFocus(text) { data.focus = text; save(); },
  drill(word, ok) { const d = data.drills[word] ?? [0, 0]; data.drills[word] = [d[0] + (ok ? 1 : 0), d[1] + 1]; this.practised(); },
  drillOf: word => data.drills[word],
  hardWords: () => Object.entries(data.words).sort((a, b) => b[1].n - a[1].n).slice(0, 12).map(([word, v]) => ({ word, ...v })),
};
