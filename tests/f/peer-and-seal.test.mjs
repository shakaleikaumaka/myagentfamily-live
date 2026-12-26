// SPDX-License-Identifier: GPL-3.0-or-later
// node:test / CLI entry for peer + seal checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDirectRun } from '../qa-lib.mjs';
import { runPeerAndSealChecks } from './peer-seal-checks.mjs';

export { runPeerAndSealChecks };

if (process.env.QA_BASE_URL) {
  test('peer routes & seal signature refusals against QA_BASE_URL', async () => {
    const r = await runPeerAndSealChecks({ baseUrl: process.env.QA_BASE_URL });
    const fails = r.subchecks.filter((s) => s.status === 'FAIL').map((s) => `${s.id}: ${s.detail}`);
    assert.ok(r.ok, fails.join('\n'));
  });
} else {
  test('peer and seal checks (set QA_BASE_URL to run live/local)', { skip: 'set QA_BASE_URL to run against an HTTP origin' }, () => {});
}

if (isDirectRun(import.meta.url) && !process.env.NODE_TEST_CONTEXT) {
  const idx = process.argv.indexOf('--base');
  const base = idx >= 0 ? process.argv[idx + 1] : (process.env.QA_BASE_URL || 'http://127.0.0.1:8787');
  const r = await runPeerAndSealChecks({ baseUrl: base });
  for (const s of r.subchecks) console.log(`[${s.status}] ${s.id} — ${s.detail}`);
  process.exitCode = r.ok ? 0 : 1;
}
