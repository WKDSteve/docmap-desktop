#!/usr/bin/env bash
# Download files of the release `standalone-latest` of docmap.nvim, trying again with a limit.
#
#   download.sh <dir> <pattern>...
#
# docmap.nvim deletes that release and makes it again on every build, so for some seconds there is none ("release not
# found"). Each try fetches all patterns in one call into an emptied <dir>: the files then come from one state of the
# release, never from two tries.
#
# In: GH_TOKEN (read by `gh`); DOWNLOAD_ATTEMPTS (default 5) and DOWNLOAD_WAIT (seconds before the second try,
#     default 5, doubled for each further one).
set -euo pipefail

if [ $# -lt 2 ]; then
  echo "usage: download.sh <dir> <pattern>..." >&2
  exit 2
fi
dir="$1"
shift
patterns=()
for p in "$@"; do patterns+=(--pattern "$p"); done

attempts="${DOWNLOAD_ATTEMPTS:-5}"
wait="${DOWNLOAD_WAIT:-5}"
for ((try = 1; try <= attempts; try++)); do
  rm -rf "$dir"
  mkdir -p "$dir"
  if gh release download standalone-latest --repo WKDSteve/docmap.nvim "${patterns[@]}" --dir "$dir"; then
    exit 0
  fi
  if [ "$try" -lt "$attempts" ]; then
    echo "::warning::download of standalone-latest failed (try $try of $attempts), next try in ${wait}s"
    sleep "$wait"
    wait=$((wait * 2))
  fi
done
echo "::error::standalone-latest of docmap.nvim could not be downloaded in $attempts tries"
exit 1
