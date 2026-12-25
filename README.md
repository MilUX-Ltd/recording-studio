# Recording Studio

Your own private studio for recording conversations with people in different places. Use it for podcasts and interviews, on your own Mac or server.

You send a link. Your guests open it in Chrome, check their camera and join. They need no account and install nothing.

![Two people being recorded in the studio, with their picture quality, a "Recorded safely" label and the recording controls](docs/images/studio-recording.png)

Status: 1.0.0, the first public version. It is new, so do a test recording before you rely on it.

## Why it is good at this

- **Full quality.** Each person is recorded on their own computer, at the highest resolution their camera offers, up to 4K. Sound is uncompressed. A poor connection spoils the call, never the recording.
- **Hard to lose.** Every two seconds are saved on the guest's own disk first, then uploaded. If their browser crashes, they open the link again and the rest arrives.
- **Tells you when to stop talking.** If someone's recording is at risk, you are told to pause and what to do. If only the call is weak, you can carry on.
- **Lined up for you.** Every voice starts at the same moment and stays in time to the end. Shared screens are recorded too.
- **Yours.** Recordings go to your own disk. There are no analytics and no subscription. If you use a tunnel or a rented server, its provider sits between you and your guests. [Where your data goes](docs/PRIVACY.md) is written down for every way of running it.
- **Works with your AI assistant, if you want.** Set up, record and edit [by chatting](docs/AI-TOOLS.md) with Claude, ChatGPT or another tool. It is off until you turn it on.

It has no editing screen, live streaming or phone app. [Common questions](docs/QUESTIONS.md) covers cost, browsers, numbers and what happens when things go wrong.

## Choose how to run it

| | Best for | You need | Guide |
|---|---|---|---|
| **Mac app** | Most people | A Mac with Apple silicon and Google Chrome. To invite guests, nothing more for a trial, or a domain name for an address that stays the same | [Mac app](docs/MAC-APP.md) |
| **Home server** | A machine that is always on, or a NAS full of space | Docker, a domain name | [Home server](docs/HOSTING.md#home-server) |
| **Cloud server** | Recording from anywhere, with nothing running at home | A server with a public address, a domain name | [Cloud server](docs/HOSTING.md#cloud-server) |

You choose where recordings are kept and how they are transcribed in all three. You can [move from one to another](docs/HOSTING.md#move-to-another-computer) later.

**On a Mac, [download the latest version](https://github.com/MilUX-Ltd/recording-studio/releases/latest).** Choose the file that ends in `.dmg`, then follow the [Mac app guide](docs/MAC-APP.md#install). Apple has checked the app, and it keeps itself up to date. The two servers install from this repository.

**Want some help?** Ask an AI assistant that can read web pages, such as Claude or ChatGPT:

> Read https://raw.githubusercontent.com/MilUX-Ltd/recording-studio/main/skills/set-up-studio/SKILL.md and help me set up a recording studio.

It helps you choose, then takes you through it a step at a time. Never paste a password or token into the chat. [More about skills](docs/AI-TOOLS.md#skills).

At home, guests reach the studio through a [secure tunnel](docs/TUNNEL.md), so you open nothing on your router.

## Guides

| For | Read |
|---|---|
| The person running a recording | [Host guide](docs/HOST-GUIDE.md) |
| The people you invite | [Guest guide](docs/GUEST-GUIDE.md), one page you can send them |
| Setting it up | [Mac app](docs/MAC-APP.md), [servers](docs/HOSTING.md), [secure tunnel](docs/TUNNEL.md), [transcripts](docs/TRANSCRIPTS.md) |
| Afterwards | [Making an episode](docs/HOST-GUIDE.md#make-an-episode), [editing tools](docs/EDITING.md), [AI tools and skills](docs/AI-TOOLS.md) |
| Anything else | [Common questions](docs/QUESTIONS.md) |
| Your responsibilities | [Privacy](docs/PRIVACY.md), [security](SECURITY.md) |

## Help improve it

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to run the code, report a problem or make a change. Start with [CONTEXT.md](CONTEXT.md) for the ideas and [architecture](documentation/architecture.md) for the code. Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## Licence

[MIT](LICENSE). The Mac app includes other people's programs under their own licences, listed in [THIRD-PARTY.md](THIRD-PARTY.md).
