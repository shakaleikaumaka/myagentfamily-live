// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Family Advocate ⚖️ — deterministic demo scenarios (pure JS ESM, zero imports beyond local pure constants).
 * Works in Node 24, Cloudflare Workers and the browser.
 *
 * Provenance:
 * - SCENARIO_HAPPY jobSpec + deliverable are literal copies from the real local-fork run recorded in
 *   packages/kleros-escrow/proof/kleros-fork-proof.json (scenarios.happy_path.job_spec and .deliverable)
 *   and packages/kleros-escrow/proof/evidence-happy.json (.deliverable).
 * - SCENARIO_BAD jobSpec + deliverable are literal copies from
 *   kleros-fork-proof.json (scenarios.nonconforming_dispute.job_spec) and
 *   packages/kleros-escrow/proof/evidence-nonconforming.json (.deliverable — simulated tampered fields
 *   constructed by the fork harness, NOT a real Peps output).
 * - SCENARIO_GENERIC_AGENT is a non-Peps ohana-agent-job/0.1 data-summary job showing how Advocate handles
 *   custom deliverable_criteria beyond the six Peps paperwork fields (see README.md "Generic verifier scope").
 * - reviewNowIso is fixed BEFORE the sample deadlines so demo verdicts never flip with wall-clock time.
 * - transactionId '1001' is an EXAMPLE id — replace with your real on-chain escrow transactionId.
 */

import { buildJobSpec } from '../kleros-escrow/job-spec.mjs';

function deepFreeze(obj) {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

export const SAMPLE_PROVENANCE = deepFreeze({
  fork_proof_file: 'packages/kleros-escrow/proof/kleros-fork-proof.json',
  happy_evidence_file: 'packages/kleros-escrow/proof/evidence-happy.json',
  nonconforming_evidence_file: 'packages/kleros-escrow/proof/evidence-nonconforming.json',
  fork_label:
    'Executed on local Anvil fork of Arbitrum One — real Kleros EscrowUniversal & real USDC contracts on fork state; $0 real money spent; no mainnet transactions broadcast',
  fork_block_number: 536780091,
  escrow_universal: '0x5D64Cb92c351e46615ce427015A2F1E0823A2402',
  usdc: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
  arbitrator: '0x991d2df165670b9cac3B022f4B68D65b664222ea',
  arbitrator_dispute_id: '440',
  arbitration_cost_eth: '0.015',
  arbitration_cost_wei: '15000000000000000',
  template_id: '89',
  fee_timeout_seconds: '302400',
  settlement_timeout_seconds: '172800',
  fork_tx_count: 17,
  config_snapshot_note:
    'observed on Arbitrum One fork / config snapshot (block 536780091) — always check live arbitrationCost on target chain before funding',
  example_transaction_id_note: 'Example id — replace with your real escrow transactionId on-chain',
});

export const SCENARIO_HAPPY = deepFreeze({
  key: 'happy',
  label: 'Scenario A · conforming delivery',
  source:
    'Derived verbatim from packages/kleros-escrow/proof/evidence-happy.json and kleros-fork-proof.json scenarios.happy_path (local Anvil fork of Arbitrum One block 536780091; fork escrow transactionId 125).',
  jobSpec: {
    spec: 'ohana-agent-job/0.1',
    service: 'peps-coa-paperwork',
    input_sha256: 'bc3f7d433aa7d5aed3b2f2f706aaf33a83fafc629b95dd3b705cf9bb7838d241',
    buyer_agent: { name: 'L11 Buyer Agent (machine on local fork)', home: 'local-anvil-fork' },
    seller_agent: { name: 'Peps 🧪', home: 'local-anvil-fork' },
    created_at: '2026-12-26T05:00:48.050Z',
    deadline: '2026-12-27T05:00:48.050Z',
    deadline_epoch: 1798347648,
    service_description:
      'Paperwork consistency check on typed certificate fields ONLY. Not medical advice, not lab verification, not diagnosis.',
    deliverable_criteria: {
      required_status_values: ['GOOD', 'GAPS', 'CONTRADICTS'],
      required_disclaimer:
        'Paperwork check only — not medical advice, not a lab test, not a recommendation. Talk to a licensed clinician.',
      must_echo_input_sha256: true,
      required_fields: [
        'status',
        'disclaimer',
        'red_flags',
        'questions_for_clinician',
        'input_sha256',
        'checked_at',
      ],
      deadline_enforced: true,
    },
    arbitration_question:
      'Did the hired agent deliver a report conforming to the agreed deliverable_criteria for input_sha256 bc3f7d433aa7d5aed3b2f2f706aaf33a83fafc629b95dd3b705cf9bb7838d241 within the deadline?',
    arbitration_scope_note:
      'Dispute is strictly over software deliverable conformance to written spec — never medical diagnosis, treatment or advice.',
  },
  deliverable: {
    spec: 'paperwork-check/0.1',
    status: 'GOOD',
    red_flags: [],
    questions_for_clinician: [
      'Is this substance approved for human use where I live, and what should I know about unapproved peptides?',
      'A paper certificate cannot prove what is inside a specific vial — is independent testing of that vial worth discussing?',
      'Even with consistent paperwork on typed fields, what should I check about my own health, medicines or lab work with you?',
    ],
    disclaimer:
      'Paperwork check only — not medical advice, not a lab test, not a recommendation. Talk to a licensed clinician.',
    input_sha256: 'bc3f7d433aa7d5aed3b2f2f706aaf33a83fafc629b95dd3b705cf9bb7838d241',
    checked_at: '2026-12-26T05:00:50.039Z',
  },
  jobAmountUsdc: '2.00',
  arbitrationCostEth: '0.015',
  transactionId: '1001',
  forkTransactionId: '125',
  proposer: 'buyer',
  reviewNowIso: '2026-12-26T05:01:00.000Z',
});

export const SCENARIO_BAD = deepFreeze({
  key: 'bad',
  label: 'Scenario B · disputed delivery',
  source:
    'Derived verbatim from packages/kleros-escrow/proof/evidence-nonconforming.json and kleros-fork-proof.json scenarios.nonconforming_dispute (simulated faulty-agent deliverable tampered by fork harness — never a real Peps output; fork escrow transactionId 126, local fork DisputeRequest arbitratorDisputeID 440).',
  jobSpec: {
    spec: 'ohana-agent-job/0.1',
    service: 'peps-coa-paperwork',
    input_sha256: '59687b627b782736edc3cfb5312af204af1758b4e90cf447d75539c63e9b853e',
    buyer_agent: { name: 'L11 Buyer Agent (machine on local fork)', home: 'local-anvil-fork' },
    seller_agent: { name: 'Peps 🧪', home: 'local-anvil-fork' },
    created_at: '2026-12-26T05:00:50.056Z',
    deadline: '2026-12-27T05:00:50.056Z',
    deadline_epoch: 1798347650,
    service_description:
      'Paperwork consistency check on typed certificate fields ONLY. Not medical advice, not lab verification, not diagnosis.',
    deliverable_criteria: {
      required_status_values: ['GOOD', 'GAPS', 'CONTRADICTS'],
      required_disclaimer:
        'Paperwork check only — not medical advice, not a lab test, not a recommendation. Talk to a licensed clinician.',
      must_echo_input_sha256: true,
      required_fields: [
        'status',
        'disclaimer',
        'red_flags',
        'questions_for_clinician',
        'input_sha256',
        'checked_at',
      ],
      deadline_enforced: true,
    },
    arbitration_question:
      'Did the hired agent deliver a report conforming to the agreed deliverable_criteria for input_sha256 59687b627b782736edc3cfb5312af204af1758b4e90cf447d75539c63e9b853e within the deadline?',
    arbitration_scope_note:
      'Dispute is strictly over software deliverable conformance to written spec — never medical diagnosis, treatment or advice.',
  },
  deliverable: {
    spec: 'paperwork-check/0.1',
    status: 'GOOD',
    red_flags: [],
    questions_for_clinician: [
      'Is this substance approved for human use where I live, and what should I know about unapproved peptides?',
      'A paper certificate cannot prove what is inside a specific vial — is independent testing of that vial worth discussing?',
      'Even with consistent paperwork on typed fields, what should I check about my own health, medicines or lab work with you?',
    ],
    disclaimer:
      'Simulated tampered disclaimer — bypasses paperwork warning (NOT a real Peps output).',
    input_sha256: 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    checked_at: '2026-12-26T05:00:51.631Z',
  },
  jobAmountUsdc: '2.00',
  arbitrationCostEth: '0.015',
  transactionId: '1001',
  forkTransactionId: '126',
  proposer: 'buyer',
  reviewNowIso: '2026-12-26T05:02:00.000Z',
});

// Non-Peps generic software job: custom required_fields omit red_flags & questions_for_clinician on purpose.
// input_sha256 = sha256(jcs(input_object)) where input_object is the canonical object below (verified in tests).
export const SCENARIO_GENERIC_AGENT = deepFreeze({
  key: 'generic',
  label: 'Generic software agent job · data summary',
  source:
    'Synthetic ohana-agent-job/0.1 data-summary hire for a software agent (non-medical, non-Peps). Demonstrates spec-defined custom required_fields handled by Advocate generic checks.',
  input_object: {
    dataset: 'eth-chiangmai-attendance-demo',
    format: 'csv-v1',
    window: '2026-12-20/2026-12-26',
  },
  jobSpec: {
    spec: 'ohana-agent-job/0.1',
    service: 'onchain-dataset-summary',
    input_sha256: 'ae0c9e0f25220bb25e113b1bc5dd0d7efd5d399c58a3bb9be67883a8624b7f03',
    buyer_agent: { name: 'Example Buyer Agent (machine)' },
    seller_agent: { name: 'Example Data Summary Agent (machine)' },
    created_at: '2026-12-26T06:00:00.000Z',
    deadline: '2027-06-30T00:00:00.000Z',
    deadline_epoch: 1814313600,
    service_description:
      'Produce a structured summary of the supplied dataset with declared row count and source list. Software output only.',
    deliverable_criteria: {
      required_status_values: ['COMPLETE', 'PARTIAL'],
      required_disclaimer:
        'Software data summary only — verify figures against source data before decisions.',
      must_echo_input_sha256: true,
      required_fields: [
        'status',
        'disclaimer',
        'input_sha256',
        'checked_at',
        'summary',
        'row_count',
        'sources',
      ],
      deadline_enforced: true,
    },
    arbitration_question:
      'Did the hired software agent deliver a summary conforming to the agreed deliverable_criteria for input_sha256 ae0c9e0f25220bb25e113b1bc5dd0d7efd5d399c58a3bb9be67883a8624b7f03 within the deadline?',
    arbitration_scope_note:
      'Dispute is strictly over software deliverable conformance to written spec.',
  },
  deliverable: {
    status: 'COMPLETE',
    disclaimer: 'Software data summary only — verify figures against source data before decisions.',
    input_sha256: 'ae0c9e0f25220bb25e113b1bc5dd0d7efd5d399c58a3bb9be67883a8624b7f03',
    checked_at: '2026-12-26T06:30:00.000Z',
    summary: 'Demo dataset summary: 1,240 synthetic rows across 7 days; 3 date gaps flagged for review.',
    row_count: 1240,
    sources: ['input://eth-chiangmai-attendance-demo/csv-v1'],
  },
  jobAmountUsdc: '2.00',
  arbitrationCostEth: '0.015',
  transactionId: '1001',
  proposer: 'buyer',
  reviewNowIso: '2026-12-26T07:00:00.000Z',
});

export const SCENARIOS = deepFreeze({
  happy: SCENARIO_HAPPY,
  bad: SCENARIO_BAD,
  generic: SCENARIO_GENERIC_AGENT,
});

/** Deterministic clean ohana-agent-job/0.1 template for "Download spec template". */
export const JOB_SPEC_TEMPLATE = deepFreeze(
  buildJobSpec({
    service: 'your-service-name',
    inputSha256: '0000000000000000000000000000000000000000000000000000000000000000',
    buyerAgent: { name: 'your-buyer-agent' },
    sellerAgent: { name: 'your-seller-agent' },
    deadlineHours: 24,
    createdAt: '2026-12-27T00:00:00.000Z',
  }),
);

export function cloneSample(sample) {
  return JSON.parse(JSON.stringify(sample));
}
