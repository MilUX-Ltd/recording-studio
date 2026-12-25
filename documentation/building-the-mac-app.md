# Building the Mac app

You need a Mac with Apple silicon, the Xcode command line tools (`xcode-select --install`), CMake (`brew install cmake`) and Node 22.18 or later.

```sh
npm ci
cd mac
npm ci
npm run app
```

The app appears in `mac/dist`. The first build compiles ffmpeg and whisper.cpp from source, so it takes a while. `npm start` in `mac` runs the app without packaging it, once `npm run programs` has been run.

## Sign it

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

## Build it on GitHub

The **Mac app** workflow builds on GitHub's own Macs. Run it from the Actions tab, or push a tag such as `v0.1.0` to make a draft release. Without secrets it makes an app that does not name who made it. To sign, add all five of these under Settings, Secrets and variables, Actions:

| Secret | Holds |
|---|---|
| `MAC_CERTIFICATE` | The certificate exported as a `.p12` file, then `base64 -i certificate.p12` |
| `MAC_CERTIFICATE_PASSWORD` | The password you gave the `.p12` |
| `APPLE_API_KEY` | The contents of the `.p8` file |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | From the same page in App Store Connect |

The workflow checks the five before it builds, and stops with the reason if one is missing, wrong or out of date. It then checks that the finished app is signed and that Apple has approved it.
