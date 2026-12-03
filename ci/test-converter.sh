#!/usr/bin/env bash
# This deliberately captures the known 2.3.0-era behavior; do not use convert to write.
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
steer=${STEER:-steer}
fixture=$repo/tests/fixtures/convert-lossy.yaml
before=$(sha256sum "$fixture")
"$steer" spec convert --json --spec "$fixture" | python3 -c '
import json, sys
x = json.load(sys.stdin)
assert x["version"] == 2
assert "enabled" not in x["rules"][0]
assert x["rules"][0]["resolve"] == "realip"
assert x["rules"][1]["enabled"] is False
print("Observed lossy convert (enabled: true, global dns.mode); preview only")'
[[ $before == "$(sha256sum "$fixture")" ]]
