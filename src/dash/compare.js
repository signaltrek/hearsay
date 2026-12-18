// Side-by-side comparison of two beacons: [w5kv_wspr_compare calls="W5KV,WW0WWV"]
import { scaleLinear } from "d3-scale";
import { bandLabel, bandColor, MIN_BAND_SPOTS, countryOf, el, sv, fmt, hourLbl, panel, REGIONS, regionName, localHour, kmFmt, rangeText, rangeWhen } from "./util.js";
import { loadPart } from "./deep.js";
import { getJSON } from "./source.js";

const COL = ["#4dabf7", "#f783ac"];

export function initCompare(root) {
  const calls = (root.getAttribute("data-calls") || "").split(",").filter(Boolean).slice(0, 2);
  const mainT = root.getAttribute("data-main"), moreT = root.getAttribute("data-more");
  if (calls.length < 2 || !mainT || !moreT) return;
  const go = () => {
    const getMain = (c) => getJSON(mainT.replace("__CALL__", encodeURIComponent(c)));
    // each station keeps its own part cache on a holder object
    const holders = calls.map(() => ({}));
    const getMore = (i, part) => loadPart(holders[i], moreT.replace("__CALL__", encodeURIComponent(calls[i])), part);
    Promise.all([getMain(calls[0]), getMain(calls[1]), getMore(0, "week"), getMore(1, "week")])
      .then(([a, b, wa, wb]) => {
        render(root, calls, [a, b], [wa, wb]);
        getMore(0, "nb").then((nb) => sameCycle(root, calls, nb)).catch(() => {});
      })
      .catch(() => {
        // the site spaces out its database requests; try again shortly
        if (tries++ < 3) { root.textContent = "Gathering the comparison\u2026"; setTimeout(go, 30000); }
        else root.textContent = "Couldn't load the comparison right now.";
      });
  };
  let tries = 0;
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { io.disconnect(); go(); } }, { rootMargin: "600px 0px" });
    io.observe(root);
  } else go();
}

function keptBands(p) {
  return new Set((p.bands || []).filter((r) => r[2] >= MIN_BAND_SPOTS && r[3] >= 3).map((r) => r[0]));
}

function render(root, calls, mains, weeks) {
  root.textContent = "";
  root.classList.add("wd-ready");
  const kept = mains.map(keptBands);
  const common = [...kept[0]].filter((b) => kept[1].has(b)).sort((x, y) => x - y);
  root.appendChild(el("div", { cls: "wd-head" }, [
    el("div", null, [
      el("div", { cls: "wd-call wd-call-sm" }, [el("span", { style: "color:" + COL[0], text: calls[0] }), el("span", { cls: "wd-vs", text: " vs " }), el("span", { style: "color:" + COL[1], text: calls[1] })]),
      el("div", { cls: "wd-sub", text: "Two beacons side by side, " + rangeText() }),
    ]),
  ]));
  // tiles
  const stat = (p) => {
    const cache = {}, rep = (p.reporters || []).filter((r) => r[4] >= 1);
    const ctry = new Set(rep.map((r) => countryOf(+r[2], +r[1], cache)).filter(Boolean)).size;
    const far = rep.reduce((m, r) => (r[7] > m ? r[7] : m), 0);
    return { rx: p.totals ? p.totals.reporters : 0, s7: p.totals ? p.totals.spots7 : 0, ctry, far, grid: p.home ? p.home.grid : "" };
  };
  const st = mains.map(stat);
  const tile = (k, f) => el("div", { cls: "wd-tile" }, [el("div", { cls: "k", text: k }),
    el("div", { cls: "wd-cmp-v" }, st.map((s, i) => el("span", { style: "color:" + COL[i], text: f(s) })))]);
  root.appendChild(el("div", { cls: "wd-tiles" }, [
    tile("Grid", (s) => s.grid), tile("Stations heard it", (s) => fmt(s.rx)), tile("Spots", (s) => fmt(s.s7)),
    tile("Countries", (s) => fmt(s.ctry)), tile("Farthest", (s) => kmFmt(s.far)),
  ]));
  if (!common.length) { root.appendChild(el("p", { cls: "wd-note", text: "These two beacons don't share a band " + rangeWhen() + "." })); return; }

  // reach by hour, with a band picker
  const reach = weeks.map((w) => {
    const m = new Map();
    for (const [b, h, reg, n, rx, km] of w.data.hr || []) {
      if (n < 2) continue;
      const k = b + "|" + localHour(h);
      m.set(k, Math.max(m.get(k) || 0, km));
    }
    return m;
  });
  const busy = (b) => (weeks[0].data.pw || []).concat(weeks[1].data.pw || []).filter((r) => r[0] === b).reduce((s, r) => s + r[1], 0);
  let band = common.slice().sort((x, y) => busy(y) - busy(x))[0];
  const chartHost = el("div");
  const chipsEl = el("div", { cls: "wd-chips" });
  const drawReach = () => {
    chipsEl.replaceChildren(...common.map((b) => el("button", { type: "button", cls: "wd-chip" + (b === band ? " on" : ""), style: "--c:" + bandColor(b), on: { click: () => { band = b; drawReach(); } } }, [el("i"), bandLabel(b)])));
    const W = 480, H = 240, L = 46, R = 10, T = 10, B = 24;
    const x = scaleLinear().domain([0, 23]).range([L, W - R]);
    const vals = reach.map((m) => Array.from({ length: 24 }, (_, h) => m.get(band + "|" + h) || 0));
    const y = scaleLinear().domain([0, Math.max(2000, ...vals.flat())]).nice().range([H - B, T]);
    const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Farthest distance by hour for both beacons" });
    y.ticks(4).forEach((v) => { svg.appendChild(sv("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: "rgba(255,255,255,.07)" })); svg.appendChild(sv("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end", class: "wd-axis", text: v ? v / 1000 + "k km" : "0" })); });
    for (let h = 0; h < 24; h += 3) svg.appendChild(sv("text", { x: x(h), y: H - 6, "text-anchor": "middle", class: "wd-axis", text: hourLbl(h) }));
    vals.forEach((v, i) => {
      const d = v.map((km, h) => (h ? "L" : "M") + x(h).toFixed(1) + "," + y(km).toFixed(1)).join("");
      svg.appendChild(sv("path", { d, fill: "none", stroke: COL[i], "stroke-width": 2.4, "stroke-dasharray": i ? "6 4" : null }));
      v.forEach((km, h) => { if (km) { const c = sv("circle", { cx: x(h), cy: y(km), r: 3, fill: COL[i] }); c.appendChild(sv("title", { text: calls[i] + " " + hourLbl(h) + ": " + fmt(km) + " km" })); svg.appendChild(c); } });
    });
    chartHost.replaceChildren(svg);
  };
  drawReach();
  const legend = el("div", { cls: "wd-swatches" }, calls.map((c, i) => el("span", null, [el("i", { style: "background:" + COL[i] }), c])));

  // regions in the last 24 hours
  const now = mains[0].server_time || Math.floor(Date.now() / 1000);
  const reg24 = weeks.map((w) => { const m = new Map(); for (const r of w.data.now || []) if (r[7] > 0 && (r[6] >= 3 || r[8] >= 2)) m.set(r[0] + "|" + r[1], r); return m; });
  const regs = REGIONS.filter(([k]) => common.some((b) => reg24[0].has(b + "|" + k) || reg24[1].has(b + "|" + k)));
  const det = el("div", { cls: "wd-detail", text: "Hover or tap a cell for details." });
  const g = el("div", { cls: "wd-cg", style: `grid-template-columns:minmax(3.2em,auto) repeat(${regs.length},minmax(26px,1fr))` });
  g.appendChild(el("span"));
  regs.forEach((r) => g.appendChild(el("span", { cls: "wd-cg-h", text: r[1] })));
  for (const b of common) {
    g.appendChild(el("span", { cls: "wd-cg-r", text: bandLabel(b) }));
    for (const r of regs) {
      const A = reg24[0].get(b + "|" + r[0]), Bv = reg24[1].get(b + "|" + r[0]);
      const c = el("span", { cls: "wd-cg-c wd-split" + (!A && !Bv ? " empty" : "") }, [el("i", { style: A ? "background:" + COL[0] : null }), el("i", { style: Bv ? "background:" + COL[1] : null })]);
      const t = bandLabel(b) + " to " + r[2] + ": " + calls.map((cs, i) => { const v = i ? Bv : A; return cs + " " + (v ? fmt(v[7]) + " stations, farthest " + kmFmt(v[9]) : "not heard"); }).join(" · ");
      c.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") det.textContent = t; });
      c.addEventListener("click", () => { det.textContent = t; });
      g.appendChild(c);
    }
  }

  // signal per watt
  const pw = weeks.map((w) => new Map((w.data.pw || []).filter((r) => r[1] >= 10).map((r) => [r[0], r])));
  const pb = common.filter((b) => pw[0].has(b) && pw[1].has(b));
  let pwSvg = el("p", { cls: "wd-note", text: "Not enough shared bands yet." });
  if (pb.length) {
    const W = 480, rowH = 30, L = 46, R = 60, T = 6, H = T + rowH * pb.length + 22;
    const all = pb.flatMap((b) => [pw[0].get(b)[2], pw[1].get(b)[2]]);
    const x = scaleLinear().domain([Math.min(-30, ...all) - 2, Math.max(0, ...all) + 2]).range([L, W - R]);
    pwSvg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Median SNR at 1 W for both beacons" });
    x.ticks(5).forEach((v) => { pwSvg.appendChild(sv("line", { x1: x(v), x2: x(v), y1: 0, y2: H - 20, stroke: "rgba(255,255,255,.07)" })); pwSvg.appendChild(sv("text", { x: x(v), y: H - 6, "text-anchor": "middle", class: "wd-axis", text: v + " dB" })); });
    pb.forEach((b, i) => {
      const y = T + i * rowH;
      pwSvg.appendChild(sv("text", { x: L - 8, y: y + rowH / 2 + 4, "text-anchor": "end", class: "wd-axis", text: bandLabel(b) }));
      const v0 = pw[0].get(b)[2], v1 = pw[1].get(b)[2];
      pwSvg.appendChild(sv("line", { x1: x(v0), x2: x(v1), y1: y + rowH / 2, y2: y + rowH / 2, stroke: "rgba(255,255,255,.25)", "stroke-width": 2 }));
      [v0, v1].forEach((v, k) => pwSvg.appendChild(sv("circle", { cx: x(v), cy: y + rowH / 2, r: 6, fill: COL[k] })));
      const diff = v0 - v1;
      pwSvg.appendChild(sv("text", { x: W - R + 6, y: y + rowH / 2 + 4, class: "wd-axis", text: (diff >= 0 ? "+" : "") + fmt(diff, 1) + " dB" }));
    });
  }

  root.appendChild(el("div", { cls: "wd-grid" }, [
    panel("Farthest reach by hour", "How far each beacon got at each hour of the day (your local time), " + rangeText() + ".", [chipsEl, chartHost, legend]),
    panel("Signal per watt", "Median SNR scaled to 1 W, by band. The number on the right is " + calls[0] + " minus " + calls[1] + ". These are different receivers on different paths, so the same-cycle comparison below is the fairer test.", [pwSvg, legend.cloneNode(true)]),
  ]));
  root.appendChild(panel("Regions reached, last 24 hours", "Left half of each cell is " + calls[0] + ", right half is " + calls[1] + ".", [el("div", { cls: "wd-cg-wrap" }, [g]), det, el("p", { cls: "wd-fine", text: regs.map((r) => r[1] + " " + r[2]).join(" · ") })], "wd-full"));
  root.appendChild(el("div", { cls: "wd-cmp-same" }));
  root.appendChild(el("p", { cls: "wd-foot", text: "Spots from wsprnet.org via wspr.live. Times are in your local time." }));
}

function sameCycle(root, calls, nb) {
  const host = root.querySelector(".wd-cmp-same"); if (!host) return;
  const rows = (nb.data.nb || []).filter((r) => r[0] === calls[1]);
  if (!rows.length) return;
  const n = rows.reduce((s, r) => s + r[2], 0), med = rows.reduce((s, r) => s + r[3] * r[2], 0) / n;
  const list = el("ul", { cls: "wd-same" }, rows.sort((a, b) => a[1] - b[1]).map((r) => el("li", null, [
    el("b", { style: "color:" + bandColor(r[1]), text: bandLabel(r[1]) }),
    el("span", { text: (r[3] >= 0 ? calls[0] + " louder by " : calls[1] + " louder by ") + fmt(Math.abs(r[3]), 1) + " dB" }),
    el("small", { text: fmt(r[2]) + " shared reports" })])));
  host.replaceWith(panel("Same receiver, same 2-minute cycle", "Over the last 3 days, every time one receiver decoded both beacons in the same cycle, after scaling both to 1 W. Overall " + calls[0] + " was " + (med >= 0 ? "louder" : "quieter") + " by " + fmt(Math.abs(med), 1) + " dB per watt across " + fmt(n) + " shared reports.", [list], "wd-full"));
}
