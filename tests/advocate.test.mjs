// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Family Advocate ⚖️ — offline unit, static-contract, pack and browser-bundle tests.
 * All network-free. Builds public/assets/advocate-app.js via the real build script (removed before lane commit).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeFunctionData, toFunctionSelector } from 'viem';

import {
  ADVOCATE_SPEC_ID,
  ADVOCATE_DISCLAIMER,
  GOVERNANCE_LAW_NOTE,
  EVIDENCE_POLICY,
  HUMAN_REVIEW_NOTE,
  STATUS_CAVEAT,
  INTEGRITY_CORE_REASON_CODES,
  parseEtherStrict,
  parseUsdcStrict,
  weiToEthString,
  formatUsdcAmount,
  reviewDispute,
  suggestSettlement,
  buildAdvocatePlan,
  buildAdvocateBrief,
  verifyAdvocateBrief,
  renderBriefText,
} from '../packages/advocate/brief.mjs';
import {
  SCENARIO_HAPPY,
  SCENARIO_BAD,
  SCENARIO_GENERIC_AGENT,
  JOB_SPEC_TEMPLATE,
  SAMPLE_PROVENANCE,
  cloneSample,
} from '../packages/advocate/samples.mjs';
import { UI_STRINGS } from '../src/client/advocate-app.mjs';
import {
  jcs,
  computeDeliverableHash,
  checkDeliverableAgainstSpec,
} from '../packages/kleros-escrow/verify-delivery.mjs';
import { ESCROW_ABI } from '../packages/kleros-escrow/abi.mjs';
import {
  ADDRESSES,
  usdcToUnits,
  buildDisputeEscalationPlan,
  buildReleaseCall,
  buildReimburseCall,
  buildExecuteTransactionCall,
} from '../packages/kleros-escrow/calls.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG_DIR = path.join(ROOT, 'packages/advocate');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const CREDIT_LINE = 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';

// Forbidden patterns constructed by concatenation so this test file itself never contains literal tokens (house §0.8 convention).
const FORBIDDEN_PATTERNS = [
  { label: 'payment-app word', re: new RegExp('ven' + 'mo', 'i') },
  { label: 'private-person name', re: new RegExp('jord' + 'an' + 'ha' + 'm', 'i') },
  { label: 'permanence word', re: new RegExp('for' + 'ever', 'i') },
  { label: 'retired photo id', re: new RegExp('fox' + '-mask', 'i') },
  { label: 'CJK word', re: new RegExp(String.fromCodePoint(0x5bb6, 0x65cf)) },
  { label: 'orchestra abbreviation', re: new RegExp('\\b' + 'OS' + 'O\\b') },
  { label: 'shield surname cap', re: new RegExp('\\b' + 'Ha' + 'm\\b') },
  { label: 'shield surname low', re: new RegExp('\\b' + 'ha' + 'm\\b') },
  { label: 'shield name 1', re: new RegExp('\\b' + 'Br' + 'ent\\b', 'i') },
  { label: 'shield name 2', re: new RegExp('\\b' + 'Bl' + 'ake\\b', 'i') },
  { label: 'company shield name', re: new RegExp('Nav' + 'Point', 'i') },
];

// Build real browser bundle before bundle assertions (same pattern as tests/vr-fairytale.test.mjs).
execFileSync(process.execPath, ['scripts/build-advocate.mjs'], {
  cwd: ROOT,
  stdio: 'pipe',
  env: { ...process.env, TMPDIR: process.env.TMPDIR || '/workspace/tmp-sprint' },
});

function reviewArgsFor(sample, extra = {}) {
  return {
    jobSpec: cloneSample(sample).jobSpec,
    deliverable: cloneSample(sample).deliverable,
    jobAmountUsdc: sample.jobAmountUsdc,
    transactionId: sample.transactionId,
    arbitrationCostEth: sample.arbitrationCostEth,
    proposer: sample.proposer,
    nowIso: sample.reviewNowIso,
    ...extra,
  };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// 1 · Constants, samples & core conformance integration
// ---------------------------------------------------------------------------

test('exact constants, sample provenance and sample input hashes match fork proof facts', async () => {
  assert.equal(ADVOCATE_SPEC_ID, 'ohana-family-advocate-brief/0.1');
  assert.equal(
    ADVOCATE_DISCLAIMER,
    'Family Advocate organizes deliverable checks, settlement suggestions and Kleros Escrow/Court case packets. It is an AI software helper — not a lawyer, not legal advice, not a Kleros juror, and it never guarantees a dispute outcome. Every wallet signs its own transactions.',
  );
  assert.equal(
    GOVERNANCE_LAW_NOTE,
    'Jurors judge software deliverable conformance to the written job spec — never medical questions, diagnoses, doses or treatment. Evidence briefs summarize software criteria only.',
  );
  assert.ok(EVIDENCE_POLICY.includes('becomes public'));
  assert.equal(SAMPLE_PROVENANCE.fork_block_number, 536780091);
  assert.equal(SAMPLE_PROVENANCE.arbitrator_dispute_id, '440');
  assert.equal(SAMPLE_PROVENANCE.arbitration_cost_eth, '0.015');
  assert.equal(SAMPLE_PROVENANCE.fork_tx_count, 17);

  const happySpecSha = await computeDeliverableHash(SCENARIO_HAPPY.jobSpec);
  assert.match(happySpecSha, /^[0-9a-f]{64}$/);
  assert.equal(
    await computeDeliverableHash(SCENARIO_GENERIC_AGENT.input_object),
    SCENARIO_GENERIC_AGENT.jobSpec.input_sha256,
  );
  assert.equal(SCENARIO_GENERIC_AGENT.jobSpec.deadline_epoch * 1000, Date.parse(SCENARIO_GENERIC_AGENT.jobSpec.deadline));
  assert.equal(JOB_SPEC_TEMPLATE.spec, 'ohana-agent-job/0.1');
  assert.match(JOB_SPEC_TEMPLATE.input_sha256, /^[0-9a-f]{64}$/);
});

test('Scenario A conforms: full release 100% seller, core verifier agrees, deliverable hash matches proof', async () => {
  const r = await reviewDispute(reviewArgsFor(SCENARIO_HAPPY));
  assert.equal(r.ok, true);
  assert.equal(r.conforms, true);
  assert.equal(r.core_conforms, true);
  assert.equal(r.passed_checks, r.total_checks);
  assert.ok(r.total_checks >= 10);
  assert.equal(r.conformance_ratio_bps, 10000);
  assert.equal(r.integrity_gate_failed, false);
  assert.equal(r.deliverable_sha256, 'f3320ee78185b092475bbe7a2be5baacebb6446e756be6f4bafa5f4e716d9a1e');
  assert.equal(r.deliverable_sha256, await computeDeliverableHash(SCENARIO_HAPPY.deliverable));
  assert.notEqual(r.job_spec_sha256, r.deliverable_sha256);

  const s = r.settlement_suggestion;
  assert.equal(s.seller_bps, 10000);
  assert.equal(s.buyer_bps, 0);
  assert.equal(s.seller_amount_units, '2000000');
  assert.equal(s.buyer_amount_units, '0');
  assert.equal(BigInt(s.seller_amount_units) + BigInt(s.buyer_amount_units), 2_000_000n);
  assert.equal(s.integrity_gate_failed, false);
  assert.equal(s.human_review_required, true);
  assert.equal(s.human_review_note, HUMAN_REVIEW_NOTE);
  assert.ok(Array.isArray(s.reasons) && s.reasons.length > 0);
});

test('Scenario B non-conforming: disclaimer + input hash fail → integrity gate 0% seller, full buyer refund', async () => {
  const r = await reviewDispute(reviewArgsFor(SCENARIO_BAD));
  assert.equal(r.ok, true);
  assert.equal(r.conforms, false);
  assert.equal(r.core_conforms, false);
  assert.ok(r.core_reasons.includes('disclaimer_mismatch'));
  assert.ok(r.core_reasons.includes('input_hash_mismatch'));
  assert.equal(r.deliverable_sha256, '7c91dc62d96dc98f48ff006e67d7f71c213ec0d8716b4985a5fd30a789efccc7');
  assert.equal(r.integrity_gate_failed, true);
  assert.ok(r.integrity_reasons.includes('disclaimer_mismatch'));
  assert.ok(r.integrity_reasons.includes('input_hash_mismatch'));
  assert.ok(r.conformance_ratio_bps > 0 && r.conformance_ratio_bps < 10000, 'partial checks still measured');

  const s = r.settlement_suggestion;
  assert.equal(s.rule_code, 'R1-INTEGRITY-GATE');
  assert.equal(s.seller_bps, 0);
  assert.equal(s.buyer_bps, 10000);
  assert.equal(s.seller_amount_units, '0');
  assert.equal(s.buyer_amount_units, '2000000');
});

test('Non-integrity failures use proportional R3 rule (bad_status, late_delivery) — not zero', async () => {
  const sample = cloneSample(SCENARIO_HAPPY);

  // Bad status only (input hash and disclaimer intact)
  const badStatusDel = { ...sample.deliverable, status: 'SOMETHING_ELSE' };
  const r1 = await reviewDispute({ ...reviewArgsFor(sample), deliverable: badStatusDel });
  assert.equal(r1.ok, true);
  assert.equal(r1.conforms, false);
  assert.equal(r1.integrity_gate_failed, false);
  assert.equal(r1.core_reasons.length, 1);
  assert.equal(r1.core_reasons[0], 'bad_status');
  assert.equal(r1.conformance_ratio_bps, Math.floor(((r1.total_checks - 1) * 10000) / r1.total_checks));
  assert.equal(r1.settlement_suggestion.rule_code, 'R3-PROPORTIONAL-COMPLETION');
  assert.equal(r1.settlement_suggestion.seller_bps, r1.conformance_ratio_bps);
  assert.ok(BigInt(r1.settlement_suggestion.seller_amount_units) > 0n);
  assert.equal(
    BigInt(r1.settlement_suggestion.seller_amount_units) + BigInt(r1.settlement_suggestion.buyer_amount_units),
    BigInt(r1.amount_units),
  );
  assert.ok(r1.settlement_suggestion.reasons.some((x) => x.includes('status_in_required_values')));

  // Late delivery only (checked_at after deadline; review time kept before deadline so deadline_passed not triggered)
  const lateDel = { ...sample.deliverable, checked_at: '2026-12-27T06:00:00.000Z' };
  const r2 = await reviewDispute({ ...reviewArgsFor(sample), deliverable: lateDel });
  assert.equal(r2.ok, true);
  assert.equal(r2.conforms, false);
  assert.equal(r2.late_delivery, true);
  assert.equal(r2.deadline_passed, false);
  assert.equal(r2.integrity_gate_failed, false);
  assert.equal(r2.settlement_suggestion.rule_code, 'R3-PROPORTIONAL-COMPLETION');
  assert.equal(r2.settlement_suggestion.seller_bps, r2.conformance_ratio_bps);
});

test('suggestSettlement explicit rule rows and deliverableSha256Matches=false integrity branch', () => {
  const rGateHash = suggestSettlement({
    conforms: false,
    conformanceRatioBps: 9500,
    jobAmountUnits: 1_000_001n,
    deliverableSha256Matches: false,
  });
  assert.equal(rGateHash.rule_code, 'R1-INTEGRITY-GATE');
  assert.equal(rGateHash.seller_bps, 0);
  assert.equal(rGateHash.seller_amount_units, '0');
  assert.equal(rGateHash.buyer_amount_units, '1000001');

  const rFull = suggestSettlement({
    conforms: true,
    conformanceRatioBps: 10000,
    jobAmountUnits: 3_690_001n,
    deadlinePassed: false,
    deliverableSha256Matches: true,
  });
  assert.equal(rFull.rule_code, 'R2-FULL-CONFORMANCE');
  assert.equal(rFull.seller_bps, 10000);
  assert.equal(rFull.seller_amount_units, '3690001');
  assert.equal(rFull.buyer_amount_units, '0');

  const rProp = suggestSettlement({
    conforms: false,
    conformanceRatioBps: 3333,
    jobAmountUnits: 1_000_001n,
    deadlinePassed: true,
    deliverableSha256Matches: null,
    integrityGateFailed: false,
  });
  assert.equal(rProp.rule_code, 'R3-PROPORTIONAL-COMPLETION');
  assert.equal(rProp.seller_bps, 3333);
  assert.equal(rProp.buyer_bps, 6667);
  assert.ok(rProp.reasons.some((x) => x.includes('deadline')));
  // floor(1000001 * 3333 / 10000) = 333300 -> 333300? compute exact:
  const expectedSeller = (1_000_001n * 3333n) / 10000n;
  assert.equal(BigInt(rProp.seller_amount_units), expectedSeller);
  assert.equal(BigInt(rProp.buyer_amount_units), 1_000_001n - expectedSeller);
});

test('README rule table rows match suggestSettlement outputs and document integrity triggers & chains', () => {
  const readme = read('packages/advocate/README.md');
  const rows = readme.split('\n').filter((l) => l.startsWith('| `R'));
  assert.equal(rows.length, 3, 'README has exactly the three R1/R2/R3 rule rows');

  const r1Row = rows.find((r) => r.includes('`R1-INTEGRITY-GATE`'));
  const r2Row = rows.find((r) => r.includes('`R2-FULL-CONFORMANCE`'));
  const r3Row = rows.find((r) => r.includes('`R3-PROPORTIONAL-COMPLETION`'));
  assert.ok(r1Row && r2Row && r3Row, 'all three rule codes present in README table');

  // Verify the bps cells documented in README match code outputs for representative inputs
  assert.ok(r1Row.includes('| `0` | `10000` |'));
  assert.equal(suggestSettlement({ conforms: false, conformanceRatioBps: 8000, jobAmountUnits: 12345n, integrityGateFailed: true }).rule_code, 'R1-INTEGRITY-GATE');

  assert.ok(r2Row.includes('| `10000` | `0` |'));
  assert.equal(suggestSettlement({ conforms: true, conformanceRatioBps: 10000, jobAmountUnits: 12345n, integrityGateFailed: false }).rule_code, 'R2-FULL-CONFORMANCE');

  assert.ok(r3Row.includes('`conformanceRatioBps`'));
  const r3 = suggestSettlement({ conforms: false, conformanceRatioBps: 4321, jobAmountUnits: 12345n, integrityGateFailed: false });
  assert.equal(r3.rule_code, 'R3-PROPORTIONAL-COMPLETION');
  assert.equal(r3.seller_bps, 4321);
  assert.equal(r3.buyer_bps, 10000 - 4321);

  for (const code of INTEGRITY_CORE_REASON_CODES) assert.ok(readme.includes(code), `README documents ${code}`);
  assert.ok(readme.includes('expected_deliverable_sha256_mismatch'));
  assert.ok(readme.includes('0x5D64Cb92c351e46615ce427015A2F1E0823A2402'));
  assert.ok(readme.includes('xKlerosLiquid'));
  assert.ok(readme.includes('unsupported_chain'));
  assert.ok(readme.includes('421614'));
  assert.ok(readme.includes('presence is not type/semantics validation'));
});

test('Conservation fuzz: 1,200 randomized amounts & bps never create or lose an atomic unit', () => {
  const rand = mulberry32(20261227);
  const specialAmounts = [0n, 1n, 2n, 3n, 7n, 999n, 10007n, 2000000n, 3690001n, 999999999999999999n, 2n ** 200n];
  let cases = 0;
  for (let i = 0; i < 1200; i++) {
    const total =
      i < specialAmounts.length
        ? specialAmounts[i]
        : BigInt(Math.floor(rand() * 1_000_000_000)) * BigInt(10 + Math.floor(rand() * 1000)) + BigInt(i);
    const bps = i < 20 ? [0, 1, 3333, 5000, 9999, 10000][i % 6] : Math.floor(rand() * 10001);
    const gate = rand() < 0.25;
    const conforms = !gate && rand() < 0.3;
    const s = suggestSettlement({
      conforms,
      conformanceRatioBps: conforms ? 10000 : bps,
      jobAmountUnits: total,
      integrityGateFailed: gate,
    });
    assert.ok(Number.isInteger(s.seller_bps) && s.seller_bps >= 0 && s.seller_bps <= 10000);
    assert.equal(s.seller_bps + s.buyer_bps, 10000);
    assert.ok(s.seller_bps >= 0 && s.buyer_bps >= 0);
    const sellerU = BigInt(s.seller_amount_units);
    const buyerU = BigInt(s.buyer_amount_units);
    assert.ok(sellerU >= 0n && buyerU >= 0n);
    assert.equal(sellerU + buyerU, total, `conservation failed for total=${total}, sellerBps=${s.seller_bps}`);
    cases++;
  }
  assert.ok(cases >= 1200);
});

// ---------------------------------------------------------------------------
// 2 · Strict decimal parsers & input caps
// ---------------------------------------------------------------------------

test('parseEtherStrict exact wei conversions and all rejection cases', () => {
  assert.equal(parseEtherStrict('0.015'), 15000000000000000n);
  assert.equal(parseEtherStrict('0.000000000000000001'), 1n);
  assert.equal(parseEtherStrict('1'), 1000000000000000000n);
  assert.equal(parseEtherStrict('10'), 10000000000000000000n);
  assert.equal(parseEtherStrict('0.150000000000000000'), 150000000000000000n);
  assert.equal(weiToEthString(parseEtherStrict('0.0150')), '0.015');

  for (const bad of [
    '1e-3',
    '0.1234567890123456789', // 19 decimals
    '0',
    '0.0',
    '-0.01',
    '+0.1',
    '10.000000000000000001', // over 10 ETH ceiling
    '10.5',
    '1000',
    '.5',
    'abc',
    '',
    '0x10',
  ]) {
    assert.throws(() => parseEtherStrict(bad), `parseEtherStrict(${JSON.stringify(bad)}) must throw`);
  }
  assert.throws(() => parseEtherStrict(0.015));
  assert.throws(() => parseEtherStrict(null));
  assert.throws(() => parseEtherStrict(NaN));
});

test('parseUsdcStrict exact 6-decimal conversions and rejections', () => {
  assert.equal(parseUsdcStrict('2.00'), 2_000_000n);
  assert.equal(parseUsdcStrict('3.69'), 3_690_000n);
  assert.equal(parseUsdcStrict('1'), 1_000_000n);
  assert.equal(parseUsdcStrict('0.000001'), 1n);
  assert.equal(parseUsdcStrict('0'), 0n);
  for (const bad of ['1.1234567', '-1', '1e-3', '1000000.000001', 'abc', '', '1,5']) {
    assert.throws(() => parseUsdcStrict(bad), `parseUsdcStrict(${bad}) must throw`);
  }
  assert.equal(formatUsdcAmount(2_000_000n), '2.00');
  assert.equal(formatUsdcAmount(1_200_000n), '1.20');
  assert.equal(formatUsdcAmount(1_234_567n), '1.234567');
});

test('reviewDispute never throws on invalid input, size caps, deep nesting, cycles or bad terms', async () => {
  const base = reviewArgsFor(SCENARIO_HAPPY);

  const badCalls = [
    { ...base, jobSpec: null },
    { ...base, jobSpec: 'not an object' },
    { ...base, jobSpec: [1, 2, 3] },
    { ...base, jobSpec: { ...base.jobSpec, pad: 'x'.repeat(70 * 1024) } },
    { ...base, deliverable: { ...base.deliverable, pad: 'x'.repeat(300 * 1024) } },
    { ...base, deliverable: undefined },
    { ...base, jobAmountUsdc: '0' },
    { ...base, jobAmountUsdc: '-1' },
    { ...base, jobAmountUsdc: '1.1234567' },
    { ...base, arbitrationCostEth: '1e-3' },
    { ...base, arbitrationCostEth: '0' },
    { ...base, arbitrationCostEth: '11' },
    { ...base, transactionId: '12abc' },
    { ...base, chainId: -5 },
    { ...base, proposer: 'juror' },
    { ...base, nowIso: 'not-a-date' },
  ];

  const cyc = { a: 1 };
  cyc.self = cyc;
  badCalls.push({ ...base, jobSpec: { ...base.jobSpec, loop: cyc } });

  let deep = { leaf: 1 };
  for (let i = 0; i < 400; i++) deep = { next: deep };
  badCalls.push({ ...base, deliverable: deep });
  badCalls.push({ ...base, deliverable: new Date() });

  for (let i = 0; i < badCalls.length; i++) {
    const r = await reviewDispute(badCalls[i]);
    assert.equal(r.ok, false, `case ${i} should be ok:false`);
    assert.ok(Array.isArray(r.errors) && r.errors.length > 0, `case ${i} has errors`);
    assert.ok(r.errors.every((e) => typeof e === 'string' && !e.includes('    at ')), 'no raw stack frames leaked');
  }
});

test('default-field specs: review.conforms === checkDeliverableAgainstSpec.conforms across variations', async () => {
  const base = cloneSample(SCENARIO_HAPPY);
  const spec = {
    ...base.jobSpec,
    deliverable_criteria: {
      ...base.jobSpec.deliverable_criteria,
      required_fields: [...base.jobSpec.deliverable_criteria.required_fields, 'custom_report_id'],
    },
  };

  const mutations = [
    (d) => d,
    (d) => ({ ...d, custom_report_id: 'R-1' }),
    (d) => ({ ...d, status: 'GAPS' }),
    (d) => ({ ...d, status: 'NOPE' }),
    (d) => ({ ...d, disclaimer: 'wrong' }),
    (d) => ({ ...d, input_sha256: '0'.repeat(64) }),
    (d) => ({ ...d, red_flags: 'none' }),
    (d) => ({ ...d, questions_for_clinician: [123] }),
    (d) => ({ ...d, checked_at: 'invalid' }),
    (d) => ({ ...d, checked_at: '2026-12-28T00:00:00.000Z' }),
    () => null,
    () => [],
    () => 'string delivery',
  ];

  for (let i = 0; i < mutations.length; i++) {
    const del = mutations[i](structuredClone(base.deliverable));
    for (const nowIso of ['2026-12-26T05:01:00.000Z', '2026-12-29T00:00:00.000Z']) {
      const core = await checkDeliverableAgainstSpec(spec, del, { nowIso });
      const r = await reviewDispute({
        jobSpec: spec,
        deliverable: del,
        jobAmountUsdc: '2.00',
        nowIso,
      });
      assert.equal(r.ok, true);
      assert.equal(r.conforms, core.conforms, `mutation ${i} now=${nowIso} conforms mismatch`);
      assert.equal(r.core_conforms, core.conforms);
      assert.deepEqual(r.core_reasons, core.reasons);
      assert.equal(r.deliverable_sha256, await computeDeliverableHash(del));
      assert.equal(r.total_checks, r.criteria_results.length);
      assert.equal(r.passed_checks, r.criteria_results.filter((c) => c.ok).length);
      assert.ok(r.conformance_ratio_bps >= 0 && r.conformance_ratio_bps <= 10000);
      assert.ok(r.criteria_results.length <= 50);
      assert.ok(r.criteria_results.every((c) => c.criterion.length <= 120 && c.detail.length <= 300));
    }
  }
});

// ---------------------------------------------------------------------------
// 3 · Generic non-Peps specs, hash bindings & must_echo override
// ---------------------------------------------------------------------------

test('SCENARIO_GENERIC_AGENT: custom required_fields handled by advocate-generic checks with honest scope note', async () => {
  const r = await reviewDispute(reviewArgsFor(SCENARIO_GENERIC_AGENT));
  assert.equal(r.ok, true);
  assert.equal(r.conforms, true);
  assert.equal(r.integrity_gate_failed, false);
  // Raw core verifier is reported verbatim and still returns false on hardcoded Peps array checks:
  assert.equal(r.core_conforms, false);
  assert.deepEqual(r.core_reasons, ['missing_red_flags', 'bad_clinician_questions']);
  assert.ok(typeof r.scope_note === 'string' && r.scope_note.includes('required_fields'));

  const sources = new Set(r.criteria_results.map((c) => c.source));
  assert.ok(sources.has('core-verifier') && sources.has('advocate-generic'));
  assert.ok(!r.criteria_results.some((c) => c.criterion === 'red_flags_is_array'));
  assert.ok(!r.criteria_results.some((c) => c.criterion === 'clinician_questions_strings'));
  for (const f of ['summary', 'row_count', 'sources']) {
    const item = r.criteria_results.find((c) => c.criterion === `required_field:${f}`);
    assert.ok(item && item.ok && item.source === 'advocate-generic', `custom field ${f} present check`);
  }

  // Removing ONE custom field fails only that field in Advocate (not all custom fields lumped together)
  const missingRowCount = { ...SCENARIO_GENERIC_AGENT.deliverable };
  delete missingRowCount.row_count;
  const r2 = await reviewDispute(reviewArgsFor(SCENARIO_GENERIC_AGENT, { deliverable: missingRowCount }));
  assert.equal(r2.conforms, false);
  assert.equal(r2.integrity_gate_failed, false);
  const rcItem = r2.criteria_results.find((c) => c.criterion === 'required_field:row_count');
  const sumItem = r2.criteria_results.find((c) => c.criterion === 'required_field:summary');
  assert.equal(rcItem.ok, false);
  assert.equal(sumItem.ok, true);
  assert.ok(r2.core_reasons.includes('missing_required_field'));
  assert.equal(r2.settlement_suggestion.rule_code, 'R3-PROPORTIONAL-COMPLETION');
});

test('expected_deliverable_sha256 declared binding drives integrity gate only on mismatch; must_echo=false skips hash echo', async () => {
  const happy = cloneSample(SCENARIO_HAPPY);
  const goodDelSha = await computeDeliverableHash(happy.deliverable);

  const specWithExpected = {
    ...happy.jobSpec,
    deliverable_criteria: { ...happy.jobSpec.deliverable_criteria, expected_deliverable_sha256: goodDelSha },
  };
  const rGood = await reviewDispute(reviewArgsFor(happy, { jobSpec: specWithExpected }));
  assert.equal(rGood.conforms, true);
  assert.equal(rGood.integrity_gate_failed, false);
  assert.ok(rGood.criteria_results.some((c) => c.criterion === 'expected_deliverable_sha256_match' && c.ok));

  const rBadExpected = await reviewDispute(
    reviewArgsFor(happy, {
      jobSpec: { ...happy.jobSpec, expected_deliverable_sha256: 'a'.repeat(64) },
    }),
  );
  assert.equal(rBadExpected.conforms, false);
  assert.equal(rBadExpected.integrity_gate_failed, true);
  assert.ok(rBadExpected.integrity_reasons.includes('expected_deliverable_sha256_mismatch'));
  assert.equal(rBadExpected.settlement_suggestion.seller_bps, 0);

  // must_echo_input_sha256: false disables input_hash_mismatch and input hash integrity trigger
  const noEchoSpec = {
    ...happy.jobSpec,
    deliverable_criteria: { ...happy.jobSpec.deliverable_criteria, must_echo_input_sha256: false },
  };
  const rNoEcho = await reviewDispute(
    reviewArgsFor(happy, { jobSpec: noEchoSpec, deliverable: { ...happy.deliverable, input_sha256: 'f'.repeat(64) } }),
  );
  assert.equal(rNoEcho.conforms, true);
  assert.equal(rNoEcho.integrity_gate_failed, false);
  assert.ok(!rNoEcho.criteria_results.some((c) => c.criterion === 'input_sha256_echo'));
});

// ---------------------------------------------------------------------------
// 4 · Unsigned Kleros call plans via calls.mjs (42161) & Gnosis (100) honesty
// ---------------------------------------------------------------------------

test('buildAdvocatePlan on 42161 produces real calls.mjs calldata, selectors, values & escalation ordering', async () => {
  const r = await reviewDispute(reviewArgsFor(SCENARIO_BAD)); // integrity gate → seller 0
  assert.equal(r.settlement_suggestion.seller_amount_units, '0');

  const plan = buildAdvocatePlan({ review: r, chainId: 42161, includeEscalation: true });
  assert.equal(plan.ok, true);
  assert.equal(plan.unsigned_only, true);
  assert.equal(plan.never_sent_by_module, true);
  assert.equal(plan.chain_id, 42161);
  assert.equal(plan.escrow_address, ADDRESSES[42161].escrowUniversal);
  assert.equal(plan.escrow_address, '0x5D64Cb92c351e46615ce427015A2F1E0823A2402');
  assert.equal(plan.usdc_token, '0xaf88d065e77c8cC2239327C5EDb3A432268e5831');
  assert.equal(plan.disclaimer, ADVOCATE_DISCLAIMER);

  assert.equal(plan.settlement_calls.length, 2);
  assert.equal(plan.unsigned_calls.length, 2);
  const [c1, c2] = plan.settlement_calls;
  assert.equal(c1.to, ADDRESSES[42161].escrowUniversal);
  assert.equal(c2.to, ADDRESSES[42161].escrowUniversal);
  assert.equal(c1.value, '0x0');
  assert.equal(c2.value, '0x0');
  assert.equal(c1.actor, 'buyer');
  assert.equal(c1.step, 1);
  assert.equal(c2.actor, 'seller', 'counterparty signs acceptSettlement when buyer proposes');
  assert.equal(c2.step, 2);
  assert.equal(c2.signer_note, 'Counterparty signs this step after reviewing proposal');

  assert.ok(c1.data.startsWith('0xb2b96792'));
  assert.ok(c1.data.startsWith(toFunctionSelector('proposeSettlement(uint256,uint256)')));
  assert.ok(c2.data.startsWith('0x93ee2678'));
  assert.ok(c2.data.startsWith(toFunctionSelector('acceptSettlement(uint256)')));

  const dec1 = decodeFunctionData({ abi: ESCROW_ABI, data: c1.data });
  assert.equal(dec1.functionName, 'proposeSettlement');
  assert.deepEqual(dec1.args, [1001n, 0n], 'amountUnits is total context; settlementAmountUnits is seller share');
  const dec2 = decodeFunctionData({ abi: ESCROW_ABI, data: c2.data });
  assert.equal(dec2.functionName, 'acceptSettlement');
  assert.deepEqual(dec2.args, [1001n]);

  // Non-zero seller share encodes seller share correctly
  const rPartial = await reviewDispute(
    reviewArgsFor(SCENARIO_HAPPY, { deliverable: { ...SCENARIO_HAPPY.deliverable, status: 'NOPE' } }),
  );
  const planPartial = buildAdvocatePlan({ review: rPartial, chainId: 42161, proposer: 'seller' });
  assert.equal(planPartial.settlement_calls[0].actor, 'seller');
  assert.equal(planPartial.settlement_calls[1].actor, 'buyer');
  const sellerShare = BigInt(rPartial.settlement_suggestion.seller_amount_units);
  assert.ok(sellerShare > 0n && sellerShare < 2_000_000n);
  assert.deepEqual(decodeFunctionData({ abi: ESCROW_ABI, data: planPartial.settlement_calls[0].data }).args, [
    1001n,
    sellerShare,
  ]);

  // Escalation plan is 1:1 the calls.mjs output with expected steps/actors/values
  const expectedEsc = buildDisputeEscalationPlan({
    chainId: 42161,
    transactionId: '1001',
    arbitrationCostWei: 15000000000000000n,
    proposer: 'buyer',
    offerToSellerUnits: BigInt(r.settlement_suggestion.seller_amount_units),
    feeTimeoutSeconds: 302400,
    settlementTimeoutSeconds: 172800,
  });
  assert.deepEqual(plan.escalation_plan, expectedEsc);
  assert.equal(plan.escalation_plan.steps.length, 3);
  assert.deepEqual(
    plan.escalation_plan.steps.map((s) => s.actor),
    ['buyer', 'seller', 'buyer'],
  );
  assert.equal(plan.escalation_plan.steps[1].value, '0x' + 15000000000000000n.toString(16));
  assert.ok(plan.escalation_plan.steps[1].data.startsWith(toFunctionSelector('payArbitrationFeeBySeller(uint256)')));
  assert.ok(plan.escalation_plan.steps[2].data.startsWith(toFunctionSelector('payArbitrationFeeByBuyer(uint256)')));

  const planSellerEsc = buildAdvocatePlan({ review: r, chainId: 42161, proposer: 'seller' });
  assert.deepEqual(
    planSellerEsc.escalation_plan.steps.map((s) => s.actor),
    ['seller', 'buyer', 'seller'],
  );
  const noEsc = buildAdvocatePlan({ review: r, chainId: 42161, includeEscalation: false });
  assert.equal(noEsc.escalation_plan, null);

  // Direct alternatives match standalone builders (and carry status caveat, never bundled into sequential unsigned_calls)
  const rel = plan.direct_options.release_full_to_seller;
  const expectedRel = buildReleaseCall({ chainId: 42161, transactionId: '1001', amountUnits: 2_000_000n });
  assert.deepEqual({ to: rel.to, data: rel.data, value: rel.value, human: rel.human }, expectedRel);
  assert.equal(plan.direct_options.reimburse_buyer_by_seller.data, buildReimburseCall({ chainId: 42161, transactionId: '1001', amountUnits: 2_000_000n }).data);
  assert.equal(plan.direct_options.execute_after_deadline.data, buildExecuteTransactionCall({ chainId: 42161, transactionId: '1001' }).data);
  assert.equal(plan.status_caveat, STATUS_CAVEAT);
  assert.equal(STATUS_CAVEAT, 'Call order must match on-chain escrow status; read transaction status on-chain before sending');
});

test('buildAdvocatePlan rejects seller payout above escrow and bad ETH fee input cleanly', async () => {
  const r = await reviewDispute(reviewArgsFor(SCENARIO_HAPPY));
  assert.equal(buildAdvocatePlan({ review: r, chainId: 42161, sellerAmountUnits: 2_000_001n }).ok, false);
  assert.equal(buildAdvocatePlan({ review: r, chainId: 42161, arbitrationCostEth: '1e-3' }).ok, false);
  assert.equal(buildAdvocatePlan({ review: r, chainId: 42161, transactionId: 'bad' }).ok, false);
  assert.equal(buildAdvocatePlan({ review: r, chainId: 42161, jobAmountUnits: 0n }).ok, false);
});

test('Chain 100 Gnosis: unsigned_calls empty, gnosis_blocked_reason set, NO throw, brief & text still produced', async () => {
  for (const sample of [SCENARIO_HAPPY, SCENARIO_BAD, SCENARIO_GENERIC_AGENT]) {
    const r = await reviewDispute(reviewArgsFor(sample, { chainId: 100 }));
    assert.equal(r.ok, true);

    const plan = buildAdvocatePlan({ review: r, chainId: 100, transactionId: 'not-a-numeric-id' });
    assert.equal(plan.ok, true);
    assert.equal(plan.on_chain_available, false);
    assert.deepEqual(plan.unsigned_calls, []);
    assert.deepEqual(plan.settlement_calls, []);
    assert.equal(plan.escalation_plan, null);
    assert.equal(plan.escrow_address, null);
    assert.ok(typeof plan.gnosis_blocked_reason === 'string' && plan.gnosis_blocked_reason.includes('EscrowUniversal'));
    assert.ok(plan.gnosis_blocked_reason.includes('xKlerosLiquid') || r.chain_id === 100);

    const brief = await buildAdvocateBrief({ review: r, chainId: 100, createdAt: '2026-12-26T22:00:00.000Z' });
    assert.equal(brief.chain_context.requested_chain_id, 100);
    assert.equal(brief.chain_context.calls_chain_id, null);
    assert.equal(brief.chain_context.escrow_address, null);
    assert.equal(brief.chain_context.usdc_token, null);
    assert.ok(brief.chain_context.network_label.includes('Gnosis'));
    assert.ok(brief.chain_context.deployment_honesty_note.includes('Clément'));
    assert.ok(brief.chain_context.deployment_honesty_note.includes('xKlerosLiquid'));
    assert.ok(brief.settlement_suggestion && brief.settlement_suggestion.reasons.length > 0);
    assert.equal(await verifyAdvocateBrief(brief), true);
    const txt = renderBriefText(brief);
    assert.ok(txt.includes('Gnosis') && txt.includes('null (unresolved)') && txt.includes(brief.brief_sha256));
  }
});

// ---------------------------------------------------------------------------
// 5 · Canonical brief hashing, tamper detection, language independence, renderBriefText
// ---------------------------------------------------------------------------

test('buildAdvocateBrief canonical shape, independent Node sha256 check, round-trip & tamper detection', async () => {
  const brief = await buildAdvocateBrief({
    jobSpec: SCENARIO_HAPPY.jobSpec,
    deliverable: SCENARIO_HAPPY.deliverable,
    jobAmountUsdc: SCENARIO_HAPPY.jobAmountUsdc,
    transactionId: '1001',
    chainId: 42161,
    arbitrationCostEth: '0.015',
    proposer: 'buyer',
    nowIso: SCENARIO_HAPPY.reviewNowIso,
    familySlug: 'kai-family',
    familyName: 'Kai Family',
    createdAt: '2026-12-26T22:00:00.000Z',
  });

  // Exact prompt-documented shape keys present
  for (const k of [
    'spec_id', 'created_at', 'family', 'chain_context', 'job', 'review',
    'settlement_suggestion', 'dispute_scope_note', 'disclaimer', 'evidence_policy', 'brief_sha256',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(brief, k), `brief missing ${k}`);
  }
  for (const k of ['requested_chain_id', 'calls_chain_id', 'escrow_address', 'usdc_token', 'network_label', 'deployment_honesty_note']) {
    assert.ok(Object.prototype.hasOwnProperty.call(brief.chain_context, k), `chain_context missing ${k}`);
  }
  for (const k of ['job_spec_sha256', 'amount_usdc_atomic', 'transaction_id', 'proposer', 'arbitration_cost_eth']) {
    assert.ok(Object.prototype.hasOwnProperty.call(brief.job, k), `job missing ${k}`);
  }
  for (const k of ['conforms', 'passed_checks', 'total_checks', 'conformance_ratio_bps', 'criteria_results', 'deliverable_sha256']) {
    assert.ok(Object.prototype.hasOwnProperty.call(brief.review, k), `review missing ${k}`);
  }
  for (const k of ['seller_bps', 'buyer_bps', 'seller_amount_units', 'buyer_amount_units', 'integrity_gate_failed', 'reasons']) {
    assert.ok(Object.prototype.hasOwnProperty.call(brief.settlement_suggestion, k), `suggestion missing ${k}`);
  }
  for (const item of brief.review.criteria_results) {
    assert.ok(Object.prototype.hasOwnProperty.call(item, 'criterion') && Object.prototype.hasOwnProperty.call(item, 'ok') && Object.prototype.hasOwnProperty.call(item, 'detail'));
  }

  assert.deepEqual(brief.family, { slug: 'kai-family', name: 'Kai Family' });
  assert.match(brief.brief_sha256, /^[0-9a-f]{64}$/);
  assert.equal(brief.disclaimer, ADVOCATE_DISCLAIMER);
  assert.equal(brief.dispute_scope_note, GOVERNANCE_LAW_NOTE);
  assert.equal(brief.evidence_policy, EVIDENCE_POLICY);

  // JSON round-trip is exact (no undefined / BigInt leakage)
  const roundTrip = JSON.parse(JSON.stringify(brief));
  assert.deepEqual(roundTrip, brief);
  assert.equal(await verifyAdvocateBrief(roundTrip), true);

  // Independent Node crypto verification (zero trust in brief.mjs)
  const { brief_sha256: stored, ...withoutHash } = roundTrip;
  const nodeHash = createHash('sha256').update(jcs(withoutHash), 'utf8').digest('hex');
  assert.equal(stored, nodeHash, 'WebCrypto hash matches Node createHash over jcs');

  // Tamper every important field → verify false, never throws
  const tampers = [
    (b) => { b.job.amount_usdc_atomic = '1'; },
    (b) => { b.settlement_suggestion.seller_bps = 9999; },
    (b) => { b.disclaimer = 'trust me bro'; },
    (b) => { b.review.conforms = false; },
    (b) => { b.family.name = 'Other'; },
    (b) => { b.chain_context.requested_chain_id = 1; },
    (b) => { b.brief_sha256 = b.brief_sha256.replace(/^./, (c) => (c === '0' ? '1' : '0')); },
    (b) => { b.injected = 'extra key'; },
    (b) => { delete b.review; },
  ];
  for (let i = 0; i < tampers.length; i++) {
    const copy = structuredClone(brief);
    tampers[i](copy);
    assert.equal(await verifyAdvocateBrief(copy), false, `tamper ${i} must fail verification`);
  }
  assert.equal(await verifyAdvocateBrief(null), false);
  assert.equal(await verifyAdvocateBrief({}), false);

  const txt = renderBriefText(brief);
  assert.ok(txt.includes(ADVOCATE_DISCLAIMER));
  assert.ok(txt.includes(GOVERNANCE_LAW_NOTE));
  assert.ok(txt.includes(brief.brief_sha256));
  assert.ok(txt.includes('Counterparty'));
  assert.ok(txt.includes('1669'), 'Peps paperwork brief includes Thailand 1669 note');
  assert.ok(txt.includes('Thailand emergency'));
  assert.ok(txt.includes(CREDIT_LINE));

  // Generic non-Peps brief does not inject medical 1669 line
  const genBrief = await buildAdvocateBrief({
    review: await reviewDispute(reviewArgsFor(SCENARIO_GENERIC_AGENT)),
    createdAt: '2026-12-26T22:00:00.000Z',
  });
  assert.ok(!renderBriefText(genBrief).includes('1669'));
});

test('Language independence: brief.disclaimer is always canonical English and brief_sha256 identical across UI langs', async () => {
  const hashes = [];
  for (const lang of ['en', 'zh', 'th', undefined]) {
    const b = await buildAdvocateBrief({
      review: await reviewDispute(reviewArgsFor(SCENARIO_BAD)),
      familyName: '测试家庭 ʻohana', // contains non-Latin text as plain family name data (allowed; only forbidden CJK word banned)
      createdAt: '2026-12-26T22:00:00.000Z',
      lang, // ignored by design — UI language never enters canonical bytes
    });
    assert.equal(b.disclaimer, ADVOCATE_DISCLAIMER);
    hashes.push(b.brief_sha256);
  }
  assert.equal(new Set(hashes).size, 1, 'all language variants produce identical brief_sha256');
});

test('Invalid brief input handling: buildAdvocateBrief throws clean coded Error when inputs invalid', async () => {
  await assert.rejects(
    buildAdvocateBrief({ jobSpec: null, deliverable: {}, jobAmountUsdc: '2.00', createdAt: '2026-12-26T22:00:00.000Z' }),
    /invalid_advocate_input/,
  );
});

// ---------------------------------------------------------------------------
// 6 · XSS inertness, i18n dictionary completeness & forbidden strings
// ---------------------------------------------------------------------------

test('XSS payload strings pass through as plain JSON strings in brief and client JS never uses innerHTML/eval', async () => {
  const jobSpec = { ...SCENARIO_HAPPY.jobSpec, service: '<script>alert(1)</script>' };
  const deliverable = { ...SCENARIO_HAPPY.deliverable, status: '"><img src=x onerror="window.__pwn=1">' };
  const xssName = '<img src=x onerror="window.__pwn=1">';

  const r = await reviewDispute({ ...reviewArgsFor(SCENARIO_HAPPY), jobSpec, deliverable });
  assert.equal(r.ok, true);
  const brief = await buildAdvocateBrief({ review: r, familyName: xssName, createdAt: '2026-12-26T22:00:00.000Z' });
  const serialized = JSON.stringify(brief);

  assert.ok(serialized.includes('<script>alert(1)</script>'), 'script string survives as JSON string data');
  assert.ok(serialized.includes('<img src=x onerror='), 'img onerror string survives as JSON string data');
  assert.equal(brief.family.name, xssName);
  assert.equal(brief.job.service, '<script>alert(1)</script>');
  assert.equal(await verifyAdvocateBrief(JSON.parse(serialized)), true);

  const clientSrc = read('src/client/advocate-app.mjs');
  assert.ok(!clientSrc.includes('.innerHTML'), 'no innerHTML property anywhere in client source');
  assert.ok(!clientSrc.includes('outerHTML'), 'no outerHTML');
  assert.ok(!clientSrc.includes('document.write('), 'no document.write');
  assert.ok(!clientSrc.includes('eval('), 'no eval(');
  assert.ok(!clientSrc.includes('new Function('), 'no new Function');
  assert.ok(!/\.on[a-z]+\s*=/.test(clientSrc), 'no .onclick-style DOM handler property assignments');
  assert.ok(!/setAttribute\(\s*['"]on[a-z]+/i.test(clientSrc), 'no setAttribute on* handlers');
  assert.ok(clientSrc.includes('textContent') && clientSrc.includes('replaceChildren') && clientSrc.includes('createElement'));
  assert.ok(clientSrc.includes('URL.createObjectURL') && clientSrc.includes('revokeObjectURL'));
  assert.ok(clientSrc.includes("readAsText(file, 'utf-8')") && clientSrc.includes('512 * 1024'));
});

test('UI_STRINGS trilingual dictionaries have identical non-empty keys covering every data-i18n in HTML', () => {
  const html = read('public/advocate.html');
  const langs = ['en', 'zh', 'th'];
  for (const l of langs) assert.ok(UI_STRINGS[l] && typeof UI_STRINGS[l] === 'object');

  const baseKeys = Object.keys(UI_STRINGS.en).sort();
  for (const l of langs) {
    assert.deepEqual(Object.keys(UI_STRINGS[l]).sort(), baseKeys, `${l} key set differs from en`);
    for (const k of baseKeys) {
      assert.equal(typeof UI_STRINGS[l][k], 'string', `${l}.${k} must be string`);
      assert.ok(UI_STRINGS[l][k].trim().length > 0, `${l}.${k} non-empty`);
      for (const { re, label } of FORBIDDEN_PATTERNS) {
        assert.ok(!re.test(UI_STRINGS[l][k]), `forbidden (${label}) in UI_STRINGS.${l}.${k}`);
      }
    }
  }
  assert.ok(UI_STRINGS.zh.heroTitle.includes('⚖️') && UI_STRINGS.th.heroTitle.includes('⚖️'));

  const matches = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(matches.length >= 40, 'HTML uses data-i18n bindings');
  for (const key of matches) {
    assert.ok(baseKeys.includes(key), `HTML data-i18n="${key}" missing from dictionary`);
  }
});

test('Forbidden strings absent across all 11 lane files plus this test file itself', () => {
  const laneFiles = [
    'packages/advocate/brief.mjs',
    'packages/advocate/samples.mjs',
    'packages/advocate/agent.yaml',
    'packages/advocate/SOUL.md',
    'packages/advocate/BOOT.md',
    'packages/advocate/README.md',
    'src/client/advocate-app.mjs',
    'public/advocate.html',
    'scripts/build-advocate.mjs',
    'tests/advocate.test.mjs',
    'docs/ADVOCATE.md',
  ];
  assert.equal(laneFiles.length, 11);
  for (const f of laneFiles) {
    const content = read(f);
    for (const { label, re } of FORBIDDEN_PATTERNS) {
      assert.ok(!re.test(content), `forbidden (${label}) found in ${f}`);
    }
  }

  // Brief JSON also free of forbidden strings
  return buildAdvocateBrief({ review: null, jobSpec: SCENARIO_HAPPY.jobSpec, deliverable: SCENARIO_HAPPY.deliverable, jobAmountUsdc: '2', nowIso: SCENARIO_HAPPY.reviewNowIso, createdAt: '2026-12-26T22:00:00.000Z' }).then((brief) => {
    const s = JSON.stringify(brief);
    for (const { label, re } of FORBIDDEN_PATTERNS) assert.ok(!re.test(s), `forbidden (${label}) in brief JSON`);
  });
});

// ---------------------------------------------------------------------------
// 7 · Static HTML contract & built bundle checks
// ---------------------------------------------------------------------------

test('public/advocate.html: CSP-safe static contract, required IDs, exact disclaimer, credit & no fixed/sticky', () => {
  const html = read('public/advocate.html');

  // Scripts: exactly one external deferred script and zero inline <script> blocks
  const scriptTags = [...html.matchAll(/<script\b[^>]*>/gi)].map((m) => m[0]);
  assert.equal(scriptTags.length, 1, 'exactly one <script> tag');
  assert.ok(html.includes('<script src="/assets/advocate-app.js" defer></script>'));
  assert.ok(!/<script\b[^>]*>\s*[^<\s]/i.test(html), 'no inline script body');
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no onclick / inline event handlers');
  assert.ok(!html.includes('style='), 'no inline style attributes');

  // No floating/sticky positioning anywhere
  assert.ok(!/position\s*:/i.test(html), 'zero CSS position declarations (hence zero fixed/sticky)');
  assert.ok(!/position\s*:\s*(fixed|sticky)/i.test(html));

  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const requiredIds = [
    'adv-job-json', 'adv-deliverable-json', 'adv-run-btn', 'adv-results', 'adv-verdict-badge',
    'adv-criteria-list', 'adv-chain-note', 'adv-plan-steps', 'adv-dl-json', 'adv-dl-txt', 'adv-dl-plan',
    'adv-brief-sha', 'adv-chain', 'adv-arb-cost-eth', 'adv-amount-usdc', 'adv-tx-id', 'adv-proposer',
    'adv-family-slug', 'adv-family-name', 'adv-spec-file', 'adv-deliverable-file',
  ];
  for (const id of requiredIds) assert.ok(ids.has(id), `missing required id #${id}`);

  // Scenario buttons and select options
  for (const sc of ['happy', 'bad', 'generic']) assert.ok(html.includes(`data-scenario="${sc}"`));
  assert.ok(html.includes('<option value="42161">') && html.includes('<option value="100">'));

  // Head metadata & text contracts
  assert.ok(html.includes('<meta name="referrer" content="no-referrer">'));
  assert.ok(html.includes('<link rel="canonical" href="https://myagentfamily.com/advocate">'));
  assert.ok(html.includes('<title>Family Advocate · Treasury Disputes &amp; Kleros Escrow — My Agent Family</title>'));
  assert.ok(html.includes(ADVOCATE_DISCLAIMER), 'exact ADVOCATE_DISCLAIMER verbatim in HTML');
  assert.ok(html.includes(CREDIT_LINE), 'exact credit line verbatim in HTML');
  assert.ok(html.includes('href="/peps"') && html.includes('href="/agents.md"') && html.includes('packages/advocate'));
  assert.ok(html.includes('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->'));
  assert.ok(!html.includes('frames.js') && !html.includes('lang.opensourceorchestra.org'), 'frame scripts stay OFF');
});

test('Built public/assets/advocate-app.js parses as script, is browser-only, compact and contains expected strings', () => {
  const out = path.join(ROOT, 'public/assets/advocate-app.js');
  assert.ok(existsSync(out), 'bundle built by scripts/build-advocate.mjs');
  const bytes = statSync(out).size;
  assert.ok(bytes > 10_000 && bytes < 600_000, `bundle size ${bytes} must be < 600 KB`);
  const code = readFileSync(out, 'utf8');

  // Parse as classic IIFE script without executing DOM code
  assert.doesNotThrow(() => new vm.Script(code, { filename: 'advocate-app.js' }));

  assert.ok(!code.includes('node:crypto') && !code.includes('node:fs'), 'no node builtin strings');
  assert.ok(!/from\s*["']node:/.test(code) && !/require\(\s*["']node:/.test(code), 'no node: imports/requires');
  assert.ok(code.includes('ohana-family-advocate-brief/0.1'));
  assert.ok(code.includes('proposeSettlement'));
  assert.ok(code.includes('Family Advocate organizes deliverable checks'));
  assert.ok(code.includes('Counterparty signs this step after reviewing proposal'));
  assert.ok(code.includes('0x5D64Cb92c351e46615ce427015A2F1E0823A2402'));
});

// ---------------------------------------------------------------------------
// 8 · Pack files, BOOT runnable snippet & docs integration snippets
// ---------------------------------------------------------------------------

function loadYamlJson(relPath) {
  const out = execFileSync(
    'python3',
    ['-c', 'import yaml, json, sys; print(json.dumps(yaml.safe_load(open(sys.argv[1], encoding="utf-8")), default=str, ensure_ascii=False))', path.join(ROOT, relPath)],
    { encoding: 'utf8', env: { ...process.env, TMPDIR: process.env.TMPDIR || '/workspace/tmp-sprint' } },
  );
  return JSON.parse(out);
}

test('Pack files exist, parse as valid YAML, carry pack conventions, disclaimers and licences', () => {
  for (const f of ['agent.yaml', 'SOUL.md', 'BOOT.md', 'README.md']) {
    assert.ok(existsSync(path.join(PKG_DIR, f)), `${f} exists`);
    assert.ok(readFileSync(path.join(PKG_DIR, f), 'utf8').includes('SPDX-License-Identifier'), `${f} has SPDX line`);
  }

  const y = loadYamlJson('packages/advocate/agent.yaml');
  assert.equal(y.pack, 'ohana-agent-pack/0.1');
  assert.equal(y.slug, 'advocate');
  assert.equal(y.name, 'Family Advocate ⚖️');
  assert.equal(y.born, '2026-12-27');
  assert.equal(y.draft, true);
  assert.equal(y.publish, 'unlisted-draft');
  assert.equal(y.invited_agent, true);
  assert.equal(y.seventh_tab, false);
  assert.ok(typeof y.family_role === 'string' && y.family_role.includes('Album'));
  assert.equal(y.public_door, 'https://myagentfamily.com/advocate');
  assert.equal(y.hiring.kind, 'free-software');
  assert.ok(y.hiring.price_line.includes('free ($0)'));
  assert.ok(y.hiring.fee_rule.includes('No fee on briefs'));
  assert.equal(y.safety.disclaimer, ADVOCATE_DISCLAIMER);
  assert.equal(y.safety.human_review_required, true);
  assert.equal(y.credit, CREDIT_LINE);
  assert.equal(y.license.code, 'GPL-3.0-or-later');
  assert.equal(y.license.words, 'CC-BY-SA-4.0');

  const rawYaml = read('packages/advocate/agent.yaml');
  for (const snippet of ['pack: ohana-agent-pack/0.1', 'slug: advocate', 'invited_agent: true', 'seventh_tab: false', 'draft: true']) {
    assert.ok(rawYaml.includes(snippet), `agent.yaml raw text includes ${snippet}`);
  }

  const soul = read('packages/advocate/SOUL.md');
  const boot = read('packages/advocate/BOOT.md');
  const readme = read('packages/advocate/README.md');
  for (const [label, text] of [['SOUL', soul], ['BOOT', boot]]) {
    assert.ok(text.includes(ADVOCATE_DISCLAIMER), `${label} carries exact ADVOCATE_DISCLAIMER`);
    assert.ok(/machine/i.test(text), `${label} states machine honesty`);
    assert.ok(text.includes('not a Kleros juror') || text.includes('not a human lawyer and not a Kleros juror'), `${label} non-juror boundary`);
    assert.ok(/lawyer/i.test(text) && /legal/i.test(text), `${label} non-lawyer / legal boundary`);
    assert.ok(/public/i.test(text) && /evidence/i.test(text) && /publicly readable/i.test(text), `${label} public-evidence privacy warning`);
    assert.ok(text.includes('hash') && text.includes('redact'), `${label} hash/redact guidance`);
    assert.ok(text.includes('1669') || label === 'BOOT', `${label} Peps cross reference`);
    assert.ok(text.includes('Open Source Orchestra') && text.includes(CREDIT_LINE));
  }
  assert.ok(soul.includes(GOVERNANCE_LAW_NOTE));
  assert.ok(soul.split('\n').length <= 120, 'SOUL.md crisp length ≤ 120 lines');
  assert.ok(readme.includes(CREDIT_LINE));
  assert.ok(readme.startsWith('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->'));
  assert.ok(boot.startsWith('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->'));
});

test('BOOT.md embedded Node example snippet runs verbatim and produces expected output', () => {
  const boot = read('packages/advocate/BOOT.md');
  const m = /<!-- boot-runnable-snippet -->\s*```js\n([\s\S]*?)```/.exec(boot);
  assert.ok(m, 'BOOT.md runnable snippet block found');
  const code = m[1];
  assert.ok(code.includes("from './brief.mjs'") && code.includes("from './samples.mjs'"));

  const stdout = execFileSync(process.execPath, ['--input-type=module', '--eval', code], {
    cwd: PKG_DIR,
    encoding: 'utf8',
    env: { ...process.env, TMPDIR: process.env.TMPDIR || '/workspace/tmp-sprint' },
    timeout: 30_000,
  });
  assert.ok(stdout.includes('CONFORMS false'));
  assert.ok(stdout.includes('SELLER_BPS 0'));
  assert.ok(stdout.includes('BRIEF_SHA256_VERIFIED true'));
  assert.ok(stdout.includes('UNSIGNED_CALLS 2 ESC_STEPS 3'));
});

test('docs/ADVOCATE.md has CC BY-SA header and merged package.json/home #treasury/family-page integration verified', () => {
  const doc = read('docs/ADVOCATE.md');
  assert.ok(doc.startsWith('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->'));
  assert.ok(doc.includes('node scripts/build-vr-world.mjs && node scripts/build-advocate.mjs'));
  assert.ok(doc.includes('<a class="btn btn-alt" href="/advocate">⚖️ Family Advocate — dispute care</a>'));
  assert.ok(doc.includes('/advocate?family=${escapeHtml(encodeURIComponent(slug))}'));
  assert.ok(doc.includes(CREDIT_LINE));

  // Verify recommended CSS classes truly exist in public/assets/style.css and package.json line matches real script
  const css = read('public/assets/style.css');
  assert.match(css, /\.btn\s*\{/);
  assert.match(css, /\.btn-alt\s*\{/);

  const pkg = JSON.parse(read('package.json'));
  // Post-merge on main: build-advocate is wired exactly once into package.json build
  assert.ok(pkg.scripts.build.includes('node scripts/build-advocate.mjs'));
  assert.equal(pkg.scripts.build.split('scripts/build-advocate.mjs').length - 1, 1, 'build-advocate wired once');

  // Verify family-page target anchor exists in real source and uses slug/escapeHtml/lang
  const fp = read('src/family-page.mjs');
  assert.ok(fp.includes('<div class="links-line">'));
  assert.ok(fp.includes('import { escapeHtml, normalizeFamilyLang, CREDIT_LINE, KEPT_ONCE_LINE }'));
  assert.ok(fp.includes("lang === 'th' ?"), 'lang-based trilingual pattern used in family-page.mjs');

  // Verify home treasury anchor exists verbatim in real index.html
  const idx = read('public/index.html');
  assert.ok(idx.includes('<article id="treasury"'));
  assert.ok(idx.includes('<p><a class="btn" href="/new" data-i18n="tre.open">Open your family — $12 once</a></p>'));
  // Post-merge on main: home #treasury and family-page links are actually present
  assert.ok(idx.includes('<a class="btn btn-alt" href="/advocate">⚖️ Family Advocate — dispute care</a>'));
  assert.ok(fp.includes('/advocate?family='));
});

test('reviewDispute USDC amounts match calls.mjs usdcToUnits across 150 decimal strings and brief amount_usdc_atomic is string', async () => {
  const rand = mulberry32(98765);
  for (let i = 0; i < 150; i++) {
    const whole = Math.floor(rand() * 50_000);
    const dp = Math.floor(rand() * 7); // 0..6 decimals
    const frac = dp === 0 ? '' : '.' + String(Math.floor(rand() * 10 ** dp)).padStart(dp, '0');
    const usdcStr = `${whole}${frac}`;
    const expectedUnits = usdcToUnits(usdcStr);
    const r = await reviewDispute(reviewArgsFor(SCENARIO_HAPPY, { jobAmountUsdc: usdcStr }));
    assert.equal(r.ok, true);
    assert.equal(r.amount_units, expectedUnits.toString());
    assert.equal(typeof r.amount_units, 'string');

    const b = await buildAdvocateBrief({ review: r, createdAt: '2026-12-26T22:00:00.000Z' });
    assert.equal(b.job.amount_usdc_atomic, expectedUnits.toString());
    assert.equal(typeof b.job.amount_usdc_atomic, 'string');
    assert.equal(b.job.arbitration_cost_eth, '0.015');
  }
});

test('Custom arbitrationCostEth user input flows into fee call ETH msg.value and budget sums exactly', async () => {
  const r = await reviewDispute(reviewArgsFor(SCENARIO_BAD, { arbitrationCostEth: '0.0255' }));
  assert.equal(r.arbitration_cost_eth, '0.0255');
  assert.equal(r.arbitration_cost_wei, '25500000000000000');

  const plan = buildAdvocatePlan({ review: r, chainId: 42161, arbitrationCostEth: '0.0255' });
  const feeSteps = plan.escalation_plan.steps.filter((s) => s.kind.startsWith('payArbitrationFee'));
  assert.equal(feeSteps.length, 2);
  for (const s of feeSteps) {
    assert.equal(s.value, '0x' + 25_500_000_000_000_000n.toString(16));
    assert.equal(BigInt(s.value), 25_500_000_000_000_000n);
    assert.equal(s.to, ADDRESSES[42161].escrowUniversal);
  }
  assert.equal(plan.arbitration_budget.arbitration_cost_wei, '25500000000000000');
  assert.equal(plan.arbitration_budget.total_deposits_wei_if_both_unpaid, '51000000000000000');
  assert.equal(plan.arbitration_budget.total_deposits_eth_if_both_unpaid, '0.051');
});

test('Brief bounds criteria_results to <=50 and strings <=300 chars even with oversized fields array', async () => {
  const manyFields = Array.from({ length: 90 }, (_, i) => `field_${i}_` + 'x'.repeat(150));
  const spec = {
    ...SCENARIO_HAPPY.jobSpec,
    deliverable_criteria: {
      ...SCENARIO_HAPPY.jobSpec.deliverable_criteria,
      required_fields: [...DEFAULT_FIELDS_FOR_TEST, ...manyFields],
    },
  };
  const r = await reviewDispute(reviewArgsFor(SCENARIO_HAPPY, { jobSpec: spec }));
  assert.equal(r.ok, true);
  assert.ok(r.criteria_results.length <= 50);
  assert.equal(r.conforms, false);
  assert.equal(r.integrity_gate_failed, false, 'missing custom fields are non-integrity proportional');
  assert.ok(r.criteria_results.every((c) => c.criterion.length <= 120 && c.detail.length <= 300));

  const b = await buildAdvocateBrief({ review: r, createdAt: '2026-12-26T22:00:00.000Z' });
  assert.ok(b.review.criteria_results.length <= 50);
  assert.equal(await verifyAdvocateBrief(b), true);
});

const DEFAULT_FIELDS_FOR_TEST = [
  'status', 'disclaimer', 'red_flags', 'questions_for_clinician', 'input_sha256', 'checked_at',
];
