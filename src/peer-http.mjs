// SPDX-License-Identifier: GPL-3.0-or-later
// Pure fetch() client for Peer's public read-only Curator quote endpoint and Base Chainlink oracle.
// Zero npm imports, zero node: builtins, zero wallet signers — safe to bundle in a Cloudflare Worker
// and to unit-test offline with an injected fetchImpl.
//
// Why pure HTTP instead of importing @zkp2p/sdk in the Worker: see docs/PEER-NOTES.md.
// Measurements on 26 Dec 2026 (SDK 0.19.0):
//   - wrangler deploy --dry-run (nodejs_compat): 6.8 MiB upload (672 KiB gzip) for a minimal createPeer entry
//   - esbuild platform 'neutral': 44 unresolved module/builtin errors (crypto, net, http, @peculiar/x509, ...)
//   - esbuild platform 'browser' minified: ~3.09 MB
// Contract: INTERFACES.md §8, research: PEER.md.

export const PEER_CURATOR_BASE_URL = 'https://api.zkp2p.xyz';
export const BASE_CHAIN_ID = 8453;
export const BASE_USDC_ADDRESS = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
// Public EscrowV2 contract on Base from @zkp2p/sdk 0.19.0 production addresses.
// Curator's /v3/quote/exact-token answers HTTP 400 without escrowAddresses (verified live 26 Dec 2026).
export const BASE_ESCROW_V2_ADDRESS = '0x777777779d229cdF3110e9de47943791c26300Ef';
// Public house treasury address used only as the read-only user/recipient parameter of a liquidity quote.
// No transaction is built or signed from a quote; buyers complete purchases inside Peer's own app.
export const DEFAULT_QUOTE_ADDRESS = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';

export const PEER_BUY_URL = 'https://app.peer.xyz/buy';
export const PEER_SELL_URL = 'https://app.peer.xyz';

export const SUPPORTED_PLATFORMS = Object.freeze(['revolut', 'wise']);
export const SUPPORTED_CURRENCIES = Object.freeze(['USD', 'EUR', 'GBP', 'SGD']);

// Method-name hashes from @zkp2p/sdk METHOD_NAME_TO_HASH — ONLY our two allowlisted platforms.
const PLATFORM_METHOD_HASH = Object.freeze({
  revolut: '0x617f88ab82b5c1b014c539f7e75121427f0bb50a4c58b187a238531e7d58605d',
  wise: '0x554a007c2217df766b977723b276671aee5ebb4adaea0edb6433c88b3e61dac5'
});

// Chainlink Base mainnet feeds (from @zkp2p/sdk CHAINLINK_ORACLE_FEEDS, 26 Dec 2026).
// USD is a passthrough at rate 1 (zero-address feed in SDK). EUR/GBP/SGD feeds are XXX/USD so SDK invert=true.
export const ORACLE_FEEDS = Object.freeze({
  USD: null,
  EUR: { feed: '0xc91d87e81fab8f93699ecf7ee9b44d11e1d53f0f', decimals: 8, invert: true },
  GBP: { feed: '0xccea6576904c118037695eb71195a5425e69fa15', decimals: 8, invert: true },
  SGD: { feed: '0x81575495532fb311efc5c993b612564274f0949b', decimals: 8, invert: true }
});

export const BASE_RPC_URLS = Object.freeze(['https://mainnet.base.org', 'https://base-rpc.publicnode.com']);
const LATEST_ROUND_DATA_SELECTOR = '0xfeaf968c'; // latestRoundData()
const ORACLE_MAX_STALENESS_SECONDS = 86400; // matches SDK DEFAULT_MAX_STALENESS_SECONDS

/**
 * Convert a validated decimal USDC string (up to 6 decimals) to base units (BigInt).
 */
export function parseUsdcToUnits(amountText) {
  const text = String(amountText).trim();
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text);
  if (!m) throw new Error('invalid_usdc_amount');
  const whole = BigInt(m[1]);
  const frac = BigInt((m[2] || '').padEnd(6, '0') || '0');
  return whole * 1000000n + frac;
}

function toBaseUnitsBigInt(value) {
  if (typeof value === 'bigint') return value >= 0n ? value : null;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return BigInt(value.trim());
  return null;
}

/**
 * Mirrors SDK matchesQuotePaymentMethod + processor allowlist check without importing SDK.
 */
function isQuoteForPlatform(q, platform) {
  if (!q || typeof q !== 'object' || !q.intent || typeof q.intent.processorName !== 'string') return false;
  const proc = q.intent.processorName.trim().toLowerCase();
  if (proc !== platform) return false;
  if (typeof q.paymentMethod === 'string' && q.paymentMethod.trim() !== '') {
    const pm = q.paymentMethod.trim().toLowerCase();
    const expectedHash = PLATFORM_METHOD_HASH[platform];
    if (pm !== platform && pm !== expectedHash) return false;
  }
  return true;
}

async function fetchJson(fetchImpl, url, init, timeoutMs) {
  const f = fetchImpl || globalThis.fetch;
  if (typeof f !== 'function') throw new Error('fetch_unavailable');
  const opts = { ...init };
  // Never send a browser Origin header or any API key from the server-side Worker.
  if (!opts.signal && timeoutMs > 0) opts.signal = AbortSignal.timeout(timeoutMs);
  const res = await f(url, opts);
  if (!res) throw new Error('empty_upstream_response');
  const ok = typeof res.ok === 'boolean' ? res.ok : (res.status >= 200 && res.status < 300);
  if (!ok) {
    // Drain nothing into logs; discard upstream body text entirely.
    throw new Error('upstream_http_status');
  }
  return res.json();
}

/**
 * Buy-side liquidity quote via Peer's public Curator endpoint that peer.buy.quote uses.
 * SDK path verified from @zkp2p/sdk 0.19.0 source: peer.buy.quote({ amount: { usdc } })
 *   -> Zkp2pClient.getQuote({ isExactFiat: false, ... }) -> apiGetQuote -> POST /v3/quote/exact-token
 * Returns an array of SDK-shaped offers: { platform, currency, fiatAmount: BigInt (1e6 units), usdcAmount: BigInt, expiresAt }.
 * Throws on network / HTTP / JSON failure; returns [] when live read succeeded but there are no offers.
 */
export async function fetchBuyQuoteHttp({ platform, currency, amount, fetchImpl = null, timeoutMs = 8000 }) {
  if (!SUPPORTED_PLATFORMS.includes(platform)) throw new Error('unsupported_platform');
  if (!SUPPORTED_CURRENCIES.includes(currency)) throw new Error('unsupported_currency');
  const units = parseUsdcToUnits(amount);
  if (units <= 0n) throw new Error('amount_not_positive');

  const url = `${PEER_CURATOR_BASE_URL}/v3/quote/exact-token`;
  const body = {
    paymentPlatforms: [platform],
    fiatCurrency: currency,
    user: DEFAULT_QUOTE_ADDRESS,
    recipient: DEFAULT_QUOTE_ADDRESS,
    destinationChainId: BASE_CHAIN_ID,
    destinationToken: BASE_USDC_ADDRESS,
    escrowAddresses: [BASE_ESCROW_V2_ADDRESS],
    exactTokenAmount: units.toString()
  };

  const payload = await fetchJson(fetchImpl, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }, timeoutMs);

  if (payload && payload.success === false) return [];
  const ro = payload && typeof payload === 'object' && payload.responseObject && typeof payload.responseObject === 'object'
    ? payload.responseObject
    : payload;
  const quotes = Array.isArray(ro?.quotes) ? ro.quotes : [];
  const offers = [];
  for (const q of quotes) {
    if (!isQuoteForPlatform(q, platform)) continue;
    const fiatAmount = toBaseUnitsBigInt(q.fiatAmount);
    if (fiatAmount === null || fiatAmount <= 0n) continue;
    const tokenAmount = toBaseUnitsBigInt(q.tokenAmount) ?? units;
    offers.push({
      platform,
      currency,
      fiatAmount,
      usdcAmount: tokenAmount,
      expiresAt: typeof ro?.quoteExpiresAt === 'string' ? ro.quoteExpiresAt : undefined
    });
  }
  return offers;
}

async function readOracleLatestRound(feed, fetchImpl, timeoutMs) {
  let lastErr = null;
  for (const rpcUrl of BASE_RPC_URLS) {
    try {
      const payload = await fetchJson(fetchImpl, rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'eth_call',
          params: [{ to: feed, data: LATEST_ROUND_DATA_SELECTOR }, 'latest']
        })
      }, timeoutMs);
      if (payload && payload.error) throw new Error('rpc_error');
      const result = payload && typeof payload.result === 'string' ? payload.result : '';
      const hex = result.startsWith('0x') ? result.slice(2) : '';
      if (!/^[0-9a-fA-F]{320,}$/.test(hex)) throw new Error('bad_round_data');
      const answer = BigInt('0x' + hex.slice(64, 128));
      const updatedRaw = BigInt('0x' + hex.slice(192, 256));
      const updatedAt = Number(updatedRaw);
      return {
        answer,
        updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : undefined
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('oracle_rpc_failed');
}

/**
 * Sell-side oracle estimate mirroring SDK peer.sell.estimate rate math:
 *   - USD: rate = 1 passthrough
 *   - EUR/GBP/SGD: Chainlink latestRoundData() on Base (8 decimals, invert=true for XXX/USD pairs)
 *   - stale = oracleUpdatedAt !== undefined && asOf - oracleUpdatedAt > 86400
 *   - receiveAmount = usdcAmount * rate
 * ETA is intentionally omitted here (null) rather than invented or computed from a partial GraphQL sample;
 * see docs/PEER-NOTES.md. If an injected peer client returns estimate.eta, src/peer.mjs surfaces it.
 */
export async function fetchSellEstimateHttp({
  platform,
  currency,
  amount,
  fetchImpl = null,
  timeoutMs = 6000,
  nowSeconds
}) {
  if (!SUPPORTED_PLATFORMS.includes(platform)) throw new Error('unsupported_platform');
  if (!SUPPORTED_CURRENCIES.includes(currency)) throw new Error('unsupported_currency');
  const units = parseUsdcToUnits(amount);
  if (units <= 0n) throw new Error('amount_not_positive');
  const asOf = Number.isFinite(nowSeconds) ? nowSeconds : Math.floor(Date.now() / 1000);

  const feedConfig = ORACLE_FEEDS[currency];
  let rate = 1;
  let oracleUpdatedAt;
  if (feedConfig) {
    const { answer, updatedAt } = await readOracleLatestRound(feedConfig.feed, fetchImpl, timeoutMs);
    const price = Number(answer) / (10 ** feedConfig.decimals);
    if (!Number.isFinite(price) || price <= 0) throw new Error('oracle_price_invalid');
    if (updatedAt !== undefined) oracleUpdatedAt = updatedAt;
    rate = feedConfig.invert ? 1 / price : price;
  }
  const stale = oracleUpdatedAt !== undefined && asOf - oracleUpdatedAt > ORACLE_MAX_STALENESS_SECONDS;
  const estimate = {
    kind: 'oracle-estimate',
    binding: 'intent-signal',
    currency,
    amount: units,
    rate,
    receiveAmount: (Number(units) / 1e6) * rate,
    asOf
  };
  if (oracleUpdatedAt !== undefined) estimate.oracleUpdatedAt = oracleUpdatedAt;
  if (stale) estimate.stale = true;
  return estimate;
}
