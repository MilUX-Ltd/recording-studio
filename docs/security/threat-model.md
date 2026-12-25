# Threat model

## What matters

1. Recordings: people's faces, voices and unpublished words.
2. Host accounts, which each reach their own recordings, and the owner's, which can remove the others.
3. Being able to record when the guest is there.

## Who might cause trouble

A stranger who finds the site. An AI tool that has been misled. Someone who gets hold of an invitation link. A guest who goes looking. Someone on the same network as a guest. Anyone who controls the server itself can reach everything, and is out of scope.

## Threats and controls

| Threat | Control | Checked by |
|---|---|---|
| A stranger claims a new studio before its owner | Setup needs a code from the server log, and works once | `access.test.ts` |
| Password guessing | scrypt, at least 12 characters, 10 attempts in 15 minutes per address or IPv6 network, same delay for unknown accounts | `access.test.ts` in part |
| An account link leaks | It works once, for a week or a day, and the owner can cancel it. The token is in no log, because it follows the `#` | `hosts.test.ts` |
| One host reaches another's recordings | Every query is limited to the host's own sessions, the owner's included | `hosts.test.ts` |
| Another site acts for a signed-in host | SameSite=Strict cookie, and an Origin check on sign-in, every change and the WebSocket. No form posts, except for AI tools' keys | `access.test.ts` |
| A guest reads or changes someone else's recording | Every track belongs to one participant's token. Guests have no route that reads recordings | `access.test.ts` |
| An invitation link leaks | It only allows joining, which the host sees. The host can remove people and replace the link | `studio.e2e.ts` |
| A pack link leaks | Signed, names one take, lasts seven days, read only | `access.test.ts`, `pack.test.ts` |
| Reaching files outside a pack | Only names found in the pack are served | `pack.test.ts` |
| A hostile server writes outside the download folder | `pull` refuses paths that leave it | `tools.test.ts` |
| Hostile media exploits ffmpeg | Runs without root, privileges or capabilities in the container. Files come only from people the host invited | Review |
| Filling the disk | Limits per chunk and per track, a free-space floor, invited people only. Lined-up files and episodes cannot be much longer than the recording | `abuse.test.ts` in part |
| A stranger stops the studio or uses up its memory | Malformed connections are dropped. Large uploads are read only from someone who may send them, twelve pieces at a time. People who stop reading messages are disconnected | `abuse.test.ts` |
| A guest's browser lies about time, to spoil everyone's files | Times far from the recording are ignored. New files replace old ones only when they are finished. One unreadable track does not cost the others | `abuse.test.ts` |
| A leaked link fills the studio and shuts the host out | One place is always kept for the host | `abuse.test.ts` |
| Someone else had the host's password | A new password ends every sign-in, studio place and AI connection | `abuse.test.ts` |
| Code fetched while building the Mac app changes a release, or reaches the signing details | The build runs on GitHub, may only read the repository, and holds no secrets. The Mac that signs runs nothing from the app or its packages. A build that was tampered with would still be signed | Review |
| Someone passes off their own program as an update to the Mac app | macOS installs an update only if the same developer signed it. The signing details are on one Mac and never on GitHub. That Mac signs only a finished build of `main`, and a release stays a draft until a person publishes it | `mac/test/update.e2e.ts` for the way it works. The refusal is macOS's own |
| An update interrupts a recording | The app looks for updates and restarts for them only while the studio is off | `mac/test/app.e2e.ts` |
| Script injection through a name or title | Preact escapes text, and the content security policy allows only our own scripts | Header test |
| Someone else's AI tool is connected to a host's studio | The host must be signed in, on the studio's own page, which names the tool and where the answer goes. Codes work once, with PKCE | `ai-tools.test.ts` |
| An AI tool's key is stolen | Keys last an hour. A replaced key that is used again ends the connection. Hosts can disconnect a tool | `ai-tools.test.ts` |
| Words in a transcript or name mislead an AI tool | It has no way to delete, change settings or read files, and edits accept only known fields. Its instructions say to treat them as content | `ai-tools.test.ts` in part |
| The recordings disk disappears | Recording is refused, and no empty folder takes its place | `choices.test.ts` |
| Tokens in logs | Request logging is off, and pages send no referrer | Review |
| The relay used to reach a private network | coturn refuses private addresses and TCP, and needs credentials that expire | Review |

## Known gaps in 1.0.0

- The relay can send to the server's own public address, because two guests who both need the relay meet there. Do not rely on a firewall rule that trusts the server's own address.
- A guest can upload up to `MAX_TRACK_GB` for each track. Watch the disk if you invite people you do not know.
- One host can fill the disk for everyone. The owner sees how much each uses, but cannot set a limit.
- No second factor for hosts. Use a long, unique password.
- Recordings are not encrypted at rest. Use disk encryption if the server is not yours.
- Pack links cannot be withdrawn one at a time. Deleting the session ends them.
- Recordings wait unencrypted in the guest's browser storage until they upload.
- A tunnel that ends HTTPS at its provider, such as Cloudflare's, lets that provider see recordings as they upload. `docs/PRIVACY.md` says so.
- A connected AI tool passes transcripts to whoever runs it.
- The Mac app includes ffmpeg, whisper.cpp and cloudflared. Fixes to them arrive only with a new version of the app.
- No independent security review has been done.
