# Split the G

PWA for friends at a pub to wager on Splitting the G. Closest cream line to the harp G wins. **The pot is mocked in v1** — no Cashu, Lightning, or real money. Linear: [DJS-9](https://linear.app/djschnei21/issue/DJS-9/pwa-guinness-split-the-g-wager-cashu).

## Run locally

Needs Node 20+.

```bash
npm install
npm test
npm run dev
```

That starts:

- API + Socket.IO on `http://0.0.0.0:3001`
- Vite (the app) on `http://0.0.0.0:5173`, proxying `/api` and `/socket.io`

On the **same Wi‑Fi**, open the LAN URL Vite prints (e.g. `http://192.168.x.x:5173`) on two phones — not `localhost`, or the join QR will point at the wrong machine.

Production (one process serves the built PWA + API):

```bash
npm run build
npm start
```

Then share `http://<lan-ip>:3001`.

## How to play a round

1. **Host** opens the app, enters a display name, taps **Start a round**. You'll see a 4-character room code and a QR.
2. **Friends** scan the QR (or type the code on the home screen) on their own phones and enter a name. They land in the lobby.
3. Host proposes a mock stake in **pints** or **mock sats**. Every player — host included — must tap **Agree**. Decline leaves the round; the host can revise the amount, which resets agreements.
4. Once locked, each phone gets a scan screen. Photograph the pint (live camera, or **Photograph / choose photo** if the browser blocks `getUserMedia` on HTTP). Line the glass G up with the gold guide.
5. Scoring runs **on-device**: it finds the cream/stout line (luminance drop) and the gold harp/wordmark, then scores distance. Not a random number, not a cloud ML API.
6. When everyone has submitted (or the host taps **Call time**), the highest score wins and the **mock pot** is “paid” to them. You'll see a fake `mock_pot_…` receipt.

Install: Android Chrome will offer **Install app**; iPhone is Share → Add to Home Screen. Camera works best on HTTPS; the file-capture button is the pub-proof fallback.

## Architecture

- Multi-device rounds live in an in-memory Node server (REST + Socket.IO, with 2.5s poll fallback for flaky pub Wi‑Fi). Room code is the only auth.
- Photos never leave the phone — only the numeric score and a few metrics are uploaded.
- Payments: `server/pot.ts` (`PotProvider` / `MockPot`) and `src/payments/cashuSeam.ts`. Swap `createPotProvider()` when Cashu is real.

## Constraints we kept

Reed coordinates; Nico owns the build. No real Cashu in v1. No specialist ML service.
