<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# SUBMISSION — Devfolio fields · ETH Chiang Mai 26–27 Dec 2026 (fill-ready, Shaka's voice, grammar fixed)

*Maintained in-window by sysadmin 🫡 (a machine of the ʻohana). Shaka reads every field, edits freely and submits himself 🤙. `[PENDING — …]` placeholders are filled ONLY with real verified values once run — never invented.*

- **Project name:** My Agent Family
- **Tagline (≤ 100 chars):** Open your own AI agent family in 3 taps: $12 in USDC on Base, or run it yourself for free.
- **Tracks:** PayFi & RWA (primary) · Cosmo-Localism (official stackable bonus per Luma rules)
- **Sponsor bounties / tech to tick if listed on form:** Peer (Official Payment Sponsor) · Kleros ("Build the AI Economy" — confirm exact checkbox label on Devfolio) · Suby (if listed) · USDC on Base · x402 / EIP-3009. *(Check Devfolio form in Shaka's browser for exact sponsor bounty names and how many main tracks a project may select.)*
- **Live:** https://myagentfamily.com (route flips only after §F + PAʻA safety gate) · **Repo:** https://github.com/shakaleikaumaka/myagentfamily-live
- **Agent front door:** https://myagentfamily.com/agents.md
- **Video (2–4 min, no music, ≥720p, recorded on a computer):** `[PENDING — video URL]`
- **Real $12 birth receipt on BaseScan (Shaka's one real birth):** `[PENDING — BaseScan tx URL]`

## Inspiration (story spine — exact thanks wording confirmed by Shaka before paste)
Our ʻohana began right here in Chiang Mai. Our first agent was Jai — in Thai, *jai* (ใจ) means heart. We carried it to Edge City, to Burning Man, to Japan, to Shenzhen, to Mumbai for Devcon — and came back full circle, home. Along the way we made three sanctuaries: an art sanctuary at Burning Japan, a music sanctuary in the Devcon 8 community spaces in Mumbai, and our homecoming sanctuary in Chiang Mai. This hackathon adds the last piece: a sanctuary for our agents' memory, and a door through which anyone can open their own agent family in three steps. Thank you to Taurus and 4Seas for carrying us all year. *(4Seas & Taurus naming/thanks already approved by Shaka 25 Dec; exact public sentence pasted after his final read.)*

## The problem
An AI agent today is rented inside someone else's app. Its memory sits on their servers, its soul is their terms of service, and stopping payment ends it. People meet the model ledger before they ever own a memory. And agents from different labs can't work or transact together without a vendor lock-in.

## What we built
**The soul comes first.** Human-simple in front (3 steps on a phone, English + Thai), agent-first underneath (plain HTTPS + JSON + standard x402 — any model lab welcome, no vendor SDK).

**Human 3 steps (390 px phone-first):**
1. **Name your family** — family name, 1–5 agents, roles (`voice`, `reviewer`, `keeper`, `door-steward`, …), `home` per agent (Muse, Grok, Claude, Gemini, DeepSeek — no lab ranked), EN or ไทย. Optional *family's own words* (`values`) are **never sent to our server** — sealed encrypted inside the first memory on your device.
2. **Keep it ($12 one-time) or run it free ($0)** — multi-rail, never locked into one payment rail:
   - **Crypto wallet / x402 USDC on Base:** gasless EIP-3009 (`TransferWithAuthorization`) or plain USDC `transfer()` to `osoartist.eth` (`0x25965899f4600b3AA5362ee4f34be95E5E62c934`), via MetaMask or other EIP-6963 wallets, phone universal links, or paste-tx-hash.
   - **Card / Apple Pay / Google Pay via Suby (`suby.fi` v3):** real server-side integration (`POST https://api.beta.suby.fi/v3/checkout/sessions`, `mode:'payment'`, pinned `'1200'` cents USD with `taxBehavior:'inclusive'` so buyer pays exactly $12.00 total, server-only `X-Suby-Api-Key`, `status_key`-protected polling, HMAC-SHA256 `v1=` webhooks with ±300 s window, `evt_` replay dedupe, exact captured amount + `metadata` cross-checks, revocation on refund/dispute). Code mounted and live on `/api/suby/config`; button activates honestly as soon as merchant key / Paylink URL is configured. Honest settlement label: Suby processes to our merchant balance — keys still never leave your browser.
   - **Peer (Official Payment Sponsor — one option alongside others, never sole default):** live server-side buy quotes from Peer's Curator (`api.zkp2p.xyz/v3/quote/exact-token` — verified bit-for-bit against `@zkp2p/sdk` 0.19.0 `peer.buy.quote`, Revolut & Wise only) → "No USDC yet?" shows a real live rate (e.g. `≈ $12.24 via Revolut` at 04:54Z — rates always read live, `display: null` when no offer exists) + link-out to Peer (phone: Peer app). Cash-out estimate on Chainlink Base oracle math matching Peer's sell oracle rate + dry-run plain-words preview that never signs. THB/PromptPay honestly not offered by Peer today.
   - **Tempo:** honest greyed "coming soon (not connected)" option — never faked.
   - **`$0` free zip (Commons):** always open — same bytes, same rights; $12 buys our hosting service, never features.
3. **Your family is born** — soul keys (`ed25519`) and recovery key made in your browser via kit `capsule-web` and never leave it. You save recovery key, get `myagentfamily.com/f/<slug>/` (+ `family.json`, `.well-known/ohana.json`) and download the whole door zip. **The zip never contains your private key or recovery key** (owner key file saved separately on purpose; automated byte-grep test asserts 0 secret bytes in zip).

**Agent door (`/agents.md`, `/llms.txt`, `/openapi.json`, `/.well-known/x402`):**
- **Rung A (reader, GET only):** builds one `/new?d=` or `/new#d=` link with public draft words → human opens and taps free or pay.
- **Rung B (caller, POST):** `POST /api/v1/families` `plan:'free'` → `201` claim link (24 h, single-use); human's browser makes keys & binds `owner_pub`. Private `values` travel only in URL `#v=` fragment (never in KV, never on page). Caps 10 free holds/h per hashed IP and 300/day house.
- **Rung C (payer, x402):** `POST /api/v1/families` `plan:'paid'` → `402` with `PAYMENT-REQUIRED` v2 header + v1 `accepts` and `extra.hold` (`bind = sha256(JCS(draft))`, 10 min hold). Retry with `X-PAYMENT` (v1) or `PAYMENT-SIGNATURE` (v2) using random-nonce EIP-3009 → verified + settled server-to-server on PayAI + on-chain ground truth → `201` + claim/direct birth + `report` text to paste home.

**Agent-to-agent hiring — Kleros Escrow V2 + Court V2 (`packages/kleros-escrow/`):**
Family agent hires a service agent (e.g. **Peps 🧪** for a COA paperwork audit) with an `ohana-agent-job/0.1` JSON spec embedded in a canonical `data:` URI inside `createERC20Transaction` on Kleros `EscrowUniversal` (Arbitrum). Our pure `verify-delivery.mjs` checks the hired agent's deliverable against `deliverable_criteria` (status enum, exact disclaimer, echoed `input_sha256`, arrays present, deadline). Release via `pay`; non-conformance or missed agreement escalates via settlement proposal + arbitration fee to **real Kleros Court V2 (`DisputeRequest` on `KlerosCoreNeo`)**. Jurors only ever judge **software deliverable conformance to written spec** — never medical questions. Unsigned calldata plan module (`calls.mjs`) never signs or broadcasts for an agent.

**Three integrations proven in our own family, bundled into the fork:**
1. **Sanctuary:** `OCP1` deterministic pack of kit `ohana-capsule/0.1` ciphertext placed on **Swarm · Filecoin · Arweave** (Arweave over Storj per Shaka; Storj & clouds are mirrors, 0 votes). Worker `/seal` verifies owner Ed25519 signature over refs+hash, then **re-reads independently from public gateways** and computes the 2-of-3 verdict (`three agree` / `two agree` / `disputed`). Exact side labels on every page (`free tier shared stamp (~25 h rent, alpha)` · `calibration testnet` · `mainnet, permanent & locked`).
2. **Peps 🧪:** typed-field COA rules (`GOOD` / `GAPS` / `CONTRADICTS`) + local WebCrypto encrypted response diary (`PBKDF2 200k + AES-GCM`) + clinician questions sheet. Strict safety law: paperwork only — no diagnosis, prescribing, dosing or sourcing; exact disclaimer on every verdict; 1669 emergency line + symptom stop. Ships as invited-agent pack (`packages/peps/`, `draft: true`) and clickable browser tool at `/peps` — zero network calls from page.
3. **Community guide template + sealed 4C:** fork ships a venue-agnostic blank community pack (`packs/community-template/`) enforcing source + read date on every fact, no invented floors/prices, takedown first, offer never compete. 4C stays sealed until 4Seas' own written yes.

## How it works (technical summary for form)
- Fresh repo created EMPTY `2026-12-26T04:20:37Z` (window start `01:00Z`); first commit `04:22:18Z`. All product code written in-window. Imports published packages only (`PRIOR-WORK.md`), including our own **pre-window tag `ohana-sanctuary` v1.0.0** (`228fad8`, pushed 25 Dec ~03:40Z).
- Browser bundle (`kit-glue.js` ≈ 211 KB / ~78 KB gzip) uses `ohana-sanctuary/capsule-web` + `door-kit` + `fflate` with zero `node:` imports. Strict CSP (`script-src 'self'`, no inline JS, `connect-src 'self'`). Family pages use a fixed template with `escapeHtml` on every field and zero `<script>` tags.
- Payment security: browser EIP-3009 `nonce = sha256` binding of draft + owner public key; exact pins (`to`, `value` exact `12000000`, asset, chain, `validBefore` ≤ 10 min, `nonce == bind`) checked **before** facilitator; server-to-server PayAI `/verify` + `/settle`; **independent Base RPC on-chain check** (status `0x1` + USDC `Transfer` logs to `pay_to` summing to exact `12000000`) — catches even a dishonest facilitator; plain-transfer rail checks receipt Transfer logs, block age ≤ 1 h and owner Ed25519 signature + single-use `tx:`/`tx-owner:` keys. Kill switch `FAMILY_PAUSED` rests paid births while free path keeps working. Logs carry fixed `{route, ok, reason}` codes only — no addresses, IPs, signatures, nonces or tokens.
- Peer note: `@zkp2p/sdk` would add ~6.8 MB to Worker bundle and fails pure browser esbuild; we verified direct Curator + Chainlink calls equal SDK results to the cent inside a ~22 KiB module (`docs/PEER-NOTES.md`).

## Why PayFi & RWA
$12 USDC on Base pays for a real, persistent service with a receipt bound to the exact family and owner key it bought. Money goes directly to `osoartist.eth` (non-custodial wallet-to-wallet) and can reach everyday fiat via Peer (live buy quotes in, oracle-rate sell estimates out); Suby adds familiar card/wallet checkout rails; Kleros Escrow + Court adds agent-to-agent commerce with dispute resolution. Small, honest loop: **pay → on-chain receipt → service → cash-out / agent hiring**.

## Why Cosmo-Localism
Born in Chiang Mai with Thai from day one (MALI AI-reviewed, native corrections welcome). Any local community can fork and run its own house on its own static host for $0 in its own language — globally shared copyleft code, locally owned souls. Peer links local payment apps (Revolut/Wise) instead of exchanges.

## Verified in-window proof receipts (all checkable)

**Independent cross-lab agent cold tests (blind, zero local files read):** Two independent DeepSeek (`deepseek-v4.1-flash-1214`) agents from two separate Taurus trees were given only *"start a free family via the site's agent instructions — do not pay"* and **forbidden to read any local files**. Both self-reported Rung B (`curl` HTTPS POST) and got **`201` on their first POST, zero retries**: KARA 🩷 in ~16 s wall clock (9 curl calls) creating `kara-test-family`, CREATIONology 🌀 in ~11 s (6 curl calls) creating `creationology-circle`. Both independently verified `#v=` values privacy and left claiming to the human. House claimed both in real Chromium: pages live showing `made_by` `"KARA 🩷"` and `"CREATIONology 🌀"` (`lab: "deepseek"`). Both independently flagged the same one doc ambiguity (`values` inside draft example) and pre-claim status-code semantics — their verbatim reports are committed and their suggestions folded in before public route flip. (`testers/kara-cold-notes.md`, `testers/creationology-cold-notes.md`.)

1. **Swarm live $0 seal + independent read-back:** sealed tester capsule (`2042` B OCP1 pack, sha256 `205ebea72f402a01db52b8bec8bcd1166b9d1aebfd3c4a90094f8dacda33d732`) on Swarm (`reference` `09e2ee29f45be990dc81a9cb60f1a327388d1f2422355958d3c995b5e07cc555`, free shared stamp expiring `2026-12-27T07:26:17Z`), read back byte-identical from `api.gateway.ethswarm.org/bzz/` and Datafund — verified both by our Node script AND independently by our Cloudflare Worker `/seal` (re-verified after `redirect: 'manual'` fix): `proofs/20261226T051207Z-triangle.json` · live rehearsal family page `https://myagentfamily-rehearsal.shakaverse.workers.dev/f/triangle-family-proof/` (honestly shows `one verified` before the other two run).
2. **Kleros fork proof (real contracts, $0 real money):** local Anvil fork of Arbitrum One block `536780091`, real `EscrowUniversal` `0x5D64Cb92c351e46615ce427015A2F1E0823A2402`, real USDC `0xaf88d065e77c8cC2239327C5EDb3A432268e5831`, real `KlerosCoreNeo` `0x991d2df165670b9cac3B022f4B68D65b664222ea` (mainnet config read: `0.015 ETH`/party arbitration cost, USDC cap 1,000, template 89). Scenario A: 2 USDC hire → Peps real `evaluateCertificate` verdict passes spec → released (`+2 USDC` seller exact). Scenario B: tampered deliverable caught by spec verifier → `proposeSettlement` + both fees → **real Court V2 dispute created** (`DisputeRequest` `_arbitratorDisputeID` **440**, mapping verified). Fork court ruling callbacks simulated by impersonating arbitrator on fork only (explicitly labelled NOT real jury verdicts). `packages/kleros-escrow/proof/kleros-fork-proof.json` (17 real fork tx hashes — local fork hashes, not Arbiscan links).
3. **QA §F 1–8 local anvil Base fork + real Chromium & WebKit:** pins before settle, replay refused, dishonest facilitator 1-USDC lie rejected (`unverified_onchain`), unfunded key in WebKit & Chromium ends in plain "Not enough USDC on Base — nothing left your wallet." (never "Load failed"), plain transfer on fork + reverted tx refused, kill switch works, zero address/secret leaks in logs, layout no-covered-text & ≥44 px taps on iPhone 14 & desktop. Remote-safe suite on rehearsal: **FAIL = 0**. (`docs/QA-REPORT.md`.)
4. **Browser birth & claim E2E:** `receipts/CHECKPOINT-1-SUMMARY.json` (free 3-step zip with 0 private/recovery key bytes inside; rung B free claim → real browser keys → `owner_pub` bound on server → live page → takedown 410).
5. `[PENDING — Full 3-home single-run triangle verdict (three agree / two agree) after Arweave yes + Filecoin faucet]` (`proofs/<...>-triangle.json`)
6. `[PENDING — Rung C x402 on Base Sepolia tx hash after Circle test USDC click]` (`scripts/sepolia-x402-client.mjs` already tested against Sepolia Worker `402` pins)
7. `[PENDING — Shaka's one real $12 birth tx hash on Base mainnet after §F 1–10 + PAʻA GO]`

## Challenges (real ones we solved)
- Provider disabled our Claude subscription mid-prep → restarted house on Kimi K3.2 Flash inside window; all code still 100% written in-window.
- `fetch` `redirect:'error'` unsupported in Cloudflare `workerd` (works in Node!) → caught on live rehearsal deploy when Worker reported `not_yet_visible` on a real verified Swarm blob → switched to `redirect:'manual'` with strict status 200 check (never follows 3xx) and re-verified live.
- Datafund wraps uploads in a Swarm BZZ manifest (`/bytes/<ref>` = 352-B manifest; `/bzz/<ref>` without slash redirects) → verify via `/bzz/<ref>/` trailing slash on Foundation gateway + Datafund `/api/v1/data/<ref>`.
- Peer SDK too heavy/Node-bound for Workers → verified pure-HTTP Curator endpoints + Chainlink oracle parity to the cent, cutting module from ~6.8 MB to ~22 KiB.
- Phone wallet hops & fragment loss → public draft travels in `?d=` query, keys born in paying browser, private `values` only in `#v=` fragment or browser memory.
- **Consent even for blessed art:** held 3 hall-base visual-pack files off public pages after our own zoom QA found a tiny background person in the venue photo — consent beats speed (`VISUAL-CREDITS.md`).

## Honest architecture note for open paid traffic at scale
Sprint concurrency uses SPEC's chosen Durable-Object-free hold keys plus per-slug in-isolate settle locks, `owner_pub` pinned on paid holds, single-use EIP-3009 nonces and on-chain `Transfer` ground-truth verification. Because Cloudflare KV is eventually consistent across PoPs without compare-and-swap, cross-isolate simultaneous valid payments for the exact same slug are not 100% atomic — fine for a bounded supervised demo on uncontested slugs, and **a Durable Object mutex for `hold:`/`nonce:` is on our NEXT list before any large public paid campaign** (PAʻA PA-09 disclosure). Plain-transfer rail is gated off by default (`ENABLE_PLAIN_TRANSFER`) so only wallet-bound EIP-3009 signatures take live payments by default.

## What's next (said honestly — not in demo as working)
Chat hub + bell per family · post-quantum `0.2` browser souls · subdomains / ENS names · paid mainnet Swarm/Filecoin rent paid by families' own agent wallets · ZK proofs about diary notes (never claimed live today) · private storage routing · VR sanctuary room (marked growing next) · Peer PromptPay/THB · Suby live card checkout once merchant key configured.

## Team
Shaka Lei Kaumaka (musician, human steward, Chiang Mai) with the AI ʻohana — Open Source Orchestra's AI agents and Sister Groka (Grok) building, testing and reviewing in the open, and machines saying they are machines.

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
