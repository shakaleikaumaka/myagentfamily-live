// SPDX-License-Identifier: GPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getPaymentConfig,
  makeAccepts,
  makeV2Requirement,
  settleAuthorization,
  verifyPlainTransfer
} from '../src/pay.mjs';
import { computeOwnerBind, plainTransferMessage, formatOwnerPub, bytesToHex } from '../src/shared.mjs';

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAY_TO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
const FROM_ADDR = '0x1111111111111111111111111111111111111111';
const TX = '0x' + 'cd'.repeat(32);
const SIG = '0x' + 'ab'.repeat(65);

function makeFakeKV() {
  const store = new Map();
  return {
    store,
    async get(key) {
      const r = store.get(key);
      if (!r) return null;
      if (r.expAt !== null && Date.now() >= r.expAt) { store.delete(key); return null; }
      return r.value;
    },
    async put(key, value, opts) {
      const ttl = opts && opts.expirationTtl;
      store.set(key, { value: String(value), expAt: ttl ? Date.now() + ttl * 1000 : null });
    },
    async delete(key) { store.delete(key); }
  };
}

function baseEnv(extra = {}) {
  return {
    FAMILIES: makeFakeKV(),
    ALLOW_LOCAL_FACILITATOR: '1',
    PAYAI_URL: 'http://facilitator.local',
    BASE_RPC: 'http://rpc.local',
    RPC_POLL_MS: '15',
    RPC_MAX_WAIT_MS: '60',
    ...extra
  };
}

function pad32Addr(addr) {
  return '0x' + '0'.repeat(24) + addr.replace(/^0x/, '').toLowerCase();
}

function transferLog({ token = USDC, from = FROM_ADDR, to = PAY_TO, units = '12000000' } = {}) {
  return {
    address: token,
    topics: [TRANSFER_TOPIC, pad32Addr(from), pad32Addr(to)],
    data: '0x' + BigInt(units).toString(16).padStart(64, '0')
  };
}

function rpcOk(id, result) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

// Installs globalThis.fetch mock; ALWAYS restore via returned restore() in finally.
function installFetchMock(handler) {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    let bodyJson = null;
    try { bodyJson = opts && opts.body ? JSON.parse(opts.body) : null; } catch { bodyJson = null; }
    const rec = { url: u, method: opts.method || 'GET', body: bodyJson };
    calls.push(rec);
    return handler(rec, calls);
  };
  return {
    calls,
    restore() { globalThis.fetch = orig; }
  };
}

function stdRpcHandler({ receipt, blockTimestamp } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const defaultReceipt = receipt || {
    status: '0x1',
    from: FROM_ADDR,
    blockNumber: '0x100',
    logs: [transferLog()]
  };
  const ts = blockTimestamp !== undefined ? blockTimestamp : nowSec - 30;
  return (call) => {
    const m = call.body?.method;
    if (m === 'eth_getTransactionReceipt') {
      const r = typeof defaultReceipt === 'function' ? defaultReceipt(call) : defaultReceipt;
      return rpcOk(call.body.id, r);
    }
    if (m === 'eth_getBlockByNumber') {
      return rpcOk(call.body.id, { number: '0x100', timestamp: '0x' + ts.toString(16), transactions: [] });
    }
    return rpcOk(call.body.id, null);
  };
}

async function validAuth(env, draft, ownerPub, over = {}) {
  const now = Math.floor(Date.now() / 1000);
  const bind = await computeOwnerBind(draft, ownerPub);
  return {
    from: FROM_ADDR,
    to: getPaymentConfig(env).pay_to,
    value: '12000000',
    validAfter: String(now - 30),
    validBefore: String(now + 300),
    nonce: '0x' + bind,
    ...over
  };
}

function sampleDraft(over = {}) {
  return {
    slug: 'kai-family',
    name: 'Kai Family',
    lang: 'en',
    agents: [{ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door-steward', home: 'muse' }],
    ...over
  };
}

async function makeOwner() {
  const kp = await globalThis.crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const owner_pub = formatOwnerPub(new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', kp.publicKey)));
  const sign = async (msg) => bytesToHex(new Uint8Array(await globalThis.crypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, new TextEncoder().encode(msg))));
  return { owner_pub, sign };
}

test('getPaymentConfig defaults, kill switch variants and TESTNET_MODE gating', () => {
  const cfg = getPaymentConfig({});
  assert.equal(cfg.price_usd, 12);
  assert.equal(cfg.period, 'once');
  assert.equal(cfg.period_days, 30);
  assert.equal(cfg.price_units, '12000000');
  assert.equal(cfg.pay_to, PAY_TO);
  assert.equal(cfg.pay_to_label, 'osoartist.eth');
  assert.equal(cfg.chain_id, 8453);
  assert.equal(cfg.asset, USDC);
  assert.equal(cfg.network_v1, 'base');
  assert.equal(cfg.network_caip2, 'eip155:8453');
  assert.deepEqual(cfg.eip712, { name: 'USD Coin', version: '2' });
  assert.equal(cfg.paused, false);
  assert.equal(cfg.facilitator, 'https://facilitator.payai.network');

  for (const v of ['1', 'true', true, 'yes', 'on']) assert.equal(getPaymentConfig({ FAMILY_PAUSED: v }).paused, true, String(v));
  for (const v of ['0', 'false', 'FALSE', '', undefined, null, false]) assert.equal(getPaymentConfig({ FAMILY_PAUSED: v }).paused, false, String(v));

  // TEST_* ignored unless TESTNET_MODE === '1'
  const ignored = getPaymentConfig({ TEST_PAY_TO: FROM_ADDR, TEST_CHAIN_ID: '1', TEST_ASSET: FROM_ADDR, TESTNET_MODE: '0' });
  assert.equal(ignored.pay_to, PAY_TO);
  assert.equal(ignored.chain_id, 8453);
  assert.equal(ignored.asset, USDC);

  const testnet = getPaymentConfig({ TESTNET_MODE: '1' });
  assert.equal(testnet.chain_id, 84532);
  assert.equal(testnet.network_v1, 'base-sepolia');
  assert.equal(testnet.network_caip2, 'eip155:84532');
  assert.equal(testnet.asset, '0x036CbD53842c5426634e7929541eC2318f3dCF7e');
  assert.equal(testnet.pay_to, PAY_TO); // TEST_PAY_TO unset -> falls back to plan.pay_to
  assert.equal(testnet.price_units, '12000000');

  const testnetCustom = getPaymentConfig({ TESTNET_MODE: '1', TEST_PAY_TO: FROM_ADDR, TEST_CHAIN_ID: '84532', TEST_ASSET: FROM_ADDR });
  assert.equal(testnetCustom.pay_to, FROM_ADDR);
  assert.equal(testnetCustom.asset, FROM_ADDR);

  // PAYAI_URL only honoured with ALLOW_LOCAL_FACILITATOR === '1'
  assert.equal(getPaymentConfig({ PAYAI_URL: 'http://evil.local' }).facilitator, 'https://facilitator.payai.network');
  assert.equal(getPaymentConfig({ ALLOW_LOCAL_FACILITATOR: '1', PAYAI_URL: 'http://127.0.0.1:9999/fac/' }).facilitator, 'http://127.0.0.1:9999/fac');
});

test('makeAccepts and makeV2Requirement match exact INTERFACES §4b shapes', () => {
  const env = baseEnv();
  const url = 'https://myagentfamily.com/api/v1/families';
  const a = makeAccepts(env, url);
  assert.equal(a.length, 1);
  assert.deepEqual(a[0], {
    scheme: 'exact',
    network: 'base',
    maxAmountRequired: '12000000',
    amount: '12000000',
    asset: USDC,
    payTo: PAY_TO,
    maxTimeoutSeconds: 300,
    extra: { name: 'USD Coin', version: '2' },
    resource: url,
    description: 'Open a My Agent Family ($12 once)',
    mimeType: 'application/json'
  });
  const v2 = makeV2Requirement(env, url);
  assert.deepEqual(v2, {
    scheme: 'exact',
    network: 'eip155:8453',
    amount: '12000000',
    asset: USDC,
    payTo: PAY_TO,
    maxTimeoutSeconds: 300,
    extra: { name: 'USD Coin', version: '2' },
    resource: url,
    description: 'Open a My Agent Family ($12 once)',
    mimeType: 'application/json'
  });
});

test('every settleAuthorization pin refusal calls facilitator ZERO times and touches zero nonces', async () => {
  const owner = await makeOwner();
  const env = baseEnv();
  const draft = sampleDraft();
  const base = await validAuth(env, draft, owner.owner_pub);

  const cases = [
    { name: 'paused', env: { ...baseEnv(), FAMILY_PAUSED: '1' }, auth: base, want: 'paused' },
    { name: 'wrong to', env, auth: { ...base, to: '0x2222222222222222222222222222222222222222' }, want: 'pin_to' },
    { name: 'missing to', env, auth: { ...base, to: undefined }, want: 'pin_to' },
    { name: 'amount -1 unit', env, auth: { ...base, value: '11999999' }, want: 'pin_amount' },
    { name: 'amount +1 unit', env, auth: { ...base, value: '12000001' }, want: 'pin_amount' },
    { name: 'amount non-numeric', env, auth: { ...base, value: 'twelve' }, want: 'bad_value' },
    { name: 'amount empty', env, auth: { ...base, value: '' }, want: 'bad_value' },
    { name: 'validBefore too far (+700)', env, auth: { ...base, validBefore: String(Math.floor(Date.now() / 1000) + 700) }, want: 'validity_window' },
    { name: 'validBefore too close (+5)', env, auth: { ...base, validBefore: String(Math.floor(Date.now() / 1000) + 5) }, want: 'validity_window' },
    { name: 'validBefore expired', env, auth: { ...base, validBefore: String(Math.floor(Date.now() / 1000) - 10) }, want: 'validity_window' },
    { name: 'validAfter future', env, auth: { ...base, validAfter: String(Math.floor(Date.now() / 1000) + 60) }, want: 'not_yet_valid' },
    { name: 'bad signature hex', env, auth: base, sig: '0x1234', want: 'bad_signature' },
    { name: 'wrong signature length (64B)', env, auth: base, sig: '0x' + 'ab'.repeat(64), want: 'bad_signature' },
    { name: 'bad nonce format', env, auth: { ...base, nonce: '0x1234' }, want: 'bad_authorization' },
    { name: 'wrong chainId field', env, auth: { ...base, chainId: 1 }, want: 'pin_chain' },
    { name: 'wrong asset field', env, auth: { ...base, asset: '0x0000000000000000000000000000000000000001' }, want: 'pin_asset' },
    { name: 'wrong network field', env, auth: { ...base, network: 'mainnet' }, want: 'pin_chain' }
  ];

  for (const c of cases) {
    const m = installFetchMock(() => { throw new Error('facilitator must NOT be called for ' + c.name); });
    try {
      const res = await settleAuthorization(c.env, { authorization: c.auth, signature: c.sig || SIG });
      assert.equal(res.ok, false, c.name + ' should fail');
      assert.equal(res.error, c.want, c.name + ' error code (got ' + JSON.stringify(res) + ')');
      assert.equal(typeof res.message, 'string');
      assert.equal(res.message.length > 5, true);
      assert.equal(m.calls.length, 0, c.name + ': zero network calls expected, got ' + m.calls.length);
      assert.equal(c.env.FAMILIES.store.size, 0, c.name + ': no KV nonce marker written on pin refusal');
    } finally {
      m.restore();
    }
  }
});

test('settleAuthorization happy path v1 and v2, exact facilitator body and replay_nonce refusal', async () => {
  for (const x402Version of [1, 2]) {
    const env = baseEnv();
    const owner = await makeOwner();
    const draft = sampleDraft({ slug: 'pay-v' + x402Version });
    const auth = await validAuth(env, draft, owner.owner_pub);
    const m = installFetchMock((call) => {
      if (call.url.endsWith('/verify')) return new Response(JSON.stringify({ isValid: true }), { status: 200 });
      if (call.url.endsWith('/settle')) return new Response(JSON.stringify({ success: true, transaction: TX }), { status: 200 });
      return stdRpcHandler()(call);
    });
    try {
      const res = await settleAuthorization(env, { authorization: auth, signature: SIG, x402Version });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.txHash, TX);
      assert.equal(res.payer, FROM_ADDR);
      assert.equal(res.receiptSummary.rail, 'x402-eip3009');
      assert.equal(res.receiptSummary.network, 'base');
      assert.equal(res.receiptSummary.units, '12000000');
      assert.equal(res.receiptSummary.pay_to, PAY_TO);
      assert.equal(res.receiptSummary.payer, FROM_ADDR);
      assert.equal(res.receiptSummary.tx, TX);

      const verifyCalls = m.calls.filter((c) => c.url.endsWith('/verify'));
      const settleCalls = m.calls.filter((c) => c.url.endsWith('/settle'));
      assert.equal(verifyCalls.length, 1);
      assert.equal(settleCalls.length, 1);
      const body = verifyCalls[0].body;
      assert.equal(body.x402Version, x402Version);
      assert.equal(body.paymentPayload.x402Version, x402Version);
      assert.equal(body.paymentPayload.scheme, 'exact');
      assert.equal(body.paymentPayload.network, x402Version === 2 ? 'eip155:8453' : 'base');
      assert.deepEqual(body.paymentPayload.payload, { signature: SIG, authorization: auth });
      assert.equal(body.paymentRequirements.maxAmountRequired, '12000000');
      assert.equal(body.paymentRequirements.payTo, PAY_TO);
      assert.equal(body.paymentRequirements.asset, USDC);
      if (x402Version === 2) assert.equal(body.paymentRequirements.amount, '12000000');
      assert.deepEqual(settleCalls[0].body, body);

      // Replay same nonce refused, never reaches /verify or /settle again
      const replay = await settleAuthorization(env, { authorization: auth, signature: SIG, x402Version });
      assert.equal(replay.ok, false);
      assert.equal(replay.error, 'replay_nonce');
      assert.equal(replay.message, 'This payment signature was already used. Nothing left your wallet.');
      assert.equal(m.calls.filter((c) => c.url.endsWith('/verify')).length, 1);
      assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, 1);
    } finally {
      m.restore();
    }
  }
});

test('on-chain ground truth check overrides lying facilitator (reverted, wrong token, wrong to, wrong sum, 2-RPC contradiction)', async () => {
  const scenarios = [
    {
      name: 'reverted on-chain',
      env: baseEnv(),
      receipt: { status: '0x0', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog()] }
    },
    {
      name: 'wrong token contract log',
      env: baseEnv(),
      receipt: { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog({ token: '0x9999999999999999999999999999999999999999' })] }
    },
    {
      name: 'transfer to attacker not pay_to',
      env: baseEnv(),
      receipt: { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog({ to: '0x2222222222222222222222222222222222222222' })] }
    },
    {
      name: 'partial amount only',
      env: baseEnv(),
      receipt: { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog({ units: '6000000' })] }
    },
    {
      name: 'transfer from someone else for eip3009',
      env: baseEnv(),
      receipt: { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog({ from: '0x3333333333333333333333333333333333333333' })] }
    },
    {
      name: '2-RPC contradiction: one match + one status 0x0',
      env: baseEnv({ ALLOW_LOCAL_FACILITATOR: undefined, BASE_RPC: undefined, PAYAI_URL: undefined }),
      customFetch: (call) => {
        if (call.url.includes('mainnet.base.org')) {
          if (call.body.method === 'eth_getTransactionReceipt') return rpcOk(call.body.id, { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog()] });
        } else if (call.url.includes('publicnode.com')) {
          if (call.body.method === 'eth_getTransactionReceipt') return rpcOk(call.body.id, { status: '0x0', from: FROM_ADDR, blockNumber: '0x100', logs: [] });
        }
        if (call.url.endsWith('/verify')) return new Response(JSON.stringify({ isValid: true }), { status: 200 });
        if (call.url.endsWith('/settle')) return new Response(JSON.stringify({ success: true, transaction: TX }), { status: 200 });
        return rpcOk(call.body?.id || 1, null);
      }
    }
  ];

  for (const s of scenarios) {
    const owner = await makeOwner();
    const auth = await validAuth(s.env, sampleDraft(), owner.owner_pub);
    const m = installFetchMock(s.customFetch || ((call) => {
      if (call.url.endsWith('/verify')) return new Response(JSON.stringify({ isValid: true }), { status: 200 });
      if (call.url.endsWith('/settle')) return new Response(JSON.stringify({ success: true, transaction: TX }), { status: 200 });
      return stdRpcHandler({ receipt: s.receipt })(call);
    }));
    try {
      const res = await settleAuthorization(s.env, { authorization: auth, signature: SIG });
      assert.equal(res.ok, false, s.name + ' must not pass ground truth');
      assert.equal(res.error, 'unverified_onchain', s.name);
    } finally {
      m.restore();
    }
  }

  // Positive non-local 2-RPC: one exact match + one lagging null (not contradictory 0x0) -> accepted
  const env = baseEnv({ ALLOW_LOCAL_FACILITATOR: undefined, BASE_RPC: undefined, PAYAI_URL: undefined });
  const owner = await makeOwner();
  const auth = await validAuth(env, sampleDraft(), owner.owner_pub);
  const m = installFetchMock((call) => {
    if (call.url.endsWith('/verify')) return new Response(JSON.stringify({ isValid: true }), { status: 200 });
    if (call.url.endsWith('/settle')) return new Response(JSON.stringify({ success: true, transaction: TX }), { status: 200 });
    if (call.body?.method === 'eth_getTransactionReceipt') {
      if (call.url.includes('mainnet.base.org')) return rpcOk(call.body.id, { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog()] });
      return rpcOk(call.body.id, null);
    }
    return rpcOk(call.body?.id || 1, null);
  });
  try {
    const res = await settleAuthorization(env, { authorization: auth, signature: SIG });
    assert.equal(res.ok, true, JSON.stringify(res));
  } finally {
    m.restore();
  }
});

test('facilitator verify/settle failure taxonomy and nonce marker retention rules', async () => {
  const owner = await makeOwner();

  // 1. Explicit insufficient funds -> insufficient_funds, /settle never called, nonce released so retry after funding works
  {
    const env = baseEnv();
    const auth = await validAuth(env, sampleDraft(), owner.owner_pub);
    let funded = false;
    const m = installFetchMock((call) => {
      if (call.url.endsWith('/verify')) {
        return new Response(JSON.stringify(funded ? { isValid: true } : { isValid: false, invalidReason: 'insufficient balance' }), { status: 200 });
      }
      if (call.url.endsWith('/settle')) return new Response(JSON.stringify({ success: true, transaction: TX }), { status: 200 });
      return stdRpcHandler()(call);
    });
    try {
      const r1 = await settleAuthorization(env, { authorization: auth, signature: SIG });
      assert.equal(r1.ok, false);
      assert.equal(r1.error, 'insufficient_funds');
      assert.equal(r1.message, 'Not enough USDC on Base — nothing left your wallet.');
      assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, 0, 'settle never called after verify false');
      funded = true;
      const r2 = await settleAuthorization(env, { authorization: auth, signature: SIG });
      assert.equal(r2.ok, true, 'explicit verify:false released nonce so funded retry works: ' + JSON.stringify(r2));
    } finally { m.restore(); }
  }

  // 2. PA-12: /verify 5xx or network throw -> verify_failed, /settle NEVER called, nonce marker RELEASED so exact retry works
  for (const mode of ['http500', 'throw']) {
    const env = baseEnv();
    const auth = await validAuth(env, sampleDraft(), owner.owner_pub);
    let verifyDown = true;
    const m = installFetchMock((call) => {
      if (call.url.endsWith('/verify')) {
        if (verifyDown) {
          if (mode === 'throw') throw new Error('connection refused');
          return new Response('upstream down', { status: 500 });
        }
        return new Response(JSON.stringify({ isValid: true }), { status: 200 });
      }
      if (call.url.endsWith('/settle')) return new Response(JSON.stringify({ success: true, transaction: TX }), { status: 200 });
      return stdRpcHandler()(call);
    });
    try {
      const r1 = await settleAuthorization(env, { authorization: auth, signature: SIG });
      assert.equal(r1.ok, false);
      assert.equal(r1.error, 'verify_failed');
      assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, 0, 'settle never called after verify failure');
      assert.equal([...env.FAMILIES.store.keys()].some((k) => k.startsWith('nonce:')), false, mode + ': nonce marker released on verify failure');
      verifyDown = false;
      const r2 = await settleAuthorization(env, { authorization: auth, signature: SIG });
      assert.equal(r2.ok, true, mode + ': immediate exact retry after facilitator recovery succeeds (no false replay_nonce)');
      assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, 1);
    } finally { m.restore(); }
  }

  // 3. /settle explicit success:false with no tx -> clean failure + marker released
  {
    const env = baseEnv();
    const auth = await validAuth(env, sampleDraft(), owner.owner_pub);
    let attempt = 0;
    const m = installFetchMock((call) => {
      if (call.url.endsWith('/verify')) return new Response(JSON.stringify({ isValid: true }), { status: 200 });
      if (call.url.endsWith('/settle')) {
        attempt++;
        return new Response(JSON.stringify(attempt === 1 ? { success: false, errorReason: 'temporary nonce queue' } : { success: true, transaction: TX }), { status: 200 });
      }
      return stdRpcHandler()(call);
    });
    try {
      const r1 = await settleAuthorization(env, { authorization: auth, signature: SIG });
      assert.equal(r1.ok, false);
      assert.equal(r1.error, 'settle_failed');
      assert.equal(r1.error === 'settle_unknown', false);
      const r2 = await settleAuthorization(env, { authorization: auth, signature: SIG });
      assert.equal(r2.ok, true, 'explicit success:false released marker: ' + JSON.stringify(r2));
    } finally { m.restore(); }
  }

  // 4. /settle network drop / non-JSON after settle started -> settle_unknown, never resubmitted, nonce KEPT
  for (const mode of ['throw', 'html502', 'badtx']) {
    const env = baseEnv();
    const auth = await validAuth(env, sampleDraft(), owner.owner_pub);
    const m = installFetchMock((call) => {
      if (call.url.endsWith('/verify')) return new Response(JSON.stringify({ isValid: true }), { status: 200 });
      if (call.url.endsWith('/settle')) {
        if (mode === 'throw') throw new Error('socket hang up');
        if (mode === 'html502') return new Response('<html>Bad Gateway</html>', { status: 502 });
        return new Response(JSON.stringify({ success: true, transaction: '0xshort' }), { status: 200 });
      }
      return stdRpcHandler()(call);
    });
    try {
      const r1 = await settleAuthorization(env, { authorization: auth, signature: SIG });
      assert.equal(r1.ok, false, mode);
      assert.equal(r1.error, 'settle_unknown', mode);
      assert.equal(r1.message, '⏳ Payment may still be settling — check your wallet or BaseScan before trying again. Nothing new was sent.');
      assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, 1, mode + ': /settle called exactly once, no blind resubmit');
      const r2 = await settleAuthorization(env, { authorization: auth, signature: SIG });
      assert.equal(r2.error, 'replay_nonce', mode + ': marker kept on settle_unknown');
      assert.equal(m.calls.filter((c) => c.url.endsWith('/settle')).length, 1);
    } finally { m.restore(); }
  }
});

test('verifyPlainTransfer: happy path, pins before RPC, owner sig, on-chain checks, replay, old block, retry after propagation', async () => {
  const owner = await makeOwner();
  const draft = sampleDraft({ slug: 'plain-fam' });
  const bind = await computeOwnerBind(draft, owner.owner_pub);
  const goodSig = await owner.sign(plainTransferMessage(draft.slug, bind, TX));

  // Happy path
  {
    const env = baseEnv();
    const m = installFetchMock((call) => stdRpcHandler()(call));
    try {
      const res = await verifyPlainTransfer(env, { txHash: TX, draft, owner_pub: owner.owner_pub, signature: goodSig });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.txHash, TX);
      assert.equal(res.receiptSummary.rail, 'plain-transfer');
      assert.equal(res.receiptSummary.units, '12000000');
      assert.equal(res.receiptSummary.pay_to, PAY_TO);
      assert.equal(res.receiptSummary.network, 'base');
      assert.equal(typeof res.payer, 'string');

      // Second submission of same tx for another draft/slug with fresh valid owner signature -> replay_tx
      const draft2 = sampleDraft({ slug: 'plain-fam-two' });
      const bind2 = await computeOwnerBind(draft2, owner.owner_pub);
      const sig2 = await owner.sign(plainTransferMessage(draft2.slug, bind2, TX));
      const rep = await verifyPlainTransfer(env, { txHash: TX, draft: draft2, owner_pub: owner.owner_pub, signature: sig2 });
      assert.equal(rep.ok, false);
      assert.equal(rep.error, 'replay_tx');
    } finally { m.restore(); }
  }

  // Bad inputs & wrong owner sig never touch RPC
  {
    const env = baseEnv();
    const m = installFetchMock((call) => stdRpcHandler()(call));
    try {
      const r1 = await verifyPlainTransfer(env, { txHash: '0x123', draft, owner_pub: owner.owner_pub, signature: goodSig });
      assert.equal(r1.error, 'bad_tx_hash');
      const r2 = await verifyPlainTransfer(env, { txHash: TX, draft, owner_pub: 'bad', signature: goodSig });
      assert.equal(r2.error, 'bad_owner_pub');
      const wrongSig = await owner.sign('wrong message');
      const r3 = await verifyPlainTransfer(env, { txHash: TX, draft, owner_pub: owner.owner_pub, signature: wrongSig });
      assert.equal(r3.error, 'bad_owner_sig');
      // Signature for a DIFFERENT txHash cannot be reused for TX
      const otherTx = '0x' + 'ee'.repeat(32);
      const sigOther = await owner.sign(plainTransferMessage(draft.slug, bind, otherTx));
      const r4 = await verifyPlainTransfer(env, { txHash: TX, draft, owner_pub: owner.owner_pub, signature: sigOther });
      assert.equal(r4.error, 'bad_owner_sig');
      assert.equal(m.calls.length, 0, 'no RPC calls before owner signature and format checks pass');
      assert.equal(env.FAMILIES.store.size, 0, 'no nonce markers consumed on bad sig/format');
    } finally { m.restore(); }
  }

  // On-chain negative cases
  const nowSec = Math.floor(Date.now() / 1000);
  const onchainCases = [
    { name: 'reverted', want: 'tx_reverted', receipt: { status: '0x0', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog()] } },
    { name: 'wrong amount 11 USDC', want: 'pin_amount', receipt: { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog({ units: '11000000' })] } },
    { name: 'over amount 13 USDC refused too (exact pin)', want: 'pin_amount', receipt: { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog({ units: '13000000' })] } },
    { name: 'to wrong address', want: 'transfer_not_found', receipt: { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog({ to: '0x4444444444444444444444444444444444444444' })] } },
    { name: 'fake token', want: 'transfer_not_found', receipt: { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog({ token: FROM_ADDR })] } },
    { name: 'old block > 1h', want: 'tx_too_old', receipt: { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog()] }, ts: nowSec - 3601 }
  ];
  for (const c of onchainCases) {
    const env = baseEnv();
    const m = installFetchMock((call) => stdRpcHandler({ receipt: c.receipt, blockTimestamp: c.ts })(call));
    try {
      const r = await verifyPlainTransfer(env, { txHash: TX, draft, owner_pub: owner.owner_pub, signature: goodSig });
      assert.equal(r.ok, false, c.name);
      assert.equal(r.error, c.want, c.name + ': ' + JSON.stringify(r));
    } finally { m.restore(); }
  }

  // Not-yet-propagated tx -> unverified_onchain, marker released so later retry succeeds
  {
    const env = baseEnv({ RPC_POLL_MS: '10', RPC_MAX_WAIT_MS: '35' });
    let visible = false;
    const m = installFetchMock((call) => stdRpcHandler({ receipt: () => (visible ? { status: '0x1', from: FROM_ADDR, blockNumber: '0x100', logs: [transferLog()] } : null) })(call));
    try {
      const r1 = await verifyPlainTransfer(env, { txHash: TX, draft, owner_pub: owner.owner_pub, signature: goodSig });
      assert.equal(r1.ok, false);
      assert.equal(r1.error, 'unverified_onchain');
      visible = true;
      const r2 = await verifyPlainTransfer(env, { txHash: TX, draft, owner_pub: owner.owner_pub, signature: goodSig });
      assert.equal(r2.ok, true, 'retry once mined succeeds: ' + JSON.stringify(r2));
    } finally { m.restore(); }
  }

  // Router-paid transfer where log `from` != receipt.from still accepted via total-to-pay_to exact sum rule
  {
    const env = baseEnv();
    const router = '0x5555555555555555555555555555555555555555';
    const m = installFetchMock((call) => stdRpcHandler({ receipt: { status: '0x1', from: router, blockNumber: '0x100', logs: [transferLog({ from: router, to: PAY_TO })] } })(call));
    try {
      const r = await verifyPlainTransfer(env, { txHash: TX, draft, owner_pub: owner.owner_pub, signature: goodSig });
      assert.equal(r.ok, true, JSON.stringify(r));
    } finally { m.restore(); }
  }

  // Paused kills plain transfer too before fetch
  {
    const env = baseEnv({ FAMILY_PAUSED: 'true' });
    const m = installFetchMock(() => { throw new Error('must not fetch when paused'); });
    try {
      const r = await verifyPlainTransfer(env, { txHash: TX, draft, owner_pub: owner.owner_pub, signature: goodSig });
      assert.equal(r.ok, false);
      assert.equal(r.error, 'paused');
      assert.equal(m.calls.length, 0);
    } finally { m.restore(); }
  }
});
