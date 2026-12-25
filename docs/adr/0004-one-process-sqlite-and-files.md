# 4. One process, SQLite and plain files

Status: accepted. Version 0.1.0. Where recordings go is changed by [ADR 6](0006-recordings-apart-from-the-database.md).

## Decision

One Node process serves the web app, the API, the WebSocket and the ffmpeg jobs. Records are in one SQLite file through Node's built-in `node:sqlite`. Recordings are ordinary files beside it. Node runs the server's TypeScript directly.

## Consequences

- Backing up is copying one folder. There is no queue, object store or database server.
- Jobs run one at a time so that ffmpeg does not slow uploads. Building a long recording can take a few minutes.
- It cannot be spread over several servers. For its purpose that is fine.
- `node:sqlite` is marked experimental in Node 22. All access goes through `server/db.ts`, so it could be replaced there.
