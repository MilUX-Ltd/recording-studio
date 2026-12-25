# Threat model

## What matters

1. Recordings: people's faces, voices and unpublished words.
2. The host account, which can reach every recording.
3. Being able to record when the guest is there.

## Who might cause trouble

A stranger who finds the site. An AI tool that has been misled. Someone who gets hold of an invitation link. A guest who goes looking. Someone on the same network as a guest. Anyone who controls the server itself can reach everything, and is out of scope.

## Threats and controls

| Threat | Control | Checked by |
|---|---|---|
| A stranger claims a new studio before its owner | Setup needs a code from the server log, and works once | `access.test.ts` |
| Password guessing | scrypt, at least 12 characters, 10 attempts in 15 minutes per address, same delay for unknown accounts | `access.test.ts` in part |
| Another site acts for a signed-in host | SameSite=Strict cookie, and an Origin check on every change and on the WebSocket | `access.test.ts` |
| A guest reads or changes someone else's recording | Every track belongs to one participant's token. Guests have no route that reads recordings | `access.test.ts` |
| An invitation link leaks | It only allows joining, which the host sees. The host can remove people and replace the link | `studio.e2e.ts` |
| A pack link leaks | Signed, names one take, lasts seven days, read only | `access.test.ts`, `pack.test.ts` |
| Reaching files outside a pack | Only names found in the pack are served | `pack.test.ts` |
| A hostile server writes outside the download folder | `pull` refuses paths that leave it | `tools.test.ts` |
| Hostile media exploits ffmpeg | Runs without root, privileges or capabilities in the container. Files come only from people the host invited | Review |
| Filling the disk | Limits per chunk and per track, a free-space floor, invited people only | Review |
| Script injection through a name or title | Preact escapes text, and the content security policy allows only our own scripts | Header test |
| Someone else's AI tool is connected to a host's studio | The host must be signed in, on the studio's own page, which names the tool and where the answer goes. Codes work once, with PKCE | `ai-tools.test.ts` |
| An AI tool's key is stolen | Keys last an hour. A replaced key that is used again ends the connection. Hosts can disconnect a tool | `ai-tools.test.ts` |
| Words in a transcript or name mislead an AI tool | It has no way to delete, change settings or read files, and edits accept only known fields. Its instructions say to treat them as content | `ai-tools.test.ts` in part |
| The recordings disk disappears | Recording is refused, and no empty folder takes its place | `choices.test.ts` |
| Tokens in logs | Request logging is off, and pages send no referrer | Review |
| The relay used to reach a private network | coturn refuses private addresses and needs credentials that expire | Review |

## Known gaps in 0.1.0

- No second factor for hosts. Use a long, unique password.
- Recordings are not encrypted at rest. Use disk encryption if the server is not yours.
- Pack links cannot be withdrawn one at a time. Deleting the session ends them.
- Recordings wait unencrypted in the guest's browser storage until they upload.
- A tunnel that ends HTTPS at its provider, such as Cloudflare's, lets that provider see recordings as they upload. `docs/PRIVACY.md` says so.
- A connected AI tool passes transcripts to whoever runs it.
- The Mac app includes ffmpeg, whisper.cpp and cloudflared, and does not update itself. Get new versions by hand.
- No independent security review has been done.
