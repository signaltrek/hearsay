// Demo station for Hearsay: a made-up WSPR beacon, simulated in the browser so anyone can explore
// Hearsay without a callsign. Nothing here touches wspr.live. The callsign K0DEMO can't be issued
// (US calls don't have four-letter suffixes), and the receivers are named "W-104", "DL-022" and so on,
// so the sample can't be mistaken for anyone's real reports.
import { regionOf, grid4 } from "./dash/util.js";

export const DEMO_CALL = "K0DEMO";
export const HOME = { grid: "EM48", lat: 38.5, lon: -91 };
export const isDemo = (c) => String(c || "").toUpperCase() === DEMO_CALL;

const BANDS = [7, 10, 14, 18, 28];
const DIAL = { 7: 7040100, 10: 10140200, 14: 14097100, 18: 18106100, 28: 28126100 };
const D2R = Math.PI / 180;
const POWER = 23; // dBm, 200 mW

// [prefix, lat, lon, weight]
const ANCHORS = [
  ["W", 40.7, -74.0, 9], ["W", 42.3, -71.1, 6], ["W", 39.0, -77.0, 6], ["W", 35.2, -80.8, 5], ["W", 33.7, -84.4, 4], ["W", 41.9, -87.6, 7],
  ["W", 42.3, -83.0, 4], ["W", 39.1, -84.5, 3], ["W", 44.9, -93.2, 4], ["W", 29.8, -95.4, 4], ["W", 32.8, -96.8, 4], ["W", 30.3, -97.7, 3],
  ["W", 28.5, -81.4, 4], ["W", 36.2, -86.8, 3], ["W", 39.7, -105.0, 5], ["W", 33.4, -112.1, 4], ["W", 47.6, -122.3, 5], ["W", 37.8, -122.4, 6],
  ["W", 34.1, -118.2, 5], ["W", 45.5, -122.7, 3], ["W", 40.8, -111.9, 3], ["W", 35.1, -106.6, 2], ["VE", 43.7, -79.4, 4], ["VE", 45.5, -73.6, 2],
  ["VE", 49.3, -123.1, 2], ["VE", 51.0, -114.1, 2], ["KH6", 21.3, -157.9, 2], ["KL7", 61.2, -149.9, 1], ["XE", 19.4, -99.1, 1], ["KP4", 18.4, -66.1, 1],
  ["PY", -23.5, -46.6, 3], ["LU", -34.6, -58.4, 2], ["CX", -34.9, -56.2, 1], ["CE", -33.4, -70.6, 1], ["HK", 4.7, -74.1, 1],
  ["G", 51.5, -0.6, 6], ["G", 53.5, -2.2, 4], ["EI", 53.3, -6.6, 2], ["F", 48.6, 2.3, 4], ["DL", 52.5, 13.4, 5], ["DL", 48.1, 11.6, 4], ["DL", 50.1, 8.7, 4],
  ["PA", 52.1, 5.2, 4], ["ON", 50.8, 4.4, 2], ["OZ", 55.7, 12.0, 2], ["SM", 59.3, 17.6, 3], ["LA", 59.9, 10.6, 2], ["OH", 60.6, 24.9, 3], ["SP", 52.2, 21.0, 2],
  ["OK", 50.1, 14.4, 2], ["OE", 48.2, 16.0, 2], ["HB9", 47.2, 8.0, 2], ["I", 41.9, 12.7, 3], ["I", 45.5, 9.2, 2], ["EA", 40.4, -3.7, 3], ["CT", 39.2, -8.4, 1],
  ["UA", 55.8, 37.6, 2], ["YO", 44.6, 26.1, 1], ["LZ", 42.7, 24.3, 1], ["ZS", -26.2, 28.0, 2], ["ZS", -33.6, 19.0, 1], ["5Z", -1.3, 36.8, 0.5], ["CN", 33.0, -6.6, 0.5],
  ["4X", 32.1, 34.9, 1], ["A6", 24.6, 55.3, 0.5], ["JA", 35.9, 139.6, 4], ["JA", 34.8, 135.6, 3], ["HL", 37.4, 127.2, 1], ["BY", 39.9, 116.4, 1],
  ["VU", 12.9, 77.6, 1], ["9V", 1.37, 103.8, 1], ["BV", 24.8, 121.0, 1], ["DU", 14.6, 121.1, 0.5], ["UA0", 43.4, 132.2, 0.5],
  ["VK", -33.8, 150.9, 4], ["VK", -37.8, 145.2, 3], ["VK", -27.5, 152.9, 2], ["VK", -31.9, 116.0, 1], ["ZL", -36.9, 174.8, 2], ["ZL", -41.2, 175.0, 1],
];

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (...n) => { let h = 0x9e3779b9; for (const x of n) { h = Math.imul(h ^ (x | 0), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; } return (h >>> 0) / 4294967296; };
const gauss = (r) => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const hgauss = (...n) => { const u = Math.max(1e-9, hash(...n)), v = hash(...n, 77); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

function gcKm(la1, lo1, la2, lo2) {
  const a = Math.sin((la2 - la1) * D2R / 2) ** 2 + Math.cos(la1 * D2R) * Math.cos(la2 * D2R) * Math.sin((lo2 - lo1) * D2R / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}
function bearing(la1, lo1, la2, lo2) {
  const y = Math.sin((lo2 - lo1) * D2R) * Math.cos(la2 * D2R);
  const x = Math.cos(la1 * D2R) * Math.sin(la2 * D2R) - Math.sin(la1 * D2R) * Math.cos(la2 * D2R) * Math.cos((lo2 - lo1) * D2R);
  return (Math.atan2(y, x) / D2R + 360) % 360;
}
function midpoint(la1, lo1, la2, lo2) {
  const v = (la, lo) => [Math.cos(la * D2R) * Math.cos(lo * D2R), Math.cos(la * D2R) * Math.sin(lo * D2R), Math.sin(la * D2R)];
  const a = v(la1, lo1), b = v(la2, lo2), m = [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  return [Math.atan2(m[2], Math.hypot(m[0], m[1])) / D2R, Math.atan2(m[1], m[0]) / D2R];
}
function subsolar(t) {
  const d = new Date(t * 1000), start = Date.UTC(d.getUTCFullYear(), 0, 0), doy = (d.getTime() - start) / 86400000;
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (doy + 10));
  const hours = d.getUTCHours() + d.getUTCMinutes() / 60;
  return [((-15 * (hours - 12) + 540) % 360) - 180, decl];
}
const elev = (la, lo, sl, sd) => Math.asin(Math.sin(la * D2R) * Math.sin(sd * D2R) + Math.cos(la * D2R) * Math.cos(sd * D2R) * Math.cos((lo - sl) * D2R)) / D2R;
const q = (a, p) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const sunCls = (e) => (e >= 6 ? "d" : e <= -6 ? "n" : "g");

/* ---------------- the sample station's history ---------------- */
// The demo's experiment: the station's usual doublet (A) against a vertical (B), alternating each day.
function expStart(now) { return Math.floor((now - 26 * 86400) / 86400) * 86400; }
export function demoSegments(now) {
  const s0 = expStart(now), out = [];
  for (let i = 0; i < 8; i++) out.push({ cfg: i % 2 ? "B" : "A", start: s0 + i * 86400, end: s0 + (i + 1) * 86400 });
  return out;
}
const DRIFT_FROM = (now) => now - 22 * 3600; // a new power supply, and the 40 m signal starts to drift

let SIM = null;
function sim() {
  const nowReal = Math.floor(Date.now() / 1000);
  if (SIM && nowReal - SIM.now < 1800) return SIM;
  const now = Math.floor((nowReal - 200) / 120) * 120; // the latest cycle that has had time to be reported
  const R = rng(5);
  // receivers
  const tot = ANCHORS.reduce((s, a) => s + a[3], 0);
  const rx = [];
  const seen = {};
  for (let i = 0; i < 340; i++) {
    let x = R() * tot, a = ANCHORS[0];
    for (const z of ANCHORS) { x -= z[3]; if (x <= 0) { a = z; break; } }
    const lat = Math.max(-60, Math.min(70, a[1] + (R() - 0.5) * 2.4)), lon = a[2] + (R() - 0.5) * 3.6;
    seen[a[0]] = (seen[a[0]] || 0) + 1;
    const km = gcKm(HOME.lat, HOME.lon, lat, lon);
    const [mla, mlo] = midpoint(HOME.lat, HOME.lon, lat, lon);
    const listen = {};
    for (const b of BANDS) listen[b] = R() < { 7: 0.62, 10: 0.42, 14: 0.72, 18: 0.3, 28: 0.34 }[b] ? 0.1 + R() * 0.25 : 0;
    rx.push({ name: a[0] + "-" + String(100 + Math.floor(R() * 900)), lat, lon, km, az: bearing(HOME.lat, HOME.lon, lat, lon), mla, mlo,
      sens: gauss(R) * 3, listen, reg: regionOf(lat, lon), grid: grid4(lat, lon) });
  }
  const names = new Set();
  for (const r of rx) { while (names.has(r.name)) r.name = r.name.replace(/\d+$/, (d) => String(+d + 1)); names.add(r.name); }
  // neighbors for the reference-beacon check (they keep the same antennas throughout)
  const NB = [{ call: "NB1", off: -1.2 }, { call: "NB2", off: 1.6 }];
  const segs = demoSegments(now);
  const inB = (t) => segs.some((s) => s.cfg === "B" && t >= s.start && t < s.end);
  const inExp = (t) => t >= segs[0].start && t < segs[segs.length - 1].end;
  const driftFrom = DRIFT_FROM(now);
  const spots = [];
  const t0 = now - 30 * 86400;
  for (let t = Math.ceil(t0 / 600) * 600; t <= now; t += 600) {
    const band = BANDS[(t / 600) % BANDS.length];
    const [sl, sd] = subsolar(t);
    const eT = elev(HOME.lat, HOME.lon, sl, sd);
    const day = Math.floor(t / 86400);
    // day-to-day propagation, shared by every path; the vertical's days happened to be a little better
    const dayF = hgauss(day, 3) * 1.1 + (inB(t) ? 2.4 : 0);
    const vert = inB(t);
    for (let i = 0; i < rx.length; i++) {
      const r = rx[i], p = r.listen[band];
      if (!p || hash(t, i, 1) > p) continue;
      if (hash(day, i, 2) < 0.1 + 0.18 * hash(day, 99)) continue; // receiver off that day
      const eR = elev(r.lat, r.lon, sl, sd), eM = elev(r.mla, r.mlo, sl, sd);
      const d = r.km, grey = Math.abs(eT) < 6 || Math.abs(eR) < 6, dayM = eM > 5, nightM = eM < -8;
      let s = -14 - 8 * Math.log10(1 + d / 800) + r.sens + dayF;
      if (band === 7) s += dayM ? -Math.max(0, d - 800) / 1000 * 2.4 : nightM ? 2.5 : 0;
      else if (band === 10) s += dayM ? -Math.max(0, d - 1200) / 1000 * 1.1 : 1;
      else if (band === 14) { if (d < 1200) s -= 12 - d / 100; if (nightM && d > 2500 && !grey) s -= 13; if (dayM) s += 1; if (grey) s += 4; }
      else if (band === 18) { if (d < 1500) s -= 14 * (1 - d / 1500); if (eM < -6) s -= 25; else if (dayM) s += 2; }
      else if (band === 28) { if (d < 2000) s -= 16 * (1 - d / 2000); if (eM < -2) s -= 35; else s += 1 + (dayM ? 1.5 : 0); }
      // slow fading for this receiver this hour, and fast fading for this cycle
      const slow = hgauss(i, Math.floor(t / 3600), band) * 2.2;
      const common = s + slow;
      // the vertical: lower angle, so better far away and weaker close in
      const ant = vert ? (d > 3000 ? 2.6 : d < 1200 ? -6.5 : -6.5 + (d - 1200) / 1800 * 9.1) * (band === 7 ? 1.15 : band === 14 ? 0.9 : 1) : 0;
      const fast = hgauss(t, i, 9) * 3.2;
      const snr = Math.round(Math.min(10, common + ant + fast));
      if (snr < -28 - hgauss(t, i, 5) * 0.8) continue;
      const drifting = band === 7 && t > driftFrom;
      const drift = drifting ? (hash(t, i, 11) < 0.07 ? (hash(t, i, 12) < 0.5 ? -1 : 1) : 0) : hash(t, i, 13) < 0.003 ? 1 : 0;
      const sp = { t, band, rx: i, snr, drift, freq: DIAL[band] + 23 + Math.round(hgauss(t, i, 14) * 1.4) + (drifting ? 3 : 0), cls: grey ? "g" : eT >= 6 && eR >= 6 ? "d" : eT <= -6 && eR <= -6 ? "n" : "m", sunT: sunCls(eT) };
      if (inExp(t)) {
        sp.nbs = [];
        NB.forEach((n, k) => { if (hash(t, i, 20 + k) < 0.55) sp.nbs.push([n.call, Math.round(common + n.off + hgauss(t, i, 30 + k) * 3.2)]); });
      }
      spots.push(sp);
    }
  }
  SIM = { now, rx, spots, segs };
  return SIM;
}

/* ---------------- shapes the dashboards expect ---------------- */
function group(list, key) { const m = new Map(); for (const x of list) { const k = key(x); let a = m.get(k); if (!a) m.set(k, (a = [])); a.push(x); } return m; }
const uniq = (list, f) => new Set(list.map(f)).size;
const ns = (sp) => sp.snr - POWER + 30;

export function main(H) {
  const { now, rx, spots } = sim();
  const from = now - H * 3600;
  const S = spots.filter((s) => s.t > from);
  const d1 = (s) => s.t > now - 86400;
  const bands = [...group(S, (s) => s.band)].map(([b, l]) => [b, l.filter(d1).length, l.length, uniq(l, (s) => s.rx), Math.round(Math.max(...l.map((s) => rx[s.rx].km))), Math.max(...l.map((s) => s.t)), r1(l.reduce((a, s) => a + s.snr, 0) / l.length)]).sort((a, b) => a[0] - b[0]);
  const reporters = [...group(S, (s) => s.rx + "|" + s.band)].map(([, l]) => {
    const r = rx[l[0].rx];
    return [r.name, Math.round(r.lat * 100) / 100, Math.round(r.lon * 100) / 100, l[0].band, l.length, Math.max(...l.map((s) => s.snr)), r1(l.reduce((a, s) => a + s.snr, 0) / l.length), Math.round(r.km), Math.round(r.az), Math.max(...l.map((s) => s.t))];
  }).sort((a, b) => b[4] - a[4]);
  const heat = [...group(S, (s) => s.band + "|" + new Date(s.t * 1000).getUTCHours())].map(([k, l]) => [+k.split("|")[0], +k.split("|")[1], l.length]);
  const timeline = [...group(S, (s) => s.band + "|" + Math.floor(s.t / 3600) * 3600)].map(([k, l]) => [+k.split("|")[0], +k.split("|")[1], l.length]).sort((a, b) => a[1] - b[1]);
  const cycles = [...new Set(spots.filter(d1).map((s) => s.t))].sort((a, b) => a - b);
  return {
    call: DEMO_CALL, demo: true,
    totals: { spots24: S.filter(d1).length, spots7: S.length, reporters: uniq(S, (s) => s.rx), last: Math.max(...S.map((s) => s.t)) },
    detectedGrid: HOME.grid, home: Object.assign({}, HOME), bands, reporters, heat, timeline, cycles, range: H, fetched: now,
  };
}

function weekPart(H) {
  const { now, rx, spots } = sim();
  const S = spots.filter((s) => s.t > now - H * 3600);
  const hr = [...group(S, (s) => s.band + "|" + new Date(s.t * 1000).getUTCHours() + "|" + rx[s.rx].reg)].map(([k, l]) => {
    const [b, h, reg] = k.split("|");
    return [+b, +h, reg, l.length, uniq(l, (s) => s.rx), Math.round(Math.max(...l.map((s) => rx[s.rx].km))), r1(q(l.map(ns), 0.5))];
  });
  const nowRows = [...group(S, (s) => s.band + "|" + rx[s.rx].reg)].map(([k, l]) => {
    const [b, reg] = k.split("|"), a = (sec) => l.filter((s) => s.t > now - sec), l24 = a(86400);
    return [+b, reg, Math.max(...l.map((s) => s.t)), a(3600).length, a(10800).length, l24.length, l.length, uniq(l24, (s) => s.rx), uniq(l, (s) => s.rx),
      l24.length ? Math.round(Math.max(...l24.map((s) => rx[s.rx].km))) : 0, Math.round(Math.max(...l.map((s) => rx[s.rx].km))), r1(q(l.map(ns), 0.5))];
  });
  const db = (km) => (km < 1000 ? 0 : km < 3000 ? 1 : km < 6000 ? 2 : km < 10000 ? 3 : 4);
  const grey = [...group(S, (s) => s.band + "|" + db(rx[s.rx].km) + "|" + s.cls)].map(([k, l]) => { const [b, d, c] = k.split("|"); return [+b, +d, c, l.length]; });
  const hd = [...group(S, (s) => s.band + "|" + new Date(s.t * 1000).getUTCHours() + "|" + Math.floor(rx[s.rx].km / 250))].map(([k, l]) => k.split("|").map(Number).concat(l.length));
  const skip = [...group(S, (s) => s.band + "|" + Math.floor(rx[s.rx].km / 250) + "|" + s.sunT)].map(([k, l]) => { const [b, kb, sun] = k.split("|"); return [+b, +kb, sun, l.length]; });
  const fq = [...group(S, (s) => s.band + "|" + Math.floor(s.t / 3600) * 3600)].map(([k, l]) => {
    const [b, t] = k.split("|").map(Number);
    return [b, t, l.length, Math.round(q(l.map((s) => s.freq), 0.5)), Math.round(l.reduce((a, s) => a + s.drift, 0) / l.length * 100) / 100, l.filter((s) => s.drift).length, r1(q(l.map(ns), 0.5))];
  });
  const pw = [...group(S, (s) => s.band)].map(([b, l]) => [b, l.length, r1(q(l.map(ns), 0.5)), r1(q(l.map(ns), 0.9)), POWER]);
  return { hr, now: nowRows, grey, hd, skip, fq, pw };
}

function replayPart() {
  const { now, rx, spots } = sim();
  const grids = [], gi = new Map(), f = [];
  for (const [k, l] of group(spots.filter((s) => s.t > now - 86400), (s) => Math.floor(s.t / 1200) * 1200 + "|" + s.band + "|" + rx[s.rx].grid)) {
    const [t, b, g] = k.split("|");
    if (!gi.has(g)) { gi.set(g, grids.length); grids.push(g); }
    f.push([+t, +b, gi.get(g), l.length, Math.max(...l.map((s) => s.snr))]);
  }
  return { step: 1200, grids, f };
}

function daysPart() {
  const { now, rx, spots } = sim();
  const today = Math.floor(now / 86400) * 86400, simFrom = today - 29 * 86400;
  const daily = [];
  for (const [d, l] of group(spots.filter((s) => s.t >= simFrom), (s) => Math.floor(s.t / 86400) * 86400)) {
    daily.push([d, -99, uniq(l, (s) => s.rx), l.length, Math.round(Math.max(...l.map((s) => rx[s.rx].km)))]);
    for (const [b, lb] of group(l, (s) => s.band)) daily.push([d, b, uniq(lb, (s) => s.rx), lb.length, Math.round(Math.max(...lb.map((s) => rx[s.rx].km)))]);
  }
  // earlier in the year: made-up daily totals with the seasons, a slow solar trend and a summer break
  for (let d = today - 364 * 86400; d < simFrom; d += 86400) {
    const k = (d - (today - 364 * 86400)) / 86400;
    if (k > 175 && k < 186) continue;
    const season = 1 + 0.18 * Math.cos(((new Date(d * 1000).getUTCMonth() + 0.5) / 12) * 2 * Math.PI);
    const base = 150 * season * (0.85 + 0.25 * Math.sin(k / 27)) * (1 + hgauss(d, 41) * 0.12);
    let all = 0, n = 0;
    BANDS.forEach((b, i) => {
      const share = [0.34, 0.24, 0.42, 0.16, 0.12][i] * (b === 28 ? season * season : 1);
      const v = Math.max(0, Math.round(base * share * (1 + hgauss(d, b) * 0.2)));
      if (!v) return;
      daily.push([d, b, v, v * 9, Math.round(Math.min(19000, 4000 + base * 40 * (b >= 14 ? 1.3 : 0.7) * (1 + hgauss(d, b, 2) * 0.25)))]);
      all += v; n += v * 9;
    });
    daily.push([d, -99, Math.round(all * 0.78), n, 18000 - Math.round(hash(d, 3) * 4000)]);
  }
  return { daily };
}

function recPart() {
  const { rx, spots } = sim();
  const rec = [];
  for (const [b, l] of group(spots, (s) => s.band)) {
    const far = l.reduce((m, s) => (rx[s.rx].km > rx[m.rx].km ? s : m), l[0]);
    const dx = l.filter((s) => rx[s.rx].km >= 10000);
    const best = dx.reduce((m, s) => (!m || s.snr > m.snr ? s : m), null);
    rec.push([b, rx[far.rx].name, Math.round(rx[far.rx].km), far.t, best ? best.snr : null, best ? rx[best.rx].name : "", uniq(dx, (s) => s.rx)]);
  }
  return { rec: rec.sort((a, b) => a[0] - b[0]) };
}

function firstPart() {
  const { now, rx, spots } = sim();
  const firstHeard = new Map();
  for (const s of spots) if (!firstHeard.has(s.rx) || s.t < firstHeard.get(s.rx)) firstHeard.set(s.rx, s.t);
  const sq = new Map();
  rx.forEach((r, i) => {
    if (!firstHeard.has(i) && hash(i, 7) < 0.4) return;
    // most receivers have been hearing the beacon for months; a few are new
    const fresh = hash(i, 8) < 0.025;
    const t = fresh && firstHeard.has(i) ? firstHeard.get(i) : now - Math.round((40 + hash(i, 9) * 320) * 86400);
    const k = Math.round(r.lat) + "," + Math.round(r.lon);
    const a = sq.get(k);
    if (!a) sq.set(k, [Math.round(r.lat), Math.round(r.lon), t, 20 + Math.round(hash(i, 10) * 900)]);
    else { a[2] = Math.min(a[2], t); a[3] += 20; }
  });
  return { first: [...sq.values()] };
}

function nbPart(anon) {
  const n = (s) => (anon ? s : s.replace("Neighbor", "NEARBY"));
  return { nb: [[n("Neighbor A"), 14, 812, 1.8, 96, 40], [n("Neighbor A"), 7, 455, -0.6, 61, 40], [n("Neighbor B"), 10, 233, -2.3, 38, 120], [n("Neighbor C"), 14, 129, 3.1, 27, 150]], days: 3 };
}

function healthPart() {
  const { now, rx, spots } = sim();
  const S = spots.filter((s) => s.t > now - 15 * 86400);
  const out = [];
  const row = (d, b, rg, l) => out.push([d, b, rg, l.length, uniq(l, (s) => s.rx), r1(q(l.map(ns), 0.5)), l.filter((s) => s.drift).length, b === -99 ? 0 : Math.round(q(l.map((s) => s.freq), 0.5))]);
  for (const [d, l] of group(S, (s) => Math.floor((now - s.t) / 86400))) {
    if (d > 14) continue;
    row(d, -99, "ALL", l);
    for (const [b, lb] of group(l, (s) => s.band)) {
      row(d, b, "ALL", lb);
      for (const [rg, lr] of group(lb, (s) => rx[s.rx].reg)) row(d, b, rg, lr);
    }
  }
  return { hl: out };
}

function covPart(H) {
  const { now, rx, spots } = sim();
  const S = spots.filter((s) => s.t > now - H * 3600);
  const g = [];
  const add = (b, l) => { for (const [sq, ls] of group(l, (s) => rx[s.rx].grid)) g.push([b, sq, uniq(ls, (s) => Math.floor(s.t / 3600)), ls.length, uniq(ls, (s) => s.rx), r1(q(ls.map(ns), 0.5))]); };
  add(-99, S);
  const hrs = [[-99, uniq(S, (s) => Math.floor(s.t / 3600))]];
  for (const [b, l] of group(S, (s) => s.band)) { add(b, l); hrs.push([b, uniq(l, (s) => Math.floor(s.t / 3600))]); }
  return { g, hrs };
}

export function part(name, H, anon) {
  if (name === "week") return weekPart(H);
  if (name === "replay") return replayPart();
  if (name === "days") return daysPart();
  if (name === "rec") return recPart();
  if (name === "first") return firstPart();
  if (name === "nb") return nbPart(anon);
  if (name === "rx") return { heard: [] };
  if (name === "health") return healthPart();
  if (name === "cov") return covPart(H);
  throw new Error("unknown part " + name);
}

/* ---------------- the sample experiment ---------------- */
export function experiment(exp, pw) {
  const { now, rx, spots } = sim();
  const segs = (exp.segments || []).map((s) => [s.cfg, s.start, Math.min(now, s.end || now)]);
  const cfgOf = (t) => { for (const [c, a, b] of segs) if (t >= a && t < b) return c; return null; };
  const bands = (exp.bands || []).map(Number);
  const P = { A: pw.A == null ? POWER : pw.A, B: pw.B == null ? POWER : pw.B };
  const S = [];
  for (const s of spots) { const c = cfgOf(s.t); if (c && (!bands.length || bands.includes(s.band))) S.push([c, s]); }
  const nrm = (c, s) => s.snr - P[c] + 30;
  const pairs = [];
  for (const [, l] of group(S, ([, s]) => s.band + "|" + s.rx + "|" + Math.floor(new Date(s.t * 1000).getUTCHours() / 3))) {
    const a = l.filter(([c]) => c === "A"), b = l.filter(([c]) => c === "B");
    if (!a.length || !b.length) continue;
    const s0 = l[0][1], r = rx[s0.rx];
    pairs.push([s0.band, r.name, Math.floor(new Date(s0.t * 1000).getUTCHours() / 3), a.length, b.length, r1(q(a.map(([c, s]) => nrm(c, s)), 0.5)), r1(q(b.map(([c, s]) => nrm(c, s)), 0.5)), Math.round(r.lat * 100) / 100, Math.round(r.lon * 100) / 100, Math.round(r.km)]);
  }
  const reach = [];
  for (const [c, l] of group(S, ([c]) => c)) {
    const all = l.map(([, s]) => s);
    reach.push([c, -99, all.length, uniq(all, (s) => s.rx), Math.round(Math.max(...all.map((s) => rx[s.rx].km))), uniq(all, (s) => Math.floor(s.t / 3600)), r1(q(all.map(ns), 0.5)), POWER]);
    for (const [b, lb] of group(all, (s) => s.band)) reach.push([c, b, lb.length, uniq(lb, (s) => s.rx), Math.round(Math.max(...lb.map((s) => rx[s.rx].km))), uniq(lb, (s) => Math.floor(s.t / 3600)), r1(q(lb.map(ns), 0.5)), POWER]);
  }
  const rg = [];
  for (const [k, l] of group(S, ([c, s]) => c + "|" + rx[s.rx].reg)) { const [c, reg] = k.split("|"); rg.push([c, reg, uniq(l, ([, s]) => s.rx), l.length]); }
  const refRows = [];
  for (const [k, l] of group(S.flatMap(([c, s]) => (s.nbs || []).map((n) => [c, s, n])), ([c, s, n]) => n[0] + "|" + s.band + "|" + c)) {
    const [nb, b, c] = k.split("|");
    refRows.push([nb === "NB1" ? "Reference A" : "Reference B", +b, c, l.length, r1(q(l.map(([cc, s, n]) => nrm(cc, s) - (n[1] - POWER + 30)), 0.5)), uniq(l, ([, s]) => s.rx), nb === "NB1" ? 90 : 150]);
  }
  const days = segs.reduce((s, [, a, b]) => s + (b - a), 0) / 86400;
  return { pairs, reach, rg, same: [], ref: { rows: refRows, days }, refErr: null };
}

// Configurations, the experiment and a station log for the demo's Experiments page.
export function demoSetup() {
  const { now, segs } = sim();
  return {
    configs: [
      { id: "demo-a", call: DEMO_CALL, name: "84 ft doublet", antenna: "84 ft doublet, inverted V", height: "35 ft at the apex", feedline: "450 Ω ladder line, 4:1 balun, then RG-8X", feedLen: "40 ft ladder line + 25 ft coax", power: 0.2, rig: "QRP Labs U3S at 200 mW", notes: "The station's everyday antenna." },
      { id: "demo-b", call: DEMO_CALL, name: "43 ft vertical", antenna: "43 ft vertical, 16 radials", height: "Ground mounted", feedline: "RG-213 through a 4:1 unun at the base", feedLen: "75 ft", power: 0.2, rig: "QRP Labs U3S at 200 mW", notes: "" },
    ],
    experiments: [
      { id: "demo-x", name: "Doublet or vertical?", call: DEMO_CALL, callB: "", design: "seq", cfgA: "demo-a", cfgB: "demo-b", segments: segs.map((s) => Object.assign({}, s)), bands: [], ref: { auto: true, calls: [] },
        notes: "Switched antennas at 00:00 UTC each day with a coax switch, same transmitter and power throughout.", created: segs[0].start - 3600 },
    ],
    events: [
      { id: "demo-e1", call: DEMO_CALL, t: now - 29 * 86400 + 5 * 3600, kind: "feedline", text: "Replaced the RG-58 run with LMR-400" },
      { id: "demo-e2", call: DEMO_CALL, t: DRIFT_FROM(now) - 1800, kind: "transmitter", text: "Moved the U3S to a new 5 V supply" },
    ],
  };
}
