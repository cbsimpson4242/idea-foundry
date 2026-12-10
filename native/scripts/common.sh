# Shared settings for the native scripts (sourced, not run). See docs/NATIVE.md.
#
# IDEA_FOUNDRY_NATIVE_CACHE   where downloads and OCCT installs go (default ${XDG_CACHE_HOME:-$HOME/.cache}/idea-foundry-native)
# IDEA_FOUNDRY_OCCT_VERSIONS  OCCT versions to install and build against (default "8.0.1 8.0.2"; the first is the one the
#                             WebAssembly build embeds and is the main native column)

NATIVE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_DIR="$(cd "$NATIVE_DIR/.." && pwd)"
CACHE_DIR="${IDEA_FOUNDRY_NATIVE_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/idea-foundry-native}"
OCCT_VERSIONS="${IDEA_FOUNDRY_OCCT_VERSIONS:-8.0.1 8.0.2}"
TARGET_ROOT="$NATIVE_DIR/target"

# Pinned tools. micromamba is the static linux-64 build from the mamba-org release page.
MICROMAMBA_VERSION="2.4.0-0"
MICROMAMBA_URL="https://github.com/mamba-org/micromamba-releases/releases/download/${MICROMAMBA_VERSION}/micromamba-linux-64"
MICROMAMBA_SHA256="47501108624fa857ffb7c57e9eaf7cec641ec075e4b44b23a00b2f162e251cc0"
MICROMAMBA="$CACHE_DIR/tools/micromamba-$MICROMAMBA_VERSION"

# Only for --from-source builds of OCCT.
CMAKE_VERSION="4.3.6"
CMAKE_URL="https://github.com/Kitware/CMake/releases/download/v${CMAKE_VERSION}/cmake-${CMAKE_VERSION}-linux-x86_64.tar.gz"
CMAKE_SHA256="fba967b44c7b40f155f9492dacb5477aab8333699986e1e07a7d90803aba7219"
OCCT_GIT="https://github.com/Open-Cascade-SAS/OCCT.git"
occt_commit() {
  case "$1" in
    8.0.1) echo b8f597c677811d1f9f4d8a97f5ae2825c0353a42 ;;
    8.0.2) echo 83f9abe9477af36e4ca218e1468068aed052779f ;;
    *) return 1 ;;
  esac
}

# Where an OCCT version is installed: the conda-forge env, or with IDEA_FOUNDRY_OCCT_FROM_SOURCE=1 (bootstrap.sh
# --from-source sets it) the source build.
# The bench built against it lives in native/target/<same name>/.
occt_kind() { if [ "${IDEA_FOUNDRY_OCCT_FROM_SOURCE:-0}" = 1 ]; then echo "occt-$1-source"; else echo "occt-$1"; fi; }
occt_prefix() {
  local kind; kind="$(occt_kind "$1")"
  if [ -f "$CACHE_DIR/$kind/.complete" ]; then echo "$CACHE_DIR/$kind"; else return 1; fi
}
bench_binary() { echo "$TARGET_ROOT/$(occt_kind "$1")/release/foundry-native-bench"; }

log() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

sha256_of() { sha256sum "$1" | cut -d' ' -f1; }

# download URL FILE SHA256: fetch into FILE (atomically) unless it is already there with the right checksum.
download() {
  local url="$1" file="$2" sum="$3"
  if [ -f "$file" ] && [ "$(sha256_of "$file")" = "$sum" ]; then return 0; fi
  mkdir -p "$(dirname "$file")"
  log "downloading $url"
  curl --fail --location --silent --show-error --retry 4 --retry-delay 2 -o "$file.part" "$url"
  local got; got="$(sha256_of "$file.part")"
  if [ "$got" != "$sum" ]; then rm -f "$file.part"; die "checksum mismatch for $url: expected $sum, got $got"; fi
  mv "$file.part" "$file"
}
