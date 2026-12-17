# Split the G

One-night pub game for scoring a split of the G. One host opens a room. Friends join with a QR code, a 4-character code, or a link. The room ledger tracks points, a currency IOU, drinks, or a short custom unit, using one of three payout modes.

Player photos are processed in memory and are never stored. v1 has no accounts and no Cashu wallet, mint, or ecash.

See Linear DJS-9.

## Workspace

Run commands from the repository root.

- `packages/shared` — Zod contracts, scoring, and settlement.
- `apps/*` — reserved for the API, the web PWA, and the CV service. Those apps are later milestones. `pnpm-workspace.yaml` already includes `apps/*`, so they can land without editing the workspace file.

Node.js 24.24.0 and pnpm 12.29.0. The root `package.json` `packageManager` field records the pnpm version.

```bash
pnpm install --frozen-lockfile
pnpm --filter @split-the-g/shared build
pnpm --filter @split-the-g/shared test
pnpm typecheck
pnpm test
pnpm build
```

`pnpm dev` builds `@split-the-g/shared` once, then runs each workspace package's `dev` script. Start the CV service on its own once that app exists.

Import `@split-the-g/shared` from `dist`. Do not import another package's `src`.

## Environment

`DB_PATH` is relative to the API working directory (`apps/api` when that package exists). `MODEL_DIR` and `CV_BACKEND` belong to the CV service working directory (`apps/cv`). `PUBLIC_ORIGIN` is the origin used for invite links.

```bash
cp .env.example .env
set -a
source .env
set +a
```

Local defaults are HTTP and `CV_BACKEND=heuristic`. A release must set `NODE_ENV=production`, an `https://` `PUBLIC_ORIGIN`, `TLS_CERT_PATH`, `TLS_KEY_PATH`, and `CV_BACKEND=onnx`.
