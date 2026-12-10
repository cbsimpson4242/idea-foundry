#!/usr/bin/env bash
# Prepare everything the stage 0 benchmark needs, without root and without system packages (docs/NATIVE.md):
#   1. micromamba (pinned, SHA-256 checked) into the cache;
#   2. OCCT for each version in IDEA_FOUNDRY_OCCT_VERSIONS from conda-forge, installed from the explicit lock files in
#      native/env/ (every package SHA-256 checked) into the cache;
#   3. the npm dependencies (npm ci) if node_modules does not match package-lock.json;
#   4. the Rust crates (cargo fetch --locked) and one release build of the native bench per OCCT version (native/target/).
# Safe to re-run: finished steps are skipped.
#
#   native/scripts/bootstrap.sh                 # prebuilt OCCT from conda-forge (the default and the measured path)
#   native/scripts/bootstrap.sh --from-source   # build OCCT from source instead (pinned cmake + git tag); slower, see docs
set -euo pipefail
source "$(dirname "$0")/common.sh"

FROM_SOURCE=0
for arg in "$@"; do
  case "$arg" in
    --from-source) FROM_SOURCE=1; export IDEA_FOUNDRY_OCCT_FROM_SOURCE=1 ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) die "unknown argument $arg" ;;
  esac
done

STARTED=$(date +%s)
[ "$(uname -s)-$(uname -m)" = "Linux-x86_64" ] || die "only Linux x86_64 is supported (the lock files are linux-64)"
for tool in curl git g++ cargo node npm sha256sum tar; do command -v "$tool" >/dev/null || die "$tool is required"; done
log "cache: $CACHE_DIR"
log "OCCT versions: $OCCT_VERSIONS"
mkdir -p "$CACHE_DIR/tools"

# 1. micromamba
download "$MICROMAMBA_URL" "$MICROMAMBA" "$MICROMAMBA_SHA256"
chmod +x "$MICROMAMBA"

# 2. OCCT from conda-forge. The marker holds the lock file's checksum, so a changed lock file reinstalls.
export MAMBA_ROOT_PREFIX="$CACHE_DIR/mamba"
for version in $OCCT_VERSIONS; do
  [ "$FROM_SOURCE" = 1 ] && break
  lock="$NATIVE_DIR/env/occt-$version-linux-64.lock"
  [ -f "$lock" ] || die "no lock file $lock (native/scripts/lock-occt.sh $version makes one)"
  prefix="$CACHE_DIR/occt-$version"
  want="$(sha256_of "$lock")"
  if [ -f "$prefix/.complete" ] && [ "$(cat "$prefix/.complete")" = "$want" ]; then
    log "OCCT $version already installed"
    continue
  fi
  log "installing OCCT $version from conda-forge"
  rm -rf "$prefix"
  "$MICROMAMBA" create --yes --quiet --no-rc --root-prefix "$MAMBA_ROOT_PREFIX" --prefix "$prefix" --file "$lock" >&2
  [ -f "$prefix/include/opencascade/Standard_Version.hxx" ] || die "OCCT $version install has no headers"
  grep -q "OCC_VERSION_COMPLETE \"$version\"" "$prefix/include/opencascade/Standard_Version.hxx" || die "installed OCCT is not $version"
  echo "$want" > "$prefix/.complete"
done
# The package tarballs are only needed to install; the environments keep their own files.
"$MICROMAMBA" clean --yes --quiet --all --no-rc --root-prefix "$MAMBA_ROOT_PREFIX" >/dev/null 2>&1 || true

# Optional: OCCT from source instead of conda-forge (for comparison, or when conda-forge cannot be reached). The bench is
# then built against it; compare.sh reports it as occt-<version>-source.
if [ "$FROM_SOURCE" = 1 ]; then
  cmake_dir="$CACHE_DIR/tools/cmake-$CMAKE_VERSION"
  if [ ! -x "$cmake_dir/bin/cmake" ]; then
    download "$CMAKE_URL" "$CACHE_DIR/downloads/cmake-$CMAKE_VERSION.tar.gz" "$CMAKE_SHA256"
    rm -rf "$cmake_dir.part" && mkdir -p "$cmake_dir.part"
    tar -xzf "$CACHE_DIR/downloads/cmake-$CMAKE_VERSION.tar.gz" -C "$cmake_dir.part" --strip-components=1
    mv "$cmake_dir.part" "$cmake_dir"
  fi
  for version in $OCCT_VERSIONS; do
    commit="$(occt_commit "$version")" || die "no pinned commit for OCCT $version"
    install="$CACHE_DIR/occt-$version-source"
    if [ -f "$install/.complete" ] && [ "$(cat "$install/.complete")" = "$commit" ]; then log "OCCT $version (source) already built"; continue; fi
    src="$CACHE_DIR/src/occt-$version"
    if [ ! -d "$src/.git" ] || [ "$(git -C "$src" rev-parse HEAD)" != "$commit" ]; then
      rm -rf "$src"
      log "cloning OCCT V${version//./_}"
      git -c advice.detachedHead=false clone --quiet --depth 1 --branch "V${version//./_}" "$OCCT_GIT" "$src"
      [ "$(git -C "$src" rev-parse HEAD)" = "$commit" ] || die "OCCT V${version//./_} is not at the pinned commit $commit"
    fi
    log "building OCCT $version from source (this takes a while)"
    build="$CACHE_DIR/build/occt-$version"
    mkdir -p "$build"
    "$cmake_dir/bin/cmake" -S "$src" -B "$build" -G "Unix Makefiles" -DCMAKE_BUILD_TYPE=Release -DINSTALL_DIR="$install" \
      -DBUILD_LIBRARY_TYPE=Shared -DBUILD_MODULE_Draw=OFF -DBUILD_MODULE_Visualization=OFF \
      -DBUILD_MODULE_ApplicationFramework=ON -DBUILD_MODULE_DataExchange=ON -DUSE_FREETYPE=OFF -DUSE_TK=OFF -DUSE_TCL=OFF \
      -DUSE_XLIB=OFF -DUSE_OPENGL=OFF -DUSE_GLES2=OFF -DBUILD_DOC_Overview=OFF >"$CACHE_DIR/build/occt-$version-configure.log" 2>&1
    "$cmake_dir/bin/cmake" --build "$build" -j"$(nproc)" >"$CACHE_DIR/build/occt-$version-build.log" 2>&1 \
      || die "OCCT $version build failed, see $CACHE_DIR/build/occt-$version-build.log"
    "$cmake_dir/bin/cmake" --install "$build" >/dev/null
    echo "$commit" > "$install/.complete"
  done
fi

# 3. npm dependencies of the repository (the WebAssembly side runs the pinned replicad-opencascadejs).
if ! (cd "$REPO_DIR" && npm ls --depth=0 >/dev/null 2>&1); then
  log "installing npm dependencies (npm ci)"
  (cd "$REPO_DIR" && npm ci --no-audit --no-fund >&2)
fi

# 4. Rust crates and one bench build per OCCT version.
(cd "$NATIVE_DIR" && cargo fetch --locked >&2)
for version in $OCCT_VERSIONS; do
  "$NATIVE_DIR/scripts/build.sh" "$version"
done

log "bootstrap finished in $(( $(date +%s) - STARTED ))s"
log "disk: cache $(du -sh "$CACHE_DIR" | cut -f1), build $(du -sh "$TARGET_ROOT" | cut -f1)"
if [ ! -x "${CHROMIUM_PATH:-/usr/bin/chromium}" ]; then
  log "note: no Chromium at ${CHROMIUM_PATH:-/usr/bin/chromium}; set CHROMIUM_PATH or compare.sh skips the Chromium column"
fi
