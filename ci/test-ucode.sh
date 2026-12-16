#!/usr/bin/env bash
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
: "${UCODE:=ucode}"
args=(-L "$repo/root/usr/share/ucode")
if [[ -n ${UCODE_MODULES:-} ]]; then args+=(-L "$UCODE_MODULES"); fi
"$UCODE" "${args[@]}" "$repo/tests/ucode/read.uc"
if [[ ${UCODE_CHECK_ENTRY:-0} == 1 ]]; then
    tmp=$(mktemp); trap 'rm -f -- "$tmp"' EXIT
    "$UCODE" "${args[@]}" -c -o "$tmp" "$repo/root/usr/share/rpcd/ucode/steer-ui.uc"
fi
