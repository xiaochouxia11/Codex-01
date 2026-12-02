#!/usr/bin/env bash

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
server="$repo_root/tests/mcp_server.py"

# Cargo reports the executable's full path, including custom target directories.
build_demo_binary() {
    cargo build --manifest-path "$repo_root/Cargo.toml" --locked -p "$1" --bin "$1" \
        --message-format=json-render-diagnostics | python3 -c '
import json, sys

for line in sys.stdin:
    artifact = json.loads(line)
    if artifact.get("executable") and artifact["target"]["name"] == sys.argv[1]:
        print(artifact["executable"])
' "$1"
}
