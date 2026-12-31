// Works offline after the first visit. Speech model and lesson audio: saved copy first (large, rarely change).
// Everything else: network first, so that new lessons and fixes show up at once.
const CACHE = "shadowing-v1"; // change the number when a file in vendor/ or audio/ is replaced under the same name
const SHELL = ["./", "app.js", "asr-worker.js", "audio.js", "engine.js", "icon.svg", "manifest.webmanifest", "progress.js", "recorder-worklet.js", "score.js", "style.css", "lessons/index.json", "lessons/drills.json", "lessons/resources.json"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("shadowing-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const store = async () => {
    const large = /\/(vendor|audio)\//.test(url.pathname);
    const res = await (large ? fetch(e.request) : fetch(e.request.url, { cache: "no-cache" })); // never mix old and new app files
    if (res.status === 200) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {})); }
    return res;
  };
  e.respondWith(/\/(vendor|audio)\//.test(url.pathname)
    ? caches.match(e.request).then(hit => hit ?? store())
    : store().catch(async err => await caches.match(e.request, { ignoreSearch: true }) ?? Promise.reject(err)));
});
