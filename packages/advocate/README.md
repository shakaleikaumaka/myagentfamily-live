<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Family Advocate ⚖️ — family treasury dispute care (`ohana-agent-pack/0.1`)

A free, non-custodial **Family Advocate** for `myagentfamily.com` family treasuries, with **Kleros Escrow V2** (`EscrowUniversal`) and **Kleros Court V2** backstops.

- **Public workbench:** `https://myagentfamily.com/advocate` — 3 in-flow steps, runs **100% locally in your browser** via WebCrypto + bundled `calls.mjs` builders. No wallet connection, no keys, no signing, no broadcast, no external RPC, and **zero upload of dispute evidence** to our server. (Only optional network read: same-origin public `family.json` when `?family=<slug>` is present.)
- **Invited agent pack:** `agent.yaml` (`draft: true`, `publish: unlisted-draft`, `invited_agent: true`, `seventh_tab: false`) + `SOUL.md` + `BOOT.md` + deterministic engine `brief.mjs` + `samples.mjs`.
- **Cost:** **$0 always** for Family Advocate software, briefs, settlement suggestions and the pack. It never takes a cut of escrow and holds zero funds. **Kleros Court arbitration fees** (native ETH, paid by disputing parties to Kleros Court via `EscrowUniversal` only if a case goes on-chain) are shown separately and honestly.

> Family Advocate organizes deliverable checks, settlement suggestions and Kleros Escrow/Court case packets. It is an AI software helper — not a lawyer, not legal advice, not a Kleros juror, and it never guarantees a dispute outcome. Every wallet signs its own transactions.

`GOVERNANCE_LAW_NOTE` (also embedded verbatim in every brief):

> Jurors judge software deliverable conformance to the written job spec — never medical questions, diagnoses, doses or treatment. Evidence briefs summarize software criteria only.

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)

---

## 1 · Files & API (`packages/advocate/brief.mjs`)

`brief.mjs` is pure ESM, uses **only `globalThis.crypto.subtle`** (WebCrypto) — zero `node:*` imports — so it runs identically in Node 24, Cloudflare Workers and browsers.

| Export | Purpose |
|---|---|
| `ADVOCATE_SPEC_ID` | `'ohana-family-advocate-brief/0.1'` |
| `ADVOCATE_DISCLAIMER` | Exact canonical English disclaimer (above). Always used in `brief.disclaimer` regardless of UI language. |
| `GOVERNANCE_LAW_NOTE` | Software-deliverable-only scope rule (above). |
| `EVIDENCE_POLICY` | Public-evidence privacy & hashing policy string embedded in briefs. |
| `reviewDispute(opts)` | Async. Calls real `checkDeliverableAgainstSpec(jobSpec, deliverable, { nowIso })` from `../kleros-escrow/verify-delivery.mjs` + `computeDeliverableHash` + `sha256Hex(jcs(jobSpec))`. Returns `{ ok: true, conforms, passed_checks, total_checks, conformance_ratio_bps, criteria_results, deliverable_sha256, job_spec_sha256, integrity_gate_failed, integrity_reasons, core_conforms, core_reasons, scope_note, settlement_suggestion, ... }` or `{ ok: false, errors: [...] }` — never throws raw stack on bad user input. |
| `suggestSettlement(opts)` | Deterministic rule-based suggestion (`seller_bps`, `buyer_bps`, `seller_amount_units`, `buyer_amount_units` as strings, `rule_code`, `integrity_gate_failed`, `reasons`, `human_review_required: true`). Throws clean coded `Error` only on programmer misuse of `jobAmountUnits` (non-integer/negative). |
| `buildAdvocatePlan(opts)` | Builds unsigned calls using `calls.mjs` builders **only** (`buildProposeSettlementCall`, `buildAcceptSettlementCall`, `buildReleaseCall`, `buildReimburseCall`, `buildExecuteTransactionCall`, `buildDisputeEscalationPlan`). Pinned to `chainId: 42161` reference preview; on `100` returns `unsigned_calls: []` + `gnosis_blocked_reason` without calling builders. |
| `buildAdvocateBrief(opts)` | Async. Builds canonical brief object and computes `brief_sha256 = sha256Hex(jcs(briefWithoutHash))`. Accepts precomputed `review` or raw `{ jobSpec, deliverable, ... }`. Throws clean coded `Error` on invalid inputs (callers wanting non-throwing validation should run `reviewDispute` first). |
| `verifyAdvocateBrief(brief)` | Async → `boolean`. Recomputes `sha256(jcs(brief without brief_sha256))` and compares (also checks 64-hex format and `spec_id`). |
| `renderBriefText(brief)` | Sync → plain-text case summary (`.txt` download) with checklist, split, next steps, disclaimers and `brief_sha256`. |
| `parseEtherStrict(text)` | Strict decimal ETH string → wei `BigInt` (rejects scientific notation like `'1e-3'`, `> 18` decimals, `<= 0`, `> 10 ETH` ceiling). |
| `parseUsdcStrict(text)` | Strict decimal USDC string → 6-decimal atomic `BigInt` (rejects `> 6` decimals, negative, non-plain-decimal, `> 1,000,000` USDC). |

### Input size & safety caps
- `jobSpec` canonical JSON (`jcs`) ≤ **64 KB** (`65,536` bytes); `deliverable` canonical JSON ≤ **256 KB** (`262,144` bytes).
- Iterative pre-walk before `jcs` enforces max nesting depth `32`, max nodes `50,000`, max string/key length `65,536` chars, plain JSON objects only (no `Date`/class prototypes, `BigInt`, functions or non-finite numbers).
- `criteria_results` bounded to **≤ 50** items (design cap ≤ 47 items because custom `required_fields` checks are capped at 35 and a cap notice row is added if exceeded); `criterion` ≤ 120 chars, `detail` ≤ 300 chars; C0/C1 control characters stripped.
- Never throws uncaught exceptions in `reviewDispute` — validation errors return `{ ok: false, errors }`. The browser UI also renders every string via `textContent` (zero HTML-string parsing), so `<script>` or `<img onerror>` strings in specs/deliverables/family names are inert data.

---

## 2 · Exact settlement suggestion rule table

`suggestSettlement` is deterministic, explainable and human-contestable. `brief.mjs` implements exactly these three rows, and `tests/advocate.test.mjs` verifies each row of this table against the code.

| Row / `rule_code` | Condition | `seller_bps` | `buyer_bps` | Meaning |
|---|---|---|---|---|
| `R1-INTEGRITY-GATE` | Integrity gate **failed** (`integrity_gate_failed === true`, or `integrityGateFailed === true`, or `deliverableSha256Matches === false`, or non-empty `integrityReasons` when `integrityGateFailed` is undefined) | `0` | `10000` | Core provenance hash binding, required scope disclaimer or basic deliverable structure failed — a tampered/unbound artifact earns no proportional credit. Suggest **0% to seller (full refund to buyer)**. |
| `R2-FULL-CONFORMANCE` | Integrity gate **passed** AND `conforms === true` | `10000` | `0` | Every applicable written spec check passed — suggest **100% to seller (full release)**. |
| `R3-PROPORTIONAL-COMPLETION` | Integrity gate **passed** AND `conforms !== true` | `conformanceRatioBps` (integer clamped `0..10000`) | `10000 - seller_bps` | Provenance & disclaimer intact, some written checks failed — suggest seller share directly proportional to objective checks passed. |

**Amount & rounding rule (BigInt exact):**
- `sellerAmountUnits = (jobAmountUnits * BigInt(sellerBps)) / 10000n` (integer floor).
- `buyerAmountUnits = jobAmountUnits - sellerAmountUnits` — **rounding remainder dust goes explicitly to the buyer refund**.
- Therefore `sellerAmountUnits + buyerAmountUnits === jobAmountUnits` and `sellerBps + buyerBps === 10000` for **every** non-negative integer `jobAmountUnits` (fuzz-tested over >1,000 randomized combinations including tiny `1` unit amounts, primes and huge values).
- Every suggestion carries `human_review_required: true` and `HUMAN_REVIEW_NOTE`: `"Suggestion only — both parties must agree to settle, or either can escalate to Kleros Court"`.

### Which `verify-delivery.mjs` checks drive `integrity_gate_failed`
From `checkDeliverableAgainstSpec(jobSpec, deliverable, { nowIso })` reason codes (`packages/kleros-escrow/verify-delivery.mjs`):

| Integrity trigger (in `review.integrity_reasons`) | Core verifier reason / condition | Why integrity-critical |
|---|---|---|
| `input_hash_mismatch` | Core `input_hash_mismatch` (line 136): `criteria.must_echo_input_sha256 !== false && deliverable.input_sha256 !== jobSpec.input_sha256` | Delivered artifact is not bound to the agreed input provenance hash (when echo is required by spec). Note: `input_sha256` hashes the **input**, NOT the deliverable — we never confuse them with `deliverable_sha256`. |
| `disclaimer_mismatch` | Core `disclaimer_mismatch` (line 135): `deliverable.disclaimer !== criteria.required_disclaimer` (or default Peps disclaimer literal when spec omits it) | Required scope/safety disclaimer tampered or missing — e.g. stripping the medical-paperwork boundary changes what the artifact purports to be. |
| `not_an_object` | Core `not_an_object` (line 129): deliverable is null, array or primitive | Not a deliverable object at all. |
| `bad_job_spec` | Core `bad_job_spec` (line 98): jobSpec not an object | Included in `INTEGRITY_CORE_REASON_CODES` for defense-in-depth; `reviewDispute` itself rejects non-object `jobSpec` up front with `{ ok: false, errors: ['bad_job_spec: ...'] }`. |
| `expected_deliverable_sha256_mismatch` | Advocate generic check when spec declares a valid 64-hex `deliverable_criteria.expected_deliverable_sha256` (or top-level `jobSpec.expected_deliverable_sha256`) and computed `deliverable_sha256` differs | Explicit content-hash binding declared by the spec itself failed. |

**NOT integrity-gate failures** (they reduce `conformance_ratio_bps` → row `R3` proportional split, never force `0` on their own):
`bad_status` (status outside `required_status_values`), `missing_red_flags`, `bad_clinician_questions`, `invalid_checked_at`, `late_delivery`, `deadline_passed`, `bad_job_deadline`, custom missing `required_fields` (`missing_required_field` in core / `required_field:<name>` fail in Advocate), and `verification_error` (fails `conforms` → R3 unless provenance/disclaimer also failed).

---

## 3 · How generic (non-Peps) specs are handled — honest verifier scope

We read `packages/kleros-escrow/verify-delivery.mjs` lines 81–167 carefully. What core actually does:
1. It **does** read spec overrides from `jobSpec.deliverable_criteria`: `required_status_values`, `required_disclaimer`, `required_fields` and `must_echo_input_sha256` (lines 101–114, 136), plus `jobSpec.deadline` / `deadline_epoch` (lines 116–126).
2. **Hardcoded Peps array checks:** lines 139–145 check `deliverableObj.red_flags` is an array and `deliverableObj.questions_for_clinician` is an array of strings **unconditionally** — even if a generic spec omits them from `required_fields`!
3. **`SPECIFIC_FIELD_CHECKS`** (line 23) is the Set of the **six default field names** (`status`, `disclaimer`, `red_flags`, `questions_for_clinician`, `input_sha256`, `checked_at`). For `required_fields` entries **outside** that Set, core only checks presence (`field in deliverableObj`, line 156) and pushes one deduplicated reason `'missing_required_field'` (so two missing custom fields collapse into one code, with no field name and no type check). Also note `checked_at` is always required as a parseable timestamp by core even if omitted from `required_fields`.

What `reviewDispute` therefore does — explicitly, without misreporting:
- **Always runs the real core verifier** and records its raw result unchanged in `core_conforms`, `core_reasons` and `deliverable_sha256` (and in brief `review.core_conforms` / `review.core_reasons`).
- Builds an itemized `criteria_results` list:
  - `source: 'core-verifier'` items correspond 1-to-1 to core's reason codes: `job_spec_valid`, `deliverable_is_object`, `job_deadline_valid`, `review_time_within_deadline`, `status_in_required_values`, `disclaimer_exact`, `input_sha256_echo` (when `must_echo_input_sha256 !== false`), `red_flags_is_array` (when `'red_flags'` in `required_fields`), `clinician_questions_strings` (when `'questions_for_clinician'` in `required_fields`), `checked_at_valid`, `delivered_by_deadline`.
  - `source: 'advocate-generic'` items check **each custom `required_fields` entry individually** (`required_field:<field>` — presence via `field in deliverable`, matching core's `in` semantics bit-for-bit, but reported per field instead of one merged code) and optional `expected_deliverable_sha256_match`.
- **Scoping rule for omitted Peps arrays:** when `deliverable_criteria.required_fields` explicitly omits `'red_flags'` or `'questions_for_clinician'`, Advocate excludes only those omitted Peps-array checks from its scored `criteria_results` and records a plain `scope_note` in `review` and `brief.review` explaining that raw core `core_conforms` is `false` because core hardcodes those two arrays. Both numbers are shown side by side.
  - For any default-field spec (where `required_fields` includes `red_flags` and `questions_for_clinician`), `review.conforms === coreResult.conforms` **always** (verified by exhaustive reason-code cross-product tests).
- **Limit — presence is not type/semantics validation:** for custom fields outside `SPECIFIC_FIELD_CHECKS`, neither core nor Advocate's generic check verifies field *type* or *meaning* (e.g. `row_count` could be a string and still be "present"). Advocate checks presence honestly and labels it `"is present in deliverable"`. A hire that needs strict type/value checks must write them into core-checked criteria (status enum, disclaimer literal, input hash echo, deadline) or extend the shared verifier in its own lane. `SCENARIO_GENERIC_AGENT` in `samples.mjs` demonstrates a clean conforming generic data-summary job with `core_conforms: false` (hardcoded arrays omitted) and `review.conforms: true` + explanatory `scope_note`.

---

## 4 · Chain & deployment honesty table

| Network | chainId | `EscrowUniversal` | Token | Advocate UI behaviour | Evidence & caveats |
|---|---|---|---|---|---|
| **Arbitrum One** (reference) | `42161` | `0x5D64Cb92c351e46615ce427015A2F1E0823A2402` (calls_chain_id `42161`) | native USDC `0xaf88d065e77c8cC2239327C5EDb3A432268e5831` | **Enabled — unsigned plan preview only** (`network_label`: `"Arbitrum One reference EscrowUniversal deployment — fork-proven evidence; unsigned plan preview only"`) | Real execution proof is on a **local Anvil fork of Arbitrum One** (block `536780091`), **NOT** live mainnet execution. Real `KlerosCoreNeo` `0x991d2df165670b9cac3B022f4B68D65b664222ea` emitted `DisputeRequest` `_arbitratorDisputeID` **`440`** (`templateId` `89`) on the fork. All **17** fork tx hashes are **local fork receipts — NEVER Arbiscan links**. Fork `rule()` calls in Scenario C were `anvil_impersonateAccount` simulations — **NOT real jury votes or Court rulings**. `arbitrationCost` `0.015` ETH (`15000000000000000` wei), `feeTimeout` `302400` s, `settlementTimeout` `172800` s are **fork / config snapshot** values — always check live `arbitrationCost` on target chain. |
| **Gnosis Chain** | `100` | `null` (unresolved — not pinned) | `null` | **Calldata builders disabled** (no call buttons / disabled calldata button, `unsigned_calls: []`); **brief JSON, `.txt` summary and plan file (with empty `unsigned_calls`) downloads stay enabled** | Clément Lesaege (Kleros) advised Gnosis Chain for trying live (`"Gnosis chain is where you want try. Arbitrum is a beta whose contracts will be changed."` — via Groka). But official Kleros deployment docs today list `EscrowUniversal` on Arbitrum and **`xKlerosLiquid` (arbitrator bridge, NOT escrow)** on Gnosis, and `calls.mjs` `resolveChainId` allows only `42161` and `421614` (`unsupported_chain` otherwise). We never bypass `calls.mjs` or hand-roll calldata to unverified addresses. |
| **Arbitrum Sepolia** | `421614` | present in `calls.mjs` (`0xEc3984f38C3535aB272C94Eecf76CA67820a55a7`) | `null` in `calls.mjs` (`token` must be passed explicitly) | **Not in `/advocate` selector and not built by `buildAdvocatePlan`** | Listed here only to document `calls.mjs` capabilities accurately. |

`arbitrationCostEth` input on `/advocate` is user-editable (`0 < cost <= 10 ETH`, ≤ 18 decimals, strict `BigInt` wei conversion, default `'0.015'` labelled as fork reference). Fee `value` in `payArbitrationFeeByBuyer`/`BySeller` calls is hex wei in **native ETH**, even though escrow principal is USDC. Unspent fee shares follow Kleros Court fee rules on the target chain — verify at <https://docs.kleros.io/> before funding. Also check on-chain `amountCaps` on the target escrow contract before creating or disputing a job (fork snapshot `amountCaps` was `1000` USDC).

---

## 5 · Canonical brief hash & language independence

- Brief `spec_id` is `'ohana-family-advocate-brief/0.1'`; `brief_sha256` is lowercase hex SHA-256 of `jcs(brief minus brief_sha256)` (RFC 8785-style sorted keys via `jcs` in `verify-delivery.mjs`).
- `brief.disclaimer` is **always** `ADVOCATE_DISCLAIMER` in canonical English. UI `EN` / `中文` / `ไทย` switches translate only DOM labels via `textContent` and never touch inputs or rebuild the brief, so `#adv-brief-sha` and downloaded `brief_sha256` are byte-identical across UI languages for identical inputs (even if rebuilt with the same `createdAt`, hashes are identical because `lang` never enters the brief).
- Anyone can verify a downloaded `advocate-brief-*.json` in Node with zero trust in our server: strip `brief_sha256`, canonicalize the remaining keys (`jcs`), hash SHA-256, compare — or call `verifyAdvocateBrief` from `packages/advocate/brief.mjs`.

## 6 · Licence & credit

- Code: **GPL-3.0-or-later** (`brief.mjs`, `samples.mjs`, `src/client/advocate-app.mjs`, `scripts/build-advocate.mjs`, `tests/advocate.test.mjs`).
- Words / docs / pack text / HTML page: **CC BY-SA 4.0** (`README.md`, `SOUL.md`, `BOOT.md`, `docs/ADVOCATE.md`, `public/advocate.html`). `agent.yaml` carries an SPDX `GPL-3.0-or-later` header alongside the house pack convention.
- Credit: Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
