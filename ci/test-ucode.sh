#!/usr/bin/env bash
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
: "${UCODE:=ucode}"
args=(-L "$repo/root/usr/share/ucode")
if [[ -n ${UCODE_MODULES:-} ]]; then args+=(-L "$UCODE_MODULES"); fi
work=$(mktemp -d); trap 'rm -rf -- "$work"' EXIT
export FAKE_STEER="$repo/tests/ucode/fake-steer" FAKE_CURL="$repo/tests/ucode/fake-curl"
for suite in read apply plugins select nodes recheck; do
    export FIX="$work/$suite"; mkdir -m700 "$FIX"
    "$UCODE" "${args[@]}" "$repo/tests/ucode/$suite.uc"
done
if [[ ${UCODE_CHECK_ENTRY:-0} == 1 ]]; then
    tmp="$work/entry"
    "$UCODE" "${args[@]}" -c -o "$tmp" "$repo/root/usr/share/rpcd/ucode/steer-ui.uc"
    "$UCODE" "${args[@]}" -c -o "$tmp" "$repo/root/usr/libexec/steer-ui-fw-sync"
fi
