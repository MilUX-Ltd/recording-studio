#!/bin/sh
# Checks the app inside the .dmg, as someone who downloads it gets it. "signed" also checks Apple's approval.
set -eu
cd "$(dirname "$0")/.."
DISK="$(mktemp -d)"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$DISK" dist/*.dmg
trap 'hdiutil detach -quiet "$DISK"' EXIT
APP="$DISK/Recording Studio.app"
codesign --verify --deep --strict --verbose=2 "$APP"
for program in "$APP"/Contents/Resources/bin/*; do
  file -b "$program" | grep -q Mach-O || continue
  if otool -L "$program" | tail -n +2 | grep -vE '^[[:space:]]+(/usr/lib|/System)/'; then echo "$program needs something that is not on every Mac." >&2; exit 1; fi
done
if [ "${1:-}" = signed ]; then
  codesign --display --verbose=2 "$APP" 2>&1 | grep '^Authority=Developer ID Application' || { echo "The app is not signed with a Developer ID certificate." >&2; exit 1; }
  xcrun stapler validate "$APP" || { echo "Apple's approval is not attached to the app." >&2; exit 1; }
  # The question a Mac asks before it opens a download.
  says="$(spctl --assess --type execute --verbose=2 "$APP" 2>&1 || true)"
  echo "$says"
  case "$says" in *'source=Notarized Developer ID'*) ;; *) echo "macOS would warn about this app." >&2; exit 1 ;; esac
  echo "Signed, and approved by Apple."
fi
