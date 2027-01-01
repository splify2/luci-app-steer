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
            # Владелец всех файлов — root: иначе на роутере они nobody, и rpcd не видит steer-ui.
            "$apk" adbdump "$artifact" > "$tmp/adb.txt"
            if grep -E '^ +(user|group): ' "$tmp/adb.txt" | grep -v ': root$' > "$tmp/owners"; [[ -s $tmp/owners ]]; then
                echo 'apk: в пакете есть файлы не root' >&2; exit 1
            fi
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
    grep -Fq "sed -i '/# steer-ui-warp-zm\$/d' /etc/crontabs/root" "$tmp/postrm"
    grep -Fxq '/usr/libexec/steer-ui-sub-cron install || exit 1' "$tmp/postinst"
    block() { awk -v want="$1" '$0 == "(" { n++; on = (n == want); next } $0 == ")" && on { on = 0; next } on' "$tmp/postrm"; }
    diff -u <(block 1) <(tail -n +2 "$payload/usr/libexec/steer-ui-sub-cron")
    diff -u <(block 2) <(tail -n +2 "$payload/usr/libexec/steer-ui-mobile-host")
    diff -u <(block 3) <(tail -n +2 "$payload/usr/libexec/steer-ui-zapret2-cron")
    diff -u <(block 4) <(tail -n +2 "$payload/usr/libexec/steer-ui-notify-cron")
    diff -u <(awk '{ a[NR] = $0 } $0 == ")" { last = NR } END { for (i = last + 1; i <= NR; i++) print a[i] }' "$tmp/postrm") <(tail -n +2 "$payload/usr/libexec/steer-ui-fw-zone")
    grep -Fxq '/usr/libexec/steer-ui-mobile-host install || true' "$tmp/postinst"
    grep -Fxq '/etc/init.d/steer-ui-xdns start || true' "$tmp/postinst"
    [[ $(readlink "$payload/etc/rc.d/S96steer-ui-xdns") == ../init.d/steer-ui-xdns ]] && test -x "$payload/etc/init.d/steer-ui-xdns"
    [[ $(readlink "$payload/etc/rc.d/S99steer-ui-firewall") == ../init.d/steer-ui-firewall ]]
    for exe in etc/init.d/steer-ui-firewall usr/libexec/steer-ui-{awg,core}-install usr/libexec/steer-ui-update usr/libexec/steer-ui-fw-{zone,sync} usr/libexec/steer-ui-sub-{refresh,cron} usr/libexec/steer-ui-mobile-host usr/libexec/steer-ui-zapret2{,-check,-cron} usr/libexec/steer-ui-notify{,-cron}; do test -x "$payload/$exe"; done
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
assert acl['read'] == {'ubus': {'steer-ui': ['state', 'home_url', 'takeover_scan', 'zm_migrate_scan', 'zm_migrate_preview', 'live', 'diag', 'nodes', 'node_settings', 'subs', 'explain', 'dns_log', 'catalog', 'catalog_index', 'list_view', 'plugin_status', 'plugin_job', 'awg_status', 'warp_zm_status', 'spec_history', 'spec_history_get', 'core_status', 'update_status', 'xsteer_pending', 'xsteer_status', 'xsteer_nodes', 'xsteer_sub_status', 'dns_map', 'awg_options', 'zapret2_status', 'zapret2_results', 'zapret2_log', 'zapret2_latest', 'zapret2_exclude', 'zapret2_remove_info', 'remote_status', 'remote_journal', 'node_ping']}}
assert acl['write'] == {'ubus': {'steer-ui': ['apply', 'plugin_install', 'plugin_remove', 'plugin_update', 'plugin_migrate', 'fetch_lists', 'lists_source', 'sub_set', 'sub_refresh', 'engine', 'select', 'awg_install', 'warp_zm', 'core_install', 'update_run', 'takeover_apply', 'takeover_reset', 'zm_migrate_apply', 'zm_migrate_undo', 'xsteer_import', 'xsteer_enroll', 'xsteer_select', 'xsteer_probe', 'xsteer_rebuild', 'xsteer_cleanup', 'xsteer_sub_import', 'xsteer_sub_reenroll', 'amnezia_preview', 'amnezia_import', 'amnezia_cleanup', 'zapret2_test', 'zapret2_stop', 'zapret2_apply', 'zapret2_auto', 'zapret2_install', 'zapret2_clear', 'zapret2_game', 'zapret2_discord', 'zapret2_service', 'zapret2_exclude_set', 'zapret2_conf', 'zapret2_remove', 'remote_set', 'remote_pair', 'remote_confirm', 'remote_cancel', 'remote_revoke']}}
# Роли удалённого доступа: только steer-ui, без remote_* и без записи у «смотреть».
for role in ('view', 'full'):
    g = json.loads((share / f'rpcd/acl.d/steer-remote-{role}.json').read_text())
    assert set(g) == {f'steer-remote-{role}'}
    g = g[f'steer-remote-{role}']
    names = [m for k in ('read', 'write') for m in g.get(k, {}).get('ubus', {}).get('steer-ui', [])]
    assert set(k for k2 in ('read', 'write') for k in g.get(k2, {}).get('ubus', {})) <= {'steer-ui'}
    assert names and not any(m.startswith('remote_') for m in names), role
    assert role == 'full' or ('write' not in g and 'dns_log' not in names and 'subs' not in names)
    # «Полный» — всё, что у панели в LuCI, кроме remote_*: новый метод панели не теряется у удалённой роли.
    # push_set есть только у удалённых ролей: dev подставляет помощник, в LuCI метода нет.
    assert 'push_set' in names, role
    assert role != 'full' or all(set(g[k]['ubus']['steer-ui']) == {m for m in acl[k]['ubus']['steer-ui'] if not m.startswith('remote_') and m != 'takeover_reset'} | ({'push_set'} if k == 'read' else set()) for k in ('read', 'write')), role
menu = json.loads((share / 'luci/menu.d/luci-app-steer.json').read_text())
assert menu['admin/services/steer']['depends']['acl'] == ['luci-app-steer']
PY
    if command -v "${UCODE:-ucode}" >/dev/null; then
        # Inspect the object rpcd would register without starting rpcd or contacting a router.
        "${UCODE:-ucode}" -L "$payload/usr/share/ucode" -e '
            const methods=loadfile(ARGV[0])()["steer-ui"];
            assert(join(",",keys(methods.dns_map.args))=="name,ip,channel,limit,cursor");
            assert(join(",",keys(methods.awg_options.args))=="out,draft");
            assert(join(",",keys(methods.amnezia_preview.args))=="data");
            assert(join(",",keys(methods.amnezia_import.args))=="data,drafts");
            assert(type(methods.amnezia_cleanup.args.drafts)=="array");
            assert(join(",",keys(methods.xsteer_import.args))=="out,data,pin,draft");
            assert(join(",",keys(methods.xsteer_enroll.args))=="out,draft");
            assert(join(",",keys(methods.xsteer_rebuild.args))=="out,rev");
            assert(type(methods.xsteer_cleanup.args.drafts)=="array");
            assert(join(",",keys(methods.xsteer_select.args))=="out,choice,rev");
            assert(!length(keys(methods.xsteer_pending.args)));
            for (let method in ["xsteer_status","xsteer_nodes","xsteer_probe","xsteer_enroll"])
                assert(methods[method].args.out==="");
            for (let method in ["amnezia_preview","amnezia_import","amnezia_cleanup","xsteer_import","xsteer_enroll","xsteer_select","xsteer_probe","xsteer_rebuild","xsteer_cleanup"])
                assert(methods[method].call({args:{},info:{acl:{user:"nobody"}}}).code=="auth");
            assert(methods.node_settings.args.out==="" && methods.plugin_update.args.id==="");
            for (let method in ["plugin_update", "plugin_migrate"])
                assert(methods[method].call({args:{},info:{acl:{user:"nobody"}}}).code=="auth");
            assert(methods.update_status.args.force===false && type(methods.update_status.call)=="function");
            assert(length(keys(methods.update_run.args))==1 && methods.update_run.args.target==="");
            assert(methods.update_run.call({args:{target:"ui"},info:{acl:{user:"nobody"}}}).code=="auth");
            for (let method in ["zm_migrate_apply", "zm_migrate_undo", "takeover_reset"]) {
                assert(methods[method].args.confirm===false);
                assert(methods[method].call({args:{confirm:true},info:{acl:{user:"nobody"}}}).code=="auth");
            }
            assert(join(",",keys(methods.zapret2_test.args))=="mode,extra,domains,custom" && type(methods.zapret2_test.args.domains)=="array");
            assert(join(",",keys(methods.zapret2_auto.args))=="time,mode,youtube,nochange,run");
            for (let method in ["zapret2_test","zapret2_stop","zapret2_apply","zapret2_auto","zapret2_install","zapret2_clear","zapret2_game","zapret2_discord","zapret2_service","zapret2_exclude_set","zapret2_conf","zapret2_remove"])
                assert(methods[method].call({args:{},info:{acl:{user:"nobody"}}}).code=="auth");
            assert(!length(keys(methods.remote_pair.args)));
            assert(join(",",keys(methods.remote_confirm.args))=="id,sas,role,days,name");
            for (let method in ["remote_set","remote_pair","remote_confirm","remote_cancel","remote_revoke"])
                assert(methods[method].call({args:{},info:{acl:{user:"nobody"}}}).code=="auth");
            print("ubus update/migration signatures and write guards: OK\n");
        ' "$payload/usr/share/rpcd/ucode/steer-ui.uc"
        # Мост LuCI передаёт только перечисленные аргументы: они должны совпадать с сигнатурой rpcd.
        "${UCODE:-ucode}" -L "$payload/usr/share/ucode" -e '
            import {readfile} from "fs";
            const methods=loadfile(ARGV[0])()["steer-ui"], js=readfile(ARGV[1]);
            let n=0;
            for (let m in match(js,/\b([a-z0-9_]+): \[([^\]]*)\]/g) ?? []) {
                if (!methods[m[1]]) continue;
                const luci=join(",",map(match(m[2],/[a-z0-9_]+/g) ?? [],x=>x[0])), rpcd=join(",",keys(methods[m[1]].args));
                if (luci!=rpcd) die(m[1]+": LuCI ["+luci+"] != rpcd ["+rpcd+"]");
                n++;
            }
            assert(n>50);
            print("LuCI bridge args match rpcd signatures ("+n+"): OK\n");
        ' "$payload/usr/share/rpcd/ucode/steer-ui.uc" "$payload/www/luci-static/resources/view/steer/index.js"
    fi
    if [[ $i == 1 ]]; then first=$payload; else diff -r "$first" "$payload"; fi
    printf '%s: %s bytes, payload verified\n' "${artifact##*/}" "$(stat -c %s "$artifact")"
done
