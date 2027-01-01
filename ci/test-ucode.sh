#!/usr/bin/env bash
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
: "${UCODE:=ucode}"
args=(-L "$repo/root/usr/share/ucode")
if [[ -n ${UCODE_MODULES:-} ]]; then args+=(-L "$UCODE_MODULES"); fi
# musl (OpenWrt) не компилирует повтор больше 255 в регулярке: «Invalid contents of {}». glibc такое пропускает.
if grep -rnoE '\{[0-9]*,?([0-9]{4,}|[3-9][0-9]{2}|2[6-9][0-9]|25[6-9])\}' "$repo/root" --include='*.uc'; then
    echo 'повтор {n,m} больше 255 в регулярке ucode: на роутере (musl) она не скомпилируется' >&2; exit 1
fi
work=$(mktemp -d); trap 'rm -rf -- "$work"' EXIT
export ZM_FIXTURES="$repo/tests/fixtures/zm"
export REPO="$repo" FAKE_STEER="$repo/tests/ucode/fake-steer" FAKE_CURL="$repo/tests/ucode/fake-curl"
for suite in read apply list_edit bootstrap zm_migrate plugins warp xsteer xssub amnezia dns_map select nodes profiles subs awg core update fetch zapret2 takeover adblock; do
    export FIX="$work/$suite"; mkdir -m700 "$FIX"
    if [[ $suite == amnezia && -n ${AMNEZIA_CLI:-} ]]; then
        python3 "$repo/tests/ucode/amnezia-links.py" "$FIX"
    fi
    if [[ $suite == fetch ]]; then
        for cmd in uclient-fetch wget; do ln -s "$repo/tests/ucode/fake-fetch" "$FIX/$cmd"; done
    fi
    if [[ $suite == awg || $suite == core || $suite == update ]]; then
        cmds=(apk opkg curl modprobe init)
        if [[ $suite == core ]]; then
            cmds=(apk opkg fetch init)
            touch "$FIX/control.tar.gz" "$FIX/data.tar.gz"
            tar czf "$FIX/fixture.ipk" -C "$FIX" ./control.tar.gz ./data.tar.gz
        fi
        if [[ $suite == update ]]; then
            cmds=(apk opkg fetch rpcd core-install init)
            ln -s "$repo/tests/ucode/fake-update" "$FIX/fake"
            printf '2.0\n' > "$FIX/debian-binary"
            tar czf "$FIX/data.tar.gz" -T /dev/null
            for name in valid wrong; do
                pkg=luci-app-steer; if [[ $name == wrong ]]; then pkg=other-package; fi
                printf 'Package: %s\nVersion: 0.1.0-r10\nArchitecture: all\n' "$pkg" > "$FIX/control"
                tar czf "$FIX/control.tar.gz" -C "$FIX" ./control
                tar czf "$FIX/$name.ipk" -C "$FIX" ./debian-binary ./control.tar.gz ./data.tar.gz
            done
        fi
        for cmd in "${cmds[@]}"; do ln -s "$repo/tests/ucode/fake-$suite" "$FIX/$cmd"; done
        printf '#!/bin/sh\nexec %q ' "$UCODE" > "$FIX/worker"
        printf '%q ' "${args[@]}" "$repo/tests/ucode/$suite-worker.uc" >> "$FIX/worker"
        echo '"$@"' >> "$FIX/worker"; chmod +x "$FIX/worker"
    fi
    if [[ $suite == subs ]]; then
        sed -e "s|^tab=.*|tab=$FIX/crontabs/root|" -e "s|^cron=.*|cron=$FIX/cron|" -e "s|^lock=.*|lock=$FIX/cron.lock|" \
            "$repo/root/usr/libexec/steer-ui-sub-cron" > "$FIX/cron-helper"
        printf '#!/bin/sh\ntest "$1" = restart && echo restart >> "$FIX/cron-restarts"\n' > "$FIX/cron"
        chmod +x "$FIX/cron" "$FIX/cron-helper"
    fi
    "$UCODE" "${args[@]}" "$repo/tests/ucode/$suite.uc"
done
if [[ ${UCODE_CHECK_ENTRY:-0} == 1 ]]; then
    tmp="$work/entry"
    "$UCODE" "${args[@]}" -c -o "$tmp" "$repo/root/usr/share/rpcd/ucode/steer-ui.uc"
    for installer in awg core; do "$UCODE" "${args[@]}" -c -o "$tmp" "$repo/root/usr/libexec/steer-ui-$installer-install"; done
    "$UCODE" "${args[@]}" -c -o "$tmp" "$repo/root/usr/libexec/steer-ui-update"
    "$UCODE" "${args[@]}" -c -o "$tmp" "$repo/root/usr/libexec/steer-ui-fw-sync"
    "$UCODE" "${args[@]}" -c -o "$tmp" "$repo/root/usr/libexec/steer-ui-sub-refresh"
    "$UCODE" "${args[@]}" -c -o "$tmp" "$repo/root/usr/libexec/steer-ui-zapret2"
    "$UCODE" "${args[@]}" -c -o "$tmp" "$repo/root/usr/libexec/steer-ui-adblock"
fi
