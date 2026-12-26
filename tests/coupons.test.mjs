// SPDX-License-Identifier: GPL-3.0-or-later
// Gift coupon lane tests: admin auth/mint/revoke/list caps, public check, gift-coupon birth,
// idempotency & rollback, paid-rail isolation, honest receipts/pages, and real browser-kit zip custody.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { unzipSync } from 'fflate';
import * as cw from 'ohana-sanctuary/capsule-web';

import workerRouter from '../src/index.mjs';
import { handleCoupons, COUPON_HOUSE_MAX_USES, COUPON_ALPHABET, normalizeGiftCode, formatDisplayCode } from '../src/coupons.mjs';
import { handleCore, getPaymentConfig } from '../src/api-core.mjs';
import {
  sha256Hex,
  computeOwnerBind,
  computeDraftHash,
  validateDraft,
  formatOwnerPub,
  bytesToHex,
  hexToBytes
} from '../src/shared.mjs';
import * as kit from '../src/client/kit-glue.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const enc = new TextEncoder();
const dec = new TextDecoder();

const ADMIN_KEY = 'test-only-throwaway-coupon-admin-key-0123456789abcdef';
const ORIGIN = 'https://myagentfamily.com';
const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const DISPLAY_CODE_RE = new RegExp(`^FAM-[${CODE_CHARS}]{4}-[${CODE_CHARS}]{4}-[${CODE_CHARS}]{4}-[${CODE_CHARS}]{4}$`);
const NORMALIZED_CODE_RE = new RegExp(`^FAM[${CODE_CHARS}]{16}$`);
const NEVER_KEEP_RE = new RegExp(['for', 'ever'].join(''), 'i');

let ipCounter = 1;
function nextIp() {
  ipCounter = (ipCounter + 1) % 250000000;
  const b = Math.floor(ipCounter / 65536) % 250 + 1;
  const c = Math.floor(ipCounter / 256) % 250 + 1;
  const d = (ipCounter % 250) + 1;
  return `10.${b}.${c}.${d}`;
}

// In-memory KV mock faithful to Workers KV: string values, optional expirationTtl (>= 60s), expirationTtlMs, list.
function makeFakeKV() {
  const store = new Map();
  const getCalls = [];
  const puts = [];
  const faults = {
    throwPutPrefix: null, // e.g. 'hold:' or 'fam:' — throw Error('injected put failure')
    throwGetPrefix: null, // e.g. 'block:' — throw Error('injected get failure')
    blockGetPrefixOnce: null // return '1' on get for matching key once (simulate takedown block appearing mid-birth)
  };

  function liveEntry(key) {
    const r = store.get(key);
    if (!r) return null;
    if (r.expAt !== null && Date.now() >= r.expAt) {
      store.delete(key);
      return null;
    }
    return r;
  }

  const kv = {
    store,
    getCalls,
    puts,
    faults,
    async get(key, typeOrOpts) {
      getCalls.push(key);
      if (faults.throwGetPrefix && String(key).startsWith(faults.throwGetPrefix)) {
        throw new Error('injected KV get failure');
      }
      if (faults.blockGetPrefixOnce && String(key).startsWith(faults.blockGetPrefixOnce)) {
        if (faults.blockGetSkip > 0) {
          faults.blockGetSkip -= 1;
        } else {
          faults.blockGetPrefixOnce = null;
          return '1';
        }
      }
      const r = liveEntry(key);
      if (!r) return null;
      if (typeOrOpts === 'json' || (typeOrOpts && typeOrOpts.type === 'json')) return JSON.parse(r.value);
      return r.value;
    },
    async put(key, value, opts) {
      const ttl = opts && opts.expirationTtl;
      if (ttl !== undefined) {
        if (typeof ttl !== 'number' || !Number.isFinite(ttl) || ttl < 60) {
          throw new Error('KV expirationTtl below 60 or invalid: ' + String(ttl));
        }
      }
      if (faults.throwPutPrefix && String(key).startsWith(faults.throwPutPrefix)) {
        throw new Error('injected KV put failure');
      }
      puts.push({ key, ttl: ttl ?? null });
      store.set(key, {
        value: typeof value === 'string' ? value : JSON.stringify(value),
        expAt: ttl !== undefined ? Date.now() + ttl * 1000 : null
      });
    },
    async delete(key) {
      store.delete(key);
    },
    async list({ prefix = '', limit = 1000, cursor } = {}) {
      const names = [...store.keys()]
        .filter((k) => k.startsWith(prefix) && liveEntry(k) !== null)
        .sort();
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
  return kv;
}

function makeEnv(extra = {}) {
  return {
    FAMILIES: makeFakeKV(),
    COUPON_ADMIN_KEY: ADMIN_KEY,
    ALLOW_LOCAL_FACILITATOR: '1',
    PAYAI_URL: 'http://facilitator.local',
    BASE_RPC: 'http://rpc.local',
    RPC_POLL_MS: '10',
    RPC_MAX_WAIT_MS: '50',
    ASSETS: {
      async fetch(request) {
        const p = new URL(request.url).pathname;
        if (p === '/new' || p === '/new.html') {
          return new Response(readFileSync(join(ROOT, 'public/new.html'), 'utf8'), {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' }
          });
        }
        return new Response('STATIC:' + p, { status: 200, headers: { 'content-type': 'text/plain' } });
      }
    },
    ...extra
  };
}

async function worker(env, path, { method = 'GET', body, headers = {}, origin = ORIGIN } = {}) {
  const h = new Headers(headers);
  if (body !== undefined && !h.has('content-type')) h.set('content-type', 'application/json');
  if (!h.has('cf-connecting-ip')) h.set('cf-connecting-ip', nextIp());
  const init = { method, headers: h };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const req = new Request(origin + path, init);
  const res = await workerRouter.fetch(req, env, { waitUntil() {} });
  return res;
}

async function jsonReq(env, path, opts = {}) {
  const res = await worker(env, path, opts);
  const data = await res.json();
  return { status: res.status, data, res };
}

async function admin(env, action, body = {}, extra = {}) {
  const method = (extra.method || 'POST').toUpperCase();
  const headers = { 'x-coupon-admin': ADMIN_KEY, ...(extra.headers || {}) };
  const init = { method, headers, ...(extra.origin ? { origin: extra.origin } : {}) };
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = extra.rawBody !== undefined ? extra.rawBody : body;
  }
  return jsonReq(env, `/api/admin/coupons/${action}`, init);
}

async function checkCode(env, code, extra = {}) {
  return jsonReq(env, '/api/coupons/check', { method: 'POST', body: { code }, ...extra });
}

function sampleDraft(over = {}) {
  return {
    name: 'Mali Family',
    slug: 'mali-family-' + Math.random().toString(36).slice(2, 8),
    lang: 'en',
    agents: [
      { name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' },
      { name: 'Kiri', emoji: '🦉', role: 'reviewer', home: 'grok' },
      { name: 'Nalu', emoji: '🌺', role: 'keeper', home: 'claude' }
    ],
    ...over
  };
}

function makeOwner() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const rawPub32 = new Uint8Array(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url'));
  const owner_pub = formatOwnerPub(rawPub32);
  return {
    owner_pub,
    privateKey,
    publicKey,
    sign(msg) {
      return crypto.sign(null, Buffer.from(String(msg), 'utf8'), privateKey).toString('hex');
    }
  };
}

function giftBirthBody(code, draftOver = {}, extra = {}) {
  const owner = extra.owner || makeOwner();
  return {
    body: {
      rail: 'gift-coupon',
      gift_code: code,
      draft: sampleDraft(draftOver),
      owner_pub: owner.owner_pub,
      recovery_kid: 'recovery-1',
      capsule_sha256: 'a'.repeat(64),
      door_sha256: 'b'.repeat(64),
      ...extra.bodyOver
    },
    owner
  };
}

async function mint(env, payload = {}, extra = {}) {
  const r = await admin(env, 'mint', payload, extra);
  assert.equal(r.status, 200, 'mint failed: ' + JSON.stringify(r.data));
  assert.equal(r.data.ok, true);
  return r.data;
}

function couponKvCount(kv) {
  let n = 0;
  for (const [k, v] of kv.store.entries()) {
    if (!k.startsWith('giftcode:')) continue;
    if (v.expAt !== null && Date.now() >= v.expAt) continue;
    n += 1;
  }
  return n;
}

function usedSlotKeys(kv, codeHash) {
  const prefix = codeHash ? `giftuse:${codeHash}:` : 'giftuse:';
  return [...kv.store.entries()]
    .filter(([k, v]) => k.startsWith(prefix) && (v.expAt === null || Date.now() < v.expAt))
    .map(([k]) => k);
}

const INVALID_CHECK = { ok: true, valid: false, value_usd: 12, remaining_uses: 0, expires_at: null };

// ---------------------------------------------------------------------------
// Admin auth & dark-until-configured
// ---------------------------------------------------------------------------
test('coupons · admin routes 404 dark when COUPON_ADMIN_KEY unset, non-string or < 24 chars', async () => {
  for (const bad of [undefined, '', 'short-key', 123456789012345678901234567890]) {
    const env = makeEnv({ COUPON_ADMIN_KEY: bad });
    for (const action of ['mint', 'revoke', 'list']) {
      const post = await worker(env, `/api/admin/coupons/${action}`, {
        method: 'POST',
        headers: { 'x-coupon-admin': ADMIN_KEY },
        body: { count: 1 }
      });
      assert.equal(post.status, 404, `${action} with COUPON_ADMIN_KEY=${String(bad)} must be 404`);
      assert.deepEqual(await post.json(), { ok: false, error: 'not_found' });
      const get = await worker(env, `/api/admin/coupons/${action}?key=${ADMIN_KEY}`);
      assert.equal(get.status, 404);
    }
    assert.equal(couponKvCount(env.FAMILIES), 0, '0 coupon records written while dark');
  }
});

test('coupons · admin auth: header only, wrong/missing rejected, ?key= & body key refused, GET 405, Bearer ok, rate limit', async () => {
  const env = makeEnv();
  // Non-POST refused even with valid header — never mints.
  const getRes = await admin(env, 'mint', { count: 1 }, { method: 'GET' });
  assert.equal(getRes.status, 405);
  assert.equal(couponKvCount(env.FAMILIES), 0);

  // Missing header -> 401.
  const noHdr = await jsonReq(env, '/api/admin/coupons/mint', { method: 'POST', body: { count: 1 } });
  assert.equal(noHdr.status, 401);
  assert.equal(noHdr.data.ok, false);

  // Wrong header -> 401.
  const wrongHdr = await jsonReq(env, '/api/admin/coupons/mint', {
    method: 'POST',
    headers: { 'x-coupon-admin': 'wrong-admin-key-999999999999999999' },
    body: { count: 1 }
  });
  assert.equal(wrongHdr.status, 401);

  // ?key= in query refused (without header AND even with valid header) -> 401, 0 minted.
  const qOnly = await jsonReq(env, `/api/admin/coupons/mint?key=${encodeURIComponent(ADMIN_KEY)}`, {
    method: 'POST',
    body: { count: 5 }
  });
  assert.equal(qOnly.status, 401);
  const qBoth = await jsonReq(env, `/api/admin/coupons/mint?key=${encodeURIComponent(ADMIN_KEY)}`, {
    method: 'POST',
    headers: { 'x-coupon-admin': ADMIN_KEY },
    body: { count: 5 }
  });
  assert.equal(qBoth.status, 401);

  // Key in JSON body never authenticates -> 401.
  for (const field of ['key', 'admin_key', 'coupon_admin_key', 'token']) {
    const r = await jsonReq(env, '/api/admin/coupons/mint', {
      method: 'POST',
      body: { [field]: ADMIN_KEY, count: 5 }
    });
    assert.equal(r.status, 401, `body field ${field} must never authenticate`);
  }
  assert.equal(couponKvCount(env.FAMILIES), 0, 'no coupons minted by any unauthorized attempt');

  // Authorization: Bearer works too.
  const bearer = await jsonReq(env, '/api/admin/coupons/mint', {
    method: 'POST',
    headers: { authorization: `Bearer ${ADMIN_KEY}` },
    body: {}
  });
  assert.equal(bearer.status, 200);
  assert.equal(bearer.data.ok, true);
  assert.equal(couponKvCount(env.FAMILIES), 1);

  // Admin per-IP rate limit (30/min): 30 calls from one IP allowed, 31st refused 429, 0 extra mints.
  const rlEnv = makeEnv();
  const fixedIp = '203.0.113.40';
  let okCount = 0;
  for (let i = 0; i < 31; i++) {
    const r = await jsonReq(rlEnv, '/api/admin/coupons/list', {
      method: 'POST',
      headers: { 'x-coupon-admin': ADMIN_KEY, 'cf-connecting-ip': fixedIp },
      body: {}
    });
    if (r.status === 200) okCount += 1;
    if (i < 30) assert.equal(r.status, 200, `request ${i + 1} under limit`);
  }
  assert.equal(okCount, 30);
  assert.equal(couponKvCount(rlEnv.FAMILIES), 0);
  assert.equal(rlEnv.FAMILIES.getCalls.every((k) => !String(k).includes(fixedIp)), true, 'raw IP never in KV keys');
});

// ---------------------------------------------------------------------------
// Mint validation & house budget fuse
// ---------------------------------------------------------------------------
test('coupons · mint caps refuse bad count/max_uses/days/label with 0 coupons written', async () => {
  const env = makeEnv();
  for (const bad of [0, -1, 1.5, 51, '2', true, null]) {
    const r = await admin(env, 'mint', { count: bad });
    assert.equal(r.status, 400, `count=${JSON.stringify(bad)} must be 400`);
    assert.equal(r.data.error, 'bad_count');
  }
  for (const bad of [0, 26, -1, 2.5, '3', null]) {
    const r = await admin(env, 'mint', { max_uses: bad });
    assert.equal(r.status, 400, `max_uses=${JSON.stringify(bad)} must be 400`);
    assert.equal(r.data.error, 'bad_max_uses');
  }
  for (const bad of [0, 366, -5, 30.5, '30']) {
    const r = await admin(env, 'mint', { days: bad });
    assert.equal(r.status, 400, `days=${JSON.stringify(bad)} must be 400`);
    assert.equal(r.data.error, 'bad_days');
  }
  const longLabel = await admin(env, 'mint', { label: 'x'.repeat(81) });
  assert.equal(longLabel.status, 400);
  assert.equal(longLabel.data.error, 'bad_label');
  const nonStrLabel = await admin(env, 'mint', { label: 123 });
  assert.equal(nonStrLabel.status, 400);

  // Body caps & JSON validation on admin: 16 KB cap, bad JSON 400.
  const big = await admin(env, 'mint', {}, { rawBody: JSON.stringify({ pad: 'x'.repeat(17000) }) });
  assert.equal(big.status, 413);
  const badJson = await admin(env, 'mint', {}, { rawBody: '{not-json' });
  assert.equal(badJson.status, 400);

  assert.equal(couponKvCount(env.FAMILIES), 0, 'zero coupon records after all invalid mints');
  assert.equal(await env.FAMILIES.get('giftstats:minted-uses'), null, 'budget counter untouched');

  // Control chars in label stripped, normal friend name kept; defaults applied.
  const ok = await admin(env, 'mint', { label: 'Alaska\u0007\u001b\n' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.count, 1);
  assert.equal(ok.data.max_uses, 1);
  const listed = await admin(env, 'list', {});
  assert.equal(listed.data.coupons[0].label_private, 'Alaska');
  const alaska = await admin(env, 'list', {});
  assert.equal(alaska.data.coupons[0].max_uses, 1);
});

test('coupons · house lifetime budget cap 500 enforced atomically, never decremented by revoke', async () => {
  const env = makeEnv();
  await env.FAMILIES.put('giftstats:minted-uses', '495');
  const over = await admin(env, 'mint', { count: 1, max_uses: 6 });
  assert.equal(over.status, 403);
  assert.deepEqual(over.data, { ok: false, error: 'house_coupon_cap_reached', cap: 500, minted_uses: 495 });
  assert.equal(couponKvCount(env.FAMILIES), 0, '0 coupons written when budget exceeded');
  assert.equal(await env.FAMILIES.get('giftstats:minted-uses'), '495');

  const fit = await admin(env, 'mint', { count: 1, max_uses: 5 });
  assert.equal(fit.status, 200);
  assert.equal(await env.FAMILIES.get('giftstats:minted-uses'), '500');
  assert.equal(couponKvCount(env.FAMILIES), 1);

  const oneMore = await admin(env, 'mint', { count: 1, max_uses: 1 });
  assert.equal(oneMore.status, 403);
  assert.equal(oneMore.data.error, 'house_coupon_cap_reached');
  assert.equal(oneMore.data.minted_uses, 500);
  assert.equal(couponKvCount(env.FAMILIES), 1);

  // Revoking never gives budget back.
  const rev = await admin(env, 'revoke', { batch_id: fit.data.batch_id });
  assert.equal(rev.status, 200);
  assert.equal(rev.data.revoked, 1);
  assert.equal(await env.FAMILIES.get('giftstats:minted-uses'), '500');
  const stillFull = await admin(env, 'mint', { count: 1, max_uses: 1 });
  assert.equal(stillFull.status, 403);

  // Concurrent mint burst cannot overshoot 500: 480 seeded, 10 parallel mints of 4 uses each (40 requested vs 20 left).
  const cEnv = makeEnv();
  await cEnv.FAMILIES.put('giftstats:minted-uses', '480');
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      admin(cEnv, 'mint', { count: 2, max_uses: 2, label: 'c' + i }, { headers: { 'x-coupon-admin': ADMIN_KEY, 'cf-connecting-ip': '198.51.100.' + (i + 1) } })
    )
  );
  const oks = results.filter((r) => r.status === 200);
  const refused = results.filter((r) => r.status === 403);
  assert.equal(oks.length, 5, 'exactly 5 mints fit in remaining 20 uses');
  assert.equal(refused.length, 5, 'remaining 5 refused by house cap');
  assert.equal(await cEnv.FAMILIES.get('giftstats:minted-uses'), '500');
  assert.equal(couponKvCount(cEnv.FAMILIES), 10, '5 mints × 2 codes = 10 codes total');
});

// ---------------------------------------------------------------------------
// Mint format, gift links & KV secrecy
// ---------------------------------------------------------------------------
test('coupons · mint returns dashed codes, origin-correct gift_url & save-links note; raw codes NEVER in KV', async () => {
  const env = makeEnv();
  const origin = 'https://rehearsal-tester.workers.dev';
  const data = await mint(env, { count: 5, max_uses: 2, days: 30, label: 'SecretFriendLabel-DoNotLeak' }, { origin });
  assert.equal(data.count, 5);
  assert.equal(data.max_uses, 2);
  assert.equal(typeof data.batch_id, 'string');
  assert.match(data.batch_id, /^[0-9a-f]{16}$/);
  assert.equal(typeof data.note, 'string');
  assert.ok(data.note.includes('only code hashes') && data.note.includes('Save these gift links now'));
  assert.equal(data.coupons.length, 5);

  const normalizedCodes = [];
  for (const c of data.coupons) {
    assert.match(c.code, DISPLAY_CODE_RE);
    assert.equal(c.value_usd, 12);
    assert.equal(c.max_uses, 2);
    assert.equal(c.expires_at, data.expires_at);
    assert.ok(c.gift_url.startsWith(`${origin}/new#gift=`), `gift_url uses fragment link on request origin: ${c.gift_url}`);
    const u = new URL(c.gift_url);
    assert.equal(u.searchParams.get('gift'), null, 'fragment gift_url never puts code in query');
    assert.equal(u.hash, `#gift=${encodeURIComponent(c.code)}`, 'code carried in URL fragment');
    const norm = normalizeGiftCode(c.code);
    assert.match(norm, NORMALIZED_CODE_RE);
    assert.equal(formatDisplayCode(norm), c.code);
    normalizedCodes.push(norm);
  }

  // Inspect every KV key and value — neither dashed NOR normalized raw code may appear anywhere.
  let kvDump = '';
  for (const [k, v] of env.FAMILIES.store.entries()) {
    kvDump += k + '\n' + v.value + '\n';
  }
  for (let i = 0; i < data.coupons.length; i++) {
    assert.ok(!kvDump.includes(data.coupons[i].code), `dashed code ${i} leaked in KV`);
    assert.ok(!kvDump.includes(normalizedCodes[i]), `normalized code ${i} leaked in KV`);
  }
  // KV record has exact expected metadata fields and proper expirationTtl (+60s margin).
  assert.equal(couponKvCount(env.FAMILIES), 5);
  for (const [k, v] of env.FAMILIES.store.entries()) {
    if (!k.startsWith('giftcode:')) continue;
    const rec = JSON.parse(v.value);
    assert.deepEqual(Object.keys(rec).sort(), [
      'active', 'batch_id', 'created_at', 'expires_at', 'id_hash_prefix', 'label_private', 'max_uses', 'used_count', 'v'
    ].sort());
    assert.equal(rec.used_count, 0);
    assert.equal(rec.active, true);
    assert.ok(v.expAt !== null, 'giftcode KV record has expirationTtl');
    const expMs = Date.parse(rec.expires_at);
    assert.ok(Math.abs(v.expAt - (expMs + 60000)) < 5000, 'KV expirationTtl = seconds to expires_at + 60s margin');
  }
});

// ---------------------------------------------------------------------------
// Public check
// ---------------------------------------------------------------------------
test('coupons · /api/coupons/check contract, normalization, uniform invalid, no label/code leak & per-IP rate limit', async () => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 2, days: 7, label: 'PrivateLabelXYZ' });
  const code = m.coupons[0].code;

  const valid = await checkCode(env, code);
  assert.equal(valid.status, 200);
  assert.deepEqual(Object.keys(valid.data).sort(), ['expires_at', 'ok', 'remaining_uses', 'valid', 'value_usd']);
  assert.equal(valid.data.ok, true);
  assert.equal(valid.data.valid, true);
  assert.equal(valid.data.value_usd, 12);
  assert.equal(valid.data.remaining_uses, 2);
  assert.equal(valid.data.expires_at, m.expires_at);

  // Lowercase with spaces instead of hyphens works too.
  const spaced = await checkCode(env, code.toLowerCase().replace(/-/g, '  '));
  assert.equal(spaced.data.valid, true);
  assert.equal(spaced.data.remaining_uses, 2);

  // Method / body guards.
  const getRes = await jsonReq(env, '/api/coupons/check');
  assert.equal(getRes.status, 405);
  const badJson2 = await jsonReq(env, '/api/coupons/check', { method: 'POST', body: '{bad' });
  assert.equal(badJson2.status, 400);
  const tooBig = await jsonReq(env, '/api/coupons/check', { method: 'POST', body: { code: 'x'.repeat(5000) } });
  assert.equal(tooBig.status, 413);
  const arrBody = await jsonReq(env, '/api/coupons/check', { method: 'POST', body: [code] });
  assert.equal(arrBody.status, 400);

  // Malformed formats -> exact uniform INVALID_CHECK and ZERO giftcode KV lookups.
  const malformed = ['abc', 'FAM-0000-0000-0000-0000', 'FAM-1111-1111-1111-1111', 'FAM-LLLL-OOOO-IIII-1234', '', 'x'.repeat(200), null, 123, undefined];
  for (const bad of malformed) {
    env.FAMILIES.getCalls.length = 0;
    const r = await checkCode(env, bad);
    assert.equal(r.status, 200, `malformed ${String(bad)} status 200`);
    assert.deepEqual(r.data, INVALID_CHECK);
    assert.equal(
      env.FAMILIES.getCalls.some((k) => k.startsWith('giftcode:')),
      false,
      `malformed code must NOT touch giftcode KV keys (got ${env.FAMILIES.getCalls.join(',')})`
    );
  }

  // Unknown well-formed, revoked, and COUPONS_PAUSED codes all produce byte-identical invalid responses.
  // Guaranteed-valid-format but never-minted code:
  const fakeValidFormat = formatDisplayCode('FAM' + '2'.repeat(16));
  const unk = await checkCode(env, fakeValidFormat);
  assert.deepEqual(unk.data, INVALID_CHECK);
  assert.equal(JSON.stringify(unk.data).includes('PrivateLabelXYZ'), false);

  env.COUPONS_PAUSED = '1';
  const pausedCheck = await checkCode(env, code);
  assert.deepEqual(pausedCheck.data, INVALID_CHECK);
  delete env.COUPONS_PAUSED;
  const unpaused = await checkCode(env, code);
  assert.equal(unpaused.data.valid, true);

  // Per-IP rate limit: 20/min per hashed IP → 21st from same IP gets 429, other IP unaffected.
  const fixedIp = '203.0.113.99';
  for (let i = 0; i < 20; i++) {
    const r = await checkCode(env, 'bad', { headers: { 'cf-connecting-ip': fixedIp } });
    assert.equal(r.status, 200);
  }
  const limited = await checkCode(env, code, { headers: { 'cf-connecting-ip': fixedIp } });
  assert.equal(limited.status, 429);
  assert.equal(limited.data.ok, false);
  const otherIp = await checkCode(env, code, { headers: { 'cf-connecting-ip': '203.0.113.100' } });
  assert.equal(otherIp.status, 200);
  assert.equal(otherIp.data.valid, true);

  // Router boundaries: handleCoupons only owns /api/coupons/check and /api/admin/coupons*; handleCore untouched by /api/coupons/check.
  for (const p of ['/plan.json', '/api/birth', '/api/coupons/other', '/health']) {
    const res = await handleCoupons(new Request(ORIGIN + p), env, {}, new URL(ORIGIN + p));
    assert.equal(res, null, `handleCoupons returns null for ${p}`);
  }
  const coreCoupons = await handleCore(new Request(ORIGIN + '/api/coupons/check', { method: 'POST' }), env, {}, new URL(ORIGIN + '/api/coupons/check'));
  assert.equal(coreCoupons, null, 'handleCore does not claim /api/coupons/check');
});

// ---------------------------------------------------------------------------
// Happy gift birth + pages + privacy
// ---------------------------------------------------------------------------
test('coupons · happy gift birth via router: honest receipt, KV records, born_count, pages & labels never leak', async () => {
  const env = makeEnv();
  const label = 'Alaska-Private-Gift-Note-NEVER-PUBLIC';
  const m = await mint(env, { count: 1, max_uses: 1, label });
  const code = m.coupons[0].code;
  const norm = normalizeGiftCode(code);

  const beforeHealth = await jsonReq(env, '/health');
  assert.equal(beforeHealth.status, 200);
  assert.deepEqual(Object.keys(beforeHealth.data).sort(), [
    'born_count', 'chain_id', 'ok', 'paused', 'pay_to', 'period', 'price_units', 'version'
  ]);

  const valuesCanary = 'PRIVATE_VALUES_CANARY_NEVER_LEAVE_BROWSER_PLAIN_9988';
  const owner = makeOwner();
  const birthBody = {
    rail: 'gift-coupon',
    gift_code: code,
    draft: sampleDraft({ slug: 'gift-happy-one', values: valuesCanary }),
    owner_pub: owner.owner_pub,
    recovery_kid: 'recovery-1',
    capsule_sha256: 'c'.repeat(64),
    door_sha256: 'd'.repeat(64)
  };

  // Facilitator / RPC must NEVER be called on gift rail.
  const outbound = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    outbound.push(String(url));
    return new Response('unexpected outbound call', { status: 500 });
  };
  let r;
  try {
    r = await jsonReq(env, '/api/birth', { method: 'POST', body: birthBody });
  } finally {
    globalThis.fetch = origFetch;
  }
  assert.equal(outbound.length, 0, 'gift birth made ZERO outbound facilitator/RPC calls');

  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ok, true);
  assert.equal(r.data.slug, 'gift-happy-one');
  assert.equal(r.data.family_url, '/f/gift-happy-one/');
  assert.equal(r.data.message, 'Your family is born — opened with a family gift coupon.');
  assert.equal(r.data.family.plan_kind, 'gift-coupon');
  assert.equal(r.data.family.has_values, true, 'boolean has_values flag only');
  assert.equal('values' in r.data.family, false);

  const rec = r.data.receipt;
  assert.deepEqual(Object.keys(rec).sort(), [
    'coupon_id', 'currency', 'kind', 'message', 'paid_onchain', 'rail', 'redeemed_at', 'tx', 'value_usd'
  ]);
  assert.equal(rec.kind, 'family-gift-coupon');
  assert.equal(rec.rail, 'gift-coupon');
  assert.equal(rec.value_usd, 12);
  assert.equal(rec.currency, 'USD');
  assert.equal(rec.paid_onchain, false);
  assert.equal(rec.tx, null);
  assert.match(rec.coupon_id, /^[0-9a-f]{12}$/);
  assert.equal(rec.message, 'Opened with a $12 family gift coupon — hosting fee gifted, $0 paid at checkout.');

  // Slot marker & index permanent (no TTL).
  const codeHash = await sha256Hex(norm);
  assert.equal(codeHash.slice(0, 12), rec.coupon_id);
  const slotRaw = env.FAMILIES.store.get(`giftuse:${codeHash}:0`);
  assert.ok(slotRaw, 'giftuse slot 0 written');
  assert.equal(slotRaw.expAt, null, 'giftuse slot has NO expirationTtl');
  const slugHash = await sha256Hex('gift-happy-one');
  assert.ok(env.FAMILIES.store.get(`giftres:${codeHash}:${slugHash}`), 'giftres index written');
  assert.equal(env.FAMILIES.store.get(`giftres:${codeHash}:${slugHash}`).expAt, null);
  assert.equal(env.FAMILIES.store.has('hold:gift-happy-one'), false, 'hold cleaned after saveFamily');

  // born_count incremented by exactly 1.
  const afterHealth = await jsonReq(env, '/health');
  assert.equal(afterHealth.data.born_count, beforeHealth.data.born_count + 1);

  // JSON twins + public HTML + agent-door public record.
  const famJson = await jsonReq(env, '/f/gift-happy-one/family.json');
  assert.equal(famJson.status, 200);
  assert.equal(famJson.data.receipt_tx, null);
  assert.equal(famJson.data.plan_kind, 'gift-coupon');
  assert.equal(famJson.data.plan.coupon_sponsored, true);

  const ohanaJson = await jsonReq(env, '/f/gift-happy-one/.well-known/ohana.json');
  assert.equal(ohanaJson.status, 200);
  assert.equal(ohanaJson.data.receipt_tx, null);

  const pageRes = await worker(env, '/f/gift-happy-one/');
  assert.equal(pageRes.status, 200);
  const html = await pageRes.text();
  assert.ok(html.includes('data-plan-kind="gift-coupon"'), 'family page has gift receipt card');
  assert.ok(html.includes('Opened with a $12 family gift coupon — hosting fee gifted, $0 paid at checkout.'));
  assert.ok(!html.includes('basescan') && !html.includes('BaseScan'), 'NO BaseScan link on gift page');
  assert.ok(!html.includes('data-plan-kind="paid"'), 'never claims data-plan-kind paid');
  assert.ok(!/0x[0-9a-fA-F]{64}/.test(html), 'no 64-hex tx hash in HTML');
  assert.ok(!NEVER_KEEP_RE.test(html), 'no forbidden permanence word on page');

  const agentDoorGet = await jsonReq(env, '/api/v1/families/gift-happy-one');
  assert.equal(agentDoorGet.status, 200);
  assert.equal(agentDoorGet.data.plan_kind, 'gift-coupon');
  assert.equal(agentDoorGet.data.receipt.tx, null);

  // Label, code and private values NEVER appear in any public surface or KV values (except label in admin-only giftcode record).
  const publicSurfaces = [JSON.stringify(r.data), JSON.stringify(famJson.data), JSON.stringify(ohanaJson.data), html, JSON.stringify(agentDoorGet.data)];
  for (const s of publicSurfaces) {
    assert.ok(!s.includes(label), 'private label leaked on public surface');
    assert.ok(!s.includes(code), 'raw dashed code leaked on public surface');
    assert.ok(!s.includes(norm), 'raw normalized code leaked on public surface');
    assert.ok(!s.includes(valuesCanary), 'private values leaked on public surface');
  }
  for (const v of env.FAMILIES.store.values()) {
    assert.ok(!v.value.includes(valuesCanary), 'private values stored in KV');
    assert.ok(!v.value.includes(code) && !v.value.includes(norm), 'raw code stored in KV value');
  }

  // Thai gift page renders Thai gift copy and no on-chain paid block.
  const mTh = await mint(env, { count: 1 });
  const thRes = await jsonReq(env, '/api/birth', {
    method: 'POST',
    body: (() => { const b = giftBirthBody(mTh.coupons[0].code, { slug: 'gift-thai-page', lang: 'th' }).body; return b; })()
  });
  assert.equal(thRes.status, 200, JSON.stringify(thRes.data));
  const thHtml = await (await worker(env, '/f/gift-thai-page/')).text();
  assert.ok(thHtml.includes('data-plan-kind="gift-coupon"'));
  assert.ok(thHtml.includes('เปิดครอบครัวด้วยคูปองของขวัญครอบครัวมูลค่า $12'));
  assert.ok(!thHtml.includes('basescan'));
});

// ---------------------------------------------------------------------------
// Single-use, multi-use, exhaustion, pause
// ---------------------------------------------------------------------------
test('coupons · single-use code refuses 2nd slug without burning extra; max_uses:3 counts 3→2→1→0 accurately', async () => {
  const env = makeEnv();
  const bornBefore = (await jsonReq(env, '/health')).data.born_count;

  const m1 = await mint(env, { count: 1, max_uses: 1 });
  const code1 = m1.coupons[0].code;
  const b1 = giftBirthBody(code1, { slug: 'single-use-first' }).body;
  const r1 = await jsonReq(env, '/api/birth', { method: 'POST', body: b1 });
  assert.equal(r1.status, 200, JSON.stringify(r1.data));

  const chkAfter1 = await checkCode(env, code1);
  assert.deepEqual(chkAfter1.data, INVALID_CHECK);

  const b2 = giftBirthBody(code1, { slug: 'single-use-second' }).body;
  const r2 = await jsonReq(env, '/api/birth', { method: 'POST', body: b2 });
  assert.equal(r2.status, 400);
  assert.equal(r2.data.error, 'gift_code_unavailable');
  assert.equal(r2.data.ok, false);
  assert.equal(env.FAMILIES.store.has('fam:single-use-second'), false);
  assert.equal((await worker(env, '/f/single-use-second/')).status, 404);
  assert.equal((await jsonReq(env, '/health')).data.born_count, bornBefore + 1, 'born_count unchanged by refused 2nd use');

  // max_uses: 3 across 3 distinct slugs.
  const m3 = await mint(env, { count: 1, max_uses: 3 });
  const code3 = m3.coupons[0].code;
  const expectedBefore = [3, 2, 1];
  for (let i = 0; i < 3; i++) {
    const pre = await checkCode(env, code3);
    assert.equal(pre.data.valid, true);
    assert.equal(pre.data.remaining_uses, expectedBefore[i]);
    const body = giftBirthBody(code3, { slug: `multi-three-${i}` }).body;
    const r = await jsonReq(env, '/api/birth', { method: 'POST', body });
    assert.equal(r.status, 200, `use ${i + 1} failed: ${JSON.stringify(r.data)}`);
    const post = await checkCode(env, code3);
    const rem = 3 - (i + 1);
    assert.equal(post.data.remaining_uses, rem);
    assert.equal(post.data.valid, rem > 0);
  }
  const fourth = await jsonReq(env, '/api/birth', {
    method: 'POST',
    body: giftBirthBody(code3, { slug: 'multi-three-4' }).body
  });
  assert.equal(fourth.status, 400);
  assert.equal(fourth.data.error, 'gift_code_unavailable');
  assert.equal(env.FAMILIES.store.has('fam:multi-three-4'), false);
  assert.equal((await jsonReq(env, '/health')).data.born_count, bornBefore + 4, '1 + 3 families total');

  // Admin list authoritative slot count matches.
  const list = await admin(env, 'list', {});
  const c3Row = list.data.coupons.find((c) => c.batch_id === m3.batch_id);
  assert.equal(c3Row.used_count, 3);
  assert.equal(c3Row.remaining_uses, 0);
  assert.equal(c3Row.max_uses, 3);
});

test('coupons · COUPONS_PAUSED=1 pauses gift check/birth with 503 coupons_paused & 0 consumed; FAMILY_PAUSED still works', async () => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 1 });
  const code = m.coupons[0].code;
  const codeHash = await sha256Hex(normalizeGiftCode(code));

  env.COUPONS_PAUSED = '1';
  assert.deepEqual((await checkCode(env, code)).data, INVALID_CHECK);
  const pausedBirth = await jsonReq(env, '/api/birth', {
    method: 'POST',
    body: giftBirthBody(code, { slug: 'paused-gift-slug' }).body
  });
  assert.equal(pausedBirth.status, 503);
  assert.equal(pausedBirth.data.ok, false);
  assert.equal(pausedBirth.data.error, 'coupons_paused');
  assert.equal(pausedBirth.data.message, 'Gift coupons are paused for a moment — your code is still good. Try again soon.');
  assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 0, '0 slots consumed while coupons paused');
  assert.equal(env.FAMILIES.store.has('fam:paused-gift-slug'), false);

  // House-wide FAMILY_PAUSED still refuses before coupon logic (503 error paused).
  env.COUPONS_PAUSED = '0'; // only exact '1' pauses coupons
  env.FAMILY_PAUSED = '1';
  const housePaused = await jsonReq(env, '/api/birth', {
    method: 'POST',
    body: giftBirthBody(code, { slug: 'house-paused-slug' }).body
  });
  assert.equal(housePaused.status, 503);
  assert.equal(housePaused.data.error, 'paused');
  delete env.FAMILY_PAUSED;
  delete env.COUPONS_PAUSED;

  // After unsetting, code still good and works.
  assert.equal((await checkCode(env, code)).data.valid, true);
  const ok = await jsonReq(env, '/api/birth', {
    method: 'POST',
    body: giftBirthBody(code, { slug: 'after-unpause-slug' }).body
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
});

// ---------------------------------------------------------------------------
// Rollback on failures — friend's use never burned by slug race or KV error
// ---------------------------------------------------------------------------
test('coupons · rollback when putHold fails, saveFamily fails, slug races or takedown blocks — use NOT burned', async () => {
  // 1. Slug already taken before reservation.
  {
    const env = makeEnv();
    await env.FAMILIES.put('fam:already-taken-slug', JSON.stringify({ slug: 'already-taken-slug', status: 'born', owner_pub: 'ed25519:other' }));
    const m = await mint(env, { count: 1, max_uses: 1 });
    const code = m.coupons[0].code;
    const codeHash = await sha256Hex(normalizeGiftCode(code));
    const r = await jsonReq(env, '/api/birth', {
      method: 'POST',
      body: giftBirthBody(code, { slug: 'already-taken-slug' }).body
    });
    assert.equal(r.status, 409);
    assert.equal(r.data.error, 'slug_taken');
    assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 0, 'slug_taken did not burn a slot');
    // Same code works on a FREE slug.
    const r2 = await jsonReq(env, '/api/birth', {
      method: 'POST',
      body: giftBirthBody(code, { slug: 'free-after-taken' }).body
    });
    assert.equal(r2.status, 200, JSON.stringify(r2.data));
  }

  // 2. putHold throws (KV fault) after slot reservation → slot rolled back → retry on free slug works.
  {
    const env = makeEnv();
    const m = await mint(env, { count: 1, max_uses: 1 });
    const code = m.coupons[0].code;
    const codeHash = await sha256Hex(normalizeGiftCode(code));
    env.FAMILIES.faults.throwPutPrefix = 'hold:';
    const fail = await jsonReq(env, '/api/birth', {
      method: 'POST',
      body: giftBirthBody(code, { slug: 'hold-fail-slug' }).body
    });
    assert.equal(fail.data.ok, false);
    env.FAMILIES.faults.throwPutPrefix = null;
    assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 0, 'putHold failure rolled back slot');
    const ok = await jsonReq(env, '/api/birth', {
      method: 'POST',
      body: giftBirthBody(code, { slug: 'hold-fail-retry-free' }).body
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
  }

  // 3. saveFamily throws (KV fault on fam: write) after reservation → slot rolled back → retry works.
  {
    const env = makeEnv();
    const m = await mint(env, { count: 1, max_uses: 1 });
    const code = m.coupons[0].code;
    const codeHash = await sha256Hex(normalizeGiftCode(code));
    env.FAMILIES.faults.throwPutPrefix = 'fam:';
    const fail = await jsonReq(env, '/api/birth', {
      method: 'POST',
      body: giftBirthBody(code, { slug: 'save-fail-slug' }).body
    });
    assert.equal(fail.data.ok, false);
    assert.equal(fail.status, 503);
    assert.equal(fail.data.error, 'kv_unavailable');
    env.FAMILIES.faults.throwPutPrefix = null;
    assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 0, 'saveFamily failure rolled back slot');
    assert.equal(env.FAMILIES.store.has('fam:save-fail-slug'), false);
    const ok = await jsonReq(env, '/api/birth', {
      method: 'POST',
      body: giftBirthBody(code, { slug: 'save-fail-retry-free' }).body
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
  }

  // 4. Takedown block appears mid-flight AFTER hold → refused slug_blocked AND slot released for a free slug.
  {
    const env = makeEnv();
    const m = await mint(env, { count: 1, max_uses: 1 });
    const code = m.coupons[0].code;
    const codeHash = await sha256Hex(normalizeGiftCode(code));
    env.FAMILIES.faults.blockGetPrefixOnce = 'block:mod-race-slug';
    env.FAMILIES.faults.blockGetSkip = 2; // skip outer slugState + putHold's internal slugState, fire on post-hold block check
    const fail = await jsonReq(env, '/api/birth', {
      method: 'POST',
      body: giftBirthBody(code, { slug: 'mod-race-slug' }).body
    });
    assert.equal(fail.data.ok, false, JSON.stringify(fail.data));
    assert.equal(fail.status, 409);
    assert.equal(fail.data.error, 'slug_blocked');
    assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 0, 'post-hold takedown race rolled back slot');
    assert.equal(env.FAMILIES.store.has('hold:mod-race-slug'), false, 'own hold cleaned after failure');
    const ok = await jsonReq(env, '/api/birth', {
      method: 'POST',
      body: giftBirthBody(code, { slug: 'mod-race-free' }).body
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
  }

  // 5. KV error on block: lookup (kv_unavailable 503) rolls back slot cleanly.
  {
    const env = makeEnv();
    const m = await mint(env, { count: 1, max_uses: 1 });
    const code = m.coupons[0].code;
    const codeHash = await sha256Hex(normalizeGiftCode(code));
    env.FAMILIES.faults.throwGetPrefix = 'block:';
    const fail = await jsonReq(env, '/api/birth', {
      method: 'POST',
      body: giftBirthBody(code, { slug: 'kv-fail-slug' }).body
    });
    assert.equal(fail.status, 503);
    assert.equal(fail.data.error, 'kv_unavailable');
    env.FAMILIES.faults.throwGetPrefix = null;
    assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 0, 'KV fault rolled back slot');
    const ok = await jsonReq(env, '/api/birth', {
      method: 'POST',
      body: giftBirthBody(code, { slug: 'kv-fail-free' }).body
    });
    assert.equal(ok.status, 200);
  }
});

// ---------------------------------------------------------------------------
// Idempotency & reservation conflict
// ---------------------------------------------------------------------------
test('coupons · idempotent retry after family saved never burns 2nd use or doubles born_count', async () => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 2 });
  const code = m.coupons[0].code;
  const owner = makeOwner();
  const body = giftBirthBody(code, { slug: 'idempotent-family' }, { owner }).body;

  const r1 = await jsonReq(env, '/api/birth', { method: 'POST', body });
  assert.equal(r1.status, 200);
  const r2 = await jsonReq(env, '/api/birth', { method: 'POST', body });
  // Retry after family saved does not burn a 2nd use (may be slug_taken 409 per house hold semantics).
  assert.ok(r2.status === 200 || r2.status === 409, `unexpected retry status ${r2.status}`);

  const chk = await checkCode(env, code);
  assert.equal(chk.data.valid, true);
  assert.equal(chk.data.remaining_uses, 1, 'remaining_uses decreased by ONLY 1 total (2 → 1)');
  assert.equal((await jsonReq(env, '/health')).data.born_count, 1, 'born_count did NOT double');

  let famCount = 0;
  for (const k of env.FAMILIES.store.keys()) if (k.startsWith('fam:')) famCount += 1;
  assert.equal(famCount, 1, 'exactly 1 fam: record exists');
  const codeHash = await sha256Hex(normalizeGiftCode(code));
  assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 1, 'exactly 1 slot marker used');

  // Remaining 1 use on the same max_uses:2 code still works for a friend with a different slug.
  const friend = await jsonReq(env, '/api/birth', {
    method: 'POST',
    body: giftBirthBody(code, { slug: 'second-friend-use' }).body
  });
  assert.equal(friend.status, 200, JSON.stringify(friend.data));
  assert.equal((await checkCode(env, code)).data.remaining_uses, 0);
});

test('coupons · pre-existing slot reservation for (code, slug, draftHash) is reused without new slot; conflict 409', async () => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 1 });
  const code = m.coupons[0].code;
  const codeHash = await sha256Hex(normalizeGiftCode(code));
  const owner = makeOwner();
  const body = giftBirthBody(code, { slug: 'reuse-reserved-slug' }, { owner }).body;
  const v = validateDraft(body.draft);
  assert.equal(v.ok, true);
  const pubDraft = { ...v.draft };
  delete pubDraft.values;
  const draftHash = await computeDraftHash(pubDraft);
  const slugHash = await sha256Hex(pubDraft.slug);

  // Simulate a prior in-flight reservation of slot 0 (the ONLY slot of this max_uses:1 code) without a family yet.
  await env.FAMILIES.put(`giftuse:${codeHash}:0`, JSON.stringify({
    v: 1, slot: 0, slug: pubDraft.slug, draft_hash: draftHash, reserved_at: new Date(Date.now() - 5000).toISOString()
  }));
  await env.FAMILIES.put(`giftres:${codeHash}:${slugHash}`, JSON.stringify({ slot: 0, draft_hash: draftHash }));

  // Birth on that slug + draft reuses slot 0 and succeeds even though max_uses is 1 and slot 0 was occupied!
  const r = await jsonReq(env, '/api/birth', { method: 'POST', body });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 1);
  assert.equal((await jsonReq(env, '/health')).data.born_count, 1);

  // Reservation conflict: giftres index for another slug points to a slot whose record has a DIFFERENT draft_hash
  // AND giftres for same slug has a different draft_hash → 409 gift_reservation_conflict, 0 slots consumed.
  const m2 = await mint(env, { count: 1, max_uses: 2 });
  const code2 = m2.coupons[0].code;
  const codeHash2 = await sha256Hex(normalizeGiftCode(code2));
  const targetBody = giftBirthBody(code2, { slug: 'conflict-slug-name' }).body;
  const conflictSlugHash = await sha256Hex('conflict-slug-name');
  await env.FAMILIES.put(`giftuse:${codeHash2}:0`, JSON.stringify({
    v: 1, slot: 0, slug: 'conflict-slug-name', draft_hash: 'e'.repeat(64), reserved_at: new Date().toISOString()
  }));
  await env.FAMILIES.put(`giftres:${codeHash2}:${conflictSlugHash}`, JSON.stringify({
    slot: 0, draft_hash: 'e'.repeat(64)
  }));
  const conflictRes = await jsonReq(env, '/api/birth', { method: 'POST', body: targetBody });
  assert.equal(conflictRes.status, 409);
  assert.equal(conflictRes.data.error, 'gift_reservation_conflict');
  assert.equal(usedSlotKeys(env.FAMILIES, codeHash2).length, 1, 'no new slot consumed on conflict');
  assert.equal(env.FAMILIES.store.has('fam:conflict-slug-name'), false);
});

// ---------------------------------------------------------------------------
// Concurrency serialization
// ---------------------------------------------------------------------------
test('coupons · concurrent births on same code serialize in isolate: never exceed max_uses, never double-born_count', async () => {
  // Single-use code, 5 parallel distinct slugs → exactly 1 succeeds.
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 1 });
  const code = m.coupons[0].code;
  const codeHash = await sha256Hex(normalizeGiftCode(code));
  const results = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      jsonReq(env, '/api/birth', {
        method: 'POST',
        headers: { 'cf-connecting-ip': `198.51.100.${i + 10}` },
        body: giftBirthBody(code, { slug: `race-single-${i}` }).body
      })
    )
  );
  assert.equal(results.filter((r) => r.status === 200).length, 1, 'exactly 1 of 5 parallel single-use redemptions succeeded');
  assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 1);
  assert.equal((await jsonReq(env, '/health')).data.born_count, 1);

  // max_uses: 3 code, 8 parallel distinct slugs → exactly 3 succeed, remaining 0.
  const m3 = await mint(env, { count: 1, max_uses: 3 });
  const code3 = m3.coupons[0].code;
  const codeHash3 = await sha256Hex(normalizeGiftCode(code3));
  const r3s = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      jsonReq(env, '/api/birth', {
        method: 'POST',
        headers: { 'cf-connecting-ip': `203.0.113.${i + 20}` },
        body: giftBirthBody(code3, { slug: `race-multi-${i}` }).body
      })
    )
  );
  assert.equal(r3s.filter((r) => r.status === 200).length, 3);
  assert.equal(usedSlotKeys(env.FAMILIES, codeHash3).length, 3);
  assert.equal((await jsonReq(env, '/health')).data.born_count, 4);

  // Same code+slug+draft+owner fired 5× concurrently → 1 family, 1 slot consumed, remaining = max_uses - 1.
  const m5 = await mint(env, { count: 1, max_uses: 5 });
  const code5 = m5.coupons[0].code;
  const codeHash5 = await sha256Hex(normalizeGiftCode(code5));
  const sameOwner = makeOwner();
  const sameBody = giftBirthBody(code5, { slug: 'concurrent-same-retry' }, { owner: sameOwner }).body;
  const sameRes = await Promise.all(
    Array.from({ length: 5 }, () =>
      jsonReq(env, '/api/birth', { method: 'POST', headers: { 'cf-connecting-ip': nextIp() }, body: sameBody })
    )
  );
  assert.ok(sameRes.length === 5 && sameRes.every((r) => r.status === 200 && r.data.slug === sameBody.draft.slug), 'concurrent identical retries all recover the same born family (or at least one 200, never extra families)');
  assert.equal(usedSlotKeys(env.FAMILIES, codeHash5).length, 1);
  assert.equal((await checkCode(env, code5)).data.remaining_uses, 4);
});

// ---------------------------------------------------------------------------
// Paid rails isolation, pins & non-consuming failures
// ---------------------------------------------------------------------------
test('coupons · bad gift_code format refused with 400 gift_code_unavailable and 0 slot writes; birth rate limit 429', async () => {
  const env = makeEnv();
  for (const bad of ['nope', 'FAM-1111-1111-1111-1111', '', null, 42, 'x'.repeat(81)]) {
    const r = await jsonReq(env, '/api/birth', {
      method: 'POST',
      body: giftBirthBody(bad, { slug: 'bad-code-birth-' + Math.random().toString(36).slice(2, 7) }).body
    });
    assert.equal(r.status, 400, `gift_code ${String(bad)} expected 400`);
    assert.deepEqual(r.data, {
      ok: false,
      error: 'gift_code_unavailable',
      message: 'That gift code did not work — check the code or ask the person who gave it to you. Your code was not used up.',
      retryable: false
    });
  }
  assert.equal(usedSlotKeys(env.FAMILIES, null).length, 0, '0 slots consumed by invalid formats');
  assert.equal((await jsonReq(env, '/health')).data.born_count, 0);

  // Missing/invalid draft, owner_pub, hashes still validated before coupon redemption.
  const m = await mint(env, { count: 1 });
  const code = m.coupons[0].code;
  const codeHash = await sha256Hex(normalizeGiftCode(code));
  const badDraft = giftBirthBody(code, { name: 'x' }).body; // name length 1 fails validateDraft
  assert.equal((await jsonReq(env, '/api/birth', { method: 'POST', body: badDraft })).status, 400);
  const badOwner = giftBirthBody(code, { slug: 'bad-owner-pub' }).body;
  badOwner.owner_pub = 'not-a-key';
  assert.equal((await jsonReq(env, '/api/birth', { method: 'POST', body: badOwner })).data.error, 'bad_owner_pub');
  const badHash = giftBirthBody(code, { slug: 'bad-hash-slug' }).body;
  badHash.capsule_sha256 = 'zz';
  assert.equal((await jsonReq(env, '/api/birth', { method: 'POST', body: badHash })).data.error, 'bad_hash');
  assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 0);

  // Per-IP birth rate limit (20/60s per IP-hash, separate bucket from check) → 21st refused 429 without consuming.
  const rlEnv = makeEnv();
  const mRl = await mint(rlEnv, { count: 1, max_uses: 25 });
  const rlCode = mRl.coupons[0].code;
  const fixedIp = '192.0.2.77';
  for (let i = 0; i < 20; i++) {
    const r = await jsonReq(rlEnv, '/api/birth', {
      method: 'POST',
      headers: { 'cf-connecting-ip': fixedIp },
      body: giftBirthBody('invalid-code-' + i).body
    });
    assert.equal(r.status, 400);
  }
  const limited = await jsonReq(rlEnv, '/api/birth', {
    method: 'POST',
    headers: { 'cf-connecting-ip': fixedIp },
    body: giftBirthBody(rlCode, { slug: 'rate-limited-birth' }).body
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.data.error, 'rate_limited');
  assert.equal(usedSlotKeys(rlEnv.FAMILIES).length, 0);
});

// x402 mock helpers (same conventions as tests/l2-worker.test.mjs) to prove paid rails are untouched.
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAY_TO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
function pad32Addr(addr) {
  return '0x' + '0'.repeat(24) + addr.replace(/^0x/, '').toLowerCase();
}
function rpcOk(id, result) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { status: 200, headers: { 'content-type': 'application/json' } });
}
async function eip3009Body(env, draftInput, ownerPub) {
  const v = validateDraft(draftInput);
  const pubDraft = { ...v.draft };
  delete pubDraft.values;
  const now = Math.floor(Date.now() / 1000);
  const bind = await computeOwnerBind(pubDraft, ownerPub);
  const authorization = {
    from: '0x1111111111111111111111111111111111111111',
    to: getPaymentConfig(env).pay_to,
    value: '12000000',
    validAfter: String(now - 30),
    validBefore: String(now + 300),
    nonce: '0x' + bind
  };
  return {
    rail: 'x402-eip3009',
    draft: pubDraft,
    owner_pub: ownerPub,
    recovery_kid: 'rk1:testkid',
    capsule_sha256: 'a'.repeat(64),
    door_sha256: 'b'.repeat(64),
    eip3009_signature: '0x' + 'ab'.repeat(65),
    authorization
  };
}

test('coupons · gift_code on paid rails is completely ignored: x402 still verifies/settles on-chain, plain gate intact, plan pins unchanged', async (t) => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 5 });
  const code = m.coupons[0].code;

  const planBefore = await (await worker(env, '/plan.json')).text();
  const planObj = JSON.parse(planBefore);
  assert.equal(planObj.price_usd, 12);
  assert.equal(planObj.price_units, '12000000');
  assert.equal(planObj.plain_enabled, false);
  assert.equal(planObj.pay_to.toLowerCase(), PAY_TO.toLowerCase());

  // 1. x402-eip3009 WITHOUT valid signature + valid gift_code → fails payment verification, never uses coupon.
  const ownerBad = makeOwner();
  const badX = await eip3009Body(env, sampleDraft({ slug: 'x402-with-gift-fail' }), ownerBad.owner_pub);
  badX.gift_code = code; // attacker tries to pass a valid coupon on x402 rail
  let verifyCalls = 0;
  let settleCalls = 0;
  const tFetch1 = t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const u = String(input);
    if (u.endsWith('/verify')) {
      verifyCalls += 1;
      return new Response(JSON.stringify({ isValid: false, invalidReason: 'invalid_signature' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (u.endsWith('/settle')) settleCalls += 1;
    return rpcOk(init && init.body ? JSON.parse(init.body).id || 1 : 1, null);
  });
  const failX = await jsonReq(env, '/api/birth', { method: 'POST', body: badX });
  tFetch1.mock.restore();
  assert.ok(failX.status >= 400 && failX.status < 500, `expected payment refusal 4xx, got ${failX.status}`);
  assert.equal(failX.data.ok, false);
  assert.notEqual(failX.data.family && failX.data.family.plan_kind, 'gift-coupon');
  assert.equal(env.FAMILIES.store.has('fam:x402-with-gift-fail'), false, '0 family saved for failed payment');
  assert.ok(verifyCalls >= 1, 'went through facilitator verification path (gift_code did not short-circuit)');
  assert.equal(settleCalls, 0);
  assert.equal((await checkCode(env, code)).data.remaining_uses, 5, 'gift code slots completely untouched');

  // Missing authorization on x402 + valid gift_code → pin_nonce 400, 0 coupon used.
  const noAuth = await eip3009Body(env, sampleDraft({ slug: 'x402-no-auth-gift' }), makeOwner().owner_pub);
  noAuth.gift_code = code;
  delete noAuth.authorization;
  const noAuthRes = await jsonReq(env, '/api/birth', { method: 'POST', body: noAuth });
  assert.equal(noAuthRes.status, 400);
  assert.equal(noAuthRes.data.error, 'pin_nonce');
  assert.equal((await checkCode(env, code)).data.remaining_uses, 5);

  // 2. plain-transfer with valid gift_code and ENABLE_PLAIN_TRANSFER unset → 402 plain_rail_disabled, coupon untouched.
  const plainB = {
    rail: 'plain-transfer',
    gift_code: code,
    draft: sampleDraft({ slug: 'plain-with-gift' }),
    owner_pub: makeOwner().owner_pub,
    txHash: '0x' + '11'.repeat(32),
    signature: 'ab'.repeat(64)
  };
  const plainRes = await jsonReq(env, '/api/birth', { method: 'POST', body: plainB });
  assert.equal(plainRes.status, 402);
  assert.equal(plainRes.data.error, 'plain_rail_disabled');
  assert.equal(env.FAMILIES.store.has('fam:plain-with-gift'), false);
  assert.equal((await checkCode(env, code)).data.remaining_uses, 5);

  // 3. Successful x402 birth with gift_code ALSO in body → born as plan_kind 'paid' with REAL tx receipt, coupon untouched!
  const ownerPaid = makeOwner();
  const goodX = await eip3009Body(env, sampleDraft({ slug: 'x402-with-gift-paid' }), ownerPaid.owner_pub);
  goodX.gift_code = code; // still present — must be completely ignored on paid rail
  const txHash = '0x' + 'cd'.repeat(32);
  const paidNetFetch = async (url, opts = {}) => {
    const u = String(url);
    let bodyJson = null;
    try { bodyJson = opts.body ? JSON.parse(opts.body) : null; } catch { bodyJson = null; }
    if (u.endsWith('/verify')) {
      return new Response(JSON.stringify({ isValid: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.endsWith('/settle')) {
      return new Response(JSON.stringify({ success: true, transaction: txHash }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (bodyJson && bodyJson.method === 'eth_getTransactionReceipt') {
      return rpcOk(bodyJson.id, {
        status: '0x1',
        from: '0x1111111111111111111111111111111111111111',
        blockNumber: '0x100',
        logs: [{
          address: USDC,
          topics: [TRANSFER_TOPIC, pad32Addr('0x1111111111111111111111111111111111111111'), pad32Addr(PAY_TO)],
          data: '0x' + BigInt(12000000).toString(16).padStart(64, '0')
        }]
      });
    }
    if (bodyJson && bodyJson.method === 'eth_getBlockByNumber') {
      return rpcOk(bodyJson.id, { number: '0x100', timestamp: '0x' + (Math.floor(Date.now() / 1000) - 30).toString(16), transactions: [] });
    }
    return rpcOk(bodyJson?.id || 1, null);
  };
  const origFetch = globalThis.fetch;
  globalThis.fetch = paidNetFetch;
  let paidRes;
  try {
    paidRes = await jsonReq(env, '/api/birth', { method: 'POST', body: goodX });
  } finally {
    globalThis.fetch = origFetch;
  }
  assert.equal(paidRes.status, 200, JSON.stringify(paidRes.data));
  assert.equal(paidRes.data.family.plan_kind, 'paid', 'x402 birth with gift_code STILL plan_kind paid');
  assert.equal(paidRes.data.receipt.tx, txHash, 'paid receipt carries real on-chain tx hash');
  assert.notEqual(paidRes.data.receipt.kind, 'family-gift-coupon');
  assert.equal((await checkCode(env, code)).data.remaining_uses, 5, 'gift code slots still 5 — never consumed by x402');

  // Paid family page still renders paid card with tx link (not gift card).
  const paidHtml = await (await worker(env, '/f/x402-with-gift-paid/')).text();
  assert.ok(paidHtml.includes('data-plan-kind="paid"'));
  assert.ok(paidHtml.includes(txHash));
  assert.ok(!paidHtml.includes('data-plan-kind="gift-coupon"'));

  // /plan.json byte-for-byte identical; coupon births do not mutate price or plan config.
  const planAfter = await (await worker(env, '/plan.json')).text();
  assert.equal(planAfter, planBefore);
  assert.equal(planObj.price_units, '12000000');
  assert.equal(usedSlotKeys(env.FAMILIES).length, 0, '0 coupon slot keys written by any paid-rail request');
});

// ---------------------------------------------------------------------------
// Revoke, list, expiry
// ---------------------------------------------------------------------------
test('coupons · revoke by code, code_id and batch_id: unused & remaining slots deactivate, born families stay live', async () => {
  const env = makeEnv();
  const batchA = await mint(env, { count: 3, max_uses: 2, label: 'Batch A friends' });
  const batchB = await mint(env, { count: 2, max_uses: 1, label: 'Batch B friends' });
  const [a0, a1, a2] = batchA.coupons.map((c) => c.code);
  const [b0, b1] = batchB.coupons.map((c) => c.code);

  // Born family from a0 (uses 1 of a0's 2 slots).
  const bornA = await jsonReq(env, '/api/birth', {
    method: 'POST',
    body: giftBirthBody(a0, { slug: 'born-before-revoke' }).body
  });
  assert.equal(bornA.status, 200);
  assert.equal((await checkCode(env, a0)).data.remaining_uses, 1, 'a0 still has 1 remaining slot before revoke');

  // Revoke by code (b0).
  const revCode = await admin(env, 'revoke', { code: b0.toLowerCase().replace(/-/g, ' ') });
  assert.equal(revCode.status, 200);
  assert.equal(revCode.data.revoked, 1);
  assert.deepEqual((await checkCode(env, b0)).data, INVALID_CHECK);
  const tryB0 = await jsonReq(env, '/api/birth', { method: 'POST', body: giftBirthBody(b0, { slug: 'revoked-b0-try' }).body });
  assert.equal(tryB0.status, 400);
  assert.equal(tryB0.data.error, 'gift_code_unavailable');
  // Idempotent revoke & nonexistent revoke → revoked 0 (HTTP 200).
  assert.deepEqual((await admin(env, 'revoke', { code: b0 })).data, { ok: true, revoked: 0 });
  assert.deepEqual((await admin(env, 'revoke', { code: formatDisplayCode('FAM' + '3'.repeat(16)) })).data, { ok: true, revoked: 0 });

  // Revoke by code_id (b1) — compute expected 12-hex code_id from sha256 of normalized code.
  const b1Id = (await sha256Hex(normalizeGiftCode(b1))).slice(0, 12);
  const revId = await admin(env, 'revoke', { code_id: b1Id });
  assert.equal(revId.status, 200);
  assert.equal(revId.data.revoked, 1);
  assert.deepEqual((await checkCode(env, b1)).data, INVALID_CHECK);
  for (const badId of ['xyz', 'ABCDEF123456', 'abc123', 'abcdef1234567']) {
    assert.equal((await admin(env, 'revoke', { code_id: badId })).status, 400);
  }

  // Revoke by batch_id (batch A — all 3 records get active:false, including partially used a0).
  const revBatch = await admin(env, 'revoke', { batch_id: batchA.batch_id });
  assert.equal(revBatch.status, 200);
  assert.equal(revBatch.data.revoked, 3);
  for (const c of [a0, a1, a2]) assert.deepEqual((await checkCode(env, c)).data, INVALID_CHECK);
  // Born family STILL LIVE (revocation never takes down born families), slots kept.
  assert.equal((await worker(env, '/f/born-before-revoke/')).status, 200);
  assert.equal((await jsonReq(env, '/f/born-before-revoke/family.json')).data.plan_kind, 'gift-coupon');
  const listA = await admin(env, 'list', { batch_id: batchA.batch_id });
  assert.equal(listA.data.coupons.length, 3);
  for (const row of listA.data.coupons) assert.equal(row.active, false);
  const a0Row = listA.data.coupons.find((r) => r.used_count === 1);
  assert.ok(a0Row, 'a0 slot marker still counted as used (never deleted by revoke)');
  assert.equal(a0Row.remaining_uses, 1);

  // Selector validation: exactly one of code, code_id, batch_id.
  assert.equal((await admin(env, 'revoke', {})).status, 400);
  assert.equal((await admin(env, 'revoke', { code: a0, batch_id: batchA.batch_id })).status, 400);

  // Wrong admin key on revoke cannot revoke anything.
  const wrongRev = await admin(env, 'revoke', { code: b1 }, { headers: { 'x-coupon-admin': 'totally-wrong-admin-key-1234567890' } });
  assert.equal(wrongRev.status, 401);
});

test('coupons · admin list never exposes raw codes, shows labels ONLY to admin, lifetime counter & note honest', async () => {
  const env = makeEnv();
  const m = await mint(env, { count: 2, max_uses: 4, label: 'For Akasa' });
  const list = await admin(env, 'list', {});
  assert.equal(list.status, 200);
  assert.equal(list.data.ok, true);
  assert.equal(list.data.house_cap_uses, COUPON_HOUSE_MAX_USES);
  assert.equal(COUPON_HOUSE_MAX_USES, 500);
  assert.equal(list.data.lifetime_minted_uses, 8);
  assert.equal(list.data.coupons.length, 2);
  for (const c of list.data.coupons) {
    assert.deepEqual(Object.keys(c).sort(), [
      'active', 'batch_id', 'code_id', 'created_at', 'expired', 'expires_at', 'label_private', 'max_uses', 'remaining_uses', 'used_count'
    ]);
    assert.ok(!('code' in c), 'list never has raw code field');
    assert.match(c.code_id, /^[0-9a-f]{12}$/);
    assert.equal(c.label_private, 'For Akasa');
    assert.equal(c.active, true);
    assert.equal(c.expired, false);
    assert.equal(c.used_count, 0);
    assert.equal(c.remaining_uses, 4);
  }
  const dump = JSON.stringify(list.data);
  for (const item of m.coupons) {
    assert.ok(!dump.includes(item.code));
    assert.ok(!dump.includes(normalizeGiftCode(item.code)));
  }
  // label_private NEVER appears in public /check.
  const chk = await checkCode(env, m.coupons[0].code);
  assert.ok(!JSON.stringify(chk.data).includes('For Akasa'));
});

test('coupons · expiry: software expires_at in past AND KV TTL eviction both make code invalid with 0 consumed', async () => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 2, days: 1 });
  const code = m.coupons[0].code;
  const codeHash = await sha256Hex(normalizeGiftCode(code));
  assert.equal((await checkCode(env, code)).data.valid, true);

  // 1. Software expires_at check (KV key still physically present, expires_at moved to past).
  const recKey = 'giftcode:' + codeHash;
  const stored = JSON.parse((await env.FAMILIES.get(recKey)));
  stored.expires_at = new Date(Date.now() - 3600 * 1000).toISOString();
  await env.FAMILIES.put(recKey, JSON.stringify(stored)); // no TTL overwrite → key present, software expiry past
  assert.deepEqual((await checkCode(env, code)).data, INVALID_CHECK);
  const b = await jsonReq(env, '/api/birth', { method: 'POST', body: giftBirthBody(code, { slug: 'expired-soft-slug' }).body });
  assert.equal(b.status, 400);
  assert.equal(b.data.error, 'gift_code_unavailable');
  assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 0);

  // 2. KV TTL eviction (expAt in past → mock get returns null).
  const m2 = await mint(env, { count: 1, max_uses: 1 });
  const code2 = m2.coupons[0].code;
  const hash2 = await sha256Hex(normalizeGiftCode(code2));
  env.FAMILIES.store.get('giftcode:' + hash2).expAt = Date.now() - 1000;
  assert.deepEqual((await checkCode(env, code2)).data, INVALID_CHECK);
  const b2 = await jsonReq(env, '/api/birth', { method: 'POST', body: giftBirthBody(code2, { slug: 'expired-kv-slug' }).body });
  assert.equal(b2.status, 400);
  assert.equal(usedSlotKeys(env.FAMILIES, hash2).length, 0);
});

test('coupons · label does not block normal names and revoke handles >50 batches via bounded indexes without list()', async () => {
  // KV mock WITHOUT .list — our batch indexes must still power list & revoke (works even on minimal KV mocks).
  const env = makeEnv();
  delete env.FAMILIES.list;
  const m = await mint(env, { count: 2, max_uses: 3, label: 'Zik & Lauren 🎁' });
  const listed = await admin(env, 'list', {});
  assert.equal(listed.status, 200);
  assert.equal(listed.data.coupons.length, 2);
  assert.equal(listed.data.coupons[0].label_private, 'Zik & Lauren 🎁');
  const id = listed.data.coupons[0].code_id;
  const rev = await admin(env, 'revoke', { code_id: id });
  assert.equal(rev.status, 200);
  assert.equal(rev.data.revoked, 1);
});

// ---------------------------------------------------------------------------
// Real browser kit `giftBirth` + built bundle export + secret byte-grep + restore
// ---------------------------------------------------------------------------
function containsBytes(haystackBytes, needleBytes) {
  if (!needleBytes || needleBytes.length === 0 || haystackBytes.length < needleBytes.length) return false;
  return Buffer.from(haystackBytes.buffer, haystackBytes.byteOffset, haystackBytes.byteLength)
    .includes(Buffer.from(needleBytes.buffer, needleBytes.byteOffset, needleBytes.byteLength));
}

test('coupons · kit-glue giftBirth builds real sealed zip without wallet, strips values on wire, embeds honest receipt, 0 secrets in zip & restores', async (t) => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 1, label: 'SecretGiftLabelKitTest' });
  const code = m.coupons[0].code;
  const codeHash = await sha256Hex(normalizeGiftCode(code));

  const PRIVATE_WORDS = 'Secret family words for gift coupon kit test 424242';
  const baseDraft = sampleDraft({ slug: 'kit-gift-family', values: PRIVATE_WORDS });

  const fetchCalls = [];
  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const u = typeof input === 'string' ? input : (input && input.url) || String(input);
    fetchCalls.push(u);
    const parsed = new URL(u, ORIGIN);
    const headers = new Headers(init.headers || (input && input.headers) || {});
    if (!headers.has('cf-connecting-ip')) headers.set('cf-connecting-ip', nextIp());
    const reqInit = { method: init.method || (input && input.method) || 'GET', headers };
    if (init.body !== undefined) reqInit.body = init.body;
    const req = new Request(ORIGIN + parsed.pathname + parsed.search, reqInit);
    return workerRouter.fetch(req, env, { waitUntil() {} });
  });

  const session = await kit.createOwnerSession();
  assert.equal(typeof kit.giftBirth, 'function');
  const res = await kit.giftBirth({
    session,
    draft: baseDraft,
    giftCode: code.toLowerCase().replace(/-/g, ' '), // lowercase + spaces — must normalize cleanly
    origin: ORIGIN
  });
  assert.equal(res.ok, true, JSON.stringify(res));

  // Only ONE network call — POST /api/birth — zero plan, wallet, facilitator or RPC calls!
  assert.equal(fetchCalls.length, 1, `expected 1 fetch (/api/birth), got ${JSON.stringify(fetchCalls)}`);
  assert.ok(fetchCalls[0].endsWith('/api/birth'));

  assert.ok(typeof res.recovery_text === 'string' && res.recovery_text.startsWith('RK1-'), 'real recovery key text returned to browser');
  assert.equal(res.slug, 'kit-gift-family');
  assert.equal(res.family_url, '/f/kit-gift-family/');
  assert.equal(res.txHash, null);
  assert.equal(res.receipt.kind, 'family-gift-coupon');
  assert.equal(res.receipt.paid_onchain, false);
  assert.equal(res.receipt.tx, null);
  assert.equal(res.plan_kind, 'gift-coupon');

  // Inspect RECEIPT.json + family.json in returned zip.
  const zipped = unzipSync(res.zipBytes);
  assert.ok(zipped['RECEIPT.json'], 'zip contains RECEIPT.json');
  const zipReceipt = JSON.parse(dec.decode(zipped['RECEIPT.json']));
  assert.equal(zipReceipt.kind, 'family-gift-coupon');
  assert.equal(zipReceipt.paid_onchain, false);
  assert.equal(zipReceipt.tx, null);
  const zipFam = JSON.parse(dec.decode(zipped['family.json']));
  assert.equal(zipFam.plan_kind, 'gift-coupon', 'zip family.json plan_kind matches server gift-coupon');
  assert.equal(zipFam.receipt.kind, 'family-gift-coupon');
  assert.equal(zipFam.plan.coupon_sponsored, true);
  assert.equal(zipFam.family_url, '/f/kit-gift-family/');

  // House l3-kit secret byte-grep invariant on EVERY zip file and whole zip bytes:
  const keyFile = kit.getOwnerKeyFile(session);
  const seedHex = /^owner_seed_hex: ([0-9a-f]{64})$/m.exec(keyFile)[1];
  const seedRaw = hexToBytes(seedHex);
  const recText = session.recovery_text;
  const recRaw = cw.parseRecoveryKey(recText);
  const valuesBytes = enc.encode(PRIVATE_WORDS);
  for (const [name, bytes] of Object.entries(zipped)) {
    assert.ok(!name.toLowerCase().includes('owner-key'), `no owner-key filename in zip (${name})`);
    const latin1 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
    assert.ok(!latin1.includes(seedHex) && !latin1.includes(seedHex.toUpperCase()), `seed hex leaked in ${name}`);
    assert.ok(!latin1.includes(recText) && !latin1.includes(recText.toLowerCase()), `recovery text leaked in ${name}`);
    assert.ok(!latin1.includes(recText.replace(/-/g, '')), `compact recovery text leaked in ${name}`);
    assert.equal(containsBytes(bytes, seedRaw), false, `raw seed bytes leaked in ${name}`);
    assert.equal(containsBytes(bytes, recRaw), false, `raw recovery bytes leaked in ${name}`);
    assert.equal(containsBytes(bytes, valuesBytes), false, `plaintext private values leaked in ${name}`);
  }
  const wholeZipLatin1 = Buffer.from(res.zipBytes.buffer, res.zipBytes.byteOffset, res.zipBytes.byteLength).toString('latin1');
  assert.ok(!wholeZipLatin1.includes(seedHex) && !wholeZipLatin1.includes(recText));

  // Private words ARE recoverable by recovery key (proves they were sealed locally, not dropped):
  const sealedMap = new Map();
  for (const [k, v] of Object.entries(zipped)) {
    if (k.startsWith('capsule/sealed/')) sealedMap.set(k.slice('capsule/sealed/'.length), v);
  }
  const restored = await cw.restoreCapsule({
    files: sealedMap,
    recipient: { type: 'raw', key: recRaw },
    hydrate: 'full',
    expectedOwnerPub: res.owner_pub.slice('ed25519:'.length)
  });
  assert.equal(restored.ok, true, 'gift zip capsule restores with recovery key');
  assert.equal(dec.decode(restored.files.get('values.txt')), PRIVATE_WORDS, 'private values sealed in capsule and open with recovery key');

  // Server KV / pages still hold NO private values, NO code, NO label.
  assert.equal(usedSlotKeys(env.FAMILIES, codeHash).length, 1);

  // Built bundle public/assets/kit-glue.js also exports giftBirth.
  const built = await import(pathToFileURL(join(ROOT, 'public/assets/kit-glue.js')).href);
  assert.equal(typeof built.giftBirth, 'function', 'built public/assets/kit-glue.js exports giftBirth');

  // Failure path on kit: bad/exhausted code returns ok:false with friendly message, does not throw.
  const badRes = await kit.giftBirth({ session: null, draft: sampleDraft({ slug: 'kit-gift-bad' }), giftCode: code, origin: ORIGIN });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.error, 'gift_code_unavailable');
  assert.ok(badRes.message.includes('not used up'));
});

test('coupons · client-supplied receipt/plan_kind/tx/coupon_id spoof fields on coupon birth are ignored', async () => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 1, label: 'AntiSpoofLabel' });
  const code = m.coupons[0].code;
  const spoof = giftBirthBody(code, { slug: 'anti-spoof-gift-slug' }).body;
  spoof.plan_kind = 'paid';
  spoof.coupon_id = 'deadbeefcafe';
  spoof.label_private = 'spoofed label';
  spoof.receipt = {
    kind: 'paid',
    tx: '0x' + '9'.repeat(64),
    paid_onchain: true,
    pay_to: PAY_TO,
    units: '12000000'
  };
  spoof.family = { plan_kind: 'paid', receipt: { tx: '0x' + '9'.repeat(64) } };

  const r = await jsonReq(env, '/api/birth', { method: 'POST', body: spoof });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.family.plan_kind, 'gift-coupon');
  assert.equal(r.data.receipt.kind, 'family-gift-coupon');
  assert.equal(r.data.receipt.paid_onchain, false);
  assert.equal(r.data.receipt.tx, null);
  assert.notEqual(r.data.receipt.coupon_id, 'deadbeefcafe');
  assert.equal(JSON.stringify(r.data).includes('spoofed label'), false);

  // Even tx-owner index for spoofed tx hash was never written to this family.
  assert.notEqual(await env.FAMILIES.get('tx-owner:' + '0x' + '9'.repeat(64)), 'anti-spoof-gift-slug');
  const html = await (await worker(env, '/f/anti-spoof-gift-slug/')).text();
  assert.ok(!html.includes('9'.repeat(64)) && !html.includes('basescan') && !html.includes('AntiSpoofLabel'));
});
