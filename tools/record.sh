#!/bin/sh
# Film shots of the game (src/record/shots.js) into recordings/review/.
#
#   npm run record -- kraken way-out      some of them
#   npm run record                        all of them
#
# The dev server has to be running (npm run dev). The game is opened in a
# Chrome nobody sees, one shot at a time; each takes a few minutes, since
# every frame is drawn and saved in turn.
set -e
cd "$(dirname "$0")/.."
CHROME=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
URL=${URL:-http://localhost:5173}
SHOTS="$*"
[ -n "$SHOTS" ] || SHOTS=$(grep -oE "^  '?[a-z-]+'?: (island\(|\{)" src/record/shots.js | sed -E "s/^  '?([a-z-]+).*/\1/")
mkdir -p recordings/review
for shot in $SHOTS; do
  out=recordings/review/$shot.mp4
  rm -f "$out"
  profile=$(mktemp -d)
  echo "filming $shot..."
  "$CHROME" --headless=new --use-angle=metal --mute-audio --force-device-scale-factor=2 --window-size=1320,960 \
    --user-data-dir="$profile" --no-first-run "$URL/?record=$shot" >/dev/null 2>&1 &
  pid=$!
  waited=0
  while [ ! -f "$out" ] && [ $waited -lt 1500 ]; do sleep 2; waited=$((waited + 2)); done
  kill $pid 2>/dev/null || true
  wait $pid 2>/dev/null || true
  rm -rf "$profile"
  if [ -f "$out" ]; then echo "  $out ($(ffprobe -v error -show_entries format=duration -of csv=p=0 "$out" | cut -d. -f1) s)"; else echo "  $shot did not finish"; fi
done
