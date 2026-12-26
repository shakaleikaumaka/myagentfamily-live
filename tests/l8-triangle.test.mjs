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

  // Never fetched client-supplied swarm.url; all calls redirect:'manual' (no redirects followed)
  assert.ok(!fetchCalls.some((c) => c.url.includes('evil-client-url.example')));
  assert.ok(fetchCalls.every((c) => c.redirect === 'manual'));
  assert.ok(fetchCalls.every((c) => /^https:\/\/(api\.gateway\.ethswarm\.org|provenance-gateway\.datafund\.io|turbo-gateway\.com|arweave\.net|pdp-provider-one\.calibnet\.example)\//.test(c.url)));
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

// ---------------------------------------------------------------------------
// Side adapters unit tests — injected fetch / fake clients only, ZERO network, ZERO uploads
// ---------------------------------------------------------------------------

async function makeConsentKit() {
  const { ownerKeysFrom } = await import('ohana-sanctuary/reserve');
  const cc = await import('ohana-sanctuary/capsule-core');
  const ed = cc.generateOwnerKeys();
  const x = cc.generateX25519();
  return ownerKeysFrom({ publicKey: ed.publicKey, secretKey: ed.secretKey, recovery: { publicKey: x.publicKey, secretKey: x.secretKey } });
}

test('Swarm adapter: consent gate refuses before any fetch; happy path free headers + FormData + poll + honest read-back', async () => {
  const { putSwarmFree, signSwarmConsent } = await import('../packages/family-door/datafund-swarm.mjs');
  const ownerKeys = await makeConsentKit();
  const agentRef = 'swarm-unit-agent';
  const pack = new Uint8Array(1500);
  for (let i = 0; i < pack.length; i++) pack[i] = (i * 31 + 7) & 0xff;
  const expectedSha = await sha256Hex(pack);
  const batchID = 'ab'.repeat(32);
  const reference = 'cd'.repeat(32);
  const expiresAt = '2026-12-27T12:00:00Z';

  const consent = signSwarmConsent({ agentRef, ownerKeys });

  // 1 · Refused consent → ZERO network calls
  for (const badArgs of [
    { consent: null, ownerPub: ownerKeys.publicKey, agentRef },
    { consent, ownerPub: ownerKeys.publicKey, agentRef: 'different-agent' },
    { consent, ownerPub: 'A'.repeat(43), agentRef },
  ]) {
    const calls = [];
    const r = await putSwarmFree(pack, { ...badArgs, fetchImpl: async (...a) => { calls.push(a); throw new Error('should not fetch'); } });
    assert.equal(r.ok, false);
    assert.equal(r.error, 'consent_required');
    assert.equal(calls.length, 0);
  }

  // 2 · Happy path with injected fetch mock
  const calls = [];
  let pollCount = 0;
  const sleeps = [];
  const fakeFetch = async (url, init = {}) => {
    const u = String(url);
    const headers = {};
    for (const [k, v] of Object.entries(init.headers || {})) headers[k.toLowerCase()] = v;
    calls.push({ url: u, method: init.method || 'GET', headers, body: init.body, redirect: init.redirect });
    if (u === 'https://provenance-gateway.datafund.io/api/v1/stamps/' && init.method === 'POST') {
      return new Response(JSON.stringify({ batchID, expires_at: expiresAt }), { status: 201, headers: { 'content-type': 'application/json', 'x-payment-mode': 'free-tier' } });
    }
    if (u === 'https://provenance-gateway.datafund.io/api/v1/stamps/' + batchID) {
      pollCount += 1;
      return new Response(JSON.stringify({ usable: pollCount >= 2, expires_at: expiresAt }), { status: 200 });
    }
    if (u.startsWith('https://provenance-gateway.datafund.io/api/v1/data/?stamp_id=') && init.method === 'POST') {
      assert.equal(u.includes('sign=notary'), false, 'never request sign=notary');
      assert.ok(u.includes('content_type=application/octet-stream') && u.includes('deferred=false'));
      assert.ok(init.body instanceof FormData, 'upload body is FormData');
      const file = init.body.get('file');
      assert.ok(file && typeof file.arrayBuffer === 'function', 'field name is file');
      assert.equal(file.size, pack.length);
      assert.ok(headers['content-type'] === undefined, 'caller must NOT manually set multipart content-type header');
      return new Response(JSON.stringify({ reference, expires_at: expiresAt }), { status: 200 });
    }
    if (u === 'https://api.gateway.ethswarm.org/bzz/' + reference + '/') return bytesRes(pack);
    if (u === 'https://api.gateway.ethswarm.org/bytes/' + reference) return bytesRes(new Uint8Array(352), 200); // raw manifest chunk!
    if (u === 'https://provenance-gateway.datafund.io/api/v1/data/' + reference) return bytesRes(pack);
    return bytesRes('unexpected', 404);
  };
  const r = await putSwarmFree(pack, {
    consent, ownerPub: ownerKeys.publicKey, agentRef, fetchImpl: fakeFetch, sleep: async (ms) => { sleeps.push(ms); }, pollIntervalMs: 9000,
  });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'verified');
  assert.equal(r.verified, true);
  assert.equal(r.reference, reference);
  assert.equal(r.batchID, batchID);
  assert.equal(r.expires_at, expiresAt);
  assert.equal(r.sha256, expectedSha);
  assert.deepEqual([...r.gateways_ok].sort(), ['api.gateway.ethswarm.org', 'provenance-gateway.datafund.io']);
  assert.ok(r.readback_url.includes('/bzz/' + reference + '/'));
  const rawCheck = r.gateway_checks.find((c) => c.key === 'foundation_bytes');
  assert.equal(rawCheck.match, false); // honestly records /bytes returned manifest chunk, not the file bytes

  const posts = calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 2, 'exactly 2 writes: stamp create + upload');
  for (const p of posts) {
    assert.equal(p.headers['x-payment-mode'], 'free', 'every POST must carry X-Payment-Mode: free');
    assert.equal(p.headers['x-payment'], undefined);
    assert.equal(p.headers['payment-signature'], undefined);
  }
  assert.equal(pollCount, 2, 'polled stamp status until usable');
  assert.ok(sleeps.includes(9000));
});

test('Swarm adapter: 402 stops immediately without payment and without retry; 429 backs off; wrong hash never verified', async () => {
  const { putSwarmFree, signSwarmConsent } = await import('../packages/family-door/datafund-swarm.mjs');
  const ownerKeys = await makeConsentKit();
  const agentRef = 'swarm-unit-agent2';
  const consent = signSwarmConsent({ agentRef, ownerKeys });
  const pack = new Uint8Array(256).fill(7);
  const batchID = 'ab'.repeat(32);
  const reference = 'ef'.repeat(32);

  // 402 on stamp create → 1 single call total, stops
  let calls402 = 0;
  const r402 = await putSwarmFree(pack, {
    consent, ownerPub: ownerKeys.publicKey, agentRef,
    fetchImpl: async (u, init) => {
      calls402 += 1;
      assert.equal(init.headers['X-Payment-Mode'], 'free');
      assert.equal(init.headers['X-PAYMENT'], undefined);
      return new Response(JSON.stringify({ error: 'payment required', freeTier: { requestsRemaining: 0 } }), { status: 402 });
    },
  });
  assert.equal(r402.ok, false);
  assert.equal(r402.error, 'free_tier_payment_required_402_stopped');
  assert.equal(calls402, 1, '402 must never be retried or paid');

  // 429 then 201 on stamp create → retries after backoff sleep, still X-Payment-Mode: free
  const sleeps = [];
  let stampPosts = 0;
  const fake429 = async (u, init = {}) => {
    const url = String(u);
    if (url.endsWith('/api/v1/stamps/')) {
      stampPosts += 1;
      assert.equal(init.headers['X-Payment-Mode'], 'free');
      if (stampPosts === 1) return new Response(JSON.stringify({ code: 'RATE_LIMITED' }), { status: 429, headers: { 'retry-after': '30' } });
      return new Response(JSON.stringify({ batchID, expires_at: '2026-12-27T00:00:00Z' }), { status: 201 });
    }
    if (url.includes('/api/v1/stamps/')) return new Response(JSON.stringify({ usable: true }), { status: 200 });
    if (url.includes('/api/v1/data/?stamp_id=')) return new Response(JSON.stringify({ reference }), { status: 201 });
    return bytesRes(new Uint8Array([1, 2, 3]), 200); // wrong hash on read-back → must report mismatch honestly!
  };
  const r429 = await putSwarmFree(pack, {
    consent, ownerPub: ownerKeys.publicKey, agentRef, fetchImpl: fake429, sleep: async (ms) => { sleeps.push(ms); }, pollIntervalMs: 10, attempts: 1,
  });
  assert.equal(stampPosts, 2);
  assert.ok(sleeps.some((s) => s >= 25000), 'backed off on 429');
  assert.equal(r429.ok, true, 'upload itself succeeded for $0');
  assert.equal(r429.verified, false, 'never claims verified when gateways return wrong bytes');
  assert.equal(r429.status, 'mismatch');
});

test('Arweave adapter: hard gates (allowPut, size, consent acks/sig/30min freshness), quota check, winc 0 and nonzero winc never retried', async () => {
  const { createArweaveStorage, signArweaveLockConsent, checkArweaveLockConsent, readBackArweave } = await import('../packages/family-door/storage-arweave.mjs');
  const owner = makeEdOwner();
  const pack = new TextEncoder().encode('synthetic-arweave-test-pack-bytes');
  const packSha = await sha256Hex(pack);
  const ts = new Date().toISOString();
  const consent = await signArweaveLockConsent({ packSha256: packSha, ownerPub: owner.ownerPub, signHex: owner.signHex, noTakedownAck: true, yesPermanentLock: true, now: ts });

  // Pure consent check
  assert.equal((await checkArweaveLockConsent(consent, packSha)).ok, true);
  assert.equal((await checkArweaveLockConsent({ ...consent, no_takedown_ack: false }, packSha)).ok, false);
  assert.equal((await checkArweaveLockConsent({ ...consent, yes_permanent_lock: false }, packSha)).ok, false);
  assert.equal((await checkArweaveLockConsent(consent, '0'.repeat(64))).ok, false);
  await assert.rejects(() => signArweaveLockConsent({ packSha256: packSha, ownerPub: owner.ownerPub, signHex: owner.signHex, noTakedownAck: false, yesPermanentLock: true }));
  assert.equal((await checkArweaveLockConsent(consent, packSha, Date.now() + 31 * 60 * 1000)).ok, false, 'stale >30min refused');

  // Fake turbo client counting calls
  const events = [];
  const makeFakeTurbo = (uploadResult, bytesRemaining = 10485760) => ({
    getFreeStatus: async (addr) => { events.push('getFreeStatus:' + addr); return { bytesRemaining }; },
    upload: async ({ data }) => { events.push('upload:' + data.length); return uploadResult; },
  });

  // 1 · default allowPut = false refuses with ZERO client calls
  const t1 = makeFakeTurbo({ id: 'TxId_1234567890123456789012345678901234', winc: '0' });
  assert.equal((await createArweaveStorage({ turboClient: t1 }).put(pack, { consent })).error, 'arweave_consent_required');
  assert.equal(events.length, 0);

  // 2 · size >= 100_000 refused before quota/upload
  assert.equal((await createArweaveStorage({ turboClient: t1 }).put(new Uint8Array(100_000), { consent, allowPut: true })).error, 'arweave_pack_too_large');
  assert.equal(events.length, 0);

  // 3 · missing ack / bad sig refused
  const badConsent = await createArweaveStorage({ turboClient: t1 }).put(pack, { consent: { ...consent, yes_permanent_lock: false }, allowPut: true });
  assert.equal(badConsent.error, 'arweave_consent_required');
  assert.equal(events.length, 0);

  // 4 · happy path winc === '0', getFreeStatus called before upload
  const txOk = 'TxId_1234567890123456789012345678901234';
  const rOk = await createArweaveStorage({ turboClient: makeFakeTurbo({ id: txOk, winc: '0' }), signerAddress: '0xSignerAddr' }).put(pack, { consent, allowPut: true });
  assert.equal(rOk.ok, true);
  assert.equal(rOk.winc, '0');
  assert.equal(rOk.tx_id, txOk);
  assert.equal(rOk.label, 'Arweave · mainnet, permanent & locked');
  assert.deepEqual(events, ['getFreeStatus:0xSignerAddr', 'upload:' + pack.length]);

  // 5 · insufficient free quota → refused BEFORE upload (never spend paid credits)
  events.length = 0;
  const rQuota = await createArweaveStorage({ turboClient: makeFakeTurbo({ id: txOk, winc: '0' }, 5) }).put(pack, { consent, allowPut: true });
  assert.equal(rQuota.error, 'arweave_free_quota_insufficient');
  assert.deepEqual(events, ['getFreeStatus:undefined']); // signerAddress omitted → undefined arg, upload never called

  // 6 · nonzero winc → turbo_charged_unexpectedly and NEVER auto-retry
  events.length = 0;
  const rWinc = await createArweaveStorage({ turboClient: makeFakeTurbo({ id: txOk, winc: '4200' }) }).put(pack, { consent, allowPut: true });
  assert.equal(rWinc.ok, false);
  assert.equal(rWinc.error, 'turbo_charged_unexpectedly');
  assert.equal(rWinc.winc, '4200');
  assert.equal(events.filter((e) => e.startsWith('upload:')).length, 1, 'upload attempted exactly once — never retried');

  // 7 · TurboFactory.authenticated called with token:'ethereum' and 0x privateKey when given bare 64 hex
  let factoryArgs = null;
  const fakeFactory = {
    unauthenticated: () => ({ getFreeStatus: async () => ({ bytesRemaining: 10485760 }) }),
    authenticated: (args) => { factoryArgs = args; return makeFakeTurbo({ id: txOk, winc: '0' }); },
  };
  const bareHex = '11'.repeat(32);
  const sFactory = createArweaveStorage({ privateKey: bareHex, turboFactory: fakeFactory });
  const rF = await sFactory.put(pack, { consent, allowPut: true });
  assert.equal(rF.ok, true);
  assert.equal(factoryArgs.token, 'ethereum');
  assert.equal(factoryArgs.privateKey, '0x' + bareHex);

  // 8 · readBackArweave honesty (l1_gateway_ok only when arweave.net matched)
  const rb1 = await readBackArweave(txOk, packSha, {
    fetchImpl: async (u) => (String(u).startsWith('https://turbo-gateway.com/') ? bytesRes(pack) : bytesRes('nf', 404)),
  });
  assert.equal(rb1.status, 'verified');
  assert.deepEqual(rb1.gateways_ok, ['turbo-gateway.com']);
  assert.equal(rb1.l1_gateway_ok, false);

  const rb2 = await readBackArweave(txOk, packSha, {
    fetchImpl: async (u) => (String(u).startsWith('https://turbo-gateway.com/') ? bytesRes('tampered') : bytesRes('nf', 404)),
  });
  assert.equal(rb2.status, 'mismatch');
  assert.equal(rb2.verified, false);
});

test('Filecoin adapter: chain 314 refused unconditionally, deposit cap ≤2 tUSDFC, prepare gates + ledger, uploadPack via kit adapter with fake Synapse', async () => {
  const fc = await import('../packages/family-door/filecoin-live.mjs');
  const { pieceCidOf } = await import('../node_modules/ohana-sanctuary/packages/reserve/src/piece-cid.mjs');

  assert.equal(fc.assertCalibrationChain(314159), true);
  assert.throws(() => fc.assertCalibrationChain(314), (e) => e.code === 'filecoin_chain_refused');
  assert.throws(() => fc.assertCalibrationChain(1), (e) => e.code === 'filecoin_chain_refused');
  assert.throws(() => fc.assertCalibrationOnly({ network: 'mainnet' }), (e) => e.code === 'filecoin_chain_refused');

  assert.equal(fc.parseDepositWei('2'), 2n * 10n ** 18n);
  assert.throws(() => fc.parseDepositWei('2.000000000000000001'), (e) => e.code === 'deposit_cap_exceeded');
  assert.throws(() => fc.parseDepositWei('3'), (e) => e.code === 'deposit_cap_exceeded');

  // checkOnly refuses mainnet client before touching payments/storage
  let touched = 0;
  const mainnetClient = { chain: { id: 314 }, payments: { walletBalance: async () => { touched += 1; return 0n; } }, storage: {} };
  await assert.rejects(() => fc.checkOnly({ synapse: mainnetClient, walletAddress: '0x0000000000000000000000000000000000000001' }), (e) => e.code === 'filecoin_chain_refused');
  assert.equal(touched, 0);

  // Key file 0600 enforcement (bare 64-hex and 0x both supported)
  const tmpK = mkdtempSync(join(tmpdir(), 'l8-key-'));
  try {
    const kp = join(tmpK, 'k.key');
    writeFileSync(kp, 'ab'.repeat(32) + '\n', { mode: 0o600 });
    assert.equal(fc.readCalibrationPrivateKey(kp), '0x' + 'ab'.repeat(32));
    writeFileSync(kp, '0x' + 'cd'.repeat(32));
    const { chmodSync } = await import('node:fs');
    chmodSync(kp, 0o644);
    assert.throws(() => fc.readCalibrationPrivateKey(kp), (e) => e.code === 'key_file_permissions');
  } finally { rmSync(tmpK, { recursive: true, force: true }); }

  // prepare gates: refused without BOTH gates, zero network
  let fundCalled = 0;
  const fakeSynapseForPrepare = {
    chain: { id: 314159 },
    storage: { getUploadCosts: async () => ({ ready: false, depositNeeded: 5n * 10n ** 17n, needsFwssMaxApproval: true }) },
    payments: {
      walletBalance: async () => 5n * 10n ** 18n,
      fundSync: async () => { fundCalled += 1; return { hash: '0x' + '12'.repeat(32) }; },
    },
  };
  assert.equal((await fc.prepare({ synapse: fakeSynapseForPrepare, iUnderstandCalibration: true, env: {}, maxDepositUsdfc: 1 })).error, 'calib_prepare_gates_required');
  assert.equal((await fc.prepare({ synapse: fakeSynapseForPrepare, iUnderstandCalibration: false, env: { OHANA_CALIB: '1' }, maxDepositUsdfc: 1 })).error, 'calib_prepare_gates_required');
  await assert.rejects(() => fc.prepare({ synapse: fakeSynapseForPrepare, iUnderstandCalibration: true, env: { OHANA_CALIB: '1' }, maxDepositUsdfc: 5, ledgerPath: join(tmpdir(), 'l8-no-ledger.jsonl') }), (e) => e.code === 'deposit_cap_exceeded');
  assert.equal(fundCalled, 0);

  // Allowed gated prepare on fake synapse writes pending + signed ledger lines
  const tmpL = mkdtempSync(join(tmpdir(), 'l8-ledger-'));
  try {
    const lp = join(tmpL, 'deposits.jsonl');
    const pRes = await fc.prepare({ synapse: fakeSynapseForPrepare, iUnderstandCalibration: true, env: { OHANA_CALIB: '1' }, maxDepositUsdfc: 1, ledgerPath: lp, pieceSizes: [2048] });
    assert.equal(pRes.ok, true);
    assert.equal(fundCalled, 1);
    const lines = (await import('node:fs')).readFileSync(lp, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => l.status), ['pending', 'signed']);
    assert.equal(lines[0].amount, (1n * 10n ** 18n).toString());
  } finally { rmSync(tmpL, { recursive: true, force: true }); }

  // uploadFilecoinPack via REAL kit createFilecoinStorage + fake Synapse client
  const ownerKeys = await makeConsentKit();
  const agentRef = 'fc-unit-agent';
  const pack = new Uint8Array(1800);
  for (let i = 0; i < pack.length; i++) pack[i] = (i * 13 + 5) & 0xff;
  const packSha = await sha256Hex(pack);
  const retrievalUrl = 'https://pdp.fake-calibration-provider.example/retrieve/1';

  let uploadCalls = 0;
  let lastPayload = null;
  const fakeSynapse = {
    chain: { id: 314159 },
    payments: { accountSummary: async () => ({ runwayInEpochs: 0n }) },
    storage: {
      upload: async (payload) => {
        uploadCalls += 1;
        lastPayload = payload;
        return {
          pieceCid: pieceCidOf(payload),
          size: payload.length,
          complete: true,
          requestedCopies: 1,
          copies: [{ providerId: 1n, dataSetId: 2n, pieceId: 3n, role: 'primary', retrievalUrl, isNewDataSet: true }],
          failedAttempts: [],
        };
      },
      download: async () => lastPayload,
    },
  };

  // Consent for another agent → refused before upload
  const otherConsent = fc.signCalibrationConsent({ agentRef: 'some-other-agent', ownerKeys });
  const rWrongAgent = await fc.uploadFilecoinPack(pack, { synapse: fakeSynapse, ownerKeys, agentRef, consent: otherConsent });
  assert.equal(rWrongAgent.ok, false);
  assert.equal(rWrongAgent.error, 'consent_required');
  assert.equal(uploadCalls, 0);

  // Flipped private choice → refused before upload
  const rPrivate = await fc.uploadFilecoinPack(pack, { synapse: fakeSynapse, ownerKeys, agentRef, choice: 'private' });
  assert.equal(rPrivate.ok, false);
  assert.equal(rPrivate.error, 'consent_required');
  assert.equal(uploadCalls, 0);

  // Valid upload → HTTP read-back on retrieval_url (serving padded or exact bytes) verified
  const httpBytes = new Uint8Array(pack.length + 50); httpBytes.set(pack, 0); // zero padding tolerated up to byte_length
  const rUp = await fc.uploadFilecoinPack(pack, {
    synapse: fakeSynapse, ownerKeys, agentRef,
    fetchImpl: async (u) => (String(u) === retrievalUrl ? bytesRes(httpBytes) : bytesRes('no', 404)),
    sleep: async () => {},
  });
  assert.equal(uploadCalls, 1);
  assert.equal(rUp.ok, true);
  assert.equal(rUp.status, 'verified');
  assert.equal(rUp.verified, true);
  assert.equal(rUp.readback_method, 'http');
  assert.equal(rUp.sha256, packSha);
  assert.equal(rUp.kit_sha256, packSha);
  assert.equal(rUp.retrieval_url, retrievalUrl);
  assert.equal(rUp.chain_id, 314159);
  assert.equal(rUp.label, 'Filecoin · calibration testnet');
  assert.ok(rUp.pieceCid.startsWith('b'));

  // HTTP fails → falls back to synapse download and labels readback_method honestly
  const rDl = await fc.uploadFilecoinPack(pack, {
    synapse: fakeSynapse, ownerKeys, agentRef,
    fetchImpl: async () => { throw new Error('network down'); },
    sleep: async () => {}, readBackAttempts: 1,
  });
  assert.equal(rDl.verified, true);
  assert.equal(rDl.readback_method, 'synapse-download');
  assert.deepEqual(rDl.gateways_ok, []);
});

// ---------------------------------------------------------------------------
// scripts/triangle-proof.mjs — offline dry-run & safety flags
// ---------------------------------------------------------------------------
test('triangle-proof: tester capsule roundtrip, verdict rules, secret scrub guard, CLI arg parsing', async () => {
  const tp = await import('../scripts/triangle-proof.mjs');
  const cap = await tp.buildTesterCapsule();
  assert.equal(cap.restoreOk, true);
  assert.ok(cap.packBytes.length < 100_000);
  assert.match(cap.capsuleSha256, /^[0-9a-f]{64}$/);

  assert.equal(tp.computeVerdict({ swarm: { status: 'verified', verified: true }, filecoin: { status: 'verified', verified: true }, arweave: { status: 'verified', verified: true } }), 'three agree');
  assert.equal(tp.computeVerdict({ swarm: { status: 'verified', verified: true }, filecoin: { status: 'not_yet_visible', verified: false }, arweave: { status: 'verified', verified: true } }), 'two agree');
  assert.equal(tp.computeVerdict({ swarm: { status: 'verified', verified: true }, filecoin: { status: 'not_enabled' }, arweave: { status: 'not_enabled' } }), 'one verified');
  assert.equal(tp.computeVerdict({}), 'none verified');
  assert.equal(tp.computeVerdict({ swarm: { status: 'verified', verified: true }, arweave: { status: 'mismatch', verified: false } }), 'disputed');

  assert.throws(() => tp.assertNoSecrets('{"x":"' + 'deadbeef'.repeat(8) + '"}', ['deadbeef'.repeat(8)]), /secret_scrub_guard/);
  assert.equal(tp.assertNoSecrets('{"public":"ok"}', ['deadbeef'.repeat(8)]), true);

  const d = tp.parseTriangleArgs([]);
  assert.equal(d.dryRun, true);
  assert.equal(d.live, false);
  assert.equal(d.yesSwarm, false);
  assert.equal(d.yesFilecoinCalib, false);
  assert.equal(d.yesArweaveLock, false);

  // Secret-shaped argv refused without echoing secret
  assert.throws(() => tp.parseTriangleArgs(['--private-key', '11'.repeat(32)]), /never|refused|keys/i);

  // Offline dry-run via injected fetchImpl + fake turboFactory + empty temp vaultDir — ZERO uploads, exitCode 0
  const tmpV = mkdtempSync(join(tmpdir(), 'l8-vault-empty-'));
  writeFileSync(join(tmpV, 'ADDRESSES.json'), JSON.stringify({ turboArweaveSigner: '0x1111111111111111111111111111111111111111' }));
  try {
    const fetchMethods = [];
    const fakeFetch = async (url, init = {}) => {
      fetchMethods.push((init.method || 'GET').toUpperCase());
      const u = String(url);
      if (u.includes('provenance-gateway.datafund.io/api/v1/pricing')) {
        return new Response(JSON.stringify({ x402_enabled: true, currency: 'USDC', network: 'base', free_tier: { enabled: true, header: 'X-Payment-Mode: free' } }), { status: 200 });
      }
      return new Response('offline-test-no-rpc', { status: 503 });
    };
    const fakeTurboFactory = { unauthenticated: () => ({ getFreeStatus: async () => ({ bytesRemaining: 10485760 }) }), authenticated: () => { throw new Error('must never authenticate in dry-run'); } };
    const r = await tp.main({ argv: ['--dry-run'], fetchImpl: fakeFetch, turboFactory: fakeTurboFactory, vaultDir: tmpV, writeOutputs: false, log: () => {} });
    assert.equal(r.exitCode, 0);
    assert.equal(r.summary.dry_run, true);
    assert.equal(r.summary.uploads_performed, 0);
    assert.equal(r.summary.payments_signed, 0);
    assert.deepEqual(Object.keys(r.summary.ready), ['swarm', 'filecoin', 'arweave']);
    assert.equal(r.summary.ready.swarm, true);
    assert.equal(r.summary.ready.arweave, true);
    assert.equal(r.summary.ready.filecoin, false);
    assert.ok(r.summary.blockers.some((b) => b.includes('filecoin calibration needs tFIL + tUSDFC from faucet')));
    assert.ok(fetchMethods.every((m) => m === 'GET'), 'dry-run issued ONLY GET requests (zero POSTs/uploads)');

    // --live --yes-arweave-lock WITHOUT OHANA_ARWEAVE_YES=1 must NOT upload Arweave
    const rAr = await tp.main({
      argv: ['--live', '--yes-arweave-lock'], fetchImpl: fakeFetch, turboFactory: fakeTurboFactory, vaultDir: tmpV, writeOutputs: false, env: {}, log: () => {},
    });
    assert.equal(rAr.exitCode, 0);
    assert.equal(rAr.summary.readbacks.arweave.status, 'refused');
    assert.equal(rAr.summary.readbacks.arweave.error, 'arweave_env_yes_required');
    assert.equal(rAr.summary.sides.arweave, null);
    assert.equal(rAr.summary.consent_proofs.arweave, null);
  } finally { rmSync(tmpV, { recursive: true, force: true }); }
});

test('PA-13: Filecoin streaming read-back without Content-Length cancels reader early past 8 MiB cap (never buffers whole stream, never verified)', async (t) => {
  const sb = makeSealSandbox();
  t.after(() => sb.cleanup());
  const { handleSeal, sealMessage } = await sb.mod;
  const owner = makeEdOwner();
  const capSha = 'ab'.repeat(32);
  const retUrl = 'https://provider-stream.calibnet.example/piece/huge';
  const sides = { filecoin: { pieceCid: 'bafy-stream-label', retrieval_url: retUrl } };
  callSeal.env = makeKvEnv({ testfam: { slug: 'testfam', status: 'born', owner_pub: owner.ownerPub } });

  let chunksPulled = 0;
  let cancelCalled = false;
  const chunk = new Uint8Array(256 * 1024).fill(7); // 256 KiB per chunk: 32 chunks = 8 MiB, 33rd breaches cap (infinite stream only stops if reader.cancel fires)
  const stream = new ReadableStream({
    pull(controller) {
      chunksPulled += 1;
      controller.enqueue(chunk);
    },
    cancel() {
      cancelCalled = true;
    }
  }, { highWaterMark: 0 });

  await withFetch(async (url) => {
    assert.equal(String(url), retUrl);
    return new Response(stream, { status: 200 }); // NO content-length header
  }, async () => {
    const sig = owner.signHex(sealMessage('testfam', capSha, sides));
    const r = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: sig, sides } });
    assert.equal(r.status, 200);
    assert.equal(r.res.headers.get('cache-control'), 'no-store', 'PA-18: seal JSON responses carry cache-control no-store');
    assert.equal(r.data.seal.sides.filecoin.status, 'mismatch', 'oversized stream must be refused as mismatch, never verified');
    assert.notEqual(r.data.verdict, 'three agree');
    assert.equal(cancelCalled, true, 'stream reader.cancel() called on cap breach');
    assert.ok(chunksPulled >= 32 && chunksPulled < 40, 'stopped pulling early right at 8 MiB cap (pulled ' + chunksPulled + ' chunks, never unbounded)');
  });
});

test('PA-14: Node crypto cross-signer sealMessage with filecoin retrieval_url/byte_length verified by Worker; relay tamper refused before fetch', async (t) => {
  const sb = makeSealSandbox();
  t.after(() => sb.cleanup());
  const { handleSeal, sealMessage } = await sb.mod;
  const owner = makeEdOwner(); // Node generateKeyPairSync + nodeSign -> WebCrypto verifyEd25519Hex inside handleSeal
  const payload = new TextEncoder().encode('cross-signer-filecoin-capsule-bytes');
  const capSha = await sha256Hex(payload);
  const retUrl = 'https://pieces.crosssign.example/pack';
  callSeal.env = makeKvEnv({ testfam: { slug: 'testfam', status: 'born', owner_pub: owner.ownerPub } });

  const signedSides = { filecoin: { pieceCid: 'bafy-label-1', retrieval_url: retUrl, byte_length: payload.length } };
  // Omitted vs explicit null optional fields normalize identically
  assert.equal(
    sealMessage('testfam', capSha, { filecoin: { pieceCid: 'bafy-label-1', retrieval_url: retUrl, byte_length: payload.length } }),
    sealMessage('testfam', capSha, signedSides)
  );
  const minimal = { filecoin: { pieceCid: 'bafy-only' } };
  const withNulls = { filecoin: { pieceCid: 'bafy-only', retrieval_url: null, byte_length: undefined, size: null } };
  assert.equal(sealMessage('testfam', capSha, minimal), sealMessage('testfam', capSha, withNulls));

  const fetched = [];
  await withFetch(async (url) => {
    fetched.push(String(url));
    return bytesRes(payload);
  }, async () => {
    const sig = owner.signHex(sealMessage('testfam', capSha, signedSides));
    const r = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: sig, sides: signedSides } });
    assert.equal(r.status, 200);
    assert.equal(r.data.verdict, 'one verified');
    assert.equal(r.data.seal.sides.filecoin.status, 'verified');
    assert.match(r.data.seal.sides.filecoin.note, /owner-supplied label/);
    assert.match(r.data.seal.sides.filecoin.note, /sha256/);
    assert.deepEqual(fetched, [retUrl]);
  });

  // Relay swaps retrieval_url to an attacker mirror — signature must fail BEFORE any fetch to mirror
  const mirrorCalls = [];
  await withFetch(async (url) => { mirrorCalls.push(String(url)); return bytesRes(payload); }, async () => {
    const honestSides = { filecoin: { pieceCid: 'bafy-label-1', retrieval_url: retUrl, byte_length: payload.length } };
    const sig = owner.signHex(sealMessage('testfam', capSha, honestSides));
    const swapped = { filecoin: { pieceCid: 'bafy-label-1', retrieval_url: 'https://attacker-mirror.example/same-pack', byte_length: payload.length } };
    const r1 = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: sig, sides: swapped } });
    assert.equal(r1.status, 400);
    assert.equal(r1.data.error, 'bad_signature');
    assert.equal(r1.res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(mirrorCalls, [], 'attacker mirror never fetched');
  });

  // Relay changes byte_length -> signature mismatch
  const tamperLenSides = { filecoin: { pieceCid: 'bafy-label-1', retrieval_url: retUrl, byte_length: payload.length + 1 } };
  const sigOrig = owner.signHex(sealMessage('testfam', capSha, signedSides));
  await withFetch(async () => { throw new Error('must not fetch on bad signature'); }, async () => {
    const r2 = await callSeal(handleSeal, { method: 'POST', body: { capsule_sha256: capSha, owner_pub: owner.ownerPub, signature: sigOrig, sides: tamperLenSides } });
    assert.equal(r2.status, 400);
    assert.equal(r2.data.error, 'bad_signature');
  });
});
