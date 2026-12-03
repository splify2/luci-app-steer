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

# apk must run before CONTROL is added to the shared staging tree.
if [[ "$format" != ipk ]]; then
    apk=${APK:-apk}
    if [[ -z ${APK:-} ]] && ! { "$apk" --version 2>/dev/null | grep -q '^apk-tools 3\.'; }; then
        apk=$repo/build/apk
        if [[ ! -x $apk ]]; then
            [[ $(uname -s):$(uname -m) == Linux:x86_64 ]] || { echo 'Set APK=/path/to/apk-tools-v3' >&2; exit 1; }
            fetch https://dl-cdn.alpinelinux.org/alpine/v3.23/main/x86_64/apk-tools-static-3.0.11-r0.apk \
                2f09bd13af3e6c215ec26c4520b38c33013a5700a0e99a6d6625f9a1a3722a8e "$tmp/apk.pkg"
            tar --warning=no-unknown-keyword -xOf "$tmp/apk.pkg" sbin/apk.static > "$tmp/apk"
            install -Dm755 "$tmp/apk" "$apk"
        fi
    fi
    "$apk" --version | grep -q '^apk-tools 3\.' || { echo 'APK v3 required: set APK=/path/to/apk' >&2; exit 1; }
    find "$payload" -exec touch -h -d "@$SOURCE_DATE_EPOCH" {} +
    filename="$STEER_NAME-$version.apk"
    sign=()
    if [[ -n ${APK_SIGN_KEY:-} ]]; then sign=(--sign-key "$APK_SIGN_KEY"); fi
    "${owner[@]}" "$apk" mkpkg --info "name:$STEER_NAME" --info "version:$version" --info arch:noarch \
        --info "license:$STEER_LICENSE" --info 'description:Read-only Steer rules, output status and diagnostics for LuCI.' \
        --info "depends:$STEER_DEPENDS" --files "$payload" --output "$tmp/$filename" "${sign[@]}"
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
    cat > "$payload/CONTROL/control" <<META
Package: $STEER_NAME
Version: $version
Architecture: all
Depends: ${STEER_DEPENDS// /, }
Section: luci
License: $STEER_LICENSE
Installed-Size: 0
Description: Read-only Steer rules, output status and diagnostics for LuCI.
META
    # Keep root ownership in the archive when building as an ordinary user.
    "${owner[@]}" sh -ec 'chown -R 0:0 "$2"; exec "$1" "$2" "$3"' sh "$ipkg" "$payload" "$tmp" >&2
    filename="${STEER_NAME}_${version}_all.ipk"
    mv "$tmp/$filename" "$out/$filename"
    printf '%s\n' "$out/$filename"
fi
