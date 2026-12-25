#!/bin/sh
# Checks what is needed to sign the app before a long build, and stops with the reason if any of it is missing or wrong.
# With none of it set, the app is built without a named signature. Nothing secret is printed.
# With an argument, leaves the certificate and key in that folder, ready for package.sh.
set -eu
OUT="${1:-}"
missing=''; given=''
for name in MAC_CERTIFICATE MAC_CERTIFICATE_PASSWORD APPLE_API_KEY APPLE_API_KEY_ID APPLE_API_ISSUER; do
  eval "value=\${$name:-}"
  if [ -n "$value" ]; then given="$given $name"; else missing="$missing $name"; fi
done
stop() { echo "Signing cannot go ahead. $1" >&2; exit 1; }
if [ -z "$given" ]; then echo "No signing secrets are set, so this build will not name who made it."; exit 0; fi
[ -z "$missing" ] || stop "These secrets are missing:$missing."

umask 077
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
printf '%s' "$MAC_CERTIFICATE" | base64 -d > "$WORK/certificate.p12" 2>/dev/null || stop "MAC_CERTIFICATE is not base64. Make it with: base64 -i certificate.p12"
# Keychain Access still writes .p12 files in an old format, which newer versions of openssl open only when asked to.
openssl pkcs12 -in "$WORK/certificate.p12" -passin env:MAC_CERTIFICATE_PASSWORD -nodes -out "$WORK/all.pem" 2>/dev/null \
  || openssl pkcs12 -legacy -in "$WORK/certificate.p12" -passin env:MAC_CERTIFICATE_PASSWORD -nodes -out "$WORK/all.pem" 2>/dev/null \
  || stop "MAC_CERTIFICATE could not be opened. Check MAC_CERTIFICATE_PASSWORD, and that the certificate was exported as a .p12 file."
grep -q 'PRIVATE KEY' "$WORK/all.pem" || stop "MAC_CERTIFICATE has no private key in it. In Keychain Access, open the arrow beside the certificate and export it together with its key."
# A .p12 file can hold Apple's own certificates too, in any order.
awk -v dir="$WORK" '/BEGIN CERTIFICATE/ { file = dir "/" ++n ".crt" } file { print > file } /END CERTIFICATE/ { close(file); file = "" }' "$WORK/all.pem"
found=''
for crt in "$WORK"/*.crt; do
  if openssl x509 -in "$crt" -noout -subject | grep -q 'Developer ID Application'; then found="$crt"; fi
done
[ -n "$found" ] || stop "MAC_CERTIFICATE is not a Developer ID Application certificate, which is the only kind that works outside the App Store."
openssl x509 -in "$found" -noout -checkend 0 >/dev/null || stop "The certificate has run out. Make a new one in your Apple Developer account."
case "$APPLE_API_KEY" in *'BEGIN PRIVATE KEY'*) ;; *) stop "APPLE_API_KEY should be everything in the .p8 file, including the BEGIN and END lines." ;; esac
printf '%s\n' "$APPLE_API_KEY" > "$WORK/key.p8"
if ! xcrun notarytool history --key "$WORK/key.p8" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" >"$WORK/apple.log" 2>&1; then
  # Apple's own words say which of the three is wrong, or that an agreement needs signing.
  tail -5 "$WORK/apple.log" >&2
  stop "Apple did not accept APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER."
fi
if [ -n "$OUT" ]; then cp "$WORK/certificate.p12" "$WORK/key.p8" "$OUT/"; fi
echo "The certificate and Apple's key are both ready."
