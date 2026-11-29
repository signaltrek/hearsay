#!/bin/bash
# Builds Hearsay into public/. Needs esbuild and the d3 modules (npm install).
set -e
cd "$(dirname "$0")"
ESB=${ESBUILD:-npx esbuild}
$ESB src/main.js --bundle --minify --format=iife --target=es2020 --outfile=public/hearsay.js
cat src/dash/wspr-dashboard.css src/hearsay.css > /tmp/hearsay-all.css
$ESB /tmp/hearsay-all.css --minify --outfile=public/hearsay.css
# Cache-busting: stamp the files' content hash into the page and service worker
python3 - <<'PY'
import hashlib, re
pub = "public/"
h = hashlib.sha1(open(pub + "hearsay.js", "rb").read() + open(pub + "hearsay.css", "rb").read()).hexdigest()[:10]
for f in ("index.html", "sw.js"):
    s = open(pub + f).read()
    s = re.sub(r"\?v=[\w.]+", "?v=" + h, s)
    s = re.sub(r'const CACHE = "hearsay-[\w.]+"', 'const CACHE = "hearsay-' + h + '"', s)
    open(pub + f, "w").write(s)
print("version stamp", h)
PY
# One-file version for people who'd rather download it and double-click
python3 - <<'PY'
import base64
pub = "public/"
html = open(pub + "index.html").read()
css = open(pub + "hearsay.css").read()
js = open(pub + "hearsay.js").read().replace("</script", "<\\/script")
icon = "data:image/svg+xml;base64," + base64.b64encode(open(pub + "icon.svg", "rb").read()).decode()
html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', "")
html = html.replace('<link rel="icon" href="icon.svg" type="image/svg+xml">', '<link rel="icon" href="%s" type="image/svg+xml">' % icon)
html = html.replace('<link rel="apple-touch-icon" href="icon-192.png">\n', "")
import re
html = re.sub(r'<link rel="stylesheet" href="hearsay.css\?v=[\w.]+">', lambda m: "<style>" + css + "</style>", html)
html = re.sub(r'<script src="hearsay.js\?v=[\w.]+"></script>', lambda m: "<script>" + js + "</script>", html)
open(pub + "hearsay-standalone.html", "w").write(html)
PY
