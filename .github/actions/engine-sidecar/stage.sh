#!/usr/bin/env bash
# Download the engine of docmap.nvim, check it against SHA256SUMS and stage it for the Tauri bundle (action.yml).
#
# In:  TRIPLE (the Rust target triple), GH_TOKEN (read by `gh`).
#      ENGINE_DL (optional): the folder the files are downloaded to; default /tmp/engine-dl.
# Out: src-tauri/binaries/docmap-<triple>[.exe] and src-tauri/resources/grammars/*, relative to the working directory.
set -euo pipefail

TRIPLE="${TRIPLE:?TRIPLE is not set}"
case "$TRIPLE" in
  x86_64-unknown-linux-gnu | x86_64-pc-windows-msvc | aarch64-apple-darwin) ;;
  *) echo "::error::there is no engine for $TRIPLE"; exit 1 ;;
esac

# /tmp, not $RUNNER_TEMP: GNU tar of Git Bash takes "D:\..." for a remote host.
dl="${ENGINE_DL:-/tmp/engine-dl}"
rm -rf "$dl"
mkdir -p src-tauri/binaries src-tauri/resources/grammars "$dl"

# One call for all three files: `standalone-latest` is deleted and made again by each run of docmap.nvim, so two
# separate downloads could come from two different states.
gh release download standalone-latest \
  --repo WKDSteve/docmap.nvim \
  --pattern "docmap-${TRIPLE}*" \
  --pattern "grammars-${TRIPLE}.tar.gz" \
  --pattern SHA256SUMS \
  --dir "$dl" --clobber

if [ ! -f "$dl/SHA256SUMS" ]; then
  echo "::error::the release standalone-latest of docmap.nvim has no SHA256SUMS: the engine cannot be checked, nothing is staged"
  exit 1
fi

engine=""
for f in "$dl"/docmap-"${TRIPLE}"*; do
  [ -f "$f" ] || continue
  if [ -n "$engine" ]; then
    echo "::error::more than one engine file for $TRIPLE in the release"
    exit 1
  fi
  engine="$f"
done
if [ -z "$engine" ]; then
  echo "::error::the release has no engine file docmap-${TRIPLE}*"
  exit 1
fi
grammars="$dl/grammars-${TRIPLE}.tar.gz"
if [ ! -f "$grammars" ]; then
  echo "::error::the release has no grammars-${TRIPLE}.tar.gz"
  exit 1
fi

# The line of each file in SHA256SUMS ("<sha256>  <file>", the file name must match whole), written as the one
# format `sha256sum -c` reads, into a file that is then checked and shown in the log.
: > "$dl/checked"
for f in "$engine" "$grammars"; do
  name="$(basename "$f")"
  hash="$(awk -v f="$name" '{ n = $2; sub(/^\*/, "", n); if (n == f && $1 ~ /^[0-9A-Fa-f]+$/ && length($1) == 64) { print $1; exit } }' "$dl/SHA256SUMS")"
  if [ -z "$hash" ]; then
    echo "::error::SHA256SUMS of standalone-latest has no line for $name"
    exit 1
  fi
  printf '%s  %s\n' "$hash" "$name" >> "$dl/checked"
done
echo "checking against SHA256SUMS of standalone-latest:"
cat "$dl/checked"
if command -v sha256sum > /dev/null 2>&1; then
  sum_check() { sha256sum -c -; }
else
  sum_check() { shasum -a 256 -c -; }
fi
if ! (cd "$dl" && sum_check < checked); then
  echo "::error::the engine or the grammars do not match SHA256SUMS of standalone-latest: nothing is staged"
  exit 1
fi

mv "$engine" src-tauri/binaries/
chmod +x src-tauri/binaries/docmap-"${TRIPLE}"* || true
# Through stdin: GNU tar takes a name with a colon (C:/...) for a remote host.
tar xzf - -C src-tauri/resources/grammars < "$grammars"
