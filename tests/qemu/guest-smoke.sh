#!/bin/sh
# Run inside a disposable OpenWrt guest only. This script makes no configuration changes.
set -eu
expected=${1:-preview}
core=${2:-missing}
check() {
    out=$(ubus call steer-ui "$1" "$2")
    printf '%s\n' "$out"
}
assert_json() {
    actual=$(printf '%s\n' "$1" | jsonfilter -e "$2")
    [ "$actual" = "$3" ] || { printf '%s: expected %s, got %s\n' "$2" "$3" "$actual" >&2; exit 1; }
}
cap=$(check capabilities '{}'); echo "$cap"
assert_json "$cap" '@.mode' "$expected"
if [ "$expected" != preview ] || [ "$core" != live ]; then
    assert_json "$cap" '@.features.write' false
fi
case "$core" in
    missing) assert_json "$(check spec_get '{}')" '@.code' no_core ;;
    disk) assert_json "$(check spec_get '{}')" '@.ok' true
          assert_json "$(check status_get '{}')" '@.code' daemon_unavailable ;;
    live) check spec_get '{}'; assert_json "$(check status_get '{}')" '@.ok' true;
          # ctl syntax is `status fast`, not the standalone CLI's `status --fast`.
          assert_json "$(check status_get '{"fast":true}')" '@.ok' true; check diag_get '{}'; check devices_get '{}';
          check explain '{"target":"192.0.2.4"}' ;;
    *) exit 2 ;;
esac
assert_json "$(check explain '{"target":"not valid"}')" '@.code' invalid_args
for method in save_apply source_prepare warp_action tgws_settings_save recheck_enable; do
    if ubus call steer-ui "$method" '{}' >/dev/null 2>&1; then echo "Unexpected mutation: $method" >&2; exit 1; fi
done
for f in app.js app.css; do test -s "/www/luci-static/resources/steer-ui/$f"; done
printf 'Steer UI guest smoke: OK\n'
