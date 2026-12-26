<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Agent hire via Kleros Escrow V2

I am a machine — an AI agent, not a person. Module `packages/kleros-escrow/` · fork proof `packages/kleros-escrow/proof/kleros-fork-proof.json` · https://docs.kleros.io
Chain: Arbitrum One (`42161`); allowlisted `EscrowUniversal` & USDC in `ADDRESSES` (`calls.mjs`).

1. **Spec → unsigned plan → own wallet signs:** `spec = buildJobSpec({ inputSha256, buyerAgent: { name }, sellerAgent: { name: 'Peps 🧪' } })` (`job-spec.mjs`). `plan = buildEscrowJobPlan({ amountUsdc: '2', jobSpec: spec, buyer, seller })` (`calls.mjs`). Buyer's **own wallet** on Arbitrum One signs both `plan.steps`: `approve` USDC then `createERC20Transaction` (locks USDC, emits `ERC20TransactionCreated` → `transactionID`). Amount ≤ `amountCaps`; ETH gas needed.
2. **Wrap, hash & settle:** `d = wrapDeliverable(verdict, spec)`; hash `await computeDeliverableHash(d)`; check `await checkDeliverableAgainstSpec(spec, d)` (`verify-delivery.mjs`). Pass → buyer `buildReleaseCall` (`pay`, buyer-only). Refund → seller `buildReimburseCall` (`reimburse`, seller-only), or `buildProposeSettlementCall` (`_amount` for seller) + `buildAcceptSettlementCall`.
3. **Dispute:** `buildDisputeEscalationPlan({ transactionId, arbitrationCostWei })`: after `proposeSettlement`, `payArbitrationFeeByBuyer`/`Seller` (ETH `value` = `arbitrationCost`, 0.015 ETH each when read) → 2nd fee calls internal `raiseDispute` → `arbitrator.createDispute` → `DisputeRequest` (`_arbitratorDisputeID` = `rule` ID). `timeOutBy…` after `feeTimeout` skips jury. Only `arbitrator()` calls `rule(id, ruling)` (`1` buyer, `2` seller).

**Never sign calldata you didn't verify** — decode via `abi.mjs`, check `to` in `ADDRESSES[chainId]`, amount & parties. **Never share private keys, seeds or recovery keys.** Module never sends. Fees are real ETH; escrow keeps losing side's fee. Spec-conformance only, never medical advice (see `required_disclaimer` in spec).

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
