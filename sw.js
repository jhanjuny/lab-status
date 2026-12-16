// 연구실 현황 보기 사본 — service worker.
// 암호화된 파일(d/*.bin)을 받아 브라우저 안에서 풀어 원래 화면 주소(kiban/, cell/ …)로 돌려준다.
// 키는 로그인 화면이 IndexedDB에 넣어 둔 CryptoKey(내보낼 수 없음)를 쓴다.
const DB = "lab-status-v1", STORE = "kv";
const PASS = new Set(["", "index.html", "sw.js", "404.html", "salt.json", "m.bin", "favicon.ico"]);
const te = new TextEncoder();
const LIVE = { "samples": "https://desktop-esc-03.tail301747.ts.net:10000/samples/", "reserve": "https://desktop-esc-03.tail301747.ts.net:10000/reserve/" };  // 사본이 아니라 연구실 서버에서 바로 고치는 페이지
let MAN = null, MAN_T = 0, KEY = null;

function idb() {
  return new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function kv(op, k, v) {
  const db = await idb();
  return new Promise((ok, no) => {
    const t = db.transaction(STORE, op === "get" ? "readonly" : "readwrite"), s = t.objectStore(STORE);
    const r = op === "get" ? s.get(k) : op === "del" ? s.delete(k) : s.put(v, k);
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function getKey() { if (!KEY) KEY = (await kv("get", "key")) || null; return KEY; }

async function dec(key, buf, aad) {
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12), additionalData: te.encode(aad) }, key, buf.slice(12));
}
async function manifest(key, fresh) {
  if (MAN && !fresh && Date.now() - MAN_T < 30000) return MAN;
  const r = await fetch(new URL("m.bin", self.registration.scope), { cache: "no-store" });
  if (!r.ok) throw new Error("m.bin " + r.status);
  MAN = JSON.parse(new TextDecoder().decode(await dec(key, await r.arrayBuffer(), "manifest")));
  MAN_T = Date.now();
  return MAN;
}
async function blob(name) {  // 이름이 내용 해시라 한 번 받은 건 계속 써도 된다
  const c = await caches.open("ls-enc-v1"), u = new URL("d/" + name, self.registration.scope);
  let r = await c.match(u);
  if (!r) { r = await fetch(u); if (!r.ok) throw new Error(name + " " + r.status); await c.put(u, r.clone()); }
  return r.arrayBuffer();
}
function toLogin(rel) {
  return Response.redirect(new URL("?next=" + encodeURIComponent(rel), self.registration.scope).href, 302);
}

async function handle(req, rel) {
  const nav = req.mode === "navigate";
  const key = await getKey();
  if (!key) return nav ? toLogin(rel) : new Response("login required", { status: 401 });
  let man;
  try { man = await manifest(key, nav); }
  catch (e) { KEY = null; await kv("del", "key"); return nav ? toLogin(rel) : new Response("key", { status: 401 }); }
  let ent = man.files[rel];
  if (!ent && man.files[rel + "/"]) return Response.redirect(new URL(rel + "/", self.registration.scope).href, 302);
  if (!ent) return new Response("없는 주소입니다", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const [name, type] = ent;
  const data = await dec(key, await blob(name), rel);
  const h = { "Content-Type": type, "Cache-Control": "no-store", "Accept-Ranges": "bytes" };
  const range = req.headers.get("range");
  if (range && type.startsWith("video/")) {
    const m = /bytes=(\d*)-(\d*)/.exec(range), n = data.byteLength;
    let a = m && m[1] ? +m[1] : 0, b = m && m[2] ? +m[2] : n - 1;
    if (m && !m[1] && m[2]) { a = Math.max(0, n - +m[2]); b = n - 1; }
    b = Math.min(b, n - 1);
    if (a > b || a >= n) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + n } });
    return new Response(data.slice(a, b + 1), { status: 206, headers: { ...h, "Content-Range": `bytes ${a}-${b}/${n}`, "Content-Length": String(b - a + 1) } });
  }
  return new Response(data, { status: 200, headers: h });
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("message", e => {
  if (e.data === "logout" || e.data === "login") { KEY = null; MAN = null; }
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (u.origin !== scope.origin || !u.pathname.startsWith(scope.pathname) || e.request.method !== "GET") return;
  const rel = decodeURIComponent(u.pathname.slice(scope.pathname.length));
  if (PASS.has(rel) || rel.startsWith("d/")) return;
  const top = rel.split("/")[0].replace(/\.html$/, "");
  if (LIVE[top]) { e.respondWith(Response.redirect(LIVE[top], 302)); return; }
  e.respondWith(handle(e.request, rel).catch(err => new Response("열기 실패: " + err.message, { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } })));
});
