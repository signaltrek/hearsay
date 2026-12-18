// Steppable guided tours: a spotlight on one part of the page and a note beside it, with Back and Next.
// Steps: { el: selector or () => Element, title, text, before: () => (maybe a promise) }.
// A step whose element never shows up (a panel the station doesn't have) is skipped.

let active = null;

function find(sel) { return typeof sel === "function" ? sel() : document.querySelector(sel); }
const visible = (e) => e && e.isConnected && e.getClientRects().length > 0 && !e.closest("[hidden]");
async function waitFor(sel, ms = 5000) {
  const t0 = performance.now();
  for (;;) {
    const e = find(sel);
    if (visible(e)) return e;
    if (performance.now() - t0 > ms) return null;
    await new Promise((r) => setTimeout(r, 120));
  }
}

export function stopTour() {
  if (!active) return;
  active.cleanup();
  active = null;
}

export function startTour(name, steps) {
  stopTour();
  const shade = document.createElement("div");
  shade.className = "hs-tour-spot";
  const bubble = document.createElement("div");
  bubble.className = "hs-tour";
  bubble.setAttribute("role", "dialog");
  bubble.setAttribute("aria-live", "polite");
  bubble.setAttribute("aria-label", "Guided tour: " + name);
  document.body.append(shade, bubble);
  let i = 0, target = null, raf = 0, dir = 1, busy = false;

  const place = () => {
    raf = 0;
    if (!target || !target.isConnected) return;
    const r = target.getBoundingClientRect(), pad = 6, vw = window.innerWidth, vh = window.innerHeight;
    // big elements: spotlight the part that's on screen
    const top = Math.max(r.top - pad, 4), bottom = Math.min(r.bottom + pad, vh - 4);
    Object.assign(shade.style, { left: r.left - pad + "px", top: top + "px", width: r.width + pad * 2 + "px", height: Math.max(20, bottom - top) + "px" });
    const bw = Math.min(380, vw - 24), bh = bubble.offsetHeight;
    let x = Math.min(Math.max(12, r.left), vw - bw - 12), y;
    if (bottom + 12 + bh < vh) y = bottom + 12;
    else if (top - 12 - bh > 0) y = top - 12 - bh;
    else if (r.right + 12 + bw < vw) { x = r.right + 12; y = Math.max(12, Math.min(vh - bh - 12, top)); }
    else if (r.left - 12 - bw > 0) { x = r.left - 12 - bw; y = Math.max(12, Math.min(vh - bh - 12, top)); }
    else y = vh - bh - 12;
    Object.assign(bubble.style, { left: x + "px", top: y + "px", width: bw + "px" });
  };
  const later = () => { if (!raf) raf = requestAnimationFrame(place); };

  const render = (s) => {
    bubble.textContent = "";
    const head = document.createElement("div"); head.className = "hs-tour-head";
    const count = document.createElement("span"); count.textContent = name + " \u00b7 " + (i + 1) + " of " + steps.length;
    const x = document.createElement("button"); x.type = "button"; x.className = "hs-tour-x"; x.setAttribute("aria-label", "Close the tour"); x.textContent = "\u00d7"; x.onclick = stopTour;
    head.append(count, x);
    const h = document.createElement("h4"); h.textContent = s.title;
    const p = document.createElement("p"); p.textContent = s.text;
    const nav = document.createElement("div"); nav.className = "hs-tour-nav";
    const back = document.createElement("button"); back.type = "button"; back.className = "hs-btn"; back.textContent = "Back"; back.disabled = i === 0; back.onclick = () => go(i - 1, -1);
    const next = document.createElement("button"); next.type = "button"; next.className = "hs-btn hs-primary"; next.textContent = i === steps.length - 1 ? "Done" : "Next"; next.onclick = () => (i === steps.length - 1 ? stopTour() : go(i + 1, 1));
    nav.append(back, next);
    bubble.append(head, h, p, nav);
    setTimeout(() => next.focus({ preventScroll: true }), 30);
  };

  async function go(n, d) {
    if (busy || n < 0 || n >= steps.length) return;
    busy = true; i = n; dir = d || 1;
    const s = steps[i];
    bubble.classList.add("hs-tour-wait");
    try { if (s.before) await s.before(); } catch (e) {}
    const e = await waitFor(s.el, s.wait || 5000);
    if (!active) { busy = false; return; }
    busy = false;
    if (!e) { if (i + dir >= 0 && i + dir < steps.length) return go(i + dir, dir); stopTour(); return; }
    target = e;
    e.scrollIntoView({ block: e.getBoundingClientRect().height > window.innerHeight * 0.7 ? "start" : "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    render(s);
    bubble.classList.remove("hs-tour-wait");
    place(); setTimeout(place, 350); setTimeout(place, 800);
  }
  const key = (e) => {
    if (e.key === "Escape") stopTour();
    else if (e.key === "ArrowRight") { e.preventDefault(); if (i < steps.length - 1) go(i + 1, 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(i - 1, -1); }
  };
  window.addEventListener("scroll", later, true);
  window.addEventListener("resize", later);
  document.addEventListener("keydown", key);
  const ro = new ResizeObserver(later); ro.observe(document.body);
  active = { cleanup: () => { window.removeEventListener("scroll", later, true); window.removeEventListener("resize", later); document.removeEventListener("keydown", key); ro.disconnect(); shade.remove(); bubble.remove(); } };
  go(0, 1);
}
export const tourRunning = () => !!active;
