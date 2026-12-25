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

1. Make a tunnel, following [steps 1 and 2 of the tunnel guide](TUNNEL.md). Use `http://app:3000` as the service URL.
2. Put these in `.env`:

   ```sh
   DOMAIN=studio.example.com
   TUNNEL_TOKEN=<your tunnel token>
   # Finds a direct route for the call. Your own relay cannot run behind a tunnel, so these replace it.
   TURN_URLS=
   STUN_URLS=stun:stun.cloudflare.com:3478
   ```

3. Start it:

   ```sh
   docker compose --profile tunnel up -d app tunnel
   docker compose logs app
   ```

4. Open the address in the log and enter the setup code.
5. [Test it from outside](TUNNEL.md#4-test-it-from-outside). If guests cannot see or hear you, add [Cloudflare's relay](TUNNEL.md#if-a-guest-cannot-see-or-hear-you).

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
   docker compose up -d
   docker compose logs app
   ```

5. Open `https://<your domain>/setup` and enter the setup code from the log. The first certificate can take a minute.
6. Test from a second computer on another network, such as a phone hotspot. Record a minute, stop, and check that the files appear.

## Split between the two

The cloud server handles the web address and the relay. A machine at home runs the studio and keeps the recordings. The two need a private network between them, such as WireGuard or Tailscale.

Copy the project and the same `.env` to both.

**At home,** set `APP_BIND` to the machine's address on the private network, and `RECORDINGS` to a folder. Then `docker compose up -d app`.

**In the cloud,** set `APP_UPSTREAM` to that address with the port, such as `100.64.0.10:3000`. Then `docker compose up -d --no-deps caddy turn`.

Uploads pass through the cloud server to your home, so your home download speed is the limit. A slow line delays them but loses nothing.

Never set `APP_BIND` to `0.0.0.0` or a public address. The studio trusts whatever sits in front of it.

## Choose where recordings are kept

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

- **Update:** `git pull && docker compose up -d --build`, with the same services or profile you started with. Do it when nobody is recording. If you forget, browsers wait and carry on when it returns.
- **Back up:** the recordings folder, and the database in the `data` volume. Stop the studio first, so that nothing changes as you copy.
- **Add a host or reset a password:** `docker compose exec app node server/cli.ts set "Name" name@example.com`
- **Free space:** delete sessions you have finished with. The studio refuses to start recording when less than `MIN_FREE_GB` is left.

## When something is wrong

| What you see | Likely cause |
|---|---|
| People cannot see or hear each other | The relay ports are closed, or a home set-up has no relay. Recording still works. See [the tunnel guide](TUNNEL.md#if-a-guest-cannot-see-or-hear-you) or the ports above |
| The browser never asks for the camera | The page is not on HTTPS, or was blocked earlier. Select the icon beside the web address |
| "Permission denied" in the log | User 1000 cannot write to the recordings folder |
| A guest on an office network cannot connect | Many allow only web traffic. Cloudflare's relay covers this. The one in this project does not yet |
| The page loads but never gets past "Connecting" | Something in front of the studio blocks WebSockets |

## Settings

[Every setting](../documentation/variables.md), with its default.
