// Antenna and station experiments: turn the query results into comparisons that hold up.
//
// Two estimates, both "B minus A" in dB of SNR scaled to 1 W:
//  - Matched receivers: the same receiver, on the same band, in the same 3-hour block of the day, heard
//    both configurations. Each match is the difference of its two medians. This removes differences in
//    who was listening, where they are and the time of day.
//  - Reference beacons (before/after designs): the same receiver decoded you and a nearby beacon in the
//    same 2-minute cycle, so propagation to that receiver was nearly identical for both. If you gained on
//    the beacons from A to B, the gain is yours, not the band's. (A difference in differences.)
//  - Side-by-side designs (two callsigns at once) are compared cycle by cycle, which is better still.
// Ranges are 90% intervals from a bootstrap that resamples whole receivers (or whole reference beacons),
// because spots from one receiver aren't independent of each other.
import { regionOf, regionName, REGIONS, bandLabel, hourLbl, tzOffsetH } from "../dash/util.js";

export const DIST = [[0, 1000, "under 1,000 km"], [1000, 3000, "1,000\u20133,000 km"], [3000, 6000, "3,000\u20136,000 km"], [6000, 10000, "6,000\u201310,000 km"], [10000, 1e9, "10,000 km and up"]];
const CAP = 10; // one receiver-hour can't count for more than 10 spots' worth

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function wmedian(items, val = (x) => x.d, wt = (x) => x.w) {
  const a = items.filter((x) => val(x) != null && !isNaN(val(x))).map((x) => [val(x), wt(x)]).sort((p, q) => p[0] - q[0]);
  const tot = a.reduce((s, x) => s + x[1], 0);
  if (!tot) return null;
  let acc = 0;
  for (let i = 0; i < a.length; i++) {
    acc += a[i][1];
    if (acc > tot / 2) return a[i][0];
    if (acc === tot / 2) return (a[i][0] + a[i + 1][0]) / 2;
  }
  return a[a.length - 1][0];
}
// Each receiver (or reference beacon) gets one value: the weighted median of its own matches, kept within
// ±15 dB. The estimate is the average of those, weighted by the square root of how much each one saw,
// so a single very busy receiver can't decide the result. The 90% range comes from resampling receivers.
function units(items, groupKey) {
  const groups = new Map();
  for (const it of items) { const k = groupKey(it); let g = groups.get(k); if (!g) groups.set(k, (g = [])); g.push(it); }
  const out = [];
  for (const g of groups.values()) {
    const v = wmedian(g);
    if (v != null) out.push([Math.max(-15, Math.min(15, v)), Math.sqrt(g.reduce((s, x) => s + x.w, 0))]);
  }
  return out;
}
const wmean = (u) => { let a = 0, b = 0; for (const [v, w] of u) { a += v * w; b += w; } return b ? a / b : null; };
export function bootstrap(u, iters = 500, seed = 7) {
  if (u.length < 5) return null;
  const R = rng(seed), est = new Float64Array(iters), n = u.length;
  for (let i = 0; i < iters; i++) {
    let a = 0, b = 0;
    for (let j = 0; j < n; j++) { const [v, w] = u[Math.floor(R() * n)]; a += v * w; b += w; }
    est[i] = a / b;
  }
  est.sort();
  return [est[Math.floor(iters * 0.05)], est[Math.floor(iters * 0.95)]];
}
function summarize(items, groupKey, iters) {
  const u = units(items, groupKey);
  return { est: wmean(u), n: items.length, rx: u.length, ci: bootstrap(u, iters) };
}

// Local-time label for a 3-hour UTC block (follows the UTC / local setting).
function hourBlock(hb) {
  const h0 = (((hb * 3 + tzOffsetH()) % 24) + 24) % 24;
  return [h0, hourLbl(h0) + "\u2013" + hourLbl((h0 + 3) % 24)];
}

export function analyze(data, exp, opt = {}) {
  const minN = opt.minN || 2;
  const pair = exp.design === "pair";
  // matched receivers (both designs)
  const matched = (data.pairs || []).filter((r) => r[3] >= minN && r[4] >= minN && r[5] != null && r[6] != null).map((r) => ({
    band: r[0], rx: r[1], hb: r[2], nA: r[3], nB: r[4], mA: r[5], mB: r[6], lat: r[7], lon: r[8], km: r[9], d: r[6] - r[5], w: Math.min(CAP, r[3], r[4]),
  }));
  // same cycle (side by side)
  const same = (data.same || []).filter((r) => r[3] >= 1 && r[4] != null).map((r) => ({ band: r[0], rx: r[1], hb: r[2], n: r[3], d: r[4], lat: r[5], lon: r[6], km: r[7], w: Math.min(CAP, r[3]) }));
  const primaryItems = pair && same.length ? same : matched;
  const byRx = (x) => x.rx;
  const main = summarize(primaryItems, byRx, 600);
  const matchedSum = pair && same.length ? summarize(matched, byRx, 600) : main;
  // absolute levels for the two cards, over the matched receivers only so they're comparable
  const absA = wmedian(matched, (x) => x.mA), absB = wmedian(matched, (x) => x.mB);

  // reference beacons
  let ref = null;
  if (!pair && data.ref && data.ref.rows) {
    const m = new Map();
    for (const [label, band, cfg, n, med, rxs, km] of data.ref.rows) {
      const k = label + "|" + band; let a = m.get(k); if (!a) m.set(k, (a = { label, band, km }));
      a[cfg] = { n, med, rxs };
    }
    const items = [];
    for (const a of m.values()) if (a.A && a.B && a.A.n >= 10 && a.B.n >= 10) items.push({ label: a.label, band: a.band, km: a.km, d: a.B.med - a.A.med, w: Math.min(200, a.A.n, a.B.n), nA: a.A.n, nB: a.B.n, rxs: Math.max(a.A.rxs, a.B.rxs) });
    const s = items.length ? summarize(items, (x) => x.label + "|" + x.band, 600) : null;
    ref = { items: items.sort((a, b) => b.w - a.w), est: s ? s.est : null, ci: s ? s.ci : null, beacons: new Set(items.map((x) => x.label)).size, days: data.ref.days };
  }
  const refOK = !!(ref && ref.items.length >= 2 && ref.beacons >= 1 && ref.est != null);
  // the headline: same-cycle for side by side; otherwise reference-adjusted when there's enough of it
  const head = pair && same.length ? { kind: "same", est: main.est, ci: main.ci, n: main.n, rx: main.rx }
    : refOK && ref.items.reduce((s, x) => s + x.w, 0) >= 60 ? { kind: "ref", est: ref.est, ci: ref.ci, n: matched.length, rx: matchedSum.rx }
      : { kind: "matched", est: matchedSum.est, ci: matchedSum.ci, n: matchedSum.n, rx: matchedSum.rx };

  // breakdowns use the primary items
  const breakdown = (keyOf, order, labelOf) => {
    const g = new Map();
    for (const it of primaryItems) { const k = keyOf(it); if (k == null) continue; let a = g.get(k); if (!a) g.set(k, (a = [])); a.push(it); }
    return order(g).map((k) => { const s = summarize(g.get(k), byRx, 300); return Object.assign({ key: k, label: labelOf(k) }, s); }).filter((x) => x.est != null);
  };
  const byRegion = breakdown((x) => regionOf(x.lat, x.lon), (g) => REGIONS.map((r) => r[0]).filter((k) => g.has(k) && k !== "OTH"), (k) => regionName(k));
  const byDist = breakdown((x) => DIST.findIndex(([a, b]) => x.km >= a && x.km < b), (g) => DIST.map((_, i) => i).filter((i) => g.has(i)), (i) => DIST[i][2]);
  const byBand = breakdown((x) => x.band, (g) => [...g.keys()].sort((a, b) => a - b), (b) => bandLabel(b));
  const byHour = breakdown((x) => x.hb, (g) => [...g.keys()].sort((a, b) => hourBlock(a)[0] - hourBlock(b)[0]), (hb) => hourBlock(hb)[1]);
  // one dot per receiver for the map
  const rxMap = new Map();
  for (const it of primaryItems) { let a = rxMap.get(it.rx); if (!a) rxMap.set(it.rx, (a = { rx: it.rx, lat: it.lat, lon: it.lon, km: it.km, list: [] })); a.list.push(it); }
  const receivers = [...rxMap.values()].map((a) => Object.assign(a, { d: wmedian(a.list), n: a.list.reduce((s, x) => s + (x.n || x.nA + x.nB), 0) })).sort((a, b) => a.n - b.n);

  // reach and volume, per configuration
  const reach = { A: {}, B: {} };
  for (const [cfg, b, n, rx, km, hours, med, pwr] of data.reach || []) if (reach[cfg]) reach[cfg][b] = { n, rx, km, hours, med, pwr };
  const regions = { A: new Map(), B: new Map() };
  for (const [cfg, reg, rx, n] of data.rg || []) if (regions[cfg]) regions[cfg].set(reg, { rx, n });

  return { head, main, matched: matchedSum, ref, refOK, refErr: data.refErr, absA, absB, byRegion, byDist, byBand, byHour, receivers, reach, regions, items: primaryItems, matchedItems: matched, sameItems: same, pair };
}

// Plain-language verdict. sign flips it when the report is shown as A compared with B.
export function verdict(res, names, sign = 1) {
  const h = res.head, est = h.est == null ? null : h.est * sign;
  const ci = h.ci ? [h.ci[0] * sign, h.ci[1] * sign].sort((a, b) => a - b) : null;
  const [ref, other] = sign > 0 ? [names.A, names.B] : [names.B, names.A];
  if (est == null || h.n < 12 || h.rx < 6) return { level: "thin", text: "Not enough matched reports yet to compare the two. Give each configuration more time on the air." };
  const amt = (v) => (Math.round(Math.abs(v) * 10) / 10).toFixed(1) + " dB";
  if (Math.abs(est) < 1 && (!ci || (ci[0] > -1.5 && ci[1] < 1.5))) return { level: "same", text: "Overall, no real difference: the two are within about 1 dB of each other" + (ci ? " (90% range " + fmtR(ci) + ")." : ".") };
  if (ci && ci[0] > 0.3) return { level: "clear", text: other + " comes out about " + amt(est) + " stronger than " + ref + " overall (90% range " + fmtR(ci) + ")." };
  if (ci && ci[1] < -0.3) return { level: "clear", text: other + " comes out about " + amt(est) + " weaker than " + ref + " overall (90% range " + fmtR(ci) + ")." };
  return { level: "lean", text: "Leaning " + (est > 0 ? other : ref) + " by about " + amt(est) + ", but the data can't rule out no difference yet" + (ci ? " (90% range " + fmtR(ci) + ")" : "") + ". More time, or another swap, would settle it." };
}
// The breakdowns that clearly favor one side, for a "but it depends" line.
export function contrasts(res, names, sign = 1) {
  // Needs a clear signal from enough receivers. In before-and-after tests each band's own propagation
  // changes between periods (12 m on a good day and a poor one), so bands are left out there.
  const pick = (list, what) => list.filter((b) => b.ci && b.n >= 20 && b.rx >= 8 && Math.abs(b.est) >= 2 && (b.ci[0] * sign > 0.5 || b.ci[1] * sign < -0.5)).map((b) => ({ what, label: b.label, est: b.est * sign }));
  const all = pick(res.byDist, "dist").concat(pick(res.byRegion, "region"), res.pair ? pick(res.byBand, "band") : []);
  if (!all.length) return null;
  const [ref, other] = sign > 0 ? [names.A, names.B] : [names.B, names.A];
  const best = all.slice().sort((a, b) => b.est - a.est)[0], worst = all.slice().sort((a, b) => a.est - b.est)[0];
  const say = (x) => (x.what === "dist" ? "at " + x.label : x.what === "band" ? "on " + x.label : "to " + x.label);
  const parts = [];
  if (best.est > 0) parts.push(other + " is " + (Math.round(best.est * 10) / 10).toFixed(1) + " dB stronger " + say(best));
  if (worst.est < 0) parts.push((parts.length ? "" : other + " is ") + (Math.round(-worst.est * 10) / 10).toFixed(1) + " dB weaker " + say(worst));
  if (!parts.length) return null;
  return (best.est > 0 && worst.est < 0 ? "But it depends where you want to be heard: " : "Where it shows most: ") + parts.join(", and ") + ".";
}
// When the matched figure and the reference-beacon figure disagree, it was probably the bands.
export function propNote(res, names) {
  if (res.head.kind !== "ref" || res.matched.est == null || res.ref.est == null) return null;
  const gap = res.matched.est - res.ref.est;
  if (Math.abs(gap) < 0.8) return "The reference beacons agree with the matched-receiver comparison, so the bands weren't tipping the scales.";
  return "Propagation seems to have favored " + (gap > 0 ? names.B : names.A) + "'s periods by about " + (Math.round(Math.abs(gap) * 10) / 10).toFixed(1) + " dB. The nearby beacons gained or lost the same amount, so that part isn't the antenna, and the headline figure leaves it out.";
}
export const fmtDb = (v) => (v == null || isNaN(v) ? "\u2013" : (v > 0 ? "+" : v < 0 ? "\u2212" : "") + (Math.round(Math.abs(v) * 10) / 10).toFixed(1) + " dB");
export const fmtR = (ci) => fmtDb(ci[0]) + " to " + fmtDb(ci[1]);
