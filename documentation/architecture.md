# Architecture

Version 0.1.0. How the system works now. The reasons are in [docs/adr](../docs/adr).

## Overview

```
 Guest's browser ── live call, direct and encrypted ── Host's browser
   │  records locally                                    │  records locally
   │  camera and microphone to IndexedDB                 │
   └────────── chunks over HTTPS ───► Server ◄───────────┘
                                       │  SQLite and files
                                       │  ffmpeg builds the edit pack
                                       └──► Claude Code or any editor
```

| Part | Built with |
|---|---|
| Server | Node 22.18 or later, Fastify, ws, `node:sqlite`, ffmpeg |
| Web app | Preact, Vite, MediaRecorder, AudioWorklet, WebRTC, IndexedDB |
| In front | Caddy for HTTPS, coturn for the relay |
| Editing tools | Node and ffmpeg, with whisper.cpp for transcripts |

## Who is asking

- **Hosts** have an email and password. Signing in sets a random token in an HttpOnly, SameSite=Strict cookie for 30 days. The database holds its hash.
- **Participants**, both hosts and guests, get a random token when they enter a session. The browser keeps it in local storage and sends it as a bearer token with uploads and as the first WebSocket message.
- **Pack links** are signed with a key made on first start. They need no account.

## Trust boundaries

1. Browser to server. Nothing from a browser is believed without checking, including the time.
2. Browser to browser. Signalling passes through the server unread; media does not pass through it.
3. Server to ffmpeg. Media from guests is untrusted input to a large program.
4. Server to editor's computer. The `pull` tool does not trust the file names it is given.

## On disk

```
data/
  studio.db
  sessions/<session>/<take>/parts/<track>/0000000.part   until assembled
  sessions/<session>/<take>/pack/                        the edit pack
```

Assembled tracks replace their parts. If assembly fails, the parts stay.

## Known risks and assumptions

- Chrome on a computer is assumed. `web/src/media.ts` tries each format on the real camera before use, but other browsers are untested.
- Chunk uploads are held in memory while they are checked, up to 64 MB each (`server/app.ts`).
- Rate limits are in memory and reset on restart (`server/auth.ts`).
- Two very large recordings finishing together are processed one after the other (`server/pack.ts`).

There are no emails, no scheduled jobs and no public pages for search engines, so there are no documents for those.

## Related documents

[flows.md](flows.md), [permissions.md](permissions.md), [variables.md](variables.md), [tests.md](tests.md), [handling.md](handling.md), [threat model](../docs/security/threat-model.md)
