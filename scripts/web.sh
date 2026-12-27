#!/bin/sh
# Compiles each version to WebAssembly for the page in docs/.
# Run inside the Emscripten image, from the repository root:
#   docker run --rm -v "$PWD:/w" -w /w emscripten/emsdk:latest sh scripts/web.sh
set -eu
. scripts/designs.sh

emcc --version | head -n 1
for design in $DESIGNS; do
  emcc "$(source_of "$design")" -std=c99 -O2 -o "docs/fs$design.mjs" \
    -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=worker,node \
    -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 -sALLOW_MEMORY_GROWTH \
    -sEXPORTED_RUNTIME_METHODS=callMain,FS
done
