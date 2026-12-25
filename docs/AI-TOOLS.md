# Use the studio from an AI assistant

The studio works fully on its own. If you like working in an AI assistant, you can connect one and do most of the job by chatting: set up a session, get the invitation, start and stop, read the transcript, agree the edit and make the episode.

It works with any assistant that supports MCP, an open standard. That includes Claude, ChatGPT, Cursor and tools that run a model on your own computer.

![Approving an AI tool in the studio](images/ai-approve.png)

## What it can and cannot do

| It can | It cannot |
|---|---|
| See your sessions, who is in the studio and transcripts | Join the studio, or listen to or watch recordings, beyond still pictures of an edit |
| Create sessions and invitation links | Agree to be recorded for anyone |
| Start and stop recording, mark moments | Delete anything |
| Tell you when someone's recording is at risk | Change settings, passwords or invitation links |
| Save edits and make episodes | See other hosts' sessions |

Everyone still joins in Chrome, you included.

**Before you connect one,** know that transcripts and pictures from your edits go to whoever runs the assistant. Check that your guests would be happy with that. To keep everything on your own machines, use an assistant that runs a local model.

## Turn it on

It is off until you choose it.

- **Mac app:** select **Set up** beside AI tools, then **Let AI tools connect**.
- **Server:** in the studio, open **Settings**, then **AI tools**, and select **Turn on**. Only the owner can.

The address to copy is then in **Settings**, under **AI tools**. It ends in `/mcp`. Everyone with an account connects their own tools, which reach only their own recordings.

![The AI tools page in Settings, with the address to copy](images/settings-ai.png)

Whoever runs the server can decide this for good instead, with `AI_TOOLS=true` or `AI_TOOLS=false` in `.env`.

You also need [transcripts](TRANSCRIPTS.md) turned on, or there is nothing to edit from.

## Connect your assistant

You add the address, the assistant opens the studio, and you sign in and approve it. There is no key to copy.

| Assistant | How |
|---|---|
| **Claude** (web, desktop, phone) | Open [Connectors](https://claude.ai/customize/connectors), select **Add**, then **Add custom connector**, and paste the address. On a Team or Enterprise plan an owner adds it first |
| **ChatGPT** | In Settings, **Apps & Connectors**, **Advanced settings**, turn on **Developer mode**. Then create an app with the address and choose OAuth. Some plans only allow tools that read, which is not enough to record or edit |
| **Claude Code** | `claude mcp add --transport http recording-studio <address>`, then `/mcp` to sign in |
| **Cursor and others** | Add a remote or HTTP MCP server with the address |

The Claude and ChatGPT apps connect over the internet, even on your own Mac. They need the studio's public address, so choose [your own web address](TUNNEL.md) first. Tools that run on the same computer, such as Claude Code and Cursor, can use `http://localhost:3000/mcp`.

These menus change often. If yours looks different, search its help for "custom connector" or "MCP".

To disconnect one, open **Settings**, then **AI tools**, and select **Disconnect**. It stops straight away. A tool you have not used for 90 days is disconnected by itself.

## Try saying

- "Set up a session called Beekeeping with Sam and write me an invitation to send."
- "Is everyone ready?"
- "Start recording." Later: "Mark that, it was a great story." Then: "Stop."
- "Read the transcript and suggest what to cut. I want about 25 minutes."
- "Make a draft." After you have watched it on the session page: "Good. Make the finished one."

## Skills

A skill is a short set of instructions that teaches an assistant how to do a job well. There are four in the [skills](../skills) folder:

| Skill | For |
|---|---|
| [set-up-studio](../skills/set-up-studio/SKILL.md) | Choosing how to run a studio, and setting it up one checked step at a time |
| [look-after-studio](../skills/look-after-studio/SKILL.md) | On and off, updates, backups, and finding out why guests cannot get in |
| [record-conversation](../skills/record-conversation/SKILL.md) | Planning, inviting, recording and handing over, through the connection above |
| [edit-recording](../skills/edit-recording/SKILL.md) | Agreeing and making an edit, through the connection or with files on your computer |

They use the open `SKILL.md` format and name no particular assistant.

- **Coding assistants** that open this repository find them by themselves, in `.claude/skills` or `.agents/skills`.
- **To use one everywhere,** copy its folder to where your assistant keeps skills, such as `~/.claude/skills` for Claude Code.
- **Claude apps:** zip the skill's folder and upload it with your other skills in settings.
- **Anything else:** paste the text of `SKILL.md` into your project's instructions.

The first two need no connection to the studio, because there may not be one yet. To use them in any assistant that can read web pages, say this:

> Read https://raw.githubusercontent.com/MilUX-Ltd/recording-studio/main/skills/set-up-studio/SKILL.md and help me set up a recording studio.

The skills tell your assistant never to ask for passwords or tokens. If one asks anyway, do not give it. You enter those yourself, in the app or on the server.

The connection works without the skills. They make the results better and more consistent.
