#!/usr/bin/env bash
# Makes opus.js and opus.wasm from the official, unchanged Opus source.
# Needs Emscripten (emcc). Use: opus-build.sh <opus source folder> <work folder>
#   git clone -b v1.6.1 --depth 1 https://github.com/xiph/opus
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; src="$1"; work="$2"
mkdir -p "$work"
list() { tr -d '\r\\' < "$src/$1" | awk -v n="$2" '$1==n&&$2=="="{on=1;next} on{if(NF==0)exit;print $1}'; } # the files in one list of the source
files=()
for f in $(list silk_sources.mk SILK_SOURCES) $(list silk_sources.mk SILK_SOURCES_FLOAT) $(list celt_sources.mk CELT_SOURCES) $(list opus_sources.mk OPUS_SOURCES) $(list opus_sources.mk OPUS_SOURCES_FLOAT); do files+=("$src/$f"); done
emcc "${files[@]}" "$here/../../Opus/small.c" -I"$src/include" -I"$src" -I"$src/celt" -I"$src/silk" -I"$src/silk/float" -I"$src/src" \
  -DOPUS_BUILD -DVAR_ARRAYS -DHAVE_LRINT -DHAVE_LRINTF -O3 -o "$here/opus.js" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web -sFILESYSTEM=0 -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1048576 -sINCOMING_MODULE_JS_API=wasmBinary \
  -sEXPORTED_FUNCTIONS=_small_talk_new,_small_talk,_small_talk_end,_small_hear_new,_small_hear,_small_hear_end,_malloc,_free -sEXPORTED_RUNTIME_METHODS=HEAP16,HEAPU8
