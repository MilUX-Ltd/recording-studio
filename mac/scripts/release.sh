#!/bin/sh
# Signs an app that GitHub built, has Apple approve it, and puts the result in a draft release. Run it on a Mac that holds the
# signing details. They stay in that Mac's keychain. GitHub never has them.
#
#   sh mac/scripts/release.sh <number of a "Mac app" run on main>   makes a draft release
#   sh mac/scripts/release.sh <path to a zip of the app>            leaves the files in mac/dist/signed
#
# It runs nothing from the app or from any package, only what macOS and Xcode's command line tools bring, and gh.
set -eu
SIGN_AS="${SIGN_AS:-Developer ID Application}"
NOTARY_PROFILE="${NOTARY_PROFILE:-recording-studio}"
# Set by the test on GitHub, which signs with a certificate it made up and cannot ask Apple.
TRIAL="${TRIAL:-}"
FROM="${1:?Give the number of a finished "Mac app" run, or a zip of the app.}"
ENTITLEMENTS="$(cd "$(dirname "$0")/../build" && pwd)/entitlements.plist"
case "$FROM" in /*) ;; *[!0-9]*) FROM="$PWD/$FROM" ;; esac
cd "$(dirname "$0")/.."
OUT="$PWD/dist/signed"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
stop() { echo "$1" >&2; exit 1; }

REPO="$(sed -n 's|.*"releases": "https://github.com/\(.*\)/releases".*|\1|p' package.json)"
RUN=''
case "$FROM" in *[!0-9]*) ;; *)
  RUN="$FROM"
  # Only a build of main that passed every check, so that nobody else's code gets our name on it.
  about="$(gh api "repos/$REPO/actions/runs/$RUN" --jq '[.path, .head_branch, .conclusion, .event, .head_sha] | join(" ")')"
  case "$about" in '.github/workflows/mac-app.yml main success workflow_dispatch '*) ;; *) stop "Run $RUN is not a finished Mac app build of main: $about" ;; esac
  COMMIT="${about##* }"
  gh run download "$RUN" --repo "$REPO" --name mac-app-to-sign --dir "$WORK/from"
  FROM="$(ls "$WORK"/from/*.zip)" ;;
esac

ditto -x -k "$FROM" "$WORK"
APP="$WORK/Recording Studio.app"
VERSION="$(plutil -extract CFBundleShortVersionString raw "$APP/Contents/Info.plist")"
echo "Signing version $VERSION."
# The app looks for this. macOS lets only a signed app replace itself.
touch "$APP/Contents/Resources/signed"

if [ -n "$TRIAL" ]; then
  # A made-up certificate names no team, and macOS would refuse to let the app's own parts load each other.
  cp "$ENTITLEMENTS" "$WORK/entitlements.plist"
  ENTITLEMENTS="$WORK/entitlements.plist"
  plutil -insert 'com\.apple\.security\.cs\.disable-library-validation' -bool true "$ENTITLEMENTS"
  STAMP=--timestamp=none
else
  STAMP=--timestamp
fi
sign() { codesign --force --options runtime "$STAMP" --sign "$SIGN_AS" "$@"; }
# From the inside out: loose programs and libraries, then the bundles that hold them, then the app.
find "$APP/Contents" -type f ! -path '*/MacOS/*' > "$WORK/files"
while IFS= read -r file; do
  # A framework's main program is signed with its framework.
  case "$file" in *.framework/Versions/*/*/*) ;; *.framework/Versions/*) continue ;; esac
  if file -b "$file" | grep -q Mach-O; then sign --entitlements "$ENTITLEMENTS" "$file"; fi
done < "$WORK/files"
find -d "$APP/Contents/Frameworks" \( -name '*.framework' -o -name '*.app' \) -type d > "$WORK/bundles"
while IFS= read -r bundle; do sign --entitlements "$ENTITLEMENTS" "$bundle"; done < "$WORK/bundles"
sign --entitlements "$ENTITLEMENTS" "$APP"
codesign --verify --deep --strict "$APP"

# Waits for Apple, which usually answers in minutes and sometimes in hours. If this stops, run it again.
approve() {
  [ -z "$TRIAL" ] || return 0
  xcrun notarytool submit "$1" --keychain-profile "$NOTARY_PROFILE" --wait | tee "$WORK/apple.log"
  if ! grep -q 'status: Accepted' "$WORK/apple.log"; then
    id="$(sed -n 's/^ *id: //p' "$WORK/apple.log" | head -1)"
    [ -z "$id" ] || xcrun notarytool log "$id" --keychain-profile "$NOTARY_PROFILE" >&2
    stop "Apple did not approve it."
  fi
  xcrun stapler staple "$2"
}
rm -rf "$OUT"
mkdir -p "$OUT"
ditto -c -k --sequesterRsrc --keepParent "$APP" "$WORK/for-apple.zip"
approve "$WORK/for-apple.zip" "$APP"

ZIP="Recording-Studio-$VERSION.zip"
DMG="Recording-Studio-$VERSION.dmg"
ditto -c -k --sequesterRsrc --keepParent "$APP" "$OUT/$ZIP"
mkdir "$WORK/disk"
ditto "$APP" "$WORK/disk/Recording Studio.app"
ln -s /Applications "$WORK/disk/Applications"
hdiutil create -quiet -volname 'Recording Studio' -srcfolder "$WORK/disk" -fs HFS+ -format UDZO "$OUT/$DMG"
codesign --force "$STAMP" --sign "$SIGN_AS" "$OUT/$DMG"
approve "$OUT/$DMG" "$OUT/$DMG"

# What installed apps read. macOS downloads the zip it names, and checks its size, its sha256 and who signed it.
cat > "$OUT/update.json" <<JSON
{
  "currentRelease": "$VERSION",
  "releases": [{ "version": "$VERSION", "updateTo": {
    "version": "$VERSION", "name": "$VERSION", "pub_date": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
    "url": "${RELEASES:-https://github.com/$REPO/releases}/download/v$VERSION/$ZIP",
    "sha256": "$(shasum -a 256 "$OUT/$ZIP" | cut -d ' ' -f 1)", "size": $(stat -f %z "$OUT/$ZIP")
  } }]
}
JSON
if [ -n "$TRIAL" ]; then exit 0; fi
sh scripts/check-app.sh "$OUT/$DMG" signed
if [ -z "$RUN" ]; then echo "Finished. The files are in $OUT."; exit 0; fi
gh release create "v$VERSION" "$OUT/$DMG" "$OUT/$ZIP" "$OUT/update.json" --repo "$REPO" --target "$COMMIT" --title "$VERSION" --generate-notes --draft
echo "Finished. The release is a draft. Nobody can see it, and no app will update, until you publish it."
