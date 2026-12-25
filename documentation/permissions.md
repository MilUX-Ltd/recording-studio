# Permissions

| | Host, own session | Host, another's | Guest, own session | Pack link | Nobody |
|---|---|---|---|---|---|
| See, rename or delete a session | Yes | No | No | No | No |
| See or replace the invitation link | Yes | No | No | No | No |
| Read the title through an invitation link | Yes | With the link | Yes | No | With the link |
| Enter the studio | Yes | With the link | Until removed | No | With the link |
| Start, stop, mark, remove guests | Yes | No | No | No | No |
| Upload a track | Own tracks | No | Own tracks | No | No |
| Download a pack | Yes | No | No | That take, for 7 days | No |
| Make a pack link | Yes | No | No | No | No |

All checks are in code: `requireHost`, `ownSession`, `ownTake`, `requireParticipant` and `ownTrack` in `server/app.ts`, and the role checks in `server/studio.ts`. SQLite has no row-level security.

Hosts on one server cannot see each other's sessions. There is no administrator role. Whoever runs the server can add hosts from the command line.
