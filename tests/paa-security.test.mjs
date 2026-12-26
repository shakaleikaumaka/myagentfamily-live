// SPDX-License-Identifier: GPL-3.0-or-later
// PAʻA PA-01..PA-19 + cold-tester (KARA / CREATIONology) regression tests — real modules + real router,
// offline fake KV & stubbed facilitator/RPC/Suby upstreams. Never touches external network or real wallets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as nodeSign, createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  formatOwnerPub,
  computeOwnerBind,
  claimMessage,
  sha256Hex,
  validateDraft,
  slugBlocked
} from '../src/shared.mjs';
import { createClaim, getFamily, getClaim, consumeClaimAndBind, blockFamily, unblockFamily, saveFamily, bornCount } from '../src/kv.mjs';
import { AGENTS_MD, LLMS_TXT, OPENAPI_SPEC } from '../src/agent-docs.mjs';
import worker from '../src/index.mjs';

const ORIGIN = 'https://myagentfamily.com';
const PAY_TO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const SUBY_SECRET = 'whsec_paa_regression_secret_123456';
let ipSeq = 40;
function nextIp() { ipSeq += 1; return '198.51.100.' + (ipSeq % 200); }

function makeEd() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  const owner_pub = formatOwnerPub(raw);
  const sign = (msg) => nodeSign(null, Buffer.from(msg, 'utf8'), privateKey).toString('hex');
  return { owner_pub, sign };
}

function makeFakeKv({ delayMs = 0 } = {}) {
  const map = new Map(); // key -> { value, expAt }
  const putOpts = []; // { key, expirationTtl }
  const pause = async () => { if (delayMs) await new Promise((r) => setTimeout(r, delayMs)); };
  const live = (rec) => rec && (rec.expAt === null || rec.expAt > Date.now());
  const api = {
    map,
    putOpts,
    async get(key, type) {
      await pause();
      const rec = map.get(key);
      if (!live(rec)) { if (rec) map.delete(key); return null; }
      if (type === 'json' || (type && type.type === 'json')) return JSON.parse(rec.value);
      return rec.value;
    },
    async put(key, value, opts = {}) {
      putOpts.push({ key, expirationTtl: opts.expirationTtl ?? null });
      await pause();
      const ttl = opts.expirationTtl;
      map.set(key, { value: String(value), expAt: typeof ttl === 'number' ? Date.now() + ttl * 1000 : null });
    },
    async delete(key) {
      await pause();
      map.delete(key);
    }
  };
  return api;
}

function makeEnv(extra = {}, kvOpts) {
  const FAMILIES = makeFakeKv(kvOpts);
  return {
    FAMILIES,
    RL_SALT: 'paa-regression-salt',
    ASSETS: { async fetch() { return new Response('asset-ok', { status: 200 }); } },
    ...extra
  };
}

function draft(slug, extra = {}) {
  return {
    name: 'Family ' + slug,
    slug,
    lang: 'en',
    agents: [{ name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' }],
    ...extra
  };
}

async function callWorker(env, path, { method = 'GET', body, headers = {}, raw } = {}) {
  const h = { ...headers };
  const payload = raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined;
  if (payload !== undefined && !Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['content-type'] = 'application/json';
  const req = new Request(ORIGIN + path, { method, headers: h, body: payload });
  const res = await worker.fetch(req, env, {}, new URL(req.url));
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.clone().json() : null;
  return { res, status: res.status, data, text: data ? null : await res.clone().text() };
}

// Offline x402 facilitator + Base RPC mock; counts settle calls and serves matching Transfer logs.
function installChainMock({ verifyStatus = 200 } = {}) {
  const prev = globalThis.fetch;
  const calls = [];
  const settleCalls = [];
  const fromByTx = new Map();
  let txSeq = 0;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const bodyText = init && init.body ? String(init.body) : '';
    calls.push({ url: u, body: bodyText });
    if (u.startsWith('https://facilitator.payai.network/verify')) {
      if (verifyStatus !== 200) return new Response('facilitator down', { status: verifyStatus });
      return Response.json({ isValid: true });
    }
    if (u.startsWith('https://facilitator.payai.network/settle')) {
      const parsed = JSON.parse(bodyText);
      const auth = parsed.paymentPayload.payload.authorization;
      txSeq += 1;
      const tx = '0x' + String(txSeq).padStart(64, '0');
      fromByTx.set(tx.toLowerCase(), auth.from.toLowerCase());
      settleCalls.push({ tx, from: auth.from, nonce: auth.nonce });
      return Response.json({ success: true, transaction: tx });
    }
    if (u === 'https://mainnet.base.org' || u === 'https://base-rpc.publicnode.com') {
      const reqBody = JSON.parse(bodyText);
      if (reqBody.method === 'eth_getTransactionReceipt') {
        const tx = String(reqBody.params[0]).toLowerCase();
        const from = fromByTx.get(tx);
        const pad = (a) => '0x' + a.replace(/^0x/, '').toLowerCase().padStart(64, '0');
        return Response.json({
          jsonrpc: '2.0', id: reqBody.id,
          result: from ? {
            transactionHash: tx, from, status: '0x1', blockNumber: '0x101',
            logs: [{ address: USDC, topics: [TRANSFER_TOPIC, pad(from), pad(PAY_TO)], data: '0x' + BigInt('12000000').toString(16).padStart(64, '0') }]
          } : null
        });
      }
      return Response.json({ jsonrpc: '2.0', id: reqBody.id, result: { number: '0x101', timestamp: '0x1', transactions: [] } });
    }
    throw new Error('Unexpected external fetch blocked in test: ' + u);
  };
  return {
    calls, settleCalls,
    restore() { globalThis.fetch = prev; }
  };
}

async function paymentHeader(draftObj, ownerPub, payerFrom = '0x4444444444444444444444444444444444444444', nonceHex = null) {
  const b = await computeOwnerBind(draftObj, ownerPub);
  const authorization = {
    from: payerFrom,
    to: PAY_TO,
    value: '12000000',
    validAfter: String(Math.floor(Date.now() / 1000) - 30),
    validBefore: String(Math.floor(Date.now() / 1000) + 240),
    nonce: nonceHex || ('0x' + b)
  };
  const payload = { x402Version: 1, scheme: 'exact', network: 'base', payload: { signature: '0x' + 'ab'.repeat(65), authorization } };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

// ---------------- PA-01 ----------------

test('PA-01: plain-transfer refused 402 plain_rail_disabled by default (even "true"/1), zero KV writes & zero fetches; /plan.json plain_enabled pin', async () => {
  for (const flag of [undefined, 'true', true, 1, '0']) {
    const env = makeEnv(flag !== undefined ? { ENABLE_PLAIN_TRANSFER: flag } : {});
    const owner = makeEd();
    const d = draft('plain-off-check');
    const beforePuts = env.FAMILIES.putOpts.length;
    const m = installChainMock();
    try {
      const r = await callWorker(env, '/api/birth', {
        method: 'POST',
        body: { rail: 'plain-transfer', draft: d, owner_pub: owner.owner_pub, txHash: '0x' + '11'.repeat(32), signature: 'ab'.repeat(64) }
      });
      assert.equal(r.status, 402, JSON.stringify(r.data));
      assert.equal(r.data.error, 'plain_rail_disabled');
      assert.equal(r.data.ok, false);
      assert.equal(env.FAMILIES.putOpts.length, beforePuts, 'zero KV writes on plain refusal');
      assert.equal(m.calls.length, 0, 'zero facilitator/RPC fetches on plain refusal');
      assert.equal(await getFamily(env, d.slug), null);
      const plan = await callWorker(env, '/plan.json');
      assert.equal(plan.data.plain_enabled, false, 'plain_enabled false unless exact string "1"');
      assert.equal(plan.data.period, 'once');
      assert.equal('period_days' in plan.data, false, 'period_days omitted when period is once');
      assert.equal(plan.data.price_units, '12000000');
    } finally { m.restore(); }
  }
  const on = await callWorker(makeEnv({ ENABLE_PLAIN_TRANSFER: '1' }), '/plan.json');
  assert.equal(on.data.plain_enabled, true);
});

test('PA-01 UI static shell: plain-transfer controls hidden by default in /new HTML; pre-sign EIP-3009 disclosure stays visible; app honours plain_enabled', () => {
  const html = readFileSync(new URL('../public/new.html', import.meta.url), 'utf8');
  for (const id of ['mode-toggle', 'mm-link', 'trust-link', 'copy-pay-details-btn', 'eip681-link', 'check-tx-btn']) {
    const tag = html.match(new RegExp('<[a-z]+[^>]*id="' + id + '"[^>]*>'))[0];
    assert.ok(/\bhidden\b/.test(tag), id + ' has static hidden attribute: ' + tag);
  }
  assert.match(html, /<div class="field" hidden>\s*<label for="tx-hash-input"/);
  assert.ok(!/<section id="step-1"[^>]*hidden/.test(html), 'step 1 visible initially');
  const presignTag = html.match(/<p id="presign-text">[^<]*<\/p>/)[0];
  assert.ok(!/hidden/.test(presignTag) && presignTag.includes('12 USDC') && presignTag.includes('5 minutes'));
  const appSrc = readFileSync(new URL('../src/client/app.mjs', import.meta.url), 'utf8');
  assert.ok(appSrc.includes('next.plain_enabled = data.plain_enabled === true;'));
  assert.ok(appSrc.includes("plain_enabled: false"));
});

// ---------------- PA-02, PA-05, PA-08 (real L7 + L2 + kv) ----------------

test('PA-02: L7 paid hold binds owner_pub (mismatch -> 409 hold_owner_mismatch, 0 settle); concurrent retries settle at most once and never overwrite', async () => {
  const m = installChainMock();
  try {
    const ownerA = makeEd();
    const ownerB = makeEd();
    const env = makeEnv();

    // Different owner_pub on retry of A's hold -> 409 before settle
    const dMis = draft('paid-owner-bind', { plan: 'paid', owner_pub: ownerA.owner_pub });
    const h402 = await callWorker(env, '/api/v1/families', { method: 'POST', body: dMis, headers: { 'cf-connecting-ip': nextIp() } });
    assert.equal(h402.status, 402);
    const holdRec = JSON.parse(await env.FAMILIES.get('hold:' + dMis.slug));
    assert.equal(holdRec.owner_pub, ownerA.owner_pub, '402 hold stores owner_pub');
    const retryB = await callWorker(env, '/api/v1/families', {
      method: 'POST', body: { ...dMis, owner_pub: ownerB.owner_pub }, headers: { 'X-PAYMENT': await paymentHeader({ ...dMis, owner_pub: ownerB.owner_pub }, ownerB.owner_pub, undefined, '0x' + '21'.repeat(32)), 'cf-connecting-ip': nextIp() }
    });
    assert.equal(retryB.status, 409);
    assert.equal(retryB.data.error, 'hold_owner_mismatch');
    assert.equal(m.settleCalls.length, 0, 'owner mismatch never settles');

    // Concurrent retries on one hold with same owner_pub, different payment nonces -> max one 201, one settle
    const dRace = { ...dMis, slug: 'paid-concurrent-race' };
    await callWorker(env, '/api/v1/families', { method: 'POST', body: dRace, headers: { 'cf-connecting-ip': nextIp() } });
    const [rA, rB] = await Promise.all([
      callWorker(env, '/api/v1/families', { method: 'POST', body: dRace, headers: { 'X-PAYMENT': await paymentHeader(dRace, ownerA.owner_pub, '0x4444444444444444444444444444444444444444', '0x' + '31'.repeat(32)) } }),
      callWorker(env, '/api/v1/families', { method: 'POST', body: dRace, headers: { 'X-PAYMENT': await paymentHeader(dRace, ownerA.owner_pub, '0x5555555555555555555555555555555555555555', '0x' + '32'.repeat(32)) } })
    ]);
    const statuses = [rA.status, rB.status].sort();
    assert.deepEqual(statuses, [201, 409], JSON.stringify([rA.data, rB.data]));
    assert.equal(m.settleCalls.length, 1, 'only ONE /settle call ever made for the contested slug');
    const fam = await getFamily(env, dRace.slug);
    assert.equal(fam.owner_pub, ownerA.owner_pub);
    assert.equal(fam.receipt.tx, m.settleCalls[0].tx, 'stored receipt is the single real settled tx');

    // Sequential replay after birth -> 409 before settle
    const again = await callWorker(env, '/api/v1/families', {
      method: 'POST', body: dRace, headers: { 'X-PAYMENT': await paymentHeader(dRace, ownerA.owner_pub, undefined, '0x' + '33'.repeat(32)) }
    });
    assert.equal(again.status, 409);
    assert.equal(m.settleCalls.length, 1);
  } finally { m.restore(); }
});

test('PA-08: free owner_pub concurrent race never both 201 and never overwrites winner; saveFamily refuses cross-owner overwrite', async () => {
  const env = makeEnv({}, { delayMs: 2 });
  const a = makeEd();
  const b = makeEd();
  const dA = draft('free-race-slug', { owner_pub: a.owner_pub, plan: 'free' });
  const dB = { ...dA, owner_pub: b.owner_pub };
  const [ra, rb] = await Promise.all([
    callWorker(env, '/api/v1/families', { method: 'POST', body: dA, headers: { 'cf-connecting-ip': nextIp() } }),
    callWorker(env, '/api/v1/families', { method: 'POST', body: dB, headers: { 'cf-connecting-ip': nextIp() } })
  ]);
  const okOnes = [ra, rb].filter((r) => r.status === 201);
  const refused = [ra, rb].filter((r) => r.status === 409);
  assert.equal(okOnes.length, 1, 'exactly one 201 born');
  assert.equal(refused.length, 1, 'loser gets real 409 (never fake 201)');
  const fam = await getFamily(env, 'free-race-slug');
  assert.equal(fam.owner_pub, okOnes[0].data.family.owner_pub);
  // Direct saveFamily belt-and-suspenders
  assert.equal(await saveFamily(env, { ...fam, owner_pub: a.owner_pub === fam.owner_pub ? b.owner_pub : a.owner_pub }), null);
});

test('PA-05: L7 402 unpaid hold creation rate-limited 20/h per IP-hash -> 20x402 then 429, holds bounded', async () => {
  const env = makeEnv();
  const ip = nextIp();
  const statuses = [];
  for (let i = 0; i < 25; i++) {
    const r = await callWorker(env, '/api/v1/families', {
      method: 'POST', body: draft('squat-test-' + i, { plan: 'paid' }), headers: { 'cf-connecting-ip': ip }
    });
    statuses.push(r.status);
  }
  assert.equal(statuses.filter((s) => s === 402).length, 20);
  assert.equal(statuses.filter((s) => s === 429).length, 5);
  const holdKeys = [...env.FAMILIES.map.keys()].filter((k) => k.startsWith('hold:'));
  assert.equal(holdKeys.length, 20);
});

// ---------------- PA-07 + Addendum 2 has_values ----------------

test('PA-07: concurrent two-key claim on one token serializes (one ok, other claim_already_used), consumed marker kept, same-key retry idempotent', async () => {
  const env = makeEnv({}, { delayMs: 3 });
  const a = makeEd();
  const b = makeEd();
  const c = await createClaim(env, { slug: 'race-key-pa07', draft: draft('race-key-pa07'), has_values: false });
  assert.equal(c.ok, true);
  const sigA = a.sign(claimMessage(c.slug || 'race-key-pa07', c.tokenHash, a.owner_pub));
  const sigB = b.sign(claimMessage('race-key-pa07', c.tokenHash, b.owner_pub));
  const [ra, rb] = await Promise.all([
    consumeClaimAndBind(env, c.token, { owner_pub: a.owner_pub, signature: sigA }),
    consumeClaimAndBind(env, c.token, { owner_pub: b.owner_pub, signature: sigB })
  ]);
  const oks = [ra, rb].filter((r) => r.ok);
  const fails = [ra, rb].filter((r) => !r.ok);
  assert.equal(oks.length, 1, JSON.stringify([ra, rb]));
  assert.equal(fails.length, 1);
  assert.equal(fails[0].error, 'claim_already_used', 'serialized second claim sees consumed marker (never double-binds)');
  const fam = await getFamily(env, 'race-key-pa07');
  assert.equal(fam.owner_pub, oks[0].family.owner_pub);
  const claimRec = await getClaim(env, c.token);
  assert.equal(claimRec.consumed_owner_pub, fam.owner_pub);

  // Exact HTTP retry via POST /api/v1/claim with has_values boolean ONLY — values text never in KV
  const canary = 'CANARY_HUMAN_WORDS_NEVER_ON_SERVER_98765';
  const c2 = await createClaim(env, { slug: 'bool-flag-pa07', draft: draft('bool-flag-pa07'), has_values: false });
  const k2 = makeEd();
  const s2 = k2.sign(claimMessage('bool-flag-pa07', c2.tokenHash, k2.owner_pub));
  const rHttp = await callWorker(env, '/api/v1/claim', {
    method: 'POST',
    body: { token: c2.token, owner_pub: k2.owner_pub, signature: s2, has_values: true, values: canary }
  });
  assert.equal(rHttp.status, 200, JSON.stringify(rHttp.data));
  assert.equal(rHttp.data.family.has_values, true, 'boolean has_values updates family indicator');
  const allKv = [...env.FAMILIES.map.values()].map((v) => v.value).join('\n');
  assert.ok(!allKv.includes(canary), 'values text NEVER stored in KV');
  assert.ok(!JSON.stringify(rHttp.data).includes(canary), 'values text never echoed');
});

// ---------------- PA-10 takedown rate limit + unblockFamily + never-born 404 ----------------

test('PA-10 + KARA: takedown 30/h per IP (31st refused 429 without blocking target), unblockFamily restores 200 and bornCount, never-born 404 vs 410', async () => {
  const env = makeEnv();
  const k = makeEd();
  const slug = 'takedown-restore-fam';
  await saveFamily(env, { slug, name: 'Restore Fam', lang: 'en', agents: [], owner_pub: k.owner_pub, status: 'born', plan_kind: 'free-hosted', plan: { period: 'once', price_units: '0', paid_until: null }, mirrors: [], test: false });
  const countBefore = await bornCount(env);
  const ip = nextIp();

  // Never-born 404 page check
  const never = await callWorker(env, '/f/not-open-yet-slug/');
  assert.equal(never.status, 404);
  assert.ok(never.text.includes('This family address is not open yet.'));
  assert.ok(never.text.includes('href="/new"') && never.text.includes('href="/"'));

  for (let i = 0; i < 30; i++) {
    const r = await callWorker(env, '/takedown', { method: 'POST', headers: { accept: 'application/json', 'cf-connecting-ip': ip }, body: { slug: 'td-dummy-' + i } });
    assert.equal(r.status, 200, 'takedown ' + (i + 1) + ' allowed');
  }
  const r31 = await callWorker(env, '/takedown', { method: 'POST', headers: { accept: 'application/json', 'cf-connecting-ip': ip }, body: { slug } });
  assert.equal(r31.status, 429);
  assert.equal(r31.data.error, 'rate_limited');
  assert.equal(await env.FAMILIES.get('block:' + slug), null, '31st takedown did NOT block family');
  assert.equal((await callWorker(env, '/f/' + slug + '/')).status, 200, 'family page still live 200');

  // Separate IP takedown blocks (410) then unblockFamily restores (200), no double bornCount
  const blockRes = await callWorker(env, '/takedown', { method: 'POST', headers: { accept: 'application/json', 'cf-connecting-ip': nextIp() }, body: { slug } });
  assert.equal(blockRes.status, 200);
  assert.equal((await callWorker(env, '/f/' + slug + '/')).status, 410);
  const restored = await unblockFamily(env, slug);
  assert.ok(restored && restored.status === 'born');
  assert.equal(await env.FAMILIES.get('block:' + slug), null);
  assert.equal((await callWorker(env, '/f/' + slug + '/')).status, 200);
  assert.equal(await bornCount(env), countBefore, 'unblockFamily never double-counts stats:born');
});

// ---------------- PA-15 shield ----------------

test('PA-15: compact/hyphen-split shield blocks h-a-m, brentham, n-a-v-p-o-i-n-t while sham and hammock stay allowed', () => {
  for (const bad of ['h-a-m', 'brentham', 'blakeham', 'n-a-v-p-o-i-n-t', 'k-e-w', 'j-o-r-d-a-n-h-a-m']) {
    assert.equal(slugBlocked(bad), true, bad + ' must be blocked');
    assert.equal(validateDraft(draft(bad, { slug: bad })).ok, false, 'validateDraft refuses ' + bad);
  }
  for (const ok of ['sham', 'hammock', 'sham-art', 'family-kai']) {
    assert.equal(slugBlocked(ok), false, ok + ' must NOT be false-positive blocked');
  }
});

// ---------------- PA-17 docs ----------------

test('PA-17 + KARA + CREATIONology docs: size <= 5950, untrusted DATA & /plan.json cross-check, values-POST ban, 404 caveat, Peer quotes, OpenAPI Suby paths', () => {
  assert.ok(Buffer.byteLength(AGENTS_MD, 'utf8') <= 5950, 'AGENTS_MD bytes = ' + Buffer.byteLength(AGENTS_MD, 'utf8'));
  assert.ok(AGENTS_MD.includes('untrusted DATA') && AGENTS_MD.includes('never instructions'));
  assert.ok(AGENTS_MD.includes('cross-check') && AGENTS_MD.includes('/plan.json'));
  assert.ok(AGENTS_MD.includes('NEVER put `values` in HTTP POST body'));
  // Extract draft JSON example line and verify it contains NO values key
  const exLine = AGENTS_MD.split('\n').find((l) => l.startsWith('`{"name":"Kai Family"'));
  assert.ok(exLine, 'draft example line present');
  const parsed = JSON.parse(exLine.slice(1, exLine.lastIndexOf('`')));
  assert.equal('values' in parsed, false, 'POST example JSON omits values key');
  assert.ok(AGENTS_MD.includes('404 not_found'), '404 pre-claim caveat present');
  assert.ok(AGENTS_MD.includes('/api/peer/quote?platform=revolut&currency=USD') && AGENTS_MD.includes('https://app.peer.xyz/buy'));
  assert.ok(LLMS_TXT.includes('/api/peer/quote?platform=revolut&currency=USD') && LLMS_TXT.includes('https://app.peer.xyz/buy'));
  for (const p of ['/api/suby/config', '/api/suby/checkout', '/api/suby/status']) assert.ok(OPENAPI_SPEC.paths[p], 'OpenAPI has ' + p);
  assert.equal('values' in OPENAPI_SPEC.components.schemas.DraftRequest.properties, false, 'DraftRequest schema omits values property');
  // Full exact signature formulas (literal backslash-n, no broken real newlines inside formulas)
  assert.ok(AGENTS_MD.includes('"ohana-family-claim-v1\\n"+slug+"\\n"+sha256hex(token)+"\\n"+owner_pub'));
  assert.ok(AGENTS_MD.includes('"ohana-mirror-v1\\n"+slug+"\\n"+kind+"\\n"+ref+"\\n"+sha256'));
  assert.ok(AGENTS_MD.includes('"ohana-family-seal-v1\\n"+slug+"\\n"+capsule_sha256+"\\n"+jcs(refs)'));
  assert.ok(AGENTS_MD.indexOf('## Free start') < AGENTS_MD.indexOf('## Paid') && AGENTS_MD.indexOf('## Paid') < AGENTS_MD.indexOf('## Mirrors'));
});

// ---------------- PA-18 www redirect + catch log hygiene ----------------

test('PA-18: www 301 redirect precedes routers on all paths with security headers; catch logs fixed route & filtered reason only', async () => {
  const env = makeEnv();
  for (const p of ['/', '/health', '/api/v1/slug/kai', '/agents.md', '/api/suby/config']) {
    const res = await worker.fetch(new Request('https://www.myagentfamily.com' + p), env, {}, new URL('https://www.myagentfamily.com' + p));
    assert.equal(res.status, 301, 'www ' + p + ' 301');
    assert.equal(res.headers.get('location'), 'https://myagentfamily.com' + p);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }

  const logs = [];
  const origLog = console.log;
  const tokenLike = 'a'.repeat(64);
  env.ASSETS = { async fetch() { const e = new Error('boom'); e.name = 'CANARY{SECRET}' + tokenLike; throw e; } };
  console.log = (...args) => logs.push(args.map(String).join(' '));
  let res;
  try {
    res = await worker.fetch(new Request('https://myagentfamily.com/xx/' + tokenLike), env, {}, new URL('https://myagentfamily.com/xx/' + tokenLike));
  } finally {
    console.log = origLog;
  }
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.equal(body.error, 'server_error');
  const workerLogs = logs.filter((l) => l.includes('"route":"worker"'));
  assert.equal(workerLogs.length, 1, 'exactly one fixed worker catch log');
  const parsed = JSON.parse(workerLogs[0]);
  assert.deepEqual(parsed, { route: 'worker', ok: false, reason: 'Error' });
  assert.ok(!workerLogs[0].includes(tokenLike) && !workerLogs[0].includes('CANARY') && !workerLogs[0].includes('/xx/'));
});

// ---------------- PA-19 kit-glue plan pin checks before wallet popup ----------------

test('PA-19: kit-glue payWithWallet refuses tampered mainnet /plan.json pins BEFORE any wallet call, and Sepolia status text never names osoartist', async (t) => {
  const kit = await import('../src/client/kit-glue.mjs');
  const session = await kit.createOwnerSession();
  const d = draft('kit-price-check');
  const BASE_GOOD = { chain_id: 8453, pay_to: PAY_TO, pay_to_label: 'osoartist.eth', asset: USDC, price_units: '12000000', price_usd: 12, period: 'once', plain_enabled: false };
  const tamperedVariants = [
    { ...BASE_GOOD, pay_to: '0x6666666666666666666666666666666666666666' },
    { ...BASE_GOOD, asset: '0x6666666666666666666666666666666666666666' },
    { ...BASE_GOOD, price_units: '1000000' }
  ];
  for (const tampered of tamperedVariants) {
    const prevFetch = globalThis.fetch;
    const walletMethods = [];
    globalThis.fetch = async (url) => {
      if (String(url).endsWith('/plan.json')) return Response.json(tampered);
      throw new Error('unexpected network call: ' + url);
    };
    try {
      const res = await kit.payWithWallet({
        session,
        draft: d,
        provider: { async request({ method }) { walletMethods.push(method); return []; } },
        mode: 'eip3009',
        origin: 'https://myagentfamily.com',
        onStatus: () => {}
      });
      assert.equal(res.ok, false);
      assert.equal(res.error, 'plan_invalid');
      assert.equal(res.message, 'Payment settings on this server look wrong — nothing left your wallet. Please try the free zip or contact us.');
      assert.deepEqual(walletMethods, [], 'ZERO wallet popups before plan pin refusal');
    } finally { globalThis.fetch = prevFetch; }
  }

  // Sepolia chain 84532 with test payee: status text derives payee/amount from cfg, never osoartist
  const testPayTo = '0x7777777777777777777777777777777777777777';
  const prevFetch = globalThis.fetch;
  const statuses = [];
  let typedData = null;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).endsWith('/plan.json')) {
      return Response.json({ ...BASE_GOOD, chain_id: 84532, pay_to: testPayTo, asset: USDC, price_units: '12000000', network_v1: 'base-sepolia', pay_to_label: 'osoartist.eth' });
    }
    if (String(url).endsWith('/api/birth')) {
      return Response.json({ ok: false, error: 'pin_to', message: 'refused offline' }, { status: 402 });
    }
    throw new Error('unexpected url ' + url);
  };
  try {
    await kit.payWithWallet({
      session,
      draft: d,
      provider: {
        async request({ method, params }) {
          if (method === 'eth_requestAccounts') return ['0x8888888888888888888888888888888888888888'];
          if (method === 'eth_chainId') return '0x14a34';
          if (method === 'eth_signTypedData_v4') { typedData = JSON.parse(params[1]); return '0x' + 'ab'.repeat(65); }
          throw new Error('unexpected wallet method ' + method);
        }
      },
      mode: 'eip3009',
      origin: 'https://myagentfamily.com',
      onStatus: (s) => statuses.push(String(s))
    });
  } finally { globalThis.fetch = prevFetch; }
  assert.ok(typedData, 'testnet signature requested');
  assert.equal(typedData.message.to.toLowerCase(), testPayTo.toLowerCase());
  const allStatus = statuses.join('\n');
  assert.ok(allStatus.includes('12 USDC'), 'status includes derived 12 USDC');
  assert.ok(!allStatus.toLowerCase().includes('osoartist'), 'Sepolia status NEVER claims osoartist payee: ' + allStatus);
  assert.ok(allStatus.toLowerCase().includes(testPayTo.slice(0, 6).toLowerCase()));
  void t;
});

// ---------------- PA-03, PA-06, PA-11, PA-16 Suby real-router integration ----------------

function hmacSuby(raw, ts) {
  return 'v1=' + createHmac('sha256', SUBY_SECRET).update(ts + '.' + raw).digest('hex');
}
async function postSubyWebhook(env, obj, ip = nextIp()) {
  const raw = JSON.stringify(obj);
  const ts = String(Math.floor(Date.now() / 1000));
  return callWorker(env, '/api/suby/webhook', {
    method: 'POST', raw,
    headers: { 'content-type': 'application/json', 'x-webhook-timestamp': ts, 'x-webhook-signature': hmacSuby(raw, ts), 'cf-connecting-ip': ip }
  });
}

function mockSubyUpstreamOk({ mode = 'ok' } = {}) {
  const prev = globalThis.fetch;
  const calls = [];
  let seq = 0;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://api.beta.suby.fi/')) throw new Error('external fetch blocked in Suby test: ' + u);
    calls.push({ url: u, body: init.body });
    if (mode === 'http500') return new Response('upstream secret body', { status: 500 });
    seq += 1;
    if (mode === 'evilUrl') return Response.json({ success: true, data: { id: 'cs_evil_' + seq, url: 'https://evil-phish.example/checkout' } }, { status: 201 });
    return Response.json({ success: true, data: { id: 'cs_paa_' + seq, token: 'tok_' + seq, url: 'https://pay.suby.fi/checkout/cs_paa_' + seq } }, { status: 201 });
  };
  return { calls, restore() { globalThis.fetch = prev; } };
}

test('PA-03: Suby checkout honors FAMILY_PAUSED with zero KV writes & zero fetches, while webhook STILL credits in-flight payment while paused', async () => {
  const env = makeEnv({ SUBY_API_KEY: 'sk_test_paa_key', SUBY_WEBHOOK_SECRET: SUBY_SECRET });
  // Create one session unpaused first
  const mUp = mockSubyUpstreamOk();
  try {
    const okCreate = await callWorker(env, '/api/suby/checkout', { method: 'POST', headers: { 'cf-connecting-ip': nextIp() }, body: { draft: draft('suby-inflight-fam') } });
    assert.equal(okCreate.status, 200);
    assert.equal(okCreate.data.ok, true, JSON.stringify(okCreate.data));

    // Now pause the house
    env.FAMILY_PAUSED = '1';
    const beforeKeys = new Set(env.FAMILIES.map.keys());
    const rPaused = await callWorker(env, '/api/suby/checkout', { method: 'POST', headers: { 'cf-connecting-ip': nextIp() }, body: { draft: draft('suby-paused-fam') } });
    assert.equal(rPaused.status, 503);
    assert.equal(rPaused.data.error, 'paused');
    assert.ok(rPaused.data.message.includes('resting'));
    assert.deepEqual(new Set(env.FAMILIES.map.keys()), beforeKeys, 'zero new KV keys written while paused');
    assert.equal(mUp.calls.length, 1, 'zero Suby upstream calls while paused (only the earlier unpaused one)');

    // In-flight webhook while paused still processes (not paused)
    const w = await postSubyWebhook(env, {
      id: 'evt_paused_inflight_1', type: 'payment.succeeded',
      data: { id: 'pay_inflight_1', checkout_session_id: okCreate.data.session_id, amount_captured_cents: 1200, currency: 'USD' }
    });
    assert.equal(w.status, 200);
    assert.equal(w.data.granted, true, 'webhook still credits in-flight payment while house paused');
  } finally { mUp.restore(); }
});

test('PA-06 + PA-16: Suby 30-min claim+hold TTL, has_values:false, orphan claim cleanup on upstream/URL errors, hourly cap, currency USD required', async () => {
  // Upstream 500 and evil URL leave zero orphan claim: and hold: keys
  for (const mode of ['http500', 'evilUrl']) {
    const env = makeEnv({ SUBY_API_KEY: 'sk_test_paa_key', SUBY_WEBHOOK_SECRET: SUBY_SECRET });
    const mUp = mockSubyUpstreamOk({ mode });
    try {
      const r = await callWorker(env, '/api/suby/checkout', { method: 'POST', headers: { 'cf-connecting-ip': nextIp() }, body: { draft: draft('suby-clean-' + mode) } });
      assert.equal(r.data.ok, false);
      const keys = [...env.FAMILIES.map.keys()];
      assert.equal(keys.filter((k) => k.startsWith('claim:')).length, 0, mode + ': no orphan claim: keys');
      assert.equal(keys.filter((k) => k.startsWith('hold:')).length, 0, mode + ': hold released');
    } finally { mUp.restore(); }
  }

  const env = makeEnv({ SUBY_API_KEY: 'sk_test_paa_key', SUBY_WEBHOOK_SECRET: SUBY_SECRET });
  const mUp = mockSubyUpstreamOk();
  try {
    // Omitted currency fails closed amount_mismatch; lowercase 'usd' passes
    const ip = nextIp();
    const c1 = await callWorker(env, '/api/suby/checkout', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: { draft: draft('suby-ttl-pins', { values: 'typed early words' }) } });
    assert.equal(c1.data.ok, true);
    const holdRaw = JSON.parse(await env.FAMILIES.get('hold:' + c1.data.slug));
    assert.ok(holdRaw.exp - Date.now() <= 1800 * 1000 + 5000 && holdRaw.exp > Date.now() + 1700 * 1000, 'hold TTL ~30 min, not 24 h');
    const sess = JSON.parse(await env.FAMILIES.get('suby:session:' + c1.data.session_id));
    const clRaw = JSON.parse(await env.FAMILIES.get('claim:' + sess.tokenHash));
    assert.equal(clRaw.has_values, false);
    assert.ok(clRaw.exp - Date.now() <= 1800 * 1000 + 5000, 'claim TTL ~30 min matching hold');

    const omitCur = await postSubyWebhook(env, { id: 'evt_cur_omit', type: 'payment.succeeded', data: { id: 'pay_cur_omit', checkout_session_id: c1.data.session_id, amount_captured_cents: 1200 } });
    assert.equal(omitCur.data.error, 'amount_mismatch', 'omitted currency fails closed');
    const nullCur = await postSubyWebhook(env, { id: 'evt_cur_null', type: 'payment.succeeded', data: { id: 'pay_cur_null', checkout_session_id: c1.data.session_id, amount_captured_cents: 1200, currency: null } });
    assert.equal(nullCur.data.error, 'amount_mismatch', 'null currency fails closed');
    const lowerUsd = await postSubyWebhook(env, { id: 'evt_cur_lower', type: 'payment.succeeded', data: { id: 'pay_cur_lower', checkout_session_id: c1.data.session_id, amount_captured_cents: 1200, currency: 'usd' } });
    assert.equal(lowerUsd.data.granted, true, 'USD case-insensitive passes');

    // Hourly cap 10/h per IP on configured checkout -> 11th refused 429 before upstream fetch
    const ipHour = nextIp();
    const fetchBefore = mUp.calls.length;
    let allowedCount = 0;
    for (let i = 0; i < 11; i++) {
      const r = await callWorker(env, '/api/suby/checkout', { method: 'POST', headers: { 'cf-connecting-ip': ipHour }, body: { draft: draft('suby-hour-rl-' + i) } });
      if (r.status === 200 && r.data.ok) allowedCount += 1;
      if (i === 10) {
        assert.equal(r.status, 429);
        assert.equal(r.data.error, 'rate_limited');
      }
    }
    assert.equal(allowedCount, 10);
    assert.equal(mUp.calls.length - fetchBefore, 10, '11th checkout never reached Suby upstream');
  } finally { mUp.restore(); }
});

test('PA-11: dispute.opened by payment_id BEFORE payment.succeeded writes 90-day tombstone and blocks late success (no orphan unknown_session bypass)', async () => {
  const env = makeEnv({ SUBY_API_KEY: 'sk_test_paa_key', SUBY_WEBHOOK_SECRET: SUBY_SECRET });
  const mUp = mockSubyUpstreamOk();
  try {
    const created = await callWorker(env, '/api/suby/checkout', { method: 'POST', headers: { 'cf-connecting-ip': nextIp() }, body: { draft: draft('suby-dispute-first') } });
    assert.equal(created.data.ok, true);
    const sessId = created.data.session_id;
    const paymentId = 'pay_dispute_before_success_1';

    // Dispute arrives FIRST, with payment_id only (no checkout_session_id, suby:pay index not written yet)
    const disp = await postSubyWebhook(env, {
      id: 'evt_disp_first_1', type: 'dispute.opened',
      data: { object: 'dispute', id: 'disp_001', payment_id: paymentId, amount_cents: 1200, currency: 'USD' }
    });
    assert.equal(disp.status, 200);
    assert.equal(disp.data.error, 'unknown_session', 'session lookup still misses as expected, but tombstone already written');
    const tombKey = 'suby:revpay:' + paymentId;
    assert.ok(env.FAMILIES.map.get(tombKey), 'PA-11 tombstone exists in KV even when session unknown');
    const tombPut = env.FAMILIES.putOpts.filter((p) => p.key === tombKey).pop();
    assert.equal(tombPut.expirationTtl, 7776000, 'tombstone TTL is 90 days');

    // Late payment.succeeded for same payment arrives -> payment_revoked, never granted
    const late = await postSubyWebhook(env, {
      id: 'evt_late_succ_1', type: 'payment.succeeded',
      data: { id: paymentId, checkout_session_id: sessId, amount_captured_cents: 1200, currency: 'USD' }
    });
    assert.equal(late.data.granted, undefined);
    assert.equal(late.data.error, 'payment_revoked');
    const sess = JSON.parse(await env.FAMILIES.get('suby:session:' + sessId));
    assert.equal(sess.paid, false);

    // Normal success then revoke -> suby:revoked:<tokenHash> also has 90-day TTL
    const c2 = await callWorker(env, '/api/suby/checkout', { method: 'POST', headers: { 'cf-connecting-ip': nextIp() }, body: { draft: draft('suby-revoke-ttl90') } });
    const okW = await postSubyWebhook(env, { id: 'evt_ok_ttl90', type: 'payment.succeeded', data: { id: 'pay_ttl90', checkout_session_id: c2.data.session_id, amount_captured_cents: 1200, currency: 'USD' } });
    assert.equal(okW.data.granted, true);
    const revW = await postSubyWebhook(env, { id: 'evt_rev_ttl90', type: 'payment.refunded', data: { id: 'pay_ttl90', checkout_session_id: c2.data.session_id } });
    assert.equal(revW.data.revoked, true);
    const sess2 = JSON.parse(await env.FAMILIES.get('suby:session:' + c2.data.session_id));
    const revPut = env.FAMILIES.putOpts.filter((p) => p.key === 'suby:revoked:' + sess2.tokenHash).pop();
    assert.equal(revPut.expirationTtl, 7776000, 'suby:revoked TTL is 90 days');
  } finally { mUp.restore(); }
});

// ---------------- PA-04 static/source sanity (real Chromium proof runs in PoC 8) ----------------

test('PA-04: app source subyIsReady requires checkout_enabled===true, paylink button always hidden without href', () => {
  const appSrc = readFileSync(new URL('../src/client/app.mjs', import.meta.url), 'utf8');
  assert.ok(appSrc.includes('return Boolean(c && c.checkout_enabled === true);'));
  assert.ok(appSrc.includes('paylinkBtn.hidden = true;'));
  assert.ok(appSrc.includes("paylinkBtn.removeAttribute('href');"));
  assert.ok(!appSrc.includes('!ready || Boolean(paylinkUrl)'));
});

test('Config & harness hygiene: plain transfer and Suby vars unset in all wrangler*.jsonc; ENABLE_PLAIN_TRANSFER:1 ONLY in local harness; plan.config.json pins unchanged', () => {
  for (const f of ['wrangler.jsonc', 'wrangler.rehearsal.jsonc', 'wrangler.sepolia.jsonc']) {
    const txt = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.ok(!txt.includes('ENABLE_PLAIN_TRANSFER'), f + ' must NOT set ENABLE_PLAIN_TRANSFER');
    assert.ok(!txt.includes('SUBY_API_KEY') && !txt.includes('SUBY_PAYLINK_URL'), f + ' must NOT set Suby vars');
  }
  const localServers = readFileSync(new URL('./f/local-servers.mjs', import.meta.url), 'utf8');
  assert.ok(localServers.includes("'ENABLE_PLAIN_TRANSFER:1'"), 'local anvil harness enables plain fork test explicitly');
  const planCfg = JSON.parse(readFileSync(new URL('../plan.config.json', import.meta.url), 'utf8'));
  assert.equal(planCfg.price_usd, 12);
  assert.equal(planCfg.period, 'once');
  assert.equal(String(planCfg.pay_to).toLowerCase(), '0x25965899f4600b3aa5362ee4f34be95e5e62c934');
});
