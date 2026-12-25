# The Mac app

The whole studio in one app: nothing else to install, and no Terminal. Your recordings stay on your Mac, or on any disk or network drive you choose.

You need a Mac with Apple silicon (M1 or later), macOS 13.3 or later, and Google Chrome.

## Install

1. Download the latest `.dmg` from the [releases page](https://github.com/MilUX-Ltd/recording-studio/releases).
2. Open it and drag Recording Studio to Applications.
3. Open Recording Studio. If macOS says it cannot check the app, that copy was not signed. Only carry on if you trust where it came from: open **System Settings**, then **Privacy & Security**, and select **Open Anyway**. If it says the app is damaged, delete it and download it again.

If there is no release yet, [build it yourself](#build-it-yourself).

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

## Transcripts

Select **Set up** beside Transcripts. **Make them on this Mac** downloads a speech model once, about 570 MB, and nothing leaves your computer. **Send them to another computer** sends each voice to a machine or service you name. [Transcripts](TRANSCRIPTS.md) compares them.

## AI tools

Select **Set up** beside AI assistant, then **Let AI tools connect**, to run the studio by chatting. [AI tools](AI-TOOLS.md) has the steps.

## When something is wrong

| Problem | Try |
|---|---|
| "The folder for your recordings is not there" | Connect the disk or network drive, then start again |
| Guests see an error page | Look beside Guests in the app. It checks the address from outside, and says what to fix |
| You and a guest cannot see each other | See [If a guest cannot see or hear you](TUNNEL.md#if-a-guest-cannot-see-or-hear-you) |
| You forgot your password | There is no reset in the app yet. See below |

To reset a password, start from the code as in the [README](../README.md) with `DATA_DIR` set to the app's `data` folder, in `~/Library/Application Support/Recording Studio`, and run `npm run host -- set "Your name" you@example.com`. Stop the studio first.

**Back up** your recordings folder and `~/Library/Application Support/Recording Studio`. **To remove everything**, delete the app and both folders.

## Build it yourself

You need a Mac with Apple silicon, the Xcode command line tools (`xcode-select --install`), CMake (`brew install cmake`) and Node 22.18 or later.

```sh
npm ci
cd mac
npm ci
npm run app
```

The app appears in `mac/dist`. The first build compiles ffmpeg and whisper.cpp from source, so it takes a while. `npm start` in `mac` runs the app without packaging it, once `npm run programs` has been run.

### Sign it

Signing lets other people open the app without a warning. It needs an [Apple Developer](https://developer.apple.com) account. Keep every one of these out of the repository.

1. Create a **Developer ID Application** certificate and add it to your keychain.
2. In App Store Connect, create an API key for notarising, and download its `.p8` file.
3. Set these, then run `npm run app`:

   ```sh
   export APPLE_API_KEY=/path/to/AuthKey.p8
   export APPLE_API_KEY_ID=...
   export APPLE_API_ISSUER=...
   ```

To use a different app identity, change `appId` in `mac/electron-builder.yml`. Changing it later makes macOS treat it as a new app.

### Build it on GitHub

The **Mac app** workflow builds on GitHub's own Macs. Run it from the Actions tab, or push a tag such as `v0.1.0` to make a draft release. Without secrets it makes an app that does not name who made it. To sign, add all five of these under Settings, Secrets and variables, Actions:

| Secret | Holds |
|---|---|
| `MAC_CERTIFICATE` | The certificate exported as a `.p12` file, then `base64 -i certificate.p12` |
| `MAC_CERTIFICATE_PASSWORD` | The password you gave the `.p12` |
| `APPLE_API_KEY` | The contents of the `.p8` file |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | From the same page in App Store Connect |

The workflow checks the five before it builds, and stops with the reason if one is missing, wrong or out of date. It then checks that the finished app is signed and that Apple has approved it.
