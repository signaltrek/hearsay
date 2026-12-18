// Embed card: a compact, live summary of one beacon for someone's own website, shown in an iframe.
//   https://…/hearsay/?call=W5KV&embed=card
// Optional: &health=1 (one-line station health), &globe=0, &bg=none (transparent), plus the usual
// look settings (theme, accent, units, time, clock). It saves nothing and asks wspr.live for the same
// data the full dashboard uses, so the two share the browser's cache.
import { globePanel } from "./dash/globe.js";
import { showTip, hideTip } from "./dash/app.js";
import { bandLabel, bandColor, countries, countryOf, el, fmt, ago, airStatus, MIN_BAND_SPOTS } from "./dash/util.js";
import { healthChecks } from "./dash/health.js";
import * as D from "./data.js";

export function embedCard(root, o) {
  const call = D.cleanCall(o.call);
  const html = document.documentElement;
  html.classList.add("hs-embed");
  if (o.bg === "none") html.classList.add("hs-embed-clear");
  root.textContent = "";
  const card = el("div", { cls: "w5kv-wspr wd-ready hs-card" }, [el("p", { cls: "wd-note hs-card-wait", text: "Loading " + call + "\u2026" })]);
  root.appendChild(card);
  // tell the page around the iframe how tall the card is, so it never needs a scroll bar
  let lastH = 0;
  const tell = () => {
    const hh = Math.ceil(card.getBoundingClientRect().height + 2);
    if (hh !== lastH && window.parent !== window) { lastH = hh; try { window.parent.postMessage({ hearsayHeight: hh, call }, "*"); } catch (e) {} }
  };
  if ("ResizeObserver" in window) new ResizeObserver(tell).observe(card);
  const zs = { k: 1, x: 0, y: 0, mode: "globe", layer: "paths" };
  let healthLine = null;

  const draw = (p) => {
    const now = p.server_time || Math.floor(Date.now() / 1000);
    const bands = (p.bands || []).filter((b) => b[2] >= MIN_BAND_SPOTS && b[3] >= 3).sort((a, b) => a[0] - b[0]);
    const keep = new Set(bands.map((b) => b[0]));
    const rep = (p.reporters || []).filter((r) => keep.has(r[3]) && isFinite(r[1]) && isFinite(r[2]));
    const by = new Map();
    for (const r of rep) {
      let a = by.get(r[0]);
      if (!a) by.set(r[0], (a = { call: r[0], lat: +r[1], lon: +r[2], n: 0, best: -99, km: 0, last: 0, bands: new Map(), band: r[3] }));
      a.n += r[4]; a.best = Math.max(a.best, r[5]); a.km = Math.max(a.km, r[7]); a.last = Math.max(a.last, r[9]);
      a.bands.set(r[3], (a.bands.get(r[3]) || 0) + r[4]);
    }
    const agg = [...by.values()];
    for (const a of agg) { let tn = -1; for (const [b, n] of a.bands) if (n > tn) { tn = n; a.band = b; } }
    const heard24 = agg.filter((a) => a.last > now - 86400).length;
    const cache = {};
    const nCountries = new Set(agg.map((a) => countryOf(a.lon, a.lat, cache)).filter(Boolean)).size;
    const far = agg.reduce((m, a) => (!m || a.km > m.km ? a : m), null);
    const st = airStatus(p, now);
    const base = new URL(location.href); base.search = ""; base.hash = "";
    const full = new URL(base); full.searchParams.set("call", call);

    card.textContent = "";
    card.append(el("div", { cls: "hs-card-head" }, [
      el("div", null, [el("div", { cls: "hs-card-kick", text: "WSPR beacon" + (p.demo ? " \u00b7 demo, simulated data" : "") }), el("div", { cls: "wd-call", text: call }),
        el("div", { cls: "wd-sub", text: [o.label || "", "Grid " + ((p.home && p.home.grid) || "\u2013")].filter(Boolean).join(" \u00b7 ") })]),
      el("div", { cls: "wd-live wd-live-" + st.state, title: st.why }, [el("i"), el("span", { text: st.label + (st.state === "on" && st.every ? " \u00b7 usually " + st.every : "") })]),
    ]));
    const tile = (k, v, s) => el("div", { cls: "wd-tile" }, [el("div", { cls: "k", text: k }), el("div", { cls: "v", text: v }), s ? el("div", { cls: "s", text: s }) : null]);
    const stats = el("div", { cls: "hs-card-stats" }, [
      el("div", { cls: "wd-tiles" }, [
        tile("Heard by", fmt(heard24), "stations, last 24 hours"),
        tile("Spots, 24 h", fmt(p.totals ? p.totals.spots24 : 0)),
        tile("Countries", fmt(nCountries), "last 7 days"),
        tile("Best DX", far ? fmt(far.km) + " km" : "\u2013", far ? far.call + " \u00b7 " + bandLabel(far.band) + ", 7 days" : ""),
      ]),
      bands.length ? el("div", { cls: "hs-card-bands", "aria-label": "When each band was last heard" }, bands.map((b) => {
        const age = now - b[5];
        return el("span", { cls: "hs-card-band" + (age < 3600 ? " on" : ""), style: "--c:" + bandColor(b[0]), title: bandLabel(b[0]) + ": " + fmt(b[1]) + " spots in the last 24 hours, " + fmt(b[3]) + " stations in 7 days" }, [el("i"), el("b", { text: bandLabel(b[0]) }), " " + ago(age)]);
      })) : el("p", { cls: "wd-note", text: "No spots in the last 7 days." }),
      healthLine = o.health ? el("p", { cls: "hs-card-health", text: "Checking station health\u2026" }) : null,
    ]);
    const bodyKids = [];
    if (o.globe !== false && agg.length && p.home && p.home.grid) {
      const wrap = el("div", { cls: "wd-mapwrap hs-card-globe" });
      const tip = el("div", { cls: "wd-tip" });
      wrap.appendChild(globePanel({ home: p.home, points: agg, bandColor, tipHost: { wrap, tip }, zs, showTip, hideTip, landGeo: countries().land, bordersGeo: countries().borders, callLabel: call, layer: "paths" }));
      wrap.appendChild(tip);
      bodyKids.push(wrap);
    }
    bodyKids.push(stats);
    card.append(el("div", { cls: "hs-card-body" + (bodyKids.length > 1 ? "" : " hs-card-solo") }, bodyKids));
    const a = (href, text, cls) => { const x = el("a", { href, target: "_top", cls, text }); return x; };
    card.append(el("div", { cls: "hs-card-foot" }, [
      el("div", { cls: "hs-card-links" }, [a(full.toString(), "Open " + call + " in Hearsay \u2192", "hs-btn hs-primary"), a(base.toString(), "Look up your own callsign", "hs-btn")]),
      el("p", { cls: "hs-card-src", text: "Live from Hearsay. Spots from wsprnet.org via wspr.live, updated every 10 minutes." }),
    ]));
    if (o.health) loadHealth(p, now);
    requestAnimationFrame(tell);
  };
  const loadHealth = (p, now) => {
    D.getPart(call, "health", 168).then((hl) => {
      if (!healthLine) return;
      const issues = healthChecks(hl, { p, now }).checks.filter((c) => c.key !== "hist" && (c.status === "watch" || c.status === "bad"));
      healthLine.classList.toggle("warn", issues.length > 0);
      healthLine.textContent = issues.length ? "Station health: worth a look at " + issues.map((c) => c.title.toLowerCase()).join(", ") + "." : "Station health: nothing unusual in the last 24 hours.";
    }).catch(() => { if (healthLine) healthLine.remove(); healthLine = null; requestAnimationFrame(tell); });
  };
  const load = () => D.getMain(call, 168).then(draw).catch(() => {
    if (!card.querySelector(".hs-card-head")) { card.textContent = ""; card.append(el("p", { cls: "wd-note hs-card-wait", text: "Couldn't reach wspr.live just now. It will try again shortly." })); requestAnimationFrame(tell); }
  });
  load();
  setInterval(() => { if (!document.hidden) load(); }, 10 * 60000);
}
