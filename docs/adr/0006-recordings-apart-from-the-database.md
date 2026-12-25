# 6. Keep recordings apart from the database

Status: accepted. Version 0.1.0. Changes part of [ADR 4](0004-one-process-sqlite-and-files.md).

## Decision

`RECORDINGS_DIR` says where recordings go. `DATA_DIR` holds only the database, and must be a disk in the machine. Whoever installs the studio chooses the first freely, including a NAS.

## Why

An hour with several people in 4K fills a small server's disk, and people who record at home often have a NAS. SQLite relies on file locks that network shares do not provide properly, and can be damaged there.

## Consequences

- There are two things to back up.
- The recordings folder can vanish while the studio runs. The studio marks it with a file, refuses to start a recording without it, and never quietly creates an empty one in its place. Browsers hold on to what they could not send.
