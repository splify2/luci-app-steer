#!/usr/bin/env bash
# Build the ucode version and base libraries used by the oldest supported router.
# Linux build dependencies: gcc, cmake, make, pkg-config, libjson-c-dev, git.
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
mkdir -p "${1:-$repo/build/host-ucode}"; work=$(cd -- "${1:-$repo/build/host-ucode}" && pwd)
prefix=$work/prefix
checkout() {
    local name=$1 source=$2 rev=$3
    if [[ ! -d "$work/$name/.git" ]]; then git init -q "$work/$name"; fi
    git -C "$work/$name" fetch -q --depth 1 "$source" "$rev"
    git -C "$work/$name" checkout -q --detach FETCH_HEAD
}
checkout libubox https://github.com/openwrt/libubox.git 75a3b870cace1171faf57bd55e5a9a2f1564f757
checkout ubus https://github.com/openwrt/ubus.git f787c97b34894a38b15599886cacbca01271684f
checkout ucode https://github.com/jow-/ucode.git 1a8a0bcf725520820802ad433db22d8f64fbed6c
export PKG_CONFIG_PATH="$prefix/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
export LD_LIBRARY_PATH="$prefix/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
for name in libubox ubus ucode; do
    args=(-DBUILD_LUA=OFF)
    if [[ "$name" == ucode ]]; then args=(-DUBUS_SUPPORT=ON -DULOOP_SUPPORT=ON); fi
    cmake -S "$work/$name" -B "$work/$name-build" -DCMAKE_PREFIX_PATH="$prefix" -DCMAKE_INSTALL_PREFIX="$prefix" \
        -DCMAKE_INSTALL_RPATH="$prefix/lib" -DCMAKE_INSTALL_LIBDIR=lib "${args[@]}"
    cmake --build "$work/$name-build" --parallel "${JOBS:-2}"
    cmake --install "$work/$name-build"
done
