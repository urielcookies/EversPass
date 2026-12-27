#!/bin/sh
# Builds public/decoder/decoder.mjs and decoder.wasm, which read 4:2:2 video on devices that can't.
# Usage: scripts/build-decoder.sh <folder with FFmpeg's source> <empty folder to build in>
# Needs Emscripten. Last built with FFmpeg 9.0.3 and Emscripten 7.0.5.
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
source=$(cd "$1" && pwd)
mkdir -p "$2"
cd "$2"
flags="-O3 -msimd128 -pthread"
emconfigure "$source/configure" --cc=emcc --cxx=em++ --ar=emar --ranlib=emranlib --nm=emnm \
  --target-os=none --arch=wasm --enable-cross-compile --disable-everything --disable-programs --disable-doc \
  --disable-network --disable-autodetect --disable-debug --disable-stripping --disable-avdevice --disable-avformat \
  --disable-avfilter --disable-swscale --disable-swresample --enable-pthreads --enable-decoder=hevc,h264 \
  --enable-parser=hevc,h264 --extra-cflags="$flags" --extra-ldflags="$flags"
emmake make -j6
emcc $flags "$root/scripts/decoder/decoder.c" -I. -I"$source" libavcodec/libavcodec.a libavutil/libavutil.a \
  -o "$root/public/decoder/decoder.mjs" -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=worker -sIMPORTED_MEMORY \
  -sINITIAL_MEMORY=134217728 -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=2147483648 -Wno-pthreads-mem-growth \
  -sPTHREAD_POOL_SIZE=8 -sSTACK_SIZE=1048576 -sDEFAULT_PTHREAD_STACK_SIZE=1048576 \
  -sEXPORTED_FUNCTIONS=_malloc,_free -sINCOMING_MODULE_JS_API=wasmMemory
