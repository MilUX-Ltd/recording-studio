# 1. Record in each participant's browser

Status: accepted. Version 0.1.0.

## Context

The recording must be as good as each guest's camera, whatever their connection. Guests should not install anything.

## Decision

Each browser records its own camera and microphone, writes every two-second chunk to IndexedDB, and uploads chunks as it goes. The server confirms a chunk only once it is on disk. The live call is separate and is never recorded.

- Video uses `MediaRecorder` with H.264 where the browser has it, because computers encode it in hardware. VP9 and VP8 are fallbacks.
- Sound is captured again through an `AudioWorklet` as uncompressed 24-bit samples. The copy inside the video file is kept for alignment.
- With headphones on, echo cancellation, noise suppression and gain control are all off, so the microphone is recorded as it is.

## Consequences

- A bad connection lowers the call quality but not the recording.
- Guests must keep the tab open until uploads finish. The interface says so, and a guest who does not can come back.
- Browsers record at a variable frame rate. The render tool makes it constant.
- Chrome on a computer is the supported browser. Others may work, but are not tested.
- We rejected recording the call on the server. It is simpler, but captures the compressed, broken-up picture the network delivers.
