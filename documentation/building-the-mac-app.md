# Building the Mac app

You need a Mac with Apple silicon, the Xcode command line tools (`xcode-select --install`), CMake (`brew install cmake`) and Node 22.18 or later.

```sh
npm ci
cd mac
npm ci
npm run app
```

The app appears in `mac/dist`. The first build compiles ffmpeg and whisper.cpp from source, so it takes a while. `npm start` in `mac` runs the app without packaging it, once `npm run programs` has been run.

This app does not name who made it, so other people's Macs warn about it, and it cannot update itself. To use a different app identity, change `appId` in `mac/electron-builder.yml`. Changing it later makes macOS treat it as a new app.

## Build it on GitHub

Run the **Mac app** workflow from the Actions tab. It builds the same unsigned app on GitHub's own Mac, records with it, and tries an update from one version to the next.

## Sign it

Signing happens on a Mac of yours, after GitHub has built the app. The signing details stay in that Mac's keychain. **Never add them to GitHub,** not even as secrets.

Set this up once, with an [Apple Developer](https://developer.apple.com) account. None of it needs an administrator's password.

1. Put a **Developer ID Application** certificate, with its private key, in your keychain. `security find-identity -v -p codesigning` lists what is there.
2. At [account.apple.com](https://account.apple.com), make an app-specific password.
3. Save it in your keychain. This asks for the password you have just made:

   ```sh
   xcrun notarytool store-credentials recording-studio --team-id ABCDE12345 --apple-id you@example.com
   ```

4. Install [gh](https://cli.github.com) and sign in with `gh auth login`.

## Release a version

1. Choose the version by [what it covers](../CONTEXT.md#public-interface), and never reuse a number that has been signed. Change it in `package.json`, `mac/package.json`, both lock files, `server/app.ts`, `README.md` and `documentation/architecture.md`, record what changed in `CHANGELOG.md`, and merge that to `main`. A test fails if one is missed.
2. Run the **Mac app** workflow on `main`. When it has passed, copy the number at the end of its address.
3. On the Mac that signs, from an up-to-date copy of `main`, in its own Terminal app. Over a remote connection macOS cannot ask to use the certificate, and signing stops with `errSecInternalComponent`:

   ```sh
   sh mac/scripts/release.sh 1234567890
   ```

   It downloads that build, signs it, waits for Apple to approve it, checks that a Mac would open it without a warning, and makes a draft release. Apple usually takes minutes, and sometimes hours. The first time, macOS asks whether `codesign` may use your key. **Always Allow** saves being asked for every part of the app. If you have more than one certificate, name the one to use in `SIGN_AS`. If you saved the password under another name, give that in `NOTARY_PROFILE`.
4. Try the `.dmg` from the draft. Keep all three files in it: the `.zip` and `update.json` are what installed apps download.
5. Tag the commit that was built, with `git tag -a v1.2.3 <commit>`, and push the tag.
6. Publish the draft as the latest release. This is the moment that installed apps start to update. Do not mark it as a pre-release, or they will not see it.

To take a version back, publish a higher one. Apps never go back to a lower version.

A copy of this project should change `releases` in `mac/package.json` to its own releases page.
