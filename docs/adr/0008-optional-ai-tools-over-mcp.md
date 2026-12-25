# 8. Optional AI tools, over MCP

Status: accepted. Version 0.1.0. Replaces the hand-over button in [ADR 5](0005-edit-outside-the-studio.md). Its edit pack, link and tools stay.

## Decision

The studio names no AI product and works fully without one. An installer can turn on an MCP server at `/mcp`, inside the same process. Each host connects a tool by approving it on a page in the studio, using OAuth 2.1 as MCP describes.

The tools cover the workflow: sessions, recording, moments, transcripts, edits and episodes. Nothing there deletes, removes a guest, replaces a link or changes a setting.

## Why

People use different assistants. MCP is the standard they share. Signing in through OAuth means a host never pastes a password or key into a chat. Someone who misreads a transcript, or an assistant that obeys text inside one, must not be able to destroy a recording.

## Consequences

- Two more run-time dependencies: the MCP SDK and Zod, which it uses to describe tools. Writing the protocol ourselves would cost more to keep right, because it changes.
- The server can now make episodes, so that a host with no terminal gets a finished file. It does so at low priority, and never while someone records.
- An assistant sees transcripts. The approval page and [the privacy guide](../PRIVACY.md) say so.
- An assistant cannot warn the host unasked. The studio page does that.
