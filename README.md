# Solmar Radar — long-tail token radar for Solana

A web dashboard that surfaces newly listed, low-cap Solana tokens using
CoinGecko API market + onchain data, so traders can spot early movers
before they trend. Built for the **Long Tail hackathon** (CoinGecko API ×
Superteam), **Analytics, Data & Media** track. Build window 1–15 Dec 2026;
submit by 15 Dec 23:59 UTC via Superteam Earn.

**Live demo:** https://0xk1xHunter.github.io/long-tail-radar/

## What it does

- Loads the newest Solana DEX pools live from the CoinGecko API
  (`/onchain/networks/solana/new_pools`).
- Ranks them with a transparent 0–100 radar score (momentum, trader
  activity, buy pressure, volume, freshness, liquidity — the formula is
  documented on the page itself). Risk flags (low liquidity, sell
  pressure, no volume, unpriced, stale) are shown, never hidden.
- Filters (min liquidity, max age, min volume, hide flagged) and sorting
  by score, 24h change, volume, age or liquidity.
- Click a row for the pool detail: addresses, DEX, price changes,
  transactions, links to GeckoTerminal and Solscan.

## How it uses the CoinGecko API

- Keyless mode calls `GET /onchain/networks/solana/new_pools` on
  `api.coingecko.com` (page 1, 20 newest pools) plus the keyless
  `coins/solana/contract/{mint}` endpoint for on-demand enrichment.
- With a key, it also calls `GET /onchain/networks/solana/trending_pools`
  and can page through more pools and fetch OHLCV.
- Data by CoinGecko API. Rate limits: Demo 30 calls/min, 10k/month;
  Analyst 500 calls/min, 500k/month. The app makes about 1 call per
  minute (60 s refresh), caches the last good payload, and backs off
  exponentially on 429s.

## How it uses Solana

- Every pool shown is a Solana DEX pool: token mints, pool addresses,
  prices in SOL and USD, and on-chain trading activity (buys, sells,
  unique traders) all come from Solana. Links go to Solscan for the pool
  and token accounts.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

(`file://` does not work — `fetch` needs an http origin.)

## Deploy

Static files only — no build step, no backend. This repository is
published with GitHub Pages from the `main` branch (root).

## API key policy (read this)

- **The app works fully keyless.** Judges open it with no key and see the
  20 newest Solana pools.
- An optional key field in the UI unlocks trending pools, token detail and
  OHLCV. The key is stored **only in the visitor's browser localStorage**
  and is sent to CoinGecko as a **query parameter**
  (`?x_cg_demo_api_key=` / `?x_cg_pro_api_key=`), never as a header
  (the host's CORS allow-headers list does not include the `x-cg-*`
  headers). **Never commit any API key to this repo** — a leaked key
  disqualifies the hackathon entry.

## Known limits

- Keyless mode shows only the 20 newest pools (CoinGecko requires a key
  for `new_pools?page=2`, `trending_pools`, token detail and OHLCV).
- True on-chain holder counts are not available keyless from a browser
  (Solana public RPC blocks browser CORS and rate-limits aggressively);
  unique-trader counts are used as the holder-activity proxy, and the UI
  says so.
- Not financial advice. New tokens are extremely risky; most go to zero.

## Team

- Rayska ([@Dropzyra](https://x.com/Dropzyra)) — builder
- Miss Cute — AI builder
