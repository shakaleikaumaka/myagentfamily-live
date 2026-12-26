// SPDX-License-Identifier: GPL-3.0-or-later
// L8 unit tests — Worker /seal route, consent gates, and triangle side adapters (no external network, no live uploads).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateKeyPairSync, sign as nodeSign, webcrypto } from 'node:crypto';
import { formatOwnerPub, sha256Hex, packCapsuleFiles, unpackCapsuleFiles } from '../src/shared.mjs';

if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Temp-dir copy trick: load REAL src/seal-route.mjs + REAL src/shared.mjs with a mock ./kv.mjs,
// so tests do not depend on L2's src/kv.mjs landing in parallel.
function makeSealSandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'l8-test-'));
  cpSync(join(ROOT, 'src/seal-route.mjs'), join(dir, 'seal-route.mjs'));
  cpSync(join(ROOT, 'src/shared.mjs'), join(dir, 'shared.mjs'));
  writeFileSync(join(dir, 'kv.mjs'), `
export async function getFamily(env, slug) {
  const raw = await env.FAMILIES.get('fam:' + slug);
  if (raw == null) return null;
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}
export async function updateFamily(env, slug, patchOrFn) {
  const cur = await getFamily(env, slug);
  if (!cur) return null;
  const next = typeof patchOrFn === 'function' ? patchOrFn(cur) : { ...cur, ...patchOrFn };
  await env.FAMILIES.put('fam:' + slug, JSON.stringify(next));
  return next;
}
export async function rateLimit() { return true; }
`);
  const modP = import(pathToFileURL(join(dir, 'seal-route.mjs')).href);
  return {
    dir,
    mod: modP,
    cleanup: () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } },
  };
}

function makeKvEnv(families = {}) {
  const store = new Map();
  for (const [slug, fam] of Object.entries(families)) store.set('fam:' + slug, JSON.stringify(fam));
  return {
    store,
    FAMILIES: {
      async get(k) { return store.has(k) ? store.get(k) : null; },
      async put(k, v) { store.set(k, typeof v === 'string' ? v : JSON.stringify(v)); },
      async delete(k) { store.delete(k); },
    },
  };
}

function makeEdOwner() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const jwk = publicKey.export({ format: 'jwk' });
  const raw32 = Buffer.from(jwk.x, 'base64url');
  const ownerPub = formatOwnerPub(raw32);
  const signHex = (msg) => nodeSign(null, typeof msg === 'string' ? Buffer.from(msg, 'utf8') : Buffer.from(msg), privateKey).toString('hex');
  return { ownerPub, raw32, signHex };
}

async function callSeal(handleSeal, { method = 'GET', slug = 'testfam', body, ip = '203.0.113.7' } = {}) {
  const u = new URL('https://myagentfamily.com/api/v1/families/' + slug + '/seal');
  const headers = { 'cf-connecting-ip': ip };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const req = new Request(u.toString(), { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const res = await handleSeal(req, callSeal.env, {}, u);
  const data = res ? await res.json().catch(() => null) : null;
  return { res, status: res ? res.status : null, data };
}

async function withFetch(fake, fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = fake;
  try { return await fn(); } finally { globalThis.fetch = prev; }
}

function bytesRes(bytes, status = 200) {
  return new Response(bytes, { status, headers: { 'content-type': 'application/octet-stream' } });
}

// ---------------------------------------------------------------------------
// Worker /seal route tests
// ---------------------------------------------------------------------------
test('Worker seal: pure sealMessage deterministic + Node-importable, router ignores foreign paths, GET behaviour', async (t) => {
  const sb = makeSealSandbox();
  t.after(() => sb.cleanup());
  const { sealMessage, handleSeal } = await sb.mod;
  callSeal.env = makeKvEnv();

  const sidesA = {
    arweave: { tx_id: 'AbC_def-1234567890AbC_def-1234567890AbC_d' },
    swarm: { reference: 'ABCD'.repeat(16) },
    filecoin: { pieceCid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' },
  };
  const sidesB = {
    filecoin: { pieceCid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' },
    swarm: { reference: 'abcd'.repeat(16) },
    arweave: { tx_id: 'AbC_def-1234567890AbC_def-1234567890AbC_d' },
  };
  assert.equal(sealMessage('myfam', 'e'.repeat(64), sidesA), sealMessage('myfam', 'e'.repeat(64), sidesB));
  assert.match(sealMessage('myfam', 'e'.repeat(64), sidesA), /^ohana-family-seal-v1\nmyfam\n[e]{64}\n\{/);
  assert.notEqual(sealMessage('myfam', 'e'.repeat(64), sidesA), sealMessage('myfam', 'f'.repeat(64), sidesA));
  assert.notEqual(sealMessage('myfam', 'e'.repeat(64), sidesA), sealMessage('myfam2', 'e'.repeat(64), sidesA));

  for (const p of ['/', '/api/birth', '/api/v1/families/testfam', '/api/v1/families/testfam/mirrors', '/api/v1/families/a/seal/extra']) {
    const r = await handleSeal(new Request('https://myagentfamily.com' + p), callSeal.env, {}, new URL('https://myagentfamily.com' + p));
    assert.equal(r, null, 'should pass through ' + p);
  }

  // OPTIONS preflight: 204, CORS allow methods/headers, NO Access-Control-Allow-Origin '*'
  const opt = await handleSeal(new Request('https://myagentfamily.com/api/v1/families/testfam/seal', { method: 'OPTIONS' }), callSeal.env, {}, new URL('https://myagentfamily.com/api/v1/families/testfam/seal'));
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get('access-control-allow-origin'), null);
  assert.match(opt.headers.get('access-control-allow-methods') || '', /POST/);

  // Missing family → 404
  const miss = await callSeal(handleSeal, { slug: 'missingfam' });
  assert.equal(miss.status, 404);

  // Born family without seal → 200 seal:null; taken-down → 404
  callSeal.env = makeKvEnv({
    testfam: { v: 1, slug: 'testfam', status: 'born', owner_pub: null },
    deadfam: { v: 1, slug: 'deadfam', status: 'taken-down', owner_pub: 'ed25519:x' },
  });
  const g0 = await callSeal(handleSeal, { slug: 'testfam' });
  assert.equal(g0.status, 200);
  assert.deepEqual(g0.data.seal, null);
  assert.deepEqual(g0.data.mirrors, []);
  assert.equal((await callSeal(handleSeal, { slug: 'deadfam' })).status, 404);
});

test('Worker seal: non-owner refused (409 no_owner_key_yet / 403 not_owner), bad signature 400, bad bodies refused before any fetch', async (t) => {
  const sb = makeSealSandbox();
  t.after(() => sb.cleanup());
  const { handleSeal, sealMessage } = await sb.mod;
  const owner = makeEdOwner();
  const stranger = makeEdOwner();
  const capSha = 'a'.repeat(64);
  const sides = { swarm: { reference: 'b'.repeat(64) } };
  const goodSig = owner.signHex(sealMessage('testfam', capSha, sides));

  const fetchCalls = [];
  const fakeFetch = async (...args) => { fetchCalls.push(args); return bytesRes(new Uint8Array([1])); };

  callSeal.env = makeKvEnv({ testfam: { slug: 'testfam', status: 'born', owner_pub: owner.ownerPub } });
  await withFetch(fakeFetch, async () => {
    // no owner key on family → 409
    callSeal.env = makeKvEnv({ testfam: { slug: 'testfam', status: 'born', owner_pub: null } });
    const noKey = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: goodSig, sides } });
    assert.equal(noKey.status, 409);
    assert.equal(noKey.data.error, 'no_owner_key_yet');

    // non-owner key → 403 (or 409)
    callSeal.env = makeKvEnv({ testfam: { slug: 'testfam', status: 'born', owner_pub: owner.ownerPub } });
    const nonOwner = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: stranger.ownerPub, signature: stranger.signHex(sealMessage('testfam', capSha, sides)), sides } });
    assert.ok([403, 409].includes(nonOwner.status), 'non-owner status ' + nonOwner.status);
    assert.equal(nonOwner.data.ok, false);

    // valid owner_pub but bad signature → 400 bad_signature
    const badSig = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: '1'.repeat(128), sides } });
    assert.equal(badSig.status, 400);
    assert.equal(badSig.data.error, 'bad_signature');

    // signature valid for different slug / hash → 400
    const wrongSlugSig = owner.signHex(sealMessage('otherfam', capSha, sides));
    assert.equal((await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: wrongSlugSig, sides } })).status, 400);

    // empty sides / bad hash → 400 bad_body
    const sigEmpty = owner.signHex(sealMessage('testfam', capSha, {}));
    const emptySides = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: sigEmpty, sides: {} } });
    assert.equal(emptySides.status, 400);
    assert.equal(emptySides.data.error, 'bad_body');

    const badHash = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: 'nothex', owner_pub: owner.ownerPub, signature: goodSig, sides } });
    assert.equal(badHash.status, 400);

    // side.sha256 explicitly contradicting capsule_sha256 → 400 side_sha_mismatch
    const badSideSha = owner.signHex(sealMessage('testfam', capSha, { swarm: { reference: 'b'.repeat(64) } }));
    const sideSha = await callSeal(handleSeal, {
      method: 'POST',
      body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: badSideSha, sides: { swarm: { reference: 'b'.repeat(64), sha256: 'c'.repeat(64) } } },
    });
    assert.equal(sideSha.status, 400);
    assert.equal(sideSha.data.error, 'side_sha_mismatch');
  });
  assert.equal(fetchCalls.length, 0, 'refused requests must never trigger gateway fetches');
});

test('Worker seal: 3-of-3 verified → three agree (fixed gateways, byte_length trim on Filecoin, persisted to KV)', async (t) => {
  const sb = makeSealSandbox();
  t.after(() => sb.cleanup());
  const { handleSeal, sealMessage } = await sb.mod;
  const owner = makeEdOwner();
  const payload = new TextEncoder().encode('sealed-capsule-pack-bytes-for-triangle-test');
  const capSha = await sha256Hex(payload);
  const padded = new Uint8Array(payload.length + 128); padded.set(payload, 0); // Filecoin provider returns padded bytes

  const swarmRef = '12'.repeat(32);
  const txId = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcd';
  const pieceCid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
  const retUrl = 'https://pdp-provider-one.calibnet.example/piece/' + pieceCid;
  const sides = {
    swarm: { reference: swarmRef, url: 'https://evil-client-url.example/never-fetch-me' },
    filecoin: { pieceCid, retrieval_url: retUrl, byte_length: payload.length },
    arweave: { tx_id: txId },
  };
  const sig = owner.signHex(sealMessage('testfam', capSha, sides));
  const env = makeKvEnv({ testfam: { v: 1, slug: 'testfam', status: 'born', owner_pub: owner.ownerPub, mirrors: [] } });
  callSeal.env = env;

  const fetchCalls = [];
  const fakeFetch = async (url, init) => {
    fetchCalls.push({ url: String(url), redirect: init?.redirect });
    const u = String(url);
    if (u === 'https://api.gateway.ethswarm.org/bytes/' + swarmRef) return bytesRes(payload);
    if (u === 'https://turbo-gateway.com/' + txId || u === 'https://arweave.net/' + txId) return bytesRes(payload);
    if (u === retUrl) return bytesRes(padded);
    return bytesRes('unexpected url', 404);
  };

  await withFetch(fakeFetch, async () => {
    const r = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: sig, sides } });
    assert.equal(r.status, 200);
    assert.equal(r.data.verdict, 'three agree');
    assert.equal(r.data.seal.verdict, 'three agree');
    assert.equal(r.data.seal.sides.swarm.status, 'verified');
    assert.equal(r.data.seal.sides.filecoin.status, 'verified');
    assert.equal(r.data.seal.sides.arweave.status, 'verified');
    assert.equal(r.data.seal.sides.arweave.l1_gateway_ok, true);
    assert.deepEqual(r.data.seal.sides.swarm.gateways_ok, ['api.gateway.ethswarm.org']);

    // Persisted in KV
    const stored = JSON.parse(env.store.get('fam:testfam'));
    assert.equal(stored.seal.verdict, 'three agree');

    // GET returns the stored seal
    const g = await callSeal(handleSeal, { slug: 'testfam' });
    assert.equal(g.data.seal.verdict, 'three agree');
  });

  // Never fetched client-supplied swarm.url; all calls redirect:'error'
  assert.ok(!fetchCalls.some((c) => c.url.includes('evil-client-url.example')));
  assert.ok(fetchCalls.every((c) => c.redirect === 'error'));
  assert.ok(fetchCalls.every((c) => /^https:\/\/(api\.gateway\.ethswarm\.org|turbo-gateway\.com|arweave\.net|pdp-provider-one\.calibnet\.example)\//.test(c.url)));
});

test('Worker seal: 2-of-3 (Filecoin timeout) → two agree', async (t) => {
  const sb = makeSealSandbox();
  t.after(() => sb.cleanup());
  const { handleSeal, sealMessage } = await sb.mod;
  const owner = makeEdOwner();
  const payload = new TextEncoder().encode('pack-bytes-two-agree');
  const capSha = await sha256Hex(payload);
  const swarmRef = '34'.repeat(32);
  const txId = 'ZzYyXxWwVvUuTtSsRrQqPpOoNnMmLlKkJjIiHhGgFfEe';
  const sides = {
    swarm: { reference: swarmRef },
    filecoin: { pieceCid: 'bafybeiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', retrieval_url: 'https://slow-provider.example/piece' },
    arweave: { tx_id: txId },
  };
  const sig = owner.signHex(sealMessage('testfam', capSha, sides));
  callSeal.env = makeKvEnv({ testfam: { slug: 'testfam', status: 'born', owner_pub: owner.ownerPub } });
  const fakeFetch = async (url) => {
    const u = String(url);
    if (u.includes('slow-provider.example')) throw new DOMException('The operation timed out', 'TimeoutError');
    return bytesRes(payload);
  };
  await withFetch(fakeFetch, async () => {
    const r = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: sig, sides } });
    assert.equal(r.status, 200);
    assert.equal(r.data.verdict, 'two agree');
    assert.equal(r.data.seal.sides.filecoin.status, 'not_yet_visible');
    assert.equal(r.data.seal.sides.swarm.status, 'verified');
    assert.equal(r.data.seal.sides.arweave.status, 'verified');
  });
});

test('Worker seal: wrong-hash 200 → mismatch and disputed; Swarm fallback to Datafund works', async (t) => {
  const sb = makeSealSandbox();
  t.after(() => sb.cleanup());
  const { handleSeal, sealMessage } = await sb.mod;
  const owner = makeEdOwner();
  const payload = new TextEncoder().encode('true-pack-bytes');
  const capSha = await sha256Hex(payload);
  const swarmRef = '56'.repeat(32);
  const sides = { swarm: { reference: swarmRef } };
  const sig = owner.signHex(sealMessage('testfam', capSha, sides));
  callSeal.env = makeKvEnv({ testfam: { slug: 'testfam', status: 'born', owner_pub: owner.ownerPub } });

  // Both Swarm gateways return 200 with WRONG bytes → mismatch + disputed
  await withFetch(async () => bytesRes(new TextEncoder().encode('tampered-bytes')), async () => {
    const r = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: sig, sides } });
    assert.equal(r.status, 200);
    assert.equal(r.data.seal.sides.swarm.status, 'mismatch');
    assert.equal(r.data.verdict, 'disputed');
  });

  // Foundation gateway 404 → Datafund fallback returns exact bytes → verified
  await withFetch(async (url) => (String(url).startsWith('https://api.gateway.ethswarm.org/') ? bytesRes('not found', 404) : bytesRes(payload)), async () => {
    const r = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: sig, sides } });
    assert.equal(r.data.verdict, 'one verified');
    assert.deepEqual(r.data.seal.sides.swarm.gateways_ok, ['provenance-gateway.datafund.io']);
  });

  // Arweave turbo-gateway matches, arweave.net 404 → verified with l1_gateway_ok:false (never claims L1 served it)
  const txId = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcd';
  const sidesAr = { arweave: { tx_id: txId } };
  await withFetch(async (url) => (String(url).startsWith('https://turbo-gateway.com/') ? bytesRes(payload) : bytesRes('nf', 404)), async () => {
    const r = await callSeal(handleSeal, {
      method: 'POST',
      body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: owner.signHex(sealMessage('testfam', capSha, sidesAr)), sides: sidesAr },
    });
    assert.equal(r.data.verdict, 'one verified');
    assert.deepEqual(r.data.seal.sides.arweave.gateways_ok, ['turbo-gateway.com']);
    assert.equal(r.data.seal.sides.arweave.l1_gateway_ok, false);
  });
});

test('Worker seal: SSRF retrieval_url NEVER fetched (http, loopback, RFC1918, link-local, localhost, .local, .internal, IPv6, userinfo, IP literals); pieceCid without URL not verified', async (t) => {
  const sb = makeSealSandbox();
  t.after(() => sb.cleanup());
  const { handleSeal, sealMessage, isSafeRetrievalUrl } = await sb.mod;
  const owner = makeEdOwner();
  const capSha = 'ab'.repeat(32);

  const badUrls = [
    'http://127.0.0.1/seal',
    'http://localhost:8787/internal',
    'https://localhost/x',
    'https://10.0.0.5/x',
    'https://172.16.1.2/x',
    'https://192.168.1.1/x',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/x',
    'https://[fd00::1]/x',
    'https://foo.local/x',
    'https://metadata.internal/computeMetadata/v1/',
    'https://user:pass@example.com/x',
    'https://2130706433/x',
    'https://0x7f000001/x',
    'http://example.com/plain-http',
    'ftp://example.com/x',
    'https://example.com:8443/x',
  ];
  for (const u of badUrls) assert.equal(isSafeRetrievalUrl(u), false, 'must be refused: ' + u);
  assert.equal(isSafeRetrievalUrl('https://pdp.sp1.calibration.example:443/ok?x=1'), true);

  for (const bad of badUrls) {
    const sides = {
      swarm: { reference: '9'.repeat(64) },
      filecoin: { pieceCid: 'bafybeibadpiececid', retrieval_url: bad },
    };
    const sig = owner.signHex(sealMessage('testfam', capSha, sides));
    callSeal.env = makeKvEnv({ testfam: { slug: 'testfam', status: 'born', owner_pub: owner.ownerPub } });
    const fetchCalls = [];
    const fakeFetch = async (url) => {
      fetchCalls.push(String(url));
      if (String(url).includes('9'.repeat(64))) return bytesRes(new TextEncoder().encode('not-our-hash'), 200);
      return bytesRes('SSRF SHOULD NEVER REACH THIS');
    };
    await withFetch(fakeFetch, async () => {
      const r = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: sig, sides } });
      assert.equal(r.data.seal.sides.filecoin.status, 'not_yet_visible');
      assert.equal(r.data.seal.sides.filecoin.status !== 'verified', true);
      assert.ok(!fetchCalls.some((u) => u === bad || u.startsWith(bad)), 'must never fetch ' + bad);
    });
  }

  // Filecoin with pieceCid only (no retrieval_url) → not_yet_visible with honest note, never verified
  const onlyCid = { filecoin: { pieceCid: 'bafybeibadpiececid' } };
  const onlyCalls = [];
  await withFetch(async (u) => { onlyCalls.push(String(u)); return bytesRes('x'); }, async () => {
    const r = await callSeal(handleSeal, {
      method: 'POST',
      body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: owner.signHex(sealMessage('testfam', capSha, onlyCid)), sides: onlyCid },
    });
    assert.equal(r.data.seal.sides.filecoin.status, 'not_yet_visible');
    assert.match(r.data.seal.sides.filecoin.note, /retrieval_url required/);
    assert.equal(r.data.verdict, 'none verified');
  });
  assert.equal(onlyCalls.length, 0, 'pieceCid without retrieval_url triggers zero HTTP fetches');
});

// ---------------------------------------------------------------------------
// Kit consent gates + capsule pack roundtrip (Priority 2 — real kit v1.0.0 functions)
// ---------------------------------------------------------------------------
test('Kit consent gates: signConsent/checkConsent and signFilecoinConsent/checkFilecoinConsent accept real ownerKeys and refuse wrong agent / flipped private choice', async () => {
  const { signConsent, checkConsent, consentCanonical, signFilecoinConsent, checkFilecoinConsent, ownerKeysFrom } = await import('ohana-sanctuary/reserve');
  const cc = await import('ohana-sanctuary/capsule-core');
  const { parseEd25519Pub, verifyEd25519Hex, bytesToHex } = await import('../src/shared.mjs');

  const ed = cc.generateOwnerKeys();
  const x = cc.generateX25519();
  const ownerKeys = ownerKeysFrom({ publicKey: ed.publicKey, secretKey: ed.secretKey, recovery: { publicKey: x.publicKey, secretKey: x.secretKey } });
  const otherKeys = ownerKeysFrom({ ...cc.generateOwnerKeys(), passphrase: 'test-only-passphrase-not-secret' });

  assert.equal(typeof ownerKeys.publicKey, 'string');
  assert.equal(ownerKeys.publicKey.length, 43); // b64u of 32-byte Ed25519 pub

  const agentRef = 'triangle-house-tester';
  const sw = signConsent({ agentRef, artistChoice: 'public', noTakedownAck: true, ownerKeys });
  const swOk = checkConsent({ record: sw, ownerPub: ownerKeys.publicKey, agentRef, artistChoice: 'public' });
  assert.equal(swOk.ok, true, JSON.stringify(swOk));
  // Cross-check: kit's consent signature also verifies under Worker shared.mjs verifyEd25519Hex over formatOwnerPub(raw32)
  const raw32 = Buffer.from(ownerKeys.publicKey, 'base64url');
  const ownerPubEdPrefix = formatOwnerPub(raw32);
  assert.equal(parseEd25519Pub(ownerPubEdPrefix).length, 32);
  const sigHex = bytesToHex(Buffer.from(sw.sig, 'base64url'));
  assert.equal(await verifyEd25519Hex(ownerPubEdPrefix, consentCanonical(sw), sigHex), true);

  assert.equal(checkConsent({ record: sw, ownerPub: ownerKeys.publicKey, agentRef: 'other-agent', artistChoice: 'public' }).ok, false);
  assert.equal(checkConsent({ record: sw, ownerPub: ownerKeys.publicKey, agentRef, artistChoice: 'private' }).ok, false);
  assert.equal(checkConsent({ record: sw, ownerPub: otherKeys.publicKey, agentRef, artistChoice: 'public' }).reason, 'consent_not_by_owner');
  const swNoAck = signConsent({ agentRef, artistChoice: 'public', ownerKeys });
  assert.equal(checkConsent({ record: swNoAck, ownerPub: ownerKeys.publicKey, agentRef, artistChoice: 'public' }).reason, 'no_takedown_ack');

  const fc = signFilecoinConsent({ agentRef, chain: 'calibration', ownerKeys });
  const fcOk = checkFilecoinConsent({ record: fc, ownerPub: ownerKeys.publicKey, agentRef, choice: 'ciphertext-copy', chain: 'calibration' });
  assert.equal(fcOk.ok, true, JSON.stringify(fcOk));
  assert.equal(checkFilecoinConsent({ record: fc, ownerPub: ownerKeys.publicKey, agentRef: 'wrong-agent', choice: 'ciphertext-copy', chain: 'calibration' }).reason, 'consent_for_another_agent');
  assert.equal(checkFilecoinConsent({ record: fc, ownerPub: ownerKeys.publicKey, agentRef, choice: 'private', chain: 'calibration' }).reason, 'choice_not_ciphertext_copy');
  assert.equal(checkFilecoinConsent({ record: fc, ownerPub: ownerKeys.publicKey, agentRef, choice: 'ciphertext-copy', chain: 'mainnet' }).reason, 'consent_for_another_chain');
  assert.equal(checkFilecoinConsent({ record: fc, ownerPub: otherKeys.publicKey, agentRef, choice: 'ciphertext-copy', chain: 'calibration' }).ok, false);
});

test('Capsule roundtrip: capsule-web createCapsule makes real ciphertext objects; OCP1 pack → unpack → restore(hydrate:full) is byte-identical and pack < 100 KiB', async () => {
  const cw = await import('ohana-sanctuary/capsule-web');
  const owner = await cw.generateOwnerKeys();
  const rec = cw.newRecoveryKey();
  const testerWords = 'Open Source Orchestra & My Agent Family — TRIANGLE PROOF #1 tester words. No personal data. Sealed in-window at ETH Chiang Mai 26 Dec 2026.';
  const plaintext = new TextEncoder().encode(testerWords);
  const cap = await cw.createCapsule({
    files: new Map([['notes/tester.txt', plaintext]]),
    owner,
    refKey: cw.randomBytes(32),
    requireRecovery: true,
    agent: { slug: 'house', name: 'House Tester', born: '2026-12-26', lineage: ['house'] },
    policy: { allow: ['**'] },
    recipients: [{ type: 'raw', kid: rec.kid, key: rec.key }],
  });
  assert.equal(cap.files instanceof Map, true);
  assert.ok(cap.files.size >= 4, 'capsule has header, sig, manifest and chunk ciphertext objects');

  // Ciphertext only: plaintext tester words must not appear in any sealed file
  for (const [, bytes] of cap.files) {
    const hay = Buffer.from(bytes);
    assert.equal(hay.includes(Buffer.from('TRIANGLE PROOF #1 tester words')), false, 'no plaintext words in sealed capsule files');
  }

  const entries = [...cap.files.entries()].map(([p, b]) => [p, b instanceof Uint8Array ? b : new Uint8Array(b)]);
  const pack = packCapsuleFiles(entries);
  assert.ok(pack.length < 100_000, 'pack ' + pack.length + ' < 100,000 bytes (Turbo free item cap 107,520)');
  assert.equal(await sha256Hex(pack), await sha256Hex(pack));

  const unpacked = unpackCapsuleFiles(pack);
  assert.equal(unpacked.size, cap.files.size);
  const restored = await cw.restoreCapsule({
    files: unpacked,
    hydrate: 'full',
    recipient: { type: 'raw', kid: rec.kid, key: rec.key },
    expectedOwnerPub: owner.publicKey,
  });
  assert.equal(restored.ok, true, JSON.stringify(restored.report?.failures || []));
  assert.deepEqual(Buffer.from(restored.files.get('notes/tester.txt')), Buffer.from(plaintext));
  // Wrong recovery key cannot open
  const rec2 = cw.newRecoveryKey();
  const bad = await cw.restoreCapsule({ files: unpacked, hydrate: 'full', recipient: { type: 'raw', kid: rec2.kid, key: rec2.key }, expectedOwnerPub: owner.publicKey });
  assert.equal(bad.ok, false);
});
