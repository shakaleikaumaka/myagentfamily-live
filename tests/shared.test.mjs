// SPDX-License-Identifier: GPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateDraft, computeDraftHash, computeOwnerBind, jcs, bytesToHex } from '../src/shared.mjs';

test('validateDraft accepts a clean draft and rejects family-shield / blocked slugs and XSS', () => {
  const good = validateDraft({ name: 'Kai Family', lang: 'en', agents: [{ name: 'Aria', emoji: '🌺', role: 'door steward' }], values: 'Kindness first' });
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.equal(good.draft.slug, 'kai-family');
  assert.equal(good.draft.agents[0].role, 'door-steward');
  assert.equal(validateDraft({ name: 'Ham Family', agents: [{ name: 'A' }] }).ok, false);
  assert.equal(validateDraft({ name: 'Ham Agents', slug: 'ham-agents', agents: [{ name: 'A' }] }).ok, false);
  assert.equal(validateDraft({ name: '<b>bad</b>', agents: [{ name: 'A' }] }).ok, false);
});

test('jcs sorts keys and hashes are deterministic', async () => {
  assert.equal(jcs({ b: 1, a: [2, { z: 1, c: 2 }] }), '{"a":[2,{"c":2,"z":1}],"b":1}');
  const d = validateDraft({ name: 'Kai Family', agents: [{ name: 'Aria', role: 'musician' }] }).draft;
  const h1 = await computeDraftHash(d);
  const h2 = await computeDraftHash({ ...d, values: 'different private note does not change public hash shape unless core changes' });
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/);
  const b = await computeOwnerBind(d, 'owner-pub-123');
  assert.match(b, /^[0-9a-f]{64}$/);
  assert.notEqual(b, h1);
});

test('OCP1 capsule pack roundtrips and is order-independent', async () => {
  const { packCapsuleFiles, unpackCapsuleFiles, packSha256Hex } = await import('../src/shared.mjs');
  const a = [['b/c.txt', 'hello'], ['a.txt', new TextEncoder().encode('world!')]];
  const b = [...a].reverse();
  assert.equal(bytesToHex(packCapsuleFiles(a)), bytesToHex(packCapsuleFiles(b)));
  const back = unpackCapsuleFiles(packCapsuleFiles(a));
  assert.equal(new TextDecoder().decode(back.get('b/c.txt')), 'hello');
  assert.equal(await packSha256Hex(a), await packSha256Hex(b));
});
