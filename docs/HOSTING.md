# Run the studio on a server

Two ways, with the same files and the same settings. If you want the studio on your own Mac, use the [Mac app](MAC-APP.md) instead.

| | [Home server](#home-server) | [Cloud server](#cloud-server) |
|---|---|---|
| Runs on | Any machine at home that is always on and runs Docker | A rented server with a public address |
| Guests reach it through | A secure tunnel | Its own address |
| Open ports | None | A few, listed below |
| Who can see recordings pass | You, and the tunnel's provider | You, and whoever runs the server |
| Space | Your own disks or NAS | What you rent |

You can also [split it](#split-between-the-two): the public part in the cloud and the recordings at home, with nobody in between but you.

All of them need Docker with Compose, a domain name, two processor cores and 2 GB of memory. Allow about 13 GB of disk an hour for each person in 4K, or 6 GB in 1080p.

Start the same way:

```sh
git clone https://github.com/MilUX-Ltd/recording-studio.git
cd recording-studio
cp .env.example .env
```

`.env` holds every choice you make. It contains secrets, so keep it to yourself: `chmod 600 .env`.

## Home server

1. Put these in `.env`. You add the token in the next step.

   ```sh
   DOMAIN=studio.example.com
   TUNNEL_TOKEN=
   # Finds a direct route for the call. Your own relay cannot run behind a tunnel, so these replace it.
   TURN_URLS=
   STUN_URLS=stun:stun.cloudflare.com:3478
   ```

2. Follow [steps 1 to 3 of the tunnel guide](TUNNEL.md#1-make-the-tunnel). They give you the token, connect the tunnel and give it your address. Use `http://app:3000` as the service URL. Cloudflare's page only lets you go on once the tunnel is connected, so do them in order.
3. Start the studio:

   ```sh
   sh deploy/studio.sh on
   sh deploy/studio.sh code
   ```

   The first says when guests can reach the studio. The second shows your setup code.

4. Open `https://<your domain>/setup` and enter the setup code. This makes your account.
5. [Test it from outside](TUNNEL.md#5-test-it-from-outside), then read [before you invite anyone](#before-you-invite-anyone). If guests cannot see or hear you, add [Cloudflare's relay](TUNNEL.md#if-a-guest-cannot-see-or-hear-you).
6. To download recordings, do not go through the tunnel. From your own computer, run `ssh -L 3000:localhost:3000 you@your-server`, leave it open, and go to <http://localhost:3000>. It is faster, and Cloudflare's free service is not meant for large files.

## Cloud server

1. Point your domain at the server with a DNS record.
2. Open these ports, on the server and in your provider's control panel:

   | Port | For |
   |---|---|
   | 80 and 443 TCP, 443 UDP | The website |
   | 3478 TCP and UDP | Helping people connect to each other |
   | 49160 to 49359 UDP | Passing on the call when a direct connection is blocked |

3. Put these in `.env`:

   ```sh
   DOMAIN=studio.example.com
   TURN_SECRET=<any long random text, such as from: openssl rand -hex 32>
   ```

4. Start it:

   ```sh
   sh deploy/studio.sh on
   sh deploy/studio.sh code
   ```

   The first says when guests can reach the studio. The second shows your setup code.

5. Open `https://<your domain>/setup` and enter the setup code. The first certificate can take a minute.
6. Test from a second computer on another network, such as a phone hotspot. Record a minute, stop, and check that the files appear. Then read [before you invite anyone](#before-you-invite-anyone).

If people on strict networks cannot connect, the relay may have the wrong address for your server. Some providers give a server a private address and a public one. Set `LOCAL_IP` to the private one and `EXTERNAL_IP` to the public one in `.env`.

## Before you invite anyone

Anyone on the internet can now open your studio's front page. Take ten minutes over these.

- [ ] You have used the setup code, so nobody else can make the first account
- [ ] Your password is long, and used nowhere else. There is no second step at sign-in
- [ ] Port 3000 cannot be reached from the internet. `http://<your server's public address>:3000` should not open
- [ ] Only you can read `.env`, which `chmod 600 .env` does
- [ ] You sign in to the server itself with a key, not a password, and it installs its own security updates
- [ ] You know who else could see recordings. [Privacy](PRIVACY.md) has a line for each set-up
- [ ] You have made a backup and tried to restore it

Nobody independent has checked the security of this software. The [threat model](security/threat-model.md) says what it protects against and what it does not.

## Split between the two

The cloud server handles the web address and the relay. A machine at home runs the studio and keeps the recordings. The two need a private network between them, such as WireGuard or Tailscale.

Copy the project and the same `.env` to both.

**At home,** set `APP_BIND` to the machine's address on the private network, and `RECORDINGS` to a folder. Then `docker compose up -d app`.

**In the cloud,** set `APP_UPSTREAM` to that address with the port, such as `100.64.0.10:3000`. Then `docker compose up -d --no-deps caddy turn`.

Uploads pass through the cloud server to your home, so your home download speed is the limit. A slow line delays them but loses nothing.

Never set `APP_BIND` to `0.0.0.0` or a public address. The studio trusts whatever sits in front of it.

## Choose where recordings are kept

Do this before you start the studio for the first time. If you leave it out, recordings go into a Docker volume. To change it later, [move the recordings](#move-to-another-computer) as well, or the studio says that they are missing.

Set `RECORDINGS` in `.env` to any folder, including a mounted NAS. It must exist, and user 1000 must be able to write to it:

```sh
sudo mkdir -p /srv/recordings
sudo chown 1000:1000 /srv/recordings
```

For a NAS, mount its share on the server first and make sure it is mounted again after a restart. Mount an SMB share with `uid=1000,gid=1000`. For NFS, give user 1000 write access on the NAS.

The database stays on the server's own disk, in a Docker volume. Databases like this one are not safe on a network share, and it is small.

If the NAS goes away, the studio says so and refuses to start a recording. If it goes away during one, people's computers keep recording and send the rest when it is back.

## Choose how recordings are transcribed

See [transcripts](TRANSCRIPTS.md). With Docker, use a speech server on this machine, another one or a service.

## Look after it

Run every command here in the project's folder.

### Turn it on and off

A home server does not need to run all the time. This works out from `.env` which parts you use.

```sh
sh deploy/studio.sh on
sh deploy/studio.sh off
sh deploy/studio.sh status
```

`off` refuses while anyone is recording or uploading, or while a recording is being prepared. `status` says the same, whether guests can reach the studio, and if not, why. To check the web address, it asks Cloudflare's public address service whether yours exists.

### Change a setting

Edit `.env`, then start the studio again in the way you first did, which is `docker compose --profile tunnel up -d app tunnel` at home or `docker compose up -d` in the cloud. `docker compose restart` is not enough, because it does not read `.env` again.

### Update

Do it when nobody is recording. If you forget, people's computers keep recording and carry on when it returns.

```sh
git pull
# Home server
docker compose --profile tunnel pull tunnel
docker compose --profile tunnel up -d --build --force-recreate app tunnel
# Cloud server
docker compose pull caddy turn
docker compose up -d --build --force-recreate
```

Read [what is new](https://github.com/MilUX-Ltd/recording-studio/blob/main/CHANGELOG.md) first. Updating leaves the studio on. Update at least every month or two, because this also brings security fixes for the parts other people make.

### Back up

There are two things to keep: the database, and the recordings. The copy needs as much space again as your recordings, so check with `df -h`, and write it to another disk if there is not enough. Stop the studio first, so that nothing changes as you copy.

```sh
docker compose stop app
docker compose run --rm --no-deps -T --entrypoint tar app -czf - -C /data . > studio-data.tgz
docker compose run --rm --no-deps -T --entrypoint tar app -cf - -C /recordings . > studio-recordings.tar
docker compose start app
```

If you set `RECORDINGS` to a folder of your own, you can back up that folder in your usual way in place of the third line. Include its hidden file. If any line reports an error, the copy is not complete. To check one, run `tar -tf studio-recordings.tar > /dev/null`, which says nothing if the file is whole. Keep the copies on another machine, and keep them private: they hold everything.

### Restore

On a fresh copy of the project with your `.env`, before you start it:

```sh
docker compose build app
docker compose run --rm --no-deps -T --entrypoint tar app -xzf - -C /data < studio-data.tgz
docker compose run --rm --no-deps -T --entrypoint tar app -xf - -C /recordings < studio-recordings.tar
```

If you use a tunnel, stop the old studio's tunnel first, because two cannot share one. Then start it as usual. Your old password works, and there is no setup code.

### Move to another computer

The database and the recordings are the same in every way of running the studio, so you can move between them. Stop the old one, copy both, and start the new one.

| | Database | Recordings |
|---|---|---|
| Mac app | `~/Library/Application Support/Recording Studio/data` | The folder shown in the app |
| Docker | The `data` volume | The `recordings` volume, or your `RECORDINGS` folder |
| From the code | `data`, or your `DATA_DIR` | The same, or your `RECORDINGS_DIR` |

To make the two files that [restore](#restore) needs from a Mac, quit the app and run `tar -czf studio-data.tgz -C <database folder> .` and `tar -cf studio-recordings.tar -C <recordings folder> .` in Terminal. If your web address changes, send guests new links. Delete the old copy once you are sure of the new one.

We have tested this by copying the two folders between two studios, but not yet between a real Mac and a real server.

### Find the files yourself

Recordings are in `sessions`, then a folder for the session, then one for each recording, then `pack`. The folder names are codes. The session's code is at the end of its web address. Copy files out as you like, but do not change or rename anything inside.

### Add a host or reset a password

The owner does this in the studio, in [Settings, People](HOST-GUIDE.md#let-someone-else-use-your-studio). Use the command below if the owner has forgotten their own password.

`docker compose exec app node server/cli.ts set "Name" name@example.com`

It prints a new password. Resetting one also signs that person out everywhere and disconnects their AI tools.

### Free some space

Each host can [download and delete their recordings](HOST-GUIDE.md#free-some-space) in Settings. The studio refuses to start recording when less than `MIN_FREE_GB` is left.

## When something is wrong

Start with `sh deploy/studio.sh status`.

| What you see | Likely cause |
|---|---|
| Your address works on a phone, but not at home | Your network remembers an older answer. It clears by itself, usually within the hour |
| Guests sometimes get "This invitation link no longer works", or you are asked to sign in again and again | Two computers may be using the same tunnel token. [Each studio needs its own](TUNNEL.md) |
| People cannot see or hear each other | The relay ports are closed, or a home set-up has no relay. Recording still works. See [the tunnel guide](TUNNEL.md#if-a-guest-cannot-see-or-hear-you) or the ports above |
| The browser never asks for the camera | The page is not on HTTPS, or was blocked earlier. Select the icon beside the web address |
| "Permission denied" in the log | User 1000 cannot write to the recordings folder |
| A guest on an office network cannot connect | Many allow only web traffic. Cloudflare's relay covers this. The one in this project does not yet |
| The page loads but never gets past "Connecting" | Something in front of the studio blocks WebSockets |

## Settings

[Every setting](../documentation/variables.md), with its default.
