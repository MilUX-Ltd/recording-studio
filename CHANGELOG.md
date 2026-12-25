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
- Command-line tools to download, transcribe, check, preview and render an edit.
- Docker Compose setup with automatic HTTPS and a TURN relay.
