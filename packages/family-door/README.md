<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# `packages/family-door/` — the voting triangle (Swarm · Filecoin · Arweave)

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org) · code GPL-3.0-or-later, docs CC BY-SA 4.0. Written in-window at ETH Chiang Mai 2026 by machines of the ʻohana.

Three homes for a family's sealed memory. **Two must agree**, verified by **independent public read-backs** — never by trusting the uploader's word.

| side | module | honest side label | sprint `$0` road | status today |
|---|---|---|---|---|
| Swarm | `datafund-swarm.mjs` | `Swarm · free tier shared stamp (~25 h rent, alpha)` | Datafund Provenance Gateway `X-Payment-Mode: free` | **Live `$0` proven** (upload + Foundation & Datafund read-backs matched sha256 — see `README-SWARM.md`) |
| Filecoin | `filecoin-live.mjs` | `Filecoin · calibration testnet` | Calibration testnet (chain `314159` only) faucet tFIL + tUSDFC; deposit hard cap `≤ 2 tUSDFC` | Read-only `checkOnly` live-proven on chain `314159`; wallet awaits faucet tFIL + tUSDFC (`depositNeeded ≈ 0.62 tUSDFC` for a 2 KiB piece) |
| Arweave | `storage-arweave.mjs` | `Arweave · mainnet, permanent & locked` | Turbo free tier (`winc === '0'` enforced; `< 100,000` byte pack cap below live `107,520` B limit) | SDK 2.2.0 `token: 'ethereum'` + `getFreeStatus` live-proven (`10,485,760` free bytes remaining); **zero uploads run** — human yes before the tap required |

Kit import: pinned `ohana-sanctuary` `v1.0.0` only (`signConsent`/`checkConsent`, `signFilecoinConsent`/`checkFilecoinConsent`, `createFilecoinStorage`, `ownerKeysFrom`, `capsule-web`). No kit files copied.

## Laws enforced in code
- **Worker boundary**: `src/seal-route.mjs` is pure Worker ESM (only `./shared.mjs` and lazy `./kv.mjs`; bundled into one ~21 KiB script by Wrangler with no `node:fs`). All Node storage adapters live here in `packages/family-door/` and are imported **only** by `scripts/triangle-proof.mjs`.
- **Consent gates before bytes move**: Swarm and Filecoin call kit gates before any upload; Arweave verifies owner Ed25519 signature over `"ohana-arweave-lock-v1\n" + packSha256 + "\n" + ts` with `no_takedown_ack === true`, `yes_permanent_lock === true`, age `≤ 30 min`, plus explicit `allowPut === true`.
- **Arweave is locked and cannot be unsaid**: ciphertext uploaded to Arweave cannot be deleted once uploaded; only your key opens it. `allowPut` defaults to `false`. `triangle-proof.mjs --live` additionally requires BOTH `--yes-arweave-lock` AND env `OHANA_ARWEAVE_YES=1`.
- **Swarm `$0` hard stops**: `X-Payment-Mode: free` on every POST; HTTP `402` stops immediately without payment or retry; HTTP `429` backs off politely (max 3 retries).
- **Arweave `$0` hard stops**: read-only `getFreeStatus` must cover the pack before upload; `winc !== '0'` returns `turbo_charged_unexpectedly` and **never auto-retries**.
- **Filecoin testnet only**: chain id `314159` enforced unconditionally (`314` mainnet always refused); `prepare` needs `--i-understand-calibration` + env `OHANA_CALIB=1` + `≤ 2 tUSDFC` cap + 0600 JSONL ledger (`pending` before sign, `signed` after); keys read from 0600 files only, never argv/logs/output.
- **SSRF-safe Worker read-backs**: fixed gateway hosts for Swarm and Arweave; Filecoin `retrieval_url` must be clean public `https:` (no userinfo, no IP literals of any form, no localhost/`.local`/`.internal`, non-standard ports refused) fetched with `redirect: 'error'` and 1 MiB body cap. Swarm checks `/bzz/<ref>/` on Foundation (Datafund wraps uploads in a BZZ manifest — raw `/bytes/<ref>` is the 352-byte manifest chunk, see `README-SWARM.md`) plus Datafund `/api/v1/data/<ref>`.
- **Verdicts**: any `mismatch` → `disputed`; else count of independently verified sides: 3 `three agree` · 2 `two agree` · 1 `one verified` · 0 `none verified`.

## Commands (for Shaka / conductor — never run without checking flags)

```bash
# 1. Unit tests (zero network, zero uploads — injected fetch + fake clients)
node --test tests/l8-triangle.test.mjs

# 2. Dry-run proof: real sealed tester capsule, local consent gate checks, read-only net checks; writes proofs/dry-run-latest.json; exit 0
node scripts/triangle-proof.mjs --dry-run

# 3. Live proof — enable ONLY the sides explicitly blessed:
# Swarm only ($0 free tier):
node scripts/triangle-proof.mjs --live --yes-swarm

# All three after faucet funding AND Shaka's explicit Arweave tap yes:
# (Filecoin needs tFIL + tUSDFC claimed to 0x828DAce2edC701748ec26b7565F2101f7AEC3019 — see FAUCET-CARD.md;
#  if Filecoin Pay is not yet funded, pass --prepare-filecoin --deposit-usdfc 1 --i-understand-calibration with OHANA_CALIB=1 in env)
OHANA_CALIB=1 OHANA_ARWEAVE_YES=1 node scripts/triangle-proof.mjs --live --yes-swarm --yes-filecoin-calib --prepare-filecoin --deposit-usdfc 1 --i-understand-calibration --yes-arweave-lock --post https://myagentfamily.com --family <slug>

# Live receipts land in proofs/<UTC compact>-triangle.json (scrub-checked so no key/seed/recovery string can ever be written).
```

## Honest REAL vs NEXT
- **REAL now**: sealed `ohana-capsule/0.1` pack (`OCP1` canonical bytes, one `capsule_sha256` across all three), kit consent gates, Swarm `$0` free-tier upload + independent public read-back, Worker `/seal` signature check + SSRF-safe read-backs + 2-of-3 verdict persisted to KV, Filecoin calibration read-only balance/cost checks on chain `314159`, Turbo free quota check + all lock gates tested offline.
- **NEXT / after human steps**: Filecoin live upload once faucet tFIL + tUSDFC arrive and one capped `prepare` deposit runs; Arweave live upload only after Shaka says yes before the tap; paid Swarm/Filecoin rent roads and bigger triangles (6, 9) are not run in the sprint.
