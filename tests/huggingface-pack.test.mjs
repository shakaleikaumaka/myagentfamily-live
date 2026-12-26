// SPDX-License-Identifier: GPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const dir = path.join(root, 'huggingface');

test('Hugging Face bundle is generated cleanly, licence-tagged and secret-free', () => {
  execFileSync('node', ['scripts/prepare-huggingface-pack.mjs'], { cwd: root });
  const jsonl = fs.readFileSync(path.join(dir, 'dataset/data/public-proof-cards.jsonl'), 'utf8').trim().split('\n');
  assert.ok(jsonl.length >= 4);
  for (const l of jsonl) {
    const r = JSON.parse(l);
    assert.equal(r.license, 'CC-BY-SA-4.0');
    assert.equal(r.personal_data, false);
  }
  const allFiles = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else allFiles.push(p); } };
  walk(dir);
  for (const f of allFiles) {
    const s = fs.readFileSync(f, 'utf8');
    assert.equal(/venmo/i.test(s) || /jordanham/i.test(s), false, 'forbidden string in ' + f);
    assert.equal(s.includes('RK1-') || /gh[pousr]_[A-Za-z0-9]{20}/.test(s) || /hf_[A-Za-z0-9]{20}/.test(s), false, 'secret-like string in ' + f);
  }
  // Verify SHA256SUMS matches files
  const sums = fs.readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8').trim().split('\n');
  for (const line of sums) {
    const [hash, rel] = line.split('  ');
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, rel))).digest('hex');
    assert.equal(actual, hash, 'checksum mismatch for ' + rel);
  }
});

test('Agent cards say machine; Space README is valid static SDK config; PUBLISH forbids token sharing', () => {
  for (const f of ['trio-voice.json', 'trio-reviewer.json', 'trio-keeper.json']) {
    const c = JSON.parse(fs.readFileSync(path.join(dir, 'agents', f), 'utf8'));
    assert.equal(c.machine, true);
    assert.ok(c.machine_disclosure.includes('machine'));
  }
  const sReadme = fs.readFileSync(path.join(dir, 'space-static/README.md'), 'utf8');
  assert.ok(sReadme.includes('sdk: static'));
  assert.ok(fs.existsSync(path.join(dir, 'space-static/index.html')));
  const pub = fs.readFileSync(path.join(dir, 'PUBLISH.md'), 'utf8');
  assert.ok(pub.includes("Do not") && pub.includes('Shaka'));
});
