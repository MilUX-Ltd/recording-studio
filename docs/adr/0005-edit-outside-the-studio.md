# 5. Edit outside the studio, with Claude

Status: accepted. Version 0.1.0. The button is replaced by [ADR 8](0008-optional-ai-tools-over-mcp.md).

## Decision

The studio has no editor. It produces an edit pack, and a link that opens only that pack and expires after seven days. The pack carries its own instructions. An edit is a small JSON file listing what to keep. The tools in this repository check it and render it with ffmpeg on the editor's own computer.

## Consequences

- Claude Code can fetch a recording without the host's password, and can edit by changing a text file that a person can read and correct.
- Heavy rendering stays off the server.
- Transcription runs on the editor's computer with whisper.cpp, so the studio sends no voices to any outside service.
- Anyone with the link can download that recording until it expires. The interface says so.
