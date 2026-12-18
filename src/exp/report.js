// Shareable reports: drawn on a canvas in a light, printer-friendly style, saved as PNG or as a PDF
// (the same pages as JPEG images in a small PDF written here, so there's no library to load), plus CSV.
import { geoAzimuthalEquidistant, geoPath, geoGraticule10 } from "d3-geo";
import { bandLabel, bandColor, countries, fmt, regionName, regionOf, REGIONS, tzOpt, PREF, RANGE } from "../dash/util.js";
import { verdict, contrasts, propNote, fmtDb, fmtR } from "./analyze.js";

const W = 1200, M = 56, GUT = 28; // page width, margin, gutter (CSS px; drawn at 2x)
const PAGE_H = Math.round(W * 11 / 8.5);
const INK = "#16192b", MUTE = "#5b6280", LINE = "#dfe3ee", SOFT = "#f4f6fb";
const PC = { A: "#1c7ed6", B: "#0ca678" };
const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";
const MONO = "ui-monospace,'SF Mono',Menlo,Consolas,monospace";
const LOGO = "M12 5h24a9 9 0 0 1 9 9v12a9 9 0 0 1-9 9H19l-8.5 8v-8.6A9 9 0 0 1 3 26V14a9 9 0 0 1 9-9Z";

const miles = () => PREF.miles;
const km = (v) => (miles() ? fmt(v * 0.621371) + " mi" : fmt(v) + " km");
const kmTxt = (s) => (miles() ? String(s).replace(/(\d[\d,.]*)(\s?)(k?)\s?km/g, (m, n, sp, k) => fmt(+n.replace(/,/g, "") * (k ? 1000 : 1) * 0.621371 / (k ? 1000 : 1), k ? 1 : 0) + sp + k + " mi") : s);

/* ---------------- a tiny block layout ---------------- */
function measureCtx() { const c = document.createElement("canvas").getContext("2d"); return c; }
function wrap(ctx, text, width, font) {
  ctx.font = font;
  const out = [];
  for (const para of String(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const t = line ? line + " " + word : word;
      if (ctx.measureText(t).width > width && line) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}
class Doc {
  constructor() { this.blocks = []; this.m = measureCtx(); }
  add(h, draw, keep) { this.blocks.push({ h, draw, keep }); }
  gap(h) { this.add(h, () => {}); }
  text(t, { size = 15, weight = 400, color = INK, font = FONT, width = W - 2 * M, x = M, lh = 1.4 } = {}) {
    const f = weight + " " + size + "px " + font, lines = wrap(this.m, t, width, f), H = Math.ceil(lines.length * size * lh);
    this.add(H, (c, y) => { c.font = f; c.fillStyle = color; c.textBaseline = "top"; lines.forEach((l, i) => c.fillText(l, x, y + i * size * lh)); });
  }
  // columns: [{ w (fraction), h, draw(c, x, y, width) }]
  row(cols, gap = GUT) {
    const total = W - 2 * M - gap * (cols.length - 1);
    const H = Math.max(...cols.map((c) => c.h(total * c.w)));
    this.add(H, (c, y) => { let x = M; for (const col of cols) { const w = total * col.w; col.draw(c, x, y, w, H); x += w + gap; } });
  }
  // place blocks; paginate leaves no block across a page edge
  render(paginate) {
    let y = M; const placed = [];
    for (const b of this.blocks) {
      if (paginate && b.h < PAGE_H - 2 * M) {
        const pageEnd = (Math.floor(y / PAGE_H) + 1) * PAGE_H - M;
        if (y + b.h > pageEnd) y = Math.ceil(y / PAGE_H) * PAGE_H + M;
      }
      placed.push([b, y]); y += b.h;
    }
    const H = paginate ? Math.ceil((y + M) / PAGE_H) * PAGE_H : y + M;
    const cv = document.createElement("canvas"), S = 2;
    cv.width = W * S; cv.height = Math.ceil(H * S);
    const c = cv.getContext("2d");
    c.scale(S, S);
    c.fillStyle = "#fff"; c.fillRect(0, 0, W, H);
    for (const [b, yy] of placed) { c.save(); b.draw(c, yy); c.restore(); }
    if (paginate) {
      const pages = Math.round(H / PAGE_H);
      c.font = "400 11px " + FONT; c.fillStyle = MUTE; c.textBaseline = "alphabetic";
      for (let i = 0; i < pages; i++) { const t = "Page " + (i + 1) + " of " + pages; c.fillText(t, W - M - c.measureText(t).width, (i + 1) * PAGE_H - 24); }
    }
    return { canvas: cv, H, pages: paginate ? Math.round(H / PAGE_H) : 1 };
  }
}

/* ---------------- pieces ---------------- */
function header(d, kicker, title, sub) {
  d.add(96, (c, y) => {
    c.save(); c.translate(M, y + 4); c.scale(0.95, 0.95);
    const g = c.createLinearGradient(0, 0, 48, 48); g.addColorStop(0, "#4c6ef5"); g.addColorStop(1, "#0ca678");
    c.strokeStyle = g; c.lineWidth = 3.4; c.lineJoin = "round"; c.stroke(new Path2D(LOGO));
    c.fillStyle = g; c.beginPath(); c.arc(17, 20, 3.4, 0, 7); c.fill();
    c.lineCap = "round"; c.beginPath(); c.arc(17, 20, 8, -0.87, 0.87); c.stroke(); c.globalAlpha = 0.6; c.beginPath(); c.arc(17, 20, 14.5, -0.92, 0.92); c.stroke();
    c.restore();
    c.textBaseline = "top"; c.fillStyle = MUTE; c.font = "700 13px " + FONT; c.fillText(kicker.toUpperCase(), M + 62, y + 2);
    c.fillStyle = INK; c.font = "750 30px " + FONT; c.fillText(title, M + 62, y + 20);
    c.fillStyle = MUTE; c.font = "400 15px " + FONT; c.fillText(sub, M + 62, y + 60);
  });
  d.add(18, (c, y) => { c.fillStyle = LINE; c.fillRect(M, y + 4, W - 2 * M, 1.5); });
}
function sectionTitle(d, t, note) {
  d.gap(10);
  d.text(t, { size: 19, weight: 700 });
  if (note) { d.gap(2); d.text(note, { size: 13.5, color: MUTE }); }
  d.gap(8);
}
function tilesRow(d, tiles) {
  d.row(tiles.map((t) => ({ w: 1 / tiles.length, h: () => 92, draw: (c, x, y, w, H) => {
    c.fillStyle = SOFT; roundRect(c, x, y, w, H, 10); c.fill();
    c.textBaseline = "top"; c.fillStyle = MUTE; c.font = "700 11.5px " + FONT; c.fillText(t[0].toUpperCase(), x + 14, y + 12);
    c.fillStyle = t[3] || INK; c.font = "700 24px " + MONO; c.fillText(t[1], x + 14, y + 32);
    if (t[2]) { c.fillStyle = MUTE; c.font = "400 12.5px " + FONT; c.fillText(fitText(c, t[2], w - 28), x + 14, y + 66); }
  } })), 14);
}
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
function fitText(c, t, w) { if (c.measureText(t).width <= w) return t; while (t.length > 3 && c.measureText(t + "\u2026").width > w) t = t.slice(0, -1); return t + "\u2026"; }
function table(d, head, rows, widths, opts = {}) {
  const rh = 28;
  d.add(rh * (rows.length + 1) + 6, (c, y) => {
    const tw = W - 2 * M, xs = []; let acc = M; widths.forEach((w) => { xs.push(acc); acc += w * tw; });
    c.textBaseline = "middle";
    c.font = "700 11.5px " + FONT; c.fillStyle = MUTE;
    head.forEach((t, i) => { const right = i && opts.num !== false; c.textAlign = right ? "right" : "left"; c.fillText(t.toUpperCase(), right ? xs[i] + widths[i] * tw - 8 : xs[i], y + rh / 2); });
    c.fillStyle = LINE; c.fillRect(M, y + rh - 1, tw, 1);
    rows.forEach((r, j) => {
      const yy = y + rh * (j + 1);
      if (j % 2) { c.fillStyle = SOFT; c.fillRect(M, yy, tw, rh); }
      r.forEach((t, i) => {
        const right = i && opts.num !== false;
        c.textAlign = right ? "right" : "left";
        c.font = (i ? "400 13.5px " : "600 13.5px ") + (i && opts.mono ? MONO : i === 0 && opts.monoFirst ? MONO : FONT);
        c.fillStyle = typeof t === "object" && t ? t.c : INK;
        c.fillText(fitText(c, String(typeof t === "object" && t ? t.t : t), widths[i] * tw - 12), right ? xs[i] + widths[i] * tw - 8 : xs[i], yy + rh / 2);
      });
    });
    c.textAlign = "left";
  });
}
// diverging bars for a breakdown
function divChart(rows, S, nm) {
  const rowH = 24, Hh = rows.length ? rows.length * rowH + 30 : 30;
  return { h: () => Hh, draw: (c, x, y, w) => {
    if (!rows.length) { c.font = "400 13px " + FONT; c.fillStyle = MUTE; c.textBaseline = "top"; c.fillText("No matched receivers here yet.", x, y); return; }
    const L = Math.min(170, w * 0.38), R = 64, lim = Math.max(3, Math.ceil(Math.max(...rows.map((r) => Math.max(Math.abs(r.est), r.ci ? Math.max(Math.abs(r.ci[0]), Math.abs(r.ci[1])) : 0))) + 0.5));
    const sx = (v) => x + L + ((Math.max(-lim, Math.min(lim, v)) + lim) / (2 * lim)) * (w - L - R);
    c.textBaseline = "middle"; c.font = "400 11px " + FONT;
    for (let v = -lim; v <= lim; v += lim > 6 ? 2 : 1) {
      c.fillStyle = v === 0 ? "#9aa1bb" : LINE; c.fillRect(sx(v) - 0.5, y, v === 0 ? 1.2 : 1, rows.length * rowH);
      if (v % (lim > 6 ? 4 : 2) === 0) { c.fillStyle = MUTE; c.textAlign = "center"; c.fillText((v > 0 ? "+" : "") + v, sx(v), y + rows.length * rowH + 12); }
    }
    rows.forEach((r, i) => {
      const yy = y + i * rowH + rowH / 2, v = r.est * S, slot = v >= 0 ? (S > 0 ? "B" : "A") : (S > 0 ? "A" : "B");
      c.textAlign = "right"; c.fillStyle = INK; c.font = "400 12.5px " + FONT; c.fillText(fitText(c, kmTxt(r.label), L - 10), x + L - 8, yy);
      c.globalAlpha = r.ci ? 0.9 : 0.4; c.fillStyle = PC[slot];
      roundRect(c, Math.min(sx(0), sx(v)), yy - 7, Math.max(1.5, Math.abs(sx(v) - sx(0))), 14, 3); c.fill(); c.globalAlpha = 1;
      if (r.ci) { const a = sx(r.ci[0] * S), b = sx(r.ci[1] * S); c.strokeStyle = INK; c.lineWidth = 1.2; c.beginPath(); c.moveTo(a, yy); c.lineTo(b, yy); c.moveTo(a, yy - 4); c.lineTo(a, yy + 4); c.moveTo(b, yy - 4); c.lineTo(b, yy + 4); c.stroke(); }
      c.textAlign = "left"; c.font = "700 12.5px " + MONO; c.fillStyle = INK; c.fillText(fmtDb(v), x + w - R + 8, yy);
    });
    c.textAlign = "left";
  } };
}
function boxTitle(t, note) {
  return { h: (w) => 26 + (note ? wrap(measureCtx(), note, w, "400 12.5px " + FONT).length * 17 + 4 : 0), draw: (c, x, y, w) => {
    c.textBaseline = "top"; c.fillStyle = INK; c.font = "700 15px " + FONT; c.fillText(t, x, y);
    if (note) { c.fillStyle = MUTE; wrap(c, note, w, "400 12.5px " + FONT).forEach((l, i) => c.fillText(l, x, y + 24 + i * 17)); }
  } };
}
function stack(...parts) {
  return { h: (w) => parts.reduce((s, p) => s + p.h(w) + 6, 0), draw: (c, x, y, w) => { let yy = y; for (const p of parts) { p.draw(c, x, yy, w); yy += p.h(w) + 6; } } };
}
function mapBox(home, dots, size) {
  return { h: () => size, draw: (c, x, y, w) => {
    const s = Math.min(size, w), cx = x + s / 2, cy = y + s / 2;
    const proj = geoAzimuthalEquidistant().rotate([-home.lon, -home.lat]).clipAngle(179.9).translate([cx, cy]).scale((s / 2 - 4) / Math.PI);
    const p = geoPath(proj, c);
    c.beginPath(); p({ type: "Sphere" }); c.fillStyle = "#eef2fb"; c.fill(); c.strokeStyle = "#c5cde3"; c.lineWidth = 1; c.stroke();
    c.beginPath(); p(geoGraticule10()); c.strokeStyle = "rgba(90,110,170,.12)"; c.lineWidth = 0.6; c.stroke();
    c.beginPath(); p(countries().land); c.fillStyle = "#cfd7ea"; c.fill();
    for (const d of dots) { const xy = proj([d.lon, d.lat]); if (!xy) continue; c.globalAlpha = d.a == null ? 0.85 : d.a; c.fillStyle = d.c; c.beginPath(); c.arc(xy[0], xy[1], d.r, 0, 7); c.fill(); }
    c.globalAlpha = 1; c.fillStyle = INK; c.beginPath(); c.arc(cx, cy, 4, 0, 7); c.fill();
  } };
}
function swatches(items) {
  return { h: () => 20, draw: (c, x, y) => {
    c.font = "400 12px " + FONT; c.textBaseline = "middle"; let xx = x;
    for (const [col, t] of items) { c.fillStyle = col; roundRect(c, xx, y + 4, 11, 11, 2); c.fill(); c.fillStyle = MUTE; c.fillText(t, xx + 16, y + 10); xx += 26 + c.measureText(t).width; }
  } };
}
function footer(d, extra) {
  d.gap(18);
  d.add(1, (c, y) => { c.fillStyle = LINE; c.fillRect(M, y, W - 2 * M, 1); });
  d.gap(10);
  d.text("Made with Hearsay (w5kv.com/hearsay). Spots from wsprnet.org via wspr.live" + (extra || "") + ". Generated " + new Date().toLocaleString(undefined, tzOpt({ dateStyle: "medium", timeStyle: "short" })) + (PREF.utc ? " UTC" : "") + ".", { size: 12, color: MUTE });
}

/* ---------------- saving ---------------- */
function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const safeName = (s) => String(s).replace(/[^A-Za-z0-9 _.-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "hearsay";
function savePng(d, name) {
  const { canvas } = d.render(false);
  canvas.toBlob((b) => download(b, name + ".png"), "image/png");
}
function savePdf(d, name, title) {
  const { canvas, pages } = d.render(true);
  const pw = canvas.width, ph = Math.round(canvas.height / pages);
  const imgs = [];
  for (let i = 0; i < pages; i++) {
    const pc = document.createElement("canvas"); pc.width = pw; pc.height = ph;
    pc.getContext("2d").drawImage(canvas, 0, i * ph, pw, ph, 0, 0, pw, ph);
    const b64 = pc.toDataURL("image/jpeg", 0.9).split(",")[1], bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) u8[j] = bin.charCodeAt(j);
    imgs.push(u8);
  }
  download(pdfFromJpegs(imgs, pw, ph, title), name + ".pdf");
}
// A minimal PDF: one Letter-width page per JPEG.
export function pdfFromJpegs(imgs, iw, ih, title) {
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0;
  const push = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; push(n + " 0 obj\n"); [].concat(body).forEach(push); push("\nendobj\n"); };
  const pW = 612, pH = Math.round(612 * ih / iw * 100) / 100, n = imgs.length;
  const esc = (s) => String(s).replace(/[^\x20-\x7e]/g, "").replace(/([()\\])/g, "\\$1");
  push("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Count " + n + " /Kids [" + imgs.map((_, i) => (4 + i * 3) + " 0 R").join(" ") + "] >>");
  obj(3, "<< /Title (" + esc(title) + ") /Producer (Hearsay) /CreationDate (D:" + new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14) + "Z) >>");
  imgs.forEach((img, i) => {
    const p = 4 + i * 3, im = p + 1, ct = p + 2, content = "q " + pW + " 0 0 " + pH + " 0 0 cm /Im0 Do Q";
    obj(p, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + pW + " " + pH + "] /Resources << /XObject << /Im0 " + im + " 0 R >> >> /Contents " + ct + " 0 R >>");
    obj(im, ["<< /Type /XObject /Subtype /Image /Width " + iw + " /Height " + ih + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + img.length + " >>\nstream\n", img, "\nendstream"]);
    obj(ct, "<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream");
  });
  const total = 4 + n * 3, xref = len;
  push("xref\n0 " + total + "\n0000000000 65535 f \n");
  for (let i = 1; i < total; i++) push(String(offs[i]).padStart(10, "0") + " 00000 n \n");
  push("trailer\n<< /Size " + total + " /Root 1 0 R /Info 3 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
  return new Blob(parts, { type: "application/pdf" });
}
function csv(rows) {
  const q = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
  return new Blob(["\ufeff" + rows.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
}

/* ---------------- experiment report ---------------- */
const dbm = (w) => (w > 0 ? 10 * Math.log10(w * 1000) : null);
function cfgLines(c) {
  return [["Antenna", c.antenna], ["Height", c.height], ["Feedline", c.feedline], ["Feedline length", c.feedLen],
    ["Power", c.power ? (c.power >= 1 ? fmt(c.power, 1) + " W" : fmt(c.power * 1000) + " mW") + " (" + fmt(dbm(c.power), 1) + " dBm)" : "as reported in the WSPR message"], ["Equipment", c.rig]].filter((r) => r[1]);
}
const when = (t) => new Date(t * 1000).toLocaleString(undefined, tzOpt({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));

export function experimentDoc(x, res, nm, cA, cB, S, solar, home) {
  const d = new Doc();
  const segs = (x.segments || []).slice().sort((a, b) => a.start - b.start);
  const t0 = segs.length ? segs[0].start : 0, t1 = segs.length ? Math.min(Date.now() / 1000, segs[segs.length - 1].end || Date.now() / 1000) : 0;
  header(d, "Hearsay antenna and station experiment", x.name, (x.design === "pair" ? x.call + " (A) and " + x.callB + " (B), side by side" : x.call + ", before and after, " + segs.length + " periods") + " · " + when(t0) + " to " + when(t1) + (PREF.utc ? " UTC" : ""));
  // configurations
  const cfgCol = (slot, c, abs) => ({ w: 0.5, h: (w) => 112 + cfgLines(c).reduce((s, [, v]) => s + wrap(measureCtx(), v, w - 150, "400 13px " + FONT).length * 18, 0), draw: (cx, x0, y, w, H) => {
    cx.fillStyle = SOFT; roundRect(cx, x0, y, w, H, 12); cx.fill();
    cx.fillStyle = PC[slot]; roundRect(cx, x0, y, 6, H, 3); cx.fill();
    cx.textBaseline = "top"; cx.fillStyle = PC[slot]; cx.font = "700 12px " + FONT; cx.fillText("CONFIGURATION " + slot, x0 + 22, y + 14);
    cx.fillStyle = INK; cx.font = "700 20px " + FONT; cx.fillText(fitText(cx, c.name, w - 180), x0 + 22, y + 32);
    cx.textAlign = "right"; cx.font = "700 26px " + MONO; cx.fillStyle = PC[slot]; cx.fillText(abs == null ? "\u2013" : fmtDb(abs).replace("+", ""), x0 + w - 18, y + 14);
    cx.font = "400 11px " + FONT; cx.fillStyle = MUTE; cx.fillText("median SNR at 1 W", x0 + w - 18, y + 46); cx.textAlign = "left";
    let yy = y + 70;
    for (const [k, v] of cfgLines(c)) {
      cx.font = "600 12.5px " + FONT; cx.fillStyle = MUTE; cx.fillText(k, x0 + 22, yy);
      const ls = wrap(cx, v, w - 150, "400 13px " + FONT); cx.fillStyle = INK; ls.forEach((l, i) => cx.fillText(l, x0 + 140, yy + i * 18)); yy += ls.length * 18;
    }
    const secs = segs.filter((g) => x.design === "pair" || g.cfg === slot).reduce((s, g) => s + Math.max(0, Math.min(Date.now() / 1000, g.end || Date.now() / 1000) - g.start), 0);
    cx.font = "400 12.5px " + FONT; cx.fillStyle = MUTE; cx.fillText((x.design === "pair" ? (slot === "A" ? x.call : x.callB) + " · " : "") + fmt(secs / 3600) + " hours on the air", x0 + 22, yy + 8);
  } });
  d.row([cfgCol("A", cA, res.absA), cfgCol("B", cB, res.absB)]);
  d.gap(18);
  // verdict
  const v = verdict(res, nm, S), ct = contrasts(res, nm, S), pn = propNote(res, nm);
  const vText = [v.text, ct, pn].filter(Boolean);
  const vLines = vText.map((t, i) => wrap(measureCtx(), t, W - 2 * M - 48, (i ? "400 14px " : "700 17px ") + FONT));
  const vH = 26 + vLines.reduce((s, l, i) => s + l.length * (i ? 20 : 24) + 6, 0);
  d.add(vH, (c, y) => {
    const col = v.level === "clear" ? PC[(res.head.est * S >= 0) === (S > 0) ? "B" : "A"] : v.level === "same" ? "#868e96" : v.level === "lean" ? "#f08c00" : "#adb5bd";
    c.fillStyle = "#f8f9fd"; roundRect(c, M, y, W - 2 * M, vH, 12); c.fill();
    c.fillStyle = col; roundRect(c, M, y, 6, vH, 3); c.fill();
    let yy = y + 14; c.textBaseline = "top";
    vLines.forEach((ls, i) => { c.font = (i ? "400 14px " : "700 17px ") + FONT; c.fillStyle = i ? "#343a52" : INK; ls.forEach((l) => { c.fillText(l, M + 26, yy); yy += i ? 20 : 24; }); yy += 6; });
  });
  d.gap(16);
  const hd = res.head, est = hd.est == null ? null : hd.est * S, ci = hd.ci ? hd.ci.map((q) => q * S).sort((a, b) => a - b) : null;
  tilesRow(d, [
    ["Difference, " + (S > 0 ? "B vs A" : "A vs B"), fmtDb(est), ci ? "90% range " + fmtR(ci) : "range needs more receivers", est == null ? INK : PC[(est >= 0) === (S > 0) ? "B" : "A"]],
    ["Based on", { same: "same cycle", ref: "references", matched: "matched rx" }[hd.kind], hd.kind === "ref" ? "checked against nearby beacons" : hd.kind === "same" ? "same receiver and cycle" : "receiver, band and hour"],
    ["Matched receivers", fmt(res.matched.rx), fmt(res.matched.n) + " receiver-band-hour matches"],
    ["Matched only", fmtDb(res.matched.est == null ? null : res.matched.est * S), "before allowing for the bands"],
  ]);
  d.gap(10);
  sectionTitle(d, "Where the difference shows", "Bars to the right favor " + (S > 0 ? nm.B : nm.A) + ", to the left " + (S > 0 ? nm.A : nm.B) + ". Whiskers are 90% ranges; faint bars have too few receivers for one.");
  d.row([{ w: 0.5, h: (w) => stack(boxTitle("By distance"), divChart(res.byDist, S, nm)).h(w), draw: (c, x0, y, w) => stack(boxTitle("By distance"), divChart(res.byDist, S, nm)).draw(c, x0, y, w) },
    { w: 0.5, h: (w) => stack(boxTitle("By band"), divChart(res.byBand, S, nm)).h(w), draw: (c, x0, y, w) => stack(boxTitle("By band"), divChart(res.byBand, S, nm)).draw(c, x0, y, w) }]);
  d.gap(12);
  d.row([{ w: 0.5, h: (w) => stack(boxTitle("By region"), divChart(res.byRegion, S, nm)).h(w), draw: (c, x0, y, w) => stack(boxTitle("By region"), divChart(res.byRegion, S, nm)).draw(c, x0, y, w) },
    { w: 0.5, h: (w) => stack(boxTitle("By time of day (" + (PREF.utc ? "UTC" : "local") + ")"), divChart(res.byHour, S, nm)).h(w), draw: (c, x0, y, w) => stack(boxTitle("By time of day (" + (PREF.utc ? "UTC" : "local") + ")"), divChart(res.byHour, S, nm)).draw(c, x0, y, w) }]);
  // map and references
  d.gap(12);
  const mx = Math.max(1, ...res.receivers.map((r) => r.n));
  const dots = res.receivers.filter((r) => r.d != null).map((r) => { const vv = r.d * S; return { lat: r.lat, lon: r.lon, r: 2 + 4 * Math.sqrt(r.n / mx), c: Math.abs(vv) < 1 ? "#adb5bd" : PC[(vv > 0) === (S > 0) ? "B" : "A"], a: Math.abs(vv) < 1 ? 0.6 : 0.85 }; });
  const refPart = (x.design === "pair")
    ? stack(boxTitle("Side by side", "Both callsigns were on the air together, so receivers compared them in the same 2-minute cycles and the bands affected both alike."))
    : !res.ref || !res.ref.items.length
      ? stack(boxTitle("Reference beacons", res.refErr ? "The reference check couldn't run (" + res.refErr + ")." : "No nearby beacon was heard by the same receivers in both configurations, so this report relies on matched receivers."))
      : stack(boxTitle("Reference beacons", "Change in how far ahead of each nearby beacon the station was, from A to B, measured by the same receiver in the same cycle. Overall " + fmtDb(res.ref.est * S) + (res.ref.ci ? " (90% range " + fmtR(res.ref.ci.map((q) => q * S).sort((a, b) => a - b)) + ")" : "") + "."), refMini(res, S));
  d.row([{ w: 0.48, h: (w) => (home && home.grid ? stack(boxTitle("Where each one wins"), mapBox(home, dots, Math.min(430, w)), swatches([[PC.A, nm.A + " louder"], [PC.B, nm.B + " louder"], ["#adb5bd", "within 1 dB"]])).h(w) : 20),
    draw: (c, x0, y, w) => home && home.grid && stack(boxTitle("Where each one wins"), mapBox(home, dots, Math.min(430, w)), swatches([[PC.A, nm.A + " louder"], [PC.B, nm.B + " louder"], ["#adb5bd", "within 1 dB"]])).draw(c, x0, y, w) },
  { w: 0.52, h: (w) => refPart.h(w), draw: (c, x0, y, w) => refPart.draw(c, x0, y, w) }]);
  // reach
  sectionTitle(d, "Reach and volume, " + nm.A + " / " + nm.B, "All spots, not just matched ones. These depend on the bands as much as the station.");
  const bands = [-99].concat([...new Set(Object.keys(res.reach.A).concat(Object.keys(res.reach.B)).map(Number))].filter((b) => b !== -99).sort((a, b) => a - b));
  const pair = (b, f) => { const a = res.reach.A[b], c = res.reach.B[b]; return (a ? f(a) : "\u2013") + " / " + (c ? f(c) : "\u2013"); };
  table(d, ["Band", "Hours heard", "Spots per hour", "Receivers", "Farthest", "Median at 1 W"], bands.map((b) => [b === -99 ? "All bands" : bandLabel(b), pair(b, (o) => fmt(o.hours)), pair(b, (o) => fmt(o.n / Math.max(1, o.hours), 1)), pair(b, (o) => fmt(o.rx)), pair(b, (o) => km(o.km)), pair(b, (o) => fmtDb(o.med).replace("+", ""))]), [0.16, 0.16, 0.17, 0.15, 0.2, 0.16]);
  // propagation
  const sd = new Map(((solar && solar.days) || []).map((r) => [r[0], r]));
  const prop = (cfg) => {
    const f = [], a = [];
    for (const g of segs.filter((s) => x.design === "pair" || s.cfg === cfg)) for (let t = Math.floor(g.start / 86400) * 86400; t < Math.min(Date.now() / 1000, g.end || Date.now() / 1000); t += 86400) {
      const r = sd.get(new Date(t * 1000).toISOString().slice(0, 10)); if (!r) continue; if (r[1] != null) f.push(r[1]); if (r[3] != null) a.push(r[3]);
    }
    const avg = (l) => (l.length ? fmt(l.reduce((s, v) => s + v, 0) / l.length, 0) : "\u2013");
    return f.length || a.length ? "solar flux " + avg(f) + ", A index " + avg(a) : null;
  };
  d.gap(10);
  const pa = prop("A"), pb = prop("B");
  d.text(!pa && !pb ? "Propagation: no daily solar data for these dates in this browser." : "Propagation: " + (x.design === "pair" ? pa : nm.A + " " + (pa || "no solar data") + "; " + nm.B + " " + (pb || "no solar data")) + " (daily averages, NOAA SWPC).", { size: 13.5, color: "#343a52" });
  if (x.notes) { d.gap(6); d.text("Notes: " + x.notes, { size: 13.5, color: "#343a52" }); }
  sectionTitle(d, "Method");
  d.text([
    "Every report is scaled to 1 W (SNR minus transmit power in dBm, plus 30), using each configuration's entered power or, if none, the power in the WSPR message.",
    x.design === "pair" ? "Side by side: each time one receiver decoded both callsigns in the same 2-minute cycle, the two were compared." : "Matched receivers: each receiver, band and 3-hour block of the day that heard both A and B at least twice; the medians are compared.",
    "Each receiver counts once (its own median difference, within \u00b115 dB, weighted by the square root of its reports). Ranges are 90% bootstrap intervals that resample whole receivers.",
    x.design === "pair" ? "" : "Reference beacons: nearby beacons heard by the same receiver in the same cycle. The change in your lead over them from A to B cancels propagation (difference in differences).",
  ].filter(Boolean).join("\n"), { size: 12.5, color: MUTE, lh: 1.5 });
  footer(d);
  return d;
}
function refMini(res, S) {
  const items = res.ref.items.slice(0, 8);
  return { h: () => items.length * 22 + 4, draw: (c, x, y, w) => {
    c.textBaseline = "middle";
    items.forEach((it, i) => {
      const yy = y + i * 22 + 11, v = it.d * S;
      c.font = "600 12.5px " + MONO; c.fillStyle = INK; c.fillText(it.label, x, yy);
      c.font = "400 12.5px " + FONT; c.fillStyle = MUTE; c.fillText(bandLabel(it.band) + " · ~" + km(it.km) + " · " + fmt(Math.min(it.nA, it.nB)) + " shared cycles", x + w * 0.32, yy);
      c.textAlign = "right"; c.font = "700 12.5px " + MONO; c.fillStyle = PC[(v >= 0) === (S > 0) ? "B" : "A"]; c.fillText(fmtDb(v), x + w, yy); c.textAlign = "left";
    });
  } };
}

export function exportExperiment(kind, x, res, nm, cA, cB, S, solar) {
  const home = (globalThis.HEARSAY_HOME || (() => null))(x.call);
  const d = experimentDoc(x, res, nm, cA, cB, S, solar, home);
  const name = safeName("Hearsay experiment " + x.name);
  if (kind === "pdf") savePdf(d, name, "Hearsay experiment: " + x.name); else savePng(d, name);
}
export function exportExperimentCsv(x, res, nm) {
  const rows = [["band", "receiver", "region", "distance_km", "utc_hours", x.design === "pair" ? "same_cycle_reports" : "spots_A", x.design === "pair" ? "" : "spots_B",
    "median_snr_1w_A", "median_snr_1w_B", "difference_B_minus_A_dB", "receiver_lat", "receiver_lon"].filter(Boolean)];
  const items = x.design === "pair" && res.sameItems.length ? res.sameItems : res.matchedItems;
  for (const it of items) rows.push([bandLabel(it.band), it.rx, regionName(regionOf(it.lat, it.lon)), it.km, (it.hb * 3) + "-" + (it.hb * 3 + 3),
    it.n != null ? it.n : it.nA].concat(x.design === "pair" ? [] : [it.nB]).concat([it.mA != null ? it.mA : "", it.mB != null ? it.mB : "", Math.round(it.d * 10) / 10, it.lat, it.lon]));
  download(csv(rows), safeName("Hearsay experiment " + x.name) + ".csv");
}

/* ---------------- station report (from the dashboard) ---------------- */
export function stationDoc(p, opts) {
  const d = new Doc(), now = p.server_time || Math.floor(Date.now() / 1000);
  const range = RANGE.h === 24 ? "last 24 hours" : "last " + RANGE.h / 24 + " days";
  header(d, "Hearsay WSPR station report", p.call + (p.title ? " \u00b7 " + p.title : ""), "Grid " + (p.home ? p.home.grid : "") + " \u00b7 " + range + " to " + new Date(now * 1000).toLocaleString(undefined, tzOpt({ dateStyle: "medium", timeStyle: "short" })) + (PREF.utc ? " UTC" : "") + (p.demo ? " \u00b7 demo station, simulated data" : ""));
  const reps = p.reporters || [];
  const by = new Map();
  for (const r of reps) { let a = by.get(r[0]); if (!a) by.set(r[0], (a = { call: r[0], lat: r[1], lon: r[2], n: 0, best: -99, km: 0, band: r[3], top: 0 })); a.n += r[4]; a.best = Math.max(a.best, r[5]); a.km = Math.max(a.km, r[7]); if (r[4] > a.top) { a.top = r[4]; a.band = r[3]; } }
  const agg = [...by.values()];
  const far = agg.reduce((m, a) => (!m || a.km > m.km ? a : m), null);
  tilesRow(d, [["Spots", fmt(p.totals.spots7), range], ["Stations heard it", fmt(p.totals.reporters), "unique receivers"], ["Countries", fmt(opts.countries), "reached"], ["Best DX", far ? km(far.km) : "\u2013", far ? far.call + " \u00b7 " + bandLabel(far.band) : ""]]);
  if (opts.health && opts.health.length) {
    sectionTitle(d, "Station health", "The last 24 hours compared with the 14 days before.");
    const DOTC = { ok: "#2f9e44", watch: "#f08c00", bad: "#e03131", na: "#adb5bd" };
    for (const c of opts.health) {
      const lines = wrap(measureCtx(), c.text, W - 2 * M - 210, "400 13.5px " + FONT);
      d.add(lines.length * 19 + 8, (cx, y) => {
        cx.fillStyle = DOTC[c.status]; cx.beginPath(); cx.arc(M + 6, y + 9, 5.5, 0, 7); cx.fill();
        cx.textBaseline = "top"; cx.font = "700 13.5px " + FONT; cx.fillStyle = INK; cx.fillText(c.title, M + 22, y);
        cx.font = "400 13.5px " + FONT; cx.fillStyle = "#343a52"; lines.forEach((l, i) => cx.fillText(l, M + 200, y + i * 19));
      });
    }
  }
  sectionTitle(d, "Bands");
  const bands = (p.bands || []).filter((b) => b[2] >= 25);
  const pw = new Map(((opts.week && opts.week.pw) || []).map((r) => [r[0], r]));
  table(d, ["Band", "Spots, 24 h", "Spots, " + (RANGE.h === 24 ? "24 h" : RANGE.h / 24 + " days"), "Stations", "Farthest", "Median SNR at 1 W"], bands.map((b) => [bandLabel(b[0]), fmt(b[1]), fmt(b[2]), fmt(b[3]), km(b[4]), pw.has(b[0]) ? fmtDb(pw.get(b[0])[2]).replace("+", "") : "\u2013"]), [0.14, 0.15, 0.17, 0.15, 0.19, 0.2]);
  d.gap(14);
  const mx = Math.max(1, ...agg.map((a) => a.n));
  const dots = agg.map((a) => ({ lat: a.lat, lon: a.lon, r: 1.8 + 3.5 * Math.sqrt(a.n / mx), c: bandColor(a.band), a: 0.85 }));
  const top = (k) => agg.slice().sort((a, b) => b[k] - a[k]).slice(0, 10);
  const list = (title, rows, f) => ({ h: () => 26 + rows.length * 21, draw: (c, x, y, w) => {
    c.textBaseline = "top"; c.font = "700 15px " + FONT; c.fillStyle = INK; c.fillText(title, x, y);
    rows.forEach((r, i) => { const yy = y + 28 + i * 21; c.font = "600 13px " + MONO; c.fillStyle = INK; c.fillText(fitText(c, r.call, w * 0.5), x, yy); c.textAlign = "right"; c.font = "400 13px " + FONT; c.fillStyle = "#343a52"; c.fillText(f(r), x + w, yy); c.textAlign = "left"; });
  } });
  const usedBands = [...new Set(agg.map((a) => a.band))].sort((a, b) => a - b);
  d.row([
    { w: 0.5, h: (w) => (p.home && p.home.grid ? stack(boxTitle("Who heard it"), mapBox(p.home, dots, Math.min(500, w)), swatches(usedBands.map((b) => [bandColor(b), bandLabel(b)]))).h(w) : 20), draw: (c, x, y, w) => p.home && p.home.grid && stack(boxTitle("Who heard it"), mapBox(p.home, dots, Math.min(500, w)), swatches(usedBands.map((b) => [bandColor(b), bandLabel(b)]))).draw(c, x, y, w) },
    { w: 0.5, h: (w) => stack(list("Most spots", top("n"), (r) => fmt(r.n) + " spots"), list("Farthest", top("km"), (r) => km(r.km))).h(w), draw: (c, x, y, w) => stack(list("Most spots", top("n"), (r) => fmt(r.n) + " spots"), list("Farthest", top("km"), (r) => km(r.km))).draw(c, x, y, w) },
  ]);
  if (opts.week && opts.week.now) {
    const regs = REGIONS.filter(([k]) => opts.week.now.some((r) => r[1] === k && r[8] > 0));
    if (regs.length) {
      sectionTitle(d, "Regions", "Stations that heard it in each region on its busiest band there, last 24 hours / " + range + ".");
      const rows = regs.map(([k, , name]) => { const rr = opts.week.now.filter((r) => r[1] === k); return [name, fmt(Math.max(...rr.map((r) => r[7]))) + " / " + fmt(Math.max(...rr.map((r) => r[8]))), km(Math.max(...rr.map((r) => r[10]))), rr.filter((r) => r[8] > 0).map((r) => r[0]).sort((a, b) => a - b).map(bandLabel).join(" ")]; });
      table(d, ["Region", "Stations", "Farthest", "Bands"], rows, [0.4, 0.18, 0.18, 0.24]);
    }
  }
  footer(d, ", space weather from NOAA SWPC");
  return d;
}
export function exportStation(kind, p, opts) {
  const name = safeName("Hearsay " + p.call + " " + new Date().toISOString().slice(0, 10));
  if (kind === "csv") {
    const rows = [["receiver", "band", "spots", "best_snr_db", "average_snr_db", "distance_km", "bearing_deg", "last_heard_utc", "receiver_lat", "receiver_lon"]];
    for (const r of p.reporters || []) rows.push([r[0], bandLabel(r[3]), r[4], r[5], r[6], r[7], r[8], new Date(r[9] * 1000).toISOString().replace(".000", ""), r[1], r[2]]);
    download(csv(rows), name + ".csv");
    return;
  }
  const d = stationDoc(p, opts);
  if (kind === "pdf") savePdf(d, name, "Hearsay station report: " + p.call); else savePng(d, name);
}
