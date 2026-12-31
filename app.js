import { play, playBlob, wav, stopPlaying, record, listMics, chooseMic, SILENT } from "./audio.js";
import { compare, hint, soundsSame, sentenceTimes, hardest } from "./score.js";
import { progress } from "./progress.js";

const main = document.getElementById("main");
// h("p", { class: "x", onclick: f }, "text", node, [nodes])
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) el[k] = v;
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...kids.flat(9).filter(k => k != null && k !== false && k !== ""));
  return el;
}
const json = async url => { const r = await fetch(url); if (!r.ok) throw new Error("Could not load " + url); return r.json(); };
const showError = (box, e) => box.replaceChildren(h("p", { class: "error", role: "alert" }, e.message || String(e)));

// ---- the speech checker ----
let worker, nextId = 1, loadState = { percent: 0, ready: false };
const waiting = new Map(), loadViews = new Set();
function checker() {
  if (worker) return worker;
  worker = new Worker("asr-worker.js", { type: "module" });
  const failAll = message => { for (const w of waiting.values()) w.reject(new Error(message)); waiting.clear(); };
  worker.onmessage = ({ data }) => {
    if (data.type === "progress") loadState.percent = data.percent;
    if (data.type === "ready") loadState.ready = true;
    if (data.type === "result") { waiting.get(data.id)?.resolve(data.words); waiting.delete(data.id); }
    if (data.type === "error") {
      if (data.id) { waiting.get(data.id)?.reject(new Error("The speech checker failed: " + data.message)); waiting.delete(data.id); }
    }
    loadViews.forEach(f => f());
  };
  worker.onerror = e => { e.preventDefault?.(); worker.terminate(); worker = null; loadState = { percent: 0, ready: false }; failAll("The speech checker could not start in this browser. Try an up-to-date Chrome, Edge or Safari."); };
  worker.postMessage({}); // starts the download
  return worker;
}
const transcribe = pcm => new Promise((resolve, reject) => { const w = checker(), id = nextId++; waiting.set(id, { resolve, reject }); w.postMessage({ id, pcm }); });
async function transcribeInto(box, pcm) {
  const bar = h("i"), text = h("p", { class: "soft" }), view = h("div", { role: "status" }, text, h("div", { class: "meter load" }, bar));
  const draw = () => { bar.style.width = (loadState.ready ? 100 : loadState.percent) + "%"; text.textContent = loadState.ready ? "Checking your speaking…" : `Getting the speech checker, 34 MB, first time only: ${loadState.percent}%`; };
  loadViews.add(draw); draw(); box.replaceChildren(view);
  try { return await transcribe(pcm); } finally { loadViews.delete(draw); }
}

// ---- recording button ----
async function micPicker(current) {
  const mics = await listMics().catch(() => []);
  if (mics.length < 2) return h("p", { class: "small" }, "Check that the microphone is not muted, on the device itself and in the system sound settings.");
  const pick = h("select", { onchange: () => chooseMic(pick.value) }, mics.map(m => h("option", { value: m.deviceId, selected: m.deviceId === current?.id }, m.label)));
  return h("label", { class: "pick" }, "Choose another microphone, then record again:", pick);
}
const silent = async (mic, box) => box.replaceChildren(h("div", { class: "error", role: "alert" },
  h("p", {}, `No sound came from “${mic.name}”. It may be muted, or it may be the wrong microphone.`), await micPicker(mic)));
let active = null; // the recording in progress
function recorder({ label = "Record", auto = true, maxSeconds = 30, onstart, onresult, box }) {
  const bar = h("i"), note = h("p", { class: "soft small", role: "status" }), meter = h("div", { hidden: true }, h("div", { class: "meter" }, bar), note), time = h("span");
  const btn = h("button", { class: "rec" }, label);
  let busy = false;
  const idle = () => { btn.replaceChildren(label); meter.hidden = true; busy = false; btn.disabled = false; };
  async function stop(only) {
    if (!active || busy || (only && only !== active)) return; // `only`: a late timer must not stop a newer recording
    busy = true; btn.disabled = true;
    const r = active; active = null;
    stopPlaying();
    try {
      const take = await r.stop();
      if (!take.seconds) throw new Error("The browser did not start the recording. Reload the page and try again.");
      if (take.seconds < 0.4) throw new Error("That was too short. Press Record, speak, and then press Stop.");
      if (take.peak < SILENT) { await silent(r.mic, box); return idle(); }
      const heard = await transcribeInto(box, take.pcm);
      if (btn.isConnected) await onresult(take, heard);
    } catch (e) { showError(box, e); }
    idle();
  }
  btn.onclick = async () => {
    if (active) return stop(active);
    if (busy) return;
    busy = true;
    stopPlaying(); box.replaceChildren(); checker();
    try {
      let r;
      r = await record({ maxSeconds, autoStop: auto ? () => stop(r) : null, onLimit: () => stop(r), onLevel: (l, t, peak) => {
        if (r) note.textContent = t > 3 && peak < SILENT ? `No sound from “${r.mic.name}”. Press Stop to choose another microphone.` : `Microphone: ${r.mic.name}`;
        bar.style.width = Math.min(100, l * 500) + "%"; time.textContent = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`; } });
      if (!btn.isConnected) { r.cancel(); return; } // the page changed while the browser asked for permission
      active = r; busy = false; meter.hidden = false;
      btn.replaceChildren("Stop ", time);
      onstart?.(() => stop(r));
    } catch (e) { showError(box, e); idle(); }
  };
  return { btn, meter };
}

// ---- showing a result ----
function resultView(lesson, parts, res, take) {
  const wordAt = res.words.map((_, n) => { let k = n; for (const s of parts) { if (k < s.words.length) return { s, k }; k -= s.words.length; } });
  const hearWord = n => { // the word in the slow reading
    const { s, k } = wordAt[n], end = s.words[k + 1] ?? s.slow?.[1] ?? s.normal[1];
    play(lesson.audio, [Math.max(0, s.words[k] - 0.12), end + 0.08]).catch(() => {});
  };
  const wrong = res.words.filter(w => w.status === "changed" || w.status === "missed");
  const hints = [...new Map(wrong.map(w => [w.text, [w, hint(w.text, w.heard)]])).values()].filter(([, t]) => t).slice(0, 4);
  return h("div", { role: "status" },
    h("p", { class: "score" + (wrong.length ? "" : " all") }, wrong.length ? `${res.right} of ${res.total} words understood` : "Every word was understood"),
    h("div", { class: "words" }, res.words.map((w, n) => h("button", { class: "w " + w.status, title: "Hear this word", onclick: () => hearWord(n) }, w.text,
      w.status === "changed" && h("small", {}, "heard: " + w.heard.join(" ")), w.status === "missed" && h("small", {}, "not heard")))),
    hints.length > 0 && h("ul", { class: "hints" }, hints.map(([w, t]) => h("li", {}, h("b", {}, w.text.replace(/[^\w'’-]/g, "")), ": ", t))),
    res.extra.length > 0 && h("p", { class: "soft small" }, "Extra words heard: " + res.extra.join(" ")),
    res.words.some(w => w.status === "skip") && h("p", { class: "soft small" }, "Words in italics are not checked. The checker does not know them well enough."),
    h("p", { class: "soft small" }, "Tap a word to hear it slowly."),
    parts.length > 1 ? sentencePairs(lesson, parts, res, take)
      : h("div", { class: "row" }, h("button", { class: "primary", onclick: () => modelThenMe(lesson, parts[0].normal, take.blob) }, "Model, then me"), h("button", { onclick: () => playBlob(take.blob).catch(() => {}) }, "Play my voice")));
}
// One tap: the model voice, then yours. Pressing anything else in between stops both.
const modelThenMe = async (lesson, range, blob) => { try { if (await play(lesson.audio, range)) await playBlob(blob); } catch { /* nothing to play */ } };
function sentencePairs(lesson, parts, res, take) {
  const times = sentenceTimes(parts.map(s => s.words.length), res.words, take.seconds);
  return h("div", {}, h("div", { class: "row" }, h("button", { onclick: () => playBlob(take.blob).catch(() => {}) }, "Play my whole recording"), h("button", { onclick: stopPlaying }, "Stop")),
    h("p", { class: "soft" }, "Tap a sentence to hear the model, then you."),
    h("ul", { class: "pairlist" }, parts.map((s, i) => h("li", {}, h("button", { disabled: !times[i], onclick: () => modelThenMe(lesson, s.normal, wav(take.pcm.subarray(times[i][0] * 16000, times[i][1] * 16000), 16000)) }, s.text), !times[i] && h("span", { class: "soft small" }, "Not heard in your recording")))));
}

// ---- pages ----
async function homePage() {
  const days = await json("lessons/index.json");
  const next = days.find(d => !progress.day(d.day).done), streak = progress.streak(), hard = progress.hardWords();
  return [
    h("h1", {}, next ? `Day ${next.day}: ${next.title}` : "All days are done"),
    next ? h("p", { class: "soft" }, next.review ? "Shadow the earlier scripts again, then give your talk." : "A guided session of seven steps, about 30 minutes.")
      : h("p", { class: "soft" }, "Repeat any day, or add new lessons to the repository."),
    h("div", { class: "row" }, next && h("a", { class: "button primary", href: "#/day/" + next.day }, progress.step(next.day) ? `Continue at step ${progress.step(next.day) + 1}` : "Practice now"), h("a", { class: "button", href: "#/sounds" }, "Train difficult sounds")),
    streak > 0 && h("p", {}, streak === 1 ? "1 day in a row. Come back tomorrow." : `${streak} days in a row.`),
    hard.length > 0 && [h("h2", {}, "Words to practice again"), h("div", { class: "chips" }, hard.map(w => h("a", { href: `#/day/${w.day}/${w.i}` }, w.word)))],
    h("h2", {}, "All days"),
    h("ul", { class: "days" }, days.map(d => h("li", {}, h("a", { href: "#/day/" + d.day }, h("span", { class: "n" }, String(d.day)), h("span", {}, d.title),
      progress.day(d.day).done ? h("span", { class: "done" }, "Done") : h("span", { class: "soft small" }, { travel: "Travel", work: "Work", review: "Review" }[d.topic] ?? ""))))),
  ];
}

async function dayPage(n, sentence) {
  const lesson = await json(`lessons/day-${String(n).padStart(2, "0")}.json`);
  const more = (await json("lessons/resources.json").catch(() => ({})))[lesson.day] ?? [];
  const head = [h("h1", {}, `Day ${lesson.day}: ${lesson.title}`)];
  if (lesson.review) {
    const days = (await json("lessons/index.json")).filter(d => lesson.review.includes(d.day));
    return [head, h("p", {}, "Shadow each script once at normal speed, then repeat the two hardest."),
      h("ul", { class: "days" }, days.map(d => h("li", {}, h("a", { href: `#/day/${d.day}/shadow` }, h("span", { class: "n" }, String(d.day)), h("span", {}, d.title), h("span", { class: "soft small" }, progress.day(d.day).shadow != null ? `Best ${progress.day(d.day).shadow}%` : ""))))),
      h("h2", {}, "Your talk"), talkTab(lesson, 600), more.length > 0 && [h("h2", {}, "More to watch and read"), moreList(more)]];
  }
  if (sentence === undefined) return [head, guided(lesson, more)];
  const tabs = { listen: ["Listen", listenTab], sentences: ["Sentences", l => sentencesTab(l, /^\d+$/.test(sentence) ? Number(sentence) : undefined)], shadow: ["Shadow", shadowTab], talk: ["Talk", l => talkTab(l, 180)], more: ["More", () => moreList(more)] };
  const panel = h("div", { role: "tabpanel" }), bar = h("div", { class: "tabs", role: "tablist" });
  const open = id => {
    leave();
    for (const b of bar.children) b.setAttribute("aria-selected", String(b.dataset.id === id));
    panel.replaceChildren(...[tabs[id][1](lesson)].flat(9).filter(Boolean));
  };
  for (const [id, [name]] of Object.entries(tabs)) { const b = h("button", { role: "tab", onclick: () => open(id) }, name); b.dataset.id = id; bar.append(b); }
  open(tabs[sentence] ? sentence : "sentences");
  return [head, h("p", {}, h("a", { href: "#/day/" + lesson.day }, "Guided session")), bar, panel];
}

function scriptView(lesson, onpick) {
  const spans = lesson.sentences.map((s, i) => h("span", onpick ? { role: "button", tabindex: "0", onclick: () => onpick(i), onkeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onpick(i); } } } : {}, s.text));
  const el = h("p", { class: "script" }, spans.flatMap(s => [s, " "]));
  return { el, mark: (take, t) => lesson.sentences.forEach((s, i) => spans[i].classList.toggle("on", t != null && t >= s[take][0] && t < s[take][1])) };
}
const whole = (lesson, take) => [lesson.sentences[0][take][0], lesson.sentences.at(-1)[take][1]];
const takesOf = lesson => ["normal", "slow"].filter(t => lesson.sentences[0][t]);
const NAMES = { normal: "Normal speed", slow: "Slow" };

function listenTab(lesson) {
  const box = h("div"), mark = (take, t) => view.mark(take, t);
  const start = (take, range) => play(lesson.audio, range, t => mark(take, t)).then(() => mark(take, null), e => showError(box, e));
  const view = scriptView(lesson, i => start("normal", lesson.sentences[i].normal));
  view.el.classList.add("hidden");
  const show = h("button", { onclick: () => { show.textContent = view.el.classList.toggle("hidden") ? "Show the script" : "Hide the script"; } }, "Show the script");
  return [h("p", {}, "Play it twice without reading and try to get the main idea. Then show the script and look up new words."),
    h("div", { class: "row fill" }, takesOf(lesson).map(t => h("button", { class: t === "normal" ? "primary" : "", onclick: () => start(t, whole(lesson, t)) }, NAMES[t])), h("button", { onclick: stopPlaying }, "Stop"), show),
    box, h("div", { class: "card" }, view.el)];
}

// picks: show only these sentences until the learner asks for all
function sentencesTab(lesson, first, picks) {
  const best = () => progress.day(lesson.day).best ?? {}, last = lesson.sentences.length - 1;
  const from = lesson.sentences.findIndex((_, k) => best()[k] == null);
  let shown = picks ?? lesson.sentences.map((_, k) => k), i = Math.min(first ?? picks?.[0] ?? Math.max(from, 0), last);
  const wrap = h("div");
  const draw = () => {
    leave();
    const s = lesson.sentences[i], box = h("div");
    const go = k => { i = k; draw(); };
    const dots = h("div", { class: "dots" });
    const drawDots = () => dots.replaceChildren(...shown.map(k => h("button", { class: best()[k] >= 90 ? "good" : "", "aria-current": k === i, "aria-label": `Sentence ${k + 1}${best()[k] != null ? `, best ${best()[k]}%` : ""}`, onclick: () => go(k) }, String(k + 1))));
    drawDots();
    const rec = recorder({ label: "Record", box, onresult: (take, heard) => {
      const res = compare(s.text, heard, s.skip);
      progress.sentence(lesson.day, i, res);
      drawDots();
      box.replaceChildren(resultView(lesson, [s], res, take));
    } });
    const hear = take => { if (!active) play(lesson.audio, s[take]).catch(e => showError(box, e)); };
    wrap.replaceChildren(dots, h("div", { class: "card" }, h("p", { class: "sentence" }, s.text),
      h("div", { class: "row fill" }, takesOf(lesson).map(t => h("button", { onclick: () => hear(t) }, t === "slow" ? "Hear it slowly" : "Hear it")), rec.btn), rec.meter, box),
    h("div", { class: "row" }, h("button", { disabled: i === shown[0], onclick: () => go(shown[shown.indexOf(i) - 1]) }, "Previous sentence"), h("button", { disabled: i === shown.at(-1), onclick: () => go(shown[shown.indexOf(i) + 1]) }, "Next sentence"),
      shown.length <= last && h("button", { onclick: () => { shown = lesson.sentences.map((_, k) => k); draw(); } }, "Show all sentences")),
    h("p", { class: "soft small" }, "Hear the sentence, then record yourself. Recording stops when you stop speaking. A green number means at least 90% of the words were understood."));
  };
  draw();
  return wrap;
}

// Shadowing the whole script. rec: record and check it. script: "hidden" (blurred, with a button) or "shown".
let shadowSpeed;
function shadowTab(lesson, { rec: recording = true, script = "hidden", intro, onTake } = {}) {
  const box = h("div"), view = scriptView(lesson), takes = takesOf(lesson), reps = h("p", { class: "soft small", role: "status" });
  let speed = takes.includes(shadowSpeed) ? shadowSpeed : takes.at(-1), finished = false;
  const hidden = script === "hidden" && view.el.classList.toggle("hidden");
  const show = hidden && h("button", { onclick: () => { show.textContent = view.el.classList.toggle("hidden") ? "Show the script" : "Hide the script"; } }, "Show the script");
  const drawReps = () => { const n = progress.reps(lesson.day); reps.textContent = n >= 5 ? `Shadowed ${n} times today. That is enough for this script, so move on.` : `Shadowed ${n} ${n === 1 ? "time" : "times"} today. About five is enough.`; };
  const count = () => { progress.addRep(lesson.day); drawReps(); };
  drawReps();
  const together = h("input", { type: "checkbox", checked: true });
  const speeds = h("div", { class: "row fill" });
  const drawSpeeds = () => speeds.replaceChildren(...takes.map(t => h("button", { "aria-pressed": String(t === speed), class: t === speed ? "primary" : "", onclick: () => { if (!active) { stopPlaying(); speed = shadowSpeed = t; drawSpeeds(); } } }, NAMES[t])));
  drawSpeeds();
  const voice = () => play(lesson.audio, whole(lesson, speed), t => view.mark(speed, t)).finally(() => view.mark(speed, null));
  let start;
  if (recording) start = recorder({ label: "Start shadowing", auto: false, maxSeconds: 120, box,
    onstart: stop => {
      finished = !together.checked;
      if (together.checked) voice().then(end => { finished = end; setTimeout(stop, 1200); }, e => showError(box, e));
    },
    onresult: (take, heard) => {
      const skip = []; let n = 0;
      for (const s of lesson.sentences) { (s.skip ?? []).forEach(k => skip.push(n + k)); n += s.words.length; }
      const res = compare(lesson.sentences.map(s => s.text).join(" "), heard, skip);
      progress.shadow(lesson.day, res.score);
      if (finished && heard.length) count();
      if (onTake) { onTake(take, res); box.replaceChildren(h("div", { role: "status" }, h("p", { class: "score" }, `${res.right} of ${res.total} words understood`), h("p", {}, "Your recording is ready. Shadow once more, or go to the next step to compare."))); }
      else box.replaceChildren(resultView(lesson, lesson.sentences, res, take));
    } });
  else {
    let on = false;
    const btn = h("button", { class: "primary", onclick: async () => {
      if (on) return stopPlaying();
      on = true; btn.textContent = "Stop"; box.replaceChildren();
      try { if (await voice()) count(); } catch (e) { showError(box, e); }
      on = false; btn.textContent = "Shadow again";
    } }, "Start the voice");
    start = { btn };
  }
  return [h("p", {}, intro ?? "Speak together with the voice, just behind it, without reading. If you get lost, catch the next sentence."), speeds,
    recording && h("label", { class: "check" }, together, "Play the voice while I speak (use headphones)"),
    h("div", { class: "row" }, start.btn, show), start.meter, reps, box, h("div", { class: "card" }, view.el)];
}

// ---- the guided session ----
const STEPS = [
  { title: "Understand", minutes: 5, why: "Listen twice, then read the script and look up new words.",
    view: l => listenTab(l) },
  { title: "Shadow quietly", minutes: 2, why: "Once or twice in a low voice, without the script.",
    view: l => shadowTab(l, { rec: false, intro: "Speak in a low voice, just behind the speaker. Do it once or twice without reading. It is fine to miss words." }) },
  { title: "Shadow with the script", minutes: 1, why: "Once, only if you got lost in step 2.",
    view: l => shadowTab(l, { rec: false, script: "shown", intro: "Did you get lost in step 2? Shadow once while you read. If you kept up, go to the next step." }) },
  { title: "Fix the hardest sentences", minutes: 8, why: "Hear one, say it, check it, repeat.",
    view: l => [h("p", {}, "Practice these sentences. Hear one, record it, and repeat until the number is green."), sentencesTab(l, undefined, hardest(l.sentences, progress.day(l.day).best ?? {}))] },
  { title: "Shadow and record", minutes: 4, why: "Twice without the script. The last recording is kept for step 6.",
    view: (l, s) => [progress.focus() && h("p", {}, "Your focus from last time: ", h("b", {}, progress.focus()), "."),
      shadowTab(l, { onTake: (take, res) => { s.take = take; s.res = res; }, intro: "Shadow twice without reading, at a speed you can follow. Your last recording is used in step 6." })] },
  { title: "Compare", minutes: 3, why: "Hear the model and then yourself, and choose one thing to improve.",
    view: (l, s) => s.take ? [resultView(l, l.sentences, s.res, s.take), focusPicker()]
      : [h("p", {}, "There is no recording yet. Record yourself in step 5 first."), h("button", { onclick: () => s.go(4) }, "Go to step 5")] },
  { title: "Talk", minutes: 7, why: "Say the same ideas in your own words.",
    view: (l, s) => talkTab(l, 180, () => s.finish()) },
];
function focusPicker() {
  const row = h("div", { class: "row" }), draw = () => row.replaceChildren(...["Word endings", "Rhythm and stress", "Keeping up", "One difficult sound"].map(t =>
    h("button", { "aria-pressed": String(progress.focus() === t), class: progress.focus() === t ? "primary" : "", onclick: () => { progress.setFocus(t); draw(); } }, t)));
  draw();
  return h("div", {}, h("h2", {}, "What will you improve next time?"), row);
}
function guided(lesson, more) {
  const el = h("div"), own = () => h("p", {}, h("a", { href: `#/day/${lesson.day}/listen` }, "Choose a step yourself"));
  const s = { take: null, res: null, go(k, focus = true) {
    leave();
    progress.setStep(lesson.day, k);
    const step = STEPS[k], title = h("h2", { class: "steptitle", tabindex: "-1" }, `${k + 1}. ${step.title}`);
    el.replaceChildren(h("div", { class: "steps", role: "group", "aria-label": "Steps" }, STEPS.map((x, n) => h("button", { class: n < k ? "past" : "", "aria-current": n === k && "step", "aria-label": `Step ${n + 1}: ${x.title}`, onclick: () => s.go(n) }, String(n + 1)))),
      title, h("p", { class: "soft small" }, `Step ${k + 1} of ${STEPS.length}, about ${step.minutes} min`),
      ...[step.view(lesson, s)].flat(9).filter(Boolean),
      h("div", { class: "row stepnav" }, k > 0 && h("button", { onclick: () => s.go(k - 1) }, "Back"), k < STEPS.length - 1 && h("button", { class: "next", onclick: () => s.go(k + 1) }, `Next: ${STEPS[k + 1].title}`)), own());
    el.querySelectorAll(".stepnav").forEach(r => r.hidden = !r.children.length);
    if (focus) { window.scrollTo(0, 0); title.focus({ preventScroll: true }); }
  }, finish() {
    leave();
    progress.setStep(lesson.day, 0);
    const reps = progress.reps(lesson.day), title = h("h2", { tabindex: "-1" }, `Day ${lesson.day} is finished`);
    el.replaceChildren(title, h("p", {}, reps ? `You shadowed this script ${reps} ${reps === 1 ? "time" : "times"} today. ` : "", progress.focus() ? `Next time, focus on: ${progress.focus().toLowerCase()}.` : ""),
      h("div", { class: "row" }, h("a", { class: "button primary", href: "#/" }, "Back to all days"), more.length > 0 && h("a", { class: "button", href: `#/day/${lesson.day}/more` }, "Watch a video on this topic"), h("button", { onclick: () => s.go(0) }, "Do it again")));
    title.focus();
  } };
  s.go(progress.step(lesson.day), false);
  return el;
}

function talkTab(lesson, maxSeconds, onDone) {
  const box = h("div"), done = h("button");
  const drawDone = () => { done.textContent = progress.day(lesson.day).done ? "Done. Mark as not done" : "Finish this day"; done.className = progress.day(lesson.day).done ? "" : "primary"; };
  done.onclick = () => { progress.setDone(lesson.day, !progress.day(lesson.day).done); drawDone(); if (progress.day(lesson.day).done) onDone?.(); };
  drawDone();
  const rec = recorder({ label: "Record my talk", auto: false, maxSeconds, box, onresult: (take, heard) => {
    progress.practised();
    const speed = Math.round(heard.length / take.seconds * 60), link = URL.createObjectURL(take.blob);
    box.replaceChildren(h("div", { class: "card" }, h("p", { class: "score" }, `${heard.length} words in ${Math.round(take.seconds)} seconds`),
      h("p", { class: "soft small" }, `That is ${speed} words a minute. This is what the checker understood:`),
      h("p", {}, heard.map(w => w.text).join(" ") || "Nothing. Try again closer to the microphone."),
      h("p", { class: "soft small" }, "If a sentence here is not what you meant, say it again more clearly."),
      h("div", { class: "row" }, h("button", { onclick: () => playBlob(take.blob).catch(() => {}) }, "Play my voice"), h("a", { class: "button", href: link, download: `day-${lesson.day}-my-talk.wav` }, "Save the recording"))));
  } });
  return h("div", {}, h("div", { class: "card" }, h("p", { class: "sentence" }, lesson.talk),
    h("p", { class: "soft" }, lesson.review ? "Use your own words, without the scripts." : "Close the script and talk for about one minute. Do it three times, with your own details."),
    h("div", { class: "row" }, rec.btn), rec.meter), box, h("div", { class: "row" }, done));
}

// Videos and pages by other people, from lessons/resources.json. A video loads from YouTube only when you tap Play.
function moreList(items) {
  if (!items.length) return h("p", { class: "soft" }, "Nothing here yet. Add links for this day in lessons/resources.json.");
  return h("div", {}, h("p", {}, "Other people on the same topic. Watch once for the idea. Then choose one minute, slow it to 0.75 in the video settings, and shadow it."),
    items.map(it => {
      const url = it.type === "video" ? "https://www.youtube.com/watch?v=" + encodeURIComponent(it.id) : it.url;
      const title = h("p", {}, h("b", {}, it.title), h("br"), h("span", { class: "soft small" }, it.by));
      const link = (text, primary) => h("a", { class: "button" + (primary ? " primary" : ""), href: url, target: "_blank", rel: "noopener" }, text);
      if (it.type !== "video") return h("div", { class: "card" }, title, h("div", { class: "row" }, link("Open the page")));
      const slot = h("div"), btn = h("button", { class: "primary", onclick: () => {
        stopPlaying();
        slot.replaceChildren(h("iframe", { class: "video", title: it.title, allow: "autoplay; encrypted-media; fullscreen; picture-in-picture", allowfullscreen: true, referrerpolicy: "strict-origin-when-cross-origin", src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(it.id)}?autoplay=1&cc_load_policy=1&cc_lang_pref=en&hl=en` }));
        btn.remove();
      } }, "Play here");
      return h("div", { class: "card" }, title, slot, h("div", { class: "row" }, btn, link("Open in YouTube")));
    }));
}

async function soundsPage(id) {
  const groups = await json("lessons/drills.json"), group = groups.find(g => g.id === id);
  if (!group) return [h("h1", {}, "Difficult sounds"), h("p", {}, "In a full sentence, the checker can sometimes guess a word from the words around it. Here it can't, so this is the stricter test."),
    h("ul", { class: "days" }, groups.map((g, n) => h("li", {}, h("a", { href: "#/sounds/" + g.id }, h("span", { class: "n" }, String(n + 1)), h("span", {}, g.title), h("span", { class: "soft small" }, g.pairs[0].join(" / "))))))];
  const count = w => { const d = progress.drillOf(w); return d ? `${d[0]} of ${d[1]} understood` : "Not tried yet"; };
  return [h("p", {}, h("a", { href: "#/sounds" }, "All sounds")), h("h1", {}, group.title), h("p", {}, group.tip),
    h("p", { class: "soft" }, "Hear both words, then record the full sentence “The word is …”."),
    h("div", { class: "pairs" }, group.pairs.map(pair => h("div", { class: "card" }, pair.map(word => {
      const box = h("div"), tally = h("span", { class: "soft small" }, count(word));
      const rec = recorder({ label: "Record", box, maxSeconds: 8, onresult: (take, heard) => {
        const res = compare(`The word is ${word}.`, heard), w = res.words[3], ok = w.status === "ok", other = pair.find(p => p !== word);
        progress.drill(word, ok); tally.textContent = count(word);
        const said = w.heard.join(" ");
        box.replaceChildren(h("div", { role: "status" }, h("p", { class: "score" + (ok ? " all" : "") }, ok ? `Understood: ${word}` : said ? `Heard: ${soundsSame(said, other) ? other : said}` : "The word was not heard"),
          !ok && h("p", { class: "small" }, soundsSame(said, other) ? `That is the other word. ${group.tip}` : `Say the whole sentence: “The word is ${word}.”`),
          h("button", { onclick: () => playBlob(take.blob).catch(() => {}) }, "Play my voice")));
      } });
      return h("div", {}, h("p", {}, h("span", { class: "pair" }, word), " ", tally),
        h("div", { class: "row fill" }, h("button", { "aria-label": "Hear " + word, onclick: () => { if (!active) play(`audio/drills/${word}.mp3`).catch(e => showError(box, e)); } }, "Hear it"), rec.btn), rec.meter, box);
    }))))];
}

function helpPage() {
  return [h("h1", {}, "How it works"),
    h("h2", {}, "How your speaking is checked"),
    h("p", {}, "The app writes down what it hears and compares it with the script. If you say “rice” without the last sound, it hears “rye” and shows you that word."),
    h("p", {}, "It tells you if a listener would understand each word. It does not grade your accent, stress or melody. For those, play your voice and the model voice one after the other."),
    h("p", {}, "The checker makes mistakes too. If a word is wrong once, try again. If it is wrong three times, practice that word."),
    h("h2", {}, "Every day, about 30 minutes"),
    h("p", {}, "The guided session leads you through seven steps:"),
    h("ol", {}, STEPS.map(s => h("li", {}, h("b", {}, s.title), `, ${s.minutes} min. ${s.why}`))),
    h("p", {}, "On a busy day, do only steps 2, 5 and 7. To practice in your own order, use “Choose a step yourself” in any day."),
    h("h2", {}, "Your data"),
    h("p", {}, "Your voice stays on this device. Videos come from YouTube, only when you press Play. Progress is saved in this browser, so your phone and your PC each keep their own. Recordings are not kept unless you save them."),
    h("h2", {}, "On your phone"),
    h("p", {}, "Use “Add to Home Screen” in the browser menu. After the first check, lessons you have opened also work offline."),
    h("p", { class: "soft small" }, "Speech recognition: ", h("a", { href: "https://github.com/dkaraush/tinyasr" }, "tinyasr"), " (Apache 2.0). Voices are computer-made.")];
}

// ---- routing ----
function leave() { stopPlaying(); active?.cancel(); active = null; }
let visit = 0;
async function route() {
  leave();
  const mine = ++visit, [page = "", a, b] = location.hash.replace(/^#\/?/, "").split("/");
  document.querySelectorAll("nav a").forEach(l => { const on = l.getAttribute("href") === "#/" + ({ day: "" }[page] ?? page); on ? l.setAttribute("aria-current", "page") : l.removeAttribute("aria-current"); });
  try {
    const view = await (page === "day" ? dayPage(Number(a), b) : page === "sounds" ? soundsPage(a) : page === "help" ? helpPage() : homePage());
    if (mine !== visit) return;
    main.replaceChildren(...view.flat(9).filter(Boolean));
  } catch (e) { if (mine === visit) showError(main, e); }
  window.scrollTo(0, 0);
}
addEventListener("hashchange", route);
route();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
