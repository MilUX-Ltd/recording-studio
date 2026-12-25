# 3. Line up tracks by clock, then by sound

Status: accepted. Version 0.1.0.

## Context

Tracks start at slightly different moments on different computers. Two sound cards that both claim 48 kHz can also drift apart by a few hundred milliseconds in an hour, which is plainly audible in conversation.

## Decision

1. Every browser estimates the server's clock from its quickest ping, and stamps the start of each track with it.
2. While recording, each browser notes how many samples it has captured at a given server time, every two seconds. The server fits a line to these to find the true speed of that sound card, and resamples the voice to exactly 48 kHz.
3. Each camera file is matched to the same person's microphone by comparing their sound, which removes the unknown delay in starting the video.

## Consequences

- Stems start together, run at the same speed and have the same length. Any editor can lay them side by side.
- If someone was silent or muted, their video falls back to the clock. `alignedBy` in the manifest says which was used.
- For takes under two minutes the drift is too small to measure or to matter, and is ignored.
- What remains is the network delay people heard during the call. Every remote recording has it.
