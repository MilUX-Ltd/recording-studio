# The Mac app

The whole studio in one app: nothing else to install, and no Terminal. Your recordings stay on your Mac, or on any disk or network drive you choose.

You need a Mac with Apple silicon (M1 or later), macOS 13.3 or later, and Google Chrome.

## Install

1. Go to the [latest version](https://github.com/MilUX-Ltd/recording-studio/releases/latest). Under **Assets**, download the file that ends in `.dmg`. You do not need the others.
2. Open it and drag Recording Studio to Applications. **If your Mac asks for an administrator's password,** as many work Macs do, use the Applications folder inside your home folder instead. Make one there if you need to. Otherwise every update will ask for that password too.
3. Open Recording Studio. The first time, your Mac says that it came from the internet. Select **Open**.

If your Mac says that it cannot check the app, or that the app is damaged, delete it and download it again from the link above. Every version there is signed by MilUX Ltd and checked by Apple.

You can also [build the app yourself](../documentation/building-the-mac-app.md), which needs some experience with code. Your Mac will warn you about a copy that is not signed. To open one you trust, go to **System Settings**, then **Privacy & Security**, and select **Open Anyway**.

## Your first recording

![The first screen, with three steps and a Start button](images/mac-app.png)

1. Select **Start**. The studio starts and Chrome opens.
2. In Chrome, make your account. It is a name and password on your own Mac, not with us.
3. Select **Make a test recording**. Check your camera and microphone, enter the studio, and record yourself for a minute.
4. Stop, then leave the studio. Your recording appears within a minute or so.

The app ticks off each step as you go. When all three are done, select **Carry on**.

The [host guide](HOST-GUIDE.md) covers the rest of the studio.

## Every other time

![The home screen, with the studio on](images/mac-app-home.png)

Select **Start the studio**, then **Open the studio in Chrome**. Below that are the things you can add. You can change them at any time. If the studio is on, it restarts by itself, and asks first if anyone is in it.

## Invite guests

Select **Invite guests**, then one of these:

| Choice | What happens |
|---|---|
| **Try it today** | A free address in one step, with no account. It changes each time you start the studio, so send invitations on the day. If you stop before every upload has finished, your guest's link no longer works. Good for a trial |
| **Use your own address** | The same address every time, so you can invite people ahead and a guest can come back later to finish an upload. Best for real recordings. The app takes you through it in four steps, in about 15 minutes, and checks that it works. [The same steps in full](TUNNEL.md) |

Both use a secure tunnel, so you open nothing on your router. [Privacy](PRIVACY.md) explains what the tunnel's provider can see.

Your Mac needs to stay awake and online while you record and until every upload has finished. The app keeps it awake while the studio is on, but closing the lid still puts a laptop to sleep.

Before you quit, check the session page. Quitting stops the studio for everyone.

## Choose where recordings go

They go to a **Recording Studio** folder inside your Movies folder. To use another disk or a network drive, select **Change** beside Recordings and choose one. It is easiest to do this before your first real recording.

Changing it does not move what you have already recorded. If you have recordings, quit the app and move the folder itself, not the files in it, because one of them is hidden. Then open the app and choose the folder at its new place.

[How much space it takes](HOST-GUIDE.md#how-much-space-it-takes) helps you choose a disk.

## Transcripts

Select **Set up** beside Transcripts. **Make them on this Mac** downloads a speech model once, about 570 MB, and nothing leaves your computer. **Send them to another computer** sends each voice to a machine or service you name. [Transcripts](TRANSCRIPTS.md) compares them.

## AI tools

Select **Set up** beside AI tools, then **Let AI tools connect**, to run the studio by chatting. [AI tools](AI-TOOLS.md) has the steps.

## When something is wrong

| Problem | Try |
|---|---|
| "The folder for your recordings is not there" | Connect the disk or network drive, then start again |
| Guests see an error page | Look beside Guests in the app. It checks the address from outside, and says what to fix |
| You and a guest cannot see each other | See [If a guest cannot see or hear you](TUNNEL.md#if-a-guest-cannot-see-or-hear-you) |
| You forgot your password | There is no reset in the app yet. See below |
| Everything stopped when the lid closed | Open it. The studio comes back, and people's computers send what they recorded. Keep the lid open next time |

## Update it

The app keeps itself up to date. When it opens, and every few hours after that, it looks for a new version and downloads it. It does this only while the studio is off.

A new version goes in when you quit the app. To have it sooner, stop the studio and select **Restart to update**. Your recordings, account and settings stay as they are. **Check for updates**, at the bottom of the app, looks straight away.

If an update asks for an administrator's password, quit the app and move it to the Applications folder inside your home folder. It can then update without one. Your recordings, account and settings are kept elsewhere, so they are not affected.

If the app says that it could not update itself, select **Get the new version**. Quit the app, open the download, drag Recording Studio to Applications and choose **Replace**. This happens if the app is not in an Applications folder, or if your copy was not signed. An unsigned copy has to be replaced by hand once. After that, updates arrive by themselves.

The first time you open a signed copy after an unsigned one, your Mac may ask to use the keychain. Enter your Mac password and select **Always Allow**, so that the app can read the settings it saved.

## Passwords, backups and removing it

Write your password down somewhere safe, such as a password manager. To reset one you need Terminal, [Node](https://nodejs.org) 22.18 or later, and the email address you signed up with. Quit the app, then:

```sh
git clone https://github.com/MilUX-Ltd/recording-studio.git
cd recording-studio
DATA_DIR="$HOME/Library/Application Support/Recording Studio/data" npm run host -- set "Your name" you@example.com
```

It prints a new password.

**Back up** your recordings folder and `~/Library/Application Support/Recording Studio`. **To remove everything**, delete the app and both folders.
