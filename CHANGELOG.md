# Changelog

Versions follow [Semantic Versioning](https://semver.org). What counts as the public interface is in [CONTEXT.md](CONTEXT.md).

## 1.0.0, 26 December 2026

The first public version. It has everything below. From here, a change that breaks something you rely on raises the first number.

- The Mac app can be downloaded, signed by MilUX Ltd and checked by Apple.

## 0.3.0, 25 December 2026

A test version. It was not published.

Added:

- Skills that help an AI assistant take someone through setting up a studio and looking after it.
- `deploy/studio.sh` turns a server on and off, refuses to stop one that is busy, and says why guests cannot get in.
- Every skill carries a version.

## 0.2.0, 25 December 2026

A test version. It was not published.

Everything from 0.1.0 is kept when you update. The first account becomes the owner.

Added:

- Settings in the studio: recordings with their size, download and delete, free space, AI tools, and what the installer chose.
- Accounts for other people. The owner invites them, resets a password or removes them. Each sees only their own recordings.
- The owner turns AI tools on and off in Settings. `AI_TOOLS` still decides it if you set it.
- Downloads include finished episodes.

Fixed:

- If the host goes ahead without the end of someone's recording, and that person comes back, the rest still uploads and the recording is made again in full. Before, their browser deleted the part that had not been sent.
- The top bar fits on a phone.

## 0.1.0, 25 December 2026

First version. It was a test version and was not published.

- Hosts sign in and create sessions. Guests join with a link and must agree to be recorded.
- Green room to choose and check a camera and microphone.
- Live call between up to six people, with screen sharing.
- Each person is recorded in their own browser at full camera resolution, with uncompressed sound.
- Recordings upload during the call, and resume after a lost connection, a closed tab or a crash.
- Edit packs: voices aligned and corrected for drift, original video, markers and a manifest.
- Shared screens are recorded with their sound.
- Moments of sound lost by an overloaded computer leave a gap, so that voices stay in time.
- The host is told to pause when someone's recording is at risk, and what fixes it.
- Transcripts by themselves, on this computer, on your own speech server or by a service.
- Recordings can be kept on another disk or a NAS.
- Hosts choose the words guests agree to.
- Optional connection for AI tools, over MCP, with skills for recording and editing. Off by default.
- Finished episodes made and played in the studio.
- Command-line tools to download, transcribe, check, preview and render an edit.
- The Mac app leads you to a first test recording, then helps you add guests, transcripts and an AI assistant one at a time. It connects to Cloudflare as soon as you paste the command, and checks from outside that guests can get in.
- Guides for hosts, guests and each way of running it, from download to a finished episode, with common questions.
- Hardened against strangers and hostile guests after a security read. The threat model lists what was added.
- The Mac app updates itself, only while the studio is off.
- Three ways to run it: a Mac app, a home server behind a tunnel, and a cloud server with HTTPS and its own relay.
