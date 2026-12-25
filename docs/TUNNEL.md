# Set up a secure tunnel

A tunnel lets guests reach a studio on your Mac or home server through a proper web address. Your computer makes the connection outwards, so you open nothing on your router and your home address stays hidden.

This guide uses Cloudflare Tunnel, because it is free and lets you use your own domain name. It takes about 15 minutes, once.

**What Cloudflare can see.** The tunnel ends at Cloudflare, which unlocks the traffic and locks it again on its way to you. That includes recordings as they upload. The live call does not go through the tunnel. If that is not acceptable for what you record, use a [cloud server](HOSTING.md#cloud-server) you control instead. [Privacy](PRIVACY.md) compares them.

## You need

- A domain name. Any will do, and a new one costs about £10 a year
- A free [Cloudflare account](https://dash.cloudflare.com/sign-up), with that domain added to it. Cloudflare walks you through this. If you buy the domain from Cloudflare, it is done already

**One tunnel for each studio.** If you run a studio on your Mac and another on a server, make a tunnel and an address for each. If two computers use the same token, Cloudflare shares visitors between them, so guests and uploads can land in the wrong studio.

## 1. Make the tunnel

1. In the Cloudflare dashboard, open **Networking**, then **Tunnels**, and select **Create Tunnel**.
2. For **Tunnel name**, type `recording-studio`. The grey name in the box is only an example. If the page asks you to, select **Create Tunnel** again.
3. Cloudflare now explains how to install its program, and may start with Windows. **Ignore those steps.** The studio does this for you, whichever system is chosen.
4. Scroll down to the box that holds a command. Its middle is hidden by stars, so do not select the text by hand. Use the **copy button** at the right-hand end of the box, which copies all of it. It contains your tunnel token, so treat it like a password.
5. Leave this page open. **Continue** stays grey until the studio connects, which is the next step.

## 2. Connect the studio

**Mac app.** Select **Invite guests**, then **Set up my address**, and go to step 2. Paste the command. The app connects by itself within a few seconds, and says **Connected**. The studio does not need to be on.

![Pasting the command from Cloudflare into the Mac app](images/mac-app-own-address.png)

**Docker.** On the server, in the project's folder, run this and paste the command when it asks. It keeps only the token, in `.env`, and says when the tunnel is connected. What you paste stays hidden.

```sh
sh deploy/studio.sh token
```

**From the code.** [Install cloudflared](https://developers.cloudflare.com/tunnel/downloads/), then run `cloudflared tunnel run --token <your token>` and leave it running.

Cloudflare's page then shows the connection, and **Continue** works. Select it.

## 3. Give it an address

1. On the Tunnels page, open your tunnel. Under **Routes**, select **Add route**, then **Published application**.
2. Choose a name and your domain, such as `studio` and `example.com`.
3. For the service URL, enter `http://localhost:3000`. If you run the studio with Docker, enter `http://app:3000` instead.
4. Select **Add route**.

Do not open the address before this. Your network may remember that it did not exist, for up to an hour. If that happens, try a phone with Wi-Fi off.

## 4. Tell the studio its address

**Mac app.** Type the address in step 3 and select **Check that it works**. The app tries it from outside, and says what to fix if it fails.

**Docker.** Carry on with [home server](HOSTING.md#home-server).

**From the code.** Put this in `.env`, then start the studio:

```sh
PUBLIC_URL=https://studio.example.com
TRUST_PROXY=true
STUN_URLS=stun:stun.cloudflare.com:3478
```

## 5. Test it from outside

Turn off Wi-Fi on a phone, share its connection with a second computer, and open your invitation link there. Check that you can see and hear each other, record a minute, and stop.

## If a guest cannot see or hear you

A tunnel carries web pages and uploads. It cannot carry the live call, so people's computers connect to each other directly. That works for most home connections. Some office and mobile networks block it.

A relay fixes this by passing the call on. The call stays encrypted from person to person, so the relay cannot see or hear it. Recording works either way.

Cloudflare's relay suits a studio at home. The first 1,000 GB each month are free, which is far more than an occasional podcast uses. After that it is charged, so check [the current price](https://developers.cloudflare.com/realtime/turn/).

1. In the Cloudflare dashboard, find **Realtime**, then **TURN Server**, and create a TURN key.
2. Copy its key ID and its secret, which the studio calls the relay token. The secret is shown once.
3. In the Mac app, select **Change** beside Guests, then **If a guest cannot see or hear you**, and paste both. With Docker or the code, set `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_TOKEN` in `.env`.

Or ask the guest to try a phone hotspot.

## Good to know

- **Downloading.** Cloudflare's free service is meant for web pages, not for serving large video files. On the computer that runs the studio, open `http://localhost:3000` to download recordings. It is faster too.
- **Do not put Cloudflare Access in front of the studio.** Guests would have to sign in to Cloudflare. The studio has its own sign-in.
- **If your token leaks,** delete the tunnel and make another, or make a new token on the tunnel's page. Then give the new one to the studio as in step 2. A new tunnel also needs its route again, as in step 3. Someone who has it could pretend to be your studio and receive what guests send. They could not read what is already on your disk.

## Other tunnels

The Mac app works only with Cloudflare. If you run the studio with Docker or from the code, any service that gives an HTTPS address and supports WebSockets should work. We have not tested one.

- **Docker:** set `DOMAIN` to the address without `https://`, with the `TURN_URLS` and `STUN_URLS` lines from [home server](HOSTING.md#home-server). Start only the studio, with `docker compose up -d app`, and point the tunnel at `http://localhost:3000`.
- **From the code:** set `PUBLIC_URL` to the address, `TRUST_PROXY=true` and `STUN_URLS` as above.

**Tailscale Funnel** gives a free address ending in `ts.net`, without a domain name: `tailscale funnel 3000`. The traffic stays locked until it reaches your own machine, so Tailscale cannot read it. Its speed is limited, so uploads may take longer.
