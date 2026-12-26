// SPDX-License-Identifier: GPL-3.0-or-later
// node:test / CLI entry for agent-door journey (library lives in agent-door-journey.mjs so run-f.mjs can import without node:test side effects).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROD_PAY_TO, PROD_PRICE_UNITS, isDirectRun } from '../qa-lib.mjs';
import { runAgentDoorJourney } from './agent-door-journey.mjs';

export { runAgentDoorJourney };

if (process.env.QA_BASE_URL) {
  test('agent-door rungs A/B/C(402)/takedown journey against QA_BASE_URL', async () => {
    const r = await runAgentDoorJourney({
      baseUrl: process.env.QA_BASE_URL,
      allowTakedown: process.env.QA_NO_TAKEDOWN !== '1',
      expectedPayTo: process.env.QA_EXPECT_PAYTO || PROD_PAY_TO,
      expectedUnits: process.env.QA_EXPECT_UNITS || PROD_PRICE_UNITS
    });
    const fails = r.subchecks.filter((s) => s.status === 'FAIL').map((s) => `${s.id}: ${s.detail}`);
    assert.ok(r.ok, fails.join('\n'));
  });
} else {
  test('agent-door journey (set QA_BASE_URL to run live/local)', { skip: 'set QA_BASE_URL to run against an HTTP origin' }, () => {});
}

if (isDirectRun(import.meta.url) && !process.env.NODE_TEST_CONTEXT) {
  const idx = process.argv.indexOf('--base');
  const base = idx >= 0 ? process.argv[idx + 1] : (process.env.QA_BASE_URL || 'http://127.0.0.1:8787');
  const r = await runAgentDoorJourney({ baseUrl: base, allowTakedown: !process.argv.includes('--no-takedown') });
  for (const s of r.subchecks) console.log(`[${s.status}] ${s.id} — ${s.detail}`);
  console.log(`agent-door summary: ok=${r.ok}, createdSlugs=${r.summary.createdSlugs?.join(',') || ''}`);
  process.exitCode = r.ok ? 0 : 1;
}
