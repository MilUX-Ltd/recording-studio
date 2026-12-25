# Lessons

Faults that surprised us, newest first. Read the ones that touch what you are changing.

## Silence cannot be judged from a glance at the level (0.1.0)

A warning for silent microphones read the level meter once a second. People pause, so it raised false alarms. A warning to stop talking has to be right, so the recorder now notes when any recorded sample was last above the noise. Found by a test with a voice that comes and goes.

## Electron waits for its own first script (0.1.0)

The Mac app hung at launch with nothing in the log. `await app.whenReady()` at the top of a module waits for an event that Electron sends only once that module has finished loading. Use `app.whenReady().then(...)`.

## electron-builder leaves out folders called node_modules (0.1.0)

The packaged app had no packages, and only the packaged app, because every test ran from the source folder. `mac/electron-builder.yml` names that folder on its own. Check a packaged app, not only a running one.

## The image builds a page that uses a server file (0.1.0)

The Docker image failed to build after the page and the server began to share `server/risks.ts`, because only `web/` was copied for that step. When a file is shared across folders, look at the Dockerfile and `mac/scripts/stage.sh`.

## Chrome holds MP4 recordings back (0.1.0)

`MediaRecorder` with `video/mp4` releases data only at key frames, by default up to five seconds late, so a crashed tab lost most of a short recording. Matroska with H.264 arrives every two seconds. It is now the first choice, and the server repackages it as MP4 without compressing it again. Found by the test that kills a tab while offline.

## Two WebRTC offers at once can leave a call dead (0.1.0)

With the usual "perfect negotiation", both sides offered as soon as they met. When the offers crossed, Chrome rolled one back and then sometimes never gathered network candidates. About one join in five hung with no error. Now only one side opens. `mendLinks` restarts any link that is still not connected after eight seconds, as a safety net.

## Controls that move get misclicked (0.1.0)

Stopping a recording removed a form from the control bar, which slid Start under the pointer as someone went to press Leave, and began a new take. Start and Stop now stay in one place, nothing else moves, and Start ignores clicks for a moment after a stop.
