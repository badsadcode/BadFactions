#!/usr/bin/env bash
# Compile the browser build (engine/BadFactions.Wasm: the BadFactions engine + BadBuilding) to
# WebAssembly and copy it into public/engine/, where the game loads it.
#
#   git submodule update --init vendor/BadBuilding
#   tools/build_engine.sh
#
# Needs the .NET 9 SDK with the wasm-tools workload (the BadFactions cloud environment has both):
#   curl -sSL https://dot.net/v1/dotnet-install.sh | bash -s -- --channel 9.0
#   dotnet workload install wasm-tools
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=$(mktemp -d)
dotnet publish engine/BadFactions.Wasm -c Release -o "$OUT" -p:DebugType=none
rm -rf public/engine && mkdir -p public/engine/_framework
# only what the browser loads: no pre-compressed copies (GitHub Pages compresses on its own), no symbols
find "$OUT/wwwroot/_framework" -type f ! -name '*.br' ! -name '*.gz' ! -name '*.pdb' -exec cp {} public/engine/_framework/ \;
{ echo "badfactions $(git rev-parse --short HEAD)"; echo "badbuilding $(git -C vendor/BadBuilding rev-parse --short HEAD)"; } > public/engine/VERSION
rm -rf "$OUT"
echo "engine → public/engine ($(du -sh public/engine | cut -f1))"
