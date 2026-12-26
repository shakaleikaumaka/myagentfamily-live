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
