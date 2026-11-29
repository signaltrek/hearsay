// Where the dashboards get their JSON. The WordPress plugin uses plain URLs; other hosts (Hearsay)
// register a scheme such as "hs:" and answer those requests themselves.
const SCHEMES = [];
export function registerSource(prefix, handler) { SCHEMES.push([prefix, handler]); }
export function getJSON(url, opts) {
  for (const [p, h] of SCHEMES) if (url.startsWith(p)) return Promise.resolve().then(() => h(url));
  return fetch(url, Object.assign({ credentials: "omit" }, opts)).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
}
