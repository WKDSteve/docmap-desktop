#!/bin/sh
# Build docmap-desktop from this checkout and install it for the current user (Linux x86-64),
# without administrator rights.
#
#   scripts/build-install.sh [--build-only] [--refresh-engine]
#
# The same steps as scripts/build-install.ps1: the engine sidecar is staged the way
# .github/actions/engine-sidecar does it, `cargo tauri build --bundles appimage` builds the app, and
# the AppImage built here goes to ~/.local/bin/docmap-desktop, where the install.sh of a release
# puts it too.
#
#   --build-only      build the AppImage and stop (no install)
#   --refresh-engine  download the engine and its grammars again, although they are staged
#
# The engine is the one of docmap.nvim's rolling release standalone-latest. It is downloaded once into
# src-tauri/binaries and src-tauri/resources (both ignored by git) and checked against the
# SHA256SUMS of the release before anything is replaced. Tauri itself downloads its AppImage tools on
# the first build. scripts/uninstall.sh takes the installation away again.

set -eu

TRIPLE="x86_64-unknown-linux-gnu"
ENGINE_BASE="https://github.com/WKDSteve/docmap.nvim/releases/download/standalone-latest"
BUILD_ONLY=0
REFRESH=0

say() { printf '%s\n' "$*"; }
fail() {
    printf 'build-install.sh: %s\n' "$*" >&2
    exit 1
}

usage() {
    sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
}

# step LABEL COMMAND...: say what runs, stop with its name when it fails
step() {
    label="$1"
    shift
    say "==> $label"
    "$@" || fail "$label failed (exit code $?)"
}

while [ $# -gt 0 ]; do
    case "$1" in
        --build-only) BUILD_ONLY=1 ;;
        --refresh-engine) REFRESH=1 ;;
        --help | -h)
            usage
            exit 0
            ;;
        *) fail "unknown option: $1 (try --help)" ;;
    esac
    shift
done

system="$(uname -s) $(uname -m)"
[ "$system" = "Linux x86_64" ] || fail "there is no engine and no AppImage for $system: this script is for Linux x86_64"
if [ "$BUILD_ONLY" -eq 0 ] && [ "$(id -u)" = "0" ]; then
    fail "do not run this as root: it installs for one user (--build-only builds)"
fi
command -v cargo >/dev/null 2>&1 || fail "cargo is not on PATH"
cargo tauri --version >/dev/null 2>&1 || fail "no Tauri CLI: cargo install tauri-cli --version ^2 --locked"
# Said now, not after the downloads and minutes of compiling.
pkg-config --exists webkit2gtk-4.1 2>/dev/null ||
    fail "pkg-config and the development files of WebKitGTK 4.1 are needed (Debian/Ubuntu: libwebkit2gtk-4.1-dev)"

cd "$(dirname "$0")/.."
root="$(pwd)"
# cargo runs in src-tauri: a relative CARGO_TARGET_DIR starts there.
target="${CARGO_TARGET_DIR:-target}"
case "$target" in /*) ;; *) target="$root/src-tauri/$target" ;; esac

# The engine where tauri.linux.conf.json expects it (externalBin binaries/docmap, resources/grammars).
sidecar="src-tauri/binaries/docmap-$TRIPLE"
grammars="src-tauri/resources/grammars"

filled() { [ -d "$1" ] && [ -n "$(ls -A "$1")" ]; }

fetch() { step "engine: download $1" curl -fsSL --retry 2 -o "$dl/$1" "$ENGINE_BASE/$1"; }

# check_sum NAME: the file must match its line "<sha256>  <name>" in SHA256SUMS of the release
check_sum() {
    want="$(awk -v f="$1" '{ n = $2; sub(/^\*/, "", n); if (n == f && $1 ~ /^[0-9A-Fa-f]+$/ && length($1) == 64) { print tolower($1); exit } }' "$dl/SHA256SUMS")"
    [ -n "$want" ] || fail "SHA256SUMS of the release has no line for $1: nothing was replaced"
    have="$(sha256sum <"$dl/$1" | cut -d' ' -f1)"
    [ "$have" = "$want" ] || fail "$1 does not match SHA256SUMS of the release: nothing was replaced"
}

if [ "$REFRESH" -eq 1 ] || [ ! -f "$sidecar" ] || ! filled "$grammars"; then
    command -v curl >/dev/null 2>&1 || fail "curl is not on PATH (the engine is downloaded with it)"
    # Everything is fetched, checked and unpacked in a temporary folder first: a download or an archive
    # that fails leaves the staged engine as it was, never half replaced.
    dl="$(mktemp -d "${TMPDIR:-/tmp}/docmap-engine.XXXXXX")"
    trap 'rm -rf "$dl"' EXIT
    trap 'exit 1' HUP INT TERM
    # The sums first: a release without them stops here.
    fetch SHA256SUMS
    fetch "docmap-$TRIPLE"
    fetch "grammars-$TRIPLE.tar.gz"
    check_sum "docmap-$TRIPLE"
    check_sum "grammars-$TRIPLE.tar.gz"
    mkdir "$dl/grammars"
    step "engine: unpack the grammars" tar -xzf "$dl/grammars-$TRIPLE.tar.gz" -C "$dl/grammars"
    filled "$dl/grammars" || fail "the grammar archive is empty"
    chmod +x "$dl/docmap-$TRIPLE"

    # The temporary folder may be another file system: copied beside their places first, then renamed.
    mkdir -p src-tauri/binaries src-tauri/resources
    rm -rf "$grammars.new"
    cp -R "$dl/grammars" "$grammars.new"
    cp "$dl/docmap-$TRIPLE" "$sidecar.new"
    rm -rf "$grammars"
    mv "$grammars.new" "$grammars"
    mv -f "$sidecar.new" "$sidecar"
fi

# The AppImage tools run without FUSE this way, as in rolling.yml.
export APPIMAGE_EXTRACT_AND_RUN=1
step "cargo tauri build --bundles appimage" cargo tauri build --bundles appimage

# cargo leaves a program that is up to date untouched; the build ran on these sources, so its time is
# now (otherwise a commit that does not change the binary, engine.lock for one, keeps it "stale").
program="$target/release/docmap-desktop"
[ -f "$program" ] || fail "the build made no $program"
touch "$program"

# The AppImage of this version, not the newest file of the folder (older versions stay there).
version="$(sed -n 's/^  "version": *"\([^"]*\)".*/\1/p' src-tauri/tauri.conf.json)"
[ -n "$version" ] || fail "src-tauri/tauri.conf.json names no version"
image="$target/release/bundle/appimage/docmap-desktop_${version}_amd64.AppImage"
[ -f "$image" ] || fail "the build made no $image"
say "built $image"
[ "$BUILD_ONLY" -eq 0 ] || exit 0

# Beside its place first, then one rename: a window that runs keeps its file, and a copy that fails
# leaves the installed one as it was.
dir="$HOME/.local/bin"
place="$dir/docmap-desktop"
[ ! -d "$place" ] || fail "$place is a folder: nothing was installed"
mkdir -p "$dir"
if ! { cp "$image" "$place.new" && chmod 755 "$place.new" && mv -f "$place.new" "$place"; }; then
    rm -f "$place.new"
    fail "cannot write $place"
fi
say "installed docmap-desktop $version ($place)"
say "(it needs FUSE 2, libfuse2, or run it with --appimage-extract-and-run)"
case ":$PATH:" in
    *":$dir:"*) ;;
    *) say "$dir is not on your PATH: add it to run docmap-desktop by its name" ;;
esac
