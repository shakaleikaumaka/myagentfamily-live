// SPDX-License-Identifier: GPL-3.0-or-later
// L12 offline unit tests for src/suby.mjs — 100% offline, real WebCrypto + node:crypto HMAC,
// temp-dir copy harness with mock ./kv.mjs & ./api-core.mjs (independent of L2 branch state).
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const REAL_SUBY = path.join(ROOT, 'src', 'suby.mjs');
const REAL_SHARED = path.join(ROOT, 'src', 'shared.mjs');
const REAL_DOC = path.join(ROOT, 'docs', 'SUBY-NOTES.md');
const REAL_TEST = fileURLToPath(import.meta.url);

const TEST_API_KEY = 'sk_sandbox_L12TESTSECRETKEY_9f8e7d6c5b4a';
const TEST_WHSEC = 'whsec_L12TESTWEBHOOKSECRET_1a2b3c4d5e6f';
const ORIGIN = 'https://myagentfamily.test';

let TMP = null;
let subyMod = null;
let sharedMod = null;
let ipCounter = 1;
let rlSaltCounter = 1;

const MOCK_KV_SOURCE = `// SPDX-License-Identifier: GPL-3.0-or-later
function st() {
  const s = globalThis.__L12_KV_STATE__;
  if (!s) throw new Error('test KV state not set');
  return s;
}
export async function getFamily(env, slug) { return st().getFamily(env, slug); }
export async function saveFamily(env, family) { return st().saveFamily(env, family); }
export async function slugState(env, slug) { return st().slugState(env, slug); }
export async function putHold(env, slug, holdObj, ttlSeconds) { return st().putHold(env, slug, holdObj, ttlSeconds); }
export async function deleteHold(env, slug) { return st().deleteHold(env, slug); }
export async function createClaim(env, opts) { return st().createClaim(env, opts); }
export async function putNonceOnce(env, keyHex, tag) { return st().putNonceOnce(env, keyHex, tag); }
export async function attachReceiptByTokenHash(env, tokenHash, receipt) { return st().attachReceiptByTokenHash(env, tokenHash, receipt); }
export async function rateLimit(env, bucketName, keyHashHex, limit, windowSeconds) { return st().rateLimit(env, bucketName, keyHashHex, limit, windowSeconds); }
`;

const MOCK_API_CORE_SOURCE = `// SPDX-License-Identifier: GPL-3.0-or-later
export function getPaymentConfig(env) {
  if (globalThis.__L12_PAY_CFG__) return globalThis.__L12_PAY_CFG__(env);
  const price = env && env.__TEST_PRICE_USD !== undefined ? Number(env.__TEST_PRICE_USD) : 12;
  const period = (env && env.__TEST_PERIOD) || 'once';
  return {
    price_usd: price,
    period,
    period_days: 30,
    price_units: String(Math.round(price * 1e6)),
    pay_to: '0x25965899f4600b3AA5362ee4f34be95E5E62c934',
    pay_to_label: 'osoartist.eth',
    chain_id: 8453,
    asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    network_v1: 'base',
    network_caip2: 'eip155:8453',
    paused: Boolean(env && env.FAMILY_PAUSED && env.FAMILY_PAUSED !== '0' && env.FAMILY_PAUSED !== 'false')
  };
}
export async function handleCore() { return null; }
`;

async function sha256NodeHex(s) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function makeKvState() {
  const s = {
    store: new Map(),
    entries: new Map(), // key -> { value, expAt }
    kvWrites: [],
    kvDeletes: [],
    putHoldCalls: [],
    deleteHoldCalls: [],
    createClaimCalls: [],
    nonceCalls: [],
    attachCalls: [],
    slugOverrides: new Map(),
    putHoldResult: null,
    createClaimImpl: null,
    attachImpl: null,
    rlMap: new Map(),
    rateLimitCalls: [],

    async rateLimit(env, bucketName, keyHashHex, limit, windowSeconds) {
      s.rateLimitCalls.push({ bucketName, keyHashHex, limit, windowSeconds });
      const k = bucketName + ':' + keyHashHex;
      const now = Date.now();
      let e = s.rlMap.get(k);
      if (!e || now >= e.resetAt) { e = { count: 0, resetAt: now + windowSeconds * 1000 }; s.rlMap.set(k, e); }
      if (e.count >= limit) return false;
      e.count += 1;
      return true;
    },

    kvBinding: {
      async get(key, type) {
        const e = s.entries.get(key);
        if (!e) return null;
        if (e.expAt !== null && e.expAt <= Date.now()) {
          s.entries.delete(key);
          return null;
        }
        if (type === 'json') return JSON.parse(e.value);
        return e.value;
      },
      async put(key, value, opts = {}) {
        assert.equal(typeof key, 'string');
        assert.equal(typeof value, 'string', 'KV put values must be strings');
        const ttl = opts.expirationTtl;
        if (ttl !== undefined) assert.ok(Number(ttl) >= 60, 'KV expirationTtl must be >= 60, got ' + ttl);
        const expAt = ttl ? Date.now() + Number(ttl) * 1000 : null;
        s.entries.set(key, { value, expAt, ttl });
        s.kvWrites.push({ key, value, expirationTtl: ttl ?? null });
      },
      async delete(key) {
        s.entries.delete(key);
        s.kvDeletes.push(key);
      }
    },

    async getFamily() {
      return null;
    },
    async saveFamily() {
      throw new Error('suby.mjs must never save families directly');
    },
    async slugState(env, slug) {
      if (s.slugOverrides.has(slug)) return s.slugOverrides.get(slug);
      if (await s.kvBinding.get('block:' + slug) !== null) return 'blocked';
      if (await s.kvBinding.get('fam:' + slug) !== null) return 'taken';
      const h = await s.kvBinding.get('hold:' + slug);
      if (h !== null) {
        try {
          const o = JSON.parse(h);
          if (!o.exp || o.exp > Date.now()) return 'held';
        } catch {
          return 'held';
        }
      }
      return 'free';
    },
    async putHold(env, slug, holdObj, ttlSeconds = 600) {
      s.putHoldCalls.push({ slug, holdObj: JSON.parse(JSON.stringify(holdObj)), ttlSeconds });
      if (typeof s.putHoldResult === 'boolean') return s.putHoldResult;
      if ((await s.slugState(env, slug)) !== 'free') return false;
      const clean = { ...holdObj };
      delete clean.values;
      const rec = { ...clean, exp: Date.now() + ttlSeconds * 1000 };
      await s.kvBinding.put('hold:' + slug, JSON.stringify(rec), { expirationTtl: Math.max(60, ttlSeconds + 60) });
      return true;
    },
    async deleteHold(env, slug) {
      s.deleteHoldCalls.push(slug);
      await s.kvBinding.delete('hold:' + slug);
    },
    async createClaim(env, opts) {
      s.createClaimCalls.push(JSON.parse(JSON.stringify(opts)));
      if (s.createClaimImpl) return s.createClaimImpl(env, opts);
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
      const token = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
      const tokenHash = await sha256NodeHex(token);
      const pubDraft = { ...opts.draft };
      delete pubDraft.values;
      const ttl = opts.ttlSeconds || 86400;
      const rec = {
        slug: opts.slug,
        draft: pubDraft,
        made_by: opts.madeBy ?? null,
        receipt: opts.receipt ?? null,
        plan_kind: opts.planKind || 'free-hosted',
        has_values: Boolean(opts.has_values),
        created_at: new Date().toISOString(),
        exp: Date.now() + ttl * 1000
      };
      await s.kvBinding.put('claim:' + tokenHash, JSON.stringify(rec), { expirationTtl: ttl });
      if (opts.replaceHold) {
        await s.kvBinding.put('hold:' + opts.slug, JSON.stringify({ kind: 'claim-hold', exp: rec.exp }), { expirationTtl: ttl });
      }
      return { ok: true, token, tokenHash, claimPath: '/claim/' + token, exp: rec.exp };
    },
    async putNonceOnce(env, keyHex, tag) {
      s.nonceCalls.push({ keyHex, tag });
      const k = 'nonce:' + keyHex;
      if ((await s.kvBinding.get(k)) !== null) return false;
      await s.kvBinding.put(k, JSON.stringify({ tag, at: Date.now() }), { expirationTtl: 86400 });
      return true;
    },
    async attachReceiptByTokenHash(env, tokenHash, receipt) {
      s.attachCalls.push({ tokenHash, receipt: JSON.parse(JSON.stringify(receipt)) });
      if (s.attachImpl) return s.attachImpl(tokenHash, receipt);
      const raw = await s.kvBinding.get('claim:' + tokenHash);
      if (raw === null) return null;
      const rec = JSON.parse(raw);
      if (rec.exp && rec.exp <= Date.now()) return null;
      rec.receipt = receipt;
      rec.plan_kind = 'paid';
      const ttl = Math.max(60, Math.ceil((rec.exp - Date.now()) / 1000));
      await s.kvBinding.put('claim:' + tokenHash, JSON.stringify(rec), { expirationTtl: ttl });
      return rec;
    }
  };
  return s;
}

let currentKv = null;
let fetchCalls = [];
let fetchHandler = null;
let capturedLogs = [];
let origConsole = null;

before(async () => {
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'l12-suby-test-'));
  fs.mkdirSync(path.join(TMP, 'src'), { recursive: true });
  fs.copyFileSync(REAL_SUBY, path.join(TMP, 'src', 'suby.mjs'));
  fs.copyFileSync(REAL_SHARED, path.join(TMP, 'src', 'shared.mjs'));
  fs.writeFileSync(path.join(TMP, 'src', 'kv.mjs'), MOCK_KV_SOURCE);
  fs.writeFileSync(path.join(TMP, 'src', 'api-core.mjs'), MOCK_API_CORE_SOURCE);
  sharedMod = await import(pathToFileURL(path.join(TMP, 'src', 'shared.mjs')).href);
  subyMod = await import(pathToFileURL(path.join(TMP, 'src', 'suby.mjs')).href);

  origConsole = { log: console.log, error: console.error, warn: console.warn };
  console.log = (...args) => { capturedLogs.push(['log', ...args.map(String)]); };
  console.error = (...args) => { capturedLogs.push(['error', ...args.map(String)]); };
  console.warn = (...args) => { capturedLogs.push(['warn', ...args.map(String)]); };
});

after(async () => {
  if (origConsole) {
    console.log = origConsole.log;
    console.error = origConsole.error;
    console.warn = origConsole.warn;
  }
  subyMod?.__setSubyFetchForTests?.(null);
  delete globalThis.__L12_KV_STATE__;
  delete globalThis.__L12_PAY_CFG__;
  if (TMP && fs.existsSync(TMP)) fs.rmSync(TMP, { recursive: true, force: true });
});

beforeEach(() => {
  currentKv = makeKvState();
  globalThis.__L12_KV_STATE__ = currentKv;
  delete globalThis.__L12_PAY_CFG__;
  fetchCalls = [];
  fetchHandler = null;
  capturedLogs.length = 0;
  subyMod.__setSubyFetchForTests(async (url, init) => {
    fetchCalls.push({ url, init, bodyText: init && init.body });
    if (!fetchHandler) throw new Error('Unexpected outbound fetch in test: ' + url);
    return fetchHandler(url, init);
  });
});

afterEach(() => {
  subyMod.__setSubyFetchForTests(null);
});

function makeEnv(extra = {}) {
  return {
    FAMILIES: currentKv.kvBinding,
    SUBY_API_KEY: TEST_API_KEY,
    SUBY_WEBHOOK_SECRET: TEST_WHSEC,
    RL_SALT: 'l12-test-salt-' + rlSaltCounter++,
    ...extra
  };
}

function validDraft(overrides = {}) {
  return {
    name: 'Lani Ohana',
    slug: 'lani-ohana-' + ipCounter++,
    lang: 'en',
    agents: [
      { name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' },
      { name: 'Kiri', emoji: '🦉', role: 'reviewer', home: 'grok' },
      { name: 'Nalu', emoji: '🌺', role: 'keeper', home: 'claude' }
    ],
    ...overrides
  };
}

function jsonRequest(pathname, method, body, headers = {}) {
  const h = { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers };
  return new Request(ORIGIN + pathname, {
    method,
    headers: h,
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {})
  });
}

async function callSuby(req, env) {
  const url = new URL(req.url);
  return subyMod.handleSuby(req, env, undefined, url);
}

function subySessionResponse(overrides = {}, status = 201, wrap = true) {
  const sess = {
    id: 'cs_test_' + Math.random().toString(36).slice(2, 12),
    token: 'cs.signed.session.token.secret',
    url: 'https://checkout.suby.fi/c/' + Math.random().toString(36).slice(2, 10),
    status: 'OPEN',
    expiresAt: Date.now() + 1800000,
    ...overrides
  };
  return new Response(JSON.stringify(wrap ? { success: true, data: sess } : sess), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function signWebhook(raw, secret = TEST_WHSEC, ts = String(Math.floor(Date.now() / 1000))) {
  const sig = 'v1=' + createHmac('sha256', secret).update(ts + '.' + raw).digest('hex');
  return {
    'content-type': 'application/json',
    'X-Webhook-Event': 'payment.succeeded',
    'X-Webhook-Timestamp': ts,
    'X-Webhook-Signature': sig
  };
}

async function postWebhook(payloadOrRaw, env = makeEnv(), opts = {}) {
  const raw = typeof payloadOrRaw === 'string' ? payloadOrRaw : JSON.stringify(payloadOrRaw);
  const ts = opts.ts || String(Math.floor(Date.now() / 1000));
  const headers = opts.headers || signWebhook(raw, opts.secret ?? env.SUBY_WEBHOOK_SECRET ?? TEST_WHSEC, ts);
  const req = new Request(ORIGIN + '/api/suby/webhook', { method: 'POST', headers, body: raw });
  const res = await callSuby(req, env);
  return { res, status: res.status, data: await res.json(), raw, headers };
}

async function createSessionOk(env = makeEnv(), draftOverrides = {}, topOverrides = {}) {
  const draft = validDraft(draftOverrides);
  fetchHandler = () => subySessionResponse();
  const req = jsonRequest('/api/suby/checkout', 'POST', { draft, ...topOverrides }, { 'cf-connecting-ip': '198.51.100.' + (ipCounter++ % 200) });
  const res = await callSuby(req, env);
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.ok, true, JSON.stringify(data));
  const v = sharedMod.validateDraft(draft);
  const { values, ...pubDraft } = v.draft;
  return { env, draft, pubDraft, values, res, data, sessionId: data.session_id, statusKey: data.status_key };
}

async function getStatus(env, slug, key) {
  const q = '/api/suby/status?slug=' + encodeURIComponent(slug) + (key !== undefined ? '&key=' + encodeURIComponent(key) : '');
  const res = await callSuby(new Request(ORIGIN + q, { method: 'GET' }), env);
  const text = await res.text();
  return { status: res.status, text, data: JSON.parse(text) };
}

// ---------------------------------------------------------------------------
test('routing: non-sub paths return null, OPTIONS 204 CORS without origin, 404 unknown, 405 wrong method', async () => {
  const env = makeEnv();
  for (const p of ['/', '/api/birth', '/api/suby', '/api/subyz', '/api/subyx/config']) {
    const r = await callSuby(new Request(ORIGIN + p), env);
    assert.equal(r, null, 'expected null for ' + p);
  }
  for (const p of ['/api/suby/config', '/api/suby/checkout', '/api/suby/status', '/api/suby/webhook', '/api/suby/whatever']) {
    const r = await callSuby(new Request(ORIGIN + p, { method: 'OPTIONS' }), env);
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-methods'), 'GET, POST, OPTIONS');
    assert.equal(r.headers.get('access-control-allow-headers'), 'Content-Type');
    assert.equal(r.headers.get('access-control-allow-origin'), null);
  }
  const nf = await callSuby(new Request(ORIGIN + '/api/suby/does-not-exist'), env);
  assert.equal(nf.status, 404);
  assert.deepEqual(await nf.json(), { ok: false, error: 'not_found' });

  for (const [p, m] of [
    ['/api/suby/config', 'POST'],
    ['/api/suby/checkout', 'GET'],
    ['/api/suby/checkout', 'PUT'],
    ['/api/suby/status', 'POST'],
    ['/api/suby/webhook', 'GET']
  ]) {
    const r = await callSuby(new Request(ORIGIN + p, { method: m }), env);
    assert.equal(r.status, 405, p + ' ' + m);
    assert.match(r.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await r.json(), { ok: false, error: 'method_not_allowed' });
  }
});

// ---------------------------------------------------------------------------
test('config: exact shape, paylink host validation, and never leaks API key or webhook secret', async () => {
  const env = makeEnv({ SUBY_PAYLINK_URL: 'https://pay.suby.fi/lnk_123' });
  const res = await callSuby(new Request(ORIGIN + '/api/suby/config'), env);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes(TEST_API_KEY));
  assert.ok(!text.includes(TEST_WHSEC));
  assert.ok(!text.includes('L12TESTSECRET'));
  const data = JSON.parse(text);
  assert.deepEqual(data, {
    ok: true,
    configured: true,
    checkout_enabled: true,
    paylink_url: 'https://pay.suby.fi/lnk_123',
    provider: 'Suby',
    label: 'Card / Apple Pay / Google Pay via Suby',
    settlement_note:
      'Processed by Suby to our merchant balance (cards, Apple Pay, Google Pay and supported crypto); your family keys still stay in your browser.'
  });

  const noKey = await (await callSuby(new Request(ORIGIN + '/api/suby/config'), makeEnv({ SUBY_API_KEY: '', SUBY_PAYLINK_URL: 'https://suby.fi/p' }))).json();
  assert.equal(noKey.configured, true);
  assert.equal(noKey.checkout_enabled, false);

  for (const bad of [
    'http://suby.fi/p',
    'https://evilsuby.fi/p',
    'https://suby.fi.evil.example/p',
    'https://user:pw@suby.fi/p',
    'not-a-url'
  ]) {
    const r = await (await callSuby(new Request(ORIGIN + '/api/suby/config'), makeEnv({ SUBY_API_KEY: '', SUBY_PAYLINK_URL: bad }))).json();
    assert.equal(r.paylink_url, null, bad);
    assert.equal(r.configured, false, bad);
  }
});

// ---------------------------------------------------------------------------
test('checkout: bad JSON, >32KB body and invalid drafts return 400 with zero fetch/holds', async () => {
  const env = makeEnv();
  const badJson = await callSuby(jsonRequest('/api/suby/checkout', 'POST', '{broken json'), env);
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).ok, false);

  const huge = await callSuby(jsonRequest('/api/suby/checkout', 'POST', JSON.stringify({ draft: validDraft(), pad: 'x'.repeat(33 * 1024) })), env);
  assert.equal(huge.status, 400);
  assert.equal((await huge.json()).ok, false);

  const badDraft = validDraft({ name: 'A' });
  const v = sharedMod.validateDraft(badDraft);
  const r3 = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: badDraft }), env);
  assert.equal(r3.status, 400);
  assert.deepEqual(await r3.json(), { ok: false, error: v.error, message: v.message });

  const blocked = validDraft({ slug: 'api' });
  const vb = sharedMod.validateDraft(blocked);
  const r4 = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: blocked }), env);
  assert.equal(r4.status, 400);
  assert.deepEqual(await r4.json(), { ok: false, error: vb.error, message: vb.message });

  assert.equal(fetchCalls.length, 0);
  assert.equal(currentKv.putHoldCalls.length, 0);
});

// ---------------------------------------------------------------------------
test('checkout: slug taken/held 409 and putHold false 409 make zero Suby calls', async () => {
  for (const st of ['taken', 'held', 'blocked']) {
    const slug = 'occupied-slug';
    currentKv.slugOverrides.set(slug, st);
    const r = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug }) }), makeEnv());
    assert.equal(r.status, 409);
    assert.deepEqual(await r.json(), { ok: false, error: 'slug_taken', message: 'That family web name is taken — choose another before paying.' });
  }
  assert.equal(fetchCalls.length, 0);

  currentKv.putHoldResult = false;
  const r2 = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug: 'race-hold-slug' }) }), makeEnv());
  assert.equal(r2.status, 409);
  assert.equal((await r2.json()).error, 'slug_taken');
  assert.equal(fetchCalls.length, 0);
});

// ---------------------------------------------------------------------------
test('checkout: suby_not_configured returns 200 honest fallback with ZERO fetches and ZERO holds', async () => {
  const env = makeEnv({ SUBY_API_KEY: undefined, SUBY_PAYLINK_URL: 'https://suby.fi/paylink' });
  const r = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft() }), env);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), {
    ok: false,
    configured: false,
    error: 'suby_not_configured',
    message: 'Card / Apple Pay via Suby is being connected — you can pay directly with USDC in your wallet, or run it free ($0).'
  });
  assert.equal(fetchCalls.length, 0);
  assert.equal(currentKv.putHoldCalls.length, 0);
  assert.equal(currentKv.createClaimCalls.length, 0);
});

// ---------------------------------------------------------------------------
test('checkout: server pins 1200/USD against malicious client prices, strips values, hides claim token & keys', async () => {
  const env = makeEnv();
  const secretValues = 'PRIVATE FAMILY WORDS lavender-sky-9182';
  const attackerAddr = '0x1111111111111111111111111111111111111111';
  const draft = validDraft({ values: secretValues, priceCents: '1', currency: 'EUR', pay_to: attackerAddr });
  let outboundBody = null;
  fetchHandler = (url, init) => {
    outboundBody = JSON.parse(init.body);
    return subySessionResponse({ id: 'cs_pin_check_1', token: 'signed-tok-xyz', url: 'https://pay.suby.fi/checkout/cs_pin_check_1' });
  };
  const res = await callSuby(
    jsonRequest('/api/suby/checkout', 'POST', { draft, priceCents: '1', currency: 'EUR', pay_to: attackerAddr, amount: 1 }),
    env
  );
  assert.equal(res.status, 200);
  const text = await res.text();
  const data = JSON.parse(text);

  assert.equal(fetchCalls.length, 1);
  assert.ok(fetchCalls[0].url.startsWith('https://api.beta.suby.fi/v3/'));
  assert.equal(fetchCalls[0].url, 'https://api.beta.suby.fi/v3/checkout/sessions');
  assert.equal(fetchCalls[0].init.method, 'POST');
  assert.equal(fetchCalls[0].init.headers['X-Suby-Api-Key'], TEST_API_KEY);
  assert.match(fetchCalls[0].init.headers['content-type'], /application\/json/);
  assert.ok(fetchCalls[0].init.signal instanceof AbortSignal);

  assert.equal(outboundBody.mode, 'payment');
  assert.equal(outboundBody.priceCents, '1200');
  assert.equal(typeof outboundBody.priceCents, 'string');
  assert.equal(outboundBody.currency, 'USD');
  assert.equal(outboundBody.expiresIn, 1800);
  assert.equal(outboundBody.displayName, 'My Agent Family — ' + draft.name);
  assert.equal(outboundBody.displayDescription, 'Opens your family page + memory kit ($12 once).');
  assert.ok(!('productId' in outboundBody));
  assert.ok(!('lineItems' in outboundBody));
  assert.ok(!('customer' in outboundBody));
  assert.ok(!('pay_to' in outboundBody));

  const normalizedDraft = sharedMod.validateDraft(draft).draft;
  const { values: _omitVals, ...expectedPubDraft } = normalizedDraft;
  const expectedHash = await sharedMod.computeDraftHash(expectedPubDraft);
  assert.equal(outboundBody.metadata.slug, data.slug);
  assert.equal(outboundBody.metadata.app, 'myagentfamily');
  assert.equal(outboundBody.metadata.draft_hash, expectedHash);
  for (const [k, val] of Object.entries(outboundBody.metadata)) {
    assert.ok(k.length <= 40 && typeof val === 'string' && val.length <= 500);
  }

  assert.match(data.status_key, /^[0-9a-f]{64}$/);
  assert.equal(outboundBody.successUrl, ORIGIN + '/new?suby=return&slug=' + encodeURIComponent(data.slug) + '&key=' + data.status_key);
  assert.equal(outboundBody.cancelUrl, ORIGIN + '/new?suby=cancel&slug=' + encodeURIComponent(data.slug));
  assert.deepEqual(data, {
    ok: true,
    checkout_url: 'https://pay.suby.fi/checkout/cs_pin_check_1',
    session_id: 'cs_pin_check_1',
    slug: data.slug,
    status_key: data.status_key,
    expires_in: 1800,
    note: 'Suby secure checkout — pay $12 once there, then return here to make your keys in your browser.'
  });

  // Private values never leave in outbound body, response or any KV record.
  assert.ok(!fetchCalls[0].bodyText.includes(secretValues));
  assert.ok(!text.includes(secretValues));
  // Claim token and secrets never returned to browser.
  assert.ok(!text.includes('claim_token'));
  assert.ok(!text.includes('tokenHash'));
  assert.ok(!text.includes('signed-tok-xyz'));
  assert.ok(!text.includes(TEST_API_KEY));
  assert.ok(!text.includes(TEST_WHSEC));
  assert.ok(!text.includes(attackerAddr));

  // Claim stored with receipt:null, plan_kind:'paid', values stripped from stored draft.
  const sessRecRaw = await env.FAMILIES.get('suby:session:cs_pin_check_1');
  const sessRec = JSON.parse(sessRecRaw);
  assert.equal(sessRec.paid, false);
  assert.equal(sessRec.receipt, null);
  assert.equal(sessRec.status_key_sha256, await sha256NodeHex(data.status_key));
  assert.equal(sessRec.slug, data.slug);
  assert.ok(typeof sessRec.claim_token === 'string' && sessRec.claim_token.length === 64);
  assert.ok(!sessRecRaw.includes(secretValues));
  assert.equal(await env.FAMILIES.get('suby:slug:' + data.slug), 'cs_pin_check_1');

  const claimRec = JSON.parse(await env.FAMILIES.get('suby:session:cs_pin_check_1')).claim_token;
  const th = await sha256NodeHex(claimRec);
  const storedClaim = JSON.parse(await env.FAMILIES.get('claim:' + th));
  assert.equal(storedClaim.receipt, null);
  assert.equal(storedClaim.plan_kind, 'paid');
  assert.equal(storedClaim.has_values, false, 'Suby never carries values — buyer writes words on claim page');
  assert.ok(!('values' in storedClaim.draft));
  assert.equal(currentKv.createClaimCalls[0].receipt, null);
  assert.equal(currentKv.createClaimCalls[0].planKind, 'paid');
  assert.equal(currentKv.createClaimCalls[0].replaceHold, true);
  assert.equal(currentKv.createClaimCalls[0].ttlSeconds, 1800, 'PA-06: claim TTL matches 30-min hold TTL');
  assert.deepEqual(currentKv.createClaimCalls[0].madeBy, { agent: 'web-checkout' });
  assert.ok(!('values' in currentKv.createClaimCalls[0].draft), 'values stripped from createClaim draft');
  assert.equal(currentKv.createClaimCalls[0].slug, data.slug);
  assert.equal(currentKv.createClaimCalls[0].has_values, false);
  assert.deepEqual(currentKv.putHoldCalls[0], { slug: data.slug, holdObj: { kind: 'suby-hold', draftHash: expectedHash }, ttlSeconds: 1800 });
  assert.ok(typeof sessRec.created_at === 'string' && !Number.isNaN(Date.parse(sessRec.created_at)));
  assert.ok(typeof sessRec.exp === 'number' && Math.abs(sessRec.exp - (Date.now() + 86400000)) < 60000);
  assert.equal(sessRec.session_token, 'signed-tok-xyz');
  assert.equal(sessRec.session_id, 'cs_pin_check_1');
  const sessWrite = currentKv.kvWrites.find((w) => w.key === 'suby:session:cs_pin_check_1');
  const slugWrite = currentKv.kvWrites.find((w) => w.key === 'suby:slug:' + data.slug);
  assert.equal(sessWrite.expirationTtl, 86400);
  assert.equal(slugWrite.expirationTtl, 86400);
  assert.equal(slugWrite.value, 'cs_pin_check_1');

  // Raw claim token lives ONLY inside suby:session:<id> — never in other suby: keys, hold keys, claim keys or logs.
  for (const [k, e] of currentKv.entries) {
    if (k.startsWith('suby:')) {
      assert.ok(!e.value.includes(secretValues));
      assert.ok(!e.value.includes(TEST_API_KEY));
      assert.ok(!e.value.includes(TEST_WHSEC));
    }
    if (!k.startsWith('suby:session:')) {
      assert.ok(!e.value.includes(claimRec), 'claim token leaked outside private session record at ' + k);
    }
  }
});

// ---------------------------------------------------------------------------
test('checkout: accepts flat session response and non-once period description branch', async () => {
  const env = makeEnv({ __TEST_PERIOD: 'month' });
  fetchHandler = () => subySessionResponse({ id: 'cs_flat_9', token: 'tok', url: 'https://suby.fi/s/flat9' }, 200, false);
  const r = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft() }), env);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.checkout_url, 'https://suby.fi/s/flat9');
  const sent = JSON.parse(fetchCalls[0].bodyText);
  assert.equal(sent.displayDescription, 'My Agent Family');
});

// ---------------------------------------------------------------------------
test('checkout: upstream non-2xx, network error and non-JSON delete hold, never echo upstream body', async () => {
  const leak = 'UPSTREAM_BODY_SECRET_LEAK_778899';
  // 1. HTTP 422 with sensitive body
  fetchHandler = () => new Response(JSON.stringify({ error: leak, key: TEST_API_KEY }), { status: 422 });
  let r = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug: 'fail-upstream-1' }) }), makeEnv());
  assert.equal(r.status, 200);
  let text = await r.text();
  assert.ok(!text.includes(leak));
  assert.ok(!text.includes(TEST_API_KEY));
  assert.deepEqual(JSON.parse(text), {
    ok: false,
    error: 'suby_upstream',
    message: 'Card checkout is unavailable right now — nothing was charged by us. Try wallet USDC, free ($0), or try again.'
  });
  assert.equal(await currentKv.kvBinding.get('hold:fail-upstream-1'), null);

  // 2. network throw / timeout
  fetchHandler = () => { throw new DOMException('The operation timed out ' + leak, 'TimeoutError'); };
  r = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug: 'fail-upstream-2' }) }), makeEnv());
  text = await r.text();
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(text).error, 'suby_upstream');
  assert.ok(!text.includes(leak));
  assert.equal(await currentKv.kvBinding.get('hold:fail-upstream-2'), null);

  // 3. 201 with invalid JSON
  fetchHandler = () => new Response('<html>' + leak + '</html>', { status: 201 });
  r = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug: 'fail-upstream-3' }) }), makeEnv());
  text = await r.text();
  assert.equal(JSON.parse(text).error, 'suby_upstream');
  assert.ok(!text.includes(leak));
  assert.equal(await currentKv.kvBinding.get('hold:fail-upstream-3'), null);
  for (const k of currentKv.entries.keys()) assert.ok(!k.startsWith('suby:session:'), k);
  for (const k of currentKv.entries.keys()) assert.ok(!k.startsWith('claim:'), 'PA-06 orphan claim deleted: ' + k);
});

// ---------------------------------------------------------------------------
test('checkout: refuses non-Suby checkout URLs (http, evil host, lookalike host) and deletes hold', async () => {
  for (const badUrl of [
    'http://suby.fi/pay/1',
    'https://evil.example.com/pay/1',
    'https://suby.fi.evil.example/pay/1',
    'https://notsuby.fi/pay/1',
    'javascript:alert(1)',
    'not a url'
  ]) {
    fetchHandler = () => subySessionResponse({ id: 'cs_badurl_' + Math.random().toString(36).slice(2, 7), url: badUrl });
    const slug = validDraft().slug;
    const r = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug }) }), makeEnv());
    const text = await r.text();
    const d = JSON.parse(text);
    assert.equal(d.ok, false, badUrl);
    assert.equal(d.error, 'bad_checkout_url', badUrl);
    assert.ok(!('checkout_url' in d), badUrl);
    assert.ok(!text.includes(badUrl), 'bad url string never echoed: ' + badUrl);
    assert.equal(await currentKv.kvBinding.get('hold:' + slug), null, 'hold deleted for ' + badUrl);
    for (const k of currentKv.entries.keys()) assert.ok(!k.startsWith('claim:'), 'orphan claim deleted for bad url');
    for (const k of currentKv.entries.keys()) assert.ok(!k.startsWith('suby:session:'), 'no session KV on bad URL');
  }
});

// ---------------------------------------------------------------------------
test('checkout: createClaim failure deletes hold, returns 502 hold_failed and never calls Suby', async () => {
  currentKv.createClaimImpl = () => ({ ok: false, error: 'slug_unavailable', message: 'taken' });
  const slug = 'payfail-case-one';
  const r = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug }) }), makeEnv());
  assert.equal(r.status, 502);
  assert.deepEqual(await r.json(), {
    ok: false,
    error: 'hold_failed',
    message: 'Could not reserve this name — try another. Nothing was charged.'
  });
  assert.equal(currentKv.deleteHoldCalls.includes(slug), true);
  assert.equal(fetchCalls.length, 0);
});

// ---------------------------------------------------------------------------
test('checkout: in-isolate hashed-IP rate limit 10/min → 429 on 11th, never stores raw IP in KV', async () => {
  const env = makeEnv({ SUBY_API_KEY: '', RL_SALT: 'fixed-rl-test' });
  const ip = '203.0.113.77';
  for (let i = 1; i <= 10; i++) {
    const r = await callSuby(
      jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug: 'rl-slug-' + i }) }, { 'cf-connecting-ip': ip }),
      env
    );
    assert.equal(r.status, 200, 'request ' + i + ' allowed');
    assert.equal((await r.json()).error, 'suby_not_configured');
  }
  const r11 = await callSuby(
    jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug: 'rl-slug-11' }) }, { 'cf-connecting-ip': ip }),
    env
  );
  assert.equal(r11.status, 429);
  assert.equal((await r11.json()).error, 'rate_limited');
  // Different IP unaffected
  const rOther = await callSuby(
    jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug: 'rl-slug-12' }) }, { 'cf-connecting-ip': '203.0.113.78' }),
    env
  );
  assert.equal(rOther.status, 200);
  for (const k of currentKv.entries.keys()) assert.ok(!k.includes(ip));
  for (const entry of currentKv.putHoldCalls) assert.ok(!JSON.stringify(entry).includes(ip));
});

// ---------------------------------------------------------------------------
test('status: not_found, 403 bad_status_key never leak claim_url, correct key gates paid & unpaid', async () => {
  const env = makeEnv();
  const ctx = await createSessionOk(env, { values: 'hidden words' });
  const token = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId)).claim_token;

  const nf = await getStatus(env, 'missing-slug-xyz', 'abc');
  assert.equal(nf.status, 200);
  assert.deepEqual(nf.data, {
    ok: false,
    paid: false,
    error: 'not_found',
    message: 'No pending Suby checkout found for this family name.'
  });
  assert.ok(!('claim_url' in nf.data));

  const badKey = await getStatus(env, ctx.data.slug, 'wrong-key');
  assert.equal(badKey.status, 403);
  assert.deepEqual(badKey.data, { ok: false, paid: false, error: 'bad_status_key' });
  assert.ok(!badKey.text.includes(token));

  const noKey = await getStatus(env, ctx.data.slug, undefined);
  assert.equal(noKey.status, 403);
  assert.ok(!noKey.text.includes(token));

  const unpaid = await getStatus(env, ctx.data.slug, ctx.statusKey);
  assert.equal(unpaid.status, 200);
  assert.deepEqual(unpaid.data, {
    ok: true,
    paid: false,
    slug: ctx.data.slug,
    message: 'Waiting for Suby payment confirmation — updates when payment.succeeded is verified.'
  });
  assert.ok(!('claim_url' in unpaid.data));
  assert.ok(!unpaid.text.includes(token));

  // Simulate paid session directly to verify status projection shape.
  const rec = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
  rec.paid = true;
  rec.receipt = { rail: 'suby', network: 'suby', tx: null, ref: 'pay_1', pay_to: 'suby-merchant', units: '12000000', settled: new Date().toISOString(), payment_method_type: 'card', receipt_url: null };
  await env.FAMILIES.put('suby:session:' + ctx.sessionId, JSON.stringify(rec), { expirationTtl: 3600 });
  const paidWrong = await getStatus(env, ctx.data.slug, 'wrong');
  assert.equal(paidWrong.status, 403);
  assert.ok(!paidWrong.text.includes(token));

  const paidOk = await getStatus(env, ctx.data.slug, ctx.statusKey);
  assert.equal(paidOk.status, 200);
  assert.equal(paidOk.data.ok, true);
  assert.equal(paidOk.data.paid, true);
  assert.equal(paidOk.data.slug, ctx.data.slug);
  assert.equal(paidOk.data.claim_url, ORIGIN + '/claim/' + token);
  assert.equal(paidOk.data.family_url, ORIGIN + '/f/' + ctx.data.slug + '/');
  assert.deepEqual(paidOk.data.receipt, rec.receipt);

  // Expired session treated as not_found.
  rec.exp = Date.now() - 1000;
  await env.FAMILIES.put('suby:session:' + ctx.sessionId, JSON.stringify(rec), { expirationTtl: 3600 });
  const exp = await getStatus(env, ctx.data.slug, ctx.statusKey);
  assert.equal(exp.status, 200);
  assert.equal(exp.data.error, 'not_found');
  assert.ok(!exp.text.includes(token));
});

// ---------------------------------------------------------------------------
test('webhook: signature, format, timestamp tolerance & raw-body checks — failures are 401 with ZERO KV writes', async () => {
  const env = makeEnv();
  const ctx = await createSessionOk(env);
  const payload = {
    id: 'evt_sig_test_1',
    type: 'payment.succeeded',
    createdAt: new Date().toISOString(),
    livemode: false,
    data: { id: 'pay_sig_1', checkout_session_id: ctx.sessionId, amount_captured_cents: 1200, currency: 'USD' }
  };
  const raw = JSON.stringify(payload);
  const now = Math.floor(Date.now() / 1000);

  // Baseline snapshot of KV write count before bad requests.
  const badCases = [];
  // 1. wrong secret
  badCases.push({ raw, headers: signWebhook(raw, 'whsec_wrong_secret_000', String(now)) });
  // 2. stale past (301s and 1h)
  for (const ts of [String(now - 301), String(now - 3600)]) {
    badCases.push({ raw, headers: signWebhook(raw, TEST_WHSEC, ts) });
  }
  // 3. too far future (301s)
  badCases.push({ raw, headers: signWebhook(raw, TEST_WHSEC, String(now + 301)) });
  // 4. non-integer ts
  for (const ts of ['abc', String(now) + '.5', '1e9']) {
    badCases.push({ raw, headers: signWebhook(raw, TEST_WHSEC, ts) });
  }
  // 5. malformed signature strings
  for (const s of ['deadbeef', 'v1=zzzz', 'v1=' + '0'.repeat(63), 'sha256=' + 'a'.repeat(64)]) {
    badCases.push({
      raw,
      headers: { 'X-Webhook-Timestamp': String(now), 'X-Webhook-Signature': s }
    });
  }
  // 6. tampered body (even whitespace change breaks HMAC over raw text!)
  badCases.push({ raw: raw + ' ', headers: signWebhook(raw, TEST_WHSEC, String(now)) });

  for (const c of badCases) {
    const beforeWrites = currentKv.kvWrites.length;
    const beforeDeletes = currentKv.kvDeletes.length;
    const r = await callSuby(
      new Request(ORIGIN + '/api/suby/webhook', { method: 'POST', headers: c.headers, body: c.raw }),
      env
    );
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { ok: false, error: 'invalid_signature' });
    assert.equal(currentKv.kvWrites.length, beforeWrites, 'ZERO KV writes on invalid signature');
    assert.equal(currentKv.kvDeletes.length, beforeDeletes, 'ZERO KV deletes on invalid signature');
  }
  assert.equal(currentKv.nonceCalls.length, 0, 'nonce dedupe never runs before HMAC passes');
  assert.equal(currentKv.attachCalls.length, 0);

  // Missing webhook secret in env → 401 zero writes.
  const envNoSecret = makeEnv({ SUBY_WEBHOOK_SECRET: '' });
  const h = signWebhook(raw, TEST_WHSEC, String(now));
  const rNoSec = await callSuby(new Request(ORIGIN + '/api/suby/webhook', { method: 'POST', headers: h, body: raw }), envNoSecret);
  assert.equal(rNoSec.status, 401);
  assert.equal(currentKv.attachCalls.length, 0);

  // Whitespace-formatted raw JSON signed verbatim DOES verify (proves raw text signed, not re-serialized).
  const prettyRaw = JSON.stringify({ ...payload, id: 'evt_pretty_json_1', type: 'payment.failed' }, null, 4);
  const okRes = await callSuby(new Request(ORIGIN + '/api/suby/webhook', { method: 'POST', headers: signWebhook(prettyRaw), body: prettyRaw }), env);
  assert.equal(okRes.status, 200);
  assert.deepEqual(await okRes.json(), { ok: true, ignored: true });

  // Valid HMAC but malformed JSON → 400; valid JSON missing id/type → 400.
  const badJson = '{not-json';
  const bj = await postWebhook(badJson, env);
  assert.equal(bj.status, 400);
  for (const badBody of [{ id: '', type: 'payment.failed' }, { type: 'payment.failed' }, { id: 'x'.repeat(101), type: 'payment.failed' }, { id: 'evt_ok' }]) {
    const b = await postWebhook(badBody, env);
    assert.equal(b.status, 400);
  }
});

// ---------------------------------------------------------------------------
test('webhook E2E: payment.succeeded HMAC verify → binding & 1200/USD pins → attachReceipt → status claim_url', async () => {
  const env = makeEnv();
  const ctx = await createSessionOk(env, { values: 'my secret family words' });
  const sessRec = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
  const claimExpBefore = JSON.parse(await env.FAMILIES.get('claim:' + sessRec.tokenHash)).exp;
  const fetchBefore = fetchCalls.length;

  const payload = {
    id: 'evt_e2e_ok_1',
    type: 'payment.succeeded',
    createdAt: new Date().toISOString(),
    livemode: false,
    data: {
      object: 'payment',
      id: 'pay_e2e_123',
      status: 'completed',
      checkout_session_id: ctx.sessionId,
      amount_captured_cents: 1200,
      currency: 'USD',
      metadata: { slug: ctx.data.slug, draft_hash: sessRec.draft_hash, app: 'myagentfamily' },
      payment_method: { type: 'apple_pay', brand: 'visa', last4: '4242' },
      customer: { email: 'buyer.secret@example.com', name: 'Buyer Secret Name' },
      receipt_url: 'https://receipts.suby.fi/r/xyz789'
    }
  };
  const w = await postWebhook(payload, env);
  assert.equal(w.status, 200);
  assert.deepEqual(w.data, { ok: true, granted: true, claim_attached: true });
  // Webhook does zero outbound HTTP calls.
  assert.equal(fetchCalls.length, fetchBefore);

  assert.equal(currentKv.attachCalls.length, 1);
  assert.equal(currentKv.attachCalls[0].tokenHash, sessRec.tokenHash);
  assert.deepEqual(currentKv.nonceCalls[0], { keyHex: 'suby-evt:evt_e2e_ok_1', tag: 'suby-webhook' });
  const updatedSess = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
  assert.equal(updatedSess.paid, true);
  assert.equal(updatedSess.receipt_attached, true);
  assert.ok(typeof updatedSess.paid_at === 'string' && !Number.isNaN(Date.parse(updatedSess.paid_at)));
  const r = updatedSess.receipt;
  assert.equal(r.rail, 'suby');
  assert.equal(r.network, 'suby');
  assert.equal(r.tx, null);
  assert.equal(r.ref, 'pay_e2e_123');
  assert.equal(r.pay_to, 'suby-merchant');
  assert.equal(r.units, '12000000');
  assert.equal(r.payment_method_type, 'apple_pay');
  assert.equal(r.receipt_url, 'https://receipts.suby.fi/r/xyz789');
  assert.ok(!Number.isNaN(Date.parse(r.settled)));
  const rStr = JSON.stringify(r);
  assert.ok(!rStr.includes('buyer.secret@example.com'));
  assert.ok(!rStr.includes('Buyer Secret Name'));
  assert.ok(!rStr.includes('4242'));

  // L2 claim updated with receipt + plan_kind 'paid' and TTL/exp preserved.
  const claimAfter = JSON.parse(await env.FAMILIES.get('claim:' + sessRec.tokenHash));
  assert.equal(claimAfter.exp, claimExpBefore);
  assert.equal(claimAfter.plan_kind, 'paid');
  assert.deepEqual(claimAfter.receipt, r);

  // Status now reveals claim_url ONLY with correct status_key.
  const stWrong = await getStatus(env, ctx.data.slug, 'nope-wrong-key');
  assert.equal(stWrong.status, 403);
  assert.ok(!stWrong.text.includes(sessRec.claim_token));
  const stOk = await getStatus(env, ctx.data.slug, ctx.statusKey);
  assert.equal(stOk.status, 200);
  assert.deepEqual(stOk.data, {
    ok: true,
    paid: true,
    slug: ctx.data.slug,
    claim_url: ORIGIN + '/claim/' + sessRec.claim_token,
    family_url: ORIGIN + '/f/' + ctx.data.slug + '/',
    receipt: r
  });
});

// ---------------------------------------------------------------------------
test('webhook: amount field candidates, crypto tx hash, payment_method_type allowlist and safeSubyUrl', async () => {
  const env = makeEnv();
  const candidates = [
    { amount_captured_cents: 1200 },
    { grossAmountCents: 1200 },
    { gross_amount_cents: 1200 },
    { amount_cents: 1200 },
    { priceCents: '1200' },
    { price_cents: '1200' },
    { amount: 1200 }
  ];
  for (let i = 0; i < candidates.length; i++) {
    const ctx = await createSessionOk(env, { name: 'Cand Fam ' + i });
    const txHash = '0x' + 'ab'.repeat(32);
    const isCrypto = i % 2 === 0;
    const w = await postWebhook(
      {
        id: 'evt_cand_' + i,
        type: 'payment.succeeded',
        data: {
          id: 'pay_cand_' + i,
          checkout_session_id: ctx.sessionId,
          ...candidates[i],
          currency: 'USD',
          // Empty metadata must also pass (fields optional per brief "if present")
          metadata: {},
          payment_method: isCrypto
            ? { type: 'crypto', crypto: { tx_hash: txHash, from_address: '0x9999999999999999999999999999999999999999' } }
            : { type: 'paypal' },
          receipt_url: isCrypto ? 'https://evil.example.com/receipt' : 'https://suby.fi/r/ok'
        }
      },
      env
    );
    assert.deepEqual(w.data, { ok: true, granted: true, claim_attached: true }, 'candidate ' + JSON.stringify(candidates[i]));
    const s = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
    assert.equal(s.paid, true);
    assert.equal(s.receipt.tx, isCrypto ? txHash : null);
    assert.equal(s.receipt.payment_method_type, isCrypto ? 'crypto' : null);
    assert.equal(s.receipt.receipt_url, isCrypto ? null : 'https://suby.fi/r/ok');
  }

  // Non-0x64 tx hash rejected → tx null
  const ctx2 = await createSessionOk(env, { name: 'Bad Tx Fam' });
  await postWebhook(
    {
      id: 'evt_badtx_1',
      type: 'payment.succeeded',
      data: {
        checkout_session_id: ctx2.sessionId,
        grossAmountCents: 1200,
        currency: 'USD',
        payment_method: { type: 'crypto', crypto: { tx_hash: '0x1234' } }
      }
    },
    env
  );
  const s2 = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx2.sessionId));
  assert.equal(s2.receipt.tx, null);
});

// ---------------------------------------------------------------------------
test('webhook: replay same evt id → duplicate:true and attach count stays 1', async () => {
  const env = makeEnv();
  const ctx = await createSessionOk(env);
  const payload = {
    id: 'evt_replay_same_id_01',
    type: 'payment.succeeded',
    data: {
      id: 'pay_replay_1',
      checkout_session_id: ctx.sessionId,
      amount_captured_cents: 1200,
      currency: 'USD'
    }
  };
  const w1 = await postWebhook(payload, env);
  assert.deepEqual(w1.data, { ok: true, granted: true, claim_attached: true });
  assert.equal(currentKv.attachCalls.length, 1);

  // Identical retry (byte-identical body, fresh timestamp/signature as Suby retry would send)
  const w2 = await postWebhook(payload, env);
  assert.equal(w2.status, 200);
  assert.deepEqual(w2.data, { ok: true, duplicate: true });
  assert.equal(currentKv.attachCalls.length, 1, 'attachReceiptByTokenHash NOT called again on replay');

  // Same event id with different event type still deduped by envelope id.
  const w3 = await postWebhook({ id: 'evt_replay_same_id_01', type: 'payment.refunded', data: { checkout_session_id: ctx.sessionId } }, env);
  assert.deepEqual(w3.data, { ok: true, duplicate: true });
  const s = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
  assert.equal(s.paid, true, 'deduped refund with reused id did not mutate');
  assert.ok(currentKv.nonceCalls.every((c) => c.tag === 'suby-webhook'));
});

// ---------------------------------------------------------------------------
test('webhook: wrong amount (100), missing amount, wrong currency, non-int & present-bad-field fail closed', async () => {
  const env = makeEnv();
  const badDatas = [
    { amount_captured_cents: 100 },
    {}, // missing every amount field
    { amount_captured_cents: null, grossAmountCents: 0 },
    { priceCents: '100' },
    { amount_captured_cents: '1200.5' },
    { amount_captured_cents: -1200 },
    { amount_captured_cents: 1200, currency: 'EUR' },
    // Present wrong primary field must NOT be skipped for a passing fallback!
    { amount_captured_cents: 100, grossAmountCents: 1200, amount: 1200 }
  ];
  for (let i = 0; i < badDatas.length; i++) {
    const ctx = await createSessionOk(env, { name: 'Amt Fail ' + i });
    const d = { id: 'pay_amt_fail_' + i, checkout_session_id: ctx.sessionId, ...badDatas[i] };
    if (!('currency' in d)) d.currency = 'USD';
    const beforeAttach = currentKv.attachCalls.length;
    const w = await postWebhook(
      {
        id: 'evt_amt_fail_' + i,
        type: 'payment.succeeded',
        data: d
      },
      env
    );
    assert.equal(w.status, 200);
    assert.deepEqual(w.data, { ok: false, error: 'amount_mismatch' }, 'case ' + i);
    assert.equal(currentKv.attachCalls.length, beforeAttach, 'attach not called case ' + i);
    const s = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
    assert.equal(s.paid, false);
    assert.equal(s.flagged, 'amount_mismatch');
    assert.equal(s.receipt, null);
    const st = await getStatus(env, ctx.data.slug, ctx.statusKey);
    assert.equal(st.data.paid, false);
    assert.ok(!st.text.includes('claim_url'));
  }
});

// ---------------------------------------------------------------------------
test('webhook: metadata.slug or metadata.draft_hash mismatch flags binding_mismatch without granting; unknown session safe 200', async () => {
  const env = makeEnv();
  const ctx = await createSessionOk(env);
  const other = await createSessionOk(env, { name: 'Other Fam' });

  // Wrong slug
  const w1 = await postWebhook(
    {
      id: 'evt_bind_slug',
      type: 'payment.succeeded',
      data: {
        id: 'pay_b1',
        checkout_session_id: ctx.sessionId,
        amount_captured_cents: 1200,
        currency: 'USD',
        metadata: { slug: other.data.slug }
      }
    },
    env
  );
  assert.deepEqual(w1.data, { ok: false, error: 'binding_mismatch' });
  let s = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
  assert.equal(s.flagged, 'binding_mismatch');
  assert.equal(s.paid, false);

  // Wrong draft_hash on fresh session
  const w2 = await postWebhook(
    {
      id: 'evt_bind_hash',
      type: 'payment.succeeded',
      data: {
        id: 'pay_b2',
        checkout_session_id: ctx.sessionId,
        amount_captured_cents: 1200,
        currency: 'USD',
        metadata: { slug: ctx.data.slug, draft_hash: 'f'.repeat(64) }
      }
    },
    env
  );
  assert.deepEqual(w2.data, { ok: false, error: 'binding_mismatch' });
  s = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
  assert.equal(s.paid, false);
  assert.equal(currentKv.attachCalls.length, 0);

  // Orphan session id → 200 unknown_session, no grant, no exception
  const w3 = await postWebhook(
    {
      id: 'evt_orphan_1',
      type: 'payment.succeeded',
      data: { checkout_session_id: 'cs_orphan_missing', amount_captured_cents: 1200, currency: 'USD' }
    },
    env
  );
  assert.equal(w3.status, 200);
  assert.deepEqual(w3.data, { ok: false, error: 'unknown_session' });
  assert.equal(currentKv.attachCalls.length, 0);
});

// ---------------------------------------------------------------------------
test('webhook: payment.failed & other event types NEVER grant; redirect landing never grants', async () => {
  const env = makeEnv();
  const ctx = await createSessionOk(env);

  for (const [i, type] of ['payment.failed', 'checkout.completed', 'dispute.won', 'subscription.created'].entries()) {
    const w = await postWebhook(
      {
        id: 'evt_ignored_' + i,
        type,
        data: {
          id: 'pay_ign_' + i,
          checkout_session_id: ctx.sessionId,
          amount_captured_cents: 1200,
          currency: 'USD'
        }
      },
      env
    );
    assert.equal(w.status, 200);
    assert.deepEqual(w.data, { ok: true, ignored: true });
  }
  assert.equal(currentKv.attachCalls.length, 0);

  // Browser landing on successUrl return parameters grants nothing by itself.
  const land = await callSuby(new Request(ORIGIN + '/new?suby=return&slug=' + ctx.data.slug + '&key=' + ctx.statusKey), env);
  assert.equal(land, null, 'return landing page is served by shell, not suby handler');
  const st = await getStatus(env, ctx.data.slug, ctx.statusKey);
  assert.equal(st.data.paid, false);
  assert.ok(!st.text.includes('claim_url'));
});

// ---------------------------------------------------------------------------
test('webhook: payment.refunded, dispute.opened (by payment_id), dispute.prevented revoke paid status', async () => {
  const env = makeEnv();

  for (const [idx, type] of ['payment.refunded', 'dispute.opened', 'dispute.prevented'].entries()) {
    const ctx = await createSessionOk(env, { name: 'Revoke Fam ' + idx });
    const payId = 'pay_revoke_' + idx;
    const okW = await postWebhook(
      {
        id: 'evt_rev_grant_' + idx,
        type: 'payment.succeeded',
        data: { id: payId, checkout_session_id: ctx.sessionId, amount_captured_cents: 1200, currency: 'USD' }
      },
      env
    );
    assert.equal(okW.data.granted, true);

    // Dispute payload per docs has object:'dispute' & payment_id (no checkout_session_id);
    // payment.refunded carries checkout_session_id. Test BOTH lookup styles.
    const revokeData =
      type === 'dispute.opened'
        ? { object: 'dispute', id: 'disp_' + idx, payment_id: payId, amount_cents: 1200, currency: 'USD' }
        : { object: 'payment', id: payId, checkout_session_id: ctx.sessionId };
    const rev = await postWebhook({ id: 'evt_revoke_' + idx, type, data: revokeData }, env);
    assert.equal(rev.status, 200);
    assert.deepEqual(rev.data, { ok: true, revoked: true }, type);

    const s = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
    assert.equal(s.paid, false, type + ' sets paid:false');
    assert.equal(s.revoked_reason, type);

    const st = await getStatus(env, ctx.data.slug, ctx.statusKey);
    assert.equal(st.data.paid, false);
    assert.ok(!st.text.includes('claim_url'));

    // Out-of-order late payment.succeeded for the SAME payment must not re-grant after refund/dispute.
    const late = await postWebhook(
      {
        id: 'evt_rev_late_' + idx,
        type: 'payment.succeeded',
        data: { id: payId, checkout_session_id: ctx.sessionId, amount_captured_cents: 1200, currency: 'USD' }
      },
      env
    );
    assert.equal(late.data.granted, undefined);
    const sAfter = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
    assert.equal(sAfter.paid, false, 'late out-of-order success did not re-grant revoked payment');
  }
});

// ---------------------------------------------------------------------------
test('webhook: attachReceiptByTokenHash returning null flags claim_expired_after_payment honestly', async () => {
  currentKv.attachImpl = () => null;
  const env = makeEnv();
  const ctx = await createSessionOk(env);
  const w = await postWebhook(
    {
      id: 'evt_expired_claim_1',
      type: 'payment.succeeded',
      data: { id: 'pay_exp_claim', checkout_session_id: ctx.sessionId, amount_captured_cents: 1200, currency: 'USD' }
    },
    env
  );
  assert.equal(w.status, 200);
  assert.deepEqual(w.data, { ok: true, granted: true, claim_attached: false });
  const s = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
  assert.equal(s.paid, true);
  assert.equal(s.receipt_attached, false);
  assert.equal(s.flag, 'claim_expired_after_payment');
});

// ---------------------------------------------------------------------------
test('logs: captured console output across success & failure paths has fixed shape and zero secrets/PII/IDs', async () => {
  const env = makeEnv({ SUBY_PAYLINK_URL: 'https://suby.fi/paylink' });
  const buyerEmail = 'buyer.logprivacy@example.com';
  const payerAddr = '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
  const txHash = '0x' + 'cd'.repeat(32);
  const signatureHex = 'ab'.repeat(64);
  const clientIp = '203.0.113.199';

  await callSuby(new Request(ORIGIN + '/api/suby/config'), env);
  fetchHandler = (url) => {
    if (String(url).includes('bad')) return new Response('upstream failure ' + buyerEmail + ' ' + TEST_API_KEY, { status: 500 });
    return subySessionResponse({ id: 'cs_logtest_1', token: 'session-secret-token-999', url: 'https://suby.fi/c/logtest' });
  };
  const c1 = await callSuby(
    jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug: 'logtest-ok' }) }, { 'cf-connecting-ip': clientIp }),
    env
  );
  const c1d = await c1.json();
  await callSuby(
    jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug: 'logtest-fail' }), extra: buyerEmail }, { 'cf-connecting-ip': clientIp }),
    env
  );

  await getStatus(env, 'logtest-ok', 'wrong-key-should-not-log');
  await getStatus(env, 'logtest-ok', c1d.status_key);
  await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ slug: 'api' }) }), env);

  const ctx = await createSessionOk(env);
  const badRaw = JSON.stringify({ id: 'evt_bad', type: 'payment.succeeded', signatureHex });
  await callSuby(
    new Request(ORIGIN + '/api/suby/webhook', {
      method: 'POST',
      headers: signWebhook(badRaw + 'tampered'),
      body: badRaw
    }),
    env
  );
  await postWebhook(
    {
      id: 'evt_log_ok',
      type: 'payment.succeeded',
      data: {
        id: 'pay_log_1',
        checkout_session_id: ctx.sessionId,
        amount_captured_cents: 1200,
        currency: 'USD',
        customer: { email: buyerEmail },
        payment_method: { type: 'crypto', last4: '4242', crypto: { tx_hash: txHash, from_address: payerAddr } },
        signature: signatureHex
      }
    },
    env
  );
  await getStatus(env, ctx.data.slug, ctx.statusKey);

  assert.ok(capturedLogs.length > 0, 'expected some fixed-code logs to have been emitted');
  const sessRec = JSON.parse(await env.FAMILIES.get('suby:session:' + ctx.sessionId));
  for (const [level, ...args] of capturedLogs) {
    assert.equal(level, 'log', 'only console.log used');
    assert.equal(args.length, 1);
    const line = args[0];
    const parsed = JSON.parse(line);
    assert.deepEqual(Object.keys(parsed).sort(), ['ok', 'reason', 'route']);
    assert.ok(['suby-checkout', 'suby-webhook', 'suby-status', 'suby-config'].includes(parsed.route), parsed.route);
    assert.equal(typeof parsed.ok, 'boolean');
    assert.equal(typeof parsed.reason, 'string');
    assert.match(parsed.reason, /^[a-z0-9_]+$/);

    for (const forbidden of [
      buyerEmail,
      payerAddr,
      txHash,
      signatureHex,
      clientIp,
      TEST_API_KEY,
      TEST_WHSEC,
      c1d.status_key,
      ctx.statusKey,
      sessRec.claim_token,
      sessRec.tokenHash,
      'session-secret-token-999',
      '4242'
    ]) {
      assert.ok(!line.includes(forbidden), 'log line leaked forbidden value: ' + line);
    }
    assert.ok(!/0x[0-9a-fA-F]{40}/.test(line), 'log line contains hex address: ' + line);
    assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(line), 'log line contains email: ' + line);
  }
});

// ---------------------------------------------------------------------------
test('house rules: SPDX headers, credit line, no console.error, forbidden tokens absent from all 3 files', () => {
  const srcText = fs.readFileSync(REAL_SUBY, 'utf8');
  const testText = fs.readFileSync(REAL_TEST, 'utf8');
  const docText = fs.readFileSync(REAL_DOC, 'utf8');

  assert.ok(srcText.startsWith('// SPDX-License-Identifier: GPL-3.0-or-later'));
  assert.ok(testText.startsWith('// SPDX-License-Identifier: GPL-3.0-or-later'));
  assert.ok(docText.startsWith('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->'));
  const credit = 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';
  assert.ok(docText.includes(credit), 'credit line present in docs/SUBY-NOTES.md');

  assert.equal(srcText.includes('console.error'), false);
  assert.equal(srcText.includes('console.warn'), false);
  // Only inside logFixed — exactly one console.log call site in module source.
  assert.equal((srcText.match(/console\.log\(/g) || []).length, 1);

  // Build forbidden needles dynamically so this test file itself contains no literal match.
  const needles = [
    've' + 'nmo',
    'fore' + 'ver',
    'jordan' + 'ham',
    'fox' + '-mask',
    String.fromCharCode(23478, 26063),
    'Nav' + 'Point',
    'ham' + 'agents'
  ];
  for (const [label, txt] of [['suby.mjs', srcText], ['test', testText], ['doc', docText]]) {
    const low = txt.toLowerCase();
    for (const n of needles) {
      assert.ok(!low.includes(n.toLowerCase()), label + ' must not contain forbidden token ' + n);
    }
  }
  assert.ok(!srcText.includes('api.beta.suby.fi/v1'), 'uses v3 API base');
  assert.ok(srcText.includes('https://api.beta.suby.fi/v3/checkout/sessions'));
});

// ---------------------------------------------------------------------------
test('esbuild browser bundle check: no node: builtins in src/suby.mjs graph', async () => {
  let requireFn;
  try {
    requireFn = createRequire(path.join(ROOT, 'package.json'));
    requireFn.resolve('esbuild');
  } catch {
    requireFn = createRequire('/shared/hack-2026-12-26/repo/package.json');
  }
  const esbuild = requireFn('esbuild');

  // 1) Bundle real src/suby.mjs directly with kv.mjs & api-core.mjs external.
  const r1 = await esbuild.build({
    entryPoints: [REAL_SUBY],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    external: ['./kv.mjs', './api-core.mjs'],
    write: false
  });
  const out1 = r1.outputFiles.map((f) => f.text).join('\n');
  assert.ok(out1.length > 1000);
  assert.ok(!/from\s*["']node:/.test(out1), 'no node: imports in external bundle');
  assert.ok(!out1.includes('node:fs') && !out1.includes('node:crypto') && !out1.includes('node:http'));

  // 2) Full bundle from /tmp entry resolving stubs so whole graph is bundled (proves no hidden node builtins).
  const entryPath = path.join(TMP, 'bundle-entry.mjs');
  fs.writeFileSync(entryPath, `export { handleSuby, __setSubyFetchForTests } from './src/suby.mjs';\n`);
  const outDir = path.join(TMP, 'dist');
  const r2 = await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    outdir: outDir,
    write: true
  });
  assert.equal(r2.errors.length, 0);
  const bundledText = fs.readFileSync(path.join(outDir, 'bundle-entry.js'), 'utf8');
  assert.ok(bundledText.includes('handleSuby'));
  assert.ok(!/["']node:[a-z_]+["']/.test(bundledText), 'no node: specifiers in bundled output');

  // 3) /tmp entry importing the REAL repo src/suby.mjs with mock-free external ./kv.mjs & ./api-core.mjs.
  const tmpEntry2 = path.join(TMP, 'real-import-entry.mjs');
  const tmpOut2 = path.join(TMP, 'real-import-bundle.mjs');
  fs.writeFileSync(
    tmpEntry2,
    `import { handleSuby } from ${JSON.stringify(REAL_SUBY)};\nexport { handleSuby };\n`
  );
  await esbuild.build({
    entryPoints: [tmpEntry2],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    external: ['./kv.mjs', './api-core.mjs'],
    outfile: tmpOut2,
    write: true
  });
  const realBundleText = fs.readFileSync(tmpOut2, 'utf8');
  assert.ok(realBundleText.includes('handleSuby'));
  assert.ok(!/["']node:[a-z_]+["']/.test(realBundleText), 'real src/suby.mjs bundle has no node: builtins');
  // Removed explicitly here (after hook also cleans TMP).
  fs.rmSync(tmpEntry2, { force: true });
  fs.rmSync(tmpOut2, { force: true });
});

// ---------------------------------------------------------------------------
test('fetch seam: __setSubyFetchForTests(null) calls globalThis.fetch at call time with full v3 URL', async () => {
  const origFetch = globalThis.fetch;
  const seamCalls = [];
  try {
    subyMod.__setSubyFetchForTests(null);
    globalThis.fetch = async (url, init) => {
      seamCalls.push({ url, init });
      return subySessionResponse({ id: 'cs_gfetch_seam_1', token: 'tok-seam', url: 'https://suby.fi/c/seam1' });
    };
    const res = await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft() }), makeEnv());
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ok, true);
    assert.equal(seamCalls.length, 1);
    assert.equal(seamCalls[0].url, 'https://api.beta.suby.fi/v3/checkout/sessions');
    assert.ok(seamCalls[0].url.startsWith('https://api.beta.suby.fi/v3/'));

    // Switching to fn uses fn, then back to null uses globalThis.fetch again.
    const fnCalls = [];
    subyMod.__setSubyFetchForTests(async (url, init) => {
      fnCalls.push(url);
      return subySessionResponse({ id: 'cs_fn_seam_2', url: 'https://suby.fi/c/seam2' });
    });
    await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ name: 'Seam Two' }) }), makeEnv());
    assert.equal(fnCalls.length, 1);
    assert.equal(seamCalls.length, 1, 'global fetch not used while fn seam set');

    subyMod.__setSubyFetchForTests(null);
    await callSuby(jsonRequest('/api/suby/checkout', 'POST', { draft: validDraft({ name: 'Seam Three' }) }), makeEnv());
    assert.equal(seamCalls.length, 2, 'global fetch used again after resetting seam to null');
  } finally {
    globalThis.fetch = origFetch;
    subyMod.__setSubyFetchForTests(null);
  }
});
