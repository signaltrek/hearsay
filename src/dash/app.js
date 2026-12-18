// W5KV WSPR dashboard. Bundled with esbuild into assets/wspr-dashboard.js.
import { geoAzimuthalEquidistant, geoPath, geoCircle, geoGraticule10, geoContains, geoBounds } from "d3-geo";
import { scaleLinear, scaleSqrt, scaleTime, scaleSequential } from "d3-scale";
import { stack, area, arc, curveMonotoneX, stackOrderInsideOut } from "d3-shape";
import { interpolateInferno, interpolatePlasma } from "d3-scale-chromatic";
import { globePanel } from "./globe.js";
import { NS, BANDS, bandLabel, bandColor, MIN_BAND_SPOTS, countries, countryOf, el, sv, fmt, ago, hourLbl, panel, tzOffsetH, nowHour, tzOpt, dayStart,
  RANGE, rangeText, rangeShort, rangeWhen, rangeDays, eventMarks, airStatus, gridBox, grid4 } from "./util.js";
import { getJSON } from "./source.js";
import { deepSection, loadPart } from "./deep.js";
import { healthPanel } from "./health.js";
import { initCompare } from "./compare.js";

// ---------- data shaping ----------
function shape(p) {
  const bandRows = (p.bands || []).map((r) => ({ band: r[0], s24: r[1], s7: r[2], rx: r[3], km: r[4], last: r[5], snr: r[6] }))
    .filter((b) => b.s7 >= MIN_BAND_SPOTS && b.rx >= 3).sort((a, b) => (bandOrder(a.band) - bandOrder(b.band)));
  const keep = new Set(bandRows.map((b) => b.band));
  const rep = (p.reporters || []).map((r) => ({ call: r[0], lat: +r[1], lon: +r[2], band: r[3], n: r[4], best: r[5], avg: r[6], km: r[7], az: r[8], last: r[9] }))
    .filter((r) => keep.has(r.band) && isFinite(r.lat) && isFinite(r.lon));
  const heat = (p.heat || []).filter((r) => keep.has(r[0]));
  const timeline = (p.timeline || []).filter((r) => keep.has(r[0]));
  return { bands: bandRows, rep, heat, timeline, keep };
}
function bandOrder(b) { return b; }

function aggregateByCall(rep) {
  const m = new Map();
  for (const r of rep) {
    let a = m.get(r.call);
    if (!a) m.set(r.call, (a = { call: r.call, lat: r.lat, lon: r.lon, n: 0, best: -99, km: 0, bands: new Map(), last: 0, az: r.az }));
    a.n += r.n; a.best = Math.max(a.best, r.best); a.km = Math.max(a.km, r.km); a.last = Math.max(a.last, r.last);
    a.bands.set(r.band, (a.bands.get(r.band) || 0) + r.n);
  }
  for (const a of m.values()) {
    let top = null, tn = -1; for (const [b, n] of a.bands) if (n > tn) { tn = n; top = b; }
    a.band = top;
  }
  return [...m.values()];
}

// ---------- panels ----------
// "Heard 6 min ago", not "On the air": a spot proves a receiver decoded the beacon then, not that it's sending now.
function header(p, bandsInfo, now) {
  const st = airStatus(p, now);
  const pill = el("div", { cls: "wd-live wd-live-" + st.state, title: st.why }, [el("i"), el("span", { text: st.label + (st.state === "on" && st.every ? " · usually " + st.every : "") })]);
  return el("div", { cls: "wd-head" }, [
    el("div", null, [
      el("div", { cls: "wd-call", text: p.call }),
      el("div", { cls: "wd-sub", text: [p.title || "", p.demo ? "Demo station, simulated data" : "", "Grid " + (p.home?.grid || ""), rangeText()].filter(Boolean).join(" · ") }),
    ]),
    pill,
  ]);
}

function tiles(p, S, agg, nCountries) {
  const t = p.totals || {};
  const far = agg.reduce((a, b) => (b.km > (a ? a.km : -1) ? b : a), null);
  const tile = (k, v, s) => el("div", { cls: "wd-tile" }, [el("div", { cls: "k", text: k }), el("div", { cls: "v", text: v }), s ? el("div", { cls: "s", text: s }) : null]);
  return el("div", { cls: "wd-tiles" }, [
    tile("Spots, 24 h", fmt(t.spots24)),
    tile("Spots, " + rangeShort(), fmt(t.spots7)),
    tile("Stations heard it", fmt(t.reporters), "unique receivers, " + rangeShort()),
    tile("Countries", fmt(nCountries), "reached " + rangeWhen()),
    tile("Best DX", far ? fmt(far.km) + " km" : "–", far ? far.call + " · " + bandLabel(far.band) : ""),
    tile("Bands", fmt(S.bands.length), S.bands.map((b) => bandLabel(b.band)).join(" ")),
  ]);
}

function chips(S, active, onPick) {
  const all = el("button", { cls: "wd-chip" + (active === "all" ? " on" : ""), type: "button", text: "All bands", on: { click: () => onPick("all") } });
  return el("div", { cls: "wd-chips", role: "toolbar", "aria-label": "Filter by band" }, [all].concat(S.bands.map((b) =>
    el("button", { cls: "wd-chip" + (active === b.band ? " on" : ""), type: "button", style: "--c:" + bandColor(b.band), on: { click: () => onPick(b.band) } },
      [el("i"), bandLabel(b.band) + " ", el("small", { text: fmt(b.s7) })]))));
}

// Stations grouped into geographic cells (smaller cells as you zoom in), for the density view.
function clusterTip(list) {
  if (list.length === 1) return list[0];
  const bands = new Map();
  let spots = 0, km = 0, best = -99, top = list[0];
  for (const d of list) {
    spots += d.n; km = Math.max(km, d.km); best = Math.max(best, d.best);
    if (d.n > top.n) top = d;
    const bs = d.bands ? [...d.bands] : [[d.band, d.n]];
    for (const [b, n] of bs) bands.set(b, (bands.get(b) || 0) + n);
  }
  let band = top.band, bn = -1; for (const [b, n] of bands) if (n > bn) { bn = n; band = b; }
  const most = list.slice().sort((a, b) => b.n - a.n).slice(0, 3).map((d) => d.call).join(", ");
  return { title: list.length + " stations here", lon: top.lon, lat: top.lat, n: spots, band, cluster: list.length,
    lines: [fmt(spots) + " spots · farthest " + fmt(km) + " km", "Best SNR " + fmt(best) + " dB", "Most spots: " + most + (list.length > 3 ? " and more" : "")],
    foot: [...bands.entries()].sort((a, b) => b[1] - a[1]).map(([b, n]) => bandLabel(b) + " " + fmt(n)).join(", ") };
}
function makeClusters(points, deg) {
  const m = new Map();
  for (const d of points) {
    const la = Math.floor(d.lat / deg), w = deg / Math.max(0.25, Math.cos(((la + 0.5) * deg) * Math.PI / 180)), lo = Math.floor((d.lon + 180) / w);
    const key = la + "," + lo;
    let c = m.get(key); if (!c) m.set(key, (c = { list: [], la: 0, lo: 0, w: 0 }));
    c.list.push(d); c.la += d.lat * d.n; c.lo += d.lon * d.n; c.w += d.n;
  }
  return [...m.values()].map((c) => Object.assign(clusterTip(c.list), { lat: c.la / c.w, lon: c.lo / c.w, count: c.list.length })).sort((a, b) => a.count - b.count);
}
const clusterR = (count) => Math.min(24, 4.5 + 3 * Math.sqrt(count));

function mapPanel(p, points, tipHost, zs, layer, cells) {
  const W = 900, H = 900, R = W / 2 - 8, cx = W / 2, cy = H / 2;
  const home = p.home;
  const proj = geoAzimuthalEquidistant().rotate([-home.lon, -home.lat]).clipAngle(179.9).translate([cx, cy]).scale(R / Math.PI);
  const path = geoPath(proj);
  const C = countries();
  const id = "wd" + Math.random().toString(36).slice(2, 8);
  const NS_ = { "vector-effect": "non-scaling-stroke" };
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "wd-map", role: "img", "aria-label": "Map of stations that heard " + p.call });
  svg.appendChild(sv("defs", null, [
    sv("radialGradient", { id: id + "o", cx: "50%", cy: "50%", r: "50%" }, [
      sv("stop", { offset: "0%", "stop-color": "#16224a" }), sv("stop", { offset: "100%", "stop-color": "#070b19" })]),
    sv("filter", { id: id + "g", x: "-50%", y: "-50%", width: "200%", height: "200%" }, [
      sv("feGaussianBlur", { stdDeviation: "2.2", result: "b" }),
      sv("feMerge", null, [sv("feMergeNode", { in: "b" }), sv("feMergeNode", { in: "SourceGraphic" })])]),
    sv("clipPath", { id: id + "c" }, [sv("circle", { cx, cy, r: R })]),
  ]));
  const win = sv("g", { "clip-path": `url(#${id}c)` });
  const view = sv("g");
  win.appendChild(view);
  svg.appendChild(win);
  svg.appendChild(sv("circle", { cx, cy, r: R, fill: "none", stroke: "rgba(140,170,255,.3)" }));
  view.appendChild(sv("path", { d: path({ type: "Sphere" }), fill: `url(#${id}o)` }));
  view.appendChild(sv("path", Object.assign({ d: path(geoGraticule10()), fill: "none", stroke: "rgba(140,170,255,.06)" }, NS_)));
  view.appendChild(sv("path", { d: path(C.land), fill: "#1a2550" }));
  view.appendChild(sv("path", Object.assign({ d: path(C.borders), fill: "none", stroke: "rgba(160,180,255,.2)", "stroke-width": .6 }, NS_)));
  const rings = [];
  for (const [km, minK] of [[500, 3], [1000, 1.7], [2500, 1], [5000, 1], [10000, 1], [15000, 1]]) {
    const g = sv("g");
    g.appendChild(sv("path", Object.assign({ d: path(geoCircle().center([home.lon, home.lat]).radius(km / 111.195)()), fill: "none", stroke: "rgba(255,255,255,.14)", "stroke-dasharray": "3 5" }, NS_)));
    const r = (km / 20015) * R;
    const t = sv("text", { x: cx + 4, y: cy - r - 4, class: "wd-ring", text: fmt(km) + " km" });
    g.appendChild(t); view.appendChild(g);
    rings.push({ g, t, r, minK });
  }
  const maxN = Math.max(1, ...points.map((d) => d.n));
  const op = scaleSqrt().domain([1, maxN]).range([0.08, 0.55]);
  const rad = scaleSqrt().domain([1, maxN]).range([1.6, 7]);
  const lines = sv("g", { class: "wd-lines" });
  const dots = sv("g", { filter: `url(#${id}g)` });
  const circles = [], dotList = [];
  const sorted = points.slice().sort((a, b) => a.n - b.n);
  if (layer === "cons") {
    // consistency: grid squares colored by how reliably they heard the beacon
    const bins = new Map();
    for (const c of cells || []) { let a = bins.get(c.color); if (!a) bins.set(c.color, (a = [])); a.push(c); }
    const cg = sv("g", { class: "wd-cells" });
    for (const [col, list] of bins) cg.appendChild(sv("path", Object.assign({ d: list.map((c) => path(c.geo)).join(""), fill: col, "fill-opacity": .9, stroke: "rgba(5,8,25,.35)", "stroke-width": .4 }, NS_)));
    view.appendChild(cg);
  } else if (layer !== "density") {
    for (const d of sorted) {
      const xy = proj([d.lon, d.lat]); if (!xy) continue;
      lines.appendChild(sv("line", Object.assign({ x1: cx, y1: cy, x2: xy[0], y2: xy[1], stroke: bandColor(d.band), "stroke-opacity": op(d.n).toFixed(3), "stroke-width": .9 }, NS_)));
      const c = sv("circle", { cx: xy[0], cy: xy[1], r: rad(d.n).toFixed(2), fill: bandColor(d.band), "fill-opacity": .9 });
      dots.appendChild(c); circles.push([c, rad(d.n)]); dotList.push({ xy, r0: rad(d.n), d });
    }
  }
  view.appendChild(lines); view.appendChild(dots);
  const cellIndex = new Map((cells || []).map((c) => [c.g, c]));
  const clus = sv("g", { class: "wd-clusters" });
  let clusList = [], clusK = -1;
  if (layer === "density") view.appendChild(clus);
  const buildClusters = (k) => {
    const px = viewPx() || 0.8;
    clus.textContent = ""; clusList = [];
    for (const c of makeClusters(points, 5 / k)) {
      const xy = proj([c.lon, c.lat]); if (!xy) continue;
      const r = clusterR(c.count) / (px * k);
      const g = sv("g");
      g.appendChild(sv("circle", { cx: xy[0], cy: xy[1], r: (r * 1.45).toFixed(3), fill: bandColor(c.band), "fill-opacity": .22 }));
      g.appendChild(sv("circle", { cx: xy[0], cy: xy[1], r: r.toFixed(3), fill: bandColor(c.band), "fill-opacity": .92 }));
      if (c.count > 1) g.appendChild(sv("text", { x: xy[0], y: xy[1], class: "wd-clus-n", "font-size": (11 / (px * k)).toFixed(3), "text-anchor": "middle", "dominant-baseline": "central", text: String(c.count) }));
      clus.appendChild(g); clusList.push({ xy, r0: r, d: c, abs: true });
    }
    clusK = k;
  };
  const ring = sv("circle", { class: "wd-sel", fill: "none", stroke: "#fff", "stroke-width": 2, "vector-effect": "non-scaling-stroke", r: 0 });
  ring.style.display = "none";
  view.appendChild(ring);
  const pulse = sv("circle", { cx, cy, r: 14, class: "wd-home-pulse" });
  const hdot = sv("circle", { cx, cy, r: 5, fill: "#fff" });
  const hlab = sv("text", { x: cx + 10, y: cy + 18, class: "wd-home", text: p.call + " · " + home.grid });
  view.appendChild(pulse); view.appendChild(hdot); view.appendChild(hlab);

  // ---- pan & zoom (keeps the map centered projection, so bearings stay true) ----
  let lastK = -1, drag = null, moved = false, raf = 0, sel = null;
  const clamp = () => {
    zs.k = Math.max(1, Math.min(16, zs.k));
    zs.x = Math.min(0, Math.max(W - W * zs.k, zs.x));
    zs.y = Math.min(0, Math.max(H - H * zs.k, zs.y));
  };
  const apply = () => {
    raf = 0; clamp();
    view.setAttribute("transform", `translate(${zs.x.toFixed(2)},${zs.y.toFixed(2)}) scale(${zs.k.toFixed(4)})`);
    if (zs.k !== lastK) {
      const k = zs.k, f = Math.pow(k, 0.75);
      for (const [c, r0] of circles) c.setAttribute("r", (r0 / f).toFixed(3));
      for (const r of rings) {
        r.g.style.display = k >= r.minK ? "" : "none";
        r.t.style.fontSize = (11 / k).toFixed(3) + "px"; r.t.setAttribute("y", (cy - r.r - 4 / k).toFixed(2)); r.t.setAttribute("x", (cx + 4 / k).toFixed(2));
      }
      hdot.setAttribute("r", (5 / f).toFixed(3)); pulse.setAttribute("r", (14 / k).toFixed(3));
      if (sel && !sel.abs) ring.setAttribute("r", (sel.r0 / f + 4 / k).toFixed(3));
      hlab.style.fontSize = (13 / k).toFixed(3) + "px"; hlab.style.strokeWidth = (4 / k).toFixed(3) + "px";
      hlab.setAttribute("x", (cx + 10 / k).toFixed(2)); hlab.setAttribute("y", (cy + 18 / k).toFixed(2));
      svg.style.touchAction = k > 1.01 ? "none" : "pan-y";
      svg.classList.toggle("wd-zoomed", k > 1.01);
      lastK = k;
    }
    if (layer === "density" && Math.abs(Math.log(zs.k / clusK)) > 0.18) buildClusters(zs.k);
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
  const toView = (ev) => { const b = svg.getBoundingClientRect(); return [(ev.clientX - b.left) * W / b.width, (ev.clientY - b.top) * H / b.height]; };
  const zoomAt = (px, py, f) => {
    if (sel) select(null);
    const k1 = Math.max(1, Math.min(16, zs.k * f)), r = k1 / zs.k;
    zs.x = px - (px - zs.x) * r; zs.y = py - (py - zs.y) * r; zs.k = k1; schedule();
  };
  zs.zoomBy = (f) => zoomAt(cx, cy, f);
  zs.reset = () => { if (sel) select(null); zs.k = 1; zs.x = 0; zs.y = 0; schedule(); };
  zs.redraw = schedule;
  // ---- picking: nearest dot to the pointer, with a generous radius (dots are tiny) ----
  const viewPx = () => svg.getBoundingClientRect().width / W;
  const pick = (px, py, lim) => {
    const k = zs.k, f = Math.pow(k, 0.75), s = viewPx() * k;
    const mx = (px - zs.x) / k, my = (py - zs.y) / k;
    if (layer === "cons") {
      if (Math.hypot(mx - cx, my - cy) > R) return null;
      const ll = proj.invert([mx, my]); if (!ll) return null;
      const c = cellIndex.get(grid4(ll[1], ll[0]));
      return c ? { xy: [mx, my], r0: 0, d: c.tip, cell: true } : null;
    }
    let best = null, bd = 1e9;
    for (const it of layer === "density" ? clusList : dotList) {
      const dd = Math.hypot(it.xy[0] - mx, it.xy[1] - my) * s, rr = it.abs ? it.r0 * s : (it.r0 / f) * s;
      if (dd <= Math.max(lim, rr + 4) && dd - rr < bd) { bd = dd - rr; best = it; }
    }
    return best;
  };
  const select = (it, ev) => {
    sel = it || null;
    if (!sel) { ring.style.display = "none"; hideTip(tipHost); return; }
    const f = Math.pow(zs.k, 0.75);
    ring.setAttribute("cx", sel.xy[0]); ring.setAttribute("cy", sel.xy[1]); ring.setAttribute("r", ((sel.abs ? sel.r0 : sel.r0 / f) + 4 / zs.k).toFixed(3));
    ring.style.display = sel.cell ? "none" : "";
    showTip(tipHost, ev, sel.d);
  };
  zs.unselect = () => select(null);

  // ---- mouse / pen ----
  svg.addEventListener("wheel", (ev) => {
    if (!(ev.ctrlKey || ev.metaKey)) { if (tipHost.hint) tipHost.hint(); return; }
    ev.preventDefault();
    const [px, py] = toView(ev);
    zoomAt(px, py, Math.exp(-ev.deltaY * (ev.deltaMode ? 0.05 : 0.0022)));
  }, { passive: false });
  let lastTouch = 0;
  svg.addEventListener("dblclick", (ev) => { if (Date.now() - lastTouch < 800) return; ev.preventDefault(); const [px, py] = toView(ev); zoomAt(px, py, ev.shiftKey ? 0.5 : 2); });
  svg.addEventListener("pointerdown", (ev) => {
    if (ev.pointerType === "touch") return;
    drag = { start: toView(ev), x: zs.x, y: zs.y, id: ev.pointerId }; moved = false;
  });
  svg.addEventListener("pointermove", (ev) => {
    if (ev.pointerType === "touch") return;
    const pt = toView(ev);
    if (!drag) {
      const it = pick(pt[0], pt[1], 10);
      if (it !== sel) select(it, ev); else if (it) showTip(tipHost, ev, it.d);
      return;
    }
    const dx = pt[0] - drag.start[0], dy = pt[1] - drag.start[1];
    if (!moved && Math.hypot(dx, dy) < 4) return;
    if (zs.k <= 1.01) return;
    if (!moved) { moved = true; try { svg.setPointerCapture(ev.pointerId); } catch (e) {} select(null); svg.classList.add("wd-dragging"); }
    zs.x = drag.x + dx; zs.y = drag.y + dy; schedule();
  });
  const end = (ev) => {
    if (ev.pointerType === "touch") return;
    if (drag && !moved && ev.type === "pointerup") { const pt = toView(ev); select(pick(pt[0], pt[1], 12), ev); }
    drag = null; svg.classList.remove("wd-dragging");
  };
  svg.addEventListener("pointerleave", (ev) => { if (ev.pointerType !== "touch" && !drag) select(null); });

  // ---- touch: tap a dot, double-tap to zoom, pinch to zoom, drag to pan once zoomed ----
  let tg = null, lastTap = null;
  const tview = (t) => toView(t);
  svg.addEventListener("touchstart", (ev) => {
    lastTouch = Date.now();
    if (ev.touches.length >= 2) {
      const a = tview(ev.touches[0]), b = tview(ev.touches[1]);
      if (sel) select(null);
      tg = { pinch: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, k: zs.k, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], x: zs.x, y: zs.y };
      if (ev.cancelable) ev.preventDefault();
    } else if (ev.touches.length === 1) {
      const t = ev.touches[0];
      tg = { start: tview(t), x: zs.x, y: zs.y, mode: null, cx: t.clientX, cy: t.clientY };
    }
  }, { passive: false });
  svg.addEventListener("touchmove", (ev) => {
    lastTouch = Date.now();
    if (!tg) return;
    if (tg.pinch && ev.touches.length >= 2) {
      if (ev.cancelable) ev.preventDefault();
      const a = tview(ev.touches[0]), b = tview(ev.touches[1]);
      const k1 = Math.max(1, Math.min(16, tg.k * Math.hypot(a[0] - b[0], a[1] - b[1]) / tg.pinch)), r = k1 / tg.k;
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      zs.k = k1; zs.x = mid[0] - (tg.mid[0] - tg.x) * r; zs.y = mid[1] - (tg.mid[1] - tg.y) * r; schedule();
      return;
    }
    if (!tg.start || ev.touches.length !== 1) return;
    const pt = tview(ev.touches[0]), dx = pt[0] - tg.start[0], dy = pt[1] - tg.start[1];
    if (!tg.mode) {
      if (Math.hypot(dx, dy) * viewPx() < 8) return;
      tg.mode = zs.k > 1.01 ? "pan" : "page";
      if (tg.mode === "pan") select(null);
    }
    if (tg.mode === "pan") { if (ev.cancelable) ev.preventDefault(); zs.x = tg.x + dx; zs.y = tg.y + dy; schedule(); }
  }, { passive: false });
  svg.addEventListener("touchend", (ev) => {
    lastTouch = Date.now();
    if (!tg) return;
    if (ev.touches.length === 1 && tg.pinch) { const t = ev.touches[0]; tg = { start: tview(t), x: zs.x, y: zs.y, mode: "pan" }; return; }
    if (ev.touches.length > 0) return;
    if (tg.start && !tg.mode) {
      if (ev.cancelable) ev.preventDefault();
      const now = Date.now(), at = { clientX: tg.cx, clientY: tg.cy };
      if (lastTap && now - lastTap.t < 320 && Math.hypot(tg.cx - lastTap.x, tg.cy - lastTap.y) < 30) {
        lastTap = null; select(null); zoomAt(tg.start[0], tg.start[1], 2);
      } else {
        lastTap = { t: now, x: tg.cx, y: tg.cy };
        select(pick(tg.start[0], tg.start[1], 22), at);
      }
    }
    tg = null;
  }, { passive: false });
  svg.addEventListener("touchcancel", () => { tg = null; });
  svg.addEventListener("pointerup", end); svg.addEventListener("pointercancel", end);
  apply();
  // cluster sizes depend on the drawn size, known once the map is on the page
  if (layer === "density") requestAnimationFrame(() => { clusK = -1; buildClusters(zs.k); });
  return svg;
}
export function showTip(host, ev, d) {
  host.tip.textContent = "";
  if (d.lines) {
    host.tip.appendChild(el("b", { text: d.title }));
    d.lines.forEach((t) => host.tip.appendChild(el("div", { text: t })));
    if (d.foot) host.tip.appendChild(el("div", { cls: "wd-tip-b", text: d.foot }));
  } else {
    const bands = d.bands ? [...d.bands.entries()].sort((a, b) => b[1] - a[1]).map(([b, n]) => bandLabel(b) + " " + fmt(n)).join(", ") : bandLabel(d.band) + " " + fmt(d.n);
    host.tip.appendChild(el("b", { text: d.call }));
    host.tip.appendChild(el("div", { text: fmt(d.km) + " km · " + fmt(d.n) + " spots" }));
    host.tip.appendChild(el("div", { text: "Best SNR " + fmt(d.best) + " dB" }));
    host.tip.appendChild(el("div", { cls: "wd-tip-b", text: bands }));
  }
  const box = host.wrap.getBoundingClientRect(), k = box.width ? (host.wrap.clientWidth || box.width) / box.width : 1;
  host.tip.style.left = Math.min(host.wrap.clientWidth - 190, (ev.clientX - box.left) * k + 12) + "px";
  host.tip.style.top = (ev.clientY - box.top) * k + 12 + "px";
  host.tip.style.opacity = 1;
}
export function hideTip(host) { host.tip.style.opacity = 0; }

function heatPanel(S) {
  const offset = tzOffsetH();
  const bands = S.bands.map((b) => b.band);
  const grid = new Map(bands.map((b) => [b, new Array(24).fill(0)]));
  for (const [b, h, n] of S.heat) {
    const lh = (((h + Math.round(offset)) % 24) + 24) % 24;
    if (grid.has(b)) grid.get(b)[lh] += n;
  }
  const W = 480, L = 40, T = 6, cw = (W - L - 6) / 24, ch = 26, H = T + bands.length * ch + 26;
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Spots by band and hour of day" });
  const col = scaleSequential(interpolateInferno).domain([0, 1]);
  const nowH = nowHour();
  bands.forEach((b, i) => {
    const row = grid.get(b), mx = Math.max(1, ...row);
    svg.appendChild(sv("text", { x: L - 8, y: T + i * ch + ch / 2 + 4, "text-anchor": "end", class: "wd-axis", text: bandLabel(b) }));
    row.forEach((n, h) => {
      const v = n / mx;
      const r = sv("rect", { x: L + h * cw + 1, y: T + i * ch + 1, width: cw - 2, height: ch - 2, rx: 3, fill: n ? col(0.12 + 0.88 * v) : "rgba(255,255,255,.04)" });
      r.appendChild(sv("title", { text: `${bandLabel(b)}, ${hourLbl(h)}: ${fmt(n / Math.max(1, rangeDays()), 0)} spots per day` }));
      svg.appendChild(r);
    });
  });
  svg.appendChild(sv("rect", { x: L + nowH * cw, y: T - 2, width: cw, height: bands.length * ch + 4, fill: "none", stroke: "#fff", "stroke-opacity": .7, rx: 3 }));
  for (let h = 0; h < 24; h += 6) svg.appendChild(sv("text", { x: L + h * cw + cw / 2, y: H - 8, "text-anchor": "middle", class: "wd-axis", text: hourLbl(h) }));
  return svg;
}

function rosePanel(points, filterBand) {
  const W = 360, H = 360, cx = W / 2, cy = H / 2, R0 = 18, R1 = 150, N = 24;
  const bands = [...new Set(points.map((p) => p.band))];
  const sectors = Array.from({ length: N }, () => ({}));
  for (const p of points) { const s = Math.floor(((p.az % 360) + 360) % 360 / (360 / N)) % N; sectors[s][p.band] = (sectors[s][p.band] || 0) + p.n; }
  const rows = sectors.map((s, i) => Object.assign({ i }, ...bands.map((b) => ({ [b]: s[b] || 0 }))));
  const st = stack().keys(bands)(rows);
  const tot = Math.max(1, ...rows.map((r) => bands.reduce((a, b) => a + r[b], 0)));
  const rad = scaleSqrt().domain([0, tot]).range([R0, R1]);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "wd-rose", role: "img", "aria-label": "Direction the signal was heard" });
  for (const f of [.25, .5, 1]) svg.appendChild(sv("circle", { cx, cy, r: rad(tot * f), fill: "none", stroke: "rgba(255,255,255,.08)" }));
  const a = arc();
  const step = (2 * Math.PI) / N, pad = .012;
  st.forEach((layer) => {
    const g = sv("g", { transform: `translate(${cx},${cy})` });
    layer.forEach((seg, i) => {
      if (seg[1] - seg[0] <= 0) return;
      g.appendChild(sv("path", { d: a({ innerRadius: rad(seg[0]), outerRadius: rad(seg[1]), startAngle: i * step + pad, endAngle: (i + 1) * step - pad }), fill: bandColor(layer.key), "fill-opacity": .85 }));
    });
    svg.appendChild(g);
  });
  [["N", 0], ["E", 90], ["S", 180], ["W", 270]].forEach(([t, d]) => {
    const r = R1 + 14, ang = (d - 90) * Math.PI / 180;
    svg.appendChild(sv("text", { x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang) + 4, "text-anchor": "middle", class: "wd-axis wd-strong", text: t }));
  });
  return svg;
}

function timelinePanel(S, kp, now, call) {
  const W = 480, H = 260, L = 40, R = 8, T = 10, KP = 30, B = 22, plotH = H - T - B - KP - 8;
  const bands = S.bands.map((b) => b.band);
  const byT = new Map();
  for (const [b, t, n] of S.timeline) { let r = byT.get(t); if (!r) byT.set(t, (r = { t })); r[b] = (r[b] || 0) + n; }
  const t0 = Math.floor((now - RANGE.h * 3600) / 3600) * 3600, t1 = Math.floor(now / 3600) * 3600;
  const rows = []; for (let t = t0; t <= t1; t += 3600) { const r = byT.get(t) || { t }; bands.forEach((b) => (r[b] = r[b] || 0)); rows.push(r); }
  const st = stack().keys(bands).order(stackOrderInsideOut)(rows);
  const mx = Math.max(1, ...rows.map((r) => bands.reduce((a, b) => a + r[b], 0)));
  const x = scaleTime().domain([new Date(t0 * 1000), new Date(t1 * 1000)]).range([L, W - R]);
  const y = scaleLinear().domain([0, mx]).nice().range([T + plotH, T]);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Spots per hour over the " + rangeText() + ", with the Kp index" });
  y.ticks(3).forEach((v) => {
    svg.appendChild(sv("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: "rgba(255,255,255,.07)" }));
    svg.appendChild(sv("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end", class: "wd-axis", text: fmt(v) }));
  });
  const ar = area().curve(curveMonotoneX).x((d) => x(new Date(d.data.t * 1000))).y0((d) => y(d[0])).y1((d) => y(d[1]));
  st.forEach((layer) => svg.appendChild(sv("path", { d: ar(layer), fill: bandColor(layer.key), "fill-opacity": .85 })));
  // Kp strip
  const ky = T + plotH + 8, kpScale = scaleLinear().domain([0, 9]).range([0, KP]);
  svg.appendChild(sv("text", { x: L - 6, y: ky + KP / 2 + 4, "text-anchor": "end", class: "wd-axis", text: "Kp" }));
  const kpw = Math.max(2, (x(new Date((t0 + 3 * 3600) * 1000)) - x(new Date(t0 * 1000))) - 1);
  for (const [t, k] of kp || []) {
    if (t < t0 || t > t1 + 3 * 3600) continue;
    const h = Math.max(2, kpScale(k));
    const c = k >= 7 ? "#ff4d4f" : k >= 5 ? "#ff922b" : k >= 4 ? "#fcc419" : "#51cf66";
    const r = sv("rect", { x: x(new Date(t * 1000)), y: ky + KP - h, width: kpw, height: h, fill: c, rx: 1 });
    r.appendChild(sv("title", { text: "Kp " + fmt(k, 2) + " · " + new Date(t * 1000).toLocaleString(undefined, tzOpt({ weekday: "short", hour: "numeric" })) }));
    svg.appendChild(r);
  }
  if (RANGE.h <= 24) {
    for (let t = Math.ceil(t0 / 10800) * 10800; t <= t1; t += 10800) {
      const px = x(new Date(t * 1000));
      svg.appendChild(sv("line", { x1: px, x2: px, y1: T, y2: ky + KP, stroke: "rgba(255,255,255,.06)" }));
      svg.appendChild(sv("text", { x: px + 3, y: H - 6, class: "wd-axis", text: new Date(t * 1000).toLocaleTimeString(undefined, tzOpt({ hour: "numeric" })) }));
    }
  } else {
    const days = Math.round(RANGE.h / 24), step = days > 14 ? 5 : days > 7 ? 2 : 1;
    for (let d = 0; d <= days; d++) {
      const t = dayStart((t1 - d * 86400) * 1000);
      const px = x(t); if (px < L || px > W - R) continue;
      svg.appendChild(sv("line", { x1: px, x2: px, y1: T, y2: ky + KP, stroke: "rgba(255,255,255,.06)" }));
      if (d % step === 0 && px < W - R - 24) svg.appendChild(sv("text", { x: px + 3, y: H - 6, class: "wd-axis", text: t.toLocaleDateString(undefined, tzOpt(days > 7 ? { month: "short", day: "numeric" } : { weekday: "short" })) }));
    }
  }
  eventMarks(svg, call, x, t0, t1 + 3600, T, ky + KP);
  return svg;
}

function scatterPanel(points) {
  const W = 480, H = 260, L = 34, R = 22, T = 14, B = 26;
  const x = scaleLinear().domain([0, 20000]).range([L, W - R]);
  const y = scaleLinear().domain([-32, 12]).range([H - B, T]);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Best signal-to-noise ratio against distance" });
  [-30, -20, -10, 0, 10].forEach((v) => {
    svg.appendChild(sv("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: "rgba(255,255,255,.07)" }));
    svg.appendChild(sv("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end", class: "wd-axis", text: v }));
  });
  [0, 5000, 10000, 15000, 20000].forEach((v) => svg.appendChild(sv("text", { x: x(v), y: H - 8, "text-anchor": "middle", class: "wd-axis", text: v ? fmt(v / 1000) + "k km" : "0" })));
  const g = sv("g");
  for (const p of points) {
    const c = sv("circle", { cx: x(Math.min(20000, p.km)).toFixed(1), cy: y(Math.max(-32, Math.min(12, p.best))).toFixed(1), r: 2.4, fill: bandColor(p.band), "fill-opacity": .55 });
    c.appendChild(sv("title", { text: `${p.call} · ${bandLabel(p.band)} · ${fmt(p.km)} km · best ${p.best} dB` }));
    g.appendChild(c);
  }
  svg.appendChild(g);
  svg.appendChild(sv("text", { x: L, y: T + 2, class: "wd-axis", text: "dB" }));
  return svg;
}

function topLists(agg) {
  const list = (title, rows, val) => el("div", { cls: "wd-top" }, [el("h4", { text: title }), el("ol", null, rows.map((r) =>
    el("li", null, [el("span", { cls: "c", text: r.call }), el("span", { cls: "b", style: "--c:" + bandColor(r.band), text: bandLabel(r.band) }), el("span", { cls: "v", text: val(r) })])))]);
  const by = (k) => agg.slice().sort((a, b) => b[k] - a[k] || b.km - a.km).slice(0, 8);
  return el("div", { cls: "wd-tops" }, [
    list("Most spots", by("n"), (r) => fmt(r.n) + " spots"),
    list("Farthest", by("km"), (r) => fmt(r.km) + " km"),
    list("Strongest", by("best"), (r) => (r.best > 0 ? "+" : "") + r.best + " dB"),
  ]);
}

export const timelineTitle = () => (RANGE.h === 24 ? "The last 24 hours" : "The last " + RANGE.h / 24 + " days");
const consColor = (t) => interpolatePlasma(0.3 + 0.68 * Math.sqrt(Math.max(0, Math.min(1, t))));
function gradientBar(interp, left, right, label) {
  const stops = [0, .25, .5, .75, 1].map((t) => interp(t)).join(",");
  return el("div", { cls: "wd-grad" }, [el("span", { text: left }), el("i", { style: "background:linear-gradient(90deg," + stops + ")" }), el("span", { text: right }), label ? el("em", { text: label }) : null]);
}
// Grid squares for the consistency view: the share of on-air hours in which each square heard the beacon.
function consCells(cov, active) {
  const b = active === "all" ? -99 : active;
  const hrs = (cov.data.hrs || []).find((r) => r[0] === b);
  const hours = hrs ? hrs[1] : 0;
  if (!hours) return { cells: [], hours: 0 };
  const cells = [];
  for (const [bb, g, h, n, rx, med] of cov.data.g || []) {
    if (bb !== b) continue;
    const share = Math.min(1, h / hours);
    cells.push({ g, share, geo: gridBox(g), color: consColor(Math.round(share * 12) / 12),
      tip: { title: g, lines: ["Heard it in " + fmt(h) + " of " + fmt(hours) + " hours (" + Math.round(share * 100) + "%)", fmt(rx) + (rx === 1 ? " station · " : " stations · ") + fmt(n) + " spots", med != null ? "Median " + (med > 0 ? "+" : "") + fmt(med, 1) + " dB at 1 W" : ""].filter(Boolean) } });
  }
  return { cells: cells.sort((a, c) => a.share - c.share), hours };
}

// ---------- main ----------
export function render(root, p) {
  const now = p.server_time || Math.floor(Date.now() / 1000);
  const S = shape(p);
  root.textContent = "";
  root.classList.add("wd-ready");
  if (!S.rep.length) { root.appendChild(header(p, S.bands, now)); root.appendChild(el("p", { cls: "wd-note", text: "No spots in the " + rangeText() + "." })); return; }
  const allAgg = aggregateByCall(S.rep);
  const cache = {};
  const nCountries = new Set(allAgg.map((a) => countryOf(a.lon, a.lat, cache)).filter(Boolean)).size;
  root._p = p; root._countries = nCountries; // for the export menu
  root.appendChild(header(p, S.bands, now));
  root.appendChild(tiles(p, S, allAgg, nCountries));
  const body = el("div");
  root.appendChild(body);
  let active = "all";
  const zs = { k: 1, x: 0, y: 0, mode: root._mapMode || "globe", layer: root._layer || "paths" };
  // Station health sits beside the map on a wide screen, so the first screenful has some analysis in it
  const health = healthPanel({ root, p, now, S });
  let cov = null, covErr = false;
  const draw = () => {
    body.textContent = "";
    const pts = active === "all" ? allAgg : S.rep.filter((r) => r.band === active);
    const aggF = active === "all" ? allAgg : aggregateByCall(pts);
    body.appendChild(chips(S, active, (b) => { active = b; draw(); }));
    const wrap = el("div", { cls: "wd-mapwrap" });
    const tip = el("div", { cls: "wd-tip" });
    const tipHost = { wrap, tip };
    const hint = el("div", { cls: "wd-hint", text: "Hold Ctrl (\u2318 on a Mac) and scroll to zoom, or pinch" });
    let hintT = 0;
    tipHost.hint = () => { hint.classList.add("on"); clearTimeout(hintT); hintT = setTimeout(() => hint.classList.remove("on"), 1400); };
    const layer = zs.layer;
    let cells = null, layerFoot = null;
    if (layer === "cons") {
      if (!cov && !covErr) {
        wrap.appendChild(el("div", { cls: "wd-maploading", text: "Loading coverage\u2026" }));
        loadPart(root, root.getAttribute("data-more"), "cov").then((c) => { cov = c; }, () => { covErr = true; }).then(() => { if (zs.layer === "cons" && body.isConnected) draw(); });
      }
      const cc = cov ? consCells(cov, active) : null;
      cells = cc ? cc.cells : [];
      layerFoot = [gradientBar((t) => consColor(t), "now and then", "every hour", cc ? "share of the " + fmt(cc.hours) + " hours the beacon was heard anywhere" : ""),
        covErr ? el("p", { cls: "wd-fine", text: "Coverage didn't load just now. It will try again on the next refresh." }) : null];
    } else if (layer === "density") {
      layerFoot = [el("p", { cls: "wd-fine", text: "Circles group stations that are close together; the number is how many and the color is their busiest band. Zoom in to split them up." })];
    }
    if (zs.mode === "globe") {
      wrap.appendChild(globePanel({ home: p.home, points: pts, bandColor, tipHost, zs, showTip, hideTip, landGeo: countries().land, bordersGeo: countries().borders, callLabel: p.call + " \u00b7 " + p.home.grid, layer, cells, clusters: makeClusters, clusterR, grid4 }));
    } else wrap.appendChild(mapPanel(p, pts, tipHost, zs, layer, cells));
    const segBtns = (label, opts2, cur, set) => el("div", { cls: "wd-seg", role: "group", "aria-label": label }, opts2.map(([v, t, tip]) =>
      el("button", { type: "button", cls: cur === v ? "on" : "", "aria-pressed": cur === v ? "true" : "false", title: tip || t, text: t, on: { click: () => { if (cur !== v) { set(v); draw(); } } } })));
    const seg = el("div", { cls: "wd-mapctl" }, [
      segBtns("Map style", [["globe", "Globe"], ["flat", "Flat"]], zs.mode, (v) => { zs.mode = root._mapMode = v; }),
      segBtns("What to show", [["paths", "Paths", "Every station and its path"], ["density", "Density", "Group crowded areas so they're easier to read"], ["cons", "Consistency", "Where the beacon is heard reliably"]], zs.layer, (v) => { zs.layer = root._layer = v; hideTip(tipHost); }),
    ]);
    const btn = (t, label, fn) => el("button", { type: "button", text: t, "aria-label": label, title: label, on: { click: fn } });
    wrap.appendChild(el("div", { cls: "wd-zoom" }, [btn("+", "Zoom in", () => zs.zoomBy(2)), btn("\u2212", "Zoom out", () => zs.zoomBy(0.5)), btn("\u27f2", "Reset view", () => zs.reset())]));
    wrap.appendChild(tip); wrap.appendChild(hint);
    const how = zs.mode === "globe" ? " Drag to spin the globe, pinch, double-tap or use + and \u2212 to zoom." : " Drag to move around once zoomed in, pinch, double-tap or use + and \u2212 to zoom.";
    const note = (layer === "cons"
      ? "Each square is a 4-character grid square, colored by how many of the hours the beacon was heard that square heard it too. Bright squares hear you reliably; dim ones only now and then. Hover or tap a square for details."
      : layer === "density"
        ? "Stations " + rangeWhen() + ", grouped where they're crowded so busy areas don't hide each other. Hover or tap a circle to see who's in it."
        : zs.mode === "globe"
          ? "Every station that decoded the beacon " + rangeWhen() + ", with the great-circle path from " + p.home.grid + ". Hover or tap a dot for details. The shaded side is night, and its edge is the greyline."
          : "The same stations on a flat map centered on " + p.home.grid + ", so each line is the true beam heading and the rings show distance. Hover or tap a dot for details.") + how;
    body.appendChild(el("div", { cls: "wd-overview" }, [panel("Who heard " + p.call, note, [seg, wrap].concat(layerFoot || []), "wd-full wd-mappanel"), health]));
    const extra = {
      heat: panel("When each band opens", "Spots per hour of day (your local time) over the " + rangeText() + ", scaled per band so you can see each band's best hours. The outlined column is now.", [heatPanel(S)]),
      rose: panel("Where the signal lands", "Spots by compass direction from the transmitter.", [rosePanel(S.rep.filter((r) => active === "all" || r.band === active), active)]),
      timeline: panel(timelineTitle(), "Spots per hour by band. The bars underneath are the planetary Kp index: green is quiet, yellow through red means geomagnetic storming. Flags mark changes from your station log.", [timelinePanel(S, p.kp, now, p.call)]),
      scatter: panel("Signal vs distance", "Best SNR each station reported, against how far away it is.", [scatterPanel(pts)]),
      top: panel("Top listeners", null, [topLists(aggF)], "wd-full"),
    };
    const legend = el("div", { cls: "wd-legend" }, S.bands.map((b) => el("span", { style: "--c:" + bandColor(b.band) }, [el("i"), bandLabel(b.band)])));
    body.appendChild(legend);
    body.appendChild(deepSection({ root, p, S, active, now, allAgg, extra, onPick: (b) => {
      active = b; draw();
      requestAnimationFrame(() => { const d = root.querySelector(".wd-deep"); if (d) d.scrollIntoView({ block: "start" }); });
    } }));
  };
  draw();
  root.appendChild(el("p", { cls: "wd-foot", text: "Spots from wsprnet.org via wspr.live, refreshed every 10 minutes. Kp index, solar flux, sunspot numbers and flares from NOAA SWPC. Map data: Natural Earth. Times are in your local time." + (p.stale ? " (Showing the last saved data; the WSPR database didn't answer just now.)" : "") }));
}

export function load(root) {
  const url = root.getAttribute("data-endpoint") + "&t=" + Date.now();
  getJSON(url, { cache: "no-store" })
    .then((p) => { if (!p || !p.call) throw new Error(); p.title = root.getAttribute("data-title") || ""; render(root, p); })
    .catch(() => { if (!root.classList.contains("wd-ready")) root.textContent = "Couldn't load WSPR data right now."; });
}
// Station picker: shows one .wd-pane-<id> group at a time. Hash (#w5kv) wins, then the last choice, then the first tab.
const hiddenPane = (n) => { const p = n.closest(".wd-pane"); return !!p && p.hidden; };
const pending = new Set();
export function startRoot(root) {
  if (root._started) return;
  if (hiddenPane(root)) { pending.add(root); return; }
  root._started = true; pending.delete(root);
  if (root.classList.contains("w5kv-wspr-compare")) { initCompare(root); return; }
  load(root);
  setInterval(() => { if (!document.hidden) load(root); }, 10 * 60 * 1000);
}
export function initTabs(nav) {
  const btns = [...nav.querySelectorAll("button[data-pane]")];
  const ids = btns.map((b) => b.getAttribute("data-pane"));
  const panes = (id) => document.querySelectorAll(".wd-pane-" + id);
  if (!ids.some((id) => panes(id).length)) { nav.hidden = true; return; }
  let saved = null;
  try { saved = localStorage.getItem("w5kv-wspr-pane"); } catch (e) {}
  const fromHash = () => { const h = (location.hash || "").slice(1).toLowerCase(); return ids.includes(h) ? h : null; };
  const show = (id, remember) => {
    ids.forEach((k) => { panes(k).forEach((p) => { p.hidden = k !== id; }); document.documentElement.classList.toggle("wd-sel-" + k, k === id); });
    btns.forEach((b) => { const on = b.getAttribute("data-pane") === id; b.classList.toggle("on", on); b.setAttribute("aria-selected", on ? "true" : "false"); });
    if (remember) {
      try { localStorage.setItem("w5kv-wspr-pane", id); } catch (e) {}
      try { history.replaceState(null, "", "#" + id); } catch (e) {}
    }
    [...pending].forEach(startRoot);
    window.dispatchEvent(new Event("resize"));
  };
  btns.forEach((b) => b.addEventListener("click", () => {
    show(b.getAttribute("data-pane"), true);
    const top = nav.getBoundingClientRect().top;
    if (top < 0) nav.scrollIntoView({ block: "start" });
  }));
  window.addEventListener("hashchange", () => { const h = fromHash(); if (h) show(h, false); });
  show(fromHash() || (ids.includes(saved) ? saved : ids[0]), false);
}
function init() {
  document.querySelectorAll(".wd-stations").forEach(initTabs);
  document.querySelectorAll(".w5kv-wspr").forEach(startRoot);
}
// Hearsay sets HEARSAY_NO_AUTO and starts dashboards itself.
if (!globalThis.HEARSAY_NO_AUTO) { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init(); }
