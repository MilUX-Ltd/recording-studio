# Lessons

Faults that surprised us, newest first. Read the ones that touch what you are changing.

## The updater asks for an administrator when it cannot write (1.0.0)

The part of Electron that puts an update in place checks whether it may write to the app and to the folder around it. If not, it asks for an administrator's password and leaves the new app owned by the system. Two things cause that. Someone who is not an administrator cannot write to `/Applications`, so the guide sends them to the Applications folder in their home. And macOS stops one program changing another program's app, so a copy started from a script counts as the script. To try an update by hand, open the app with `open`, never by its path. Every earlier test ran as an administrator, so none showed it.

## A guide written from documentation is a guess (0.1.0)

The tunnel steps said to copy a token, select Continue and paste the token later. The real page keeps Continue grey until the connection is up, hides the middle of the token and opens on instructions for Windows. The first person to try it was stuck at once. The app now connects as soon as the command is pasted. When a guide describes someone else's screen, have a person walk through it.

## One odd request could stop everything (0.1.0)

`new URL('//', base)` throws, and it ran inside the server's `upgrade` event, where nothing catches. A stranger could stop the studio with one line. So could a connection that reset at the wrong moment, because a socket with no `error` listener ends the process. Fastify protects its own routes from both. Anything hung directly on the server is ours to protect. Found by a security read, not by any test.

## A limit on size is not a limit on memory (0.1.0)

Large pieces were read in full before the studio asked who was sending them, on every route, so strangers could fill its memory. Asking who is sending a large body belongs in `onRequest`, before the body is read.

## One refused write ended a recording (0.1.0)

Pieces are saved in a chain of promises. When one save failed, every later link was skipped, so the rest of that voice was never kept, and the guest was still told that it had uploaded. A private window refuses to store more than about 1 GB while reporting that it has ten, so this came after an hour. Now a refused piece is tried again after dropping copies the server has, then held in memory. Nothing in that chain may throw. Worse, a browser that is full can report that it saved a piece and keep something it cannot read, so each piece is now read back before it counts. Only an hour-long recording found it.

## Computers under strain drop sound, and the clock does not stop for it (0.1.0)

In the same hour the microphone lost about a second in several small pieces. We had fitted one steady rate to the whole recording, which put the voice up to half a second out in the middle. `findGaps` now finds each loss and puts silence there. The host is warned while it happens.

## Silence cannot be judged from a glance at the level (0.1.0)

A warning for silent microphones read the level meter once a second. People pause, so it raised false alarms. A warning to stop talking has to be right, so the recorder now notes when any recorded sample was last above the noise. Found by a test with a voice that comes and goes.

## An app with no certificate still needs a signature (0.1.0)

The first Mac app that GitHub built skipped signing, because it had no certificate. electron-builder changes Electron's files, so the signature they came with no longer matches. A Mac with Apple silicon calls such a download "damaged" and offers no way to open it. `mac/scripts/sign-locally.cjs` now signs every build without naming anyone, and the workflow checks it and records with the packaged app.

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

## Asking for a new web address too early hides it (0.1.0)

A Mac that looks up a name before it exists is told "no such name", and can remember that for half an hour. The app's own check of a new tunnel address would have caused the fault it was looking for. `mac/reach.ts` asks 1.1.1.1 directly, and only uses the Mac's usual lookup once the name exists.

## "Complete" makes the guest's browser delete its copy (0.2.0)

When the host chose **Use what has arrived**, the server marked the track as finished. If the guest came back later, it answered "complete", and their browser deleted the part that had never been sent. The server had also deleted any pieces from after the gap. Nothing may tell the browser that a track is complete unless every piece is on the server. Found by reading, when an assistant followed the set-up skills and asked what the button did.
