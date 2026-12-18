// Shared helpers for the WSPR dashboard modules.
import { geoContains, geoBounds } from "d3-geo";
import { feature, mesh } from "topojson-client";
import countriesTopo from "world-atlas/countries-110m.json";

export const NS = "http://www.w3.org/2000/svg";
export const BANDS = {
  "-1": ["LF", "#adb5bd"], "0": ["MF", "#adb5bd"], "1": ["160m", "#e599f7"], "3": ["80m", "#ff6b6b"],
  "5": ["60m", "#a9e34b"], "7": ["40m", "#ffa94d"], "10": ["30m", "#ffd43b"], "14": ["20m", "#69db7c"],
  "18": ["17m", "#38d9a9"], "21": ["15m", "#4dabf7"], "24": ["12m", "#9775fa"], "28": ["10m", "#f783ac"],
  "50": ["6m", "#ced4da"], "144": ["2m", "#868e96"]
};
export const bandLabel = (b) => (BANDS[b] ? BANDS[b][0] : b + "");
export const bandColor = (b) => (BANDS[b] ? BANDS[b][1] : "#868e96");
export const MIN_BAND_SPOTS = 25; // hide stray decodes (e.g. a handful of 2 m spots)

let COUNTRIES = null;
export function countries() {
  if (!COUNTRIES) {
    const fc = feature(countriesTopo, countriesTopo.objects.countries);
    COUNTRIES = {
      list: fc.features.map((f) => ({ f, b: geoBounds(f) })),
      land: feature(countriesTopo, countriesTopo.objects.land),
      borders: mesh(countriesTopo, countriesTopo.objects.countries, (a, b) => a !== b),
    };
  }
  return COUNTRIES;
}
export function countryOf(lon, lat, cache) {
  const key = lon.toFixed(1) + "," + lat.toFixed(1);
  if (key in cache) return cache[key];
  let hit = null;
  for (const c of countries().list) {
    const [[x0, y0], [x1, y1]] = c.b;
    const inLon = x0 <= x1 ? lon >= x0 && lon <= x1 : lon >= x0 || lon <= x1;
    if (!inLon || lat < y0 || lat > y1) continue;
    if (geoContains(c.f, [lon, lat])) { hit = c.f.id || c.f.properties.name; break; }
  }
  return (cache[key] = hit);
}

// ---------- tiny DOM helpers (all text goes through textContent) ----------
export function el(tag, attrs, kids) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    if (k === "text") e.textContent = attrs[k];
    else if (k === "cls") e.className = attrs[k];
    else if (k === "on") for (const ev in attrs.on) e.addEventListener(ev, attrs.on[ev]);
    else e.setAttribute(k, attrs[k]);
  }
  (kids || []).forEach((c) => c != null && e.appendChild(typeof c === "string" ? document.createTextNode(c) : c));
  return e;
}
export function sv(tag, attrs, kids) {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) {
    if (k === "text") e.textContent = attrs[k];
    else if (attrs[k] != null) e.setAttribute(k, attrs[k]);
  }
  (kids || []).forEach((c) => c && e.appendChild(c));
  return e;
}
export const fmt = (n, d = 0) => (n == null || isNaN(n) ? "–" : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
export function ago(sec) {
  if (sec < 90) return "just now";
  const m = Math.round(sec / 60); if (m < 60) return m + " min ago";
  const h = Math.round(m / 60); if (h < 48) return h + " h ago";
  return Math.round(h / 24) + " days ago";
}
// Display preferences. The plugin leaves these alone (browser's local time and clock style).
export const PREF = { utc: false, hour12: undefined, miles: false };
export const tzOpt = (o) => Object.assign({}, o, PREF.utc ? { timeZone: "UTC" } : null, PREF.hour12 != null && (o.hour || o.timeStyle) ? { hour12: PREF.hour12 } : null);
export const hourLbl = (h) => new Date(Date.UTC(2000, 0, 1, h)).toLocaleTimeString(undefined, Object.assign({ hour: "numeric", timeZone: "UTC" }, PREF.hour12 != null ? { hour12: PREF.hour12 } : null));
export const nowHour = () => (PREF.utc ? new Date().getUTCHours() : new Date().getHours());
// Start of the day containing t (ms), in the display time zone.
export const dayStart = (t) => { const d = new Date(t); if (PREF.utc) d.setUTCHours(0, 0, 0, 0); else d.setHours(0, 0, 0, 0); return d; };

export function panel(title, note, body, cls) {
  return el("section", { cls: "wd-panel" + (cls ? " " + cls : "") }, [el("h3", { text: title }), note ? el("p", { cls: "wd-note wd-desc", text: note }) : null].concat(body));
}


// Center of a 4-character Maidenhead square.
export function gridCenter(g) {
  g = String(g).toUpperCase();
  return { lon: (g.charCodeAt(0) - 65) * 20 - 180 + (+g[2]) * 2 + 1, lat: (g.charCodeAt(1) - 65) * 10 - 90 + (+g[3]) + 0.5 };
}

// Regions (kept in step with w5kv_wspr_reg_sql() on the server).
export const REGIONS = [
  ["NAW", "NA W", "North America, west"], ["NAE", "NA E", "North America, east"], ["CAM", "CA", "Mexico, Central America and the Caribbean"],
  ["SAM", "SA", "South America"], ["EUR", "EU", "Europe"], ["AFR", "AF", "Africa"], ["MEA", "ME", "Middle East"],
  ["ASI", "AS", "Asia"], ["JPN", "JA", "Japan"], ["OCE", "OC", "Oceania and the Pacific"], ["ANT", "AN", "Antarctica"], ["OTH", "?", "Elsewhere"],
];
export const regionName = (k) => (REGIONS.find((r) => r[0] === k) || [k, k, k])[2];
export const regionShort = (k) => (REGIONS.find((r) => r[0] === k) || [k, k, k])[1];
export function regionOf(la, lo) {
  if (la < -60) return "ANT";
  if ((lo <= -140 || lo >= 160) && la < 30) return "OCE";
  if (la < -10 && lo >= 110) return "OCE";
  if (la >= 55 && lo >= -75 && lo < -32) return "NAE";
  if (la >= 25 && lo >= -170 && lo < -52) return lo < -100 ? "NAW" : "NAE";
  if (lo >= -120 && lo < -58 && la >= 13) return "CAM";
  if (la < 13 && lo >= -95 && lo < -30) return "SAM";
  if (la >= 35 && lo >= -32 && lo <= 45) return "EUR";
  if (la >= 50 && lo > 45 && lo <= 60) return "EUR";
  if (la < 37.5 && la >= -40 && lo >= -26 && lo <= 55 && !(lo > 34 && la > 12.5)) return "AFR";
  if (la >= 12 && la < 42 && lo > 34 && lo <= 63) return "MEA";
  if (la >= 30 && la <= 46 && lo >= 129.5 && lo <= 146) return "JPN";
  if (lo > 45) return "ASI";
  return "OTH";
}

// Name of the country containing a point (110m map, so tiny islands can be missed).
export function countryNameOf(lon, lat, cache) {
  const key = "n" + lon.toFixed(1) + "," + lat.toFixed(1);
  if (key in cache) return cache[key];
  let hit = null;
  for (const c of countries().list) {
    const [[x0, y0], [x1, y1]] = c.b;
    const inLon = x0 <= x1 ? lon >= x0 && lon <= x1 : lon >= x0 || lon <= x1;
    if (!inLon || lat < y0 || lat > y1) continue;
    if (geoContains(c.f, [lon, lat])) { hit = c.f.properties.name || c.f.id; break; }
  }
  return (cache[key] = hit);
}

// ---------- time range (Hearsay's range selector; the plugin stays at 7 days) ----------
export const RANGES = [[24, "24 h"], [72, "3 days"], [168, "7 days"], [336, "14 days"], [720, "30 days"]];
export const RANGE = { h: 168 };
export const rangeDays = () => RANGE.h / 24;
// "last 7 days", "last 24 hours", ...
export const rangeText = () => (RANGE.h === 24 ? "last 24 hours" : "last " + RANGE.h / 24 + " days");
export const rangeShort = () => (RANGE.h === 24 ? "24 h" : RANGE.h / 24 + " days");
// "this week" reads naturally for 7 days; otherwise "in the last 3 days"
export const rangeWhen = () => (RANGE.h === 168 ? "this week" : RANGE.h === 24 ? "today" : "in the last " + RANGE.h / 24 + " days");

// ---------- hooks the host app can fill in ----------
// events(call) -> [{ t (unix s), text, kind }] station changes to mark on the time charts
export const HOOKS = { events: () => [] };
const EVC = { antenna: "#ffd43b", feedline: "#ffa94d", transmitter: "#ff8787", power: "#da77f2", experiment: "#63e6be", other: "#adb5bd" };
export const eventColor = (k) => EVC[k] || EVC.other;
// Draw event markers (dashed line and a small flag) on a time chart. x maps a Date to px.
export function eventMarks(svg, call, x, t0, t1, top, bottom, det, flag = true) {
  const list = (HOOKS.events(call) || []).filter((e) => e.t >= t0 && e.t <= t1);
  for (const e of list) {
    const px = x(new Date(e.t * 1000));
    const c = eventColor(e.kind);
    const g = sv("g", { class: "wd-evt" });
    g.appendChild(sv("line", { x1: px, x2: px, y1: top, y2: bottom, stroke: c, "stroke-width": 1.4, "stroke-dasharray": "3 3", opacity: 0.9, "vector-effect": "non-scaling-stroke" }));
    if (flag) g.appendChild(sv("path", { d: `M${px},${top}h8l-2.5,3.5l2.5,3.5h-8z`, fill: c }));
    const label = new Date(e.t * 1000).toLocaleString(undefined, tzOpt({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })) + ": " + e.text;
    g.appendChild(sv("title", { text: label }));
    // a wider invisible line makes it easy to hover or tap
    const hit = sv("line", { x1: px, x2: px, y1: top, y2: bottom, stroke: "transparent", "stroke-width": 10 });
    if (det) { hit.addEventListener("pointerenter", (ev) => { if (ev.pointerType === "mouse") det.set(label); }); hit.addEventListener("click", () => det.set(label)); }
    g.appendChild(hit);
    svg.appendChild(g);
  }
  return list.length;
}

export const median = (a) => { const s = a.filter((v) => v != null && !isNaN(v)).sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

// ---------- last heard is not the same as on the air ----------
// A spot proves that a receiver decoded the beacon at that time. Whether it's still transmitting is a
// guess from its rhythm: how often it was heard over the last day, plus a few minutes for reports to arrive.
export function airStatus(p, now) {
  const last = (p.totals && p.totals.last) || 0;
  const age = last ? Math.max(0, now - last) : Infinity;
  const cyc = (p.cycles || []).filter((t) => t > now - 86400);
  const gaps = [];
  for (let i = 1; i < cyc.length; i++) if (cyc[i] - cyc[i - 1] <= 6 * 3600) gaps.push(cyc[i] - cyc[i - 1]);
  const usual = gaps.length >= 4 ? median(gaps) : null;
  const allow = usual ? Math.max(900, usual * 2 + 360) : 2400;
  const every = usual ? (usual <= 240 ? "every few minutes" : "every ~" + Math.round(usual / 60) + " min") : null;
  const caveat = " A spot shows that a receiver decoded the beacon at that moment. It can't show the transmitter is running right now: reports reach the database a few minutes late, and many beacons skip cycles or hop bands.";
  let state, label, verdict;
  if (!last) { state = "off"; label = "Not heard in the " + rangeText(); verdict = "No receiver reported it in the " + rangeText() + "."; }
  else if (age <= allow) { state = "on"; label = "Heard " + ago(age); verdict = "Probably transmitting: heard " + ago(age) + (every ? ", in step with its usual rhythm (" + every + " over the last day)." : "."); }
  else if (age < 6 * 3600) { state = "warm"; label = "Not heard for " + ago(age).replace(" ago", ""); verdict = "Overdue: last heard " + ago(age) + (every ? ", but it's usually heard " + every + "." : ".") + " It may have stopped, or the bands it uses may be closed."; }
  else { state = "off"; label = "Last heard " + ago(age); verdict = "Probably off the air: last heard " + ago(age) + "."; }
  return { state, label, verdict, every, usual, age, last, why: verdict + caveat };
}

// ---------- Maidenhead squares ----------
export function grid4(lat, lon) {
  const x = Math.min(359.999, Math.max(0, lon + 180)), y = Math.min(179.999, Math.max(0, lat + 90));
  return String.fromCharCode(65 + Math.floor(x / 20), 65 + Math.floor(y / 10)) + Math.floor((x % 20) / 2) + Math.floor(y % 10);
}
// A 4-character square as a GeoJSON polygon (clockwise, as d3-geo expects for a small area).
export function gridBox(g) {
  g = String(g).toUpperCase();
  const lon0 = (g.charCodeAt(0) - 65) * 20 - 180 + (+g[2]) * 2, lat0 = (g.charCodeAt(1) - 65) * 10 - 90 + (+g[3]);
  return { type: "Polygon", coordinates: [[[lon0, lat0], [lon0, lat0 + 1], [lon0 + 2, lat0 + 1], [lon0 + 2, lat0], [lon0, lat0]]] };
}

// Hours east of UTC for this browser, rounded the same way the existing heat map does.
export const tzOffsetH = () => (PREF.utc ? 0 : Math.round(-new Date().getTimezoneOffset() / 60));
export const localHour = (utcH) => (((utcH + tzOffsetH()) % 24) + 24) % 24;
export const kmFmt = (km) => {
  if (PREF.miles) { const mi = km * 0.621371; return mi >= 1000 ? fmt(mi / 1000, mi < 10000 ? 1 : 0) + "k mi" : fmt(mi) + " mi"; }
  return km >= 1000 ? fmt(km / 1000, km < 10000 ? 1 : 0) + "k km" : fmt(km) + " km";
};
