// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Offline unit tests for packages/kleros-escrow (Kleros Escrow V2 agent hire + Court V2 backstop).
 * ZERO network access — only pure modules, viem encode/decode helpers, Peps rules.mjs and
 * committed local-fork proof JSON files.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeFunctionData } from 'viem';

import { ESCROW_ABI, ERC20_ABI } from '../packages/kleros-escrow/abi.mjs';
import {
  ADDRESSES,
  usdcToUnits,
  unitsToUsdc,
  buildEscrowJobPlan,
  buildReleaseCall,
  buildReimburseCall,
  buildProposeSettlementCall,
  buildAcceptSettlementCall,
  buildExecuteTransactionCall,
  buildPayArbitrationFeeCall,
  buildTimeOutByBuyerCall,
  buildTimeOutBySellerCall,
  buildDisputeEscalationPlan,
} from '../packages/kleros-escrow/calls.mjs';
import {
  buildJobSpec,
  serializeJobUri,
  parseJobUri,
  SERVICE_DESCRIPTION,
  ARBITRATION_SCOPE_NOTE,
} from '../packages/kleros-escrow/job-spec.mjs';
import {
  wrapDeliverable,
  computeDeliverableHash,
  checkDeliverableAgainstSpec,
  buildEvidenceBundle,
} from '../packages/kleros-escrow/verify-delivery.mjs';
import { evaluateCertificate, DISCLAIMER } from '../packages/peps/rules.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PKG_DIR = join(ROOT, 'packages', 'kleros-escrow');
const PROOF_PATH = join(PKG_DIR, 'proof', 'kleros-fork-proof.json');

const BUYER = '0x1111111111111111111111111111111111111111';
const SELLER = '0x2222222222222222222222222222222222222222';
const ESCROW_ADDR = '0x5D64Cb92c351e46615ce427015A2F1E0823A2402';
const USDC_ADDR = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const HASH_A = 'a'.repeat(64);

const CREDIT_LINE =
  'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';

function makeGoodInput() {
  const today = new Date().toISOString().slice(0, 10);
  return {
    peptide_name: 'Fictional Unit Test Peptide',
    batch_id: 'UNIT-TEST-LOT-001',
    purity_percent: 99.1,
    coa_date: today,
    lab_name: 'Example Unit Test Lab (fictional)',
  };
}

function makeSpec(overrides = {}) {
  return buildJobSpec({
    inputSha256: HASH_A,
    buyerAgent: { name: 'Buyer Agent ʻohana 🧪', home: 'muse' },
    sellerAgent: { name: 'Peps 🧪' },
    deadlineHours: 24,
    createdAt: '2026-12-26T05:00:00.000Z',
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// 1 · USDC BigInt conversion
// ---------------------------------------------------------------------------
test('usdcToUnits exact 6-decimal BigInt math and unitsToUsdc roundtrip', () => {
  assert.equal(usdcToUnits('2'), 2_000_000n);
  assert.equal(usdcToUnits('2.5'), 2_500_000n);
  assert.equal(usdcToUnits('0.000001'), 1n);
  assert.equal(usdcToUnits('123.456789'), 123_456_789n);
  assert.equal(usdcToUnits('0'), 0n);
  assert.equal(usdcToUnits(0), 0n);
  assert.equal(usdcToUnits(3), 3_000_000n);
  assert.equal(usdcToUnits(2n), 2_000_000n);

  assert.equal(unitsToUsdc(2_000_000n), '2');
  assert.equal(unitsToUsdc(2_500_000n), '2.5');
  assert.equal(unitsToUsdc(1n), '0.000001');
  for (const s of ['0', '1', '0.5', '12.345678', '999.999999']) {
    assert.equal(usdcToUnits(unitsToUsdc(usdcToUnits(s))), usdcToUnits(s));
  }

  for (const bad of ['0.1234567', '-1', '-0.5', NaN, 'NaN', Infinity, -Infinity, '', 'abc', '1e-6', '+2', '1.2.3', null, undefined, 1.5, -1]) {
    assert.throws(() => usdcToUnits(bad), undefined, `should reject ${String(bad)}`);
  }
});

// ---------------------------------------------------------------------------
// 2 · buildEscrowJobPlan calldata roundtrip, allowlist & chain guards
// ---------------------------------------------------------------------------
test('buildEscrowJobPlan calldata decodes back to exact approve & createERC20Transaction args', () => {
  const spec = makeSpec();
  const deadlineEpoch = 1_798_340_400;
  const plan = buildEscrowJobPlan({
    chainId: 42161,
    amountUsdc: '2',
    jobSpec: spec,
    buyer: BUYER,
    seller: SELLER,
    deadlineEpoch,
  });

  assert.equal(plan.unsigned, true);
  assert.equal(plan.never_sent_by_module, true);
  assert.equal(plan.chain_id, 42161);
  assert.equal(plan.escrow, ESCROW_ADDR);
  assert.equal(plan.escrow, ADDRESSES[42161].escrowUniversal);
  assert.equal(plan.token, USDC_ADDR);
  assert.equal(plan.token, ADDRESSES[42161].usdc);
  assert.equal(plan.amount_units, '2000000');
  assert.equal(plan.amount_usdc, '2');
  assert.equal(plan.deadline_epoch, deadlineEpoch);
  assert.equal(plan.job_uri, serializeJobUri(spec));
  assert.equal(plan.steps.length, 2);
  assert.equal(plan.labels.length, 3);

  const s1 = plan.steps[0];
  assert.equal(s1.step, 1);
  assert.equal(s1.kind, 'erc20-approve');
  assert.equal(s1.to, USDC_ADDR); // token allowlist
  assert.equal(s1.value, '0x0');
  assert.ok(s1.human.includes('2 USDC') && s1.human.includes('EscrowUniversal'));
  const dec1 = decodeFunctionData({ abi: ERC20_ABI, data: s1.data });
  assert.equal(dec1.functionName, 'approve');
  assert.equal(dec1.args[0].toLowerCase(), ESCROW_ADDR.toLowerCase());
  assert.equal(dec1.args[1], 2_000_000n);

  const s2 = plan.steps[1];
  assert.equal(s2.step, 2);
  assert.equal(s2.kind, 'createERC20Transaction');
  assert.equal(s2.to, ESCROW_ADDR); // escrowUniversal allowlist
  assert.equal(s2.value, '0x0');
  const dec2 = decodeFunctionData({ abi: ESCROW_ABI, data: s2.data });
  assert.equal(dec2.functionName, 'createERC20Transaction');
  assert.equal(dec2.args[0], 2_000_000n);
  assert.equal(dec2.args[1].toLowerCase(), USDC_ADDR.toLowerCase());
  assert.equal(dec2.args[2], BigInt(deadlineEpoch));
  assert.equal(dec2.args[3], plan.job_uri);
  assert.equal(dec2.args[4].toLowerCase(), BUYER.toLowerCase());
  assert.equal(dec2.args[5].toLowerCase(), SELLER.toLowerCase());
});

test('ADDRESSES allowlist and chain/address guards fail closed', () => {
  assert.equal(ADDRESSES[42161].usdc, USDC_ADDR);
  assert.equal(ADDRESSES[421614].escrowUniversal, '0xEc3984f38C3535aB272C94Eecf76CA67820a55a7');
  assert.equal(ADDRESSES[421614].escrowView, '0xBbdec240fd37c2C8e440c733CE2277FCC9949F52');
  assert.equal(ADDRESSES[421614].usdc, null); // never invent testnet USDC

  const spec = makeSpec();
  for (const badChain of [1, 8453, 10, 0, '999999', 'mainnet', NaN, null, '']) {
    assert.throws(
      () => buildEscrowJobPlan({ chainId: badChain, jobSpec: spec, buyer: BUYER, seller: SELLER, deadlineEpoch: spec.deadline_epoch }),
      /unsupported_chain/,
      `unknown chain ${String(badChain)} must throw unsupported_chain`,
    );
  }
  assert.throws(() => buildReleaseCall({ chainId: 1, transactionId: 1, amountUnits: 1n }), /unsupported_chain/);
  assert.throws(() => buildPayArbitrationFeeCall({ chainId: 56, by: 'buyer', transactionId: 1, valueWei: 1 }), /unsupported_chain/);

  // chainId as string '42161' accepted via Number(chainId); testnet requires explicit token
  const planStr = buildEscrowJobPlan({ chainId: '42161', jobSpec: spec, buyer: BUYER, seller: SELLER, deadlineEpoch: spec.deadline_epoch });
  assert.equal(planStr.chain_id, 42161);
  assert.throws(
    () => buildEscrowJobPlan({ chainId: 421614, jobSpec: spec, buyer: BUYER, seller: SELLER, deadlineEpoch: spec.deadline_epoch }),
    /testnet_token_required/,
  );
  const sepToken = '0x3333333333333333333333333333333333333333';
  const planTestnet = buildEscrowJobPlan({
    chainId: 421614, token: sepToken, jobSpec: spec, buyer: BUYER, seller: SELLER, deadlineEpoch: spec.deadline_epoch,
  });
  assert.equal(planTestnet.escrow, ADDRESSES[421614].escrowUniversal);
  assert.equal(planTestnet.token, sepToken);
  assert.equal(planTestnet.steps[0].to, sepToken);
  assert.equal(planTestnet.steps[1].to, ADDRESSES[421614].escrowUniversal);

  assert.throws(() => buildEscrowJobPlan({ jobSpec: spec, buyer: 'not-an-address', seller: SELLER, deadlineEpoch: spec.deadline_epoch }), /invalid_buyer/);
  assert.throws(() => buildEscrowJobPlan({ jobSpec: spec, buyer: BUYER, seller: '0x1234', deadlineEpoch: spec.deadline_epoch }), /invalid_seller/);
  assert.throws(() => buildEscrowJobPlan({ amountUsdc: '0', jobSpec: spec, buyer: BUYER, seller: SELLER, deadlineEpoch: spec.deadline_epoch }), /positive/);
});

test('release, reimburse, settlement, arbitration fee, timeout and dispute plan builders', () => {
  const rel = buildReleaseCall({ chainId: 42161, transactionId: 42, amountUnits: 2_000_000n });
  assert.equal(rel.to, ESCROW_ADDR);
  assert.equal(rel.value, '0x0');
  const dRel = decodeFunctionData({ abi: ESCROW_ABI, data: rel.data });
  assert.equal(dRel.functionName, 'pay');
  assert.deepEqual(dRel.args, [42n, 2_000_000n]);

  const reim = buildReimburseCall({ chainId: 42161, transactionId: 42, amountReimbursed: 1_500_000n });
  assert.equal(reim.to, ESCROW_ADDR);
  const dReim = decodeFunctionData({ abi: ESCROW_ABI, data: reim.data });
  assert.equal(dReim.functionName, 'reimburse');
  assert.deepEqual(dReim.args, [42n, 1_500_000n]);

  const prop = buildProposeSettlementCall({ chainId: 42161, transactionId: 42, amountUnits: 0n });
  const dProp = decodeFunctionData({ abi: ESCROW_ABI, data: prop.data });
  assert.equal(dProp.functionName, 'proposeSettlement');
  assert.deepEqual(dProp.args, [42n, 0n]);

  const acc = buildAcceptSettlementCall({ chainId: 42161, transactionId: 42 });
  assert.equal(decodeFunctionData({ abi: ESCROW_ABI, data: acc.data }).functionName, 'acceptSettlement');

  const exec = buildExecuteTransactionCall({ chainId: 42161, transactionId: 42 });
  assert.equal(decodeFunctionData({ abi: ESCROW_ABI, data: exec.data }).functionName, 'executeTransaction');

  const feeB = buildPayArbitrationFeeCall({ chainId: 42161, by: 'buyer', transactionId: 42, valueWei: 15_000_000_000_000_000n });
  assert.equal(feeB.to, ESCROW_ADDR);
  assert.equal(feeB.value, '0x' + (15n * 10n ** 15n).toString(16)); // 0.015 ETH exact hex wei value
  assert.equal(BigInt(feeB.value), 15_000_000_000_000_000n);
  const dFeeB = decodeFunctionData({ abi: ESCROW_ABI, data: feeB.data });
  assert.equal(dFeeB.functionName, 'payArbitrationFeeByBuyer');
  assert.deepEqual(dFeeB.args, [42n]);

  const feeS = buildPayArbitrationFeeCall({ chainId: 42161, by: 'seller', transactionId: 42, valueWei: '15000000000000000' });
  assert.equal(decodeFunctionData({ abi: ESCROW_ABI, data: feeS.data }).functionName, 'payArbitrationFeeBySeller');
  assert.throws(() => buildPayArbitrationFeeCall({ chainId: 42161, by: 'anyone', transactionId: 42, valueWei: 1 }), /bad_fee_payer/);

  assert.equal(decodeFunctionData({ abi: ESCROW_ABI, data: buildTimeOutByBuyerCall({ transactionId: 7 }).data }).functionName, 'timeOutByBuyer');
  assert.equal(decodeFunctionData({ abi: ESCROW_ABI, data: buildTimeOutBySellerCall({ transactionId: 7 }).data }).functionName, 'timeOutBySeller');

  const dp = buildDisputeEscalationPlan({ chainId: 42161, transactionId: 126, arbitrationCostWei: 15_000_000_000_000_000n });
  assert.equal(dp.unsigned, true);
  assert.equal(dp.never_sent_by_module, true);
  assert.equal(dp.escrow, ESCROW_ADDR);
  assert.equal(dp.amount_of_choices, 2);
  assert.equal(dp.steps.length, 3);
  const expectedFns = ['proposeSettlement', 'payArbitrationFeeBySeller', 'payArbitrationFeeByBuyer'];
  dp.steps.forEach((s, i) => {
    assert.equal(s.to, ESCROW_ADDR);
    const d = decodeFunctionData({ abi: ESCROW_ABI, data: s.data });
    assert.equal(d.functionName, expectedFns[i]);
    if (i === 0) {
      assert.equal(s.actor, 'buyer');
      assert.deepEqual(d.args, [126n, 0n]);
      assert.equal(s.value, '0x0');
    } else {
      assert.equal(BigInt(s.value), 15_000_000_000_000_000n);
      assert.deepEqual(d.args, [126n]);
    }
  });
  assert.ok(dp.dispute_raising_internal_fn.includes('internal'));

  const dpSeller = buildDisputeEscalationPlan({ chainId: 42161, transactionId: 9, arbitrationCostWei: 1000n, proposer: 'seller' });
  assert.equal(decodeFunctionData({ abi: ESCROW_ABI, data: dpSeller.steps[1].data }).functionName, 'payArbitrationFeeByBuyer');
  assert.equal(decodeFunctionData({ abi: ESCROW_ABI, data: dpSeller.steps[2].data }).functionName, 'payArbitrationFeeBySeller');
});

// ---------------------------------------------------------------------------
// 3 · Job spec structure + data URI roundtrip (Thai, okina, emoji)
// ---------------------------------------------------------------------------
test('buildJobSpec fields, types and exact Peps disclaimer literal match rules.mjs', () => {
  const spec = makeSpec();
  assert.equal(spec.spec, 'ohana-agent-job/0.1');
  assert.equal(spec.input_sha256, HASH_A);
  assert.equal(spec.buyer_agent.name, 'Buyer Agent ʻohana 🧪');
  assert.equal(spec.buyer_agent.home, 'muse');
  assert.equal(spec.seller_agent.name, 'Peps 🧪');
  assert.equal(spec.created_at, '2026-12-26T05:00:00.000Z');
  assert.equal(spec.deadline, '2026-12-27T05:00:00.000Z');
  assert.equal(typeof spec.deadline_epoch, 'number');
  assert.ok(Number.isInteger(spec.deadline_epoch));
  assert.equal(spec.deadline_epoch, Math.floor(Date.parse(spec.deadline) / 1000));
  assert.equal(spec.service_description, SERVICE_DESCRIPTION);
  assert.equal(spec.service_description, 'Paperwork consistency check on typed certificate fields ONLY. Not medical advice, not lab verification, not diagnosis.');

  // Critical: exact literal in job-spec.mjs === DISCLAIMER in packages/peps/rules.mjs
  assert.equal(spec.deliverable_criteria.required_disclaimer, DISCLAIMER);
  assert.deepEqual(spec.deliverable_criteria.required_status_values, ['GOOD', 'GAPS', 'CONTRADICTS']);
  assert.equal(spec.deliverable_criteria.must_echo_input_sha256, true);
  assert.deepEqual(spec.deliverable_criteria.required_fields, [
    'status', 'disclaimer', 'red_flags', 'questions_for_clinician', 'input_sha256', 'checked_at',
  ]);
  assert.equal(spec.deliverable_criteria.deadline_enforced, true);
  assert.equal(
    spec.arbitration_question,
    `Did the hired agent deliver a report conforming to the agreed deliverable_criteria for input_sha256 ${HASH_A} within the deadline?`,
  );
  assert.equal(spec.arbitration_scope_note, ARBITRATION_SCOPE_NOTE);
  assert.equal(
    spec.arbitration_scope_note,
    'Dispute is strictly over software deliverable conformance to written spec — never medical diagnosis, treatment or advice.',
  );

  // Seller default when sellerAgent omitted
  assert.equal(buildJobSpec({ inputSha256: HASH_A }).seller_agent.name, 'Peps 🧪');
  assert.throws(() => buildJobSpec({ inputSha256: 'short' }), /bad_input_sha256/);
});

test('serializeJobUri / parseJobUri roundtrip with Thai + okina + emoji and canonical sorted keys', () => {
  const spec = buildJobSpec({
    inputSha256: 'B'.repeat(64), // tests lowercase normalization too
    buyerAgent: { name: 'ผู้ซื้อ ʻohana โอฮานา 🧪🌺🤙', home: 'ภูเก็ต' },
    sellerAgent: { name: 'Peps 🧪 ʻokina — ทดสอบ' },
    deadlineHours: 12,
    createdAt: '2026-12-26T05:00:00.000Z',
  });
  assert.equal(spec.input_sha256, 'b'.repeat(64));
  const uri = serializeJobUri(spec);
  assert.ok(uri.startsWith('data:application/json;base64,'));
  assert.ok(uri.length <= 5000);
  const round = parseJobUri(uri);
  assert.deepEqual(round, spec);
  // Canonical sorted-key check on decoded JSON string: decode UTF-8 via Buffer (test-only) and compare
  const decodedText = Buffer.from(uri.slice('data:application/json;base64,'.length), 'base64').toString('utf8');
  assert.ok(decodedText.includes('ผู้ซื้อ ʻohana โอฮานา 🧪🌺🤙'));
  const keys = Object.keys(JSON.parse(decodedText));
  assert.deepEqual(keys, [...keys].sort());

  assert.deepEqual(parseJobUri('ipfs://bafybeigd4testcid123'), { ipfs_uri: 'ipfs://bafybeigd4testcid123' });
  assert.throws(() => parseJobUri('https://example.com/spec.json'), /unsupported_job_uri/);
  assert.throws(() => serializeJobUri(null), /bad_job_spec/);
});

// ---------------------------------------------------------------------------
// 4 · Deliverable verification & evidence bundle
// ---------------------------------------------------------------------------
test('wrapDeliverable + checkDeliverableAgainstSpec with REAL evaluateCertificate GOOD input', async () => {
  const verdict = evaluateCertificate(makeGoodInput());
  assert.equal(verdict.status, 'GOOD');
  assert.equal(verdict.disclaimer, DISCLAIMER);

  const spec = buildJobSpec({ inputSha256: HASH_A, buyerAgent: { name: 'test buyer' } });
  const wrapped = wrapDeliverable(verdict, spec);
  assert.equal(wrapped.input_sha256, HASH_A);
  assert.equal(typeof wrapped.checked_at, 'string');
  assert.equal(wrapped.disclaimer, DISCLAIMER);

  const res = await checkDeliverableAgainstSpec(spec, wrapped);
  assert.equal(res.conforms, true);
  assert.deepEqual(res.reasons, []);
  assert.match(res.deliverable_sha256, /^[0-9a-f]{64}$/);
  assert.equal(res.deliverable_sha256, await computeDeliverableHash(wrapped));

  // Canonical hash independent of key insertion order
  const reordered = Object.fromEntries(Object.entries(wrapped).reverse());
  assert.equal(await computeDeliverableHash(reordered), res.deliverable_sha256);
});

test('checkDeliverableAgainstSpec rejects tampered / late deliverables with right reason codes', async () => {
  const spec = makeSpec({ createdAt: new Date().toISOString() }); // deadline = now + 24h
  const base = wrapDeliverable(evaluateCertificate(makeGoodInput()), spec);

  const badDisclaimer = await checkDeliverableAgainstSpec(spec, { ...base, disclaimer: 'tampered text' });
  assert.equal(badDisclaimer.conforms, false);
  assert.ok(badDisclaimer.reasons.includes('disclaimer_mismatch'));

  const badHash = await checkDeliverableAgainstSpec(spec, { ...base, input_sha256: 'b'.repeat(64) });
  assert.equal(badHash.conforms, false);
  assert.ok(badHash.reasons.includes('input_hash_mismatch'));

  const lateIso = new Date(Date.parse(spec.deadline) + 60_000).toISOString();
  const lateField = await checkDeliverableAgainstSpec(spec, { ...base, checked_at: lateIso });
  assert.equal(lateField.conforms, false);
  assert.ok(lateField.reasons.includes('late_delivery'));

  const lateCheckedAt = wrapDeliverable(evaluateCertificate(makeGoodInput()), spec, { checkedAt: lateIso });
  const lateRes = await checkDeliverableAgainstSpec(spec, lateCheckedAt);
  assert.equal(lateRes.conforms, false);
  assert.ok(lateRes.reasons.includes('late_delivery'));

  const afterDeadlineNow = await checkDeliverableAgainstSpec(spec, base, { nowIso: lateIso });
  assert.equal(afterDeadlineNow.conforms, false);
  assert.ok(afterDeadlineNow.reasons.includes('deadline_passed'));

  const badStatus = await checkDeliverableAgainstSpec(spec, { ...base, status: 'SAFE_TO_USE' });
  assert.equal(badStatus.conforms, false);
  assert.ok(badStatus.reasons.includes('bad_status'));

  const { red_flags: _omit, ...noRedFlags } = base;
  const missFlags = await checkDeliverableAgainstSpec(spec, noRedFlags);
  assert.equal(missFlags.conforms, false);
  assert.ok(missFlags.reasons.includes('missing_red_flags'));

  const badQuestions = await checkDeliverableAgainstSpec(spec, { ...base, questions_for_clinician: [123] });
  assert.equal(badQuestions.conforms, false);
  assert.ok(badQuestions.reasons.includes('bad_clinician_questions'));

  const badCheckedAt = await checkDeliverableAgainstSpec(spec, { ...base, checked_at: 'not-a-date' });
  assert.equal(badCheckedAt.conforms, false);
  assert.ok(badCheckedAt.reasons.includes('invalid_checked_at'));
});

test('checkDeliverableAgainstSpec never throws on garbage; buildEvidenceBundle works async', async () => {
  const spec = makeSpec();
  for (const garbage of [null, undefined, 42, 'string', true, [], [1, 2], {}, Symbol('s')]) {
    const res = await checkDeliverableAgainstSpec(spec, garbage);
    assert.equal(res.conforms, false);
    assert.ok(Array.isArray(res.reasons) && res.reasons.length >= 1);
  }
  // Circular / non-finite payload must not throw either
  const cyc = { status: 'GOOD' };
  cyc.self = cyc;
  const cycRes = await checkDeliverableAgainstSpec(spec, cyc);
  assert.equal(cycRes.conforms, false);

  assert.equal((await checkDeliverableAgainstSpec(null, null)).conforms, false);
  assert.equal((await checkDeliverableAgainstSpec('bad spec', {})).conforms, false);

  const goodD = wrapDeliverable(evaluateCertificate(makeGoodInput()), spec);
  const b1 = await buildEvidenceBundle(spec, goodD, [], { createdAt: '2026-12-26T05:05:00.000Z', note: 'unit test' });
  assert.equal(b1.name, 'My Agent Family — agent job evidence');
  assert.equal(b1.description, 'Deliverable conformance evidence (software paperwork check only — not medical advice)');
  assert.equal(b1.spec_id, 'ohana-agent-evidence/0.1');
  assert.equal(b1.input_sha256, spec.input_sha256);
  assert.equal(b1.deliverable_sha256, await computeDeliverableHash(goodD));
  assert.deepEqual(b1.reasons, []);
  assert.equal(b1.created_at, '2026-12-26T05:05:00.000Z');
  assert.equal(b1.disclaimer, DISCLAIMER);

  const bNull = await buildEvidenceBundle(spec, null, ['not_an_object']);
  assert.equal(bNull.deliverable_sha256, null);
  assert.deepEqual(bNull.reasons, ['not_an_object']);
});

// ---------------------------------------------------------------------------
// 5 · Committed local-fork proof JSON & evidence files
// ---------------------------------------------------------------------------
test('kleros-fork-proof.json is present, labelled fork/$0, in window, with real tx hashes and balance deltas', () => {
  assert.ok(existsSync(PROOF_PATH), 'proof/kleros-fork-proof.json must exist');
  const proof = JSON.parse(readFileSync(PROOF_PATH, 'utf8'));

  assert.ok(proof.label.includes('fork'), 'label mentions fork');
  assert.ok(proof.label.includes('$0 real money'), 'label mentions $0 real money');
  assert.equal(proof.label, 'Executed on local Anvil fork of Arbitrum One — real Kleros EscrowUniversal & real USDC contracts on fork state; $0 real money spent; no mainnet transactions broadcast');
  assert.equal(proof.window_check.in_window, true);
  assert.ok(Number.isInteger(proof.fork_block_number) && proof.fork_block_number > 0);
  assert.equal(proof.fork.chain_id, 42161);

  const allHashes = proof.summary.all_tx_hashes;
  assert.ok(Array.isArray(allHashes) && allHashes.length >= 5, 'at least 5 real tx hashes');
  for (const h of allHashes) assert.match(h, /^0x[0-9a-fA-F]{64}$/);
  assert.equal(new Set(allHashes.map((h) => h.toLowerCase())).size, allHashes.length, 'tx hashes unique');

  const hp = proof.scenarios.happy_path;
  assert.ok(hp, 'happy_path scenario present');
  for (const h of [hp.approve_tx_hash, hp.create_tx_hash, hp.release_tx_hash]) {
    assert.match(h, /^0x[0-9a-fA-F]{64}$/);
    assert.ok(allHashes.includes(h));
  }
  assert.equal(BigInt(hp.seller_balance_delta_units), 2_000_000n);
  assert.equal(BigInt(proof.summary.usdc_happy_path_moved_units), 2_000_000n);
  assert.equal(hp.seller_balance_delta_usdc, '2');
  assert.equal(hp.deliverable_conformance.conforms, true);
  assert.equal(hp.tx_struct_after_release.status, 6);
  assert.equal(hp.escrow_usdc_increase_units, '2000000');

  const nd = proof.scenarios.nonconforming_dispute;
  assert.equal(nd.dispute_raised, true);
  assert.match(nd.dispute_tx_hash, /^0x[0-9a-fA-F]{64}$/);
  assert.ok(allHashes.includes(nd.dispute_tx_hash));
  assert.ok(nd.arbitrator_dispute_id != null && String(nd.arbitrator_dispute_id).length > 0);
  assert.equal(String(nd.dispute_request_event._arbitratorDisputeID), String(nd.arbitrator_dispute_id));
  assert.equal(nd.dispute_request_event._arbitrator.toLowerCase(), proof.mainnet_readonly_config.arbitrator.toLowerCase());
  assert.equal(nd.mapped_transaction_id, nd.transaction_id);
  assert.equal(nd.tx_struct_at_dispute_created.status, 5);
  assert.equal(nd.deliverable_conformance.conforms, false);
  assert.ok(nd.deliverable_conformance.reasons.includes('input_hash_mismatch'));

  const cs = proof.scenarios.court_ruling_simulation;
  assert.ok(cs.simulation_note.includes('anvil_impersonateAccount') && cs.simulation_note.includes('NOT a real Kleros jury verdict'));
  assert.match(cs.rule_tx_hash, /^0x[0-9a-fA-F]{64}$/);
  assert.ok(allHashes.includes(cs.rule_tx_hash));
  assert.equal(BigInt(cs.deltas.buyer_usdc_units), 2_000_000n);
  assert.equal(cs.tx_struct_after_rule.status, 6);

  assert.equal(proof.anvil_cleanup.anvil_killed, true);
  assert.equal(proof.anvil_cleanup.port_8851_closed, true);

  // Mainnet config read-only recorded values
  const cfg = proof.mainnet_readonly_config;
  assert.equal(cfg.cross_checked_on_local_fork_equal, true);
  assert.equal(cfg.amount_of_choices, 2);
  assert.equal(cfg.amount_caps_usdc_units, '1000000000');
  assert.equal(cfg.arbitration_cost_wei, '15000000000000000');
  assert.equal(cfg.usdc_symbol, 'USDC');
  assert.equal(cfg.usdc_decimals, 6);

  // Evidence bundle files match recorded hashes
  const eh = JSON.parse(readFileSync(join(PKG_DIR, 'proof', 'evidence-happy.json'), 'utf8'));
  assert.equal(eh.spec_id, 'ohana-agent-evidence/0.1');
  assert.equal(eh.conforms, true);
  assert.equal(eh.deliverable_sha256, hp.deliverable_conformance.deliverable_sha256);
  assert.equal(eh.disclaimer, DISCLAIMER);

  const en = JSON.parse(readFileSync(join(PKG_DIR, 'proof', 'evidence-nonconforming.json'), 'utf8'));
  assert.equal(en.spec_id, 'ohana-agent-evidence/0.1');
  assert.equal(en.conforms, false);
  assert.ok(en.reasons.includes('input_hash_mismatch'));
  assert.equal(en.deliverable_sha256, nd.deliverable_conformance.deliverable_sha256);
  assert.equal(en.disclaimer, DISCLAIMER);
});

// ---------------------------------------------------------------------------
// 6 · Docs size, credit line & forbidden strings
// ---------------------------------------------------------------------------
function listFilesRecursive(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...listFilesRecursive(p));
    else out.push(p);
  }
  return out;
}

test('agent-hire.md is <= 2200 bytes and has required links & warnings; README has exact credit line', () => {
  const agentMdPath = join(PKG_DIR, 'agent-hire.md');
  const agentMd = readFileSync(agentMdPath, 'utf8');
  assert.ok(Buffer.byteLength(agentMd, 'utf8') <= 2200, `agent-hire.md bytes=${Buffer.byteLength(agentMd, 'utf8')}`);
  assert.ok(agentMd.includes('buildJobSpec') && agentMd.includes('buildEscrowJobPlan'));
  assert.ok(agentMd.includes('approve') && agentMd.includes('createERC20Transaction'));
  assert.ok(agentMd.includes('wrapDeliverable') && agentMd.includes('EscrowUniversal'));
  assert.ok(agentMd.includes('packages/kleros-escrow/') && agentMd.includes('packages/kleros-escrow/proof/kleros-fork-proof.json'));
  assert.ok(/never sign calldata you didn't verify/i.test(agentMd));
  assert.ok(/never share private keys/i.test(agentMd));

  const readme = readFileSync(join(PKG_DIR, 'README.md'), 'utf8');
  assert.ok(readme.includes(CREDIT_LINE), 'README contains exact credit line');
  assert.ok(readme.startsWith('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->'));
  assert.ok(readme.includes('NOT a real Kleros jury verdict'));
  assert.ok(agentMd.startsWith('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->'));

  for (const f of listFilesRecursive(PKG_DIR).filter((x) => extname(x) === '.mjs')) {
    assert.ok(readFileSync(f, 'utf8').startsWith('// SPDX-License-Identifier: GPL-3.0-or-later'), `SPDX GPL header in ${f}`);
  }
});

test('forbidden strings absent across packages/kleros-escrow (.mjs/.md/.json) and tests/kleros.test.mjs', () => {
  // Build patterns via concatenation so this test file itself never contains the literal tokens.
  const patterns = [
    { label: 'V-word', re: new RegExp('ven' + 'mo', 'i') },
    { label: 'F-word', re: new RegExp('for' + 'ever', 'i') },
    { label: 'J-name', re: new RegExp('jord' + 'an' + 'ha' + 'm', 'i') },
    { label: 'mask-file', re: new RegExp('fox' + '-mask', 'i') },
    { label: 'CJK-word', re: new RegExp(String.fromCodePoint(0x5bb6, 0x65cf)) },
    { label: 'H-cap', re: new RegExp('\\b' + 'Ha' + 'm\\b') },
    { label: 'h-low', re: new RegExp('\\b' + 'ha' + 'm\\b') },
    { label: 'B-name', re: new RegExp('\\b' + 'Br' + 'ent\\b', 'i') },
    { label: 'Bl-name', re: new RegExp('\\b' + 'Bl' + 'ake\\b', 'i') },
    { label: 'N-word', re: new RegExp('Nav' + 'Point', 'i') },
  ];
  const allowedExt = new Set(['.mjs', '.md', '.json']);
  const files = listFilesRecursive(PKG_DIR).filter((f) => allowedExt.has(extname(f)));
  files.push(fileURLToPath(import.meta.url));
  assert.ok(files.length >= 10);

  for (const f of files) {
    const content = readFileSync(f, 'utf8');
    for (const { label, re } of patterns) {
      assert.ok(!re.test(content), `forbidden pattern (${label}) found in ${f}`);
    }
  }
});
