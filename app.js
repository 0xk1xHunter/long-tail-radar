/* Solmar Radar — long-tail token radar for Solana.
 * Keyed mode: CoinGecko API Pro (pro-api.coingecko.com) or Demo
 * (api.coingecko.com). Keyless mode: GeckoTerminal
 * (api.geckoterminal.com, CORS open) — CoinGecko's /onchain endpoints
 * return 401 from browsers without a key, so keyless browsers must use
 * GeckoTerminal, which serves the same pool payload.
 * Optional BYO key (localStorage only, never committed) unlocks trending
 * pools, token detail and OHLCV. The key is sent as a QUERY PARAM, not a
 * custom header, because the host's CORS allow-headers list does not
 * include the x-cg-* headers (a header would fail the preflight).
 * No fake data: if the API fails, the table shows the error and any
 * previously cached rows are marked stale. */
"use strict";

const CG_DEMO_BASE = "https://api.coingecko.com/api/v3";
const CG_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const GT_BASE = "https://api.geckoterminal.com/api/v2";
const CACHE_KEY = "solmar-radar-cache-v1";
const KEY_STORE = "solmar-radar-key-v1";
const POLL_MS = 60_000;
const MAX_BACKOFF_MS = 240_000;

const $ = (id) => document.getElementById(id);
const els = {
  status: $("status"), body: $("radarBody"), count: $("count"),
  error: $("error"), refreshBtn: $("refreshBtn"),
  minLiq: $("minLiq"), maxAge: $("maxAge"), minVol: $("minVol"),
  hideFlagged: $("hideFlagged"), sortBy: $("sortBy"),
  keyType: $("keyType"), apiKey: $("apiKey"), keyState: $("keyState"),
  detail: $("detail"), detailTitle: $("detailTitle"),
  detailBody: $("detailBody"), detailLinks: $("detailLinks"),
};

let pools = [];          // scored Pool objects
let lastGoodAt = null;   // ms epoch of last successful fetch
let backoffMs = POLL_MS;
let timer = null;

/* ---------- API key handling (BYO, localStorage only) ---------- */
function getKey() {
  try {
    const raw = localStorage.getItem(KEY_STORE);
    if (!raw) return null;
    return JSON.parse(raw); // { type: "demo" | "pro", key: "..." }
  } catch { return null; }
}
function baseUrl() {
  const k = getKey();
  return k && k.type === "pro" ? CG_PRO_BASE : CG_DEMO_BASE;
}
function withKey(url) {
  const k = getKey();
  if (!k || !k.key) return url;
  const sep = url.includes("?") ? "&" : "?";
  const param = k.type === "pro" ? "x_cg_pro_api_key" : "x_cg_demo_api_key";
  return url + sep + param + "=" + encodeURIComponent(k.key);
}
function refreshKeyState() {
  const k = getKey();
  els.keyState.textContent = k
    ? (k.type === "pro" ? "Analyst/Pro key active" : "Demo key active") + " (stored in this browser only)"
    : "Keyless mode";
  if (k) { els.keyType.value = k.type; els.apiKey.value = k.key; }
}

/* ---------- fetchers ---------- */
async function cg(path) {
  const res = await fetch(withKey(baseUrl() + path), { headers: { Accept: "application/json" } });
  if (!res.ok) {
    const err = new Error("CoinGecko " + res.status);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function gt(path) {
  const res = await fetch(GT_BASE + path, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    const err = new Error("GeckoTerminal " + res.status);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function normalizePool(p) {
  const a = p.attributes || {};
  const t = a.transactions || {};
  const h24 = t.h24 || {};
  const pc = a.price_change_percentage || {};
  const vol = a.volume_usd || {};
  const base = (p.relationships && p.relationships.base_token && p.relationships.base_token.data) || {};
  const dex = (p.relationships && p.relationships.dex && p.relationships.dex.data) || {};
  const created = a.pool_created_at ? Date.parse(a.pool_created_at) : null;
  return {
    poolAddress: a.address || p.id || "",
    name: a.name || "Unknown",
    baseTokenId: base.id || "",
    dexId: dex.id || "",
    priceUsd: parseNum(a.base_token_price_usd),
    change24h: parseNum(pc.h24),
    change1h: parseNum(pc.h1),
    change5m: parseNum(pc.m5),
    volume24h: parseNum(vol.h24),
    buys24h: num(h24.buys), sells24h: num(h24.sells),
    traders24h: num(h24.buyers) + num(h24.sellers),
    reserveUsd: parseNum(a.reserve_in_usd),
    fdvUsd: parseNum(a.fdv_usd),
    marketCapUsd: parseNum(a.market_cap_usd),
    createdAt: created,
  };
}
function parseNum(v) { const n = parseFloat(v); return Number.isFinite(n) ? n : null; }
function num(v) { return Number.isFinite(v) ? v : 0; }

/* ---------- scoring (see PLAN.md for the formula) ---------- */
function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
function scorePool(p) {
  let s = 0;
  if (p.change24h !== null) s += 20 * clamp((p.change24h + 50) / 550, 0, 1);
  if (p.change1h !== null) s += 15 * clamp((p.change1h + 20) / 220, 0, 1);
  s += 15 * clamp(Math.log10(1 + p.traders24h) / 3, 0, 1);
  const trades = p.buys24h + p.sells24h;
  if (trades > 0) s += 10 * (p.buys24h / trades);
  if (p.volume24h !== null) s += 20 * clamp(Math.log10(1 + p.volume24h) / 6, 0, 1);
  if (p.createdAt) {
    const ageH = (Date.now() - p.createdAt) / 3_600_000;
    s += ageH < 1 ? 10 : ageH < 6 ? 7 : ageH < 24 ? 4 : 0;
  }
  if (p.reserveUsd !== null) s += p.reserveUsd >= 100_000 ? 10 : p.reserveUsd >= 25_000 ? 7 : p.reserveUsd >= 5_000 ? 4 : 0;
  return Math.round(clamp(s, 0, 100));
}
function riskFlags(p) {
  const flags = [];
  if (p.reserveUsd !== null && p.reserveUsd < 5_000) flags.push("LOW_LIQUIDITY");
  if (p.sells24h > p.buys24h * 1.5 && p.sells24h > 0) flags.push("SELL_PRESSURE");
  if (p.volume24h !== null && p.volume24h < 100) flags.push("NO_VOLUME");
  if (p.fdvUsd === null && p.marketCapUsd === null) flags.push("UNPRICED");
  if (p.createdAt) {
    const ageH = (Date.now() - p.createdAt) / 3_600_000;
    if (ageH > 168 && (p.buys24h + p.sells24h) < 5) flags.push("STALE");
  }
  return flags;
}

/* ---------- data loading ---------- */
async function loadPools() {
  setStatus("Loading live pools…", "");
  els.error.hidden = true;
  try {
    // Keyless: new_pools via GeckoTerminal — CoinGecko /onchain returns
    // 401 from browsers without a key. With a key: CoinGecko new + trending.
    const keyed = !!getKey();
    const [fresh, trending] = await Promise.all([
      keyed ? cg("/onchain/networks/solana/new_pools") : gt("/networks/solana/new_pools"),
      keyed ? cg("/onchain/networks/solana/trending_pools").catch(() => null) : Promise.resolve(null),
    ]);
    const seen = new Map();
    for (const raw of [...(fresh.data || []), ...((trending && trending.data) || [])]) {
      const p = normalizePool(raw);
      if (!p.poolAddress || seen.has(p.poolAddress)) continue;
      p.score = scorePool(p);
      p.flags = riskFlags(p);
      seen.set(p.poolAddress, p);
    }
    pools = [...seen.values()];
    lastGoodAt = Date.now();
    backoffMs = POLL_MS;
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: lastGoodAt, pools })); } catch {}
    setStatus("Live · updated " + new Date(lastGoodAt).toLocaleTimeString(), "live");
    render();
  } catch (e) {
    // Keep stale cache visible; never invent rows.
    if (pools.length) {
      setStatus("Stale — last good " + new Date(lastGoodAt).toLocaleTimeString() + " · retrying", "stale");
      showError("Live refresh failed (" + (e.status || "network") + "). Showing cached data; retrying automatically.");
    } else {
      const cached = readCache();
      if (cached) {
        pools = cached.pools; lastGoodAt = cached.at;
        setStatus("Stale — cached " + new Date(lastGoodAt).toLocaleTimeString(), "stale");
        showError("Live fetch failed (" + (e.status || "network") + "). Showing last cached data.");
        render();
      } else {
        setStatus("Error — could not load pools", "error");
        showError("Could not load live pools (" + (e.status || "network error") + "). " +
          (e.status === 401
            ? "The data endpoint needs an API key from this browser. Paste your CoinGecko key in the box above, or wait a minute and press Refresh."
            : e.status === 429
            ? "Rate limit (429) — wait a minute and press Refresh."
            : "Check your connection and press Refresh.") +
          " No data is shown because no real data was received.");
        els.body.innerHTML = '<tr><td colspan="11" class="empty">No live data yet.</td></tr>';
        els.count.textContent = "";
      }
    }
  } finally {
    scheduleNext();
  }
}
function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw);
    return c && Array.isArray(c.pools) ? c : null;
  } catch { return null; }
}
function scheduleNext() {
  clearTimeout(timer);
  timer = setTimeout(loadPools, backoffMs);
  if (backoffMs < MAX_BACKOFF_MS) backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs * 2);
}
function setStatus(text, cls) { els.status.textContent = text; els.status.className = "status " + cls; }
function showError(msg) { els.error.hidden = false; els.error.textContent = msg; }

/* ---------- render ---------- */
function fmtUsd(v) {
  if (v === null || v === undefined) return "—";
  if (v >= 1_000_000) return "$" + (v / 1_000_000).toFixed(2) + "M";
  if (v >= 1_000) return "$" + (v / 1_000).toFixed(1) + "k";
  if (v >= 1) return "$" + v.toFixed(2);
  return "$" + v.toFixed(4);
}
function fmtPrice(v) {
  if (v === null) return "—";
  if (v >= 1) return "$" + v.toFixed(4);
  if (v >= 0.01) return "$" + v.toFixed(6);
  return "$" + v.toExponential(2);
}
function fmtPct(v) {
  if (v === null) return "—";
  const cls = v > 0 ? "pos" : v < 0 ? "neg" : "";
  return '<span class="' + cls + '">' + (v > 0 ? "+" : "") + v.toFixed(1) + "%</span>";
}
function fmtAge(ts) {
  if (!ts) return "—";
  const m = Math.floor((Date.now() - ts) / 60_000);
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  if (h < 48) return h + "h";
  return Math.floor(h / 24) + "d";
}
function filteredPools() {
  const minLiq = parseFloat(els.minLiq.value) || 0;
  const maxAgeH = parseFloat(els.maxAge.value) || 0;
  const minVol = parseFloat(els.minVol.value) || 0;
  const hide = els.hideFlagged.checked;
  let list = pools.filter((p) => {
    if (minLiq && (p.reserveUsd === null || p.reserveUsd < minLiq)) return false;
    if (minVol && (p.volume24h === null || p.volume24h < minVol)) return false;
    if (maxAgeH && p.createdAt && (Date.now() - p.createdAt) / 3_600_000 > maxAgeH) return false;
    if (hide && p.flags.length) return false;
    return true;
  });
  const sort = els.sortBy.value;
  const by = {
    score: (a, b) => b.score - a.score,
    change24h: (a, b) => (b.change24h ?? -1e9) - (a.change24h ?? -1e9),
    volume24h: (a, b) => (b.volume24h ?? -1) - (a.volume24h ?? -1),
    age: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
    liquidity: (a, b) => (b.reserveUsd ?? -1) - (a.reserveUsd ?? -1),
  }[sort] || ((a, b) => b.score - a.score);
  return list.sort(by);
}
function render() {
  const list = filteredPools();
  if (!list.length) {
    els.body.innerHTML = '<tr><td colspan="11" class="empty">No pools match the current filters.</td></tr>';
  } else {
    els.body.innerHTML = list.map((p, i) => {
      const flags = p.flags.map((f) => '<span class="flag">' + f + "</span>").join("");
      return "<tr data-addr=\"" + p.poolAddress + "\">" +
        "<td>" + (i + 1) + "</td>" +
        "<td><strong>" + esc(p.name) + "</strong>" + flags + "</td>" +
        "<td class=\"num\">" + fmtPrice(p.priceUsd) + "</td>" +
        "<td class=\"num\">" + fmtPct(p.change24h) + "</td>" +
        "<td class=\"num\">" + fmtPct(p.change1h) + "</td>" +
        "<td class=\"num\">" + fmtUsd(p.volume24h) + "</td>" +
        "<td class=\"num\">" + fmtUsd(p.reserveUsd) + "</td>" +
        "<td class=\"num\">" + p.buys24h + " / " + p.sells24h + "</td>" +
        "<td class=\"num\">" + p.traders24h + "</td>" +
        "<td class=\"num\">" + fmtAge(p.createdAt) + "</td>" +
        "<td class=\"num score\">" + p.score + "</td></tr>";
    }).join("");
  }
  els.count.textContent = list.length + " of " + pools.length + " pools shown · " +
    (getKey() ? "keyed mode (trending included)" : "keyless mode (newest 20 pools)") +
    (lastGoodAt ? " · updated " + new Date(lastGoodAt).toLocaleTimeString() : "");
  els.body.querySelectorAll("tr[data-addr]").forEach((tr) => {
    tr.addEventListener("click", () => showDetail(tr.getAttribute("data-addr")));
  });
}
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

/* ---------- detail drawer ---------- */
async function showDetail(poolAddress) {
  const p = pools.find((x) => x.poolAddress === poolAddress);
  if (!p) return;
  els.detailTitle.textContent = p.name;
  els.detailBody.innerHTML =
    row("Pool address", esc(p.poolAddress)) +
    row("Base token", esc(p.baseTokenId || "—")) +
    row("DEX", esc(p.dexId || "—")) +
    row("Price", fmtPrice(p.priceUsd)) +
    row("Change 5m / 1h / 24h", fmtPct(p.change5m) + " / " + fmtPct(p.change1h) + " / " + fmtPct(p.change24h)) +
    row("24h volume", fmtUsd(p.volume24h)) +
    row("Liquidity (reserves)", fmtUsd(p.reserveUsd)) +
    row("FDV", fmtUsd(p.fdvUsd)) +
    row("Market cap", fmtUsd(p.marketCapUsd)) +
    row("24h buys / sells", p.buys24h + " / " + p.sells24h + " · " + p.traders24h + " traders") +
    row("Pool created", p.createdAt ? new Date(p.createdAt).toLocaleString() : "—") +
    row("Radar score", "<strong>" + p.score + " / 100</strong>") +
    row("Risk flags", p.flags.length ? p.flags.join(", ") : "none");
  els.detailLinks.innerHTML =
    '<a href="https://www.geckoterminal.com/solana/pools/' + p.poolAddress + '" target="_blank" rel="noopener">GeckoTerminal</a> · ' +
    '<a href="https://solscan.io/account/' + p.poolAddress + '" target="_blank" rel="noopener">Solscan (pool)</a>' +
    (p.baseTokenId ? ' · <a href="https://solscan.io/token/' + p.baseTokenId + '" target="_blank" rel="noopener">Solscan (token)</a>' : "");
  els.detail.hidden = false;
  els.detail.scrollIntoView({ behavior: "smooth", block: "nearest" });
  // Best-effort enrichment from the keyless coin-by-contract endpoint.
  if (p.baseTokenId) {
    try {
      const coin = await cg("/coins/solana/contract/" + p.baseTokenId);
      if (coin && coin.name) {
        els.detailBody.innerHTML += row("CoinGecko coin", esc(coin.name) + " (" + esc(coin.symbol || "") + ")" +
          (coin.market_cap_rank ? " · rank #" + coin.market_cap_rank : "") +
          (coin.image && coin.image.small ? ' · <img src="' + esc(coin.image.small) + '" alt="" width="20" height="20" style="vertical-align:middle">' : ""));
      }
    } catch { /* enrichment is optional; the drawer already shows pool data */ }
  }
}
function row(k, v) { return "<dt>" + k + "</dt><dd>" + v + "</dd>"; }

/* ---------- events ---------- */
els.refreshBtn.addEventListener("click", () => { clearTimeout(timer); backoffMs = POLL_MS; loadPools(); });
for (const id of ["minLiq", "maxAge", "minVol", "hideFlagged", "sortBy"]) {
  $(id).addEventListener("change", render);
}
$("closeDetail").addEventListener("click", () => { els.detail.hidden = true; });
$("saveKeyBtn").addEventListener("click", () => {
  const key = els.apiKey.value.trim();
  if (!key) { els.keyState.textContent = "Paste a key first."; return; }
  try { localStorage.setItem(KEY_STORE, JSON.stringify({ type: els.keyType.value, key })); } catch {}
  refreshKeyState();
  clearTimeout(timer); backoffMs = POLL_MS; loadPools();
});
$("clearKeyBtn").addEventListener("click", () => {
  try { localStorage.removeItem(KEY_STORE); } catch {}
  els.apiKey.value = "";
  refreshKeyState();
  clearTimeout(timer); backoffMs = POLL_MS; loadPools();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearTimeout(timer);
  else { clearTimeout(timer); backoffMs = POLL_MS; loadPools(); }
});

/* ---------- boot ---------- */
refreshKeyState();
const cached = readCache();
if (cached) {
  pools = cached.pools; lastGoodAt = cached.at;
  setStatus("Cached · " + new Date(lastGoodAt).toLocaleTimeString(), "stale");
  render();
}
loadPools();
