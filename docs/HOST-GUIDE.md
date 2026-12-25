# Host guide

How to record a conversation, from invitation to finished files.

![A short film of a host inviting a guest, recording and seeing the result](images/host.gif)

## Before the day

1. **Create a session.** Give it a name your guests will recognise. One session is one conversation, and can hold several recordings.

   ![The sessions page, with a box for the name of a new session](images/sessions.png)

2. **Check what guests agree to,** before you send anything. Everyone must agree to be recorded before they can join. Open **What guests agree to** and say how you will use the recording, who will see it and how long you keep it. For example:

   > I agree that Holly may record my video, my voice and any screen I share, and publish an edited version as a podcast. She keeps the full recording for a year, then deletes it. I can ask her to take something out before it is published.

   The words each person agreed to are kept with their name and the time. Your next session starts with the same words.
3. **Send the invitation link.** Everyone uses the same one. [An invitation you can copy](#an-invitation-you-can-copy) is below.

   ![A session page with the invitation link and buttons to copy it or go to the studio](images/session-new.png)

4. **Rehearse once** with your real camera, your real microphone and someone on another network. A test inside one house does not show whether outside guests can connect.

### An invitation you can copy

> Thank you for joining me on Tuesday at 2pm. Please open this link five minutes early, in Google Chrome on a computer, not a phone:
>
> (your invitation link)
>
> There is nothing to install and no account to make. Headphones help a lot. If you use a work laptop, please open the link the day before to check that the camera is allowed. At the end, keep the page open until it says your recording is uploaded.
>
> What to expect: https://github.com/MilUX-Ltd/recording-studio/blob/main/docs/GUEST-GUIDE.md

## On the day

1. Select **Go to the studio**. Choose your camera and microphone, and wear headphones if you can. Without them, your microphone picks up your guests.
2. Wait for your guests. Each person has a caption with their picture quality.
3. Select **Start recording**. Everyone sees a countdown.
4. Select **Mark this moment** when something is worth finding later, or when someone stumbles and starts again. Add a note if it helps.
5. Select **Stop recording**. You can start another in the same session.
6. Ask everyone to stay until their page says their recording is uploaded.

![The studio during a recording](images/studio-recording.png)

### The other buttons

| Button | What it does |
|---|---|
| **Mute** | Stops the others hearing you. Your recording is silent for that time too |
| **Share screen** | Shows your screen, and records it as its own video, with its sound if you share a browser tab. Guests can share too |
| **Remove**, under a guest | Ends their call. What they recorded still uploads. To stop them coming back, select **Replace the link** on the session page as well |
| **Leave** | Takes you out. If you leave during a recording, the others are still recorded until you stop it |

### What the captions mean

| Caption | Means | Do |
|---|---|---|
| Recorded safely | Their computer is recording and saving | Carry on |
| Weak connection | You may not hear each other well. The recording is not affected | Carry on, or ask them to repeat for your sake |
| Not recording yet | Their computer has not started. This is normal for a few seconds | If it lasts, ask them to reload the page |
| Connecting | The call to them is being made. This is normal for a few seconds | If it lasts, ask them to reload the page |
| You cannot see or hear each other. Recording still works | Their network blocks the call | See [If a guest cannot see or hear you](TUNNEL.md#if-a-guest-cannot-see-or-hear-you) |
| Recording at risk | Something could cost you their recording | Pause, and follow the message |

### When you are told to pause

![The "Pause the conversation" message, saying whose recording is at risk and what to do](images/studio-pause.png)

You see this only when talking on could lose something: a camera or microphone has stopped, a microphone is silent, nothing is being saved, a disk is nearly full, a computer cannot keep up, or a guest has gone. It says who, and what to do.

Stop talking, but **leave the recording running**. The message goes when the problem does. The moment is marked, so you can find and cut it later. If someone has to reload the page, they start being recorded again as soon as they are back.

If you would rather start clean, stop and start a new recording. Nothing recorded so far is lost.

## Afterwards

![A finished recording, with each person's files and state](images/session-ready.png)

The session page shows each file arrive. When everything is in, the studio lines up the sound and video, then writes a transcript if you [set that up](TRANSCRIPTS.md). You can then **listen** to everyone together, or select **Download everything** to get one `.tar` file. A Mac opens it when you double-click it, and so does Windows 11.

### Make an episode

The studio does not have an editing screen. Choose the way that suits you.

**In an editing program you know,** such as DaVinci Resolve, Final Cut Pro or GarageBand:

1. Select **Download everything** and open the file.
2. Import the files in `synced`. There is one for each voice, and they all start at the same moment. Line up their left edges and they stay in time to the end. For a sound-only episode, that is all you need.
3. For video, import the files in `video`. They start when each camera started, so they do **not** line up by their left edges. Use your program's option to synchronise by sound, against that person's file in `synced`. Or place each one by hand: its `offset` in `manifest.json` is how many seconds after the start it belongs.
4. Mute the sound inside the videos. The files in `synced` are the good ones.

Videos are usually `.mp4`. Some computers can only record `.mkv` or `.webm`, which a few editing programs do not open. The free program [HandBrake](https://handbrake.fr) turns them into `.mp4`.

**By chatting,** if you connected an [AI tool](AI-TOOLS.md) and turned on [transcripts](TRANSCRIPTS.md). Ask it to read the transcript and suggest an edit. Drafts and finished episodes play on the session page.

**With the free tools in this project,** if you are used to a command line. Select **Get an editing link**, which lets a person or tool download this recording for seven days without your password. Treat it like the recording itself. [Editing](EDITING.md) explains the rest.

### If a guest left too soon

Ask them to open the invitation link again, in the same browser on the same computer. The rest uploads by itself. If they cannot, open **Is an upload stuck?** and select **Use what has arrived**. If they come back later, the rest still uploads and the recording is made again in full.

### Free some space

Open **Settings**, then **Recordings**. It shows how much space is free, about how long you can still record, and every recording of yours with its size.

![The Recordings page in Settings, with free space and a Download and Delete button for each recording](images/settings-recordings.png)

1. Select **Download**. You get one `.tar` file with everything: the original video and sound, the lined-up versions, the transcript and any episodes.
2. Open it and play something from it. The studio says when it has sent the whole file, but only you can check that your copy works.
3. Select **Delete**. The studio warns you if you have not downloaded the recording since it last changed.

Deleting cannot be undone. It does not touch copies you downloaded. To delete a session and all its recordings at once, use the button at the bottom of its page.

## Let someone else use your studio

The person who made the first account owns the studio. Only the owner sees **People** in Settings.

![The People page in Settings, with a link to send and a list of accounts](images/settings-people.png)

1. Type who it is for, select **Make an invitation**, and send them the link. It works once, for seven days.
2. They choose their own name, email and password.

They can then invite guests, record, download and delete, and connect their own AI tools. They see only their own sessions. You see their name, email and how much space they use, but not their recordings. You could still reach the files on the server's disk, and their invitation page says so.

- **If they forget their password,** select **New password link** and send it to them. If you forget yours, [reset it on the server](HOSTING.md#add-a-host-or-reset-a-password).
- **To stop them using it,** select **Remove**. This deletes their recordings too, so ask them to download what they want first.

## How much space it takes

| Picture | Each person, each hour |
|---|---|
| 4K | About 13 GB |
| 1080p | About 6 GB |
| 720p | About 4 GB |

For example, an hour with two people in 4K is 2 × 13 = 26 GB. The voices, a mix and any episodes add a few more. Making the files ready briefly needs room for a second copy of the largest one, so have 45 GB free.

Uploading takes time too. An hour in 4K takes about an hour and a half on a connection that sends 20 megabits a second. Much of that happens while you talk.

## Getting a good recording

- Wear headphones, all of you. It makes the biggest difference to sound.
- Close other programs, above all other video calls. 4K is hard work for a computer. If someone's fan roars or their picture stutters, ask them to choose 1080p.
- Plug laptops in.
- Face a window rather than sitting with your back to it.
- Record the first minute, stop and listen to it. Then start properly.
