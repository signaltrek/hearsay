// Hearsay: who heard your WSPR beacon, and where. Runs entirely in the browser.
import { load } from "./dash/app.js";
import { initCompare } from "./dash/compare.js";
import { registerSource } from "./dash/source.js";
import { PREF, RANGE, RANGES, HOOKS } from "./dash/util.js";
import { loadPart } from "./dash/deep.js";
import { healthChecks } from "./dash/health.js";
import * as D from "./data.js";
import * as DEMO from "./demo.js";
import { experimentsView, eventsFrom } from "./exp/view.js";
import { exportStation } from "./exp/report.js";
import { startTour, stopTour } from "./tour.js";
import { embedCard } from "./embed.js";

const VERSION = "1.2.2";
const KEY = "hearsay-settings";

/* ---------------- panels the dashboards draw (matched by title) ---------------- */
const PANELS = [
  ["Overview", [
    ["map", "Who heard you (globe and map)", /^Who heard /],
    ["health", "Station health", /^Station health/],
  ]],
  ["Right now", [
    ["now", "Band conditions right now", /^Band conditions/],
    ["replay", "Replay the last 24 hours", /^Replay the last/],
    ["heat", "When each band opens", /^When each band opens/],
    ["timeline", "Spots over time (the last few days)", /^The last (\d+ days|24 hours)$/],
  ]],
  ["Propagation", [
    ["reach", "How far each band reaches, by hour", /^How far each band/],
    ["where", "Where each band goes, by hour", /^Where .+ goes, by hour/],
    ["grey", "Daylight, darkness or greyline", /^Daylight, darkness/],
    ["skip", "Skip zone", /^Skip zone/],
    ["hourdist", "Distance by hour of day", /^Distance by hour/],
    ["rose", "Where the signal lands (compass)", /^Where the signal lands/],
  ]],
  ["Station", [
    ["perwatt", "Signal per watt", /^Signal per watt/],
    ["scatter", "Signal vs distance", /^Signal vs distance/],
    ["nb", "Compared with nearby stations", /^Compared with nearby/],
    ["freq", "Frequency and drift", /^Frequency and drift/],
    ["top", "Top listeners", /^Top listeners/],
  ]],
  ["Long term", [
    ["records", "Records, past 12 months", /^Records,/],
    ["year", "A year on the air", /^A year on the air/],
    ["space", "Space weather", /^Space weather/],
    ["flux", "Reach vs. solar flux", /^Reach vs\. solar flux/],
    ["rxheard", "Stations you heard (if you also receive)", /^Stations .+ heard$/],
  ]],
];
const ALL_PANELS = PANELS.flatMap(([, list]) => list);
const panelKey = (title) => (ALL_PANELS.find(([, , re]) => re.test(title)) || [null])[0];

const THEMES = [
  ["night", "Night sky"], ["black", "Black"], ["ocean", "Ocean"], ["ember", "Ember"], ["contrast", "High contrast"],
];
const ACCENTS = ["#9fb4ff", "#63e6be", "#ffd43b", "#ff8787", "#da77f2", "#74c0fc", "#ffa94d"];

const DEFAULTS = {
  v: 1,
  stations: [], // [{ call, label, grid }]
  theme: "night",
  accent: "#9fb4ff",
  scale: 100,
  units: "km",
  time: "local",
  clock: "auto",
  hidden: [],
  refresh: 10,
  anonymize: true,
  credit: true, // the small "by W5KV" link in the top bar
  plain: "off", // hide the explanations around each chart: "off", "wall" (wall display only) or "all"
  range: 168, // hours shown by the dashboards
  kiosk: { secs: 20, cycle: true, hold: "", slides: ["map", "health", "now", "replay", "heat", "reach", "where", "grey", "timeline", "space", "year", "records"] },
  configs: [], // station configurations for experiments
  experiments: [],
  events: [], // station log: { id, call, t, kind, text }
};

/* ---------------- small DOM helpers ---------------- */
function h(tag, attrs, kids) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === "text") e.textContent = v;
    else if (k === "cls") e.className = v;
    else if (k === "html") e.innerHTML = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "value") e.value = v;
    else if (k === "checked") e.checked = !!v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  [].concat(kids || []).forEach((c) => c != null && c !== false && e.appendChild(typeof c === "string" ? document.createTextNode(c) : c));
  return e;
}
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clone = (o) => JSON.parse(JSON.stringify(o));

let logoN = 0;
// Speech bubble with a signal inside: hearsay = what others heard you say.
const LOGO_INNER = '<path d="M12 5h24a9 9 0 0 1 9 9v12a9 9 0 0 1-9 9H19l-8.5 8v-8.6A9 9 0 0 1 3 26V14a9 9 0 0 1 9-9Z" fill="none" stroke="G" stroke-width="3" stroke-linejoin="round"/><circle cx="17" cy="20" r="3.4" fill="G"/><path d="M22.1 13.9A8 8 0 0 1 22.1 26.1" fill="none" stroke="G" stroke-width="3.2" stroke-linecap="round"/><path d="M27.1 9.6A14.5 14.5 0 0 1 27.1 30.4" fill="none" stroke="G" stroke-width="3.2" stroke-linecap="round" opacity=".6"/>';
function logo() {
  const id = "hsg" + ++logoN;
  return '<svg viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="' + id + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="var(--hs-accent)"/></linearGradient></defs>' + LOGO_INNER.replace(/"G"/g, '"url(#' + id + ')"') + '</svg>';
}
const ICON = {
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7Zm7.4-2.5.1-1-.1-1 2.1-1.6-2-3.5-2.5 1a7.6 7.6 0 0 0-1.7-1l-.4-2.7h-4l-.4 2.7c-.6.3-1.2.6-1.7 1l-2.5-1-2 3.5L4.6 11l-.1 1 .1 1-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1l.4 2.7h4l.4-2.7c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5-2.1-1.6Z"/></svg>',
  tv: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" d="M3 5h18v12H3zM8 21h8"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M6 6l12 12M18 6 6 18"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6 5h2.4v14H6zM20 5v14L9.5 12z"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.6 5H18v14h-2.4zM4 5v14l10.5-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 4.5v15L19.5 12z"/></svg>',
  dl: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19h14"/></svg>',
  help: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M9.6 9.4a2.5 2.5 0 1 1 3.3 2.4c-.6.3-.9.8-.9 1.4v.6"/><circle cx="12" cy="17" r="1.2" fill="currentColor"/></svg>',
};
const W5KV = "https://w5kv.com/";
const SECS = [10, 15, 20, 30, 45, 60, 120, 300, 600];
const secsText = (n) => (n < 60 ? n + " seconds" : n === 60 ? "1 minute" : n % 60 ? Math.round(n / 6) / 10 + " minutes" : n / 60 + " minutes");

/* ---------------- settings ---------------- */
function readSaved() {
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.v === 1) return sanitize(s); } catch (e) {}
  return null;
}
function sanitize(s) {
  const o = Object.assign(clone(DEFAULTS), s || {});
  o.kiosk = Object.assign(clone(DEFAULTS.kiosk), (s && s.kiosk) || {});
  o.stations = (Array.isArray(o.stations) ? o.stations : []).map((x) => ({
    call: D.cleanCall(x && x.call),
    label: String((x && x.label) || "").slice(0, 40),
    grid: D.validGrid(x && x.grid) ? String(x.grid).toUpperCase() : "",
  })).filter((x) => D.validCall(x.call)).slice(0, 6);
  if (!THEMES.some((t) => t[0] === o.theme)) o.theme = "night";
  if (!/^#[0-9a-f]{6}$/i.test(o.accent)) o.accent = DEFAULTS.accent;
  o.scale = Math.min(160, Math.max(70, +o.scale || 100));
  o.units = o.units === "mi" ? "mi" : "km";
  o.time = o.time === "utc" ? "utc" : "local";
  o.clock = ["12", "24"].includes(o.clock) ? o.clock : "auto";
  o.refresh = [5, 10, 15, 30, 60].includes(+o.refresh) ? +o.refresh : 10;
  o.hidden = (Array.isArray(o.hidden) ? o.hidden : []).filter((k) => ALL_PANELS.some((p) => p[0] === k));
  o.kiosk.secs = Math.min(600, Math.max(8, +o.kiosk.secs || 20));
  o.kiosk.hold = ALL_PANELS.some((p) => p[0] === o.kiosk.hold) ? o.kiosk.hold : "";
  o.kiosk.cycle = o.kiosk.cycle !== false;
  o.kiosk.slides = (Array.isArray(o.kiosk.slides) ? o.kiosk.slides : []).filter((k) => ALL_PANELS.some((p) => p[0] === k));
  if (!o.kiosk.slides.length) o.kiosk.slides = clone(DEFAULTS.kiosk.slides);
  o.anonymize = o.anonymize !== false;
  o.credit = o.credit !== false;
  o.plain = ["wall", "all"].includes(o.plain) ? o.plain : "off";
  o.range = D.RANGE_H.includes(+o.range) ? +o.range : 168;
  const str = (v, n) => String(v == null ? "" : v).slice(0, n);
  const id = (v) => str(v, 40).replace(/[^\w-]/g, "");
  o.configs = (Array.isArray(o.configs) ? o.configs : []).filter((c) => c && c.id).slice(0, 200).map((c) => ({
    id: id(c.id), call: D.cleanCall(c.call), name: str(c.name, 60).trim() || "Unnamed", antenna: str(c.antenna, 160), height: str(c.height, 80), feedline: str(c.feedline, 160),
    feedLen: str(c.feedLen, 80), power: +c.power > 0 && +c.power < 2000 ? +c.power : null, rig: str(c.rig, 160), notes: str(c.notes, 1000),
  }));
  const cfgIds = new Set(o.configs.map((c) => c.id));
  o.experiments = (Array.isArray(o.experiments) ? o.experiments : []).filter((x) => x && x.id).slice(0, 200).map((x) => ({
    id: id(x.id), name: str(x.name, 80).trim() || "Experiment", call: D.cleanCall(x.call), callB: D.cleanCall(x.callB), design: x.design === "pair" ? "pair" : "seq",
    cfgA: cfgIds.has(x.cfgA) ? x.cfgA : "", cfgB: cfgIds.has(x.cfgB) ? x.cfgB : "",
    segments: (Array.isArray(x.segments) ? x.segments : []).filter((g) => g && +g.start > 0).slice(0, 200).map((g) => ({ cfg: g.cfg === "B" ? "B" : "A", start: Math.floor(+g.start), end: +g.end > +g.start ? Math.floor(+g.end) : null })),
    bands: (Array.isArray(x.bands) ? x.bands : []).map(Number).filter((b) => Number.isInteger(b) && b > -2 && b < 1300).slice(0, 20),
    ref: { auto: !(x.ref && x.ref.auto === false), calls: ((x.ref && x.ref.calls) || []).map(D.cleanCall).filter(D.validCall).slice(0, 10) },
    notes: str(x.notes, 2000), created: +x.created || 0,
  })).filter((x) => D.validCall(x.call));
  o.events = (Array.isArray(o.events) ? o.events : []).filter((e) => e && +e.t > 0).slice(-2000).map((e) => ({
    id: id(e.id) || "e" + Math.floor(+e.t), call: D.cleanCall(e.call), t: Math.floor(+e.t), kind: ["antenna", "feedline", "transmitter", "power", "other"].includes(e.kind) ? e.kind : "other", text: str(e.text, 160),
  }));
  return o;
}
let S = readSaved() || clone(DEFAULTS);
let saved = !!readSaved();
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); saved = true; } catch (e) {} }

// A shared link (?call=K1ABC,W5KV) shows those stations without changing your own setup.
const URLQ = new URLSearchParams(location.search);
let shared = null;
// Demo mode: a simulated station, for exploring Hearsay without a callsign. Nothing about it is saved.
let demo = URLQ.get("demo") === "1";
let demoBundle = null;
const DEMO_STATION = { call: DEMO.DEMO_CALL, label: "", grid: DEMO.HOME.grid };
{
  const calls = (URLQ.get("call") || URLQ.get("calls") || "").split(/[,\s]+/).map(D.cleanCall).filter(D.validCall).slice(0, 6);
  if (calls.length) {
    const mine = S.stations.map((s) => s.call).join(",");
    if (calls.join(",") !== mine) shared = calls.map((call) => S.stations.find((s) => s.call === call) || { call, label: "", grid: "" });
  }
  // Look and wall-display settings can ride along in a link, so a Pi can be set up with no keyboard.
  for (const k of ["theme", "units", "time", "scale", "clock", "plain", "range"]) if (URLQ.has(k)) S[k] = URLQ.get(k);
  if (URLQ.has("credit")) S.credit = URLQ.get("credit") !== "0";
  if (URLQ.has("hold")) S.kiosk.hold = URLQ.get("hold");
  if (URLQ.has("accent")) S.accent = "#" + URLQ.get("accent").replace(/^#/, "");
  if (URLQ.has("secs")) S.kiosk.secs = +URLQ.get("secs");
  if (URLQ.has("slides")) S.kiosk.slides = URLQ.get("slides").split(",");
  if (URLQ.has("hide")) S.hidden = URLQ.get("hide").split(",");
  S = sanitize(S);
}
const stations = () => (demo ? [DEMO_STATION] : shared || S.stations);
// What the Experiments page and the chart flags read: the demo's sample setup, or your own.
const xstate = () => (demo ? demoBundle || (demoBundle = DEMO.demoSetup()) : S);
HOOKS.events = (call) => eventsFrom(xstate(), call);
globalThis.HEARSAY_HOME = (c) => D.homeOf(c);
globalThis.HEARSAY_TOURS = true;
const ep = (call) => "hs:main?call=" + call + "&range=" + S.range;
const more = (call) => "hs:more?call=" + call + "&range=" + S.range;

D.configure({
  stations: () => stations().map((s) => s.call),
  gridFor: (c) => (stations().find((s) => s.call === c) || {}).grid || "",
  onGrid: () => {},
  anonymize: () => S.anonymize,
});
registerSource("hs:", D.handle);

/* ---------------- look and feel ---------------- */
function applyLook() {
  const r = document.documentElement;
  r.dataset.theme = S.theme;
  r.style.setProperty("--hs-accent", S.accent);
  r.style.setProperty("--hs-scale", S.scale / 100);
  PREF.utc = S.time === "utc";
  PREF.hour12 = S.clock === "auto" ? undefined : S.clock === "12";
  PREF.miles = S.units === "mi";
  RANGE.h = S.range;
  r.classList.toggle("hs-plain-all", S.plain === "all");
  r.classList.toggle("hs-plain-wall", S.plain === "wall");
  const by = $(".hs-by");
  if (by) by.hidden = !S.credit;
  if (K) requestAnimationFrame(fit);
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.content = { night: "#0a0f22", black: "#000000", ocean: "#061a24", ember: "#170c0b", contrast: "#000000" }[S.theme];
}

// Text the dashboards write that depends on display settings (miles, UTC). Applied to every
// node as it appears, so tooltips and hover details are covered too.
const NUM = "(\\d{1,3}(?:[,.\\u00a0\\u202f]\\d{3})+|\\d+(?:[.,]\\d+)?)";
const KM_RE = new RegExp("(~)?" + NUM + "(k)?(\\u2013" + NUM + ")?(k)?\\s?km\\b", "g");
function toNum(s) {
  if (/^\d{1,3}([,.  ]\d{3})+$/.test(s)) return +s.replace(/[^\d]/g, "");
  return +s.replace(",", ".");
}
const fmtN = (n, d = 0) => n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
function miText(kmVal, k) {
  const mi = kmVal * 0.621371;
  if (k || mi >= 10000) return fmtN(mi / 1000, mi < 10000 ? 1 : 0) + "k";
  return fmtN(mi >= 100 ? Math.round(mi / 10) * 10 : Math.round(mi));
}
function fixText(s) {
  let t = s;
  if (S.units === "mi" && /km\b/.test(t)) {
    t = t.replace(KM_RE, (m, tilde, a, k1, range, b, k2) => {
      const A = toNum(a) * (k1 ? 1000 : 1);
      let out = (tilde || "") + miText(A, k1);
      if (range) out += "–" + miText(toNum(b) * (k2 ? 1000 : 1), k2);
      return out + " mi";
    });
    if (t.trim() === "km") t = t.replace("km", "mi");
  }
  t = t.replace("builds up as the site collects it", "builds up as Hearsay collects it in this browser");
  if (S.time === "utc") t = t.replace(/your local time/g, "UTC").replace(/in your local time/g, "in UTC");
  return t;
}
function fixNode(root) {
  if (root.nodeType === 3) { const v = fixText(root.nodeValue); if (v !== root.nodeValue) root.nodeValue = v; return; }
  if (root.nodeType !== 1) return;
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) { const v = fixText(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
  tagPanels(root);
}
function tagPanels(root) {
  const secs = root.matches && root.matches("section.wd-panel") ? [root] : $$("section.wd-panel", root);
  for (const s of secs) {
    const t = s.querySelector("h3");
    if (!t) continue;
    const k = panelKey(t.textContent);
    if (k) s.dataset.hs = k;
    s.hidden = !!k && S.hidden.includes(k) && !document.documentElement.classList.contains("hs-kiosk");
  }
}
const mo = new MutationObserver((list) => {
  for (const m of list) {
    if (m.type === "characterData") fixNode(m.target);
    else m.addedNodes.forEach(fixNode);
  }
});

/* ---------------- layout ---------------- */
const app = $("#app");
let main, tabsNav, clockEl, toastEl;
const roots = new Map(); // id -> { el, timer, started }
let current = null;

function shell() {
  app.textContent = "";
  roots.forEach((r) => clearInterval(r.timer));
  roots.clear();
  current = null;
  tabsNav = h("nav", { cls: "hs-tabs", role: "tablist", "aria-label": "Stations" });
  clockEl = h("div", { cls: "hs-clock", "aria-label": "Clock" });
  const top = h("header", { cls: "hs-top" }, [
    h("a", { cls: "hs-brand", href: "./", "aria-label": "Hearsay home", onclick: (e) => { if (!saved && !shared) return; e.preventDefault(); show(firstId()); } }, [h("span", { cls: "hs-logo", html: logo() }), h("span", { text: "Hearsay" })]),
    h("a", { cls: "hs-by", href: W5KV, target: "_blank", rel: "noopener", title: "Hearsay is made by W5KV. You can hide this link in Settings.", text: "by W5KV", hidden: !S.credit }),
    tabsNav,
    h("div", { cls: "hs-actions" }, [
      rangeSeg(),
      clockEl,
      iconBtn("tv", "Wall display", () => startKiosk()),
      iconBtn("share", "Copy a link to this view", share),
      iconBtn("dl", "Export a report", (e) => exportMenu(e.currentTarget)),
      iconBtn("help", "Guided tours", (e) => helpMenu(e.currentTarget)),
      iconBtn("gear", "Settings", openSettings),
    ]),
  ]);
  main = h("main", { cls: "hs-main", id: "hs-main" });
  toastEl = h("div", { cls: "hs-toast", role: "status", "aria-live": "polite" });
  app.append(top);
  if (demo) app.append(demoBanner());
  else if (shared) app.append(sharedBanner());
  app.append(main, h("footer", { cls: "hs-foot" }, [
    "Hearsay " + VERSION + " · spots from ", h("a", { href: "https://wspr.live/", target: "_blank", rel: "noopener", text: "wspr.live" }),
    " (wsprnet.org data) · space weather from ", h("a", { href: "https://www.swpc.noaa.gov/", target: "_blank", rel: "noopener", text: "NOAA SWPC" }),
    " · everything runs in your browser; your settings stay on this device.",
  ]), toastEl);
  mo.disconnect();
  mo.observe(main, { childList: true, subtree: true, characterData: true });
  buildTabs();
  tickClock();
}
const RANGE_SHORT = { 24: "24h", 72: "3d", 168: "7d", 336: "14d", 720: "30d" };
let rangeEl = null;
function rangeSeg() {
  rangeEl = h("div", { cls: "hs-range", role: "radiogroup", "aria-label": "Time range" }, RANGES.map(([v, t]) =>
    h("button", { type: "button", role: "radio", "aria-checked": S.range === v ? "true" : "false", title: "Show the last " + t, "aria-label": "Last " + t, text: RANGE_SHORT[v], onclick: () => setRange(v) })));
  return rangeEl;
}
function setRange(v) {
  if (S.range === v) return;
  S.range = v; RANGE.h = v; save();
  if (rangeEl) $$("button", rangeEl).forEach((b, i) => b.setAttribute("aria-checked", RANGES[i][0] === v ? "true" : "false"));
  roots.forEach((r, id) => {
    if (r.root) { const call = id.slice(2); r.root.setAttribute("data-endpoint", ep(call)); r.root.setAttribute("data-more", more(call)); }
    if (id === "cmp") r.dirty = true;
  });
  redrawAll();
  toast("Showing the last " + RANGES.find((x) => x[0] === v)[1] + (v > 168 ? ". Longer ranges take a little longer to load." : "."));
}
function iconBtn(icon, label, fn) {
  return h("button", { type: "button", cls: "hs-icon", title: label, "aria-label": label, onclick: fn, html: ICON[icon] });
}
function sharedBanner() {
  const calls = shared.map((s) => s.call).join(", ");
  return h("div", { cls: "hs-banner" }, [
    h("span", { text: "Viewing " + calls + " from a shared link. Your own setup is unchanged." }),
    h("button", { type: "button", cls: "hs-btn", text: S.stations.length ? "Add to my stations" : "Make this my setup", onclick: () => {
      for (const s of shared) if (!S.stations.some((x) => x.call === s.call)) S.stations.push(s);
      S.stations = S.stations.slice(0, 6);
      save(); shared = null;
      history.replaceState(null, "", location.pathname + location.hash);
      shell(); show(firstId());
      toast("Saved. Open settings to change labels or colors.");
    } }),
  ]);
}

function demoBanner() {
  return h("div", { cls: "hs-banner hs-demo" }, [
    h("span", { text: "You're exploring a demo station. Its spots are simulated in your browser, so nothing here is a real operator's data." }),
    h("button", { type: "button", cls: "hs-btn", text: "Take the tour", onclick: () => runTour("dashboard") }),
    h("button", { type: "button", cls: "hs-btn hs-primary", text: S.stations.length ? "Back to my stations" : "Use my callsign", onclick: exitDemo }),
  ]);
}
function enterDemo() {
  demo = true; demoBundle = null; shared = null;
  try { history.replaceState(null, "", location.pathname + "?demo=1"); } catch (e) {}
  applyLook(); shell(); show(firstId());
  let seen = false; try { seen = !!localStorage.getItem("hs-toured"); localStorage.setItem("hs-toured", "1"); } catch (e) {}
  if (!seen) setTimeout(() => runTour("dashboard"), 900);
}
function exitDemo() {
  demo = false; demoBundle = null; stopTour();
  try { history.replaceState(null, "", location.pathname); } catch (e) {}
  if (!S.stations.length) { roots.clear(); setup(); return; }
  shell(); show(firstId());
}

const firstId = () => (stations()[0] ? "s:" + stations()[0].call : null);
function buildTabs() {
  tabsNav.textContent = "";
  const list = stations();
  for (const s of list) tabsNav.append(h("button", { type: "button", role: "tab", "data-id": "s:" + s.call, text: s.call, title: s.label || s.call, onclick: () => show("s:" + s.call, true) }));
  if (list.length >= 2) tabsNav.append(h("button", { type: "button", role: "tab", "data-id": "cmp", text: "Side by side", onclick: () => show("cmp", true) }));
  tabsNav.append(h("button", { type: "button", role: "tab", "data-id": "exp", text: "Experiments", title: "Antenna and station experiments, and your station log", onclick: () => show("exp", true) }));
  tabsNav.hidden = false;
}
// The Experiments page talks to the rest of the app through this.
let xview = null;
const xapp = {
  state: xstate,
  readOnly: () => demo,
  save: () => { if (!demo) save(); },
  changed: () => redrawAll(),
  toast: (m) => toast(m),
  stations: () => stations(),
  getExperiment: (x, pw) => D.getExperiment(x, pw),
  getSolar: () => D.getSolar(),
  homeOf: (c) => D.homeOf(c),
  tour: (n) => runTour(n),
};

function paneFor(id) {
  if (roots.has(id)) return roots.get(id);
  let rec;
  if (id === "exp") {
    xview = experimentsView(xapp);
    rec = { el: h("div", { cls: "hs-pane hs-exp" }, xview.el), started: false, start: () => xview.show("list") };
  } else if (id === "cmp") {
    const list = stations();
    let pair = [list[0].call, list[1].call];
    const wrap = h("div", { cls: "hs-pane" });
    const pick = (i) => h("select", { "aria-label": i ? "Second station" : "First station", onchange: (e) => { pair[i] = e.target.value; draw(); } },
      list.map((s) => h("option", { value: s.call, text: s.call, selected: pair[i] === s.call ? "selected" : null })));
    if (list.length > 2) wrap.append(h("div", { cls: "hs-pairpick" }, ["Compare ", pick(0), " with ", pick(1)]));
    const host = h("div");
    wrap.append(host);
    const draw = () => {
      host.textContent = "";
      if (pair[0] === pair[1]) { host.append(h("p", { cls: "hs-note", text: "Pick two different stations." })); return; }
      const r = h("div", { cls: "w5kv-wspr w5kv-wspr-compare", "data-calls": pair.join(","), "data-main": "hs:main?call=__CALL__&range=" + S.range, "data-more": "hs:more?call=__CALL__&range=" + S.range }, "Loading comparison…");
      host.append(r);
      initCompare(r);
    };
    rec = { el: wrap, start: draw, started: false };
  } else {
    const call = id.slice(2), st = stations().find((s) => s.call === call) || { call };
    const r = h("div", { cls: "w5kv-wspr", "data-endpoint": ep(call), "data-more": more(call), "data-title": st.label || "" }, "Loading WSPR data for " + call + "…");
    rec = { el: h("div", { cls: "hs-pane" }, r), root: r, started: false, start: () => {
      load(r);
      clearInterval(rec.timer);
      rec.timer = setInterval(() => { if (!document.hidden && current === id) load(r); }, S.refresh * 60000);
    } };
  }
  roots.set(id, rec);
  main.append(rec.el);
  return rec;
}

function show(id, remember) {
  if (!id) return;
  if (id === "cmp" && stations().length < 2) id = firstId();
  if (id !== "cmp" && id !== "exp" && !stations().some((s) => "s:" + s.call === id)) id = firstId();
  current = id;
  const rec = paneFor(id);
  roots.forEach((r, k) => { r.el.hidden = k !== id; });
  $$("button", tabsNav).forEach((b) => { const on = b.dataset.id === id; b.classList.toggle("on", on); b.setAttribute("aria-selected", on ? "true" : "false"); });
  document.documentElement.classList.toggle("hs-on-exp", id === "exp");
  if (!rec.started) { rec.started = true; rec.start(); }
  else if (rec.dirty) { rec.dirty = false; rec.start(); }
  else if (rec.root && rec.lastLoad && Date.now() - rec.lastLoad > S.refresh * 60000) load(rec.root);
  rec.lastLoad = Date.now();
  if (remember) { try { history.replaceState(null, "", location.pathname + location.search + "#" + (id === "cmp" ? "compare" : id === "exp" ? "experiments" : id.slice(2).toLowerCase())); } catch (e) {} }
  window.dispatchEvent(new Event("resize"));
}
function idFromHash() {
  const hsh = decodeURIComponent((location.hash || "").slice(1)).toUpperCase();
  if (hsh === "COMPARE") return "cmp";
  if (hsh === "EXPERIMENTS") return "exp";
  return stations().some((s) => s.call === hsh) ? "s:" + hsh : null;
}

// Re-draw every dashboard (after a units / time / theme change). Data is cached, so this is quick.
function redrawAll() {
  roots.forEach((r, id) => {
    if (!r.started) return;
    if (r.root) load(r.root);
    else if (id === "cmp") { if (current === "cmp") r.start(); else r.dirty = true; }
  });
}

function tickClock() {
  const d = new Date();
  const o = { hour: "numeric", minute: "2-digit" };
  if (S.clock !== "auto") o.hour12 = S.clock === "12";
  // UTC reads as 24-hour unless 12-hour is chosen, the way most hams log it
  const utc = d.toLocaleTimeString(undefined, Object.assign({ timeZone: "UTC" }, o, S.clock === "12" ? null : { hour12: false, hour: "2-digit" }));
  const loc = d.toLocaleTimeString(undefined, o);
  if (K) { const kc = $(".hs-kclock", K.bar); kc.textContent = ""; kc.append(h("b", { text: utc }), " UTC  ", h("b", { text: loc }), " local"); }
  if (!clockEl) return;
  clockEl.textContent = "";
  clockEl.append(h("span", null, [h("b", { text: utc }), " UTC"]), h("span", { cls: "hs-loc" }, [h("b", { text: loc }), " local"]));
}
setInterval(tickClock, 15000);

function toast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add("on");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => toastEl.classList.remove("on"), 3500);
}
function shareLink() {
  const u = new URL(location.href);
  u.search = ""; u.hash = "";
  if (demo) u.searchParams.set("demo", "1");
  else u.searchParams.set("call", stations().map((s) => s.call).join(","));
  if (S.range !== 168) u.searchParams.set("range", S.range);
  return u.toString();
}

/* ---------------- menus: export and guided tours ---------------- */
let menuEl = null;
function closeMenu() {
  if (!menuEl) return;
  menuEl.remove(); menuEl = null;
  document.removeEventListener("pointerdown", menuOutside, true);
  document.removeEventListener("keydown", menuKey);
}
function menuOutside(e) { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }
function menuKey(e) { if (e.key === "Escape") closeMenu(); }
function menu(anchor, title, items) {
  const again = menuEl && menuEl.dataset.for === title;
  closeMenu();
  if (again) return;
  menuEl = h("div", { cls: "hs-menu", role: "menu", "aria-label": title, "data-for": title }, [h("div", { cls: "hs-menu-t", text: title })].concat(items.map((it) =>
    it.sep ? h("hr") : it.note ? h("p", { cls: "hs-menu-note", text: it.note })
      : h("button", { type: "button", role: "menuitem", onclick: () => { closeMenu(); it.fn(); } }, [h("b", { text: it.t }), it.s ? h("small", { text: it.s }) : null]))));
  document.body.append(menuEl);
  const r = anchor.getBoundingClientRect();
  menuEl.style.top = Math.round(r.bottom + 8) + "px";
  menuEl.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + "px";
  setTimeout(() => { document.addEventListener("pointerdown", menuOutside, true); document.addEventListener("keydown", menuKey); const b = $("button", menuEl); if (b) b.focus(); }, 0);
}
function exportMenu(anchor) {
  const rec = roots.get(current), root = rec && rec.root;
  const rangeTxt = S.range === 24 ? "last 24 hours" : "last " + S.range / 24 + " days";
  let items;
  if (current === "exp") items = [{ note: "Open an experiment's report: it has its own image, PDF and CSV buttons." }];
  else if (current === "cmp") items = [{ note: "Pick one station's tab to export its report." }];
  else if (!root || !root._p) items = [{ note: "Still loading. Try again in a moment." }];
  else items = [
    { t: "Station report as an image", s: "PNG: summary, health, bands, map and top listeners", fn: () => doExport("png") },
    { t: "Station report as a PDF", s: "The same on Letter-size pages, for printing or a club newsletter", fn: () => doExport("pdf") },
    { t: "Spots by receiver (CSV)", s: "Every station that heard " + root._p.call + ", " + rangeTxt, fn: () => doExport("csv") },
  ];
  menu(anchor, "Export a report", items);
}
async function doExport(kind) {
  const rec = roots.get(current), root = rec && rec.root;
  if (!root || !root._p) return;
  const p = root._p;
  if (kind === "csv") { exportStation("csv", p, {}); return; }
  toast("Making the report\u2026");
  const base = root.getAttribute("data-more");
  const [hl, wk] = await Promise.all([loadPart(root, base, "health").catch(() => null), loadPart(root, base, "week").catch(() => null)]);
  let health = null;
  try { health = hl ? healthChecks(hl, { p, now: p.server_time || Math.floor(Date.now() / 1000) }).checks : null; } catch (e) {}
  try { exportStation(kind, p, { health, week: wk && wk.data, countries: root._countries }); toast("Saved " + (kind === "pdf" ? "a PDF" : "an image") + " of the " + p.call + " report."); }
  catch (e) { toast("Couldn't make the report: " + (e.message || e)); }
}
function helpMenu(anchor) {
  menu(anchor, "Guided tours", [
    { t: "The dashboard", s: "Last heard, time range, map views, station health", fn: () => runTour("dashboard") },
    { t: "Propagation charts", s: "Reach by hour, regions, greyline, skip zone", fn: () => runTour("propagation") },
    { t: "Station charts", s: "Signal per watt, nearby stations, frequency and drift", fn: () => runTour("station") },
    { t: "Long-term charts", s: "Records, a year on the air, space weather", fn: () => runTour("longterm") },
    { t: "Experiment reports", s: "How Hearsay compares two configurations", fn: () => runTour("experiments") },
    demo ? null : { sep: true },
    demo ? null : { t: "Explore the demo station", s: "Simulated spots and a sample antenna experiment", fn: enterDemo },
    { note: "In a tour, the arrow keys step back and forth and Esc closes it." },
  ].filter(Boolean));
}

/* ---------------- tours ---------------- */
function stationPane() { if (!current || current === "cmp" || current === "exp") show(firstId(), true); }
const inPane = (sel) => () => { const r = roots.get(current); return r && r.el.querySelector(sel); };
const sub = (i) => () => {
  stationPane();
  const r = roots.get(current), b = r && r.root && r.root.querySelectorAll(".wd-subtab")[i];
  if (b && !b.classList.contains("on")) b.click();
};
const panelSel = (k) => inPane('section.wd-panel[data-hs="' + k + '"]');
function tourSteps(name) {
  if (name === "dashboard") return [
    { before: stationPane, el: inPane(".wd-live"), title: "Heard recently, not \u201con the air\u201d", text: "When a receiver last reported your beacon. A spot proves you were heard at that moment, not that you're transmitting now: reports arrive a few minutes late, and many beacons skip cycles or hop bands. Hearsay compares the gap with how often you're usually heard and says \u201cNot heard for\u2026\u201d when you're overdue. Hover it for the reasoning." },
    { el: ".hs-range", title: "Time range", text: "How much history the dashboard covers, from the last 24 hours to 30 days. The map, tiles and most charts follow it. The records and the year on the air always cover 12 months." },
    { el: inPane(".wd-tiles"), title: "At a glance", text: "Totals for the time range: spots, different receivers, countries, the farthest station and the bands in use." },
    { el: inPane(".wd-mapctl"), title: "Three ways to see the map", text: "Globe or flat (the flat map is centered on you, so each line is a true beam heading). Paths shows every station. Density groups crowded areas such as Europe and the eastern US into numbered circles that split apart as you zoom in. Consistency colors grid squares by how reliably they hear you, not how often." },
    { el: inPane("section.wd-health"), title: "Station health", text: "The last 24 hours against the two weeks before: fewer reports, regions that usually hear you going quiet, a weaker signal per watt, drift or a frequency jump, a band that's stopped. Bad conditions cause these too, so check the solar numbers and the nearby-stations chart before climbing the tower." },
    { el: inPane(".wd-chips"), title: "Pick a band", text: "Filter the map and every chart below to one band, or show them all." },
    { el: inPane(".wd-subtabs"), title: "Deeper analysis", text: "Four groups of charts: right now, propagation, your station and the long term. The other tours explain the harder ones." },
    { el: '.hs-tabs [data-id="exp"]', title: "Experiments", text: "Record your station configurations and compare them fairly: did the new antenna really help? The station log flags each change on your charts." },
    { el: '.hs-actions [aria-label="Export a report"]', title: "Share it", text: "Save a station report as an image or a PDF for your club, or every receiver's spots as CSV." },
  ];
  if (name === "propagation") return [
    { before: sub(1), el: panelSel("reach"), title: "How far each band reaches, by hour", text: "Each cell is the farthest station that heard that band at that hour of the day, over the time range. Bright means very long paths, dark means local only, empty means nothing. Read along a row to see when a band stretches out, and down the outlined column to see which band reaches farthest now." },
    { el: panelSel("where"), title: "Where a band goes, by hour", text: "One row per region, one column per hour. Each row is scaled to its own best hour, so a region with few receivers still shows when it opens. It answers \u201cwhen should I expect Japan on 20 m?\u201d. Pick a band at the top of the section to switch." },
    { el: panelSel("grey"), title: "Daylight, darkness or greyline?", text: "Each row is a range of distances, split by where the sun was at both ends of each path. If the long-distance rows have much more greyline than the short ones, the greyline is carrying your DX." },
    { el: panelSel("skip"), title: "Skip zone", text: "Spots by distance, colored by whether the sun was up at your end. A gap close in that fills further out is the skip zone, where the signal passes over those stations' heads. It changes between day and night as the band's angle and absorption change." },
    { el: panelSel("hourdist"), title: "Distance by hour of day", text: "Every spot placed by the hour it was heard and how far away, brighter where there are more. Look for the DX that appears at night or around dawn, and the nearby spots that come and go with the sun." },
    { el: panelSel("rose"), title: "Where the signal lands", text: "Spots by compass direction from you. With a directional antenna this is its pattern as the world heard it; with an omnidirectional one it mostly shows where the receivers are." },
  ];
  if (name === "station") return [
    { before: sub(2), el: panelSel("perwatt"), title: "Signal per watt", text: "Every report scaled to 1 W (SNR minus your power in dBm, plus 30), so different power levels compare fairly. The dot is the median and the line runs to the strongest 10%. A band sitting well left of the others is worth a look at that band's antenna or match." },
    { el: panelSel("nb"), title: "Compared with nearby stations", text: "The fairest comparison WSPR allows: each time one receiver heard you and a beacon within about 160 km in the same 2-minute cycle, the two SNRs per watt are compared. Propagation was nearly the same for both, so green really means your station is louder." },
    { el: panelSel("freq"), title: "Frequency and drift", text: "Each dot is an hour's median frequency. Moving around the 200 Hz window is normal for some beacons. Drift is the health check: receivers report it when your frequency moves during a transmission, often from heat or a weak supply, and it should be near zero. Flags mark entries from your station log." },
    { el: panelSel("top"), title: "Top listeners", text: "Who heard you most, from farthest away, and loudest." },
  ];
  if (name === "longterm") return [
    { before: sub(3), el: panelSel("records"), title: "Records", text: "The farthest station on each band over 12 months and the best signals from 10,000 km and beyond. A record needs at least two spots, so one-off false decodes don't count." },
    { el: panelSel("year"), title: "A year on the air", text: "The calendar shows how many stations heard you each day; the chart under it adds solar flux. Flags mark your station log, so you can see whether a change moved the line." },
    { el: panelSel("space"), title: "Space weather", text: "Solar flux and sunspots usually lift the higher bands; a high A index or a big flare can knock them down for hours or days." },
    { el: panelSel("flux"), title: "Reach and solar flux", text: "Each dot is a day. r near 0 means solar flux isn't what's driving your results; nearer 1 means it is." },
  ];
  if (name === "experiments") {
    const open = () => {
      show("exp", true);
      const xs = xstate().experiments || [];
      if (xs.length && !(xview && xview.route() === "report")) xview.show("report", xs[0].id);
    };
    if (!(xstate().experiments || []).length) return [
      { before: () => { show("exp", true); xview.show("list"); }, el: ".xp-head", title: "Experiments", text: "Record two configurations of your station, run them in turn or on two callsigns at once, and Hearsay compares them fairly. You don't have an experiment yet; the demo station has a sample you can look through." },
      { el: ".xp-tips", title: "Getting a fair result", text: "Change one thing at a time, alternate A and B a few times, and give each a couple of days. These notes explain why." },
      { el: ".xp-actions", title: "Start one", text: "New experiment walks you through it. Configurations and the station log are here too." },
    ];
    return [
      { before: open, el: ".xr-cards", wait: 8000, title: "Two configurations", text: "What was compared. The big number is each one's median signal at 1 W over the receivers that heard both, so the two numbers are directly comparable." },
      { before: open, el: ".xr-verdict", wait: 30000, title: "The verdict", text: "The result in plain words, with a 90% range: when the whole range sits on one side of zero, the difference is real. It also says where the result depends on distance or region, and whether the bands were tipping the scales." },
      { el: ".xr-toggle", title: "Which way round", text: "Show the differences as B compared with A or the other way round, for example the old antenna against the new one." },
      { el: ".xr-tiles", title: "How it was measured", text: "Matched receivers: only receivers that heard both, on the same band, in the same 3-hour block of the day. Reference beacons: nearby beacons heard by the same receiver in the same 2-minute cycle; if you gained on them from A to B, the gain is yours and not the bands'. When the two figures differ, propagation changed between the periods." },
      { el: ".xr-dist", title: "By distance", text: "Distance stands in for take-off angle. A ground-mounted vertical often loses close in and wins far out; a high horizontal antenna can do the opposite. This chart usually says more than the single number." },
      { el: ".xr-map", title: "Where each one wins", text: "Every receiver that heard both, colored by the one it heard louder." },
      { el: ".xr-ref", title: "Reference beacons", text: "How far ahead of (or behind) each nearby beacon you were with A, and then with B. The bands affect you and them alike, so the change is down to your station." },
      { el: ".xr-reach", title: "Reach and volume", text: "Spots per hour, receivers and farthest distance for each. Handy, but these swing with the bands, so lean on the matched comparisons above." },
      { el: ".xr-export", title: "Share the report", text: "An image or PDF for your club, or the matched data as CSV for your own analysis." },
    ];
  }
  return [];
}
const TOUR_NAMES = { dashboard: "The dashboard", propagation: "Propagation charts", station: "Station charts", longterm: "Long-term charts", experiments: "Experiment reports" };
function runTour(name) {
  closeMenu();
  if (K) stopKiosk();
  if (name !== "experiments") stationPane();
  startTour(TOUR_NAMES[name] || "Tour", tourSteps(name));
}
function share() {
  const link = shareLink();
  const done = () => toast("Link copied: " + link);
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(link).then(done, () => prompt_(link));
  else prompt_(link);
}
function prompt_(link) { toast("Copy this link: " + link); }


/* ---------------- first run ---------------- */
function setup() {
  app.textContent = "";
  roots.clear();
  const call = h("input", { id: "hs-call", type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "e.g. K1ABC", maxlength: "15", required: true, "aria-describedby": "hs-call-help" });
  const call2 = h("input", { id: "hs-call2", type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "optional", maxlength: "15" });
  const msg = h("p", { cls: "hs-msg", role: "status", "aria-live": "polite" });
  const go = h("button", { type: "submit", cls: "hs-btn hs-primary", text: "Show who heard me" });
  const form = h("form", { cls: "hs-setup-form", onsubmit: async (e) => {
    e.preventDefault();
    const a = D.cleanCall(call.value), b = D.cleanCall(call2.value);
    if (!D.validCall(a)) { msg.textContent = "That doesn't look like a callsign. Use letters, numbers and / only."; call.focus(); return; }
    if (b && !D.validCall(b)) { msg.textContent = "The second callsign doesn't look right."; call2.focus(); return; }
    go.disabled = true; msg.textContent = "Checking wspr.live for " + a + "…";
    let info = null;
    try { info = await D.probe(a); } catch (err) { info = null; }
    const st = [{ call: a, label: "", grid: info && D.validGrid(info.grid) ? info.grid : "" }];
    if (b && b !== a) st.push({ call: b, label: "", grid: "" });
    if (info && !info.spots && !form.dataset.ok) {
      msg.textContent = info.heard
        ? a + " hasn't been heard transmitting this week, but it did report " + info.heard.toLocaleString() + " spots as a receiver. Hearsay is built around a transmitting beacon. Press the button again to continue anyway."
        : "No spots for " + a + " in the last 7 days. Check the callsign as it's sent on the air (with any /P or prefix). Press the button again to continue anyway.";
      form.dataset.ok = "1"; go.disabled = false; return;
    }
    if (!info) msg.textContent = "Couldn't reach wspr.live just now; setting up anyway.";
    S.stations = st;
    save();
    start();
    if (info && info.spots) toast(a + ": " + info.spots.toLocaleString() + " spots this week" + (info.grid ? ", grid " + info.grid : "") + ". Open settings to change colors, units and more.");
  } }, [
    h("label", { for: "hs-call", text: "Your callsign" }), call,
    h("p", { id: "hs-call-help", cls: "hs-help", text: "Exactly as your beacon sends it." }),
    h("label", { for: "hs-call2", text: "A second station to compare (optional)" }), call2,
    go, msg,
  ]);
  app.append(h("div", { cls: "hs-setup" }, [
    h("div", { cls: "hs-setup-card" }, [
      h("div", { cls: "hs-setup-logo", html: logo() }),
      h("h1", { text: "Hearsay" }),
      h("p", { cls: "hs-tag", text: "Who heard your WSPR beacon, and where." }),
      form,
      h("div", { cls: "hs-or" }, [h("span", { text: "or" })]),
      h("button", { type: "button", cls: "hs-btn hs-demo-btn", text: "Explore a demo station first", onclick: enterDemo }),
      h("p", { cls: "hs-help", text: "Simulated spots, a sample antenna experiment and guided tours. No callsign needed." }),
      h("details", { cls: "hs-privacy" }, [
        h("summary", { text: "What does this connect to?" }),
        h("p", { text: "Your browser asks wspr.live for the public WSPR spots of the callsigns you enter, and NOAA's Space Weather Prediction Center for solar data. There's no account and no Hearsay server: your callsign and settings are saved only in this browser." }),
      ]),
    ]),
  ]));
  setTimeout(() => call.focus(), 50);
}

/* ---------------- settings sheet ---------------- */
let dlg;
function openSettings() {
  if (dlg) dlg.remove();
  dlg = h("dialog", { cls: "hs-sheet", "aria-labelledby": "hs-set-title" });
  const body = h("div", { cls: "hs-sheet-body" });
  dlg.append(h("div", { cls: "hs-sheet-head" }, [h("h2", { id: "hs-set-title", text: "Settings" }), iconBtn("x", "Close settings", () => dlg.close())]), body);
  const sec = (title, kids, note) => h("section", { cls: "hs-set" }, [h("h3", { text: title }), note ? h("p", { cls: "hs-help", text: note }) : null].concat(kids));
  const changed = (what) => {
    save(); applyLook();
    if (what === "stations") { shared = null; shell(); show(idFromHash() || firstId()); }
    else if (what === "redraw") redrawAll();
    else if (what === "panels") tagPanels(main);
    else if (what === "refresh") roots.forEach((r) => { if (r.started && r.root) r.start(); });
  };

  // Stations
  const list = h("div", { cls: "hs-stlist" });
  const drawList = () => {
    list.textContent = "";
    S.stations.forEach((s, i) => {
      list.append(h("div", { cls: "hs-st" }, [
        h("input", { type: "text", value: s.call, "aria-label": "Callsign " + (i + 1), maxlength: "15", autocapitalize: "characters", spellcheck: "false", onchange: (e) => {
          const c = D.cleanCall(e.target.value);
          if (!D.validCall(c)) { e.target.value = s.call; toast("That doesn't look like a callsign."); return; }
          s.call = c; e.target.value = c; changed("stations");
        } }),
        h("input", { type: "text", value: s.label, placeholder: "label, e.g. 20 m vertical", "aria-label": "Label for " + s.call, maxlength: "40", onchange: (e) => { s.label = e.target.value.trim(); changed("stations"); } }),
        h("input", { type: "text", value: s.grid, placeholder: "grid", "aria-label": "Grid square for " + s.call + " (4 characters, optional)", maxlength: "4", cls: "hs-grid", onchange: (e) => {
          const g = e.target.value.trim().toUpperCase();
          if (g && !D.validGrid(g)) { e.target.value = s.grid; toast("Use a 4-character grid like DM79, or leave it blank."); return; }
          s.grid = g; D.clearCache(); changed("stations");
        } }),
        h("button", { type: "button", cls: "hs-icon hs-sm", title: "Remove " + s.call, "aria-label": "Remove " + s.call, html: ICON.x, onclick: () => {
          if (S.stations.length === 1) { toast("Keep at least one station."); return; }
          S.stations.splice(i, 1); drawList(); changed("stations");
        } }),
      ]));
    });
    if (S.stations.length < 6) {
      const add = h("input", { type: "text", placeholder: "Add a callsign", "aria-label": "Add a callsign", maxlength: "15", autocapitalize: "characters", spellcheck: "false" });
      list.append(h("form", { cls: "hs-st hs-add", onsubmit: (e) => {
        e.preventDefault();
        const c = D.cleanCall(add.value);
        if (!D.validCall(c)) { toast("That doesn't look like a callsign."); return; }
        if (S.stations.some((x) => x.call === c)) { toast(c + " is already on the list."); return; }
        S.stations.push({ call: c, label: "", grid: "" }); drawList(); changed("stations");
      } }, [add, h("button", { type: "submit", cls: "hs-btn", text: "Add" })]));
    }
  };
  drawList();
  body.append(sec("Stations", [list], "Up to six. The grid is found from your spots; set it here only if that's wrong. Two or more stations add a Side by side view."));

  const seg = (name, opts, val, fn) => h("div", { cls: "hs-seg", role: "radiogroup", "aria-label": name }, opts.map(([v, t]) =>
    h("button", { type: "button", role: "radio", "aria-checked": val() === v ? "true" : "false", text: t, onclick: (e) => {
      fn(v); $$("button", e.currentTarget.parentNode).forEach((b) => b.setAttribute("aria-checked", b === e.currentTarget ? "true" : "false"));
    } })));

  // Look
  const themeRow = h("div", { cls: "hs-swatches", role: "radiogroup", "aria-label": "Theme" }, THEMES.map(([k, name]) =>
    h("button", { type: "button", role: "radio", "aria-checked": S.theme === k ? "true" : "false", cls: "hs-theme hs-theme-" + k, onclick: (e) => {
      S.theme = k; $$(".hs-theme", themeRow).forEach((b) => b.setAttribute("aria-checked", b === e.currentTarget ? "true" : "false")); changed();
    } }, [h("i"), h("span", { text: name })])));
  const accentRow = h("div", { cls: "hs-accents", role: "radiogroup", "aria-label": "Accent color" });
  const drawAccents = () => {
    accentRow.textContent = "";
    ACCENTS.forEach((c) => accentRow.append(h("button", { type: "button", role: "radio", "aria-checked": S.accent === c ? "true" : "false", "aria-label": "Accent " + c, style: "--c:" + c, onclick: () => { S.accent = c; drawAccents(); changed(); } })));
    const custom = h("input", { type: "color", value: S.accent, "aria-label": "Custom accent color", oninput: (e) => { S.accent = e.target.value; changed(); } });
    accentRow.append(h("label", { cls: "hs-custom", title: "Pick any color" }, [custom, h("span", { text: "Custom" })]));
  };
  drawAccents();
  const scaleOut = h("output", { text: S.scale + "%" });
  const scale = h("input", { type: "range", min: "70", max: "160", step: "5", value: String(S.scale), "aria-label": "Text and chart size", oninput: (e) => { S.scale = +e.target.value; scaleOut.textContent = S.scale + "%"; applyLook(); }, onchange: () => { changed(); window.dispatchEvent(new Event("resize")); } });
  body.append(sec("Look", [
    h("div", { cls: "hs-field" }, [h("span", { text: "Theme" }), themeRow]),
    h("div", { cls: "hs-field" }, [h("span", { text: "Accent color" }), accentRow]),
    h("div", { cls: "hs-field" }, [h("span", { text: "Size" }), h("div", { cls: "hs-range" }, [scale, scaleOut])]),
    h("div", { cls: "hs-field" }, [h("span", { text: "Explanations" }), h("select", { "aria-label": "Explanations", onchange: (e) => { S.plain = e.target.value; changed(); } },
      [["off", "Show"], ["wall", "Hide on the wall display"], ["all", "Hide everywhere"]].map(([v, t]) => h("option", { value: v, text: t, selected: S.plain === v ? "selected" : null })))]),
    h("p", { cls: "hs-help", text: "The sentences above and below each chart. Hiding them gives the charts more room, so on a small screen like a 7-inch display everything is drawn larger. Labels inside the charts stay." }),
    h("label", { cls: "hs-check" }, [h("input", { type: "checkbox", checked: S.credit, onchange: (e) => { S.credit = e.target.checked; changed(); } }), "Show the \u201cby W5KV\u201d link at the top"]),
  ]));

  // Units and time
  body.append(sec("Units and time", [
    h("div", { cls: "hs-field" }, [h("span", { text: "Time range" }), seg("Time range", RANGES.map(([v, t]) => [v, t]), () => S.range, (v) => setRange(v))]),
    h("div", { cls: "hs-field" }, [h("span", { text: "Distance" }), seg("Distance", [["km", "Kilometers"], ["mi", "Miles"]], () => S.units, (v) => { S.units = v; changed("redraw"); })]),
    h("div", { cls: "hs-field" }, [h("span", { text: "Times in charts" }), seg("Times", [["local", "Local time"], ["utc", "UTC"]], () => S.time, (v) => { S.time = v; changed("redraw"); })]),
    h("div", { cls: "hs-field" }, [h("span", { text: "Clock" }), seg("Clock", [["auto", "Automatic"], ["12", "12-hour"], ["24", "24-hour"]], () => S.clock, (v) => { S.clock = v; tickClock(); changed("redraw"); })]),
  ]));

  // Panels
  const groups = PANELS.map(([g, items]) => h("fieldset", { cls: "hs-group" }, [h("legend", { text: g })].concat(items.map(([k, label]) =>
    h("label", { cls: "hs-check" }, [h("input", { type: "checkbox", checked: !S.hidden.includes(k), onchange: (e) => {
      S.hidden = S.hidden.filter((x) => x !== k).concat(e.target.checked ? [] : [k]); changed("panels");
    } }), label])))));
  body.append(sec("Panels", groups, "Hidden panels don't load any data. They still show on the wall display if you pick them there."));

  // Wall display
  const optSecs = (val, label, fn) => h("select", { "aria-label": label, onchange: (e) => fn(+e.target.value) },
    (SECS.includes(val) ? SECS : SECS.concat(val).sort((a, b) => a - b)).map((n) => h("option", { value: String(n), text: secsText(n), selected: val === n ? "selected" : null })));
  const kGroups = () => PANELS.map(([g, items]) => h("fieldset", { cls: "hs-group" }, [h("legend", { text: g })].concat(items.map(([k, label]) =>
    h("label", { cls: "hs-check" }, [h("input", { type: "checkbox", checked: S.kiosk.slides.includes(k), onchange: (e) => {
      const order = ALL_PANELS.map((p) => p[0]);
      const set = new Set(S.kiosk.slides); if (e.target.checked) set.add(k); else set.delete(k);
      S.kiosk.slides = order.filter((x) => set.has(x));
      if (!S.kiosk.slides.length) { S.kiosk.slides = [k]; e.target.checked = true; toast("The wall display needs at least one panel."); }
      changed();
    } }), label])))));
  const kBox = h("div");
  const drawWall = () => {
    kBox.textContent = "";
    const hold = !!S.kiosk.hold, many = S.stations.length > 1;
    kBox.append(h("div", { cls: "hs-field" }, [h("span", { text: "Panels" }), seg("Wall display panels", [["rotate", "Rotate through panels"], ["hold", "Stay on one panel"]], () => (hold ? "hold" : "rotate"), (v) => {
      S.kiosk.hold = v === "hold" ? S.kiosk.hold || S.kiosk.slides[0] || "map" : "";
      changed(); drawWall();
    })]));
    if (hold) {
      kBox.append(h("div", { cls: "hs-field" }, [h("span", { text: "Panel to show" }), h("select", { "aria-label": "Panel to show", onchange: (e) => { S.kiosk.hold = e.target.value; changed(); } },
        PANELS.map(([g, items]) => h("optgroup", { label: g }, items.map(([k, label]) => h("option", { value: k, text: label, selected: S.kiosk.hold === k ? "selected" : null })))))]));
      if (many) {
        kBox.append(h("label", { cls: "hs-check" }, [h("input", { type: "checkbox", checked: S.kiosk.cycle, onchange: (e) => { S.kiosk.cycle = e.target.checked; changed(); drawWall(); } }), "Switch between my stations"]));
        if (S.kiosk.cycle) kBox.append(h("div", { cls: "hs-field" }, [h("span", { text: "Switch stations every" }), optSecs(S.kiosk.secs, "Switch stations every", (n) => { S.kiosk.secs = n; changed(); })]));
      }
    } else {
      kBox.append(h("div", { cls: "hs-field" }, [h("span", { text: "Change panels every" }), optSecs(S.kiosk.secs, "Change panels every", (n) => { S.kiosk.secs = n; changed(); })]));
      if (many) kBox.append(h("label", { cls: "hs-check" }, [h("input", { type: "checkbox", checked: S.kiosk.cycle, onchange: (e) => { S.kiosk.cycle = e.target.checked; changed(); } }), "Cycle through all my stations"]));
      kBox.append(h("details", { cls: "hs-more" }, [h("summary", { text: "Panels on the wall display" })].concat(kGroups())));
    }
  };
  drawWall();
  body.append(sec("Wall display", [
    kBox,
    h("p", { cls: "hs-help", text: "Start it with the screen button at the top. Move the mouse or tap the screen to show the controls: back, pause, next and close. The arrow keys step through panels, P pauses and Esc leaves. For a Raspberry Pi or a spare screen, copy the wall display link: it opens straight into this view with your stations and look." }),
    h("div", { cls: "hs-buttons" }, [h("button", { type: "button", cls: "hs-btn", text: "Copy wall display link", onclick: () => {
      const link = kioskLink();
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(link).then(() => toast("Copied: " + link), () => toast(link)); else toast(link);
    } })]),
  ]));

  // Embed card for your own website
  const eo = { call: (S.stations[0] || {}).call || "", health: false, clear: false };
  const snip = h("textarea", { cls: "hs-snippet", readonly: true, rows: "7", "aria-label": "Embed code", onfocus: (e) => e.target.select() });
  const cardUrl = () => {
    const u = new URL(location.href); u.search = ""; u.hash = "";
    u.searchParams.set("call", eo.call); u.searchParams.set("embed", "card");
    if (eo.health) u.searchParams.set("health", "1");
    if (eo.clear) u.searchParams.set("bg", "none");
    if (S.theme !== DEFAULTS.theme) u.searchParams.set("theme", S.theme);
    if (S.accent !== DEFAULTS.accent) u.searchParams.set("accent", S.accent.slice(1));
    if (S.units !== DEFAULTS.units) u.searchParams.set("units", S.units);
    return u.toString();
  };
  const drawSnip = () => {
    const id = "hearsay-" + eo.call.toLowerCase().replace(/[^a-z0-9]/g, "");
    snip.value = '<iframe id="' + id + '" src="' + cardUrl() + '" title="' + eo.call + ' WSPR beacon, live from Hearsay" loading="lazy" style="width:100%;height:560px;border:0;border-radius:18px;display:block"></iframe>\n'
      + '<script>addEventListener("message",function(e){var f=document.getElementById("' + id + '");if(f&&e.source===f.contentWindow&&e.data&&e.data.hearsayHeight){f.style.height=e.data.hearsayHeight+"px";}});</script>';
  };
  drawSnip();
  body.append(sec("Embed a card on your website", [
    S.stations.length > 1 ? h("div", { cls: "hs-field" }, [h("span", { text: "Station" }), h("select", { "aria-label": "Station for the card", onchange: (e) => { eo.call = e.target.value; drawSnip(); } }, S.stations.map((x) => h("option", { value: x.call, text: x.call })))]) : null,
    h("label", { cls: "hs-check" }, [h("input", { type: "checkbox", onchange: (e) => { eo.health = e.target.checked; drawSnip(); } }), "Include a one-line station health check"]),
    h("label", { cls: "hs-check" }, [h("input", { type: "checkbox", onchange: (e) => { eo.clear = e.target.checked; drawSnip(); } }), "Transparent background (to sit on your page's own color)"]),
    snip,
    h("div", { cls: "hs-buttons" }, [
      h("button", { type: "button", cls: "hs-btn", text: "Copy the code", onclick: () => { if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(snip.value).then(() => toast("Copied. Paste it into a Custom HTML block."), () => { snip.select(); }); else snip.select(); } }),
      h("a", { cls: "hs-btn", href: cardUrl(), target: "_blank", rel: "noopener", text: "Preview", onclick: (e) => { e.currentTarget.href = cardUrl(); } }),
    ]),
  ], "A small live card for your beacon: when it was last heard, the last day's numbers, a globe and each band, with links into Hearsay. Paste the code into your site (in WordPress, a Custom HTML block). It uses your theme and accent color, and it resizes itself to fit."));

  // Data
  const refresh = h("select", { "aria-label": "Refresh every", onchange: (e) => { S.refresh = +e.target.value; changed("refresh"); } },
    [5, 10, 15, 30, 60].map((n) => h("option", { value: String(n), text: n + " minutes", selected: S.refresh === n ? "selected" : null })));
  body.append(sec("Data", [
    h("div", { cls: "hs-field" }, [h("span", { text: "Refresh every" }), refresh]),
    h("label", { cls: "hs-check" }, [h("input", { type: "checkbox", checked: S.anonymize, onchange: (e) => { S.anonymize = e.target.checked; changed("redraw"); } }), "Don't name other operators in “Compared with nearby stations”"]),
    h("div", { cls: "hs-buttons" }, [h("button", { type: "button", cls: "hs-btn", text: "Clear saved data", onclick: () => { D.clearCache(); redrawAll(); toast("Cleared. Fetching fresh data."); } })]),
  ], "wspr.live is a free service: Hearsay keeps to about 15 requests a minute and saves answers in this browser so it doesn't ask twice."));

  // Backup
  const file = h("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const s = sanitize(JSON.parse(await f.text()));
      if (!s.stations.length) throw new Error();
      S = s; save(); applyLook(); dlg.close(); shared = null; shell(); show(firstId()); toast("Settings loaded.");
    } catch (err) { toast("That file isn't a Hearsay settings file."); }
  } });
  body.append(sec("Back up or move", [h("div", { cls: "hs-buttons" }, [
    h("button", { type: "button", cls: "hs-btn", text: "Save settings to a file", onclick: () => {
      const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(S, null, 2)], { type: "application/json" })), download: "hearsay-settings.json" });
      document.body.append(a); a.click(); a.remove();
    } }),
    h("button", { type: "button", cls: "hs-btn", text: "Load settings from a file", onclick: () => file.click() }),
    h("button", { type: "button", cls: "hs-btn", text: "Copy share link", onclick: share }),
    file,
  ])], "Settings live in this browser only, and so do your experiments, configurations and station log. The file holds all of them: use it to copy them to another computer or a Raspberry Pi."));

  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  dlg.showModal();
}
function kioskLink() {
  const u = new URL(location.href);
  u.search = ""; u.hash = "";
  u.searchParams.set("call", stations().map((s) => s.call).join(","));
  u.searchParams.set("kiosk", "1");
  // carry any non-default look and wall-display choices
  for (const k of ["theme", "units", "time", "clock", "scale", "plain", "range"]) if (S[k] !== DEFAULTS[k]) u.searchParams.set(k, S[k]);
  if (S.accent !== DEFAULTS.accent) u.searchParams.set("accent", S.accent.slice(1));
  if (S.kiosk.secs !== DEFAULTS.kiosk.secs) u.searchParams.set("secs", S.kiosk.secs);
  if (S.kiosk.hold) u.searchParams.set("hold", S.kiosk.hold);
  else if (S.kiosk.slides.join() !== DEFAULTS.kiosk.slides.join()) u.searchParams.set("slides", S.kiosk.slides.join(","));
  return u.toString();
}

/* ---------------- wall display ---------------- */
let K = null;
// The panels the wall display shows: just one when it's set to stay on a panel.
const kSlides = () => (S.kiosk.hold ? [S.kiosk.hold] : S.kiosk.slides);
// A tap on a hidden control first shows the controls; it shouldn't also press the button underneath.
const kBtn = (icon, label, fn, cls) => h("button", { type: "button", cls: "hs-icon " + (cls || ""), title: label, "aria-label": label, html: ICON[icon], onclick: () => {
  if (K && Date.now() - K.woke < 450) return;
  fn();
} });
function startKiosk() {
  if (K) return;
  stopTour(); closeMenu();
  if (current === "exp" || current === "cmp") show(firstId());
  const html = document.documentElement;
  html.classList.add("hs-kiosk");
  tagPanels(main);
  const bar = h("div", { cls: "hs-kbar" }, [
    h("span", { cls: "hs-logo", html: logo() }),
    h("b", { cls: "hs-kcall" }),
    h("span", { cls: "hs-klive" }),
    h("span", { cls: "hs-kclock" }),
    h("span", { cls: "hs-kdots", "aria-hidden": "true" }),
    h("span", { cls: "hs-kctl" }, [
      kBtn("prev", "Previous panel", prev),
      kBtn("pause", "Pause", togglePause, "hs-kpause"),
      kBtn("next", "Next panel", next),
    ]),
    kBtn("x", "Leave wall display", stopKiosk, "hs-kexit"),
  ]);
  app.append(bar);
  K = { bar, i: -1, st: 0, timer: 0, ro: new ResizeObserver(() => { if (!fitting) requestAnimationFrame(fit); }), cur: null, idle: 0, woke: 0, paused: false };
  // A data refresh redraws the dashboard underneath; put the same panel straight back.
  K.watch = setInterval(() => { if (K && K.cur && !K.cur.isConnected) { K.i--; next(true); } }, 2000);
  try { if (document.fullscreenEnabled && !document.fullscreenElement && !URLQ.has("kiosk")) document.documentElement.requestFullscreen().catch(() => {}); } catch (e) {}
  try { navigator.wakeLock && navigator.wakeLock.request("screen").then((l) => { K && (K.lock = l); }).catch(() => {}); } catch (e) {}
  document.addEventListener("keydown", kKey);
  document.addEventListener("pointermove", kWake);
  document.addEventListener("pointerdown", kWake, true);
  K.st = Math.max(0, stations().findIndex((s) => "s:" + s.call === current));
  next();
}
function stopKiosk() {
  if (!K) return;
  clearTimeout(K.timer); clearInterval(K.watch); clearTimeout(K.idle); K.ro.disconnect(); K.bar.remove();
  try { K.lock && K.lock.release(); } catch (e) {}
  if (K.cur) { K.cur.classList.remove("hs-cur"); K.cur.style.cssText = ""; pauseReplay(K.cur); }
  document.removeEventListener("keydown", kKey);
  document.removeEventListener("pointermove", kWake);
  document.removeEventListener("pointerdown", kWake, true);
  document.documentElement.classList.remove("hs-kiosk");
  K = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  tagPanels(main);
  window.dispatchEvent(new Event("resize"));
}
function kKey(e) {
  if (e.key === "Escape") stopKiosk();
  else if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); next(); }
  else if (e.key === "ArrowLeft") { e.preventDefault(); prev(); }
  else if (e.key === "p" || e.key === "P") togglePause();
}
function kWake(e) {
  if (!K) return;
  if (!K.bar.classList.contains("hs-awake") && e && e.type === "pointerdown" && e.pointerType !== "mouse") K.woke = Date.now();
  K.bar.classList.add("hs-awake");
  clearTimeout(K.idle);
  K.idle = setTimeout(() => K && K.bar.classList.remove("hs-awake"), 4000);
}
function prev() {
  if (!K) return;
  const n = kSlides().length;
  if (K.i > 0) K.i -= 2;
  else {
    // step back to the last panel of the previous station when cycling
    const list = stations();
    if (S.kiosk.cycle && list.length > 1) K.st = (K.st - 1 + list.length) % list.length;
    K.i = n - 2;
  }
  next(true);
}
function togglePause() {
  if (!K) return;
  K.paused = !K.paused;
  const b = $(".hs-kpause", K.bar);
  b.innerHTML = ICON[K.paused ? "play" : "pause"];
  b.title = K.paused ? "Resume" : "Pause";
  b.setAttribute("aria-label", b.title);
  K.bar.classList.toggle("hs-paused", K.paused);
  clearTimeout(K.timer);
  if (!K.paused) K.timer = setTimeout(next, S.kiosk.secs * 1000);
  kWake();
}
function pauseReplay(sec) {
  const b = sec && sec.querySelector(".wd-play");
  if (b && b.getAttribute("aria-label") === "Pause") b.click();
}
function next(stay) {
  if (!K) return;
  clearTimeout(K.timer);
  const list = stations();
  const slides = kSlides();
  K.i++;
  if (K.i >= slides.length) { K.i = 0; if (stay !== true && S.kiosk.cycle && list.length > 1) K.st = (K.st + 1) % list.length; }
  if (K.st >= list.length) K.st = 0;
  const id = "s:" + list[K.st].call;
  if (current !== id) show(id);
  const rec = roots.get(id);
  const key = slides[K.i];
  const tryShow = (tries) => {
    if (!K) return;
    const root = rec.root;
    if (!root.classList.contains("wd-ready")) { K.timer = setTimeout(() => tryShow(tries), 1000); return; }
    let sec = root.querySelector('section.wd-panel[data-hs="' + key + '"]');
    if (!sec) {
      // panels in Deeper analysis only exist once their tab has been opened
      const tabIdx = { now: 0, replay: 0, heat: 0, timeline: 0, reach: 1, where: 1, grey: 1, skip: 1, hourdist: 1, rose: 1, perwatt: 2, scatter: 2, nb: 2, freq: 2, top: 2, records: 3, year: 3, space: 3, flux: 3, rxheard: 3 }[key];
      const btn = tabIdx != null && root.querySelectorAll(".wd-subtab")[tabIdx];
      if (btn) { btn.click(); tagPanels(root); sec = root.querySelector('section.wd-panel[data-hs="' + key + '"]'); }
    }
    if (!sec) {
      if (tries < 1) { K.timer = setTimeout(() => tryShow(tries + 1), 800); return; }
      // this panel isn't available for this station; with only one panel, wait and try again later
      if (slides.length > 1) next(); else K.timer = setTimeout(() => tryShow(0), 30000);
      return;
    }
    const pane = sec.closest(".wd-subpane");
    if (pane && pane.hidden) {
      const idx = [...pane.parentNode.querySelectorAll(":scope > .wd-subpane")].indexOf(pane);
      const btn = root.querySelectorAll(".wd-subtab")[idx]; if (btn) btn.click();
    }
    if (K.cur && K.cur !== sec) { K.ro.unobserve(K.cur); K.cur.classList.remove("hs-cur"); K.cur.style.cssText = ""; pauseReplay(K.cur); }
    K.cur = sec;
    sec.classList.add("hs-cur");
    K.ro.observe(sec);
    kBar(root);
    fit();
    window.dispatchEvent(new Event("resize"));
    if (key === "replay") setTimeout(() => { const b = sec.querySelector(".wd-play"); if (b && b.getAttribute("aria-label") === "Play") b.click(); }, 600);
    // move on only if there's somewhere to go: more panels, or more stations to cycle through
    const moving = slides.length > 1 || (S.kiosk.cycle && list.length > 1);
    if (moving && !K.paused) K.timer = setTimeout(next, S.kiosk.secs * 1000);
  };
  tryShow(0);
}
function kBar(root) {
  const call = root.querySelector(".wd-call");
  $(".hs-kcall", K.bar).textContent = call ? call.textContent : "";
  const live = root.querySelector(".wd-live");
  const l = $(".hs-klive", K.bar); l.textContent = "";
  if (live) l.append(live.cloneNode(true));
  const dots = $(".hs-kdots", K.bar); dots.textContent = "";
  const slides = kSlides();
  if (slides.length > 1) slides.forEach((k, i) => dots.append(h("i", { cls: i === K.i ? "on" : "" })));
  tickClock();
}
// Size the current panel to fill the screen: pick the layout width whose shape best matches the
// screen, then zoom it up or down to fit. CSS zoom lays the panel out again at the larger size, so
// text and lines are drawn sharp; a transform would stretch a small picture and look fuzzy on big monitors.
let fitting = false;
let zoomOffsets = null;
function zoomScalesOffsets() {
  if (zoomOffsets !== null) return zoomOffsets;
  const p = h("div", { style: "position:fixed;left:100px;top:0;width:10px;height:10px;zoom:3;z-index:2147483647;pointer-events:auto" });
  document.body.append(p);
  zoomOffsets = document.elementFromPoint(315, 15) === p; // at 300-330 if left was scaled, 100-130 if not
  p.remove();
  return zoomOffsets;
}
function fit() {
  if (!K || !K.cur) return;
  fitting = true;
  const sec = K.cur;
  const W = window.innerWidth, H = window.innerHeight - K.bar.offsetHeight - 16;
  sec.style.transform = "";
  sec.style.zoom = "";
  let best = null;
  for (const L of [520, 640, 760, 900, 1060, 1240, 1440]) {
    if (L > W * 1.6 && best) break;
    sec.style.width = L + "px";
    const hh = sec.offsetHeight;
    const s = Math.min((W - 16) / L, H / hh);
    const area = s * L * s * hh;
    if (!best || area > best.area * 1.02) best = { L, s, area };
  }
  const z = Math.floor(best.s * 1000) / 1000;
  sec.style.width = best.L + "px";
  sec.style.zoom = z;
  // Zoom also scales the panel's own left and top in most browsers. Safari does that too but reports
  // positions as if it didn't, so test it by hit-testing instead of trusting getBoundingClientRect.
  const f = zoomScalesOffsets() ? z : 1;
  sec.style.left = Math.round((W - best.L * z) / 2) / f + "px";
  sec.style.top = (K.bar.offsetHeight + 8) / f + "px";
  fitting = false;
}
window.addEventListener("resize", () => { if (K) fit(); });

/* ---------------- start ---------------- */
const EMBED = URLQ.get("embed") === "card" && D.validCall(D.cleanCall(URLQ.get("call") || ""));
function start() {
  applyLook();
  if (EMBED) {
    const call = D.cleanCall(URLQ.get("call"));
    mo.observe(app, { childList: true, subtree: true, characterData: true });
    embedCard(app, { call, label: URLQ.get("label") || (S.stations.find((x) => x.call === call) || {}).label || "", health: URLQ.get("health") === "1", globe: URLQ.get("globe") !== "0", bg: URLQ.get("bg") });
    return;
  }
  if (!stations().length) { setup(); return; }
  shell();
  show(idFromHash() || firstId());
  if (URLQ.get("kiosk") === "1") setTimeout(startKiosk, 300);
}
window.addEventListener("hashchange", () => { const id = idFromHash(); if (id && roots.size) show(id); });
start();

if (!EMBED && "serviceWorker" in navigator && location.protocol === "https:") {
  const reg = () => navigator.serviceWorker.register(window.HEARSAY_SW || "sw.js").catch(() => {});
  if (document.readyState === "complete") reg(); else window.addEventListener("load", reg);
}
