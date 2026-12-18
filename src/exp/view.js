// The Experiments page: station configurations, experiments, the station log, and each experiment's report.
import { geoAzimuthalEquidistant, geoPath, geoGraticule10 } from "d3-geo";
import { scaleLinear } from "d3-scale";
import { BANDS, bandLabel, bandColor, countries, fmt, regionName, REGIONS, tzOpt, PREF } from "../dash/util.js";
import { analyze, verdict, contrasts, propNote, fmtDb, fmtR, DIST } from "./analyze.js";
import * as X from "./report.js";

export const COL = { A: "#74c0fc", B: "#63e6be" };
const KINDS = [["antenna", "Antenna"], ["feedline", "Feedline"], ["transmitter", "Transmitter"], ["power", "Power"], ["other", "Other"]];
const BAND_LIST = [1, 3, 5, 7, 10, 14, 18, 21, 24, 28, 50];

function h(tag, attrs, kids) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === "text") e.textContent = v;
    else if (k === "cls") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "value") e.value = v;
    else if (k === "checked") e.checked = !!v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  [].concat(kids || []).forEach((c) => c != null && c !== false && e.appendChild(typeof c === "string" ? document.createTextNode(c) : c));
  return e;
}
const svgEl = (tag, attrs, kids) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const k in attrs || {}) if (attrs[k] != null) { if (k === "text") e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]); }
  (kids || []).forEach((c) => c && e.appendChild(c));
  return e;
};
const nowS = () => Math.floor(Date.now() / 1000);
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const toInput = (t) => (t ? new Date(t * 1000 - new Date(t * 1000).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "");
const fromInput = (v) => (v ? Math.floor(new Date(v).getTime() / 1000) : null);
const when = (t) => new Date(t * 1000).toLocaleString(undefined, tzOpt({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
const day = (t) => new Date(t * 1000).toLocaleDateString(undefined, tzOpt({ month: "short", day: "numeric", year: "numeric" }));
const hrs = (s) => (s >= 172800 ? fmt(s / 86400, 1) + " days" : fmt(s / 3600, s < 36000 ? 1 : 0) + " hours");
const cleanCall = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9/]/g, "").slice(0, 15);
const validCall = (c) => /^(?=.*\d)[A-Z0-9/]{3,15}$/.test(c);
export const dBm = (w) => (w > 0 ? 10 * Math.log10(w * 1000) : null);

export function expStatus(exp) {
  const t = nowS(), segs = exp.segments || [];
  if (!segs.length) return ["plan", "No periods yet"];
  if (segs.every((s) => s.start > t)) return ["plan", "Starts " + when(Math.min(...segs.map((s) => s.start)))];
  if (segs.some((s) => s.start <= t && (!s.end || s.end > t))) return ["run", "Running"];
  return ["done", "Finished " + day(Math.max(...segs.map((s) => s.end || t)))];
}
export function cfgTime(exp, cfg) {
  const t = nowS();
  return (exp.segments || []).filter((s) => exp.design === "pair" || s.cfg === cfg).reduce((a, s) => a + Math.max(0, Math.min(t, s.end || t) - s.start), 0);
}
// Station changes to flag on the charts: the log, plus every switch in an experiment.
export function eventsFrom(state, call) {
  const out = (state.events || []).filter((e) => !call || e.call === call).map((e) => ({ t: e.t, text: e.text, kind: e.kind, id: e.id, call: e.call }));
  const cfgName = (id) => ((state.configs || []).find((c) => c.id === id) || {}).name || "?";
  for (const x of state.experiments || []) {
    if (call && x.call !== call && x.callB !== call) continue;
    const segs = (x.segments || []).slice().sort((a, b) => a.start - b.start);
    if (x.design === "pair") { if (segs[0]) out.push({ t: segs[0].start, text: "Experiment \u201c" + x.name + "\u201d started", kind: "experiment", exp: x.id, call: x.call }); continue; }
    segs.forEach((s, i) => {
      if (i && segs[i - 1].cfg === s.cfg && segs[i - 1].end === s.start) return;
      out.push({ t: s.start, text: (i ? "Switched to " : "Experiment \u201c" + x.name + "\u201d: started with ") + s.cfg + " (" + cfgName(s.cfg === "A" ? x.cfgA : x.cfgB) + ")", kind: "experiment", exp: x.id, call: x.call });
    });
    const last = segs[segs.length - 1];
    if (last && last.end && last.end < nowS()) out.push({ t: last.end, text: "Experiment \u201c" + x.name + "\u201d ended", kind: "experiment", exp: x.id, call: x.call });
  }
  return out.sort((a, b) => a.t - b.t);
}

/* =============================================================== */
export function experimentsView(app) {
  const root = h("div", { cls: "xp" });
  let route = "list", arg = null;
  const cache = new Map(); // experiment id + signature -> { data, res, at }
  const st = () => app.state();
  const ro = () => app.readOnly();
  const go = (r, a) => { route = r; arg = a; draw(); window.scrollTo({ top: 0 }); };
  const draw = () => {
    root.textContent = "";
    if (ro()) root.append(h("div", { cls: "xp-demo" }, [h("b", { text: "Demo" }), " This is the demo station's sample experiment, worked out from simulated spots. Your own experiments are saved in this browser once you set up your callsign."]));
    if (route === "list") listView();
    else if (route === "edit") editView(arg);
    else if (route === "report") reportView(arg);
    else if (route === "configs") configsView();
    else if (route === "config") configEdit(arg, () => go("configs"));
    else if (route === "log") logView();
  };
  const back = (label = "All experiments", r = "list") => h("button", { type: "button", cls: "xp-back", onclick: () => go(r), text: "\u2190 " + label });
  const cfgOf = (id) => (st().configs || []).find((c) => c.id === id);
  const names = (x) => ({ A: (cfgOf(x.cfgA) || {}).name || "A", B: (cfgOf(x.cfgB) || {}).name || "B" });
  const commit = (msg) => { app.save(); app.changed(); if (msg) app.toast(msg); };

  /* ---------------- list ---------------- */
  function listView() {
    const s = st(), list = (s.experiments || []).slice().sort((a, b) => (b.created || 0) - (a.created || 0));
    root.append(h("div", { cls: "xp-head" }, [
      h("div", null, [h("h2", { text: "Experiments" }),
        h("p", { cls: "xp-lead", text: "Find out whether a change at your station really helped. Record each configuration, run them in turn (or at the same time on two callsigns), and Hearsay compares them using only matched receivers, bands and times of day, with nearby beacons as a check on the bands." })]),
      h("div", { cls: "xp-actions" }, [
        h("button", { type: "button", cls: "hs-btn hs-primary", text: "New experiment", disabled: ro() || null, onclick: () => go("edit", null) }),
        h("button", { type: "button", cls: "hs-btn", text: "Configurations (" + (s.configs || []).length + ")", onclick: () => go("configs") }),
        h("button", { type: "button", cls: "hs-btn", text: "Station log (" + eventsFrom(s).length + ")", onclick: () => go("log") }),
        app.tour ? h("button", { type: "button", cls: "hs-btn", text: "How it works", onclick: () => app.tour("experiments") }) : null,
      ]),
    ]));
    if (!list.length) root.append(h("div", { cls: "xp-empty" }, [h("p", { text: "No experiments yet. Start one when you're about to change something: a new antenna, a different feedline, a higher mast. Record the setup you have now as configuration A first, so there's something to compare with." })]));
    const cards = h("div", { cls: "xp-cards" });
    for (const x of list) {
      const [sk, stText] = expStatus(x), nm = names(x);
      const canSwitch = !ro() && x.design !== "pair" && sk === "run";
      const cur = canSwitch ? (x.segments.find((g) => g.start <= nowS() && (!g.end || g.end > nowS())) || {}).cfg : null;
      cards.append(h("article", { cls: "xp-card" }, [
        h("div", { cls: "xp-card-top" }, [h("h3", { text: x.name }), h("span", { cls: "xp-badge xp-" + sk, text: stText })]),
        h("p", { cls: "xp-meta", text: x.call + (x.design === "pair" ? " and " + x.callB + " side by side" : " · before and after · " + (x.segments || []).length + " periods") }),
        h("div", { cls: "xp-vs" }, [h("span", { cls: "xp-tag", style: "--c:" + COL.A, text: "A" }), nm.A, h("span", { cls: "xp-vs-sep", text: "vs" }), h("span", { cls: "xp-tag", style: "--c:" + COL.B, text: "B" }), nm.B]),
        h("p", { cls: "xp-meta", text: "A " + hrs(cfgTime(x, "A")) + " · B " + hrs(cfgTime(x, "B")) + (cur ? " · on " + cur + " now" : "") }),
        h("div", { cls: "xp-buttons" }, [
          h("button", { type: "button", cls: "hs-btn hs-primary", text: "Open report", onclick: () => go("report", x.id) }),
          ro() ? null : h("button", { type: "button", cls: "hs-btn", text: "Edit", onclick: () => go("edit", x.id) }),
          canSwitch ? h("button", { type: "button", cls: "hs-btn", text: "I switched to " + (cur === "A" ? "B" : "A") + " just now", onclick: () => { switchNow(x); draw(); } }) : null,
        ]),
      ]));
    }
    root.append(cards);
    root.append(h("details", { cls: "xp-tips", open: list.length ? null : true }, [
      h("summary", { text: "Getting a fair result" }),
      h("ul", null, [
        "Change one thing at a time, and keep the band plan, transmit schedule and power the same for both.",
        "Alternate: A, B, A, B is much better than one long stretch of each, because the bands change from day to day.",
        "Give each configuration at least two or three full days, nights included.",
        "Enter each configuration's real transmit power, so Hearsay can scale every report to 1 W.",
        "Note the moment you switch. The \u201cI switched\u201d button does it for you and flags it on your charts.",
        "Two callsigns at once (for example your call on one transmitter and a family member's on another) is the gold standard: the same receivers compare both in the same 2-minute cycle.",
      ].map((t) => h("li", { text: t }))),
    ]));
  }
  function switchNow(x) {
    const t = nowS(), segs = x.segments || (x.segments = []);
    const open = segs.find((g) => g.start <= t && (!g.end || g.end > t));
    const next = open ? (open.cfg === "A" ? "B" : "A") : segs.length ? (segs[segs.length - 1].cfg === "A" ? "B" : "A") : "A";
    if (open) open.end = t;
    segs.push({ cfg: next, start: t, end: null });
    commit("Switched to " + next + " (" + names(x)[next] + ") at " + when(t) + ". It's flagged on your charts.");
  }

  /* ---------------- configurations ---------------- */
  function configsView() {
    const s = st();
    root.append(back(), h("h2", { text: "Station configurations" }),
      h("p", { cls: "xp-lead", text: "Each experiment compares two of these. Describe them well enough that someone at your club could rebuild the setup." }));
    if (!ro()) root.append(h("div", { cls: "xp-buttons" }, [h("button", { type: "button", cls: "hs-btn hs-primary", text: "New configuration", onclick: () => go("config", null) })]));
    const wrap = h("div", { cls: "xp-cards" });
    for (const c of s.configs || []) wrap.append(h("article", { cls: "xp-card" }, [
      h("h3", { text: c.name }), cfgFacts(c),
      ro() ? null : h("div", { cls: "xp-buttons" }, [
        h("button", { type: "button", cls: "hs-btn", text: "Edit", onclick: () => go("config", c.id) }),
        h("button", { type: "button", cls: "hs-btn", text: "Delete", onclick: () => {
          if ((s.experiments || []).some((x) => x.cfgA === c.id || x.cfgB === c.id)) { app.toast("An experiment uses this configuration. Delete the experiment first, or keep it."); return; }
          if (!confirm("Delete the configuration \u201c" + c.name + "\u201d?")) return;
          s.configs = s.configs.filter((z) => z !== c); commit(); draw();
        } }),
      ]),
    ]));
    if (!(s.configs || []).length) wrap.append(h("p", { cls: "hs-note", text: "None yet." }));
    root.append(wrap);
  }
  function cfgFacts(c) {
    const row = (k, v) => (v ? h("div", null, [h("dt", { text: k }), h("dd", { text: v })]) : null);
    return h("dl", { cls: "xp-facts" }, [row("Antenna", c.antenna), row("Height", c.height), row("Feedline", c.feedline), row("Feedline length", c.feedLen),
      row("Power", c.power ? (c.power >= 1 ? fmt(c.power, 1) + " W" : fmt(c.power * 1000) + " mW") + " (" + fmt(dBm(c.power), 1) + " dBm)" : "as reported in the WSPR message"), row("Equipment", c.rig), row("Notes", c.notes)]);
  }
  function configEdit(id, done, onSaved) {
    const s = st(), old = id && (s.configs || []).find((c) => c.id === id);
    const c = Object.assign({ id: uid("c"), name: "", antenna: "", height: "", feedline: "", feedLen: "", power: null, rig: "", notes: "" }, old || {});
    const f = (key, label, ph, type) => h("label", { cls: "xp-f" }, [h("span", { text: label }), h(type === "area" ? "textarea" : "input", { type: type === "area" ? null : type || "text", value: c[key] == null ? "" : String(c[key]), placeholder: ph, step: type === "number" ? "any" : null, min: type === "number" ? "0" : null, oninput: (e) => { c[key] = type === "number" ? (e.target.value === "" ? null : +e.target.value) : e.target.value; } })]);
    const msg = h("p", { cls: "hs-msg" });
    const form = h("form", { cls: "xp-form", onsubmit: (e) => {
      e.preventDefault();
      c.name = c.name.trim();
      if (!c.name) { msg.textContent = "Give it a short name, like \u201c84 ft doublet\u201d. It's used in the charts."; return; }
      if (c.power != null && !(c.power > 0 && c.power < 2000)) { msg.textContent = "Power should be in watts, for example 0.2 for 200 mW."; return; }
      s.configs = s.configs || [];
      if (old) Object.assign(old, c); else s.configs.push(c);
      commit(old ? "Saved." : "Configuration added.");
      (onSaved || (() => {}))(c);
      done();
    } }, [
      f("name", "Short name", "e.g. 84 ft doublet"), f("antenna", "Antenna", "e.g. doublet, inverted V"), f("height", "Height", "e.g. 35 ft at the apex"),
      f("feedline", "Feedline", "e.g. 450 \u03a9 ladder line to a 4:1 balun"), f("feedLen", "Feedline length", "e.g. 60 ft"),
      f("power", "Transmit power, watts", "e.g. 0.2", "number"),
      h("p", { cls: "hs-help", text: "What reaches the feedline, if you know it. It's used to scale every report to 1 W. Leave it blank to use the power in the WSPR message." }),
      f("rig", "Transmitter and other equipment", "e.g. QRP Labs U3S, low-pass filter"), f("notes", "Notes", "Anything else that matters", "area"),
      msg,
      h("div", { cls: "xp-buttons" }, [h("button", { type: "submit", cls: "hs-btn hs-primary", text: old ? "Save" : "Add configuration" }), h("button", { type: "button", cls: "hs-btn", text: "Cancel", onclick: done })]),
    ]);
    if (route === "config") root.append(back("Configurations", "configs"), h("h2", { text: old ? "Edit configuration" : "New configuration" }));
    return route === "config" ? root.append(form) : form;
  }

  /* ---------------- station log ---------------- */
  function logView() {
    const s = st(), calls = app.stations().map((x) => x.call);
    root.append(back(), h("h2", { text: "Station log" }),
      h("p", { cls: "xp-lead", text: "Note when you change an antenna, feedline, transmitter or power. Each entry is flagged on the time charts (the last few days, a year on the air, frequency and drift, station health), so you can see whether the change made a difference. Switches in your experiments are added automatically." }));
    if (!ro() && calls.length) {
      const e = { call: calls[0], t: nowS(), kind: "antenna", text: "" };
      const txt = h("input", { type: "text", placeholder: "What changed, e.g. raised the doublet to 45 ft", maxlength: "120", oninput: (ev) => { e.text = ev.target.value; } });
      root.append(h("form", { cls: "xp-logform", onsubmit: (ev) => {
        ev.preventDefault();
        if (!e.text.trim()) { txt.focus(); return; }
        s.events = s.events || [];
        s.events.push({ id: uid("e"), call: e.call, t: e.t, kind: e.kind, text: e.text.trim().slice(0, 120) });
        commit("Added to the log."); draw();
      } }, [
        calls.length > 1 ? h("select", { "aria-label": "Station", onchange: (ev) => { e.call = ev.target.value; } }, calls.map((c) => h("option", { value: c, text: c }))) : null,
        h("input", { type: "datetime-local", value: toInput(e.t), "aria-label": "When (your local time)", onchange: (ev) => { e.t = fromInput(ev.target.value) || nowS(); } }),
        h("select", { "aria-label": "What kind of change", onchange: (ev) => { e.kind = ev.target.value; } }, KINDS.map(([k, t]) => h("option", { value: k, text: t }))),
        txt, h("button", { type: "submit", cls: "hs-btn hs-primary", text: "Add" }),
      ]));
    }
    const list = eventsFrom(s).slice().reverse();
    if (!list.length) { root.append(h("p", { cls: "hs-note", text: "Nothing logged yet." })); return; }
    root.append(h("ul", { cls: "xp-log" }, list.map((e) => h("li", null, [
      h("i", { style: "background:" + (KINDS.find((k) => k[0] === e.kind) ? { antenna: "#ffd43b", feedline: "#ffa94d", transmitter: "#ff8787", power: "#da77f2", other: "#adb5bd" }[e.kind] : "#63e6be") }),
      h("span", { cls: "xp-log-t", text: when(e.t) }), h("b", { text: e.call }), h("span", { text: e.text }),
      e.id && !ro() ? h("button", { type: "button", cls: "xp-x", title: "Remove", "aria-label": "Remove this entry", text: "\u00d7", onclick: () => { s.events = s.events.filter((z) => z.id !== e.id); commit(); draw(); } }) : h("small", { text: e.exp ? "from an experiment" : "" }),
    ]))));
  }

  /* ---------------- experiment editor ---------------- */
  function editView(id) {
    const s = st(), old = id && (s.experiments || []).find((x) => x.id === id);
    const calls = app.stations().map((x) => x.call);
    const x = JSON.parse(JSON.stringify(old || { id: uid("x"), name: "", call: calls[0] || "", callB: "", design: "seq", cfgA: "", cfgB: "", segments: [], bands: [], ref: { auto: true, calls: [] }, notes: "", created: nowS() }));
    if (!old && !x.segments.length) x.segments.push({ cfg: "A", start: nowS(), end: null });
    root.append(back(), h("h2", { text: old ? "Edit experiment" : "New experiment" }));
    const msg = h("p", { cls: "hs-msg", role: "status" });
    const box = h("div");
    const cfgPick = (slot) => {
      const sel = h("select", { "aria-label": "Configuration " + slot, onchange: (e) => {
        if (e.target.value === "__new") { e.target.value = x["cfg" + slot] || ""; inline(slot); return; }
        x["cfg" + slot] = e.target.value;
      } }, [h("option", { value: "", text: "Pick a configuration" })].concat((s.configs || []).map((c) => h("option", { value: c.id, text: c.name, selected: x["cfg" + slot] === c.id ? "selected" : null })), h("option", { value: "__new", text: "New configuration\u2026" })));
      return sel;
    };
    const inlineHost = h("div");
    const inline = (slot) => {
      inlineHost.textContent = "";
      inlineHost.append(h("div", { cls: "xp-inline" }, [h("h4", { text: "New configuration for " + slot }), configEdit(null, () => { inlineHost.textContent = ""; }, (c) => { x["cfg" + slot] = c.id; drawForm(); })]));
      inlineHost.scrollIntoView({ block: "nearest" });
    };
    const seg = (name, opts, val, fn) => h("div", { cls: "hs-seg", role: "radiogroup", "aria-label": name }, opts.map(([v, t]) => h("button", { type: "button", role: "radio", "aria-checked": val === v ? "true" : "false", text: t, onclick: () => fn(v) })));
    const drawForm = () => {
      box.textContent = "";
      const field = (label, ctl, help) => h("div", { cls: "xp-f" }, [h("span", { text: label }), ctl, help ? h("small", { cls: "hs-help", text: help }) : null]);
      box.append(
        field("Name", h("input", { type: "text", value: x.name, maxlength: "80", placeholder: "e.g. Doublet or vertical on 40 m?", oninput: (e) => { x.name = e.target.value; } })),
        field("Design", seg("Design", [["seq", "Before and after"], ["pair", "Side by side"]], x.design, (v) => { x.design = v; if (v === "pair" && x.segments.length !== 1) x.segments = [{ cfg: "A", start: (x.segments[0] || {}).start || nowS(), end: null }]; drawForm(); }),
          x.design === "pair" ? "Two callsigns transmitting at the same time, one per configuration, compared cycle by cycle by the same receivers. The fairest test." : "One callsign. Switch between the configurations over time; alternating a few times gives the fairest result."),
        field(x.design === "pair" ? "Callsign for A" : "Station", calls.length ? h("select", { onchange: (e) => { x.call = e.target.value; } }, calls.map((c) => h("option", { value: c, text: c, selected: x.call === c ? "selected" : null }))) : h("input", { type: "text", value: x.call, oninput: (e) => { x.call = cleanCall(e.target.value); } })),
        x.design === "pair" ? field("Callsign for B", h("input", { type: "text", value: x.callB, maxlength: "15", placeholder: "e.g. W5KV/1 or another station's call", cls: "xp-mono", oninput: (e) => { x.callB = cleanCall(e.target.value); } })) : null,
        h("div", { cls: "xp-two" }, [field("Configuration A", cfgPick("A"), "Usually what you have now."), field("Configuration B", cfgPick("B"), "What you're trying.")]),
        inlineHost,
      );
      // schedule
      const sched = h("div", { cls: "xp-sched" });
      const drawSched = () => {
        sched.textContent = "";
        if (x.design === "pair") {
          const g = x.segments[0];
          sched.append(h("div", { cls: "xp-seg" }, [
            h("label", null, ["From ", h("input", { type: "datetime-local", value: toInput(g.start), onchange: (e) => { g.start = fromInput(e.target.value); } })]),
            h("label", null, ["to ", h("input", { type: "datetime-local", value: toInput(g.end), onchange: (e) => { g.end = fromInput(e.target.value); } })]),
            h("small", { cls: "hs-help", text: "Leave the end empty while it's still running." }),
          ]));
          return;
        }
        x.segments.sort((a, b) => a.start - b.start);
        x.segments.forEach((g, i) => sched.append(h("div", { cls: "xp-seg" }, [
          h("select", { "aria-label": "Configuration for period " + (i + 1), onchange: (e) => { g.cfg = e.target.value; } }, ["A", "B"].map((v) => h("option", { value: v, text: v, selected: g.cfg === v ? "selected" : null }))),
          h("label", null, ["from ", h("input", { type: "datetime-local", value: toInput(g.start), onchange: (e) => { g.start = fromInput(e.target.value) || g.start; } })]),
          h("label", null, ["to ", h("input", { type: "datetime-local", value: toInput(g.end), onchange: (e) => { g.end = fromInput(e.target.value); } })]),
          h("button", { type: "button", cls: "xp-x", title: "Remove this period", "aria-label": "Remove period " + (i + 1), text: "\u00d7", onclick: () => { x.segments.splice(i, 1); drawSched(); } }),
        ])));
        sched.append(h("div", { cls: "xp-buttons" }, [
          h("button", { type: "button", cls: "hs-btn", text: "Add a period", onclick: () => {
            const last = x.segments[x.segments.length - 1];
            const t = last ? last.end || nowS() : nowS();
            if (last && !last.end) last.end = t;
            x.segments.push({ cfg: last && last.cfg === "A" ? "B" : "A", start: t, end: null }); drawSched();
          } }),
          h("button", { type: "button", cls: "hs-btn", text: "Alternate daily\u2026", onclick: () => {
            const n = +prompt("How many days, alternating A and B each day from the first period's start? (2 to 30)", "8");
            if (!(n >= 2 && n <= 30)) return;
            const s0 = (x.segments[0] || {}).start || nowS();
            x.segments = Array.from({ length: n }, (_, i) => ({ cfg: i % 2 ? "B" : "A", start: s0 + i * 86400, end: s0 + (i + 1) * 86400 }));
            drawSched();
          } }),
        ]));
        sched.append(h("small", { cls: "hs-help", text: "Times are in your local time. Leave the last period's end empty while it's running; the \u201cI switched\u201d button closes it and starts the next one." }));
      };
      drawSched();
      box.append(field(x.design === "pair" ? "When" : "Periods", sched));
      // bands
      const bandBox = h("div", { cls: "xp-bands" });
      const drawBands = () => {
        bandBox.textContent = "";
        bandBox.append(h("button", { type: "button", cls: "wd-chip" + (!x.bands.length ? " on" : ""), text: "All bands", onclick: () => { x.bands = []; drawBands(); } }));
        for (const b of BAND_LIST) bandBox.append(h("button", { type: "button", cls: "wd-chip" + (x.bands.includes(b) ? " on" : ""), style: "--c:" + bandColor(b), onclick: () => { x.bands = x.bands.includes(b) ? x.bands.filter((z) => z !== b) : x.bands.concat(b).sort((p, q) => p - q); drawBands(); } }, [h("i"), bandLabel(b)]));
      };
      drawBands();
      box.append(field("Bands", bandBox, "Only spots on these bands count. All bands is fine if both configurations ran the same band plan."));
      if (x.design !== "pair") {
        box.append(field("Reference beacons", h("div", null, [
          h("label", { cls: "hs-check" }, [h("input", { type: "checkbox", checked: x.ref.auto !== false, onchange: (e) => { x.ref.auto = e.target.checked; } }), "Use nearby beacons (within about 200 km of your grid)"]),
          h("input", { type: "text", value: (x.ref.calls || []).join(", "), placeholder: "Also these callsigns (optional), e.g. a club beacon", cls: "xp-mono", oninput: (e) => { x.ref.calls = e.target.value.split(/[,\s]+/).map(cleanCall).filter(validCall).slice(0, 10); } }),
        ]), "Beacons that kept the same setup throughout. If you gain on them from A to B, the gain is yours and not the bands'."));
      }
      box.append(field("Notes", h("textarea", { rows: "3", placeholder: "How you switched, anything unusual", oninput: (e) => { x.notes = e.target.value; } }, [x.notes || ""])));
    };
    drawForm();
    const save = (e) => {
      e.preventDefault();
      x.name = x.name.trim();
      x.call = cleanCall(x.call);
      if (!x.name) return (msg.textContent = "Give the experiment a name.");
      if (!validCall(x.call)) return (msg.textContent = "Pick the station's callsign.");
      if (x.design === "pair" && (!validCall(x.callB) || x.callB === x.call)) return (msg.textContent = "Side by side needs a second, different callsign for B.");
      if (!x.cfgA || !x.cfgB) return (msg.textContent = "Pick a configuration for A and for B.");
      if (x.cfgA === x.cfgB) return (msg.textContent = "A and B need to be different configurations.");
      const segs = x.segments.slice().sort((a, b) => a.start - b.start);
      for (let i = 0; i < segs.length; i++) {
        if (!segs[i].start) return (msg.textContent = "Every period needs a start time.");
        if (segs[i].end && segs[i].end <= segs[i].start) return (msg.textContent = "A period ends before it starts.");
        if (i && (!segs[i - 1].end || segs[i - 1].end > segs[i].start)) return (msg.textContent = "Two periods overlap. Each period should end before the next one starts.");
      }
      s.experiments = s.experiments || [];
      if (old) Object.assign(old, x); else s.experiments.push(x);
      commit(old ? "Experiment saved." : "Experiment created.");
      go("report", x.id);
    };
    root.append(h("form", { cls: "xp-form", onsubmit: save }, [box, msg, h("div", { cls: "xp-buttons" }, [
      h("button", { type: "submit", cls: "hs-btn hs-primary", text: old ? "Save" : "Create experiment" }),
      h("button", { type: "button", cls: "hs-btn", text: "Cancel", onclick: () => go(old ? "report" : "list", old ? old.id : null) }),
      old ? h("button", { type: "button", cls: "hs-btn xp-danger", text: "Delete experiment", onclick: () => {
        if (!confirm("Delete \u201c" + old.name + "\u201d? Its configurations and your log stay.")) return;
        s.experiments = s.experiments.filter((z) => z !== old); commit("Deleted."); go("list");
      } }) : null,
    ])]));
  }

  /* ---------------- report ---------------- */
  let sign = 1;
  function reportView(id) {
    const s = st(), x = (s.experiments || []).find((z) => z.id === id);
    if (!x) { go("list"); return; }
    const nm = names(x), cA = cfgOf(x.cfgA) || { name: "A" }, cB = cfgOf(x.cfgB) || { name: "B" };
    const [sk, stText] = expStatus(x);
    const wrap = h("div", { cls: "w5kv-wspr wd-ready xr" });
    root.append(back(), wrap);
    wrap.append(h("div", { cls: "xr-head" }, [
      h("div", null, [h("h2", { text: x.name }), h("p", { cls: "xp-meta", text: (x.design === "pair" ? x.call + " (A) and " + x.callB + " (B), side by side" : x.call + ", before and after, " + (x.segments || []).length + " periods") + " · " + stText + (x.bands && x.bands.length ? " · " + x.bands.map(bandLabel).join(" ") : "") })]),
      h("div", { cls: "xp-buttons xr-tools" }, [
        !ro() && x.design !== "pair" && sk === "run" ? h("button", { type: "button", cls: "hs-btn", text: "I switched just now", onclick: () => { switchNow(x); draw(); } }) : null,
        ro() ? null : h("button", { type: "button", cls: "hs-btn", text: "Edit", onclick: () => go("edit", x.id) }),
        app.tour ? h("button", { type: "button", cls: "hs-btn", text: "Explain this report", onclick: () => app.tour("experiments") }) : null,
      ]),
    ]));
    const body = h("div", { cls: "xr-body" }, [h("p", { cls: "wd-note wd-loading", text: "Gathering the spots for this experiment\u2026 Hearsay asks wspr.live for every report in these periods, which can take a minute." })]);
    wrap.append(body);
    const pw = { A: dBm(cA.power), B: dBm(cB.power) };
    const sig = JSON.stringify([x.segments, x.bands, x.design, x.call, x.callB, x.ref, pw]);
    const hit = cache.get(x.id);
    const done = (data, solar) => { cache.set(x.id, { sig, data, solar, at: Date.now() }); if (body.isConnected) renderReport(body, x, data, solar, nm, cA, cB); };
    if (hit && hit.sig === sig && Date.now() - hit.at < 600000) { renderReport(body, x, hit.data, hit.solar, nm, cA, cB); return; }
    Promise.all([app.getExperiment(x, pw), app.getSolar()]).then(([data, solar]) => done(data, solar)).catch((e) => {
      body.textContent = "";
      const noPeriods = /no periods/.test(String(e && e.message));
      body.append(h("p", { cls: "wd-note", text: noPeriods ? "This experiment doesn't have time on both configurations yet. The report appears once A and B have each been on the air." : "Couldn't get the spots right now (wspr.live may be busy). Try again in a minute." }),
        noPeriods ? null : h("button", { type: "button", cls: "hs-btn", text: "Try again", onclick: () => draw() }));
    });
  }

  function renderReport(body, x, data, solar, nm, cA, cB) {
    body.textContent = "";
    const res = analyze(data, x);
    const S = sign, win = (v) => (v * S > 0 ? (S > 0 ? "B" : "A") : (S > 0 ? "A" : "B"));
    const refName = S > 0 ? nm.A : nm.B, othName = S > 0 ? nm.B : nm.A;
    // configuration cards, with the median signal over matched receivers (the mockup's big numbers)
    const card = (slot, c, abs) => h("div", { cls: "xr-cfg", style: "--c:" + COL[slot] }, [
      h("div", { cls: "xr-cfg-k" }, [h("span", { cls: "xp-tag", style: "--c:" + COL[slot], text: slot }), "Configuration " + slot]),
      h("div", { cls: "xr-cfg-n", text: c.name }),
      h("div", { cls: "xr-cfg-v", text: abs == null ? "\u2013" : fmtDb(abs).replace("+", "") }),
      h("div", { cls: "xr-cfg-s", text: "median SNR at 1 W, matched receivers" }),
      cfgFacts(c),
      h("p", { cls: "xp-meta", text: x.design === "pair" ? (slot === "A" ? x.call : x.callB) + " · " + hrs(cfgTime(x, slot)) : hrs(cfgTime(x, slot)) + " on the air in " + (x.segments || []).filter((g) => g.cfg === slot).length + " periods" }),
    ]);
    body.append(h("div", { cls: "xr-cards" }, [card("A", cA, res.absA), card("B", cB, res.absB)]));
    // verdict
    const v = verdict(res, nm, S), ct = contrasts(res, nm, S), pn = propNote(res, nm);
    body.append(h("div", { cls: "xr-verdict xr-" + v.level }, [h("b", { text: v.text }), ct ? h("p", { text: ct }) : null, pn ? h("p", { text: pn }) : null]));
    // direction toggle
    const segBtn = (val, text) => h("button", { type: "button", cls: S === val ? "on" : "", "aria-pressed": S === val ? "true" : "false", text, onclick: () => { if (sign !== val) { sign = val; renderReport(body, x, data, solar, nm, cA, cB); } } });
    body.append(h("div", { cls: "xr-toggle" }, [h("span", { text: "Show differences as " }), h("div", { cls: "wd-seg" }, [segBtn(1, nm.B + " compared with " + nm.A), segBtn(-1, nm.A + " compared with " + nm.B)])]));
    // headline tiles
    const hd = res.head, tile = (k, val, sub, cls) => h("div", { cls: "wd-tile" + (cls ? " " + cls : "") }, [h("div", { cls: "k", text: k }), h("div", { cls: "v", text: val }), sub ? h("div", { cls: "s", text: sub }) : null]);
    const est = hd.est == null ? null : hd.est * S;
    body.append(h("div", { cls: "wd-tiles xr-tiles" }, [
      tile("Difference", fmtDb(est), hd.ci ? "90% range " + fmtR(hd.ci.map((q) => q * S).sort((a, b) => a - b)) : "range needs more receivers", "xr-win-" + (est == null ? "" : win(hd.est))),
      tile("Based on", { same: "Same cycle", ref: "References", matched: "Matched" }[hd.kind], hd.kind === "same" ? "both callsigns, same receiver and cycle" : hd.kind === "ref" ? "checked against nearby beacons" : "same receiver, band and time of day"),
      tile("Matched receivers", fmt(res.matched.rx), fmt(res.matched.n) + " receiver-band-hour matches"),
      tile("Matched receivers only", fmtDb(res.matched.est == null ? null : res.matched.est * S), res.matched.ci ? "90% range " + fmtR(res.matched.ci.map((q) => q * S).sort((a, b) => a - b)) : "before allowing for the bands"),
    ]));
    // breakdown charts
    const grid = h("div", { cls: "wd-grid xr-grid2" });
    const panelX = (title, note, kids, cls) => h("section", { cls: "wd-panel" + (cls ? " " + cls : "") }, [h("h3", { text: title }), note ? h("p", { cls: "wd-note wd-desc", text: note }) : null].concat(kids));
    grid.append(
      panelX("By distance", "Distance is a rough stand-in for take-off angle: short paths need high angles, long ones low angles. This is where antennas differ most.", [divBars(res.byDist, S, nm)], "xr-dist"),
      panelX("By region", "Where each configuration is heard better. Regions with few matched receivers have wide ranges.", [divBars(res.byRegion, S, nm)], "xr-region"),
      panelX("By band", x.design === "pair" ? null : "In a before-and-after test these also pick up each band's own ups and downs between periods, so read them with care. The reference-beacon table shows the same comparison with the bands taken out.", [divBars(res.byBand, S, nm)], "xr-band"),
      panelX("By time of day", "Three-hour blocks in your " + (PREF.utc ? "UTC" : "local") + " time.", [divBars(res.byHour, S, nm)], "xr-hour"),
    );
    body.append(grid);
    body.append(h("div", { cls: "wd-grid xr-grid2" }, [
      panelX("Where each one wins", "Each dot is a receiver that heard both, colored by the configuration it heard louder (pale when the two were within 1 dB).", [rxMap(res, x, S, nm)], "xr-map"),
      panelX("Reference beacons", x.design === "pair" ? "Not needed here: both callsigns were on the air at the same time, so the bands affected them equally." : "Nearby beacons that kept the same setup. The change is how much you gained (or lost) on each one from A to B, measured by the same receiver in the same 2-minute cycle.", [refList(res, x, S, nm)], "xr-ref"),
    ]));
    // reach
    body.append(panelX("Reach and volume", "All spots, not just matched ones. These depend on the bands as much as the antenna, so read them alongside the comparisons above.", [reachTable(res, x, nm)], "wd-full xr-reach"));
    // propagation context
    body.append(panelX("Propagation during each configuration", null, [propContext(x, solar, nm)], "wd-full"));
    // method
    body.append(h("details", { cls: "xr-method" }, [h("summary", { text: "How this was worked out" }), h("ul", null, [
      "Every report is scaled to 1 W: SNR minus the transmit power in dBm plus 30. The power is the one entered for each configuration, or the power in the WSPR message if none was entered.",
      x.design === "pair" ? "Side by side: whenever one receiver decoded both callsigns in the same 2-minute cycle, the two scaled SNRs are compared. Matching by cycle takes propagation out almost completely." : "Matched receivers: for each receiver, band and 3-hour block of the day that heard both A and B (at least twice each), the median of each is compared.",
      "Each receiver counts once: its own median difference, kept within \u00b115 dB, weighted by the square root of how many reports it contributed. One very busy receiver can't decide the result.",
      x.design === "pair" ? null : "Reference beacons: beacons within about 200 km (and any you named) heard by the same receiver in the same cycle as you. How far ahead of (or behind) them you were in A is compared with B. Propagation affects you and them alike, so it cancels. Uses up to the most recent 7 days of each configuration.",
      "Ranges are 90% intervals from a bootstrap that resamples whole receivers. WSPR reports SNR in whole dB and individual reports scatter by a few dB, so differences under about 1 dB are hard to call.",
      "Everything here comes from public wsprnet.org reports via wspr.live, worked out in your browser.",
    ].filter(Boolean).map((t) => h("li", { text: t })))]));
    // exports
    const exp = h("div", { cls: "xp-buttons xr-export" }, [h("span", { cls: "xp-meta", text: "Share this report: " }),
      h("button", { type: "button", cls: "hs-btn", text: "Image (PNG)", onclick: () => X.exportExperiment("png", x, res, nm, cA, cB, S, solar) }),
      h("button", { type: "button", cls: "hs-btn", text: "PDF", onclick: () => X.exportExperiment("pdf", x, res, nm, cA, cB, S, solar) }),
      h("button", { type: "button", cls: "hs-btn", text: "Data (CSV)", onclick: () => X.exportExperimentCsv(x, res, nm) }),
    ]);
    body.insertBefore(exp, body.firstChild.nextSibling);
  }

  // horizontal bars either side of zero, with the 90% range as a whisker
  function divBars(rows, S, nm) {
    if (!rows.length) return h("p", { cls: "wd-note", text: "No matched receivers here yet." });
    const W = 480, rowH = 26, L = 150, R = 66, T = 6, H = T + rows.length * rowH + 22;
    const lim = Math.max(3, Math.ceil(Math.max(...rows.map((r) => Math.max(Math.abs(r.est), r.ci ? Math.max(Math.abs(r.ci[0]), Math.abs(r.ci[1])) : 0))) + 0.5));
    const x = scaleLinear().domain([-lim, lim]).range([L, W - R]).clamp(true);
    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Difference in dB by category" });
    x.ticks(5).forEach((v) => { svg.appendChild(svgEl("line", { x1: x(v), x2: x(v), y1: T - 2, y2: H - 20, stroke: v === 0 ? "rgba(255,255,255,.45)" : "rgba(255,255,255,.07)" })); svg.appendChild(svgEl("text", { x: x(v), y: H - 6, "text-anchor": "middle", class: "wd-axis", text: (v > 0 ? "+" : "") + v })); });
    rows.forEach((r, i) => {
      const y = T + i * rowH + rowH / 2, v = r.est * S, col = COL[v >= 0 ? (S > 0 ? "B" : "A") : (S > 0 ? "A" : "B")];
      const g = svgEl("g");
      g.appendChild(svgEl("text", { x: L - 8, y: y + 4, "text-anchor": "end", class: "wd-axis", text: r.label.length > 24 ? r.label.slice(0, 23) + "\u2026" : r.label }));
      g.appendChild(svgEl("rect", { x: Math.min(x(0), x(v)), y: y - 7, width: Math.max(1, Math.abs(x(v) - x(0))), height: 14, rx: 3, fill: col, opacity: r.ci ? 0.9 : 0.45 }));
      if (r.ci) { const a = x(r.ci[0] * S), b = x(r.ci[1] * S); g.appendChild(svgEl("line", { x1: a, x2: b, y1: y, y2: y, stroke: "#fff", "stroke-width": 1.4, opacity: 0.8 })); g.appendChild(svgEl("line", { x1: a, x2: a, y1: y - 4, y2: y + 4, stroke: "#fff", opacity: 0.8 })); g.appendChild(svgEl("line", { x1: b, x2: b, y1: y - 4, y2: y + 4, stroke: "#fff", opacity: 0.8 })); }
      g.appendChild(svgEl("text", { x: W - R + 6, y: y + 4, class: "wd-axis wd-strong", text: fmtDb(v) }));
      g.appendChild(svgEl("title", { text: r.label + ": " + fmtDb(v) + (r.ci ? " (90% range " + fmtR([r.ci[0] * S, r.ci[1] * S].sort((a, b) => a - b)) + ")" : " (too few receivers for a range)") + " · " + fmt(r.rx) + " receivers, " + fmt(r.n) + " matches" }));
      svg.appendChild(g);
    });
    svg.appendChild(svgEl("text", { x: L, y: H - 6, class: "wd-axis", "text-anchor": "start", text: "dB" }));
    const [lo, hi] = S > 0 ? [nm.A, nm.B] : [nm.B, nm.A];
    return h("div", null, [svg, h("div", { cls: "wd-swatches" }, [h("span", null, [h("i", { style: "background:" + COL[S > 0 ? "B" : "A"] }), hi + " stronger"]), h("span", null, [h("i", { style: "background:" + COL[S > 0 ? "A" : "B"] }), lo + " stronger"]), h("span", { text: "whiskers: 90% range; faint bars have too few receivers for one" })])]);
  }

  function rxMap(res, x, S, nm) {
    const home = app.homeOf(x.call);
    if (!home || !home.grid) return h("p", { cls: "wd-note", text: "Set the station's grid square in settings to draw this map." });
    const W = 420, R0 = W / 2 - 6;
    const proj = geoAzimuthalEquidistant().rotate([-home.lon, -home.lat]).clipAngle(179.9).translate([W / 2, W / 2]).scale(R0 / Math.PI);
    const path = geoPath(proj);
    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${W}`, class: "xr-mapsvg", role: "img", "aria-label": "Receivers colored by which configuration they heard louder" });
    svg.appendChild(svgEl("path", { d: path({ type: "Sphere" }), fill: "#0b1230", stroke: "rgba(150,180,255,.3)" }));
    svg.appendChild(svgEl("path", { d: path(geoGraticule10()), fill: "none", stroke: "rgba(140,170,255,.06)" }));
    svg.appendChild(svgEl("path", { d: path(countries().land), fill: "#1e2b5e" }));
    const mx = Math.max(1, ...res.receivers.map((r) => r.n));
    for (const r of res.receivers) {
      const xy = proj([r.lon, r.lat]); if (!xy || r.d == null) continue;
      const v = r.d * S, col = Math.abs(v) < 1 ? "rgba(220,225,240,.55)" : COL[v > 0 ? (S > 0 ? "B" : "A") : (S > 0 ? "A" : "B")];
      const c = svgEl("circle", { cx: xy[0].toFixed(1), cy: xy[1].toFixed(1), r: (2 + 4 * Math.sqrt(r.n / mx)).toFixed(1), fill: col, "fill-opacity": Math.abs(v) < 1 ? 0.6 : 0.9, stroke: "rgba(5,8,25,.6)", "stroke-width": 0.6 });
      c.appendChild(svgEl("title", { text: r.rx + " · " + fmt(r.km) + " km · " + (Math.abs(v) < 1 ? "about the same" : (v > 0 ? (S > 0 ? nm.B : nm.A) : (S > 0 ? nm.A : nm.B)) + " louder by " + fmt(Math.abs(v), 1) + " dB") }));
      svg.appendChild(c);
    }
    svg.appendChild(svgEl("circle", { cx: W / 2, cy: W / 2, r: 4, fill: "#fff" }));
    return h("div", { cls: "xr-mapwrap" }, [svg, h("div", { cls: "wd-swatches" }, [h("span", null, [h("i", { style: "background:" + COL.A }), nm.A + " louder"]), h("span", null, [h("i", { style: "background:" + COL.B }), nm.B + " louder"]), h("span", null, [h("i", { style: "background:rgba(220,225,240,.55)" }), "within 1 dB"])])]);
  }

  function refList(res, x, S, nm) {
    if (x.design === "pair") return h("p", { cls: "wd-fine", text: "Cycle-by-cycle comparison of " + x.call + " and " + x.callB + ": " + fmt(res.sameItems.length) + " receiver-band-hour groups." });
    if (res.refErr) return h("p", { cls: "wd-note", text: "The reference check couldn't run just now (" + res.refErr + "). The matched-receiver result above still stands. It will try again next time you open the report." });
    if (!res.ref || !res.ref.items.length) return h("p", { cls: "wd-note", text: "No nearby beacon was heard by the same receivers in both configurations, so this report relies on matched receivers alone. Adding a reference callsign in the experiment settings can help." });
    const rows = res.ref.items.slice(0, 12).map((it) => h("tr", null, [h("td", { cls: "mono", text: it.label }), h("td", { text: bandLabel(it.band) }), h("td", { cls: "num", text: "~" + fmt(it.km) + " km" }), h("td", { cls: "num", text: fmt(it.nA) + " / " + fmt(it.nB) }), h("td", { cls: "num xr-win-" + (it.d * S >= 0 ? (S > 0 ? "B" : "A") : (S > 0 ? "A" : "B")), text: fmtDb(it.d * S) })]));
    return h("div", null, [
      h("p", { cls: "wd-lead", text: "Against " + res.ref.beacons + (res.ref.beacons === 1 ? " reference beacon" : " reference beacons") + ": " + fmtDb(res.ref.est * S) + (res.ref.ci ? " (90% range " + fmtR(res.ref.ci.map((q) => q * S).sort((a, b) => a - b)) + ")" : "") + "." }),
      h("div", { cls: "wd-tblwrap" }, [h("table", { cls: "wd-tbl" }, [h("thead", null, [h("tr", null, ["Beacon", "Band", "Away", "Shared cycles A / B", "Change"].map((t, i) => h("th", { cls: i > 1 ? "num" : null, text: t })))]), h("tbody", null, rows)])]),
    ]);
  }

  function reachTable(res, x, nm) {
    const bands = [...new Set(Object.keys(res.reach.A).concat(Object.keys(res.reach.B)).map(Number))].filter((b) => b !== -99).sort((a, b) => a - b);
    const row = (label, b) => {
      const a = res.reach.A[b] || {}, c = res.reach.B[b] || {};
      const cell = (o, f) => (o.n ? f(o) : "\u2013");
      return h("tr", null, [h("td", { text: label }),
        h("td", { cls: "num", text: cell(a, (o) => fmt(o.hours)) + " / " + cell(c, (o) => fmt(o.hours)) }),
        h("td", { cls: "num", text: cell(a, (o) => fmt(o.n / o.hours, 1)) + " / " + cell(c, (o) => fmt(o.n / o.hours, 1)) }),
        h("td", { cls: "num", text: cell(a, (o) => fmt(o.rx)) + " / " + cell(c, (o) => fmt(o.rx)) }),
        h("td", { cls: "num", text: cell(a, (o) => fmt(o.km) + " km") + " / " + cell(c, (o) => fmt(o.km) + " km") }),
        h("td", { cls: "num", text: cell(a, (o) => fmtDb(o.med).replace("+", "")) + " / " + cell(c, (o) => fmtDb(o.med).replace("+", "")) })]);
    };
    const tbl = h("table", { cls: "wd-tbl" }, [h("thead", null, [h("tr", null, ["", "Hours heard", "Spots per hour", "Receivers", "Farthest", "Median at 1 W"].map((t, i) => h("th", { cls: i ? "num" : null, text: t })))]),
      h("tbody", null, [row("All bands", -99)].concat(bands.map((b) => row(bandLabel(b), b))))]);
    const regs = REGIONS.filter(([k]) => res.regions.A.has(k) || res.regions.B.has(k));
    const rg = h("p", { cls: "wd-fine", text: "Receivers by region, A / B: " + regs.map(([k, s]) => s + " " + fmt((res.regions.A.get(k) || {}).rx || 0) + " / " + fmt((res.regions.B.get(k) || {}).rx || 0)).join(" · ") });
    return h("div", null, [h("p", { cls: "wd-fine", text: "Each cell is " + nm.A + " / " + nm.B + "." }), h("div", { cls: "wd-tblwrap" }, [tbl]), rg]);
  }

  function propContext(x, solar, nm) {
    const days = new Map(((solar && solar.days) || []).map((r) => [r[0], r]));
    const stat = (cfg) => {
      const segs = (x.segments || []).filter((g) => x.design === "pair" || g.cfg === cfg);
      const f = [], a = [];
      for (const g of segs) for (let t = Math.floor(g.start / 86400) * 86400; t < Math.min(nowS(), g.end || nowS()); t += 86400) {
        const r = days.get(new Date(t * 1000).toISOString().slice(0, 10)); if (!r) continue;
        if (r[1] != null) f.push(r[1]); if (r[3] != null) a.push(r[3]);
      }
      const avg = (l) => (l.length ? l.reduce((s, v) => s + v, 0) / l.length : null);
      return { sfi: avg(f), a: avg(a), amax: a.length ? Math.max(...a) : null, n: Math.max(f.length, a.length) };
    };
    const A = stat("A"), B = stat("B");
    if (!A.n && !B.n) return h("p", { cls: "wd-note", text: "No daily solar data for these dates in this browser. NOAA publishes the last 30 days; Hearsay keeps what it has seen since, so older experiments may have none." });
    const line = (name, s) => name + ": " + (s.n ? "solar flux " + (s.sfi == null ? "\u2013" : fmt(s.sfi)) + ", A index " + (s.a == null ? "\u2013" : fmt(s.a, 1)) + (s.amax != null && s.amax >= 20 ? " (up to " + s.amax + ", disturbed)" : "") + " over " + s.n + (s.n === 1 ? " day" : " days") : "no solar data");
    const out = [h("p", { cls: "wd-lead", text: x.design === "pair" ? line("Both, at the same time", A) : line(nm.A, A) + ". " + line(nm.B, B) + "." })];
    if (x.design !== "pair" && A.sfi != null && B.sfi != null && (Math.abs(A.sfi - B.sfi) > 15 || Math.abs((A.a || 0) - (B.a || 0)) > 6))
      out.push(h("p", { cls: "wd-fine", text: "Conditions differed noticeably between the two. The reference-beacon figure allows for that; the matched-receiver figure doesn't." }));
    return h("div", null, out);
  }

  return { el: root, show: (r, a) => go(r || "list", a), redraw: draw, route: () => route };
}
