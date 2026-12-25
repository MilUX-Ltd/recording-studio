# Recording Studio

Your own private studio for recording conversations with people in different places. Use it for podcasts and interviews, on your own Mac or server.

You send a link. Your guests open it in Chrome, check their camera and join. They need no account and install nothing.

![Two people being recorded in the studio, with their picture quality, a "Recorded safely" label and the recording controls](docs/images/studio-recording.png)

Status: 0.1.0, an early version. Do a test recording before you rely on it.

## Why it is good at this

- **Full quality.** Each person is recorded on their own computer, at the highest resolution their camera offers, up to 4K. Sound is uncompressed. A poor connection spoils the call, never the recording.
- **Hard to lose.** Every two seconds are saved on the guest's own disk first, then uploaded. If their browser crashes, they open the link again and the rest arrives.
- **Tells you when to stop talking.** If someone's recording is at risk, you are told to pause and what to do. If only the call is weak, you can carry on.
- **Lined up for you.** Every voice starts at the same moment and stays in time to the end. Shared screens are recorded too.
- **Yours.** Recordings go to your own disk. There is no company in the middle, no analytics and no subscription. [Where your data goes](docs/PRIVACY.md) is written down for every way of running it.
- **Works with your AI assistant, if you want.** Set up, record and edit [by chatting](docs/AI-TOOLS.md) with Claude, ChatGPT or another tool. It is off until you turn it on.

It has no editing screen, live streaming or phone app.

## Choose how to run it

| | Best for | You need | Guide |
|---|---|---|---|
| **Mac app** | Most people | A Mac with Apple silicon | [Mac app](docs/MAC-APP.md) |
| **Home server** | A machine that is always on, or a NAS full of space | Docker, a domain name | [Home server](docs/HOSTING.md#home-server) |
| **Cloud server** | Recording from anywhere, with nothing running at home | A server with a public address, a domain name | [Cloud server](docs/HOSTING.md#cloud-server) |

You choose where recordings are kept and how they are transcribed in all three. You can move from one to another later.

At home, guests reach the studio through a [secure tunnel](docs/TUNNEL.md), so you open nothing on your router.

## Guides

| For | Read |
|---|---|
| The person running a recording | [Host guide](docs/HOST-GUIDE.md) |
| The people you invite | [Guest guide](docs/GUEST-GUIDE.md), one page you can send them |
| Setting it up | [Mac app](docs/MAC-APP.md), [servers](docs/HOSTING.md), [secure tunnel](docs/TUNNEL.md), [transcripts](docs/TRANSCRIPTS.md) |
| Afterwards | [Editing](docs/EDITING.md), [AI tools and skills](docs/AI-TOOLS.md) |
| Your responsibilities | [Privacy](docs/PRIVACY.md), [security](SECURITY.md) |

## Try it from the code

You need Node 22.18 or later and `ffmpeg`.

```sh
npm install
npm run build
npm start
```

Open <http://localhost:3000> and enter the setup code from the terminal. Open the invitation link in another Chrome profile to be your own guest.

## Help improve it

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to report a problem or make a change. Start with [CONTEXT.md](CONTEXT.md) for the ideas and [architecture](documentation/architecture.md) for the code. Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## Licence

[MIT](LICENSE). The Mac app includes other people's programs under their own licences, listed in [THIRD-PARTY.md](THIRD-PARTY.md).
