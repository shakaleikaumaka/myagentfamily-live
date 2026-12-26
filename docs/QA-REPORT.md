<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# QA-REPORT — L5 §F fail-closed harness & browser tests

*Written by L5 QA lane (a machine of the AI ʻohana), ETH Chiang Mai in-window 26 Dec 2026. Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org).*

## 1 · Commands

```bash
# Offline unit tests (no network, no browsers, no anvil):
node --test tests/f/qa-lib.test.mjs tests/f/mock-facilitator.test.mjs tests/f/agent-door.test.mjs tests/f/peer-and-seal.test.mjs

# Real anvil fork integration test of mock facilitator (local fork only, $0):
QA_RUN_ANVIL=1 node --test --test-name-pattern="real anvil" tests/f/mock-facilitator.test.mjs

# Remote-safe checks on rehearsal (never causes a payment):
node scripts/run-f.mjs --base https://myagentfamily-rehearsal.shakaverse.workers.dev --skip-paa

# Remote release gate (also checks #9 PAʻA GO and #10 ROLLBACK.md; non-zero exit if absent/failing):
node scripts/run-f.mjs --base https://myagentfamily-rehearsal.shakaverse.workers.dev --check-paa-file /shared/hack-2026-12-26/receipts/paa-review.md

# Optional: §F #4 unfunded throwaway EIP-3009 (0 USDC balance) from Chromium+WebKit against rehearsal:
node scripts/run-f.mjs --base https://myagentfamily-rehearsal.shakaverse.workers.dev --allow-remote-unfunded --skip-paa

# Full local §F 1–10 on anvil Base fork + real on-chain mock facilitator + local wrangler dev:
node scripts/run-f.mjs --local-harness --skip-paa   # dev; drop --skip-paa for full release gate (#9 & #10 checked)
```

Standalone helpers:
- `node tests/f/agent-door.test.mjs --base <url> [--no-takedown]` (or `QA_BASE_URL=<url> node --test tests/f/agent-door.test.mjs`)
- `node tests/f/peer-and-seal.test.mjs --base <url>` (or `QA_BASE_URL=<url> node --test tests/f/peer-and-seal.test.mjs`)
- `run-f.mjs --help` prints every flag.

## 2 · Safety & harness design (never marks red green)

- **Remote `--base` never pays**: pin-refusal bodies carry `v = 0x12` (secp256k1 recovery id 18 — structurally not a valid ECDSA signature) and pin mismatches (`to`, `value`, `validBefore`, `validAfter`, `nonce`). Every remote pin case uses its **own fresh `qatest-pin-*` slug** with matching `computeOwnerBind` nonce (except `pin_nonce` which deliberately mismatches), so no shared hold or KV read-cache propagation can mask a pin with `slug_taken`. Paid settles never run on `--base`; local-only checks report `SKIPPED` (and make the top-level check `SKIPPED` when core subchecks were skipped — `computeCheckStatus` never turns a partial skip into `PASS`).
- **Local harness settles REAL on-chain on anvil Base fork (`127.0.0.1:8545`)**: mock facilitator (`127.0.0.1:18999`) `/verify` verifies real EIP-712 `TransferWithAuthorization` signatures with viem against `paymentRequirements` (`chainId`, USDC `asset`, domain name/version), checks `balanceOf` and `authorizationState` on the fork; `/settle` broadcasts real `transferWithAuthorization` via a throwaway local relayer (funded with fork ETH & USDC via slot/impersonation, key never on CLI argv or in reports) and returns the real transaction hash. Payer USDC balances and USDC `Transfer` topics/values are independently asserted via `eth_getTransactionReceipt` + `balanceOf` deltas. Fault modes simulate `/verify` HTTP 500, `/settle` `success:false`, and `/settle` **lying with a real `status:0x1` on-chain tx of a 1-unit transfer instead of 12 USDC** (tests §4b step 6 ground-truth check).
- **Worktree stays clean**: `--local-harness` copies `src`/`public`/`i18n`/`scripts`/`packages`/configs into `/tmp/l5-qa-stage-*` (symlinking `node_modules`), runs `scripts/build-app.mjs` and `scripts/build-kit-glue.mjs` when present inside that stage, and starts `wrangler dev --local --compatibility-date 2026-10-02 --persist-to /tmp/...` there. Ports are probed (`resolveFreePort`) so we never kill another lane's server. All children run `detached` and are killed by process group (`SIGTERM` → `SIGKILL`) in `finally` and on process `exit`/`SIGINT`/`SIGTERM`. Verified `ss -ltn` shows **zero** listening L5 ports after runs.
- **Private material hygiene**: throwaway EVM/Ed25519 private keys are never written to JSON reports or console. Owner-key downloads are read in temp files and deleted in `finally`. `evaluateLogLines` previews redact hex runs. Full local Worker stdout/stderr is saved only to `/tmp/l5-qa/artifacts/` (never repo).
- **§0.6 log check**: distinguishes Worker `console.log` lines from wrangler's own `[wrangler:info] GET /claim/<token>` request-path access lines. Worker JSON `{route, ...}` lines are checked for: zero `0x+40hex` addresses (also on CLI lines), zero 64-hex nonces/tx hashes, zero 128+ hex signatures, zero IPv4 (even `127.0.0.1`), zero run-specific hex canaries (payer address, bind/nonce, signature prefix), zero slugs/claim tokens/`owner_pub` canaries, and **only allowed keys `route`, `ok`, `reason`, `err`**.

## 3 · Verified test results (run by L5 on 26 Dec 2026 ~05:00–05:25Z)

### A · Offline unit tests (`node --test tests/f/qa-lib.test.mjs tests/f/mock-facilitator.test.mjs tests/f/agent-door.test.mjs tests/f/peer-and-seal.test.mjs`)
```
ℹ tests 27
ℹ suites 0
ℹ pass 24
ℹ fail 0
ℹ cancelled 0
ℹ skipped 3
ℹ todo 0
```
(The 3 skipped are the HTTP/anvil integration tests intentionally gated on `QA_BASE_URL` / `QA_RUN_ANVIL=1` so plain unit runs never touch network.)
Real anvil fork integration (`QA_RUN_ANVIL=1 node --test --test-name-pattern="real anvil" tests/f/mock-facilitator.test.mjs`): **pass 1, fail 0** (~5.3s — mock facilitator settled a real 12 USDC EIP-3009 `transferWithAuthorization` on the fork, payer 50 USDC → 38 USDC, second `/verify` returned `isValid:false` because `authorizationState` became true on-chain).

### B · Full local harness on exported `main` `8290051fc61696630794f1ebf794fc26aa6a4d58`
Run via `git archive main` into `/tmp` + `node scripts/run-f.mjs --local-harness --repo-root /tmp/l5-qa/main-export --skip-paa` (anvil fork slot 9 discovered dynamically; builds OK):
```
[PASS] # 1 GET /health served pins (http://127.0.0.1:8805)
[PASS] # 2 Pin refusals on POST /api/birth before facilitator /settle
[PASS] # 3 Replay (authorization / tx hash / same slug) & on-chain ground truth
[PASS] # 4 Unfunded throwaway EIP-3009 key in real Chromium + WebKit → plain message, never "Load failed"
[PASS] # 5 Plain USDC transfer on anvil Base fork (real Transfer log, reverted tx refused, tx replay refused)
[PASS] # 6 Kill switch FAMILY_PAUSED=1 (births resting, free zip works, off → back)
[PASS] # 7 Worker stdout/stderr logs clean (no addresses, signatures, nonces, IPs, slugs or claim tokens)
[PASS] # 8 Page pre-sign disclosure + layout/no-covered-text + EN/ไทย + buttons ≥44px
[SKIPPED] # 9 PAʻA sign-off file (GO present, not NO-GO) — --skip-paa
[SKIPPED] #10 Rollback commands written in receipts/ROLLBACK.md — --skip-paa
[PASS] #agent-door Agent door rungs A/B + paid 402 pins + mirrors + takedown of own QA family
[PASS] #peer-seal Peer read-only quote/cashout safety + seal signature/owner refusals
Summary: PASS=10 FAIL=0 SKIPPED=2 · §F 1..10: 8/10 PASS, 0 FAIL, 2 SKIPPED (mode: local-harness, --skip-paa)
```
Key local receipts (full JSON: `/shared/hack-2026-12-26/receipts/qa-l5-local-main-8290051f.json`):
- EIP-3009 birth on fork: tx `0xb8d38c3d02ddb489d6df838c3bc631fd7d0344aa0c24e15040bf1149e3bc6b59` (`status=0x1`, `Transfer(payer→pay_to)` sum `12000000`, payer USDC `100000000→88000000`, `/settle` calls `0→1`). Exact replay → `409 slug_taken` with `/settle` delta `0`, `/verify` delta `0`, `born_count` delta `0`. Same slug with fresh valid authorization (different nonce) → `409 slug_taken` before facilitator, payer USDC unchanged. Direct second on-chain `transferWithAuthorization` with same nonce → `status 0x0` reverted.
- Facilitator fault injection: `/verify` 500 → Worker `402 verify_failed`, family 404, no upstream error body leaked. `/settle` `success:false` → `402 settle_failed`, family 404. Lying facilitator with real 1-unit transfer tx → **`402 unverified_onchain`, family NOT born (404)** — ground-truth check held.
- Unfunded throwaway key (Chromium AND WebKit, iPhone 14): wallet bridge signed real EIP-712 with exact pins (`12 USDC`, `8453`, USDC, `pay_to`, 32B nonce); both browsers displayed newly-appearing `"Not enough USDC on Base — nothing left your wallet."`, never `"Load failed"`, zero `/settle` calls (`delta=0`), zero `pageerror`s.
- Plain transfer on fork: real 12 USDC `transfer` (`tx 0x0cc7152e…`) moved USDC to `pay_to` with matching `Transfer` log → API `plain-transfer` birth wrote family & BaseScan link; reverted tx from 0-USDC wallet (`status 0x0`) → `402 tx_reverted`, family 404; **re-submitting the same successful `txHash` for a different slug with a fresh valid owner signature → `402 replay_tx`** (second family NOT born, first family intact).
- Kill switch: paused Worker `paused:true`, x402 and plain births refused `paused` with `"resting"` message and zero facilitator calls, `/` and `/new` 200; browser free `$0` zip downloaded & opened (53,272 B `PK`, seed/recovery absent, owner key separate) BOTH while paused and unpaused; main worker `paused:false` afterwards.
- Logs: 130 runtime lines scanned (24 Worker `{route,ok,reason}` console logs + 106 wrangler CLI lines) → **0 leaks**.
- Browser UI matrix (Chromium iPhone 14 390px, Chromium desktop 1280px, WebKit iPhone 14): pre-sign box before wallet shows `12 USDC`, `once`, `osoartist.eth` + `0x2596…c934`, `5 minutes`, generic caution; no covered text (text-node line-box rects vs control line boxes, excluding containment), all buttons ≥44px, zero `position:fixed` overlays, zero inline `<script>`s, EN↔ไทย `<html lang>` + Thai script toggle, private values canary absent from URL and `d=` params.

### C · Remote-safe run against live rehearsal `https://myagentfamily-rehearsal.shakaverse.workers.dev`
Command: `node scripts/run-f.mjs --base https://myagentfamily-rehearsal.shakaverse.workers.dev --skip-paa`
```
[PASS] # 1 GET /health served pins
[PASS] # 2 Pin refusals on POST /api/birth (remote-safe subset)   (7/7 exact codes PASS; wrong-chain/asset SKIPPED)
[SKIPPED] # 3 Replay (requires --local-harness — local PASS above)
[SKIPPED] # 4 Unfunded remote (opt-in via --allow-remote-unfunded; local Chromium+WebKit PASS above)
[SKIPPED] # 5 Plain anvil (requires --local-harness — local PASS above)
[SKIPPED] # 6 Kill switch env (requires --local-harness; all 11 remote free-zip browser subchecks PASS!)
[SKIPPED] # 7 Worker logs (requires local process capture — local PASS above; conductor runs wrangler tail on rehearsal)
[PASS] # 8 Page pre-sign disclosure + layout/no-covered-text + EN/ไทย + buttons ≥44px
[SKIPPED] # 9 PAʻA sign-off (--skip-paa; PAʻA review scheduled later in runsheet)
[SKIPPED] #10 Rollback commands (--skip-paa; ROLLBACK.md not written yet)
[PASS] #agent-door Agent door rungs A/B + paid 402 pins + mirrors + takedown of own QA family (27/27 subchecks)
[PASS] #peer-seal Peer read-only quote/cashout safety + seal signature/owner refusals
Summary: PASS=5 FAIL=0 SKIPPED=7 — FAIL=0 on every check/subcheck that can run remotely.
```
JSON receipts saved at `/shared/hack-2026-12-26/receipts/qa-l5-local-main-8290051f.json` and `/shared/hack-2026-12-26/receipts/qa-l5-rehearsal-remote-2026-12-26.json`.

## 4 · Leftover `qatest` records on rehearsal KV (`FAMILIES_TEST`)

All test slugs used random `qatest` prefixes (checked with `SLUG_RE` and `!slugBlocked`), never colliding with real user slugs:
- **Born and then deliberately taken down by QA** (page now returns **410**, `family.json` 404, slug `state: 'blocked'` — these leave permanent `block:<slug>` tombstones in `FAMILIES_TEST` because `blockFamily` has no TTL):
  `qatest-20e7e41ba4`, `qatest-36ac3bdf89`, `qatest-684a6aefcc`, `qatest-9537960e47`, `qatest-d5d645fad6`, `qatest-da62f0212d`, `qatest-ec701074bc`, `qatest-f5bee04e9f` (and QA-run slugs after this doc update also taken down → 410).
- **Never born on server**: all `pin_to`/`pin_amount`/`validity_window`/`not_yet_valid`/`pin_nonce` refusal slugs (only short-lived `hold:<slug>` keys with TTL ≤ 660 s, which expire automatically), all `qatest-paid-*` unpaid 402 slugs (only 600 s `paid-hold` keys that self-expire; `family.json` verified 404), and header-conflict `qatest-*` slugs (400 before hold).
- `--no-takedown` flag skips takedown cleanup if conductor prefers (then `takedown-410` subcheck is `SKIPPED`, not `PASS`).

## 5 · Harness bugs found & fixed during self-testing (honest record)
1. Initial `looksLikeStep2` matched static pre-sign text present outside `#step-2` → now checks `#step-2` visibility / `main[data-step]` first.
2. Free-path wait loop checked `#saved-check` `count() > 0` (present in hidden static HTML) → race; now waits for `#saved-check` **visible** AND `#recovery-code` text populated.
3. Inline wrapping `<a>` `getBoundingClientRect()` union box overlapped `<span>` rect on non-overlapping lines → now uses per-line `Range.getClientRects()` and evaluates overlap **per rect pair** (never combining maxW and maxH from different pairs).
4. `report.text` contains `claim_url` (with `#v=` fragment meant for the human's browser) → `stripUrlFragments` strips `#…` fragments before asserting values absence (HTTP never receives fragments).
5. Claim token 64-hex appears in wrangler CLI's own `[wrangler:info] GET /claim/<token>` access line → `hexCanaries` bare-substring check scoped to Worker non-CLI lines, while CLI lines still forbid `0x` addresses, `0x` hashes, signatures, and non-loopback IPs.
6. Shared slug across 7 sequential pin cases hit `slug_taken` once on rehearsal (cross-isolate KV hold cache timing after delete) → each pin case now uses its own fresh slug + fresh bind. Advisory for L2: §4d says `deleteHold` on `!res.ok`; users retrying the exact same slug immediately after a refusal on Cloudflare KV should be aware of KV read-cache lag (in-isolate `hold` map handles same-isolate retries).

## 6 · Honest REAL vs NEXT

**REAL and proven by this harness now**:
- Served `/health` pins, all pre-settle pin refusals with zero facilitator calls (local & remote), domain-separated wrong-chain/wrong-asset signature refusal.
- Local on-anvil-fork real EIP-3009 settlement with real `Transfer` logs and balance deltas, KV nonce & slug replay refusal before `/settle`, on-chain nonce replay revert, facilitator 500 / `success:false` fail-closed, on-chain ground-truth refusal when facilitator lies with a real mismatched tx hash.
- Real plain USDC fork transfer birth + reverted-tx refusal + global tx-hash replay refusal (`replay_tx`).
- Real Chromium and WebKit (WebKit 26.4, iPhone 14 profile) unfunded EIP-3009 signature flow → exact plain message `"Not enough USDC on Base — nothing left your wallet."`, zero `"Load failed"`, zero `/settle` calls.
- Kill switch `FAMILY_PAUSED=1` birth refusal + free `$0` browser zip flow with `#saved-check` gating, recovery key visibility, zero seed/recovery/plaintext-values in zip, separate owner key file — both while paused and unpaused.
- Clean Worker logs (`{route, ok, reason}` only), pre-sign disclosure, layout/no-covered-text/44px/i18n/privacy checks on 3 browser/viewport profiles, full agent-door rungs A/B + paid 402 + mirrors + takedown 410, peer quote/cashout safety, seal signature/owner refusals.

**NEXT / NOT YET PROVEN by L5 at time of writing (requires conductor's later runs)**:
- Full release mode all-10-PASS run without `--skip-paa` (needs PAʻA `GO` sign-off file for #9 and `ROLLBACK.md` with previous version id for #10 — neither existed at time of run).
- §F #4 unfunded throwaway EIP-3009 against the real PayAI facilitator on the live rehearsal URL (by default skipped on remote per INTERFACES §11; run by conductor with `--allow-remote-unfunded` — 0-USDC throwaway key, cannot pay) and `wrangler tail` log inspection on rehearsal during steps 2–6 by conductor.
- Re-run after each new merge wave (especially L4 Peer live rates — `/api/peer/quote` currently verified for honest shape/never-invented, not rate freshness) and after PAʻA/MALI fixes.
- Conductor runs `run-f.mjs` directly on merged `main` worktree (our local runs used `git archive main` into `/tmp` so we never touched conductor's worktree — behavior identical, but conductor should confirm on their worktree).
