# Tests

`npm test`, `npm run check`, `npm run e2e` and `test/docker.sh` run in CI on every push.

## What is checked

| Rule | Where |
|---|---|
| Setup needs the code and works once; only the right password signs in | `test/access.test.ts` |
| Hosts cannot see each other's sessions; other sites cannot act for a host | `test/access.test.ts` |
| A stranger cannot stop the studio, fill its memory or keep the host out, and a guest cannot spoil or bloat everyone's files | `test/abuse.test.ts` |
| The owner gives, resets and removes accounts, and nobody else can; hosts cannot reach each other's recordings; an older studio keeps everything when it is updated | `test/hosts.test.ts`, `e2e/studio.e2e.ts` |
| A recording is marked as downloaded only when all of it was sent, and deleting it leaves the others | `test/hosts.test.ts`, `e2e/studio.e2e.ts` |
| Consent is required and its time is stored; replaced links stop working | `test/access.test.ts` |
| Guests cannot touch each other's tracks; damaged chunks are refused | `test/access.test.ts` |
| People who start at different times line up within 2 ms, and video within 10 ms | `test/pack.test.ts` |
| A slow sound card is corrected to within 3 ms after three minutes | `test/pack.test.ts` |
| Sound that a busy computer dropped leaves a gap of the right length | `test/pack.test.ts`, `test/sync.test.ts` |
| A guest whose storage is full loses no sound, and is never told it uploaded when it did not | `e2e/studio.e2e.ts` |
| Missing chunks are reported, and the host can finish without them | `test/pack.test.ts` |
| A damaged track does not cost the others, and its data is kept | `test/pack.test.ts` |
| Pack links expire, cannot be altered and open only their own files | `test/access.test.ts`, `test/pack.test.ts` |
| Rendered cuts keep sound and picture together | `test/tools.test.ts` |
| Nothing is offered to AI tools unless turned on; approval, keys and disconnecting; one host's tool cannot reach another's | `test/ai-tools.test.ts` |
| An AI tool can go from nothing to a finished episode, and has no way to delete | `test/ai-tools.test.ts` |
| What counts as a risk, and when it is raised and cleared | `test/risks.test.ts`, `e2e/studio.e2e.ts` |
| Storage, relay and speech choices | `test/choices.test.ts` |
| The server stops and returns during a recording | `e2e/restart.e2e.ts` |
| Half-finished Mac app settings cannot stop the studio, and each way an address can fail has its own advice | `test/mac-app.test.ts` |
| The Mac app leads a new person to a working recording, takes them through their own address, keeps guests' links when other settings change, and hides secrets | `mac/test/app.e2e.ts`, on the packaged app each time GitHub builds it |
| The version is the same everywhere it is written | `test/version.test.ts` |
| Only a later version counts as an update | `test/mac-updates.test.ts` |
| Updates are offered only while the studio is off, and a copy that cannot update itself says where to get the new one | `mac/test/app.e2e.ts` |
| The release script signs an app, and an installed copy downloads a newer one, replaces itself and opens again | `mac/test/update.e2e.ts`, on GitHub's Mac with a made-up certificate. Apple's approval is checked only in a real release |
| The server script does not stop a busy studio, starts the right parts, keeps a token hidden and says why guests cannot get in | `test/studio-script.test.ts`, and `test/docker.sh` on GitHub |
| The Docker set-up starts, and the backup, restore and password commands in the guide work | `test/docker.sh`, on GitHub |
| Three people record together and the result renders | `e2e/studio.e2e.ts` |
| A guest who goes offline and then crashes loses no more than the last few seconds | `e2e/studio.e2e.ts` |
| Screens are separate tracks; muted means silent | `e2e/studio.e2e.ts` |
| A 4K camera produces a 4K file | `e2e/studio.e2e.ts` |
| No page has a fault that an automated accessibility checker can find | `e2e/studio.e2e.ts` |

## Not checked by any test

Most serious first.

1. Real cameras, microphones and computers. The tests use Chromium's simulated devices and software encoding. Do a real rehearsal, above all in 4K.
2. Calls between different networks. The relay settings were tried by hand over UDP on one machine; TCP was not confirmed. GitHub checks only that the relay starts. Test both after installing.
3. Recordings of an hour or more. One with simulated people was made by hand, and found two serious faults. Repeat it after changing how recordings are saved or sent.
4. Transcripts of ordinary, untidy speech. A real model was tried by hand on a clear recording. The tests use made-up words.
5. Browsers other than Chrome, and Chrome on Windows.
6. Screen readers and keyboard-only use. An automated checker (axe, WCAG 2.2 AA) finds no faults, but it catches only some kinds.
