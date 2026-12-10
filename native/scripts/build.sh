#!/usr/bin/env bash
# Build the native bench against one installed OCCT version: native/scripts/build.sh 8.0.1
# Each version gets its own target folder (native/target/occt-<version>, or occt-<version>-source with
# IDEA_FOUNDRY_OCCT_FROM_SOURCE=1), so switching versions never rebuilds the other.
set -euo pipefail
source "$(dirname "$0")/common.sh"

version="${1:?usage: build.sh <occt-version>}"
prefix="$(occt_prefix "$version")" || die "OCCT $version is not installed; run native/scripts/bootstrap.sh"
log "building the native bench against OCCT $version ($(basename "$prefix"))"
(cd "$NATIVE_DIR" && FOUNDRY_OCCT_PREFIX="$prefix" CARGO_TARGET_DIR="$TARGET_ROOT/$(occt_kind "$version")" \
  cargo build --release --locked --quiet -p foundry-bench >&2)
"$(bench_binary "$version")" --version >/dev/null || die "the bench built against OCCT $version does not start"
