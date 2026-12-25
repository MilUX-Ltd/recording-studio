# Settings and secrets

All are environment variables read by `server/config.ts`. `compose.yaml` fills in most of them from `.env`.

| Name | Default | What it does | Secret |
|---|---|---|---|
| `PUBLIC_URL` | `http://localhost:3000` | The address people use. Must be https unless it is localhost | |
| `HOST`, `PORT` | `127.0.0.1`, `3000` | Where the server listens | |
| `DATA_DIR` | `./data` | Database and recordings | |
| `TRUST_PROXY` | `false` | Set to `true` only behind your own proxy, so rate limits see real addresses | |
| `TURN_URLS`, `STUN_URLS` | none | Comma-separated relay addresses | |
| `TURN_SECRET` | none | Shared with coturn. At least 16 characters | Yes |
| `MAX_PARTICIPANTS` | `6` | People in one studio, with the host | |
| `MAX_TRACK_GB` | `80` | Largest single track | |
| `MIN_FREE_GB` | `5` | Recording will not start with less free space | |
| `SETUP_TOKEN` | random | The code for creating the first host. Printed at start until used | Yes, until used |

Only for Compose: `DOMAIN`, `RECORDINGS`, `APP_BIND`, `APP_UPSTREAM`, and for coturn behind address translation `EXTERNAL_IP` and `LOCAL_IP`. See [HOSTING.md](../docs/HOSTING.md).

The key that signs pack links is made on first start and kept in the database. No secret is sent to a browser. Browsers get TURN credentials that last 12 hours, never the TURN secret.

To rotate `TURN_SECRET`, change it in `.env` and run `docker compose up -d`. People already in a call may need to rejoin.

## Before going live

- [ ] `.env` is not in git, and only its owner can read it
- [ ] The setup code has been used
- [ ] Port 3000 cannot be reached from the internet
- [ ] A test from another network connects and records
