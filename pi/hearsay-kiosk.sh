#!/bin/bash
# Hearsay wall display for a Raspberry Pi (Raspberry Pi OS with desktop, Bookworm or later).
# Opens Hearsay full screen every time the Pi starts.
#
#   bash hearsay-kiosk.sh "https://your-hearsay-link/?call=K1ABC&kiosk=1"
#   bash hearsay-kiosk.sh --remove        # undo
#
# Get the link from Hearsay: Settings > Wall display > Copy wall display link.
set -euo pipefail

APP="$HOME/.local/bin/hearsay-kiosk"
XDG="$HOME/.config/autostart/hearsay-kiosk.desktop"
LABWC="$HOME/.config/labwc/autostart"
WAYFIRE="$HOME/.config/wayfire.ini"
LXDE="$HOME/.config/lxsession/LXDE-pi/autostart"
MARK="# hearsay-kiosk"

remove_entries() {
  rm -f "$XDG"
  [ -f "$LABWC" ] && sed -i "/$MARK/d" "$LABWC"
  [ -f "$WAYFIRE" ] && sed -i "/$MARK/d;/^hearsay = /d" "$WAYFIRE"
  [ -f "$LXDE" ] && sed -i "/$MARK/d" "$LXDE"
  return 0
}

if [ "${1:-}" = "--remove" ]; then
  remove_entries
  rm -f "$APP"
  echo "Hearsay wall display removed. It won't start at the next boot."
  exit 0
fi

if [ "$(id -u)" -eq 0 ]; then
  echo "Run this as your normal desktop user, not with sudo."
  exit 1
fi

URL="${1:-}"
if [ -z "$URL" ]; then
  echo "Paste your Hearsay wall display link (Settings > Wall display > Copy wall display link):"
  read -r URL
fi
case "$URL" in
  http://*|https://*) ;;
  *) echo "That doesn't look like a web link: $URL"; exit 1 ;;
esac
case "$URL" in
  *kiosk=1*) ;;
  *\?*) URL="$URL&kiosk=1" ;;
  *) URL="$URL?kiosk=1" ;;
esac

BROWSER="$(command -v chromium-browser || command -v chromium || true)"
if [ -z "$BROWSER" ]; then
  echo "Installing Chromium..."
  sudo apt-get update
  sudo apt-get install -y chromium-browser || sudo apt-get install -y chromium
  BROWSER="$(command -v chromium-browser || command -v chromium)"
fi

mkdir -p "$(dirname "$APP")"
cat > "$APP" <<EOF
#!/bin/bash
# Started at login by the Hearsay wall display setup.
# Wait (up to a minute) for the network so the first load doesn't fail.
for i in \$(seq 1 30); do
  curl -s -o /dev/null --max-time 3 https://db1.wspr.live/ && break
  sleep 2
done
# Clear Chromium's "didn't shut down correctly" flag after a power cut.
PREFS="\$HOME/.config/hearsay-kiosk/Default/Preferences"
[ -f "\$PREFS" ] && sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"Crashed"/"exit_type":"Normal"/' "\$PREFS"
exec "$BROWSER" --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble \\
  --password-store=basic --check-for-update-interval=31536000 --ozone-platform-hint=auto \\
  --user-data-dir="\$HOME/.config/hearsay-kiosk" "$URL"
EOF
chmod +x "$APP"

# Start at login. Raspberry Pi OS has used three desktops; set up whichever this Pi runs.
remove_entries
if pgrep -x labwc >/dev/null || [ -d "$HOME/.config/labwc" ]; then
  mkdir -p "$(dirname "$LABWC")"
  echo "$APP &  $MARK" >> "$LABWC"
  WHERE="labwc autostart"
elif pgrep -x wayfire >/dev/null || [ -f "$WAYFIRE" ]; then
  grep -q '^\[autostart\]' "$WAYFIRE" 2>/dev/null || printf '\n[autostart]\n' >> "$WAYFIRE"
  sed -i "/^\[autostart\]/a hearsay = $APP  $MARK" "$WAYFIRE"
  WHERE="Wayfire autostart"
else
  mkdir -p "$(dirname "$XDG")"
  cat > "$XDG" <<EOF
[Desktop Entry]
Type=Application
Name=Hearsay wall display
Exec=$APP
X-GNOME-Autostart-enabled=true
EOF
  WHERE="desktop autostart"
fi

# Keep the screen on.
if command -v raspi-config >/dev/null; then
  sudo raspi-config nonint do_blanking 1 || true
fi

echo
echo "Done. Hearsay will open full screen at the next login ($WHERE)."
echo "Link: $URL"
echo "Start it now with:  $APP &"
echo "To undo:            bash $0 --remove"
