#!/usr/bin/env bash
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
: "${1:?Usage: stage.sh NEW_PAYLOAD_DIR [UI_DIST]}"
out=$1
dist=${2:-$repo/ui/dist}
for f in app.js app.css; do test -s "$dist/$f" || { echo "Missing $dist/$f: build ui first" >&2; exit 1; }; done
# Callers must provide an empty/new directory.
mkdir -p "$out"
if [[ -n $(ls -A -- "$out") ]]; then echo "Payload directory is not empty: $out" >&2; exit 1; fi
cp -R "$repo/root/." "$out/"
cp -R "$repo/htdocs/." "$out/www/"
static="$out/www/luci-static/resources/steer-ui"
install -d "$static" "$out/usr/share/steer-ui"
install -m 0644 "$dist/app.js" "$dist/app.css" "$static/"
install -m 0644 "$repo/assets/catalog/index.json" "$out/usr/share/steer-ui/catalog.json"
install -m 0644 "$repo/ui/vendor/andromeda/assets/fonts/JetBrainsMono-OFL.txt" "$out/usr/share/steer-ui/JetBrainsMono-OFL.txt"
install -m 0644 "$repo/ui/src/fonts/Onest-OFL.txt" "$out/usr/share/steer-ui/Onest-OFL.txt"
asset_version=$(cat "$dist/app.js" "$dist/app.css" | sha256sum | cut -c1-16)
sed -i "s/@STEER_ASSET_VERSION@/$asset_version/g" "$out/www/luci-static/resources/view/steer/index.js"
find "$out" -type d -exec chmod 0755 {} +
find "$out" -type f -exec chmod 0644 {} +
