#!/bin/sh
# Gathers the studio itself, with only the packages it needs to run, into mac/stage.
set -eu
cd "$(dirname "$0")/../.."
STAGE="$PWD/mac/stage"
[ -d node_modules ] || npm ci
npm run build
rm -rf "$STAGE"
mkdir -p "$STAGE/web" "$STAGE/docs" "$STAGE/tools"
cp -R server "$STAGE/server"
cp -R web/dist "$STAGE/web/dist"
cp tools/*.ts "$STAGE/tools/"
cp docs/EDITING.md "$STAGE/docs/"
cp package.json package-lock.json LICENSE "$STAGE/"
(cd "$STAGE" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
