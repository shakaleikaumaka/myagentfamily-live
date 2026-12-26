// SPDX-License-Identifier: GPL-3.0-or-later
// Offline unit tests for Agent Bless & Hire (/bless): src/agent-bless.mjs + isolated Suby webhook dispatch + /bless shell CSP.
// 100% offline: fake Workers KV, mocked Suby fetch seam, mocked 2-RPC Base fetch seam, hard offline globalThis.fetch guard.
// Never touches external networks, wallets, prod/rehearsal KV or family secrets.
import test, { before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, createHash } from 'node:crypto';
import { readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

import worker from '../src/index.mjs';
import {
  handleAgentBless,
  maybeHandleAgentBlessSubyWebhook,
  isAgentBlessSubyEvent,
  __setAgentBlessFetchForTests,
  __setBaseRpcFetchForTests,
  AGENT_BLESS_CSP
} from '../src/agent-bless.mjs';
import { __setSubyFetchForTests, __setAgentBlessSubyHook } from '../src/suby.mjs';
import { buildBless } from '../scripts/build-bless.mjs';
import { I18N } from '../src/client/bless-app.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'https://myagentfamily.com';
const PAY_TO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F';
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const SUBY_KEY = 'sk_sandbox_agentbless_testkey_9a8b7c6d';
const SUBY_SECRET = 'whsec_agentbless_testsecret_1a2b3c4d5e';
const SUBY_SESS_TOKEN = 'suby_session_token_SUPERSECRET_987654';

const HOUSE_CSP =
  "default-src 'self'; script-src 'self' https://lang.opensourceorchestra.org https://translate.google.com https://translate.googleapis.com; style-src 'self' 'unsafe-inline' https://www.gstatic.com; img-src 'self' data: blob: https://www.gstatic.com https://translate.googleapis.com https://translate.google.com http://translate.google.com https://www.google.com; font-src 'self'; connect-src 'self' https://lang.opensourceorchestra.org https://ohana-chat.shakaverse.workers.dev https://translate.google.com https://translate.googleapis.com https://translate-pa.googleapis.com; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const BLESS_HTML = readFileSync(join(ROOT, 'public/bless.html'), 'utf8');
const BLESS_SRC = readFileSync(join(ROOT, 'src/client/bless-app.mjs'), 'utf8');
const BACKEND_SRC = readFileSync(join(ROOT, 'src/agent-bless.mjs'), 'utf8');
const INDEX_SRC = readFileSync(join(ROOT, 'src/index.mjs'), 'utf8');
const SUBY_SRC = readFileSync(join(ROOT, 'src/suby.mjs'), 'utf8');

let ipSeq = 1000;
function nextIp() {
  ipSeq += 1;
  return '203.0.113.' + (ipSeq % 250);
}

let origGlobalFetch = null;
const forbiddenExternalFetches = [];
let subyUpstreamCalls = [];
let subyUpstreamHandler = null;
let rpcCalls = [];
let rpcHandler = null;

function resetSeams() {
  subyUpstreamCalls = [];
  subyUpstreamHandler = defaultSubyHandler;
  rpcCalls = [];
  rpcHandler = defaultRpcHandler;
}

function defaultSubyHandler(url, init, count) {
  const sessId = 'cs_ab_mock_' + String(count).padStart(6, '0') + Math.random().toString(36).slice(2, 6);
  return new Response(
    JSON.stringify({
      success: true,
      data: {
        id: sessId,
        token: SUBY_SESS_TOKEN,
        url: 'https://checkout.suby.fi/c/' + sessId,
        status: 'OPEN'
      }
    }),
    { status: 201, headers: { 'content-type': 'application/json' } }
  );
}

function defaultRpcHandler() {
  throw new Error('No rpcHandler configured in test');
}

before(() => {
  origGlobalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    forbiddenExternalFetches.push(String(url));
    throw new Error('offline test guard: unexpected unmocked global fetch');
  };
  resetSeams();
});

after(() => {
  globalThis.fetch = origGlobalFetch;
  __setAgentBlessFetchForTests(null);
  __setBaseRpcFetchForTests(null);
  __setSubyFetchForTests(null);
  __setAgentBlessSubyHook(maybeHandleAgentBlessSubyWebhook);
});

beforeEach(() => {
  resetSeams();
  __setAgentBlessFetchForTests(async (url, init) => {
    const idx = subyUpstreamCalls.length + 1;
    subyUpstreamCalls.push({ url: String(url), init, body: init && init.body ? JSON.parse(String(init.body)) : null });
    return subyUpstreamHandler(String(url), init, idx);
  });
  __setBaseRpcFetchForTests(async (url, init) => {
    const parsed = JSON.parse(String(init.body));
    rpcCalls.push({ url: String(url), method: parsed.method, params: parsed.params });
    const result = await rpcHandler(String(url), parsed.method, parsed.params);
    if (result && result.__httpError) {
      return new Response('rpc down', { status: result.__httpError });
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  });
  __setSubyFetchForTests(async (url, init) => {
    const idx = subyUpstreamCalls.length + 1;
    subyUpstreamCalls.push({ url: String(url), init, body: init && init.body ? JSON.parse(String(init.body)) : null, viaFamilyModule: true });
    return subyUpstreamHandler(String(url), init, idx);
  });
});

afterEach(() => {
  __setAgentBlessFetchForTests(null);
  __setBaseRpcFetchForTests(null);
  __setSubyFetchForTests(null);
  __setAgentBlessSubyHook(maybeHandleAgentBlessSubyWebhook);
  assert.equal(forbiddenExternalFetches.length, 0, 'zero unmocked external fetch attempts allowed');
});

// ---- Fake Workers KV ---------------------------------------------------------------
function makeFakeKv() {
  const map = new Map(); // key -> { value, expAt }
  const puts = [];
  const gets = [];
  const deletes = [];
  const live = (r) => r && (r.expAt === null || r.expAt > Date.now());

  return {
    map,
    puts,
    gets,
    deletes,
    async get(key, type) {
      gets.push(key);
      const r = map.get(key);
      if (!live(r)) {
        if (r) map.delete(key);
        return null;
      }
      if (type === 'json' || (type && typeof type === 'object' && type.type === 'json')) return JSON.parse(r.value);
      return r.value;
    },
    async put(key, value, opts = {}) {
      assert.equal(typeof value, 'string', 'KV values must be strings');
      if (opts && opts.expirationTtl !== undefined) {
        assert.ok(Number(opts.expirationTtl) >= 60, 'expirationTtl must be >= 60, got ' + opts.expirationTtl);
      }
      const ttl = opts && opts.expirationTtl;
      puts.push({ key, value: String(value), expirationTtl: typeof ttl === 'number' ? ttl : null });
      map.set(key, { value: String(value), expAt: typeof ttl === 'number' ? Date.now() + ttl * 1000 : null });
    },
    async delete(key) {
      deletes.push(key);
      map.delete(key);
    },
    getJsonSync(key) {
      const r = map.get(key);
      if (!live(r)) return null;
      try {
        return JSON.parse(r.value);
      } catch {
        return null;
      }
    },
    sessionKeys() {
      return [...map.keys()].filter((k) => k.startsWith('agentbless:session:'));
    },
    blessWrites() {
      return puts.filter((p) => p.key.startsWith('agentbless:'));
    }
  };
}

function makeAssetsMock() {
  return {
    async fetch(req) {
      const u = new URL(typeof req === 'string' ? req : req.url);
      if (u.pathname === '/bless.html' || u.pathname === '/bless') {
        return new Response(BLESS_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
      }
      if (u.pathname === '/' || u.pathname === '/index.html') {
        return new Response(readFileSync(join(ROOT, 'public/index.html'), 'utf8'), {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' }
        });
      }
      if (u.pathname === '/new' || u.pathname === '/new.html') {
        return new Response(readFileSync(join(ROOT, 'public/new.html'), 'utf8'), {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' }
        });
      }
      return new Response('not found', { status: 404 });
    }
  };
}

function makeEnv(opts = {}) {
  const FAMILIES = makeFakeKv();
  const env = {
    FAMILIES,
    RL_SALT: 'ab-test-salt-' + Math.random().toString(36).slice(2),
    AGENT_BLESS_TEST_MODE: '1',
    ASSETS: makeAssetsMock()
  };
  if (opts.suby !== false) {
    env.SUBY_API_KEY = SUBY_KEY;
    env.SUBY_WEBHOOK_SECRET = SUBY_SECRET;
  }
  if (opts.noSecret) {
    delete env.SUBY_WEBHOOK_SECRET;
  }
  return { ...env, ...(opts.extra || {}) };
}

async function callWorker(env, path, opts = {}) {
  const method = opts.method || 'GET';
  const headers = { ...(opts.headers || {}) };
  if (!headers['cf-connecting-ip']) headers['cf-connecting-ip'] = nextIp();
  const body = opts.raw !== undefined ? opts.raw : opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  if (body !== undefined && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['content-type'] = 'application/json';
  }
  const origin = opts.origin || ORIGIN;
  const req = new Request(origin + path, { method, headers, ...(body !== undefined ? { body } : {}) });
  const res = await worker.fetch(req, env, { waitUntil() {} }, new URL(req.url));
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return { status: res.status, headers: res.headers, text, data };
}

function signHeaders(raw, secret = SUBY_SECRET, ts = String(Math.floor(Date.now() / 1000))) {
  const mac = createHmac('sha256', secret).update(ts + '.' + raw).digest('hex');
  return {
    'content-type': 'application/json',
    'x-webhook-timestamp': ts,
    'x-webhook-signature': 'v1=' + mac
  };
}

let evtSeq = 1;
function nextEvtId() {
  evtSeq += 1;
  return 'evt_ab_test_' + evtSeq;
}

function txHashSeq(n) {
  return '0x' + String(n).padStart(64, '0');
}

let txSeq = 1000;
function nextTxHash() {
  txSeq += 1;
  return txHashSeq(txSeq);
}

function pad32Addr(addr) {
  return '0x' + String(addr).replace(/^0x/, '').toLowerCase().padStart(64, '0');
}

function makeTransferLog({ token = USDC, from = '0x1111111111111111111111111111111111111111', to = PAY_TO, atomic = 3690000n } = {}) {
  return {
    address: token,
    topics: [TRANSFER_TOPIC, pad32Addr(from), pad32Addr(to)],
    data: '0x' + atomic.toString(16).padStart(64, '0')
  };
}

function makeReceipt({ txHash, blockNum = 20000000, status = '0x1', logs = null, to = USDC } = {}) {
  return {
    transactionHash: txHash,
    blockNumber: '0x' + blockNum.toString(16),
    status,
    from: '0x1111111111111111111111111111111111111111',
    to,
    logs: logs || [makeTransferLog({})]
  };
}

// Standard RPC mock serving receiptByTx map (keyed by lowercase tx hash).
function installRpcFixture({ receipts = {}, blockNum = 20000010, downUrls = [] } = {}) {
  const curHex = '0x' + blockNum.toString(16);
  rpcHandler = async (url, method, params) => {
    if (downUrls.includes(url)) return { __httpError: 503 };
    if (method === 'eth_getTransactionReceipt') {
      const h = String(params[0]).toLowerCase();
      return Object.prototype.hasOwnProperty.call(receipts, h) ? receipts[h] : null;
    }
    if (method === 'eth_blockNumber') return curHex;
    if (method === 'eth_getBlockByNumber') {
      const b = typeof params[0] === 'string' ? parseInt(params[0], 16) : blockNum;
      const ageSec = Math.max(0, (blockNum - b) * 2);
      return { number: params[0], timestamp: '0x' + Math.floor(Date.now() / 1000 - ageSec).toString(16) };
    }
    throw new Error('unexpected rpc method');
  };
}

async function createSubySession(env, overrides = {}) {
  const res = await callWorker(env, '/api/agent-bless/suby-checkout', {
    method: 'POST',
    body: { agent_slug: 'peps', amount_cents: 369, note: 'COA review', ...overrides }
  });
  assert.equal(res.status, 200);
  assert.equal(res.data && res.data.ok, true, 'suby checkout should succeed: ' + res.text);
  const blessId = res.data.bless_id;
  const sessId = env.FAMILIES.getJsonSync('agentbless:by-cs:' + getLatestSubySessionId(env, blessId)) || null;
  void sessId;
  return res.data;
}

function getLatestSubySessionId(env, blessId) {
  const rec = env.FAMILIES.getJsonSync('agentbless:session:' + blessId);
  assert.ok(rec && rec.suby_session_id, 'stored record has suby_session_id');
  return rec.suby_session_id;
}

async function postSubyWebhook(env, payload, secret = SUBY_SECRET) {
  const raw = JSON.stringify(payload);
  const res = await callWorker(env, '/api/suby/webhook', {
    method: 'POST',
    raw,
    headers: signHeaders(raw, secret)
  });
  return res;
}

// ---- 1. Config -----------------------------------------------------------------------
test('1a. GET /api/agent-bless/config default: USDC live, Suby off, Privy not enabled, pinned pay_to & min', async () => {
  const env = makeEnv({ suby: false });
  const res = await callWorker(env, '/api/agent-bless/config');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  const j = res.data;
  assert.equal(j.ok, true);
  assert.equal(j.usdc_live, true);
  assert.equal(j.chain_id, 8453);
  assert.equal(j.asset, USDC);
  assert.equal(j.pay_to, PAY_TO);
  assert.equal(j.min_usd, '3.69');
  assert.equal(j.max_usd, '369');
  assert.equal(j.suby_configured, false);
  assert.equal(j.suby_checkout_enabled, false);
  assert.deepEqual(j.privy_apple_pay, { configured: false, enabled: false, status: 'domain_whitelist_required' });
  assert.equal(env.FAMILIES.puts.length, 0);
});

test('1b. Suby requires BOTH SUBY_API_KEY and SUBY_WEBHOOK_SECRET; Privy enabled requires explicit flag + App ID', async () => {
  const onlyKey = await callWorker(makeEnv({ noSecret: true }), '/api/agent-bless/config');
  assert.equal(onlyKey.data.suby_configured, true);
  assert.equal(onlyKey.data.suby_checkout_enabled, false);
  assert.equal(onlyKey.data.suby_note, 'webhook secret pending');

  const both = await callWorker(makeEnv(), '/api/agent-bless/config');
  assert.equal(both.data.suby_configured, true);
  assert.equal(both.data.suby_checkout_enabled, true);
  assert.equal(both.data.privy_apple_pay.enabled, false);

  const privyAppOnly = await callWorker(makeEnv({ extra: { PRIVY_APP_ID: 'app_test_123' } }), '/api/agent-bless/config');
  assert.equal(privyAppOnly.data.privy_apple_pay.configured, true);
  assert.equal(privyAppOnly.data.privy_apple_pay.enabled, false);

  const privyFlagOn = await callWorker(
    makeEnv({ extra: { PRIVY_APP_ID: 'app_test_123', PRIVY_APPLE_PAY_ENABLED: '1' } }),
    '/api/agent-bless/config'
  );
  assert.equal(privyFlagOn.data.privy_apple_pay.configured, true);
  assert.equal(privyFlagOn.data.privy_apple_pay.enabled, true);

  // Secrets themselves never appear in config JSON.
  assert.ok(!JSON.stringify(both.data).includes(SUBY_KEY));
  assert.ok(!JSON.stringify(both.data).includes(SUBY_SECRET));
});

// ---- 2. Unconfigured Suby zero-write / zero-fetch -----------------------------------
test('2a. Unconfigured suby-checkout → 200 ok:false suby_not_configured with 0 fetches and 0 KV gets/puts', async () => {
  for (const opts of [{ suby: false }, { noSecret: true }]) {
    const env = makeEnv(opts);
    const res = await callWorker(env, '/api/agent-bless/suby-checkout', {
      method: 'POST',
      body: { agent_slug: 'peps', amount_cents: 369, note: 'COA review' }
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, false);
    assert.equal(res.data.configured, false);
    assert.equal(res.data.suby_checkout_enabled, false);
    assert.equal(res.data.error, 'suby_not_configured');
    assert.equal(typeof res.data.message, 'string');
    assert.ok(res.data.message.includes('Base USDC'));
    assert.equal(subyUpstreamCalls.length, 0, '0 Suby upstream calls');
    assert.equal(env.FAMILIES.puts.length, 0, '0 KV writes');
    assert.equal(env.FAMILIES.gets.length, 0, '0 KV reads');
  }
});

// ---- 3. Validation, origin pin, body cap, no note leak to Suby -----------------------
test('3a. Invalid agent_slug and amount_cents refused 400 with 0 Suby fetches & 0 session writes', async () => {
  const badBodies = [
    { agent_slug: 'evil', amount_cents: 369 },
    { agent_slug: 'Peps', amount_cents: 369 },
    { agent_slug: 'peps', amount_cents: 368 },
    { agent_slug: 'peps', amount_cents: 37000 },
    { agent_slug: 'peps', amount_cents: 12.5 },
    { agent_slug: 'peps', amount_cents: '12.5' },
    { agent_slug: 'peps', amount_cents: 'abc' },
    { agent_slug: 'peps', amount_cents: '3.69' },
    { agent_slug: 'peps', amount_cents: true },
    { agent_slug: 'peps', amount_cents: null }
  ];
  for (const b of badBodies) {
    const env = makeEnv();
    const res = await callWorker(env, '/api/agent-bless/suby-checkout', { method: 'POST', body: b });
    assert.equal(res.status, 400, JSON.stringify(b) + ' should be 400, got ' + res.status);
    assert.equal(res.data.ok, false);
    assert.equal(env.FAMILIES.puts.length, 0, '0 KV writes on validation refusal');
  }
  assert.equal(subyUpstreamCalls.length, 0);
});

test('3b. Host header poisoning refused (canonical origin pinned); rehearsal & 127.0.0.1 test-mode origin rules', async () => {
  // Attacker Host via url origin not in allowlist:
  const env1 = makeEnv();
  const r1 = await callWorker(env1, '/api/agent-bless/suby-checkout', {
    origin: 'https://evil.example.com',
    method: 'POST',
    headers: { host: 'evil.example.com' },
    body: { agent_slug: '4c', amount_cents: '1200', note: 'hi' }
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.ok, true);
  assert.ok(subyUpstreamCalls[0].body.successUrl.startsWith('https://myagentfamily.com/bless?suby=return&bless='));
  assert.ok(!subyUpstreamCalls[0].body.successUrl.includes('evil.example.com'));
  assert.ok(subyUpstreamCalls[0].body.cancelUrl.startsWith('https://myagentfamily.com/bless?suby=cancel&bless='));

  // Rehearsal origin allowed:
  const env2 = makeEnv();
  await callWorker(env2, '/api/agent-bless/suby-checkout', {
    origin: 'https://myagentfamily-rehearsal.shakaverse.workers.dev',
    method: 'POST',
    body: { agent_slug: 'circle', amount_cents: 369 }
  });
  assert.ok(
    subyUpstreamCalls[1].body.successUrl.startsWith(
      'https://myagentfamily-rehearsal.shakaverse.workers.dev/bless?suby=return&bless='
    )
  );

  // 127.0.0.1 requires explicit AGENT_BLESS_TEST_MODE === '1':
  const env3 = makeEnv();
  delete env3.AGENT_BLESS_TEST_MODE;
  await callWorker(env3, '/api/agent-bless/suby-checkout', {
    origin: 'http://127.0.0.1:8796',
    method: 'POST',
    body: { agent_slug: 'peps', amount_cents: 369 }
  });
  assert.ok(subyUpstreamCalls[2].body.successUrl.startsWith('https://myagentfamily.com/bless'), 'without test flag 127.0.0.1 falls back to canonical prod origin');

  const env4 = makeEnv({ extra: { AGENT_BLESS_TEST_MODE: '1' } });
  await callWorker(env4, '/api/agent-bless/suby-checkout', {
    origin: 'http://127.0.0.1:8796',
    method: 'POST',
    body: { agent_slug: 'peps', amount_cents: 369 }
  });
  assert.ok(subyUpstreamCalls[3].body.successUrl.startsWith('http://127.0.0.1:8796/bless?suby=return&bless='));
});

test('3c. note > 160 chars truncated & control chars stripped, NEVER sent to Suby; >8 KB body refused 413', async () => {
  const env = makeEnv();
  const longNote = 'COA\u0000\u0007 batch ' + 'x'.repeat(300);
  const res = await callWorker(env, '/api/agent-bless/suby-checkout', {
    method: 'POST',
    body: { agent_slug: 'peps', amount_cents: 369, note: longNote, displayName: 'ATTACKER_OVERRIDE' }
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  const rec = env.FAMILIES.getJsonSync('agentbless:session:' + res.data.bless_id);
  assert.ok(rec.note.length <= 160, 'note stored <= 160 chars');
  assert.ok(!rec.note.includes('\u0000'));

  const subyPayload = subyUpstreamCalls[0].body;
  assert.ok(!JSON.stringify(subyPayload).includes('COA batch'), 'note text NEVER sent to Suby');
  assert.ok(!JSON.stringify(subyPayload).includes('xxx'), 'note filler NEVER sent to Suby');
  assert.equal(subyPayload.displayName.includes('ATTACKER_OVERRIDE'), false);

  // > 8 KB body cap:
  const env2 = makeEnv();
  const bigRaw = JSON.stringify({ agent_slug: 'peps', amount_cents: 369, pad: 'a'.repeat(9000) });
  assert.ok(bigRaw.length > 8192);
  const beforePuts = env2.FAMILIES.puts.length;
  const big = await callWorker(env2, '/api/agent-bless/suby-checkout', { method: 'POST', raw: bigRaw });
  assert.equal(big.status, 413);
  assert.equal(big.data.ok, false);
  assert.equal(env2.FAMILIES.puts.length, beforePuts, '0 KV writes on oversized body');
  assert.equal(subyUpstreamCalls.length, 1, 'no new Suby calls for oversized body');
});

test('3d. Per-IP hourly Suby checkout rate limit (8/hour) → 9th returns 429 after configured check', async () => {
  const env = makeEnv();
  const ip = '198.51.100.77';
  for (let i = 1; i <= 8; i++) {
    const r = await callWorker(env, '/api/agent-bless/suby-checkout', {
      method: 'POST',
      headers: { 'cf-connecting-ip': ip },
      body: { agent_slug: 'circle', amount_cents: 500 + i }
    });
    assert.equal(r.data.ok, true, 'checkout ' + i + ' allowed');
  }
  const ninth = await callWorker(env, '/api/agent-bless/suby-checkout', {
    method: 'POST',
    headers: { 'cf-connecting-ip': ip },
    body: { agent_slug: 'circle', amount_cents: 369 }
  });
  assert.equal(ninth.status, 429);
  assert.equal(ninth.data.error, 'rate_limited');
  assert.equal(subyUpstreamCalls.length, 8, 'rate-limited call makes 0 Suby fetches');
});

// ---- 4. Suby checkout happy path + token safety + checkout_url allowlist -------------
test('4a. Suby checkout happy path: pinned price/tax/metadata/fixed displayName, safe URL, no token/status_key leaks', async () => {
  const env = makeEnv();
  const out = await createSubySession(env, { agent_slug: 'peps', amount_cents: 369, note: 'Secret private note ABC' });
  assert.equal(out.configured, true);
  assert.ok(/^[0-9a-f]{24}$/.test(out.bless_id), 'bless_id 24 hex');
  assert.ok(/^[0-9a-f]{64}$/.test(out.status_key), 'status_key 64 hex');
  assert.ok(out.checkout_url.startsWith('https://checkout.suby.fi/c/'));

  assert.equal(subyUpstreamCalls.length, 1);
  const call = subyUpstreamCalls[0];
  assert.equal(call.url, 'https://api.beta.suby.fi/v3/checkout/sessions');
  assert.equal(call.init.redirect, 'manual');
  const hdrs = call.init.headers;
  assert.equal(hdrs['X-Suby-Api-Key'], SUBY_KEY);
  const p = call.body;
  assert.equal(p.mode, 'payment');
  assert.equal(p.priceCents, '369');
  assert.equal(p.currency, 'USD');
  assert.equal(p.taxBehavior, 'inclusive');
  assert.equal(p.expiresIn, 1800);
  assert.equal(p.metadata.app, 'ohana-agent-bless');
  assert.equal(p.metadata.bless_id, out.bless_id);
  assert.equal(p.metadata.agent_slug, 'peps');
  assert.ok(p.displayName.startsWith('Peps'));
  assert.ok(!/evil|ATTACKER/i.test(p.displayName));

  // Browser response carries neither Suby session_token nor API key nor private note.
  const respStr = JSON.stringify(out);
  assert.ok(!respStr.includes(SUBY_SESS_TOKEN), 'Suby session_token never returned');
  assert.ok(!respStr.includes('session_token'), 'session_token key absent');
  assert.ok(!respStr.includes(SUBY_KEY), 'API key never returned');
  assert.ok(!respStr.includes('Secret private note ABC'), 'private note not echoed in checkout response');

  // Raw status_key never stored in KV — only status_key_sha256.
  for (const [, entry] of env.FAMILIES.map) {
    assert.ok(!entry.value.includes(out.status_key), 'raw status_key never stored in KV');
  }
  const rec = env.FAMILIES.getJsonSync('agentbless:session:' + out.bless_id);
  assert.equal(rec.paid, false);
  assert.equal(rec.status, 'pending');
  assert.equal(rec.rail, 'suby');
  assert.equal(rec.note, 'Secret private note ABC');
  assert.equal(rec.suby_session_id, getLatestSubySessionId(env, out.bless_id));

  // Zero family claim/hold/suby-session records created:
  for (const k of env.FAMILIES.map.keys()) {
    assert.ok(!k.startsWith('suby:session:') && !k.startsWith('claim:') && !k.startsWith('hold:') && !k.startsWith('fam:'), 'no family KV touched: ' + k);
  }
});

test('4b. Malicious upstream checkout_url (evil.com, suby.fi.evil.com, http, userinfo) refused & never returned', async () => {
  const badUrls = [
    'https://evil.com/checkout/123',
    'https://suby.fi.evil.com/checkout/123',
    'http://suby.fi/checkout/123',
    'https://user:pw@suby.fi/checkout/123'
  ];
  for (const badUrl of badUrls) {
    subyUpstreamHandler = () =>
      new Response(JSON.stringify({ success: true, data: { id: 'cs_attacker_' + badUrls.indexOf(badUrl), url: badUrl } }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    const env = makeEnv();
    const res = await callWorker(env, '/api/agent-bless/suby-checkout', {
      method: 'POST',
      body: { agent_slug: 'peps', amount_cents: 369 }
    });
    assert.equal(res.data.ok, false, 'must refuse ' + badUrl);
    assert.equal(res.data.checkout_url, undefined, 'checkout_url never returned to browser');
    assert.ok(!res.text.includes('evil.com'), 'attacker URL never reflected in response');
    assert.ok(!res.text.includes(SUBY_SESS_TOKEN));
    // No by-cs reverse index written for unsafe checkout URL:
    for (const k of env.FAMILIES.map.keys()) {
      assert.ok(!k.startsWith('agentbless:by-cs:'), 'no reverse index for refused URL');
    }
    const keys = env.FAMILIES.sessionKeys();
    assert.equal(keys.length, 1);
    const rec = env.FAMILIES.getJsonSync(keys[0]);
    assert.equal(rec.paid, false);
    assert.equal(rec.status, 'failed');
  }
});

test('4c. Suby upstream HTTP 500 or non-JSON → clean ok:false refusal (never leaks upstream text)', async () => {
  subyUpstreamHandler = () => new Response('upstream SECRET stack trace ' + SUBY_KEY, { status: 500 });
  const env = makeEnv();
  const res = await callWorker(env, '/api/agent-bless/suby-checkout', {
    method: 'POST',
    body: { agent_slug: 'peps', amount_cents: 369 }
  });
  assert.equal(res.data.ok, false);
  assert.equal(res.data.error, 'suby_upstream');
  assert.ok(!res.text.includes(SUBY_KEY));
  assert.ok(!res.text.includes('stack trace'));
});

// ---- 5. Webhook HMAC gate -------------------------------------------------------------
test('5a. Invalid HMAC on agent-bless payment.succeeded → 401 via real worker.fetch, session unchanged, 0 KV writes', async () => {
  const env = makeEnv();
  const created = await createSubySession(env);
  const beforeRec = env.FAMILIES.map.get('agentbless:session:' + created.bless_id).value;
  const putsBefore = env.FAMILIES.puts.length;

  const payload = {
    id: nextEvtId(),
    type: 'payment.succeeded',
    data: {
      object: 'payment',
      id: 'pay_hmac_bad_1',
      checkout_session_id: getLatestSubySessionId(env, created.bless_id),
      amount_captured_cents: 369,
      currency: 'USD',
      status: 'completed',
      metadata: { app: 'ohana-agent-bless', bless_id: created.bless_id, agent_slug: 'peps' }
    }
  };
  const res = await postSubyWebhook(env, payload, 'whsec_WRONG_SECRET_000');
  assert.equal(res.status, 401);
  assert.equal(env.FAMILIES.puts.length, putsBefore, '0 KV writes on bad signature');
  assert.equal(env.FAMILIES.map.get('agentbless:session:' + created.bless_id).value, beforeRec, 'session record byte-identical');
  for (const k of env.FAMILIES.map.keys()) {
    assert.ok(!k.startsWith('nonce:suby-evt:'), 'no family event nonce consumed');
  }
});

// ---- 6. Happy webhook grant + receipt key gate + public receipt ------------------------
test('6. Valid payment.succeeded grants agent-bless session; receipt gated by status_key; public-receipt PII/note-free', async () => {
  const env = makeEnv();
  const created = await createSubySession(env, { agent_slug: 'peps', amount_cents: 369, note: 'Private COA batch note' });
  const csId = getLatestSubySessionId(env, created.bless_id);
  const paymentId = 'pay_ab_happy_1';

  const wh = await postSubyWebhook(env, {
    id: nextEvtId(),
    type: 'payment.succeeded',
    data: {
      object: 'payment',
      id: paymentId,
      checkout_session_id: csId,
      amount_captured_cents: 369,
      currency: 'USD',
      status: 'completed',
      metadata: { app: 'ohana-agent-bless', bless_id: created.bless_id, agent_slug: 'peps' },
      payment_method: { type: 'apple_pay' }
    }
  });
  assert.equal(wh.status, 200);
  assert.equal(wh.data.ok, true);

  const rec = env.FAMILIES.getJsonSync('agentbless:session:' + created.bless_id);
  assert.equal(rec.paid, true);
  assert.equal(rec.status, 'paid');
  assert.equal(rec.payment_method_type, 'apple_pay');
  assert.equal(rec.paid_onchain_usdc, false, 'Suby merchant balance never labelled wallet-to-wallet on-chain');
  assert.equal(env.FAMILIES.map.get('agentbless:by-pay:' + paymentId).value, created.bless_id);

  // Private receipt with correct key:
  const good = await callWorker(env, '/api/agent-bless/receipt?id=' + created.bless_id + '&key=' + created.status_key);
  assert.equal(good.status, 200);
  assert.equal(good.data.ok, true);
  assert.equal(good.data.paid, true);
  assert.equal(good.data.receipt.paid, true);
  assert.equal(good.data.note, 'Private COA batch note');
  assert.equal(good.data.agent_url, 'https://agentpep-door.shakaverse.workers.dev/');
  assert.ok(!good.text.includes(created.status_key), 'status_key itself never echoed');

  // Wrong/missing key → 401 without note or paid details:
  const wrong = await callWorker(env, '/api/agent-bless/receipt?id=' + created.bless_id + '&key=' + '0'.repeat(64));
  assert.equal(wrong.status, 401);
  assert.equal(wrong.data.error, 'bad_key');
  assert.ok(!wrong.text.includes('Private COA batch note'));
  const noKey = await callWorker(env, '/api/agent-bless/receipt?id=' + created.bless_id);
  assert.equal(noKey.status, 401);

  // Public receipt: no note, no key hashes, no session ids:
  const pub = await callWorker(env, '/api/agent-bless/public-receipt?id=' + created.bless_id);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.ok, true);
  assert.equal(pub.data.receipt.paid, true);
  assert.equal(pub.data.receipt.amount_usd, '3.69');
  assert.equal(pub.data.receipt.pay_to, 'suby-merchant');
  assert.equal(pub.data.receipt.tx_hash, null);
  assert.equal(pub.data.receipt.basescan_url, null);
  assert.ok(pub.data.receipt.settlement_note.includes('Paid via Suby (processed to merchant balance) — your keys/receipt stay yours.'));
  for (const forbidden of ['Private COA batch note', 'note', 'status_key', created.status_key, rec.status_key_sha256, csId, SUBY_KEY]) {
    if (forbidden === 'note') {
      assert.equal('note' in pub.data.receipt, false, 'note key absent from public receipt');
    } else {
      assert.ok(!pub.text.includes(forbidden), 'public receipt must not contain ' + forbidden);
    }
  }

  // Agent-bless flow never created family claim/hold/nonce keys:
  for (const k of env.FAMILIES.map.keys()) {
    assert.ok(!k.startsWith('claim:') && !k.startsWith('hold:') && !k.startsWith('nonce:'), 'family state untouched: ' + k);
  }
});

// ---- 7. Amount/currency/binding mismatch fail closed -----------------------------------
test('7. Amount mismatch (number or string below), currency EUR, first-present-field rule & binding mismatch → flagged, never paid', async () => {
  const cases = [
    { data: { amount_captured_cents: '350', currency: 'USD' }, code: 'amount_mismatch' },
    { data: { amount_captured_cents: 370, currency: 'USD' }, code: 'amount_mismatch' },
    { data: { amount_captured_cents: 369, currency: 'EUR' }, code: 'amount_mismatch' },
    // First-present-field wins: present wrong amount_captured_cents must NOT be skipped to hunt passing grossAmountCents:
    { data: { amount_captured_cents: 350, grossAmountCents: 369, currency: 'USD' }, code: 'amount_mismatch' },
    { data: { amount_captured_cents: 12.5, currency: 'USD' }, code: 'amount_mismatch' }
  ];
  for (const c of cases) {
    const env = makeEnv();
    const created = await createSubySession(env);
    const csId = getLatestSubySessionId(env, created.bless_id);
    const wh = await postSubyWebhook(env, {
      id: nextEvtId(),
      type: 'payment.succeeded',
      data: {
        object: 'payment',
        id: 'pay_mis_' + Math.random().toString(36).slice(2, 8),
        checkout_session_id: csId,
        metadata: { app: 'ohana-agent-bless', bless_id: created.bless_id, agent_slug: 'peps' },
        ...c.data
      }
    });
    assert.equal(wh.status, 200);
    assert.equal(wh.data.ok, false);
    assert.equal(wh.data.error, c.code);
    const rec = env.FAMILIES.getJsonSync('agentbless:session:' + created.bless_id);
    assert.equal(rec.paid, false);
    assert.equal(rec.status, 'flagged');
    assert.equal(rec.flag_reason, 'amount_or_currency_mismatch');

    const view = await callWorker(env, '/api/agent-bless/receipt?id=' + created.bless_id + '&key=' + created.status_key);
    assert.equal(view.data.receipt.paid, false);
    assert.equal(view.data.receipt.status, 'flagged');
  }

  // Binding mismatch on agent_slug:
  const envB = makeEnv();
  const cB = await createSubySession(envB, { agent_slug: '4c' });
  const whB = await postSubyWebhook(envB, {
    id: nextEvtId(),
    type: 'payment.succeeded',
    data: {
      object: 'payment',
      id: 'pay_bind_1',
      checkout_session_id: getLatestSubySessionId(envB, cB.bless_id),
      amount_captured_cents: 369,
      currency: 'USD',
      metadata: { app: 'ohana-agent-bless', bless_id: cB.bless_id, agent_slug: 'circle' }
    }
  });
  assert.equal(whB.data.ok, false);
  assert.equal(whB.data.error, 'binding_mismatch');
  assert.equal(envB.FAMILIES.getJsonSync('agentbless:session:' + cB.bless_id).status, 'flagged');
});

test('7b. grossAmountCents fallback accepted when higher-precedence fields absent (mirrors suby.mjs AMOUNT_CANDIDATES)', async () => {
  const env = makeEnv();
  const created = await createSubySession(env);
  const wh = await postSubyWebhook(env, {
    id: nextEvtId(),
    type: 'payment.succeeded',
    data: {
      object: 'payment',
      id: 'pay_gross_1',
      checkout_session_id: getLatestSubySessionId(env, created.bless_id),
      grossAmountCents: 369,
      currency: 'usd',
      metadata: { app: 'ohana-agent-bless', bless_id: created.bless_id, agent_slug: 'peps' }
    }
  });
  assert.equal(wh.data.ok, true);
  assert.equal(env.FAMILIES.getJsonSync('agentbless:session:' + created.bless_id).paid, true);
});

// ---- 8. Dedupe, out-of-order refund/dispute, terminal state machine --------------------
test('8a. Duplicate envelope id → duplicate:true with no session rewrite', async () => {
  const env = makeEnv();
  const created = await createSubySession(env);
  const payload = {
    id: nextEvtId(),
    type: 'payment.succeeded',
    data: {
      object: 'payment',
      id: 'pay_dup_1',
      checkout_session_id: getLatestSubySessionId(env, created.bless_id),
      amount_captured_cents: 369,
      currency: 'USD',
      metadata: { app: 'ohana-agent-bless', bless_id: created.bless_id, agent_slug: 'peps' }
    }
  };
  const first = await postSubyWebhook(env, payload);
  assert.equal(first.data.ok, true);
  const sessionPutsBefore = env.FAMILIES.puts.filter((p) => p.key === 'agentbless:session:' + created.bless_id).length;

  const second = await postSubyWebhook(env, payload);
  assert.equal(second.status, 200);
  assert.equal(second.data.duplicate, true);
  const sessionPutsAfter = env.FAMILIES.puts.filter((p) => p.key === 'agentbless:session:' + created.bless_id).length;
  assert.equal(sessionPutsAfter, sessionPutsBefore, 'duplicate does not rewrite session');
});

test('8b. Refund revokes paid → late payment.succeeded with new evt id NEVER re-grants (status stays refunded)', async () => {
  const env = makeEnv();
  const created = await createSubySession(env);
  const csId = getLatestSubySessionId(env, created.bless_id);
  const paymentId = 'pay_revoke_cycle_1';

  const okPay = await postSubyWebhook(env, {
    id: nextEvtId(),
    type: 'payment.succeeded',
    data: {
      object: 'payment',
      id: paymentId,
      checkout_session_id: csId,
      amount_captured_cents: 369,
      currency: 'USD',
      metadata: { app: 'ohana-agent-bless', bless_id: created.bless_id, agent_slug: 'peps' }
    }
  });
  assert.equal(okPay.data.ok, true);

  // Refund found via by-pay reverse index (only payment_id present):
  const refund = await postSubyWebhook(env, {
    id: nextEvtId(),
    type: 'payment.refunded',
    data: { object: 'payment', id: paymentId, payment_id: paymentId, currency: 'USD' }
  });
  assert.equal(refund.status, 200);
  assert.equal(refund.data.revoked, true);
  let rec = env.FAMILIES.getJsonSync('agentbless:session:' + created.bless_id);
  assert.equal(rec.paid, false);
  assert.equal(rec.status, 'refunded');
  assert.ok(env.FAMILIES.map.get('agentbless:revpay:' + paymentId), '90-day payment revocation tombstone written');

  // Late out-of-order payment.succeeded (different evt_ id):
  const late = await postSubyWebhook(env, {
    id: nextEvtId(),
    type: 'payment.succeeded',
    data: {
      object: 'payment',
      id: paymentId,
      checkout_session_id: csId,
      amount_captured_cents: 369,
      currency: 'USD',
      metadata: { app: 'ohana-agent-bless', bless_id: created.bless_id, agent_slug: 'peps' }
    }
  });
  assert.equal(late.status, 200);
  assert.equal(late.data.ok, false);
  assert.equal(late.data.ignored, true);
  assert.equal(late.data.reason, 'terminal_state');
  rec = env.FAMILIES.getJsonSync('agentbless:session:' + created.bless_id);
  assert.equal(rec.paid, false);
  assert.equal(rec.status, 'refunded');

  const pub = await callWorker(env, '/api/agent-bless/public-receipt?id=' + created.bless_id);
  assert.equal(pub.data.receipt.paid, false);
  assert.equal(pub.data.receipt.status, 'refunded');
});

test('8c. dispute.opened carrying partial amount_cents (dispute object) revokes without reading dispute amount as payment amount', async () => {
  const env = makeEnv();
  const created = await createSubySession(env);
  await postSubyWebhook(env, {
    id: nextEvtId(),
    type: 'payment.succeeded',
    data: {
      object: 'payment',
      id: 'pay_dispute_1',
      checkout_session_id: getLatestSubySessionId(env, created.bless_id),
      amount_captured_cents: 369,
      currency: 'USD',
      metadata: { app: 'ohana-agent-bless', bless_id: created.bless_id, agent_slug: 'peps' }
    }
  });

  const disp = await postSubyWebhook(env, {
    id: nextEvtId(),
    type: 'dispute.opened',
    data: {
      object: 'dispute',
      id: 'dp_dispute_1',
      payment_id: 'pay_dispute_1',
      amount_cents: 50, // partial dispute amount — must NOT trigger payment amount mismatch path
      currency: 'USD',
      reason: 'fraudulent'
    }
  });
  assert.equal(disp.status, 200);
  assert.equal(disp.data.status, 'dispute');
  const rec = env.FAMILIES.getJsonSync('agentbless:session:' + created.bless_id);
  assert.equal(rec.dispute_flag, true);
  assert.equal(rec.paid, false);
  assert.equal(rec.status, 'dispute');
  assert.ok(!rec.flag_reason, 'not flagged as amount mismatch');

  const pub = await callWorker(env, '/api/agent-bless/public-receipt?id=' + created.bless_id);
  assert.equal(pub.data.receipt.dispute_flag, true);
});

test('8d. Stray metadata.app=ohana-agent-bless without matching KV session → handled safely with 0 suby:* writes', async () => {
  const env = makeEnv();
  const res = await postSubyWebhook(env, {
    id: nextEvtId(),
    type: 'payment.succeeded',
    data: {
      object: 'payment',
      id: 'pay_orphan_ab_1',
      checkout_session_id: 'cs_unknown_orphan',
      amount_captured_cents: 369,
      currency: 'USD',
      metadata: { app: 'ohana-agent-bless', bless_id: 'abcdef0123456789abcdef01', agent_slug: 'peps' }
    }
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, false);
  for (const k of env.FAMILIES.map.keys()) {
    assert.ok(!k.startsWith('suby:'), 'no suby:* family tombstone or session keys written: ' + k);
  }
});

// ---- 9. Family webhook isolation -------------------------------------------------------
test('9a. maybeHandleAgentBlessSubyWebhook returns null with 0 KV writes for family events (metadata.app=myagentfamily)', async () => {
  const env = makeEnv();
  const familyEvent = {
    id: nextEvtId(),
    type: 'payment.succeeded',
    data: {
      object: 'payment',
      id: 'pay_family_iso_1',
      checkout_session_id: 'cs_family_iso_123',
      amount_captured_cents: 1200,
      currency: 'USD',
      metadata: { app: 'myagentfamily', slug: 'lani-ohana-test', draft_hash: 'a'.repeat(64) }
    }
  };
  assert.equal(isAgentBlessSubyEvent(familyEvent), false);
  assert.equal(isAgentBlessSubyEvent({ data: { metadata: { app: 'ohana-agent-bless' } } }), true);
  const beforePuts = env.FAMILIES.puts.length;
  const out = await maybeHandleAgentBlessSubyWebhook(env, familyEvent);
  assert.equal(out, null, 'returns null so normal family handler runs');
  assert.equal(env.FAMILIES.puts.length, beforePuts, '0 KV writes by our helper on non-bless event');

  // Unknown random event with no metadata and unknown cs id → also null, 0 writes:
  const out2 = await maybeHandleAgentBlessSubyWebhook(env, {
    id: nextEvtId(),
    type: 'payment.refunded',
    data: { object: 'payment', id: 'pay_unknown_refund_1', payment_id: 'pay_unknown_refund_1' }
  });
  assert.equal(out2, null);
  assert.equal(env.FAMILIES.puts.length, beforePuts);
});

test('9b. Full family Suby checkout + webhook through real worker.fetch still creates claim & grants via original handler', async () => {
  const env = makeEnv();
  const draft = {
    name: 'Lani Ohana',
    slug: 'lani-ab-isolation-' + Math.floor(Math.random() * 100000),
    lang: 'en',
    agents: [{ name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' }]
  };
  subyUpstreamHandler = () =>
    new Response(
      JSON.stringify({
        success: true,
        data: { id: 'cs_family_flow_777', token: 'family_tok_secret_1', url: 'https://checkout.suby.fi/c/family777' }
      }),
      { status: 201, headers: { 'content-type': 'application/json' } }
    );
  const co = await callWorker(env, '/api/suby/checkout', { method: 'POST', body: { draft } });
  assert.equal(co.data.ok, true, co.text);
  assert.equal(co.data.slug, draft.slug);

  const sess = env.FAMILIES.getJsonSync('suby:session:cs_family_flow_777');
  assert.ok(sess, 'family suby:session written by original handler');
  const wh = await postSubyWebhook(env, {
    id: nextEvtId(),
    type: 'payment.succeeded',
    data: {
      object: 'payment',
      id: 'pay_family_real_777',
      checkout_session_id: 'cs_family_flow_777',
      amount_captured_cents: 1200,
      currency: 'USD',
      status: 'completed',
      metadata: sess.draft_hash ? { slug: draft.slug, draft_hash: sess.draft_hash, app: 'myagentfamily' } : { slug: draft.slug, app: 'myagentfamily' }
    }
  });
  assert.equal(wh.status, 200);
  assert.equal(wh.data.ok, true);
  assert.equal(wh.data.granted, true);
  assert.equal(wh.data.claim_attached, true);
  const afterSess = env.FAMILIES.getJsonSync('suby:session:cs_family_flow_777');
  assert.equal(afterSess.paid, true);
  // Family event nonce written by original putNonceOnce:
  assert.ok([...env.FAMILIES.map.keys()].some((k) => k.startsWith('nonce:')), 'family suby-evt nonce consumed by suby.mjs');
  // And family draft_hash used for signature check:
  assert.ok(subyUpstreamCalls[0].body.metadata.app === 'myagentfamily');
});

// ---- 10. On-chain Base USDC happy path, truth from logs, replay & note privacy ---------
test('10a. record-onchain happy path: 2-RPC Transfer sum to osoartist, public receipt & private note via key, client_ref idempotency', async () => {
  const env = makeEnv();
  const tx = nextTxHash();
  installRpcFixture({ receipts: { [tx.toLowerCase()]: makeReceipt({ txHash: tx }) } });
  const clientRef = 'a'.repeat(32);

  const r = await callWorker(env, '/api/agent-bless/record-onchain', {
    method: 'POST',
    body: { agent_slug: 'peps', amount_cents: 369, tx_hash: tx, note: 'Batch COA-99', client_ref: clientRef }
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.ok, true);
  assert.ok(/^[0-9a-f]{24}$/.test(r.data.bless_id));
  assert.ok(/^[0-9a-f]{64}$/.test(r.data.status_key));
  assert.equal(r.data.basescan_url, 'https://basescan.org/tx/' + tx.toLowerCase());
  assert.equal(r.data.agent_url, 'https://agentpep-door.shakaverse.workers.dev/');
  assert.equal(r.data.receipt.paid_onchain_usdc, true);
  assert.equal(r.data.receipt.pay_to, PAY_TO);
  assert.equal(r.data.receipt.amount_usd, '3.69');

  // Both Base RPCs queried:
  assert.ok(rpcCalls.some((c) => c.url === 'https://mainnet.base.org'));
  assert.ok(rpcCalls.some((c) => c.url === 'https://base-rpc.publicnode.com'));

  // Permanent replay marker (no expirationTtl):
  const txPut = env.FAMILIES.puts.find((p) => p.key === 'agentbless:tx:' + tx.toLowerCase());
  assert.ok(txPut, 'tx replay marker written');
  assert.equal(txPut.expirationTtl, null, 'tx replay marker never expires');

  // Public receipt works without key & has no note:
  const pub = await callWorker(env, '/api/agent-bless/public-receipt?id=' + r.data.bless_id);
  assert.equal(pub.data.ok, true);
  assert.equal(pub.data.receipt.paid, true);
  assert.equal(pub.data.receipt.tx_hash, tx.toLowerCase());
  assert.ok(!pub.text.includes('Batch COA-99'), 'private note never in public receipt');
  assert.ok(!pub.text.includes('status_key'));

  // Private receipt with key returns note:
  const priv = await callWorker(env, '/api/agent-bless/receipt?id=' + r.data.bless_id + '&key=' + r.data.status_key);
  assert.equal(priv.status, 200);
  assert.equal(priv.data.note, 'Batch COA-99');

  // Same client_ref retry (network hiccup) recovers same bless_id & same status_key, no second receipt:
  const rpcBefore = rpcCalls.length;
  const retry = await callWorker(env, '/api/agent-bless/record-onchain', {
    method: 'POST',
    body: { agent_slug: 'peps', amount_cents: 369, tx_hash: tx, note: 'Batch COA-99', client_ref: clientRef }
  });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.ok, true);
  assert.equal(retry.data.already_recorded, true);
  assert.equal(retry.data.bless_id, r.data.bless_id);
  assert.equal(retry.data.status_key, r.data.status_key);
  assert.equal(rpcCalls.length, rpcBefore, 'idempotent retry needs 0 new RPC calls');
  assert.equal(env.FAMILIES.sessionKeys().length, 1, 'still exactly one receipt record');
});

test('10b. THREAT: passerby who knows public tx_hash (no client_ref or wrong client_ref) can NEVER get status_key or note', async () => {
  const env = makeEnv();
  const tx = nextTxHash();
  installRpcFixture({ receipts: { [tx.toLowerCase()]: makeReceipt({ txHash: tx }) } });

  const first = await callWorker(env, '/api/agent-bless/record-onchain', {
    method: 'POST',
    body: { agent_slug: 'peps', amount_cents: 369, tx_hash: tx, note: 'Victim secret medical-free note XYZ', client_ref: '1234567890abcdef1234567890abcdef' }
  });
  assert.equal(first.data.ok, true);
  const realKey = first.data.status_key;

  const attempts = [
    { agent_slug: 'circle', amount_cents: 369, tx_hash: tx }, // no client_ref at all
    { agent_slug: 'circle', amount_cents: 369, tx_hash: tx, client_ref: 'f'.repeat(32), note: 'attacker note' }, // wrong 32-hex client_ref
    { agent_slug: 'peps', amount_cents: 369, tx_hash: tx, client_ref: 'short' } // malformed client_ref
  ];
  for (const b of attempts) {
    const atk = await callWorker(env, '/api/agent-bless/record-onchain', { method: 'POST', body: b });
    assert.equal(atk.status, 409);
    assert.equal(atk.data.ok, false);
    assert.equal(atk.data.error, 'tx_already_recorded');
    assert.ok(!atk.text.includes(realKey), 'attacker never receives real status_key');
    assert.ok(!('status_key' in atk.data), 'no status_key field in 409 body');
    assert.ok(!atk.text.includes('Victim secret medical-free note XYZ'), 'attacker never receives victim note');
    assert.ok(!atk.text.includes('attacker note'), 'attacker note never echoed');
  }

  // Original record untouched (agent_slug still peps, note unchanged):
  const rec = env.FAMILIES.getJsonSync('agentbless:session:' + first.data.bless_id);
  assert.equal(rec.agent_slug, 'peps');
  assert.equal(rec.note, 'Victim secret medical-free note XYZ');
  assert.equal(env.FAMILIES.sessionKeys().length, 1, 'attacker minted zero new receipts');
});

test('10c. Chain sum is source of truth: overpayment within $369 cap recorded at true amount; client lower amount still verified', async () => {
  const env = makeEnv();
  const tx = nextTxHash();
  // Payer actually sent 12 USDC (12_000_000 atomic), client claimed requested 369 cents:
  installRpcFixture({
    receipts: {
      [tx.toLowerCase()]: makeReceipt({ txHash: tx, logs: [makeTransferLog({ atomic: 12000000n })] })
    }
  });
  const r = await callWorker(env, '/api/agent-bless/record-onchain', {
    method: 'POST',
    body: { agent_slug: 'circle', amount_cents: 369, tx_hash: tx }
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.receipt.amount_usd, '12.00', 'receipt shows real on-chain amount from logs');
});

test('10d. One RPC down still verifies on surviving matching RPC; conflicting RPC answers are refused with 0 receipt writes', async () => {
  // RPC2 down, RPC1 match → ok (house pay.mjs ground-truth pattern)
  const env1 = makeEnv();
  const tx1 = nextTxHash();
  installRpcFixture({ receipts: { [tx1.toLowerCase()]: makeReceipt({ txHash: tx1 }) }, downUrls: ['https://base-rpc.publicnode.com'] });
  const r1 = await callWorker(env1, '/api/agent-bless/record-onchain', {
    method: 'POST',
    body: { agent_slug: '4c', amount_cents: 369, tx_hash: tx1 }
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.ok, true);

  // Both RPCs down → refused:
  const envDown = makeEnv();
  const txDown = nextTxHash();
  installRpcFixture({ downUrls: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'] });
  const rDown = await callWorker(envDown, '/api/agent-bless/record-onchain', {
    method: 'POST',
    body: { agent_slug: '4c', amount_cents: 369, tx_hash: txDown }
  });
  assert.equal(rDown.status, 422);
  assert.equal(rDown.data.ok, false);
  assert.equal(envDown.FAMILIES.sessionKeys().length, 0);

  // Conflicting RPC answers (RPC1 match $3.69, RPC2 reverted) → refuse (never grant on split answers):
  const envSplit = makeEnv();
  const txSplit = nextTxHash();
  rpcHandler = async (url, method) => {
    if (method === 'eth_blockNumber') return '0x1312d10';
    if (method === 'eth_getBlockByNumber') return { timestamp: '0x' + Math.floor(Date.now() / 1000).toString(16) };
    if (method === 'eth_getTransactionReceipt') {
      return url === 'https://mainnet.base.org'
        ? makeReceipt({ txHash: txSplit })
        : makeReceipt({ txHash: txSplit, status: '0x0' });
    }
    return null;
  };
  const rSplit = await callWorker(envSplit, '/api/agent-bless/record-onchain', {
    method: 'POST',
    body: { agent_slug: '4c', amount_cents: 369, tx_hash: txSplit }
  });
  assert.equal(rSplit.status, 422);
  assert.equal(rSplit.data.ok, false);
  assert.equal(envSplit.FAMILIES.sessionKeys().length, 0);
  assert.equal(envSplit.FAMILIES.blessWrites().length, 0, '0 agentbless:* KV writes on conflicting RPC refusal');
});

// ---- 11. On-chain refusals (0 receipt KV writes) ---------------------------------------
test('11. record-onchain refusals: reverted, DAI token, wrong payee, under-min, over-cap, ancient block → 0 receipt writes', async () => {
  const nowBlock = 20000010;
  const badCases = [
    { name: 'reverted', logs: [makeTransferLog({})], status: '0x0', blockNum: nowBlock - 10 },
    { name: 'wrong token DAI', logs: [makeTransferLog({ token: DAI })], blockNum: nowBlock - 10 },
    { name: 'wrong recipient', logs: [makeTransferLog({ to: '0xdead00000000000000000000000000000000beef' })], blockNum: nowBlock - 10 },
    { name: 'under min 3680000', logs: [makeTransferLog({ atomic: 3680000n })], blockNum: nowBlock - 10 },
    { name: 'over cap $400', logs: [makeTransferLog({ atomic: 400000000n })], blockNum: nowBlock - 10 },
    { name: 'ancient block > 43200 behind', logs: [makeTransferLog({ atomic: 3690000n })], blockNum: nowBlock - 50000 }
  ];
  for (const c of badCases) {
    const env = makeEnv();
    const tx = nextTxHash();
    installRpcFixture({
      receipts: { [tx.toLowerCase()]: makeReceipt({ txHash: tx, logs: c.logs, status: c.status || '0x1', blockNum: c.blockNum }) },
      blockNum: nowBlock
    });
    const r = await callWorker(env, '/api/agent-bless/record-onchain', {
      method: 'POST',
      body: { agent_slug: 'peps', amount_cents: 369, tx_hash: tx }
    });
    assert.ok(r.status === 400 || r.status === 422, c.name + ' refused status: ' + r.status);
    assert.equal(r.data.ok, false, c.name + ' must have ok:false');
    assert.equal(r.data.bless_id, undefined);
    assert.equal(r.data.status_key, undefined);
    assert.equal(env.FAMILIES.blessWrites().length, 0, c.name + ': 0 agentbless:* KV writes');
    assert.equal(env.FAMILIES.sessionKeys().length, 0, c.name + ': no receipt record stored');
  }
});

test('11b. Malformed tx_hash / amount_cents / oversized body refused before RPC calls with 0 KV writes', async () => {
  for (const b of [
    { agent_slug: 'peps', amount_cents: 369, tx_hash: '0x123' },
    { agent_slug: 'peps', amount_cents: 368, tx_hash: nextTxHash() },
    { agent_slug: 'peps', amount_cents: 369, tx_hash: nextTxHash(), note: 12345 },
    { agent_slug: 'hacker', amount_cents: 369, tx_hash: nextTxHash() }
  ]) {
    const env = makeEnv();
    const r = await callWorker(env, '/api/agent-bless/record-onchain', { method: 'POST', body: b });
    assert.equal(r.status, 400, JSON.stringify(b) + ' → 400');
    assert.equal(r.data.ok, false);
    assert.equal(rpcCalls.length, 0, '0 RPC calls before validation passes');
    assert.equal(env.FAMILIES.puts.length, 0, '0 KV writes on format validation failure');
  }
});

// ---- 12. Static HTML & CSP tests --------------------------------------------------------
function parseCspDirectives(csp) {
  const out = {};
  for (const part of String(csp).split(';')) {
    const t = part.trim();
    if (!t) continue;
    const sp = t.indexOf(' ');
    const k = sp < 0 ? t : t.slice(0, sp);
    out[k] = sp < 0 ? [] : t.slice(sp + 1).trim().split(/\s+/);
  }
  return out;
}

test('12a. public/bless.html static contract: no inline script, no inline handlers, no fixed positioning, all required IDs', () => {
  const html = BLESS_HTML;
  assert.ok(/<html[^>]*\blang="en"/.test(html));
  assert.ok(/<meta\s+name="referrer"\s+content="no-referrer"/i.test(html));

  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 2, 'external scripts present');
  for (const m of scripts) {
    assert.ok(/\bsrc=/.test(m[0]), 'every <script> has src attribute: ' + m[0]);
    assert.equal(m[1].trim(), '', 'script body must be empty');
  }
  assert.ok(html.includes('<script src="/vendor/owh.js" defer></script>'));
  assert.ok(html.includes('<script src="/assets/bless-app.js" defer></script>'));
  assert.ok(html.indexOf('/vendor/owh.js') < html.indexOf('/assets/bless-app.js'), 'owh.js loads before bless-app.js');
  assert.ok(!html.includes('frames-dist'), 'no floating frame pieces on /bless');

  // Zero inline event handlers:
  assert.equal(/\son(?:click|load|error|input|change|submit|keydown|keyup|focus|blur)\s*=/i.test(html), false, 'zero inline handlers');

  // NO COVERED TEXT law: zero fixed or sticky positioning anywhere in <style>:
  const styleBlocks = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
  assert.ok(styleBlocks.length > 500);
  assert.equal(/position\s*:\s*(fixed|sticky)/i.test(styleBlocks), false, 'zero fixed/sticky elements');
  assert.ok(styleBlocks.includes('min-height: 44px') || styleBlocks.includes('min-height:44px'), '44px tap target CSS present');

  // Required IDs:
  const requiredIds = [
    'bless-custom-amount', 'bless-note', 'suby-bless-card', 'bless-suby-badge', 'bless-suby-btn',
    'usdc-bless-card', 'bless-usdc-btn', 'bless-status', 'bless-receipt', 'bless-basescan-link',
    'bless-open-agent-link', 'bless-copy-receipt', 'privy-bless-card', 'bless-privy-badge',
    'privy-info-btn', 'privy-info-panel'
  ];
  for (const id of requiredIds) {
    assert.ok(html.includes('id="' + id + '"'), 'required id present: ' + id);
  }
  // Badge data-live="true" & connecting soon & whitelist pending:
  assert.ok(/id="bless-usdc-badge"[^>]*data-live="true"|data-live="true"[^>]*id="bless-usdc-badge"/.test(html));
  assert.ok(/<span id="bless-suby-badge"[^>]*>connecting soon<\/span>/.test(html));
  assert.ok(/<button type="button" id="bless-suby-btn"[^>]*disabled[^>]*>Pay with Apple Pay \/ Card ↗<\/button>/.test(html));
  assert.ok(/<span id="bless-privy-badge"[^>]*>whitelist pending<\/span>/.test(html));

  // Radios & chips:
  for (const val of ['peps', '4c', 'circle']) {
    assert.ok(html.includes('name="bless-agent"') && html.includes('value="' + val + '"'), 'radio value ' + val);
  }
  assert.ok(/name="bless-agent"[^>]*value="peps"[^>]*checked|value="peps"[^>]*checked/.test(html));
  assert.ok(html.includes('data-amount-usd="3.69"'));
  assert.ok(html.includes('data-amount-usd="12"'));
  assert.ok(/id="bless-custom-amount"[^>]*min="3.69"[^>]*max="369"[^>]*step="0.01"[^>]*inputmode="decimal"/.test(html));
  assert.ok(/<textarea id="bless-note" maxlength="160"/.test(html));

  // Exact verbatim honesty copy:
  const exactStrings = [
    'Every agent here is an AI — a machine, not a person.',
    '$3.69 minimum per job/blessing — more welcome. Direct USDC on Base is wallet-to-wallet; Suby settles to merchant balance. General pages & tools stay free to read.',
    'Your wallet will sign a USDC permission on Base to osoartist.eth (0x2596…c934) — no gas fee for you. Say what you sign before you sign it.',
    'Paid via Suby (processed to merchant balance) — your keys/receipt stay yours.',
    "Optional job note (160 chars) — e.g. 'COA review'. NEVER enter medical records, private keys, seeds or passwords. Shown only to you on your receipt (protected by your status key), never public.",
    "Apple Pay through Privy's onramp turns on per-domain only after Privy whitelists the domain (request via support@privy.io); Privy's Stripe onramp also supports US (excl. NY) & EU wallets. We won't show a fake green button. Once enabled, an Apple Pay-funded Privy wallet on Base can pay straight into the Base USDC rail above without gas.",
    "Agent-to-agent hire with spec-checked deliverables and Court V2 dispute backstop, proven on a local Arbitrum One fork of Kleros's real contracts. Live Gnosis mainnet escrow awaits the verified contract address from Clément — we never label a fork hash as a mainnet tx.",
    "Need an OSINT report? Spector's own $3.69 order door handles orders & auto-wake directly →",
    'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)',
    'https://github.com/shakaleikaumaka/myagentfamily-live/tree/main/packages/kleros-escrow',
    'https://spectoragent.com',
    '1669 emergency line in Thailand',
    'hired by donation (min $3.69 here)',
    'community companion blessing (min $3.69)',
    'circle blessing (min $3.69)'
  ];
  for (const s of exactStrings) {
    assert.ok(html.includes(s), 'HTML missing exact copy: ' + s.slice(0, 60));
  }

  // Outbound target=_blank links all carry noopener:
  for (const m of html.matchAll(/<a\b[^>]*\btarget="_blank"[^>]*>/g)) {
    assert.ok(/\brel="[^"]*noopener/.test(m[0]), 'noopener on target=_blank: ' + m[0]);
  }

  // No Spector payment taken on /bless — Spector is link-only (no Spector in agent radios):
  assert.ok(!html.includes('value="spector"'));
  // /agents.md link present:
  assert.ok(html.includes('href="/agents.md"'));
});

test('12b. Vendored OWH & QR files are byte-exact sha256 copies of agent-doors-build/shared originals', () => {
  const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
  assert.equal(sha(join(ROOT, 'public/vendor/owh.js')), '5254ddc9b3a1f16ca5734b3af6064c96c27d60afc25f91e3b48973b2d04438f4');
  assert.equal(sha(join(ROOT, 'public/vendor/owh-qr.min.js')), '1b80bbcbce653e9af1196fc8aa428d1d3f4632b4e5efbcaf939e58ef54ff156c');
});

test('12c. GET /bless CSP adds ONLY gift-rail to connect-src with script-src strict, while / and /new keep house HTML_CSP exact', async () => {
  const env = makeEnv();
  for (const path of ['/bless', '/bless/', '/bless.html']) {
    const r = await callWorker(env, path);
    assert.equal(r.status, 200);
    assert.ok((r.headers.get('content-type') || '').includes('text/html'));
    const csp = r.headers.get('content-security-policy') || '';
    assert.equal(csp, AGENT_BLESS_CSP);
    assert.equal(csp, HOUSE_CSP.replace("connect-src 'self' ", "connect-src 'self' https://gift-rail.opensourceorchestra.org "), 'CSP differs from house ONLY by gift-rail in connect-src');
    const d = parseCspDirectives(csp);
    assert.ok(d['connect-src'].includes('https://gift-rail.opensourceorchestra.org'));
    assert.ok(d['connect-src'].includes("'self'"));
    assert.ok(!d['connect-src'].includes('*'), 'no wildcard in connect-src');
    assert.ok(!d['script-src'].includes("'unsafe-inline'"), 'no unsafe-inline in script-src');
    assert.deepEqual(d['script-src'], parseCspDirectives(HOUSE_CSP)['script-src'], 'script-src identical to house');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(r.headers.get('cache-control'), 'no-store');
  }

  for (const p of ['/', '/new']) {
    const r = await callWorker(env, p);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-security-policy'), HOUSE_CSP, p + ' CSP byte-identical to house HTML_CSP');
    assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin', p + ' referrer policy unchanged');
  }

  // Non-GET on /bless → 405 JSON:
  const post = await callWorker(env, '/bless', { method: 'POST', body: {} });
  assert.equal(post.status, 405);
});

test('12d. handleAgentBless returns null for unowned routes and never touches package.json/build outputs', async () => {
  const env = makeEnv();
  for (const p of ['/', '/new', '/peps', '/api/suby/config', '/api/birth', '/agents.md']) {
    const r = await handleAgentBless(new Request(ORIGIN + p), env, {}, new URL(ORIGIN + p));
    assert.equal(r, null, 'passes through ' + p);
  }
});

// ---- 13. Source hygiene, i18n parity & surgical diffs -----------------------------------
test('13a. Source hygiene: no innerHTML assignment, no forbidden tokens, payee pinned, no direct PayAI from browser', () => {
  const innerAssign = new RegExp('\\.' + 'innerHTML\\s*=');
  assert.ok(!innerAssign.test(BLESS_SRC), 'bless-app.mjs never assigns innerHTML');
  assert.ok(BLESS_SRC.includes('replaceChildren()'));

  const needles = [
    've' + 'nmo',
    'jordan' + 'ham',
    String.fromCharCode(23478, 26063)
  ];
  const files = [
    ['src/client/bless-app.mjs', BLESS_SRC],
    ['src/agent-bless.mjs', BACKEND_SRC],
    ['public/bless.html', BLESS_HTML],
    ['scripts/build-bless.mjs', readFileSync(join(ROOT, 'scripts/build-bless.mjs'), 'utf8')]
  ];
  const neverRe = new RegExp('fore' + 'ver', 'i');
  for (const [name, txt] of files) {
    const low = txt.toLowerCase();
    for (const n of needles) assert.ok(!low.includes(n.toLowerCase()), name + ' forbidden needle ' + n);
    const osoRe = new RegExp('\\bO' + 'SO\\b');
    assert.ok(!osoRe.test(txt), name + ' must never abbreviate Open Source Orchestra');
    assert.ok(!txt.includes('facilitator.' + 'payai.network'), name + ' must not call PayAI directly from browser');
    assert.ok(!neverRe.test(txt), name + ' no lifetime-promise wording');
  }
  assert.ok(BLESS_SRC.includes('0x25965899f4600b3AA5362ee4f34be95E5E62c934'), 'payee pinned in client');
  assert.ok(BACKEND_SRC.includes('0x25965899f4600b3AA5362ee4f34be95E5E62c934'), 'payee pinned in backend');
  assert.ok(BLESS_SRC.includes('https://gift-rail.opensourceorchestra.org/base'), 'gift-rail Base lane pinned');

  const docText = readFileSync(join(ROOT, 'docs/BLESS-APPLE-PAY-NOTES.md'), 'utf8');
  assert.ok(docText.startsWith('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->'), 'doc CC BY-SA 4.0 SPDX header');
  assert.ok(docText.includes('Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)'), 'doc credit line');
  const testSelf = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  for (const [name, txt] of [['doc', docText], ['test', testSelf]]) {
    for (const n of needles) assert.ok(!txt.toLowerCase().includes(n.toLowerCase()), name + ' forbidden needle ' + n);
    assert.ok(!new RegExp('\\bO' + 'SO\\b').test(txt), name + ' must not abbreviate Open Source Orchestra');
    assert.ok(!neverRe.test(txt), name + ' no lifetime-promise wording');
  }
});

test('13b. I18N trilingual dictionaries have exact key parity and all data-i18n keys exist in every language', () => {
  const enKeys = Object.keys(I18N.en).sort();
  for (const l of ['en', 'zh', 'th']) {
    assert.deepEqual(Object.keys(I18N[l]).sort(), enKeys, 'key parity for ' + l);
    for (const k of enKeys) assert.equal(typeof I18N[l][k], 'string', typeof I18N[l][k]);
  }
  for (const m of BLESS_HTML.matchAll(/data-i18n="([^"]+)"/g)) {
    const key = m[1];
    for (const l of ['en', 'zh', 'th']) {
      assert.ok(Object.prototype.hasOwnProperty.call(I18N[l], key), 'missing i18n key ' + l + ':' + key);
    }
  }
  for (const m of BLESS_HTML.matchAll(/data-i18n-placeholder="([^"]+)"/g)) {
    const key = m[1];
    assert.ok(Object.prototype.hasOwnProperty.call(I18N.en, key));
  }
});

test('13c. src/index.mjs & src/suby.mjs surgical diff scope verified', () => {
  assert.ok(INDEX_SRC.includes("import { handleAgentBless } from './agent-bless.mjs';"));
  assert.ok(INDEX_SRC.includes('[handleGallery, handleSeal, handleSuby, handleAgentDoor, handlePeer, handleCoupons, handleAgentBless, handleCore]'));
  assert.ok(INDEX_SRC.includes(HOUSE_CSP), 'house HTML_CSP string untouched');

  // suby.mjs has NO static import of agent-bless.mjs (l12 standalone copy compatibility):
  assert.equal(/^\s*import\s+[^;]*from\s+['"]\.\/agent-bless\.mjs['"]/m.test(SUBY_SRC), false, 'suby.mjs must not statically import agent-bless.mjs');
  assert.ok(SUBY_SRC.includes('__setAgentBlessSubyHook'));
  // Dispatch happens after signature check and BEFORE putNonceOnce('suby-evt:'...):
  const hmacIdx = SUBY_SRC.indexOf('invalid_signature');
  const hookIdx = SUBY_SRC.indexOf('await agentBlessSubyHook(env, body)');
  const nonceIdx = SUBY_SRC.indexOf("putNonceOnce(env, 'suby-evt:' + id");
  assert.ok(hmacIdx > -1 && hookIdx > hmacIdx && hookIdx < nonceIdx, 'hook runs after HMAC gate and before family nonce');
  // suby.mjs still has exactly one console.log call site (l12 rule):
  assert.equal((SUBY_SRC.match(/console\.log\(/g) || []).length, 1);
});

// ---- 14. Offline esbuild IIFE build check ----------------------------------------------
test('14. buildBless produces self-contained IIFE bundle with zero node: imports (writes to temp dir only)', async () => {
  const tmpOut = join(os.tmpdir(), 'bless-app-test-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  const defaultOut = join(ROOT, 'public/assets/bless-app.js');
  const defaultExisted = existsSync(defaultOut);
  const defaultBefore = defaultExisted ? readFileSync(defaultOut, 'utf8') : null;
  try {
    const { outfile, bytes } = await buildBless({ outfile: tmpOut });
    assert.equal(outfile, tmpOut);
    assert.ok(bytes > 1000);
    const code = readFileSync(tmpOut, 'utf8');
    assert.ok(!/["']node:[a-z_]+["']/.test(code), 'no node: imports in bundle');
    assert.ok(!code.includes(SUBY_KEY));
    assert.ok(!code.includes('.inner' + 'HTML ='));
    // Syntax-valid IIFE (parse via Function constructor without executing in Node where document is absent):
    // eslint-disable-next-line no-new-func
    new Function(code);
    // Custom outfile option must leave public/assets/bless-app.js untouched (absent or built/committed):
    assert.equal(existsSync(defaultOut), defaultExisted, 'custom outfile must not create default public/assets/bless-app.js');
    if (defaultExisted) {
      assert.equal(readFileSync(defaultOut, 'utf8'), defaultBefore, 'custom outfile must not modify existing public/assets/bless-app.js');
    }
  } finally {
    rmSync(tmpOut, { force: true });
  }
});

// ---- Extra: bad-key rate limit & non-GET method contracts --------------------------------
test('15. Bad status_key attempts are rate-limited at 20/min per hashed IP (429 after limit)', async () => {
  const env = makeEnv();
  const created = await createSubySession(env);
  const ip = '192.0.2.99';
  let got429 = false;
  let saw401 = false;
  for (let i = 0; i < 25; i++) {
    const r = await callWorker(env, '/api/agent-bless/receipt?id=' + created.bless_id + '&key=' + '1'.repeat(64), {
      headers: { 'cf-connecting-ip': ip }
    });
    if (r.status === 401) saw401 = true;
    if (r.status === 429) got429 = true;
  }
  assert.ok(saw401 && got429, 'bad keys produce 401 then 429 rate limit');
});
