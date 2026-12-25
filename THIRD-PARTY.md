# Other people's work

Recording Studio is under the [MIT licence](LICENSE). The Mac app also contains these programs, unchanged, each run as a separate program. Their licences travel inside the app, in `Contents/Resources/bin` unless noted.

| Program | Licence | Source |
|---|---|---|
| ffmpeg and ffprobe | LGPL 2.1 or later. Built without any GPL parts | <https://ffmpeg.org>. The exact version and how it is built are in `mac/scripts/programs.sh`, so you can build and swap in your own |
| whisper.cpp | MIT | <https://github.com/ggml-org/whisper.cpp> |
| cloudflared | Apache 2.0 | <https://github.com/cloudflare/cloudflared> |
| Electron and Chromium | MIT, and the licences in `LICENSES.chromium.html` | <https://www.electronjs.org> |

The speech model, OpenAI's Whisper large-v3-turbo converted for whisper.cpp, is MIT. It is downloaded only if you ask for it.

The studio uses Fastify, ws, Zod, the MCP TypeScript SDK and Preact (MIT), with the parts they depend on. `package-lock.json` lists every one, and `node_modules` holds their licences.

The fonts are Bai Jamjuree, Manrope and Roboto Mono, under the SIL Open Font License 1.1.

The Docker setup downloads Caddy (Apache 2.0), coturn (BSD 3-Clause), cloudflared (Apache 2.0) and Debian's ffmpeg (GPL). This project does not pass those on.
