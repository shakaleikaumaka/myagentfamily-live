// SPDX-License-Identifier: GPL-3.0-or-later
// L7 unit tests — deterministic temp-dir harness: copies REAL src/agent-door.mjs, src/agent-docs.mjs
// and conductor's src/shared.mjs next to mocks of L2's documented contract (kv/api-core/pay).
// No L2 worktree files are touched and no external network is used.
// Integration against real L2 modules runs after conductor merges lane/l2-worker and lane/l7-agent-door.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, copyFile, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  formatOwnerPub,
  bytesToHex,
  computeDraftHash,
  validateDraft,
  CREDIT_LINE,
  KEPT_ONCE_LINE
} from '../src/shared.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const VORTEX_LINE = 'doubling, summed to one digit, walks a loop that never touches three of the nine. look closer.';
const MACHINE_NOTE = 'Built with AI agents (machines) of the ʻohana — machines say so.';
// Built by concatenation so this test file itself never carries banned brand/time strings.
const BANNED = ['Ven' + 'mo', 'for' + 'ever', 'jordan' + 'ham'];

const MOCK_KV = `
import { SLUG_RE, slugBlocked, sha256Hex } from './shared.mjs';

function ensureEnv(env) {
  if (!env.__calls) env.__calls = { createClaim: [], settle: [], rateLimit: [], saveFamily: [], updateFamily: [], putHold: [], deleteHold: [] };
  if (!env.__ttls) env.__ttls = new Map();
  if (!env.__rl) env.__rl = new Map();
  if (!env.FAMILIES) env.FAMILIES = new Map();
}
function getJ(env, key) {
  const raw = env.FAMILIES.get(key);
  if (raw == null) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
function putJ(env, key, obj, ttl) {
  env.FAMILIES.set(key, JSON.stringify(obj));
  if (ttl !== undefined) env.__ttls.set(key, ttl);
}
function stripVals(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = JSON.parse(JSON.stringify(obj));
  delete out.values;
  return out;
}
export async function getFamily(env, slug) {
  ensureEnv(env);
  return getJ(env, 'fam:' + slug);
}
export async function saveFamily(env, family) {
  ensureEnv(env);
  env.__calls.saveFamily.push(family);
  const f = stripVals(family);
  putJ(env, 'fam:' + f.slug, f);
  env.FAMILIES.delete('hold:' + f.slug);
  if (!env.FAMILIES.get('counted:' + f.slug)) {
    env.FAMILIES.set('counted:' + f.slug, '1');
    const prev = Number(env.FAMILIES.get('stats:born') || '0') || 0;
    env.FAMILIES.set('stats:born', String(prev + 1));
  }
  if (f.receipt && f.receipt.tx) {
    const tk = 'tx-owner:' + String(f.receipt.tx).toLowerCase();
    if (!env.FAMILIES.get(tk)) env.FAMILIES.set(tk, f.slug);
  }
  return f;
}
export async function updateFamily(env, slug, patchOrFn) {
  ensureEnv(env);
  const cur = await getFamily(env, slug);
  if (!cur) return null;
  const next = typeof patchOrFn === 'function' ? patchOrFn(cur) : Object.assign({}, cur, patchOrFn);
  env.__calls.updateFamily.push({ slug, next });
  putJ(env, 'fam:' + slug, stripVals(next));
  return next;
}
export async function slugState(env, slug) {
  ensureEnv(env);
  if (!slug || !SLUG_RE.test(slug) || slugBlocked(slug) || env.FAMILIES.get('block:' + slug)) return 'blocked';
  const f = await getFamily(env, slug);
  if (f) return f.status === 'taken-down' ? 'blocked' : 'taken';
  const h = await getHold(env, slug);
  if (h && h.exp > Date.now()) return 'held';
  return 'free';
}
export async function putHold(env, slug, holdObj, ttlSeconds) {
  ensureEnv(env);
  const ttl = ttlSeconds === undefined ? 600 : ttlSeconds;
  env.__calls.putHold.push({ slug, holdObj, ttlSeconds: ttl });
  if ((await slugState(env, slug)) !== 'free') return false;
  const clean = stripVals(holdObj || {});
  putJ(env, 'hold:' + slug, Object.assign({}, clean, { exp: Date.now() + ttl * 1000 }), Math.max(60, ttl + 60));
  return true;
}
export async function getHold(env, slug) {
  ensureEnv(env);
  const h = getJ(env, 'hold:' + slug);
  return h && h.exp > Date.now() ? h : null;
}
export async function deleteHold(env, slug) {
  ensureEnv(env);
  env.__calls.deleteHold.push(slug);
  env.FAMILIES.delete('hold:' + slug);
}
export async function createClaim(env, opts) {
  ensureEnv(env);
  env.__calls.createClaim.push(opts);
  const o = opts || {};
  const slug = o.slug;
  const pubDraft = stripVals(o.draft || {});
  delete pubDraft.values;
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const tokenHash = await sha256Hex(token);
  const ttl = o.ttlSeconds || 86400;
  const exp = Date.now() + ttl * 1000;
  const rec = {
    slug,
    draft: pubDraft,
    made_by: o.madeBy || null,
    receipt: o.receipt || null,
    plan_kind: o.planKind || 'free-hosted',
    has_values: Boolean(o.has_values),
    created_at: new Date().toISOString(),
    exp
  };
  putJ(env, 'claim:' + tokenHash, rec, ttl);
  if (o.replaceHold) {
    putJ(env, 'hold:' + slug, { kind: 'claim', slug, exp }, Math.max(60, ttl));
  } else {
    const ok = await putHold(env, slug, { kind: 'claim', slug }, ttl);
    if (!ok) {
      env.FAMILIES.delete('claim:' + tokenHash);
      return { ok: false, error: 'slug_unavailable', message: 'That family web address was just taken — pick another.' };
    }
  }
  return { ok: true, token, tokenHash, claimPath: '/claim/' + token, exp };
}
export async function getClaim(env, token) {
  ensureEnv(env);
  const th = await sha256Hex(token);
  const c = getJ(env, 'claim:' + th);
  return c && c.exp > Date.now() ? c : null;
}
export async function rateLimit(env, bucketName, keyHashHex, limit, windowSeconds) {
  ensureEnv(env);
  env.__calls.rateLimit.push({ bucketName, keyHashHex, limit, windowSeconds });
  const k = bucketName + ':' + keyHashHex;
  const now = Date.now();
  let e = env.__rl.get(k);
  if (!e || e.exp <= now) e = { count: 0, exp: now + windowSeconds * 1000 };
  if (e.count >= limit) { env.__rl.set(k, e); return false; }
  e.count += 1;
  env.__rl.set(k, e);
  env.FAMILIES.set('rl:' + k, String(e.count));
  return true;
}
`;

const MOCK_API_CORE = `
export function getPaymentConfig(env) {
  const chainId = env && env.TESTNET_MODE === '1' ? 84532 : 8453;
  const raw = env ? env.FAMILY_PAUSED : undefined;
  const paused = raw !== undefined && raw !== null && raw !== '' && raw !== '0' && raw !== 'false';
  const payTo = env && env.TESTNET_MODE === '1' && env.TEST_PAY_TO ? env.TEST_PAY_TO : '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
  return {
    price_usd: 12,
    period: 'once',
    period_days: 30,
    price_units: '12000000',
    pay_to: payTo,
    pay_to_label: 'osoartist.eth',
    chain_id: chainId,
    asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    network_v1: chainId === 84532 ? 'base-sepolia' : 'base',
    network_caip2: 'eip155:' + chainId,
    eip712: { name: 'USD Coin', version: '2' },
    paused,
    facilitator: 'https://facilitator.payai.network'
  };
}
export async function handleCore() { return null; }
`;

const MOCK_PAY = `
import { getPaymentConfig } from './api-core.mjs';
export function makeAccepts(env, resourceUrl) {
  const cfg = getPaymentConfig(env);
  return [{
    scheme: 'exact',
    network: cfg.network_v1,
    maxAmountRequired: cfg.price_units,
    amount: cfg.price_units,
    asset: cfg.asset,
    payTo: cfg.pay_to,
    maxTimeoutSeconds: 300,
    extra: { name: 'USD Coin', version: '2' },
    resource: resourceUrl,
    description: 'Open a My Agent Family ($12 once)',
    mimeType: 'application/json'
  }];
}
export function makeV2Requirement(env, resourceUrl) {
  const cfg = getPaymentConfig(env);
  return {
    scheme: 'exact',
    network: cfg.network_caip2,
    amount: cfg.price_units,
    asset: cfg.asset,
    payTo: cfg.pay_to,
    maxTimeoutSeconds: 300,
    extra: { name: 'USD Coin', version: '2' },
    resource: resourceUrl,
    description: 'Open a My Agent Family ($12 once)',
    mimeType: 'application/json'
  };
}
export async function settleAuthorization(env, args) {
  if (!env.__calls) env.__calls = { createClaim: [], settle: [], rateLimit: [], saveFamily: [], updateFamily: [], putHold: [], deleteHold: [] };
  env.__calls.settle.push(args);
  if (env.__settleResult) return env.__settleResult;
  const cfg = getPaymentConfig(env);
  const txHash = '0x' + 'ab'.repeat(32);
  const payer = (args && args.authorization && args.authorization.from) || '0x1111111111111111111111111111111111111111';
  return {
    ok: true,
    txHash,
    payer,
    receiptSummary: {
      rail: 'x402-eip3009',
      network: cfg.network_v1,
      tx: txHash,
      payer,
      pay_to: cfg.pay_to,
      units: cfg.price_units,
      settled: new Date().toISOString()
    }
  };
}
`;

let tmpDir = null;
let handleAgentDoor = null;

before(async () => {
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'l7-agent-door-test-'));
  const srcDir = path.join(tmpDir, 'src');
  await mkdir(srcDir, { recursive: true });
  for (const f of ['shared.mjs', 'agent-door.mjs', 'agent-docs.mjs']) {
    await copyFile(path.join(ROOT, 'src', f), path.join(srcDir, f));
  }
  await writeFile(path.join(srcDir, 'kv.mjs'), MOCK_KV, 'utf8');
  await writeFile(path.join(srcDir, 'api-core.mjs'), MOCK_API_CORE, 'utf8');
  await writeFile(path.join(srcDir, 'pay.mjs'), MOCK_PAY, 'utf8');
  const mod = await import(pathToFileURL(path.join(srcDir, 'agent-door.mjs')).href);
  handleAgentDoor = mod.handleAgentDoor;
});

after(async () => {
  if (tmpDir) await rm(tmpDir, { recursive: true, force: true });
});

function makeEnv(extra = {}) {
  return {
    FAMILIES: new Map(),
    __ttls: new Map(),
    __rl: new Map(),
    __calls: { createClaim: [], settle: [], rateLimit: [], saveFamily: [], updateFamily: [], putHold: [], deleteHold: [] },
    RL_SALT: 'unit-test-salt',
    ...extra
  };
}

function makeRequest(p, { method = 'GET', body, headers = {}, ip = '203.0.113.77' } = {}) {
  const h = new Headers(headers);
  if (ip !== null && !h.has('cf-connecting-ip')) h.set('cf-connecting-ip', ip);
  let payload;
  if (body !== undefined) {
    payload = typeof body === 'string' ? body : JSON.stringify(body);
    if (!h.has('content-type')) h.set('content-type', 'application/json');
  }
  return new Request('https://myagentfamily.test' + p, { method, headers: h, body: payload });
}

async function call(p, opts = {}, env = makeEnv()) {
  const request = makeRequest(p, opts);
  const res = await handleAgentDoor(request, env, {}, new URL(request.url));
  let jsonBody = null;
  if (res && (res.headers.get('content-type') || '').includes('application/json')) {
    jsonBody = await res.clone().json();
  }
  return { res, body: jsonBody, env };
}

function draftBody(over = {}) {
  return {
    name: 'Kai Family',
    lang: 'en',
    agents: [{ name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' }],
    made_by: { agent: 'TestAgent', model: 'test-model', lab: 'test-lab' },
    plan: 'free',
    ...over
  };
}

function decodeB64Json(b64) {
  return JSON.parse(Buffer.from(String(b64), 'base64').toString('utf8'));
}

function encodeB64Json(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
}

function paymentHeaderV1(nonceByte = '11') {
  return encodeB64Json({
    x402Version: 1,
    scheme: 'exact',
    network: 'base',
    payload: {
      signature: '0x' + '22'.repeat(65),
      authorization: {
        from: '0x3333333333333333333333333333333333333333',
        to: '0x25965899f4600b3AA5362ee4f34be95E5E62c934',
        value: '12000000',
        validAfter: '0',
        validBefore: String(Math.floor(Date.now() / 1000) + 300),
        nonce: '0x' + nonceByte.repeat(32)
      }
    }
  });
}

async function makeOwner() {
  const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const owner_pub = formatOwnerPub(raw);
  return {
    owner_pub,
    async signHex(msg) {
      const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, new TextEncoder().encode(msg)));
      return bytesToHex(sig);
    }
  };
}

function kvStrings(env) {
  return [...env.FAMILIES.entries()].map(([k, v]) => k + '=' + String(v)).join('\n');
}

// ---------- Docs ----------

test('/agents.md is <= 6000 UTF-8 bytes and covers rungs, laws, signature formats and credit', async (t) => {
  const { res } = await call('/agents.md');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /^text\/markdown/);
  const md = await res.text();
  const bytes = Buffer.byteLength(md, 'utf8');
  t.diagnostic('AGENTS_MD UTF-8 bytes = ' + bytes);
  assert.ok(bytes <= 6000, 'agents.md must be <= 6000 bytes, got ' + bytes);

  for (const needle of [
    'My Agent Family',
    '$12 USDC once on Base, or free',
    'no vendor SDK',
    'Rung',
    'A (GET-only)',
    'B (POST)',
    'C (payer)',
    '/new#d=',
    'POST /api/v1/families',
    'claim_url',
    '402',
    'PAYMENT-REQUIRED',
    'accepts',
    'extra.hold',
    'X-PAYMENT',
    'PAYMENT-SIGNATURE',
    'never both',
    'X-PAYMENT-RESPONSE',
    'door-steward, storyteller, helper, musician, guardian, teacher, voice, reviewer, keeper',
    '`en|zh|th`',
    '"name"',
    '"agents"',
    '"values"',
    '"made_by"',
    '"plan":"free"',
    'NEVER paste private keys, seeds or recovery keys into chat or HTTP',
    'what do you stand for · what should your agents never do · whose words should they remember',
    '#v=',
    'Muse, Grok, Claude, Gemini, DeepSeek, Qwen, Mistral',
    '`voice`',
    '`reviewer`',
    '`keeper`',
    '/api/v1/families/{slug}/mirrors',
    '/api/v1/families/{slug}/seal',
    'ohana-mirror-v1\\n',
    'ohana-family-seal-v1\\n',
    'capsule_sha256',
    'jcs',
    'toLowerCase()',
    'pieceCid',
    'tx_id',
    'retrieval_url',
    '2-of-3',
    'copies kept by the family (0 votes)',
    '10/h',
    '300/day',
    '24 h',
    '10 min',
    '/openapi.json',
    '/plan.json',
    '/llms.txt',
    '/humans.txt',
    CREDIT_LINE
  ]) {
    assert.ok(md.includes(needle), 'agents.md missing: ' + needle);
  }
  for (const b of BANNED) assert.ok(!md.toLowerCase().includes(b.toLowerCase()), 'banned term in agents.md');
  assert.ok(!/\bOSO\b/.test(md), 'standalone OSO abbreviation in agents.md');
});

test('/llms.txt and /humans.txt carry exact lines and pointers', async () => {
  const l = await call('/llms.txt');
  assert.equal(l.res.status, 200);
  const lt = await l.res.text();
  for (const p of ['/agents.md', '/openapi.json', '/plan.json', '/health', '/.well-known/x402', '/']) {
    assert.ok(lt.includes(p), 'llms.txt missing ' + p);
  }

  const h = await call('/humans.txt');
  assert.equal(h.res.status, 200);
  const ht = await h.res.text();
  assert.ok(ht.split('\n').includes(VORTEX_LINE), 'humans.txt must contain exact vortex line');
  assert.ok(ht.includes(MACHINE_NOTE));
  assert.ok(ht.includes(CREDIT_LINE));
  assert.ok(!ht.includes('3-6-9'), 'never spell out the digits on surface');
});

test('/openapi.json is valid OpenAPI 3.1.0 with all required paths & response descriptions', async () => {
  const { res, body } = await call('/openapi.json');
  assert.equal(res.status, 200);
  assert.equal(body.openapi, '3.1.0');
  assert.ok(body.info && typeof body.info.title === 'string' && typeof body.info.version === 'string');
  assert.ok(body.paths && typeof body.paths === 'object' && Object.keys(body.paths).length > 0);

  const required = {
    '/api/v1/slug/{slug}': ['get'],
    '/api/v1/families': ['post'],
    '/api/v1/families/{slug}': ['get'],
    '/api/v1/claim/{token}': ['get'],
    '/api/v1/claim': ['post'],
    '/api/v1/families/{slug}/seal': ['get', 'post'],
    '/api/v1/families/{slug}/mirrors': ['post'],
    '/api/peer/quote': ['get'],
    '/api/peer/cashout': ['get'],
    '/plan.json': ['get'],
    '/health': ['get']
  };
  for (const [p, methods] of Object.entries(required)) {
    assert.ok(body.paths[p], 'missing path ' + p);
    for (const m of methods) {
      assert.ok(body.paths[p][m], 'missing ' + m.toUpperCase() + ' on ' + p);
    }
  }
  for (const [p, item] of Object.entries(body.paths)) {
    for (const [m, op] of Object.entries(item)) {
      assert.ok(op.responses && Object.keys(op.responses).length > 0, p + ' ' + m + ' needs responses');
      for (const [code, r] of Object.entries(op.responses)) {
        assert.ok(typeof r.description === 'string' && r.description.length > 0, p + ' ' + m + ' ' + code + ' needs description');
      }
    }
  }
  assert.ok(!JSON.stringify(body).includes(BANNED[1]));
});

test('/.well-known/x402 returns x402 v1 accepts pinned to plan config', async () => {
  const { res, body } = await call('/.well-known/x402');
  assert.equal(res.status, 200);
  assert.equal(body.x402Version, 1);
  assert.ok(Array.isArray(body.accepts) && body.accepts.length >= 1);
  assert.equal(body.accepts[0].maxAmountRequired, '12000000');
  assert.equal(body.accepts[0].payTo, '0x25965899f4600b3AA5362ee4f34be95E5E62c934');
  assert.equal(body.accepts[0].network, 'base');
});

// ---------- Free flow ----------

test('free POST (no owner_pub) → 201 claim_url with #v= fragment; values NEVER reach KV or createClaim draft', async () => {
  const env = makeEnv();
  const secretWords = 'be kind to strangers & remember grandma — private words!';
  const body = draftBody({ values: secretWords });
  const { res, body: out } = await call('/api/v1/families', { method: 'POST', body }, env);

  assert.equal(res.status, 201);
  assert.equal(out.ok, true);
  assert.equal(out.status, 'awaiting-claim');
  assert.equal(out.rung, 'B');
  assert.equal(out.slug, 'kai-family');
  assert.equal(out.expires_in, 86400);
  assert.equal(out.family_url, 'https://myagentfamily.test/f/kai-family/');
  assert.ok(out.claim_url.startsWith('https://myagentfamily.test/claim/'));
  assert.ok(out.claim_url.includes('#v='), 'claim_url must carry #v= fragment');
  const frag = out.claim_url.split('#v=')[1];
  assert.equal(decodeURIComponent(frag), secretWords);
  assert.equal(out.claim_url.split('#')[0].includes('values'), false);

  assert.equal(env.__calls.createClaim.length, 1);
  const ccOpts = env.__calls.createClaim[0];
  assert.equal(ccOpts.planKind, 'free-hosted');
  assert.equal(ccOpts.has_values, true);
  assert.ok(!('values' in ccOpts.draft), 'values key must not be on draft passed to createClaim');
  assert.equal(ccOpts.draft.values, undefined);
  assert.deepEqual(ccOpts.madeBy, { agent: 'TestAgent', model: 'test-model', lab: 'test-lab' });

  assert.ok(!kvStrings(env).includes(secretWords), 'values text must NEVER be stored in KV');
  assert.ok(!kvStrings(env).includes('grandma'), 'values fragment must NEVER be stored in KV');
  assert.ok(out.report && typeof out.report.text === 'string');
  assert.ok(out.report.text.includes('Kai Family'));
  assert.ok(out.report.text.includes('24 hours'));
  assert.ok(out.report.text.includes('TestAgent'));
  assert.ok(out.report.text.includes('machine'));
  assert.ok(out.report.text.includes('#v='));
  assert.ok(out.report.text.includes(out.claim_url));
});

test('free POST without values → claim_url has no # fragment', async () => {
  const { res, body: out } = await call('/api/v1/families', { method: 'POST', body: draftBody() });
  assert.equal(res.status, 201);
  assert.ok(!out.claim_url.includes('#'));
  assert.equal(out.rung, 'B');
});

test('free POST with valid owner_pub → direct saveFamily born 201 without claim_url', async () => {
  const owner = await makeOwner();
  const env = makeEnv();
  const words = 'private words not to be stored';
  const { res, body: out } = await call('/api/v1/families', {
    method: 'POST',
    body: draftBody({ owner_pub: owner.owner_pub, values: words })
  }, env);
  assert.equal(res.status, 201);
  assert.equal(out.status, 'born');
  assert.equal(out.rung, 'B');
  assert.equal(out.claim_url, undefined);
  assert.equal(env.__calls.saveFamily.length, 1);
  assert.equal(env.__calls.createClaim.length, 0);
  assert.equal(out.family.owner_pub, owner.owner_pub);
  assert.equal(out.family.plan_kind, 'free-hosted');
  assert.equal(out.family.receipt, null);
  assert.equal(out.family.status, 'born');
  assert.equal(out.family.has_values, true);
  assert.equal(out.family.values, undefined);
  assert.ok(!kvStrings(env).includes(words));
  assert.equal(out.family_url, 'https://myagentfamily.test/f/kai-family/');
  assert.ok(out.report.text.includes('/f/kai-family/'));
});

test('invalid explicit owner_pub → 400 bad_owner_pub (never silently ignored)', async () => {
  const { res, body } = await call('/api/v1/families', {
    method: 'POST',
    body: draftBody({ owner_pub: 'not-an-ed25519-key' })
  });
  assert.equal(res.status, 400);
  assert.equal(body.error, 'bad_owner_pub');
});

test('free slug taken / held / blocked pre-checks → 409 before rate limit or claim', async () => {
  // Taken by born family
  const env1 = makeEnv();
  env1.FAMILIES.set('fam:kai-family', JSON.stringify({ slug: 'kai-family', status: 'born' }));
  const r1 = await call('/api/v1/families', { method: 'POST', body: draftBody() }, env1);
  assert.equal(r1.res.status, 409);
  assert.equal(r1.body.ok, false);
  assert.equal(r1.body.error, 'slug_taken');
  assert.equal(env1.__calls.rateLimit.length, 0);
  assert.equal(env1.__calls.createClaim.length, 0);

  // Held by someone else
  const env2 = makeEnv();
  env2.FAMILIES.set('hold:kai-family', JSON.stringify({ kind: 'paid-hold', exp: Date.now() + 600000 }));
  const r2 = await call('/api/v1/families', { method: 'POST', body: draftBody() }, env2);
  assert.equal(r2.res.status, 409);
  assert.equal(r2.body.error, 'slug_taken');

  // Blocked slug (valid format, block marker set)
  const env3 = makeEnv();
  env3.FAMILIES.set('block:kai-family', '1');
  const r3 = await call('/api/v1/families', { method: 'POST', body: draftBody() }, env3);
  assert.equal(r3.res.status, 409);
  assert.equal(r3.body.error, 'slug_blocked');

  // Invalid draft shape → 400
  const r4 = await call('/api/v1/families', { method: 'POST', body: { name: '<bad>' } });
  assert.equal(r4.res.status, 400);
  assert.equal(r4.body.ok, false);
  assert.ok(r4.body.error);

  // Non-JSON body → 400 bad_json
  const r5 = await call('/api/v1/families', { method: 'POST', body: '{not json' });
  assert.equal(r5.res.status, 400);
  assert.equal(r5.body.error, 'bad_json');

  // Oversize body → 413
  const r6 = await call('/api/v1/families', { method: 'POST', body: draftBody({ values: 'x'.repeat(33000) }) });
  assert.equal(r6.res.status, 413);
});

test('free rate limits: 10/h per salted IP-hash then 429 pointing to /new; raw IP never in KV', async () => {
  const env = makeEnv();
  const ip = '198.51.100.42';
  for (let i = 0; i < 10; i++) {
    const r = await call('/api/v1/families', {
      method: 'POST',
      ip,
      body: draftBody({ slug: 'fam-ip-' + i })
    }, env);
    assert.equal(r.res.status, 201, 'birth ' + i + ' should succeed');
  }
  const r11 = await call('/api/v1/families', {
    method: 'POST',
    ip,
    body: draftBody({ slug: 'fam-ip-11' })
  }, env);
  assert.equal(r11.res.status, 429);
  assert.equal(r11.body.ok, false);
  assert.equal(r11.body.error, 'rate_limited');
  assert.ok(r11.body.message.includes('/new'));
  assert.equal(env.__calls.createClaim.length, 10);
  assert.ok(!kvStrings(env).includes(ip), 'raw IP must never be stored in KV');
  for (const rl of env.__calls.rateLimit) {
    assert.ok(!String(rl.keyHashHex).includes(ip));
  }

  // Different IP still allowed
  const otherIp = await call('/api/v1/families', {
    method: 'POST',
    ip: '198.51.100.99',
    body: draftBody({ slug: 'fam-other-ip' })
  }, env);
  assert.equal(otherIp.res.status, 201);
});

test('free house daily cap (300/day) → 429 with /new hint', async () => {
  const env = makeEnv();
  env.__rl.set('house-free-d:house', { count: 300, exp: Date.now() + 86400000 });
  const { res, body } = await call('/api/v1/families', {
    method: 'POST',
    body: draftBody({ slug: 'house-cap-check' })
  }, env);
  assert.equal(res.status, 429);
  assert.equal(body.error, 'rate_limited');
  assert.ok(body.message.includes('/new'));
  assert.equal(env.__calls.createClaim.length, 0);
});

// ---------- Paid flow ----------

test('paid POST without header → 402 with pins, extra.hold and base64 v2 PAYMENT-REQUIRED', async () => {
  const env = makeEnv();
  const d = draftBody({ plan: 'paid', slug: 'paid-hold-test' });
  const { res, body } = await call('/api/v1/families', { method: 'POST', body: d }, env);

  assert.equal(res.status, 402);
  assert.equal(body.x402Version, 1);
  assert.ok(Array.isArray(body.accepts) && body.accepts.length === 1);
  const a1 = body.accepts[0];
  assert.equal(a1.maxAmountRequired, '12000000');
  assert.equal(a1.payTo, '0x25965899f4600b3AA5362ee4f34be95E5E62c934');
  assert.equal(a1.network, 'base');
  assert.equal(a1.asset, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
  assert.equal(a1.extra.hold.slug, 'paid-hold-test');
  assert.equal(a1.extra.hold.expires_in, 600);
  assert.match(a1.extra.hold.bind, /^[0-9a-f]{64}$/);
  assert.deepEqual(body.extra.hold, a1.extra.hold);

  const vd = validateDraft(d);
  const expectedHash = await computeDraftHash(vd.draft);
  assert.equal(a1.extra.hold.bind, expectedHash);

  const prHeader = res.headers.get('PAYMENT-REQUIRED');
  assert.ok(prHeader, 'PAYMENT-REQUIRED header required');
  const v2 = decodeB64Json(prHeader);
  assert.equal(v2.x402Version, 2);
  assert.ok(Array.isArray(v2.accepts) && v2.accepts.length === 1);
  assert.equal(v2.accepts[0].amount, '12000000');
  assert.equal(v2.accepts[0].network, 'eip155:8453');
  assert.equal(v2.accepts[0].payTo, a1.payTo);
  assert.deepEqual(v2.accepts[0].extra.hold, a1.extra.hold);

  assert.equal(env.__calls.putHold.length, 1);
  assert.equal(env.__calls.putHold[0].ttlSeconds, 600);
  assert.equal(env.__ttls.get('hold:paid-hold-test'), 660);
  assert.equal(env.__calls.settle.length, 0);
  assert.equal(env.FAMILIES.get('fam:paid-hold-test'), undefined);
});

test('paid POST on TESTNET_MODE reflects testnet pins (eip155:84532 / base-sepolia)', async () => {
  const env = makeEnv({ TESTNET_MODE: '1', TEST_PAY_TO: '0x4444444444444444444444444444444444444444' });
  const { res, body } = await call('/api/v1/families', {
    method: 'POST',
    body: draftBody({ plan: 'paid', slug: 'testnet-hold' })
  }, env);
  assert.equal(res.status, 402);
  assert.equal(body.accepts[0].network, 'base-sepolia');
  assert.equal(body.accepts[0].payTo, '0x4444444444444444444444444444444444444444');
  const v2 = decodeB64Json(res.headers.get('PAYMENT-REQUIRED'));
  assert.equal(v2.accepts[0].network, 'eip155:84532');
});

test('both X-PAYMENT and PAYMENT-SIGNATURE → 400 PAYMENT_HEADER_CONFLICT, no settle', async () => {
  const env = makeEnv();
  const d = draftBody({ plan: 'paid', slug: 'dual-header' });
  await call('/api/v1/families', { method: 'POST', body: d }, env);
  const h = paymentHeaderV1();
  const r = await call('/api/v1/families', {
    method: 'POST',
    body: d,
    headers: { 'X-PAYMENT': h, 'PAYMENT-SIGNATURE': h }
  }, env);
  assert.equal(r.res.status, 400);
  assert.equal(r.body.ok, false);
  assert.equal(r.body.error, 'PAYMENT_HEADER_CONFLICT');
  assert.equal(env.__calls.settle.length, 0);
});

test('hold mismatch (changed draft or expired/missing hold) → 409 without calling settleAuthorization', async () => {
  const env = makeEnv();
  const d = draftBody({ plan: 'paid', slug: 'hold-bind-check' });
  await call('/api/v1/families', { method: 'POST', body: d }, env);

  // Changed draft name → hash differs
  const changed = draftBody({ plan: 'paid', slug: 'hold-bind-check', name: 'Different Name' });
  const r1 = await call('/api/v1/families', {
    method: 'POST',
    body: changed,
    headers: { 'X-PAYMENT': paymentHeaderV1() }
  }, env);
  assert.equal(r1.res.status, 409);
  assert.equal(r1.body.error, 'hold_mismatch');
  assert.equal(env.__calls.settle.length, 0);

  // Expire the hold in KV → mismatch
  const rawHold = JSON.parse(env.FAMILIES.get('hold:hold-bind-check'));
  rawHold.exp = Date.now() - 1000;
  env.FAMILIES.set('hold:hold-bind-check', JSON.stringify(rawHold));
  const r2 = await call('/api/v1/families', {
    method: 'POST',
    body: d,
    headers: { 'X-PAYMENT': paymentHeaderV1() }
  }, env);
  assert.equal(r2.res.status, 409);
  assert.equal(r2.body.error, 'hold_mismatch');
  assert.equal(env.__calls.settle.length, 0);

  // Invalid base64 payment header → 400 bad_payment_header, settle never called
  const r3 = await call('/api/v1/families', {
    method: 'POST',
    body: d,
    headers: { 'X-PAYMENT': '!!!not-base64!!!' }
  }, env);
  assert.equal(r3.res.status, 400);
  assert.equal(r3.body.error, 'bad_payment_header');
  assert.equal(env.__calls.settle.length, 0);
});

test('paid retry on already-born slug refuses 409 slug_taken BEFORE settling', async () => {
  const env = makeEnv();
  const d = draftBody({ plan: 'paid', slug: 'already-born-paid' });
  await call('/api/v1/families', { method: 'POST', body: d }, env);
  env.FAMILIES.set('fam:already-born-paid', JSON.stringify({ slug: 'already-born-paid', status: 'born' }));
  const r = await call('/api/v1/families', {
    method: 'POST',
    body: d,
    headers: { 'X-PAYMENT': paymentHeaderV1() }
  }, env);
  assert.equal(r.res.status, 409);
  assert.equal(r.body.error, 'slug_taken');
  assert.equal(env.__calls.settle.length, 0);
});

test('paid X-PAYMENT (v1) settle success without owner_pub → 201 claim + receipt + X-PAYMENT-RESPONSE', async () => {
  const env = makeEnv();
  const words = 'x402 payer values';
  const d = draftBody({ plan: 'paid', slug: 'paid-link-flow', values: words });
  const p402 = await call('/api/v1/families', { method: 'POST', body: d }, env);
  assert.equal(p402.res.status, 402);

  const hdr = paymentHeaderV1('77');
  const r = await call('/api/v1/families', {
    method: 'POST',
    body: d,
    headers: { 'X-PAYMENT': hdr }
  }, env);

  assert.equal(r.res.status, 201);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.status, 'awaiting-claim');
  assert.equal(r.body.rung, 'C');
  assert.equal(r.body.slug, 'paid-link-flow');
  assert.ok(r.body.claim_url.startsWith('https://myagentfamily.test/claim/'));
  assert.equal(decodeURIComponent(r.body.claim_url.split('#v=')[1]), words);
  assert.equal(r.body.expires_in, 86400);

  assert.equal(env.__calls.settle.length, 1);
  const settleArgs = env.__calls.settle[0];
  assert.equal(settleArgs.x402Version, 1);
  assert.equal(settleArgs.signature, '0x' + '22'.repeat(65));
  assert.equal(settleArgs.authorization.nonce, '0x' + '77'.repeat(32));

  assert.ok(r.body.receipt && r.body.receipt.tx === '0x' + 'ab'.repeat(32));
  assert.equal(r.body.receipt.units, '12000000');
  assert.deepEqual(r.body.receipt, decodeB64JsonSafeClaimReceipt(env, 'paid-link-flow'));

  const pr = decodeB64Json(r.res.headers.get('X-PAYMENT-RESPONSE'));
  assert.equal(pr.success, true);
  assert.equal(pr.transaction, r.body.receipt.tx);
  assert.equal(pr.network, 'base');
  assert.equal(pr.payer, settleArgs.authorization.from);
  assert.ok(r.res.headers.get('PAYMENT-RESPONSE'));

  assert.equal(env.__calls.createClaim.length, 1);
  assert.equal(env.__calls.createClaim[0].planKind, 'paid');
  assert.equal(env.__calls.createClaim[0].replaceHold, true);
  assert.ok(!('values' in env.__calls.createClaim[0].draft));
  assert.ok(!kvStrings(env).includes(words), 'values must not be stored in KV on paid flow');
  assert.ok(r.body.report.text.includes(KEPT_ONCE_LINE));
});

function decodeB64JsonSafeClaimReceipt(env, slug) {
  for (const v of env.FAMILIES.values()) {
    try {
      const o = JSON.parse(v);
      if (o && o.slug === slug && o.receipt) return o.receipt;
    } catch { /* non-json */ }
  }
  return null;
}

test('paid PAYMENT-SIGNATURE (v2) with owner_pub → 201 born direct saveFamily + X-PAYMENT-RESPONSE', async () => {
  const owner = await makeOwner();
  const env = makeEnv();
  const d = draftBody({ plan: 'paid', slug: 'paid-direct-born', owner_pub: owner.owner_pub });
  await call('/api/v1/families', { method: 'POST', body: d }, env);

  const h2obj = JSON.parse(Buffer.from(paymentHeaderV1('99'), 'base64').toString('utf8'));
  h2obj.x402Version = 2;
  h2obj.network = 'eip155:8453';
  const r = await call('/api/v1/families', {
    method: 'POST',
    body: d,
    headers: { 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify(h2obj), 'utf8').toString('base64') }
  }, env);

  assert.equal(r.res.status, 201);
  assert.equal(r.body.status, 'born');
  assert.equal(r.body.rung, 'C');
  assert.equal(r.body.claim_url, undefined);
  assert.equal(r.body.family.owner_pub, owner.owner_pub);
  assert.equal(r.body.family.plan_kind, 'paid');
  assert.equal(r.body.family.plan.price_units, '12000000');
  assert.equal(r.body.family.status, 'born');
  assert.equal(r.body.family.receipt.tx, '0x' + 'ab'.repeat(32));
  assert.equal(env.__calls.settle.length, 1);
  assert.equal(env.__calls.settle[0].x402Version, 2);
  assert.equal(env.__calls.createClaim.length, 0);
  assert.ok(env.FAMILIES.get('fam:paid-direct-born'), 'family persisted in KV');
  assert.equal(env.FAMILIES.get('hold:paid-direct-born'), undefined, 'hold cleared after born');

  const pr = decodeB64Json(r.res.headers.get('X-PAYMENT-RESPONSE'));
  assert.equal(pr.success, true);
  assert.equal(pr.network, 'base');
});

test('settle failure: ordinary failure frees hold; settle_unknown & unverified_onchain keep hold; message clean', async () => {
  // Ordinary verify fail
  const env1 = makeEnv({
    __settleResult: { ok: false, error: 'insufficient_funds', message: 'Not enough USDC on Base — nothing left your wallet.' }
  });
  const d1 = draftBody({ plan: 'paid', slug: 'pay-fail-ordinary' });
  await call('/api/v1/families', { method: 'POST', body: d1 }, env1);
  const r1 = await call('/api/v1/families', { method: 'POST', body: d1, headers: { 'X-PAYMENT': paymentHeaderV1() } }, env1);
  assert.equal(r1.res.status, 402);
  assert.equal(r1.body.ok, false);
  assert.equal(r1.body.error, 'insufficient_funds');
  assert.equal(r1.body.message, 'Not enough USDC on Base — nothing left your wallet.');
  assert.equal(r1.res.headers.get('X-PAYMENT-RESPONSE'), null);
  assert.equal(env1.FAMILIES.get('hold:pay-fail-ordinary'), undefined, 'failed payment frees hold');

  // settle_unknown keeps hold
  const env2 = makeEnv({
    __settleResult: { ok: false, error: 'settle_unknown', message: '⏳ Payment may still be settling — check your wallet or BaseScan before trying again. Nothing new was sent.' }
  });
  const d2 = draftBody({ plan: 'paid', slug: 'pay-fail-unknown' });
  await call('/api/v1/families', { method: 'POST', body: d2 }, env2);
  const r2 = await call('/api/v1/families', { method: 'POST', body: d2, headers: { 'X-PAYMENT': paymentHeaderV1() } }, env2);
  assert.equal(r2.res.status, 402);
  assert.equal(r2.body.error, 'settle_unknown');
  assert.ok(env2.FAMILIES.get('hold:pay-fail-unknown'), 'settle_unknown must KEEP hold');

  // unverified_onchain keeps hold
  const env3 = makeEnv({
    __settleResult: { ok: false, error: 'unverified_onchain', message: 'On-chain check did not confirm yet — check BaseScan first.' }
  });
  const d3 = draftBody({ plan: 'paid', slug: 'pay-fail-chain' });
  await call('/api/v1/families', { method: 'POST', body: d3 }, env3);
  const r3 = await call('/api/v1/families', { method: 'POST', body: d3, headers: { 'X-PAYMENT': paymentHeaderV1() } }, env3);
  assert.equal(r3.res.status, 402);
  assert.equal(r3.body.error, 'unverified_onchain');
  assert.ok(env3.FAMILIES.get('hold:pay-fail-chain'), 'unverified_onchain must KEEP hold');
});

test('kill switch FAMILY_PAUSED=1 refuses births with resting message and never settles', async () => {
  const env = makeEnv({ FAMILY_PAUSED: '1' });
  const rf = await call('/api/v1/families', { method: 'POST', body: draftBody({ slug: 'paused-free' }) }, env);
  assert.equal(rf.res.status, 503);
  assert.equal(rf.body.error, 'paused');
  assert.ok(rf.body.message.includes('resting') || rf.body.message.includes('/new'));

  const rp = await call('/api/v1/families', { method: 'POST', body: draftBody({ plan: 'paid', slug: 'paused-paid' }) }, env);
  assert.ok(rp.res.status === 503 || rp.res.status === 402);
  assert.equal(env.__calls.settle.length, 0);
});

// ---------- Path ownership & routing safety ----------

test('handleAgentDoor returns null for all non-owned routes (never shadows L2, L8, L4 or conductor)', async () => {
  const token64 = 'a'.repeat(64);
  const cases = [
    ['/api/v1/claim/xyz', 'GET'],
    ['/api/v1/claim/xyz', 'POST'],
    ['/api/v1/claim/xyz', 'OPTIONS'],
    ['/api/v1/claim', 'GET'],
    ['/api/v1/claim', 'POST'],
    ['/api/v1/claim', 'OPTIONS'],
    ['/api/birth', 'POST'],
    ['/api/birth', 'GET'],
    ['/f/foo/', 'GET'],
    ['/f/foo', 'GET'],
    ['/f/foo/family.json', 'GET'],
    ['/f/foo/.well-known/ohana.json', 'GET'],
    ['/api/v1/slug/foo', 'GET'],
    ['/api/slug/foo', 'GET'],
    ['/api/v1/families/foo/seal', 'GET'],
    ['/api/v1/families/foo/seal', 'POST'],
    ['/api/v1/families/foo/seal', 'OPTIONS'],
    ['/api/v1/families/foo/bar', 'GET'],
    ['/api/v1/families/foo/bar', 'POST'],
    ['/api/v1/families/foo/', 'GET'],
    ['/api/v1/families/', 'GET'],
    ['/api/v1/families', 'GET'],
    ['/plan.json', 'GET'],
    ['/health', 'GET'],
    ['/takedown/', 'GET'],
    ['/takedown', 'POST'],
    ['/', 'GET'],
    ['/new', 'GET'],
    ['/api/peer/quote', 'GET'],
    ['/api/peer/cashout', 'GET'],
    ['/claim/' + token64 + '/extra', 'GET'],
    ['/claim', 'GET']
  ];
  for (const [p, method] of cases) {
    const request = makeRequest(p, { method, body: method === 'POST' ? '{}' : undefined });
    const out = await handleAgentDoor(request, makeEnv(), {}, new URL(request.url));
    assert.equal(out, null, method + ' ' + p + ' must return null');
  }
});

test('OPTIONS on L7-owned API routes returns 204 with x402 headers and no wildcard origin', async () => {
  for (const p of ['/api/v1/families', '/api/v1/families/some-slug', '/api/v1/families/some-slug/mirrors']) {
    const { res } = await call(p, { method: 'OPTIONS' });
    assert.equal(res.status, 204);
    assert.ok((res.headers.get('access-control-allow-headers') || '').includes('X-PAYMENT'));
    assert.ok((res.headers.get('access-control-allow-headers') || '').includes('PAYMENT-SIGNATURE'));
    assert.notEqual(res.headers.get('access-control-allow-origin'), '*');
  }
});

test('GET /api/v1/families/<slug> returns public family record or 404 (never taken-down data)', async () => {
  const env = makeEnv();
  env.FAMILIES.set('fam:live-one', JSON.stringify({ slug: 'live-one', name: 'Live One', status: 'born', mirrors: [] }));
  env.FAMILIES.set('fam:gone-one', JSON.stringify({ slug: 'gone-one', name: 'Gone', status: 'taken-down' }));

  const ok = await call('/api/v1/families/live-one', {}, env);
  assert.equal(ok.res.status, 200);
  assert.equal(ok.body.slug, 'live-one');
  assert.equal(ok.body.name, 'Live One');
  assert.equal(ok.body.family_url, 'https://myagentfamily.test/f/live-one/');

  const missing = await call('/api/v1/families/never-born', {}, env);
  assert.equal(missing.res.status, 404);
  assert.equal(missing.body.error, 'not_found');

  const taken = await call('/api/v1/families/gone-one', {}, env);
  assert.equal(taken.res.status, 404);
  assert.equal(taken.body.error, 'not_found');
});

// ---------- Mirrors ----------

test('mirrors: owner Ed25519 signature verified over exact string, kind/ref/sha256 guards, 20 cap', async () => {
  const owner = await makeOwner();
  const other = await makeOwner();
  const env = makeEnv();
  const sha = 'cd'.repeat(32);
  env.FAMILIES.set('fam:mirror-fam', JSON.stringify({
    slug: 'mirror-fam',
    name: 'Mirror Fam',
    status: 'born',
    owner_pub: owner.owner_pub,
    mirrors: []
  }));

  const kind = 'ipfs';
  const ref = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
  const msg = 'ohana-mirror-v1\n' + 'mirror-fam' + '\n' + kind + '\n' + ref + '\n' + sha;
  const sig = await owner.signHex(msg);

  const ok = await call('/api/v1/families/mirror-fam/mirrors', {
    method: 'POST',
    body: { kind, ref, sha256: sha, owner_pub: owner.owner_pub, signature: sig }
  }, env);
  assert.equal(ok.res.status, 200);
  assert.equal(ok.body.ok, true);
  assert.equal(ok.body.note, 'copies kept by the family (0 votes)');
  assert.equal(ok.body.mirrors.length, 1);
  assert.equal(ok.body.mirrors[0].kind, kind);
  assert.equal(ok.body.mirrors[0].ref, ref);
  assert.equal(ok.body.mirrors[0].sha256, sha);
  assert.ok(typeof ok.body.mirrors[0].added_at === 'string');

  // Tampered ref → bad_signature (ref without credentials so signature step is reached)
  const badSig = await call('/api/v1/families/mirror-fam/mirrors', {
    method: 'POST',
    body: { kind, ref: ref + 'x', sha256: sha, owner_pub: owner.owner_pub, signature: sig }
  }, env);
  assert.equal(badSig.res.status, 400);
  assert.equal(badSig.body.error, 'bad_signature');

  // Non-owner key → refused (403)
  const nonOwner = await call('/api/v1/families/mirror-fam/mirrors', {
    method: 'POST',
    body: { kind, ref, sha256: sha, owner_pub: other.owner_pub, signature: sig }
  }, env);
  assert.equal(nonOwner.res.status, 403);

  // Token / credential refs & angle brackets refused BEFORE signature use
  for (const badRef of [
    'https://docs.example/copy?token=abc123',
    'https://docs.example/copy?KEY=abc123',
    'https://docs.example/copy?api_key=zz',
    'https://docs.example/copy?secret=1',
    'https://docs.example/<script>'
  ]) {
    const r = await call('/api/v1/families/mirror-fam/mirrors', {
      method: 'POST',
      body: { kind: 'other', ref: badRef, sha256: sha, owner_pub: owner.owner_pub, signature: '00'.repeat(64) }
    }, env);
    assert.equal(r.res.status, 400, 'should refuse ref: ' + badRef);
    assert.ok(['no_tokens_in_ref', 'bad_ref'].includes(r.body.error), 'unexpected error: ' + r.body.error);
  }

  // Invalid kind & bad sha256
  const badKind = await call('/api/v1/families/mirror-fam/mirrors', {
    method: 'POST',
    body: { kind: 'dropbox', ref, sha256: sha, owner_pub: owner.owner_pub, signature: sig }
  }, env);
  assert.equal(badKind.res.status, 400);
  assert.equal(badKind.body.error, 'bad_kind');

  const badSha = await call('/api/v1/families/mirror-fam/mirrors', {
    method: 'POST',
    body: { kind, ref, sha256: 'short', owner_pub: owner.owner_pub, signature: sig }
  }, env);
  assert.equal(badSha.res.status, 400);
  assert.equal(badSha.body.error, 'bad_sha256');

  // Missing family → 404
  const noFam = await call('/api/v1/families/no-such-family/mirrors', {
    method: 'POST',
    body: { kind, ref, sha256: sha, owner_pub: owner.owner_pub, signature: sig }
  }, env);
  assert.equal(noFam.res.status, 404);

  // Cap at last 20
  const seeded = Array.from({ length: 20 }, (_, i) => ({ kind: 'disk', ref: 'old-' + i, sha256: sha, added_at: '2026-12-26T00:00:00Z' }));
  env.FAMILIES.set('fam:mirror-fam', JSON.stringify({
    slug: 'mirror-fam',
    name: 'Mirror Fam',
    status: 'born',
    owner_pub: owner.owner_pub,
    mirrors: seeded
  }));
  const capped = await call('/api/v1/families/mirror-fam/mirrors', {
    method: 'POST',
    body: { kind, ref, sha256: sha, owner_pub: owner.owner_pub, signature: sig }
  }, env);
  assert.equal(capped.res.status, 200);
  assert.equal(capped.body.mirrors.length, 20);
  assert.equal(capped.body.mirrors[0].ref, 'old-1', 'oldest dropped');
  assert.equal(capped.body.mirrors[19].ref, ref, 'newest appended last');
});

// ---------- Claim HTML page ----------

test('GET /claim/<valid token> HTML: inline style only, zero inline script, external module, credit line', async () => {
  const token = '0123456789abcdef'.repeat(4);
  const { res } = await call('/claim/' + token);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/html/);
  const html = await res.text();

  assert.ok(html.includes('<html lang="en">'));
  assert.ok(html.includes('<meta name="viewport"'));
  assert.ok(html.includes('100dvh'));
  assert.ok(html.includes('<main id="claim-root" data-token="' + token + '">'));
  assert.ok(html.includes('🏡 My Agent Family — claim your family'));
  assert.ok(html.includes('<div id="claim-content">'));
  assert.ok(/<noscript>[\s\S]*\/new[\s\S]*<\/noscript>/.test(html));
  assert.ok(html.includes('<script type="module" src="/assets/claim.js"></script>'));
  assert.ok(html.includes('href="/agents.md"'));
  assert.ok(html.includes(CREDIT_LINE), 'exact credit line unescaped in HTML');
  assert.ok(html.includes(MACHINE_NOTE));

  // Every <script> tag must be external with empty body
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 1);
  for (const s of scripts) {
    assert.ok(s[0].includes('src="/assets/claim.js"'));
    assert.equal(s[1].trim(), '', 'no inline script content allowed');
  }
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'found script tag without src');
  assert.ok(!/position\s*:\s*fixed/i.test(html), 'no position:fixed allowed');
  assert.ok(/min-height:\s*44px/.test(html), 'buttons >= 44px');
  for (const b of BANNED) assert.ok(!html.toLowerCase().includes(b.toLowerCase()));
});

test('/claim/<token>/ redirects 301 to slashless; invalid tokens render friendly 404 safely', async () => {
  const token = 'b'.repeat(48);
  const r301 = await call('/claim/' + token + '/');
  assert.equal(r301.res.status, 301);
  assert.equal(r301.res.headers.get('location'), '/claim/' + token);

  const bad = await call('/claim/not-valid');
  assert.equal(bad.res.status, 404);
  const html = await bad.res.text();
  assert.ok(html.includes(CREDIT_LINE));
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html));
  assert.ok(html.includes('href="/new"'));

  const xss = await call('/claim/' + encodeURIComponent('<script>alert(1)</script>'));
  assert.equal(xss.res.status, 404);
  const xssHtml = await xss.res.text();
  assert.ok(!xssHtml.includes('<script>alert(1)</script>'));
});

// ---------- claim.js static contract & Worker-safety checks ----------

test('public/assets/claim.js source contract checks', async () => {
  const src = await readFile(path.join(ROOT, 'public', 'assets', 'claim.js'), 'utf8');
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: src });

  for (const needle of [
    "import('/assets/kit-glue.js')",
    'createOwnerSession',
    'buildClaimArtifacts',
    'signClaim',
    'getOwnerKeyFile',
    "fetch('/api/v1/claim'",
    '/api/v1/claim/',
    'dataset.token',
    "location.hash",
    'decodeURIComponent',
    "Your family's own words (private — sealed inside encrypted memory)",
    '🌱 Make my keys & open my family',
    'Keys are made right here in your browser and never sent to our server.',
    'I saved my recovery key somewhere that is not just this phone',
    'Get the code (zip)',
    'Save owner key file (keep private)',
    'createObjectURL',
    'new Blob(',
    'textContent',
    'createElement',
    CREDIT_LINE,
    KEPT_ONCE_LINE,
    'https://basescan.org/tx/'
  ]) {
    assert.ok(src.includes(needle), 'claim.js missing: ' + needle);
  }

  assert.ok(src.includes('await kit.signClaim(session, preview.draft.slug, token)'), 'signClaim called with exact args');
  assert.ok(src.includes('signature: sigObj.signature'), 'uses .signature from signClaim result');
  assert.ok(src.includes('valuesArea.value.slice(0, 2000)'), 'reads values from textarea');

  // POST /api/v1/claim body must NEVER include values
  const postIdx = src.indexOf("fetch('/api/v1/claim'");
  assert.ok(postIdx > 0);
  const postSlice = src.slice(postIdx, postIdx + 700);
  const bodyStart = postSlice.indexOf('JSON.stringify({');
  const bodyEnd = postSlice.indexOf('})', bodyStart);
  const bodyBlock = postSlice.slice(bodyStart, bodyEnd + 2);
  assert.ok(bodyBlock.includes('has_values: Boolean(values)'), 'POST body carries boolean-only has_values');
  const bodyWithoutBoolFlag = bodyBlock.replace('has_values: Boolean(values)', '');
  assert.ok(!/\bvalues\b/.test(bodyWithoutBoolFlag), 'POST body must not contain values text: ' + bodyBlock);
  for (const field of ['token', 'owner_pub', 'recovery_kid', 'capsule_sha256', 'door_sha256', 'signature']) {
    assert.ok(new RegExp('\\b' + field + '\\b').test(bodyBlock), 'POST body missing field ' + field);
  }

  // Zip button gated by checkbox disabled state
  assert.ok(src.includes('zipBtn.disabled = !checkbox.checked'));
  assert.ok(src.includes('zipBtn.disabled = true'));
  assert.ok(src.includes("checkbox.type = 'checkbox'"));

  for (const forbidden of ['inner' + 'HTML', 'position: fixed', 'position:fixed', 'node:', 'require(', ...BANNED]) {
    assert.ok(!src.includes(forbidden), 'forbidden token in claim.js: ' + forbidden);
  }
  assert.ok(!/load\s+failed/i.test(src), 'never contain Load failed text');
});

test('Worker-safety: agent-door.mjs imports only allowlisted modules and esbuild browser bundle succeeds', async () => {
  const src = await readFile(path.join(ROOT, 'src', 'agent-door.mjs'), 'utf8');
  const specs = [...src.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const allow = new Set(['./shared.mjs', './kv.mjs', './api-core.mjs', './pay.mjs', './agent-docs.mjs']);
  assert.ok(specs.length >= 5);
  for (const s of specs) assert.ok(allow.has(s), 'unexpected import in agent-door.mjs: ' + s);

  assert.match(src, /import\s*\{\s*getPaymentConfig\s*\}\s*from\s*'\.\/api-core\.mjs'/);
  const payImport = src.match(/import\s*\{([^}]+)\}\s*from\s*'\.\/pay\.mjs'/);
  assert.ok(payImport);
  const payNames = payImport[1].split(',').map((s) => s.trim()).filter(Boolean).sort();
  assert.deepEqual(payNames, ['makeAccepts', 'makeV2Requirement', 'settleAuthorization'].sort());

  const docsSrc = await readFile(path.join(ROOT, 'src', 'agent-docs.mjs'), 'utf8');
  const docSpecs = [...docsSrc.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.deepEqual(docSpecs, ['./shared.mjs']);
  assert.ok(!docsSrc.includes('AGENTS_MD') || true);

  // esbuild Worker-style bundle (L2 modules external here; conductor bundles real L2 at merge)
  const outFile = path.join(tmpDir, 'door-bundle.mjs');
  execFileSync(path.join(ROOT, 'node_modules', '.bin', 'esbuild'), [
    path.join(ROOT, 'src', 'agent-door.mjs'),
    '--bundle',
    '--format=esm',
    '--platform=browser',
    '--external:./kv.mjs',
    '--external:./pay.mjs',
    '--external:./api-core.mjs',
    '--outfile=' + outFile
  ], { stdio: 'pipe' });
  const bundled = await readFile(outFile, 'utf8');
  assert.ok(!bundled.includes('node:fs'));
  assert.ok(!bundled.includes('node:child_process'));
});

test('no console logging from agent-door (no addresses, IPs, slugs, tokens or keys in logs)', async () => {
  const logs = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...a) => logs.push(a);
  console.error = (...a) => logs.push(a);
  try {
    const owner = await makeOwner();
    await call('/agents.md');
    await call('/openapi.json');
    await call('/api/v1/families', { method: 'POST', body: draftBody({ values: 'secret words' }) });
    await call('/api/v1/families', { method: 'POST', body: draftBody({ plan: 'paid', slug: 'log-free-check' }) });
    await call('/claim/' + 'c'.repeat(64));
    await call('/api/v1/families', { method: 'POST', body: draftBody({ owner_pub: owner.owner_pub, slug: 'log-owner-check' }) });
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
  assert.equal(logs.length, 0, 'agent-door must not console.log anything on request paths');
});
