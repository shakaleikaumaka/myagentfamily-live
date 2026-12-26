// SPDX-License-Identifier: GPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleCore, getPaymentConfig } from '../src/api-core.mjs';
import workerRouter from '../src/index.mjs';
import { createClaim, saveFamily, slugState, getFamily } from '../src/kv.mjs';
import {
  validateDraft,
  computeOwnerBind,
  computeDraftHash,
  claimMessage,
  plainTransferMessage,
  formatOwnerPub,
  bytesToHex,
  escapeHtml,
  CREDIT_LINE,
  KEPT_ONCE_LINE
} from '../src/shared.mjs';

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAY_TO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
const FROM_ADDR = '0x1111111111111111111111111111111111111111';
const SIG = '0x' + 'ab'.repeat(65);
const MACHINE_LINE = 'I am a machine — an AI agent, not a person.';
const neverKeepRegex = new RegExp(['for', 'ever'].join(''), 'i');
const forbiddenBrandRegex = new RegExp([['Ven', 'mo'].join(''), ['jordan', 'ham'].join('')].join('|'), 'i');

function makeFakeKV() {
  const store = new Map();
  return {
    store,
    failGets: false,
    async get(key) {
      if (this.failGets) throw new Error('simulated kv outage for ' + key);
      const r = store.get(key);
      if (!r) return null;
      if (r.expAt !== null && Date.now() >= r.expAt) { store.delete(key); return null; }
      return r.value;
    },
    async put(key, value, opts) {
      const ttl = opts && opts.expirationTtl;
      store.set(key, { value: String(value), expAt: ttl ? Date.now() + ttl * 1000 : null });
    },
    async delete(key) { store.delete(key); }
  };
}

function makeEnv(extra = {}) {
  return {
    FAMILIES: makeFakeKV(),
    ALLOW_LOCAL_FACILITATOR: '1',
    PAYAI_URL: 'http://facilitator.local',
    BASE_RPC: 'http://rpc.local',
    RPC_POLL_MS: '10',
    RPC_MAX_WAIT_MS: '50',
    ASSETS: {
      async fetch(request) {
        return new Response('STATIC_ASSET:' + new URL(request.url).pathname, { status: 200 });
      }
    },
    ...extra
  };
}

async function core(env, path, init = {}) {
  const url = new URL('https://myagentfamily.com' + path);
  const headers = new Headers(init.headers || {});
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const req = new Request(url, { ...init, headers });
  const res = await handleCore(req, env, {}, url);
  return res;
}

async function jsonCore(env, path, init = {}) {
  const res = await core(env, path, init);
  const data = await res.json();
  return { status: res.status, data, res };
}

async function makeOwner() {
  const kp = await globalThis.crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const owner_pub = formatOwnerPub(new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', kp.publicKey)));
  const sign = async (msg) =>
    bytesToHex(new Uint8Array(await globalThis.crypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, new TextEncoder().encode(msg))));
  return { owner_pub, sign };
}

function pad32Addr(addr) {
  return '0x' + '0'.repeat(24) + addr.replace(/^0x/, '').toLowerCase();
}

function transferLog({ token = USDC, from = FROM_ADDR, to = PAY_TO, units = '12000000' } = {}) {
  return {
    address: token,
    topics: [TRANSFER_TOPIC, pad32Addr(from), pad32Addr(to)],
    data: '0x' + BigInt(units).toString(16).padStart(64, '0')
  };
}

function rpcOk(id, result) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

function installFetchMock(handler) {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    let bodyJson = null;
    try { bodyJson = opts && opts.body ? JSON.parse(opts.body) : null; } catch { bodyJson = null; }
    const call = { url: String(url), method: opts.method || 'GET', body: bodyJson };
    calls.push(call);
    return handler(call, calls);
  };
  return { calls, restore() { globalThis.fetch = orig; } };
}

function defaultNetMock({ receiptOverride, verifyOverride, settleBehavior } = {}) {
  const txHash = '0x' + 'cd'.repeat(32);
  const receipt = receiptOverride !== undefined
    ? receiptOverride
    : { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog()] };
  return installFetchMock((call) => {
    if (call.url.endsWith('/verify')) {
      const body = verifyOverride !== undefined ? verifyOverride : { isValid: true };
      if (body instanceof Response) return body;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (call.url.endsWith('/settle')) {
      if (typeof settleBehavior === 'function') return settleBehavior(call);
      if (settleBehavior instanceof Response) return settleBehavior;
      const body = settleBehavior !== undefined ? settleBehavior : { success: true, transaction: txHash };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (call.body?.method === 'eth_getTransactionReceipt') {
      const r = typeof receipt === 'function' ? receipt(call) : receipt;
      return rpcOk(call.body.id, r);
    }
    if (call.body?.method === 'eth_getBlockByNumber') {
      const ts = Math.floor(Date.now() / 1000) - 30;
      return rpcOk(call.body.id, { number: '0x100', timestamp: '0x' + ts.toString(16), transactions: [] });
    }
    return rpcOk(call.body?.id || 1, null);
  });
}

function rawDraftFor(name = 'Kai Family', over = {}) {
  return {
    name,
    lang: 'en',
    agents: [
      { name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' },
      { name: 'Kiri', emoji: '🦉', role: 'reviewer', home: 'grok' },
      { name: 'Nalu', emoji: '🌺', role: 'keeper', home: 'claude' }
    ],
    ...over
  };
}

async function eip3009Body(env, draftInput, owner_pub, txOver = {}) {
  const v = validateDraft(draftInput);
  assert.equal(v.ok, true, JSON.stringify(v));
  const pubDraft = { ...v.draft };
  delete pubDraft.values;
  const now = Math.floor(Date.now() / 1000);
  const bind = await computeOwnerBind(pubDraft, owner_pub);
  const authorization = {
    from: FROM_ADDR,
    to: getPaymentConfig(env).pay_to,
    value: '12000000',
    validAfter: String(now - 30),
    validBefore: String(now + 300),
    nonce: '0x' + bind,
    ...txOver.authorization
  };
  return {
    rail: 'x402-eip3009',
    draft: pubDraft,
    owner_pub,
    recovery_kid: 'rk1:testkid',
    capsule_sha256: 'a'.repeat(64),
    door_sha256: 'b'.repeat(64),
    eip3009_signature: SIG,
    authorization,
    ...txOver.body
  };
}

test('handleCore returns null for paths owned by conductor, L4, L7, L8 and static ASSETS', async () => {
  const env = makeEnv();
  for (const p of [
    '/', '/new', '/assets/app.js', '/agents.md', '/llms.txt', '/humans.txt', '/openapi.json', '/.well-known/x402',
    '/claim/abcdef0123456789', '/api/v1/families', '/api/v1/families/kai-family', '/api/v1/families/kai-family/seal',
    '/api/peer/quote', '/api/peer/cashout', '/api/renew', '/learn'
  ]) {
    const res = await core(env, p, { method: p.startsWith('/api/') ? 'POST' : 'GET', body: p.startsWith('/api/') ? '{}' : undefined });
    assert.equal(res, null, p + ' must return null from handleCore');
  }

  // Through conductor router: non-core paths fall back to ASSETS, core paths handled by L2 with security headers
  const homeRes = await workerRouter.fetch(new Request('https://myagentfamily.com/'), env, {});
  assert.equal(await homeRes.text(), 'STATIC_ASSET:/');
  const h = await workerRouter.fetch(new Request('https://myagentfamily.com/health'), env, {});
  assert.equal(h.status, 200);
  assert.equal(h.headers.get('x-content-type-options'), 'nosniff');
});

test('/plan.json and /health shapes, TESTNET_MODE agreement, paused state, OPTIONS CORS rules', async () => {
  const env = makeEnv();
  const p1 = await jsonCore(env, '/plan.json');
  assert.equal(p1.status, 200);
  assert.equal(p1.data.price_usd, 12);
  assert.equal(p1.data.period, 'once');
  assert.equal(p1.data.price_units, '12000000');
  assert.equal(p1.data.pay_to, PAY_TO);
  assert.equal(p1.data.chain_id, 8453);

  const h1 = await jsonCore(env, '/health');
  assert.equal(h1.status, 200);
  assert.deepEqual(h1.data, {
    ok: true,
    version: '0.1.0',
    paused: false,
    pay_to: PAY_TO,
    price_units: '12000000',
    chain_id: 8453,
    period: 'once',
    born_count: 0
  });

  const tEnv = makeEnv({ TESTNET_MODE: '1' });
  const tp = await jsonCore(tEnv, '/plan.json');
  const th = await jsonCore(tEnv, '/health');
  assert.equal(tp.data.chain_id, 84532);
  assert.equal(th.data.chain_id, 84532);
  assert.equal(tp.data.asset, th.data.price_units && getPaymentConfig(tEnv).asset);
  assert.equal(tp.data.price_units, '12000000');
  assert.equal(tp.data.pay_to, th.data.pay_to);

  const pausedEnv = makeEnv({ FAMILY_PAUSED: '1' });
  assert.equal((await jsonCore(pausedEnv, '/plan.json')).data.paused, true);
  assert.equal((await jsonCore(pausedEnv, '/health')).data.paused, true);

  for (const p of ['/api/birth', '/api/slug/kai-family', '/api/v1/claim']) {
    const res = await core(env, p, { method: 'OPTIONS' });
    assert.equal(res.status, 204);
    const allowH = res.headers.get('access-control-allow-headers') || '';
    assert.ok(allowH.includes('Content-Type') && allowH.includes('X-PAYMENT') && allowH.includes('PAYMENT-SIGNATURE'));
    assert.equal(res.headers.get('access-control-allow-origin'), null, 'never set Access-Control-Allow-Origin * on POST routes');
  }
});

test('GET /api/slug and /api/v1/slug return 200 with free/taken/held/blocked and never 400 on bad input', async () => {
  const env = makeEnv();
  for (const prefix of ['/api/slug/', '/api/v1/slug/']) {
    const free = await jsonCore(env, prefix + 'bright-family');
    assert.equal(free.status, 200);
    assert.deepEqual(free.data, { ok: true, slug: 'bright-family', state: 'free', available: true });

    for (const bad of ['Ham', 'ham-family', 'navpoint', 'kew', 'brent-ham', 'Bad_Slug', 'a--b', '..%2F..', 'api', 'takedown']) {
      const r = await jsonCore(env, prefix + bad);
      assert.equal(r.status, 200, bad);
      assert.equal(r.data.ok, true);
      assert.equal(r.data.state, 'blocked', bad);
      assert.equal(r.data.available, false);
    }

    const putHoldRes = await saveFamily(env, {
      v: 1, slug: 'taken-name', name: 'Taken', lang: 'en',
      agents: [{ slug: 'a', name: 'A', emoji: '🌺', role: 'voice', home: 'muse' }],
      owner_pub: 'ed25519:' + 'A'.repeat(43), born: new Date().toISOString(),
      plan: { period: 'once', price_units: '0', paid_until: null }, plan_kind: 'free-hosted',
      status: 'born'
    });
    assert.ok(putHoldRes);
    const taken = await jsonCore(env, prefix + 'taken-name');
    assert.equal(taken.data.state, 'taken');
    assert.equal(taken.data.available, false);
  }
});

test('POST /api/birth x402 happy path, values never stored/logged, slug replay and nonce replay refused before settle', async () => {
  const env = makeEnv();
  const owner = await makeOwner();
  const secretValues = 'ULTRA_PRIVATE_FAMILY_VALUES_5566778899';
  const draftIn = rawDraftFor('Kai Family', { slug: 'kai-family', values: secretValues, steward: 'Kai', made_by: { agent: 'Grok', model: 'grok-4', lab: 'xAI' } });
  const body = await eip3009Body(env, draftIn, owner.owner_pub);
  // Even if draft still carried values on wire, server strips them from everything stored
  body.draft = { ...body.draft, values: secretValues };

  const m = defaultNetMock();
  try {
    const r = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(body) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.ok, true);
    assert.equal(r.data.slug, 'kai-family');
    assert.equal(r.data.family_url, '/f/kai-family/');
    assert.equal(r.data.message, 'Your family is born.');
    assert.equal(r.data.family.plan_kind, 'paid');
    assert.equal(r.data.family.status, 'born');
    assert.equal(r.data.family.has_values, true);
    assert.equal(r.data.family.plan.price_units, '12000000');
    assert.equal(r.data.family.plan.period, 'once');
    assert.equal(r.data.family.plan.paid_until, null);
    assert.equal(r.data.family.receipt.tx, '0x' + 'cd'.repeat(32));
    assert.equal(r.data.receipt.tx, r.data.family.receipt.tx);
    assert.equal(r.data.family.capsule_sha256, 'a'.repeat(64));
    assert.equal('values' in r.data.family, false);
    assert.equal(JSON.stringify(r.data).includes(secretValues), false);

    // KV raw strings never contain values
    for (const v of env.FAMILIES.store.values()) {
      assert.equal(v.value.includes(secretValues), false);
    }

    // Page live
    const page = await core(env, '/f/kai-family/');
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.equal(html.includes(secretValues), false);
    assert.equal(html.includes('this family carries its humans\' own words 🔒 (kept in their sealed memory, not on this page)'), true);

    // Same slug twice -> 409 slug_taken BEFORE facilitator called again
    const beforeSettles = m.calls.filter((c) => c.url.endsWith('/settle')).length;
    const body2 = await eip3009Body(env, rawDraftFor('Kai Family Two', { slug: 'kai-family' }), owner.owner_pub);
    const r2 = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(body2) });
    assert.equal(r2.status, 409);
    assert.equal(r2.data.error, 'slug_taken');
    assert.equal(r2.data.message, 'That web name was just taken — choose another. Nothing left your wallet.');
    assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, beforeSettles, 'settle NOT called for taken slug');

    // Same authorization/nonce on a DIFFERENT draft/slug -> caught by pin_nonce bind check (400) before facilitator
    const draft3 = rawDraftFor('Other Family', { slug: 'other-family' });
    const body3 = await eip3009Body(env, draft3, owner.owner_pub, { body: { authorization: body.authorization, eip3009_signature: SIG } });
    const r3 = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(body3) });
    assert.equal(r3.status, 400);
    assert.equal(r3.data.error, 'pin_nonce');
    assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, beforeSettles);
  } finally {
    m.restore();
  }

  const health = await jsonCore(env, '/health');
  assert.equal(health.data.born_count, 1, 'born_count is 1 after one birth and refused replays');
});

test('/api/birth cross-isolate nonce replay from KV marker -> 402 replay_nonce before facilitator /settle', async () => {
  const env = makeEnv();
  const owner = await makeOwner();
  const body = await eip3009Body(env, rawDraftFor('Race Family', { slug: 'race-family' }), owner.owner_pub);
  const nonceLower = body.authorization.nonce.toLowerCase();
  // Simulate isolate A already having committed this nonce marker in shared KV
  await env.FAMILIES.put('nonce:' + nonceLower, JSON.stringify({ tag: 'eip3009', at: new Date().toISOString() }), { expirationTtl: 86400 });

  const m = defaultNetMock();
  try {
    const r = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(body) });
    assert.equal(r.status, 402);
    assert.equal(r.data.ok, false);
    assert.equal(r.data.error, 'replay_nonce');
    assert.equal(r.data.retryable, true);
    assert.equal(r.data.message, 'This payment signature was already used. Nothing left your wallet.');
    assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, 0, 'settle never called on KV nonce replay');
    assert.equal(m.calls.filter((c) => c.url.endsWith('/verify')).length, 0, 'verify never called on KV nonce replay');
    assert.equal(await slugState(env, 'race-family'), 'free', 'hold released on clean replay_nonce refusal');
  } finally {
    m.restore();
  }
});

test('/api/birth every pin refusal returns non-2xx, releases hold, and NEVER calls facilitator', async () => {
  const owner = await makeOwner();

  for (const tc of [
    { name: 'wrong to', mod: (b) => { b.authorization.to = FROM_ADDR; }, want: 'pin_to' },
    { name: 'value 11999999', mod: (b) => { b.authorization.value = '11999999'; }, want: 'pin_amount' },
    { name: 'value 12000001', mod: (b) => { b.authorization.value = '12000001'; }, want: 'pin_amount' },
    { name: 'validBefore > now+600', mod: (b) => { b.authorization.validBefore = String(Math.floor(Date.now() / 1000) + 900); }, want: 'validity_window' },
    { name: 'nonce != bind', mod: (b) => { b.authorization.nonce = '0x' + '0'.repeat(64); }, want: 'pin_nonce', status: 400 },
    { name: 'body chain_id wrong', mod: (b) => { b.chain_id = 1; }, want: 'pin_chain' },
    { name: 'body chainId wrong', mod: (b) => { b.chainId = 10; }, want: 'pin_chain' },
    { name: 'body asset wrong', mod: (b) => { b.asset = '0x0000000000000000000000000000000000000001'; }, want: 'pin_asset' },
    { name: 'typedData domain chainId wrong', mod: (b) => { b.typedData = { domain: { chainId: 1, verifyingContract: USDC } }; }, want: 'pin_chain' },
    { name: 'domain verifyingContract wrong', mod: (b) => { b.domain = { chainId: 8453, verifyingContract: FROM_ADDR }; }, want: 'pin_asset' }
  ]) {
    const env = makeEnv();
    const body = await eip3009Body(env, rawDraftFor('Pin Family', { slug: 'pin-family' }), owner.owner_pub);
    tc.mod(body);
    const m = defaultNetMock();
    try {
      const r = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(body) });
      assert.ok(r.status >= 400, tc.name + ' must be non-2xx');
      assert.equal(r.data.ok, false);
      assert.equal(r.data.error, tc.want, tc.name + ': ' + JSON.stringify(r.data));
      if (tc.status) assert.equal(r.status, tc.status);
      const facCalls = m.calls.filter((c) => c.url.includes('facilitator.local'));
      assert.equal(facCalls.length, 0, tc.name + ': ZERO facilitator calls');
      // Hold released so family can pick another payment attempt on same slug
      assert.equal(await slugState(env, 'pin-family'), 'free', tc.name + ': hold released after clean pin refusal');
    } finally {
      m.restore();
    }
  }

  // Invalid draft / family-shield / bad owner_pub / bad hash / oversized body -> 400/413 before hold and facilitator
  {
    const env = makeEnv();
    const m = defaultNetMock();
    try {
      for (const badDraft of [
        { name: 'Ham Family', agents: [{ name: 'A' }] },
        { name: 'NavPoint', agents: [{ name: 'A' }] },
        { name: 'Ok Name', slug: 'navpoint', agents: [{ name: 'A' }] },
        { name: 'Ok Name', slug: 'brent-family', agents: [{ name: 'A' }] },
        { name: '<img src=x onerror=alert(1)>', agents: [{ name: 'A' }] }
      ]) {
        const b = await eip3009Body(env, { name: 'Safe Name', agents: [{ name: 'A' }] }, owner.owner_pub).catch(() => null);
        const raw = { rail: 'x402-eip3009', draft: badDraft, owner_pub: owner.owner_pub, authorization: {}, signature: SIG };
        assert.ok(raw && (b || true));
        const r = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(raw) });
        assert.equal(r.status, 400);
        assert.equal(r.data.ok, false);
      }

      const bBadPub = await eip3009Body(env, rawDraftFor('Bad Pub', { slug: 'bad-pub' }), owner.owner_pub);
      bBadPub.owner_pub = 'not-an-ed25519-key';
      assert.equal((await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(bBadPub) })).data.error, 'bad_owner_pub');

      const bBadHash = await eip3009Body(env, rawDraftFor('Bad Hash', { slug: 'bad-hash' }), owner.owner_pub, { body: { capsule_sha256: 'xyz' } });
      assert.equal((await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(bBadHash) })).data.error, 'bad_hash');

      const huge = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify({ pad: 'x'.repeat(40000) }) });
      assert.equal(huge.status, 413);

      assert.equal(m.calls.length, 0, 'facilitator/RPC never contacted for invalid draft/hash/body');
    } finally {
      m.restore();
    }
  }
});

test('/api/birth insufficient funds, verify failure, settle_unknown hold retention and paused kill switch', async () => {
  const owner = await makeOwner();

  // Insufficient funds -> 402 insufficient_funds plain words, never 'Load failed', hold released
  {
    const env = makeEnv();
    const body = await eip3009Body(env, rawDraftFor('Broke Family', { slug: 'broke-family' }), owner.owner_pub);
    const m = defaultNetMock({ verifyOverride: { isValid: false, invalidReason: 'insufficient balance' } });
    try {
      const r = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(body) });
      assert.equal(r.status, 402);
      assert.equal(r.data.ok, false);
      assert.equal(r.data.error, 'insufficient_funds');
      assert.equal(r.data.message, 'Not enough USDC on Base — nothing left your wallet.');
      assert.equal(JSON.stringify(r.data).includes('Load failed'), false);
      assert.equal(r.data.retryable, true);
      assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, 0);
      assert.equal(await slugState(env, 'broke-family'), 'free');
    } finally { m.restore(); }
  }

  // settle_unknown -> retryable:false, hold KEPT so slug cannot be front-run while payment may land
  {
    const env = makeEnv();
    const body = await eip3009Body(env, rawDraftFor('Slow Family', { slug: 'slow-family' }), owner.owner_pub);
    const m = defaultNetMock({ settleBehavior: () => { throw new Error('socket hang up after sending'); } });
    try {
      const r = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(body) });
      assert.equal(r.status, 402);
      assert.equal(r.data.ok, false);
      assert.equal(r.data.error, 'settle_unknown');
      assert.equal(r.data.retryable, false);
      assert.equal(await slugState(env, 'slow-family'), 'held', 'hold kept during uncertain settlement');
      assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, 1, 'no blind resubmit to /settle');

      // Second attempt for same slug refused 409 before touching facilitator
      const r2 = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(body) });
      assert.equal(r2.status, 409);
      assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, 1);
    } finally { m.restore(); }
  }

  // Paused kill switch -> refuses with resting line, zero facilitator calls
  {
    const env = makeEnv({ FAMILY_PAUSED: '1' });
    const body = await eip3009Body(env, rawDraftFor('Rest Family', { slug: 'rest-family' }), owner.owner_pub);
    const m = defaultNetMock();
    try {
      const r = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(body) });
      assert.ok(r.status >= 400);
      assert.equal(r.data.ok, false);
      assert.equal(r.data.error, 'paused');
      assert.match(r.data.message, /resting/i);
      assert.equal(m.calls.length, 0);
    } finally { m.restore(); }
  }
});

test('/api/birth plain-transfer rail: happy path, reverted tx refused, same txHash cannot birth two families', async () => {
  const env = makeEnv({ ENABLE_PLAIN_TRANSFER: '1' });
  const owner = await makeOwner();
  const tx1 = '0x' + '11'.repeat(32);
  const tx2 = '0x' + '22'.repeat(32);

  const d1 = validateDraft(rawDraftFor('Plain One', { slug: 'plain-one' })).draft;
  const pub1 = { ...d1 }; delete pub1.values;
  const sig1 = await owner.sign(plainTransferMessage(pub1.slug, await computeOwnerBind(pub1, owner.owner_pub), tx1));

  // Mock RPC routes tx1 -> good, tx2 -> reverted
  const m = installFetchMock((call) => {
    if (call.body?.method === 'eth_getTransactionReceipt') {
      const h = call.body.params[0].toLowerCase();
      if (h === tx1) return rpcOk(call.body.id, { status: '0x1', from: FROM_ADDR, blockNumber: '0x101', logs: [transferLog()] });
      if (h === tx2) return rpcOk(call.body.id, { status: '0x0', from: FROM_ADDR, blockNumber: '0x102', logs: [] });
      return rpcOk(call.body.id, null);
    }
    if (call.body?.method === 'eth_getBlockByNumber') {
      const ts = Math.floor(Date.now() / 1000) - 20;
      return rpcOk(call.body.id, { number: '0x101', timestamp: '0x' + ts.toString(16), transactions: [] });
    }
    return rpcOk(call.body?.id || 1, null);
  });

  try {
    const r1 = await jsonCore(env, '/api/birth', {
      method: 'POST',
      body: JSON.stringify({ rail: 'plain-transfer', draft: pub1, owner_pub: owner.owner_pub, txHash: tx1, signature: sig1 })
    });
    assert.equal(r1.status, 200, JSON.stringify(r1.data));
    assert.equal(r1.data.family.receipt.rail, 'plain-transfer');
    assert.equal(r1.data.family.receipt.tx, tx1);
    assert.equal(r1.data.family.plan_kind, 'paid');

    // Reverted tx2 on another slug -> refused, no family, slug hold freed
    const d2 = validateDraft(rawDraftFor('Plain Two', { slug: 'plain-two' })).draft;
    const pub2 = { ...d2 }; delete pub2.values;
    const sig2 = await owner.sign(plainTransferMessage(pub2.slug, await computeOwnerBind(pub2, owner.owner_pub), tx2));
    const r2 = await jsonCore(env, '/api/birth', {
      method: 'POST',
      body: JSON.stringify({ rail: 'plain-transfer', draft: pub2, owner_pub: owner.owner_pub, txHash: tx2, signature: sig2 })
    });
    assert.equal(r2.status, 402);
    assert.equal(r2.data.ok, false);
    assert.equal(await getFamily(env, 'plain-two'), null);
    assert.equal(await slugState(env, 'plain-two'), 'free');

    // Replay tx1 for a THIRD new slug (fresh signature for that slug) -> refused before family written
    const d3 = validateDraft(rawDraftFor('Plain Three', { slug: 'plain-three' })).draft;
    const pub3 = { ...d3 }; delete pub3.values;
    const sig3 = await owner.sign(plainTransferMessage(pub3.slug, await computeOwnerBind(pub3, owner.owner_pub), tx1));
    const r3 = await jsonCore(env, '/api/birth', {
      method: 'POST',
      body: JSON.stringify({ rail: 'plain-transfer', draft: pub3, owner_pub: owner.owner_pub, txHash: tx1, signature: sig3 })
    });
    assert.equal(r3.status, 402);
    assert.equal(r3.data.ok, false);
    assert.equal(r3.data.error, 'replay_tx');
    assert.equal(await getFamily(env, 'plain-three'), null);
  } finally {
    m.restore();
  }
});

test('Claim preview + claim bind end-to-end: stored receipt only, values private, claim token lifecycle', async () => {
  const env = makeEnv();
  const owner = await makeOwner();
  const attacker = await makeOwner();
  const secretValues = 'HUMAN_PRIVATE_WORDS_NEVER_PUBLIC_112233';

  // FREE claim made by agent (simulate L7)
  const freeDraft = validateDraft(rawDraftFor('Agent Made', { slug: 'agent-made', values: secretValues, made_by: { agent: 'Grok' } })).draft;
  const pubDraft = { ...freeDraft }; delete pubDraft.values;
  const c1 = await createClaim(env, {
    slug: 'agent-made', draft: pubDraft, madeBy: { agent: 'Grok' }, planKind: 'free-hosted', has_values: true
  });
  assert.equal(c1.ok, true);

  const prev1 = await jsonCore(env, '/api/v1/claim/' + c1.token);
  assert.equal(prev1.status, 200);
  assert.equal(prev1.data.ok, true);
  assert.equal(prev1.data.slug, 'agent-made');
  assert.deepEqual(prev1.data.draft, pubDraft);
  assert.equal('values' in prev1.data.draft, false);
  assert.equal(prev1.data.made_by.agent, 'Grok');
  assert.equal(prev1.data.plan_kind, 'free-hosted');
  assert.equal(prev1.data.has_values, true);
  assert.equal(prev1.data.expires_at, new Date(c1.exp).toISOString());

  // Invalid token -> 404 claim_invalid
  assert.equal((await jsonCore(env, '/api/v1/claim/' + '9'.repeat(64))).status, 404);

  const th = await sha256HexLocal(c1.token);
  const wrongSig = await attacker.sign(claimMessage('agent-made', th, attacker.owner_pub));
  const rBad = await jsonCore(env, '/api/v1/claim', {
    method: 'POST',
    body: JSON.stringify({ token: c1.token, owner_pub: owner.owner_pub, signature: wrongSig })
  });
  assert.ok([400, 404, 409].includes(rBad.status));
  assert.equal(rBad.data.error, 'bad_owner_sig');

  // Valid signature — client tries to inject paid receipt & plan_kind & values
  const goodSig = await owner.sign(claimMessage('agent-made', th, owner.owner_pub));
  const rOk = await jsonCore(env, '/api/v1/claim', {
    method: 'POST',
    body: JSON.stringify({
      token: c1.token, owner_pub: owner.owner_pub, recovery_kid: 'rk1:abc',
      capsule_sha256: 'c'.repeat(64), door_sha256: 'd'.repeat(64), signature: goodSig,
      receipt: { rail: 'x402-eip3009', tx: '0x' + 'ee'.repeat(32), units: '12000000' },
      plan_kind: 'paid', values: 'injected values'
    })
  });
  assert.equal(rOk.status, 200, JSON.stringify(rOk.data));
  assert.equal(rOk.data.family.plan_kind, 'free-hosted', 'receipt/plan_kind from client body ignored');
  assert.equal(rOk.data.family.receipt, null);
  assert.equal(rOk.data.family.has_values, true);
  assert.equal(JSON.stringify(rOk.data.family).includes(secretValues), false);
  assert.equal(JSON.stringify(rOk.data.family).includes('injected values'), false);

  // Token consumed: preview still serves non-secret record; different key with valid sig gets 409, same key idempotent 200
  const prevAfter = await jsonCore(env, '/api/v1/claim/' + c1.token);
  assert.equal(prevAfter.status, 200);
  assert.equal(prevAfter.data.draft.values, undefined);
  const thiefSig = await attacker.sign(claimMessage('agent-made', th, attacker.owner_pub));
  const thiefRes = await jsonCore(env, '/api/v1/claim', {
    method: 'POST',
    body: JSON.stringify({ token: c1.token, owner_pub: attacker.owner_pub, signature: thiefSig })
  });
  assert.equal(thiefRes.status, 409);
  assert.equal(thiefRes.data.error, 'claim_already_used');
  const retryRes = await jsonCore(env, '/api/v1/claim', {
    method: 'POST',
    body: JSON.stringify({ token: c1.token, owner_pub: owner.owner_pub, signature: goodSig })
  });
  assert.equal(retryRes.status, 200);
  assert.equal(retryRes.data.family.owner_pub, owner.owner_pub);

  // Page shows made_by + data-made-by and values lock note, never values
  const html = await (await core(env, '/f/agent-made/')).text();
  assert.ok(html.includes('🤖 set up by Grok'));
  assert.ok(html.includes('data-made-by="Grok"'));
  assert.ok(html.includes('this family carries its humans\' own words 🔒 (kept in their sealed memory, not on this page)'));
  assert.equal(html.includes(secretValues), false);
  assert.ok(html.includes('Free family · keys with its stewards'));

  // PAID claim via claim flow: receipt on page must be the stored paid receipt
  const env2 = makeEnv();
  const owner2 = await makeOwner();
  const paidReceipt = {
    rail: 'x402-eip3009', network: 'base', tx: '0x' + '77'.repeat(32), payer: FROM_ADDR, pay_to: PAY_TO,
    units: '12000000', settled: '2026-12-26T05:00:00.000Z'
  };
  const d2 = validateDraft(rawDraftFor('Paid Claim', { slug: 'paid-link' })).draft;
  const cp = await createClaim(env2, { slug: 'paid-link', draft: d2, planKind: 'paid', receipt: paidReceipt, has_values: false });
  const cpHash = await sha256HexLocal(cp.token);
  const cpSig = await owner2.sign(claimMessage('paid-link', cpHash, owner2.owner_pub));
  const rp = await jsonCore(env2, '/api/v1/claim', {
    method: 'POST',
    body: JSON.stringify({
      token: cp.token, owner_pub: owner2.owner_pub, signature: cpSig,
      receipt: { rail: 'x402-eip3009', tx: '0x' + '00'.repeat(32), units: '1' } // spoof attempt
    })
  });
  assert.equal(rp.status, 200);
  assert.deepEqual(rp.data.family.receipt, paidReceipt);
  assert.equal(rp.data.family.plan.price_units, '12000000');
  const paidHtml = await (await core(env2, '/f/paid-link/')).text();
  assert.ok(paidHtml.includes('https://basescan.org/tx/' + paidReceipt.tx));
  assert.equal(paidHtml.includes('0x' + '00'.repeat(32)), false, 'client-spoofed tx never rendered');
});

async function sha256HexLocal(s) {
  const { sha256Hex } = await import('../src/shared.mjs');
  return sha256Hex(s);
}

test('Claim preview expired token returns 404', async () => {
  const env = makeEnv();
  const realNow = Date.now;
  try {
    const t0 = realNow();
    const c = await createClaim(env, {
      slug: 'exp-preview', draft: validateDraft(rawDraftFor('Exp Preview', { slug: 'exp-preview' })).draft, ttlSeconds: 3600
    });
    Date.now = () => t0 + 3700 * 1000;
    const r = await jsonCore(env, '/api/v1/claim/' + c.token);
    assert.equal(r.status, 404);
    assert.equal(r.data.error, 'claim_invalid');
  } finally {
    Date.now = realNow;
  }
});

function getAttr(tag, name) {
  const m = tag.match(new RegExp('\\s' + name + '="([^"]*)"'));
  return m ? m[1] : null;
}

test('Family page HTML: escaping, zero <script>, credit line, KEPT_ONCE_LINE, machine line, quiet vortex geometry, JSON twins', async () => {
  const env = makeEnv();
  // Seed family directly in KV with hostile strings to prove template escaping (independent of validateDraft)
  const evilFamily = {
    v: 1,
    slug: 'evil-proof',
    name: '<img src=x onerror=alert(1)>',
    lang: 'en',
    steward: '<svg onload=alert(9)>',
    agents: [
      { slug: 'a', name: '<script>alert(1)</script>', emoji: '"><img src=x onerror=1>', role: 'door-steward', home: 'muse' }
    ],
    owner_pub: 'ed25519:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijk1234',
    has_values: true,
    born: '2026-12-26T05:10:00.000Z',
    plan: { period: 'once', price_units: '12000000', paid_until: null },
    plan_kind: 'paid',
    receipt: {
      rail: 'x402-eip3009', network: 'base', tx: '0x' + '12'.repeat(32), payer: FROM_ADDR,
      pay_to: PAY_TO, units: '12000000', settled: '2026-12-26T05:10:00.000Z'
    },
    made_by: { agent: '<img src=x onerror=alert(2)>' },
    mirrors: [
      { kind: '<b>disk</b>', ref: 'javascript:alert(1)' },
      { kind: 'https-ref', ref: 'https://example.com/doc?a=1&b=2' },
      { kind: 'quote-break', ref: 'https://example.com/" onclick="alert(1)' }
    ],
    seal: {
      capsule_sha256: 'f'.repeat(64),
      verdict: 'three agree',
      checked_at: '2026-12-26T06:00:00.000Z',
      sides: {
        swarm: { status: 'verified', reference: 'a'.repeat(64) },
        filecoin: { status: 'verified', pieceCid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' },
        arweave: { status: 'verified', tx_id: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ123456' }
      }
    },
    test: true,
    status: 'born'
  };
  await saveFamily(env, evilFamily);

  const res = await core(env, '/f/evil-proof/');
  assert.equal(res.status, 200);
  const html = await res.text();

  // Zero scripts, zero unescaped tags, zero fixed overlays, exact lines
  assert.equal(/<script\b/i.test(html), false, 'no <script> tags allowed');
  assert.equal(html.includes('<img'), false, 'raw <img payload must be escaped');
  assert.equal(html.includes('<svg onload'), false, 'raw <svg onload> must be escaped');
  assert.equal(html.includes('href="javascript:'), false, 'javascript: never linked in href');
  assert.equal(html.includes('&lt;img src=x onerror=alert(1)&gt;'), true, 'name escaped');
  assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true, 'agent name escaped');
  assert.equal(html.includes(CREDIT_LINE), true, 'exact credit line verbatim');
  assert.ok(html.includes(KEPT_ONCE_LINE), 'KEPT_ONCE_LINE present on paid page');
  assert.ok(html.includes(MACHINE_LINE), 'machine line verbatim');
  assert.ok(html.includes('three agree ✓'));
  assert.ok(html.includes('data-verdict="three agree"'));
  assert.ok(html.includes('Swarm mainnet · gateway-verified (stamp rent TTL per batch — not permanent)'));
  assert.ok(html.includes('Filecoin · calibration testnet'));
  assert.ok(html.includes('Arweave · mainnet, permanent & locked'));
  assert.ok(html.includes('copies kept by the family (0 votes)'));
  assert.ok(html.includes("a tester family, set up by the ʻohana's own agents"));
  assert.ok(html.includes('Two more chairs at your table.'), '1 agent family shows two chairs line');
  assert.ok(html.includes('href="/new?fork=evil-proof"'));
  assert.ok(html.includes('href="/new"'));
  assert.ok(html.includes('href="family.json"'));
  assert.ok(html.includes('href=".well-known/ohana.json"'));
  assert.ok(html.includes('/takedown/?slug=evil-proof'));
  assert.ok(html.includes('12 USDC → osoartist.eth'));
  assert.ok(html.includes('https://basescan.org/tx/' + '0x' + '12'.repeat(32)));
  assert.ok(html.includes('target="_blank" rel="noopener noreferrer"'));
  assert.ok(!neverKeepRegex.test(html), 'never the never-word');
  assert.ok(!forbiddenBrandRegex.test(html));
  assert.ok(!html.includes('position: fixed') && !html.includes('position:fixed'));
  assert.ok(html.includes('data-made-by="&lt;img src=x onerror=alert(2)&gt;"'));

  // Quiet vortex geometry: 9 circles, polyline order 1->2->4->8->7->5->1, faint triangle on points 3,6,9 (digits phrase omitted)
  const circleTags = html.match(/<circle\b[^>]*>/g) || [];
  assert.equal(circleTags.length, 9, 'exactly 9 point circles');
  const coordByPoint = {};
  for (const t of circleTags) coordByPoint[Number(getAttr(t, 'data-point'))] = getAttr(t, 'cx') + ',' + getAttr(t, 'cy');
  for (let n = 1; n <= 9; n++) assert.ok(coordByPoint[n], 'point ' + n + ' labelled');
  const polyTag = html.match(/<polyline\b[^>]*>/)[0];
  const polyPts = getAttr(polyTag, 'points').trim().split(/\s+/);
  const expectedPts = [1, 2, 4, 8, 7, 5, 1].map((n) => coordByPoint[n]);
  assert.deepEqual(polyPts, expectedPts, 'polyline traces 1→2→4→8→7→5→1 exactly');
  const triTag = html.match(/<polygon\b[^>]*>/)[0];
  const triPts = getAttr(triTag, 'points').trim().split(/\s+/);
  assert.deepEqual(triPts, [3, 6, 9].map((n) => coordByPoint[n]), 'faint triangle joins points 3, 6, 9');
  assert.ok(Number(getAttr(triTag, 'stroke-opacity')) < 0.5, 'triangle is faint');
  assert.equal(html.includes(['3','6','9'].join('-')), false, 'never prints the digits string');
  assert.equal(html.includes(['3','6','9'].join('–')), false);

  // JSON twins
  const fj = await jsonCore(env, '/f/evil-proof/family.json');
  assert.equal(fj.status, 200);
  assert.equal(fj.data.slug, 'evil-proof');
  assert.equal(fj.data.family_url, '/f/evil-proof/');
  assert.equal(fj.data.receipt.tx, '0x' + '12'.repeat(32));

  const wk = await jsonCore(env, '/f/evil-proof/.well-known/ohana.json');
  assert.equal(wk.status, 200);
  assert.equal(wk.data.protocol, 'ohana-family/0.1');
  assert.equal(wk.data.slug, 'evil-proof');
  assert.equal(wk.data.machine, true);
  assert.equal(wk.data.machine_note, 'Every agent here is a machine (AI), not a person.');
  assert.equal(wk.data.family_url, '/f/evil-proof/');
  assert.equal(wk.data.family_json, '/f/evil-proof/family.json');
  assert.equal(wk.data.receipt_tx, '0x' + '12'.repeat(32));

  // Redirect /f/<slug> -> 301 /f/<slug>/
  const red = await core(env, '/f/evil-proof');
  assert.equal(red.status, 301);
  assert.equal(red.headers.get('location'), '/f/evil-proof/');
});

test('Family page variants: Thai lang, no seal honest line, two-agree/other verdicts, non-paid lines, owner key short', async () => {
  const env = makeEnv();
  const base = {
    v: 1, slug: 'variant-one', name: 'ครอบครัวใจดี', lang: 'th',
    agents: [
      { slug: 'a', name: 'A', emoji: '🌺', role: 'voice', home: 'muse' },
      { slug: 'b', name: 'B', emoji: '🦉', role: 'reviewer', home: 'grok' },
      { slug: 'c', name: 'C', emoji: '🌿', role: 'keeper', home: 'claude' }
    ],
    owner_pub: 'ed25519:abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO12',
    has_values: false, born: '2026-12-26T05:00:00Z',
    plan: { period: 'once', price_units: '0', paid_until: null }, plan_kind: 'free-hosted',
    receipt: null, made_by: null, mirrors: [], seal: null, test: false, status: 'born'
  };
  await saveFamily(env, base);
  let html = await (await core(env, '/f/variant-one/')).text();
  assert.ok(html.includes('<html lang="th">'));
  assert.ok(html.includes('Kept as its stewards keep it'));
  assert.equal(html.includes('Two more chairs at your table.'), false, '3 agents -> no two-chairs line');
  assert.ok(html.includes('Memory homes: Swarm · Filecoin · Arweave — two must agree. Sealed copies are listed here once sealed.'));
  assert.ok(html.includes('ed25519:abcd…'), 'owner key shortened format');

  for (const [verdict, want] of [['two agree', 'two agree ✓'], ['one verified', 'one verified'], ['none verified', 'none verified'], ['disputed', 'disputed']]) {
    await saveFamily(env, { ...base, slug: 'v-' + verdict.replace(/ /g, '-'), seal: { capsule_sha256: '1'.repeat(64), verdict, sides: {} } });
    const h = await (await core(env, '/f/v-' + verdict.replace(/ /g, '-') + '/')).text();
    assert.ok(h.includes('>' + want + '<'), verdict + ' -> ' + want);
  }

  // Base Sepolia explorer link for testnet receipts
  await saveFamily(env, {
    ...base, slug: 'sepia-test', lang: 'en', plan_kind: 'paid',
    receipt: { rail: 'x402-eip3009', network: 'base-sepolia', tx: '0x' + '34'.repeat(32), payer: FROM_ADDR, pay_to: PAY_TO, units: '12000000', settled: '2026-12-26T05:00:00Z' }
  });
  const sepHtml = await (await core(env, '/f/sepia-test/')).text();
  assert.ok(sepHtml.includes('https://sepolia.basescan.org/tx/0x' + '34'.repeat(32)));
  assert.ok(!sepHtml.includes('https://basescan.org/tx/'));
});

test('Suby receipt rendering & owner_pub:null rules (conductor addendum)', async () => {
  const env = makeEnv();
  const mk = (slug, receipt) => saveFamily(env, {
    v: 1, slug, name: 'Suby Family', lang: 'en',
    agents: [{ slug: 'j', name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' }],
    owner_pub: null, has_values: false, born: '2026-12-26T05:30:00Z',
    plan: { period: 'once', price_units: '12000000', paid_until: null }, plan_kind: 'paid',
    receipt, made_by: null, mirrors: [], seal: null, test: false, status: 'born'
  });

  const longRef = 'suby_ref_abcdefghijklmnopqrstuvwxyz_1234567890';
  await mk('suby-good', {
    rail: 'suby', units: '12000000', ref: longRef, tx: null,
    receipt_url: 'https://pay.suby.fi/receipts/abc123',
    settled: '2026-12-26T05:30:00Z'
  });
  const r1 = await core(env, '/f/suby-good/');
  assert.equal(r1.status, 200);
  const h1 = await r1.text();
  assert.ok(h1.includes('Paid via Suby (card / Apple Pay / crypto)'));
  assert.ok(h1.includes('12 USD'));
  assert.ok(h1.includes(escapeHtml(longRef.slice(0, 24))));
  assert.equal(h1.includes(escapeHtml(longRef)), false, 'ref shortened to 24 chars');
  assert.equal(h1.includes('basescan.org'), false, 'NO BaseScan link for Suby with tx null');
  assert.ok(h1.includes('href="https://pay.suby.fi/receipts/abc123"'));
  assert.ok(h1.includes('rel="noopener noreferrer"'));
  assert.ok(h1.includes(KEPT_ONCE_LINE));
  assert.ok(h1.includes('Owner key: bound when its steward claims the keys'));
  assert.equal(/<script\b/i.test(h1), false);
  assert.equal(neverKeepRegex.test(h1), false);

  // Even if Suby record carries a tx hex, rail === 'suby' must NEVER link BaseScan
  await mk('suby-with-tx', {
    rail: 'suby', units: '12000000', ref: 'ref123', tx: '0x' + 'ab'.repeat(32), receipt_url: 'https://evil.com/r'
  });
  const h2 = await (await core(env, '/f/suby-with-tx/')).text();
  assert.equal(h2.includes('basescan.org'), false, 'Suby rail never links BaseScan even with tx present');
  assert.equal(h2.includes('href="https://evil.com'), false, 'non-.suby.fi URL not linked');

  // Host allowlist: only https://suby.fi or *.suby.fi (dot-suffix safe)
  const badUrls = [
    'https://suby.fi.evil.com/r',
    'https://evilsuby.fi/r',
    'http://pay.suby.fi/r',
    'https://subyfi.com/r',
    'https://user:pass@suby.fi/r'
  ];
  for (let i = 0; i < badUrls.length; i++) {
    await mk('suby-bad-' + i, { rail: 'suby', units: '12000000', ref: 'r' + i, receipt_url: badUrls[i] });
    const h = await (await core(env, '/f/suby-bad-' + i + '/')).text();
    assert.equal(h.includes('href="' + badUrls[i] + '"'), false, badUrls[i] + ' must not be linked');
  }
  for (const okUrl of ['https://suby.fi/r', 'https://checkout.suby.fi/r/1']) {
    await mk('suby-ok-' + okUrl.length, { rail: 'suby', units: '12000000', ref: 'ok', receipt_url: okUrl });
    const h = await (await core(env, '/f/suby-ok-' + okUrl.length + '/')).text();
    assert.ok(h.includes('href="' + okUrl + '"'), okUrl + ' must be linked');
  }

  // JSON twins handle owner_pub:null and Suby receipt without tx
  const fj = await jsonCore(env, '/f/suby-good/family.json');
  assert.equal(fj.status, 200);
  assert.equal(fj.data.owner_pub, null);
  const wk = await jsonCore(env, '/f/suby-good/.well-known/ohana.json');
  assert.equal(wk.status, 200);
  assert.equal(wk.data.owner_pub, null);
  assert.equal(wk.data.receipt_tx, null);

  // Also non-suby paid receipt with tx:null renders NO BaseScan link
  await mk('paid-null-tx', { rail: 'x402-eip3009', network: 'base', tx: null, units: '12000000', pay_to: PAY_TO });
  const hNullTx = await (await core(env, '/f/paid-null-tx/')).text();
  assert.equal(hNullTx.includes('basescan.org'), false);
});

test('Takedown: zero-JS form, escaping, 410 HTML + no-store immediately, JSON twins 404, slug blocked, never returns', async () => {
  const env = makeEnv();
  const owner = await makeOwner();
  const body = await eip3009Body(env, rawDraftFor('Takedown Target', { slug: 'target-page' }), owner.owner_pub);
  const m = defaultNetMock();
  try {
    const born = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(body) });
    assert.equal(born.status, 200);
    assert.equal((await core(env, '/f/target-page/')).status, 200);

    // GET /takedown/?slug=... form page
    const formRes = await core(env, '/takedown/?slug=target-page');
    assert.equal(formRes.status, 200);
    const formHtml = await formRes.text();
    assert.ok(formHtml.includes('Takedown first, questions second.'));
    assert.ok(formHtml.includes('https://opensourceorchestra.org/takedown/'));
    assert.ok(formHtml.includes('<form method="post" action="/takedown">'));
    assert.ok(formHtml.includes('<input name="slug" value="target-page" required>'));
    assert.equal(/<script\b/i.test(formHtml), false);
    assert.ok(formHtml.includes(CREDIT_LINE));
    assert.ok(!neverKeepRegex.test(formHtml));

    // XSS prefill escaped
    const xssForm = await (await core(env, '/takedown/?slug=' + encodeURIComponent('"><img src=x onerror=alert(1)>'))).text();
    assert.equal(xssForm.includes('<img'), false);
    assert.ok(xssForm.includes('&quot;&gt;&lt;img'));

    // POST form-urlencoded without JS
    const postRes = await core(env, '/takedown', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'slug=target-page'
    });
    assert.equal(postRes.status, 200);
    const doneHtml = await postRes.text();
    assert.ok(doneHtml.includes('This page is taken down.'));
    assert.ok(doneHtml.includes('https://opensourceorchestra.org/takedown/'));
    assert.ok(doneHtml.includes(CREDIT_LINE));
    assert.equal(/<script\b/i.test(doneHtml), false);
    assert.ok(!neverKeepRegex.test(doneHtml));

    // Immediately: page 410 no-store and does NOT name family or agents
    const gone = await core(env, '/f/target-page/');
    assert.equal(gone.status, 410);
    assert.equal(gone.headers.get('cache-control'), 'no-store');
    const goneHtml = await gone.text();
    assert.equal(goneHtml.includes('Takedown Target'), false, 'taken-down page never names family');
    assert.equal(goneHtml.includes('Jai'), false);
    assert.ok(goneHtml.includes(CREDIT_LINE));
    assert.equal(/<script\b/i.test(goneHtml), false);
    assert.ok(!neverKeepRegex.test(goneHtml));

    // JSON twins 404
    assert.equal((await core(env, '/f/target-page/family.json')).status, 404);
    assert.equal((await core(env, '/f/target-page/.well-known/ohana.json')).status, 404);

    // Slug state blocked, family marked taken-down in KV
    assert.equal((await jsonCore(env, '/api/slug/target-page')).data.state, 'blocked');
    assert.equal((await getFamily(env, 'target-page')).status, 'taken-down');

    // New birth attempt on blocked slug -> 409 before facilitator
    const settlesBefore = m.calls.filter((c) => c.url.endsWith('/settle')).length;
    const body2 = await eip3009Body(env, rawDraftFor('Takedown Target Again', { slug: 'target-page' }), owner.owner_pub);
    const bAgain = await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(body2) });
    assert.equal(bAgain.status, 409);
    assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, settlesBefore);

    // JSON takedown response shape
    const jTd = await jsonCore(env, '/takedown', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slug: 'brand-new-block' })
    });
    assert.equal(jTd.status, 200);
    assert.deepEqual(jTd.data, { ok: true, slug: 'brand-new-block', status: 'taken-down' });
    assert.equal(await slugState(env, 'brand-new-block'), 'blocked');

    // Accept: application/json with form body also returns JSON status 'taken-down'
    const jTd2 = await jsonCore(env, '/takedown', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: 'slug=accept-block'
    });
    assert.deepEqual(jTd2.data, { ok: true, slug: 'accept-block', status: 'taken-down' });

    // Invalid slug takedown -> 400, never blocks weird keys
    const badTd = await jsonCore(env, '/takedown', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slug: '../admin' })
    });
    assert.equal(badTd.status, 400);

    // Never-born family HTML -> friendly 404 (not 410 takedown), JSON -> 404
    const neverRes = await core(env, '/f/never-been-here/');
    assert.equal(neverRes.status, 404);
    assert.equal(neverRes.headers.get('cache-control'), 'no-store');
    const neverHtml = await neverRes.text();
    assert.ok(neverHtml.includes('This family address is not open yet. If an agent set up a family here, open the claim link it gave you so its keys can be made in a browser — or start your own family below.'));
    assert.ok(neverHtml.includes('href="/new"') && neverHtml.includes('href="/"') && neverHtml.includes(CREDIT_LINE));
    assert.ok(!/<script\b/i.test(neverHtml) && !neverHtml.includes('taken down or'));
    assert.equal((await core(env, '/f/never-been-here/family.json')).status, 404);

    // Blocks never expire with time
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 100 * 365 * 24 * 3600 * 1000;
      assert.equal((await core(env, '/f/target-page/')).status, 410);
      assert.equal(await slugState(env, 'target-page'), 'blocked');
    } finally {
      Date.now = realNow;
    }
  } finally {
    m.restore();
  }
});

test('Logs hygiene: intercept console.log/error/warn/info across full flows — zero addresses, IPs, sigs, slugs, tokens, nonces', async () => {
  const captured = [];
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const k of Object.keys(orig)) {
    console[k] = (...args) => { captured.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); };
  }

  const env = makeEnv();
  const owner = await makeOwner();
  const claimTokenRef = { token: '' };
  let m;
  try {
    // 1. Pin failure with addresses/signatures
    const bPin = await eip3009Body(env, rawDraftFor('Secret Family Name', { slug: 'secret-family' }), owner.owner_pub);
    m = defaultNetMock();
    bPin.authorization.to = '0x9999999999999999999999999999999999999999';
    await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(bPin) });

    // 2. Successful paid birth on secret-family
    const bOk = await eip3009Body(env, rawDraftFor('Secret Family Name', { slug: 'secret-family' }), owner.owner_pub);
    await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(bOk) });

    // 3. Nonce replay failure
    await jsonCore(env, '/api/birth', { method: 'POST', body: JSON.stringify(bOk) });

    // 4. Pages + JSON + slug checks (including address-like slug param)
    await core(env, '/f/secret-family/');
    await core(env, '/f/secret-family/family.json');
    await core(env, '/api/slug/0x9999999999999999999999999999999999999999');

    // 5. Claim GET + POST wrong sig + POST ok on free claim
    const d = validateDraft(rawDraftFor('Claim Secret', { slug: 'mint-secret-words' })).draft;
    const pub = { ...d }; delete pub.values;
    const c = await createClaim(env, { slug: 'mint-secret-words', draft: pub, madeBy: { agent: 'Muse' } });
    claimTokenRef.token = c.token;
    await core(env, '/api/v1/claim/' + c.token);
    await jsonCore(env, '/api/v1/claim', {
      method: 'POST', body: JSON.stringify({ token: c.token, owner_pub: owner.owner_pub, signature: SIG })
    });
    const th = await sha256HexLocal(c.token);
    const okSig = await owner.sign(claimMessage('mint-secret-words', th, owner.owner_pub));
    await jsonCore(env, '/api/v1/claim', {
      method: 'POST', body: JSON.stringify({ token: c.token, owner_pub: owner.owner_pub, signature: okSig })
    });

    // 6. Takedown flow (logs takedown with fixed route only)
    await core(env, '/takedown/?slug=secret-family');
    await jsonCore(env, '/takedown', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slug: 'secret-family' })
    });

    // 7. Simulated KV outage on a route containing slug name — must NOT bubble to conductor catch logging pathname
    env.FAMILIES.failGets = true;
    const outageRes = await workerRouter.fetch(
      new Request('https://myagentfamily.com/api/slug/secret-family'),
      env,
      {}
    );
    assert.equal(outageRes.status, 500);
    env.FAMILIES.failGets = false;
  } finally {
    if (m) m.restore();
    for (const k of Object.keys(orig)) console[k] = orig[k];
  }

  assert.ok(captured.length > 5, 'expected log lines to be captured and checked, got ' + captured.length);
  for (const line of captured) {
    assert.equal(/0x[0-9a-fA-F]{40}/.test(line), false, 'address found in log: ' + line);
    assert.equal(/0x[0-9a-fA-F]{64}/.test(line), false, 'tx/nonce hex found in log: ' + line);
    assert.equal(/0x[0-9a-fA-F]{130}/.test(line), false, 'signature hex found in log: ' + line);
    assert.equal(line.includes(SIG), false, 'signature string in log');
    assert.equal(line.includes(claimTokenRef.token), false, 'claim token leaked in log');
    assert.equal(line.includes('secret-family') || line.includes('mint-secret-words') || line.includes('leaktest'), false, 'slug leaked in log: ' + line);
    assert.equal(line.includes(PAY_TO) || line.includes(FROM_ADDR), false, 'address string in log');
    assert.equal(/(?:\d{1,3}\.){3}\d{1,3}/.test(line), false, 'IP-like string in log: ' + line);
    assert.equal(line.includes('Load failed'), false);

    // Every emitted line is strict { route, ok, reason } JSON
    const parsed = JSON.parse(line);
    assert.deepEqual(Object.keys(parsed).sort(), ['ok', 'reason', 'route']);
    assert.equal(typeof parsed.route, 'string');
    assert.equal(typeof parsed.ok, 'boolean');
    assert.equal(typeof parsed.reason, 'string');
  }
});

test('computeDraftHash used by hold is stable and exported helpers agree with INTERFACES §4', async () => {
  const d = validateDraft(rawDraftFor('Hash Check', { slug: 'hash-check' })).draft;
  const pub = { ...d }; delete pub.values;
  assert.equal(await computeDraftHash(d), await computeDraftHash(pub));
  assert.equal(typeof handleCore, 'function');
  assert.equal(typeof getPaymentConfig, 'function');
});
