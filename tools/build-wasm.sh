#!/usr/bin/env bash
# Builds Mikiri (https://github.com/nanomena/mikiri, tag v2612) to WebAssembly with Emscripten.
# Single-threaded, WASM SIMD; the loader (pre.js) writes mikiri.json into the virtual file system.
set -euo pipefail
M=${1:?usage: build-wasm.sh /path/to/mikiri}
emcc -std=c++17 -O3 -msimd128 -fexceptions -fno-rtti -I$M/src \
  $M/src/mikiri/core/model.cpp $M/src/mikiri/core/sha256.cpp $M/src/mikiri/core/gemm.cpp $M/src/mikiri/core/runtime.cpp $M/src/mikiri/core/c_api.cpp \
  $M/src/mikiri/riichi/dp_distance.cpp $M/src/mikiri/riichi/projection.cpp $M/src/mikiri/riichi/bots.cpp $M/src/mikiri/riichi/mjai_session.cpp $M/src/mikiri/riichi/session_cache.cpp $M/src/mikiri/riichi/session_c_api.cpp \
  $M/bindings/web/src/wasm_exports.cpp \
  -sFORCE_FILESYSTEM=1 --pre-js "$(dirname "$0")/pre.js" -sMODULARIZE=1 -sEXPORT_NAME=MikiriModule -sENVIRONMENT=web,worker,node \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=100663296 -sMAXIMUM_MEMORY=1073741824 \
  -sEXPORTED_FUNCTIONS='["_malloc","_free","_mikiri_wasm_abi_version","_mikiri_last_error","_mikiri_model_load_bytes","_mikiri_model_load_file","_mikiri_model_destroy","_mikiri_session_create_v2","_mikiri_session_destroy","_mikiri_session_reset_hand","_mikiri_session_feed_json","_mikiri_session_probe_json"]' -sEXPORTED_RUNTIME_METHODS='["UTF8ToString","stringToUTF8","lengthBytesUTF8","FS"]' \
  -o mikiri.js
