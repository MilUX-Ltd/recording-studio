#!/bin/sh
# Packages the app on GitHub: signed and notarised when the secrets are set, and otherwise without a named signature.
set -eu
cd "$(dirname "$0")/.."
KEYS="$(mktemp -d)"
trap 'rm -rf "$KEYS"' EXIT
sh scripts/check-signing.sh "$KEYS"
if [ -f "$KEYS/certificate.p12" ]; then
  # In a named variable, never on the command line.
  export CSC_LINK="$KEYS/certificate.p12" CSC_KEY_PASSWORD="$MAC_CERTIFICATE_PASSWORD" APPLE_API_KEY="$KEYS/key.p8"
  npx electron-builder --mac --arm64 --publish never -c.forceCodeSigning=true
else
  unset APPLE_API_KEY APPLE_API_KEY_ID APPLE_API_ISSUER
  CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --arm64 --publish never
fi
