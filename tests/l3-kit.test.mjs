// SPDX-License-Identifier: GPL-3.0-or-later
// L3 browser kit glue tests — Node 24 `node --test tests/l3-kit.test.mjs`. No network, no real wallets, all secrets synthetic in-memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { zipSync, unzipSync } from 'fflate';
import * as cw from 'ohana-sanctuary/capsule-web';

import * as kit from '../src/client/kit-glue.mjs';
import {
  computeOwnerBind,
  verifyEd25519Hex,
  parseEd25519Pub,
  hexToBytes,
  bytesToHex,
  bytesToBase64Url,
  plainTransferMessage,
  claimMessage,
  sha256Hex,
  unpackCapsuleFiles,
  CREDIT_LINE,
} from '../src/shared.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const planJson = JSON.parse(readFileSync(join(ROOT, 'plan.config.json'), 'utf8'));
const PLAN_RESPONSE = { ...planJson, price_units: String(Math.round(planJson.price_usd * 1e6)) };
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAY_TO = planJson.pay_to;
const ORIGIN = 'https://l3-test.example';
const enc = new TextEncoder();
const dec = new TextDecoder();

const BASE_DRAFT = {
  name: 'Kai Family',
  slug: 'kai-family-l3',
  steward: 'Kai',
  lang: 'en',
  agents: [
    { name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' },
    { name: 'Kiri', emoji: '🦉', role: 'reviewer', home: 'grok' },
    { name: 'Nalu', emoji: '🌺', role: 'keeper', home: 'claude' },
  ],
};

const PRIVATE_VALUES = 'Love is the only side effect — sing softly under the rain tree 🌺';

function seedHexFromKeyFile(keyFileText) {
  const m = /^owner_seed_hex: ([0-9a-f]{64})$/m.exec(keyFileText);
  assert.ok(m, 'key file has owner_seed_hex line');
  return m[1];
}

async function ownerX25519SecretFromSeedHex(seedHex) {
  const dom = enc.encode('ohana-family-owner-x25519\0');
  const seed = hexToBytes(seedHex);
  const input = new Uint8Array(dom.length + seed.length);
  input.set(dom, 0);
  input.set(seed, dom.length);
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', input));
}

function containsBytes(haystackBytes, needleBytes) {
  if (!needleBytes || needleBytes.length === 0 || haystackBytes.length < needleBytes.length) return false;
  return Buffer.from(haystackBytes.buffer, haystackBytes.byteOffset, haystackBytes.byteLength)
    .includes(Buffer.from(needleBytes.buffer, needleBytes.byteOffset, needleBytes.byteLength));
}

function mockPlanAndBirth(t, onBirth) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method || 'GET' });
    if (url === ORIGIN + '/plan.json') {
      return new Response(JSON.stringify(PLAN_RESPONSE), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url === ORIGIN + '/api/birth' && (init.method || 'GET').toUpperCase() === 'POST') {
      const body = JSON.parse(String(init.body));
      return onBirth(body, init);
    }
    throw new Error('unexpected fetch in unit test: ' + url);
  });
  return calls;
}

test('1 · createOwnerSession keeps private material out of JSON + enumerable fields; signSessionMessage verifies; clearOwnerSession wipes', async () => {
  const session = await kit.createOwnerSession();
  assert.match(session.owner_pub, /^ed25519:[A-Za-z0-9_-]{43}$/);
  assert.ok(parseEd25519Pub(session.owner_pub));
  assert.equal(session.recovery_kid, 'recovery-1');
  assert.equal(typeof session._id, 'string');
  assert.ok(session._id.length >= 16);
  assert.equal(typeof session.recovery_text, 'string');
  assert.ok(session.recovery_text.startsWith('RK1-'));
  assert.equal(cw.parseRecoveryKey(session.recovery_text).length, 32);
  assert.equal(Object.prototype.propertyIsEnumerable.call(session, 'sign'), false);
  assert.equal('seed' in session, false);
  assert.equal('sign' in session, false);

  const keyFile = kit.getOwnerKeyFile(session);
  assert.ok(keyFile.startsWith('MY AGENT FAMILY — OWNER PRIVATE KEY (KEEP PRIVATE — never share or email)\n'));
  assert.ok(keyFile.includes(`owner_pub: ${session.owner_pub}\n`));
  assert.ok(keyFile.includes(`recovery_kid: ${session.recovery_kid}\n`));
  assert.ok(/saved_at: \d{4}-\d{2}-\d{2}T[0-9:.]+Z\n$/.test(keyFile));
  const seedHex = seedHexFromKeyFile(keyFile);

  const json = JSON.stringify(session);
  assert.ok(!json.includes(seedHex), 'JSON of session must not contain seed hex');
  assert.ok(!json.includes(seedHex.slice(0, 16)), 'JSON of session must not contain partial seed hex');
  assert.ok(!json.includes(bytesToBase64Url(hexToBytes(seedHex))), 'JSON of session must not contain base64url seed');
  assert.ok(!json.includes(session.recovery_text), 'JSON of session must not contain recovery key text');
  assert.ok(!json.includes('RK1-'), 'JSON of session must not contain an RK1 key');

  const msg = 'ohana test message — ʻohana 🌺\nsecond line';
  const sig = await kit.signSessionMessage(session, msg);
  assert.match(sig, /^[0-9a-f]{128}$/);
  assert.equal(await verifyEd25519Hex(session.owner_pub, msg, sig), true);
  assert.equal(await verifyEd25519Hex(session.owner_pub, msg + 'x', sig), false);

  const second = await kit.createOwnerSession();
  assert.notEqual(second._id, session._id);
  assert.notEqual(second.owner_pub, session.owner_pub);
  kit.clearOwnerSession(second);
  kit.clearOwnerSession(second); // idempotent

  kit.clearOwnerSession(session);
  assert.throws(() => kit.getOwnerKeyFile(session), /no longer/i);
  await assert.rejects(() => kit.signSessionMessage(session, msg), /no longer/i);
});

test('2+3 · buildFamilyArtifacts: real kit door, sealed capsule restores via recovery key AND owner key, zip has zero secrets/values in plaintext', async () => {
  const session = await kit.createOwnerSession();
  const art = await kit.buildFamilyArtifacts(session, {
    draft: { ...BASE_DRAFT, values: PRIVATE_VALUES },
    values: PRIVATE_VALUES,
    origin: 'https://myagentfamily.com',
  });

  assert.equal(art.owner_pub, session.owner_pub);
  assert.equal(art.recovery_kid, session.recovery_kid);
  assert.equal(art.recovery_text, session.recovery_text);
  assert.match(art.capsule_sha256, /^[0-9a-f]{64}$/);
  assert.match(art.door_sha256, /^[0-9a-f]{64}$/);
  assert.ok(art.zipBytes instanceof Uint8Array && art.zipBytes.length > 1000);
  assert.ok(art.capsulePackBytes instanceof Uint8Array && art.capsulePackBytes.length > 500);
  assert.ok(art.kitFileCount > 0);

  const zipped = unzipSync(art.zipBytes);
  const names = Object.keys(zipped);

  // pack + capsule files present and consistent
  assert.ok(zipped['capsule/capsule-pack.bin'], 'zip has capsule/capsule-pack.bin');
  assert.equal(await sha256Hex(zipped['capsule/capsule-pack.bin']), art.capsule_sha256);
  assert.equal(await sha256Hex(art.capsulePackBytes), art.capsule_sha256);
  assert.ok(zipped['family.json'] && zipped['FAMILY-INFO.json'] && zipped['README.md']);

  // kit door files at root (real buildKit output)
  assert.ok(names.includes('index.html'), 'zip has kit index.html');
  assert.ok(names.includes('ohana.config.json'), 'zip has ohana.config.json');
  assert.ok(names.includes('llms.txt'), 'zip has llms.txt');
  assert.ok(names.includes('.well-known/ohana.json'), 'zip has .well-known/ohana.json');
  const soulPaths = names.filter((p) => p.startsWith('agents/') && p.endsWith('/SOUL.md'));
  assert.equal(soulPaths.length, 3, 'three kit agent packs in zip');

  // public metadata files carry no plaintext values or values keys
  const famJsonText = dec.decode(zipped['family.json']);
  const infoJsonText = dec.decode(zipped['FAMILY-INFO.json']);
  const readmeText = dec.decode(zipped['README.md']);
  const famJson = JSON.parse(famJsonText);
  const infoJson = JSON.parse(infoJsonText);
  assert.equal(famJson.has_values, true);
  assert.equal('values' in famJson, false);
  assert.equal(famJson.owner_pub, session.owner_pub);
  assert.equal(famJson.agents[0].home, 'muse');
  assert.ok(!famJsonText.includes(PRIVATE_VALUES));
  assert.ok(!infoJsonText.includes(PRIVATE_VALUES));
  assert.ok(!readmeText.includes(PRIVATE_VALUES));
  assert.ok(!dec.decode(zipped['index.html']).includes(PRIVATE_VALUES));
  assert.ok(!infoJsonText.includes('side effect'), 'values phrase never in FAMILY-INFO.json');
  assert.ok(!famJsonText.includes('side effect'), 'values phrase never in family.json');
  assert.equal(infoJson.trio_note, 'Three homes, one family — all agents are machines (AI).');
  assert.equal(infoJson.agents.length, 3);
  assert.ok(readmeText.includes('Run your own agent family in 3 steps'));
  assert.ok(readmeText.includes('1) Unzip this folder'));
  assert.ok(readmeText.includes('GitHub Pages') && readmeText.includes('Cloudflare Pages') && readmeText.includes('Netlify'));
  assert.ok(readmeText.includes('FORK-YOUR-FAMILY.md'));
  assert.ok(readmeText.includes('cdn') && readmeText.includes('frames.opensourceorchestra.org'), 'README states frame host');
  assert.ok(readmeText.includes(CREDIT_LINE));
  assert.ok(!/forev(?:er)/i.test(readmeText + famJsonText + infoJsonText));

  // Invariant 3: neither seed hex nor recovery key text (nor raw key bytes, nor plaintext values) in ANY file in the zip; no owner-key filename
  const keyFile = kit.getOwnerKeyFile(session);
  const seedHex = seedHexFromKeyFile(keyFile);
  const seedRaw = hexToBytes(seedHex);
  const recText = session.recovery_text;
  const recRaw = cw.parseRecoveryKey(recText);
  const valuesBytes = enc.encode(PRIVATE_VALUES);
  for (const [name, bytes] of Object.entries(zipped)) {
    const lowerName = name.toLowerCase();
    assert.ok(!lowerName.includes('owner-key'), 'zip filename must not be owner-key: ' + name);
    const latin1 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
    assert.ok(!latin1.includes(seedHex) && !latin1.includes(seedHex.toUpperCase()), `seed hex leaked in ${name}`);
    assert.ok(!latin1.includes(recText) && !latin1.includes(recText.toLowerCase()), `recovery text leaked in ${name}`);
    assert.ok(!latin1.includes(recText.replace(/-/g, '')), `compact recovery text leaked in ${name}`);
    assert.equal(containsBytes(bytes, seedRaw), false, `raw seed bytes leaked in ${name}`);
    assert.equal(containsBytes(bytes, recRaw), false, `raw recovery bytes leaked in ${name}`);
    assert.equal(containsBytes(bytes, valuesBytes), false, `plaintext values leaked in ${name}`);
  }
  // whole zip bytes also never hold the seed hex or recovery text in ASCII
  const wholeZipLatin1 = Buffer.from(art.zipBytes.buffer, art.zipBytes.byteOffset, art.zipBytes.byteLength).toString('latin1');
  assert.ok(!wholeZipLatin1.includes(seedHex) && !wholeZipLatin1.includes(recText));

  // Restore A: from the zip's capsule/sealed/ objects with the recovery key (parsed from recovery text!)
  const sealedMap = new Map();
  for (const [k, v] of Object.entries(zipped)) {
    if (k.startsWith('capsule/sealed/')) sealedMap.set(k.slice('capsule/sealed/'.length), v);
  }
  assert.ok(sealedMap.has('capsule.json') && sealedMap.has('capsule.sig') && sealedMap.has('manifest.enc'));
  const b64uOwnerPub = session.owner_pub.slice('ed25519:'.length);
  const rRecovery = await cw.restoreCapsule({
    files: sealedMap,
    recipient: { type: 'raw', key: cw.parseRecoveryKey(session.recovery_text) },
    hydrate: 'full',
    expectedOwnerPub: b64uOwnerPub,
  });
  assert.equal(rRecovery.ok, true, JSON.stringify(rRecovery.report.failures));
  assert.equal(rRecovery.trusted, true);
  assert.ok(rRecovery.files instanceof Map);
  assert.equal(Buffer.compare(Buffer.from(rRecovery.files.get('values.txt')), Buffer.from(valuesBytes)), 0, 'values.txt exact bytes via recovery key');
  for (const p of soulPaths) {
    assert.ok(rRecovery.files.has(p), `restored capsule has ${p}`);
    assert.equal(Buffer.compare(Buffer.from(rRecovery.files.get(p)), Buffer.from(zipped[p])), 0, `restored ${p} matches kit file in zip byte-for-byte`);
  }

  // Restore B: from art.capsulePackBytes via unpackCapsuleFiles + owner key (derived from saved owner_seed_hex)
  const unpacked = unpackCapsuleFiles(art.capsulePackBytes);
  assert.equal(unpacked.size, sealedMap.size);
  const seedHex2 = seedHexFromKeyFile(kit.getOwnerKeyFile(session));
  const ownerXSecret = await ownerX25519SecretFromSeedHex(seedHex2);
  const rOwner = await cw.restoreCapsule({
    files: unpacked,
    recipient: { type: 'x25519', secret: ownerXSecret, kid: 'owner-x25519' },
    hydrate: 'full',
    expectedOwnerPub: b64uOwnerPub,
  });
  assert.equal(rOwner.ok, true, JSON.stringify(rOwner.report.failures));
  assert.equal(rOwner.trusted, true);
  assert.equal(Buffer.compare(Buffer.from(rOwner.files.get('values.txt')), Buffer.from(valuesBytes)), 0, 'values.txt exact bytes via owner key');
  for (const p of soulPaths) {
    assert.equal(Buffer.compare(Buffer.from(rOwner.files.get(p)), Buffer.from(zipped[p])), 0, `owner restore ${p} byte-identical`);
  }

  // Negative control: a stranger recovery key cannot open it
  const rWrong = await cw.restoreCapsule({
    files: unpacked,
    recipient: { type: 'raw', key: cw.newRecoveryKey().key },
    hydrate: 'full',
    expectedOwnerPub: b64uOwnerPub,
  });
  assert.equal(rWrong.ok, false);
  assert.equal(rWrong.files, null);

  // Empty values → no values.txt inside capsule and has_values false; deterministic door_sha256
  const artEmpty = await kit.buildFamilyArtifacts(session, { draft: BASE_DRAFT, values: '', origin: 'https://myagentfamily.com' });
  assert.equal(artEmpty.door_sha256, art.door_sha256, 'door_sha256 deterministic for same draft');
  const rEmpty = await cw.restoreCapsule({
    files: unpackCapsuleFiles(artEmpty.capsulePackBytes),
    recipient: { type: 'raw', key: cw.parseRecoveryKey(session.recovery_text) },
    hydrate: 'full',
    expectedOwnerPub: b64uOwnerPub,
  });
  assert.equal(rEmpty.ok, true, JSON.stringify(rEmpty.report.failures));
  assert.equal(rEmpty.files.has('values.txt'), false, 'empty values → values.txt omitted');
  const emptyFamily = JSON.parse(dec.decode(unzipSync(artEmpty.zipBytes)['family.json']));
  assert.equal(emptyFamily.has_values, false);

  // Receipt included in zip when passed
  const artRec = await kit.buildFamilyArtifacts(session, {
    draft: BASE_DRAFT,
    values: '',
    planKind: 'paid',
    receipt: { rail: 'x402-eip3009', tx: '0x' + '12'.repeat(32), units: '12000000' },
  });
  const zRec = unzipSync(artRec.zipBytes);
  assert.ok(zRec['RECEIPT.json'], 'RECEIPT.json present when receipt given');
  assert.equal(JSON.parse(dec.decode(zRec['RECEIPT.json'])).units, '12000000');
  assert.equal(JSON.parse(dec.decode(zRec['family.json'])).plan_kind, 'paid');

  // Long/unicode/single-char agent names + Thai lang also produce kit.ok door without errors
  const thSession = await kit.createOwnerSession();
  const artTh = await kit.buildFamilyArtifacts(thSession, {
    draft: {
      name: 'ครอบครัวใจดี',
      lang: 'th',
      agents: [{ name: 'A', emoji: '🌸', role: 'door steward', home: 'other' }],
      slug: 'thai-family-l3',
    },
    origin: 'http://127.0.0.1:8803',
  });
  assert.ok(unzipSync(artTh.zipBytes)['index.html']);
  assert.equal(JSON.parse(dec.decode(unzipSync(artTh.zipBytes)['FAMILY-INFO.json'])).lang, 'th');
});

test('buildFamilyArtifacts validates draft and buildClaimArtifacts returns the claim shape; signClaim verifies', async () => {
  const session = await kit.createOwnerSession();
  await assert.rejects(
    () => kit.buildFamilyArtifacts(session, { draft: { name: 'x' } }),
    /Family name must be 2–40/,
  );

  const values = 'claim private words: three chairs at our table';
  const art = await kit.buildClaimArtifacts(session, { draft: BASE_DRAFT, values, origin: ORIGIN });
  for (const k of ['owner_pub', 'recovery_kid', 'capsule_sha256', 'door_sha256', 'zipBytes', 'recovery_text']) {
    assert.ok(k in art, 'claim art has ' + k);
  }
  const r = await cw.restoreCapsule({
    files: unpackCapsuleFiles(art.capsulePackBytes),
    recipient: { type: 'raw', key: cw.parseRecoveryKey(art.recovery_text) },
    hydrate: 'full',
    expectedOwnerPub: art.owner_pub.slice(8),
  });
  assert.equal(r.ok, true);
  assert.equal(dec.decode(r.files.get('values.txt')), values);

  const rawToken = '0123456789abcdef'.repeat(4);
  const sc = await kit.signClaim(session, BASE_DRAFT.slug, rawToken);
  assert.deepEqual(Object.keys(sc).sort(), ['owner_pub', 'signature']);
  assert.equal(sc.owner_pub, session.owner_pub);
  const expectedMsg = claimMessage(BASE_DRAFT.slug, await sha256Hex(rawToken), session.owner_pub);
  assert.equal(await verifyEd25519Hex(sc.owner_pub, expectedMsg, sc.signature), true);
  assert.equal(await verifyEd25519Hex(sc.owner_pub, expectedMsg + ' ', sc.signature), false);
});

test('4a · payWithWallet eip3009: exact typed data domain/value/nonce, POST without values, success returns zip + keys + receipt; alias payForFamily', async (t) => {
  const session = await kit.createOwnerSession();
  const from = '0x1000000000000000000000000000000000000001';
  const sig65 = '0x' + 'ab'.repeat(65);
  const txHash = '0x' + 'cd'.repeat(32);
  let typedData = null;
  const walletMethods = [];
  const statuses = [];
  let postBody = null;

  const provider = {
    request: async ({ method, params }) => {
      walletMethods.push(method);
      if (method === 'eth_requestAccounts') return [from];
      if (method === 'eth_chainId') return '0x2105';
      if (method === 'eth_signTypedData_v4') {
        assert.equal(params[0], from);
        typedData = JSON.parse(params[1]);
        return sig65;
      }
      throw new Error('unexpected wallet method ' + method);
    },
  };

  mockPlanAndBirth(t, async (body) => {
    postBody = body;
    return new Response(JSON.stringify({
      ok: true,
      slug: body.draft.slug,
      family_url: '/f/' + body.draft.slug + '/',
      receipt: { rail: 'x402-eip3009', network: 'base', tx: txHash, payer: from, pay_to: PAY_TO, units: '12000000', settled: '2026-12-26T04:45:00.000Z' },
      message: 'Your family is born.',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });

  const res = await kit.payWithWallet({
    session,
    draft: { ...BASE_DRAFT, values: PRIVATE_VALUES },
    provider,
    mode: 'eip3009',
    origin: ORIGIN,
    onStatus: (s) => statuses.push(s),
  });

  assert.equal(res.ok, true, JSON.stringify(res));
  assert.ok(res.zipBytes instanceof Uint8Array && res.zipBytes.length > 1000);
  assert.equal(res.recovery_text, session.recovery_text);
  assert.equal(res.family_url, '/f/' + BASE_DRAFT.slug + '/');
  assert.equal(res.txHash, txHash);
  assert.equal(res.receipt.tx, txHash);

  assert.ok(typedData, 'wallet signed typed data');
  assert.deepEqual(typedData.domain, { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: USDC });
  assert.equal(typedData.primaryType, 'TransferWithAuthorization');
  assert.equal(typedData.message.value, '12000000');
  assert.equal(typedData.message.to, PAY_TO);
  assert.equal(typedData.message.from.toLowerCase(), from.toLowerCase());
  const nowSec = Math.floor(Date.now() / 1000);
  assert.ok(Number(typedData.message.validBefore) - nowSec <= 300 && Number(typedData.message.validBefore) - nowSec > 200);
  assert.equal(postBody.rail, 'x402-eip3009');
  assert.equal(postBody.eip3009_signature, sig65);
  assert.equal(postBody.authorization.nonce, typedData.message.nonce);
  const expectedBind = await computeOwnerBind(postBody.draft, postBody.owner_pub);
  assert.equal(typedData.message.nonce, '0x' + expectedBind, 'nonce === 0x + computeOwnerBind(draft sent in POST body)');
  assert.equal('values' in postBody.draft, false, 'POST draft has no values key');
  assert.ok(!JSON.stringify(postBody).includes(PRIVATE_VALUES), 'POST body never contains private values string');
  assert.equal(postBody.capsule_sha256, res.capsule_sha256);
  assert.equal(postBody.owner_pub, session.owner_pub);
  const paidZip = unzipSync(res.zipBytes);
  assert.ok(paidZip['RECEIPT.json'], 'paid success zip carries RECEIPT.json');
  assert.equal(JSON.parse(dec.decode(paidZip['RECEIPT.json'])).tx, txHash);
  assert.equal(await sha256Hex(paidZip['capsule/capsule-pack.bin']), res.capsule_sha256);
  assert.ok(!dec.decode(paidZip['family.json']).includes(PRIVATE_VALUES));

  assert.ok(statuses.includes('Sealing your first memory in this browser…'));
  assert.ok(statuses.includes('Settling on Base…'));
  assert.equal(kit.payForFamily, kit.payWithWallet, 'payForFamily alias points to payWithWallet');
});

test('4a-extra · eip3009 chain switch + 4902 wallet_addEthereumChain path', async (t) => {
  const session = await kit.createOwnerSession();
  const from = '0x1000000000000000000000000000000000000001';
  let onChainId = '0x1';
  let addedParams = null;
  const provider = {
    request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts') return [from];
      if (method === 'eth_chainId') return onChainId;
      if (method === 'wallet_switchEthereumChain') {
        const want = params[0].chainId;
        if (want === '0x2105' && !addedParams) {
          const err = new Error('Unrecognized chain ID');
          err.code = 4902;
          throw err;
        }
        onChainId = want;
        return null;
      }
      if (method === 'wallet_addEthereumChain') {
        addedParams = params[0];
        return null;
      }
      if (method === 'eth_signTypedData_v4') return '0x' + '11'.repeat(65);
      throw new Error('unexpected ' + method);
    },
  };
  mockPlanAndBirth(t, async (body) => new Response(JSON.stringify({
    ok: true, slug: body.draft.slug, family_url: '/f/' + body.draft.slug + '/',
    receipt: { tx: '0x' + '22'.repeat(32) },
  }), { status: 200 }));

  const res = await kit.payWithWallet({ session, draft: BASE_DRAFT, provider, origin: ORIGIN });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.ok(addedParams, 'wallet_addEthereumChain called on 4902');
  assert.equal(addedParams.chainId, '0x2105');
  assert.equal(addedParams.chainName, 'Base');
  assert.deepEqual(addedParams.nativeCurrency, { name: 'Ether', symbol: 'ETH', decimals: 18 });
  assert.deepEqual(addedParams.rpcUrls, ['https://mainnet.base.org']);
  assert.deepEqual(addedParams.blockExplorerUrls, ['https://basescan.org']);
  assert.equal(onChainId, '0x2105');
});

test('4b · payWithWallet plain mode: transfer(address,uint256) calldata + plainTransferMessage owner signature', async (t) => {
  const session = await kit.createOwnerSession();
  const from = '0x1000000000000000000000000000000000000001';
  const txHash = '0x' + 'ef'.repeat(32);
  let sentTx = null;
  let postBody = null;

  const provider = {
    request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts') return [from];
      if (method === 'eth_sendTransaction') {
        sentTx = params[0];
        return txHash;
      }
      throw new Error('unexpected wallet method ' + method);
    },
  };

  mockPlanAndBirth(t, async (body) => {
    postBody = body;
    return new Response(JSON.stringify({
      ok: true,
      slug: body.draft.slug,
      family_url: '/f/' + body.draft.slug + '/',
      receipt: { rail: 'plain-transfer', tx: txHash, units: '12000000' },
    }), { status: 200 });
  });

  const res = await kit.payWithWallet({
    session,
    draft: { ...BASE_DRAFT, values: PRIVATE_VALUES },
    provider,
    mode: 'plain',
    origin: ORIGIN,
  });

  assert.ok(sentTx, 'eth_sendTransaction called');
  assert.equal(sentTx.from, from);
  assert.equal(sentTx.to, USDC);
  assert.equal(sentTx.value, '0x0');
  assert.ok(sentTx.data.startsWith('0xa9059cbb'), 'ERC20 transfer selector');
  assert.equal(sentTx.data.length, 10 + 64 + 64);
  const toWord = sentTx.data.slice(10, 74);
  const valWord = sentTx.data.slice(74, 138);
  assert.equal(BigInt('0x' + toWord), BigInt(PAY_TO), 'recipient word decodes to pay_to');
  assert.equal(BigInt('0x' + valWord), 12000000n, 'value word decodes to 12000000n');

  assert.ok(postBody, 'posted to /api/birth');
  assert.equal(postBody.rail, 'plain-transfer');
  assert.equal(postBody.txHash, txHash);
  assert.equal('values' in postBody.draft, false);
  assert.ok(!JSON.stringify(postBody).includes(PRIVATE_VALUES));
  const bind = await computeOwnerBind(postBody.draft, postBody.owner_pub);
  const msg = plainTransferMessage(postBody.draft.slug, bind, txHash);
  assert.equal(await verifyEd25519Hex(postBody.owner_pub, msg, postBody.signature), true, 'owner signature verifies plainTransferMessage');

  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.txHash, txHash);
  assert.ok(res.zipBytes instanceof Uint8Array);
  assert.equal(res.recovery_text, session.recovery_text);
});

test('4c · error cases: 4001 rejection, Load failed network errors never echoed, insufficient funds mapping, server message passthrough', async (t) => {
  const draft = { ...BASE_DRAFT, values: PRIVATE_VALUES };

  await t.test('provider throws { code: 4001 } on eip3009 sign → ok:false, error:rejected, nothing left wallet, no POST', async (t2) => {
    const session = await kit.createOwnerSession();
    const provider = {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['0x1000000000000000000000000000000000000001'];
        if (method === 'eth_chainId') return '0x2105';
        if (method === 'eth_signTypedData_v4') throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
        throw new Error('unexpected ' + method);
      },
    };
    const calls = mockPlanAndBirth(t2, () => { throw new Error('POST must not be called on wallet rejection'); });
    const res = await kit.payWithWallet({ session, draft, provider, origin: ORIGIN });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'rejected');
    assert.ok(res.message.includes('nothing left your wallet'), res.message);
    assert.ok(!/load failed/i.test(res.message));
    assert.equal(calls.filter((c) => c.url.endsWith('/api/birth')).length, 0);
  });

  await t.test('provider throws { code: 4001 } on plain eth_sendTransaction → rejected, no POST', async (t2) => {
    const session = await kit.createOwnerSession();
    const provider = {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['0x1000000000000000000000000000000000000001'];
        if (method === 'eth_sendTransaction') throw { code: 4001 };
        throw new Error('unexpected ' + method);
      },
    };
    mockPlanAndBirth(t2, () => { throw new Error('POST must not be called'); });
    const res = await kit.payWithWallet({ session, draft, provider, mode: 'plain', origin: ORIGIN });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'rejected');
    assert.ok(res.message.includes('nothing left your wallet'));
  });

  await t.test('fetch throws Error("Load failed") on /api/birth → plain network words, never "Load failed"', async (t2) => {
    const session = await kit.createOwnerSession();
    const provider = {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['0x1000000000000000000000000000000000000001'];
        if (method === 'eth_chainId') return '0x2105';
        if (method === 'eth_signTypedData_v4') return '0x' + 'ab'.repeat(65);
        throw new Error('unexpected ' + method);
      },
    };
    t2.mock.method(globalThis, 'fetch', async (url) => {
      if (String(url).endsWith('/plan.json')) {
        return new Response(JSON.stringify(PLAN_RESPONSE), { status: 200 });
      }
      throw new Error('Load failed');
    });
    const res = await kit.payWithWallet({ session, draft, provider, origin: ORIGIN });
    assert.equal(res.ok, false);
    assert.equal(typeof res.message, 'string');
    assert.ok(!res.message.includes('Load failed'), 'literal Load failed must never appear');
    assert.ok(!/load failed/i.test(res.message));
    assert.ok(res.message.includes('nothing left your wallet'), res.message);
  });

  await t.test('fetch throws Error("Load failed") on /plan.json → clean network message, never "Load failed"', async (t2) => {
    const session = await kit.createOwnerSession();
    const provider = {
      request: async () => { throw new Error('wallet should not even be asked when plan fails'); },
    };
    t2.mock.method(globalThis, 'fetch', async () => { throw new Error('Load failed'); });
    const res = await kit.payWithWallet({ session, draft, provider, origin: ORIGIN });
    assert.equal(res.ok, false);
    assert.ok(!/load failed/i.test(res.message));
    assert.ok(res.message.includes('nothing left your wallet'));
  });

  await t.test('provider insufficient funds error → exact insufficient message', async (t2) => {
    const session = await kit.createOwnerSession();
    const provider = {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['0x1000000000000000000000000000000000000001'];
        if (method === 'eth_chainId') return '0x2105';
        if (method === 'eth_signTypedData_v4') return '0x' + 'ab'.repeat(65);
        throw new Error('unexpected ' + method);
      },
    };
    mockPlanAndBirth(t2, () => new Response(JSON.stringify({
      ok: false, error: 'insufficient_funds', message: 'Not enough USDC on Base — nothing left your wallet.',
    }), { status: 402 }));
    const res = await kit.payWithWallet({ session, draft, provider, origin: ORIGIN });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'insufficient_funds');
    assert.equal(res.message, 'Not enough USDC on Base — nothing left your wallet.');

    // thrown insufficient message (plain transfer wallet simulation failure)
    const provider2 = {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['0x1000000000000000000000000000000000000001'];
        if (method === 'eth_sendTransaction') throw new Error('execution reverted: ERC20: insufficient balance');
        throw new Error('unexpected ' + method);
      },
    };
    const res2 = await kit.payWithWallet({ session, draft, provider: provider2, mode: 'plain', origin: ORIGIN });
    assert.equal(res2.ok, false);
    assert.equal(res2.error, 'insufficient_funds');
    assert.equal(res2.message, 'Not enough USDC on Base — nothing left your wallet.');
  });

  await t.test('server ok:false passes data.message through; hostile Load failed server text is still sanitized', async (t2) => {
    const session = await kit.createOwnerSession();
    const provider = {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['0x1000000000000000000000000000000000000001'];
        if (method === 'eth_chainId') return '0x2105';
        if (method === 'eth_signTypedData_v4') return '0x' + 'ab'.repeat(65);
        throw new Error('unexpected ' + method);
      },
    };
    const serverMsg = 'That web name was just taken — choose another. Nothing left your wallet.';
    mockPlanAndBirth(t2, () => new Response(JSON.stringify({ ok: false, error: 'slug_taken', message: serverMsg }), { status: 409 }));
    const res = await kit.payWithWallet({ session, draft, provider, origin: ORIGIN });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'slug_taken');
    assert.equal(res.message, serverMsg);

    // sanitize if upstream ever tried to pass Load failed inside message
    t2.mock.restoreAll();
    t2.mock.method(globalThis, 'fetch', async (url) => {
      if (String(url).endsWith('/plan.json')) return new Response(JSON.stringify(PLAN_RESPONSE), { status: 200 });
      return new Response(JSON.stringify({ ok: false, error: 'upstream', message: 'TypeError: Load failed' }), { status: 502 });
    });
    const res2 = await kit.payWithWallet({ session, draft, provider, origin: ORIGIN });
    assert.equal(res2.ok, false);
    assert.ok(!/load failed/i.test(res2.message));
  });
});

test('§11 · submitPlainTxHash builds artifacts, signs bind + txHash, POSTs without values, returns zip + recovery_text', async (t) => {
  const session = await kit.createOwnerSession();
  const txHash = '0x' + '34'.repeat(32);
  let postBody = null;
  let fetchUrls = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    fetchUrls.push(String(url));
    assert.ok(String(url).endsWith('/api/birth'), 'submitPlainTxHash only calls /api/birth');
    postBody = JSON.parse(String(init.body));
    return new Response(JSON.stringify({
      ok: true,
      slug: postBody.draft.slug,
      family_url: '/f/' + postBody.draft.slug + '/',
      receipt: { rail: 'plain-transfer', network: 'base', tx: txHash, units: '12000000' },
    }), { status: 200 });
  });

  const res = await kit.submitPlainTxHash({ session, draft: { ...BASE_DRAFT, values: PRIVATE_VALUES }, txHash, origin: ORIGIN });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.ok(res.zipBytes instanceof Uint8Array && res.zipBytes.length > 0);
  assert.equal(res.recovery_text, session.recovery_text);
  assert.equal(res.txHash, txHash);
  assert.equal(res.family_url, '/f/' + BASE_DRAFT.slug + '/');
  assert.ok(postBody && fetchUrls.length === 1);
  assert.equal(postBody.rail, 'plain-transfer');
  assert.equal(postBody.txHash, txHash);
  assert.equal(postBody.owner_pub, session.owner_pub);
  assert.ok(!JSON.stringify(postBody).includes(PRIVATE_VALUES));
  assert.equal('values' in postBody.draft, false);
  const bind = await computeOwnerBind(postBody.draft, postBody.owner_pub);
  assert.equal(await verifyEd25519Hex(postBody.owner_pub, plainTransferMessage(postBody.draft.slug, bind, txHash), postBody.signature), true);

  // invalid tx hash refused before fetch
  fetchUrls = [];
  const bad = await kit.submitPlainTxHash({ session, draft: BASE_DRAFT, txHash: '0x123', origin: ORIGIN });
  assert.equal(bad.ok, false);
  assert.equal(fetchUrls.length, 0);
});

test('5 · build script produces clean browser ESM bundle with all named exports, importable and executable in Node 24', async () => {
  execFileSync(process.execPath, [join(ROOT, 'scripts/build-kit-glue.mjs')], { cwd: ROOT, stdio: 'pipe' });
  const bundlePath = join(ROOT, 'public/assets/kit-glue.js');
  const text = readFileSync(bundlePath, 'utf8');
  assert.ok(!text.includes('node:fs'), 'bundle must not contain node:fs');
  assert.ok(!text.includes('node:crypto'), 'bundle must not contain node:crypto');
  assert.ok(!/from\s*["']node:/.test(text), 'no static node: imports');
  assert.ok(!/require\(\s*["'](?:node:)?(?:fs|crypto)["']\s*\)/.test(text), 'no require(fs/crypto)');
  assert.ok(!text.includes('viem'), 'bundle does not bundle viem');

  const mod = await import(pathToFileURL(bundlePath).href);
  const expectedExports = [
    'createOwnerSession', 'clearOwnerSession', 'getOwnerKeyFile', 'signSessionMessage',
    'buildFamilyArtifacts', 'buildClaimArtifacts', 'signClaim',
    'payWithWallet', 'payForFamily', 'submitPlainTxHash',
  ];
  for (const name of expectedExports) {
    assert.equal(typeof mod[name], 'function', `bundle exports ${name}`);
  }
  assert.equal(mod.payForFamily, mod.payWithWallet);

  // Execute the bundled code end-to-end (WebCrypto in Node 24) — keys, door, sealed capsule restore
  const s = await mod.createOwnerSession();
  const art = await mod.buildClaimArtifacts(s, { draft: BASE_DRAFT, values: 'bundled words work', origin: ORIGIN });
  assert.equal(art.owner_pub, s.owner_pub);
  const r = await cw.restoreCapsule({
    files: unpackCapsuleFiles(art.capsulePackBytes),
    recipient: { type: 'raw', key: cw.parseRecoveryKey(art.recovery_text) },
    hydrate: 'full',
    expectedOwnerPub: art.owner_pub.slice(8),
  });
  assert.equal(r.ok, true);
  assert.equal(dec.decode(r.files.get('values.txt')), 'bundled words work');
  mod.clearOwnerSession(s);
  assert.throws(() => mod.getOwnerKeyFile(s));
});

test('extra · minimal provider without eth_chainId, timeout mapping, and secret-lookalike values fail closed before wallet', async (t) => {
  await t.test('eth_chainId -32601 method-not-found tolerated, sign + settle still succeed', async (t2) => {
    const session = await kit.createOwnerSession();
    const from = '0x1000000000000000000000000000000000000001';
    const provider = {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') return [from];
        if (method === 'eth_chainId') throw { code: -32601, message: 'Method not found' };
        if (method === 'eth_signTypedData_v4') return '0x' + '9a'.repeat(65);
        throw new Error('unexpected ' + method);
      },
    };
    mockPlanAndBirth(t2, async (body) => new Response(JSON.stringify({
      ok: true, slug: body.draft.slug, family_url: '/f/' + body.draft.slug + '/',
      receipt: { rail: 'x402-eip3009', tx: '0x' + '77'.repeat(32), units: '12000000' },
    }), { status: 200 }));
    const res = await kit.payWithWallet({ session, draft: BASE_DRAFT, provider, origin: ORIGIN });
    assert.equal(res.ok, true, JSON.stringify(res));
  });

  await t.test('timeout error maps to settle_timeout with honest check-before-retry words, never raw text', async (t2) => {
    const session = await kit.createOwnerSession();
    const provider = {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['0x1000000000000000000000000000000000000001'];
        if (method === 'eth_chainId') return '0x2105';
        if (method === 'eth_signTypedData_v4') return '0x' + 'ab'.repeat(65);
        throw new Error('unexpected ' + method);
      },
    };
    t2.mock.method(globalThis, 'fetch', async (url) => {
      if (String(url).endsWith('/plan.json')) return new Response(JSON.stringify(PLAN_RESPONSE), { status: 200 });
      const err = new Error('The operation timed out.');
      err.name = 'TimeoutError';
      throw err;
    });
    const res = await kit.payWithWallet({ session, draft: BASE_DRAFT, provider, origin: ORIGIN });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'settle_timeout');
    assert.ok(res.message.includes('BaseScan') && res.message.includes('Nothing new was sent'));
    assert.ok(!res.message.includes('The operation timed out'));
  });

  await t.test('values that trip kit secret-scanner fail closed BEFORE wallet opens (never silently dropped)', async (t2) => {
    const session = await kit.createOwnerSession();
    const badValues = 'my note: -----BEGIN PRIVATE KEY----- do not share';
    await assert.rejects(() => kit.buildFamilyArtifacts(session, { draft: BASE_DRAFT, values: badValues }), /secrets-found|look like they contain secrets/);
    let walletCalls = 0;
    const provider = { request: async () => { walletCalls++; return []; } };
    const calls = mockPlanAndBirth(t2, () => { throw new Error('POST must never happen'); });
    const res = await kit.payWithWallet({ session, draft: { ...BASE_DRAFT, values: badValues }, provider, origin: ORIGIN });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'build_failed');
    assert.equal(walletCalls, 0, 'wallet never opened when memory cannot be sealed intact');
    assert.equal(calls.filter((c) => c.url.endsWith('/api/birth')).length, 0);
    assert.ok(!res.message.includes('BEGIN PRIVATE KEY'));
    assert.ok(res.message.includes('nothing left your wallet'));
  });
});
