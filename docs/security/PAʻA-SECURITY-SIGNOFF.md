<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
Reviewed by PAʻA stand-in targeted paid sign-off continuation of sysadmin (PAʻA persona & security mandate; PAʻA agent model unavailable on Fable — a machine reviewer, not a human)

# PAʻA 🛡️ Targeted Paid Sign-Off — `b44060b` (PA-02b verified closed)

- **Reviewer**: a machine — AI agent subrun of `sysadmin 🫡` continuing PAʻA's security mandate (PAʻA's Fable model unavailable during sprint). Machines say they are machines.
- **Timestamp (UTC)**: `2026-12-26T05:55:46Z`
- **Exact reviewed commit**: `b44060b6a6f96b202153c31e266bb4765e865499` (short **`b44060b`**, conductor-pinned frozen `main` HEAD). Verified `git rev-parse HEAD` = `b44060b6a6f96b202153c31e266bb4765e865499` and `git status --short` completely clean before probes and after receipt write. **Zero** repo files edited, committed or pushed by this review.

VERDICT: GO
PAID-ROUTE VERDICT: GO
FREE-PATH VERDICT: GO

---

## Independent verification performed by this reviewer (not relying on fixer's self-report)

All tests ran on a fresh `git archive b44060b6a6f96b202153c31e266bb4765e865499` export at `/tmp/paa-paid-signoff/snap` (`node_modules` symlinked read-only). Round-2 originals in `/tmp/paa-final-review` were never modified (PoC copy placed at `/tmp/paa-paid-signoff/r2-node-pocs.mjs` with all snapshot and output paths repointed to `/tmp/paa-paid-signoff/`). All facilitator/RPC/Suby network calls mocked in-process; zero real wallets, zero real network settlement, zero external requests.

1. **Diff-scope audit (`275e0e1` → `b44060b`)**: `git diff --stat` shows **only 3 files changed** (`44 insertions, 4 deletions` total):
   - `src/agent-door.mjs` (`+15/-4`): inside `withPaidSlugLock`, hold check now requires `hold.kind === 'paid-hold'` (along with `draftHash`) returning `409` with `claim_already_created` (when `hold.kind === 'claim'`) or `hold_mismatch`, `retryable: false`, **before** `settleAuthorization`; `hold_owner_mismatch` `409` check preserved; failure-path `deleteHold` now re-reads `hNow` and deletes only when `hNow && hNow.kind === 'paid-hold'`. Reviewed line by line — matches recommended PA-02b patch exactly, no logic loosened.
   - `src/kv.mjs` (`+1`): `createClaim` `holdRec` adds `owner_pub: pubDraft.owner_pub || null` (public key or null, never secret).
   - `tests/pa-02b-lock.test.mjs` (new, `+32`): 2 regression tests (1 behavioral `hold.kind === 'claim'`/`slugState 'held'`, 1 source-guard assertion). Spot-checked — not weakening anything; note its second test is source-grep based, so we relied on our **full end-to-end behavioral** probes below rather than that assertion alone.
   - `git diff 275e0e1..b44060b -- public/assets/` = **0 bytes**. Diff on `scripts/`, `package.json`, `plan.config.json` and `wrangler*.jsonc` = **empty**. Only `src/` delta is the paid-retry hold lifecycle fix (nothing else in Worker payment/privacy/header logic moved since round-2 verification on `275e0e1`).

2. **Baseline unit tests on `b44060b`**: `node --test tests/*.test.mjs` in `/tmp/paa-paid-signoff/snap` → **`tests 228 · pass 228 · fail 0 · skipped 0`** (`exit 0`, log `/tmp/paa-paid-signoff/baseline-tests.txt`).

3. **Independent R2 behavioural PoC suite (`r2-node-pocs.mjs` copied & repointed)** → **23 pass, 0 fail out of 23** (`/tmp/paa-paid-signoff/r2-node-results.json`). Both PA-02b probes explicitly pass with one settle and protected paid hold:
   - **`PA-02-CLAIM-RETRY-HOLD` (pass)**: first paid retry `201` (`claim_url` returned, `slugState` `held`); duplicate retry with the **same `X-PAYMENT`** → **`409 claim_already_created`**, `stateAfterDuplicate: "held"`, `holdStillPresentAfterDup: true`, `settleCallsTotal: 1`; subsequent **stranger free claim attempt → `409 slug_taken`** and stranger free direct `owner_pub` attempt → `409`; slug remains `held` protecting the buyer's original paid claim.
   - **`PA-02-CLAIM-TWO-NONCES` (pass)**: two concurrent retries with **different valid nonces** on **one** 402 hold → **`statuses: [201, 409]`, `settleCalls: 1`**, loser refused `409 claim_already_created`, `distinctClaimUrls: false` — one hold can never charge twice.
   - All other 21 R2 behavioural probes also pass on `b44060b` (`PA-01` plain gate + x402 happy path, `PA-02-OWNERPUB` & `PA-02-OWNERPUB-SAME` one settle, `PA-03` Suby pause `503` with 0 KV writes/0 upstream calls & webhook still crediting, `PA-05` 402 hold cap 20 then 429, `PA-06` Suby 30-min TTLs/honest `has_values`/0 orphan claims/hourly cap & `PA-16` USD currency requirement, `PA-07` claim idempotency/`claim_unpaid`/`values` non-leak, `PA-08` free direct race & cross-owner `saveFamily` refusal, `PA-09` disclosure text present, `PA-10` takedown immediate 410 + 30/h cap + `unblockFamily` restore to 200 with `bornCount` unchanged, `PA-12` verify-failure nonce release vs settle-unknown nonce keep, `PA-13` stream cancel early, `PA-14` tamper `400` with 0 fetches + `triangle-proof` cross-integration `200 three agree`, `PA-15` compact slug shield without false positives, `PA-17` `/agents.md` rules ≤6000 B, `PA-18` `www` 301 before routers + fixed catch log + `no-store`, `PA-19` plan pin refusal before any wallet call & Sepolia honest status).
   - Browser/UI verification continuity: `public/assets/` (incl. `claim.js` and `app.js`) has **0-byte diff** between `275e0e1` (where our real-Chromium suite passed **6/6** on plain UI hiding, Suby paylink vs session checkout and dropped-response claim recovery with clean zip) and `b44060b`; the `agent-door.mjs`/`kv.mjs` Worker deltas only reject retrying already-claimed holds and do not alter browser DOM or born-family response shapes (round-2 browser claim bind response shape unchanged — re-confirmed behaviorally by `PA-07-CLAIM-SERVER` on `b44060b`).

---

## Scope of this paid GO (binding conditions)

**Approved for real money**: **bounded, supervised ETH Chiang Mai sprint launch** on `myagentfamily.com` for commit `b44060b6a6f96b202153c31e266bb4765e865499` — Shaka's supervised **$12 x402 EIP-3009 wallet birth** on an **uncontested slug** via `/api/birth` (and rung C x402 paid birth, now fixed and verified across both `owner_pub` and claim-link paths) — strictly with:
- **`plain-transfer` disabled by default** (`ENABLE_PLAIN_TRANSFER` unset on production; `/plan.json` `plain_enabled: false`; `/new` plain/hand-transfer controls hidden — verified in round-2 Chromium and re-confirmed `wrangler.jsonc` clean).
- **Suby env unset on production** (`SUBY_API_KEY`, `SUBY_PAYLINK_URL`, `SUBY_WEBHOOK_SECRET` unset) — Suby card checkout stays `configured: false` / greyed off (`suby_not_configured`, **0 KV writes**, verified). Shaka's bare paylink is never offered as a family purchase. Any **later Suby enablement falls outside this paid GO** until Shaka supplies merchant keys and a **live sandbox webhook check** confirms `currency: "USD"` (PA-16 requires it now) and `1200`-cent amount pin on a real `payment.succeeded` event.

## Operational conditions for the supervised launch
1. **Watch the first live `$12` manually**: run `wrangler tail` during Shaka's single live birth and cross-check the on-chain transaction and USDC `Transfer` log on BaseScan (`pay_to` `0x25965899f4600b3AA5362ee4f34be95E5E62c934`, `12000000` units) alongside the served family receipt. One buyer, one uncontested slug, no parallel paid campaigns during demo.
2. **Kill switch & route-off ready**: `FAMILY_PAUSED` (`"1"`) resting brake and `receipts/ROLLBACK.md` route rollback / version rollback commands kept open and ready for conductor's credentials (tested in round 2: `FAMILY_PAUSED: '1'` refuses `/api/birth` and L7 paid with or without payment headers and Suby checkout with `0` settles, while free browser zip/pages keep working). Accidental takedown restore runbook `receipts/ROLLBACK.md` §5 (`unblockFamily`) verified working.
3. **PA-09 cross-isolate KV limitation & public scale**: KV no-CAS eventual consistency and per-isolate rate limits remain disclosed (`docs/SECURITY-NOTES.md` §2 and `docs/SUBMISSION.md`). Acceptable for this bounded supervised demo on uncontested slugs only; **Durable Object mutex (`BirthLock`) required before any large public paid campaign**. Any accidental post-settle conflict (e.g. `409` after on-chain settlement) is handled **only by human review and manual refund by Shaka** — never automatic machine refunds.
4. **Machine-gate file wiring for conductor**: this sign-off file contains standalone `GO` and **zero** matches of the negated-GO regex (verified programmatically below), and satisfies both `route-on.mjs`'s `FREE-PATH`/`PAID-ROUTE` regexes and L5 `checkPaaSignoff`. However `route-on.mjs` currently hardcodes its `paaFile` to `receipts/paa-review-final.md` (which intentionally still records the round-2 paid hold — do not overwrite history), and L5 `run-f.mjs` without flags prefers `receipts/paa-review.md` (round-1 file). Conductor should point `route-on.mjs`'s `paaFile` (and `run-f.mjs --check-paa-file`) explicitly at **`/shared/hack-2026-12-26/receipts/paa-review-paid-go.md`**.

## Honest non-blocking note (PA-14 doc formula precision)
External signing formula text in `/agents.md` matches `sealMessage` for standard inputs (verified), with one edge nuance: a `filecoin` side given only `size` without `byte_length` (code falls back `byte_length` ← `size` in the signed `refs`) or a `retrieval_url` on a non-default port such as `:8443` (code's strict SSRF filter normalizes it to `null` in signed `refs`) will produce a different message hash from a caller guessing plain normalization — refused fail-closed with `400 bad_signature` and 0 fetches. **Advice to agents**: always send explicit `byte_length` (integer byte length of the un-padded pack) and an explicit `https://` default-port (`443`) `retrieval_url` that passes the published URL safety rules when signing `/seal`. Non-blocking for payment or seal security.

---
Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
