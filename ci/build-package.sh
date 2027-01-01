#!/usr/bin/env bash
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
# shellcheck source=package.conf
source "$repo/ci/package.conf"
format=${1:-}
case "$format" in ipk|apk|all) ;; *) echo 'Usage: ci/build-package.sh {ipk|apk|all} [output-directory]' >&2; exit 2 ;; esac
out=${2:-$repo/build/packages}
mkdir -p "$out"; out=$(cd -- "$out" && pwd)
version=$(cat "$repo/VERSION")-r$STEER_RELEASE
tmp=$(mktemp -d); trap 'rm -rf -- "$tmp"' EXIT
export SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-0}
owner=()
if [[ $(id -u) != 0 ]]; then owner=(fakeroot); fi
if [[ -z ${STEER_UI_DIST:-} ]]; then
    (cd "$repo/ui" && export npm_config_cache=${npm_config_cache:-$repo/build/npm-cache} && npm ci && npm run build)
fi
payload=$tmp/payload
"$repo/ci/stage.sh" "$payload" "${STEER_UI_DIST:-$repo/ui/dist}"

fetch() {
    local url=$1 digest=$2 path=$3
    if command -v curl >/dev/null; then curl -fsSL --retry 3 "$url" -o "$path"
    else wget -qO "$path" "$url"; fi
    echo "$digest  $path" | sha256sum --status -c - || { echo "Bad checksum: $url" >&2; exit 1; }
}

cat > "$tmp/postinst" <<'HOOK'
#!/bin/sh
[ -z "${IPKG_INSTROOT:-}" ] || exit 0
/usr/libexec/steer-ui-sub-cron install || exit 1
/etc/init.d/steer-ui-firewall start
/etc/init.d/steer-ui-xdns start || true
/usr/libexec/steer-ui-mobile-host install || true
# До 0.3.0 в панели был удалённый доступ: его служба и строка cron переживают обновление, файлы уже удалены.
ubus call service delete '{"name":"steer-remote"}' >/dev/null 2>&1 || true
rm -f /etc/rc.d/K10steer-remote /etc/rc.d/S99steer-remote
if grep -qF '# steer-ui-notify' /etc/crontabs/root 2>/dev/null; then
    sed -i '/# steer-ui-notify$/d' /etc/crontabs/root; /etc/init.d/cron restart >/dev/null 2>&1 || true
fi
# Новые методы панели видны только после перезапуска rpcd, новые файлы LuCI — после сброса кэша.
# С задержкой и в фоне: при обновлении из самой панели установщик запущен из-под rpcd.
rm -f /tmp/luci-indexcache* 2>/dev/null; rm -rf /tmp/luci-modulecache 2>/dev/null
( sleep 3; /etc/init.d/rpcd reload ) </dev/null >/dev/null 2>&1 &
HOOK
# apk only calls post-deinstall on removal; opkg also calls postrm on upgrade.
{ cat <<'HOOK'
#!/bin/sh
[ -z "${IPKG_INSTROOT:-}" ] && [ "${PKG_UPGRADE:-0}" != 1 ] && [ "${1:-}" != upgrade ] || exit 0
set -e
set -- remove
(
HOOK
  tail -n +2 "$payload/usr/libexec/steer-ui-sub-cron"
  echo ')'
  echo '('
  tail -n +2 "$payload/usr/libexec/steer-ui-mobile-host"
  echo ')'
  echo '('
  tail -n +2 "$payload/usr/libexec/steer-ui-zapret2-cron"
  echo ')'
  echo '('
  echo "ubus call service delete '{\"name\":\"steer-ui-xdns\"}' >/dev/null 2>&1 || true"
  # Автопочинка WARP (steer-ui-warp-zm autofix): строка cron уходит вместе с пакетом.
  echo "[ -f /etc/crontabs/root ] && grep -qF '# steer-ui-warp-zm' /etc/crontabs/root && sed -i '/# steer-ui-warp-zm\$/d' /etc/crontabs/root && { /etc/init.d/cron restart >/dev/null 2>&1 || true; } || true"
  echo ')'
  tail -n +2 "$payload/usr/libexec/steer-ui-fw-zone"
} > "$tmp/postrm"
chmod 0755 "$tmp/postinst" "$tmp/postrm"

# apk must run before CONTROL is added to the shared staging tree.
if [[ "$format" != ipk ]]; then
    apk=${APK:-apk}
    if [[ -z ${APK:-} ]] && ! { "$apk" --version 2>/dev/null | grep -q '^apk-tools 3\.'; }; then
        apk=$repo/build/apk
        if [[ ! -x $apk ]]; then
            [[ $(uname -s):$(uname -m) == Linux:x86_64 ]] || { echo 'Set APK=/path/to/apk-tools-v3' >&2; exit 1; }
            fetch https://dl-cdn.alpinelinux.org/alpine/v3.23/main/x86_64/apk-tools-static-3.0.15-r0.apk \
                3c82b5702b799eae126d4d4f5a794fa46e17d98d35512ef19f104593102994ca "$tmp/apk.pkg"
            tar --warning=no-unknown-keyword -xOf "$tmp/apk.pkg" sbin/apk.static > "$tmp/apk"
            install -Dm755 "$tmp/apk" "$apk"
        fi
    fi
    "$apk" --version | grep -q '^apk-tools 3\.' || { echo 'APK v3 required: set APK=/path/to/apk' >&2; exit 1; }
    find "$payload" -exec touch -h -d "@$SOURCE_DATE_EPOCH" {} +
    filename="$STEER_NAME-$version.apk"
    sign=()
    if [[ -n ${APK_SIGN_KEY:-} ]]; then sign=(--sign-key "$APK_SIGN_KEY"); fi
    # apk-tools v3 — статический бинарник: fakeroot (LD_PRELOAD) на него не действует, и без root владельцем
    # файлов в пакете записывался пользователь сборки — на роутере это nobody. Без root: своё пространство
    # имён пользователей (unshare -r, сборщик там uid 0), а где оно запрещено (раннеры Ubuntu 24.04,
    # AppArmor) — копия дерева с владельцем root и mkpkg через sudo -n. APK_ROOT=sudo выбирает sudo сразу.
    apk_run=() apk_files=$payload
    if [[ $(id -u) != 0 ]]; then
        if [[ ${APK_ROOT:-} != sudo ]] && unshare -r true 2>/dev/null; then
            apk_run=(unshare -r)
        elif sudo -n true 2>/dev/null; then
            apk_files=$tmp/apk-root apk_run=(sudo -n)
            sudo -n cp -a "$payload" "$apk_files" && sudo -n chown -R 0:0 "$apk_files"
        else
            echo 'apk: без root нужен unshare -r или sudo -n, иначе владелец файлов в пакете — не root' >&2; exit 1
        fi
    fi
    "${apk_run[@]}" "$apk" mkpkg --info "name:$STEER_NAME" --info "version:$version" --info arch:noarch \
        --info "license:$STEER_LICENSE" --info 'description:Steer rules, output status and diagnostics for LuCI.' \
        --info "depends:$STEER_DEPENDS" --script "post-install:$tmp/postinst" --script "post-upgrade:$tmp/postinst" \
        --script "pre-deinstall:$tmp/postrm" --script "post-deinstall:$tmp/postrm" \
        --files "$apk_files" --output "$tmp/$filename" "${sign[@]}"
    if [[ $apk_files != "$payload" ]]; then
        sudo -n chown "$(id -u):$(id -g)" "$tmp/$filename"; sudo -n rm -rf -- "$apk_files"
    fi
    mv "$tmp/$filename" "$out/$filename"
    printf '%s\n' "$out/$filename"
fi
if [[ "$format" != apk ]]; then
    ipkg=$repo/build/ipkg-build
    if [[ ! -x $ipkg ]]; then
        fetch https://raw.githubusercontent.com/openwrt/openwrt/28cf53e6bd9bb68958aae7958e7950d967f02b46/scripts/ipkg-build \
            aaec7d5798f7463d4f50b91918ae1dc41845633f0e9eb05aa770f3dda5c510ed "$tmp/ipkg-build"
        install -Dm755 "$tmp/ipkg-build" "$ipkg"
    fi
    mkdir "$payload/CONTROL"
    cp "$tmp/postinst" "$tmp/postrm" "$payload/CONTROL/"
    cp "$tmp/postrm" "$payload/CONTROL/prerm"
    cat > "$payload/CONTROL/control" <<META
Package: $STEER_NAME
Version: $version
Architecture: all
Depends: ${STEER_DEPENDS// /, }
Section: luci
License: $STEER_LICENSE
Installed-Size: 0
Description: Steer rules, output status and diagnostics for LuCI.
META
    # Keep root ownership in the archive when building as an ordinary user.
    "${owner[@]}" sh -ec 'chown -R 0:0 "$2"; exec "$1" "$2" "$3"' sh "$ipkg" "$payload" "$tmp" >&2
    filename="${STEER_NAME}_${version}_all.ipk"
    mv "$tmp/$filename" "$out/$filename"
    printf '%s\n' "$out/$filename"
fi
