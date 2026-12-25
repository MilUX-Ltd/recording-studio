#!/bin/sh
# Makes the programs that travel inside the app: ffmpeg, ffprobe, whisper-cli and cloudflared.
# ffmpeg is built from source with only the parts the studio uses, all under the LGPL, so that the app may be given away.
set -eu
cd "$(dirname "$0")/.."
OUT="$PWD/bin"
WORK="${WORK_DIR:-$PWD/.build}"
JOBS="$(getconf _NPROCESSORS_ONLN)"
mkdir -p "$OUT" "$WORK"

FFMPEG=8.1.2
FFMPEG_SHA=464beb5e7bf0c311e68b45ae2f04e9cc2af88851abb4082231742a74d97b524c
WHISPER=1.8.3
WHISPER_SHA=870ba21409cdf66697dc4db15ebdb13bc67037d76c7cc63756c81471d8f1731a
CLOUDFLARED=2026.12.2
CLOUDFLARED_SHA=9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3

if [ "$(uname)" = Darwin ]; then export MACOSX_DEPLOYMENT_TARGET=13.3; fi

# get <address> <sha256> <file>
get() {
  [ -f "$WORK/$3" ] || curl --fail --location --silent --show-error --output "$WORK/$3" "$1"
  echo "$2  $WORK/$3" | shasum -a 256 -c - >/dev/null || { rm -f "$WORK/$3"; echo "$3 is not the file we expected." >&2; exit 1; }
}

if [ ! -x "$OUT/ffprobe" ]; then
  get "https://ffmpeg.org/releases/ffmpeg-$FFMPEG.tar.xz" "$FFMPEG_SHA" ffmpeg.tar.xz
  rm -rf "$WORK/ffmpeg" && mkdir "$WORK/ffmpeg" && tar -xJf "$WORK/ffmpeg.tar.xz" -C "$WORK/ffmpeg" --strip-components 1
  # Pictures come from the Mac's own encoder. Elsewhere, where this only runs to test the build, a simpler one stands in.
  if [ "$(uname)" = Darwin ]; then PICTURES="--enable-videotoolbox --enable-encoder=h264_videotoolbox"; else PICTURES="--enable-encoder=mpeg4"; fi
  (
    cd "$WORK/ffmpeg"
    ./configure --quiet --disable-everything --disable-autodetect --disable-network --disable-doc --disable-debug --disable-ffplay \
      $PICTURES --enable-zlib --enable-indev=lavfi --enable-protocol=file,pipe \
      --enable-demuxer=concat,image2,matroska,mov,wav,w64,pcm_s16le,pcm_s24le,pcm_f32le \
      --enable-muxer=image2,mp4,ipod,matroska,webm,wav,pcm_s16le,pcm_s24le,pcm_f32le,null \
      --enable-parser=png,mpeg4video,h264,hevc,vp8,vp9,av1,opus,aac \
      --enable-decoder=png,mpeg4,wrapped_avframe,rawvideo,pcm_s16le,pcm_s24le,pcm_f32le,opus,aac,h264,vp8,vp9 \
      --enable-encoder=png,pcm_s16le,pcm_s24le,pcm_f32le,aac \
      --enable-bsf=aac_adtstoasc,extract_extradata,h264_mp4toannexb,vp9_superframe,vp9_superframe_split \
      --enable-filter=adelay,afade,aformat,alimiter,amix,anull,anullsrc,apad,aresample,asetpts,asetrate,atrim,concat,ebur128,highpass,loudnorm,volume \
      --enable-filter=color,crop,format,fps,null,overlay,pad,scale,setpts,setsar,tile
    make -j"$JOBS" >/dev/null
    strip ffmpeg ffprobe
    cp ffmpeg ffprobe "$OUT/"
    cp COPYING.LGPLv2.1 "$OUT/ffmpeg-LICENSE.txt"
  )
fi

if [ ! -x "$OUT/whisper-cli" ]; then
  get "https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v$WHISPER.tar.gz" "$WHISPER_SHA" whisper.tar.gz
  rm -rf "$WORK/whisper" && mkdir "$WORK/whisper" && tar -xzf "$WORK/whisper.tar.gz" -C "$WORK/whisper" --strip-components 1
  cmake -S "$WORK/whisper" -B "$WORK/whisper/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF \
    -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF >/dev/null
  cmake --build "$WORK/whisper/build" --target whisper-cli -j"$JOBS" >/dev/null
  cp "$WORK/whisper/build/bin/whisper-cli" "$OUT/"
  cp "$WORK/whisper/LICENSE" "$OUT/whisper-LICENSE.txt"
fi

if [ "$(uname)" = Darwin ] && [ ! -x "$OUT/cloudflared" ]; then
  get "https://github.com/cloudflare/cloudflared/releases/download/$CLOUDFLARED/cloudflared-darwin-arm64.tgz" "$CLOUDFLARED_SHA" cloudflared.tgz
  tar -xzf "$WORK/cloudflared.tgz" -C "$OUT" cloudflared
  get "https://raw.githubusercontent.com/cloudflare/cloudflared/$CLOUDFLARED/LICENSE" 58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd cloudflared-LICENSE.txt
  cp "$WORK/cloudflared-LICENSE.txt" "$OUT/"
fi
ls -l "$OUT"
