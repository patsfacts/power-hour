// Power Hour: a new song every minute from a Plex playlist, with a sound to drink to between them.
// Everything runs in the browser. Plex sign-in uses the PIN flow on plex.tv; music streams
// straight from the user's own Plex Media Server. The Plex token is kept in localStorage.

const PRODUCT = "Power Hour";
const VERSION = "1.0";
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const store = {
  get(k, d) { try { const v = localStorage.getItem("ph." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("ph." + k, JSON.stringify(v)); } catch { /* full or blocked */ } },
  del(k) { try { localStorage.removeItem("ph." + k); } catch { /* blocked */ } },
};

let clientId = store.get("clientId");
if (!clientId) { clientId = crypto.randomUUID(); store.set("clientId", clientId); }

// ---------------------------------------------------------------- Plex

class AuthError extends Error {}

// X-Plex-* go in the query string, not in headers, so plain GETs and the PIN POST stay
// "simple" CORS requests that need no preflight.
function plexQuery(extra = {}) {
  return new URLSearchParams({
    "X-Plex-Product": PRODUCT,
    "X-Plex-Version": VERSION,
    "X-Plex-Client-Identifier": clientId,
    "X-Plex-Platform": "Web",
    "X-Plex-Device": "Browser",
    "X-Plex-Device-Name": PRODUCT,
    ...extra,
  }).toString();
}

async function plexTv(path, { method = "GET", token, base = "https://plex.tv" } = {}) {
  const sep = path.includes("?") ? "&" : "?";
  const r = await fetch(base + path + sep + plexQuery(token ? { "X-Plex-Token": token } : {}), {
    method, headers: { Accept: "application/json" },
  });
  if (r.status === 401) throw new AuthError("Plex sign-in expired");
  if (!r.ok) throw new Error(`plex.tv answered ${r.status}`);
  return r.json();
}

let token = null;
let user = null;
let servers = [];
let server = null; // { id, name, uri, token }

async function pms(path, timeout = 20000) {
  const sep = path.includes("?") ? "&" : "?";
  const r = await fetch(`${server.uri}${path}${sep}X-Plex-Token=${encodeURIComponent(server.token)}`, {
    headers: { Accept: "application/json" }, signal: AbortSignal.timeout(timeout),
  });
  if (r.status === 401) throw new AuthError("Your Plex server refused the token");
  if (!r.ok) throw new Error(`${server.name} answered ${r.status}`);
  return r.json();
}

function photo(path, size = 400) {
  if (!path || !server) return "";
  const q = new URLSearchParams({ width: size, height: size, minSize: 1, upscale: 1, url: path, "X-Plex-Token": server.token });
  return `${server.uri}/photo/:/transcode?${q}`;
}

// ---------------------------------------------------------------- Sign in

async function startLogin() {
  const btn = $("login");
  btn.disabled = true;
  loginMsg("Opening Plex…");
  try {
    const pin = await plexTv("/api/v2/pins?strong=true", { method: "POST" });
    sessionStorage.setItem("ph.pin", JSON.stringify({ id: pin.id, code: pin.code }));
    const q = new URLSearchParams({
      clientID: clientId,
      code: pin.code,
      "context[device][product]": PRODUCT,
      forwardUrl: location.origin + location.pathname,
    });
    location.href = "https://app.plex.tv/auth#?" + q.toString();
  } catch (e) {
    btn.disabled = false;
    loginMsg("Couldn't reach Plex. Check your connection and try again.", true);
    console.error(e);
  }
}

// After plex.tv sends the user back, the PIN holds the token.
async function finishLogin() {
  const raw = sessionStorage.getItem("ph.pin");
  if (!raw) return null;
  const { id, code } = JSON.parse(raw);
  try {
    for (let i = 0; i < 6; i++) {
      const pin = await plexTv(`/api/v2/pins/${id}?code=${encodeURIComponent(code)}`);
      if (pin.authToken) return pin.authToken;
      await sleep(1000);
    }
  } catch (e) { console.error(e); }
  finally { sessionStorage.removeItem("ph.pin"); }
  return null;
}

function loginMsg(text, bad = false) {
  const m = $("login-msg");
  m.textContent = text;
  m.classList.toggle("err", bad);
}

function logout() {
  if (game.active) return;
  store.del("token");
  token = user = server = null;
  servers = [];
  $("playlists").replaceChildren();
  show("login");
}

// ---------------------------------------------------------------- Views

function show(name) {
  for (const v of document.querySelectorAll(".view")) v.hidden = v.id !== "v-" + name;
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- Age check

// Whole years between a birth date and today, by the calendar. Someone born on 29 February
// turns a year older on 1 March in years without one.
function ageOn(y, m, d, today = new Date()) {
  const ty = today.getFullYear(), tm = today.getMonth() + 1, td = today.getDate();
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

function ageGate() {
  return new Promise((resolve) => {
    if (store.get("age21") === true) return resolve();
    show("age");
    const dob = $("dob"), msg = $("age-msg");
    const t = new Date();
    dob.max = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
    const refuse = () => {
      dob.disabled = true;
      $("age-form").querySelector("button").disabled = true;
      msg.textContent = "Sorry, Power Hour is only for people 21 and older. Come back on your 21st birthday.";
    };
    if (sessionStorage.getItem("ph.under21")) return refuse();
    $("age-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob.value);
      const [y, mo, d] = m ? m.slice(1).map(Number) : [];
      const real = m && new Date(y, mo - 1, d).getDate() === d && y >= 1900 && new Date(y, mo - 1, d) <= t;
      if (!real) { msg.textContent = "Enter your full date of birth."; return; }
      if (ageOn(y, mo, d) >= 21) {
        store.set("age21", true);
        dob.value = "";
        resolve();
      } else {
        sessionStorage.setItem("ph.under21", "1");
        refuse();
      }
    });
  });
}

async function boot() {
  await ageGate();
  token = store.get("token");
  if (!token) {
    token = await finishLogin();
    if (token) store.set("token", token);
  }
  if (!token) return show("login");
  try {
    user = await plexTv("/api/v2/user", { token });
  } catch (e) {
    if (e instanceof AuthError) { store.del("token"); token = null; }
    show("login");
    loginMsg(e instanceof AuthError ? "Your Plex sign-in has expired. Sign in again." : "Couldn't reach Plex just now.", true);
    return;
  }
  $("username").textContent = user.title || user.username || "";
  if (user.thumb) { $("avatar").src = user.thumb; $("avatar").hidden = false; }
  show("setup");
  loadSettings();
  loadServers();
}

// ---------------------------------------------------------------- Servers and playlists

function listsMsg(text, bad = false) {
  const m = $("lists-msg");
  m.textContent = text;
  m.classList.toggle("err", bad);
}

async function loadServers() {
  listsMsg("Finding your Plex servers…");
  try {
    const res = await plexTv("/api/v2/resources?includeHttps=1&includeRelay=1&includeIPv6=1", { token, base: "https://clients.plex.tv" });
    servers = res.filter((r) => (r.provides || "").split(",").includes("server"));
  } catch (e) {
    if (e instanceof AuthError) return logout();
    return listsMsg("Couldn't get your server list from Plex. Reload to try again.", true);
  }
  if (!servers.length) return listsMsg("This Plex account has no servers. Add one in Plex, then reload.", true);

  // Your own servers first, then shared ones.
  servers.sort((a, b) => (b.owned ? 1 : 0) - (a.owned ? 1 : 0) || a.name.localeCompare(b.name));
  const sel = $("server");
  sel.replaceChildren(...servers.map((s) => new Option(s.owned ? s.name : `${s.name} (shared)`, s.clientIdentifier)));
  $("server-wrap").hidden = servers.length < 2;
  const saved = store.get("server");
  sel.value = servers.some((s) => s.clientIdentifier === saved) ? saved : servers[0].clientIdentifier;
  await chooseServer(sel.value);
}

async function connect(res) {
  const secure = location.protocol === "https:";
  // An https page can only reach a server over https (Plex's *.plex.direct addresses).
  const conns = (res.connections || []).filter((c) => !secure || c.protocol === "https");
  const tok = res.accessToken || token;
  const probe = (c) => fetch(`${c.uri}/identity?X-Plex-Token=${encodeURIComponent(tok)}`, {
    headers: { Accept: "application/json" }, signal: AbortSignal.timeout(c.relay ? 9000 : 5000),
  }).then((r) => { if (!r.ok) throw new Error(r.status); return c.uri; });

  const cached = store.get("conn." + res.clientIdentifier);
  const hit = conns.find((c) => c.uri === cached);
  if (hit) { try { return { uri: await probe(hit), tok }; } catch { /* moved; try the rest */ } }
  for (const group of [conns.filter((c) => !c.relay), conns.filter((c) => c.relay)]) {
    if (!group.length) continue;
    try { return { uri: await Promise.any(group.map(probe)), tok }; } catch { /* next group */ }
  }
  const httpOnly = secure && (res.connections || []).length && !conns.length;
  throw new Error(httpOnly
    ? `${res.name} only offers insecure connections. In Plex, set Settings → Network → Secure connections to "Preferred".`
    : `Couldn't reach ${res.name}. Is it running, and is Remote Access on?`);
}

let playlistsCache = [];

async function chooseServer(id) {
  const res = servers.find((s) => s.clientIdentifier === id);
  if (!res) return;
  store.set("server", id);
  server = null;
  playlistsCache = [];
  chosen = null;
  renderChosen();
  $("playlists").replaceChildren();
  listsMsg(`Connecting to ${res.name}…`);
  try {
    const { uri, tok } = await connect(res);
    store.set("conn." + id, uri);
    server = { id, name: res.name, uri, token: tok };
  } catch (e) {
    return listsMsg(e.message, true);
  }
  listsMsg("Loading playlists…");
  try {
    const data = await pms("/playlists?playlistType=audio");
    playlistsCache = (data.MediaContainer.Metadata || []).filter((p) => p.leafCount > 0);
  } catch (e) {
    return listsMsg(`Couldn't load playlists from ${server.name}.`, true);
  }
  renderPlaylists();
  const last = store.get("playlist." + id);
  if (last && playlistsCache.some((p) => p.ratingKey === last)) pickPlaylist(last);
}

function fmtLong(sec) {
  sec = Math.round(sec);
  if (sec < 60) return `${sec} s`;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}
function fmtClock(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(s).padStart(2, "0")}`;
}
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

function cover(el, path, glyph = "♪") {
  const url = photo(path);
  el.style.backgroundImage = url ? `url("${url}")` : "";
  el.textContent = url ? "" : glyph;
}

function renderPlaylists() {
  const q = $("filter").value.trim().toLowerCase();
  const list = playlistsCache.filter((p) => !q || p.title.toLowerCase().includes(q));
  listsMsg(playlistsCache.length ? (list.length ? "" : "No playlist matches that.") : `No music playlists on ${server.name} yet. Make one in Plex, then reload.`);
  $("playlists").replaceChildren(...list.map((p) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.className = "card";
    b.type = "button";
    b.dataset.key = p.ratingKey;
    b.setAttribute("aria-pressed", String(chosen?.key === p.ratingKey));
    const art = document.createElement("div");
    art.className = "cover";
    cover(art, p.composite || p.thumb);
    const t = document.createElement("strong");
    t.textContent = p.title;
    const meta = document.createElement("span");
    meta.textContent = `${plural(p.leafCount, "song")}${p.smart ? " · smart" : ""}`;
    b.append(art, t, meta);
    b.addEventListener("click", () => pickPlaylist(p.ratingKey));
    li.append(b);
    return li;
  }));
}

let chosen = null; // { key, title, art, tracks }

function toTrack(m) {
  const media = (m.Media || [])[0] || {};
  const part = (media.Part || [])[0] || {};
  return {
    id: m.ratingKey,
    title: m.title || "Untitled",
    artist: m.originalTitle || m.grandparentTitle || "",
    album: m.parentTitle || "",
    duration: (m.duration || part.duration || 0) / 1000,
    thumb: m.thumb || m.parentThumb || m.grandparentThumb || "",
    part: part.key,
    container: (media.container || part.container || "").toLowerCase(),
    codec: (media.audioCodec || "").toLowerCase(),
  };
}

async function pickPlaylist(key) {
  const p = playlistsCache.find((x) => x.ratingKey === key);
  if (!p) return;
  chosen = { key, title: p.title, art: p.composite || p.thumb, tracks: null };
  store.set("playlist." + server.id, key);
  for (const b of document.querySelectorAll(".card")) b.setAttribute("aria-pressed", String(b.dataset.key === key));
  renderChosen();
  try {
    const data = await pms(`/playlists/${key}/items`, 60000);
    if (chosen?.key !== key) return;
    chosen.tracks = (data.MediaContainer.Metadata || []).map(toTrack).filter((t) => t.part);
    if (chosen.tracks.length) checkCors(chosen.tracks[0]).then(() => checkConverters(chosen.tracks));
  } catch (e) {
    if (chosen?.key !== key) return;
    chosen.tracks = [];
    chosen.error = true;
  }
  renderChosen();
}

function renderChosen() {
  cover($("chosen-art"), chosen?.art);
  $("chosen-title").textContent = chosen ? chosen.title : "No playlist yet";
  $("chosen-meta").textContent = !chosen ? "Choose one on the left."
    : !chosen.tracks ? "Loading songs…"
    : chosen.error ? "Couldn't load the songs."
    : `${plural(chosen.tracks.length, "song")} · ${fmtLong(chosen.tracks.reduce((a, t) => a + t.duration, 0))}`;
  renderPlan();
}

// ---------------------------------------------------------------- Settings

const DEFAULTS = {
  mode: "60", customCount: 30, interval: "60", customInterval: 75,
  start: "begin", skipSec: 30, sound: "airhorn", volume: 80, announce: false,
  shuffle: true, skipShort: true, repeat: true, spoilerFree: false, viz: true,
  musicVol: 100, vizCycle: true, vizLevel: 75,
};
let settings = { ...DEFAULTS };

function loadSettings() {
  settings = { ...DEFAULTS, ...store.get("settings", {}) };
  writeForm();
  customSound.load();
}

function saveSettings() {
  store.set("settings", settings);
  writeForm();
}

// Puts `settings` into the setup screen's controls.
function writeForm() {
  const s = settings;
  document.querySelector(`input[name=mode][value="${s.mode}"]`).checked = true;
  document.querySelector(`input[name=interval][value="${s.interval}"]`).checked = true;
  $("custom-count").value = s.customCount;
  $("custom-interval").value = s.customInterval;
  $("start").value = s.start;
  $("skip-sec").value = s.skipSec;
  $("sound").value = s.sound;
  $("volume").value = s.volume;
  $("announce").checked = s.announce;
  $("shuffle").checked = s.shuffle;
  $("skip-short").checked = s.skipShort;
  $("repeat").checked = s.repeat;
  $("spoiler-free").checked = s.spoilerFree;
  $("viz-pref").checked = s.viz;
  syncForm();
}

function readSettings() {
  const num = (id, min, max, d) => { const n = Math.round(+$(id).value); return Number.isFinite(n) && n >= min ? Math.min(n, max) : d; };
  settings = {
    ...settings,
    mode: document.querySelector("input[name=mode]:checked").value,
    customCount: num("custom-count", 1, 999, 30),
    interval: document.querySelector("input[name=interval]:checked").value,
    customInterval: num("custom-interval", 5, 600, 75),
    start: $("start").value,
    skipSec: num("skip-sec", 1, 300, 30),
    sound: $("sound").value,
    volume: +$("volume").value,
    announce: $("announce").checked,
    shuffle: $("shuffle").checked,
    skipShort: $("skip-short").checked,
    repeat: $("repeat").checked,
    spoilerFree: $("spoiler-free").checked,
    viz: $("viz-pref").checked,
  };
  store.set("settings", settings);
  syncForm();
}

function syncForm() {
  $("custom-wrap").hidden = settings.mode !== "custom";
  $("custom-int-wrap").hidden = settings.interval !== "custom";
  $("skip-wrap").hidden = settings.start !== "skip";
  $("custom-sound-wrap").hidden = settings.sound !== "custom";
  $("viz-note").textContent = server?.cors === false
    ? "Your Plex server doesn't let web pages analyse its audio, so the visualizer is off."
    : "";
  $("custom-count-label").textContent = settings.mode === "custom" ? plural(settings.customCount, "song") : "any number";
  renderPlan();
}

const songCount = () => settings.mode === "custom" ? settings.customCount : +settings.mode;
const songSeconds = () => settings.interval === "custom" ? settings.customInterval : +settings.interval;
function gameName() {
  if (settings.mode === "60") return "Power Hour";
  if (settings.mode === "100") return "Century Club";
  return `Power Hour · ${songCount()}`;
}

function eligible() {
  if (!chosen?.tracks) return [];
  const len = songSeconds();
  return chosen.tracks.filter((t) => (!settings.skipShort || t.duration >= len) && !(server?.noConvert && !canDirect(t)));
}

// Songs this browser can't play and the server won't convert.
const unplayable = () => (server?.noConvert ? chosen.tracks.filter((t) => !canDirect(t)).length : 0);

function renderPlan() {
  const plan = $("plan"), go = $("go");
  const bad = (t) => { plan.textContent = t; plan.classList.add("err"); go.disabled = true; };
  plan.classList.remove("err");
  if (!chosen) { plan.textContent = ""; go.disabled = true; return; }
  if (!chosen.tracks) { plan.textContent = ""; go.disabled = true; return; }
  if (chosen.error) return bad("Couldn't load this playlist. Pick it again to retry.");
  const pool = eligible(), want = songCount(), len = songSeconds();
  const lost = unplayable();
  const short = chosen.tracks.length - pool.length - lost;
  if (!pool.length) {
    if (lost === chosen.tracks.length) return bad("This browser can't play these songs' format, and your Plex server wouldn't convert them.");
    return bad(`None of the${lost ? " playable" : "se"} songs is at least ${len} seconds long.`);
  }
  const games = Math.min(want, settings.repeat ? want : pool.length);
  let t = `${plural(games, "song")} × ${len} s = ${fmtLong(games * len)}.`;
  if (pool.length < want) t += settings.repeat ? ` Only ${plural(pool.length, "song")} to choose from, so some will play twice.` : ` Only ${plural(pool.length, "song")} to choose from, so the game is shorter.`;
  if (short) t += ` ${plural(short, "song")} too short to use.`;
  if (lost) t += ` ${plural(lost, "song")} left out: this browser can't play their format and your Plex server wouldn't convert them.`;
  plan.textContent = t;
  go.disabled = false;
  go.textContent = settings.mode === "100" ? "Start the Century Club" : settings.mode === "60" ? "Start the hour" : "Start the game";
}

// ---------------------------------------------------------------- Sounds between songs

let ac = null;
function audioCtx() {
  if (!ac) {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    // Everything (songs and sounds) meets in `out`, which the visualizer listens to.
    mix.out = ac.createGain();
    mix.out.connect(ac.destination);
    mix.level = ac.createGain();
    mix.level.gain.value = settings.musicVol / 100;
    mix.level.connect(mix.out);
    mix.music = ac.createGain();
    mix.music.connect(mix.level);
  }
  if (ac.state === "suspended") ac.resume();
  return ac;
}

// The user's own sound file lives in IndexedDB so it survives a reload.
const customSound = {
  name: "", data: null, buffer: null,
  db() {
    return new Promise((res, rej) => {
      const o = indexedDB.open("powerhour", 1);
      o.onupgradeneeded = () => o.result.createObjectStore("kv");
      o.onsuccess = () => res(o.result);
      o.onerror = () => rej(o.error);
    });
  },
  async load() {
    try {
      const db = await this.db();
      const v = await new Promise((res, rej) => {
        const r = db.transaction("kv").objectStore("kv").get("sound");
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
      if (v) { this.name = v.name; this.data = v.data; this.buffer = null; }
    } catch { /* private mode: no storage */ }
    $("custom-sound-name").textContent = this.name || "No file chosen";
  },
  async save(file) {
    this.name = file.name;
    this.data = await file.arrayBuffer();
    this.buffer = null;
    $("custom-sound-name").textContent = this.name;
    try {
      const db = await this.db();
      db.transaction("kv", "readwrite").objectStore("kv").put({ name: this.name, data: this.data }, "sound");
    } catch { /* kept for this visit only */ }
  },
  async decode() {
    if (this.buffer || !this.data) return this.buffer;
    this.buffer = await audioCtx().decodeAudioData(this.data.slice(0));
    return this.buffer;
  },
};

// Recorded sounds (CC0, from Freesound: see sounds/CREDITS.md). Each is fetched and decoded
// once, the first time it is wanted; if that fails, the synth of the same name plays instead.
const SAMPLES = ["airhorn", "bell", "whistle", "clink", "beeps", "beer", "cheer", "gong"];
const sampleBufs = new Map();
function loadSample(kind) {
  if (!SAMPLES.includes(kind)) return Promise.resolve(null);
  if (!sampleBufs.has(kind)) {
    const ctx = audioCtx();
    sampleBufs.set(kind, fetch(`sounds/${kind}.mp3`)
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then((b) => new Promise((ok, no) => ctx.decodeAudioData(b, ok, no)))
      .catch(() => { sampleBufs.delete(kind); return null; }));
  }
  return sampleBufs.get(kind);
}

// Each synth draws into `dst` from time `t` and returns its length in seconds.
const SYNTHS = {
  airhorn(dst, t) {
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass"; lp.frequency.value = 2600; lp.Q.value = 2;
    lp.connect(dst);
    const blast = (t0, len) => {
      const env = ac.createGain();
      env.connect(lp);
      env.gain.setValueAtTime(0, t0);
      env.gain.linearRampToValueAtTime(0.16, t0 + 0.025);
      env.gain.setValueAtTime(0.16, t0 + len - 0.05);
      env.gain.linearRampToValueAtTime(0, t0 + len);
      for (const [f, d] of [[311, 0], [311, 9], [370, -6], [466, 5], [622, -9]]) {
        const o = ac.createOscillator();
        o.type = "sawtooth";
        o.frequency.setValueAtTime(f * 0.92, t0);
        o.frequency.exponentialRampToValueAtTime(f, t0 + 0.07);
        o.detune.value = d;
        o.connect(env);
        o.start(t0); o.stop(t0 + len + 0.02);
      }
    };
    blast(t, 0.2); blast(t + 0.28, 0.2); blast(t + 0.56, 0.95);
    return 1.55;
  },
  bell(dst, t) {
    const strike = (t0) => {
      for (const [ratio, amp, decay] of [[1, 0.3, 1.3], [2.32, 0.16, 0.9], [4.25, 0.1, 0.6], [6.63, 0.06, 0.4], [0.5, 0.12, 1.5]]) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = 880 * ratio;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(amp, t0 + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
        o.connect(g); g.connect(dst);
        o.start(t0); o.stop(t0 + decay + 0.05);
      }
    };
    strike(t); strike(t + 0.32); strike(t + 0.64);
    return 1.9;
  },
  whistle(dst, t) {
    const tweet = (t0, len) => {
      const o = ac.createOscillator(), lfo = ac.createOscillator(), depth = ac.createGain(), env = ac.createGain();
      o.frequency.value = 2900;
      lfo.frequency.value = 32; depth.gain.value = 160;
      lfo.connect(depth); depth.connect(o.frequency);
      env.gain.setValueAtTime(0, t0);
      env.gain.linearRampToValueAtTime(0.22, t0 + 0.02);
      env.gain.setValueAtTime(0.22, t0 + len - 0.04);
      env.gain.linearRampToValueAtTime(0, t0 + len);
      o.connect(env); env.connect(dst);
      o.start(t0); lfo.start(t0); o.stop(t0 + len); lfo.stop(t0 + len);
    };
    tweet(t, 0.16); tweet(t + 0.24, 0.7);
    return 1.0;
  },
  clink(dst, t) {
    const hit = (t0, base) => {
      for (const [ratio, amp, decay] of [[1, 0.2, 0.5], [1.51, 0.12, 0.35], [2.13, 0.08, 0.25], [2.97, 0.05, 0.18]]) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = base * ratio;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(amp, t0 + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
        o.connect(g); g.connect(dst);
        o.start(t0); o.stop(t0 + decay + 0.02);
      }
    };
    hit(t, 2650); hit(t + 0.17, 2980); hit(t + 0.42, 2800);
    return 1.0;
  },
  beeps(dst, t) {
    const beep = (t0, f, len) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = "square"; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.07, t0 + 0.01);
      g.gain.setValueAtTime(0.07, t0 + len - 0.02);
      g.gain.linearRampToValueAtTime(0, t0 + len);
      o.connect(g); g.connect(dst);
      o.start(t0); o.stop(t0 + len);
    };
    beep(t, 880, 0.12); beep(t + 0.3, 880, 0.12); beep(t + 0.6, 880, 0.12); beep(t + 0.9, 1760, 0.45);
    return 1.4;
  },
};

function speak(text, { volume = 1, rate = 1.05 } = {}) {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.volume = volume; u.rate = rate;
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, 3000);
    u.onend = done; u.onerror = done;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });
}

// Plays the chosen sound; resolves when it's over (custom sounds count for 4 s at most).
async function playSound(kind = settings.sound) {
  const vol = settings.volume / 100;
  if (kind === "none" || vol === 0) return;
  if (kind === "voice") return speak("Drink!", { volume: vol, rate: 1.1 });
  const ctx = audioCtx();
  const out = ctx.createGain();
  out.gain.value = vol;
  out.connect(mix.out);
  let len = 0;
  if (kind === "custom") {
    let buf = null;
    try { buf = await customSound.decode(); } catch { /* unplayable file */ }
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.connect(out); src.start();
    len = Math.min(buf.duration, 4);
  } else {
    const buf = await loadSample(kind);
    if (buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf; src.connect(out); src.start();
      len = Math.min(buf.duration, 4);
    } else if (SYNTHS[kind]) {
      len = SYNTHS[kind](out, ctx.currentTime + 0.02);
    }
  }
  await sleep(len * 1000);
}

// ---------------------------------------------------------------- Playback

const probe = document.createElement("audio");
const MIME = {
  mp3: "audio/mpeg", aac: 'audio/mp4; codecs="mp4a.40.2"', alac: 'audio/mp4; codecs="alac"',
  flac: "audio/flac", opus: 'audio/ogg; codecs="opus"', vorbis: 'audio/ogg; codecs="vorbis"',
  pcm: "audio/wav", wav: "audio/wav",
};
function canDirect(t) {
  const m = MIME[t.codec] || MIME[t.container];
  return !!m && probe.canPlayType(m) !== "";
}

function directUrl(t, offset) {
  return `${server.uri}${t.part}?X-Plex-Token=${encodeURIComponent(server.token)}#t=${offset}`;
}

// Plex converts files the browser can't play (Apple Lossless in Chrome, WMA, AIFF, …).
// Servers differ in which request they answer, so these are tried in turn and the one that
// works is remembered for the server.
const MP3_TARGET = "add-transcode-target(type=musicProfile&context=streaming&protocol=http&container=mp3&audioCodec=mp3)";
const CONVERTERS = [
  { id: "audio-mp3", path: "/audio/:/transcode/universal/start.mp3", protocol: "http", extra: MP3_TARGET },
  { id: "audio-hls", path: "/audio/:/transcode/universal/start.m3u8", protocol: "hls", hls: true },
  { id: "music-mp3", path: "/music/:/transcode/universal/start.mp3", protocol: "http", extra: MP3_TARGET },
];

function converters() {
  const pref = store.get("conv." + server.id);
  return [...CONVERTERS.filter((c) => c.id === pref), ...CONVERTERS.filter((c) => c.id !== pref)];
}

function convertUrl(c, t, offset) {
  const session = crypto.randomUUID();
  const q = new URLSearchParams({
    path: `/library/metadata/${t.id}`, mediaIndex: 0, partIndex: 0, protocol: c.protocol,
    fastSeek: 1, copyts: 1, directPlay: 0, directStream: 0, hasMDE: 1, offset: Math.floor(offset),
    session, "X-Plex-Session-Identifier": session,
    "X-Plex-Token": server.token, "X-Plex-Client-Identifier": clientId,
    "X-Plex-Product": PRODUCT, "X-Plex-Platform": "Chrome",
  });
  if (c.extra) q.set("X-Plex-Client-Profile-Extra", c.extra);
  return `${server.uri}${c.path}?${q}`;
}

let hlsLoading = null;
const loadHls = () => (hlsLoading ??= loadScript("vendor/hls.light.min.js").then(() => window.Hls));

// When a playlist is picked, find out which conversion request this server answers, so the
// game doesn't have to discover it while everyone waits.
async function checkConverters(tracks) {
  const s = server;
  if (!s) return;
  const known = store.get("conv." + s.id);
  if (known) { if (CONVERTERS.find((c) => c.id === known)?.hls && tracks.some((x) => !canDirect(x))) loadHls(); return; }
  if (s.convChecked) return;
  const t = tracks.find((x) => !canDirect(x));
  if (!t) return;
  s.convChecked = true;
  for (const c of converters()) {
    const ctl = new AbortController();
    try {
      const r = await fetch(convertUrl(c, t, 0), { signal: AbortSignal.any ? AbortSignal.any([ctl.signal, AbortSignal.timeout(15000)]) : ctl.signal });
      ctl.abort();
      if (r.ok && server === s) { store.set("conv." + s.id, c.id); if (c.hls) loadHls(); return; }
    } catch { /* try the next one */ }
  }
  // None worked: leave out the songs that would need converting.
  if (server === s) { s.noConvert = true; renderPlan(); }
}

function startAt(t) {
  const len = game.interval;
  const room = Math.max(0, Math.floor(t.duration - len - 3));
  if (settings.start === "skip") return Math.min(settings.skipSec, room);
  if (settings.start === "random") return room ? Math.floor(Math.random() * room) : 0;
  return 0;
}

// ---------------------------------------------------------------- Mixer
//
// When the Plex server allows it (CORS on its media), the songs go through Web Audio:
// each deck has its own gain for click-free fades, a music bus ducks under announcements,
// a level sets the music volume, and the visualizer listens to the result. Without it, the <audio> volume is ramped instead
// and there is no visualizer.

const mix = { mode: null, out: null, level: null, music: null };

function ramp(param, v, secs) {
  const t = ac.currentTime;
  param.cancelScheduledValues(t);
  param.setValueAtTime(param.value, t);
  if (secs > 0) param.linearRampToValueAtTime(v, t + secs);
  else param.setValueAtTime(v, t);
}

// Set a deck's level, smoothly.
function setLevel(el, v, secs) {
  if (el.gainNode) return ramp(el.gainNode.gain, v, secs);
  v *= settings.musicVol / 100;
  clearInterval(el.rampTimer);
  if (secs <= 0) { el.volume = v; return; }
  const from = el.volume, steps = Math.max(1, Math.round(secs * 50));
  let i = 0;
  el.rampTimer = setInterval(() => {
    i++;
    el.volume = Math.min(1, Math.max(0, from + ((v - from) * i) / steps));
    if (i >= steps) clearInterval(el.rampTimer);
  }, 20);
}

// Start a deck silent; it fades in once it is actually playing (see onPlaying).
function playDeck(el) {
  el.stopToken = null;
  setLevel(el, 0, 0);
  return el.play().then(() => true, () => false);
}

// Fade a deck out, then pause it. Resolves once it is quiet.
async function stopDeck(el) {
  const token = (el.stopToken = {});
  if (el.paused) return;
  setLevel(el, 0, 0.12);
  await sleep(150);
  if (el.stopToken === token) el.pause();
}

function duck(on) {
  if (mix.music) ramp(mix.music.gain, on ? 0.3 : 1, on ? 0.25 : 0.6);
  else if (game.cur) setLevel(game.cur, on ? 0.3 : 1, on ? 0.25 : 0.6);
}

// Two <audio> elements take turns: one plays, the other loads the next song.
let decks = [];

function makeDeck(graph) {
  const el = new Audio();
  el.preload = "auto";
  if (graph) {
    el.crossOrigin = "anonymous";
    const src = ac.createMediaElementSource(el);
    el.gainNode = ac.createGain();
    el.gainNode.gain.value = 0;
    src.connect(el.gainNode);
    el.gainNode.connect(mix.music);
  }
  el.addEventListener("error", () => onAudioError(el));
  el.addEventListener("ended", () => onEnded(el));
  el.addEventListener("playing", () => onPlaying(el));
  return el;
}

function setupDecks(graph) {
  const mode = graph ? "graph" : "plain";
  if (mix.mode === mode && decks.length) return;
  for (const el of decks) clearDeck(el);
  mix.mode = mode;
  decks = [makeDeck(graph), makeDeck(graph)];
}

// Does this server send CORS headers on its audio files? Checked once per server.
async function checkCors(track) {
  if (!server || server.cors != null) return;
  const s = server;
  try {
    const ctl = new AbortController();
    const r = await fetch(`${s.uri}${track.part}?X-Plex-Token=${encodeURIComponent(s.token)}`, { signal: ctl.signal });
    ctl.abort();
    s.cors = r.ok;
  } catch {
    s.cors = false;
  }
  syncForm();
}

// Each deck tries the song's routes in order: the file itself if this browser can play it,
// then each way of asking Plex to convert it.
function load(el, track) {
  el.track = track;
  el.offset = startAt(track);
  el.routes = [...(canDirect(track) ? ["direct"] : []), ...converters()];
  el.step = 0;
  attach(el);
}

function detachHls(el) {
  if (el.hls) { el.hls.destroy(); el.hls = null; }
}

function clearDeck(el) {
  detachHls(el);
  el.attempt = (el.attempt || 0) + 1;
  el.pause();
  el.removeAttribute("src");
  el.load();
}

const shouldPlay = (el) => game.active && el === game.cur && !game.paused;

function attach(el) {
  const route = el.routes[el.step];
  const attempt = (el.attempt = (el.attempt || 0) + 1);
  detachHls(el);
  if (route === "direct") { el.src = directUrl(el.track, el.offset); el.load(); return; }
  const url = convertUrl(route, el.track, el.offset);
  if (!route.hls) { el.src = url; el.load(); return; }
  // HLS: hls.js wherever the browser supports it, the browser's own player otherwise (older iPhones).
  const native = () => {
    if (!el.canPlayType("application/vnd.apple.mpegurl")) return failRoute(el, attempt);
    el.src = url; el.load();
    if (shouldPlay(el)) playDeck(el);
  };
  loadHls().then((Hls) => {
    if (el.attempt !== attempt) return;
    if (!Hls?.isSupported()) return native();
    const tok = server.token;
    const h = new Hls({
      maxBufferLength: 30,
      // Fail fast: a server that refuses the playlist won't change its mind on a retry.
      manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 10000, maxLoadTimeMs: 15000, timeoutRetry: null, errorRetry: null } },
      xhrSetup(xhr, u) {
        if (!/X-Plex-Token=/.test(u)) xhr.open("GET", u + (u.includes("?") ? "&" : "?") + "X-Plex-Token=" + encodeURIComponent(tok), true);
      },
    });
    el.hls = h;
    h.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      el.why = `hls ${d.type}/${d.details}${d.response?.code ? " " + d.response.code : ""}`;
      failRoute(el, attempt);
    });
    h.loadSource(url);
    h.attachMedia(el);
    if (shouldPlay(el)) playDeck(el);
  }, () => { if (el.attempt === attempt) native(); });
}

function onAudioError(el) {
  if (!game.active || !el.track || !el.routes) return;
  failRoute(el, el.attempt);
}

function failRoute(el, attempt) {
  if (!game.active || el.attempt !== attempt || !el.track) return;
  const r = el.routes[el.step];
  console.warn(`Power Hour: “${el.track.title}” (${el.track.codec || "?"} in ${el.track.container || "?"}) failed via ${r === "direct" ? "direct play" : r.id}:`,
    el.why || (el.error ? `media error ${el.error.code} ${el.error.message || ""}` : "unknown"));
  el.why = "";
  el.step++;
  if (el.step < el.routes.length) {
    attach(el);
    if (shouldPlay(el)) playDeck(el);
    return;
  }
  giveUp(el);
}

// Nothing worked for this song.
function giveUp(el) {
  const bad = el.track;
  if (!canDirect(bad) && !store.get("conv." + server.id) && (server.convFails = (server.convFails || 0) + 1) >= 2) {
    server.noConvert = true; // this server won't convert for us: skip such songs from now on
  }
  gameMsg(server.noConvert && !canDirect(bad)
    ? `Couldn't play “${bad.title}”: your Plex server won't convert it for this browser. Skipping songs like it.`
    : `Couldn't play “${bad.title}”. Skipping it.`);
  const other = game.next;
  if (el === game.cur && other && other !== el && other.track && other.routes) {
    // The next song is already loading: bring it forward instead of waiting for a new one.
    [game.cur, game.next] = [other, el];
    game.played[game.played.length - 1] = other.track;
    shownTrack = "";
    if (shouldPlay(other)) playDeck(other);
    const t = game.shot < game.total ? draw() : null;
    if (t) load(el, t); else { clearDeck(el); el.track = null; }
  } else {
    const t = draw();
    if (!t) return;
    load(el, t);
    if (el === game.cur) {
      game.played[game.played.length - 1] = t;
      shownTrack = "";
      if (shouldPlay(el)) playDeck(el);
    }
  }
  renderTrack();
}

// A song that ends before its minute is up hands over to another one.
function onEnded(el) {
  if (!game.active || el !== game.cur) return;
  if (remaining() > 3) swap(true);
}

function onPlaying(el) {
  const route = el.routes?.[el.step];
  if (route && route !== "direct" && server) store.set("conv." + server.id, route.id);
  if (el !== game.cur || !game.active) return;
  if (!game.started) beginClock();
  if (!game.paused) setLevel(el, 1, 0.3);
}

// ---------------------------------------------------------------- Game

const game = {
  active: false, started: false, paused: false,
  total: 60, interval: 60, shot: 1,
  banked: 0, since: null, // ms of the current song already counted, and when the clock last resumed
  deck: [], pos: 0, played: [], cur: null, next: null,
  startedAt: 0, ticker: null, firstTimer: null, wake: null, name: "",
};

function shuffled(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

let pool = [];
function take() {
  if (game.pos >= game.deck.length) {
    if (!settings.repeat) return null;
    const last = game.deck[game.deck.length - 1];
    game.deck = settings.shuffle ? shuffled(pool) : pool.slice();
    if (game.deck.length > 1 && game.deck[0] === last) game.deck.push(game.deck.shift());
    game.pos = 0;
  }
  return game.deck[game.pos++];
}

// Like take(), but passes over songs this server can't play for us.
function draw() {
  for (let i = 0; i <= pool.length; i++) {
    const t = take();
    if (!t || !(server.noConvert && !canDirect(t))) return t;
  }
  return null;
}

const now = () => performance.now();
const songMs = () => game.banked + (game.since != null ? now() - game.since : 0);
const remaining = () => game.interval - songMs() / 1000;

function startGame() {
  readSettings();
  pool = eligible().filter((t) => !(server.noConvert && !canDirect(t)));
  if (!pool.length) return;
  Object.assign(game, {
    active: true, started: false, paused: false, ending: false,
    interval: songSeconds(),
    total: settings.repeat ? songCount() : Math.min(songCount(), pool.length),
    shot: 1, banked: 0, since: null,
    deck: settings.shuffle ? shuffled(pool) : pool.slice(), pos: 0, played: [],
    name: gameName(),
  });
  // Everything that makes sound is started inside this click, so phones allow it later.
  audioCtx();
  loadSample(settings.sound);
  setupDecks(server.cors === true);
  if (mix.music) ramp(mix.music.gain, 1, 0);
  if (mix.level) ramp(mix.level.gain, settings.musicVol / 100, 0);
  if (settings.sound === "voice" || settings.announce) speak(" ", { volume: 0 });
  game.cur = decks[0]; game.next = decks[1];
  load(game.cur, draw());
  game.played.push(game.cur.track);
  playDeck(game.cur);
  const n = draw();
  if (n) {
    const nx = game.next;
    load(nx, n);
    setLevel(nx, 0, 0);
    nx.muted = true;
    nx.play().then(() => { nx.pause(); nx.muted = false; }, () => { nx.muted = false; });
  }
  $("game-name").textContent = game.name;
  $("v-game").classList.remove("paused");
  $("v-game").classList.toggle("spoiler-free", settings.spoilerFree);
  $("pause").textContent = "Pause";
  gameMsg("Starting…");
  show("game");
  shownTrack = "";
  renderTrack();
  render();
  viz.sync();
  // Start the clock when the first song plays, or after 8 s whatever happens.
  game.firstTimer = setTimeout(beginClock, 8000);
  game.ticker = setInterval(tick, 100);
  keepAwake();
  if (settings.announce) {
    duck(true);
    speak(`${game.name}. Song 1.`, { volume: settings.volume / 100 }).then(() => duck(false));
  }
}

function beginClock() {
  if (!game.active || game.started) return;
  clearTimeout(game.firstTimer);
  game.started = true;
  game.startedAt = Date.now();
  if (!game.paused) game.since = now();
  if (game.cur.paused && !game.paused) playDeck(game.cur).then((ok) => ok || gameMsg("Tap Pause, then Resume, to start the music."));
  if ($("game-msg").textContent === "Starting…") gameMsg("");
}

function tick() {
  if (!game.active) return;
  if (game.started && !game.paused && !game.ending && songMs() >= game.interval * 1000) advance();
  render();
}

async function advance() {
  const over = songMs() - game.interval * 1000; // keep the overshoot so the hour doesn't drift
  const finished = game.shot;
  const last = finished >= game.total;
  const old = game.cur;
  const quiet = stopDeck(old);
  flashDrink();
  const sound = playSound();
  if (last) {
    game.ending = true;
    game.banked = game.interval * 1000;
    game.since = null;
    await sound;
    return finish(true);
  }

  game.shot++;
  game.banked = Math.max(0, over);
  game.since = now();
  [game.cur, game.next] = [game.next, game.cur];
  if (!game.cur.track) { const t = draw(); if (t) load(game.cur, t); }
  if (!game.cur.track) return finish(false);
  game.played.push(game.cur.track);
  viz.onSong();

  // Load the one after into the deck that just stopped, once it has faded out.
  const n = game.shot < game.total ? draw() : null;
  old.track = n;
  quiet.then(() => {
    if (!game.active || game.next !== old || old.track !== n) return;
    if (n) load(old, n);
    else clearDeck(old);
  });
  renderTrack();

  const shot = game.shot;
  await Promise.race([sound, sleep(4000)]);
  if (!game.active || game.shot !== shot) return;
  if (settings.announce) announce(shot);
  if (!game.paused) playDeck(game.cur);
}

// Says the song number with the music dipped underneath, then brings it back up gently.
function announce(shot) {
  const text = shot === game.total ? "Last song!" : `Song ${shot}`;
  duck(true);
  speak(text, { volume: settings.volume / 100 }).then(() => duck(false));
}

function togglePause() {
  if (!game.active || game.ending) return;
  if (game.paused) {
    game.paused = false;
    if (game.started) game.since = now();
    playDeck(game.cur);
    $("pause").textContent = "Pause";
  } else {
    game.banked = songMs();
    game.since = null;
    game.paused = true;
    stopDeck(game.cur);
    $("pause").textContent = "Resume";
  }
  $("v-game").classList.toggle("paused", game.paused);
  render();
}

// A different song for the rest of this minute. The clock keeps going.
async function swap(auto = false) {
  if (!game.active || game.ending) return;
  const t = draw();
  if (!t) return gameMsg("No more songs to swap in.");
  const el = game.cur;
  const shot = game.shot;
  game.played[game.played.length - 1] = t;
  await stopDeck(el);
  if (!game.active || game.cur !== el || game.shot !== shot) return;
  load(el, t);
  shownTrack = "";
  if (!game.paused && game.started) playDeck(el);
  if (!auto) gameMsg("");
  renderTrack();
}

function endGame() {
  if (!game.active) return;
  if (confirm("End the game now?")) finish(false);
}

function finish(completed) {
  if ($("game-settings").open) $("game-settings").close();
  const songsDone = completed ? game.total : game.shot - 1;
  game.active = false;
  clearInterval(game.ticker);
  clearTimeout(game.firstTimer);
  for (const el of decks) { clearDeck(el); el.track = null; }
  if (mix.music) ramp(mix.music.gain, 1, 0);
  viz.sync();
  if (game.wake) { game.wake.release().catch(() => {}); game.wake = null; }
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = null;
  document.title = "Power Hour";

  $("done-kicker").textContent = completed ? `${game.name} complete` : "Game over";
  $("done-title").textContent = completed ? `${game.total} down.` : `${songsDone} of ${game.total}.`;
  const mins = fmtClock(songsDone * game.interval);
  $("done-text").textContent = completed
    ? `${plural(game.total, "song")} from “${chosen.title}” in ${mins}. Drink some water.`
    : `You stopped after ${plural(songsDone, "song")} (${mins}). Here's what played.`;
  const list = game.played.slice(0, Math.max(songsDone, completed ? game.total : game.shot));
  $("played").replaceChildren(...list.map((t) => {
    const li = document.createElement("li");
    const b = document.createElement("b");
    b.textContent = t.title;
    li.append(b, t.artist ? ` — ${t.artist}` : "");
    return li;
  }));
  show("done");
  if (completed && settings.announce) speak(`That's ${game.total}. Well played.`, { volume: settings.volume / 100 });
}

// ---------------------------------------------------------------- Visualizer
//
// Butterchurn (MilkDrop in WebGL) listening to the mix. The library and its 100 curated
// presets (about 850 KB) are loaded the first time the visualizer is switched on.

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src; s.async = true;
    s.onload = resolve; s.onerror = () => reject(new Error("Couldn't load " + src));
    document.head.append(s);
  });
}

const viz = {
  vis: null, loading: null, failed: false, presets: null, names: [], current: "",
  on: false, raf: 0, w: 0, h: 0, nameTimer: 0,
  available() { return mix.mode === "graph" && !!mix.out && !this.failed; },

  ensure() {
    if (this.vis) return Promise.resolve(true);
    if (this.failed) return Promise.resolve(false);
    this.loading ??= Promise.all([loadScript("vendor/butterchurn.min.js"), loadScript("vendor/butterchurnPresets.min.js")])
      .then(() => {
        const bc = window.butterchurn.default || window.butterchurn;
        const bp = window.butterchurnPresets.default || window.butterchurnPresets;
        this.presets = bp.getPresets();
        this.names = Object.keys(this.presets);
        const { w, h, pr } = this.size();
        this.vis = bc.createVisualizer(ac, $("viz"), { width: w, height: h, pixelRatio: pr, textureRatio: 1 });
        this.w = w; this.h = h;
        this.vis.connectAudio(mix.out);
        this.next(0);
        return true;
      })
      .catch((e) => {
        console.error(e);
        this.failed = true;
        gameMsg("The visualizer doesn't work in this browser.");
        this.sync();
        return false;
      });
    return this.loading;
  },

  size() {
    const c = $("viz");
    return { w: c.clientWidth || innerWidth, h: c.clientHeight || innerHeight, pr: Math.min(1.5, devicePixelRatio || 1) };
  },

  async sync() {
    const want = game.active && settings.viz && this.available();
    const btn = $("viz-btn");
    btn.hidden = !game.active || !this.available();
    btn.textContent = settings.viz ? "Visualizer off" : "Visualizer on";
    btn.setAttribute("aria-pressed", String(settings.viz));
    $("viz").style.opacity = String(settings.vizLevel / 100);
    $("v-game").classList.toggle("has-viz", want);
    if (!want) {
      $("viz").hidden = true;
      if (this.on) { this.on = false; cancelAnimationFrame(this.raf); }
      return;
    }
    $("viz").hidden = false;
    if (!(await this.ensure())) return;
    if (!(game.active && settings.viz) || this.on) return;
    this.on = true;
    const frame = () => {
      if (!this.on) return;
      this.raf = requestAnimationFrame(frame);
      const { w, h, pr } = this.size();
      if (w !== this.w || h !== this.h) { this.w = w; this.h = h; this.vis.setRendererSize(w, h, { pixelRatio: pr }); }
      this.vis.render();
    };
    this.raf = requestAnimationFrame(frame);
  },

  toggle() {
    settings.viz = !settings.viz;
    saveSettings();
    this.sync();
  },

  // Blend to a different random look.
  next(blend = 2.5) {
    if (!this.vis || !this.names.length) return;
    let name;
    do { name = this.names[Math.floor(Math.random() * this.names.length)]; } while (this.names.length > 1 && name === this.current);
    this.current = name;
    this.vis.loadPreset(this.presets[name], blend);
    const label = $("viz-name");
    label.textContent = name;
    label.classList.add("on");
    clearTimeout(this.nameTimer);
    this.nameTimer = setTimeout(() => label.classList.remove("on"), 4000);
  },

  onSong() { if (this.on && settings.vizCycle) this.next(); },
};

// ---------------------------------------------------------------- Settings during the game
//
// The settings that make sense mid-game live behind the gear. Each control maps to a key
// in `settings`; changes apply straight away and also update the setup screen.

const LIVE = [
  ["g-sound", "sound"], ["g-volume", "volume", "num"], ["g-announce", "announce", "bool"],
  ["g-music", "musicVol", "num"], ["g-start", "start"], ["g-skip-sec", "skipSec", "num"],
  ["g-spoiler", "spoilerFree", "bool"], ["g-viz", "viz", "bool"], ["g-viz-cycle", "vizCycle", "bool"],
  ["g-viz-level", "vizLevel", "num"],
];

function openLive() {
  if (!game.active) return;
  for (const [id, key, type] of LIVE) {
    const el = $(id);
    if (type === "bool") el.checked = settings[key]; else el.value = settings[key];
  }
  $("g-custom-opt").disabled = !customSound.data;
  syncLive();
  $("game-settings").showModal();
}

function syncLive() {
  $("g-skip-wrap").hidden = settings.start !== "skip";
  const ok = viz.available();
  $("g-viz-group").hidden = !ok;
  $("g-viz-note").hidden = ok;
  $("g-viz-more").hidden = !settings.viz;
  $("g-next-look").disabled = !viz.vis;
}

function onLiveChange(e) {
  const row = LIVE.find(([id]) => id === e.target.id);
  if (!row) return;
  const [id, key, type] = row;
  const el = $(id);
  let v = type === "bool" ? el.checked : el.value;
  if (type === "num") {
    v = Math.round(+v);
    if (!Number.isFinite(v)) return;
    if (key === "skipSec") { if (v < 1) return; v = Math.min(v, 300); }
  }
  const before = settings[key];
  settings[key] = v;
  saveSettings();
  if (key === "spoilerFree") $("v-game").classList.toggle("spoiler-free", v);
  if (key === "musicVol") applyMusicVol();
  if (key === "viz" || key === "vizLevel") viz.sync().then(syncLive);
  // A new starting point applies from the next song, which is reloaded if it's waiting.
  if ((key === "start" || key === "skipSec") && before !== v) {
    const nx = game.next;
    if (nx?.track && nx.paused && nx !== game.cur) load(nx, nx.track);
  }
  syncLive();
}

function applyMusicVol() {
  if (mix.level) ramp(mix.level.gain, settings.musicVol / 100, 0.15);
  else if (game.cur && !game.cur.paused) setLevel(game.cur, 1, 0.15);
}

// ---------------------------------------------------------------- Game screen

const RING = 2 * Math.PI * 90;
let shownTrack = "";

function render() {
  const left = game.started ? remaining() : game.interval;
  const done = Math.min(1, Math.max(0, 1 - left / game.interval));
  $("shot").textContent = game.shot;
  $("of").textContent = `of ${game.total}`;
  $("secs").textContent = Math.max(0, Math.ceil(left));
  $("ring").style.strokeDashoffset = String(RING * done);
  $("clock").classList.toggle("low", game.started && left <= 5);
  const total = game.total * game.interval;
  const elapsed = (game.shot - 1) * game.interval + (game.interval - Math.max(0, left));
  $("elapsed").textContent = `${fmtClock(elapsed)} of ${fmtClock(total)}`;
  $("progress").style.width = `${(100 * elapsed) / total}%`;
  document.title = `${game.paused ? "Paused · " : ""}Song ${game.shot} of ${game.total} · Power Hour`;
}

function renderTrack() {
  const t = game.cur?.track;
  if (t && `${game.shot}:${t.id}` !== shownTrack) {
    shownTrack = `${game.shot}:${t.id}`;
    $("title").textContent = t.title;
    $("artist").textContent = [t.artist, t.album].filter(Boolean).join(" · ");
    cover($("art"), t.thumb);
    $("live").textContent = `Song ${game.shot}: ${t.title}${t.artist ? " by " + t.artist : ""}`;
    if ("mediaSession" in navigator) {
      const art = photo(t.thumb, 512);
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title, artist: t.artist, album: `${game.name} · song ${game.shot} of ${game.total}`,
        artwork: art ? [{ src: art, sizes: "512x512" }] : [],
      });
    }
  }
  const n = game.next?.track;
  $("next").textContent = game.shot >= game.total ? "That's the last one" : n ? `${n.title}${n.artist ? " — " + n.artist : ""}` : "—";
}

function flashDrink() {
  const d = $("drink");
  d.classList.remove("on");
  void d.offsetWidth;
  d.classList.add("on");
}

let msgTimer = 0;
function gameMsg(t) {
  $("game-msg").textContent = t;
  clearTimeout(msgTimer);
  if (t && t !== "Starting…") msgTimer = setTimeout(() => { $("game-msg").textContent = ""; }, 8000);
}

async function keepAwake() {
  if (!("wakeLock" in navigator) || !game.active) return;
  try { game.wake = await navigator.wakeLock.request("screen"); } catch { /* not allowed now */ }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && game.active) keepAwake();
});

if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", () => game.paused && togglePause());
  navigator.mediaSession.setActionHandler("pause", () => !game.paused && togglePause());
  try { navigator.mediaSession.setActionHandler("nexttrack", () => swap()); } catch { /* unsupported */ }
}

window.addEventListener("beforeunload", (e) => { if (game.active) e.preventDefault(); });

document.addEventListener("keydown", (e) => {
  if (!game.active || e.metaKey || e.ctrlKey || e.altKey) return;
  if ($("game-settings").open || e.target.closest("input, select, textarea")) return;
  if (e.code === "Space") { e.preventDefault(); togglePause(); }
  else if (e.key === "s" || e.key === "S") swap();
  else if ((e.key === "v" || e.key === "V") && viz.available()) viz.toggle();
  else if (e.key === "n" || e.key === "N") viz.next();
  else if (e.key === "g" || e.key === "G" || e.key === ",") { e.preventDefault(); openLive(); }
  else if (e.key === "f" || e.key === "F") {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }
});

// ---------------------------------------------------------------- Wiring

$("login").addEventListener("click", startLogin);
$("logout").addEventListener("click", logout);
$("server").addEventListener("change", (e) => chooseServer(e.target.value));
$("filter").addEventListener("input", renderPlaylists);
for (const el of document.querySelectorAll(".rules input, .rules select")) {
  if (el.type !== "file") el.addEventListener("change", readSettings);
}
$("custom-count").addEventListener("input", readSettings);
$("custom-interval").addEventListener("input", readSettings);
$("custom-sound").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (f) { await customSound.save(f); playSound("custom"); }
});
$("preview").addEventListener("click", () => {
  if (settings.sound === "custom" && !customSound.data) return $("custom-sound").click();
  playSound();
});
$("go").addEventListener("click", startGame);
$("viz-btn").addEventListener("click", (e) => { e.currentTarget.blur(); viz.toggle(); });
$("gear").addEventListener("click", openLive);
$("game-settings").addEventListener("input", onLiveChange);
$("game-settings").addEventListener("change", onLiveChange);
$("g-preview").addEventListener("click", () => playSound());
$("g-next-look").addEventListener("click", () => viz.next());
$("g-close").addEventListener("click", () => $("game-settings").close());
$("game-settings").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
$("pause").addEventListener("click", (e) => { e.currentTarget.blur(); togglePause(); });
$("swap").addEventListener("click", (e) => { e.currentTarget.blur(); swap(); });
$("end").addEventListener("click", endGame);
$("again").addEventListener("click", () => { show("setup"); renderPlan(); });

boot();
