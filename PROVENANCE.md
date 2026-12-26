<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# PROVENANCE — in-window build record

- **Event window start (per Devfolio schedule read 15 Dec):** Sat 26 Dec 2026 08:00 BKK = `2026-12-26T01:00:00Z`.
- **Why the build started after 08:00:** our house's Claude subscription lane was disabled by the provider/organisation between 25 Dec 14:33Z and 26 Dec 04:11Z; Shaka opened the Taurus lane on `openrouter/moonshotai/kimi-k3.2-flash` at `2026-12-26T04:11:00Z`.
- **Repository `shakaleikaumaka/myagentfamily-live` created by GitHub API (EMPTY, `auto_init: false`):** `2026-12-26T04:20:37Z` (11:20:37 BKK — inside the window).
- **Cloudflare KV `FAMILIES` created:** `2026-12-26T04:2xZ` (dedicated namespace for this sprint, id in `wrangler.jsonc`).
- **Old site archived before any route change:** git mirror `/shared/archive/myagentfamily-v1-2026-12-26.git` cloned at 04:20Z; `keep.py before` receipts in house archive.
- **Commit rule:** small commits by named lanes, never squashed, never force-pushed. Merge log below is appended by the conductor at each merge to `main`.

## Merge & proof log (filled in-window)
- Commit #1 `e5e8988af3b2a7c7dceff533a5cc5199f0bf1d6b` — `2026-12-26T04:22:18Z` (11:22:18 BKK) — fresh in-window skeleton, `plan.config.json` ($12 once, osoartist.eth), shared canonical validation/hashes, router + lane stubs, `PRIOR-WORK.md`.
- Commit #2 `55fcb13` — `2026-12-26T04:24Z` — canonical `ed25519:` owner_pub encoding + WebCrypto verify + plain-transfer/claim message formats.
- Commit #3 `455aa0d` — `2026-12-26T04:25Z` — deterministic `OCP1` capsule pack (`packCapsuleFiles`) so all three storage homes hash identical bytes + `package-lock.json` (npm install completed 04:23Z).
- Archive-before-update receipt: `keep.py before` at `2026-12-26T04:2xZ` — 4 old pages captured locally + 4 Wayback snapshots, 0 failed (house log `/shared/hack-2026-12-26/receipts/keep-before.log`).
- Build lanes L1, L2, L3, L4, L5, L7, L8, L9, L10 dispatched on branches at `~2026-12-26T04:32Z` (11:32 BKK). Conductor merge waves appended below as they land.

## Production release record (26 Dec 2026)
- Commit of served Worker code: **`41e37eba066b8a44573cdcea94a135243c692a7b`** (docs commits after this do not alter Worker code).
- **PAʻA 🛡️ security gate (stand-in reviewer on Kimi K3.2 Flash, PAʻA mandate — labelled honestly):** round 1 found 19 findings (incl. plain-transfer hijack blocker, L7 paid double-settle/overwrite races) → all patched → round 2 verified 17 closed and isolated one remaining claim-hold lifecycle bug (PA-02b) → PA-02b patched (`b44060b`) → independent PAʻA final sign-off on `b44060b`: **`VERDICT: GO` · `PAID-ROUTE VERDICT: GO` · `FREE-PATH VERDICT: GO`** (228/228 unit tests, 23/23 adversarial R2 probes; bounded supervised launch scope: `plain-transfer` off, Suby env unset on production). Receipt in repo at `docs/security/PAʻA-SECURITY-SIGNOFF.md`.
- **§F release gate (L5 harness, real Anvil Base fork + real on-chain EIP-3009 + Chromium & WebKit):** **10/10 PASS, 0 FAIL, 0 SKIPPED** (+ agent-door & peer-seal suites = 12/12 PASS, exit code 0) — `receipts/QA-RELEASE-GATE-SUMMARY.json`.
- Pre-route production Worker deploy (no custom route, workers.dev first): version `23d3d1c8-1d8e-412c-bce5-843f31619679` — pins verified (`pay_to` osoartist.eth, `price_units` `12000000`, `chain_id` 8453, `plain_enabled` false).
- **Route ON (`myagentfamily.com/*` + `www.myagentfamily.com/*` via Worker route, no DNS change):** executed at **~`2026-12-26T05:59Z`–`06:00Z` UTC (12:59–13:00 BKK)** by gated `route-on.mjs` after `keep.py before` and tests; Worker Version ID **`e82d377f-9665-42a9-8abc-1908b4d81775`**; routes IDs `a8b2147781de42e1a7a6d52538397413` (apex) and `0f644b6357d04b32ba82e324236ca230` (`www`). Live verification passed, `keep.py after` run.
- Post-route external live check: Chromium + WebKit iPhone 14 free path on `https://myagentfamily.com/new` built and downloaded 38-file door zip with zero private/recovery key bytes inside, zero external third-party API calls from browser, zero page errors, and **production `born_count` remained `0` before and after** (production KV left clean for real families / Shaka's first $12 birth). One-line rollback: `node /workspace/sprint-2026-12-26/route-off.mjs` (house rollback runbook `receipts/ROLLBACK.md`).
- Merge history note: built by conductor sysadmin run `161f07f8` merging lane branches `lane/l1-shell`, `lane/l2-worker`, `lane/l3-kit`, `lane/l4-peer`, `lane/l5-qa`, `lane/l7-agent-door`, `lane/l8-triangle`, `lane/l9-peps`, `lane/l10-4c` (template subset only; private 4C sheet kept outside public repo), `lane/l11-kleros`, `lane/l12-suby`, `lane/l13-peps-live` and `lane/paa-fixes` — small commits preserved in git log, never squashed.
