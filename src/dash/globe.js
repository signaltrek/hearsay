// Canvas globe for the WSPR dashboard: drag to spin, pinch / ctrl-scroll / buttons to zoom,
// slow auto-rotation when idle, great-circle paths, and day/night (greyline) shading.
import { geoOrthographic, geoPath, geoGraticule, geoCircle, geoDistance } from "d3-geo";
import { scaleSqrt } from "d3-scale";

const D2R = Math.PI / 180;

function subsolar(date) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const doy = (date.getTime() - start) / 86400000;
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (doy + 10));
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60;
  let lon = -15 * (hours - 12);
  lon = ((lon + 540) % 360) - 180;
  return [lon, decl];
}

export function globePanel(opts) {
  const { home, points, bandColor, tipHost, zs, showTip, hideTip, landGeo, bordersGeo, callLabel } = opts;
  const canvas = document.createElement("canvas");
  canvas.className = "wd-globe";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Spinning globe of stations that heard " + callLabel);
  const ctx = canvas.getContext("2d");
  const proj = geoOrthographic().clipAngle(90).precision(0.9);
  const path = geoPath(proj, ctx);
  const projFast = geoOrthographic().clipAngle(90).precision(2.5);
  const pathFast = geoPath(projFast, ctx);
  let night = null, nightAt = 0;
  const grat = geoGraticule().step([20, 20]).precision(4)();
  const maxN = Math.max(1, ...points.map((d) => d.n));
  const op = scaleSqrt().domain([1, maxN]).range([0.10, 0.6]);
  const rad = scaleSqrt().domain([1, maxN]).range([1.6, 6.5]);
  const sorted = points.slice().sort((a, b) => a.n - b.n);
  // group the paths by band and opacity so each frame needs only a few dozen strokes
  const groups = new Map();
  for (const d of sorted) {
    const a = Math.round(op(d.n) * 10) / 10;
    const key = d.band + "|" + a;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { color: bandColor(d.band), alpha: a, lines: [] }));
    g.lines.push({ type: "LineString", coordinates: [[home.lon, home.lat], [d.lon, d.lat]] });
  }
  const arcGroups = [...groups.values()].sort((a, b) => a.alpha - b.alpha);
  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (!zs.rot) zs.rot = [-home.lon, -home.lat * 0.6];
  if (!zs.gk) zs.gk = 1;
  let size = 0, dpr = 1, dirty = true, lastT = 0, idleSince = performance.now() - 2500, hover = null;
  let visible = true, inside = false, screen = [], pinned = false;
  let drag = null, moved = false, tg = null, lastTap = null, lastTouch = 0;

  const io = "IntersectionObserver" in window ? new IntersectionObserver((e) => { visible = e[0].isIntersecting; }, { threshold: 0.05 }) : null;
  if (io) io.observe(canvas);

  let zoomK = 1, zoomAt = -1e9;
  function resize() {
    const w = canvas.clientWidth || 600;
    // Draw at the size the globe really takes on screen. On a wall display the panel is zoomed up,
    // and a canvas drawn at its small layout size would look soft.
    // (Read from the zoom settings themselves: Safari's getBoundingClientRect ignores zoom.)
    const t = performance.now();
    if (t - zoomAt > 1000) { zoomAt = t; zoomK = 1; for (let e = canvas; e; e = e.parentElement) zoomK *= parseFloat(getComputedStyle(e).zoom) || 1; }
    const r = Math.round(Math.min(Math.min(2, window.devicePixelRatio || 1) * Math.max(1, zoomK), 2600 / w) * 100) / 100;
    if (w !== size || r !== dpr) {
      size = w; dpr = r;
      canvas.width = Math.round(w * r); canvas.height = Math.round(w * r);
      dirty = true;
    }
  }

  function render() {
    resize();
    const S = size, R = S * 0.45 * zs.gk;
    proj.translate([S / 2, S / 2]).scale(R).rotate([zs.rot[0], zs.rot[1], 0]);
    projFast.translate([S / 2, S / 2]).scale(R).rotate([zs.rot[0], zs.rot[1], 0]);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, S, S);
    const cx = S / 2, cy = S / 2;
    // atmosphere glow
    const glow = ctx.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.12);
    glow.addColorStop(0, "rgba(90,130,255,0.35)"); glow.addColorStop(1, "rgba(90,130,255,0)");
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, R * 1.12, 0, 2 * Math.PI); ctx.fill();
    // ocean
    const sea = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.1, cx, cy, R);
    sea.addColorStop(0, "#17245a"); sea.addColorStop(1, "#060a1c");
    ctx.save();
    ctx.beginPath(); path({ type: "Sphere" }); ctx.fillStyle = sea; ctx.fill(); ctx.clip();
    ctx.beginPath(); pathFast(grat); ctx.strokeStyle = "rgba(140,170,255,.08)"; ctx.lineWidth = 0.6; ctx.stroke();
    ctx.beginPath(); pathFast(landGeo); ctx.fillStyle = "#2e4290"; ctx.fill();
    ctx.beginPath(); pathFast(bordersGeo); ctx.strokeStyle = "rgba(180,200,255,.3)"; ctx.lineWidth = 0.5; ctx.stroke();
    // night side and greyline
    if (!night || Date.now() - nightAt > 60000) {
      const [sl, sd] = subsolar(new Date()), anti = [sl + 180, -sd];
      night = [geoCircle().center(anti).radius(90).precision(3)(), geoCircle().center(anti).radius(84).precision(3)()]; nightAt = Date.now();
    }
    ctx.beginPath(); pathFast(night[0]); ctx.fillStyle = "rgba(2,4,14,.34)"; ctx.fill();
    ctx.beginPath(); pathFast(night[1]); ctx.fillStyle = "rgba(2,4,14,.22)"; ctx.fill();
    // paths
    ctx.lineWidth = 0.8;
    for (const g of arcGroups) {
      ctx.beginPath(); for (const l of g.lines) pathFast(l);
      ctx.globalAlpha = g.alpha; ctx.strokeStyle = g.color; ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // dots
    const center = [-zs.rot[0], -zs.rot[1]];
    const f = Math.pow(zs.gk, 0.2) * Math.max(0.5, S / 760);
    screen = [];
    for (const d of sorted) {
      if (geoDistance([d.lon, d.lat], center) > Math.PI / 2 - 0.01) continue;
      const xy = proj([d.lon, d.lat]); if (!xy) continue;
      const r = rad(d.n) * f;
      const col = bandColor(d.band);
      ctx.globalAlpha = 0.2; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(xy[0], xy[1], r * 1.7, 0, 2 * Math.PI); ctx.fill();
      ctx.globalAlpha = 0.95; ctx.beginPath(); ctx.arc(xy[0], xy[1], r, 0, 2 * Math.PI); ctx.fill();
      screen.push([xy[0], xy[1], r, d]);
    }
    ctx.globalAlpha = 1;
    if (hover) {
      const xy = proj([hover.lon, hover.lat]);
      if (xy && geoDistance([hover.lon, hover.lat], center) < Math.PI / 2) {
        ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(xy[0], xy[1], rad(hover.n) * f + 3, 0, 2 * Math.PI); ctx.stroke();
      }
    }
    // home
    if (geoDistance([home.lon, home.lat], center) < Math.PI / 2) {
      const h = proj([home.lon, home.lat]);
      const t = (performance.now() % 2600) / 2600;
      ctx.strokeStyle = `rgba(255,255,255,${(0.9 * (1 - t)).toFixed(3)})`; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(h[0], h[1], 4 + 22 * t, 0, 2 * Math.PI); ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(h[0], h[1], 4.5, 0, 2 * Math.PI); ctx.fill();
      ctx.font = "700 12.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
      ctx.lineWidth = 4; ctx.strokeStyle = "rgba(8,12,30,.9)"; ctx.strokeText(callLabel, h[0] + 9, h[1] + 17);
      ctx.fillStyle = "#fff"; ctx.fillText(callLabel, h[0] + 9, h[1] + 17);
    }
    ctx.restore();
    // rim
    ctx.beginPath(); path({ type: "Sphere" }); ctx.strokeStyle = "rgba(150,180,255,.35)"; ctx.lineWidth = 1; ctx.stroke();
    dirty = false;
  }

  function frame(t) {
    if (!canvas.isConnected) { if (io) io.disconnect(); return; }
    requestAnimationFrame(frame);
    const dt = lastT ? Math.min(100, t - lastT) : 16; lastT = t;
    const spinning = !reduced && visible && !document.hidden && !drag && !tg && !inside && !pinned && t - idleSince > 4000;
    if (spinning) { zs.rot[0] += dt * 0.004; dirty = true; }
    if (visible && !document.hidden && (dirty || spinning)) render();
  }

  // k undoes any CSS zoom on a parent (Hearsay's text size setting)
  const local = (ev) => { const b = canvas.getBoundingClientRect(), k = b.width ? (canvas.clientWidth || b.width) / b.width : 1; return [(ev.clientX - b.left) * k, (ev.clientY - b.top) * k]; };
  const touch = () => { idleSince = performance.now(); dirty = true; };
  const setK = (k) => { if (hover) select(null); zs.gk = Math.max(1, Math.min(8, k)); canvas.style.touchAction = zs.gk > 1.01 ? "none" : "pan-y"; touch(); };
  zs.zoomBy = (f) => setK(zs.gk * f);
  zs.reset = () => { zs.rot = [-home.lon, -home.lat * 0.6]; setK(1); };

  // nearest visible dot within lim px (dots are small, so be generous)
  function pick(x, y, lim) {
    let best = null, bd = 1e9;
    for (const [sx, sy, r, d] of screen) {
      const dd = Math.hypot(sx - x, sy - y);
      if (dd <= Math.max(lim, r + 4) && dd - r < bd) { bd = dd - r; best = d; }
    }
    return best;
  }
  function select(d, ev, pin) {
    hover = d || null; pinned = !!(d && pin); dirty = true;
    if (d) showTip(tipHost, ev, d); else hideTip(tipHost);
  }
  zs.unselect = () => select(null);

  // ---- mouse / pen ----
  canvas.addEventListener("pointerenter", (ev) => { if (ev.pointerType !== "touch") inside = true; });
  canvas.addEventListener("pointerleave", (ev) => {
    if (ev.pointerType === "touch") return;
    inside = false; if (!drag) select(null); idleSince = performance.now() - 2000;
  });
  canvas.addEventListener("pointerdown", (ev) => {
    if (ev.pointerType === "touch") return;
    touch(); drag = { start: local(ev), rot: zs.rot.slice() }; moved = false;
  });
  canvas.addEventListener("pointermove", (ev) => {
    if (ev.pointerType === "touch") return;
    const pt = local(ev);
    if (!drag) {
      const d = pick(pt[0], pt[1], 10);
      if (d !== hover) select(d, ev); else if (d) showTip(tipHost, ev, d);
      return;
    }
    touch();
    const dx = pt[0] - drag.start[0], dy = pt[1] - drag.start[1];
    if (!moved && Math.hypot(dx, dy) < 4) return;
    if (!moved) { moved = true; try { canvas.setPointerCapture(ev.pointerId); } catch (e) {} select(null); canvas.classList.add("wd-dragging"); }
    const s = 180 / (size * zs.gk * 0.9);
    zs.rot = [drag.rot[0] + dx * s, Math.max(-85, Math.min(85, drag.rot[1] - dy * s))];
  });
  const end = (ev) => {
    if (ev.pointerType === "touch") return;
    if (drag && !moved && ev.type === "pointerup") { const pt = local(ev); select(pick(pt[0], pt[1], 12), ev); }
    drag = null; canvas.classList.remove("wd-dragging"); touch();
  };
  canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end);

  // ---- touch: tap a dot, double-tap to zoom, pinch to zoom, swipe sideways to spin ----
  canvas.addEventListener("touchstart", (ev) => {
    lastTouch = Date.now(); touch();
    if (ev.touches.length >= 2) {
      const a = local(ev.touches[0]), b = local(ev.touches[1]);
      select(null);
      tg = { pinch: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, k: zs.gk };
      if (ev.cancelable) ev.preventDefault();
    } else if (ev.touches.length === 1) {
      const t = ev.touches[0];
      tg = { start: local(t), rot: zs.rot.slice(), mode: null, cx: t.clientX, cy: t.clientY };
    }
  }, { passive: false });
  canvas.addEventListener("touchmove", (ev) => {
    lastTouch = Date.now();
    if (!tg) return;
    if (tg.pinch && ev.touches.length >= 2) {
      if (ev.cancelable) ev.preventDefault();
      const a = local(ev.touches[0]), b = local(ev.touches[1]);
      setK(tg.k * Math.hypot(a[0] - b[0], a[1] - b[1]) / tg.pinch);
      return;
    }
    if (!tg.start || ev.touches.length !== 1) return;
    const pt = local(ev.touches[0]), dx = pt[0] - tg.start[0], dy = pt[1] - tg.start[1];
    if (!tg.mode) {
      if (Math.hypot(dx, dy) < 8) return;
      tg.mode = zs.gk > 1.01 || Math.abs(dx) > Math.abs(dy) ? "spin" : "page";
      if (tg.mode === "spin") select(null);
    }
    if (tg.mode !== "spin") return;
    if (ev.cancelable) ev.preventDefault();
    touch();
    const s = 180 / (size * zs.gk * 0.9);
    zs.rot = [tg.rot[0] + dx * s, Math.max(-85, Math.min(85, tg.rot[1] - dy * s))];
  }, { passive: false });
  canvas.addEventListener("touchend", (ev) => {
    lastTouch = Date.now(); touch();
    if (!tg) return;
    if (ev.touches.length === 1 && tg.pinch) { const t = ev.touches[0]; tg = { start: local(t), rot: zs.rot.slice(), mode: "spin" }; return; }
    if (ev.touches.length > 0) return;
    if (tg.start && !tg.mode) {
      if (ev.cancelable) ev.preventDefault();
      const now = Date.now(), at = { clientX: tg.cx, clientY: tg.cy };
      if (lastTap && now - lastTap.t < 320 && Math.hypot(tg.cx - lastTap.x, tg.cy - lastTap.y) < 30) {
        lastTap = null; setK(zs.gk * 2);
      } else {
        lastTap = { t: now, x: tg.cx, y: tg.cy };
        select(pick(tg.start[0], tg.start[1], 22), at, true);
      }
    }
    tg = null;
  }, { passive: false });
  canvas.addEventListener("touchcancel", () => { tg = null; });
  canvas.addEventListener("wheel", (ev) => {
    if (!(ev.ctrlKey || ev.metaKey)) { if (tipHost.hint) tipHost.hint(); return; }
    ev.preventDefault();
    setK(zs.gk * Math.exp(-ev.deltaY * (ev.deltaMode ? 0.05 : 0.0022)));
  }, { passive: false });
  canvas.addEventListener("dblclick", (ev) => { if (Date.now() - lastTouch < 800) return; ev.preventDefault(); setK(zs.gk * (ev.shiftKey ? 0.5 : 2)); });
  window.addEventListener("resize", () => { dirty = true; });

  canvas.style.touchAction = zs.gk > 1.01 ? "none" : "pan-y";
  requestAnimationFrame(frame);
  return canvas;
}
