// SPDX-License-Identifier: GPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restoreFromUrl } from '../scripts/restore-from-gateway.mjs';
import { buildTesterCapsule, TESTER_WORDS } from '../scripts/triangle-proof.mjs';
import { sha256Hex } from '../src/shared.mjs';

test('restoreFromUrl fetches bytes, verifies sha256 first and decrypts with recovery key (offline mock fetch)', async () => {
  const cap = await buildTesterCapsule();
  const sha = await sha256Hex(cap.packBytes);
  let fetchCalls = 0;
  const fakeFetch = async () => { fetchCalls++; return { status: 200, arrayBuffer: async () => cap.packBytes.buffer.slice(cap.packBytes.byteOffset, cap.packBytes.byteOffset + cap.packBytes.byteLength) }; };
  const out = await restoreFromUrl({ packUrl: 'https://example.invalid/bzz/test/', expectedSha256: sha, expectedOwnerPub: cap.capsuleSignerPubB64u, recoveryText: cap._secrets.recoveryText, fetchImpl: fakeFetch });
  assert.equal(out.ok, true);
  assert.equal(out.sha256_verified, sha);
  assert.equal(out.texts['notes/tester.txt'], TESTER_WORDS);
  assert.equal(fetchCalls, 1);
});

test('restoreFromUrl refuses wrong hash or non-https URL before decrypting', async () => {
  const cap = await buildTesterCapsule();
  let calls = 0;
  const fakeFetch = async () => { calls++; return { status: 200, arrayBuffer: async () => cap.packBytes }; };
  await assert.rejects(() => restoreFromUrl({ packUrl: 'https://example.invalid/x', expectedSha256: '0'.repeat(64), recoveryText: cap._secrets.recoveryText, fetchImpl: fakeFetch }), /sha-256 mismatch/);
  await assert.rejects(() => restoreFromUrl({ packUrl: 'http://169.254.169.254/latest', expectedSha256: '0'.repeat(64), recoveryText: cap._secrets.recoveryText, fetchImpl: fakeFetch }), /https/);
  // 302 redirect with manual redirect → refused (not followed)
  const redirectFetch = async () => ({ status: 302, headers: { get: () => 'https://other.invalid/' } });
  await assert.rejects(() => restoreFromUrl({ packUrl: 'https://example.invalid/r', expectedSha256: '0'.repeat(64), recoveryText: cap._secrets.recoveryText, fetchImpl: redirectFetch }), /HTTP 200/);
  assert.equal(calls, 1, 'only one fetch happened (wrong-hash case); non-https made zero fetches');
});

test('wrong recovery key fails cleanly and never exposes secret in error message', async () => {
  const cap = await buildTesterCapsule();
  const cap2 = await buildTesterCapsule();
  const sha = await sha256Hex(cap.packBytes);
  const fakeFetch = async () => ({ status: 200, arrayBuffer: async () => cap.packBytes });
  let errText = '';
  try {
    await restoreFromUrl({ packUrl: 'https://example.invalid/x', expectedSha256: sha, expectedOwnerPub: cap.capsuleSignerPubB64u, recoveryText: cap2._secrets.recoveryText, fetchImpl: fakeFetch });
  } catch (e) { errText = String(e.message); }
  assert.ok(errText.length > 0);
  assert.equal(errText.includes(cap2._secrets.recoveryText), false);
});
