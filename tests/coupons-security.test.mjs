// SPDX-License-Identifier: GPL-3.0-or-later
// PAʻA security review regression tests for gift coupons (added independently of tests/coupons.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import workerRouter from '../src/index.mjs';
import { handleCoupons } from '../src/coupons.mjs';
import { sha256Hex, formatOwnerPub, computeDraftHash, validateDraft } from '../src/shared.mjs';
import { normalizeGiftCode } from '../src/coupons.mjs';

const ADMIN_KEY = 'regression-only-admin-key-0123456789abcdef-throwaway';

function makeOwner() {
  const { publicKey } = crypto.generateKeyPairSync('ed25519');
  const rawPub32 = new Uint8Array(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url'));
  return { owner_pub: formatOwnerPub(rawPub32) };
}

function makeKV() {
  const store = new Map();
  const puts = [];
  const faults = { staleGetKeys: new Map(), throwGet: null };
  const kv = {
    store, puts, faults,
    async get(key) {
      if (faults.throwGet && faults.throwGet(key)) throw new Error('injected KV get failure');
      if (faults.staleGetKeys.has(key)) return faults.staleGetKeys.get(key);
      const e = store.get(key);
      if (!e) return null;
      if (e.expAt !== null && Date.now() >= e.expAt) { store.delete(key); return null; }
      return e.value;
    },
    async put(key, value, opts = {}) {
      puts.push(key);
      store.set(key, { value: String(value), expAt: opts.expirationTtl ? Date.now() + opts.expirationTtl * 1000 : null });
    },
    async delete(key) { store.delete(key); },
    async list() { return { keys: [], list_complete: true }; }
  };
  return kv;
}

function makeEnv() {
  return {
    FAMILIES: makeKV(),
    COUPON_ADMIN_KEY: ADMIN_KEY,
    ASSETS: { async fetch() { return new Response('STATIC', { status: 200 }); } }
  };
}

let ipSeq = 1;
async function call(env, path, { method = 'POST', body, headers = {} } = {}) {
  const h = new Headers(headers);
  if (body !== undefined && !h.has('content-type')) h.set('content-type', 'application/json');
  if (!h.has('cf-connecting-ip')) h.set('cf-connecting-ip', `198.51.${Math.floor(ipSeq / 250) % 200}.${(ipSeq++ % 250) + 1}`);
  const r = await workerRouter.fetch(new Request('https://myagentfamily.com' + path, {
    method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined
  }), env, { waitUntil() {} });
  return { status: r.status, data: await r.json().catch(() => null) };
}

async function mint(env, body = {}) {
  const r = await call(env, '/api/admin/coupons/mint', { body, headers: { 'x-coupon-admin': ADMIN_KEY } });
  assert.equal(r.status, 200);
  return r.data;
}

function draft(over = {}) {
  return {
    name: 'Regression Family', slug: 'reg-' + crypto.randomBytes(4).toString('hex'), lang: 'en',
    agents: [{ name: 'Sola', emoji: '🌞', role: 'helper', home: 'other' }],
    ...over
  };
}

function birthBody(code, d, ownerPub) {
  return { rail: 'gift-coupon', gift_code: code, draft: d, owner_pub: ownerPub, capsule_sha256: 'a'.repeat(64), door_sha256: 'b'.repeat(64) };
}

function usedSlots(kv, ch) {
  return [...kv.store.keys()].filter((k) => k.startsWith(`giftuse:${ch}:`));
}

test('PAʻA regression · birth NEVER un-revokes a revoked code even when it reads a stale cached giftcode record', async () => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 5 });
  const code = m.coupons[0].code;
  const ch = await sha256Hex(normalizeGiftCode(code));
  const kvKey = 'giftcode:' + ch;
  const preRevokeJson = await env.FAMILIES.get(kvKey);

  // Revoke centrally
  const rev = await call(env, '/api/admin/coupons/revoke', { body: { code }, headers: { 'x-coupon-admin': ADMIN_KEY } });
  assert.equal(rev.data.revoked, 1);

  // Simulate a lagging reader serving the PRE-REVOKE cached record on later reads in this isolate
  env.FAMILIES.faults.staleGetKeys.set(kvKey, preRevokeJson);
  const putsBeforeBirth = env.FAMILIES.puts.length;
  const r = await call(env, '/api/birth', { body: birthBody(code, draft({ slug: 'race-revoke-stale-read' }), makeOwner().owner_pub) });
  assert.equal(r.status, 200); // cached active:true read permitted in-flight under KV lag — accepted residual
  // Clear stale cache override and read CENTRAL truth: must still be active:false!
  env.FAMILIES.faults.staleGetKeys.clear();
  const centralRec = JSON.parse(await env.FAMILIES.get(kvKey));
  assert.equal(centralRec.active, false, 'birth must NEVER overwrite central active:false back to active:true');
  // And birth must never write giftcode: keys at all
  assert.equal(env.FAMILIES.puts.slice(putsBeforeBirth).includes(kvKey), false, 'no put to giftcode:<hash> during birth after mint');
});

test('PAʻA regression · rollback never deletes a foreign hold on KV read fault or when holdPlaced=false', async () => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 2 });
  const code = m.coupons[0].code;
  const slug = 'foreign-hold-protect';
  let gets = 0;
  const foreignHold = JSON.stringify({ kind: 'birth', draftHash: 'c'.repeat(64), owner_pub: 'other-owner', exp: Date.now() + 600000 });
  env.FAMILIES.faults.throwGet = (key) => key === 'hold:' + slug && gets >= 2;
  const origGet = env.FAMILIES.get.bind(env.FAMILIES);
  env.FAMILIES.get = async (key) => {
    if (key === 'hold:' + slug) {
      gets += 1;
      if (gets === 2) env.FAMILIES.store.set('hold:' + slug, { value: foreignHold, expAt: Date.now() + 600000 });
    }
    return origGet(key);
  };
  const r = await call(env, '/api/birth', { body: birthBody(code, draft({ slug }), makeOwner().owner_pub) });
  assert.ok(r.status === 409 || r.status === 503, 'refused birth (409 slug taken or 503 KV fault)');
  assert.equal(env.FAMILIES.store.has('hold:' + slug), true, 'foreign paid hold MUST survive failed gift attempt');
});

test('PAʻA regression · orphan giftres (slot missing) heals cleanly and consumes exactly 1 slot', async () => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 3 });
  const code = m.coupons[0].code;
  const ch = await sha256Hex(normalizeGiftCode(code));
  const slug = 'heal-orphan-res';
  const sh = await sha256Hex(slug);
  // Stale giftres pointing to slot 1 with DIFFERENT draft_hash; giftuse:1 absent
  await env.FAMILIES.put(`giftres:${ch}:${sh}`, JSON.stringify({ slot: 1, draft_hash: '0'.repeat(64) }));
  const r = await call(env, '/api/birth', { body: birthBody(code, draft({ slug }), makeOwner().owner_pub) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(usedSlots(env.FAMILIES, ch).length, 1);
  const idx = JSON.parse(await env.FAMILIES.get(`giftres:${ch}:${sh}`));
  assert.equal(Number(idx.slot), 0);
  assert.ok(await env.FAMILIES.get(`giftuse:${ch}:${idx.slot}`));
});

test('PAʻA regression · idempotent retry after lost response returns 200 with 1 slot & born_count 1; stranger key still 409', async () => {
  const env = makeEnv();
  const m = await mint(env, { count: 1, max_uses: 1 });
  const code = m.coupons[0].code;
  const owner = makeOwner();
  const b = birthBody(code, draft({ slug: 'lost-response-recover' }), owner.owner_pub);
  const r1 = await call(env, '/api/birth', { body: b });
  assert.equal(r1.status, 200);
  // Simulate client losing first response and retrying the exact same birth body with same owner session
  const r2 = await call(env, '/api/birth', { body: b });
  assert.equal(r2.status, 200, 'retry of own already-born family returns 200 so UI reaches step 3');
  assert.equal(r2.data.ok, true);
  assert.equal(r2.data.slug, r1.data.slug);
  assert.equal(r2.data.receipt.tx, null);
  assert.equal(r2.data.receipt.coupon_id, r1.data.receipt.coupon_id);
  assert.equal(usedSlots(env.FAMILIES, await sha256Hex(normalizeGiftCode(code))).length, 1);
  const h = await call(env, '/health', { method: 'GET' });
  assert.equal(h.data.born_count, 1);

  // Different owner key on same slug must NEVER get someone else's family info as ok
  const r3 = await call(env, '/api/birth', { body: birthBody(code, b.draft, makeOwner().owner_pub) });
  assert.equal(r3.status, 409);
  assert.equal(r3.data.error, 'slug_taken');
});

test('PAʻA regression · handleCoupons ignores lookalike non-admin prefixes (/api/admin/couponsfoo)', async () => {
  const env = makeEnv();
  const res = await handleCoupons(new Request('https://myagentfamily.com/api/admin/couponsfoo', { method: 'POST' }), env, {}, new URL('https://myagentfamily.com/api/admin/couponsfoo'));
  assert.equal(res, null);
});
