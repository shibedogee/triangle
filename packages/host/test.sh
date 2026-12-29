#!/bin/sh
# Builds triangle-host and tests it with an exported games/hosted: packages/host/test.sh [CMake options]
# If Go is there, it also tests the package for Go. `npm run engine` has to run before.
# Without a screen it uses xvfb-run. BUILD is the folder to build in.
set -e
host=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$host/../.." && pwd)
build=${BUILD:-$host/build}
mkdir -p "$build"
cd "$root"
npm run --silent export -- games/hosted --out "$build/game"
cmake -S "$host" -B "$build" "-DTRIANGLE_HOST_GAME=$build/game" "$@" > "$build/cmake.log" || { cat "$build/cmake.log"; exit 1; }
cmake --build "$build" -j 4 > "$build/make.log" 2>&1 || { cat "$build/make.log"; exit 1; }
if grep -E 'warning' "$build/make.log"; then echo "The build has warnings"; exit 1; fi
if [ -z "$DISPLAY$WAYLAND_DISPLAY" ] && [ "$(uname)" = Linux ]; then screen="xvfb-run -a"; fi
$screen ctest --test-dir "$build" --output-on-failure
if command -v go > /dev/null; then
  cd "$host"
  go vet ./...
  TRIANGLE_HOST_GAME="$build/game" $screen go test -count=1 ./...
fi
