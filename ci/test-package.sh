#!/usr/bin/env bash
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
source "$repo/ci/package.conf"
if [[ $# == 0 ]]; then echo 'Usage: test-package.sh PACKAGE...'; exit 2; fi
tmp=$(mktemp -d); trap 'rm -rf -- "$tmp"' EXIT
export LC_ALL=C
base=$(cat "$repo/VERSION")
for artifact in "$@"; do
    i=${i:-0}; i=$((i + 1)); payload=$tmp/payload-$i; mkdir "$payload"
    case "$artifact" in
        *.ipk)
            outer=$tmp/ipk-$i; mkdir "$outer"
            tar -xf "$artifact" -C "$outer"
            [[ $(cat "$outer/debian-binary") == 2.0 ]]
            tar -xf "$outer/data.tar.gz" -C "$payload"
            tar -xOf "$outer/control.tar.gz" ./control > "$tmp/control"
            grep -Fx "Package: $STEER_NAME" "$tmp/control"
            grep -Fx "Version: $base-r$STEER_RELEASE" "$tmp/control"
            grep -Fx 'Architecture: all' "$tmp/control"
            dependencies=$(sed -n 's/^Depends: //p' "$tmp/control" | tr -d ' ' | tr , '\n')
            ;;
        *.apk)
            apk=${APK:-apk}
            if [[ -z ${APK:-} && -x $repo/build/apk ]]; then apk=$repo/build/apk; fi
            "$apk" --allow-untrusted extract --destination "$payload" "$artifact"
            "$apk" adbdump --format json "$artifact" > "$tmp/adb"
            dependencies=$(python3 - "$tmp/adb" "$STEER_NAME" "$base-r$STEER_RELEASE" <<'PY'
import json, sys
p = json.load(open(sys.argv[1]))['info']
assert p['name'] == sys.argv[2] and p['version'] == sys.argv[3] and p['arch'] == 'noarch', p
print('\n'.join(p['depends']))
PY
)
            ;;
        *) echo "Unknown package: $artifact" >&2; exit 2;;
    esac
    for dep in $STEER_DEPENDS; do grep -Fxq "$dep" <<< "$dependencies"; done
    (cd "$payload" && find . -mindepth 1 ! -type d -printf '%P\n' | sort) > "$tmp/files"
    diff -u "$repo/tests/package-files.txt" "$tmp/files"
    if grep -qi 'splify2' "$tmp/files"; then echo 'Unexpected splify2 path' >&2; exit 1; fi
    grep -Eq "app\.js'\) \+ '\?v=[0-9a-f]{16}" "$payload/www/luci-static/resources/view/steer/index.js"
    python3 - "$payload" <<'PY'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1]); share = root / 'usr/share'
files = [p for p in root.rglob('*') if p.is_file()]
assert all(p.read_bytes()[:4] != b'\x7fELF' for p in files)
groups = json.loads((share / 'rpcd/acl.d/luci-app-steer.json').read_text())
acl = groups['luci-app-steer']
write = groups['luci-app-steer-write']
assert 'read' not in write and write['write'] == {'ubus': {'steer-ui': ['apply']}}
assert acl['write'] == {} and set(acl['read']) == {'ubus'}
assert acl['read']['ubus'] == {'steer-ui': ['capabilities','status_get','diag_get','dns_status','explain','spec_get','objects_get','devices_get','splify2_present']}
menu = json.loads((share / 'luci/menu.d/luci-app-steer.json').read_text())
assert menu['admin/services/steer']['depends']['acl'] == ['luci-app-steer']
PY
    if [[ $i == 1 ]]; then first=$payload; else diff -r "$first" "$payload"; fi
    printf '%s: %s bytes, payload verified\n' "${artifact##*/}" "$(stat -c %s "$artifact")"
done
