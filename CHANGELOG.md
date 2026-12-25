# Changelog

Versions follow [Semantic Versioning](https://semver.org). What counts as the public interface is in [CONTEXT.md](CONTEXT.md).

## 0.1.0, unreleased

First version.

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
- Optional connection for AI tools, over MCP, with skills for recording and editing. Off until the owner turns it on.
- If the host goes ahead without the end of someone's recording, and that person comes back, the rest still uploads and the recording is made again in full.
- Settings in the studio: recordings with their size, download and delete, free space, AI tools, and what the installer chose.
- Accounts for other people. The owner invites them, resets a password or removes them. Each sees only their own recordings. When a studio is updated, its first account becomes the owner.
- Downloads include finished episodes.
- Finished episodes made and played in the studio.
- Command-line tools to download, transcribe, check, preview and render an edit.
- The Mac app leads you to a first test recording, then helps you add guests, transcripts and an AI assistant one at a time. It connects to Cloudflare as soon as you paste the command, and checks from outside that guests can get in.
- Guides for hosts, guests and each way of running it, from download to a finished episode, with common questions.
- Hardened against strangers and hostile guests after a security read. The threat model lists what was added.
- The Mac app updates itself, only while the studio is off.
- Three ways to run it: a Mac app, a home server behind a tunnel, and a cloud server with HTTPS and its own relay.
