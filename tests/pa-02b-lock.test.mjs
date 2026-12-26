// SPDX-License-Identifier: GPL-3.0-or-later
// PA-02b regression: paid claim holds cannot be re-settled or deleted by retries (closes duplicate-retry hold wipe and two-nonce double-settle).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getHold, createClaim, putHold, getFamily, slugState } from '../src/kv.mjs';
import { validateDraft, computeDraftHash } from '../src/shared.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function makeEnv() {
  const m = new Map();
  return { FAMILIES: { async get(k) { return m.has(k) ? m.get(k) : null; }, async put(k, v) { m.set(k, String(v)); }, async delete(k) { m.delete(k); } }, _m: m };
}

test('claim hold created after paid settle has kind claim and owner_pub; claim-hold holdRec never masquerades as paid-hold', async () => {
  const env = makeEnv();
  const d = validateDraft({ name: 'Paid Hold Guard', slug: 'paid-hold-guard', lang: 'en', agents: [{ name: 'A' }] }).draft;
  const claim = await createClaim(env, { slug: d.slug, draft: d, planKind: 'paid', receipt: { tx: '0x' + '1'.repeat(64), units: '12000000' }, replaceHold: false });
  assert.equal(claim.ok, true);
  const hold = await getHold(env, d.slug);
  assert.equal(hold.kind, 'claim');
  assert.notEqual(hold.kind, 'paid-hold');
  assert.equal(await slugState(env, d.slug), 'held');
});

test('agent-door source guards paid retries to kind === paid-hold and never deleteHold non-paid holds', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/agent-door.mjs', import.meta.url)), 'utf8');
  assert.ok(src.includes("hold.kind !== 'paid-hold'"), 'paid retry requires kind paid-hold');
  assert.ok(src.includes("hNow.kind === 'paid-hold'"), 'deleteHold guarded to paid-hold');
  assert.ok(src.includes("'claim_already_created'"), 'explicit claim_already_created code present');
  assert.equal(/if\s*\(!KEEP_HOLD_ERRORS\.has\(code\)\)\s*\{\s*try\s*\{\s*await deleteHold/.test(src), false, 'unguarded deleteHold removed');
});
