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
            tar -xOf "$outer/control.tar.gz" ./postrm > "$tmp/postrm"
            tar -xOf "$outer/control.tar.gz" ./prerm | cmp - "$tmp/postrm"
            tar -xOf "$outer/control.tar.gz" ./postinst > "$tmp/postinst"
            dependencies=$(sed -n 's/^Depends: //p' "$tmp/control" | tr -d ' ' | tr , '\n')
            ;;
        *.apk)
            apk=${APK:-apk}
            if [[ -z ${APK:-} && -x $repo/build/apk ]]; then apk=$repo/build/apk; fi
            "$apk" --allow-untrusted extract --destination "$payload" "$artifact"
            "$apk" adbdump --format json "$artifact" > "$tmp/adb"
            dependencies=$(python3 - "$tmp/adb" "$STEER_NAME" "$base-r$STEER_RELEASE" "$tmp" <<'PY'
import json, sys
from pathlib import Path
a = json.load(open(sys.argv[1])); p = a['info']; scripts = a['scripts']
assert scripts['post-install'] == scripts['post-upgrade'] and scripts['pre-deinstall'] == scripts['post-deinstall']
for hook, key in [('postrm', 'post-deinstall'), ('postinst', 'post-install')]:
    (Path(sys.argv[4]) / hook).write_text(scripts[key])
assert p['name'] == sys.argv[2] and p['version'] == sys.argv[3] and p['arch'] == 'noarch', p
print('\n'.join(p['depends']))
PY
)
            ;;
        *) echo "Unknown package: $artifact" >&2; exit 2;;
    esac
    grep -Fxq '/etc/init.d/steer-ui-firewall start' "$tmp/postinst"
    grep -Fxq 'set -- remove' "$tmp/postrm"
    grep -Fxq '/usr/libexec/steer-ui-sub-cron install || exit 1' "$tmp/postinst"
    diff -u <(sed -n '/^($/,/^)$/{ /^($/d; /^)$/d; p; }' "$tmp/postrm") <(tail -n +2 "$payload/usr/libexec/steer-ui-sub-cron")
    diff -u <(sed '1,/^)$/d; /^set -- remove$/d' "$tmp/postrm") <(tail -n +2 "$payload/usr/libexec/steer-ui-fw-zone")
    [[ $(readlink "$payload/etc/rc.d/S99steer-ui-firewall") == ../init.d/steer-ui-firewall ]]
    for exe in etc/init.d/steer-ui-firewall usr/libexec/steer-ui-{awg,core}-install usr/libexec/steer-ui-update usr/libexec/steer-ui-fw-{zone,sync} usr/libexec/steer-ui-sub-{refresh,cron}; do test -x "$payload/$exe"; done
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
assert set(groups) == {'luci-app-steer'}
assert acl['read'] == {'ubus': {'steer-ui': ['state', 'zm_migrate_scan', 'zm_migrate_preview', 'live', 'diag', 'nodes', 'node_settings', 'subs', 'explain', 'dns_log', 'catalog', 'plugin_get', 'plugin_status', 'plugin_job', 'warp', 'recheck_status', 'recheck_catalog', 'awg_status', 'core_status', 'update_status']}}
assert acl['write'] == {'ubus': {'steer-ui': ['apply', 'warp', 'plugin_set', 'plugin_install', 'plugin_remove', 'plugin_update', 'plugin_migrate', 'fetch_lists', 'sub_set', 'sub_refresh', 'engine', 'select', 'recheck_set', 'recheck_forget', 'awg_install', 'core_install', 'update_run', 'zm_migrate_apply', 'zm_migrate_undo']}}
menu = json.loads((share / 'luci/menu.d/luci-app-steer.json').read_text())
assert menu['admin/services/steer']['depends']['acl'] == ['luci-app-steer']
PY
    if command -v "${UCODE:-ucode}" >/dev/null; then
        # Inspect the object rpcd would register without starting rpcd or contacting a router.
        "${UCODE:-ucode}" -L "$payload/usr/share/ucode" -e '
            const methods=loadfile(ARGV[0])()["steer-ui"];
            assert(methods.node_settings.args.out==="" && methods.plugin_update.args.id==="");
            for (let method in ["plugin_update", "plugin_migrate"])
                assert(methods[method].call({args:{},info:{acl:{user:"nobody"}}}).code=="auth");
            assert(methods.update_status.args.force===false && type(methods.update_status.call)=="function");
            assert(length(keys(methods.update_run.args))==1 && methods.update_run.args.target==="");
            assert(methods.update_run.call({args:{target:"ui"},info:{acl:{user:"nobody"}}}).code=="auth");
            for (let method in ["zm_migrate_apply", "zm_migrate_undo"]) {
                assert(methods[method].args.confirm===false);
                assert(methods[method].call({args:{confirm:true},info:{acl:{user:"nobody"}}}).code=="auth");
            }
            print("ubus update/migration signatures and write guards: OK\n");
        ' "$payload/usr/share/rpcd/ucode/steer-ui.uc"
    fi
    if [[ $i == 1 ]]; then first=$payload; else diff -r "$first" "$payload"; fi
    printf '%s: %s bytes, payload verified\n' "${artifact##*/}" "$(stat -c %s "$artifact")"
done
