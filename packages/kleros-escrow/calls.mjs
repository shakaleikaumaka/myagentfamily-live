// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Unsigned Kleros Escrow V2 call builders (agent hires agent on Arbitrum One).
 *
 * Pure ESM (imports only `viem` `encodeFunctionData` + local pure modules).
 * THIS MODULE NEVER SIGNS AND NEVER BROADCASTS ANY TRANSACTION. Every builder
 * returns plain `{ to, data, value, human }` objects for an agent's OWN wallet.
 *
 * Source semantics verified against Sourcify-verified `src__EscrowUniversal.sol`
 * (deployed Arbitrum One `EscrowUniversal` = 0x5D64Cb92c351e46615ce427015A2F1E0823A2402):
 *  - `pay(txId, amount)` (lines 192–211): called BY BUYER to release tokens to seller.
 *  - `reimburse(txId, amountReimbursed)` (lines 214–233): called BY SELLER to refund buyer.
 *  - `executeTransaction(txId)` (lines 236–253): after `deadline`, anyone releases remaining to seller.
 *  - `proposeSettlement(txId, amount)` (lines 256–287): `_amount` is the settlement amount
 *    FOR THE SELLER (`acceptSettlement` lines 301–314 pays `settlementAmount` to seller and
 *    `transaction.amount - settlementAmount` back to buyer).
 *  - `payArbitrationFeeByBuyer` (lines 321–351) / `payArbitrationFeeBySeller` (lines 354–384):
 *    payable in ETH (`msg.value`); accumulate `buyerFee`/`sellerFee`; once both ≥ `arbitrationCost`
 *    call internal `raiseDispute` (lines 443–467) → `arbitrator.createDispute{value: arbitrationCost}
 *    (AMOUNT_OF_CHOICES = 2, arbitratorExtraData)` and emit `DisputeRequest`.
 *  - `timeOutByBuyer`/`timeOutBySeller` (lines 387–420) do NOT create a Court dispute — after
 *    `feeTimeout` they directly execute a ruling for the fee-paying party when the other side
 *    fails to pay arbitration fees.
 */

import { encodeFunctionData } from 'viem';
import { ESCROW_ABI, ERC20_ABI } from './abi.mjs';
import { serializeJobUri } from './job-spec.mjs';

export const ADDRESSES = {
  42161: {
    escrowUniversal: '0x5D64Cb92c351e46615ce427015A2F1E0823A2402',
    escrowView: '0xAf36da891c03b8A3a675f08f59355c8ff877330d',
    usdc: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
  },
  421614: {
    escrowUniversal: '0xEc3984f38C3535aB272C94Eecf76CA67820a55a7',
    escrowView: '0xBbdec240fd37c2C8e440c733CE2277FCC9949F52',
    // Testnet USDC address NOT assumed — caller must pass `token` explicitly on 421614.
    usdc: null,
    usdc_note: 'Arbitrum Sepolia testnet token must be supplied explicitly via `token` (never hardcoded here).',
  },
};

export const CHAIN_LABELS = {
  42161: 'Arbitrum One',
  421614: 'Arbitrum Sepolia',
};

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function resolveChainId(chainId) {
  if (chainId === '' || chainId === null || chainId === undefined || typeof chainId === 'boolean') {
    throw new Error('unsupported_chain');
  }
  const n = Number(chainId);
  if (!Number.isInteger(n) || (n !== 42161 && n !== 421614)) {
    throw new Error('unsupported_chain');
  }
  return n;
}

function assertAddress(addr, label = 'address') {
  if (typeof addr !== 'string' || !ADDRESS_RE.test(addr)) {
    throw new Error(`invalid_${label}`);
  }
  return addr;
}

function encodeEscrow(functionName, args) {
  return encodeFunctionData({ abi: ESCROW_ABI, functionName, args });
}

/**
 * Exact 6-decimal USDC conversion → BigInt base units.
 * Accepts decimal string (`'2'`, `'2.5'`, `'0.000001'`) or non-negative integer number/BigInt.
 * Rejects negative, NaN, Infinity, scientific notation and > 6 decimal places.
 */
export function usdcToUnits(amountText) {
  if (typeof amountText === 'bigint') {
    if (amountText < 0n) throw new Error('negative_amount');
    return amountText * 1_000_000n;
  }
  if (typeof amountText === 'number') {
    if (!Number.isFinite(amountText) || Number.isNaN(amountText) || amountText < 0) {
      throw new Error('bad_usdc_amount');
    }
    if (!Number.isSafeInteger(amountText)) {
      throw new Error('bad_usdc_amount: pass fractional amounts as a decimal string');
    }
    return BigInt(amountText) * 1_000_000n;
  }
  if (typeof amountText !== 'string') throw new Error('bad_usdc_amount');
  const s = amountText.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error('bad_usdc_amount');
  const [wholePart, fracPart = ''] = s.split('.');
  if (fracPart.length > 6) throw new Error('too_many_decimals');
  const whole = BigInt(wholePart);
  const frac = BigInt(fracPart.padEnd(6, '0') || '0');
  return whole * 1_000_000n + frac;
}

/** Convert BigInt USDC base units → plain decimal string (trailing fractional zeros trimmed). */
export function unitsToUsdc(bigIntUnits) {
  const u = BigInt(bigIntUnits);
  if (u < 0n) throw new Error('negative_amount');
  const whole = u / 1_000_000n;
  const frac = (u % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

function toBigIntStrict(v, label) {
  try {
    if (typeof v === 'number' && !Number.isInteger(v)) throw new Error('non_int');
    const b = BigInt(v);
    return b;
  } catch {
    throw new Error(`bad_${label}`);
  }
}

/**
 * Two-step unsigned plan: 1) ERC20 approve(escrow, units) 2) createERC20Transaction(...).
 * Never signs or sends.
 */
export function buildEscrowJobPlan({
  chainId = 42161,
  amountUsdc = '2',
  jobSpec,
  buyer,
  seller,
  deadlineEpoch,
  token,
} = {}) {
  const c = resolveChainId(chainId);
  const entry = ADDRESSES[c];
  const tokenAddr = token != null ? assertAddress(token, 'token_address') : entry.usdc;
  if (!tokenAddr) throw new Error('testnet_token_required: pass explicit ERC20 token address on chain 421614');
  const escrowAddr = entry.escrowUniversal;
  const buyerAddr = assertAddress(buyer, 'buyer_address');
  const sellerAddr = assertAddress(seller, 'seller_address');
  const units = usdcToUnits(amountUsdc);
  if (units <= 0n) throw new Error('amount_must_be_positive');

  const deadlineRaw = deadlineEpoch != null ? deadlineEpoch : jobSpec?.deadline_epoch;
  const deadlineBn = toBigIntStrict(deadlineRaw, 'deadline_epoch');
  if (deadlineBn <= 0n) throw new Error('bad_deadline_epoch');
  const jobUri = serializeJobUri(jobSpec);

  const approveData = encodeFunctionData({
    abi: ERC20_ABI,
    functionName: 'approve',
    args: [escrowAddr, units],
  });
  const createData = encodeEscrow('createERC20Transaction', [
    units,
    tokenAddr,
    deadlineBn,
    jobUri,
    buyerAddr,
    sellerAddr,
  ]);

  return {
    unsigned: true,
    never_sent_by_module: true,
    chain_id: c,
    chain_label: CHAIN_LABELS[c],
    escrow: escrowAddr,
    token: tokenAddr,
    amount_units: units.toString(),
    amount_usdc: String(amountUsdc),
    deadline_epoch: Number(deadlineBn),
    job_uri: jobUri,
    steps: [
      {
        step: 1,
        kind: 'erc20-approve',
        to: tokenAddr,
        data: approveData,
        value: '0x0',
        human: `Approve ${String(amountUsdc)} USDC to Kleros EscrowUniversal`,
      },
      {
        step: 2,
        kind: 'createERC20Transaction',
        to: escrowAddr,
        data: createData,
        value: '0x0',
        human:
          'Create Kleros escrow job — locks USDC until release, settlement or Court V2 ruling',
      },
    ],
    labels: [
      'Agent-to-agent hire via Kleros Escrow V2 on Arbitrum',
      'Unsigned transaction plan — caller signs with its own wallet; nothing sent by this module',
      'Peps service is paperwork check only, not medical advice',
    ],
  };
}

/** Buyer releases `_amount` USDC units to seller (`pay` in EscrowUniversal lines 192–211). */
export function buildReleaseCall({ chainId = 42161, transactionId, amountUnits } = {}) {
  const c = resolveChainId(chainId);
  const amt = toBigIntStrict(amountUnits, 'amount_units');
  if (amt < 0n) throw new Error('negative_amount');
  const id = toBigIntStrict(transactionId, 'transaction_id');
  return {
    to: ADDRESSES[c].escrowUniversal,
    data: encodeEscrow('pay', [id, amt]),
    value: '0x0',
    human: `Buyer releases ${unitsToUsdc(amt)} USDC to seller on Kleros escrow transaction #${id}`,
  };
}

/** Seller reimburses buyer (`reimburse` lines 214–233 — seller is msg.sender). */
export function buildReimburseCall({ chainId = 42161, transactionId, amountUnits, amountReimbursed } = {}) {
  const c = resolveChainId(chainId);
  const raw = amountReimbursed != null ? amountReimbursed : amountUnits;
  const amt = toBigIntStrict(raw, 'amount_units');
  if (amt < 0n) throw new Error('negative_amount');
  const id = toBigIntStrict(transactionId, 'transaction_id');
  return {
    to: ADDRESSES[c].escrowUniversal,
    data: encodeEscrow('reimburse', [id, amt]),
    value: '0x0',
    human: `Seller reimburses buyer ${unitsToUsdc(amt)} USDC on Kleros escrow transaction #${id}`,
  };
}

/**
 * Propose settlement (`proposeSettlement` lines 256–287). `_amount` is the token amount
 * proposed FOR THE SELLER (remainder `transaction.amount - _amount` goes back to buyer on accept).
 */
export function buildProposeSettlementCall({ chainId = 42161, transactionId, amountUnits, settlementAmountUnits } = {}) {
  const c = resolveChainId(chainId);
  const raw = settlementAmountUnits != null ? settlementAmountUnits : amountUnits;
  const amt = toBigIntStrict(raw, 'amount_units');
  if (amt < 0n) throw new Error('negative_amount');
  const id = toBigIntStrict(transactionId, 'transaction_id');
  return {
    to: ADDRESSES[c].escrowUniversal,
    data: encodeEscrow('proposeSettlement', [id, amt]),
    value: '0x0',
    human: `Propose settlement paying seller ${unitsToUsdc(amt)} USDC on Kleros escrow transaction #${id} (remainder refunded to buyer)`,
  };
}

export function buildAcceptSettlementCall({ chainId = 42161, transactionId } = {}) {
  const c = resolveChainId(chainId);
  const id = toBigIntStrict(transactionId, 'transaction_id');
  return {
    to: ADDRESSES[c].escrowUniversal,
    data: encodeEscrow('acceptSettlement', [id]),
    value: '0x0',
    human: `Accept proposed settlement on Kleros escrow transaction #${id}`,
  };
}

export function buildExecuteTransactionCall({ chainId = 42161, transactionId } = {}) {
  const c = resolveChainId(chainId);
  const id = toBigIntStrict(transactionId, 'transaction_id');
  return {
    to: ADDRESSES[c].escrowUniversal,
    data: encodeEscrow('executeTransaction', [id]),
    value: '0x0',
    human: `Execute escrow after deadline (pays remaining escrow to seller) on transaction #${id}`,
  };
}

/**
 * Pay arbitration fee in native ETH (`payArbitrationFeeByBuyer` / `BySeller`).
 * `value` of the returned call is hex wei (`msg.value`), because arbitration fees are ETH
 * even when the escrow principal is USDC.
 */
export function buildPayArbitrationFeeCall({ chainId = 42161, by, transactionId, valueWei } = {}) {
  const c = resolveChainId(chainId);
  if (by !== 'buyer' && by !== 'seller') throw new Error('bad_fee_payer');
  const id = toBigIntStrict(transactionId, 'transaction_id');
  const wei = toBigIntStrict(valueWei, 'value_wei');
  if (wei < 0n) throw new Error('negative_value_wei');
  const fn = by === 'buyer' ? 'payArbitrationFeeByBuyer' : 'payArbitrationFeeBySeller';
  return {
    to: ADDRESSES[c].escrowUniversal,
    data: encodeEscrow(fn, [id]),
    value: `0x${wei.toString(16)}`,
    human: `${by === 'buyer' ? 'Buyer' : 'Seller'} pays Kleros Court V2 arbitration fee (${wei} wei ETH, value field) on escrow transaction #${id}`,
  };
}

export function buildTimeOutByBuyerCall({ chainId = 42161, transactionId } = {}) {
  const c = resolveChainId(chainId);
  const id = toBigIntStrict(transactionId, 'transaction_id');
  return {
    to: ADDRESSES[c].escrowUniversal,
    data: encodeEscrow('timeOutByBuyer', [id]),
    value: '0x0',
    human: `Claim timeout ruling for buyer after seller fails to pay feeTimeout on transaction #${id} (direct ruling, not a Court dispute)`,
  };
}

export function buildTimeOutBySellerCall({ chainId = 42161, transactionId } = {}) {
  const c = resolveChainId(chainId);
  const id = toBigIntStrict(transactionId, 'transaction_id');
  return {
    to: ADDRESSES[c].escrowUniversal,
    data: encodeEscrow('timeOutBySeller', [id]),
    value: '0x0',
    human: `Claim timeout ruling for seller after buyer fails to pay feeTimeout on transaction #${id} (direct ruling, not a Court dispute)`,
  };
}

/**
 * Honest dispute escalation plan.
 *
 * EscrowUniversal has NO external `raiseDispute` function: `raiseDispute` is `internal`
 * (lines 443–467). The REAL way to create a Kleros Court V2 dispute is to reach a
 * settlement-proposed / fee-waiting status and pay arbitration fees in ETH:
 *
 *   `dispute_created_fn` executed externally = `payArbitrationFeeByBuyer` or
 *   `payArbitrationFeeBySeller` (whichever second payment brings both `buyerFee` and
 *   `sellerFee` to >= `arbitrationCost = arbitrator.arbitrationCost(arbitratorExtraData)`).
 *   That internal call then executes `raiseDispute(txId, arbitrationCost)` which calls
 *   `arbitrator.createDispute{value: arbitrationCost}(AMOUNT_OF_CHOICES = 2, arbitratorExtraData)`
 *   and emits `DisputeRequest`. Each side's required ETH `value` = full `arbitrationCost` if
 *   it has paid nothing yet (`max(0, arbitrationCost - alreadyPaidPartyFee)` in general);
 *   overpayment is refunded inside `raiseDispute` (lines 454–466).
 *
 * Default path (`proposer: 'buyer'`, no settlementTimeout wait):
 *   1. buyer proposes settlement of `buyerOfferAmountUnits` FOR SELLER (default 0 = full
 *      refund to buyer): status → `WaitingSettlementSeller`.
 *   2. seller pays `payArbitrationFeeBySeller` (value = arbitrationCost ETH): from
 *      `WaitingSettlementSeller` there is NO `settlementTimeout` check for seller (lines
 *      363–366 check only `WaitingSettlementBuyer`) → status `WaitingBuyer`, `HasToPayFee(Buyer)`.
 *   3. buyer pays `payArbitrationFeeByBuyer` (value = arbitrationCost ETH): from `WaitingBuyer`
 *      there is NO `settlementTimeout` check (lines 330–333 check only `WaitingSettlementSeller`)
 *      → `raiseDispute` → `DisputeRequest`.
 *
 * If the buyer pays FIRST while status is `WaitingSettlementSeller`, buyer must wait
 * `settlementTimeout` seconds after `lastFeePaymentTime` (or seller's proposal puts status
 * in `WaitingSettlementBuyer`, where buyer pays immediately and seller pays second from
 * `WaitingSeller`). After a first fee is paid, if the other party never pays within
 * `feeTimeout` seconds, `timeOutByBuyer` / `timeOutBySeller` resolves WITHOUT a jury.
 */
export function buildDisputeEscalationPlan({
  chainId = 42161,
  transactionId,
  arbitrationCostWei,
  proposer = 'buyer',
  offerToSellerUnits = 0n,
  feeTimeoutSeconds = null,
  settlementTimeoutSeconds = null,
} = {}) {
  const c = resolveChainId(chainId);
  const id = toBigIntStrict(transactionId, 'transaction_id');
  const cost = toBigIntStrict(arbitrationCostWei, 'arbitration_cost_wei');
  if (cost <= 0n) throw new Error('arbitration_cost_must_be_positive');
  if (proposer !== 'buyer' && proposer !== 'seller') throw new Error('bad_proposer');

  const proposeStep = (actor, offerUnits) => ({
    ...buildProposeSettlementCall({ chainId: c, transactionId: id, amountUnits: offerUnits }),
    step: 1,
    actor,
    kind: 'proposeSettlement',
  });
  const buyerFee = buildPayArbitrationFeeCall({ chainId: c, by: 'buyer', transactionId: id, valueWei: cost });
  const sellerFee = buildPayArbitrationFeeCall({ chainId: c, by: 'seller', transactionId: id, valueWei: cost });

  let steps;
  let pathNote;
  if (proposer === 'buyer') {
    steps = [
      {
        ...proposeStep('buyer', offerToSellerUnits),
        human: `Buyer proposes settlement of ${offerToSellerUnits} USDC base units for seller (0 = full refund to buyer) on escrow transaction #${id}`,
      },
      { ...sellerFee, step: 2, actor: 'seller', kind: 'payArbitrationFeeBySeller' },
      { ...buyerFee, step: 3, actor: 'buyer', kind: 'payArbitrationFeeByBuyer' },
    ];
    pathNote =
      'Buyer proposes first (status WaitingSettlementSeller); seller pays fee immediately (no settlementTimeout check on seller in this state) then buyer pays from WaitingBuyer → raiseDispute in same sequence without waiting. Alternative: buyer alone waits settlementTimeout after proposing, then pays payArbitrationFeeByBuyer first.';
  } else {
    steps = [
      { ...proposeStep('seller', offerToSellerUnits), human: `Seller proposes settlement (${offerToSellerUnits} USDC base units to seller)` },
      { ...buyerFee, step: 2, actor: 'buyer', kind: 'payArbitrationFeeByBuyer' },
      { ...sellerFee, step: 3, actor: 'seller', kind: 'payArbitrationFeeBySeller' },
    ];
    pathNote =
      'Seller proposes first (status WaitingSettlementBuyer); buyer pays immediately from WaitingSettlementBuyer then seller pays from WaitingSeller → raiseDispute without waiting.';
  }

  return {
    unsigned: true,
    never_sent_by_module: true,
    chain_id: c,
    chain_label: CHAIN_LABELS[c],
    escrow: ADDRESSES[c].escrowUniversal,
    transaction_id: id.toString(),
    amount_of_choices: 2,
    arbitration_cost_wei: cost.toString(),
    fee_timeout_seconds: feeTimeoutSeconds != null ? Number(feeTimeoutSeconds) : null,
    settlement_timeout_seconds: settlementTimeoutSeconds != null ? Number(settlementTimeoutSeconds) : null,
    dispute_raising_internal_fn: 'raiseDispute(uint256 _transactionID, uint256 _arbitrationCost) — internal only',
    external_fee_functions: ['payArbitrationFeeByBuyer(uint256)', 'payArbitrationFeeBySeller(uint256)'],
    required_value_formula:
      'Each party msg.value (ETH wei) = max(0, arbitrator.arbitrationCost(arbitratorExtraData) - alreadyPaidFeeByThatParty); arbitrationCost read on-chain, paid to arbitrator.createDispute{value: arbitrationCost}(2, arbitratorExtraData)',
    steps,
    path_note: pathNote,
    human:
      'Raise a real Kleros Court V2 dispute: propose a settlement first, then buyer and seller each pay arbitrationCost in ETH via payArbitrationFeeByBuyer / payArbitrationFeeBySeller; the second fee payment triggers internal raiseDispute → arbitrator.createDispute and emits DisputeRequest. (timeOutByBuyer/timeOutBySeller after feeTimeout do NOT open a jury dispute — they rule directly for the fee payer.)',
  };
}
