# Solmar Radar — long-tail token radar for Solana

A web dashboard that surfaces newly listed, low-cap Solana tokens using
CoinGecko API market + onchain data, so traders can spot early movers
before they trend. Built for the **Long Tail hackathon** (CoinGecko API ×
Superteam), **Analytics, Data & Media** track. Build window 1–15 Dec 2026;
submit by 15 Dec 23:59 UTC via Superteam Earn.

## What it does

- Loads the newest Solana DEX pools live from the CoinGecko API
  (`/onchain/networks/solana/new_pools`).
- Ranks them with a transparent 0–100 radar score (momentum, trader
  activity, buy pressure, volume, freshness, liquidity — formula in
  `index.html` and `../PLAN.md`). Risk flags (low liquidity, sell
  pressure, no volume, unpriced, stale) are shown, never hidden.
- Filters (min liquidity, max age, min volume, hide flagged) and sorting.
- Click a row for the pool detail: addresses, DEX, price changes,
  transactions, links to GeckoTerminal and Solscan.

## Setup

No build step, no backend, no `.env` file needed — the app runs fully
keyless. To run locally:

```sh
cd radar
python3 -m http.server 8000
# open http://localhost:8000
```

(`file://` does not work — `fetch` needs an http origin.)

Optional: paste your own CoinGecko API key into the key field in the UI
to unlock trending pools, token detail and OHLCV. The key is stored
only in your browser's localStorage and never leaves your machine
except in requests to CoinGecko. See `.env.example` — it documents the
optional key and is intentionally not read by the app.

## How CoinGecko API is used

- **Keyless mode (default):** the app calls GeckoTerminal's public
  API (`api.geckoterminal.com/api/v2/networks/solana/new_pools`) for
  the 20 newest Solana DEX pools. GeckoTerminal is CoinGecko's on-chain
  data service, so the pool data (price, volume, liquidity, transactions,
  trader counts) comes from CoinGecko's on-chain index.
- **Keyed mode (optional BYO key):** with a CoinGecko Demo/Pro/Analyst
  key pasted in the UI, the app calls the CoinGecko API directly:
  `/onchain/networks/solana/new_pools` (newest pools),
  `/onchain/networks/solana/trending_pools` (trending pools),
  `/onchain/networks/solana/pools/{address}` (pool detail) and
  `/onchain/networks/solana/pools/{address}/ohlcv/{timeframe}` (price
  history). The key is sent as a query parameter, never committed.
- Every pool row links out to its GeckoTerminal page. The footer
  carries "Data by CoinGecko API" attribution.

## How Solana is used

- The radar tracks **Solana** DEX pools only (`networks/solana`):
  every pool is a Solana token pair (token/SOL or token/USDC) on a
  Solana DEX such as Raydium or PumpSwap.
- Pool and token addresses shown in the detail view are Solana
  addresses, with links to Solscan for on-chain verification.
- The radar score ranks newly listed, low-cap Solana tokens so early
  movers can be spotted before they trend — the core of the Analytics
  track entry.

## Run locally

```sh
cd radar
python3 -m http.server 8000
# open http://localhost:8000
```

(`file://` does not work — `fetch` needs an http origin.)

## Screenshots

![Solmar Radar — desktop table](screenshots/radar-desktop.png)
![Solmar Radar — mobile view](screenshots/radar-mobile.png)

## Deploy

Static files only — no build step, no backend. Deployed 2 Dec 2026:
public repo https://github.com/0xk1xHunter/long-tail-radar, GitHub Pages
from the `main` branch (root), live at
https://0xk1xHunter.github.io/long-tail-radar/.

To deploy changes: edit the files here, copy them to the repo root
(`index.html`, `styles.css`, `app.js`, `README.md`) and push to `main` —
Pages rebuilds automatically.

## API key policy (read this)

- **The app works fully keyless.** Judges open it with no key and see the
  20 newest Solana pools.
- An optional key field in the UI unlocks trending pools, token detail and
  OHLCV. The key is stored **only in the visitor's browser localStorage**
  and is sent to CoinGecko as a **query parameter**
  (`?x_cg_demo_api_key=` / `?x_cg_pro_api_key=`), never as a header
  (the host's CORS allow-headers list does not include the `x-cg-*`
  headers). **Never commit any API key to the repo** — a leaked key
  disqualifies the hackathon entry.
- Data by CoinGecko API. Rate limits: Demo 30 calls/min, 10k/month;
  Analyst 500 calls/min. The app makes ~1 call per minute (60 s refresh),
  caches the last good payload, and backs off exponentially on 429s.

## Known limits

- Keyless mode shows only the 20 newest pools (CoinGecko requires a key
  for `new_pools?page=2`, `trending_pools`, token detail and OHLCV).
- True on-chain holder counts are not available keyless from a browser
  (Solana public RPC blocks browser CORS and rate-limits aggressively);
  unique-trader counts are used as the holder-activity proxy, and the UI
  says so.
- Not financial advice. New tokens are extremely risky; most go to zero.
