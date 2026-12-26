// SPDX-License-Identifier: GPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getFamily,
  saveFamily,
  updateFamily,
  slugState,
  putHold,
  getHold,
  deleteHold,
  createClaim,
  getClaim,
  attachReceiptByTokenHash,
  consumeClaimAndBind,
  putNonceOnce,
  deleteNonceMarker,
  blockFamily,
  rateLimit,
  bornCount,
  verifyFamilyConsistency
} from '../src/kv.mjs';
import { sha256Hex, claimMessage, formatOwnerPub, bytesToHex } from '../src/shared.mjs';

function makeFakeKV(existingStore = null) {
  const store = existingStore || new Map();
  const puts = [];
  return {
    store,
    puts,
    async get(key) {
      const rec = store.get(key);
      if (!rec) return null;
      if (rec.expAt !== null && Date.now() >= rec.expAt) {
        store.delete(key);
        return null;
      }
      return rec.value;
    },
    async put(key, value, opts) {
      const ttl = opts && opts.expirationTtl;
      puts.push({ key, ttl });
      if (ttl !== undefined && (typeof ttl !== 'number' || ttl < 60)) {
        throw new Error('KV expirationTtl below 60: ' + ttl);
      }
      store.set(key, {
        value: typeof value === 'string' ? value : JSON.stringify(value),
        expAt: ttl ? Date.now() + ttl * 1000 : null
      });
    },
    async delete(key) {
      store.delete(key);
    }
  };
}

function makeEnv(kv = makeFakeKV()) {
  return { FAMILIES: kv };
}

async function makeOwnerKey() {
  const kp = await globalThis.crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const rawPub = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', kp.publicKey));
  const owner_pub = formatOwnerPub(rawPub);
  const sign = async (msg) => {
    const sig = await globalThis.crypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, new TextEncoder().encode(msg));
    return bytesToHex(new Uint8Array(sig));
  };
  return { owner_pub, sign };
}

function sampleDraft(over = {}) {
  return {
    slug: 'kai-family',
    name: 'Kai Family',
    lang: 'en',
    agents: [{ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door-steward', home: 'muse' }],
    values_public: false,
    ...over
  };
}

function sampleFamily(slug, over = {}) {
  return {
    v: 1,
    slug,
    name: 'Kai Family',
    lang: 'en',
    agents: [{ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door-steward', home: 'muse' }],
    owner_pub: 'ed25519:' + 'A'.repeat(43),
    has_values: false,
    born: new Date().toISOString(),
    plan: { period: 'once', price_units: '0', paid_until: null },
    plan_kind: 'free-hosted',
    receipt: null,
    made_by: null,
    mirrors: [],
    seal: null,
    test: false,
    status: 'born',
    ...over
  };
}

function allStoredStrings(kv) {
  return [...kv.store.values()].map((r) => r.value).join('\n');
}

test('family CRUD, corrupt JSON defence and updateFamily merge/fn', async () => {
  const env = makeEnv();
  assert.equal(await getFamily(env, 'kai-family'), null);
  assert.equal(await updateFamily(env, 'missing-family', { name: 'X' }), null);

  const fam = await saveFamily(env, sampleFamily('kai-family'));
  assert.equal(fam.slug, 'kai-family');
  assert.equal(await bornCount(env), 1);

  const f1 = await getFamily(env, 'kai-family');
  assert.equal(f1.name, 'Kai Family');

  const u1 = await updateFamily(env, 'kai-family', { steward: 'Kai' });
  assert.equal(u1.steward, 'Kai');
  assert.equal(u1.name, 'Kai Family');

  const u2 = await updateFamily(env, 'kai-family', (rec) => ({ ...rec, mirrors: [{ kind: 'disk', ref: 'x' }] }));
  assert.equal(u2.mirrors.length, 1);
  assert.equal(await bornCount(env), 1, 'updateFamily must never bump born counter again');

  // Corrupt JSON stored in KV -> null, no throw
  await env.FAMILIES.put('fam:corrupt-one', '{not-json');
  assert.equal(await getFamily(env, 'corrupt-one'), null);
});

test('values are NEVER written to KV by saveFamily, createClaim, putHold or consumeClaimAndBind', async () => {
  const kv = makeFakeKV();
  const env = makeEnv(kv);
  const secret = 'PRIVATE_HUMAN_WORDS_NEVER_ON_SERVER_918273645';

  await putHold(env, 'alpha-hold', { kind: 'birth', draftHash: 'abc', values: secret, draft: { values: secret } }, 600);
  await createClaim(env, { slug: 'beta-link', draft: sampleDraft({ slug: 'beta-link', values: secret }), has_values: true });
  await saveFamily(env, sampleFamily('gamma-saved', { values: secret, draft: { values: secret } }));

  const owner = await makeOwnerKey();
  const c = await createClaim(env, { slug: 'delta-link', draft: sampleDraft({ slug: 'delta-link', values: secret }), has_values: true });
  assert.equal(c.ok, true, JSON.stringify(c));
  const sig = await owner.sign(claimMessage('delta-link', c.tokenHash, owner.owner_pub));
  const res = await consumeClaimAndBind(env, c.token, {
    owner_pub: owner.owner_pub,
    signature: sig,
    values: secret,
    receipt: { tx: '0xclientfake' }
  });
  assert.equal(res.ok, true);
  assert.equal(JSON.stringify(res.family).includes(secret), false);
  assert.equal('values' in res.family, false);

  const stored = allStoredStrings(kv);
  assert.equal(stored.includes(secret), false, 'private values must never appear in any KV value');
  for (const v of kv.store.values()) {
    const parsed = (() => { try { return JSON.parse(v.value); } catch { return null; } })();
    if (parsed && typeof parsed === 'object') {
      assert.equal(Object.prototype.hasOwnProperty.call(parsed, 'values'), false);
      if (parsed.draft) assert.equal(Object.prototype.hasOwnProperty.call(parsed.draft, 'values'), false);
    }
  }
});

test('slugState: free, held, taken, blocked and family-shield slugs', async () => {
  const env = makeEnv();
  assert.equal(await slugState(env, 'fresh-family'), 'free');
  for (const bad of ['Bad Slug', 'a--b', '-lead', 'trail-', 'x'.repeat(40), '', 'UPPER']) {
    assert.equal(await slugState(env, bad), 'blocked', bad + ' must be blocked');
  }
  for (const shield of ['ham', 'ham-family', 'brent-family', 'blake', 'greg', 'navpoint', 'kew', ['jordan', 'ham'].join(''), 'hamagents', '4seas', 'api', 'takedown']) {
    assert.equal(await slugState(env, shield), 'blocked', shield + ' must be blocked');
  }

  assert.equal(await putHold(env, 'held-one', { kind: 'birth' }, 600), true);
  assert.equal(await slugState(env, 'held-one'), 'held');

  await saveFamily(env, sampleFamily('held-one'));
  assert.equal(await slugState(env, 'held-one'), 'taken');
  assert.equal(await getHold(env, 'held-one'), null, 'saveFamily deletes hold');

  await blockFamily(env, 'held-one');
  assert.equal(await slugState(env, 'held-one'), 'blocked');

  await saveFamily(env, sampleFamily('td-family'));
  await updateFamily(env, 'td-family', { status: 'taken-down' });
  assert.equal(await slugState(env, 'td-family'), 'blocked');
});

test('putHold concurrency, expiry, ttl >= 60 and deleteHold', async () => {
  const kv = makeFakeKV();
  const env = makeEnv(kv);
  const results = await Promise.all(
    Array.from({ length: 12 }, () => putHold(env, 'race-family', { kind: 'birth', draftHash: 'h1' }, 600))
  );
  assert.equal(results.filter(Boolean).length, 1, 'exactly one concurrent putHold wins');
  assert.equal(await putHold(env, 'race-family', { kind: 'birth' }, 600), false);

  assert.equal(await putHold(env, 'short-hold', { kind: 'birth' }, 5), true); // ttl 5 -> KV expirationTtl >= 60 clamp
  const holdRec = await getHold(env, 'short-hold');
  assert.equal(holdRec.kind, 'birth');
  assert.ok(holdRec.exp > Date.now());

  await deleteHold(env, 'race-family');
  assert.equal(await slugState(env, 'race-family'), 'free');

  const realNow = Date.now;
  try {
    const t0 = realNow();
    Date.now = () => t0 + 61_000; // advance past 5 s (clamped 60 s) expiry
    assert.equal(await getHold(env, 'short-hold'), null);
    assert.equal(await slugState(env, 'short-hold'), 'free');
  } finally {
    Date.now = realNow;
  }

  for (const p of kv.puts) {
    if (p.ttl !== undefined) assert.ok(p.ttl >= 60, 'every KV expirationTtl >= 60');
  }
});

test('nonce markers: single-use across isolates, concurrency, deleteNonceMarker and KV failure fails closed', async () => {
  const sharedStore = new Map();
  const env1 = { FAMILIES: makeFakeKV(sharedStore) };
  const env2 = { FAMILIES: makeFakeKV(sharedStore) }; // second "isolate" wrapper over same KV store

  const key = 'a'.repeat(64);
  const results = await Promise.all(Array.from({ length: 10 }, () => putNonceOnce(env1, key, 'eip3009')));
  assert.equal(results.filter(Boolean).length, 1);

  assert.equal(await putNonceOnce(env1, key, 'eip3009'), false);
  assert.equal(await putNonceOnce(env2, key.toUpperCase(), 'eip3009'), false, 'case-insensitive and cross-isolate single-use');
  const stored = JSON.parse(await env1.FAMILIES.get('nonce:' + key));
  assert.equal(stored.tag, 'eip3009');

  await deleteNonceMarker(env1, key);
  assert.equal(await env2.FAMILIES.get('nonce:' + key), null, 'KV marker deleted');
  assert.equal(await putNonceOnce(env1, key, 'eip3009'), true, 'after explicit cleanup nonce can be retried on same isolate');

  const brokenEnv = {
    FAMILIES: {
      async get() { throw new Error('kv down'); },
      async put() { throw new Error('kv down'); },
      async delete() {}
    }
  };
  await assert.rejects(() => putNonceOnce(brokenEnv, 'b'.repeat(64), 'eip3009'), /kv down/);
});

test('takedown blockFamily is permanent, blocks saves/updates and survives retries', async () => {
  const kv = makeFakeKV();
  const env = makeEnv(kv);
  await saveFamily(env, sampleFamily('gone-family'));
  assert.equal(await slugState(env, 'gone-family'), 'taken');

  await blockFamily(env, 'gone-family');
  assert.equal(await env.FAMILIES.get('block:gone-family'), '1');
  const f = await getFamily(env, 'gone-family');
  assert.equal(f.status, 'taken-down');
  assert.equal(await slugState(env, 'gone-family'), 'blocked');

  // Never-born slug also gets blocked permanently
  await blockFamily(env, 'never-born');
  assert.equal(await slugState(env, 'never-born'), 'blocked');

  // Attempts to revive fail
  const revived = await updateFamily(env, 'gone-family', { status: 'born' });
  assert.equal(revived.status, 'taken-down');
  const savedAgain = await saveFamily(env, sampleFamily('gone-family'));
  assert.equal(savedAgain, null);
  assert.equal((await getFamily(env, 'gone-family')).status, 'taken-down');

  // block:<slug> has no TTL (never expires)
  const blockPut = kv.puts.filter((p) => p.key === 'block:gone-family').pop();
  assert.equal(blockPut.ttl, undefined);
  const realNow = Date.now;
  try {
    const t0 = realNow();
    Date.now = () => t0 + 10 * 365 * 24 * 3600 * 1000;
    assert.equal(await slugState(env, 'gone-family'), 'blocked');
  } finally {
    Date.now = realNow;
  }
});

test('claim flow: happy path, single-use, stored receipt only, idempotency and hijack refusal', async () => {
  const env = makeEnv();
  const owner = await makeOwnerKey();
  const attacker = await makeOwnerKey();
  const paidReceipt = { rail: 'x402-eip3009', network: 'base', tx: '0x' + 'ab'.repeat(32), payer: '0x' + '11'.repeat(20), pay_to: '0x25965899f4600b3AA5362ee4f34be95E5E62c934', units: '12000000', settled: new Date().toISOString() };

  const c = await createClaim(env, {
    slug: 'kai-family',
    draft: sampleDraft(),
    madeBy: { agent: 'Grok', model: 'grok-4', lab: 'xAI' },
    receipt: paidReceipt,
    planKind: 'paid',
    has_values: true,
    ttlSeconds: 3600
  });
  assert.equal(c.ok, true);
  assert.match(c.token, /^[0-9a-f]{64}$/);
  assert.match(c.tokenHash, /^[0-9a-f]{64}$/);
  assert.equal(c.claimPath, '/claim/' + c.token);
  assert.equal(c.tokenHash, await sha256Hex(c.token));
  assert.equal(await slugState(env, 'kai-family'), 'held');

  // Second claim on held slug fails and cleans up orphan claim key
  const c2 = await createClaim(env, { slug: 'kai-family', draft: sampleDraft() });
  assert.equal(c2.ok, false);
  assert.equal(c2.error, 'slug_unavailable');
  assert.equal(await getClaim(env, c2.token || 'nonexistent'), null);

  const pubClaim = await getClaim(env, c.token);
  assert.equal(pubClaim.plan_kind, 'paid');
  assert.equal(pubClaim.has_values, true);
  assert.equal(pubClaim.made_by.agent, 'Grok');

  // Wrong signature refused (signed by attacker or wrong message)
  const badSig1 = await attacker.sign(claimMessage('kai-family', c.tokenHash, attacker.owner_pub));
  const rBad1 = await consumeClaimAndBind(env, c.token, { owner_pub: owner.owner_pub, signature: badSig1 });
  assert.equal(rBad1.ok, false);
  assert.equal(rBad1.error, 'bad_owner_sig');

  const badSig2 = await owner.sign('wrong message');
  const rBad2 = await consumeClaimAndBind(env, c.token, { owner_pub: owner.owner_pub, signature: badSig2 });
  assert.equal(rBad2.ok, false);
  assert.equal(rBad2.error, 'bad_owner_sig');

  // Bad owner_pub refused
  const rBadPub = await consumeClaimAndBind(env, c.token, { owner_pub: 'nope', signature: badSig2 });
  assert.equal(rBadPub.ok, false);
  assert.equal(rBadPub.error, 'bad_owner_pub');

  // Claim still unconsumed after bad attempts -> valid owner signs exact claimMessage and binds
  const goodSig = await owner.sign(claimMessage('kai-family', c.tokenHash, owner.owner_pub));
  const r = await consumeClaimAndBind(env, c.token, {
    owner_pub: owner.owner_pub,
    recovery_kid: 'rk1:test',
    capsule_sha256: 'c'.repeat(64),
    door_sha256: 'd'.repeat(64),
    signature: goodSig,
    receipt: { tx: '0xclient-spoof' }, // extra client field must be ignored
    plan_kind: 'free-hosted' // spoof attempt ignored
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const fam = r.family;
  assert.equal(fam.slug, 'kai-family');
  assert.equal(fam.status, 'born');
  assert.equal(fam.owner_pub, owner.owner_pub);
  assert.equal(fam.plan_kind, 'paid');
  assert.deepEqual(fam.receipt, paidReceipt, 'receipt comes ONLY from stored claim');
  assert.equal(fam.plan.price_units, '12000000');
  assert.equal(fam.plan.period, 'once');
  assert.equal(fam.plan.paid_until, null);
  assert.equal(fam.has_values, true);
  assert.equal(fam.draft_created_at, pubClaim.created_at);
  assert.ok(!Number.isNaN(Date.parse(fam.born)));
  assert.equal('values' in fam, false);
  const consumedRec = await getClaim(env, c.token);
  assert.equal(consumedRec.consumed_owner_pub, owner.owner_pub, 'PA-07 consumed marker kept on claim until exp');
  assert.equal(await getHold(env, 'kai-family'), null);
  assert.equal(await verifyFamilyConsistency(env, 'kai-family').then((x) => x.ok), true);

  // PA-07 exact same-key retry is idempotent and returns original family; another key is refused claim_already_used
  const rReplay = await consumeClaimAndBind(env, c.token, { owner_pub: owner.owner_pub, signature: goodSig });
  assert.equal(rReplay.ok, true, 'same-key retry returns existing family');
  assert.equal(rReplay.family.owner_pub, owner.owner_pub);
  const attackerSig = await attacker.sign(claimMessage('kai-family', c.tokenHash, attacker.owner_pub));
  const rThief = await consumeClaimAndBind(env, c.token, { owner_pub: attacker.owner_pub, signature: attackerSig });
  assert.equal(rThief.ok, false);
  assert.equal(rThief.error, 'claim_already_used');
  assert.equal((await getFamily(env, 'kai-family')).owner_pub, owner.owner_pub, 'owner never overwritten by second key');
});

test('claim idempotency for same owner when family already exists, and refusal for different owner', async () => {
  const env = makeEnv();
  const owner = await makeOwnerKey();
  const other = await makeOwnerKey();

  // Case 1: family pre-exists with same owner_pub (e.g. direct owner_pub birth then claim token still live)
  await saveFamily(env, sampleFamily('idem-family', { owner_pub: owner.owner_pub }));
  // Seed a claim record directly in KV to simulate a claim created before direct birth
  const token = 'e'.repeat(64);
  const tokenHash = await sha256Hex(token);
  await env.FAMILIES.put('claim:' + tokenHash, JSON.stringify({
    slug: 'idem-family',
    draft: sampleDraft({ slug: 'idem-family' }),
    made_by: null,
    receipt: null,
    plan_kind: 'free-hosted',
    has_values: false,
    created_at: new Date().toISOString(),
    exp: Date.now() + 3600_000
  }), { expirationTtl: 3600 });
  const sig = await owner.sign(claimMessage('idem-family', tokenHash, owner.owner_pub));
  const r1 = await consumeClaimAndBind(env, token, { owner_pub: owner.owner_pub, signature: sig });
  assert.equal(r1.ok, true);
  assert.equal(r1.family.owner_pub, owner.owner_pub);

  // Case 2: family owned by owner, claim token held by attacker with valid sig for attacker's key -> slug_taken
  const token2 = 'f'.repeat(64);
  const tokenHash2 = await sha256Hex(token2);
  await env.FAMILIES.put('claim:' + tokenHash2, JSON.stringify({
    slug: 'idem-family',
    draft: sampleDraft({ slug: 'idem-family' }),
    made_by: null,
    receipt: null,
    plan_kind: 'free-hosted',
    has_values: false,
    created_at: new Date().toISOString(),
    exp: Date.now() + 3600_000
  }), { expirationTtl: 3600 });
  const otherSig = await other.sign(claimMessage('idem-family', tokenHash2, other.owner_pub));
  const r2 = await consumeClaimAndBind(env, token2, { owner_pub: other.owner_pub, signature: otherSig });
  assert.equal(r2.ok, false);
  assert.equal(r2.error, 'slug_taken');
  assert.equal((await getFamily(env, 'idem-family')).owner_pub, owner.owner_pub);
});

test('expired claim token refused and claim hold expiry frees slug', async () => {
  const env = makeEnv();
  const owner = await makeOwnerKey();
  const realNow = Date.now;
  try {
    const t0 = realNow();
    const c = await createClaim(env, { slug: 'exp-family', draft: sampleDraft({ slug: 'exp-family' }), ttlSeconds: 3600 });
    assert.equal(c.ok, true);
    assert.equal(await slugState(env, 'exp-family'), 'held');

    Date.now = () => t0 + 3601 * 1000;
    assert.equal(await getClaim(env, c.token), null);
    assert.equal(await slugState(env, 'exp-family'), 'free', 'expired claim hold frees slug');
    const sig = await owner.sign(claimMessage('exp-family', c.tokenHash, owner.owner_pub));
    const r = await consumeClaimAndBind(env, c.token, { owner_pub: owner.owner_pub, signature: sig });
    assert.equal(r.ok, false);
    assert.equal(r.error, 'claim_invalid');
  } finally {
    Date.now = realNow;
  }
});

test('createClaim replaceHold overwrites prior hold (L7 paid path) and respects takedown', async () => {
  const env = makeEnv();
  assert.equal(await putHold(env, 'l7-paid', { kind: 'paid-hold', draftHash: 'oldhash' }, 600), true);
  assert.equal(await slugState(env, 'l7-paid'), 'held');

  const c = await createClaim(env, {
    slug: 'l7-paid',
    draft: sampleDraft({ slug: 'l7-paid' }),
    planKind: 'paid',
    receipt: { units: '12000000', tx: '0x' + 'cd'.repeat(32) },
    replaceHold: true
  });
  assert.equal(c.ok, true);
  const hold = await getHold(env, 'l7-paid');
  assert.equal(hold.claimTokenHash, c.tokenHash);
  assert.equal(hold.kind, 'claim');

  await blockFamily(env, 'l7-paid');
  const cBlocked = await createClaim(env, { slug: 'l7-paid', draft: sampleDraft({ slug: 'l7-paid' }), replaceHold: true });
  assert.equal(cBlocked.ok, false);
  assert.equal(cBlocked.error, 'slug_unavailable');
});

test('tx-owner mapping, replay prevention across slugs and verifyFamilyConsistency', async () => {
  const env = makeEnv();
  const tx = '0x' + '12'.repeat(32);
  const receipt = { rail: 'plain-transfer', network: 'base', tx, payer: '0x' + '22'.repeat(20), pay_to: '0x25965899f4600b3AA5362ee4f34be95E5E62c934', units: '12000000', settled: new Date().toISOString() };
  const a = await saveFamily(env, sampleFamily('fam-a', { plan_kind: 'paid', receipt }));
  assert.equal(a.slug, 'fam-a');
  assert.equal(await env.FAMILIES.get('tx-owner:' + tx.toLowerCase()), 'fam-a');
  assert.deepEqual(await verifyFamilyConsistency(env, 'fam-a'), { ok: true });

  // Second family with same tx does NOT overwrite tx-owner and fails consistency
  await saveFamily(env, sampleFamily('fam-b', { plan_kind: 'paid', receipt }));
  assert.equal(await env.FAMILIES.get('tx-owner:' + tx.toLowerCase()), 'fam-a');
  const consB = await verifyFamilyConsistency(env, 'fam-b');
  assert.equal(consB.ok, false);
});

test('attachReceiptByTokenHash updates receipt + plan_kind only, keeps fields and remaining TTL, null on missing/expired', async () => {
  const kv = makeFakeKV();
  const env = makeEnv(kv);
  const realNow = Date.now;
  try {
    const t0 = realNow();
    Date.now = () => t0;
    const c = await createClaim(env, {
      slug: 'suby-fam',
      draft: sampleDraft({ slug: 'suby-fam', values: 'private words' }),
      madeBy: { agent: 'L12-agent' },
      planKind: 'free-hosted',
      has_values: true,
      ttlSeconds: 3600
    });
    assert.equal(c.ok, true);

    // Advance clock by 500 s -> remaining ~3100 s (clamped >= 60)
    Date.now = () => t0 + 500_000;
    const receipt = {
      rail: 'suby',
      ref: 'suby_ref_1234567890abcdef',
      units: '12000000',
      receipt_url: 'https://pay.suby.fi/receipt/abc123',
      settled: new Date().toISOString()
    };
    const updated = await attachReceiptByTokenHash(env, c.tokenHash, receipt);
    assert.ok(updated, 'returns updated claim');
    assert.equal(updated.plan_kind, 'paid');
    assert.deepEqual(updated.receipt, receipt);
    assert.equal(updated.has_values, true);
    assert.deepEqual(updated.made_by, { agent: 'L12-agent' });
    assert.equal(updated.exp, c.exp, 'claim exp timestamp unchanged');
    assert.equal(updated.draft.values, undefined, 'values still never in stored claim');

    const lastPut = kv.puts.filter((p) => p.key === 'claim:' + c.tokenHash).pop();
    assert.ok(lastPut.ttl >= 60, 'TTL >= 60');
    assert.ok(Math.abs(lastPut.ttl - 3100) <= 2, 'TTL equals remaining lifetime (~3100 s), got ' + lastPut.ttl);

    const readBack = await getClaim(env, c.token);
    assert.equal(readBack.plan_kind, 'paid');
    assert.deepEqual(readBack.receipt, receipt);

    // Missing tokenHash -> null
    assert.equal(await attachReceiptByTokenHash(env, '0'.repeat(64), receipt), null);
    // Invalid receipt (null / array) -> null
    assert.equal(await attachReceiptByTokenHash(env, c.tokenHash, null), null);
    assert.equal(await attachReceiptByTokenHash(env, c.tokenHash, [1]), null);

    // Expired claim -> null and not updated
    Date.now = () => t0 + 3601 * 1000;
    assert.equal(await attachReceiptByTokenHash(env, c.tokenHash, { ...receipt, ref: 'later' }), null);
  } finally {
    Date.now = realNow;
  }
});

test('rateLimit fixed-window counts per bucket+hash and never puts raw IP in keys', async () => {
  const kv = makeFakeKV();
  const env = makeEnv(kv);
  assert.equal(await rateLimit(env, 'free-ip-h', '1.2.3.4', 3, 60), true);
  assert.equal(await rateLimit(env, 'free-ip-h', '1.2.3.4', 3, 60), true);
  assert.equal(await rateLimit(env, 'free-ip-h', '1.2.3.4', 3, 60), true);
  assert.equal(await rateLimit(env, 'free-ip-h', '1.2.3.4', 3, 60), false);
  assert.equal(await rateLimit(env, 'other-bucket', '1.2.3.4', 3, 60), true);
  assert.equal(await rateLimit(env, 'free-ip-h', '5.6.7.8', 3, 60), true);

  for (const key of kv.store.keys()) {
    assert.equal(key.includes('1.2.3.4'), false, 'raw IP must never appear in KV key');
  }

  const realNow = Date.now;
  try {
    const t0 = realNow();
    Date.now = () => t0 + 61_000;
    assert.equal(await rateLimit(env, 'free-ip-h', '1.2.3.4', 3, 60), true);
  } finally {
    Date.now = realNow;
  }
});
