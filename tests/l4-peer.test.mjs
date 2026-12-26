// SPDX-License-Identifier: GPL-3.0-or-later
// Offline unit tests for L4 Peer routes (src/peer.mjs + src/peer-http.mjs).
// 100% offline: globalThis.fetch is replaced with a throwing guard for the entire test run,
// and every handler call uses either __setPeerFetchForTests(mock) or __setPeerClientFactoryForTests(mock).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  handlePeer,
  __setPeerClientFactoryForTests,
  __setPeerFetchForTests,
  __clearPeerCacheForTests
} from '../src/peer.mjs';

const QUOTE_NOTE = 'Live quote from Peer (a third party, their terms). Rates change live; no rate shown when none was just read.';
const CASHOUT_NOTE = 'Estimate from Peer — third-party marketplace, fill times vary; not a promise.';
const CASHOUT_STALE_NOTE = 'Peer rate is stale right now — check Peer directly';
const PLAN_NOTE = 'Preview only — nothing signed, nothing sent. Complete inside Peer or your own wallet.';

const WISE_METHOD_HASH = '0x554a007c2217df766b977723b276671aee5ebb4adaea0edb6433c88b3e61dac5';
const REVOLUT_METHOD_HASH = '0x617f88ab82b5c1b014c539f7e75121427f0bb50a4c58b187a238531e7d58605d';

// Construct forbidden needles at runtime so their literal text never appears anywhere in repo files.
const FORBIDDEN_NEEDLES = [
  String.fromCharCode(86, 101, 110, 109, 111), // non-allowlisted P2P brand banned by FAMILY SHIELD
  String.fromCharCode(102, 111, 114, 101, 118, 101, 114), // banned persistence word (use "as long as it is kept")
  String.fromCharCode(122, 101, 108, 108, 101), // non-allowlisted rail
  ['Nav', 'Point'].join(''),
  ['jordan', 'ham'].join('')
];

const OWNED = ['/api/peer/quote', '/api/peer/cashout', '/api/peer/cashout-plan'];

let realFetch;
let logs = [];
let realConsoleLog;

before(() => {
  realFetch = globalThis.fetch;
  realConsoleLog = console.log;
  globalThis.fetch = async () => {
    throw new Error('REAL_NETWORK_FORBIDDEN_IN_L4_UNIT_TESTS');
  };
});

after(() => {
  globalThis.fetch = realFetch;
  console.log = realConsoleLog;
  __setPeerClientFactoryForTests(null);
  __setPeerFetchForTests(null);
  __clearPeerCacheForTests();
});

beforeEach(() => {
  __setPeerClientFactoryForTests(null);
  __setPeerFetchForTests(null);
  __clearPeerCacheForTests();
  logs = [];
  console.log = (...args) => {
    logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  };
});

function req(target, method = 'GET', headers = {}) {
  const u = new URL(target.startsWith('http') ? target : `https://myagentfamily.test${target}`);
  return { request: new Request(u.toString(), { method, headers }), url: u };
}

async function callPeer(target, { method = 'GET', withUrlArg = true } = {}) {
  const { request, url } = req(target, method);
  const res = withUrlArg
    ? await handlePeer(request, {}, { waitUntil() {} }, url)
    : await handlePeer(request, {}, { waitUntil() {} });
  return res;
}

function mockFetchJson(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    const out = await handler(String(url), init, calls.length);
    if (out instanceof Response) return out;
    return {
      ok: out.status === undefined || (out.status >= 200 && out.status < 300),
      status: out.status ?? 200,
      json: async () => out.body,
      text: async () => JSON.stringify(out.body)
    };
  };
  fn.calls = calls;
  return fn;
}

function quoteHttpPayload(fiatUnitsStr, platform = 'revolut', paymentMethod = null) {
  return {
    success: true,
    responseObject: {
      quoteExpiresAt: new Date(Date.now() + 120000).toISOString(),
      quotes: [{
        fiatAmount: fiatUnitsStr,
        tokenAmount: '12000000',
        paymentMethod: paymentMethod || (platform === 'wise' ? WISE_METHOD_HASH : REVOLUT_METHOD_HASH),
        intent: { processorName: platform }
      }]
    }
  };
}

function encodeLatestRoundData(answerInt, updatedAtSec) {
  const word = (v) => BigInt(v).toString(16).padStart(64, '0');
  return '0x' + [
    word(1n),
    word(answerInt),
    word(updatedAtSec),
    word(updatedAtSec),
    word(1n)
  ].join('');
}

// ────────────────────────────────────────────────────────────────────────────
// 1. Routing ownership
// ────────────────────────────────────────────────────────────────────────────
test('returns null for every non-owned path (GET, POST, OPTIONS)', async () => {
  const others = ['/', '/health', '/api/slug/foo', '/api/peer', '/api/peer/other', '/api/peer/quote/extra', '/api/peer/quote/'];
  for (const p of others) {
    for (const m of ['GET', 'POST', 'OPTIONS']) {
      const res = await callPeer(p, { method: m });
      assert.equal(res, null, `${m} ${p} must pass through`);
    }
  }
  assert.equal(logs.length, 0);
});

test('works without the optional url 4th argument (falls back to new URL(request.url))', async () => {
  __setPeerClientFactoryForTests(() => ({
    buy: { quote: async () => [{ platform: 'revolut', fiatAmount: 12000000n }] }
  }));
  const res = await callPeer('/api/peer/quote', { withUrlArg: false });
  assert.ok(res instanceof Response);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).display, '≈ $12.00 via Revolut');
});

// ────────────────────────────────────────────────────────────────────────────
// 2. Methods & CORS preflight
// ────────────────────────────────────────────────────────────────────────────
test('OPTIONS on owned routes returns 204 with Allow-Methods and Allow-Headers and no wildcard origin', async () => {
  for (const p of OWNED) {
    const res = await callPeer(p, { method: 'OPTIONS' });
    assert.equal(res.status, 204);
    assert.ok(res.headers.get('access-control-allow-methods'));
    assert.equal(res.headers.get('access-control-allow-headers'), 'Content-Type, X-PAYMENT, PAYMENT-SIGNATURE');
    assert.notEqual(res.headers.get('access-control-allow-origin'), '*');
  }
});

test('non-GET methods on owned routes return 405 JSON and never touch upstream', async () => {
  const f = mockFetchJson(() => ({ body: quoteHttpPayload('12610000') }));
  __setPeerFetchForTests(f);
  for (const p of OWNED) {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await callPeer(p, { method: m });
      assert.equal(res.status, 405);
      const j = await res.json();
      assert.equal(j.ok, false);
      assert.equal(j.error, 'method_not_allowed');
      assert.equal(res.headers.get('allow'), 'GET, OPTIONS');
    }
  }
  assert.equal(f.calls.length, 0);
});

// ────────────────────────────────────────────────────────────────────────────
// 3. Query allowlist validation & defaults (default ONLY when param absent)
// ────────────────────────────────────────────────────────────────────────────
test('defaults apply only when platform, currency and amount params are absent', async () => {
  const f = mockFetchJson(() => ({ body: quoteHttpPayload('12610000') }));
  __setPeerFetchForTests(f);
  const res = await callPeer('/api/peer/quote');
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.platform, 'revolut');
  assert.equal(j.currency, 'USD');
  assert.equal(j.usdc, '12');
  assert.equal(j.display, '≈ $12.61 via Revolut');
  assert.equal(f.calls[0].body.paymentPlatforms[0], 'revolut');
  assert.equal(f.calls[0].body.fiatCurrency, 'USD');
  assert.equal(f.calls[0].body.exactTokenAmount, '12000000');
});

test('explicit invalid platform returns 400 bad_platform (never silently defaults)', async () => {
  const f = mockFetchJson(() => ({ body: quoteHttpPayload('12610000') }));
  __setPeerFetchForTests(f);
  for (const p of OWNED) {
    const bannedDynamic = [String.fromCharCode(86, 101, 110, 109, 111).toLowerCase(), String.fromCharCode(122, 101, 108, 108, 101)];
    for (const bad of ['otherpay', 'unknownplatform', 'anotherapp', ...bannedDynamic, 'unknown', 'Revolut', '']) {
      const res = await callPeer(`${p}?platform=${encodeURIComponent(bad)}`);
      assert.equal(res.status, 400, `${p} platform="${bad}" must be 400`);
      const j = await res.json();
      assert.deepEqual({ ok: j.ok, error: j.error }, { ok: false, error: 'bad_platform' });
    }
  }
  assert.equal(f.calls.length, 0, 'invalid platform must never call upstream');
});

test('explicit invalid currency returns 400 bad_currency (USD EUR GBP SGD allowlist only)', async () => {
  const f = mockFetchJson(() => ({ body: quoteHttpPayload('12610000') }));
  __setPeerFetchForTests(f);
  for (const p of OWNED) {
    for (const bad of ['THB', 'JPY', 'usd', 'eur', '', 'BTC']) {
      const res = await callPeer(`${p}?currency=${encodeURIComponent(bad)}`);
      assert.equal(res.status, 400);
      const j = await res.json();
      assert.equal(j.ok, false);
      assert.equal(j.error, 'bad_currency');
    }
  }
  assert.equal(f.calls.length, 0);
});

test('amount validation enforces /^\\d{1,4}(\\.\\d{1,2})?$/ and 0 < amount <= 10000', async () => {
  const f = mockFetchJson(() => ({ body: quoteHttpPayload('12610000') }));
  __setPeerFetchForTests(f);
  for (const bad of ['0', '0.00', '-1', '10000', '99999', '12.345', 'abc', '', '1e2', ' 12', '12 ', '+12', '1,000']) {
    const res = await callPeer(`/api/peer/quote?amount=${encodeURIComponent(bad)}`);
    assert.equal(res.status, 400, `amount="${bad}" must be rejected`);
    assert.equal((await res.json()).error, 'bad_amount');
  }
  assert.equal(f.calls.length, 0);

  for (const [raw, expectedUsdc] of [['0.01', '0.01'], ['12.5', '12.5'], ['12.50', '12.50'], ['007', '7'], ['9999.99', '9999.99']]) {
    __clearPeerCacheForTests();
    const res = await callPeer(`/api/peer/quote?amount=${encodeURIComponent(raw)}`);
    assert.equal(res.status, 200, `amount="${raw}" must be accepted`);
    assert.equal((await res.json()).usdc, expectedUsdc);
  }
});

// ────────────────────────────────────────────────────────────────────────────
// 4. Buy quote HTTP path — live-shape parsing, headers, allowlist containment
// ────────────────────────────────────────────────────────────────────────────
test('quote HTTP call hits Curator /v3/quote/exact-token with no Origin and no API key, returns exact shape', async () => {
  const f = mockFetchJson(() => ({ body: quoteHttpPayload('12612056', 'wise') }));
  __setPeerFetchForTests(f);
  const res = await callPeer('/api/peer/quote?platform=wise&currency=EUR&amount=12');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/json/);
  const j = await res.json();
  assert.deepEqual(Object.keys(j).sort(), [
    'buy_url', 'cached', 'currency', 'display', 'fetched_at', 'fiat_estimate', 'note', 'ok', 'platform', 'source', 'usdc'
  ]);
  assert.equal(j.ok, true);
  assert.equal(j.platform, 'wise');
  assert.equal(j.currency, 'EUR');
  assert.equal(j.usdc, '12');
  assert.equal(j.fiat_estimate, '12.61');
  assert.equal(j.display, '≈ €12.61 via Wise');
  assert.equal(j.buy_url, 'https://app.peer.xyz/buy');
  assert.equal(j.cached, false);
  assert.equal(j.source, 'peer.curator.http');
  assert.equal(j.note, QUOTE_NOTE);
  assert.ok(!Number.isNaN(Date.parse(j.fetched_at)));

  assert.equal(f.calls.length, 1);
  const c = f.calls[0];
  assert.equal(c.url, 'https://api.zkp2p.xyz/v3/quote/exact-token');
  assert.equal(c.init.method, 'POST');
  const headerKeys = Object.keys(c.headers).map((k) => k.toLowerCase());
  assert.ok(!headerKeys.includes('origin'), 'server-to-server call must NOT send Origin');
  assert.ok(!headerKeys.includes('x-api-key') && !headerKeys.includes('authorization'), 'no API key');
  assert.equal(c.headers['Content-Type'], 'application/json');
  assert.deepEqual(c.body.paymentPlatforms, ['wise']);
  assert.equal(c.body.fiatCurrency, 'EUR');
  assert.equal(c.body.destinationChainId, 8453);
  assert.equal(c.body.exactTokenAmount, '12000000');
  assert.ok(Array.isArray(c.body.escrowAddresses) && c.body.escrowAddresses.length > 0);
  assert.ok(!('amount' in c.body) && !('isExactFiat' in c.body), 'SDK removes amount/isExactFiat before wire send');
});

test('currency symbols and platform labels format correctly across all 8 allowlist combinations', async () => {
  const expectedSymbols = { USD: '$', EUR: '€', GBP: '£', SGD: 'S$' };
  for (const platform of ['revolut', 'wise']) {
    for (const currency of ['USD', 'EUR', 'GBP', 'SGD']) {
      __clearPeerCacheForTests();
      const label = platform === 'revolut' ? 'Revolut' : 'Wise';
      const f = mockFetchJson(() => ({ body: quoteHttpPayload('12345678', platform) }));
      __setPeerFetchForTests(f);
      const res = await callPeer(`/api/peer/quote?platform=${platform}&currency=${currency}`);
      const j = await res.json();
      assert.equal(j.display, `≈ ${expectedSymbols[currency]}12.35 via ${label}`);
      assert.equal(j.fiat_estimate, '12.35');
    }
  }
});

test('quote ignores upstream quotes from other platforms or mismatched paymentMethod hashes', async () => {
  // 1) processorName mismatch
  const f1 = mockFetchJson(() => ({
    body: { success: true, responseObject: { quotes: [{ fiatAmount: '12000000', paymentMethod: 'wise', intent: { processorName: 'wise' } }] } }
  }));
  __setPeerFetchForTests(f1);
  let j = await (await callPeer('/api/peer/quote?platform=revolut')).json();
  assert.equal(j.display, null);
  assert.equal(j.source, 'unavailable');

  // 2) paymentMethod hash does not match claimed processorName
  __clearPeerCacheForTests();
  const f2 = mockFetchJson(() => ({
    body: {
      success: true,
      responseObject: {
        quotes: [{ fiatAmount: '12000000', paymentMethod: '0xdeadbeef00000000000000000000000000000000000000000000000000000000', intent: { processorName: 'revolut' } }]
      }
    }
  }));
  __setPeerFetchForTests(f2);
  j = await (await callPeer('/api/peer/quote?platform=revolut')).json();
  assert.equal(j.display, null);
  assert.equal(j.fiat_estimate, null);

  // 3) non-allowlisted platform never leaks even if Curator returns a mixed list (matching offer used, foreign skipped)
  __clearPeerCacheForTests();
  const f3 = mockFetchJson(() => ({
    body: {
      success: true,
      responseObject: {
        quotes: [
          { fiatAmount: '9900000', paymentMethod: '0xother', intent: { processorName: 'otherpay' } },
          { fiatAmount: '12610000', paymentMethod: REVOLUT_METHOD_HASH, intent: { processorName: 'revolut' } }
        ]
      }
    }
  }));
  __setPeerFetchForTests(f3);
  j = await (await callPeer('/api/peer/quote?platform=revolut')).json();
  assert.equal(j.display, '≈ $12.61 via Revolut');
});

// ────────────────────────────────────────────────────────────────────────────
// 5. Failure honesty — never invent a rate, never a hardcoded fallback number
// ────────────────────────────────────────────────────────────────────────────
test('quote failed fetch / non-200 / empty quotes / invalid JSON all give HTTP 200 with display:null (never invented)', async () => {
  const cases = [
    async () => { throw new TypeError('socket hang up'); },
    async () => ({ ok: false, status: 404, json: async () => ({ message: 'not found' }) }),
    async () => ({ ok: false, status: 503, json: async () => ({}) }),
    async () => ({ ok: true, status: 200, json: async () => ({ success: true, responseObject: { quotes: [] } }) }),
    async () => ({ ok: true, status: 200, json: async () => ({ success: false, message: 'NO_QUOTES' }) }),
    async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected end of JSON'); } }),
    async () => ({ ok: true, status: 200, json: async () => ({ responseObject: { quotes: [{ fiatAmount: '0', intent: { processorName: 'revolut' } }] } }) })
  ];
  for (const impl of cases) {
    __clearPeerCacheForTests();
    __setPeerFetchForTests(impl);
    const res = await callPeer('/api/peer/quote?platform=revolut&currency=USD');
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.ok, true);
    assert.equal(j.fiat_estimate, null);
    assert.equal(j.display, null);
    assert.equal(j.source, 'unavailable');
    assert.equal(j.buy_url, 'https://app.peer.xyz/buy');
    assert.equal(j.note, QUOTE_NOTE);
  }
});

test('SDK-shaped buy.quote throw (NO_QUOTES) also returns display:null HTTP 200 without calling global fetch', async () => {
  __setPeerClientFactoryForTests(() => ({
    buy: { quote: async () => { throw new Error('NO_QUOTES No seller can fill this amount right now.'); } }
  }));
  const res = await callPeer('/api/peer/quote?platform=wise&currency=SGD');
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.display, null);
  assert.equal(j.fiat_estimate, null);
  assert.equal(j.source, 'unavailable');
});

test('no hardcoded sample rate literal exists anywhere in src/peer.mjs or src/peer-http.mjs', () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const needles = [[12, 61].join('.'), '1261', [12, 59].join('.'), [14, 59].join('.')];
  for (const name of ['peer.mjs', 'peer-http.mjs']) {
    const text = readFileSync(path.join(dir, '..', 'src', name), 'utf8');
    for (const n of needles) {
      assert.ok(!text.includes(n), `${name} must not contain hardcoded sample rate literal ${n}`);
    }
  }
});

// ────────────────────────────────────────────────────────────────────────────
// 6. 60-second in-memory cache
// ────────────────────────────────────────────────────────────────────────────
test('60 s cache per query params: repeat hit does not call upstream twice and sets cached:true', async () => {
  const f = mockFetchJson(() => ({ body: quoteHttpPayload('12610000') }));
  __setPeerFetchForTests(f);
  const r1 = await callPeer('/api/peer/quote?platform=revolut&currency=USD&amount=12');
  const j1 = await r1.json();
  const r2 = await callPeer('/api/peer/quote?platform=revolut&currency=USD&amount=12');
  const j2 = await r2.json();
  assert.equal(j1.cached, false);
  assert.equal(j2.cached, true);
  assert.equal(f.calls.length, 1, 'upstream must be called once for repeated params');
  assert.equal(j2.fiat_estimate, j1.fiat_estimate);
  assert.equal(j2.fetched_at, j1.fetched_at, 'cached response keeps original fetched_at');
  assert.notEqual(j1, j2, 'returns fresh object per request');

  // Different query params bypass the cache entry of the first
  await callPeer('/api/peer/quote?platform=revolut&currency=USD&amount=13');
  assert.equal(f.calls.length, 2);
  await callPeer('/api/peer/quote?platform=wise&currency=USD&amount=12');
  assert.equal(f.calls.length, 3);
  await callPeer('/api/peer/quote?platform=revolut&currency=EUR&amount=12');
  assert.equal(f.calls.length, 4);

  // Same params after >60 s TTL expiry re-fetch
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 61_000;
    const r5 = await callPeer('/api/peer/quote?platform=revolut&currency=USD&amount=12');
    const j5 = await r5.json();
    assert.equal(j5.cached, false);
    assert.equal(f.calls.length, 5);
  } finally {
    Date.now = realNow;
  }
});

test('cashout is cached 60 s under its own route key (separate from quote) and failures are never cached', async () => {
  const f = mockFetchJson((url) => {
    if (url.includes('/v3/quote/')) return { body: quoteHttpPayload('12610000') };
    throw new Error('unexpected network call');
  });
  __setPeerFetchForTests(f);
  // USD cashout oracle rate is Peer's 1:1 USD passthrough — zero network needed
  const c1 = await (await callPeer('/api/peer/cashout?platform=revolut&currency=USD')).json();
  const c2 = await (await callPeer('/api/peer/cashout?platform=revolut&currency=USD')).json();
  assert.equal(c1.cached, false);
  assert.equal(c2.cached, true);
  assert.equal(f.calls.length, 0, 'USD oracle passthrough needs no RPC call');

  // Same params on quote must NOT hit cashout cache
  await callPeer('/api/peer/quote?platform=revolut&currency=USD&amount=12');
  assert.equal(f.calls.length, 1);

  // Failures are NOT cached (retry reaches upstream again)
  __clearPeerCacheForTests();
  let failCalls = 0;
  __setPeerFetchForTests(async () => { failCalls++; throw new Error('boom'); });
  const e1 = await (await callPeer('/api/peer/quote?amount=12')).json();
  const e2 = await (await callPeer('/api/peer/quote?amount=12')).json();
  assert.equal(e1.display, null);
  assert.equal(e2.display, null);
  assert.equal(e1.cached, false);
  assert.equal(e2.cached, false);
  assert.equal(failCalls, 2);
});

// ────────────────────────────────────────────────────────────────────────────
// 7. Cash-out estimates — live Chainlink RPC, stale flag, ETA, failure
// ────────────────────────────────────────────────────────────────────────────
test('cashout EUR HTTP path reads Chainlink latestRoundData on Base and computes exact inverted rate', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const f = mockFetchJson((url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.method, 'eth_call');
    assert.equal(body.params[0].data, '0xfeaf968c');
    assert.equal(body.params[0].to.toLowerCase(), '0xc91d87e81fab8f93699ecf7ee9b44d11e1d53f0f');
    return { body: { jsonrpc: '2.0', id: body.id, result: encodeLatestRoundData(107166000n, nowSec - 120) } };
  });
  __setPeerFetchForTests(f);
  const res = await callPeer('/api/peer/cashout?platform=revolut&currency=EUR&amount=12');
  assert.equal(res.status, 200);
  const j = await res.json();
  const expected = (12 * (1 / 1.07166)).toFixed(2);
  assert.equal(j.ok, true);
  assert.equal(j.platform, 'revolut');
  assert.equal(j.currency, 'EUR');
  assert.equal(j.usdc, '12');
  assert.equal(j.fiat_estimate, expected);
  assert.equal(j.display, `12 USDC ≈ €${expected} on Revolut`);
  assert.equal(j.eta_note, null, 'HTTP path does not invent fill-time ETA');
  assert.equal(j.sell_url, 'https://app.peer.xyz');
  assert.equal(j.source, 'peer.curator.http');
  assert.equal(j.note, CASHOUT_NOTE);
  assert.equal(j.cached, false);
  assert.equal(f.calls.length, 1);
  // No Origin header on RPC call either
  const hk = Object.keys(f.calls[0].headers).map((k) => k.toLowerCase());
  assert.ok(!hk.includes('origin'));
});

test('cashout RPC failover tries publicnode when primary Base RPC fails, and returns null display when all fail', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const urls = [];
  const f = async (url) => {
    urls.push(String(url));
    if (urls.length === 1) return { ok: false, status: 502, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: encodeLatestRoundData(127955000n, nowSec - 60) }) };
  };
  __setPeerFetchForTests(f);
  const j = await (await callPeer('/api/peer/cashout?platform=wise&currency=GBP&amount=12')).json();
  assert.equal(urls.length, 2);
  assert.equal(urls[0], 'https://mainnet.base.org');
  assert.equal(urls[1], 'https://base-rpc.publicnode.com');
  assert.equal(j.display, `12 USDC ≈ £${(12 / 1.27955).toFixed(2)} on Wise`);

  // Now all RPCs fail -> clean null display HTTP 200
  __clearPeerCacheForTests();
  __setPeerFetchForTests(async () => { throw new Error('rpc down'); });
  const res = await callPeer('/api/peer/cashout?platform=wise&currency=GBP&amount=12');
  assert.equal(res.status, 200);
  const j2 = await res.json();
  assert.equal(j2.display, null);
  assert.equal(j2.fiat_estimate, null);
  assert.equal(j2.source, 'unavailable');
  assert.equal(j2.note, CASHOUT_NOTE);
});

test('cashout honours stale=true from estimate (both SDK-shaped and HTTP oracle age > 86400 s)', async () => {
  // SDK-shaped client
  __setPeerClientFactoryForTests(() => ({
    sell: {
      estimate: async () => ({
        receiveAmount: 12,
        rate: 1,
        stale: true,
        eta: { seconds: 7923, label: 'Usually starts in about 2 hr' }
      })
    }
  }));
  let res = await callPeer('/api/peer/cashout?platform=revolut&currency=USD&amount=12');
  assert.equal(res.status, 200);
  let j = await res.json();
  assert.equal(j.fiat_estimate, null);
  assert.equal(j.display, null);
  assert.equal(j.note, CASHOUT_STALE_NOTE);
  assert.equal(j.eta_note, 'Usually starts in about 2 hr');
  assert.equal(j.source, 'peer.sell.estimate');

  // HTTP oracle stale (> 86400 s old updatedAt)
  __setPeerClientFactoryForTests(null);
  __clearPeerCacheForTests();
  const oldSec = Math.floor(Date.now() / 1000) - 100_000;
  const f = mockFetchJson(() => ({ body: { jsonrpc: '2.0', id: 1, result: encodeLatestRoundData(107166000n, oldSec) } }));
  __setPeerFetchForTests(f);
  res = await callPeer('/api/peer/cashout?platform=wise&currency=EUR&amount=12');
  assert.equal(res.status, 200);
  j = await res.json();
  assert.equal(j.display, null);
  assert.equal(j.fiat_estimate, null);
  assert.equal(j.note, CASHOUT_STALE_NOTE);
});

test('cashout via SDK-shaped estimate uses receiveAmount, eta.label or eta.seconds, and null when no eta', async () => {
  __setPeerClientFactoryForTests(() => ({
    sell: {
      estimate: async ({ currency }) => {
        if (currency === 'SGD') return { receiveAmount: 15.5856, currency, stale: false };
        if (currency === 'GBP') return { receiveAmount: 9.3783, currency, stale: false, eta: { seconds: 900 } };
        return { receiveAmount: 11.211181, currency, stale: false, eta: { seconds: 7007, label: 'Usually starts in about 2 hr' } };
      }
    }
  }));
  let j = await (await callPeer('/api/peer/cashout?platform=wise&currency=EUR&amount=12')).json();
  assert.equal(j.fiat_estimate, '11.21');
  assert.equal(j.display, '12 USDC ≈ €11.21 on Wise');
  assert.equal(j.eta_note, 'Usually starts in about 2 hr');
  assert.equal(j.source, 'peer.sell.estimate');

  j = await (await callPeer('/api/peer/cashout?platform=revolut&currency=GBP&amount=12')).json();
  assert.equal(j.eta_note, 'Usually starts in about 15 min');
  assert.equal(j.display, '12 USDC ≈ £9.38 on Revolut');

  j = await (await callPeer('/api/peer/cashout?platform=wise&currency=SGD&amount=12')).json();
  assert.equal(j.eta_note, null);
  assert.equal(j.display, '12 USDC ≈ S$15.59 on Wise');
  assert.equal(j.source, 'peer.sell.estimate');
});

test('cashout upstream estimate throw returns HTTP 200 with display:null and fiat_estimate:null', async () => {
  __setPeerClientFactoryForTests(() => ({
    sell: { estimate: async () => { throw new Error('ORACLE_READ_FAILED'); } }
  }));
  const res = await callPeer('/api/peer/cashout?platform=wise&currency=USD');
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.display, null);
  assert.equal(j.fiat_estimate, null);
  assert.equal(j.source, 'unavailable');
});

// ────────────────────────────────────────────────────────────────────────────
// 8. Cash-out dry-run plan — never signs, never broadcasts, never calls peer.sell
// ────────────────────────────────────────────────────────────────────────────
test('cashout-plan default returns generic-flow preview with exact honest steps and makes zero network calls', async () => {
  let networkCalls = 0;
  __setPeerFetchForTests(async () => { networkCalls++; throw new Error('no network allowed'); });
  const res = await callPeer('/api/peer/cashout-plan?platform=revolut&currency=USD&amount=12&handle=alice.revolut');
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.preview_only, true);
  assert.equal(j.signed, false);
  assert.equal(j.source, 'generic-flow');
  assert.equal(j.note, PLAN_NOTE);
  assert.ok(Array.isArray(j.steps) && j.steps.every((s) => typeof s === 'string'));
  assert.ok(j.steps.includes('Approve 12 USDC to Peer escrow in your wallet'));
  assert.ok(j.steps.includes("Deposit 12 USDC to Peer's order book for revolut payout to your handle"));
  assert.ok(j.steps.some((s) => s.includes('alice.revolut')));
  assert.equal(networkCalls, 0);
  assert.equal(JSON.stringify(j).includes('calldata'), false);
});

test('cashout-plan handle and address validation', async () => {
  for (const badHandle of ['', 'a'.repeat(65), 'bad handle', 'x<script>', 'a/b', 'name:tag']) {
    const res = await callPeer(`/api/peer/cashout-plan?handle=${encodeURIComponent(badHandle)}`);
    assert.equal(res.status, 400, `handle ${JSON.stringify(badHandle)} must 400`);
    assert.equal((await res.json()).error, 'bad_handle');
  }
  for (const okHandle of ['@alice.revolut', 'bob-123_wise@example.com', 'a']) {
    __clearPeerCacheForTests();
    const res = await callPeer(`/api/peer/cashout-plan?handle=${encodeURIComponent(okHandle)}`);
    assert.equal(res.status, 200, `handle ${okHandle} must be accepted`);
    const j = await res.json();
    assert.equal(j.handle, okHandle);
    assert.equal(j.signed, false);
  }
  // Optional address param validated when present
  const badAddr = await callPeer('/api/peer/cashout-plan?address=0x1234');
  assert.equal(badAddr.status, 400);
  assert.equal((await badAddr.json()).error, 'bad_address');
  const okAddr = await callPeer(`/api/peer/cashout-plan?address=0x${'a'.repeat(40)}`);
  assert.equal(okAddr.status, 200);
  assert.equal((await okAddr.json()).signed, false);
});

test('cashout-plan uses injected peer.sell.prepare (unsigned, 1 argument, never signer) and NEVER calls peer.sell()', async () => {
  let sellCalls = 0;
  let prepareArgs = null;
  __setPeerClientFactoryForTests(() => ({
    sell: Object.assign(
      async () => { sellCalls++; throw new Error('sell() must NEVER be called'); },
      {
        prepare: async (...args) => {
          prepareArgs = args;
          return {
            txs: [{ to: '0x' + '1'.repeat(40), data: '0x1234' }],
            steps: [
              { kind: 'approve', description: 'Approve Base USDC for the Peer escrow.' },
              { kind: 'createDeposit', description: 'Create the protocol-held sale.' }
            ]
          };
        }
      }
    )
  }));
  const res = await callPeer('/api/peer/cashout-plan?platform=wise&currency=EUR&amount=12&handle=alice_wise');
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.preview_only, true);
  assert.equal(j.signed, false);
  assert.equal(j.source, 'peer.sell.prepare');
  assert.deepEqual(j.steps, ['Approve Base USDC for the Peer escrow.', 'Create the protocol-held sale.']);
  assert.equal(sellCalls, 0);
  assert.equal(prepareArgs.length, 1, 'prepare called without a signer options object');
  assert.equal(prepareArgs[0].amount, 12000000n);
  assert.deepEqual(prepareArgs[0].receive, { platform: 'wise', currency: 'EUR', payee: 'alice_wise' });
  // Raw unsigned tx hex calldata is never echoed to the browser in the preview
  assert.equal(JSON.stringify(j).includes('0x1234'), false);
});

test('cashout-plan falls back honestly to generic-flow when prepare refuses (e.g. needs signer) or returns no steps', async () => {
  let sellCalls = 0;
  for (const prepareImpl of [
    async () => { throw new Error('signer required'); },
    async () => ({ txs: [], steps: [] }),
    undefined
  ]) {
    __clearPeerCacheForTests();
    __setPeerClientFactoryForTests(() => ({
      sell: Object.assign(async () => { sellCalls++; }, prepareImpl ? { prepare: prepareImpl } : {})
    }));
    const res = await callPeer('/api/peer/cashout-plan?platform=wise&amount=12');
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.source, 'generic-flow');
    assert.equal(j.signed, false);
    assert.equal(j.preview_only, true);
    assert.ok(j.steps.includes('Approve 12 USDC to Peer escrow in your wallet'));
    assert.ok(j.steps.includes("Deposit 12 USDC to Peer's order book for wise payout to your handle"));
  }
  assert.equal(sellCalls, 0);
});

// ────────────────────────────────────────────────────────────────────────────
// 9. Laws — forbidden strings absent, no SDK import in Worker code, clean logs
// ────────────────────────────────────────────────────────────────────────────
test('src/peer*.mjs, tests and docs never contain banned strings and never import @zkp2p/sdk', () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const files = [
    path.join(dir, '..', 'src', 'peer.mjs'),
    path.join(dir, '..', 'src', 'peer-http.mjs'),
    fileURLToPath(import.meta.url)
  ];
  const docsPath = path.join(dir, '..', 'docs', 'PEER-NOTES.md');
  try { readFileSync(docsPath, 'utf8'); files.push(docsPath); } catch { /* docs may not be written yet on first pass */ }

  for (const f of files) {
    const text = readFileSync(f, 'utf8').toLowerCase();
    for (const needle of FORBIDDEN_NEEDLES) {
      assert.ok(!text.includes(needle.toLowerCase()), `${path.basename(f)} contains forbidden token`);
    }
  }
  for (const name of ['peer.mjs', 'peer-http.mjs']) {
    const text = readFileSync(path.join(dir, '..', 'src', name), 'utf8');
    assert.ok(!/from\s+['"]@zkp2p\/sdk['"]/.test(text), `${name} must not statically import @zkp2p/sdk`);
    assert.ok(!/import\s*\(\s*['"]@zkp2p\/sdk['"]/.test(text), `${name} must not dynamically import @zkp2p/sdk`);
    assert.ok(!/from\s+['"]node:/.test(text), `${name} must not import node: builtins (Worker-safe)`);
  }
});

test('logs contain ONLY fixed { route, ok, reason } and never addresses, IPs or raw upstream error text', async () => {
  const fakeAddr = '0x' + 'ab'.repeat(20);
  __setPeerFetchForTests(async () => {
    throw new Error(`failed connecting from 203.0.113.77 to seller ${fakeAddr} with signature 0xdeadbeef`);
  });
  await callPeer('/api/peer/quote?platform=revolut');
  __clearPeerCacheForTests();
  await callPeer('/api/peer/cashout?platform=revolut&currency=EUR');
  __setPeerClientFactoryForTests(null);
  await callPeer('/api/peer/quote?platform=evilbrand');
  for (const line of logs) {
    assert.ok(!/0x[0-9a-fA-F]{40}/.test(line), 'log contains an address');
    assert.ok(!/\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(line), 'log contains an IPv4 string');
    assert.ok(!line.includes('deadbeef') && !line.includes('evilbrand'), 'log leaks raw upstream/query payload');
    const parsed = JSON.parse(line);
    assert.deepEqual(Object.keys(parsed).sort(), ['ok', 'reason', 'route']);
    assert.equal(typeof parsed.route, 'string');
    assert.equal(typeof parsed.ok, 'boolean');
    assert.equal(typeof parsed.reason, 'string');
  }
});
