// SPDX-License-Identifier: GPL-3.0-or-later
// Tests for scripts/mainnet-agent-birth.mjs — 100% local 127.0.0.1 mock HTTP + JSON-RPC servers, ZERO internet calls.
// Never touches vault keys, never calls myagentfamily.com, never pays on-chain.
// Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { recoverTypedDataAddress } from 'viem';
import { validateDraft, computeDraftHash, formatOwnerPub } from '../src/shared.mjs';
import { fromBase64JsonSafe, assertMainnetRequirementPins } from '../scripts/mainnet-agent-birth.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'mainnet-agent-birth.mjs');
const TMP_ROOT = process.env.TMPDIR || '/workspace/tmp-sprint';
fs.mkdirSync(TMP_ROOT, { recursive: true, mode: 0o700 });

const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAY_TO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
const PRICE = '12000000';
const MOCK_TX = '0x' + 'ab'.repeat(32);
const ATTACKER = '0x00000000000000000000000000000000deadbeef';
const OTHER_TOKEN = '0x1111111111111111111111111111111111111111';
const LIVE_ENV = Object.freeze({ OHANA_MAINNET: '1', OHANA_LIVE_YES: 'I_UNDERSTAND_MAINNET_SPEND' });
const UNVERIFIED_SUBSTR = 'DO NOT PAY AGAIN blind';

const EIP3009_TYPES = [
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'validAfter', type: 'uint256' },
  { name: 'validBefore', type: 'uint256' },
  { name: 'nonce', type: 'bytes32' }
];

function makeKeyPair() {
  for (;;) {
    const pk = '0x' + randomBytes(32).toString('hex');
    try {
      const account = privateKeyToAccount(pk);
      return { pk, pkBare: pk.slice(2), address: account.address };
    } catch { /* try another scalar */ }
  }
}

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'rungc-test-'));
  t.after(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  });
  return dir;
}

function writeKeyFile(dir, kp, { mode = 0o600, name = 'payer.key', content = null } = {}) {
  const p = path.join(dir, name);
  const text = content !== null ? content : (kp.pk + '\n');
  fs.writeFileSync(p, text, { mode });
  fs.chmodSync(p, mode); // exact mode even if file already existed
  return p;
}

function writeDraftFile(dir, over = {}, name = 'draft.json') {
  const d = {
    name: 'Rung C Test Family',
    slug: 'rungc-test-family',
    lang: 'en',
    agents: [{ name: 'Kiri', emoji: '🦉', role: 'reviewer', home: 'grok' }],
    made_by: { agent: 'RungC Test Machine', model: 'local-test', lab: 'taurus' },
    ...over
  };
  const p = path.join(dir, name);
  fs.writeFileSync(p, JSON.stringify(d, null, 2) + '\n', { mode: 0o600 });
  return { path: p, draft: d };
}

function sendJson(res, status, obj, extraHeaders = {}) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

async function startMockServer(t, options = {}) {
  const state = {
    totalRequests: 0,
    familyPosts: 0,
    unpaidFamilyPosts: 0,
    paidFamilyPosts: 0,
    rpcCalls: 0,
    bothHeaderRequests: 0,
    familyPostBodies: [],
    bodyHasValuesFlags: [],
    rpcPaths: [],
    lastEthCall: null,
    lastPaid: null,
    paidAuths: [],
    mockErrors: []
  };

  const server = http.createServer(async (req, res) => {
    let raw = '';
    try {
      for await (const chunk of req) raw += chunk.toString('utf8');
    } catch { /* client aborted body */ }

    state.totalRequests += 1;
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const urlPath = url.pathname;

    try {
      // JSON-RPC branch (anything that is not the family endpoint)
      if (urlPath !== '/api/v1/families') {
        let rpc = null;
        try { rpc = JSON.parse(raw); } catch { /* invalid */ }
        if (rpc && rpc.method === 'eth_call') {
          state.rpcCalls += 1;
          state.rpcPaths.push(urlPath);
          state.lastEthCall = {
            path: urlPath,
            to: rpc.params && rpc.params[0] && rpc.params[0].to,
            data: rpc.params && rpc.params[0] && rpc.params[0].data
          };
          const failPaths = options.rpcFailPaths || (options.rpcAllFail ? [urlPath] : []);
          if (failPaths.includes(urlPath)) {
            sendJson(res, 500, { jsonrpc: '2.0', id: rpc.id ?? 1, error: { code: -32000, message: 'mock rpc unavailable' } });
            return;
          }
          const units = options.balanceUnits !== undefined ? options.balanceUnits : '20000000';
          const result = options.balanceHex !== undefined
            ? options.balanceHex
            : '0x' + BigInt(units).toString(16).padStart(64, '0');
          sendJson(res, 200, { jsonrpc: '2.0', id: rpc.id ?? 1, result });
          return;
        }
        sendJson(res, 400, { jsonrpc: '2.0', id: (rpc && rpc.id) || 1, error: { code: -32601, message: 'not mocked' } });
        return;
      }

      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
        return;
      }

      state.familyPosts += 1;
      state.familyPostBodies.push(raw);
      let parsedBody = null;
      try { parsedBody = JSON.parse(raw); } catch { /* leave null */ }
      state.bodyHasValuesFlags.push(Boolean(parsedBody && Object.hasOwn(parsedBody, 'values')));

      const h1 = req.headers['x-payment'];
      const h2 = req.headers['payment-signature'];
      if (h1 && h2) {
        state.bothHeaderRequests += 1;
        sendJson(res, 400, { ok: false, error: 'PAYMENT_HEADER_CONFLICT', message: 'both headers sent' });
        return;
      }

      // Unpaid first POST
      if (!h1 && !h2) {
        state.unpaidFamilyPosts += 1;
        if (options.unpaidStatus) {
          sendJson(res, options.unpaidStatus, options.unpaidBody || { ok: false, error: 'slug_taken', message: 'taken' });
          return;
        }
        if (!parsedBody || typeof parsedBody !== 'object') {
          sendJson(res, 400, { ok: false, error: 'bad_json', message: 'invalid body' });
          return;
        }
        const v = validateDraft(parsedBody);
        const vDraft = v.ok ? v.draft : parsedBody;
        const expectedSlug = vDraft.slug;
        const bind = v.ok ? await computeDraftHash(vDraft) : '0'.repeat(64);
        const holdInfo = { slug: expectedSlug, bind, expires_in: 600 };
        const base = `http://127.0.0.1:${server.address().port}`;
        const a1 = {
          scheme: 'exact',
          network: 'base',
          maxAmountRequired: PRICE,
          amount: PRICE,
          asset: USDC,
          payTo: PAY_TO,
          maxTimeoutSeconds: 300,
          extra: { name: 'USD Coin', version: '2', hold: { ...holdInfo } },
          resource: base + '/api/v1/families',
          description: 'Open a My Agent Family ($12 once)',
          mimeType: 'application/json'
        };
        const a2 = {
          scheme: 'exact',
          network: 'eip155:8453',
          amount: PRICE,
          asset: USDC,
          payTo: PAY_TO,
          maxTimeoutSeconds: 300,
          extra: { name: 'USD Coin', version: '2', hold: { ...holdInfo } },
          resource: base + '/api/v1/families',
          description: 'Open a My Agent Family ($12 once)',
          mimeType: 'application/json'
        };
        const ctx = {
          a1,
          a2,
          body402: {
            x402Version: 1,
            ok: false,
            error: 'payment required',
            accepts: [a1],
            extra: { hold: holdInfo },
            retry: 'Retry this exact POST with the same JSON draft and header X-PAYMENT (v1) or PAYMENT-SIGNATURE (v2).'
          },
          v2body: { x402Version: 2, error: 'payment required', accepts: [a2] }
        };
        if (typeof options.tamper402 === 'function') options.tamper402(ctx);
        const headers = {};
        if (!options.omitPaymentRequiredHeader) {
          headers['PAYMENT-REQUIRED'] = Buffer.from(JSON.stringify(ctx.v2body), 'utf8').toString('base64');
        }
        if (options.oversizePaymentRequiredHeader) headers['PAYMENT-REQUIRED'] = 'A'.repeat(70_000);
        sendJson(res, 402, ctx.body402, headers);
        return;
      }

      // Paid POST
      state.paidFamilyPosts += 1;
      const headerUsed = h2 ? 'PAYMENT-SIGNATURE' : 'X-PAYMENT';
      const hdrVal = String(h2 || h1);
      const pp = JSON.parse(Buffer.from(hdrVal, 'base64').toString('utf8'));
      const auth = pp.payload && pp.payload.authorization;
      const sig = pp.payload && pp.payload.signature;
      if (!auth || !sig) {
        sendJson(res, 400, { ok: false, error: 'bad_payment_header', message: 'missing auth/sig' });
        return;
      }
      const domain8453 = { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: USDC };
      const message = {
        from: auth.from,
        to: auth.to,
        value: BigInt(auth.value),
        validAfter: BigInt(auth.validAfter),
        validBefore: BigInt(auth.validBefore),
        nonce: auth.nonce
      };
      const recovered8453 = await recoverTypedDataAddress({
        domain: domain8453,
        types: { TransferWithAuthorization: EIP3009_TYPES },
        primaryType: 'TransferWithAuthorization',
        message,
        signature: sig
      });
      const recoveredChain1 = await recoverTypedDataAddress({
        domain: { ...domain8453, chainId: 1 },
        types: { TransferWithAuthorization: EIP3009_TYPES },
        primaryType: 'TransferWithAuthorization',
        message,
        signature: sig
      });

      state.lastPaid = {
        headerName: headerUsed,
        x402Version: pp.x402Version,
        network: pp.network,
        scheme: pp.scheme,
        auth: { ...auth },
        domain8453,
        recovered: recovered8453,
        recoveredMatchesFrom: recovered8453.toLowerCase() === auth.from.toLowerCase(),
        recoveredChain1: recoveredChain1,
        sigHex: sig, // held ONLY in test-process memory to assert it NEVER appears in stdout/receipts
        rawBodyHasValuesText: options.valuesNeedle ? raw.includes(options.valuesNeedle) : false
      };
      state.paidAuths.push({ ...auth });

      if (typeof options.onPaid === 'function') {
        const custom = await options.onPaid({ req, res, parsedBody, pp, auth, sig, state });
        if (custom === 'hang' || (custom && custom.handled)) return; // leave open or already handled
        if (custom && typeof custom === 'object') {
          const headers = custom.headers || {};
          if (custom.rawText !== undefined) {
            if (res.writableEnded || res.destroyed) return;
            res.writeHead(custom.status || 500, { 'content-type': 'text/plain', ...headers });
            res.end(custom.rawText);
            return;
          }
          sendJson(res, custom.status || 200, custom.body || {}, headers);
          return;
        }
      }

      const v = validateDraft(parsedBody || {});
      const slug = (v.ok && v.draft.slug) || (parsedBody && parsedBody.slug) || 'mock-slug';
      const base = `http://127.0.0.1:${server.address().port}`;
      const receipt = {
        rail: 'x402-eip3009',
        network: 'base',
        tx: MOCK_TX,
        payer: auth.from,
        pay_to: PAY_TO,
        units: PRICE,
        settled: new Date().toISOString()
      };
      const settlementB64 = Buffer.from(JSON.stringify({
        success: true,
        transaction: MOCK_TX,
        network: 'base',
        payer: auth.from
      })).toString('base64');
      const responseHeaders = { 'X-PAYMENT-RESPONSE': settlementB64, 'PAYMENT-RESPONSE': settlementB64 };

      if (parsedBody && parsedBody.owner_pub) {
        sendJson(res, 201, {
          ok: true,
          status: 'born',
          rung: 'C',
          slug,
          family: { slug, owner_pub: parsedBody.owner_pub, status: 'born' },
          family_url: base + '/f/' + slug + '/',
          receipt,
          made_by: (parsedBody && parsedBody.made_by) || { agent: 'agent' }
        }, responseHeaders);
        return;
      }

      const claimUrl = options.claimUrl !== undefined ? options.claimUrl : (base + '/claim/' + 'b'.repeat(48));
      const bodyOut = {
        ok: true,
        status: 'awaiting-claim',
        rung: 'C',
        slug,
        family_url: base + '/f/' + slug + '/',
        receipt,
        expires_in: 86400
      };
      if (claimUrl !== null) bodyOut.claim_url = claimUrl;
      sendJson(res, 201, bodyOut, responseHeaders);
    } catch (e) {
      state.mockErrors.push(String((e && e.message) || e));
      try { sendJson(res, 500, { ok: false, error: 'mock_handler_error' }); } catch { /* ignore */ }
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  t.after(async () => {
    await new Promise((resolve) => {
      server.close(() => resolve());
      try { server.closeAllConnections(); } catch { resolve(); }
    });
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, state };
}

function runScript(args, { env = {}, timeout = 25000 } = {}) {
  // Async spawn (NOT spawnSync) so this process's event loop stays free to serve the 127.0.0.1 mock server.
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        TMPDIR: process.env.TMPDIR || '/workspace/tmp-sprint',
        ...env
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
      }
    }, timeout);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let json = null;
      try { json = JSON.parse(stdout); } catch { /* leave null */ }
      resolve({ status: code, signal, stdout, stderr, json });
    });
  });
}

function liveMockArgs({ draftPath, keyPath, address, base, outPath, extra = [] }) {
  return [
    'pay', '--go',
    '--draft', draftPath,
    '--key-file', keyPath,
    '--expected-payer', address,
    '--base-url', base,
    '--rpc-url', base,
    '--allow-local-mock',
    '--out', outPath,
    ...extra
  ];
}

function assertKeyNowhere(texts, kp, label) {
  const joined = texts.join('\n');
  assert.equal(joined.includes(kp.pk), false, label + ': 0x private key leaked');
  assert.equal(joined.includes(kp.pkBare), false, label + ': bare private key leaked');
  assert.equal(joined.toLowerCase().includes(kp.pkBare.toLowerCase()), false, label + ': lowercase/uppercase key leaked');
}

function readReceipt(outPath) {
  const st = fs.statSync(outPath);
  assert.equal(st.mode & 0o777, 0o600, 'receipt file must be chmod 0600');
  const text = fs.readFileSync(outPath, 'utf8');
  const obj = JSON.parse(text);
  assert.equal('values' in obj, false, 'receipt JSON must NEVER have a .values key');
  return { obj, text, st };
}

// 1 ─────────────────────────────────────────────────────────────────────────────
test('1. Dry-run without --go (default prod URL & LIVE=1 env) exits 0 with mode dry-run and ZERO mock/network requests', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { path: draftPath } = writeDraftFile(dir);
  const { base, state } = await startMockServer(t);

  // A) Default prod base URL, no --go, no --key-file → never touches key file, exits 0, dry-run.
  const a = await runScript(['pay', '--draft', draftPath]);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.json.ok, true);
  assert.equal(a.json.mode, 'dry-run');
  assert.equal(a.json.payer, null);
  assert.equal(a.json.base_url, 'https://myagentfamily.com');
  assert.equal(a.json.plan.pay_to.toLowerCase(), PAY_TO.toLowerCase());
  assert.equal(a.json.plan.asset.toLowerCase(), USDC.toLowerCase());
  assert.equal(a.json.plan.chain_id, 8453);
  assert.equal(a.json.plan.amount_usdc, '12');

  // B) Point dry-run directly at our mock with --allow-local-mock + key file + LIVE=1 env (LIVE=1 must NOT unlock):
  // mock must receive literally ZERO requests, and dry-run derives address only (no signature).
  const b = await runScript(
    ['quote', '--draft', draftPath, '--key-file', keyPath, '--expected-payer', kp.address, '--base-url', base, '--allow-local-mock'],
    { env: { LIVE: '1' } }
  );
  assert.equal(b.status, 0, b.stderr);
  assert.equal(b.json.mode, 'dry-run');
  assert.equal(b.json.payer.toLowerCase(), kp.address.toLowerCase());
  assert.equal(b.json.expected_payer_match, true);
  assert.equal(state.totalRequests, 0, 'dry-run made 0 requests to target server');
  assert.equal(state.paidFamilyPosts, 0);

  // C) Non-local-mock loopback URL without --allow-local-mock is refused BEFORE network even with --go + live envs.
  const c = await runScript(
    ['pay', '--go', '--draft', draftPath, '--key-file', keyPath, '--expected-payer', kp.address, '--base-url', base, '--out', path.join(dir, 'c.json')],
    { env: LIVE_ENV }
  );
  assert.equal(c.status, 3);
  assert.equal(state.totalRequests, 0, 'refused non-allowlisted loopback URL before any network call');
});

// 2 ─────────────────────────────────────────────────────────────────────────────
test('2. Non-mainnet host (https://evil.example or workers.dev) with --go is refused before network/signing', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { path: draftPath } = writeDraftFile(dir);
  const { base, state } = await startMockServer(t);

  for (const badHost of ['https://evil.example', 'https://myagentfamily-sepolia.shakaverse.workers.dev']) {
    const r = await runScript(
      ['pay', '--go', '--draft', draftPath, '--key-file', keyPath, '--expected-payer', kp.address, '--base-url', badHost, '--out', path.join(dir, 'out.json')],
      { env: LIVE_ENV }
    );
    assert.equal(r.status, 3, 'must exit 3 for non-mainnet base URL');
    assert.equal(r.json && r.json.ok, false);
    assertKeyNowhere([r.stdout, r.stderr], kp, 'bad host refusal');
  }
  // Also: if mock base itself were swapped to a non-allowlisted https host, mock receives 0 calls.
  assert.equal(state.totalRequests, 0);
  assert.equal(state.paidFamilyPosts, 0);
});

// 3 ─────────────────────────────────────────────────────────────────────────────
test('3. Missing --expected-payer is refused before signing and before any paid POST (0 requests)', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { path: draftPath } = writeDraftFile(dir);
  const { base, state } = await startMockServer(t);
  const outPath = path.join(dir, 'r.json');

  const r = await runScript(
    ['pay', '--go', '--draft', draftPath, '--key-file', keyPath, '--base-url', base, '--rpc-url', base, '--allow-local-mock', '--out', outPath],
    { env: LIVE_ENV }
  );
  assert.notEqual(r.status, 0);
  assert.equal(r.status, 3);
  assert.equal(state.paidFamilyPosts, 0);
  assert.equal(state.totalRequests, 0, 'missing --expected-payer stops before network');

  // Wrong --expected-payer (valid format, different address) must also refuse before signing/network.
  const r2 = await runScript(
    liveMockArgs({ draftPath, keyPath, address: ATTACKER, base, outPath: path.join(dir, 'r2.json') }),
    { env: LIVE_ENV }
  );
  assert.equal(r2.status, 3);
  assert.equal(state.totalRequests, 0);
  assertKeyNowhere([r.stdout, r.stderr, r2.stdout, r2.stderr], kp, 'expected-payer refusal');
});

// 4 ─────────────────────────────────────────────────────────────────────────────
test('4. Key file 0644 permissions and symlink are refused before signing/network', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const { path: draftPath } = writeDraftFile(dir);
  const { base, state } = await startMockServer(t);

  // 0644 loose perms
  const looseKey = writeKeyFile(dir, kp, { mode: 0o644, name: 'loose.key' });
  const r1 = await runScript(liveMockArgs({ draftPath, keyPath: looseKey, address: kp.address, base, outPath: path.join(dir, 'r1.json') }), { env: LIVE_ENV });
  assert.equal(r1.status, 3);
  assert.equal(state.totalRequests, 0);

  // Symlink to a 0600 file
  const realKey = writeKeyFile(dir, kp, { mode: 0o600, name: 'real.key' });
  const linkKey = path.join(dir, 'link.key');
  fs.symlinkSync(realKey, linkKey);
  const r2 = await runScript(liveMockArgs({ draftPath, keyPath: linkKey, address: kp.address, base, outPath: path.join(dir, 'r2.json') }), { env: LIVE_ENV });
  assert.equal(r2.status, 3);
  assert.equal(state.totalRequests, 0);

  // Bad key file content (leading space / extra text) also refused
  const badContentKey = writeKeyFile(dir, kp, { name: 'badc.key', content: ' ' + kp.pk + '\n' });
  const r3 = await runScript(liveMockArgs({ draftPath, keyPath: badContentKey, address: kp.address, base, outPath: path.join(dir, 'r3.json') }), { env: LIVE_ENV });
  assert.equal(r3.status, 3);

  assert.equal(state.paidFamilyPosts, 0);
  assertKeyNowhere([r1.stdout, r1.stderr, r2.stdout, r2.stderr, r3.stdout, r3.stderr], kp, 'key file refusals');
});

// 5 ─────────────────────────────────────────────────────────────────────────────
test('5. Insufficient Base USDC balanceOf (11000000) refuses with exact message, eth_call ran, 0 paid POSTs', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { path: draftPath } = writeDraftFile(dir);
  const { base, state } = await startMockServer(t, { balanceUnits: '11000000' });
  const outPath = path.join(dir, 'receipt.json');

  const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath }), { env: LIVE_ENV });
  assert.equal(r.status, 3);
  assert.equal(state.rpcCalls >= 1, true, 'eth_call balanceOf must have run');
  assert.equal(state.lastEthCall.data.startsWith('0x70a08231'), true, 'balanceOf selector 0x70a08231 used');
  assert.equal(state.lastEthCall.data.length, 74, 'selector + 32-byte word calldata');
  assert.equal(state.lastEthCall.to.toLowerCase(), USDC.toLowerCase());
  assert.equal(state.familyPosts, 1, 'only the unpaid 402 POST ran — second (paid) family POST count is 0');
  assert.equal(state.paidFamilyPosts, 0, '0 paid POSTs when balance insufficient');
  assert.equal(state.lastPaid, null, 'nothing signed/sent');
  assert.ok((r.stdout + r.stderr).includes('Not enough USDC on Base — nothing signed, nothing sent'), 'exact refusal message');
  assertKeyNowhere([r.stdout, r.stderr], kp, 'insufficient balance');
  const { obj } = readReceipt(outPath);
  assert.equal(obj.status, 'refused');
});

// 6 ─────────────────────────────────────────────────────────────────────────────
test('6. Happy path: 1 unpaid 402 POST + 1 paid POST, EIP-3009 signer/pins verified, #v= appended, 0600 receipt, no values key', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp, { content: kp.pkBare + '\r\n' }); // bare hex + CRLF single trailing newline allowed
  const secretWords = 'my secret family words';
  const { path: draftPath } = writeDraftFile(dir, { values: secretWords, slug: 'happy-rungc-mainnet' });
  const { base, state } = await startMockServer(t, { balanceUnits: '20000000', valuesNeedle: secretWords });
  const outDir = path.join(dir, 'receipts-0700');
  const outPath = path.join(outDir, 'receipt.json');

  const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath }), { env: LIVE_ENV });
  assert.equal(r.status, 0, 'stderr: ' + r.stderr + ' stdout: ' + r.stdout);
  assert.ok(r.json, 'stdout must be valid JSON');
  assert.equal(r.json.ok, true);
  assert.equal(r.json.rung, 'C');
  assert.equal(r.json.status, 'awaiting-claim');
  assert.equal(r.json.slug, 'happy-rungc-mainnet');
  assert.equal(r.json.tx_hash, MOCK_TX);
  assert.equal(r.json.basescan_url, 'https://basescan.org/tx/' + MOCK_TX);
  assert.equal(r.json.family_url, base + '/f/happy-rungc-mainnet/');
  assert.equal(r.json.expires_in, 86400);
  assert.equal(r.json.private_bearer_link, true);

  // Server-side mock observations: exactly 1 unpaid + 1 paid; EIP-3009 signer & domain verified.
  assert.equal(state.familyPosts, 2);
  assert.equal(state.unpaidFamilyPosts, 1);
  assert.equal(state.paidFamilyPosts, 1);
  assert.equal(state.bothHeaderRequests, 0, 'never both payment headers');
  assert.equal(state.familyPostBodies[0], state.familyPostBodies[1], 'retry sends exact same JSON body');
  assert.deepEqual(state.bodyHasValuesFlags, [false, false], 'values NEVER sent in HTTP POST body');
  assert.equal(state.lastPaid.recovered.toLowerCase(), kp.address.toLowerCase(), 'recovered EIP-3009 signer == payer EOA');
  assert.equal(state.lastPaid.recoveredMatchesFrom, true);
  assert.notEqual(state.lastPaid.recoveredChain1.toLowerCase(), kp.address.toLowerCase(), 'signature domain chainId is 8453 (Base), not 1');
  assert.equal(state.lastPaid.domain8453.chainId, 8453);
  assert.equal(state.lastPaid.auth.to.toLowerCase(), PAY_TO.toLowerCase());
  assert.equal(state.lastPaid.auth.value, '12000000');
  assert.match(state.lastPaid.auth.nonce, /^0x[0-9a-fA-F]{64}$/);
  assert.equal(state.lastPaid.headerName, 'PAYMENT-SIGNATURE');
  assert.equal(state.lastPaid.x402Version, 2);
  assert.equal(state.lastPaid.network, 'eip155:8453');
  assert.equal(state.lastPaid.rawBodyHasValuesText, false);

  // claim_url without #v= from server + draft values → client appends exact #v= encodeURIComponent(values)
  assert.ok(r.json.claim_url.endsWith('#v=my%20secret%20family%20words'), 'claim_url got local #v=: ' + r.json.claim_url.split('#')[0]);
  assert.equal(r.stdout.includes(secretWords), false, 'raw standalone values must NOT appear in stdout');

  // Receipt file: mode 0600, dir 0700, no .values key, SAME JSON as stdout, private_bearer_link true.
  assert.equal(fs.statSync(outDir).mode & 0o777, 0o700, 'newly created receipt dir must be 0700');
  const { obj: receiptObj, text: receiptText } = readReceipt(outPath);
  assert.deepEqual(receiptObj, r.json, 'receipt file JSON must equal stdout JSON');
  assert.equal(receiptObj.private_bearer_link, true);
  assertKeyNowhere([r.stdout, r.stderr, receiptText], kp, 'happy path');
  assert.equal(r.stdout.includes(state.lastPaid.sigHex), false, 'EIP-3009 signature hex must never be printed');
  assert.equal(receiptText.includes(state.lastPaid.sigHex), false, 'EIP-3009 signature hex must never be in receipt');
  assert.deepEqual(state.mockErrors, []);
});

// 7 ─────────────────────────────────────────────────────────────────────────────
test('7. Tampered payTo (attacker address) in 402 refuses BEFORE paid POST with exit 3', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { path: draftPath } = writeDraftFile(dir);
  const { base, state } = await startMockServer(t, {
    tamper402: ({ a1, a2 }) => { a1.payTo = ATTACKER; a2.payTo = ATTACKER; }
  });
  const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath: path.join(dir, 'r.json') }), { env: LIVE_ENV });
  assert.equal(r.status, 3);
  assert.equal(state.paidFamilyPosts, 0, 'paid POST must never be sent on payTo tamper');
  assert.equal(state.lastPaid, null, 'must refuse before signing');
  assertKeyNowhere([r.stdout, r.stderr], kp, 'payTo tamper');
});

// 8 ─────────────────────────────────────────────────────────────────────────────
test('8. Tampered amount (12000001 and 13000000, incl. mixed maxAmountRequired) refuses BEFORE paid POST', async (t) => {
  for (const bad of ['12000001', '13000000']) {
    const dir = makeTempDir(t);
    const kp = makeKeyPair();
    const keyPath = writeKeyFile(dir, kp);
    const { path: draftPath } = writeDraftFile(dir);
    const { base, state } = await startMockServer(t, {
      tamper402: ({ a1, a2 }) => { a1.maxAmountRequired = bad; a1.amount = bad; a2.amount = bad; }
    });
    const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath: path.join(dir, 'r.json') }), { env: LIVE_ENV });
    assert.equal(r.status, 3, 'amount ' + bad + ' must exit 3');
    assert.equal(state.paidFamilyPosts, 0, 'amount ' + bad + ' paid POST count == 0');
    assert.equal(state.lastPaid, null);
  }
  // Mixed fields: amount looks right but maxAmountRequired tampered → still refuse
  const dir2 = makeTempDir(t);
  const kp2 = makeKeyPair();
  const kpPath2 = writeKeyFile(dir2, kp2);
  const { path: draftPath2 } = writeDraftFile(dir2);
  const { base: base2, state: state2 } = await startMockServer(t, {
    tamper402: ({ a1, a2 }) => { a1.maxAmountRequired = '12000001'; a1.amount = '12000000'; a2.maxAmountRequired = '12000001'; a2.amount = '12000000'; }
  });
  const r2 = await runScript(liveMockArgs({ draftPath: draftPath2, keyPath: kpPath2, address: kp2.address, base: base2, outPath: path.join(dir2, 'r.json') }), { env: LIVE_ENV });
  assert.equal(r2.status, 3);
  assert.equal(state2.paidFamilyPosts, 0);
});

// 9 ─────────────────────────────────────────────────────────────────────────────
test('9. Tampered asset or network/chainId (Ethereum mainnet 1 / eip155:1) refuses BEFORE paid POST', async (t) => {
  const cases = [
    ({ a1, a2 }) => { a1.asset = OTHER_TOKEN; a2.asset = OTHER_TOKEN; },
    ({ a1, a2 }) => { a1.network = '1'; a2.network = 'eip155:1'; },
    ({ a1, a2 }) => { a1.chainId = 1; a2.chainId = 1; }
  ];
  for (let i = 0; i < cases.length; i++) {
    const dir = makeTempDir(t);
    const kp = makeKeyPair();
    const keyPath = writeKeyFile(dir, kp);
    const { path: draftPath } = writeDraftFile(dir);
    const { base, state } = await startMockServer(t, { tamper402: cases[i] });
    const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath: path.join(dir, 'r.json') }), { env: LIVE_ENV });
    assert.notEqual(r.status, 0, 'tamper case ' + i + ' must refuse');
    assert.equal(r.status, 3);
    assert.equal(state.paidFamilyPosts, 0, 'tamper case ' + i + ' must make 0 paid POSTs');
    assert.equal(state.lastPaid, null);
  }
});

// 10 ────────────────────────────────────────────────────────────────────────────
test('10. Paid POST timeout (--timeout-ms 800 with --allow-local-mock) → exit 5 status unverified, EXACTLY ONE paid POST', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { path: draftPath } = writeDraftFile(dir);
  const { base, state } = await startMockServer(t, {
    valuesNeedle: 'x',
    onPaid: () => 'hang' // mock reads paid POST and never responds
  });
  const outPath = path.join(dir, 'timeout-receipt.json');

  const r = await runScript(
    liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath, extra: ['--timeout-ms', '800'] }),
    { env: LIVE_ENV, timeout: 20000 }
  );
  assert.equal(r.status, 5, 'must exit 5 on paid timeout: ' + r.stdout + r.stderr);
  assert.ok(r.json, 'unverified JSON must be printed to stdout');
  assert.equal(r.json.status, 'unverified');
  assert.equal(r.json.exit_code, 5);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.tx_hash, null);
  assert.ok(r.json.next_step.includes(UNVERIFIED_SUBSTR));

  assert.equal(state.paidFamilyPosts, 1, 'exactly 1 paid POST dispatched');
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(state.paidFamilyPosts, 1, 'still 1 paid POST after wait — NEVER auto-retried');

  const { obj: receiptObj } = readReceipt(outPath);
  assert.equal(receiptObj.status, 'unverified');
  assert.equal(receiptObj.exit_code, 5);
  assert.equal(receiptObj.tx_hash, null);
  assert.ok(receiptObj.next_step.includes(UNVERIFIED_SUBSTR));
  assertKeyNowhere([r.stdout, r.stderr], kp, 'timeout');
});

// 11 ────────────────────────────────────────────────────────────────────────────
test('11. Server paid POST responds 402 settle_failed retryable:true JSON → exit 3 refused (not 5), paid POST sent only once', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { path: draftPath } = writeDraftFile(dir);
  const { base, state } = await startMockServer(t, {
    onPaid: () => ({
      status: 402,
      body: { ok: false, error: 'settle_failed', message: 'Not enough USDC on Base — nothing left your wallet.', retryable: true }
    })
  });
  const outPath = path.join(dir, 'refused.json');
  const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath }), { env: LIVE_ENV });

  assert.notEqual(r.status, 0);
  assert.notEqual(r.status, 5, 'explicit 402 server refusal must NOT be exit 5 unverified');
  assert.equal(r.status, 3);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.status, 'refused');
  assert.equal(r.json.http_status, 402);
  assert.equal(r.json.code, 'settle_failed');
  assert.equal(r.json.message, 'Not enough USDC on Base — nothing left your wallet.');
  assert.equal(r.json.retryable, true);
  assert.equal(state.paidFamilyPosts, 1, 'paid POST sent only once, never retried automatically');
  assert.equal(state.familyPosts, 2, '1 unpaid 402 POST + 1 paid POST total');
  const { obj: receiptObj } = readReceipt(outPath);
  assert.equal(receiptObj.status, 'refused');
  assert.equal(receiptObj.code, 'settle_failed');
});

// 12 ────────────────────────────────────────────────────────────────────────────
test('12. Receipt/stdout hygiene: private key & values never leak even when server echoes them on 409/500/409-initial', async (t) => {
  const valuesText = 'my secret family words';

  // A) Paid POST 409 hold_mismatch with malicious message echoing private key + values
  {
    const dir = makeTempDir(t);
    const kp = makeKeyPair();
    const keyPath = writeKeyFile(dir, kp);
    const { path: draftPath } = writeDraftFile(dir, { values: valuesText });
    const { base, state } = await startMockServer(t, {
      onPaid: () => ({
        status: 409,
        body: {
          ok: false,
          error: 'hold_mismatch',
          message: `echo key=${kp.pk} bare=${kp.pkBare} words=${valuesText} enc=${encodeURIComponent(valuesText)}`,
          retryable: false
        }
      })
    });
    const outPath = path.join(dir, 'r409.json');
    const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath }), { env: LIVE_ENV });
    assert.equal(r.status, 4, '409 conflict exits 4');
    assert.equal(r.json.status, 'refused');
    assert.equal(r.json.http_status, 409);
    assert.equal(state.paidFamilyPosts, 1);
    assertKeyNowhere([r.stdout, r.stderr], kp, '409 echo stdout/stderr');
    assert.equal(r.stdout.includes(valuesText), false, 'raw values must not leak via server echo');
    assert.equal(r.stdout.includes(encodeURIComponent(valuesText)), false, 'encoded values must not leak outside claim_url');

    const { obj, text } = readReceipt(outPath);
    assert.equal('values' in obj, false);
    assertKeyNowhere([text], kp, '409 receipt');
    assert.equal(text.includes(valuesText), false);
    assert.equal(text.includes(encodeURIComponent(valuesText)), false);
    // Note: server never returned a claim_url here, so there is no claim_url field carrying #v= at all.
    assert.equal(obj.claim_url, undefined);
  }

  // B) Paid POST 500 claim_write_failed JSON with echoed key + attached receipt.tx → still exit 5 unverified, tx_hash kept, key scrubbed
  {
    const dir = makeTempDir(t);
    const kp = makeKeyPair();
    const keyPath = writeKeyFile(dir, kp);
    const { path: draftPath } = writeDraftFile(dir);
    const { base } = await startMockServer(t, {
      onPaid: () => ({
        status: 500,
        body: { ok: false, error: 'claim_write_failed', message: 'echo ' + kp.pk, receipt: { tx: MOCK_TX } }
      })
    });
    const outPath = path.join(dir, 'r500.json');
    const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath }), { env: LIVE_ENV });
    assert.equal(r.status, 5, 'HTTP 5xx after paid POST is unverified exit 5');
    assert.equal(r.json.status, 'unverified');
    assert.equal(r.json.tx_hash, MOCK_TX, 'server-attached tx hash preserved for BaseScan check');
    assert.equal(r.json.basescan_url, 'https://basescan.org/tx/' + MOCK_TX);
    assertKeyNowhere([r.stdout, r.stderr], kp, '500 echo stdout/stderr');
    const { obj, text } = readReceipt(outPath);
    assert.equal('values' in obj, false);
    assert.equal(obj.status, 'unverified');
    assertKeyNowhere([text], kp, '500 receipt');
  }

  // C) Initial unpaid POST 409 slug_taken echoing key → exit 4, 0 signatures/paid POSTs, key scrubbed
  {
    const dir = makeTempDir(t);
    const kp = makeKeyPair();
    const keyPath = writeKeyFile(dir, kp);
    const { path: draftPath } = writeDraftFile(dir);
    const { base, state } = await startMockServer(t, {
      unpaidStatus: 409,
      unpaidBody: { ok: false, error: 'slug_taken', message: 'taken ' + kp.pk }
    });
    const outPath = path.join(dir, 'init409.json');
    const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath }), { env: LIVE_ENV });
    assert.equal(r.status, 4);
    assert.equal(r.json.http_status, 409);
    assert.equal(state.paidFamilyPosts, 0);
    assert.equal(state.lastPaid, null, 'nothing signed on initial 409');
    assertKeyNowhere([r.stdout, r.stderr, fs.readFileSync(outPath, 'utf8')], kp, 'initial 409');
  }
});

// ─────────────────────────── extra hardening tests ───────────────────────────

test('13. Paid POST HTTP 503 non-JSON and socket drop → exit 5 unverified, exactly 1 paid POST each (no retry)', async (t) => {
  // A) 503 non-JSON body
  {
    const dir = makeTempDir(t);
    const kp = makeKeyPair();
    const keyPath = writeKeyFile(dir, kp);
    const { path: draftPath } = writeDraftFile(dir);
    const { base, state } = await startMockServer(t, {
      onPaid: () => ({ status: 503, rawText: 'upstream proxy blew up (not json)' })
    });
    const outPath = path.join(dir, 'r503.json');
    const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath }), { env: LIVE_ENV });
    assert.equal(r.status, 5);
    assert.equal(r.json.status, 'unverified');
    assert.equal(state.paidFamilyPosts, 1);
    readReceipt(outPath);
  }
  // B) Socket destroyed mid-response after server received paid POST
  {
    const dir = makeTempDir(t);
    const kp = makeKeyPair();
    const keyPath = writeKeyFile(dir, kp);
    const { path: draftPath } = writeDraftFile(dir);
    const { base, state } = await startMockServer(t, {
      onPaid: ({ res }) => {
        setTimeout(() => { try { res.socket.destroy(); } catch { /* ignore */ } }, 20);
        return { handled: true };
      }
    });
    const outPath = path.join(dir, 'rdrop.json');
    const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath }), { env: LIVE_ENV });
    assert.equal(r.status, 5);
    assert.equal(r.json.status, 'unverified');
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(state.paidFamilyPosts, 1, 'socket drop must NOT trigger a retry');
    readReceipt(outPath);
  }
});

test('14. Live gates are strict: missing OHANA_LIVE_YES, OHANA_MAINNET=true, LIVE=1 or --dry-run all stay dry-run (0 requests)', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { path: draftPath } = writeDraftFile(dir);
  const { base, state } = await startMockServer(t);

  const variants = [
    { go: true, env: { OHANA_MAINNET: '1', LIVE: '1' } },
    { go: true, env: { OHANA_MAINNET: 'true', OHANA_LIVE_YES: 'I_UNDERSTAND_MAINNET_SPEND' } },
    { go: true, env: { OHANA_MAINNET: '1', OHANA_LIVE_YES: 'yes' } },
    { go: false, env: { ...LIVE_ENV } },
    { go: true, env: { ...LIVE_ENV }, extra: ['--dry-run'] },
    { go: false, env: { ...LIVE_ENV, LIVE: '1' } }
  ];
  for (const v of variants) {
    const args = ['pay'];
    if (v.go) args.push('--go');
    args.push('--draft', draftPath, '--key-file', keyPath, '--base-url', base, '--allow-local-mock', ...(v.extra || []));
    const r = await runScript(args, { env: v.env });
    assert.equal(r.status, 0, 'missing gate must exit 0 dry-run: ' + JSON.stringify(v.env));
    assert.equal(r.json.mode, 'dry-run');
  }
  assert.equal(state.totalRequests, 0, 'every non-unlocked variant made ZERO network requests');
  assert.equal(state.paidFamilyPosts, 0);
});

test('15. --x402-version 1 uses X-PAYMENT only (network base, x402Version 1) and verifies EIP-3009 cleanly', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { path: draftPath } = writeDraftFile(dir, { values: 'one two three' });
  const { base, state } = await startMockServer(t);

  const r = await runScript(
    liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath: path.join(dir, 'v1.json'), extra: ['--x402-version', '1'] }),
    { env: LIVE_ENV }
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.x402_version_used, 1);
  assert.equal(r.json.header_name, 'X-PAYMENT');
  assert.equal(state.lastPaid.headerName, 'X-PAYMENT');
  assert.equal(state.lastPaid.x402Version, 1);
  assert.equal(state.lastPaid.network, 'base');
  assert.equal(state.bothHeaderRequests, 0);
  assert.equal(state.lastPaid.recovered.toLowerCase(), kp.address.toLowerCase());
  assert.ok(r.json.claim_url.endsWith('#v=' + encodeURIComponent('one two three')));
});

test('16. owner_pub mode → 201 born, claim_url null, private_bearer_link false, values not leaked or invented', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { publicKey } = generateKeyPairSync('ed25519');
  const der = publicKey.export({ format: 'der', type: 'spki' });
  const owner_pub = formatOwnerPub(new Uint8Array(der.subarray(der.length - 32)));
  const { path: draftPath } = writeDraftFile(dir, { owner_pub, values: 'private words never delivered in born mode' });
  const { base, state } = await startMockServer(t);

  const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath: path.join(dir, 'born.json') }), { env: LIVE_ENV });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.status, 'born');
  assert.equal(r.json.claim_url, null);
  assert.equal(r.json.private_bearer_link, false);
  assert.equal(r.json.family_url, base + '/f/rungc-test-family/');
  assert.equal(r.stdout.includes('private words never delivered'), false);
  const { obj } = readReceipt(path.join(dir, 'born.json'));
  assert.equal('values' in obj, false);
  assert.equal(obj.claim_url, null);
  assert.equal(state.paidFamilyPosts, 1);
});

test('17. Resilience: missing PAYMENT-REQUIRED header → v1 fallback; RPC1 500 → RPC2 succeeds; all RPCs down → refuse before signing', async (t) => {
  // A) v2 header omitted → clean fallback to v1 X-PAYMENT from body.accepts
  {
    const dir = makeTempDir(t);
    const kp = makeKeyPair();
    const keyPath = writeKeyFile(dir, kp);
    const { path: draftPath } = writeDraftFile(dir);
    const { base, state } = await startMockServer(t, { omitPaymentRequiredHeader: true });
    const r = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath: path.join(dir, 'a.json') }), { env: LIVE_ENV });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.json.x402_version_used, 1);
    assert.equal(state.bothHeaderRequests, 0);
    assert.equal(state.paidFamilyPosts, 1);
  }

  // B) First RPC returns 500, second RPC returns balance → succeeds (cross-check on >=1 working RPC)
  {
    const dir = makeTempDir(t);
    const kp = makeKeyPair();
    const keyPath = writeKeyFile(dir, kp);
    const { path: draftPath } = writeDraftFile(dir);
    const { base, state } = await startMockServer(t, { rpcFailPaths: ['/rpc1'] });
    const outPath = path.join(dir, 'b.json');
    const args = liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath });
    // Replace single --rpc-url with two URLs (paths /rpc1 and /rpc2)
    const idx = args.indexOf('--rpc-url');
    args[idx + 1] = base + '/rpc1,' + base + '/rpc2';
    const r = await runScript(args, { env: LIVE_ENV });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(state.rpcPaths, ['/rpc1', '/rpc2']);
    assert.equal(state.paidFamilyPosts, 1);
  }

  // C) All RPCs fail → refuse exit 3 BEFORE signing and BEFORE paid POST
  {
    const dir = makeTempDir(t);
    const kp = makeKeyPair();
    const keyPath = writeKeyFile(dir, kp);
    const { path: draftPath } = writeDraftFile(dir);
    const { base, state } = await startMockServer(t, { rpcAllFail: true });
    const args = liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath: path.join(dir, 'c.json') });
    const idx = args.indexOf('--rpc-url');
    args[idx + 1] = base + '/rpc1,' + base + '/rpc2';
    const r = await runScript(args, { env: LIVE_ENV });
    assert.equal(r.status, 3);
    assert.equal(state.paidFamilyPosts, 0);
    assert.equal(state.lastPaid, null, 'nothing signed when all RPCs fail');
  }
});

test('18. Secret-bearing CLI flags, key-shaped argv values, oversize header & nested draft are refused without leaking', async (t) => {
  const dir = makeTempDir(t);
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { path: draftPath } = writeDraftFile(dir);
  const { base, state } = await startMockServer(t);

  const cliAttacks = [
    ['pay', '--draft', draftPath, '--private-key', kp.pk],
    ['pay', '--draft', draftPath, '--key=' + kp.pkBare],
    ['pay', '--draft', draftPath, '--key-file', kp.pk], // key hex passed in place of file path
    ['pay', '--draft', draftPath, kp.pkBare] // bare hex positional
  ];
  for (const args of cliAttacks) {
    const r = await runScript(args, { env: LIVE_ENV });
    assert.equal(r.status, 3, 'key-shaped/secret CLI arg must exit 3');
    assertKeyNowhere([r.stdout, r.stderr], kp, 'CLI secret refusal');
  }

  // Nested `draft` key in JSON file → usage exit 2 (server expects flat body)
  const nestedPath = path.join(dir, 'nested.json');
  fs.writeFileSync(nestedPath, JSON.stringify({ draft: { name: 'Nested', agents: [{ name: 'A' }] } }), { mode: 0o600 });
  const rn = await runScript(['pay', '--draft', nestedPath], { env: LIVE_ENV });
  assert.equal(rn.status, 2);

  // Oversize PAYMENT-REQUIRED header (>64 KB) → refused BEFORE decode/signing/paid POST.
  // (Either undici's own HTTP header cap rejects fetch transport → exit 2, or our 64 KB pre-decode cap → exit 3; both 0 paid POSTs.)
  const { base: base2, state: state2 } = await startMockServer(t, { oversizePaymentRequiredHeader: true });
  const ro = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base: base2, outPath: path.join(dir, 'ov.json') }), { env: LIVE_ENV });
  assert.ok(ro.status === 2 || ro.status === 3, 'oversize header must exit 2 or 3, got ' + ro.status);
  assert.equal(state2.paidFamilyPosts, 0);
  assert.equal(state2.lastPaid, null);

  assert.equal(state.totalRequests, 0, 'CLI attacks never reached mock network');
  assert.equal(state.paidFamilyPosts, 0);

  // Direct unit checks on 64 KB pre-decode cap + v2 pin validator
  const smallB64 = Buffer.from(JSON.stringify({ x402Version: 2, ok: 1 }), 'utf8').toString('base64');
  assert.equal(fromBase64JsonSafe(smallB64)?.x402Version, 2);
  assert.equal(fromBase64JsonSafe('A'.repeat(65_536)), null, '>64 KB header rejected before decode');
  assert.equal(fromBase64JsonSafe('!!!not-base64!!!'), null, 'invalid base64 rejected');
  assert.doesNotThrow(() => assertMainnetRequirementPins(
    {
      scheme: 'exact', network: 'eip155:8453', amount: '12000000', asset: USDC, payTo: PAY_TO, maxTimeoutSeconds: 300,
      extra: { name: 'USD Coin', version: '2', hold: { slug: 'abc', bind: 'a'.repeat(64), expires_in: 600 } }
    },
    { useV2: true, expectedSlug: 'abc', body402: {} }
  ));
  assert.throws(() => assertMainnetRequirementPins(
    {
      scheme: 'exact', network: 'eip155:8453', amount: '12000000', maxAmountRequired: '13000000', asset: USDC, payTo: PAY_TO, maxTimeoutSeconds: 300,
      extra: { name: 'USD Coin', version: '2', hold: { slug: 'abc' } }
    },
    { useV2: true, expectedSlug: 'abc', body402: {} }
  ), /13000000 is not|exact 12000000/);
});

test('19. lang pass-through: client never restricts lang locally to en/th (e.g. zh passes dry-run; server decides on 400)', async (t) => {
  const dir = makeTempDir(t);
  // zh draft with explicit ASCII slug (Chinese display name slugifies to '' — slug supplied explicitly)
  const { path: draftPath } = writeDraftFile(dir, {
    name: '林家 Agent 家族',
    slug: 'lin-family-zh',
    lang: 'zh',
    values: undefined
  });

  // Dry-run passes zh locally with 0 network requests
  const dry = await runScript(['quote', '--draft', draftPath]);
  assert.equal(dry.status, 0, 'zh must pass client dry-run validator: ' + dry.stderr);
  assert.equal(dry.json.mode, 'dry-run');
  assert.equal(dry.json.slug, 'lin-family-zh');

  // On current 5a50e8d server semantics (lang en/th only), server 400 bad_lang on FIRST unpaid POST → exit 2, 0 paid POST, 0 signature.
  const kp = makeKeyPair();
  const keyPath = writeKeyFile(dir, kp);
  const { base, state } = await startMockServer(t, {
    unpaidStatus: 400,
    unpaidBody: { ok: false, error: 'bad_lang', message: 'Language must be en or th.' }
  });
  const live = await runScript(liveMockArgs({ draftPath, keyPath, address: kp.address, base, outPath: path.join(dir, 'zh.json') }), { env: LIVE_ENV });
  assert.equal(live.status, 2);
  assert.equal(live.json.http_status, 400);
  assert.equal(live.json.code, 'bad_lang');
  assert.equal(state.paidFamilyPosts, 0);
  assert.equal(state.lastPaid, null);
});
