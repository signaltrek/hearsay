// "Deeper analysis" section of the WSPR dashboard. Each panel loads its data only when it scrolls
// into view, from /wp-json/w5kv/v1/wspr-more?call=...&part=...
import { geoAzimuthalEquidistant, geoPath, geoCircle, geoGraticule10 } from "d3-geo";
import { scaleLinear, scaleSqrt, scaleLog, scaleTime, scaleSequential, scaleSequentialSqrt } from "d3-scale";
import { interpolateInferno, interpolatePlasma, interpolateViridis } from "d3-scale-chromatic";
import {
  bandLabel, bandColor, countries, el, sv, fmt, ago, hourLbl, panel, gridCenter,
  REGIONS, regionName, regionShort, countryNameOf, localHour, tzOffsetH, kmFmt, nowHour, tzOpt,
  RANGE, rangeText, rangeWhen, eventMarks,
} from "./util.js";
import { getJSON } from "./source.js";

// How long the browser keeps a part before asking the site again (the site has its own cache too).
const CLIENT_TTL = { week: 1800, replay: 900, days: 21600, rec: 21600, first: 21600, nb: 21600, rx: 3600, health: 1800, cov: 1800 };

// One cache for the whole page, so the dashboards and the comparison share requests.
const CACHE = new Map();
export function loadPart(_root, base, part) {
  const url = base + "&part=" + part;
  const c = CACHE.get(url);
  if (c && Date.now() / 1000 - c.t < CLIENT_TTL[part]) return c.p;
  const p = getJSON(url)
    .then((j) => { if (!j || !j.data) throw new Error("empty"); return j; });
  CACHE.set(url, { t: Date.now() / 1000, p });
  p.catch(() => { const x = CACHE.get(url); if (x && x.p === p) CACHE.delete(url); });
  return p;
}

// A panel whose body is built once its data has loaded, after it comes near the screen.
export function lazyPanel(ctx, title, note, parts, build, cls) {
  const body = el("div", { cls: "wd-lazy" }, [el("p", { cls: "wd-note wd-loading", text: "Loading…" })]);
  const sec = panel(title, note, [body], cls);
  let tries = 0;
  const go = () => {
    Promise.all(parts.map((pt) => loadPart(ctx.root, ctx.base, pt)))
      .then((data) => {
        const px = Math.round(body.clientWidth || 480);
        ctx.px = px; ctx.W = Math.max(320, Math.min(480, px));
        const out = build(...data);
        if (out === null) { sec.remove(); return; }
        body.replaceChildren(...[].concat(out).filter(Boolean));
      })
      .catch(() => {
        // the site spaces out its database requests; try again in a little over a minute
        body.replaceChildren(el("p", { cls: "wd-note wd-loading", text: tries < 3 ? "Still gathering this one\u2026" : "Couldn't load this right now. It will try again on the next refresh." }));
        if (tries++ < 3) setTimeout(() => { if (sec.isConnected) go(); }, 75000);
      });
  };
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { io.disconnect(); go(); } }, { rootMargin: "600px 0px" });
    requestAnimationFrame(() => io.observe(sec));
  } else go();
  return sec;
}

export function detailBar(text) {
  const node = el("div", { cls: "wd-detail", role: "status", "aria-live": "polite", text });
  return { node, set: (t) => { node.textContent = t; }, reset: () => { node.textContent = text; } };
}
// hover (mouse) or tap (touch) on an element shows a line of detail
function hoverDetail(elm, det, text) {
  elm.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") det.set(text); });
  elm.addEventListener("click", () => det.set(text));
}

const cap = (t) => t[0].toUpperCase() + t.slice(1);
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const dB = (v) => (v == null || isNaN(v) ? "–" : (v > 0 ? "+" : "") + fmt(v, 1) + " dB");
const dateLbl = (t) => new Date(t * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const median = (a) => { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const quant = (a, q) => { const s = a.slice().sort((x, y) => x - y); if (!s.length) return null; const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };

export function legendSwatches(items) {
  return el("div", { cls: "wd-swatches" }, items.map(([c, t]) => el("span", null, [el("i", { style: "background:" + c }), t])));
}
function gradientLegend(interp, left, right, label) {
  const stops = [0, .25, .5, .75, 1].map((t) => interp(t)).join(",");
  return el("div", { cls: "wd-grad" }, [el("span", { text: left }), el("i", { style: "background:linear-gradient(90deg," + stops + ")" }), el("span", { text: right }), label ? el("em", { text: label }) : null]);
}

// A table of colored cells (rows x columns) built with CSS grid.
function cellGrid({ rows, cols, colLabel, rowLabel, cell, nowCol, highlightRow, minCol = 0 }) {
  const g = el("div", { cls: "wd-cg", role: "table", style: `grid-template-columns:minmax(3.2em,auto) repeat(${cols.length},minmax(${minCol}px,1fr))` });
  g.appendChild(el("span", { cls: "wd-cg-corner" }));
  cols.forEach((c, ci) => g.appendChild(el("span", { cls: "wd-cg-h" + (ci === nowCol ? " now" : ""), text: colLabel(c, ci) })));
  rows.forEach((r, ri) => {
    g.appendChild(el("span", { cls: "wd-cg-r" + (highlightRow && highlightRow(r) ? " on" : ""), text: rowLabel(r) }));
    cols.forEach((c, ci) => {
      const v = cell(r, c, ri, ci) || {};
      const e = el("span", { cls: "wd-cg-c" + (ci === nowCol ? " now" : "") + (v.cls ? " " + v.cls : ""), style: v.color ? "background:" + v.color : null, text: v.text || "" });
      if (v.title) e.setAttribute("title", v.title);
      if (v.onPick) { e.addEventListener("pointerenter", (ev) => { if (ev.pointerType === "mouse") v.onPick(); }); e.addEventListener("click", v.onPick); }
      g.appendChild(e);
    });
  });
  return el("div", { cls: "wd-cg-wrap" }, [g]);
}

/* ------------------------------------------------------------------ */

export function deepSection(ctx) {
  const base = ctx.root.getAttribute("data-more");
  const wrap = el("div", { cls: "wd-deep" });
  if (!base) return wrap;
  const bandsK = ctx.S.bands.map((b) => b.band);
  const busiest = ctx.S.bands.slice().sort((a, b) => b.s7 - a.s7)[0];
  const C = Object.assign({}, ctx, {
    base, bands: bandsK, keep: ctx.S.keep,
    focus: ctx.active === "all" ? (busiest ? busiest.band : bandsK[0]) : ctx.active,
    bandOK: (b) => ctx.S.keep.has(b) && (ctx.active === "all" || b === ctx.active),
    call: ctx.p.call, home: ctx.p.home,
  });
  const fb = bandLabel(C.focus), sel = ctx.active === "all" ? "all bands" : bandLabel(ctx.active);
  const pick = (b) => (ctx.onPick ? () => ctx.onPick(b) : null);
  const bandChips = el("div", { cls: "wd-chips", role: "toolbar", "aria-label": "Filter this section by band" }, [
    el("button", { cls: "wd-chip" + (ctx.active === "all" ? " on" : ""), type: "button", text: "All bands", on: { click: pick("all") } }),
  ].concat(ctx.S.bands.map((b) => el("button", { cls: "wd-chip" + (ctx.active === b.band ? " on" : ""), type: "button", style: "--c:" + bandColor(b.band), on: { click: pick(b.band) } }, [el("i"), bandLabel(b.band)]))));
  wrap.appendChild(el("div", { cls: "wd-deep-head" }, [
    el("h2", { text: "Deeper analysis" }),
    el("p", { cls: "wd-note", text: "More ways to read the same spots: when and where each band opens, how the path runs, how the station compares, and the long-term record. Pick a band to filter everything in this section (these are the same buttons as at the top of the dashboard). Times are in your local time." + (globalThis.HEARSAY_TOURS ? " New to these charts? The ? button at the top has guided tours." : "") }),
    bandChips,
  ]));
  const grid = (...kids) => el("div", { cls: "wd-grid" }, kids.filter(Boolean));
  const X = ctx.extra || {};
  const TABS = [
    ["Right now", () => [
      lazyPanel(C, "Band conditions right now", "How recently each band was heard in each part of the world. The number in a cell is how many stations heard it there in the last 24 hours.", ["week"], (w) => nowPanel(w, C), "wd-full"),
      lazyPanel(C, "Replay the last 24 hours", "Every 20-minute slice of the last day on the map, with night shading and the greyline moving across. Press play, or drag the slider.", ["replay"], (r) => replayPanel(r, C), "wd-full"),
      grid(X.heat, X.timeline),
    ]],
    ["Propagation", () => [
      grid(lazyPanel(C, "How far each band reaches, by hour", "Farthest station that heard each band at each hour of the day, over the " + rangeText() + ". The outlined column is now.", ["week"], (w) => reachPanel(w, C)), lazyPanel(C, "Where " + fb + " goes, by hour", "Spots per region by hour of day, " + rangeText() + ", scaled per region so each one's best hours stand out." + (ctx.active === "all" ? " Showing the busiest band; pick a band at the top of this section to change it." : ""), ["week"], (w) => wherePanel(w, C))),
      grid(lazyPanel(C, "Daylight, darkness or greyline?", "For every spot, where the sun was at both ends of the path: all daylight, all darkness, mixed, or within 6° of the horizon at either end (the greyline). " + cap(rangeText()) + ", " + sel + ".", ["week"], (w) => greyPanel(w, C)), lazyPanel(C, "Skip zone", "Spots by distance, split by whether the sun was up at the transmitter. Gaps close to home are the skip zone, where the signal passes overhead. " + cap(rangeText()) + ", " + sel + ".", ["week"], (w) => skipPanel(w, C))),
      grid(lazyPanel(C, "Distance by hour of day", "Every spot of the " + rangeText() + " placed by the hour it was heard and how far away. Brighter means more spots. " + sel[0].toUpperCase() + sel.slice(1) + ".", ["week"], (w) => hourDistPanel(w, C)), X.rose),
    ]],
    ["Station", () => [
      grid(lazyPanel(C, "Signal per watt", "Reported SNR adjusted to what it would be at 1 W, so different power levels compare fairly. Dot is the median, the line runs to the strongest 10% of reports.", ["week"], (w) => perWattPanel(w, C)), X.scatter),
      lazyPanel(C, "Compared with nearby stations", "Other WSPR beacons within about 160 km. Each time the same receiver heard " + C.call + " and a neighbor in the same 2-minute cycle, the two SNRs (scaled to 1 W) are compared. Last 3 days. Other operators aren't named.", ["nb"], (n) => neighborPanel(n, C), "wd-full"),
      lazyPanel(C, "Frequency and drift", "Median reported frequency each hour, in Hz from that band's median over the " + rangeText() + ", and how often receivers reported drift. Some beacons pick a new spot in the 200 Hz WSPR window for every transmission and others stay put, so spread alone isn't a fault. Drift is the real health check: it should almost always be zero. Flags mark changes from your station log.", ["week"], (w) => stabilityPanel(w, C), "wd-full"),
      X.top,
    ]],
    ["Long term", () => [
      lazyPanel(C, "Records, past 12 months", "Farthest stations and best long-haul signals by band (each needed at least 2 spots, so one-off false decodes don't count), and the countries heard.", ["rec", "first"], (r, f) => recordsPanel(r, f, C), "wd-full"),
      lazyPanel(C, "A year on the air", "Stations that heard the beacon each day over the last 12 months (" + sel + "), with the 10.7 cm solar flux.", ["days"], (d) => yearPanel(d, C), "wd-full"),
      grid(lazyPanel(C, "Space weather", "Last 30 days: solar flux (10.7 cm), sunspot number and the planetary A index, plus this week's X-ray flares.", ["week"], (w) => spacePanel(w, C)), lazyPanel(C, "Reach vs. solar flux", "Each dot is one day: stations that heard the beacon against that day's solar flux. Color shows the A index (geomagnetic activity).", ["days"], (d) => fluxScatterPanel(d, C))),
      lazyPanel(C, "Stations " + C.call + " heard", "Signals this callsign decoded with its own WSPR receiver over the last 7 days.", ["rx"], (r) => rxPanel(r, C), "wd-full"),
    ]],
  ];
  // Four tabs instead of one long scroll; the choice survives band changes and refreshes.
  let cur = Math.min(TABS.length - 1, Math.max(0, ctx.root._deepTab | 0));
  const panes = TABS.map(() => el("div", { cls: "wd-subpane", role: "tabpanel" }));
  const built = TABS.map(() => false);
  const tabBtns = TABS.map(([name], i) => el("button", { type: "button", role: "tab", cls: "wd-subtab", text: name, on: { click: () => show(i) } }));
  function show(i) {
    cur = i; ctx.root._deepTab = i;
    if (!built[i]) { built[i] = true; TABS[i][1]().filter(Boolean).forEach((n) => panes[i].appendChild(n)); }
    panes.forEach((p, k) => { p.hidden = k !== i; });
    tabBtns.forEach((b, k) => { b.classList.toggle("on", k === i); b.setAttribute("aria-selected", k === i ? "true" : "false"); });
    window.dispatchEvent(new Event("resize"));
  }
  wrap.appendChild(el("div", { cls: "wd-subtabs", role: "tablist", "aria-label": "Analysis views" }, tabBtns));
  panes.forEach((p) => wrap.appendChild(p));
  show(cur);
  return wrap;
}

/* ---------------- band conditions now ---------------- */
function nowPanel(w, C) {
  const now = w.server_time || C.now;
  const rows = (w.data.now || []).filter((r) => C.keep.has(r[0]));
  const valid = (r) => r[6] >= 3 || r[8] >= 2;
  const m = new Map(rows.filter(valid).map((r) => [r[0] + "|" + r[1], r]));
  const regs = REGIONS.filter(([k]) => rows.some((r) => r[1] === k && valid(r)));
  if (!regs.length) return el("p", { cls: "wd-note", text: "No spots in the " + rangeText() + "." });
  const det = detailBar("Hover or tap a cell for details.");
  const lvl = (age) => (age < 3600 ? ["#51cf66", "open"] : age < 3 * 3600 ? ["#94d82d", "recent"] : age < 86400 ? ["#e0a800", "today"] : ["rgba(120,140,220,.28)", "week"]);
  const open = rows.filter((r) => valid(r) && now - r[2] < 3600).sort((a, b) => b[3] - a[3]);
  const openTxt = open.length
    ? "Heard in the last hour: " + open.slice(0, 8).map((r) => bandLabel(r[0]) + " to " + regionShort(r[1])).join(", ") + (open.length > 8 ? " and more" : "") + "."
    : "Nothing heard in the last hour" + (rows.length ? "; the most recent spot was " + ago(now - Math.max(...rows.map((r) => r[2]))) + "." : ".");
  const grid = cellGrid({
    rows: C.bands, cols: regs, minCol: 26,
    rowLabel: (b) => bandLabel(b), colLabel: (r) => r[1],
    highlightRow: (b) => b === C.active,
    cell: (b, reg) => {
      const r = m.get(b + "|" + reg[0]);
      if (!r) return { cls: "empty", onPick: () => det.set(bandLabel(b) + " to " + reg[2] + ": not heard " + rangeWhen() + ".") };
      const age = now - r[2], [color] = lvl(age);
      const t = bandLabel(b) + " to " + reg[2] + ": last heard " + ago(age) + " · " + fmt(r[7]) + " stations in 24 h (" + fmt(r[8]) + " " + rangeWhen() + ") · farthest " + kmFmt(r[9] || r[10]) + (r[11] != null ? " · median " + dB(r[11]) + " at 1 W" : "");
      return { color, text: r[7] ? fmt(r[7]) : "", cls: age < 3600 ? "hot" : "", onPick: () => det.set(t) };
    },
  });
  return [el("p", { cls: "wd-lead", text: openTxt }), grid, det.node,
    legendSwatches([["#51cf66", "last hour"], ["#94d82d", "last 3 hours"], ["#e0a800", "last 24 hours"], ["rgba(120,140,220,.28)", RANGE.h === 168 ? "earlier this week" : "earlier"]]),
    el("p", { cls: "wd-fine", text: regs.map((r) => r[1] + " " + r[2]).join(" · ") })];
}

/* ---------------- reach by hour ---------------- */
function hourCols() { const a = []; for (let h = 0; h < 24; h++) a.push(h); return a; }
const nowLocalHour = nowHour;
const hLabel = (h) => (h % 3 === 0 ? hourLbl(h).replace(/\s?([AP])M/i, (m, x) => x.toLowerCase()) : "");

function reachPanel(w, C) {
  const best = new Map(); // band|localHour -> {km, reg, n}
  for (const [b, h, reg, n, rx, km] of w.data.hr || []) {
    if (!C.keep.has(b)) continue;
    const k = b + "|" + localHour(h);
    let v = best.get(k); if (!v) best.set(k, (v = { km: 0, reg: null, n: 0, rx: 0 }));
    v.n += n; v.rx += rx;
    if (n >= 2 && km > v.km) { v.km = km; v.reg = reg; }
  }
  const color = scaleSequentialSqrt(interpolatePlasma).domain([0, 18000]).clamp(true);
  const det = detailBar("Hover or tap a cell for details.");
  const grid = cellGrid({
    rows: C.bands, cols: hourCols(), nowCol: nowLocalHour(),
    rowLabel: (b) => bandLabel(b), colLabel: (h) => hLabel(h), highlightRow: (b) => b === C.active,
    cell: (b, h) => {
      const v = best.get(b + "|" + h);
      if (!v || !v.km) return { cls: "empty", onPick: () => det.set(bandLabel(b) + " around " + hourLbl(h) + ": no spots") };
      return { color: color(v.km), onPick: () => det.set(bandLabel(b) + " around " + hourLbl(h) + ": farthest " + kmFmt(v.km) + (v.reg ? " (" + regionName(v.reg) + ")" : "") + " · " + fmt(v.n) + " spots " + rangeWhen()) };
    },
  });
  return [grid, det.node, gradientLegend((t) => color(t * 18000), "0", "18,000 km", "farthest distance")];
}

/* ---------------- where by hour ---------------- */
function wherePanel(w, C) {
  const per = new Map(); // reg -> [24] {n, rx, km}
  for (const [b, h, reg, n, rx, km] of w.data.hr || []) {
    if (b !== C.focus) continue;
    let a = per.get(reg); if (!a) per.set(reg, (a = Array.from({ length: 24 }, () => ({ n: 0, rx: 0, km: 0 }))));
    const c = a[localHour(h)]; c.n += n; c.rx += rx; c.km = Math.max(c.km, km);
  }
  const regs = REGIONS.filter(([k]) => per.has(k) && per.get(k).reduce((s, c) => s + c.n, 0) >= 3);
  if (!regs.length) return el("p", { cls: "wd-note", text: "Not enough spots on " + bandLabel(C.focus) + " " + rangeWhen() + "." });
  const det = detailBar("Hover or tap a cell for details.");
  const grid = cellGrid({
    rows: regs, cols: hourCols(), nowCol: nowLocalHour(),
    rowLabel: (r) => r[1], colLabel: (h) => hLabel(h),
    cell: (reg, h) => {
      const a = per.get(reg[0]), mx = Math.max(1, ...a.map((c) => c.n)), c = a[h];
      if (!c.n) return { cls: "empty", onPick: () => det.set(reg[2] + " around " + hourLbl(h) + ": no spots") };
      return { color: interpolateInferno(0.18 + 0.8 * Math.sqrt(c.n / mx)), onPick: () => det.set(reg[2] + " around " + hourLbl(h) + ": " + fmt(c.n) + " spots " + rangeWhen() + ", farthest " + kmFmt(c.km)) };
    },
  });
  return [grid, det.node, gradientLegend((t) => interpolateInferno(0.18 + 0.8 * t), "fewer", "more", "spots, per region")];
}

/* ---------------- 24-hour replay ---------------- */
function subsolar(date) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const doy = (date.getTime() - start) / 86400000;
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (doy + 10));
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60;
  let lon = -15 * (hours - 12); lon = ((lon + 540) % 360) - 180;
  return [lon, decl];
}

function replayPanel(rp, C) {
  const d = rp.data, step = d.step || 1200;
  const pts = (d.grids || []).map(gridCenter);
  const rows = (d.f || []).filter((r) => C.bandOK(r[1]) && pts[r[2]]);
  if (!rows.length) return el("p", { cls: "wd-note", text: "No spots in the last 24 hours" + (C.active === "all" ? "." : " on " + bandLabel(C.active) + ".") });
  const t0 = Math.min(...rows.map((r) => r[0])), t1 = Math.max(...rows.map((r) => r[0]));
  const nF = Math.round((t1 - t0) / step) + 1;
  const frames = Array.from({ length: nF }, () => []);
  for (const r of rows) frames[Math.round((r[0] - t0) / step)].push(r);
  const counts = frames.map((f) => f.length);

  const canvas = el("canvas", { cls: "wd-replay", role: "img", "aria-label": "Animated map of the last 24 hours of spots" });
  const ctx = canvas.getContext("2d");
  const home = C.home;
  const proj = geoAzimuthalEquidistant().rotate([-home.lon, -home.lat]).clipAngle(179.9);
  const path = geoPath(proj, ctx);
  const land = countries().land, borders = countries().borders, grat = geoGraticule10();
  let S = 0, dpr = 1, bg = null;
  function layout() {
    const w = Math.round(canvas.clientWidth || 600), r = Math.min(2, window.devicePixelRatio || 1);
    if (w === S && r === dpr && bg) return;
    S = w; dpr = r;
    canvas.width = Math.round(S * dpr); canvas.height = Math.round(S * dpr);
    proj.translate([S / 2, S / 2]).scale((S / 2 - 4) / Math.PI);
    bg = document.createElement("canvas"); bg.width = canvas.width; bg.height = canvas.height;
    const b = bg.getContext("2d"); b.setTransform(dpr, 0, 0, dpr, 0, 0);
    const p2 = geoPath(proj, b);
    b.beginPath(); p2({ type: "Sphere" }); b.fillStyle = "#0b1230"; b.fill();
    b.beginPath(); p2(grat); b.strokeStyle = "rgba(140,170,255,.07)"; b.lineWidth = .6; b.stroke();
    b.beginPath(); p2(land); b.fillStyle = "#1e2b5e"; b.fill();
    b.beginPath(); p2(borders); b.strokeStyle = "rgba(160,180,255,.2)"; b.lineWidth = .5; b.stroke();
    b.font = "10px ui-monospace,Menlo,monospace"; b.fillStyle = "rgba(255,255,255,.35)";
    for (const km of [5000, 10000, 15000]) {
      b.beginPath(); p2(geoCircle().center([home.lon, home.lat]).radius(km / 111.195)());
      b.setLineDash([3, 5]); b.strokeStyle = "rgba(255,255,255,.13)"; b.stroke(); b.setLineDash([]);
      b.fillText(kmFmt(km), S / 2 + 4, S / 2 - (km / 20015) * (S / 2 - 4) - 3);
    }
  }
  let cur = nF - 1, playing = false, speed = 1, last = 0, raf = 0, visible = true;
  const label = el("div", { cls: "wd-replay-time" });
  function draw() {
    layout();
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bg, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const tMid = new Date((t0 + cur * step + step / 2) * 1000);
    const [sl, sd] = subsolar(tMid), anti = [sl + 180, -sd];
    ctx.save(); ctx.beginPath(); path({ type: "Sphere" }); ctx.clip();
    ctx.beginPath(); path(geoCircle().center(anti).radius(96)()); ctx.fillStyle = "rgba(2,4,14,.30)"; ctx.fill();
    ctx.beginPath(); path(geoCircle().center(anti).radius(90)()); ctx.fillStyle = "rgba(2,4,14,.25)"; ctx.fill();
    ctx.beginPath(); path(geoCircle().center(anti).radius(84)()); ctx.fillStyle = "rgba(2,4,14,.2)"; ctx.fill();
    const f = Math.max(.7, S / 640);
    for (const [k, a] of [[2, .18], [1, .45], [0, 1]]) {
      const fr = frames[cur - k]; if (!fr) continue;
      for (const r of fr) {
        const xy = proj([pts[r[2]].lon, pts[r[2]].lat]); if (!xy) continue;
        ctx.globalAlpha = a; ctx.fillStyle = bandColor(r[1]);
        ctx.beginPath(); ctx.arc(xy[0], xy[1], (1.8 + Math.sqrt(r[3]) * 1.1) * f, 0, 2 * Math.PI); ctx.fill();
      }
    }
    ctx.globalAlpha = 1; ctx.restore();
    const h = proj([home.lon, home.lat]);
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(h[0], h[1], 4, 0, 2 * Math.PI); ctx.fill();
    ctx.beginPath(); path({ type: "Sphere" }); ctx.strokeStyle = "rgba(150,180,255,.3)"; ctx.lineWidth = 1; ctx.stroke();
    const t = new Date((t0 + cur * step) * 1000);
    label.textContent = t.toLocaleString(undefined, tzOpt({ weekday: "short", hour: "numeric", minute: "2-digit" })) + " · " + fmt(counts[cur]) + " grid squares heard it";
    slider.value = String(cur);
  }
  function tick(ts) {
    raf = 0;
    if (!playing || !canvas.isConnected) return;
    if (visible && ts - last > 420 / speed) { last = ts; cur = (cur + 1) % nF; draw(); }
    raf = requestAnimationFrame(tick);
  }
  const playBtn = el("button", { type: "button", cls: "wd-play", "aria-label": "Play", text: "▶" });
  const setPlay = (on) => {
    playing = on; playBtn.textContent = on ? "❚❚" : "▶"; playBtn.setAttribute("aria-label", on ? "Pause" : "Play");
    if (on) { if (cur === nF - 1) cur = 0; if (!raf) raf = requestAnimationFrame(tick); }
  };
  playBtn.addEventListener("click", () => setPlay(!playing));
  const slider = el("input", { type: "range", min: "0", max: String(nF - 1), step: "1", value: String(cur), "aria-label": "Time" });
  slider.addEventListener("input", () => { cur = +slider.value; setPlay(false); draw(); });
  const sp = el("div", { cls: "wd-seg wd-speed", role: "group", "aria-label": "Speed" }, [1, 2, 4].map((s) => {
    const b = el("button", { type: "button", cls: s === 1 ? "on" : "", text: s + "×" });
    b.addEventListener("click", () => { speed = s; sp.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); });
    return b;
  }));
  // activity sparkline under the slider
  const mx = Math.max(1, ...counts);
  const spark = sv("svg", { viewBox: `0 0 ${nF} 20`, preserveAspectRatio: "none", class: "wd-spark", "aria-hidden": "true" },
    counts.map((c, i) => sv("rect", { x: i + .1, y: 20 - (18 * c) / mx, width: .8, height: (18 * c) / mx, fill: "rgba(159,180,255,.55)" })));
  if ("IntersectionObserver" in window) new IntersectionObserver((e) => { visible = e[0].isIntersecting; }, { threshold: .1 }).observe(canvas);
  window.addEventListener("resize", () => { if (canvas.isConnected) draw(); });
  requestAnimationFrame(draw);
  return [el("div", { cls: "wd-replay-wrap" }, [canvas, label]),
    el("div", { cls: "wd-replay-ctl" }, [playBtn, el("div", { cls: "wd-replay-track" }, [spark, slider]), sp])];
}

/* ---------------- greyline ---------------- */
const DB_LABELS = ["under 1,000 km", "1,000–3,000 km", "3,000–6,000 km", "6,000–10,000 km", "10,000 km and up"];
const PATH = [["d", "#ffd43b", "all daylight"], ["m", "#9775fa", "mixed"], ["g", "#ff8787", "greyline"], ["n", "#4c6ef5", "all darkness"]];
function greyPanel(w, C) {
  const t = Array.from({ length: 5 }, () => ({ d: 0, m: 0, g: 0, n: 0 }));
  for (const [b, db, cls, n] of w.data.grey || []) if (C.bandOK(b) && t[db]) t[db][cls] = (t[db][cls] || 0) + n;
  const tot = t.map((r) => r.d + r.m + r.g + r.n);
  if (!tot.some(Boolean)) return el("p", { cls: "wd-note", text: "No spots to analyze." });
  const W = C.W || 480, rowH = 30, L = 120, R = 46, H = rowH * 5 + 6;
  const x = scaleLinear().domain([0, 1]).range([L, W - R]);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Share of spots by path lighting, per distance" });
  const det = detailBar("Hover or tap a bar for details.");
  t.forEach((r, i) => {
    const y = 3 + i * rowH;
    svg.appendChild(sv("text", { x: L - 8, y: y + rowH / 2 + 4, "text-anchor": "end", class: "wd-axis", text: DB_LABELS[i] }));
    let acc = 0;
    for (const [k, c, name] of PATH) {
      const share = tot[i] ? r[k] / tot[i] : 0;
      if (share > 0) {
        const rect = sv("rect", { x: x(acc), y: y + 4, width: Math.max(.5, x(acc + share) - x(acc)), height: rowH - 8, fill: c, rx: 2 });
        hoverDetail(rect, det, DB_LABELS[i] + ": " + pct(r[k], tot[i]) + "% " + name + " (" + fmt(r[k]) + " of " + fmt(tot[i]) + " spots)");
        svg.appendChild(rect);
        if (share > .09) svg.appendChild(sv("text", { x: x(acc + share / 2), y: y + rowH / 2 + 4, "text-anchor": "middle", class: "wd-axis wd-on-bar", text: Math.round(share * 100) + "%" }));
      }
      acc += share;
    }
    svg.appendChild(sv("text", { x: W - R + 6, y: y + rowH / 2 + 4, class: "wd-axis", text: fmt(tot[i]) }));
  });
  const near = t[0], far = { d: t[3].d + t[4].d, m: t[3].m + t[4].m, g: t[3].g + t[4].g, n: t[3].n + t[4].n };
  const nt = tot[0], ft = tot[3] + tot[4];
  const lead = ft >= 20
    ? "Beyond 6,000 km, " + pct(far.g, ft) + "% of spots had the greyline at one end" + (nt >= 20 ? ", compared with " + pct(near.g, nt) + "% of nearby spots (under 1,000 km)." : ".")
      + " " + pct(far.n + far.m, ft) + "% of the long paths ran at least partly in darkness."
    : "Not enough long-distance spots yet to compare.";
  return [el("p", { cls: "wd-lead", text: lead }), svg, det.node, legendSwatches(PATH.map(([, c, n]) => [c, n]))];
}

/* ---------------- skip zone ---------------- */
function skipPanel(w, C) {
  const bins = Array.from({ length: 80 }, () => ({ d: 0, g: 0, n: 0 }));
  for (const [b, kb, sun, n] of w.data.skip || []) if (C.bandOK(b)) bins[Math.min(79, kb)][sun] += n;
  const tot = bins.map((x) => x.d + x.g + x.n), mx = Math.max(1, ...tot);
  if (mx <= 1 && !tot.some(Boolean)) return el("p", { cls: "wd-note", text: "No spots to analyze." });
  const W = C.W || 480, H = 230, L = 40, R = 8, T = 8, B = 24;
  const x = scaleLinear().domain([0, 20000]).range([L, W - R]);
  const y = scaleSqrt().domain([0, mx]).range([H - B, T]);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Spots by distance, day and night at the transmitter" });
  y.ticks(3).forEach((v) => {
    svg.appendChild(sv("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: "rgba(255,255,255,.07)" }));
    svg.appendChild(sv("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end", class: "wd-axis", text: fmt(v) }));
  });
  [0, 5000, 10000, 15000, 20000].forEach((v) => svg.appendChild(sv("text", { x: x(v), y: H - 6, "text-anchor": v === 20000 ? "end" : "middle", class: "wd-axis", text: v ? v / 1000 + "k km" : "0" })));
  const det = detailBar("Hover or tap a bar for details.");
  const cols = [["n", "#4c6ef5", "sun down"], ["g", "#ff8787", "twilight"], ["d", "#ffd43b", "sun up"]];
  bins.forEach((bn, i) => {
    if (!tot[i]) return;
    let acc = 0; const bw = x(250) - x(0) - .6;
    const g = sv("g");
    for (const [k, c] of cols) {
      if (!bn[k]) continue;
      g.appendChild(sv("rect", { x: x(i * 250) + .3, y: y(acc + bn[k]), width: bw, height: Math.max(.5, y(acc) - y(acc + bn[k])), fill: c }));
      acc += bn[k];
    }
    hoverDetail(g, det, fmt(i * 250) + "–" + fmt(i * 250 + 250) + " km: " + fmt(tot[i]) + " spots (sun up " + fmt(bn.d) + ", twilight " + fmt(bn.g) + ", sun down " + fmt(bn.n) + ")");
    svg.appendChild(g);
  });
  return [svg, det.node, legendSwatches(cols.slice().reverse().map(([, c, n]) => [c, n + " at " + C.call]))];
}

/* ---------------- distance by hour ---------------- */
function hourDistPanel(w, C) {
  const grid = Array.from({ length: 40 }, () => new Array(24).fill(0));
  for (const [b, h, kb, n] of w.data.hd || []) if (C.bandOK(b)) grid[Math.min(39, kb >> 1)][localHour(h)] += n;
  const mx = Math.max(1, ...grid.flat());
  if (mx <= 1 && !grid.flat().some(Boolean)) return el("p", { cls: "wd-note", text: "No spots to analyze." });
  let top = 39; while (top > 4 && !grid[top].some(Boolean)) top--;
  const rowsN = top + 1;
  const W = C.W || 480, L = 44, R = 6, T = 6, B = 22, cw = (W - L - R) / 24, ch = Math.max(5, Math.min(12, 220 / rowsN)), H = T + B + ch * rowsN;
  const color = scaleSequential(interpolateInferno).domain([0, Math.log1p(mx)]);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Spots by hour of day and distance" });
  const det = detailBar("Hover or tap the chart for details.");
  for (let r = 0; r < rowsN; r++) for (let h = 0; h < 24; h++) {
    const v = grid[r][h]; if (!v) continue;
    const rect = sv("rect", { x: L + h * cw, y: T + (rowsN - 1 - r) * ch, width: cw + .3, height: ch + .3, fill: color(Math.log1p(v)) });
    hoverDetail(rect, det, hourLbl(h) + ", " + fmt(r * 500) + "–" + fmt(r * 500 + 500) + " km: " + fmt(v) + " spots");
    svg.appendChild(rect);
  }
  for (let r = 0; r <= rowsN; r += rowsN > 24 ? 10 : 4) svg.appendChild(sv("text", { x: L - 5, y: T + (rowsN - r) * ch + 4, "text-anchor": "end", class: "wd-axis", text: r ? (r * 500) / 1000 + "k" : "0" }));
  for (let h = 0; h < 24; h += 3) svg.appendChild(sv("text", { x: L + h * cw + cw / 2, y: H - 6, "text-anchor": "middle", class: "wd-axis", text: hLabel(h) }));
  svg.appendChild(sv("rect", { x: L + nowLocalHour() * cw, y: T, width: cw, height: ch * rowsN, fill: "none", stroke: "rgba(255,255,255,.55)" }));
  svg.appendChild(sv("text", { x: 4, y: T + 9, class: "wd-axis", text: "km" }));
  return [svg, det.node];
}

/* ---------------- signal per watt ---------------- */
function perWattPanel(w, C) {
  const rows = (w.data.pw || []).filter((r) => C.keep.has(r[0]) && r[1] >= 10).sort((a, b) => a[0] - b[0]);
  if (!rows.length) return el("p", { cls: "wd-note", text: "Not enough spots yet." });
  const W = C.W || 480, rowH = 26, L = 46, R = 70, T = 18, H = T + rowH * rows.length + 22;
  const lo = Math.min(-30, ...rows.map((r) => r[2])) - 2, hi = Math.max(5, ...rows.map((r) => r[3])) + 2;
  const x = scaleLinear().domain([lo, hi]).range([L, W - R]);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "SNR at 1 watt by band" });
  x.ticks(5).forEach((v) => {
    svg.appendChild(sv("line", { x1: x(v), x2: x(v), y1: T - 4, y2: H - 20, stroke: v === 0 ? "rgba(255,255,255,.25)" : "rgba(255,255,255,.07)" }));
    svg.appendChild(sv("text", { x: x(v), y: H - 6, "text-anchor": "middle", class: "wd-axis", text: v + " dB" }));
  });
  rows.forEach(([b, n, med, p90, pw], i) => {
    const y = T + i * rowH + rowH / 2, on = b === C.active || C.active === "all";
    svg.appendChild(sv("text", { x: L - 8, y: y + 4, "text-anchor": "end", class: "wd-axis" + (b === C.active ? " wd-strong" : ""), text: bandLabel(b) }));
    svg.appendChild(sv("line", { x1: x(med), x2: x(p90), y1: y, y2: y, stroke: bandColor(b), "stroke-width": 3, "stroke-linecap": "round", opacity: on ? .55 : .2 }));
    svg.appendChild(sv("circle", { cx: x(med), cy: y, r: 6, fill: bandColor(b), opacity: on ? 1 : .35 }));
    svg.appendChild(sv("text", { x: W - R + 8, y: y + 4, class: "wd-axis", text: dB(med) }));
  });
  const pwr = median(rows.map((r) => r[4]));
  const watts = Math.pow(10, (pwr - 30) / 10);
  const pTxt = pwr != null ? "Sent at " + pwr + " dBm (" + (watts >= 1 ? fmt(watts, 1) + " W" : fmt(watts * 1000) + " mW") + "), so " + (pwr > 30 ? "subtract " + fmt(pwr - 30) : "add " + fmt(30 - pwr)) + " dB to get the SNR receivers actually saw." : "";
  // per-region medians for the focus band
  const reg = (w.data.now || []).filter((r) => r[0] === C.focus && r[11] != null && r[6] >= 5).sort((a, b) => b[11] - a[11]);
  return [svg, el("p", { cls: "wd-fine", text: pTxt }),
    reg.length ? el("p", { cls: "wd-fine", text: bandLabel(C.focus) + " median at 1 W by region: " + reg.map((r) => regionShort(r[1]) + " " + dB(r[11])).join(" · ") }) : null];
}

/* ---------------- nearby stations ---------------- */
function neighborPanel(nb, C) {
  let rows = (nb.data.nb || []).filter((r) => C.keep.has(r[1]));
  if (C.active !== "all") rows = rows.filter((r) => r[1] === C.active);
  const by = new Map();
  for (const [label, b, n, med, rxs, km] of rows) {
    let a = by.get(label); if (!a) by.set(label, (a = { label, n: 0, sum: 0, rxs: 0, km, bands: [] }));
    a.n += n; a.sum += med * n; a.rxs = Math.max(a.rxs, rxs); a.bands.push(b);
  }
  const list = [...by.values()].map((a) => Object.assign(a, { med: a.sum / a.n })).sort((a, b) => b.n - a.n).slice(0, 10);
  if (!list.length) return el("p", { cls: "wd-note", text: "No nearby beacon shared enough receivers with " + C.call + " in the last 3 days" + (C.active === "all" ? "." : " on " + bandLabel(C.active) + ".") });
  const lim = Math.max(6, Math.ceil(Math.max(...list.map((a) => Math.abs(a.med))) + 1));
  const rows2 = list.map((a) => {
    const w = (Math.min(lim, Math.abs(a.med)) / lim) * 50;
    const bar = el("i", { style: (a.med >= 0 ? "left:50%;" : "right:50%;") + "width:" + w.toFixed(1) + "%;background:" + (a.med >= 0 ? "#51cf66" : "#ff8787") });
    return el("div", { cls: "wd-nb-row" }, [
      el("div", { cls: "wd-nb-l" }, [el("b", { text: a.label }), el("small", { text: (a.km < 10 ? "under 10 km" : "~" + fmt(a.km) + " km") + " · " + a.bands.map(bandLabel).join(" ") + " · " + fmt(a.n) + " shared reports" })]),
      el("div", { cls: "wd-nb-bar" }, [bar]),
      el("b", { cls: "wd-nb-v " + (a.med >= 0 ? "up" : "down"), text: dB(a.med) }),
    ]);
  });
  const scale = el("div", { cls: "wd-nb-row wd-nb-scale" }, [el("span"), el("div", { cls: "wd-nb-ticks" }, [el("span", { text: "−" + lim + " dB" }), el("span", { text: "even" }), el("span", { text: "+" + lim + " dB" })]), el("span")]);
  return [el("div", { cls: "wd-nb" }, rows2.concat([scale])), el("p", { cls: "wd-fine", text: "Green means receivers heard " + C.call + " louder than that station, per watt; red means quieter. " + (C.active === "all" ? "With all bands selected, each station's result is the average across its bands, weighted by reports." : "") })];
}

/* ---------------- transmitter stability ---------------- */
function stabilityPanel(w, C) {
  const per = new Map();
  for (const r of w.data.fq || []) if (C.bandOK(r[0]) && r[2] >= 3) { let a = per.get(r[0]); if (!a) per.set(r[0], (a = [])); a.push(r); }
  const bands = C.bands.filter((b) => per.has(b));
  if (!bands.length) return el("p", { cls: "wd-note", text: "Not enough spots yet." });
  const now = C.now, t0 = now - RANGE.h * 3600;
  const out = [];
  for (const b of bands) {
    const a = per.get(b).sort((x, y) => x[1] - y[1]);
    const mid = median(a.map((r) => r[3]));
    const off = a.map((r) => [r[1], r[3] - mid, r[2]]);
    const p5 = quant(off.map((o) => o[1]), .05), p95 = quant(off.map((o) => o[1]), .95);
    const lim = Math.max(4, Math.ceil(Math.max(Math.abs(p5), Math.abs(p95)) * 1.6));
    const spots = a.reduce((s, r) => s + r[2], 0), drift = a.reduce((s, r) => s + r[5], 0);
    const W = C.W || 480, H = 54, L = 4, R = 4;
    const x = scaleLinear().domain([t0, now]).range([L, W - R]), y = scaleLinear().domain([-lim, lim]).range([H - 4, 4]).clamp(true);
    const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "wd-stab", role: "img", "aria-label": bandLabel(b) + " frequency over the " + rangeText() });
    svg.appendChild(sv("line", { x1: L, x2: W - R, y1: y(0), y2: y(0), stroke: "rgba(255,255,255,.15)" }));
    for (let d = 1; d < RANGE.h / 24; d++) svg.appendChild(sv("line", { x1: x(now - d * 86400), x2: x(now - d * 86400), y1: 2, y2: H - 2, stroke: "rgba(255,255,255,.05)" }));
    eventMarks(svg, C.call, (dt) => x(dt.getTime() / 1000), t0, now, 2, H - 2);
    for (const [t, o, n] of off) svg.appendChild(sv("circle", { cx: x(t), cy: y(o), r: Math.min(3, 1 + Math.sqrt(n) / 6), fill: bandColor(b), opacity: .75 }));
    out.push(el("div", { cls: "wd-stab-row" }, [
      el("div", { cls: "wd-stab-h" }, [el("b", { style: "color:" + bandColor(b), text: bandLabel(b) }),
        el("span", { text: (mid / 1e6).toFixed(6) + " MHz · " + (p95 - p5 > 25 ? "moves around ~" + fmt(p95 - p5) + " Hz of the window" : "steady, middle 90% within " + fmt(p95 - p5, 1) + " Hz") + " · drift reported on " + fmt((100 * drift) / Math.max(1, spots), 1) + "% of spots" })]),
      svg]));
  }
  out.push(el("p", { cls: "wd-fine", text: "Each dot is one hour (bigger = more spots); the center line is the band's median, and each chart is scaled to its own spread." }));
  return out;
}

/* ---------------- records ---------------- */
function recordsPanel(rec, first, C) {
  const now = C.now;
  const rows = (rec.data.rec || []).filter((r) => C.keep.has(r[0]) || r[2] >= 3000);
  const keepRows = rows.filter((r) => C.keep.has(r[0])).sort((a, b) => a[0] - b[0]);
  const tbl = el("table", { cls: "wd-tbl" }, [
    el("thead", null, [el("tr", null, ["Band", "Farthest station", "Distance", "When", "Best from 10,000 km+", "Stations 10,000 km+"].map((h) => el("th", { text: h })))]),
    el("tbody", null, keepRows.map(([b, rx, km, t, bs, bsRx, n10]) => el("tr", { cls: b === C.active ? "on" : "" }, [
      el("td", null, [el("span", { cls: "wd-bpill", style: "--c:" + bandColor(b), text: bandLabel(b) })]),
      el("td", { cls: "mono", text: rx || "–" }),
      el("td", { cls: "num", text: km ? fmt(km) + " km" : "–" }),
      el("td", { text: t ? dateLbl(t) : "–" }),
      el("td", { text: bs != null && bsRx ? dB(bs) + " (" + bsRx + ")" : "–" }),
      el("td", { cls: "num", text: fmt(n10) }),
    ]))),
  ]);
  // countries from 1-degree squares
  const cache = {}, cmap = new Map();
  for (const [la, lo, t, n] of first.data.first || []) {
    const c = countryNameOf(lo, la, cache); if (!c) continue;
    const a = cmap.get(c); if (!a) cmap.set(c, { c, t, n }); else { a.t = Math.min(a.t, t); a.n += n; }
  }
  const list = [...cmap.values()];
  const newWeek = list.filter((a) => a.t >= now - 7 * 86400).sort((a, b) => b.t - a.t);
  const recent = list.slice().sort((a, b) => b.t - a.t).slice(0, 10);
  const top = list.slice().sort((a, b) => b.n - a.n).slice(0, 12);
  const box = (title, items, fn) => el("div", { cls: "wd-top" }, [el("h4", { text: title }), items.length ? el("ol", null, items.map((a) => el("li", null, [el("span", { cls: "c", text: a.c }), el("span"), el("span", { cls: "v", text: fn(a) })]))) : el("p", { cls: "wd-note", text: "None." })]);
  return [el("div", { cls: "wd-tblwrap" }, [tbl]),
    el("p", { cls: "wd-lead", text: "Heard in about " + fmt(list.length) + " countries over the last 12 months" + (newWeek.length ? "; new this week: " + newWeek.map((a) => a.c).join(", ") + "." : ".") }),
    el("div", { cls: "wd-tops" }, [
      box("Most recently added", recent, (a) => dateLbl(a.t)),
      box("Most spots", top, (a) => fmt(a.n) + " spots"),
    ])];
}

/* ---------------- a year on the air ---------------- */
function yearRows(d, C) {
  const want = C.active === "all" ? -99 : C.active;
  const m = new Map();
  for (const [day, b, rx, n, km] of d.data.daily || []) if (b === want) m.set(day, { rx, n, km });
  return m;
}
function solarDays(sol) {
  const m = new Map();
  for (const r of (sol && sol.days) || []) {
    const t = Date.UTC(+r[0].slice(0, 4), +r[0].slice(5, 7) - 1, +r[0].slice(8, 10)) / 1000;
    m.set(t, { sfi: r[1], ssn: r[2], ap: r[3], c: r[4], m: r[5], x: r[6] });
  }
  return m;
}

function yearPanel(d, C) {
  const days = yearRows(d, C);
  if (!days.size) return el("p", { cls: "wd-note", text: "No spots in the last 12 months" + (C.active === "all" ? "." : " on " + bandLabel(C.active) + ".") });
  const sol = solarDays(d.solar);
  const end = Math.floor(C.now / 86400) * 86400, start = end - 364 * 86400;
  // calendar
  const startDow = new Date(start * 1000).getUTCDay();
  const nWeeks = Math.ceil((365 + startDow) / 7);
  const cs = 11, gap = 2, L = 26, T = 16, W = L + nWeeks * (cs + gap), H = T + 7 * (cs + gap);
  const mx = Math.max(1, ...[...days.values()].map((v) => v.rx));
  const color = scaleSequentialSqrt(interpolateViridis).domain([0, mx]);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "wd-cal", role: "img", "aria-label": "Calendar of stations per day" });
  const det = detailBar("Hover or tap a day for details.");
  let lastMonth = -1, lastLabelWk = -9;
  for (let i = 0; i < 365; i++) {
    const t = start + i * 86400, k = i + startDow, wk = Math.floor(k / 7), dow = k % 7;
    const v = days.get(t), dt = new Date(t * 1000);
    const r = sv("rect", { x: L + wk * (cs + gap), y: T + dow * (cs + gap), width: cs, height: cs, rx: 2, fill: v ? color(v.rx) : "rgba(255,255,255,.05)" });
    const s = sol.get(t);
    hoverDetail(r, det, dt.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) + ": " + (v ? fmt(v.rx) + " stations, " + fmt(v.n) + " spots, farthest " + kmFmt(v.km) : "off the air or not heard") + (s && s.sfi != null ? " · solar flux " + s.sfi : ""));
    svg.appendChild(r);
    if (dt.getUTCMonth() !== lastMonth && dow < 4 && wk - lastLabelWk >= 3) { lastMonth = dt.getUTCMonth(); lastLabelWk = wk; svg.appendChild(sv("text", { x: L + wk * (cs + gap), y: 10, class: "wd-axis", text: dt.toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }) })); }
  }
  ["Mon", "Wed", "Fri"].forEach((n, i) => svg.appendChild(sv("text", { x: 0, y: T + (1 + 2 * i) * (cs + gap) + 9, class: "wd-axis", text: n })));
  // daily chart with solar flux
  const W2 = Math.max(360, Math.min(960, C.px || 960)), H2 = 200, L2 = 40, R2 = 40, T2 = 10, B2 = 22;
  const x = scaleTime().domain([new Date(start * 1000), new Date((end + 86400) * 1000)]).range([L2, W2 - R2]);
  const y = scaleLinear().domain([0, mx]).nice().range([H2 - B2, T2]);
  const sfis = [...sol.values()].map((s) => s.sfi).filter((v) => v != null);
  const monthly = ((d.solar && d.solar.monthly) || []).filter((m) => m[2] != null && m[2] > 0);
  const allF = sfis.concat(monthly.map((m) => m[2]));
  const yf = scaleLinear().domain([Math.min(60, ...allF), Math.max(160, ...allF)]).nice().range([H2 - B2, T2]);
  const ch = sv("svg", { viewBox: `0 0 ${W2} ${H2}`, role: "img", "aria-label": "Stations per day with solar flux" });
  y.ticks(4).forEach((v) => {
    ch.appendChild(sv("line", { x1: L2, x2: W2 - R2, y1: y(v), y2: y(v), stroke: "rgba(255,255,255,.07)" }));
    ch.appendChild(sv("text", { x: L2 - 6, y: y(v) + 4, "text-anchor": "end", class: "wd-axis", text: fmt(v) }));
  });
  yf.ticks(4).forEach((v) => ch.appendChild(sv("text", { x: W2 - R2 + 6, y: yf(v) + 4, class: "wd-axis wd-sfi", text: v })));
  const bw = Math.max(1, (W2 - L2 - R2) / 365 - .4);
  for (const [t, v] of days) if (t >= start) ch.appendChild(sv("rect", { x: x(new Date(t * 1000)), y: y(v.rx), width: bw, height: Math.max(.5, H2 - B2 - y(v.rx)), fill: C.active === "all" ? "#7c8cff" : bandColor(C.active), opacity: .8 }));
  // monthly flux as steps (older history), daily flux as a line (collected by the site as it goes)
  let mp = "";
  for (const [tag, , f] of monthly) {
    const t0 = Date.UTC(+tag.slice(0, 4), +tag.slice(5, 7) - 1, 1) / 1000, t1 = Date.UTC(+tag.slice(0, 4), +tag.slice(5, 7), 1) / 1000;
    if (t1 < start) continue;
    mp += "M" + x(new Date(Math.max(t0, start) * 1000)).toFixed(1) + "," + yf(f).toFixed(1) + "H" + x(new Date(Math.min(t1, end + 86400) * 1000)).toFixed(1);
  }
  if (mp) ch.appendChild(sv("path", { d: mp, fill: "none", stroke: "#ffa94d", "stroke-width": 2, opacity: .45 }));
  let dp = "", pen = false;
  for (let t = start; t <= end; t += 86400) {
    const s = sol.get(t);
    if (!s || s.sfi == null) { pen = false; continue; }
    dp += (pen ? "L" : "M") + x(new Date((t + 43200) * 1000)).toFixed(1) + "," + yf(s.sfi).toFixed(1); pen = true;
  }
  if (dp) ch.appendChild(sv("path", { d: dp, fill: "none", stroke: "#ffa94d", "stroke-width": 1.8 }));
  const nEv = eventMarks(ch, C.call, x, start, end + 86400, T2, H2 - B2, det);
  for (let m = new Date(start * 1000); m <= new Date(end * 1000); m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) {
    const px = x(m); if (px < L2 + 30) continue;
    ch.appendChild(sv("text", { x: px + 2, y: H2 - 6, class: "wd-axis", text: m.toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }) }));
  }
  const vals = [...days.values()];
  const bestDay = [...days.entries()].sort((a, b) => b[1].rx - a[1].rx)[0];
  const farDay = [...days.entries()].sort((a, b) => b[1].km - a[1].km)[0];
  const stats = "On the air " + fmt(vals.length) + " of the last 365 days. Busiest day: " + new Date(bestDay[0] * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }) + " (" + fmt(bestDay[1].rx) + " stations). Farthest in a day: " + kmFmt(farDay[1].km) + " on " + new Date(farDay[0] * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }) + ".";
  return [el("p", { cls: "wd-lead", text: stats }), el("div", { cls: "wd-calwrap" }, [svg]), det.node,
    gradientLegend((t) => color(t * mx), "fewer", fmt(mx), "stations per day"), ch,
    legendSwatches([[C.active === "all" ? "#7c8cff" : bandColor(C.active), "stations per day"], ["#ffa94d", "solar flux (daily, with monthly averages behind it)"]].concat(nEv ? [["#63e6be", "flags: changes from your station log"]] : [])),
    el("p", { cls: "wd-fine", text: "Daily solar flux builds up as the site collects it (NOAA publishes the last 30 days); the faint steps are NOAA's monthly averages." })];
}

/* ---------------- space weather ---------------- */
function spacePanel(w, C) {
  const sol = w.solar || {};
  const sdays = ((sol.days) || []).slice(-30);
  if (!sdays.length) return el("p", { cls: "wd-note", text: "Space weather data isn't available right now." });
  const W = C.W || 480, H = 230, L = 34, R = 34, T = 10, AP = 36, B = 22, plotH = H - T - B - AP - 8;
  const ts = sdays.map((r) => Date.UTC(+r[0].slice(0, 4), +r[0].slice(5, 7) - 1, +r[0].slice(8, 10)));
  const x = scaleTime().domain([new Date(ts[0]), new Date(ts[ts.length - 1] + 86400000)]).range([L, W - R]);
  const f = sdays.map((r) => r[1]).filter((v) => v != null), s = sdays.map((r) => r[2]).filter((v) => v != null);
  const yf = scaleLinear().domain([Math.min(60, ...f), Math.max(150, ...f)]).nice().range([T + plotH, T]);
  const ys = scaleLinear().domain([0, Math.max(100, ...s)]).nice().range([T + plotH, T]);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Solar flux, sunspots and A index, last 30 days" });
  yf.ticks(4).forEach((v) => { svg.appendChild(sv("line", { x1: L, x2: W - R, y1: yf(v), y2: yf(v), stroke: "rgba(255,255,255,.07)" })); svg.appendChild(sv("text", { x: L - 5, y: yf(v) + 4, "text-anchor": "end", class: "wd-axis wd-sfi", text: v })); });
  ys.ticks(4).forEach((v) => svg.appendChild(sv("text", { x: W - R + 5, y: ys(v) + 4, class: "wd-axis wd-ssn", text: v })));
  const line = (vals, yy) => { let d = "", pen = false; vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? "L" : "M") + x(new Date(ts[i] + 43200000)).toFixed(1) + "," + yy(v).toFixed(1); pen = true; }); return d; };
  svg.appendChild(sv("path", { d: line(sdays.map((r) => r[2]), ys), fill: "none", stroke: "#74c0fc", "stroke-width": 1.6 }));
  svg.appendChild(sv("path", { d: line(sdays.map((r) => r[1]), yf), fill: "none", stroke: "#ffa94d", "stroke-width": 2.2 }));
  const ay = T + plotH + 8, apS = scaleLinear().domain([0, 50]).range([0, AP]).clamp(true), bw = Math.max(2, (W - L - R) / sdays.length - 2);
  svg.appendChild(sv("text", { x: L - 5, y: ay + AP / 2 + 4, "text-anchor": "end", class: "wd-axis", text: "A" }));
  sdays.forEach((r, i) => {
    if (r[3] == null) return;
    const h = Math.max(2, apS(r[3])), c = r[3] >= 30 ? "#ff4d4f" : r[3] >= 15 ? "#fcc419" : "#51cf66";
    const rect = sv("rect", { x: x(new Date(ts[i])) + 1, y: ay + AP - h, width: bw, height: h, fill: c, rx: 1 });
    rect.appendChild(sv("title", { text: r[0] + ": A " + r[3] + ", flux " + (r[1] ?? "–") + ", sunspots " + (r[2] ?? "–") + (r[5] || r[6] ? ", flares M" + r[5] + " X" + r[6] : "") }));
    svg.appendChild(rect);
  });
  for (let i = 0; i < ts.length; i += 7) svg.appendChild(sv("text", { x: x(new Date(ts[i])), y: H - 6, class: "wd-axis", text: new Date(ts[i]).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }) }));
  const lastF = sdays.slice().reverse().find((r) => r[1] != null) || sdays[sdays.length - 1];
  const lastA = sdays.slice().reverse().find((r) => r[3] != null);
  const fl = (sol.flares || []).slice().sort((a, b) => b[0] - a[0]);
  const cnt = { C: 0, M: 0, X: 0 }; fl.forEach((q) => cnt[q[1][0]]++);
  const big = fl.filter((q) => q[1][0] !== "C").slice(0, 5);
  return [svg,
    legendSwatches([["#ffa94d", "solar flux (left)"], ["#74c0fc", "sunspot number (right)"], ["#51cf66", "A index: quiet"], ["#fcc419", "unsettled"], ["#ff4d4f", "storm"]]),
    el("p", { cls: "wd-lead", text: "Latest: flux " + (lastF[1] ?? "–") + " and sunspots " + (lastF[2] ?? "–") + " (" + lastF[0] + "), A index " + (lastA ? lastA[3] + " (" + lastA[0] + ")" : "–") + ". Flares this week: " + cnt.C + " C, " + cnt.M + " M, " + cnt.X + " X" + (big.length ? " (biggest: " + big.map((q) => q[1] + " " + ago(C.now - q[0])).join(", ") + ")." : ".") }),
    el("p", { cls: "wd-fine", text: "M and X flares can black out the daylight side of HF for minutes to hours; a high A index usually means disturbed conditions, especially on long polar paths." })];
}

function fluxScatterPanel(d, C) {
  const days = yearRows(d, C), sol = solarDays(d.solar);
  const pts = [];
  for (const [t, v] of days) { const s = sol.get(t); if (s && s.sfi != null) pts.push({ t, rx: v.rx, sfi: s.sfi, ap: s.ap }); }
  if (pts.length < 7) return el("p", { cls: "wd-note", text: "This needs at least a week of days with both spots and solar data (" + pts.length + " so far). It fills in automatically as the site collects daily solar data." });
  const W = C.W || 480, H = 260, L = 40, R = 10, T = 10, B = 26;
  const x = scaleLinear().domain([Math.min(...pts.map((p) => p.sfi)) - 3, Math.max(...pts.map((p) => p.sfi)) + 3]).nice().range([L, W - R]);
  const y = scaleLinear().domain([0, Math.max(...pts.map((p) => p.rx))]).nice().range([H - B, T]);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Stations per day against solar flux" });
  y.ticks(4).forEach((v) => { svg.appendChild(sv("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: "rgba(255,255,255,.07)" })); svg.appendChild(sv("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end", class: "wd-axis", text: fmt(v) })); });
  x.ticks(6).forEach((v) => svg.appendChild(sv("text", { x: x(v), y: H - 8, "text-anchor": "middle", class: "wd-axis", text: v })));
  // least-squares line and correlation
  const n = pts.length, mxv = pts.reduce((s, p) => s + p.sfi, 0) / n, myv = pts.reduce((s, p) => s + p.rx, 0) / n;
  let sxy = 0, sxx = 0, syy = 0; for (const p of pts) { sxy += (p.sfi - mxv) * (p.rx - myv); sxx += (p.sfi - mxv) ** 2; syy += (p.rx - myv) ** 2; }
  const slope = sxx ? sxy / sxx : 0, r = sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
  const [xa, xb] = x.domain();
  svg.appendChild(sv("line", { x1: x(xa), x2: x(xb), y1: y(myv + slope * (xa - mxv)), y2: y(myv + slope * (xb - mxv)), stroke: "rgba(255,255,255,.35)", "stroke-dasharray": "4 4" }));
  const det = detailBar("Hover or tap a dot for details.");
  for (const p of pts) {
    const c = p.ap == null ? "#adb5bd" : p.ap >= 30 ? "#ff4d4f" : p.ap >= 15 ? "#fcc419" : "#51cf66";
    const dot = sv("circle", { cx: x(p.sfi), cy: y(p.rx), r: 4, fill: c, opacity: .85 });
    hoverDetail(dot, det, new Date(p.t * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }) + ": " + fmt(p.rx) + " stations, flux " + p.sfi + (p.ap != null ? ", A " + p.ap : ""));
    svg.appendChild(dot);
  }
  svg.appendChild(sv("text", { x: W - R, y: T + 10, "text-anchor": "end", class: "wd-axis", text: "x: solar flux · y: stations" }));
  const strength = Math.abs(r) < .2 ? "little to no" : Math.abs(r) < .45 ? "a weak" : Math.abs(r) < .7 ? "a moderate" : "a strong";
  return [el("p", { cls: "wd-lead", text: n + " days so far show " + strength + " link between solar flux and how many stations heard the beacon (r = " + fmt(r, 2) + ")." }), svg, det.node,
    legendSwatches([["#51cf66", "A under 15"], ["#fcc419", "A 15–29"], ["#ff4d4f", "A 30+"]])];
}

/* ---------------- receiver side ---------------- */
function rxPanel(r, C) {
  const heard = (r.data.heard || []).filter((x) => x[0]);
  if (!heard.length) return null; // this station doesn't run a receiver: hide the panel
  const agg = new Map();
  for (const [call, b, n, snr, km] of heard) { let a = agg.get(call); if (!a) agg.set(call, (a = { call, n: 0, snr: -99, km: 0, bands: new Set() })); a.n += n; a.snr = Math.max(a.snr, snr); a.km = Math.max(a.km, km); a.bands.add(b); }
  const list = [...agg.values()];
  const heardMe = new Set(C.S.rep.map((x) => x.call));
  const both = list.filter((a) => heardMe.has(a.call)).sort((a, b) => b.km - a.km);
  const row = (a) => el("tr", null, [el("td", { cls: "mono", text: a.call }), el("td", { text: [...a.bands].sort((x, y) => x - y).map(bandLabel).join(" ") }), el("td", { cls: "num", text: fmt(a.n) }), el("td", { cls: "num", text: dB(a.snr) }), el("td", { cls: "num", text: fmt(a.km) + " km" })]);
  const head = el("thead", null, [el("tr", null, ["Station", "Bands", "Spots", "Best SNR", "Distance"].map((h) => el("th", { text: h })))]);
  return [el("p", { cls: "wd-lead", text: C.call + " decoded " + fmt(list.length) + " stations this week; " + fmt(both.length) + " of them also heard " + C.call + " (two-way paths)." }),
    el("div", { cls: "wd-tblwrap" }, [el("table", { cls: "wd-tbl" }, [head, el("tbody", null, list.sort((a, b) => b.km - a.km).slice(0, 15).map(row))])]),
    both.length ? el("p", { cls: "wd-fine", text: "Two-way: " + both.slice(0, 30).map((a) => a.call).join(", ") }) : null];
}
