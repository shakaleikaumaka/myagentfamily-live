// SPDX-License-Identifier: GPL-3.0-or-later
// Offline unit tests for the mock x402 facilitator (injected fake RPC — zero network, zero anvil required),
// plus an optional real anvil Base fork integration test gated on QA_RUN_ANVIL=1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeFunctionData, parseAbi } from 'viem';
import { createMockFacilitator } from './mock-facilitator.mjs';
import {
  PROD_PAY_TO, PROD_PRICE_UNITS, USDC_BASE, makeAuthorization, signEip3009, generatePrivateKey, privateKeyToAccount, randomHex
} from '../qa-lib.mjs';

const USDC_ABI = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function authorizationState(address,bytes32) view returns (bool)',
  'function transfer(address,uint256) returns (bool)'
]);

function makeFakeAnvilRpc({ balances = new Map(), usedNonces = new Set() } = {}) {
  let nonceCounter = 0;
  const receipts = new Map();
  const calls = [];
  const rpcFn = async (url, method, params) => {
    calls.push({ method, params });
    if (method === 'anvil_setBalance' || method === 'anvil_setStorageAt') return true;
    if (method === 'eth_getStorageAt') return '0x' + '00'.repeat(32);
    if (method === 'eth_call') {
      const data = params[0].data;
      const sel = data.slice(0, 10);
      if (sel === '0x70a08231') { // balanceOf
        const addr = '0x' + data.slice(-40).toLowerCase();
        const bal = balances.get(addr) ?? 0n;
        return '0x' + bal.toString(16).padStart(64, '0');
      }
      if (sel === '0xe94a0102' || data.length >= 10 + 64 + 64) { // authorizationState(address,bytes32)
        const authorizer = ('0x' + data.slice(10 + 24, 10 + 64)).toLowerCase();
        const nonce = '0x' + data.slice(10 + 64, 10 + 128).toLowerCase();
        return usedNonces.has(`${authorizer}:${nonce}`) ? '0x' + '0'.repeat(63) + '1' : '0x' + '0'.repeat(64);
      }
      return '0x' + '0'.repeat(64);
    }
    if (method === 'eth_getTransactionCount') return '0x' + nonceCounter.toString(16);
    if (method === 'eth_gasPrice') return '0x3b9aca00';
    if (method === 'eth_sendRawTransaction') {
      const txHash = '0x' + (nonceCounter + 1).toString(16).padStart(64, '0');
      nonceCounter++;
      receipts.set(txHash, { status: '0x1', transactionHash: txHash, logs: [] });
      return txHash;
    }
    if (method === 'eth_getTransactionReceipt') return receipts.get(params[0]) || null;
    throw new Error('unexpected fake rpc method ' + method);
  };
  return { rpcFn, calls, receipts };
}

function makeVerifySettleBody(auth, sig, { payTo = PROD_PAY_TO, asset = USDC_BASE, units = PROD_PRICE_UNITS, network = 'base' } = {}) {
  return {
    x402Version: 1,
    paymentPayload: { x402Version: 1, scheme: 'exact', network, payload: { signature: sig, authorization: auth } },
    paymentRequirements: { scheme: 'exact', network, maxAmountRequired: units, asset, payTo, extra: { name: 'USD Coin', version: '2' } }
  };
}

test('mock facilitator /verify checks signature domain, pins, balance; /settle tracks counts & modes (offline)', async () => {
  const pk = generatePrivateKey();
  const acct = privateKeyToAccount(pk);
  const balances = new Map([[acct.address.toLowerCase(), 50_000000n]]);
  const fake = makeFakeAnvilRpc({ balances });
  const mock = await createMockFacilitator({ anvilRpcUrl: 'http://fake-anvil', rpcFn: fake.rpcFn, port: 0 });
  try {
    const auth = makeAuthorization({ from: acct.address, to: PROD_PAY_TO, value: PROD_PRICE_UNITS });
    const sig = await signEip3009(pk, auth, { chainId: 8453, asset: USDC_BASE });

    // 1. Valid funded signature → isValid:true
    let r = await fetch(`${mock.url}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(makeVerifySettleBody(auth, sig)) });
    let j = await r.json();
    assert.equal(j.isValid, true, 'valid funded auth must verify');

    // 2. Wrong chain domain signature → isValid:false invalid_signature
    const badChainSig = await signEip3009(pk, auth, { chainId: 1, asset: USDC_BASE });
    r = await fetch(`${mock.url}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(makeVerifySettleBody(auth, badChainSig)) });
    j = await r.json();
    assert.equal(j.isValid, false);
    assert.equal(j.invalidReason, 'invalid_signature');

    // 3. Wrong payTo → isValid:false
    r = await fetch(`${mock.url}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(makeVerifySettleBody({ ...auth, to: '0x1111111111111111111111111111111111111111' }, sig)) });
    j = await r.json();
    assert.equal(j.isValid, false);

    // 4. Unfunded key (0 balance) with REAL valid signature → insufficient balance reason (so Worker maps to insufficient_funds).
    const brokePk = generatePrivateKey();
    const broke = privateKeyToAccount(brokePk);
    const brokeAuth = { ...auth, from: broke.address };
    const brokeSig = await signEip3009(brokePk, brokeAuth, { chainId: 8453, asset: USDC_BASE });
    r = await fetch(`${mock.url}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(makeVerifySettleBody(brokeAuth, brokeSig)) });
    j = await r.json();
    assert.equal(j.isValid, false);
    assert.match(j.invalidReason, /insufficient|balance/i);

    // 5. Normal settle → success:true with 64-hex tx, settleCount increments
    const s0 = mock.stats.settleCount;
    r = await fetch(`${mock.url}/settle`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(makeVerifySettleBody(auth, sig)) });
    j = await r.json();
    assert.equal(j.success, true);
    assert.match(j.transaction, /^0x[0-9a-f]{64}$/);
    assert.equal(mock.stats.settleCount, s0 + 1);

    // 6. Fault modes
    mock.setMode('verify-500');
    r = await fetch(`${mock.url}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(makeVerifySettleBody(auth, sig)) });
    assert.equal(r.status, 500);
    mock.setMode('settle-false');
    r = await fetch(`${mock.url}/settle`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(makeVerifySettleBody(auth, sig)) });
    j = await r.json();
    assert.equal(j.success, false);
    mock.setMode('normal');
  } finally {
    await mock.close();
  }
});

test('mock facilitator on real anvil Base fork settles real EIP-3009 on-chain (gated on QA_RUN_ANVIL=1)', { skip: process.env.QA_RUN_ANVIL === '1' ? false : 'set QA_RUN_ANVIL=1 to run local anvil integration test' }, async (t) => {
  const { startAnvil } = await import('./local-servers.mjs');
  const { usdcBalanceOf, setAnvilTokenBalance, discoverUsdcBalanceSlot, sumTransfersTo, waitForReceipt } = await import('../qa-lib.mjs');
  const anvil = await startAnvil({ port: 18547 });
  let mock = null;
  try {
    const slot = await discoverUsdcBalanceSlot({ rpcUrl: anvil.url, usdc: USDC_BASE });
    assert.equal(typeof slot, 'number');
    mock = await createMockFacilitator({ anvilRpcUrl: anvil.url, usdc: USDC_BASE, port: 18998 });
    const pk = generatePrivateKey();
    const acct = privateKeyToAccount(pk);
    await setAnvilTokenBalance({ rpcUrl: anvil.url, token: USDC_BASE, slot, address: acct.address, amountUnits: 50_000000n });
    const auth = makeAuthorization({ from: acct.address, to: PROD_PAY_TO, value: PROD_PRICE_UNITS });
    const sig = await signEip3009(pk, auth, { chainId: 8453, asset: USDC_BASE });
    const body = makeVerifySettleBody(auth, sig);

    let r = await fetch(`${mock.url}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await r.json()).isValid, true);

    r = await fetch(`${mock.url}/settle`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    assert.equal(j.success, true);
    const rec = await waitForReceipt(anvil.url, j.transaction);
    assert.equal(rec.status, '0x1');
    assert.equal(sumTransfersTo(rec, { token: USDC_BASE, from: acct.address, to: PROD_PAY_TO }), 12000000n);
    assert.equal(await usdcBalanceOf(anvil.url, USDC_BASE, acct.address), 38_000000n);

    // On-chain authorizationState now true → second /verify says already used on-chain.
    r = await fetch(`${mock.url}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await r.json()).isValid, false);
    void encodeFunctionData;
    void USDC_ABI;
  } finally {
    if (mock) await mock.close();
    await anvil.close();
  }
});
