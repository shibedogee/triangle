#!/bin/sh
# Builds Box2D and src/shim.c into dist/, which is committed. Only needed after a change to the
# commit, to the shim or to the flags. Takes emcc from PATH. BOX2D_DIR can name an existing clone.
set -eu

commit=1b7aa84014e40caeb90cd80523d08f1473a2ebbc
repository=https://github.com/erincatto/box2d

cd "$(dirname "$0")"

box2d=${BOX2D_DIR:-.cache/box2d}
if [ ! -d "$box2d" ]; then
  git init --quiet "$box2d"
  git -C "$box2d" fetch --quiet --depth 1 "$repository" "$commit"
  git -C "$box2d" checkout --quiet FETCH_HEAD
fi
if [ "$(git -C "$box2d" rev-parse HEAD)" != "$commit" ] || [ -n "$(git -C "$box2d" status --porcelain)" ]; then
  echo "$box2d is not an unmodified checkout of $commit" >&2
  exit 1
fi

# -Os is a fifth smaller than -O3 and a twentieth slower. No fast-math and no relaxed SIMD: a
# simulation must give the same result on every device.
#
# Box2D's own log would need a console in the module, so shim.c swallows what it prints.
build() {
  flavor=$1
  shift
  emcc -Os -DNDEBUG -Dprintf=ignorePrint -std=gnu17 "$@" -I"$box2d/include" src/shim.c "$box2d"/src/*.c \
    --no-entry -sALLOW_MEMORY_GROWTH -Wl,--stack-first -o "dist/box2d-$flavor.wasm"
}

mkdir -p dist
build simd -msimd128 -msse2
build scalar -DBOX2D_DISABLE_SIMD
chmod 644 dist/*.wasm
cp "$box2d/LICENSE" dist/LICENSE

cat > dist/build.json <<JSON
{
  "box2d": "$commit",
  "emscripten": "$(emcc -dumpversion)"
}
JSON
