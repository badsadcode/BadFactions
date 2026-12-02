#!/usr/bin/env bash
# Compile BadBuilding (vendor/BadBuilding, a git submodule) to WebAssembly and copy the result into
# public/badbuilding/ so the game can generate real buildings in the browser.
#
#   git submodule update --init vendor/BadBuilding
#   tools/build_badbuilding.sh
#
# Needs the .NET 9 SDK with the wasm-tools workload:
#   curl -sSL https://dot.net/v1/dotnet-install.sh | bash -s -- --channel 9.0
#   dotnet workload install wasm-tools
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=$(mktemp -d)
dotnet publish tools/badbuilding-wasm -c Release -o "$OUT" -p:DebugType=none
rm -rf public/badbuilding && mkdir -p public/badbuilding/_framework
# only what the browser loads: no pre-compressed copies (GitHub Pages compresses on its own), no symbols
find "$OUT/wwwroot/_framework" -type f ! -name '*.br' ! -name '*.gz' ! -name '*.pdb' -exec cp {} public/badbuilding/_framework/ \;
git -C vendor/BadBuilding rev-parse HEAD > public/badbuilding/VERSION
rm -rf "$OUT"
echo "BadBuilding $(cut -c1-7 public/badbuilding/VERSION) → public/badbuilding ($(du -sh public/badbuilding | cut -f1))"
