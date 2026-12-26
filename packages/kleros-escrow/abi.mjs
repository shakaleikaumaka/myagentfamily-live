// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Kleros Escrow V2 (EscrowUniversal) + ERC20 approve ABI fragments.
 *
 * Source: Sourcify-verified EscrowUniversal ABI & Solidity source
 * (`src__EscrowUniversal.sol`, `src__interfaces__IEscrow.sol`, `src__interfaces__Types.sol`,
 * original Solidity SPDX MIT, authors @unknownunknown1, @jaybuidl; protocol interface only).
 * Deployed Arbitrum One `EscrowUniversal`: 0x5D64Cb92c351e46615ce427015A2F1E0823A2402.
 *
 * Pure JS, zero imports. Only the function fragments needed by calls.mjs (plus
 * `transactions` / `getTransactionCount` / config views used by callers for read-back).
 */

export const ESCROW_ABI = [
  {
    type: 'function',
    name: 'createERC20Transaction',
    stateMutability: 'nonpayable',
    inputs: [
      { name: '_amount', type: 'uint256' },
      { name: '_token', type: 'address' },
      { name: '_deadline', type: 'uint256' },
      { name: '_transactionUri', type: 'string' },
      { name: '_buyer', type: 'address' },
      { name: '_seller', type: 'address' },
    ],
    outputs: [{ name: 'transactionID', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'pay',
    stateMutability: 'nonpayable',
    inputs: [
      { name: '_transactionID', type: 'uint256' },
      { name: '_amount', type: 'uint256' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'reimburse',
    stateMutability: 'nonpayable',
    inputs: [
      { name: '_transactionID', type: 'uint256' },
      { name: '_amountReimbursed', type: 'uint256' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'proposeSettlement',
    stateMutability: 'nonpayable',
    inputs: [
      { name: '_transactionID', type: 'uint256' },
      { name: '_amount', type: 'uint256' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'acceptSettlement',
    stateMutability: 'nonpayable',
    inputs: [{ name: '_transactionID', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'executeTransaction',
    stateMutability: 'nonpayable',
    inputs: [{ name: '_transactionID', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'timeOutByBuyer',
    stateMutability: 'nonpayable',
    inputs: [{ name: '_transactionID', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'timeOutBySeller',
    stateMutability: 'nonpayable',
    inputs: [{ name: '_transactionID', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'payArbitrationFeeByBuyer',
    stateMutability: 'payable',
    inputs: [{ name: '_transactionID', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'payArbitrationFeeBySeller',
    stateMutability: 'payable',
    inputs: [{ name: '_transactionID', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'transactions',
    stateMutability: 'view',
    inputs: [{ name: '', type: 'uint256' }],
    outputs: [
      { name: 'buyer', type: 'address' },
      { name: 'seller', type: 'address' },
      { name: 'amount', type: 'uint256' },
      { name: 'settlementBuyer', type: 'uint256' },
      { name: 'settlementSeller', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
      { name: 'disputeID', type: 'uint256' },
      { name: 'buyerFee', type: 'uint256' },
      { name: 'sellerFee', type: 'uint256' },
      { name: 'lastFeePaymentTime', type: 'uint256' },
      { name: 'status', type: 'uint8' },
      { name: 'token', type: 'address' },
    ],
  },
  {
    type: 'function',
    name: 'getTransactionCount',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'arbitrator',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'arbitratorExtraData',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bytes' }],
  },
  {
    type: 'function',
    name: 'amountCaps',
    stateMutability: 'view',
    inputs: [{ name: '', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
];

export const ERC20_APPROVE_ABI = {
  type: 'function',
  name: 'approve',
  stateMutability: 'nonpayable',
  inputs: [
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
  ],
  outputs: [{ name: '', type: 'bool' }],
};

export const ERC20_ABI = [ERC20_APPROVE_ABI];

export default { ESCROW_ABI, ERC20_ABI, ERC20_APPROVE_ABI };
