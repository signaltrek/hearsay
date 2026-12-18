// Hearsay data layer: everything the dashboards need, fetched straight from the viewer's browser.
// Spots come from wspr.live (a public ClickHouse copy of wsprnet), space weather from NOAA SWPC.
// Nothing goes through a server of ours, so any number of people can run Hearsay at once.
import { gridCenter } from "./dash/util.js";
import * as DEMO from "./demo.js";

const DB = "https://db1.wspr.live/?query=";
const SWPC = "https://services.swpc.noaa.gov/";
const MAIN_TTL = 600;
// part => how long a copy stays fresh (seconds)
export const PART_TTL = { week: 1800, replay: 900, days: 43200, rec: 43200, first: 43200, nb: 21600, rx: 3600, health: 1800, cov: 1800 };
// parts that follow the time-range selector
const RANGED = new Set(["week", "cov"]);
export const RANGE_H = [24, 72, 168, 336, 720];
const rangeH = (h) => (RANGE_H.includes(+h) ? +h : 168);

export const cleanCall = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9/]/g, "").slice(0, 15);
export const validCall = (c) => /^(?=.*\d)[A-Z0-9/]{3,15}$/.test(c);
export const validGrid = (g) => /^[A-R]{2}[0-9]{2}$/i.test(g || "");

let opts = { stations: () => [], gridFor: () => "", onGrid: () => {}, anonymize: () => true };
export function configure(o) { opts = Object.assign(opts, o); }

const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- storage (best effort: private windows or a full quota just mean less caching) ---------- */
const MEM = new Map();
function store(key, val) {
  MEM.set(key, val);
  const s = JSON.stringify(val);
  for (let i = 0; i < 4; i++) {
    try { localStorage.setItem(key, s); return; } catch (e) { if (!evictOldest()) return; }
  }
}
function recall(key) {
  if (MEM.has(key)) return MEM.get(key);
  try { const s = localStorage.getItem(key); if (s) { const v = JSON.parse(s); MEM.set(key, v); return v; } } catch (e) {}
  return null;
}
function evictOldest() {
  let oldest = null, ot = Infinity;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith("hs-c:")) continue;
      const t = (JSON.parse(localStorage.getItem(k)) || {}).t || 0;
      if (t < ot) { ot = t; oldest = k; }
    }
    if (oldest) { localStorage.removeItem(oldest); return true; }
  } catch (e) {}
  return false;
}
export function clearCache() {
  MEM.clear();
  try { Object.keys(localStorage).filter((k) => k.startsWith("hs-c:")).forEach((k) => localStorage.removeItem(k)); } catch (e) {}
}

/* ---------- wspr.live requests ---------- */
// wspr.live asks for no more than about 20 requests a minute. Every tab of Hearsay on this computer
// shares one rolling log, and a request waits for a free slot rather than failing.
const LIMIT = 15;
async function slot() {
  for (;;) {
    let log = [];
    try { log = JSON.parse(localStorage.getItem("hs-qlog") || "[]"); } catch (e) {}
    const t = Date.now();
    log = log.filter((x) => x > t - 60000);
    if (log.length < LIMIT) {
      log.push(t);
      try { localStorage.setItem("hs-qlog", JSON.stringify(log)); } catch (e) {}
      return;
    }
    await sleep(Math.max(500, log[0] + 60000 - t + 50));
  }
}

async function query(sql, timeout = 40) {
  await slot();
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), timeout * 1000);
  try {
    const r = await fetch(DB + encodeURIComponent(sql + " FORMAT JSONCompact"), { signal: ac.signal, credentials: "omit" });
    if (!r.ok) throw new Error("wspr.live " + r.status);
    const j = await r.json();
    if (!j || !Array.isArray(j.data)) throw new Error("wspr.live: bad reply");
    return j.data;
  } finally { clearTimeout(tm); }
}

// Several queries in one request, joined with UNION ALL (wspr.live allows only shallow nesting).
// Each starts with SELECT tuple(...); rows come back as arrays, grouped by query name.
async function multi(subs, timeout) {
  const parts = Object.entries(subs).map(([name, sql]) => {
    if (!sql.startsWith("SELECT tuple(")) throw new Error("bad sub " + name);
    let depth = 0, end = -1;
    for (let i = 12; i < sql.length; i++) {
      if (sql[i] === "(") depth++;
      else if (sql[i] === ")" && --depth === 0) { end = i; break; }
    }
    return "SELECT '" + name + "' AS k, toJSONString(" + sql.slice(7, end + 1) + ") AS v" + sql.slice(end + 1);
  });
  const rows = await query(parts.join(" UNION ALL "), timeout);
  const out = {};
  for (const k of Object.keys(subs)) out[k] = [];
  for (const [k, v] of rows) {
    if (!(k in out)) continue;
    try { const a = JSON.parse(v); if (Array.isArray(a)) out[k].push(a); else if (a && typeof a === "object") out[k].push(Object.values(a)); } catch (e) {}
  }
  return out;
}

const safeCall = (s) => String(s).replace(/[^A-Za-z0-9/-]/g, "");

/* ---------- main dashboard ---------- */
async function buildMain(c, H) {
  const w = `FROM wspr.rx WHERE tx_sign = '${c}' AND time > now() - INTERVAL ${H} HOUR`;
  const d1 = "time > now() - INTERVAL 1 DAY";
  const r = await multi({
    tot: `SELECT tuple(toUInt32(countIf(${d1})), toUInt32(count()), toUInt32(uniq(rx_sign)), toUInt32(max(toUnixTimestamp(time))), argMax(tx_loc, time)) ${w}`,
    bands: `SELECT tuple(band, toUInt32(countIf(${d1})), toUInt32(count()), toUInt32(uniq(rx_sign)), toUInt32(max(distance)), toUInt32(max(toUnixTimestamp(time))), round(avg(snr),1)) ${w} GROUP BY band`,
    rep: `SELECT tuple(rx_sign, round(any(rx_lat),2), round(any(rx_lon),2), band, toUInt32(count()) AS n, toInt32(max(snr)), round(avg(snr),1), toUInt32(max(distance)), toUInt32(any(azimuth)), toUInt32(max(toUnixTimestamp(time)))) ${w} GROUP BY rx_sign, band ORDER BY n DESC LIMIT 5000`,
    heat: `SELECT tuple(band, toUInt32(toHour(time, 'UTC')) AS h, toUInt32(count())) ${w} GROUP BY band, h`,
    tl: `SELECT tuple(band, toUInt32(toUnixTimestamp(toStartOfHour(time))) AS t, toUInt32(count())) ${w} GROUP BY band, t`,
    // every 2-minute cycle heard in the last day: how often the beacon is usually heard
    cyc: `SELECT tuple(toUInt32(toUnixTimestamp(time)) AS t, toUInt32(count())) FROM wspr.rx WHERE tx_sign = '${c}' AND time > now() - INTERVAL 1 DAY GROUP BY t ORDER BY t`,
  }, 45);
  const t = r.tot[0] || [0, 0, 0, 0, ""];
  const loc = String(t[4] || "").slice(0, 4).toUpperCase();
  if (validGrid(loc)) opts.onGrid(c, loc);
  return {
    call: c,
    totals: { spots24: +t[0], spots7: +t[1], reporters: +t[2], last: +t[3] },
    detectedGrid: validGrid(loc) ? loc : "",
    bands: r.bands.map((b) => b.map(Number)).sort((a, b) => a[0] - b[0]),
    reporters: r.rep.map((x) => [safeCall(x[0]), +x[1], +x[2], +x[3], +x[4], +x[5], +x[6], +x[7], +x[8], +x[9]]).filter((x) => x[0]),
    heat: r.heat.map((b) => b.map(Number)),
    timeline: r.tl.map((b) => b.map(Number)).sort((a, b) => a[1] - b[1]),
    cycles: r.cyc.map((x) => +x[0]).sort((a, b) => a - b),
    range: H,
    fetched: now(),
  };
}

function homeFor(c, detected) {
  const g = (opts.gridFor(c) || detected || "").toUpperCase();
  return validGrid(g) ? Object.assign({ grid: g }, gridCenter(g)) : { grid: "", lat: 0, lon: 0 };
}

/* ---------- deeper analysis parts ---------- */
function regSql(la, lo) {
  return `multiIf(${la} < -60,'ANT',(${lo} <= -140 OR ${lo} >= 160) AND ${la} < 30,'OCE',${la} < -10 AND ${lo} >= 110,'OCE',`
    + `${la} >= 55 AND ${lo} >= -75 AND ${lo} < -32,'NAE',${la} >= 25 AND ${lo} >= -170 AND ${lo} < -52,if(${lo} < -100,'NAW','NAE'),`
    + `${lo} >= -120 AND ${lo} < -58 AND ${la} >= 13,'CAM',${la} < 13 AND ${lo} >= -95 AND ${lo} < -30,'SAM',`
    + `${la} >= 35 AND ${lo} >= -32 AND ${lo} <= 45,'EUR',${la} >= 50 AND ${lo} > 45 AND ${lo} <= 60,'EUR',`
    + `${la} < 37.5 AND ${la} >= -40 AND ${lo} >= -26 AND ${lo} <= 55 AND NOT (${lo} > 34 AND ${la} > 12.5),'AFR',`
    + `${la} >= 12 AND ${la} < 42 AND ${lo} > 34 AND ${lo} <= 63,'MEA',${la} >= 30 AND ${la} <= 46 AND ${lo} >= 129.5 AND ${lo} <= 146,'JPN',`
    + `${lo} > 45,'ASI','OTH')`;
}
function sunSql(la, lo) {
  const decl = "(-23.44*cos(2*pi()/365*(toDayOfYear(time,'UTC')+10)))";
  const ha = `((toHour(time,'UTC')+toMinute(time)/60-12)*15+${lo})`;
  return `degrees(asin(sin(radians(${la}))*sin(radians(${decl}))+cos(radians(${la}))*cos(radians(${decl}))*cos(radians(${ha}))))`;
}

async function buildPart(part, c, home, H) {
  const w7 = `FROM wspr.rx WHERE tx_sign = '${c}' AND time > now() - INTERVAL ${H} HOUR`;
  const w365 = `FROM wspr.rx WHERE tx_sign = '${c}' AND time > now() - INTERVAL 365 DAY`;
  const reg = regSql("rx_lat", "rx_lon");
  const ns = "snr - power + 30"; // SNR scaled to 1 W
  if (part === "week") {
    const et = sunSql("tx_lat", "tx_lon"), er = sunSql("rx_lat", "rx_lon");
    const base = `SELECT time, band, rx_sign, distance, ${ns} AS ns, ${reg} AS reg ${w7}`;
    return multi({
      hr: `SELECT tuple(band, toUInt32(toHour(time,'UTC')) AS h, reg, toUInt32(count()), toUInt32(uniq(rx_sign)), toUInt32(max(distance)), round(quantile(0.5)(ns),1)) FROM (${base}) GROUP BY band, h, reg`,
      now: `SELECT tuple(band, reg, toUInt32(max(toUnixTimestamp(time))), toUInt32(countIf(time > now() - INTERVAL 1 HOUR)), toUInt32(countIf(time > now() - INTERVAL 3 HOUR)), toUInt32(countIf(time > now() - INTERVAL 1 DAY)), toUInt32(count()), toUInt32(uniqIf(rx_sign, time > now() - INTERVAL 1 DAY)), toUInt32(uniq(rx_sign)), toUInt32(maxIf(distance, time > now() - INTERVAL 1 DAY)), toUInt32(max(distance)), round(quantile(0.5)(ns),1)) FROM (${base}) GROUP BY band, reg`,
      grey: `SELECT tuple(band, toUInt8(multiIf(distance < 1000, 0, distance < 3000, 1, distance < 6000, 2, distance < 10000, 3, 4)) AS db, multiIf((et > -6 AND et < 6) OR (er > -6 AND er < 6), 'g', et >= 6 AND er >= 6, 'd', et <= -6 AND er <= -6, 'n', 'm') AS cls, toUInt32(count())) FROM (SELECT band, distance, ${et} AS et, ${er} AS er ${w7}) GROUP BY band, db, cls`,
      hd: `SELECT tuple(band, toUInt32(toHour(time,'UTC')) AS h, toUInt32(intDiv(distance, 250)) AS kb, toUInt32(count())) ${w7} GROUP BY band, h, kb`,
      skip: `SELECT tuple(band, toUInt32(intDiv(distance, 250)) AS kb, multiIf(et >= 6, 'd', et <= -6, 'n', 'g') AS sun, toUInt32(count())) FROM (SELECT band, distance, ${et} AS et ${w7}) GROUP BY band, kb, sun`,
      fq: `SELECT tuple(band, toUInt32(toUnixTimestamp(toStartOfHour(time))) AS t, toUInt32(count()), toUInt32(quantileExact(0.5)(frequency)), round(avg(drift),2), toUInt32(countIf(drift != 0)), round(quantile(0.5)(${ns}),1)) ${w7} GROUP BY band, t`,
      pw: `SELECT tuple(band, toUInt32(count()), round(quantile(0.5)(${ns}),1), round(quantile(0.9)(${ns}),1), toInt32(quantile(0.5)(power))) ${w7} GROUP BY band`,
    }, 45);
  }
  if (part === "replay") {
    const r = await multi({
      f: `SELECT tuple(toUInt32(toUnixTimestamp(toStartOfInterval(time, INTERVAL 20 MINUTE))) AS t, band, substring(rx_loc, 1, 4) AS g, toUInt32(count()), toInt32(max(snr))) FROM wspr.rx WHERE tx_sign = '${c}' AND time > now() - INTERVAL 1 DAY AND length(rx_loc) >= 4 GROUP BY t, band, g`,
    });
    const grids = [], gi = new Map(), rows = [];
    for (const row of r.f) {
      const g = String(row[2]).toUpperCase();
      if (!validGrid(g)) continue;
      if (!gi.has(g)) { gi.set(g, grids.length); grids.push(g); }
      rows.push([+row[0], +row[1], gi.get(g), +row[3], +row[4]]);
    }
    return { step: 1200, grids, f: rows };
  }
  if (part === "days") {
    return multi({
      daily: `SELECT tuple(toUInt32(toUnixTimestamp(toStartOfDay(time, 'UTC'))) AS d, if(grouping(band) = 1, toInt16(-99), band), toUInt32(uniq(rx_sign)), toUInt32(count()), toUInt32(max(distance))) ${w365} GROUP BY GROUPING SETS ((d, band), (d))`,
    }, 60);
  }
  if (part === "rec") {
    const r = await multi({
      r: `SELECT tuple(band, rx_sign, toUInt32(max(distance)), toUInt32(argMax(toUnixTimestamp(time), distance)), toInt32(max(snr)), toUInt32(count()) AS n) ${w365} AND distance >= 3000 GROUP BY band, rx_sign HAVING n >= 2`,
    }, 60);
    const best = new Map();
    for (const row of r.r) {
      const band = +row[0], rx = safeCall(row[1]), km = +row[2], t = +row[3], snr = +row[4];
      let b = best.get(band); if (!b) best.set(band, (b = [band, "", 0, 0, null, "", 0]));
      if (km > b[2]) { b[1] = rx; b[2] = km; b[3] = t; }
      if (km >= 10000) { b[6]++; if (b[4] === null || snr > b[4]) { b[4] = snr; b[5] = rx; } }
    }
    return { rec: [...best.values()].sort((a, b) => a[0] - b[0]) };
  }
  if (part === "first") {
    return multi({
      first: `SELECT tuple(toInt16(round(rx_lat)) AS la, toInt16(round(rx_lon)) AS lo, toUInt32(min(toUnixTimestamp(time))), toUInt32(count()) AS n) ${w365} GROUP BY la, lo HAVING n >= 2`,
    }, 60);
  }
  if (part === "nb") {
    if (!home.grid) return { nb: [], days: 3 };
    const lat = +home.lat, lon = +home.lon;
    const r = await multi({
      nb: `SELECT tuple(tx, band, toUInt32(count()) AS n, round(quantile(0.5)(d), 1), toUInt32(uniq(rx)), toUInt32(any(km))) FROM (SELECT band, rx_sign AS rx, nb.1 AS tx, me - nb.2 AS d, nb.3 AS km FROM (SELECT band, rx_sign, maxIf(${ns}, tx_sign = '${c}') AS me, groupArrayIf((tx_sign, ${ns}, toUInt32(greatCircleDistance(tx_lon, tx_lat, ${lon}, ${lat}) / 1000)), tx_sign != '${c}') AS nbs FROM wspr.rx WHERE time > now() - INTERVAL 3 DAY AND (tx_sign = '${c}' OR greatCircleDistance(tx_lon, tx_lat, ${lon}, ${lat}) < 160000) GROUP BY time, band, rx_sign HAVING countIf(tx_sign = '${c}') > 0 AND length(nbs) > 0) ARRAY JOIN nbs AS nb) GROUP BY tx, band HAVING n >= 20 ORDER BY n DESC LIMIT 80`,
    }, 50);
    // Other operators get a letter unless they're one of the stations set up in Hearsay
    // (or naming is switched on in settings).
    const mine = new Set(opts.stations());
    const anon = opts.anonymize();
    const tot = new Map();
    for (const row of r.nb) {
      const tx = String(row[0]).toUpperCase();
      if (!/^[A-Z0-9/]{3,15}$/.test(tx)) continue;
      tot.set(tx, (tot.get(tx) || 0) + +row[2]);
    }
    const label = new Map(); let k = 0;
    for (const [tx] of [...tot.entries()].sort((a, b) => b[1] - a[1])) {
      if (!anon || mine.has(tx)) { label.set(tx, tx); continue; }
      label.set(tx, "Neighbor " + (k < 26 ? String.fromCharCode(65 + k) : k + 1)); k++;
    }
    const out = [];
    for (const row of r.nb) {
      const tx = String(row[0]).toUpperCase();
      if (!label.has(tx)) continue;
      out.push([label.get(tx), +row[1], +row[2], +row[3], +row[4], Math.round(+row[5] / 10) * 10]);
    }
    return { nb: out, days: 3 };
  }
  if (part === "health") {
    // the last 15 days in 24-hour slices counted back from now (0 = the last 24 hours),
    // so today compares fairly with earlier days
    const base = `SELECT time, band, rx_sign, drift, frequency, ${ns} AS ns, ${reg} AS reg FROM wspr.rx WHERE tx_sign = '${c}' AND time > now() - INTERVAL 15 DAY`;
    return multi({
      hl: `SELECT tuple(toUInt8(intDiv(toUInt32(toUnixTimestamp(now())) - toUInt32(toUnixTimestamp(time)), 86400)) AS d, if(grouping(band) = 1, toInt16(-99), toInt16(band)) AS b, if(grouping(reg) = 1, 'ALL', reg) AS rg, toUInt32(count()), toUInt32(uniq(rx_sign)), round(quantile(0.5)(ns), 1), toUInt32(countIf(drift != 0)), toUInt32(quantileExact(0.5)(frequency))) FROM (${base}) GROUP BY GROUPING SETS ((d, band, reg), (d, band), (d))`,
    }, 45);
  }
  if (part === "cov") {
    // grid squares that heard the beacon, and in how many separate hours: consistency, not volume
    const sq = `FROM wspr.rx WHERE tx_sign = '${c}' AND time > now() - INTERVAL ${H} HOUR`;
    const r = await multi({
      g: `SELECT tuple(if(grouping(band) = 1, toInt16(-99), toInt16(band)) AS b, g, toUInt32(uniq(toStartOfHour(time))), toUInt32(count()), toUInt32(uniq(rx_sign)), round(quantile(0.5)(ns), 1)) FROM (SELECT time, band, rx_sign, ${ns} AS ns, upper(substring(rx_loc, 1, 4)) AS g ${sq} AND length(rx_loc) >= 4) GROUP BY GROUPING SETS ((band, g), (g))`,
      hrs: `SELECT tuple(if(grouping(band) = 1, toInt16(-99), toInt16(band)) AS b, toUInt32(uniq(toStartOfHour(time)))) ${sq} GROUP BY GROUPING SETS ((band), ())`,
    }, 45);
    return { g: r.g.filter((x) => validGrid(String(x[1]))).map((x) => [+x[0], String(x[1]).toUpperCase(), +x[2], +x[3], +x[4], +x[5]]), hrs: r.hrs.map((x) => x.map(Number)) };
  }
  if (part === "rx") {
    const r = await multi({
      heard: `SELECT tuple(tx_sign, band, toUInt32(count()) AS n, toInt32(max(snr)), toUInt32(max(distance)), round(any(tx_lat), 1), round(any(tx_lon), 1), toUInt32(max(toUnixTimestamp(time)))) FROM wspr.rx WHERE rx_sign = '${c}' AND time > now() - INTERVAL 7 DAY GROUP BY tx_sign, band ORDER BY n DESC LIMIT 3000`,
    });
    r.heard = r.heard.map((x) => [safeCall(x[0])].concat(x.slice(1).map(Number))).filter((x) => x[0]);
    return r;
  }
  throw new Error("unknown part " + part);
}

/* ---------- NOAA space weather ---------- */
async function text(url) { const r = await fetch(url, { credentials: "omit" }); if (!r.ok) throw new Error(r.status); return r.text(); }

async function kp() {
  const c = recall("hs-c:kp");
  if (c && now() - c.t < 1800) return c.v;
  try {
    const j = JSON.parse(await text(SWPC + "products/noaa-planetary-k-index.json"));
    const out = [];
    for (const row of j) {
      let tt, k;
      if (row && row.time_tag) { tt = row.time_tag; k = row.Kp ?? row.kp_index; }
      else if (Array.isArray(row)) { tt = row[0]; k = row[1]; }
      if (k == null || isNaN(+k)) continue;
      const ts = Date.parse(String(tt).slice(0, 19).replace(" ", "T") + "Z");
      if (ts) out.push([Math.floor(ts / 1000), Math.round(+k * 100) / 100]);
    }
    store("hs-c:kp", { t: now(), v: out });
    return out;
  } catch (e) { return c ? c.v : []; }
}

// Daily solar flux, sunspots and A index, kept in this browser as a growing history
// (NOAA's daily files only cover the last 30 days).
let solarP = null;
function solar() {
  const c = recall("hs-c:solar");
  if (c && now() - c.t < 3 * 3600) return Promise.resolve(c.v);
  if (solarP) return solarP;
  solarP = (async () => {
    let days = {};
    try { days = JSON.parse(localStorage.getItem("hs-solar-days") || "{}") || {}; } catch (e) {}
    const blank = () => [null, null, null, null, null, null];
    const [dsd, dgd, cyc, fl] = await Promise.all([
      text(SWPC + "text/daily-solar-indices.txt").catch(() => null),
      text(SWPC + "text/daily-geomagnetic-indices.txt").catch(() => null),
      text(SWPC + "json/solar-cycle/observed-solar-cycle-indices.json").catch(() => null),
      text(SWPC + "json/goes/primary/xray-flares-7-day.json").catch(() => null),
    ]);
    if (dsd) for (const line of dsd.split(/\r?\n/)) {
      const m = line.match(/^(\d{4}) (\d\d) (\d\d)\s+(-?\d+)\s+(-?\d+)\s+\S+\s+\S+\s+\S+\s+\S+\s+(\d+)\s+(\d+)\s+(\d+)/);
      if (!m) continue;
      const d = `${m[1]}-${m[2]}-${m[3]}`, row = days[d] || blank();
      row[0] = +m[4] >= 0 ? +m[4] : null; row[1] = +m[5] >= 0 ? +m[5] : null;
      row[3] = +m[6]; row[4] = +m[7]; row[5] = +m[8];
      days[d] = row;
    }
    if (dgd) for (const line of dgd.split(/\r?\n/)) {
      const m = line.match(/^(\d{4}) (\d\d) (\d\d)\s+/);
      if (!m) continue;
      const f = line.replace(/(?<=\d)-/g, " -").trim().split(/\s+/);
      if (f.length < 30 || isNaN(+f[21]) || +f[21] < 0) continue;
      const d = `${m[1]}-${m[2]}-${m[3]}`, row = days[d] || blank();
      row[2] = +f[21];
      days[d] = row;
    }
    const keys = Object.keys(days).sort().slice(-400);
    const kept = {}; keys.forEach((k) => { kept[k] = days[k]; });
    if (dsd || dgd) { try { localStorage.setItem("hs-solar-days", JSON.stringify(kept)); } catch (e) {} }
    const monthly = [];
    try { for (const r of JSON.parse(cyc).slice(-25)) if (r["time-tag"]) monthly.push([String(r["time-tag"]), r.ssn != null ? +r.ssn : null, r["f10.7"] != null ? +r["f10.7"] : null]); } catch (e) {}
    const flares = [];
    try {
      for (const r of JSON.parse(fl)) {
        const cls = String(r.max_class || "");
        if (!/^[CMX]\d+(\.\d+)?$/.test(cls)) continue;
        const t = Date.parse(r.max_time); if (t) flares.push([Math.floor(t / 1000), cls]);
      }
    } catch (e) {}
    const out = { days: keys.map((k) => [k].concat(kept[k])), monthly, flares, fetched: now() };
    if (dsd || dgd) store("hs-c:solar", { t: now(), v: out });
    return out;
  })().finally(() => { solarP = null; });
  return solarP;
}

/* ---------- cached getters ---------- */
const INFLIGHT = new Map();
async function cached(key, ttl, build) {
  const c = recall(key);
  if (c && now() - c.t < ttl) return { v: c.v, stale: false };
  if (INFLIGHT.has(key)) return INFLIGHT.get(key);
  const p = (async () => {
    try {
      const v = await build();
      store(key, { t: now(), v });
      return { v, stale: false };
    } catch (e) {
      if (c) return { v: c.v, stale: true };
      throw e;
    }
  })().finally(() => INFLIGHT.delete(key));
  INFLIGHT.set(key, p);
  return p;
}

const mainKey = (c, H) => "hs-c:" + c + ":main" + (H === 168 ? "" : ":" + H);
export async function getMain(call, range) {
  const c = cleanCall(call), H = rangeH(range);
  if (!validCall(c)) throw new Error("bad callsign");
  if (DEMO.isDemo(c)) return Object.assign(DEMO.main(H), { kp: await kp(), server_time: now() });
  const [{ v, stale }, k] = await Promise.all([cached(mainKey(c, H), MAIN_TTL, () => buildMain(c, H)), kp()]);
  return Object.assign({}, v, { home: homeFor(c, v.detectedGrid), kp: k, server_time: now(), stale: stale || undefined });
}

export async function getPart(call, part, range) {
  const c = cleanCall(call), H = RANGED.has(part) ? rangeH(range) : 168;
  if (!validCall(c) || !PART_TTL[part]) throw new Error("bad request");
  const withSolar = async (out) => {
    if (part === "days" || part === "week" || part === "health") out.solar = await solar().catch(() => ({ days: [], monthly: [], flares: [] }));
    return out;
  };
  if (DEMO.isDemo(c)) return withSolar({ call: c, part, home: DEMO.HOME, data: DEMO.part(part, H, opts.anonymize()), fetched: now(), server_time: now() });
  const saved = recall(mainKey(c, 168)) || recall(mainKey(c, H)) || { v: {} };
  let home = homeFor(c, saved.v.detectedGrid);
  const anonKey = part === "nb" ? (opts.anonymize() ? ":a" : ":n") : "";
  const rKey = RANGED.has(part) && H !== 168 ? ":" + H : "";
  const { v, stale } = await cached("hs-c:" + c + ":" + part + anonKey + rKey, PART_TTL[part], () => buildPart(part, c, home, H));
  return withSolar({ call: c, part, home, data: v, fetched: now(), server_time: now(), stale: stale || undefined });
}

// Handler for the dashboards' "hs:" URLs: hs:main?call=X&range=H and hs:more?call=X&part=Y&range=H
export function handle(url) {
  const q = new URLSearchParams(url.slice(url.indexOf("?") + 1));
  if (url.startsWith("hs:main")) return getMain(q.get("call"), q.get("range"));
  if (url.startsWith("hs:more")) return getPart(q.get("call"), q.get("part"), q.get("range"));
  return Promise.reject(new Error("unknown " + url));
}

// The station's home square, from settings or its own recent spots.
export function homeOf(call) {
  const c = cleanCall(call);
  if (DEMO.isDemo(c)) return Object.assign({}, DEMO.HOME);
  let saved = null;
  for (const H of [168].concat(RANGE_H)) { saved = recall(mainKey(c, H)); if (saved) break; }
  return homeFor(c, saved ? saved.v.detectedGrid : "");
}

// Daily solar flux and A index (NOAA), for the experiment reports' propagation context.
export const getSolar = () => solar().catch(() => ({ days: [], monthly: [], flares: [] }));

/* ---------- antenna and station experiments ---------- */
// exp: { design: "seq" | "pair", call, callB, segments: [{ cfg: "A"|"B", start, end }], bands: [], ref: { auto, calls } }
// pw: { A: dBm or null, B: dBm or null } (null = use the power each spot reports)
const tsec = (t) => Math.floor(+t) | 0;
const winCond = (wins) => "(" + wins.map(([a, b]) => `(time >= toDateTime(${tsec(a)}) AND time < toDateTime(${tsec(b)}))`).join(" OR ") + ")";
export function windows(exp, cfg, at) {
  const t = at || now();
  return (exp.segments || []).filter((s) => !cfg || s.cfg === cfg).map((s) => [s.start, Math.min(t, s.end || t)]).filter(([a, b]) => b > a);
}
// For the reference-beacon check (it reads every spot near you), keep the most recent 7 days of each configuration.
function clipRecent(wins, secs) {
  const out = []; let left = secs;
  for (const [a, b] of wins.slice().sort((x, y) => y[1] - x[1])) {
    if (left <= 0) break;
    const a2 = Math.max(a, b - left); out.push([a2, b]); left -= b - a2;
  }
  return out;
}
function expSql(exp, pw) {
  const c = cleanCall(exp.call), cB = cleanCall(exp.callB);
  const pa = pw.A == null ? "power" : String(Math.round(pw.A * 10) / 10), pb = pw.B == null ? "power" : String(Math.round(pw.B * 10) / 10);
  const bands = (exp.bands || []).map(Number).filter((b) => Number.isInteger(b) && b > -2 && b < 1300);
  const bandCond = bands.length ? ` AND band IN (${bands.join(",")})` : "";
  let condA, condB, where;
  if (exp.design === "pair") {
    condA = `(tx_sign = '${c}')`; condB = `(tx_sign = '${cB}')`;
    where = `tx_sign IN ('${c}', '${cB}') AND ${winCond(windows(exp))}${bandCond}`;
  } else {
    condA = winCond(windows(exp, "A")); condB = winCond(windows(exp, "B"));
    where = `tx_sign = '${c}' AND (${condA} OR ${condB})${bandCond}`;
  }
  return { c, cB, condA, condB, where, bandCond, nsA: `snr - ${pa} + 30`, nsB: `snr - ${pb} + 30` };
}
export async function getExperiment(exp, pw) {
  if (DEMO.isDemo(exp.call)) return DEMO.experiment(exp, pw);
  let home = homeOf(exp.call);
  if (!home.grid) { try { await getMain(exp.call, 168); home = homeOf(exp.call); } catch (e) {} }
  const q = expSql(exp, pw);
  if (exp.design === "pair" ? !windows(exp).length : !windows(exp, "A").length || !windows(exp, "B").length) throw new Error("no periods");
  const sig = JSON.stringify([exp.design, q.where, q.nsA, q.nsB, exp.ref || null]);
  let hsh = 0; for (let i = 0; i < sig.length; i++) hsh = (hsh * 31 + sig.charCodeAt(i)) | 0;
  const running = (exp.segments || []).some((s) => !s.end || s.end > now() - 3600);
  const ttl = running ? 900 : 43200;
  const res = await cached("hs-c:x:" + (hsh >>> 0).toString(36), ttl, async () => {
    const sub = {
      // same receiver, same band, same 3-hour block of the day, heard with both configurations
      pairs: `SELECT tuple(band, rx_sign, toUInt8(intDiv(toHour(time, 'UTC'), 3)) AS hb, toUInt32(countIf(${q.condA})) AS n_a, toUInt32(countIf(${q.condB})) AS n_b, round(quantileIf(0.5)(${q.nsA}, ${q.condA}), 1), round(quantileIf(0.5)(${q.nsB}, ${q.condB}), 1), round(any(rx_lat), 2), round(any(rx_lon), 2), toUInt32(max(distance))) FROM wspr.rx WHERE ${q.where} GROUP BY band, rx_sign, hb HAVING n_a > 0 AND n_b > 0 ORDER BY n_a + n_b DESC LIMIT 15000`,
      reach: `SELECT tuple(multiIf(${q.condA}, 'A', 'B') AS cfg, if(grouping(band) = 1, toInt16(-99), toInt16(band)) AS b, toUInt32(count()), toUInt32(uniq(rx_sign)), toUInt32(max(distance)), toUInt32(uniq(toStartOfHour(time))), round(quantile(0.5)(snr - power + 30), 1), toInt32(round(avg(power)))) FROM wspr.rx WHERE ${q.where} GROUP BY GROUPING SETS ((cfg, band), (cfg))`,
      rg: `SELECT tuple(multiIf(${q.condA}, 'A', 'B') AS cfg, ${regSql("rx_lat", "rx_lon")} AS reg, toUInt32(uniq(rx_sign)), toUInt32(count())) FROM wspr.rx WHERE ${q.where} GROUP BY cfg, reg`,
    };
    if (exp.design === "pair") {
      // both beacons decoded by the same receiver in the same 2-minute cycle
      sub.same = `SELECT tuple(band, rx, hb, toUInt32(count()) AS n, round(quantile(0.5)(d), 1), round(any(la), 2), round(any(lo), 2), toUInt32(max(km))) FROM (SELECT band, rx_sign AS rx, toUInt8(intDiv(toHour(time, 'UTC'), 3)) AS hb, maxIf(${q.nsB}, ${q.condB}) - maxIf(${q.nsA}, ${q.condA}) AS d, any(rx_lat) AS la, any(rx_lon) AS lo, max(distance) AS km FROM wspr.rx WHERE ${q.where} GROUP BY time, band, rx_sign HAVING countIf(${q.condA}) > 0 AND countIf(${q.condB}) > 0) GROUP BY band, rx, hb`;
    }
    const r = await multi(sub, 60);
    const out = {
      pairs: r.pairs.map((x) => [+x[0], safeCall(x[1]), +x[2], +x[3], +x[4], +x[5], +x[6], +x[7], +x[8], +x[9]]).filter((x) => x[1]),
      reach: r.reach.map((x) => [String(x[0]), +x[1], +x[2], +x[3], +x[4], +x[5], +x[6], +x[7]]),
      rg: r.rg.map((x) => [String(x[0]), String(x[1]), +x[2], +x[3]]),
      same: (r.same || []).map((x) => [+x[0], safeCall(x[1]), +x[2], +x[3], +x[4], +x[5], +x[6], +x[7]]).filter((x) => x[1]),
      ref: null, refErr: null,
    };
    if (exp.design !== "pair") {
      try { out.ref = await expRef(exp, q, home); } catch (e) { out.refErr = String(e.message || e); }
    }
    return out;
  });
  return res.v;
}
// Reference beacons: other transmitters heard by the same receiver in the same cycle. If you got
// louder against them, it wasn't the band. (Difference in differences.)
async function expRef(exp, q, home) {
  const ref = exp.ref || { auto: true, calls: [] };
  const calls = (ref.calls || []).map(cleanCall).filter(validCall).slice(0, 10);
  const near = [];
  if (ref.auto !== false && home && validGrid(home.grid)) near.push(`greatCircleDistance(tx_lon, tx_lat, ${+home.lon}, ${+home.lat}) < 200000`);
  if (calls.length) near.push(`tx_sign IN (${calls.map((c) => `'${c}'`).join(",")})`);
  if (!near.length) return { rows: [], days: 0 };
  const wA = clipRecent(windows(exp, "A"), 7 * 86400), wB = clipRecent(windows(exp, "B"), 7 * 86400);
  const cA = winCond(wA), cB = winCond(wB), c = q.c;
  const meNs = `multiIf(${cA}, ${q.nsA}, ${q.nsB})`;
  const r = await multi({
    ref: `SELECT tuple(tx, band, cfg, toUInt32(count()) AS n, round(quantile(0.5)(d), 1), toUInt32(uniq(rx)), toUInt32(any(km))) FROM (SELECT band, rx_sign AS rx, cfg, nb.1 AS tx, me - nb.2 AS d, nb.3 AS km FROM (SELECT band, rx_sign, multiIf(${cA}, 'A', 'B') AS cfg, maxIf(${meNs}, tx_sign = '${c}') AS me, groupArrayIf((tx_sign, snr - power + 30, toUInt32(greatCircleDistance(tx_lon, tx_lat, ${+home.lon || 0}, ${+home.lat || 0}) / 1000)), tx_sign != '${c}') AS nbs FROM wspr.rx WHERE (${cA} OR ${cB})${q.bandCond} AND (tx_sign = '${c}' OR ${near.join(" OR ")}) GROUP BY time, band, rx_sign HAVING countIf(tx_sign = '${c}') > 0 AND length(nbs) > 0) ARRAY JOIN nbs AS nb) GROUP BY tx, band, cfg HAVING n >= 5 ORDER BY n DESC LIMIT 400`,
  }, 60);
  const named = new Set(calls);
  const label = new Map(); let k = 0;
  const rows = [];
  for (const x of r.ref) {
    const tx = String(x[0]).toUpperCase();
    if (!/^[A-Z0-9/]{3,15}$/.test(tx)) continue;
    if (!label.has(tx)) label.set(tx, named.has(tx) || !opts.anonymize() ? tx : "Reference " + String.fromCharCode(65 + (k++ % 26)));
    rows.push([label.get(tx), +x[1], String(x[2]), +x[3], +x[4], +x[5], +x[6]]);
  }
  const days = (wA.concat(wB).reduce((s, [a, b]) => s + (b - a), 0)) / 86400;
  return { rows, days };
}

// Quick check used by the setup screen: has this callsign been spotted lately?
export async function probe(call) {
  const c = cleanCall(call);
  if (DEMO.isDemo(c)) return { spots: 1, grid: DEMO.HOME.grid, last: now(), heard: 0 };
  const rows = await query(`SELECT toUInt32(count()), argMax(tx_loc, time), toUInt32(max(toUnixTimestamp(time))) FROM wspr.rx WHERE tx_sign = '${c}' AND time > now() - INTERVAL 7 DAY`, 25);
  const r = rows[0] || [0, "", 0];
  const rx = await query(`SELECT toUInt32(count()) FROM wspr.rx WHERE rx_sign = '${c}' AND time > now() - INTERVAL 7 DAY`, 25).catch(() => [[0]]);
  return { spots: +r[0], grid: String(r[1] || "").slice(0, 4).toUpperCase(), last: +r[2], heard: +(rx[0] || [0])[0] };
}
