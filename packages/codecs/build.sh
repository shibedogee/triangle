#!/bin/sh
# Builds the encoders and the C files in src/ into dist/, which is committed. Only needed after a change to
# the commits, to the C files or to the flags. Takes emcc from PATH. CODECS_DIR can name a folder with clones.
set -eu
cd "$(dirname "$0")"
sources=${CODECS_DIR:-.cache}
mkdir -p "$sources" dist

# Gets an exact commit, and looks that nobody has changed it.
get() {
  name=$1 repository=$2 commit=$3
  if [ ! -d "$sources/$name" ]; then
    git init --quiet "$sources/$name"
    git -C "$sources/$name" fetch --quiet --depth 1 "$repository" "$commit"
    git -C "$sources/$name" checkout --quiet FETCH_HEAD
  fi
  if [ "$(git -C "$sources/$name" rev-parse HEAD)" != "$commit" ] || [ -n "$(git -C "$sources/$name" status --porcelain)" ]; then
    echo "$sources/$name is not an unmodified checkout of $commit" >&2
    exit 1
  fi
}

ogg=be05b13e98b048f0b5a0f5fa8ce514d56db5f822       # v1.3.6
vorbis=0657aee69dec8508a0011f47f3b69d7538e9d262    # v1.3.7
libwebp=4fa21912338357f89e4fd51cf2368325b59e9bd9   # v1.6.0
brotli=028fb5a23661f123017c060daa546b55cf4bde29    # v1.2.0
get ogg https://github.com/xiph/ogg "$ogg"
get vorbis https://github.com/xiph/vorbis "$vorbis"
get libwebp https://github.com/webmproject/libwebp "$libwebp"
get brotli https://github.com/google/brotli "$brotli"

build() {
  name=$1
  shift
  emcc -O3 -DNDEBUG -std=gnu17 -Wno-everything "$@" "src/$name.c" --no-entry -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=2GB -sFILESYSTEM=0 -Wl,--stack-first -sSTACK_SIZE=1MB \
    -sEXPORTED_FUNCTIONS=_malloc,_free -o "dist/$name.wasm"
  chmod 644 "dist/$name.wasm"
}

# ogg's configure script would write this file.
types=$(mktemp -d)
mkdir "$types/ogg"
printf '#include <stdint.h>\ntypedef int16_t ogg_int16_t;\ntypedef uint16_t ogg_uint16_t;\ntypedef int32_t ogg_int32_t;\ntypedef uint32_t ogg_uint32_t;\ntypedef int64_t ogg_int64_t;\ntypedef uint64_t ogg_uint64_t;\n' > "$types/ogg/config_types.h"

v=$sources/vorbis
parts=
for part in mdct smallft block envelope window lsp lpc analysis synthesis psy info floor1 floor0 res0 mapping0 registry codebook sharedbook lookup bitrate vorbisenc; do parts="$parts $v/lib/$part.c"; done
# The names of these folders have no spaces.
build vorbis -I"$types" -I"$sources/ogg/include" -I"$v/include" -I"$v/lib" $parts "$sources/ogg/src/bitwise.c" "$sources/ogg/src/framing.c"

w=$sources/libwebp
build webp -msimd128 -msse2 -msse4.1 -DWEBP_USE_THREAD=0 -UWEBP_USE_THREAD -I"$w" -I"$w/src" $(ls "$w"/src/enc/*.c "$w"/src/dsp/*.c "$w"/src/utils/*.c "$w"/sharpyuv/*.c | grep -vE '_(neon|msa|mips32|mips_dsp_r2|avx2)\.c$')

b=$sources/brotli
build brotli -I"$b/c/include" "$b"/c/enc/*.c "$b"/c/common/*.c
rm -r "$types"

for name in ogg vorbis; do cp "$sources/$name/COPYING" "dist/LICENSE-$name"; done
cat "$w/COPYING" "$w/PATENTS" > dist/LICENSE-libwebp
cp "$b/LICENSE" dist/LICENSE-brotli
cat > dist/build.json <<JSON
{
  "ogg": "$ogg",
  "vorbis": "$vorbis",
  "libwebp": "$libwebp",
  "brotli": "$brotli",
  "emscripten": "$(emcc -dumpversion)"
}
JSON
