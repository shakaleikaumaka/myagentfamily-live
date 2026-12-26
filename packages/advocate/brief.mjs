// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Family Advocate ⚖️ — pure deterministic dispute review, settlement-first suggestion,
 * Kleros Escrow V2 / Court V2 unsigned plan assembly, and canonical evidence briefs.
 *
 * Pure ESM — runs identically in Node 24, Cloudflare Workers and browsers.
 * Uses ONLY globalThis.crypto.subtle (WebCrypto) for SHA-256 — zero node:* imports.
 * Reuses the tested packages/kleros-escrow verifier and calls.mjs builders.
 *
 * NEVER signs, NEVER broadcasts, NEVER asks for keys, NEVER moves money.
 * Family Advocate itself is free software ($0). On-chain Kleros arbitration fees
 * (native ETH) go only to Kleros Court if a case actually escalates on-chain.
 */

import {
  jcs,
  computeDeliverableHash,
  checkDeliverableAgainstSpec,
} from '../kleros-escrow/verify-delivery.mjs';
import { DEFAULT_REQUIRED_FIELDS, ARBITRATION_SCOPE_NOTE } from '../kleros-escrow/job-spec.mjs';
import {
  ADDRESSES,
  unitsToUsdc,
  buildReleaseCall,
  buildReimburseCall,
  buildExecuteTransactionCall,
  buildProposeSettlementCall,
  buildAcceptSettlementCall,
  buildDisputeEscalationPlan,
} from '../kleros-escrow/calls.mjs';

export const ADVOCATE_SPEC_ID = 'ohana-family-advocate-brief/0.1';

export const ADVOCATE_DISCLAIMER =
  'Family Advocate organizes deliverable checks, settlement suggestions and Kleros Escrow/Court case packets. It is an AI software helper — not a lawyer, not legal advice, not a Kleros juror, and it never guarantees a dispute outcome. Every wallet signs its own transactions.';

export const GOVERNANCE_LAW_NOTE =
  'Jurors judge software deliverable conformance to the written job spec — never medical questions, diagnoses, doses or treatment. Evidence briefs summarize software criteria only.';

export const EVIDENCE_POLICY =
  'Kleros jurors judge written software deliverable conformance; evidence submitted to public courts becomes public — do not upload private medical records, private keys or personal data; hash/pseudonymize evidence before public submission.';

export const HUMAN_REVIEW_NOTE =
  'Suggestion only — both parties must agree to settle, or either can escalate to Kleros Court';

export const STATUS_CAVEAT =
  'Call order must match on-chain escrow status; read transaction status on-chain before sending';

export const FORK_ARBITRATOR = '0x991d2df165670b9cac3B022f4B68D65b664222ea';
export const FORK_PROOF_URL =
  'https://github.com/shakaleikaumaka/myagentfamily-live/blob/main/packages/kleros-escrow/proof/kleros-fork-proof.json';
export const KLEROS_DOCS_URL = 'https://docs.kleros.io/';

export const ARBITRATION_COST_CONFIG_NOTE =
  'observed on Arbitrum One fork / config snapshot (fork block 536780091) — always check live arbitrationCost on target chain before funding';

export const GNOSIS_BLOCKED_REASON =
  'Gnosis Chain (100) unsigned calldata is disabled: no verified EscrowUniversal address is pinned for Gnosis today (official Kleros deployment docs list xKlerosLiquid — an arbitrator bridge, NOT escrow — on Gnosis), and calls.mjs resolveChainId allows only 42161 and 421614 (unsupported_chain otherwise). Family Advocate never hand-rolls calldata to unverified addresses. Evidence brief and settlement text downloads still work.';

/** Reason codes returned by checkDeliverableAgainstSpec that trip the integrity gate. */
export const INTEGRITY_CORE_REASON_CODES = Object.freeze([
  'input_hash_mismatch',
  'disclaimer_mismatch',
  'not_an_object',
  'bad_job_spec',
]);

export const EXPECTED_HASH_MISMATCH_CODE = 'expected_deliverable_sha256_mismatch';

const CORE_SPECIFIC_FIELDS = new Set(DEFAULT_REQUIRED_FIELDS);
export const MAX_JOB_SPEC_BYTES = 64 * 1024; // 64 KB canonical
export const MAX_DELIVERABLE_BYTES = 256 * 1024; // 256 KB canonical
export const MAX_JSON_DEPTH = 32;
export const MAX_JSON_NODES = 50_000;
export const MAX_SINGLE_STRING_CHARS = 65_536;
export const MAX_CUSTOM_FIELDS_CHECKED = 35; // keeps criteria_results ≤ 47 items (< 50 cap)
export const MAX_ARBITRATION_ETH_WEI = 10n * 10n ** 18n; // 10 ETH ceiling per party input
export const MAX_USDC_UNITS = 1_000_000n * 1_000_000n; // 1,000,000 USDC input ceiling
const ETH_UNIT = 10n ** 18n;
const USDC_UNIT = 1_000_000n;

function codedError(code) {
  const e = new Error(String(code));
  e.code = String(code);
  return e;
}

function cleanErrorLabel(err, fallback) {
  const c = err && typeof err.code === 'string' ? err.code : null;
  return c || fallback;
}

/** Strip C0/C1 control characters (except ordinary space), trim, bound length. Never strips < or > (DOM uses textContent). */
export function cleanText(value, maxLen = 300) {
  const max = Number.isInteger(maxLen) && maxLen > 0 ? maxLen : 300;
  // eslint-disable-next-line no-control-regex
  const s = String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim();
  return s.length > max ? s.slice(0, max) : s;
}

export function safeSlugOrNull(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(s) ? s : null;
}

export function safeNameOrNull(value) {
  if (value === null || value === undefined) return null;
  const s = cleanText(value, 80);
  return s.length > 0 ? s : null;
}

/** SHA-256 lowercase hex via WebCrypto global (Node 24 + browser + workerd — zero imports). */
export async function sha256Hex(input) {
  const bytes =
    input instanceof Uint8Array ? input : new TextEncoder().encode(typeof input === 'string' ? input : jcs(input));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const out = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < out.length; i++) hex += out[i].toString(16).padStart(2, '0');
  return hex;
}

function preflightJsonValue(root, { label, maxDepth = MAX_JSON_DEPTH, maxNodes = MAX_JSON_NODES, maxStringChars = MAX_SINGLE_STRING_CHARS } = {}) {
  const errors = [];
  const stack = [{ v: root, depth: 0 }];
  let nodes = 0;
  while (stack.length > 0) {
    const { v, depth } = stack.pop();
    nodes += 1;
    if (nodes > maxNodes) {
      errors.push(`${label}_too_complex`);
      break;
    }
    if (depth > maxDepth) {
      errors.push(`${label}_too_deep`);
      break;
    }
    if (v === null || typeof v === 'boolean') continue;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) errors.push(`${label}_non_finite_number`);
      continue;
    }
    if (typeof v === 'string') {
      if (v.length > maxStringChars) errors.push(`${label}_string_too_long`);
      continue;
    }
    if (typeof v === 'undefined') continue; // jcs omits undefined object props / nulls array slots
    if (typeof v !== 'object') {
      errors.push(`${label}_unsupported_type`);
      break;
    }
    if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) stack.push({ v: v[i], depth: depth + 1 });
    } else {
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) {
        errors.push(`${label}_not_plain_json_object`);
        break;
      }
      for (const k of Object.keys(v)) {
        if (k.length > maxStringChars) {
          errors.push(`${label}_key_too_long`);
          break;
        }
        stack.push({ v: v[k], depth: depth + 1 });
      }
    }
  }
  return { ok: errors.length === 0, errors: [...new Set(errors)] };
}

/** Strict decimal ETH string → wei BigInt (refuses floats/scientific notation, >18 decimals, <=0, >10 ETH). */
export function parseEtherStrict(text) {
  if (typeof text !== 'string') throw codedError('bad_eth_amount_type');
  const s = text.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw codedError('bad_eth_decimal_format');
  const [wholePart, fracPart = ''] = s.split('.');
  if (fracPart.length > 18) throw codedError('too_many_eth_decimals');
  const wei = BigInt(wholePart) * ETH_UNIT + BigInt(fracPart.padEnd(18, '0') || '0');
  if (wei <= 0n) throw codedError('eth_amount_must_be_positive');
  if (wei > MAX_ARBITRATION_ETH_WEI) throw codedError('eth_amount_above_ceiling_10');
  return wei;
}

export function weiToEthString(weiInput) {
  const wei = typeof weiInput === 'bigint' ? weiInput : parseAtomicUnitsStrict(weiInput);
  if (wei < 0n) throw codedError('negative_wei');
  const whole = wei / ETH_UNIT;
  const frac = (wei % ETH_UNIT).toString().padStart(18, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** Strict USDC decimal string → 6-decimal atomic units BigInt (<= 6 decimals, non-negative, <= 1,000,000 USDC). */
export function parseUsdcStrict(text) {
  if (typeof text !== 'string') throw codedError('bad_usdc_amount_type');
  const s = text.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw codedError('bad_usdc_decimal_format');
  const [wholePart, fracPart = ''] = s.split('.');
  if (fracPart.length > 6) throw codedError('too_many_usdc_decimals');
  const units = BigInt(wholePart) * USDC_UNIT + BigInt(fracPart.padEnd(6, '0') || '0');
  if (units > MAX_USDC_UNITS) throw codedError('usdc_amount_above_ceiling');
  return units;
}

export function parseAtomicUnitsStrict(value) {
  if (typeof value === 'bigint') {
    if (value < 0n) throw codedError('negative_units');
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) throw codedError('bad_integer_units');
    return BigInt(value);
  }
  if (typeof value === 'string') {
    const s = value.trim();
    if (!/^\d+$/.test(s)) throw codedError('bad_atomic_units_format');
    return BigInt(s);
  }
  throw codedError('bad_atomic_units_type');
}

/** Human-readable USDC amount: minimum 2 decimals, exact up to 6 decimals (no float rounding). */
export function formatUsdcAmount(unitsInput) {
  const u = typeof unitsInput === 'bigint' ? unitsInput : parseAtomicUnitsStrict(unitsInput);
  if (u < 0n) return `-${formatUsdcAmount(-u)}`;
  const whole = u / USDC_UNIT;
  const frac = (u % USDC_UNIT).toString().padStart(6, '0');
  if (frac === '000000') return `${whole}.00`;
  const trimmed = frac.replace(/0+$/, '');
  if (trimmed.length >= 2) return `${whole}.${trimmed}`;
  return `${whole}.${(trimmed + '00').slice(0, 2)}`;
}

function bpsToPercentText(bps) {
  const n = Number(bps);
  const whole = Math.floor(n / 100);
  const rem = String(n % 100).padStart(2, '0').replace(/0+$/, '');
  return rem ? `${whole}.${rem}%` : `${whole}%`;
}

/** Chain & deployment honesty context — never overclaims Gnosis or live Arbitrum execution. */
export function chainContext(chainId = 42161, onChainAvailable) {
  const cid = Number(chainId);
  const onChain = cid === 42161 && (onChainAvailable === undefined ? true : Boolean(onChainAvailable));
  if (onChain) {
    return {
      requested_chain_id: cid,
      calls_chain_id: 42161,
      escrow_address: ADDRESSES[42161].escrowUniversal,
      usdc_token: ADDRESSES[42161].usdc,
      network_label:
        'Arbitrum One reference EscrowUniversal deployment — fork-proven evidence; unsigned plan preview only',
      deployment_honesty_note:
        `Reference EscrowUniversal ${ADDRESSES[42161].escrowUniversal} and native USDC ${ADDRESSES[42161].usdc} on Arbitrum One (chainId 42161). ` +
        `Real execution proof was run on a local Anvil fork of Arbitrum One at block 536780091: real KlerosCoreNeo arbitrator ${FORK_ARBITRATOR} emitted DisputeRequest _arbitratorDisputeID 440 (template 89) on the fork. ` +
        'All 17 recorded transaction hashes are local fork receipts and are NEVER Arbiscan links; court rulings in that proof were fork-only anvil_impersonateAccount simulations — NOT real Kleros jury votes or Court rulings. ' +
        `Arbitration cost 0.015 ETH per party (15000000000000000 wei), feeTimeout 302400 s and settlementTimeout 172800 s: ${ARBITRATION_COST_CONFIG_NOTE}. ` +
        'Clément Lesaege (Kleros) advised Gnosis Chain for trying live ("Gnosis chain is where you want try. Arbitrum is a beta whose contracts will be changed." — relayed via Groka), while official Kleros deployment docs today list EscrowUniversal on Arbitrum. ' +
        'Family Advocate never broadcasts, never signs and never connects a wallet: an external wallet, Safe or agent signer must inspect, verify and sign its own transactions on a network it verifies.',
      arbitrator: FORK_ARBITRATOR,
      fork_proof: {
        environment: 'local Anvil fork of Arbitrum One (NOT live mainnet execution)',
        fork_block_number: 536780091,
        arbitrator_dispute_id: '440',
        template_id: '89',
        fork_tx_count: 17,
        tx_hashes_are_explorer_links: false,
        court_rulings_were_real_jury_votes: false,
        arbitration_cost_eth_reference: '0.015',
        proof_url: FORK_PROOF_URL,
      },
      gnosis_blocked_reason: null,
    };
  }

  const isGnosis = cid === 100;
  return {
    requested_chain_id: Number.isSafeInteger(cid) && cid > 0 ? cid : null,
    calls_chain_id: null,
    escrow_address: null,
    usdc_token: null,
    network_label: isGnosis
      ? 'Gnosis Chain (100) — awaiting verified EscrowUniversal address (per Clément)'
      : `Chain ${Number.isSafeInteger(cid) ? cid : 'unknown'} — outside Family Advocate 42161 reference calldata preview`,
    deployment_honesty_note: isGnosis
      ? 'Clément Lesaege (Kleros) advised Gnosis Chain for trying live ("Gnosis chain is where you want try. Arbitrum is a beta whose contracts will be changed." — relayed via Groka). ' +
        'However, official Kleros deployment docs today list EscrowUniversal on Arbitrum and xKlerosLiquid (an arbitrator bridge, NOT escrow) on Gnosis, and calls.mjs resolveChainId strictly allows only 42161 and 421614 (unsupported_chain otherwise). ' +
        'Because a verified EscrowUniversal address is not pinned for Gnosis here, calldata builders are disabled (no hand-rolled calldata to unverified addresses). Evidence brief and settlement text downloads remain fully enabled.'
      : 'Family Advocate pins unsigned calldata preview to chainId 42161 reference EscrowUniversal (calls.mjs itself supports 42161 and testnet 421614, which this workbench does not use by default). ' +
        'No calldata is built for this chain. Evidence brief and settlement text downloads remain fully enabled.',
    arbitrator: null,
    fork_proof: null,
    gnosis_blocked_reason: isGnosis
      ? GNOSIS_BLOCKED_REASON
      : 'Unsigned calldata preview is enabled only for chainId 42161 reference EscrowUniversal in Family Advocate.',
  };
}

/**
 * Deterministic, explainable, human-contestable settlement suggestion.
 *
 * Rule table (matches packages/advocate/README.md 1:1):
 *   R1 (integrity gate failed) → seller 0 bps, buyer refund 10000 bps.
 *      Gate triggers: core verifier input_hash_mismatch, disclaimer_mismatch, not_an_object, bad_job_spec,
 *      OR declared expected_deliverable_sha256 mismatch (deliverableSha256Matches === false).
 *   R2 (integrity gate passed AND conforms === true) → seller 10000 bps, buyer 0 bps.
 *   R3 (integrity gate passed AND conforms !== true) → seller = conformanceRatioBps, buyer = 10000 - seller.
 *   Rounding: sellerAmount = floor(total * sellerBps / 10000); buyer gets total - sellerAmount (dust → buyer).
 * Never throws raw stack for amounts that are plain integers/strings — throws clean coded Error on programmer misuse.
 */
export function suggestSettlement({
  conforms = false,
  conformanceRatioBps = 0,
  jobAmountUnits = 0n,
  deadlinePassed = false,
  deliverableSha256Matches = null,
  integrityGateFailed,
  integrityReasons = [],
  criteriaResults = [],
  passedChecks,
  totalChecks,
} = {}) {
  const total = parseAtomicUnitsStrict(jobAmountUnits);
  let ratio = Number(conformanceRatioBps);
  if (!Number.isFinite(ratio)) ratio = 0;
  ratio = Math.max(0, Math.min(10000, Math.trunc(ratio)));

  const gate =
    integrityGateFailed === true ||
    deliverableSha256Matches === false ||
    (integrityGateFailed === undefined &&
      Array.isArray(integrityReasons) &&
      integrityReasons.length > 0);

  let sellerBps;
  let ruleCode;
  if (gate) {
    sellerBps = 0;
    ruleCode = 'R1-INTEGRITY-GATE';
  } else if (conforms === true) {
    sellerBps = 10000;
    ruleCode = 'R2-FULL-CONFORMANCE';
  } else {
    sellerBps = ratio;
    ruleCode = 'R3-PROPORTIONAL-COMPLETION';
  }
  const buyerBps = 10000 - sellerBps;

  const sellerScaled = total * BigInt(sellerBps);
  const sellerAmount = sellerScaled / 10000n;
  const buyerAmount = total - sellerAmount; // remainder dust assigned to buyer refund — exact sum conservation
  const dust = sellerScaled % 10000n;

  const reasons = [];
  if (ruleCode === 'R1-INTEGRITY-GATE') {
    const codes = Array.isArray(integrityReasons) && integrityReasons.length > 0
      ? integrityReasons.map((r) => cleanText(r, 60)).join(', ')
      : 'core provenance/disclaimer integrity check failed';
    reasons.push(
      cleanText(
        `R1 integrity gate failed (${codes}): provenance hash binding, required scope disclaimer or basic deliverable structure is broken, so a tampered/unbound artifact earns no proportional payout — suggest 0% to seller (full refund to buyer).`,
        300,
      ),
    );
  } else if (ruleCode === 'R2-FULL-CONFORMANCE') {
    const cnt = Number.isInteger(totalChecks) ? ` (${passedChecks ?? totalChecks}/${totalChecks})` : '';
    reasons.push(
      `R2 full conformance: every applicable written job-spec check passed${cnt} and integrity gate passed — suggest 100% to seller (full release).`,
    );
  } else {
    reasons.push(
      `R3 proportional spec completion: core integrity gate passed (provenance and required disclaimer intact), but some written spec checks failed — suggest seller share equal to objective checks passed (${bpsToPercentText(sellerBps)}, ${sellerBps} bps) and the rest refunded to buyer.`,
    );
  }

  if (Array.isArray(criteriaResults)) {
    const failed = criteriaResults.filter((c) => c && c.ok === false).slice(0, 12);
    for (const f of failed) {
      const src = f.source === 'advocate-generic' ? 'advocate-generic' : 'core-verifier';
      reasons.push(
        cleanText(`Failed check [${src}] ${cleanText(f.criterion, 100)}: ${cleanText(f.detail, 170)}`, 300),
      );
    }
  }
  if (deliverableSha256Matches === false) {
    reasons.push('Declared expected deliverable SHA-256 does not match the delivered deliverable hash.');
  }
  if (deadlinePassed === true) {
    reasons.push(
      'Review time is past the job deadline (core deadline_passed). Escrow execution after deadline still follows on-chain status and timeout rules.',
    );
  }
  reasons.push(
    dust > 0n
      ? `Rounding rule: seller payout is rounded down to the nearest atomic unit (${dust} base-unit numerator remainder went to buyer refund) so seller + buyer always equals escrow total.`
      : 'Exact split: seller and buyer base-unit amounts sum to the exact escrow principal with zero rounding loss.',
  );

  return {
    rule_code: ruleCode,
    seller_bps: sellerBps,
    buyer_bps: buyerBps,
    buyer_refund_bps: buyerBps,
    seller_amount_units: sellerAmount.toString(),
    buyer_amount_units: buyerAmount.toString(),
    integrity_gate_failed: gate,
    human_review_required: true,
    human_review_note: HUMAN_REVIEW_NOTE,
    reasons: reasons.map((r) => cleanText(r, 300)).slice(0, 24),
  };
}

function shortJsonValue(v, maxLen = 110) {
  try {
    return cleanText(JSON.stringify(v === undefined ? null : v), maxLen);
  } catch {
    return cleanText(String(v), maxLen);
  }
}

function buildCriteriaResults(jobSpec, deliverable, coreResult, deliverableSha256) {
  const criteria =
    jobSpec.deliverable_criteria &&
    typeof jobSpec.deliverable_criteria === 'object' &&
    !Array.isArray(jobSpec.deliverable_criteria)
      ? jobSpec.deliverable_criteria
      : {};
  const requiredFields = Array.isArray(criteria.required_fields)
    ? criteria.required_fields
    : DEFAULT_REQUIRED_FIELDS;
  const reqSet = new Set(requiredFields.filter((f) => typeof f === 'string'));
  const coreReasons = Array.isArray(coreResult.reasons) ? coreResult.reasons : [];
  const has = (code) => coreReasons.includes(code);
  const isObj = deliverable !== null && typeof deliverable === 'object' && !Array.isArray(deliverable);

  const coreStatuses = Array.isArray(criteria.required_status_values)
    ? criteria.required_status_values
    : ['GOOD', 'GAPS', 'CONTRADICTS'];
  const items = [];
  const coreItem = (criterion, ok, detail) => items.push({ criterion, ok: Boolean(ok), detail, source: 'core-verifier' });
  const genItem = (criterion, ok, detail) =>
    items.push({ criterion, ok: Boolean(ok), detail, source: 'advocate-generic' });

  coreItem(
    'job_spec_valid',
    !has('bad_job_spec'),
    has('bad_job_spec') ? 'Core verifier rejected jobSpec as a valid object.' : 'jobSpec is an object accepted by core verifier.',
  );
  coreItem(
    'deliverable_is_object',
    !has('not_an_object'),
    has('not_an_object')
      ? `Deliverable is not a JSON object (received ${Array.isArray(deliverable) ? 'array' : typeof deliverable}: ${shortJsonValue(deliverable, 60)}).`
      : 'Deliverable is a JSON object.',
  );
  coreItem(
    'job_deadline_valid',
    !has('bad_job_deadline'),
    has('bad_job_deadline') ? 'jobSpec.deadline / deadline_epoch is missing or unparseable.' : 'jobSpec deadline is parseable.',
  );
  coreItem(
    'review_time_within_deadline',
    !has('deadline_passed'),
    has('deadline_passed')
      ? 'Review timestamp (nowIso) is later than jobSpec.deadline (deadline_passed).'
      : 'Review timestamp is not after jobSpec.deadline.',
  );
  coreItem(
    'status_in_required_values',
    isObj && !has('bad_status'),
    !isObj
      ? 'Deliverable is not an object, so no status field can be checked.'
      : has('bad_status')
        ? `Delivered status ${shortJsonValue(deliverable?.status)} is not one of allowed values [${shortJsonValue(coreStatuses, 110)}].`
        : `Delivered status ${shortJsonValue(deliverable?.status)} is in allowed status values.`,
  );
  coreItem(
    'disclaimer_exact',
    isObj && !has('disclaimer_mismatch'),
    !isObj
      ? 'Deliverable is not an object, so disclaimer cannot match required_disclaimer.'
      : has('disclaimer_mismatch')
        ? `Delivered disclaimer ${shortJsonValue(deliverable?.disclaimer, 105)} does not equal required_disclaimer ${shortJsonValue(criteria.required_disclaimer, 105)}.`
        : 'Delivered disclaimer matches required_disclaimer verbatim.',
  );
  if (criteria.must_echo_input_sha256 !== false) {
    coreItem(
      'input_sha256_echo',
      isObj && !has('input_hash_mismatch'),
      !isObj
        ? 'Deliverable is not an object, so input_sha256 cannot be echoed.'
        : has('input_hash_mismatch')
          ? `Delivered input_sha256 (${shortJsonValue(deliverable?.input_sha256, 72)}) != jobSpec.input_sha256 (${shortJsonValue(jobSpec.input_sha256, 72)}).`
          : 'deliverable.input_sha256 echoes jobSpec.input_sha256 exactly (provenance binding intact).',
    );
  }
  if (reqSet.has('red_flags')) {
    coreItem(
      'red_flags_is_array',
      isObj && !has('missing_red_flags'),
      has('missing_red_flags') || !isObj
        ? 'deliverable.red_flags is missing or not an array (core verifier requires an array).'
        : 'deliverable.red_flags is an array.',
    );
  }
  if (reqSet.has('questions_for_clinician')) {
    coreItem(
      'clinician_questions_strings',
      isObj && !has('bad_clinician_questions'),
      has('bad_clinician_questions') || !isObj
        ? 'deliverable.questions_for_clinician is missing or not an array of strings.'
        : 'deliverable.questions_for_clinician is an array of strings.',
    );
  }
  coreItem(
    'checked_at_valid',
    isObj && !has('invalid_checked_at'),
    has('invalid_checked_at') || !isObj
      ? `deliverable.checked_at is missing or unparseable (${shortJsonValue(deliverable?.checked_at, 80)}).`
      : 'deliverable.checked_at is a parseable timestamp.',
  );
  coreItem(
    'delivered_by_deadline',
    isObj && !has('late_delivery'),
    !isObj
      ? 'Deliverable is not an object, so delivery time cannot be verified.'
      : has('late_delivery')
        ? 'deliverable.checked_at is after jobSpec.deadline (late_delivery).'
        : 'deliverable.checked_at is not after jobSpec.deadline (or checked_at invalid — see checked_at_valid).',
  );

  const customFields = [...new Set(requiredFields.filter((f) => typeof f === 'string' && !CORE_SPECIFIC_FIELDS.has(f)))];
  const customSlice = customFields.slice(0, MAX_CUSTOM_FIELDS_CHECKED);
  for (const field of customSlice) {
    const present = isObj && field in deliverable;
    genItem(
      `required_field:${cleanText(field, 80)}`,
      present,
      present
        ? `Custom required field "${cleanText(field, 80)}" is present in deliverable (Advocate generic required_fields check).`
        : `Custom required field "${cleanText(field, 80)}" is missing from deliverable.`,
    );
  }
  if (customFields.length > customSlice.length) {
    genItem(
      'custom_required_fields_cap_notice',
      false,
      `Spec lists ${customFields.length} custom fields; Advocate checks first ${MAX_CUSTOM_FIELDS_CHECKED} to keep brief bounded. Review field list manually.`,
    );
  }

  const rawExpected =
    typeof criteria.expected_deliverable_sha256 === 'string'
      ? criteria.expected_deliverable_sha256
      : typeof jobSpec.expected_deliverable_sha256 === 'string'
        ? jobSpec.expected_deliverable_sha256
        : null;
  const expectedDeliverableSha =
    rawExpected && /^[0-9a-fA-F]{64}$/.test(rawExpected) ? rawExpected.toLowerCase() : null;
  if (expectedDeliverableSha !== null) {
    const match = deliverableSha256 !== null && deliverableSha256 === expectedDeliverableSha;
    genItem(
      'expected_deliverable_sha256_match',
      match,
      match
        ? 'deliverable SHA-256 matches spec expected_deliverable_sha256.'
        : `deliverable SHA-256 (${deliverableSha256 || 'null'}) != expected_deliverable_sha256 (${expectedDeliverableSha}).`,
    );
  }

  return {
    items,
    reqSet,
    expectedDeliverableSha,
    coreReasons,
  };
}

/**
 * Run real spec-vs-delivery conformance review + transparent settlement suggestion.
 * Never throws on bad user input — returns { ok:false, errors:[...] }.
 */
export async function reviewDispute({
  jobSpec,
  deliverable,
  jobAmountUsdc,
  escrowAmountUnits,
  transactionId,
  chainId = 42161,
  arbitrationCostEth,
  proposer = 'buyer',
  orderCreatedAt,
  deadlineIso,
  nowIso,
} = {}) {
  const errors = [];
  try {
    if (!jobSpec || typeof jobSpec !== 'object' || Array.isArray(jobSpec)) {
      return { ok: false, errors: ['bad_job_spec: jobSpec must be a JSON object (not null or array)'] };
    }
    const specPre = preflightJsonValue(jobSpec, { label: 'job_spec' });
    if (!specPre.ok) return { ok: false, errors: specPre.errors.map((e) => `job_spec_invalid: ${e}`) };
    let specCanon;
    try {
      specCanon = jcs(jobSpec);
    } catch {
      return { ok: false, errors: ['job_spec_not_canonical_json'] };
    }
    const specBytes = new TextEncoder().encode(specCanon).length;
    if (specBytes > MAX_JOB_SPEC_BYTES) {
      return { ok: false, errors: [`job_spec_too_large: ${specBytes} bytes exceeds 64 KB cap`] };
    }

    if (deliverable === undefined) {
      return { ok: false, errors: ['missing_deliverable'] };
    }
    const delPre = preflightJsonValue(deliverable, { label: 'deliverable' });
    if (!delPre.ok) return { ok: false, errors: delPre.errors.map((e) => `deliverable_invalid: ${e}`) };
    let delCanon;
    try {
      delCanon = jcs(deliverable);
    } catch {
      return { ok: false, errors: ['deliverable_not_canonical_json'] };
    }
    const delBytes = new TextEncoder().encode(delCanon).length;
    if (delBytes > MAX_DELIVERABLE_BYTES) {
      return { ok: false, errors: [`deliverable_too_large: ${delBytes} bytes exceeds 256 KB cap`] };
    }

    let amountUnits = null;
    try {
      if (escrowAmountUnits !== undefined && escrowAmountUnits !== null && String(escrowAmountUnits).trim() !== '') {
        amountUnits = parseAtomicUnitsStrict(escrowAmountUnits);
        if (amountUnits > MAX_USDC_UNITS) errors.push('escrow_amount_units_above_ceiling');
      } else if (jobAmountUsdc !== undefined && jobAmountUsdc !== null && String(jobAmountUsdc).trim() !== '') {
        amountUnits = parseUsdcStrict(String(jobAmountUsdc));
      } else {
        errors.push('missing_job_amount: pass jobAmountUsdc or escrowAmountUnits');
      }
    } catch (e) {
      errors.push(`bad_job_amount: ${cleanErrorLabel(e, 'bad_usdc_amount')}`);
    }
    if (amountUnits !== null && amountUnits <= 0n) errors.push('job_amount_must_be_positive');

    let txIdStr = null;
    if (transactionId !== undefined && transactionId !== null && String(transactionId).trim() !== '') {
      try {
        txIdStr = parseAtomicUnitsStrict(typeof transactionId === 'string' ? transactionId.trim() : transactionId).toString();
      } catch (e) {
        errors.push(`bad_transaction_id: ${cleanErrorLabel(e, 'bad_transaction_id')}`);
      }
    }

    const cid = chainId === '' || chainId === null || chainId === undefined ? 42161 : Number(chainId);
    if (!Number.isSafeInteger(cid) || cid <= 0) errors.push('bad_chain_id');

    const arbInput =
      arbitrationCostEth === undefined || arbitrationCostEth === null || String(arbitrationCostEth).trim() === ''
        ? '0.015'
        : arbitrationCostEth;
    let costWei = null;
    try {
      costWei = parseEtherStrict(arbInput);
    } catch (e) {
      errors.push(`bad_arbitration_cost_eth: ${cleanErrorLabel(e, 'bad_eth_amount')}`);
    }

    const prop = proposer === undefined || proposer === null || proposer === '' ? 'buyer' : String(proposer);
    if (prop !== 'buyer' && prop !== 'seller') errors.push('bad_proposer: expected buyer or seller');

    let effectiveNowIso;
    if (nowIso !== undefined && nowIso !== null && String(nowIso).trim() !== '') {
      const t = typeof nowIso === 'string' ? Date.parse(nowIso) : NaN;
      if (typeof nowIso !== 'string' || !Number.isFinite(t)) errors.push('bad_now_iso: expected ISO date string');
      else effectiveNowIso = new Date(t).toISOString();
    } else {
      effectiveNowIso = new Date().toISOString();
    }

    let verifierSpec = jobSpec;
    let deadlineOverrideNote = null;
    if (deadlineIso !== undefined && deadlineIso !== null && String(deadlineIso).trim() !== '') {
      const dt = typeof deadlineIso === 'string' ? Date.parse(deadlineIso) : NaN;
      if (typeof deadlineIso !== 'string' || !Number.isFinite(dt)) {
        errors.push('bad_deadline_iso');
      } else if (jobSpec.deadline == null && jobSpec.deadline_epoch == null) {
        verifierSpec = { ...jobSpec, deadline: new Date(dt).toISOString() };
        deadlineOverrideNote = 'deadlineIso parameter supplied for verification because jobSpec had no deadline field (job_spec_sha256 hashes original jobSpec).';
      }
    }
    let orderCreatedIso = null;
    if (orderCreatedAt !== undefined && orderCreatedAt !== null && String(orderCreatedAt).trim() !== '') {
      const ot = typeof orderCreatedAt === 'string' ? Date.parse(orderCreatedAt) : NaN;
      if (typeof orderCreatedAt !== 'string' || !Number.isFinite(ot)) errors.push('bad_order_created_at');
      else orderCreatedIso = new Date(ot).toISOString();
    }

    if (errors.length > 0) return { ok: false, errors: [...new Set(errors)] };

    const coreResult = await checkDeliverableAgainstSpec(verifierSpec, deliverable, { nowIso: effectiveNowIso });
    const deliverableSha256 = await computeDeliverableHash(deliverable);
    const jobSpecSha256 = await sha256Hex(specCanon);

    const { items, reqSet, expectedDeliverableSha, coreReasons } = buildCriteriaResults(
      verifierSpec,
      deliverable,
      coreResult,
      deliverableSha256,
    );

    const nonApplicableCoreCodes = [];
    if (!reqSet.has('red_flags')) nonApplicableCoreCodes.push('missing_red_flags');
    if (!reqSet.has('questions_for_clinician')) nonApplicableCoreCodes.push('bad_clinician_questions');

    const unexplainedCoreFailure = coreReasons.some((r) => !nonApplicableCoreCodes.includes(r));
    const conforms = items.length > 0 && items.every((i) => i.ok) && !unexplainedCoreFailure;
    const passedChecks = items.filter((i) => i.ok).length;
    const totalChecks = items.length;
    const conformanceRatioBps = totalChecks > 0 ? Math.floor((passedChecks * 10000) / totalChecks) : 0;

    const integrityReasons = [];
    for (const code of INTEGRITY_CORE_REASON_CODES) {
      if (coreReasons.includes(code)) integrityReasons.push(code);
    }
    const deliverableSha256Matches =
      expectedDeliverableSha !== null ? deliverableSha256 === expectedDeliverableSha : null;
    if (expectedDeliverableSha !== null && deliverableSha256Matches === false) {
      integrityReasons.push(EXPECTED_HASH_MISMATCH_CODE);
    }
    const integrityGateFailed = integrityReasons.length > 0;

    const suggestion = suggestSettlement({
      conforms,
      conformanceRatioBps,
      jobAmountUnits: amountUnits,
      deadlinePassed: coreReasons.includes('deadline_passed'),
      deliverableSha256Matches,
      integrityGateFailed,
      integrityReasons,
      criteriaResults: items,
      passedChecks,
      totalChecks,
    });

    const boundedCriteria = items.slice(0, 50).map((c) => ({
      criterion: cleanText(c.criterion, 120),
      ok: Boolean(c.ok),
      detail: cleanText(c.detail, 300),
      source: c.source === 'advocate-generic' ? 'advocate-generic' : 'core-verifier',
    }));

    const scopeNote =
      nonApplicableCoreCodes.length > 0
        ? cleanText(
            'Generic-spec note: deliverable_criteria.required_fields omits Peps paperwork array field(s) (red_flags / questions_for_clinician). checkDeliverableAgainstSpec always checks those two arrays regardless of required_fields (its raw result is preserved in core_conforms/core_reasons); Family Advocate scores written criteria applicable to this spec and labels each check source (core-verifier vs advocate-generic).',
            300,
          )
        : null;

    return {
      ok: true,
      conforms,
      passed_checks: passedChecks,
      total_checks: totalChecks,
      conformance_ratio_bps: conformanceRatioBps,
      criteria_results: boundedCriteria,
      deliverable_sha256: deliverableSha256,
      job_spec_sha256: jobSpecSha256,
      integrity_gate_failed: integrityGateFailed,
      integrity_reasons: integrityReasons,
      core_conforms: Boolean(coreResult.conforms),
      core_reasons: coreReasons.map((r) => cleanText(r, 60)).slice(0, 30),
      deadline_passed: coreReasons.includes('deadline_passed'),
      late_delivery: coreReasons.includes('late_delivery'),
      scope_note: scopeNote,
      deadline_override_note: deadlineOverrideNote,
      order_created_at: orderCreatedIso,
      now_iso: effectiveNowIso,
      amount_units: amountUnits.toString(),
      amount_usdc: formatUsdcAmount(amountUnits),
      arbitration_cost_eth: weiToEthString(costWei),
      arbitration_cost_wei: costWei.toString(),
      transaction_id: txIdStr,
      chain_id: cid,
      proposer: prop,
      job_service: typeof jobSpec.service === 'string' ? cleanText(jobSpec.service, 120) : null,
      job_spec_id: typeof jobSpec.spec === 'string' ? cleanText(jobSpec.spec, 60) : null,
      settlement_suggestion: suggestion,
    };
  } catch (err) {
    return { ok: false, errors: [`review_failed_safely: ${cleanErrorLabel(err, 'invalid_input')}`] };
  }
}

/**
 * Assemble unsigned Kleros Escrow V2 / Court V2 call plans using calls.mjs builders ONLY.
 * Pinned to chainId 42161 reference preview — never calls builders for chain 100 (or any non-42161 chain).
 */
export function buildAdvocatePlan({
  review,
  jobAmountUnits,
  transactionId,
  chainId,
  arbitrationCostEth,
  proposer,
  onChainAvailable,
  includeEscalation = true,
  sellerAmountUnits,
} = {}) {
  const cRaw = chainId !== undefined && chainId !== null ? chainId : review?.chain_id ?? 42161;
  const cid = Number(cRaw);
  if (!Number.isSafeInteger(cid) || cid <= 0) return { ok: false, errors: ['bad_chain_id'] };
  const onChain = cid === 42161 && (onChainAvailable === undefined ? true : Boolean(onChainAvailable));
  const cc = chainContext(cid, onChain);

  let total;
  let sellerAmt;
  try {
    total = parseAtomicUnitsStrict(
      jobAmountUnits !== undefined && jobAmountUnits !== null ? jobAmountUnits : review?.amount_units,
    );
  } catch (e) {
    return { ok: false, errors: [`bad_job_amount_units: ${cleanErrorLabel(e, 'bad_units')}`] };
  }
  if (total <= 0n) return { ok: false, errors: ['job_amount_units_must_be_positive'] };

  try {
    const rawSeller =
      sellerAmountUnits !== undefined && sellerAmountUnits !== null
        ? sellerAmountUnits
        : review?.settlement_suggestion?.seller_amount_units ??
          review?.seller_amount_units ??
          total;
    sellerAmt = parseAtomicUnitsStrict(rawSeller);
  } catch (e) {
    return { ok: false, errors: [`bad_seller_amount_units: ${cleanErrorLabel(e, 'bad_units')}`] };
  }
  if (sellerAmt > total) return { ok: false, errors: ['seller_amount_exceeds_escrow_total'] };

  const propRaw = proposer ?? review?.proposer ?? 'buyer';
  const prop = String(propRaw);
  if (prop !== 'buyer' && prop !== 'seller') return { ok: false, errors: ['bad_proposer'] };

  const arbRaw =
    arbitrationCostEth !== undefined && arbitrationCostEth !== null
      ? arbitrationCostEth
      : review?.arbitration_cost_eth ?? '0.015';
  let costWei;
  try {
    costWei = parseEtherStrict(arbRaw);
  } catch (e) {
    return { ok: false, errors: [`bad_arbitration_cost_eth: ${cleanErrorLabel(e, 'bad_eth')}`] };
  }
  const ethNorm = weiToEthString(costWei);

  let txIdStr = null;
  const rawTxId = transactionId !== undefined ? transactionId : review?.transaction_id;
  if (rawTxId !== undefined && rawTxId !== null && String(rawTxId).trim() !== '') {
    try {
      txIdStr = parseAtomicUnitsStrict(typeof rawTxId === 'string' ? rawTxId.trim() : rawTxId).toString();
    } catch {
      if (onChain) return { ok: false, errors: ['bad_transaction_id'] };
    }
  } else if (onChain) {
    return { ok: false, errors: ['missing_transaction_id_for_unsigned_calls'] };
  }

  const arbitrationBudget = {
    arbitration_cost_eth: ethNorm,
    arbitration_cost_wei: costWei.toString(),
    buyer_deposit_wei_if_unpaid: costWei.toString(),
    seller_deposit_wei_if_unpaid: costWei.toString(),
    buyer_deposit_eth_if_unpaid: ethNorm,
    seller_deposit_eth_if_unpaid: ethNorm,
    total_deposits_wei_if_both_unpaid: (costWei * 2n).toString(),
    total_deposits_eth_if_both_unpaid: weiToEthString(costWei * 2n),
    required_value_formula:
      'Each party msg.value (ETH wei) = max(0, arbitrator.arbitrationCost(arbitratorExtraData) - alreadyPaidFeeByThatParty) — read live arbitrationCost on target chain.',
    fee_destination_note:
      'Arbitration fees are paid in native ETH to Kleros Court (via EscrowUniversal → arbitrator.createDispute) — NEVER to Family Advocate. The Family Advocate tool is free ($0).',
    fee_note:
      "Each side's arbitration deposit shown in wei/ETH from your input — unspent fee shares are governed by Kleros Court fee rules on target chain; verify current rules on court docs before funding",
    config_note: ARBITRATION_COST_CONFIG_NOTE,
    docs_url: KLEROS_DOCS_URL,
  };

  const plan = {
    ok: true,
    unsigned_only: true,
    never_sent_by_module: true,
    never_signs_or_broadcasts: true,
    chain_id: cid,
    on_chain_available: onChain,
    escrow_address: cc.escrow_address,
    usdc_token: cc.usdc_token,
    network_label: cc.network_label,
    deployment_honesty_note: cc.deployment_honesty_note,
    transaction_id: txIdStr,
    proposer: prop,
    seller_offer_usdc: formatUsdcAmount(sellerAmt),
    seller_offer_usdc_atomic: sellerAmt.toString(),
    amount_usdc_atomic: total.toString(),
    disclaimer: ADVOCATE_DISCLAIMER,
    unsigned_calls: [],
    settlement_calls: [],
    direct_options: null,
    escalation_plan: null,
    escalation_notes: null,
    gnosis_blocked_reason: onChain ? null : cc.gnosis_blocked_reason,
    status_caveat: STATUS_CAVEAT,
    arbitration_budget: arbitrationBudget,
  };

  if (!onChain) {
    // Chain 100 (Gnosis) or non-reference chains: NEVER call calls.mjs builders.
    return plan;
  }

  // Path A — mutual settlement in Escrow (proposer proposes seller share; counterparty accepts).
  const proposeCall = buildProposeSettlementCall({
    chainId: 42161,
    transactionId: txIdStr,
    amountUnits: total,
    settlementAmountUnits: sellerAmt,
  });
  const acceptCall = buildAcceptSettlementCall({
    chainId: 42161,
    transactionId: txIdStr,
  });
  const counterparty = prop === 'buyer' ? 'seller' : 'buyer';

  const settlementCalls = [
    {
      ...proposeCall,
      step: 1,
      actor: prop,
      kind: 'proposeSettlement',
      signer_note:
        `${prop === 'buyer' ? 'Buyer' : 'Seller'} (proposer) signs this step after reviewing the settlement split` +
        (prop === 'buyer' ? ' — moves escrow to WaitingSettlementSeller' : ' — moves escrow to WaitingSettlementBuyer'),
    },
    {
      ...acceptCall,
      step: 2,
      actor: counterparty,
      kind: 'acceptSettlement',
      signer_note: 'Counterparty signs this step after reviewing proposal',
      human_with_role: `${acceptCall.human} — Counterparty signs this step after reviewing proposal (never both steps signed by the same wallet)`,
    },
  ];
  plan.settlement_calls = settlementCalls;
  plan.unsigned_calls = [...settlementCalls];

  // Standalone direct alternatives (NOT sequential steps to combine blindly with settlement_calls).
  plan.direct_options = {
    note: 'Alternative paths only — do not broadcast together with settlement steps. Read live escrow status first.',
    release_full_to_seller: {
      ...buildReleaseCall({ chainId: 42161, transactionId: txIdStr, amountUnits: total }),
      actor: 'buyer',
      kind: 'pay',
      status_caveat: STATUS_CAVEAT,
      when_note:
        'Buyer releases full USDC principal to seller via pay(txId, amount) from an allowed pre-dispute status (see EscrowUniversal pay conditions).',
    },
    reimburse_buyer_by_seller: {
      ...buildReimburseCall({ chainId: 42161, transactionId: txIdStr, amountUnits: total }),
      actor: 'seller',
      kind: 'reimburse',
      status_caveat: STATUS_CAVEAT,
      when_note:
        'Seller refunds USDC to buyer via reimburse(txId, amount) from an allowed status (seller is msg.sender).',
    },
    execute_after_deadline: {
      ...buildExecuteTransactionCall({ chainId: 42161, transactionId: txIdStr }),
      actor: 'anyone',
      kind: 'executeTransaction',
      status_caveat: STATUS_CAVEAT,
      when_note:
        'After on-chain deadline, executeTransaction releases remaining escrow to seller — only if on-chain status and timeout rules allow.',
    },
  };

  if (includeEscalation !== false) {
    // Exact, unmodified buildDisputeEscalationPlan output (assertable 1:1 against calls.mjs).
    plan.escalation_plan = buildDisputeEscalationPlan({
      chainId: 42161,
      transactionId: txIdStr,
      arbitrationCostWei: costWei,
      proposer: prop,
      offerToSellerUnits: sellerAmt,
      feeTimeoutSeconds: 302400,
      settlementTimeoutSeconds: 172800,
    });
    plan.escalation_notes = {
      offer_to_seller_usdc: formatUsdcAmount(sellerAmt),
      arbitration_cost_eth: ethNorm,
      timeouts_source_note: `feeTimeoutSeconds 302400 and settlementTimeoutSeconds 172800 passed for reference were ${ARBITRATION_COST_CONFIG_NOTE}`,
      evidence_reminder: EVIDENCE_POLICY,
      status_caveat: STATUS_CAVEAT,
      timeout_direct_ruling_note:
        'timeOutByBuyer / timeOutBySeller after feeTimeout produce a direct ruling for the fee payer — they do NOT create a Kleros jury dispute.',
      court_ruling_honesty:
        'No Court ruling exists unless a real on-chain Ruling event from the pinned arbitrator contract is verified on the target chain. The fork proof #440 rulings were local simulations, not jury votes.',
    };
  }

  return plan;
}

/**
 * Build canonical ohana-family-advocate-brief/0.1 JSON with brief_sha256 over jcs(brief without brief_sha256).
 * Canonical bytes are ALWAYS language-independent: brief.disclaimer is ADVOCATE_DISCLAIMER in English
 * and `lang` (UI language) never enters the brief.
 */
export async function buildAdvocateBrief({
  review,
  jobSpec,
  deliverable,
  jobAmountUsdc,
  escrowAmountUnits,
  transactionId,
  chainId = 42161,
  arbitrationCostEth,
  proposer,
  onChainAvailable,
  nowIso,
  deadlineIso,
  orderCreatedAt,
  family,
  familySlug,
  familyName,
  createdAt,
} = {}) {
  let r = review;
  if (!r || r.ok !== true) {
    r = await reviewDispute({
      jobSpec,
      deliverable,
      jobAmountUsdc,
      escrowAmountUnits,
      transactionId,
      chainId,
      arbitrationCostEth,
      proposer,
      nowIso,
      deadlineIso,
      orderCreatedAt,
    });
  }
  if (!r || r.ok !== true) {
    const codes = Array.isArray(r?.errors) ? r.errors.join('; ') : 'unknown';
    throw codedError(`invalid_advocate_input: ${cleanText(codes, 240)}`);
  }

  const cRaw = chainId !== undefined && chainId !== null ? chainId : r.chain_id ?? 42161;
  const cid = Number(cRaw);
  const onChain = cid === 42161 && (onChainAvailable === undefined ? true : Boolean(onChainAvailable));

  let createdIso;
  if (typeof createdAt === 'string' && Number.isFinite(Date.parse(createdAt))) {
    createdIso = new Date(Date.parse(createdAt)).toISOString();
  } else {
    createdIso = new Date().toISOString();
  }

  const slug = safeSlugOrNull(family?.slug ?? familySlug);
  const name = safeNameOrNull(family?.name ?? familyName);
  const s = r.settlement_suggestion || {
    seller_bps: 0,
    buyer_bps: 10000,
    seller_amount_units: '0',
    buyer_amount_units: r.amount_units,
    integrity_gate_failed: Boolean(r.integrity_gate_failed),
    reasons: ['Fallback suggestion unavailable'],
  };

  const criteriaResults = (Array.isArray(r.criteria_results) ? r.criteria_results : [])
    .slice(0, 50)
    .map((c) => ({
      criterion: cleanText(c?.criterion, 120),
      ok: Boolean(c?.ok),
      detail: cleanText(c?.detail, 300),
      source: c?.source === 'advocate-generic' ? 'advocate-generic' : 'core-verifier',
    }));

  const core = {
    spec_id: ADVOCATE_SPEC_ID,
    created_at: createdIso,
    family: slug || name ? { slug: slug ?? null, name: name ?? null } : null,
    chain_context: chainContext(cid, onChain),
    job: {
      job_spec_sha256: r.job_spec_sha256 || null,
      amount_usdc_atomic: String(r.amount_units),
      transaction_id: r.transaction_id === null || r.transaction_id === undefined ? null : String(r.transaction_id),
      proposer: r.proposer === 'seller' ? 'seller' : 'buyer',
      arbitration_cost_eth: String(r.arbitration_cost_eth || weiToEthString(parseEtherStrict(arbitrationCostEth || '0.015'))),
      service: r.job_service ? cleanText(r.job_service, 120) : null,
    },
    review: {
      conforms: Boolean(r.conforms),
      passed_checks: Number(r.passed_checks) || 0,
      total_checks: Number(r.total_checks) || 0,
      conformance_ratio_bps: Number(r.conformance_ratio_bps) || 0,
      criteria_results: criteriaResults,
      deliverable_sha256: r.deliverable_sha256 || null,
      integrity_gate_failed: Boolean(r.integrity_gate_failed),
      integrity_reasons: (Array.isArray(r.integrity_reasons) ? r.integrity_reasons : [])
        .map((x) => cleanText(x, 60))
        .slice(0, 10),
      core_conforms: Boolean(r.core_conforms),
      core_reasons: (Array.isArray(r.core_reasons) ? r.core_reasons : []).map((x) => cleanText(x, 60)).slice(0, 30),
      scope_note: r.scope_note ? cleanText(r.scope_note, 300) : null,
    },
    settlement_suggestion: {
      seller_bps: Number(s.seller_bps),
      buyer_bps: Number(s.buyer_bps),
      seller_amount_units: String(s.seller_amount_units),
      buyer_amount_units: String(s.buyer_amount_units),
      integrity_gate_failed: Boolean(s.integrity_gate_failed),
      human_review_required: true,
      human_review_note: HUMAN_REVIEW_NOTE,
      reasons: (Array.isArray(s.reasons) ? s.reasons : []).map((x) => cleanText(x, 300)).slice(0, 24),
    },
    dispute_scope_note: GOVERNANCE_LAW_NOTE,
    disclaimer: ADVOCATE_DISCLAIMER,
    evidence_policy: EVIDENCE_POLICY,
  };

  const briefSha = await sha256Hex(jcs(core));
  return { ...core, brief_sha256: briefSha };
}

/** Verify brief_sha256 by recomputing sha256 over canonical jcs of brief minus brief_sha256. */
export async function verifyAdvocateBrief(brief) {
  try {
    if (!brief || typeof brief !== 'object' || Array.isArray(brief)) return false;
    const expected = brief.brief_sha256;
    if (typeof expected !== 'string' || !/^[0-9a-f]{64}$/.test(expected)) return false;
    if (brief.spec_id !== ADVOCATE_SPEC_ID) return false;
    const { brief_sha256: _omit, ...rest } = brief;
    const actual = await sha256Hex(jcs(rest));
    return actual === expected;
  } catch {
    return false;
  }
}

/** Clean plain-text case summary (.txt download) — sync, ready to paste with private info redacted. */
export function renderBriefText(brief) {
  if (!brief || typeof brief !== 'object') throw codedError('bad_brief');
  const cc = brief.chain_context || {};
  const job = brief.job || {};
  const rev = brief.review || {};
  const sug = brief.settlement_suggestion || {};
  const lines = [];
  const hr = '────────────────────────────────────────────────────────────────────────';

  lines.push('FAMILY ADVOCATE ⚖️ — DISPUTE EVIDENCE BRIEF');
  lines.push(`Format: ${brief.spec_id}`);
  lines.push(`Created (UTC): ${brief.created_at}`);
  lines.push(`Brief SHA-256 (verify over canonical JSON without brief_sha256): ${brief.brief_sha256}`);
  lines.push(hr);

  lines.push('ROLE & MACHINE HONESTY');
  lines.push('I am a machine — an AI software helper, not a person, not a lawyer and not a Kleros juror.');
  lines.push(`Disclaimer (canonical English, language-independent): ${brief.disclaimer}`);
  lines.push(
    'Cost: Family Advocate software is free ($0) and never takes a cut of escrow. On-chain Kleros arbitration fees (native ETH) are paid only to Kleros Court if a dispute goes on-chain.',
  );
  lines.push('');

  lines.push('1 · FAMILY & JOB CONTEXT');
  lines.push(
    brief.family
      ? `Family: ${brief.family.name || '(unnamed)'}${brief.family.slug ? ` (slug: ${brief.family.slug})` : ''}`
      : 'Family: standalone (no family page context attached)',
  );
  lines.push(`Service: ${job.service || '(unspecified)'}`);
  lines.push(`Job spec canonical SHA-256 (jcs): ${job.job_spec_sha256 || 'null'}`);
  const totalUnits = (() => {
    try {
      return BigInt(job.amount_usdc_atomic || '0');
    } catch {
      return 0n;
    }
  })();
  lines.push(`Escrow principal: ${unitsToUsdc(totalUnits)} USDC (${totalUnits} atomic 6-decimal units)`);
  lines.push(
    `Escrow transactionId: ${job.transaction_id || 'null'} — if this is a demo id (e.g. 1001), replace with your real on-chain escrow transactionId and verify it on-chain.`,
  );
  lines.push(`Escalation proposer role: ${job.proposer}`);
  lines.push(
    `Arbitration cost used in plan: ${job.arbitration_cost_eth} ETH per unpaid party (${ARBITRATION_COST_CONFIG_NOTE}).`,
  );
  lines.push('');

  lines.push('2 · CHAIN & DEPLOYMENT HONESTY');
  lines.push(`Requested chainId: ${cc.requested_chain_id}`);
  lines.push(`Calldata builder chainId: ${cc.calls_chain_id === null ? 'none (builders disabled)' : cc.calls_chain_id}`);
  lines.push(`EscrowUniversal: ${cc.escrow_address || 'null (unresolved)'}`);
  lines.push(`USDC token: ${cc.usdc_token || 'null (not pinned here)'}`);
  lines.push(`Network label: ${cc.network_label}`);
  lines.push(`Deployment note: ${cc.deployment_honesty_note}`);
  if (cc.gnosis_blocked_reason) lines.push(`Calldata status: ${cc.gnosis_blocked_reason}`);
  lines.push('');

  lines.push('3 · CONFORMANCE VERDICT');
  lines.push(`Overall conforms to written spec: ${rev.conforms ? 'YES' : 'NO'}`);
  lines.push(
    `Checks passed: ${rev.passed_checks}/${rev.total_checks} (conformance_ratio_bps = ${rev.conformance_ratio_bps} = ${bpsToPercentText(rev.conformance_ratio_bps)})`,
  );
  lines.push(`Integrity gate failed: ${rev.integrity_gate_failed ? 'YES' : 'no'}${rev.integrity_reasons?.length ? ` (${rev.integrity_reasons.join(', ')})` : ''}`);
  lines.push(
    `Raw checkDeliverableAgainstSpec output: conforms=${rev.core_conforms} reasons=[${(rev.core_reasons || []).join(', ')}]`,
  );
  if (rev.scope_note) lines.push(`Verifier scope note: ${rev.scope_note}`);
  lines.push('');
  lines.push('CRITERIA CHECKLIST');
  for (const c of Array.isArray(rev.criteria_results) ? rev.criteria_results : []) {
    const tag = c.ok ? '[PASS]' : '[FAIL]';
    lines.push(`${tag} ${c.criterion} (${c.source || 'core-verifier'}) — ${c.detail}`);
  }
  lines.push('');

  const sellerUnits = (() => {
    try {
      return BigInt(sug.seller_amount_units || '0');
    } catch {
      return 0n;
    }
  })();
  const buyerUnits = (() => {
    try {
      return BigInt(sug.buyer_amount_units || '0');
    } catch {
      return 0n;
    }
  })();
  lines.push('4 · SETTLEMENT-FIRST SUGGESTION (transparent, contestable)');
  lines.push(
    `Suggested seller payout: ${bpsToPercentText(sug.seller_bps)} (${sug.seller_bps} bps) = ${formatUsdcAmount(sellerUnits)} USDC (${sug.seller_amount_units} base units)`,
  );
  lines.push(
    `Suggested buyer refund: ${bpsToPercentText(sug.buyer_bps)} (${sug.buyer_bps} bps) = ${formatUsdcAmount(buyerUnits)} USDC (${sug.buyer_amount_units} base units)`,
  );
  lines.push(`Conservation check: ${sellerUnits + buyerUnits === totalUnits ? 'exact (seller + buyer = escrow total)' : 'MISMATCH'}`);
  lines.push('Reasons:');
  for (const r of Array.isArray(sug.reasons) ? sug.reasons : []) lines.push(`  - ${r}`);
  lines.push(`Human review required: ${sug.human_review_required ? 'YES' : 'yes'} — ${sug.human_review_note || HUMAN_REVIEW_NOTE}`);
  lines.push('');

  lines.push('5 · NEXT STEPS (3 SIMPLE STEPS)');
  lines.push(
    '  Step 1 — Share & settle first: send this summary (or only its hash plus a public evidence link) to the other party. If you agree on the split, use Path A in unsigned-kleros-plan.json: proposer signs proposeSettlement, then the Counterparty reviews and signs acceptSettlement (both parties must agree — never the same wallet signing both steps).',
  );
  lines.push(
    `  Step 2 — Escalate only if settlement fails: on a chain with verified EscrowUniversal, Path B in the unsigned plan shows proposeSettlement then payArbitrationFeeBySeller / payArbitrationFeeByBuyer (native ETH to Kleros Court V2). Check live arbitrationCost on target chain and ${STATUS_CAVEAT.toLowerCase()}`,
  );
  lines.push(
    '  Step 3 — Your own wallet signs elsewhere: an external wallet, Safe or agent signer inspects unsigned calls, verifies chainId + contract address + ETH value, and broadcasts itself. This Advocate never connects a wallet and never broadcasts. Only verified on-chain receipts/events prove a case status or Court ruling.',
  );
  lines.push(`  Kleros documentation: ${KLEROS_DOCS_URL}`);
  lines.push('');

  lines.push('6 · SCOPE, GOVERNANCE & EVIDENCE SAFETY');
  lines.push(`Governance law note: ${brief.dispute_scope_note || GOVERNANCE_LAW_NOTE}`);
  lines.push(`Arbitration scope note: ${ARBITRATION_SCOPE_NOTE}`);
  const hasClinicianField = (rev.criteria_results || []).some((c) => c.criterion === 'clinician_questions_strings');
  if (hasClinicianField) {
    lines.push(
      'Medical paperwork boundary: medical paperwork disputes judge software format, required disclaimer and input hash conformance only — never medical validity, diagnosis, dosing or treatment. A paper COA cannot prove what is inside a vial. Thailand emergency: 1669.',
    );
  }
  lines.push(`Evidence policy: ${brief.evidence_policy || EVIDENCE_POLICY}`);
  lines.push(
    'Before submitting to Kleros: remove private info, redact personal or medical data, never include private keys/seeds, and attach evidence via public content hashes (SHA-256 / IPFS CID) — whatever is submitted to a public Court becomes publicly readable.',
  );
  lines.push('');
  lines.push(hr);
  lines.push('Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)');
  lines.push('Licence: code GPL-3.0-or-later · text CC BY-SA 4.0 · machines say they are machines.');
  return lines.join('\n') + '\n';
}
