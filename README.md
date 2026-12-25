# Recording Studio

Record podcasts and interviews with people in different places, at the full quality of everyone's own camera and microphone, on a server you control.

You send a link. Your guests open it in Chrome, check their camera and join. No account, nothing to install. Each browser records its own camera and microphone locally, so a poor connection affects the call but not the recording. The recordings upload while you talk, and arrive lined up in time and ready to edit.

Status: 0.1.0, an early version. Do a test recording before you rely on it.

## What it does

- **Records at the source.** Video at the highest resolution each camera offers, up to 4K. Sound as uncompressed 24-bit WAV.
- **Survives trouble.** Every two seconds of recording is saved on the guest's own disk first. If their connection drops or the browser crashes, they open the link again and the rest uploads.
- **Lines everyone up.** Each voice becomes one file. All start together, run at the same speed and have the same length, even when sound cards drift.
- **Keeps the call private.** Live video goes directly between participants, encrypted end to end.
- **Hands over to an editor.** One button gives [Claude Code](https://claude.com/claude-code) a link to the recording, with [instructions and tools](docs/EDITING.md) for transcribing, cutting and rendering it with you. Or download the files and use any editor.
- **Records shared screens** as separate tracks, and lets the host mark moments to come back to.

It does not have an editor, live streaming or a mobile app.

## Two kinds of user

| | Host | Guest |
|---|---|---|
| Gets in with | Email and password | An invitation link |
| Can | Create sessions, start and stop recording, mark moments, remove guests, download and delete recordings | Choose a camera and microphone, join, mute, share a screen, leave |
| Must | Look after the server | Agree to be recorded, and keep the tab open until the upload finishes |

## Try it on your own computer

You need Node 22.18 or later and `ffmpeg`.

```sh
npm install
npm run build
npm start
```

Open <http://localhost:3000/setup> and enter the setup code from the terminal. Open the invitation link in another window to be your own guest.

## Put it on a server

Guests need to reach the studio over HTTPS, so it needs a server with a public address and a domain name. With Docker:

```sh
cp .env.example .env    # fill in the two values
docker compose up -d
docker compose logs app # shows the setup code
```

[docs/HOSTING.md](docs/HOSTING.md) covers the firewall, disk space, backups, updates, and keeping the recordings at home behind a small cloud server.

## Before you record people

You are responsible for what you record. Guests must tick a box to agree before they can join, and the time is stored. Tell them how you will use the recording and how long you will keep it. Deleting a session deletes its files from the server.

## For developers

| Command | Does |
|---|---|
| `npm run check` | Type checks |
| `npm test` | Server, alignment and editing-tool tests. Needs `ffmpeg` |
| `npm run e2e` | Several simulated people in Chromium, recording together. First run `npx playwright install chromium` |
| `npm run host -- set "Name" name@example.com` | Adds a host or resets a password |

Start with [CONTEXT.md](CONTEXT.md) and [documentation/architecture.md](documentation/architecture.md). Report security problems as [SECURITY.md](SECURITY.md) describes.

## Licence

[MIT](LICENSE)
