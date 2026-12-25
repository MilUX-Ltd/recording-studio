# Architecture

Version 1.0.0. How the system works now. The reasons are in [docs/adr](../docs/adr).

## Overview

```
 Guest's browser ── live call, direct and encrypted ── Host's browser
   │  records locally                                    │  records locally
   │  camera and microphone to IndexedDB                 │
   └────────── chunks over HTTPS ───► Server ◄───────────┘
                                       │  SQLite and files
                                       │  ffmpeg builds the edit pack
                                       │  speech model or server writes the transcript
                                       ├──► Files, or a link, for any editor
                                       └──► /mcp, for an AI tool the host approved
```

| Part | Built with |
|---|---|
| Server | Node 22.18 or later, Fastify, ws, `node:sqlite`, ffmpeg |
| Web app | Preact, Vite, MediaRecorder, AudioWorklet, WebRTC, IndexedDB |
| In front | Caddy for HTTPS and coturn for the relay, or a tunnel and Cloudflare's relay |
| Transcripts | whisper.cpp, or any server with OpenAI's transcription format. `tools/speech.ts` |
| AI tools | The MCP TypeScript SDK, with our own OAuth. `server/mcp.ts`, `server/oauth.ts`. Off by default |
| Editing tools | `tools/studio.ts`, used by the command line and by the server |
| Mac app | Electron. Holds the settings and starts the same server. `mac/` |

## Who is asking

- **Hosts** have an email and password. Signing in sets a random token in an HttpOnly, SameSite=Strict cookie for 30 days. The database holds its hash.
- **Participants**, both hosts and guests, get a random token when they enter a session. The browser keeps it in local storage and sends it as a bearer token with uploads and as the first WebSocket message.
- **AI tools** hold a key that lasts an hour and one that replaces it. The database holds their hashes. A host approves each tool on a page in the studio.
- **Pack links** are signed with a key made on first start. They need no account.

## Trust boundaries

1. Browser to server. Nothing from a browser is believed without checking, including the time.
2. Browser to browser. Signalling passes through the server unread; media does not pass through it.
3. Server to ffmpeg. Media from guests is untrusted input to a large program.
4. Server to editor's computer. The `pull` tool does not trust the file names it is given.
5. AI tool to server. A tool may have been misled by something it read, so it can do nothing that cannot be undone.
6. The Mac app's window to its main process. The window loads only its own files and can call only the functions in `mac/preload.cjs`.

## On disk

```
DATA_DIR/studio.db
RECORDINGS_DIR/sessions/<session>/<take>/parts/<track>/0000000.part   until assembled
RECORDINGS_DIR/sessions/<session>/<take>/pack/                        the edit pack
RECORDINGS_DIR/sessions/<session>/<take>/edits/                       saved edits and episodes
```

Assembled tracks replace their parts. If assembly fails, the parts stay.

## Known risks and assumptions

- Chrome on a computer is assumed. `web/src/media.ts` tries each format on the real camera before use, but other browsers are untested.
- Chunk uploads are held in memory while they are checked, up to 64 MB each (`server/app.ts`).
- Rate limits are in memory and reset on restart (`server/auth.ts`).
- An AI tool learns that a recording is at risk only when it asks. The studio page warns by itself.
- Two very large recordings finishing together are processed one after the other (`server/pack.ts`).

There are no emails, no scheduled jobs and no public pages for search engines, so there are no documents for those.

## Related documents

[flows.md](flows.md), [permissions.md](permissions.md), [variables.md](variables.md), [tests.md](tests.md), [handling.md](handling.md), [threat model](../docs/security/threat-model.md)
