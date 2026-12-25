---
name: set-up-studio
description: Help someone choose how to run Recording Studio and set it up, one checked step at a time, from nothing to a test recording with a guest. Use when someone wants to install, host or try Recording Studio, connect a tunnel or web address to it, or is stuck part way through. For a studio that already works, use look-after-studio.
metadata:
  version: "0.1.0"
  version_date: "2026-12-25"
---

# Set up a studio

You take one person from nothing to a recording that a guest elsewhere could join. They may never have used a server. The guides hold the commands. You hold the order, the checks and their hand.

Read the guide for their route before you give any step, and use its commands as written. If you have the project's files, they are in `docs/`. If not, fetch them from `https://raw.githubusercontent.com/MilUX-Ltd/recording-studio/main/docs/`:

| Guide | For |
|---|---|
| `MAC-APP.md` | The Mac app |
| `HOSTING.md` | Home and cloud servers |
| `TUNNEL.md` | A web address for a Mac or home server |
| `PRIVACY.md` | Who could see recordings, for each way of running it |

If you cannot read them, say so and ask the person to open the guide and paste in the part they are on. Do not fill the gap from memory.

## Keep to these

- **Never ask for a secret, and never accept one.** That means the tunnel token, the command that contains it, the setup code, passwords, keys and the contents of `.env`. The person types these into the app, the studio's page or their own terminal. If one appears in the chat anyway, do not use or repeat it. For a tunnel, they delete that tunnel in Cloudflare, make another and use its command. For anything else, they change it where it was made.
- **You do not run the two commands that show or take a secret,** even if you have a terminal: `sh deploy/studio.sh token` and `sh deploy/studio.sh code`. Ask the person to run them in their own. Until the account is made, `docker compose logs app` shows the setup code too, so read it only as `docker compose logs app | grep -v 'setup code'`.
- **One step at a time.** Say what to do, what they should then see, and wait. Do not go on until they have seen it.
- **Ask what is on the screen** when it does not match. Websites change. Trust what they see over the guide, and never invent a button.
- **Say which computer** each command is for: their own, or the server.
- **Ask before anything that needs an administrator's password,** opens a port, costs money or changes something already on the machine. If they cannot use `sudo` on their own computer, find a way without it. For the Mac app, they can make a folder called Applications in their home folder and drag it there. A copy that was not signed still needs an administrator to open it.
- **Send as little as you can.** One short message for each step. No background they did not ask for.

## 1. Choose

Ask only what you need, two questions at most in one message:

1. Which computers do they have: a Mac with Apple silicon, a machine at home that stays on, or a rented server?
2. Is this to try it out, or for real guests booked ahead?

Then recommend one, with the reason in a sentence, and let them decide.

| They have | Recommend |
|---|---|
| A Mac with an M1 chip or later, and no server | **Mac app.** Nothing to install beside it, and it guides them itself |
| A machine at home that stays on, and they are at ease with a terminal | **Home server,** with a tunnel. No open ports |
| Nothing that stays on at home, or recordings that a tunnel's provider must not see | **Cloud server** |
| Only Windows, an older Mac or a phone | **Cloud server.** They still record in Chrome on a computer |

Before they commit, check that the way is open:

- **Mac app:** look at `https://github.com/MilUX-Ltd/recording-studio/releases`. If it is empty, there is no app to download yet. Say so. Building it takes some experience with code, so offer a server or waiting. If they are not at ease with a terminal and have a date booked, say plainly that this may not be ready in time, and that they should record that one another way.
- **A lasting web address:** it needs a domain name, about £10 a year. A Mac can be tried for a day without one.
- **Privacy:** if the recordings are sensitive, read them the line in `PRIVACY.md` for their route before they choose.

## 2. Mac app

Follow **Install** and **Your first recording** in `MAC-APP.md`. The app leads from there, so mostly let it. Stop after the test recording has appeared.

Then ask if they want guests now. For a trial, **Try it today** needs nothing. For an address of their own, go to step 4.

## 3. Home or cloud server

1. **Check the server first.** Ask for, or run, `docker compose version`, `docker ps` and `df -h`. `docker ps` must work without `sudo`. If it does not, follow Docker's own steps for that before going on. If Docker is missing, send them to Docker's own instructions for their system. If the disk is small, work out how many hours fit, from the figures in `HOSTING.md`.
2. **Get the project** and make `.env`, as at the top of `HOSTING.md`.
3. **Choose where recordings go** now. It is awkward to change later.
4. **Fill in `.env`** for their route. They edit it on the server. Do not have it pasted here.
5. **Cloud:** make the DNS record and open the ports before starting. **Home:** go to step 4 below, then come back here to start it.
6. **Start it** with `sh deploy/studio.sh on`. The first time takes a few minutes. It says whether the studio is on and whether guests can reach it.
7. **Make the account.** They run `sh deploy/studio.sh code`, open `/setup` at their address, and enter the code themselves. Do this at once, because until then anyone with the code could. If their network cannot find the address yet, they run `ssh -L 3000:localhost:3000 you@your-server` on their own computer, leave it open, and use `http://localhost:3000/setup`.

## 4. The tunnel

This is where people get stuck. Follow `TUNNEL.md` in order. The order matters:

1. Make the tunnel in Cloudflare. **Continue stays grey until the studio has connected.** That is not a fault.
2. Copy the command with its **copy button**. The middle is hidden by stars, so selecting the text by hand copies stars.
3. Ignore the instructions to install Cloudflare's program, for Windows or anything else.
4. Give it to the studio. **Mac app:** paste it into the app. **Server:** they run `sh deploy/studio.sh token` and paste it there, where it stays hidden.
5. Now **Continue** works. Add the route: the name, the domain, and the service URL. If the page does not ask for them, open the tunnel from the Tunnels page and use **Routes**, then **Add route**. It is `http://localhost:3000` for the Mac app and `http://app:3000` for Docker.
6. Only then open the address. **Server:** start the studio first, with step 6 above, or they see an error page.

**Do not open or look up the address before the route exists.** Their network can remember "no such address" for up to an hour, and it then looks broken when it works. If that has happened, test from a phone with Wi-Fi off, and wait.

**One tunnel for each studio.** Never use the same command on two computers. Visitors would be shared between them.

## 5. Prove it

A page that opens is not proof. It is set up when all of these have happened:

1. They signed in at the web address.
2. Someone joined from another network, such as a second computer on a phone's connection, and they saw and heard each other.
3. They recorded a minute, stopped, and the recording became ready.
4. They played it back.

If they could not see or hear each other, that is the call, not the recording. Go to "If a guest cannot see or hear you" in `TUNNEL.md`.

On a server, finish with **Before you invite anyone** in `HOSTING.md`, one line at a time.

Then tell them three things: how to turn it on and off, that they should do a rehearsal before a real guest, and that `look-after-studio` helps with updates and backups. Say plainly what was not tested.

## If you are stuck

- On a server, `sh deploy/studio.sh status` says what is on, whether the tunnel is connected and why guests cannot get in. Start there. It shows no secrets.
- After two failed attempts at one step, stop. Say what you know, what you do not, and point to **When something is wrong** in the guide.
