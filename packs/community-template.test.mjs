// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PACK_DIR,
  REQUIRED_FILES,
  FORBIDDEN_PATTERNS,
  verifyPack,
  validateFacts,
} from './community-template/verify.mjs';

test('community-template: verifyPack passes with zero errors (all 8 required files + no venue strings)', () => {
  const res = verifyPack();
  assert.deepEqual(res.errors, []);
  assert.equal(res.ok, true);
  for (const rel of REQUIRED_FILES) {
    const p = path.join(PACK_DIR, rel);
    assert.ok(fs.existsSync(p) && fs.statSync(p).size > 0, `${rel} exists and is non-empty`);
  }
});

test('community-template: forbidden scanner actually fires on banned tokens and passes clean prose', () => {
  const bannedSamples = [
    ['4', 'seas'].join(''),
    ['nim', 'man'].join(''),
    ['zu', 'zalu'].join(''),
    'building' + ' ' + 'from',
    ['chiang', ' ', 'mai'].join(''),
    '3rd ' + 'floor',
    '24' + '-' + 'hour',
    'for' + 'ever',
    '4c',
  ];
  for (const sample of bannedSamples) {
    assert.ok(
      FORBIDDEN_PATTERNS.some(({ re }) => re.test(sample)),
      `expected scanner to catch planted forbidden sample: ${sample}`
    );
  }
  const cleanSample = 'A local reading circle shares its public programme with a source link and read date, and never invents floors or hours.';
  for (const { re } of FORBIDDEN_PATTERNS) {
    assert.equal(re.test(cleanSample), false);
  }
});

test('community-template: FACTS schema validation accepts example and rejects malformed facts', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(PACK_DIR, 'FACTS.schema.json'), 'utf8'));
  const example = JSON.parse(fs.readFileSync(path.join(PACK_DIR, 'examples/FACTS.example.json'), 'utf8'));
  assert.equal(validateFacts(example, schema, { requireStarterFacts: true }).ok, true);

  // missing source_url
  const noSource = structuredClone(example);
  delete noSource.facts[0].source_url;
  assert.equal(validateFacts(noSource, schema).ok, false);

  // invalid calendar date and non-padded month
  for (const badDate of ['2026-02-30', '2026-13-01', '2026-2-6']) {
    const bad = structuredClone(example);
    bad.facts[1].read_date = badDate;
    assert.equal(validateFacts(bad, schema).ok, false, `should reject read_date ${badDate}`);
  }

  // additional property on a fact is refused
  const extraProp = structuredClone(example);
  extraProp.facts[0].hours = 'made-up hours';
  assert.equal(validateFacts(extraProp, schema).ok, false);

  // unfilled placeholders and <3 starter facts refused in maintainer mode
  const unfilled = { format: 'community-facts/0.1', community: '<Community name>', facts: [] };
  assert.equal(validateFacts(unfilled, schema, { requireStarterFacts: true, forbidPlaceholders: true }).ok, false);
});
