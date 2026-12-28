#!/bin/sh
# Remove docmap-desktop for the current user (Linux), without administrator rights.
#
#   scripts/uninstall.sh
#
# It removes the AppImage ~/.local/bin/docmap-desktop, whichever way it came (scripts/build-install.sh
# or the install.sh of a release: both put it there). Your settings and your projects are not touched.
# A second run finds nothing to do and says so; it is not an error.
#
# On macOS the app is ~/Applications/docmap-desktop.app: move it to the Trash instead.

set -eu

say() { printf '%s\n' "$*"; }
fail() {
    printf 'uninstall.sh: %s\n' "$*" >&2
    exit 1
}

usage() {
    sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
    case "$1" in
        --help | -h)
            usage
            exit 0
            ;;
        *)
            fail "unknown option: $1 (try --help)"
            ;;
    esac
done

[ "$(uname -s)" = "Linux" ] || fail "this script is for Linux; on macOS move ~/Applications/docmap-desktop.app to the Trash"
if [ "$(id -u)" = "0" ]; then
    fail "do not run this as root: it removes the installation of one user"
fi

program="$HOME/.local/bin/docmap-desktop"

# What an interrupted build-install.sh left beside it.
rm -f "$program.new"

# -L as well: a link whose target is gone is still there to be removed (the link, never its target).
if [ ! -e "$program" ] && [ ! -L "$program" ]; then
    say "nothing to remove: no $program"
    exit 0
fi
if [ -d "$program" ] && [ ! -L "$program" ]; then
    fail "$program is a folder, not the program: nothing was removed"
fi

# A file that cannot be removed is an error, not a "removed".
rm -f "$program" || fail "cannot remove $program"
if [ -e "$program" ] || [ -L "$program" ]; then
    fail "$program is still there"
fi
say "removed $program"
say "your settings and projects were kept"
