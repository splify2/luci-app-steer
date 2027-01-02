#!/usr/bin/env bash
# Перенос туннелей WARP из ZapretManager: настоящий uci, свои каталоги, без сети и netifd.
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
export UCI_BIN=${UCI_BIN:-$(command -v uci)}
[[ -x $UCI_BIN ]] || { echo 'Set UCI_BIN to a host uci executable' >&2; exit 1; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
export work; mkdir "$work"/{bin,config,delta,run,warp}
printf '#!/bin/sh\nexec "$UCI_BIN" -c "$work/config" -t "$work/delta" "$@"\n' > "$work/bin/uci"
for c in ifup ifdown ubus; do printf '#!/bin/sh\necho "%s $*" >> "$work/log"\n' $c > "$work/bin/$c"; done
chmod +x "$work/bin/"*; export PATH="$work/bin:$PATH"
: > "$work/proto"
# Сам подбор (up N repick) требует сети: подменяется, переписывает точку как настоящий.
cat > "$work/up" <<'SH'
#!/bin/sh
echo "up $*" >> "$work/log"
[ -n "$UP_OK" ] || { uci set network.suwarp1.awg_i1=broken; uci commit network; echo '{"ok":false,"code":"none_up"}'; exit 1; }
: > "$work/warp/up"
for n in $UP_OK; do uci set "network.suwarp${n}_peer.endpoint_host=192.0.2.$n"; echo "$n suwarp$n 192.0.2.$n 500 AMS" >> "$work/warp/up"; done
uci commit network; echo '{"ok":true,"tunnels":[]}'
SH
chmod +x "$work/up"
sed -e "s|/lib/netifd/proto/amneziawg.sh|$work/proto|g" -e "s|\"\$0\" up|\"$work/up\" up|" \
    "$repo/root/usr/libexec/steer-ui-warp-zm" > "$work/worker"
export SU_WARP_DIR="$work/warp" SU_WARP_RUN="$work/run" STEER_UI_SHARE="$repo/root/usr/share/steer-ui" UP_OK=
run() { sh "$work/worker" "$@" 2>/dev/null; }
get() { uci -q get "network.$1" || true; }
eq() { [[ "$1" == "$2" ]] || { echo "Ждали «$2», получили «$1»" >&2; exit 1; }; }
: > "$work/config/network"
for s in zmwarp zmwarp3; do
    cat >> "$work/config/network" <<UCI
config interface '$s'
    option proto 'amneziawg'
    option private_key 'key-$s='
    list addresses '172.16.0.2/32'
    list addresses '2606:4700::2/128'
    option awg_i1 '<b 0xce00> <r 2>'
config amneziawg_$s '${s}_peer'
    option public_key 'peer='
    list allowed_ips '0.0.0.0/0'
    option endpoint_host '162.159.192.1'
    option endpoint_port '2408'
UCI
done
cp "$work/config/network" "$work/before"
eq "$(run adopt_check)" '{"ok":true,"devices":["zmwarp","zmwarp3"]}'
if run adopt zmwarp2 >/dev/null; then echo 'Взял туннель, которого нет' >&2; exit 1; fi
cmp "$work/before" "$work/config/network"
eq "$(run adopt zmwarp zmwarp3)" '{"ok":true,"count":2}'
eq "$(get suwarp2.private_key)" 'key-zmwarp3='; eq "$(get suwarp2)" interface; eq "$(get suwarp2_peer)" amneziawg_suwarp2
eq "$(get suwarp1.addresses)" '172.16.0.2/32 2606:4700::2/128'; eq "$(get suwarp1.awg_i1)" '<b 0xce00> <r 2>'
eq "$(get suwarp1.auto)" ''; eq "$(get zmwarp.auto)" 0
grep -qx 'PrivateKey = key-zmwarp3=' "$work/warp/warp2.conf"; grep -qx 'Address = 172.16.0.2/32, 2606:4700::2/128' "$work/warp/warp1.conf"
eq "$(stat -c %a "$work/warp/warp1.conf")" 600
# Прежние туннели опускаются раньше, чем поднимаются новые на тех же ключах.
eq "$(grep '^if' "$work/log" | tr '\n' ';')" 'ifdown zmwarp;ifdown zmwarp3;ifup suwarp1;ifup suwarp2;'
eq "$(run adopt_check)" '{"ok":true,"devices":[]}'
# Ни одна точка не подошла: параметры ZapretManager на месте.
if run tune > "$work/out"; then echo 'Неудачный подбор назван успехом' >&2; exit 1; fi
grep -q '"code":"kept"' "$work/out"; eq "$(get suwarp1.awg_i1)" '<b 0xce00> <r 2>'
# Подошла одна: она новая, вторая с прежними параметрами.
UP_OK=1 run tune >/dev/null; eq "$(get suwarp1_peer.endpoint_host)" 192.0.2.1; eq "$(get suwarp2_peer.endpoint_host)" 162.159.192.1
grep -qx 'up up 2 repick' "$work/log"
eq "$(run release)" '{"ok":true}'
eq "$(get suwarp1)$(get suwarp2_peer)$(get zmwarp.auto)" ''; eq "$(get zmwarp.private_key)" 'key-zmwarp='
eq "$(ls "$work/warp")" ''
echo 'WARP adopt: ключи, порядок, подбор с откатом и возврат: OK'
