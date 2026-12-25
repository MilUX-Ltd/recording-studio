# 7. A Mac app around the same server

Status: accepted. Version 0.1.0.

## Decision

The Mac app is an Electron window for settings that starts the same `server/main.ts` as every other way of running the studio. Everyone, the host included, still uses the studio in Chrome. ffmpeg, whisper.cpp and cloudflared travel inside the app.

## Why

Someone who does not use a terminal should be able to run this. A second version of the server would soon differ from the first. Electron brings its own Node, which the server needs, and can be built and signed with ordinary tools. Recording stays in Chrome because that is what guests use and what the tests cover.

## Consequences

- The app is large, about 300 MB before it is compressed.
- We must keep Electron and three other programs up to date. Their versions and checksums are in `mac/scripts/programs.sh`. Cloudflare supports each cloudflared version for a year.
- ffmpeg is built from source without its GPL parts, so that the app can be given away. It uses the Mac's own video encoder.
- `mac/` has its own `package.json`, so people who run a server never download Electron.
- Apple silicon only, for now.
