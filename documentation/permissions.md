# Permissions

| | Host, own session | Host, another's | Guest, own session | Pack link | Nobody |
|---|---|---|---|---|---|
| See, rename or delete a session | Yes | No | No | No | No |
| See or replace the invitation link | Yes | No | No | No | No |
| Read the title through an invitation link | Yes | With the link | Yes | No | With the link |
| Enter the studio | Yes | With the link | Until removed | No | With the link |
| Start, stop, mark, remove guests | Yes | No | No | No | No |
| Upload a track | Own tracks | No | Own tracks. Once removed, new ones for a day only | No | No |
| Download a pack | Yes | No | No | That take, for 7 days | No |
| Make a pack link | Yes | No | No | No | No |
| Delete a recording | Yes | No | No | No | No |

| | Owner | Other hosts | Guests, AI tools, nobody |
|---|---|---|---|
| Give, reset or remove accounts | Yes | No | No |
| See each person's name, email and space used | Yes | No | No |
| Turn AI tools on or off for the studio | Yes, unless `AI_TOOLS` decides | No | No |
| See where recordings are kept | Yes | No | No |
| See free space, their own recordings, how transcripts are made | Yes | Yes | No |
| Change their own password | Yes | Yes | No |

A connected AI tool acts as its host, within its host's own sessions, with less: it can see and create sessions, read the invitation link and transcripts, start and stop, mark, save edits and make episodes. It cannot delete or rename, replace links, remove guests, make pack links, download recordings or connect other tools. `whoIs` in `server/oauth.ts` checks its key.

All checks are in code: `requireHost`, `requireOwner`, `ownSession`, `ownTake`, `requireParticipant` and `ownTrack` in `server/app.ts`, and the role checks in `server/studio.ts`. SQLite has no row-level security.

The first account is the owner. The owner cannot open other hosts' sessions through the studio. Whoever runs the server can reach every file on it, and can add hosts or reset a password from the command line.
