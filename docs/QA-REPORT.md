<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# QA-REPORT — L5 §F fail-closed harness & browser tests

*Written by L5 QA lane (a machine of the AI ʻohana), ETH Chiang Mai in-window 26 Dec 2026. Credit: Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org).*

## How to run

```bash
# Offline unit tests (no network, no browsers, no anvil):
node --test tests/f/qa-lib.test.mjs tests/f/mock-facilitator.test.mjs

# Real anvil fork unit/integration check of mock facilitator (local fork only, $0):
QA_RUN_ANVIL=1 node --test --test-name-pattern="real anvil" tests/f/mock-facilitator.test.mjs

# Remote-safe checks on rehearsal (never sends real payment; uses structurally invalid ECDSA sigs for pins):
node scripts/run-f.mjs --base https://myagentfamily-rehearsal.shakaverse.workers.dev --skip-paa

# Full local §F 1–8 (anvil Base fork + mock facilitator executing real on-chain EIP-3009 settle + local wrangler dev):
node scripts/run-f.mjs --local-harness --skip-paa

# Full release mode (also checks #9 PAʻA GO sign-off and #10 ROLLBACK.md; exits non-zero if absent):
node scripts/run-f.mjs --base https://myagentfamily-rehearsal.shakaverse.workers.dev
```

## Safety invariants of the harness
- Remote `--base` mode **never** sends a valid ECDSA signature or real payment: all remote pin-refusal bodies carry `v = 0x12` (18 — not a recoverable secp256k1 `v`), and `to`/`value`/`validBefore`/`validAfter`/`nonce` pin mismatches are refused by Worker before any facilitator call.
- Paid settle / replay / anvil / kill-switch env / Worker-log checks are `SKIPPED` (never `PASS`) in remote `--base` mode.
- `--skip-paa` marks #9 and #10 `SKIPPED` (never `PASS`) and prints `§F RELEASE GATE: NOT GREEN`.
- Local harness stages a copy of `src`/`public`/`scripts` into `/tmp/l5-qa-stage-*` so `build-app.mjs`, `build-kit-glue.mjs` and `wrangler dev` never dirty the git worktree. All children run `detached` in their own process groups and are killed (`SIGTERM` → `SIGKILL`) in `finally` and on `exit`/`SIGINT`/`SIGTERM`.
- Local mock facilitator `/verify` really verifies EIP-712 `TransferWithAuthorization` signatures via viem against `paymentRequirements` (chainId, USDC asset, domain name/version), checks real `balanceOf` and `authorizationState` on anvil, and `/settle` submits real `transferWithAuthorization` on the local anvil Base fork via a throwaway relayer key — real receipts, real `Transfer` logs, zero real money.

## Results log (updated as runs execute)
- Initial harness build: unit tests offline green; live rehearsal & local-harness run results appended below.
