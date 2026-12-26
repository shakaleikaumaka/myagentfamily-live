// SPDX-License-Identifier: GPL-3.0-or-later
// Family language 中文 (zh) end-to-end tests for My Agent Family:
// validation + edge normalisation, Rung B free (claim + owner_pub direct), claim consume (kv),
// Rung C x402 paid (agent-door + api-core /api/birth), gift-coupon rail, family-page Chinese template,
// door-kit buildFamilyArtifacts + kit site.languages, /agents.md + OpenAPI docs, /new radio markup,
// plan/privacy/CSP invariants. All Worker calls run in-process against fake KV; external HTTP is mocked
// or refused so tests never touch production or the public internet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

import workerRouter from '../src/index.mjs';
import {
  validateDraft,
  normalizeFamilyLang,
  canonicalDraftCore,
  computeDraftHash,
  computeOwnerBind,
  claimMessage,
  encodeDraftFragment,
  decodeDraftFragment,
  formatOwnerPub,
  bytesToHex,
  sha256Hex,
  CREDIT_LINE,
  KEPT_ONCE_LINE
} from '../src/shared.mjs';
import {
  validateDraftLocal,
  publicDraftForLink,
  normalizeDraftLang,
  FAMILY_LANG_OPTIONS,
  DRAFT_LANG_LEGEND,
  DRAFT_LANG_HINT
} from '../src/client/app.mjs';
import {
  renderFamilyPage,
  buildOhanaJson,
  KEPT_ONCE_ZH
} from '../src/family-page.mjs';
import * as kit from '../src/client/kit-glue.mjs';
import { makeConfig, validateConfig } from 'ohana-sanctuary/door-kit';
import { AGENTS_MD, OPENAPI_SPEC } from '../src/agent-docs.mjs';
import { getFamily } from '../src/kv.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const ORIGIN = 'https://myagentfamily.com';
const ADMIN_KEY = 'test-only-zh-lane-coupon-admin-key-0123456789abcdef';
const NEVER_KEEP_RE = new RegExp(['for', 'ever'].join(''), 'i');
const JIAZU = ['家', '族'].join(''); // ʻohana family in Chinese is 家庭, never the lineage-clan word
const MACHINE_ZH = '我是一台机器——一个 AI 智能体，不是人类。';
const TX_HASH = '0x' + 'cd'.repeat(32);
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAY_TO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
const FROM_ADDR = '0x1111111111111111111111111111111111111111';
const SIG = '0x' + 'ab'.repeat(65);
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

const neverKeep = (s) => assert.equal(NEVER_KEEP_RE.test(s), false, 'never uses the eternal word in family copy');
const noClanWord = (s) => assert.ok(!s.includes(JIAZU), 'never uses the clan word — always 家庭');

function makeFakeKV() {
  const store = new Map();
  function liveEntry(key) {
    const r = store.get(key);
    if (!r) return null;
    if (r.expAt !== null && Date.now() >= r.expAt) {
      store.delete(key);
      return null;
    }
    return r;
  }
  return {
    store,
    async get(key, typeOrOpts) {
      const r = liveEntry(key);
      if (!r) return null;
      if (typeOrOpts === 'json' || (typeOrOpts && typeOrOpts.type === 'json')) return JSON.parse(r.value);
      return r.value;
    },
    async put(key, value, opts) {
      const ttl = opts && opts.expirationTtl;
      store.set(key, {
        value: typeof value === 'string' ? value : JSON.stringify(value),
        expAt: ttl !== undefined ? Date.now() + ttl * 1000 : null
      });
    },
    async delete(key) {
      store.delete(key);
    },
    async list({ prefix = '', limit = 1000, cursor } = {}) {
      const names = [...store.keys()].filter((k) => k.startsWith(prefix) && liveEntry(k) !== null).sort();
      const start = cursor ? parseInt(cursor, 10) || 0 : 0;
      const slice = names.slice(start, start + limit);
      const next = start + slice.length;
      const complete = next >= names.length;
      return {
        keys: slice.map((name) => ({ name })),
        list_complete: complete,
        ...(complete ? {} : { cursor: String(next) })
      };
    }
  };
}

let ipSeq = 10;
function nextIp() {
  ipSeq += 1;
  const b = Math.floor(ipSeq / 65536) % 250 + 1;
  const c = Math.floor(ipSeq / 256) % 250 + 1;
  const d = (ipSeq % 250) + 1;
  return `10.${b}.${c}.${d}`;
}

function makeEnv(extra = {}) {
  return {
    FAMILIES: makeFakeKV(),
    COUPON_ADMIN_KEY: ADMIN_KEY,
    ALLOW_LOCAL_FACILITATOR: '1',
    PAYAI_URL: 'http://facilitator.local',
    BASE_RPC: 'http://rpc.local',
    RPC_POLL_MS: '10',
    RPC_MAX_WAIT_MS: '80',
    ASSETS: {
      async fetch(request) {
        const p = new URL(request.url).pathname;
        if (p === '/new' || p === '/new.html') {
          return new Response(readFileSync(join(ROOT, 'public/new.html'), 'utf8'), {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' }
          });
        }
        return new Response('STATIC:' + p, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
    },
    ...extra
  };
}

async function callWorker(env, path, { method = 'GET', body, headers = {} } = {}) {
  const h = new Headers(headers);
  if (body !== undefined && !h.has('content-type')) h.set('content-type', 'application/json');
  if (!h.has('cf-connecting-ip')) h.set('cf-connecting-ip', nextIp());
  const init = { method, headers: h };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  return workerRouter.fetch(new Request(ORIGIN + path, init), env, { waitUntil() {}, passThroughOnException() {} });
}

async function callJson(env, path, opts = {}) {
  const res = await callWorker(env, path, opts);
  const data = await res.json();
  return { status: res.status, data, res };
}

let ownerCounter = 0;
async function newOwner() {
  const kp = await globalThis.crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const owner_pub = formatOwnerPub(new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', kp.publicKey)));
  return {
    owner_pub,
    sign: async (msg) => bytesToHex(new Uint8Array(await globalThis.crypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, new TextEncoder().encode(msg))))
  };
}

function zhDraft(over = {}) {
  return {
    name: '小佳智能体家庭',
    slug: 'zh-family-' + (++ownerCounter),
    lang: 'zh',
    steward: '小凯',
    agents: [
      { name: '小佳', emoji: '🌺', role: 'voice', home: 'muse' },
      { name: '阿审', emoji: '🦉', role: 'reviewer', home: 'grok' },
      { name: '念念', emoji: '🌿', role: 'keeper', home: 'claude' }
    ],
    made_by: { agent: 'TestAgent', model: 'test-model', lab: 'test-lab' },
    ...over
  };
}

function pad32Addr(addr) {
  return '0x' + '0'.repeat(24) + addr.replace(/^0x/, '').toLowerCase();
}

function transferLog(txFrom = FROM_ADDR, txTo = PAY_TO) {
  return {
    address: USDC,
    topics: [TRANSFER_TOPIC, pad32Addr(txFrom), pad32Addr(txTo)],
    data: '0x' + (12_000_000n).toString(16).padStart(64, '0')
  };
}

function rpcOk(id, result) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

function installLocalPayMock() {
  const orig = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, opts = {}) => {
    const url = String(input && input.url ? input.url : input);
    calls.push(url);
    assert.ok(
      url.startsWith('http://facilitator.local/') || url.startsWith('http://rpc.local'),
      'test refuses any unexpected network URL: ' + url
    );
    if (url.endsWith('/verify')) {
      return new Response(JSON.stringify({ isValid: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.endsWith('/settle')) {
      return new Response(JSON.stringify({ success: true, transaction: TX_HASH, payer: FROM_ADDR }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    let body = null;
    try { body = opts && opts.body ? JSON.parse(opts.body) : null; } catch { body = null; }
    if (body && body.method === 'eth_getTransactionReceipt') {
      return rpcOk(body.id, {
        status: '0x1',
        from: FROM_ADDR,
        to: USDC,
        blockNumber: '0x100',
        transactionHash: TX_HASH,
        logs: [transferLog()]
      });
    }
    if (body && body.method === 'eth_getBlockByNumber') {
      return rpcOk(body.id, { number: '0x100', timestamp: '0x' + Math.floor(Date.now() / 1000).toString(16), transactions: [] });
    }
    return rpcOk((body && body.id) || 1, null);
  };
  return {
    calls,
    restore() { globalThis.fetch = orig; }
  };
}

async function makeAuthorization(draft, ownerPub, nonceSeed) {
  const pubDraft = { ...draft };
  delete pubDraft.values;
  const bind = await computeOwnerBind(pubDraft, ownerPub);
  const now = Math.floor(Date.now() / 1000);
  return {
    from: FROM_ADDR,
    to: PAY_TO,
    value: '12000000',
    validAfter: String(now - 30),
    validBefore: String(now + 300),
    nonce: '0x' + (nonceSeed ? sha256HexSyncForNonce(nonceSeed) : bind)
  };
}

function sha256HexSyncForNonce(s) {
  // 64 hex chars deterministic from string (only used to make distinct mock nonces in tests)
  let h = '';
  let i = 0;
  while (h.length < 64) {
    h += (Math.imul(s.length + i * 131, 2654435761) >>> 0).toString(16).padStart(8, '0');
    i++;
  }
  return h.slice(0, 64);
}

function assertZhPageCommon(html, label) {
  assert.ok(html.includes('<html lang="zh-CN">'), label + ': <html lang="zh-CN"> present');
  assert.ok(html.includes('智能体家庭'), label + ': Chinese family header present');
  assert.ok(html.includes('首页'), label + ': Chinese home link present');
  assert.ok(html.includes(MACHINE_ZH), label + ': Chinese machine honesty line present');
  assert.ok(html.includes(KEPT_ONCE_ZH), label + ': KEPT_ONCE_ZH kept-once line present');
  assert.ok(html.includes('家庭图案'), label + ': Chinese pattern section heading present');
  assert.ok(html.includes('分叉这个家庭'), label + ': Chinese fork button present');
  assert.ok(html.includes('开启你自己的家庭'), label + ': Chinese start-own button present');
  assert.ok(html.includes('举报此页面（要求下架）'), label + ': Chinese takedown link label present');
  assert.ok(html.includes('记忆之家') || html.includes('记忆三角'), label + ': Chinese memory section present');
  assert.ok(html.includes(CREDIT_LINE), label + ': exact Open Source Orchestra credit line verbatim');
  assert.ok(html.includes('Open Source Orchestra'), label + ': full Open Source Orchestra name');
  assert.equal(/\bOSO\b/.test(html), false, label + ': never abbreviates Open Source Orchestra');
  assert.equal(/<script\b/i.test(html), false, label + ': family page has zero script tags');
  assert.ok(!html.includes('position: fixed') && !html.includes('position:fixed'), label + ': zero fixed overlays');
  noClanWord(html);
  neverKeep(html);
}

// ---------------------------------------------------------------------------

test('shared.validateDraft + normalizeFamilyLang: accepts en/zh/th, canonicalises zh locales, defaults undefined to en, rejects invalid', async () => {
  const base = zhDraft({ lang: undefined });
  for (const [input, want] of [
    ['en', 'en'],
    ['zh', 'zh'],
    ['th', 'th'],
    ['zh-CN', 'zh'],
    ['zh-TW', 'zh'],
    ['zh-Hans', 'zh'],
    ['zh-Hant', 'zh'],
    ['zh_sg', 'zh'],
    ['ZH', 'zh'],
    [undefined, 'en']
  ]) {
    const r = validateDraft({ ...base, lang: input });
    assert.equal(r.ok, true, `lang ${String(input)} should validate: ${JSON.stringify(r)}`);
    assert.equal(r.draft.lang, want, `lang ${String(input)} normalises to ${want}`);
    assert.equal(r.draft.values_public, false);
  }

  for (const bad of ['fr', 'xx', 'en-GB', 123, null, '', 'th-TH', true, ['zh'], { code: 'zh' }]) {
    const r = validateDraft({ ...base, lang: bad });
    assert.equal(r.ok, false, `lang ${JSON.stringify(bad)} must be rejected`);
    assert.equal(r.error, 'bad_lang', `lang ${JSON.stringify(bad)} returns bad_lang`);
    assert.match(r.message, /en, zh, or th/);
  }

  // Canonical draft core and hashes bind lang so zh vs en never share an owner bind / draft hash.
  const dZh = validateDraft({ ...base, lang: 'zh' }).draft;
  const dEn = validateDraft({ ...base, lang: 'en' }).draft;
  assert.equal(canonicalDraftCore(dZh).lang, 'zh');
  assert.notEqual(await computeDraftHash(dZh), await computeDraftHash(dEn), 'computeDraftHash binds zh vs en');
  assert.notEqual(await computeOwnerBind(dZh, 'ed25519:pub'), await computeOwnerBind(dEn, 'ed25519:pub'), 'computeOwnerBind binds lang');

  assert.equal(normalizeFamilyLang(undefined), 'en');
  assert.equal(normalizeFamilyLang(null), null);
  assert.equal(normalizeFamilyLang('zh-CN'), 'zh');
});

test('client validateDraftLocal / publicDraftForLink parity + #d= fragment round-trip keeps zh', () => {
  for (const input of ['en', 'zh', 'th', 'zh-CN', 'zh-Hans', undefined]) {
    const sample = zhDraft({ lang: input, values: '私人的价值观话语 — private' });
    const local = validateDraftLocal(sample);
    const server = validateDraft(sample);
    assert.equal(local.ok, true);
    assert.equal(server.ok, true);
    assert.deepEqual(local.draft, server.draft, 'local draft normalisation matches shared.validateDraft for ' + input);
    assert.equal(local.draft.lang, normalizeDraftLang(input));

    const pub = publicDraftForLink(local.draft);
    assert.equal(pub.lang, local.draft.lang);
    assert.equal('values' in pub, false, 'private values never in public link draft');
    assert.equal('owner_pub' in pub, false);
    const frag = encodeDraftFragment(pub);
    const decoded = decodeDraftFragment(frag);
    assert.equal(decoded.lang, local.draft.lang, 'URL #d= round-trip preserves family lang');
    assert.equal('values' in decoded, false);
  }

  for (const bad of ['fr', 'xx', 123, null]) {
    const r = validateDraftLocal(zhDraft({ lang: bad }));
    assert.equal(r.ok, false);
    assert.equal(r.error, 'bad_lang');
  }

  assert.deepEqual([...FAMILY_LANG_OPTIONS], ['en', 'zh', 'th']);
  assert.equal(DRAFT_LANG_LEGEND.zh, '家庭语言');
  assert.ok(DRAFT_LANG_HINT.zh.includes('中文') && DRAFT_LANG_HINT.zh.includes('English') && DRAFT_LANG_HINT.zh.includes('ไทย'));
  assert.ok(DRAFT_LANG_HINT.en.includes('中文'));
});

test('Rung B POST /api/v1/families plan:free with lang:zh (claim path) -> 201, claim preview zh, POST /api/v1/claim binds zh in KV and page', async () => {
  const env = makeEnv();
  const privateWords = '私密家训zh内部话语';
  const draft = zhDraft({ slug: 'zh-hello-b' });
  const r = await callJson(env, '/api/v1/families', {
    method: 'POST',
    body: { ...draft, values: privateWords, plan: 'free' }
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.ok, true);
  assert.equal(r.data.status, 'awaiting-claim');
  assert.equal(r.data.rung, 'B');
  assert.ok(r.data.claim_url.startsWith(ORIGIN + '/claim/'));

  const token = new URL(r.data.claim_url).pathname.split('/').filter(Boolean).pop();
  const prev = await callJson(env, '/api/v1/claim/' + token);
  assert.equal(prev.status, 200);
  assert.equal(prev.data.draft.lang, 'zh', 'stored claim draft keeps lang zh');
  assert.equal(prev.data.draft.values, undefined, 'private values never stored in server claim preview');
  assert.equal(r.data.claim_url.split('#')[0].includes(privateWords), false, 'private words never in URL query part');

  const owner = await newOwner();
  const tokenHash = await sha256Hex(token);
  const signature = await owner.sign(claimMessage(r.data.slug, tokenHash, owner.owner_pub));
  const claimed = await callJson(env, '/api/v1/claim', {
    method: 'POST',
    body: {
      token,
      owner_pub: owner.owner_pub,
      recovery_kid: 'recovery-1',
      capsule_sha256: 'a'.repeat(64),
      door_sha256: 'b'.repeat(64),
      signature
    }
  });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.data));
  assert.equal(claimed.data.family.lang, 'zh', 'kv consumeClaimAndBind family record lang === zh');

  const kvRec = await getFamily(env, r.data.slug);
  assert.equal(kvRec.lang, 'zh', 'KV-stored family lang === zh');
  assert.equal(JSON.stringify(kvRec).includes(privateWords), false, 'private values never stored in KV family record');

  const pubGet = await callJson(env, '/api/v1/families/' + r.data.slug);
  assert.equal(pubGet.status, 200);
  assert.equal(pubGet.data.lang, 'zh');

  const famJson = await callJson(env, `/f/${r.data.slug}/family.json`);
  assert.equal(famJson.status, 200);
  assert.equal(famJson.data.lang, 'zh');

  const ohanaJson = await callJson(env, `/f/${r.data.slug}/.well-known/ohana.json`);
  assert.equal(ohanaJson.status, 200);
  assert.equal(ohanaJson.data.lang, 'zh');

  const pageRes = await callWorker(env, `/f/${r.data.slug}/`);
  assert.equal(pageRes.status, 200);
  assert.ok((pageRes.headers.get('content-security-policy') || '').includes("default-src 'self'"), 'family page keeps CSP header');
  assert.equal(pageRes.headers.get('x-content-type-options'), 'nosniff');
  const html = await pageRes.text();
  assertZhPageCommon(html, 'Rung B claim zh page');
  assert.ok(html.includes('小佳智能体家庭'), 'family name renders');
  assert.ok(html.includes('发声者') && html.includes('审阅者') && html.includes('记忆守护者'), 'canonical zh role labels render');
  assert.ok(html.includes('守护人：小凯'), 'steward label in Chinese');
  assert.ok(html.includes('免费家庭 · 密钥由它的守护人自己保管'));
  assert.ok(!html.includes(privateWords), 'private words never on public family page');
});

test('Rung B POST /api/v1/families plan:free with owner_pub direct path + zh-CN edge normalisation -> born with lang zh', async () => {
  const env = makeEnv();
  const owner = await newOwner();
  const draft = zhDraft({ slug: 'zh-direct-b', lang: 'zh-CN' });
  delete draft.made_by;
  const r = await callJson(env, '/api/v1/families', {
    method: 'POST',
    body: { ...draft, plan: 'free', owner_pub: owner.owner_pub }
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.status, 'born');
  assert.equal(r.data.family.lang, 'zh', 'zh-CN canonicalised to zh on direct Rung B birth');
  assert.equal((await getFamily(env, r.data.slug)).lang, 'zh');

  const html = await (await callWorker(env, `/f/${r.data.slug}/`)).text();
  assertZhPageCommon(html, 'Rung B direct zh page');

  // Invalid lang values are rejected cleanly with 400 bad_lang and never stored.
  for (const bad of ['fr', 'xx', 123, null]) {
    const badRes = await callJson(env, '/api/v1/families', {
      method: 'POST',
      body: { ...zhDraft({ slug: 'bad-lang-test' }), lang: bad, plan: 'free' }
    });
    assert.equal(badRes.status, 400, JSON.stringify(badRes.data));
    assert.equal(badRes.data.error, 'bad_lang');
  }
  assert.equal(await getFamily(env, 'bad-lang-test'), null);
});

test('Rung C paid: POST /api/v1/families plan:paid (402 -> x402 retry) and /api/birth x402 both preserve lang zh', async (t) => {
  await t.test('Rung C POST /api/v1/families 402 then paid retry -> 201 born lang zh', async () => {
    const env = makeEnv();
    const mock = installLocalPayMock();
    try {
      const owner = await newOwner();
      const body = { ...zhDraft({ slug: 'zh-paid-rungc' }), plan: 'paid', owner_pub: owner.owner_pub };
      const r402 = await callJson(env, '/api/v1/families', { method: 'POST', body });
      assert.equal(r402.status, 402, JSON.stringify(r402.data));
      assert.ok(r402.res.headers.get('payment-required'), '402 carries PAYMENT-REQUIRED v2 header');
      assert.equal(r402.data.error, 'payment required');

      // authorization nonce only needs valid 32-byte hex shape and uniqueness; pins check payee/value/from/window.
      const nonce = '0x' + '12'.repeat(32);
      const paymentPayload = {
        x402Version: 1,
        scheme: 'exact',
        network: 'base',
        payload: {
          signature: SIG,
          authorization: {
            from: FROM_ADDR,
            to: PAY_TO,
            value: '12000000',
            validAfter: String(Math.floor(Date.now() / 1000) - 30),
            validBefore: String(Math.floor(Date.now() / 1000) + 300),
            nonce
          }
        }
      };
      const xPay = Buffer.from(JSON.stringify(paymentPayload), 'utf8').toString('base64');
      const paid = await callJson(env, '/api/v1/families', {
        method: 'POST',
        headers: { 'X-PAYMENT': xPay },
        body
      });
      assert.equal(paid.status, 201, JSON.stringify(paid.data));
      assert.equal(paid.data.ok, true);
      assert.equal(paid.data.status, 'born');
      assert.equal(paid.data.rung, 'C');
      assert.equal(paid.data.family.lang, 'zh', 'Rung C paid record lang === zh');
      assert.ok(paid.res.headers.get('x-payment-response'), 'Rung C paid response carries X-PAYMENT-RESPONSE');
      assert.equal((await getFamily(env, body.slug)).lang, 'zh');

      const html = await (await callWorker(env, `/f/${body.slug}/`)).text();
      assertZhPageCommon(html, 'Rung C paid zh page');
      assert.ok(html.includes('🧾 回执'));
      assert.ok(html.includes('USDC → osoartist.eth'));
      assert.ok(html.includes('结算时间') || html.includes('交易'));
    } finally {
      mock.restore();
    }
  });

  await t.test('/api/birth x402-eip3009 (api-core record builder) preserves zh', async () => {
    const env = makeEnv();
    const mock = installLocalPayMock();
    try {
      const owner = await newOwner();
      const draft = zhDraft({ slug: 'zh-paid-apibirth', lang: 'zh-TW' });
      const pubDraft = validateDraft(draft).draft;
      assert.equal(pubDraft.lang, 'zh');
      const authorization = await makeAuthorization(pubDraft, owner.owner_pub);
      const r = await callJson(env, '/api/birth', {
        method: 'POST',
        body: {
          rail: 'x402-eip3009',
          draft: pubDraft,
          owner_pub: owner.owner_pub,
          recovery_kid: 'recovery-1',
          capsule_sha256: 'a'.repeat(64),
          door_sha256: 'b'.repeat(64),
          eip3009_signature: SIG,
          authorization
        }
      });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.ok, true);
      assert.equal(r.data.family.lang, 'zh');
      const saved = await getFamily(env, draft.slug);
      assert.equal(saved.lang, 'zh');
      assert.equal(saved.plan_kind, 'paid');
      const html = await (await callWorker(env, `/f/${draft.slug}/`)).text();
      assertZhPageCommon(html, '/api/birth paid zh page');
    } finally {
      mock.restore();
    }
  });
});

test('Gift coupon rail with lang:zh preserves zh in family record, receipt card and page; $0 / no fake tx / no baseScan', async () => {
  const env = makeEnv();
  const mint = await callJson(env, '/api/admin/coupons/mint', {
    method: 'POST',
    headers: { 'x-coupon-admin': ADMIN_KEY },
    body: { count: 1 }
  });
  assert.equal(mint.status, 200, JSON.stringify(mint.data));
  const code = mint.data.coupons[0].code;
  const owner = await newOwner();
  const draft = zhDraft({ slug: 'zh-gift-page', lang: 'zh-Hans' });
  const r = await callJson(env, '/api/birth', {
    method: 'POST',
    body: {
      rail: 'gift-coupon',
      gift_code: code,
      draft,
      owner_pub: owner.owner_pub,
      recovery_kid: 'recovery-1',
      capsule_sha256: 'a'.repeat(64),
      door_sha256: 'b'.repeat(64)
    }
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ok, true);
  assert.equal(r.data.family.lang, 'zh');
  assert.equal(r.data.family.plan_kind, 'gift-coupon');
  assert.equal((await getFamily(env, draft.slug)).lang, 'zh');

  const pageRes = await callWorker(env, `/f/${draft.slug}/`);
  assert.equal(pageRes.status, 200);
  const html = await pageRes.text();
  assertZhPageCommon(html, 'zh gift coupon page');
  assert.ok(html.includes('data-plan-kind="gift-coupon"'));
  assert.ok(html.includes('家庭礼物券'));
  assert.ok(html.includes('没有发生任何 USDC 转账'), 'honest $0 gift coupon detail line');
  assert.ok(!html.toLowerCase().includes('basescan.org/tx/'), 'gift coupon page has no tx explorer link');
});

test('family-page.mjs renders genuinely Chinese templates across variants and never leaks private values; en/th unchanged', () => {
  const secret = 'SECRET_ZH_VALUES_DO_NOT_SHOW_9988';
  const baseFam = {
    v: 1,
    slug: 'zh-render-variants',
    name: '非常长的中文测试家庭名字用来检查三百九十像素宽度下是否会出现溢出问题',
    lang: 'zh',
    steward: '阿凯',
    agents: [
      { slug: 'a1', name: '一个名字很长的智能体小助手甲', emoji: '🌺', role: 'door-steward', home: 'muse' },
      { slug: 'a2', name: '小乐', emoji: '🎵', role: 'musician', home: 'qwen' }
    ],
    owner_pub: 'ed25519:abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO12',
    capsule_sha256: '1234567890abcdef'.repeat(4),
    has_values: true,
    born: '2026-12-27T05:00:00.000Z',
    plan_kind: 'free-hosted',
    plan: { period: 'once', price_units: '0', paid_until: null },
    receipt: null,
    made_by: { agent: 'ArchitectBot', model: 'deepseek', lab: 'deepseek' },
    test: true,
    mirrors: [{ kind: 'swarm', ref: 'https://example.org/mirror-of-zh-family-page-for-testing' }],
    seal: {
      verdict: 'two agree',
      sides: { swarm: { reference: 'ab'.repeat(32) }, filecoin: { pieceCid: 'bafytest' }, arweave: {} }
    },
    status: 'born',
    values: secret
  };

  const freeHtml = renderFamilyPage(baseFam);
  assertZhPageCommon(freeHtml, 'zh variant page');
  assert.ok(freeHtml.includes('两处一致 ✓'), 'Chinese verdict label');
  assert.ok(freeHtml.includes('镜像副本'), 'Chinese mirrors section');
  assert.ok(freeHtml.includes('记忆守护者') === false, 'only assigned roles shown');
  assert.ok(freeHtml.includes('守门人') && freeHtml.includes('音乐人'), 'door-steward + musician labels in Chinese');
  assert.ok(freeHtml.includes('桌边还为你留着两把椅子。'), 'Chinese two chairs note for <3 agents');
  assert.ok(!freeHtml.includes(secret), 'private values string never rendered');
  assert.ok(!freeHtml.includes('Free family · keys with its stewards'), 'zh page does not fall back to English free labels');
  assert.ok(freeHtml.includes('overflow-wrap: anywhere'), 'long URLs/names wrap on 390px screens (cards, links, h1, p)');

  const paidHtml = renderFamilyPage({
    ...baseFam,
    plan_kind: 'paid',
    agents: [...baseFam.agents, { slug: 'a3', name: '第三', emoji: '🌿', role: 'keeper', home: 'other' }],
    receipt: { rail: 'x402-eip3009', units: '12000000', pay_to: PAY_TO, network: 'base', tx: TX_HASH, settled: '2026-12-27T05:01:00Z' }
  });
  assertZhPageCommon(paidHtml, 'zh paid variant');
  assert.ok(paidHtml.includes('🧾 回执'));
  assert.ok(paidHtml.includes('12 USDC → osoartist.eth'));
  assert.ok(!paidHtml.includes('桌边还为你留着两把椅子。'), '3 agents -> no two-chairs note');
  assert.ok(paidHtml.includes('记忆守护者'));

  const subyHtml = renderFamilyPage({
    ...baseFam,
    plan_kind: 'paid',
    receipt: { rail: 'suby', units: '12000000', ref: 'suby-ref-123', receipt_url: 'https://suby.fi/receipt/1', settled: '2026-12-27' }
  });
  assertZhPageCommon(subyHtml, 'zh suby variant');
  assert.ok(subyHtml.includes('通过 Suby 支付'));
  assert.ok(!subyHtml.includes('basescan.org'), 'suby page never links BaseScan');

  const giftHtml = renderFamilyPage({ ...baseFam, plan_kind: 'gift-coupon', receipt: { rail: 'gift-coupon', tx: null } });
  assertZhPageCommon(giftHtml, 'zh gift variant');
  assert.ok(giftHtml.includes('家庭礼物券'));

  const zhCnHtml = renderFamilyPage({ ...baseFam, lang: 'zh-CN' });
  assert.ok(zhCnHtml.includes('<html lang="zh-CN">'), 'renderFamilyPage normalises stored zh-CN to zh page');

  const bOhana = buildOhanaJson({ ...baseFam });
  assert.equal(bOhana.lang, 'zh');
  assert.equal(bOhana.machine, true);

  // EN and TH templates remain on their exact existing paths.
  const enHtml = renderFamilyPage({ ...baseFam, lang: 'en', values: undefined });
  assert.ok(enHtml.includes('<html lang="en">'));
  assert.ok(enHtml.includes('Two more chairs at your table.'));
  assert.ok(enHtml.includes('Kept as its stewards keep it'));
  const enPaidHtml = renderFamilyPage({
    ...baseFam,
    lang: 'en',
    plan_kind: 'paid',
    receipt: { rail: 'x402-eip3009', units: '12000000', pay_to: PAY_TO, network: 'base', tx: TX_HASH },
    values: undefined
  });
  assert.ok(enPaidHtml.includes(KEPT_ONCE_LINE));
  const thHtml = renderFamilyPage({ ...baseFam, lang: 'th', values: undefined });
  assert.ok(thHtml.includes('<html lang="th">'));
});

test('door-kit + kit-glue: makeConfig/buildFamilyArtifacts accept lang zh natively (no throw, no downgrade)', async () => {
  // 1 · door-kit schema accepts 'zh' natively in site.languages.
  const cfg = makeConfig({
    site: { name: '小佳智能体家庭', origin: ORIGIN, languages: ['zh'] },
    owner: { name: '小凯' },
    agents: [{ slug: 'jai', name: '小佳', emoji: '🌺', pack: 'agents/jai', default: true }],
    frame: { host: 'cdn' }
  });
  const vc = validateConfig(cfg);
  assert.equal(vc.ok, true, 'door-kit validateConfig accepts site.languages ["zh"]: ' + JSON.stringify(vc.errors));

  // 2 · Full kit-glue artifact builder with lang:zh builds a valid zip without throwing.
  const session = await kit.createOwnerSession();
  try {
    const art = await kit.buildFamilyArtifacts(session, {
      draft: zhDraft({ slug: 'zh-kit-door', lang: 'zh' }),
      values: '我们的私有家规：彼此善待。',
      origin: ORIGIN,
      planKind: 'free'
    });
    assert.ok(art.zipBytes && art.zipBytes.length > 0);
    assert.ok(!Buffer.from(art.zipBytes).toString('latin1').includes('我们的私有家规'), 'private values never raw in zip plaintext metadata');
    const files = unzipSync(art.zipBytes);
    const dec = (p) => new TextDecoder().decode(files[p]);

    assert.equal(JSON.parse(dec('family.json')).lang, 'zh');
    assert.equal(JSON.parse(dec('FAMILY-INFO.json')).lang, 'zh');
    assert.deepEqual(JSON.parse(dec('ohana.config.json')).site.languages, ['zh'], 'kit ohana.config.json site.languages === ["zh"]');
    assert.deepEqual(JSON.parse(dec('.well-known/ohana.json')).door.languages, ['zh'], 'kit door.languages === ["zh"]');
    assert.ok(dec('index.html').includes('<html lang="zh-CN">'), 'zip door index.html carries zh-CN html lang');
    assert.ok(dec('index.html').includes('我是一台机器——一个 AI 智能体，不是人类。'), 'zip door index.html carries Chinese machine line');
    assert.ok(!dec('index.html').includes('Set by') && !dec('family.json').includes('我们的私有家规'));

    // 3 · Locale input zh-CN normalises to zh in kit and metadata too.
    const artCn = await kit.buildFamilyArtifacts(session, {
      draft: zhDraft({ slug: 'zh-kit-door-cn', lang: 'zh-CN' }),
      origin: ORIGIN
    });
    const filesCn = unzipSync(artCn.zipBytes);
    const decCn = (p) => new TextDecoder().decode(filesCn[p]);
    assert.equal(JSON.parse(decCn('family.json')).lang, 'zh');
    assert.deepEqual(JSON.parse(decCn('ohana.config.json')).site.languages, ['zh']);
  } finally {
    kit.clearOwnerSession(session);
  }
});

test('agent-docs.mjs /agents.md + /openapi.json document zh clearly and size stays within budget', async () => {
  assert.ok(Buffer.byteLength(AGENTS_MD, 'utf8') <= 5950, 'AGENTS_MD <= 5950 bytes, got ' + Buffer.byteLength(AGENTS_MD, 'utf8'));
  assert.ok(Buffer.byteLength(AGENTS_MD, 'utf8') <= 6000, 'AGENTS_MD <= 6000 bytes');
  assert.ok(AGENTS_MD.includes('"zh"'), '/agents.md mentions "zh"');
  assert.ok(AGENTS_MD.includes('中文'), '/agents.md mentions 中文');
  assert.ok(AGENTS_MD.includes('Simplified'), '/agents.md notes Simplified Chinese');
  assert.ok(AGENTS_MD.includes('"en"') && AGENTS_MD.includes('English'), '/agents.md documents "en"');
  assert.ok(AGENTS_MD.includes('"th"') && AGENTS_MD.includes('ไทย'), '/agents.md documents "th"');
  assert.ok(AGENTS_MD.includes('en|zh|th'), '/agents.md lists en|zh|th');
  assert.ok(AGENTS_MD.includes('Open Source Orchestra'), 'full Open Source Orchestra name present');
  assert.equal(/\bOSO\b/.test(AGENTS_MD), false);
  noClanWord(AGENTS_MD);
  neverKeep(AGENTS_MD);

  // Rung B and Rung C sections each explicitly mention zh.
  const rungBLine = AGENTS_MD.split('\n').find((l) => l.includes('| B (POST) |'));
  const rungCSection = AGENTS_MD.slice(AGENTS_MD.indexOf('## Paid — Rung C'), AGENTS_MD.indexOf('## Endpoints & draft'));
  assert.ok(rungBLine && rungBLine.includes('"lang":"zh"'), 'Rung B row documents "lang":"zh"');
  assert.ok(rungCSection.includes('"lang":"zh"'), 'Rung C paid section documents "lang":"zh"');

  const langSchema = OPENAPI_SPEC.components.schemas.DraftRequest.properties.lang;
  assert.deepEqual(langSchema.enum, ['en', 'zh', 'th']);
  assert.equal(langSchema.default, 'en');
  assert.ok(langSchema.description.includes('中文'));

  const postContent = OPENAPI_SPEC.paths['/api/v1/families'].post.requestBody.content['application/json'];
  const exValues = Object.values(postContent.examples || {}).map((e) => e.value);
  assert.ok(exValues.some((v) => v.lang === 'zh' && v.plan === 'free'), 'OpenAPI has a Rung B zh example');
  assert.ok(exValues.every((v) => !('values' in v)), 'OpenAPI examples never contain values');
  assert.equal('values' in OPENAPI_SPEC.components.schemas.DraftRequest.properties, false);

  const env = makeEnv();
  const mdRes = await callWorker(env, '/agents.md');
  assert.equal(mdRes.status, 200);
  assert.match(mdRes.headers.get('content-type') || '', /text\/markdown/);
  const mdText = await mdRes.text();
  assert.ok(mdText.includes('"zh"') && mdText.includes('中文'));

  // An external agent copying the documented Chinese Rung B curl -d JSON verbatim succeeds in ONE POST.
  const curlLine = mdText.split('\n').find((l) => l.startsWith('中文 Rung B curl'));
  assert.ok(curlLine, 'Chinese Rung B curl example line present in served /agents.md');
  const m = curlLine.match(/-d '([^']+)'/);
  assert.ok(m, 'curl -d JSON payload extractable');
  const agentDraftBody = JSON.parse(m[1]);
  assert.equal('values' in agentDraftBody, false);
  const onePost = await callJson(env, '/api/v1/families', { method: 'POST', body: agentDraftBody });
  assert.equal(onePost.status, 201, 'documented zh curl body opens a Chinese family in one POST: ' + JSON.stringify(onePost.data));
  assert.equal(onePost.data.ok, true);

  // OpenAPI zh example body also validates and opens in one POST verbatim.
  const zhEx = Object.values(postContent.examples).find((e) => e.value.lang === 'zh').value;
  const openApiPost = await callJson(env, '/api/v1/families', { method: 'POST', body: zhEx });
  assert.equal(openApiPost.status, 201, 'OpenAPI chineseFree example opens in one POST: ' + JSON.stringify(openApiPost.data));

  const oaRes = await callJson(env, '/openapi.json');
  assert.equal(oaRes.status, 200);
  assert.deepEqual(oaRes.data.components.schemas.DraftRequest.properties.lang.enum, ['en', 'zh', 'th']);
});

test('public/new.html and /new keep 3-step structure, zh radio between English and ไทย, and plan/CSP/plain invariants', async () => {
  const html = readFileSync(join(ROOT, 'public/new.html'), 'utf8');
  const exactZhLabel = '<label class="radio-label" for="draft-lang-zh"><input type="radio" name="draft-lang" id="draft-lang-zh" value="zh"> <span>中文</span></label>';
  assert.ok(html.includes(exactZhLabel), '/new contains exact #draft-lang-zh label markup');

  const enIdx = html.indexOf('id="draft-lang-en"');
  const zhIdx = html.indexOf('id="draft-lang-zh"');
  const thIdx = html.indexOf('id="draft-lang-th"');
  assert.ok(enIdx > 0 && zhIdx > enIdx && thIdx > zhIdx, 'radio order is English, 中文, ไทย');
  assert.equal((html.match(/name="draft-lang"/g) || []).length, 3, 'exactly three family language radios');
  assert.ok(html.includes('English · 中文 · ไทย'), '/new help text mentions English · 中文 · ไทย');
  assert.ok(html.includes('id="step-1"') && html.includes('id="step-2"') && html.includes('id="step-3"'), '3-step flow sections intact');

  const env = makeEnv();
  const newRes = await callWorker(env, '/new');
  assert.equal(newRes.status, 200);
  assert.ok((newRes.headers.get('content-security-policy') || '').includes("default-src 'self'"), '/new CSP header intact');
  const servedNew = await newRes.text();
  assert.ok(servedNew.includes('id="draft-lang-zh"'));

  const plan = await callJson(env, '/plan.json');
  assert.equal(plan.status, 200);
  assert.equal(plan.data.plain_enabled, false, 'plain_enabled stays false');
  assert.equal(plan.data.period, 'once');
  assert.equal(String(plan.data.price_usd), '12');
});
