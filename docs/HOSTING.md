# Hosting the studio

## What you need

- A server with a public IP address, running Docker with Compose. Two processor cores and 2 GB of memory are a sensible start.
- A domain name, such as `studio.example.com`, with a DNS record pointing at the server.
- Disk space. Allow about **13 GB an hour for each person in 4K**, 6 GB in 1080p or 4 GB in 720p. An hour with three people in 1080p is about 18 GB. Building the edit pack briefly needs room for a second copy of the largest file, plus about 0.5 GB an hour for each voice.

## Open these ports

| Port | For |
|---|---|
| 80 and 443 TCP, 443 UDP | The website |
| 3478 TCP and UDP | Helping guests connect to each other |
| 49160 to 49359 UDP | Carrying the call for guests whose networks block direct connections |

Many cloud providers have a firewall in their control panel as well as the one on the server. Open the ports in both.

## Install

```sh
git clone https://github.com/MilUX-Ltd/recording-studio.git
cd recording-studio
cp .env.example .env
```

Edit `.env`, then:

```sh
docker compose up -d
docker compose logs app
```

Open `https://<your domain>/setup` and enter the setup code from the log. The first certificate can take a minute.

Then test it properly: join from a second computer on **another network**, such as a phone hotspot. Record a minute, stop, and check that the edit pack appears. A test inside one house does not show whether outside guests can connect.

## Keep recordings at home

A cloud server with a big disk costs more than one without. You can run the small public part in the cloud and keep the recordings on a machine at home. The two need a private network between them, such as WireGuard or Tailscale. Copy the project and the same `.env` to both.

On the home machine, set `APP_BIND` in `.env` to its private-network address, and `RECORDINGS` to a folder on its disk. Then:

```sh
docker compose up -d app
```

On the cloud server, set `APP_UPSTREAM` to the same address with the port, such as `100.64.0.10:3000`. Then:

```sh
docker compose up -d --no-deps caddy turn
```

Uploads now pass through the cloud server to your home, so your home download speed is the limit. A slow line delays the uploads but loses nothing.

Never set `APP_BIND` to `0.0.0.0` or a public address. The app trusts whatever sits in front of it.

## Look after it

- **Update:** `git pull && docker compose up -d --build`. Not while anyone is recording or uploading. If you do, browsers wait and carry on when it returns.
- **Back up:** copy the recordings folder or volume. It holds `studio.db` and `sessions/`. Stop the app first, so that the database is not changing as you copy it.
- **Add a host or reset a password:** `docker compose exec app node server/cli.ts set "Name" name@example.com`
- **Free space:** delete sessions you have finished with. The studio refuses to start recording when less than `MIN_FREE_GB` is left.

## When something is wrong

| What you see | Likely cause |
|---|---|
| "Cannot connect the call" or "Connecting" that never ends | The 3478 or 49160 to 49359 ports are closed. Recording still works, but you cannot hear each other |
| The browser never asks for the camera | The page is not on HTTPS, or the guest blocked it earlier. Select the icon beside the address bar |
| "Not recording yet" on a guest during a take | They joined late or are reconnecting. It clears in a few seconds |
| A guest left before their upload finished | Ask them to open the invitation link again in the same browser on the same computer. The rest uploads by itself. Private windows cannot do this, because they forget everything when closed |
| A guest cannot come back | Choose "Use what has arrived" under the recording |
| Guests on a company network cannot connect at all | Some networks allow only web traffic on port 443. The relay does not cover those yet. Ask them to use a phone hotspot |

## Settings

[documentation/variables.md](../documentation/variables.md) lists every setting.
