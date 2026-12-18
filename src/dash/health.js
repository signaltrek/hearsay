// Station health: the last 24 hours against the 14 days before, looking for the things that point at a
// fault at the station rather than the bands: fewer reports, regions that usually hear you going quiet,
// a weaker signal, drift or a frequency jump, a band that's stopped. Propagation can cause all of these,
// so it says so and shows the day's solar numbers alongside.
import { scaleLinear } from "d3-scale";
import { bandLabel, el, sv, fmt, regionName, airStatus, median, eventMarks } from "./util.js";
import { lazyPanel, detailBar } from "./deep.js";

const DOT = { ok: "#51cf66", watch: "#fcc419", bad: "#ff6b6b", na: "rgba(255,255,255,.25)" };
const q = (a, p) => { const s = a.slice().sort((x, y) => x - y); if (!s.length) return null; const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
const dB = (v) => (v > 0 ? "+" : v < 0 ? "\u2212" : "") + fmt(Math.abs(v), 1) + " dB";
const list = (a) => (a.length <= 2 ? a.join(" and ") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);

export function healthPanel(ctx) {
  const C = { root: ctx.root, base: ctx.root.getAttribute("data-more"), call: ctx.p.call, now: ctx.now };
  if (!C.base) return null;
  return lazyPanel(C, "Station health",
    "The last 24 hours compared with the 14 days before, looking for signs of trouble at the station rather than on the bands.",
    ["health"], (h) => build(h, ctx), "wd-full wd-health");
}

export function healthChecks(h, ctx) {
  const rows = (h.data.hl || []).map((r) => ({ d: +r[0], b: +r[1], rg: String(r[2]), n: +r[3], rx: +r[4], med: r[5] == null ? null : +r[5], drift: +r[6], f: +r[7] }));
  const all = new Map(), band = new Map(), reg = new Map();
  for (const r of rows) {
    if (r.d > 14) continue;
    if (r.b === -99) all.set(r.d, r);
    else if (r.rg === "ALL") { let m = band.get(r.b); if (!m) band.set(r.b, (m = new Map())); m.set(r.d, r); }
    else { let m = reg.get(r.rg); if (!m) reg.set(r.rg, (m = new Map())); const x = m.get(r.d); m.set(r.d, x ? Object.assign({}, x, { n: x.n + r.n, rx: x.rx + r.rx }) : r); }
  }
  const baseDays = [];
  for (let d = 1; d <= 14; d++) if (all.get(d) && all.get(d).n > 0) baseDays.push(d);
  const st = airStatus(ctx.p, ctx.now);
  const checks = [{ key: "air", title: "On the air?", status: st.state === "on" ? "ok" : st.state === "warm" ? "watch" : "bad", text: st.verdict }];
  const today = all.get(0);
  if (baseDays.length < 3) {
    checks.push({ key: "hist", title: "History", status: "na", text: "Not enough history yet: the other checks need at least three days with spots in the last two weeks." });
    return { checks, baseDays, all };
  }
  // reports
  const rxs = baseDays.map((d) => all.get(d).rx), lo = q(rxs, 0.25), hi = q(rxs, 0.75), mid = median(rxs);
  const nowRx = today ? today.rx : 0, ratio = mid ? nowRx / mid : 1;
  checks.push({ key: "rx", title: "Reception reports", status: ratio >= 0.6 ? "ok" : ratio >= 0.35 ? "watch" : "bad",
    text: fmt(nowRx) + " stations heard it in the last 24 hours; usually " + (Math.round(lo) === Math.round(hi) ? fmt(mid) : fmt(lo) + "\u2013" + fmt(hi)) + (ratio < 0.6 ? " (" + Math.round((1 - ratio) * 100) + "% fewer)." : ".") });
  // coverage
  const regular = [], missing = [];
  for (const [rg, m] of reg) {
    if (rg === "OTH") continue;
    const days = baseDays.filter((d) => m.get(d) && m.get(d).n > 0).length;
    if (days >= Math.max(3, baseDays.length * 0.6)) { regular.push(rg); if (!(m.get(0) && m.get(0).n > 0)) missing.push([rg, days]); }
  }
  checks.push({ key: "cov", title: "Coverage", status: !regular.length ? "na" : !missing.length ? "ok" : missing.length === 1 && regular.length > 2 ? "watch" : "bad",
    text: !regular.length ? "No region hears it regularly yet." : !missing.length ? "Heard in all " + regular.length + " regions that usually hear it."
      : "Not heard in " + list(missing.map(([rg]) => regionName(rg))) + " in the last 24 hours" + (missing.length === 1 ? " (usually heard there " + missing[0][1] + " of " + baseDays.length + " days)." : ", though they usually hear it.") });
  // signal per watt, band by band so a different mix of bands doesn't fool it
  let wsum = 0, dsum = 0; const worst = [];
  for (const [b, m] of band) {
    const t = m.get(0); if (!t || t.n < 20 || t.med == null) continue;
    const bm = baseDays.map((d) => m.get(d)).filter((x) => x && x.n >= 20 && x.med != null).map((x) => x.med);
    if (bm.length < 3) continue;
    const dd = t.med - median(bm), w = Math.min(t.n, 500);
    wsum += w; dsum += dd * w; worst.push([b, dd]);
  }
  if (wsum) {
    const dd = dsum / wsum, w = worst.sort((a, b) => a[1] - b[1])[0];
    checks.push({ key: "snr", title: "Signal level", status: dd > -3 ? "ok" : dd > -6 ? "watch" : "bad",
      text: (Math.abs(dd) < 1 ? "About the same as usual" : dB(dd) + " compared with usual") + " (median SNR scaled to 1 W)" + (w && w[1] < -4 && dd > -3 ? "; " + bandLabel(w[0]) + " is " + dB(w[1]) + "." : ".") });
  } else checks.push({ key: "snr", title: "Signal level", status: "na", text: "Not enough spots in the last 24 hours to compare." });
  // drift and frequency
  const fq = [];
  let fqStatus = "ok";
  for (const [b, m] of band) {
    const t = m.get(0); if (!t || t.n < 30) continue;
    const bd = baseDays.map((d) => m.get(d)).filter((x) => x && x.n >= 20);
    if (bd.length < 3) continue;
    const share = t.drift / t.n, baseShare = bd.reduce((s, x) => s + x.drift, 0) / Math.max(1, bd.reduce((s, x) => s + x.n, 0));
    if (share >= Math.max(0.03, baseShare * 3)) {
      fq.push("drift reported on " + fmt(share * 100, share < 0.1 ? 1 : 0) + "% of " + bandLabel(b) + " spots (usually " + fmt(baseShare * 100, 1) + "%)");
      fqStatus = share >= 0.1 ? "bad" : fqStatus === "bad" ? "bad" : "watch";
    }
    const fs = bd.map((x) => x.f).filter(Boolean), spread = q(fs, 0.9) - q(fs, 0.1), shift = t.f - median(fs);
    if (t.f && fs.length >= 3 && spread < 15 && Math.abs(shift) > 20) {
      fq.push(bandLabel(b) + " moved " + (shift > 0 ? "up " : "down ") + fmt(Math.abs(shift)) + " Hz from where it usually sits");
      if (fqStatus === "ok") fqStatus = "watch";
    }
  }
  checks.push({ key: "freq", title: "Frequency and drift", status: fqStatus, text: fq.length ? fq.map((x, i) => (i ? x : x[0].toUpperCase() + x.slice(1))).join("; ") + "." : "Steady, and drift is no more common than usual." });
  // bands that stopped
  const quiet = [];
  for (const [b, m] of band) {
    const days = baseDays.filter((d) => m.get(d) && m.get(d).n > 0).length;
    if (days >= baseDays.length * 0.7 && !(m.get(0) && m.get(0).n > 0)) quiet.push([b, days]);
  }
  checks.push({ key: "bands", title: "Bands", status: quiet.length ? "watch" : "ok",
    text: quiet.length ? list(quiet.map(([b]) => bandLabel(b))) + " not heard in the last 24 hours (usually heard " + quiet[0][1] + " of " + baseDays.length + " days). If you didn't change the band plan, check the filter or antenna for " + (quiet.length > 1 ? "those bands." : "that band.")
      : "Every band it usually uses was heard in the last 24 hours." });
  return { checks, baseDays, all };
}

function build(h, ctx) {
  const { checks, all } = healthChecks(h, ctx);
  const det = detailBar("");
  const issues = checks.filter((c) => c.status === "watch" || c.status === "bad");
  const sol = ((h.solar && h.solar.days) || []).filter((r) => r[1] != null || r[3] != null);
  const lastSol = sol[sol.length - 1];
  const stormy = lastSol && lastSol[3] != null && lastSol[3] >= 20;
  const lead = issues.length
    ? issues.length + (issues.length === 1 ? " thing" : " things") + " to look at: " + issues.map((c) => c.title.toLowerCase()).join(", ") + "." + (stormy ? " The A index was " + lastSol[3] + " (" + lastSol[0] + "), so disturbed conditions could explain some of it." : "")
    : "Nothing unusual in the last 24 hours.";
  const ul = el("ul", { cls: "wd-hl" }, checks.map((c) => el("li", { cls: "wd-hl-" + c.status }, [
    el("i", { style: "background:" + DOT[c.status], "aria-hidden": "true" }),
    el("div", null, [el("b", { text: c.title }), el("span", { text: c.text })]),
    el("span", { cls: "wd-vh", text: { ok: "OK", watch: "Worth a look", bad: "Problem", na: "Not enough data" }[c.status] }),
  ])));
  // two weeks of daily receivers, with station-log flags
  const W = 480, H = 60, L = 4, R = 4, T = 6, B = 2;
  const days = []; for (let d = 14; d >= 0; d--) days.push([d, all.get(d) ? all.get(d).rx : 0]);
  const mx = Math.max(1, ...days.map((x) => x[1]));
  const x = scaleLinear().domain([ctx.now - 15 * 86400, ctx.now]).range([L, W - R]);
  const y = scaleLinear().domain([0, mx]).range([H - B, T]);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", class: "wd-hl-spark", role: "img", "aria-label": "Stations that heard the beacon each day for the last 15 days" });
  const bw = (W - L - R) / 15 - 3;
  for (const [d, v] of days) {
    const x0 = x(ctx.now - (d + 1) * 86400) + 1.5;
    const r = sv("rect", { x: x0, y: y(v), width: bw, height: Math.max(1, H - B - y(v)), rx: 2, fill: d === 0 ? "var(--hs-accent,#9fb4ff)" : "rgba(159,180,255,.35)" });
    const label = (d === 0 ? "Last 24 hours" : d === 1 ? "24 to 48 hours ago" : d + " to " + (d + 1) + " days ago") + ": " + fmt(v) + " stations";
    r.appendChild(sv("title", { text: label }));
    r.addEventListener("click", () => det.set(label));
    r.addEventListener("pointerenter", (ev) => { if (ev.pointerType === "mouse") det.set(label); });
    svg.appendChild(r);
  }
  const nEv = eventMarks(svg, ctx.p.call, (dt) => x(dt.getTime() / 1000), ctx.now - 15 * 86400, ctx.now, 2, H - B, det, false);
  const solTxt = lastSol ? "Latest solar flux " + (lastSol[1] ?? "\u2013") + ", A index " + (lastSol[3] ?? "\u2013") + " (" + lastSol[0] + ")." : "";
  return [el("p", { cls: "wd-lead", text: lead }), ul,
    el("div", { cls: "wd-hl-sparkwrap" }, [el("div", { cls: "wd-hl-cap", text: "Stations per day" + (nEv ? ", with changes from your station log" : "") }), svg,
      el("div", { cls: "wd-hl-ax" }, [el("span", { text: "2 weeks ago" }), el("span", { text: "last 24 h" })])]), det.node,
    el("p", { cls: "wd-fine", text: "Fewer reports, a missing region or a weaker signal can be the bands, not the station. Compare with nearby beacons in the Station tab before climbing the tower. " + solTxt })];
}
