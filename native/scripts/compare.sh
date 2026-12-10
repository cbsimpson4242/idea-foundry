#!/usr/bin/env bash
# Run the stage 0 comparison on every side and write results.json and results.md (docs/NATIVE.md):
#
#   native/scripts/compare.sh [--quick | --full] [--threads N] [--cases a,b] [--sides s1,s2] [--no-build] [OUTPUT_DIR]
#
#   --quick      smallest sizes, 3 repetitions (a smoke test)
#   (default)    small and medium sizes, 5 repetitions
#   --full       every size, 7 repetitions (the accepted measurement)
#   --threads N  OCCT threads for the native parallel columns (default: all logical CPUs)
#   --sides      any of wasm-node, wasm-chromium, native-single, native-parallel, newest-single, newest-parallel
#   --no-build   do not run `npm run build` before the Chromium column (use the dist/ already there)
#   OUTPUT_DIR   default native/bench-out/
# With IDEA_FOUNDRY_OCCT_FROM_SOURCE=1 the native columns use the benches built by bootstrap.sh --from-source.
# Every side runs one warm-up and then the timed repetitions, one process per side, case and size.
set -euo pipefail
source "$(dirname "$0")/common.sh"

profile=default out="$NATIVE_DIR/bench-out" threads="$(nproc)" cases="" sides="" build=1
while [ $# -gt 0 ]; do
  case "$1" in
    --quick) profile=quick ;;
    --full) profile=full ;;
    --threads) threads="$2"; shift ;;
    --cases) cases="$2"; shift ;;
    --sides) sides="$2"; shift ;;
    --no-build) build=0 ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    -*) die "unknown argument $1" ;;
    *) out="$1" ;;
  esac
  shift
done

binaries=()
for version in $OCCT_VERSIONS; do
  binary="$(bench_binary "$version")"
  [ -x "$binary" ] || die "no native bench for OCCT $version; run native/scripts/bootstrap.sh first"
  binaries+=(--binary "$version=$binary")
done
[ -d "$REPO_DIR/node_modules/replicad-opencascadejs" ] || die "npm dependencies are missing; run native/scripts/bootstrap.sh first"

if [ -z "$sides" ]; then
  sides="wasm-node,native-single,native-parallel,newest-single,newest-parallel"
  if [ -x "${CHROMIUM_PATH:-/usr/bin/chromium}" ]; then sides="wasm-node,wasm-chromium,native-single,native-parallel,newest-single,newest-parallel";
  else log "no Chromium at ${CHROMIUM_PATH:-/usr/bin/chromium} (set CHROMIUM_PATH): the WASM Chromium column is skipped"; fi
fi
if [[ ",$sides," == *",wasm-chromium,"* ]] && [ "$build" = 1 ]; then
  log "building the production app (npm run build) for the Chromium column"
  (cd "$REPO_DIR" && npm run build >"$CACHE_DIR/npm-build.log" 2>&1) || die "npm run build failed, see $CACHE_DIR/npm-build.log"
fi

mkdir -p "$out"
log "profile $profile, native threads $threads, output $out"
args=(--profile "$profile" --out "$out" --threads "$threads" --sides "$sides" "${binaries[@]}")
[ -n "$cases" ] && args+=(--cases "$cases")
node "$NATIVE_DIR/bench/compare.js" "${args[@]}"
echo
cat "$out/results.md"
