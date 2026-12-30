#!/usr/bin/env bash
# Builds site/simc.js and site/simc.bin: SimulationCraft, unmodified, compiled for browsers.
# Needs git, cmake, ninja and Emscripten 4.0.9 (with binaryen 121 or newer) on the PATH. Takes 10 minutes or more.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"; WORK="${WORK:-$HERE/build}"
COMMIT="${COMMIT:-9b6f5f75dcd17aace4447b3a1ef0d7d838d23352}"
mkdir -p "$WORK"; cd "$WORK"
[ -d simc ] || git init -q simc
git -C simc fetch -q --depth 1 https://github.com/simulationcraft/simc.git "$COMMIT"; git -C simc checkout -q FETCH_HEAD
emcmake cmake -S simc -B out -G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_GUI=OFF -DBUILD_TESTING=OFF -DSC_NO_NETWORKING=ON \
  -DCMAKE_CXX_FLAGS="-DSC_USE_PTR=0 -pthread -fwasm-exceptions" \
  -DCMAKE_EXE_LINKER_FLAGS="-pthread -fwasm-exceptions -sPTHREAD_POOL_SIZE=16 -sMALLOC=mimalloc -sBINARYEN_EXTRA_PASSES=--skip-pass=memory-packing -sINITIAL_MEMORY=268435456 -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4gb -sMODULARIZE=1 -sEXPORT_NAME=createSimc -sENVIRONMENT=worker,node -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 -sEXPORTED_RUNTIME_METHODS=callMain,FS -sSTACK_SIZE=4mb"
ninja -C out simc
# let the page choose the number of threads
sed -E 's/var pthreadPoolSize ?= ?16;/var pthreadPoolSize=Module["pool"]||16;/' out/simc.js > "$HERE/site/simc.js"
grep -q 'Module\["pool"\]' "$HERE/site/simc.js"
gzip -9 -n -c out/simc.wasm > "$HERE/site/simc.bin"
