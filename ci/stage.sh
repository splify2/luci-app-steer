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
install -m 0644 "$repo/assets/catalog/search-index.json" "$out/usr/share/steer-ui/search-index.json"
cp -R "$repo/assets/catalog/lists" "$out/usr/share/steer-ui/lists" && find "$out/usr/share/steer-ui/lists" -type d -exec chmod 0755 {} + && find "$out/usr/share/steer-ui/lists" -type f -exec chmod 0644 {} +
install -m 0644 "$repo/ui/vendor/andromeda/assets/fonts/JetBrainsMono-OFL.txt" "$out/usr/share/steer-ui/JetBrainsMono-OFL.txt"
install -m 0644 "$repo/ui/src/fonts/Onest-OFL.txt" "$out/usr/share/steer-ui/Onest-OFL.txt"
install -m 0644 "$repo/ui/src/assets/flags/LICENSE.md" "$out/usr/share/steer-ui/TwemojiCountryFlags-LICENSE.md"
install -m 0644 "$repo/docs/ZapretManager-NOTICE.txt" "$out/usr/share/steer-ui/ZapretManager-NOTICE.txt"
asset_version=$(cat "$dist/app.js" "$dist/app.css" | sha256sum | cut -c1-16)
sed -i "s/@STEER_ASSET_VERSION@/$asset_version/g" "$out/www/luci-static/resources/view/steer/index.js" "$out/www/mobile/index.html" "$out/www/mobile/sw.js"
find "$out" -type d -exec chmod 0755 {} +
find "$out" -type f -exec chmod 0644 {} +
chmod 0755 "$out/usr/libexec/steer-ui-awg-install" "$out/usr/libexec/steer-ui-core-install" "$out/usr/libexec/steer-ui-update" "$out/etc/init.d/steer-ui-firewall" "$out/usr/libexec/steer-ui-fw-sync" "$out/usr/libexec/steer-ui-fw-zone" "$out/usr/libexec/steer-ui-sub-cron" "$out/usr/libexec/steer-ui-sub-refresh" "$out/usr/libexec/steer-ui-mobile-host" "$out/usr/libexec/steer-ui-zapret2" "$out/usr/libexec/steer-ui-zapret2-check" "$out/usr/libexec/steer-ui-zapret2-cron" "$out/usr/libexec/steer-ui-notify" "$out/usr/libexec/steer-ui-notify-cron" "$out/etc/init.d/steer-remote" "$out/etc/init.d/steer-ui-xdns" "$out/usr/libexec/steer-ui-remote-exec" "$out/usr/libexec/steer-ui-warp-zm"
