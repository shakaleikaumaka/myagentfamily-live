// SPDX-License-Identifier: GPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeTestRequirement, buildPaymentHeader } from '../scripts/sepolia-x402-client.mjs';

const goodReq = { asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', network: 'base-sepolia', maxAmountRequired: '12000000', payTo: '0x366b272293e8bdc08f52e4ede94bdc3d6ad1a26e' };

test('x402 test client refuses mainnet asset/network and non-12 amounts', () => {
  assert.throws(() => assertSafeTestRequirement({ ...goodReq, network: 'base' }));
  assert.throws(() => assertSafeTestRequirement({ ...goodReq, asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' }));
  assert.throws(() => assertSafeTestRequirement({ ...goodReq, maxAmountRequired: '12000001' }));
  assert.ok(assertSafeTestRequirement(goodReq));
});

test('x402 test client builds v1 and v2 base64 payment headers correctly', () => {
  const authorization = { from: '0x1111111111111111111111111111111111111111', to: goodReq.payTo, value: '12000000', validAfter: '1', validBefore: '2', nonce: '0x' + 'ab'.repeat(32) };
  const h1 = buildPaymentHeader({ requirement: goodReq, authorization, signature: '0x' + 'cd'.repeat(65), x402Version: 1 });
  assert.equal(h1.headerName, 'X-PAYMENT');
  const d1 = JSON.parse(Buffer.from(h1.headerValue, 'base64').toString('utf8'));
  assert.equal(d1.x402Version, 1);
  assert.equal(d1.network, 'base-sepolia');
  assert.equal(d1.payload.authorization.value, '12000000');

  const h2 = buildPaymentHeader({ requirement: goodReq, authorization, signature: '0x' + 'cd'.repeat(65), x402Version: 2 });
  assert.equal(h2.headerName, 'PAYMENT-SIGNATURE');
  assert.equal(h2.paymentPayload.network, 'eip155:84532');
});
