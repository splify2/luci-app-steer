#!/usr/bin/env bash
# Disposable x86_64 guest. Binds console HTTP and SSH to localhost only.
set -euo pipefail
release=${1:?Usage: boot.sh RELEASE NEW_DIRECTORY [HTTP_PORT] [SSH_PORT]}
dir=${2:?Missing guest directory}; http=${3:-8080}; ssh=${4:-2222}
mkdir -p "$dir"; dir=$(cd -- "$dir" && pwd)
if [[ ! -e $dir/disk.qcow2 ]]; then
    case "$release" in
        23.05.5) digest=f5c77659a33bd43cba105cf2f75e56d054fa9e0b9a73dc9f2a5bcb0e126ff7d5 ;;
        24.10.0) digest=a873d9f2e6e667d03dd06f75ed1f1b580beb7ce4337d5a44b60911a266965fb5 ;;
        25.12.0) digest=7f33f26f89a7096aa549ec45aa80e07577a3e69c725772a5fa4b8c18df38aeaa ;;
        *) echo "Unsupported lab release: $release" >&2; exit 2 ;;
    esac
    file=openwrt-$release-x86-64-generic-ext4-combined.img.gz
    image=$dir/$file
    verify() { printf '%s  %s\n' "$digest" "$1" | sha256sum --status -c -; }
    if [[ ! -f $image ]] || ! verify "$image"; then
        tmp=$(mktemp "$dir/.image.XXXXXX"); trap 'unlink "$tmp"' EXIT
        curl -fsSL --retry 3 "https://downloads.openwrt.org/releases/$release/targets/x86/64/$file" -o "$tmp"
        verify "$tmp" || { echo "Bad image checksum: $file" >&2; exit 1; }
        mv "$tmp" "$image"; trap - EXIT
    fi
    gzip -dc "$image" > "$dir/base.img"
    qemu-img create -f qcow2 -F raw -b "$dir/base.img" "$dir/disk.qcow2"
fi
# netdevs may be replaced by precreated TAPs by the stand operator (see README).
exec qemu-system-x86_64 -m 256 -display none -serial mon:stdio \
    -drive "file=$dir/disk.qcow2,format=qcow2,if=virtio" \
    -device virtio-net-pci,netdev=lan -device virtio-net-pci,netdev=wan \
    -netdev "${LAN_NETDEV:-user,id=lan,net=192.168.1.0/24,host=192.168.1.2,hostfwd=tcp:127.0.0.1:$http-192.168.1.1:80,hostfwd=tcp:127.0.0.1:$ssh-192.168.1.1:22}" \
    -netdev "${WAN_NETDEV:-user,id=wan,net=10.10.2.0/24}"
