# Hearsay

**Who heard your WSPR beacon, and where.**

Hearsay is a dashboard for WSPR transmitters. Type in your callsign and it shows every station that decoded you this week on a globe, when each band opens, how far it reaches by hour, greyline and skip-zone views, a 24-hour replay, how you compare with nearby beacons, a year of history next to solar flux, and more. A wall-display mode cycles through the panels full screen, HamClock style.

It runs entirely in your web browser. Spots come straight from [wspr.live](https://wspr.live/) (a public database of wsprnet.org reports) and space weather from [NOAA SWPC](https://www.swpc.noaa.gov/). There's no account, no Hearsay server and no tracking. Your callsigns and settings are saved only in your browser.

Made by Johnny Twist, W5KV, with [Claude](https://claude.ai) by Anthropic. I designed it and guided the build — what it shows, how it looks, and what matters to a WSPR operator — and Claude wrote the code. The visuals started life as the WSPR page on [w5kv.com](https://w5kv.com/wspr/).

## Using it

1. Open Hearsay and enter your callsign exactly as your beacon sends it. Add a second station if you'd like to compare two.
2. That's it. It refreshes every 10 minutes while it's open.

The gear button opens settings:

- **Stations**: up to six callsigns, each with an optional label. The grid square is found from your spots, or you can set it.
- **Look**: five themes (Night sky, Black, Ocean, Ember, High contrast), any accent color, and a size slider for text and charts. You can hide the explanations above and below each chart, on the wall display only or everywhere, so the charts get more room on a small screen. The small "by W5KV" link at the top can be turned off here too.
- **Units and time**: kilometers or miles, local time or UTC in the charts, 12 or 24-hour clock.
- **Panels**: hide any panel you don't use. Hidden panels don't fetch data.
- **Wall display**: rotate through panels (every 10 seconds up to every 10 minutes, and which panels to include) or stay on one panel, such as the globe, and whether to cycle through all your stations.
- **Back up or move**: save settings to a file and load them on another computer.

Install it like an app: in Chrome or Edge use the install button in the address bar; on a phone, "Add to Home Screen". It then opens in its own window.

### Links

A link carries the stations and, optionally, the look. Handy for sharing or for setting up a screen with no keyboard:

```
https://…/hearsay/?call=K1ABC,W5KV
https://…/hearsay/?call=K1ABC&kiosk=1&theme=black&units=mi&secs=30
```

| Parameter | Values |
|---|---|
| `call` | one to six callsigns, comma separated |
| `kiosk` | `1` starts the wall display |
| `theme` | `night`, `black`, `ocean`, `ember`, `contrast` |
| `accent` | a hex color without `#`, e.g. `63e6be` |
| `units` | `km` or `mi` |
| `time` | `local` or `utc` |
| `clock` | `auto`, `12` or `24` |
| `scale` | text and chart size in percent, 70 to 160 |
| `secs` | seconds per panel on the wall display, 8 to 600 |
| `hold` | stay on this one panel on the wall display, e.g. `map` |
| `plain` | hide the explanations around each chart: `wall` (wall display only) or `all` |
| `credit` | `0` hides the "by W5KV" link |
| `slides` | wall display panels, comma separated: `map,now,replay,heat,timeline,reach,where,grey,skip,hourdist,rose,perwatt,scatter,nb,freq,top,records,year,space,flux,rxheard` |
| `hide` | panels to hide on the dashboard, same names |

Opening someone's link never changes your own saved setup. A banner offers to add their stations if you want them.

## Wall display on a Raspberry Pi

Any Pi that runs Raspberry Pi OS with the desktop (Pi 3B+ or newer recommended) and any HDMI screen.

1. In Hearsay on any computer, set things up the way you like, then **Settings → Wall display → Copy wall display link**.
2. On the Pi, open a terminal and run:

   ```bash
   bash hearsay-kiosk.sh "PASTE-THE-LINK-HERE"
   ```

3. Reboot. Hearsay opens full screen at login and keeps the screen awake.

To undo: `bash hearsay-kiosk.sh --remove`.

On the wall display, moving the mouse or tapping the screen shows the controls: back, pause, next and close. On a keyboard, the arrow keys step through panels, P pauses and Esc leaves.

## Hosting your own copy

Hearsay is a handful of static files in `public/`. Put them on any web host: GitHub Pages, Netlify, Cloudflare Pages, a WordPress site (see below) or your own server. Because each visitor's browser fetches its own data, hosting costs almost nothing however many people use it. HTTPS is needed for the install-as-app feature.

To try it on your own computer:

```bash
python3 -m http.server 8080 --directory public
# then open http://localhost:8080
```

Or download `hearsay-standalone.html`: one file, double-click to open, no server needed (install-as-app and offline start aren't available that way).

### WordPress

The `wp/hearsay-host` folder is a tiny WordPress plugin that serves Hearsay at `yoursite/hearsay/`. Zip it with the built files in `wp/hearsay-host/app/`, upload it under Plugins, and activate.

## Building from source

```bash
npm install
npm run build      # writes public/hearsay.js, hearsay.css and hearsay-standalone.html
npm run serve
```

`src/main.js` is the app (setup, settings, tabs, wall display), `src/data.js` builds the wspr.live queries and handles caching, and `src/dash/` holds the dashboard panels.

## Being a good neighbor to wspr.live

wspr.live is a free service run by volunteers. Hearsay keeps each browser to about 15 requests a minute (shared across tabs), batches several queries into one request, and saves answers locally so a refresh doesn't ask again. If you host a public copy that gets popular, please let the wspr.live folks know.

## Privacy

- Hearsay asks wspr.live and NOAA for data. Those requests come from your browser, so those services see your IP address, as with any website.
- Callsigns and settings live in your browser's local storage. Nothing is sent anywhere else.
- In "Compared with nearby stations", other operators are shown as Neighbor A, B and so on unless they're one of your own stations. You can turn that off in settings.

## Credits

- Spot data: [wsprnet.org](https://www.wsprnet.org/) via [wspr.live](https://wspr.live/)
- Space weather: [NOAA Space Weather Prediction Center](https://www.swpc.noaa.gov/)
- Map: [Natural Earth](https://www.naturalearthdata.com/) via [world-atlas](https://github.com/topojson/world-atlas)
- Charts: [d3](https://d3js.org/)

## License

MIT. See `LICENSE`.
