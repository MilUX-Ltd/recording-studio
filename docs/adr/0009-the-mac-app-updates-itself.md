# 9. The Mac app updates itself, and is signed away from GitHub

Status: accepted. Version 0.1.0.

## Decision

The Mac app uses the updater built into Electron, which is macOS's usual one, Squirrel. It reads `update.json` from the latest release on GitHub. It looks for a new version, and downloads one, only while the studio is off. The new version goes in when the person quits, or sooner if they select **Restart to update**, which is offered only while the studio is off.

GitHub builds the app without a signature. `mac/scripts/release.sh` signs that build on a Mac that holds the certificate, has Apple approve it, and makes a draft release. No signing details are kept on GitHub, not even as secrets.

## Why

People who do not use a terminal will not watch a releases page, and the app carries three programs that need security fixes. A call or an upload matters more than any update, so nothing may restart the app by itself.

Electron's updater needs no extra package. `electron-updater` would add one, for features that we do not need. GitHub already holds the releases, so there is no update server to run or trust.

The repository is public. Someone who took the certificate could sign anything in our name, and every installed app would trust it. Building on GitHub also keeps the code that a build downloads off the Mac that signs.

## Consequences

- Only a signed copy can update itself. An unsigned one shows a link to the new version.
- macOS checks that the same developer signed the new version. Changing the certificate's team or the app's identity would strand every installed copy.
- A download that has begun carries on if the person starts the studio. It cannot be paused.
- A release needs that Mac, and a person to start it.
- Publishing a release sends it to everyone, so a person does that by hand.
- The app contacts GitHub, which sees its internet address. The privacy guide says so.
