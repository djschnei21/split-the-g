# Split the G

PWA for friends at a pub to wager on Splitting the G. Closest cream line to the harp G wins. **The pot is mocked in v1** — no Cashu, Lightning, or real money. Linear: [DJS-9](https://linear.app/djschnei21/issue/DJS-9/pwa-guinness-split-the-g-wager-cashu).

## How to play (this is the product)

Pubs often have no usable Wi‑Fi. **You do not need the same network or a hotspot.**

1. Open the **hosted HTTPS site** on any phone with internet (5G/LTE is the normal case).
2. Host: enter a display name, tap **Start a round**. Read out the **6-character** room code, or let friends scan the QR (it points at this same public origin).
3. Friends: open the site on their own phones, type the code (or scan), enter a name.
4. Host proposes a mock stake in **pints** or **mock sats**. Everyone — host included — taps **Agree**. Decline leaves; the host can revise, which resets agreements.
5. Photograph the pint (live camera, or **Photograph / choose photo**). Scoring runs **on the phone**: cream/stout line vs the gold harp/G. Photos never leave the device.
6. Highest score “wins” the mock pot (`mock_pot_…` receipt). No real funds.

Install: Android Chrome may offer **Install app**; iPhone is Share → Add to Home Screen.

Until this repo is deployed, there is no live URL in this README — see **Deploy on Fly.io** below.

## Run locally (dev)

Needs Node 20+.

```bash
npm install
npm test
npm run dev
```

That starts the API + Socket.IO on `:3001` and Vite on `:5173` (proxying `/api` and `/socket.io`). Two browser sessions (normal + incognito) on your laptop are enough to exercise a round.

Phones on cellular will **not** reach `localhost`. For a real table, deploy (or tunnel) so everyone opens the public HTTPS origin.

Production-shaped local run (one process, like Fly):

```bash
npm run build
npm start
```

## Deploy on Fly.io

Rooms are **in-memory on one Node process**. `Dockerfile` + `fly.toml` pin a **single always-on Machine** (`auto_stop_machines = "off"`, `min_machines_running = 1`). Do not `fly scale count` above 1 or rounds will split across processes.

```bash
fly auth login
# If the app name in fly.toml is taken, change `app = "..."` first.
fly launch --copy-config --yes
fly deploy
fly scale count 1
```

After deploy, the join URL is `https://<app>.fly.dev/join/<CODE>`. Put that origin in the host's browser so the QR is public. Then paste the live URL at the top of this README.

This environment had **no Fly auth / `FLY_API_TOKEN`**, so the app was not deployed from CI/agent. Nico or Dan: run the commands above from a machine logged into the Fly org.

## Architecture

- Public HTTPS app: Express serves the PWA and REST; Socket.IO pushes room updates (2.5s poll fallback).
- Room code is 6 characters (shoutable, harder to spray). No user accounts.
- Each device keeps a **private token** in `sessionStorage`. The lobby snapshot only has nicknames and public ids — tokens are not broadcast.
- Photos stay on-device; only the numeric score is uploaded.
- Payments: `server/pot.ts` (`PotProvider` / `MockPot`) and `src/payments/cashuSeam.ts`. Still mock; swap `createPotProvider()` when Cashu is real.

## Constraints we kept

Reed coordinates; Nico owns the build. No real Cashu in v1. No Redis, BitChat, or specialist ML service.
