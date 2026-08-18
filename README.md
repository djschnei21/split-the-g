# Split the G

PWA for friends at a pub to wager on Splitting the G. Closest cream line to the harp G wins. **The pot is mocked in v1** — no Cashu, Lightning, or real money. Linear: [DJS-9](https://linear.app/djschnei21/issue/DJS-9/pwa-guinness-split-the-g-wager-cashu).

## Play

**Open [https://split-the-g-djs.fly.dev](https://split-the-g-djs.fly.dev) on any phone with internet.** 5G/LTE is the normal case. You do not need pub Wi‑Fi, the same network, or a hotspot.

1. Host: enter a display name, tap **Start a round**. Read out the **6-character** room code, or let friends scan the QR (it opens this same HTTPS origin).
2. Friends: open the same URL on their own phones, type the code (or scan), enter a name.
3. Host proposes a mock stake in **pints** or **mock sats**. Everyone — host included — taps **Agree**. Decline leaves; the host can revise, which resets agreements.
4. Photograph the pint (live camera, or **Photograph / choose photo**). Scoring runs **on the phone**: cream/stout line vs the gold harp/G. Photos never leave the device.
5. Highest score “wins” the mock pot (`mock_pot_…` receipt). No real funds.

Install: Android Chrome may offer **Install app**; iPhone is Share → Add to Home Screen.

## Run locally (dev)

Needs Node 20+.

```bash
npm install
npm test
npm run dev
```

That starts the API + Socket.IO on `:3001` and Vite on `:5173` (proxying `/api` and `/socket.io`). Two browser sessions (normal + incognito) on your laptop are enough to exercise a round. Phones on cellular should use the live URL above, not `localhost`.

Production-shaped local run (one process, like Fly):

```bash
npm run build
npm start
```

## Deploy on Fly.io

The live app is **https://split-the-g-djs.fly.dev**. Rooms are in-memory on **one** Node process — keep a single Machine. `Dockerfile` + `fly.toml` already pin that (`auto_stop_machines = "off"`, `min_machines_running = 1`).

To ship a new build (do not scale the machine count):

```bash
fly auth login
fly deploy
```

## Architecture

- Public HTTPS app: Express serves the PWA and REST; Socket.IO pushes room updates (2.5s poll fallback).
- Room code is 6 characters (shoutable, harder to spray). No user accounts.
- Each device keeps a **private token** in `sessionStorage`. The lobby snapshot only has nicknames and public ids — tokens are not broadcast.
- Photos stay on-device; only the numeric score is uploaded.
- Payments: `server/pot.ts` (`PotProvider` / `MockPot`) and `src/payments/cashuSeam.ts`. Still mock; swap `createPotProvider()` when Cashu is real.

## Constraints we kept

Reed coordinates; Nico owns the build. No real Cashu in v1. No Redis, BitChat, or specialist ML service.
