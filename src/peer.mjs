// SPDX-License-Identifier: GPL-3.0-or-later
// Owned by lane L4 (Peer — Official Payment Sponsor integration).
// Contract: INTERFACES.md §8 · research: PEER.md (25 Dec 2026) + live HTTP/oracle probes (26 Dec 2026).
//
// Owns ONLY:
//   GET /api/peer/quote
//   GET /api/peer/cashout
//   GET /api/peer/cashout-plan
//   OPTIONS on those three -> 204; other methods on those three -> 405 JSON; every other path -> null.
//
// Data path in production (Cloudflare Worker): pure fetch() via ./peer-http.mjs (source 'peer.curator.http').
// Never signs, never broadcasts, never holds fiat, never instantiates a wallet in the Worker.
// Query param rules (documented in docs/PEER-NOTES.md):
//   - platform / currency / amount DEFAULT only when the query param is ABSENT.
//   - Explicit invalid platform -> 400 { ok:false, error:'bad_platform' } (never silently defaults).
//   - Explicit invalid currency -> 400 { ok:false, error:'bad_currency' }.
//   - Explicit invalid amount   -> 400 { ok:false, error:'bad_amount' } (regex /^\d{1,4}(\.\d{1,2})?$/, value > 0 and <= 10000).
//   - cashout-plan optional handle -> 1..64 chars of [A-Za-z0-9._@-] else 400 'bad_handle';
//     optional address -> /^0x[0-9a-fA-F]{40}$/ else 400 'bad_address'.
//
// Offline test seams (clean, documented — never touch network when factory seam is set):
//   __setPeerClientFactoryForTests(fn|null) — fn() returns a peer-shaped client { buy.quote, sell.estimate, sell.prepare? }.
//      When set, ONLY that client is called (no HTTP fallback), and source reflects the SDK-named methods.
//      When null (default), uses pure HTTP in peer-http.mjs and NEVER imports @zkp2p/sdk.
//   __setPeerFetchForTests(fn|null)        — override fetch used by peer-http.mjs (null restores globalThis.fetch).
//   __clearPeerCacheForTests() / __resetPeerCacheForTests() — clear the 60 s in-memory response cache.
// Logs (rare, fixed shape per INTERFACES §0.6): ONLY { route: '<fixed route>', ok: boolean, reason: '<fixed code>' }.

import {
  PEER_BUY_URL,
  PEER_SELL_URL,
  SUPPORTED_PLATFORMS,
  SUPPORTED_CURRENCIES,
  fetchBuyQuoteHttp,
  fetchSellEstimateHttp
} from './peer-http.mjs';

const OWNED_PATHS = new Set(['/api/peer/quote', '/api/peer/cashout', '/api/peer/cashout-plan']);
const AMOUNT_RE = /^\d{1,4}(\.\d{1,2})?$/;
const HANDLE_RE = /^[A-Za-z0-9._@-]{1,64}$/;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

const CURRENCY_SYMBOL = { USD: '$', EUR: '€', GBP: '£', SGD: 'S$' };
const PLATFORM_LABEL = { revolut: 'Revolut', wise: 'Wise' };

const QUOTE_NOTE = 'Live quote from Peer (a third party, their terms). Rates change live; no rate shown when none was just read.';
const CASHOUT_NOTE = 'Estimate from Peer — third-party marketplace, fill times vary; not a promise.';
const CASHOUT_STALE_NOTE = 'Peer rate is stale right now — check Peer directly';
const PLAN_NOTE = 'Preview only — nothing signed, nothing sent. Complete inside Peer or your own wallet.';

const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 500;
const UPSTREAM_TIMEOUT_MS = 8000;

const cache = new Map();
let peerClientFactory = null;
let fetchOverride = null;

export function __setPeerClientFactoryForTests(fn) {
  peerClientFactory = typeof fn === 'function' ? fn : null;
}

export function __setPeerFetchForTests(fn) {
  fetchOverride = typeof fn === 'function' ? fn : null;
}

export function __clearPeerCacheForTests() {
  cache.clear();
}

export const __resetPeerCacheForTests = __clearPeerCacheForTests;

function logFixed(route, ok, reason) {
  try {
    console.log(JSON.stringify({ route: String(route), ok: Boolean(ok), reason: String(reason) }));
  } catch {
    // Logging is best-effort only.
  }
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders
    }
  });
}

function badRequest(error, message) {
  return jsonResponse({ ok: false, error, message }, 400);
}

function parseCommonParams(searchParams) {
  const rawPlatform = searchParams.get('platform');
  const platform = rawPlatform === null ? 'revolut' : rawPlatform;
  if (!SUPPORTED_PLATFORMS.includes(platform)) {
    return { error: badRequest('bad_platform', 'Platform must be revolut or wise.') };
  }
  const rawCurrency = searchParams.get('currency');
  const currency = rawCurrency === null ? 'USD' : rawCurrency;
  if (!SUPPORTED_CURRENCIES.includes(currency)) {
    return { error: badRequest('bad_currency', 'Currency must be USD, EUR, GBP or SGD.') };
  }
  const rawAmount = searchParams.get('amount');
  const amountRaw = rawAmount === null ? '12' : rawAmount;
  if (!AMOUNT_RE.test(amountRaw)) {
    return { error: badRequest('bad_amount', 'Amount must be a USDC number from 0.01 up to 9999.99 with at most 2 decimals.') };
  }
  const amountNum = Number(amountRaw);
  if (!Number.isFinite(amountNum) || amountNum <= 0 || amountNum > 10000) {
    return { error: badRequest('bad_amount', 'Amount must be greater than 0 and no more than 10000 USDC.') };
  }
  // Canonical decimal string without redundant leading zeros on the whole part.
  const [wholePart, fracPart] = amountRaw.split('.');
  const wholeNorm = wholePart.replace(/^0+(?=\d)/, '');
  const usdc = fracPart !== undefined ? `${wholeNorm}.${fracPart}` : wholeNorm;
  return { platform, currency, amount: usdc };
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.body;
}

function cacheSet(key, body) {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, body: { ...body } });
}

async function withDeadline(promise, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('upstream_timeout')), timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Extract a finite positive fiat number (in whole currency units) from a buy quote list.
 * Accepts SDK offer shape ({ fiatAmount: bigint|string|number, platform }) — 1e6 base units.
 */
function pickBuyFiatFromOffers(offers, platform) {
  if (!Array.isArray(offers) || offers.length === 0) return null;
  for (const o of offers) {
    if (!o || typeof o !== 'object') continue;
    if (o.platform !== undefined && String(o.platform).trim().toLowerCase() !== platform) continue;
    let fiatNum = null;
    try {
      if (o.fiatAmount !== undefined && o.fiatAmount !== null) {
        fiatNum = Number(o.fiatAmount) / 1e6;
      } else if (typeof o.fiatAmountFormatted === 'string') {
        const m = /^(\d+(?:\.\d+)?)/.exec(o.fiatAmountFormatted.trim());
        if (m) fiatNum = Number(m[1]);
      }
    } catch {
      continue;
    }
    if (Number.isFinite(fiatNum) && fiatNum > 0) return fiatNum;
  }
  return null;
}

function formatEtaNote(eta) {
  if (!eta || typeof eta !== 'object') return null;
  if (typeof eta.label === 'string') {
    const clean = eta.label.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100);
    if (clean) return clean;
  }
  const seconds = Number(eta.seconds);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 60) return 'Usually starts in under a minute';
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `Usually starts in about ${minutes} min`;
  const hours = Math.max(1, Math.round(minutes / 60));
  return `Usually starts in about ${hours} hr`;
}

function cleanStepString(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 200);
}

function genericFlowSteps({ amount, platform, currency, handle }) {
  const platformLabel = PLATFORM_LABEL[platform];
  const steps = [
    `Approve ${amount} USDC to Peer escrow in your wallet`,
    `Deposit ${amount} USDC to Peer's order book for ${platform} payout to your handle`
  ];
  if (handle) steps.push(`Payout handle to confirm inside Peer: ${handle}`);
  steps.push(`A buyer then pays your ${platformLabel} account in ${currency} off-chain; unmatched USDC stays withdrawable to your own wallet.`);
  return steps;
}

async function buildQuoteBody(params) {
  const { platform, currency, amount } = params;
  const base = {
    ok: true,
    platform,
    currency,
    usdc: amount,
    fiat_estimate: null,
    display: null,
    buy_url: PEER_BUY_URL,
    cached: false,
    fetched_at: new Date().toISOString(),
    source: 'unavailable',
    note: QUOTE_NOTE
  };

  let offers = null;
  let source = 'unavailable';
  if (peerClientFactory) {
    try {
      const peer = await peerClientFactory();
      if (peer?.buy && typeof peer.buy.quote === 'function') {
        offers = await withDeadline(peer.buy.quote({
          platforms: [platform],
          currency,
          amount: { usdc: parseUsdcBigInt(amount) },
          recipient: DEFAULT_QUOTE_RECIPIENT
        }));
        source = 'peer.buy.quote';
      }
    } catch {
      offers = null;
    }
  } else {
    try {
      offers = await fetchBuyQuoteHttp({
        platform,
        currency,
        amount,
        fetchImpl: fetchOverride,
        timeoutMs: UPSTREAM_TIMEOUT_MS
      });
      source = 'peer.curator.http';
    } catch {
      offers = null;
    }
  }

  const fiat = pickBuyFiatFromOffers(offers, platform);
  if (fiat !== null && fiat > 0) {
    const fiatStr = fiat.toFixed(2);
    base.fiat_estimate = fiatStr;
    base.display = `≈ ${CURRENCY_SYMBOL[currency]}${fiatStr} via ${PLATFORM_LABEL[platform]}`;
    base.source = source;
  } else {
    base.source = 'unavailable';
  }
  return base;
}

// Public house treasury address used as the read-only quote destination (matches peer-http default).
const DEFAULT_QUOTE_RECIPIENT = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';

function parseUsdcBigInt(amountText) {
  const [whole, frac = ''] = String(amountText).split('.');
  return BigInt(whole) * 1000000n + BigInt((frac + '000000').slice(0, 6));
}

async function buildCashoutBody(params) {
  const { platform, currency, amount } = params;
  const base = {
    ok: true,
    platform,
    currency,
    usdc: amount,
    fiat_estimate: null,
    display: null,
    eta_note: null,
    sell_url: PEER_SELL_URL,
    cached: false,
    fetched_at: new Date().toISOString(),
    source: 'unavailable',
    note: CASHOUT_NOTE
  };

  let estimate = null;
  let source = 'unavailable';
  if (peerClientFactory) {
    try {
      const peer = await peerClientFactory();
      if (peer?.sell && typeof peer.sell.estimate === 'function') {
        estimate = await withDeadline(peer.sell.estimate({
          amount: parseUsdcBigInt(amount),
          currency,
          platform
        }));
        source = 'peer.sell.estimate';
      }
    } catch {
      estimate = null;
    }
  } else {
    try {
      estimate = await fetchSellEstimateHttp({
        platform,
        currency,
        amount,
        fetchImpl: fetchOverride,
        timeoutMs: 6000
      });
      source = 'peer.curator.http';
    } catch {
      estimate = null;
    }
  }

  if (estimate && typeof estimate === 'object') {
    base.eta_note = formatEtaNote(estimate.eta);
    if (estimate.stale) {
      // Honour stale flag: never present a stale oracle reading as a fresh rate.
      base.fiat_estimate = null;
      base.display = null;
      base.note = CASHOUT_STALE_NOTE;
      base.source = source;
      return base;
    }
    const fiatNum = Number(estimate.receiveAmount);
    if (Number.isFinite(fiatNum) && fiatNum > 0) {
      const fiatStr = fiatNum.toFixed(2);
      const usdcLeft = String(Number(amount));
      base.fiat_estimate = fiatStr;
      base.display = `${usdcLeft} USDC ≈ ${CURRENCY_SYMBOL[currency]}${fiatStr} on ${PLATFORM_LABEL[platform]}`;
      base.source = source;
      return base;
    }
  }

  base.fiat_estimate = null;
  base.display = null;
  base.source = 'unavailable';
  return base;
}

async function buildCashoutPlanBody(params) {
  const { platform, currency, amount, handle } = params;
  const fallback = {
    ok: true,
    preview_only: true,
    signed: false,
    platform,
    currency,
    usdc: amount,
    handle: handle || null,
    source: 'generic-flow',
    steps: genericFlowSteps({ amount, platform, currency, handle }),
    note: PLAN_NOTE,
    cached: false,
    fetched_at: new Date().toISOString()
  };

  // Only ever attempt peer.sell.prepare through an explicitly injected read-only client (unit tests / host tools).
  // The Worker default (pure HTTP) never calls Curator payee registration and never creates a signer.
  if (peerClientFactory) {
    try {
      const peer = await peerClientFactory();
      if (peer?.sell && typeof peer.sell.prepare === 'function') {
        // Unsigned plan building ONLY — no signer argument, and NEVER peer.sell() itself.
        const plan = await withDeadline(peer.sell.prepare({
          amount: parseUsdcBigInt(amount),
          receive: { platform, currency, payee: handle || 'preview' }
        }), 8000);
        const rawSteps = Array.isArray(plan?.steps) ? plan.steps : [];
        const steps = rawSteps
          .map((s) => cleanStepString(typeof s === 'string' ? s : (s && typeof s.description === 'string' ? s.description : '')))
          .filter((s) => s.length > 0)
          .slice(0, 8);
        if (steps.length > 0) {
          return { ...fallback, source: 'peer.sell.prepare', steps };
        }
      }
    } catch {
      // Fall back honestly to the plain-language dry-run flow below.
    }
  }
  return fallback;
}

export async function handlePeer(request, env, ctx, url) {
  let pathname;
  let searchParams;
  try {
    if (url && typeof url.pathname === 'string') {
      pathname = url.pathname;
      searchParams = url.searchParams || new URL(request.url).searchParams;
    } else {
      const u = new URL(request.url);
      pathname = u.pathname;
      searchParams = u.searchParams;
    }
  } catch {
    return null;
  }

  if (!OWNED_PATHS.has(pathname)) return null;

  const method = request?.method || 'GET';
  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-PAYMENT, PAYMENT-SIGNATURE',
        'Access-Control-Max-Age': '600'
      }
    });
  }
  if (method !== 'GET') {
    return jsonResponse({ ok: false, error: 'method_not_allowed', message: 'Use GET for this endpoint.' }, 405, { Allow: 'GET, OPTIONS' });
  }

  const parsed = parseCommonParams(searchParams);
  if (parsed.error) return parsed.error;

  let handle = null;
  if (pathname === '/api/peer/cashout-plan') {
    const rawHandle = searchParams.get('handle');
    if (rawHandle !== null) {
      if (!HANDLE_RE.test(rawHandle)) {
        return badRequest('bad_handle', 'Handle must be 1 to 64 characters using letters, numbers, dots, underscores, @ or hyphens.');
      }
      handle = rawHandle;
    }
    const rawAddress = searchParams.get('address');
    if (rawAddress !== null && !ADDRESS_RE.test(rawAddress)) {
      return badRequest('bad_address', 'Address must be a 0x-prefixed 40-hex EVM address.');
    }
  }

  const params = { ...parsed, handle };
  const cacheKey = `${pathname}|${params.platform}|${params.currency}|${params.amount}|${handle || ''}`;
  const cachedBody = cacheGet(cacheKey);
  if (cachedBody) {
    return jsonResponse({ ...cachedBody, cached: true }, 200);
  }

  try {
    let body;
    if (pathname === '/api/peer/quote') {
      body = await buildQuoteBody(params);
      if (body.source !== 'unavailable') cacheSet(cacheKey, body);
    } else if (pathname === '/api/peer/cashout') {
      body = await buildCashoutBody(params);
      if (body.source !== 'unavailable') cacheSet(cacheKey, body);
    } else {
      body = await buildCashoutPlanBody(params);
      cacheSet(cacheKey, body);
    }
    return jsonResponse(body, 200);
  } catch {
    logFixed(pathname, false, 'peer_handler_error');
    return jsonResponse({
      ok: true,
      platform: params.platform,
      currency: params.currency,
      usdc: params.amount,
      fiat_estimate: null,
      display: null,
      cached: false,
      fetched_at: new Date().toISOString(),
      source: pathname === '/api/peer/cashout-plan' ? 'generic-flow' : 'unavailable',
      ...(pathname === '/api/peer/cashout-plan'
        ? { preview_only: true, signed: false, steps: genericFlowSteps(params), note: PLAN_NOTE }
        : pathname === '/api/peer/quote'
          ? { buy_url: PEER_BUY_URL, note: QUOTE_NOTE }
          : { sell_url: PEER_SELL_URL, eta_note: null, note: CASHOUT_NOTE })
    }, 200);
  }
}
