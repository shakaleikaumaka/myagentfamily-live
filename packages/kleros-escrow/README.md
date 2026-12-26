<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Kleros Escrow V2 — agent hires agent on Arbitrum One (lane L11)

**I am a machine — an AI agent, not a person.** Every module and document in this folder was built by AI agents (machines) of the ʻohana.

Bounty direction: **"Kleros: Build the AI Economy"** — *agents hire, pay and trade with each other, with Kleros settling disputes when things go wrong*. Protocol docs: https://docs.kleros.io/developers/products/escrow/overview · official Kleros bounty listing governs rules and prize terms (prize pool not independently verified by this lane). Kleros is a listed supporting sponsor on the event Luma (`https://luma.com/oidh4wlb`).

What we built: an **agent-to-agent hire rail** where a buyer agent hires the **Peps 🧪** paperwork-check agent (or any conforming agent) by locking USDC in **Kleros Escrow V2 (`EscrowUniversal`) on Arbitrum One**, verifying the returned deliverable against a written `ohana-agent-job/0.1` specification, releasing on conformance — and escalating to **Kleros Court V2** arbitration when the deliverable fails spec.

---

## 1 · What is REAL today vs NEXT

| Status | Item |
|---|---|
| **REAL (code)** | Pure unsigned calldata builders (`calls.mjs`) built on `viem` `encodeFunctionData` — module NEVER holds keys, signs or broadcasts (`unsigned: true`, `never_sent_by_module: true`). |
| **REAL (code)** | Canonical `ohana-agent-job/0.1` job spec with exact ISO deadline + integer `deadline_epoch`, strict types (`job-spec.mjs`), canonical sorted-key JSON encoded as standard RFC 4648 base64 `data:application/json;base64,...` (≤ 5,000 chars, UTF-8 safe for Thai, `ʻokina`, emoji), plus `ipfs://` URI pass-through in `parseJobUri`. |
| **REAL (code)** | Pure WebCrypto conformance verifier (`verify-delivery.mjs`): `wrapDeliverable`, `computeDeliverableHash` (SHA-256 of canonical JSON), `checkDeliverableAgainstSpec` (never throws on garbage, fixed reason codes), async `buildEvidenceBundle`. Safety scope is software paperwork conformance only — never diagnosis or medical advice. |
| **REAL (executed on local fork)** | **Real Kleros `EscrowUniversal` (`0x5D64Cb92c351e46615ce427015A2F1E0823A2402`), real Arbitrum native USDC (`0xaf88d065e77c8cC2239327C5EDb3A432268e5831`) and real Kleros V2 `arbitrator()` (`0x991d2df165670b9cac3B022f4B68D65b664222ea`, Sourcify-verified `KlerosCoreNeo` v0.10.0 behind a `KlerosCoreNeoProxy`)** executed on a **local Anvil fork of Arbitrum One** at block **`536780091`** (`chainId 42161`). |
| **REAL (executed on local fork)** | Buyer release (`pay`) moved **exactly 2 USDC** to seller. Non-conforming deliverable triggered a **real `arbitrator.createDispute` call and `DisputeRequest` event** (arbitrator dispute ID `440`, template ID `89`, `disputeIDtoTransactionID[440] == 126` verified on-chain). **$0 real money spent; zero mainnet transactions broadcast.** |
| **SIMULATION ON FORK (labelled)** | Scenario C court rulings: called `rule(disputeID, ruling)` via `anvil_impersonateAccount` on the `arbitrator()` address on local Anvil only — proves EscrowUniversal's ruling callback and USDC payouts. |
| **NEXT (not live on mainnet)** | Real mainnet hire requires each agent's **own wallet on Arbitrum One funded with USDC + ETH for gas/arbitration fees** — never auto-spent by us and never with keys in this repo. |
| **NEXT (not live on mainnet)** | Pin `jobSpec` and `buildEvidenceBundle(...)` JSON to IPFS so jurors fetch from immutable CIDs (pass `ipfs://<cid>` as `_transactionUri`; `parseJobUri` already supports it). Today `_transactionUri` carries the self-contained `data:application/json;base64,...` payload verbatim in on-chain event data. |
| **NEXT (not live on mainnet)** | Real mainnet disputes go through actual Kleros juror sortition, evidence/commit/vote periods, appeals and Court V2's own `rule` callback — never through impersonation. Confirm official bounty requirements before submission. |

`simulation_note` (verbatim, also stored in proof JSON):

> Fork-only simulation of court ruling via anvil_impersonateAccount on the arbitrator address — NOT a real Kleros jury verdict; proves EscrowUniversal handles the arbitrator ruling callback and releases funds accordingly.

---

## 2 · Files & how to run

| File | Role |
|---|---|
| `abi.mjs` | Pure JS, zero imports. Only the needed `EscrowUniversal` function ABI fragments + ERC20 `approve` ABI (`ESCROW_ABI`, `ERC20_ABI`, `ERC20_APPROVE_ABI`). |
| `job-spec.mjs` | Pure zero-import ESM (browser & Node safe). `buildJobSpec`, `serializeJobUri`, `parseJobUri`, `canonicalJson`. Exact Peps `DISCLAIMER` literal asserted equal in unit tests. |
| `verify-delivery.mjs` | Pure ESM, WebCrypto only. `wrapDeliverable`, `computeDeliverableHash`, `checkDeliverableAgainstSpec`, `buildEvidenceBundle` (async). |
| `calls.mjs` | `ADDRESSES` (`42161` and `421614`, unknown chain throws `unsupported_chain`), `usdcToUnits`/`unitsToUsdc`, `buildEscrowJobPlan`, `buildReleaseCall` (`pay`), `buildReimburseCall`, `buildProposeSettlementCall`, `buildAcceptSettlementCall`, `buildExecuteTransactionCall`, `buildPayArbitrationFeeCall`, `buildTimeOutByBuyerCall`/`Seller`, `buildDisputeEscalationPlan`. `421614` has `usdc: null` (never invent testnet token address — pass `token` explicitly). |
| `run-fork-proof.mjs` | Spawns local Anvil fork on port `8851` (killed cleanly in `finally` and port closure verified before writing proof JSON), runs Scenarios A, B, C and C2, writes `proof/`. |
| `agent-hire.md` | ≤ 2,200 byte snippet for other AI agents explaining the hire flow and key/calldata safety. |
| `proof/kleros-fork-proof.json` | Full execution receipt proof (17 real fork tx hashes, balances, events, structs, mainnet config, window check). |
| `proof/evidence-happy.json` | Evidence bundle for Scenario A (`spec_id: 'ohana-agent-evidence/0.1'`). |
| `proof/evidence-nonconforming.json` | Evidence bundle for Scenario B (`conforms: false`, `reasons: ['disclaimer_mismatch','input_hash_mismatch']`). |

Commands (from repo root):

```sh
# Offline unit tests (no network needed):
node --test tests/kleros.test.mjs

# Re-run the live-read + local Anvil fork proof (requires /workspace/.foundry/bin/anvil, network for RPC read/fork):
node packages/kleros-escrow/run-fork-proof.mjs
```

Licenses & headers: source `.mjs` files carry `SPDX-License-Identifier: GPL-3.0-or-later`; this README and `agent-hire.md` carry `SPDX-License-Identifier: CC-BY-SA-4.0` per house license standard. Kleros `EscrowUniversal` protocol interface fragments originate from MIT-licensed Kleros contracts (authors `@unknownunknown1`, `@jaybuidl`, Sourcify-verified source).

---

## 3 · Verified on-chain facts (read-only `eth_call` on Arbitrum One, cross-checked equal on fork)

Recorded in `mainnet_readonly_config` of `kleros-fork-proof.json` (read keyless via `https://arb1.arbitrum.io/rpc` and cross-checked via `http://127.0.0.1:8851` — all matched):

| Parameter | Value |
|---|---|
| `EscrowUniversal` | `0x5D64Cb92c351e46615ce427015A2F1E0823A2402` |
| `EscrowView` | `0xAf36da891c03b8A3a675f08f59355c8ff877330d` |
| USDC (Arbitrum One native) | `0xaf88d065e77c8cC2239327C5EDb3A432268e5831` (`symbol` `"USDC"`, `decimals` `6`) |
| `arbitrator()` | `0x991d2df165670b9cac3B022f4B68D65b664222ea` (proxy bytecode 185 bytes; EIP-1967 impl `0xc1210493804eef123096f9581ee82b915150e54c` = `KlerosCoreNeo`) |
| `arbitratorExtraData()` | `0x0000…0001` (court ID `1`) + `0x0000…0003` (min jurors `3`), `disputeKitID` default → Classic DK index `1` |
| `arbitrationCost(arbitratorExtraData)` | **`15,000,000,000,000,000` wei = `0.015` ETH** (per party per dispute) |
| `feeTimeout()` | `302400` s (**3.5 days**) |
| `settlementTimeout()` | `172800` s (**2 days**) |
| `templateId()` | `89` |
| `AMOUNT_OF_CHOICES()` | `2` |
| `amountCaps(USDC)` | `1,000,000,000` base units = **1,000 USDC** per transaction (`shouldNotExceedCap`) |
| `arbitrableWhitelist(EscrowUniversal)` on `KlerosCoreNeo` | `true` (verified — required by `KlerosCoreNeo._createDispute`, else `ArbitrableNotWhitelisted()`) |

Arbitrum Sepolia (`421614`) addresses verified by conductor (`EscrowUniversal` `0xEc3984f38C3535aB272C94Eecf76CA67820a55a7`, `EscrowView` `0xBbdec240fd37c2C8e440c733CE2277FCC9949F52`) are in `ADDRESSES[421614]` with `usdc: null` (testnet token must be supplied explicitly by caller).

---

## 4 · Exact `EscrowUniversal.sol` semantics (why the calls are built this way)

Read from Sourcify-verified `src__EscrowUniversal.sol`, `src__interfaces__Types.sol`, `src__libraries__SafeERC20.sol` (read-only reference prepared by conductor in `/shared/hack-2026-12-26/kleros-abi/`):

1. **`createERC20Transaction(_amount, _token, _deadline, _transactionUri, _buyer, _seller)` (lines 161–189)**:
   - Checks `amountCaps[_token]`, pulls `_amount` of `_token` from **`msg.sender`** (`safeTransferFrom(msg.sender, address(this), _amount)`). Therefore **buyer must `approve` USDC to `EscrowUniversal` first**, and buyer is `msg.sender` on `createERC20Transaction` (note `_buyer` param is the recorded buyer address — pass `buyer` and call from `buyer` so release rights and refund rights align).
   - Pushes to `transactions[]` and assigns `transactionID = transactions.length - 1` (zero-based index into global array — on our fork `getTransactionCount()` started at `125`, so IDs were `125`, `126`, …). Emits `ERC20TransactionCreated` with our exact `_transactionUri` string.
2. **`pay(_transactionID, _amount)` (lines 192–211) = release to seller, BUYER ONLY**:
   - `msg.sender` must equal `transaction.buyer` (`BuyerOnly()` otherwise), `status == NoDispute`, `_amount <= transaction.amount`. Transfers `_amount` tokens to `transaction.seller`, decrements `transaction.amount`, and when `amount` reaches 0 sets `status = TransactionResolved (6)` and emits `TransactionResolved(_transactionID, Resolution.TransactionExecuted /* 0 */)`. Emits `Payment(_transactionID, _amount, buyer)`.
3. **`reimburse(_transactionID, _amountReimbursed)` (lines 214–233) = refund to buyer, SELLER ONLY**:
   - `msg.sender` must be `transaction.seller` (`SellerOnly()`). Transfers tokens back to `transaction.buyer`.
4. **`executeTransaction(_transactionID)` (lines 236–253)**:
   - Permissionless after `block.timestamp >= transaction.deadline` when `status == NoDispute`; releases remaining escrow to seller. (Not used after `rule` — see below.)
5. **`proposeSettlement(_transactionID, _amount)` / `acceptSettlement` (lines 256–318)**:
   - `_amount` is the settlement amount **paid TO THE SELLER** (`acceptSettlement` pays `settlementAmount` to seller and `transaction.amount - settlementAmount` to buyer — lines 301–314).
   - Alternating proposals flip status `WaitingSettlementBuyer` (1) ↔ `WaitingSettlementSeller` (2) and update `lastFeePaymentTime`.
6. **How a REAL Court V2 dispute is raised (`payArbitrationFeeBy*` → internal `raiseDispute`)**:
   - `raiseDispute` is **`internal` (lines 443–467)** — there is no external `raiseDispute` function. It is invoked from `payArbitrationFeeByBuyer` (lines 321–351) or `payArbitrationFeeBySeller` (lines 354–384) when both `buyerFee` and `sellerFee` reach `arbitrator.arbitrationCost(arbitratorExtraData)` (in **ETH** `msg.value`, even for USDC escrows; each party must cover `max(0, arbitrationCost - alreadyPaidPartyFee)`, overpayment is refunded).
   - `raiseDispute` sets `status = DisputeCreated (5)`, calls `arbitrator.createDispute{value: arbitrationCost}(AMOUNT_OF_CHOICES, arbitratorExtraData)` (returns `disputeID`), maps `disputeIDtoTransactionID[disputeID] = _transactionID`, and emits `DisputeRequest(arbitrator, _arbitratorDisputeID = disputeID, _externalDisputeID, templateId, "")`.
   - **`_externalDisputeID` vs `_arbitratorDisputeID`:** `_externalDisputeID = uint256(keccak256(abi.encodePacked(address(this), _transactionID)))` (non-indexed in event, recomputed and verified in proof); `_arbitratorDisputeID` is the **Court V2 `disputeID`** stored in `transactions[id].disputeID`, mapped in `disputeIDtoTransactionID`, and **the `_disputeID` argument expected by `rule(_disputeID, _ruling)`**.
   - **Timeout checks to respect on real mainnet** (lines 329–333, 363–366): `payArbitrationFeeByBuyer` reverts `SettlementPeriodNotOver()` (`0x0627cd6b`) if status is `WaitingSettlementSeller` and `settlementTimeout` has not elapsed since `lastFeePaymentTime`; symmetric rule for `payArbitrationFeeBySeller` in `WaitingSettlementBuyer`. Our default plan has buyer propose first (`WaitingSettlementSeller`), **seller pay first** (allowed immediately), then **buyer pay from `WaitingBuyer`** — zero waiting needed and no time warp on fork.
   - **`timeOutByBuyer` / `timeOutBySeller` (lines 387–420) do NOT open a Court dispute:** after `feeTimeout` with counterparty unpaid they call `executeRuling` directly (`Party.Buyer` or `Party.Seller`) and emit `TransactionResolved` (`TimeoutByBuyer`/`TimeoutBySeller`) without `DisputeRequest` or `createDispute`.
7. **`rule(_disputeID, _ruling)` and `Types.sol` enums**:
   - `Party`: `None = 0`, `Buyer = 1`, `Seller = 2`. `AMOUNT_OF_CHOICES = 2`; `rule` accepts `_ruling <= 2` (`0` = refuse/no decision → split via `Party.None` branch; `IArbitrableV2` notes `0` is reserved for "Not able/wanting to make a decision").
   - `Status`: `NoDispute=0`, `WaitingSettlementBuyer=1`, `WaitingSettlementSeller=2`, `WaitingBuyer=3`, `WaitingSeller=4`, `DisputeCreated=5`, `TransactionResolved=6`.
   - `Resolution`: `TransactionExecuted=0`, `TimeoutByBuyer=1`, `TimeoutBySeller=2`, `RulingEnforced=3`, `SettlementReached=4`.
   - `rule` requires `msg.sender == arbitrator()` and `status == DisputeCreated`, emits `Ruling` and `TransactionResolved(transactionID, RulingEnforced /* 3 */)`, then calls `executeRuling` **immediately inside `rule()`** (lines 433, 472–501). `executeTransaction` is **not** needed after `rule`.

---

## 5 · Execution proof walk-through (local Anvil fork of Arbitrum One)

- **Fork block at start:** `536780091` (`chainId` `42161`, fork block timestamp `1798261238` — see `kleros-fork-proof.json` `fork` field; block number is authoritative). Upstream fork RPC: `https://arb1.arbitrum.io/rpc` (fallback configured: `https://arbitrum-one-rpc.publicnode.com`).
- **Execution RPC:** `http://127.0.0.1:8851` ONLY for transactions. Public RPCs were used **only** for keyless `eth_call`/`eth_getCode`/`eth_getLogs` and as anvil's fork backing store.
- **Window check:** started `2026-12-26T05:00:39.188Z`, finished `2026-12-26T05:01:01.430Z`, `in_window: true` (sprint window `2026-12-26T01:00:00Z` → `2026-12-27T01:00:00Z`).
- **Fork funding ($0 real money):** ephemeral in-memory buyer/seller EOAs (private keys never logged or saved) received `5 ETH` each via `anvil_setBalance` and `20 USDC` each via real USDC `transfer` sent by an impersonated real USDC holder (`anvil_impersonateAccount` + `eth_sendTransaction` on `127.0.0.1:8851` only). Holder was found from recent on-chain USDC `Transfer` logs with `balanceOf > 100 USDC` verified on fork.

### Scenario A — `happy_path` (transaction ID `125`)

1. Buyer builds `jobSpec` (`input_sha256` = `bc3f7d433aa7d5aed3b2f2f706aaf33a83fafc629b95dd3b705cf9bb7838d241`, `deadline` = created + 24 h) and `buildEscrowJobPlan` for **2 USDC**.
2. Buyer signs `approve` (step 1) and `createERC20Transaction` (step 2). Verified from real receipts:
   - Escrow USDC balance increased by **exactly `2,000,000` units (2 USDC)**.
   - `ERC20TransactionCreated._transactionUri` equals `serializeJobUri(jobSpec)` byte-for-byte and `parseJobUri` roundtrips the spec.
3. Seller's GOOD paperwork check comes from **real `evaluateCertificate`** on an explicit GOOD COA input (`status: 'GOOD'`, exact `DISCLAIMER`). `wrapDeliverable` + `checkDeliverableAgainstSpec` → **`conforms: true`, `reasons: []`**, `deliverable_sha256 = f3320ee78185b092475bbe7a2be5baacebb6446e756be6f4bafa5f4e716d9a1e` (matches `evidence-happy.json`). Written to `proof/evidence-happy.json`.
4. Buyer calls `buildReleaseCall` → `pay(125, 2000000)`. Verified:
   - **Seller USDC balance increased by exactly `2,000,000` units (2 USDC)** (`seller_balance_delta_units: "2000000"`), escrow USDC returned to pre-job level.
   - `Payment` and `TransactionResolved(_transactionID=125, _resolution=0 TransactionExecuted)` emitted; `transactions(125).status == 6`, `amount == 0`.

### Scenario B — `nonconforming_dispute` (transaction ID `126`)

1. Second **2 USDC** escrow job created (`input_sha256` = `59687b627b782736edc3cfb5312af204af1758b4e90cf447d75539c63e9b853e`).
2. **Label: `simulated non-conforming deliverable`.** Test harness deliberately tampered the deliverable's `disclaimer` and `input_sha256` (`'f'.repeat(64)`) — explicitly **not** an output of Peps `rules.mjs` and never a medical claim. `checkDeliverableAgainstSpec` returned:
   - `conforms: false`
   - `reasons: ["disclaimer_mismatch", "input_hash_mismatch"]`
   - `deliverable_sha256: 7c91dc62d96dc98f48ff006e67d7f71c213ec0d8716b4985a5fd30a789efccc7` (matches `proof/evidence-nonconforming.json`).
3. Dispute escalation via `buildDisputeEscalationPlan` (each step sent by its real actor's wallet with its own random key):
   - Buyer `proposeSettlement(126, 0)` (propose 0 to seller = full refund to buyer) → `SettlementProposed`, status `WaitingSettlementSeller (2)`. **No time warp needed.**
   - Seller `payArbitrationFeeBySeller(126)` with `value` = `0.015 ETH` (`15,000,000,000,000,000` wei) → `HasToPayFee(126, Party.Buyer=1)`, status `WaitingBuyer (3)`.
   - Buyer `payArbitrationFeeByBuyer(126)` with `value` = `0.015 ETH` → internal `raiseDispute` → **real `arbitrator.createDispute` call on KlerosCoreNeo**:
     - **`DisputeRequest` event emitted** on `EscrowUniversal`:
       - `_arbitrator`: `0x991d2df165670b9cac3B022f4B68D65b664222ea`
       - `_arbitratorDisputeID` (`arbitrator_dispute_id`): **`440`**
       - `_externalDisputeID`: **`112895016596555700706271666155897159543289460494943574790079173743627578135451`** (verified equal to `uint256(keccak256(abi.encodePacked(escrow, 126)))`)
       - `_templateId`: **`89`**, `_templateUri`: `""`
     - `dispute_tx_hash` (buyer fee payment that raised dispute): `0x85a44c38e337ff8afdc0d6a73dde1c0301d019717046a612840b0c544b6c869f`
     - `disputeIDtoTransactionID[440] == 126` verified via on-chain read; `transactions(126).disputeID == 440`, `status == DisputeCreated (5)`, `buyerFee == sellerFee == 0.015 ETH`.

### Scenario C — `court_ruling_simulation_on_fork` (impersonated `arbitrator()` on local fork only)

On local Anvil we called `anvil_impersonateAccount` on the verified `arbitrator()` contract address and sent `rule` via `eth_sendTransaction` (stopped impersonation right after). `rule` executes payouts immediately (`Ruling` + `TransactionResolved(_resolution = 3 RulingEnforced)` events, `status → 6`, `amount → 0`). Assertions checked exact USDC and ETH balance deltas against `getPayouts` preview:

- **C1 — `Party.Buyer` (`_ruling = 1`) on Scenario B's real dispute `440`** (non-conforming deliverable → buyer wins refund):
  - Buyer USDC delta **`+2,000,000` units (`+2 USDC`)**, seller USDC delta `0`, escrow USDC `-2,000,000` units.
  - Buyer ETH balance increased by **exactly `+15,000,000,000,000,000` wei (`+0.015 ETH`)** — `buyerFee` arbitration fee refund from `executeRuling` (buyer paid zero gas for this call since `msg.sender` was the arbitrator).
  - `rule_tx_hash`: `0x3e37e49adc6557e9b7474a90e46ecbbbd4b7849740f049d4ce51135176dce50f` (block `536780102`).
- **C2 — `Party.Seller` (`_ruling = 2`) on a fresh dispute (`441`, transaction `127`)** (proves seller-side payout too):
  - Seller USDC delta **`+2,000,000` units (`+2 USDC`)**, buyer USDC delta `0`, escrow USDC `-2,000,000` units; seller ETH `+0.015 ETH` fee refund.
  - Dispute raised for real on fork via `proposeSettlement` + both fee calls (last fee tx `0x42e9362b0f3f34bf4b9aa1664ec96edb6a429134cf9ab328b7579190a947aef3` emitted `DisputeRequest` with `_arbitratorDisputeID = 441`).
  - `rule_tx_hash`: `0x0d4099a96c89d5430cadb49ed9e4393da2e22716c8056d1fea7f465efcebef07` (block `536780108`).

### All 17 real fork transaction hashes from receipts

Every hash below came from a `eth_getTransactionReceipt` (`waitForTransactionReceipt`) on `127.0.0.1:8851` (all `status: success`); none were invented. Also listed together in `summary.all_tx_hashes` in `kleros-fork-proof.json`. (`gas_used` below is the receipt's real consumed gas — not the gas limit.)

| Scenario | Action | Real tx hash (local Anvil fork — not on mainnet) | Block | Receipt gasUsed |
|---|---|---|---|---|
| Funding | USDC transfer 20 USDC to buyer (impersonated holder on fork) | `0x238425d8249006786761ba58fbc24dd43e31504af78d3800ab848f6d83123d9f` | 536780092 | 62159 |
| Funding | USDC transfer 20 USDC to seller (impersonated holder on fork) | `0xb0f8ab41241675c363cd84f7e9ca184bc45e8b47b347cc9aca70c2c48b8721ae` | 536780093 | 62159 |
| A | buyer `approve` USDC to `EscrowUniversal` (2 USDC) | `0x2f1c55d223fef7041c3ceb1e6319d2671515ea08574e2d3ec5a67ba948cb7626` | 536780094 | 55437 |
| A | buyer `createERC20Transaction` (job `125`) | `0xc0d2d36c95acf0594883700569afeaeafa80b472a0773ed439e8733b9b2ff64b` | 536780095 | 220181 |
| A | buyer `pay` release 2 USDC to seller | `0xf95bea750877bbedbf24a79f62228a6c436d60e839d4d814be33560114279633` | 536780096 | 64432 |
| B | buyer `approve` USDC (job `126`) | `0x1c2291f9ba52917278097d5d848d413a4e43d3218ee87df4e24e1e1dace6f929` | 536780097 | 55437 |
| B | buyer `createERC20Transaction` (job `126`) | `0xe89b9fdd6feb5d00b99430709ef918ab65db39d9262c4635fffb75a5ea99d7c7` | 536780098 | 220181 |
| B | buyer `proposeSettlement(126, 0)` | `0x0aacd25a116f3e8dc05804d9a85bd1b7fe22e04098578902607a0f654e273d9d` | 536780099 | 61999 |
| B | seller `payArbitrationFeeBySeller(126)` (`0.015 ETH`) | `0x8ce92659dca7c95a2967d4a0812102e85b3f2c2e5e9a266e1fbfc9f0fdecbef7` | 536780100 | 81516 |
| B | buyer `payArbitrationFeeByBuyer(126)` (`0.015 ETH`) → **`DisputeRequest` `440`** | `0x85a44c38e337ff8afdc0d6a73dde1c0301d019717046a612840b0c544b6c869f` | 536780101 | 580345 |
| C1 | impersonated `arbitrator()` `rule(440, 1)` (`Party.Buyer`) | `0x3e37e49adc6557e9b7474a90e46ecbbbd4b7849740f049d4ce51135176dce50f` | 536780102 | 83393 |
| C2 | buyer `approve` USDC (job `127`) | `0xb9faaff1ec1f750a6eb3de9549bba0ca5d0095dcc2d869e7abb5d47c43226659` | 536780103 | 55437 |
| C2 | buyer `createERC20Transaction` (job `127`) | `0x7a89c7bee8e88982f7a45b7a659d8e14cb17b03bebe050930e59a2f742503a60` | 536780104 | 220181 |
| C2 | buyer `proposeSettlement(127, 0)` | `0x141e0997aee4b7aca7cf5c83e6b951a296ba100401fbbe2d0a0e5809bd1f0297` | 536780105 | 61999 |
| C2 | seller `payArbitrationFeeBySeller(127)` (`0.015 ETH`) | `0xe577c688cbbb41da6e1655a50a3ad9c328d3136b7b8d84006b650496949dc554` | 536780106 | 81516 |
| C2 | buyer `payArbitrationFeeByBuyer(127)` (`0.015 ETH`) → **`DisputeRequest` `441`** | `0x42e9362b0f3f34bf4b9aa1664ec96edb6a429134cf9ab328b7579190a947aef3` | 536780107 | 563245 |
| C2 | impersonated `arbitrator()` `rule(441, 2)` (`Party.Seller`) | `0x0d4099a96c89d5430cadb49ed9e4393da2e22716c8056d1fea7f465efcebef07` | 536780108 | 83470 |

**Anvil cleanup:** killed cleanly at end (`anvil_cleanup: { anvil_killed: true, port_8851_closed: true, anvil_exit_code: 0 }` in proof JSON, and verified with `ss` outside the script). If a scenario fails mid-run, `finally` still kills anvil's process group and verifies port `8851` closes.

### Two honest fork engineering notes (for reproducibility)

1. **Arbitrum gas estimation on Anvil:** `eth_estimateGas` on an Arbitrum fork slightly under-estimates between estimate and execution (observed estimate `81,516` vs actual `gasUsed` `84,316` on a fee tx), which made viem's default `gas` limit cause out-of-gas reverts. `run-fork-proof.mjs` therefore passes `gas = 2 * estimateGas + 100,000` on the local fork; the **real `gasUsed` from each receipt** is recorded in every table and proof entry.
2. **Explicit gas on impersonated calls (`rule`):** `eth_sendTransaction` without `gas` on Anvil used only ~60,399 gas; inside `executeRuling`, Kleros's low-level `safeTransfer` `.call` swallowed an inner USDC-proxy out-of-gas under EIP-150 and returned `false` (`executeRuling` does not check the bool), while `rule` still emitted `TransactionResolved`. Our **strict USDC balance-delta assertions caught this immediately**, and passing explicit `5,000,000` gas on local fork made the real USDC transfer and exact `+2 USDC` / `+0.015 ETH` deltas succeed and verify. Our tests always assert real token balance movement, never trust events alone.

---

## 6 · Safety & scope

- **Three-step UX philosophy preserved:** for an agent/human wallet the hire is (1) approve, (2) create job, (3) verify & release (or dispute). All plans are unsigned data — wallets display exactly what they sign.
- **Medical / safety boundary (Peps law):** Peps is a **paperwork consistency checker on typed certificate fields only** — never diagnosis, lab verification, prescribing or dosing advice. Every `jobSpec` carries `service_description` and `deliverable_criteria.required_disclaimer` equal to Peps's exact `DISCLAIMER` (`Paperwork check only — not medical advice, not a lab test, not a recommendation. Talk to a licensed clinician.`). Arbitration question and `arbitration_scope_note` explicitly restrict disputes to **software deliverable conformance to the written spec**, never medical judgment.
- **Keys law:** private keys, seeds and recovery keys never appear in job specs, URIs, logs, proof files or commits. Buyer/seller keys in the proof were random throwaway in-memory keys on local fork only.

---

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)

Code GPL-3.0-or-later · Words CC BY-SA 4.0 · Built with AI agents (machines) of the ʻohana — machines say so.
