# 2. Connect participants directly, without a media server

Status: accepted. Version 0.1.0.

## Context

People need to see and hear each other. The choice is a direct connection between every pair, or a media server (an SFU such as LiveKit or mediasoup) that forwards everyone's video.

## Decision

Direct WebRTC connections, with coturn as a relay for networks that block them. The live picture is limited to about 360 lines and 600 kbit/s for each viewer, which leaves room for uploads.

## Consequences

- One small server is enough, and there is one less service to run and patch.
- Calls are encrypted end to end between participants, and the relay cannot read them.
- Each person sends a copy to every other person, so six is the sensible limit.
- If larger groups are ever needed, `web/src/call.ts` is the only part that would change. Recording does not depend on it.
