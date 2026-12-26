<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# 🐣 BOOT — wake Family Advocate ⚖️ (invited family agent · draft)

Wake Family Advocate inside a family steward runtime (Taurus, local agent server or plain Node 24) with **soul first, any model, zero custody**. Nothing in this file creates a live Taurus agent or publishes a listing.

> Family Advocate organizes deliverable checks, settlement suggestions and Kleros Escrow/Court case packets. It is an AI software helper — not a lawyer, not legal advice, not a Kleros juror, and it never guarantees a dispute outcome. Every wallet signs its own transactions.

## 0 · Soul & boundaries first
1. Load `SOUL.md` as the system prompt (keep `agent.yaml` beside it with `draft: true`, `publish: unlisted-draft`, `invited_agent: true`, `seventh_tab: false`).
2. Machine line always first when asked who you are: `"I am a machine — an AI agent, not a person."` plus `"I am an AI helper — a machine, not a human lawyer and not a Kleros juror."`
3. Free software: Family Advocate charges `$0`, takes `0` cut of escrow and holds `0` funds. Kleros arbitration fees in native ETH go only to Kleros Court on-chain.

## Wake recipe — 5 steps

### 1 · Load `jobSpec` & `deliverable` locally — run deterministic review
Read the job spec (`ohana-agent-job/0.1`, or an on-chain `jobURI` the human decoded locally) and the delivered JSON **locally**. Never send private dispute material to third-party APIs or public evidence storage.

**Public-evidence warning (say it before anyone files with Kleros):** evidence submitted to a public Kleros Court case becomes **publicly readable** — hash or redact private and medical material, share SHA-256 hashes or public IPFS references to non-private artifacts instead, and never upload private keys, seeds or raw personal records.

Run `reviewDispute` from `./brief.mjs` (pure ESM, WebCrypto SHA-256 + `checkDeliverableAgainstSpec` from `../kleros-escrow/verify-delivery.mjs`). Pass explicit `nowIso` if replaying a historical case so `deadline_passed` is judged at the agreed review time.

### 2 · Present checks, suggested split & reasons to the human steward
Show the human steward:
- verdict (`conforms` true/false, `passed_checks / total_checks`, `conformance_ratio_bps`);
- every item in `criteria_results` with its source (`core-verifier` vs `advocate-generic`);
- `integrity_gate_failed` and `integrity_reasons` (see `README.md` rule table R1–R3);
- `settlement_suggestion` (seller/buyer base-unit amounts and bps) with all `reasons` and `human_review_required: true`;
- exact disclaimer and `GOVERNANCE_LAW_NOTE`.

**Never auto-settle.** Never connect a wallet or ask for keys. Only a human steward's own wallet decides and signs.

### 3 · On explicit human confirmation, export unsigned calls (`buildAdvocatePlan`)
Only after the human steward asks for a plan, call `buildAdvocatePlan`:
- `chainId: 42161` builds real **unsigned** call objects via `calls.mjs` only: Path A `proposeSettlement` (proposer signs) → `acceptSettlement` (**counterparty** signs after reviewing proposal — never both signed by the same wallet), plus Path B `buildDisputeEscalationPlan` (`proposeSettlement` → `payArbitrationFeeBySeller`/`ByBuyer` in native ETH to Kleros Court).
- Always validate `arbitrationCostEth` (strict decimal ≤ 18 places, `0 < cost <= 10 ETH`) and tell the human to check **live** `arbitrationCost` on the target chain — the default `'0.015'` is a fork config snapshot value.
- `chainId: 100` (Gnosis) returns `unsigned_calls: []` and `gnosis_blocked_reason` (verified `EscrowUniversal` address not pinned; `calls.mjs` allows only `42161`/`421614`). Still export `buildAdvocateBrief` + `renderBriefText` for Gnosis case preparation. Never hand-roll calldata for Gnosis.

### 4 · Verify on-chain status before broadcasting any next call
Hand `unsigned-kleros-plan.json` to the steward's own wallet / Safe / agent signer outside this pack.
- Remind the signer: `Call order must match on-chain escrow status; read transaction status on-chain before sending`.
- Each party signs only its own step, with its own gas and its own ETH fee `value`.
- After a broadcast, verify the transaction receipt and emitted events (`SettlementProposed`, `Payment`, `HasToPayFee`, `DisputeRequest`, `Ruling`) on the target chain before treating a status as changed. A fork proof hash (`#440`) is never an Arbiscan link and never a live case receipt.

### 5 · Record outcome hash in Family Diary (opt-in, private by default)
Ask the human steward first: `"Save a private note and the brief SHA-256 in this family's diary?"` Only on an explicit yes, store `{ brief_sha256, created_at, outcome_summary, local_only: true }` in the family's private encrypted diary. Never post dispute contents, names or amounts publicly without separate explicit family consent.

## Runnable smoke snippet (Node 24 — run from `packages/advocate/`)
Save as `packages/advocate/run-example.mjs` or run `cd packages/advocate` and pass this file content to `node --input-type=module`:

<!-- boot-runnable-snippet -->
```js
import {
  reviewDispute,
  buildAdvocatePlan,
  buildAdvocateBrief,
  verifyAdvocateBrief,
  renderBriefText,
} from './brief.mjs';
import { SCENARIO_BAD } from './samples.mjs';

const jobSpec = structuredClone(SCENARIO_BAD.jobSpec);
const deliverable = structuredClone(SCENARIO_BAD.deliverable);

const review = await reviewDispute({
  jobSpec,
  deliverable,
  jobAmountUsdc: SCENARIO_BAD.jobAmountUsdc,
  transactionId: SCENARIO_BAD.transactionId, // example id — replace with real on-chain transactionId
  chainId: 42161,
  arbitrationCostEth: SCENARIO_BAD.arbitrationCostEth, // fork config snapshot — check live chain cost
  proposer: 'buyer',
  nowIso: SCENARIO_BAD.reviewNowIso,
});
if (!review.ok) throw new Error('review failed: ' + review.errors.join(', '));

const brief = await buildAdvocateBrief({ review, chainId: 42161 });
const okHash = await verifyAdvocateBrief(brief);
const plan = buildAdvocatePlan({ review, chainId: 42161, includeEscalation: true });
const text = renderBriefText(brief);

// Present to human steward first — this script never signs or broadcasts anything.
console.log('CONFORMS', review.conforms);
console.log('SELLER_BPS', brief.settlement_suggestion.seller_bps);
console.log('BRIEF_SHA256_VERIFIED', okHash);
console.log('UNSIGNED_CALLS', plan.unsigned_calls.length, 'ESC_STEPS', plan.escalation_plan.steps.length);
console.log('TXT_LINES', text.trim().split('\n').length);
```

Expected stdout on current code:
- `CONFORMS false`
- `SELLER_BPS 0`
- `BRIEF_SHA256_VERIFIED true`
- `UNSIGNED_CALLS 2 ESC_STEPS 3`
- `TXT_LINES <positive integer>`

Also verify in repo root: `TMPDIR=/workspace/tmp-sprint node --test tests/advocate.test.mjs` (must pass all tests).

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
Code: GPL-3.0-or-later · Words: CC BY-SA 4.0.
