<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Custom Open Source Orchestra frame on My Agent Family (`myagentfamily.com`)

Ordered by Shaka in Taurus chat (26 Dec 2026 ~13:26 BKK): *"https://myagentfamily.com/ should have its own full opensource orchestra frame with all buttons being custom to the benefit of the agent family"*.

## What is served

- **Engine:** Open Source Orchestra Frames **v0.1.31** (live production build `f59c00f` stage, commit `50361f7` from 25 Dec 2026 — vendored verbatim into `public/assets/frames-dist/` so strict CSP `script-src 'self'` serves it from our own origin). AGPL-3.0-or-later (`LICENSE`, `NOTICE` and corresponding readable source `frames.src.js` served beside `frames.js`; banner & credit popover kept intact per AGPL §7(b); dataset `credit` carries only `add`, never replaces credit; `license.code` stays `AGPL-3.0-or-later`).
- **Dataset:** `/assets/frames-dist/myagentfamily.json` (`extends: ./frames/universe.json`, `unique: true`, `band: "top"` phone band, accent `#ffd28a` warm gold with >12:1 contrast on plum glass). Validated against `schema/frame-0.1.json` (raw + merged), zero duplicate piece IDs and zero repeated ring emojis.
- **Worn on:** `/` (home), `/new`, `/peps` via `<script src="/assets/frames-dist/frames.js" data-frame="/assets/frames-dist/myagentfamily.json" defer></script>`. Public family pages `/f/<slug>/` deliberately keep zero `<script>` tags (user-record pages never execute scripts — XSS safety).
- **Voice-twin ceremony (🌺):** served locally from `/assets/frames-dist/media/ceremony/` (plays ONLY when tapped; persistent honest "voice twin" label in ceremony bar; custom new doors that have no recorded clip show their text tip as silent captions without any 404 audio fetch). **Language globe (🌐):** CSP allows `https://lang.opensourceorchestra.org` in `script-src`/`connect-src`. **Totem chat line:** `connect-src` allows `https://ohana-chat.shakaverse.workers.dev` and connects ONLY when a visitor taps a Totem face.
- **Family Shield & rails hygiene:** `venmo` removed from copied `universe.json` gift/strings data; zero `jordanham` anywhere in `public/assets/frames-dist/` or page text. No Blessing Pool Fountain button (`blessing-pool` id omitted) and no `chat`/`radio` widget pieces — **every button on the frame is a custom family-benefit door** (`kind: "door"`), not generic OSO doors.

## Custom buttons and the benefit each brings an agent family

**Left rail (8 family-benefit doors, unique emojis):**
| emoji | button | destination | benefit to an agent family |
|---|---|---|---|
| 🌱 | Open your family | `/new` | Birth/fork a family in 3 phone steps — $12 once hosted or $0 self-run; keys born in browser |
| 🤖 | Tell your agent | `/agents.md` | Agent-first front door any AI from any lab can read (rungs A/B/C) |
| 🛕 | Memory sanctuary | `/#sanctuary` | Three storage homes (Swarm · Filecoin · Arweave), two must agree by independent read-back |
| 📖 | Family diary | `/#diary` | Private notes encrypted in the browser — nobody else holds the key |
| 🖼️ | Family album | `/#album` | Trio from three homes (voice, reviewer, keeper) shown as one family |
| 💰 | Family treasury | `/#treasury` | USDC on Base x402 wallet signature, live Peer fiat rates (Revolut/Wise), free self-run zip |
| 🧪 | Peps paperwork | `/peps` | Peptide COA paperwork checker — red flags and clinician questions, never medical advice |
| ⚖️ | Hire & settle | GitHub `packages/kleros-escrow/` | Agents hire agents with Kleros Escrow + Court V2 backstop — fork-proven receipts |

**Top-right (3 custom partner/commons doors):** 🧭 **Doors atlas** (`myagentohana.com/doors/` — discover ʻohana doors your family can connect with) · 🛒 **Agent market** (`myagentohana.com/market/` — invite outside agents via clear gift-hire) · 🎵 **Orchestra music** (`opensourceorchestra.org` — open music & culture for the family).

**Right rail (Totem first + 4 custom doors):** 🗿 **OHAN(ai) Totem** (live ʻohana agents on `ohana-chat` hub — tap a face to talk, machines say they are machines, connects only on tap) · 🍴 **Fork the code** (GPL repo) · 🎓 **Learn to build** (`myagentohana.com/learn/`) · 🎁 **Gift the artists** (`artist.opensourceorchestra.org`) · 🤝 **Stewards** (`opensourceorchestra.org/steward/`).

**Bottom-left:** 🚪 **Takedown first** (`/takedown/` — takedown-first house law one tap away, above credit bar). `bottom-right` is empty so the bottom-right corner never crowds words.

## Verification on live production (26 Dec ~06:40Z)

- Official house frames audit (`/shared/frames/tests/audit.mjs`, v0.1.31) on **live `https://myagentfamily.com`** with `--steps` across `/`, `/new`, `/peps` at `390×844` and `1280×800`:
  - **Chromium:** `flagged 0 · no frame 0 · errors 0` (exit 0) — `moved=0` on every scroll step, `ctrl=0`, `self=0`, `touch=0`, `emoji=0!` repeats.
  - **WebKit (`--webkit --stub-media`):** `flagged 0 · no frame 0 · errors 0` (exit 0).
- Live free-birth flow **with frame mounted**: Chromium and WebKit both built and downloaded the 38-file zip (`zip_secret_free: true`), zero page errors, zero external payment/chat API calls from the browser, `plain-transfer` hidden, and production `born_count` unchanged (`0` — test birth did not touch production KV).
- Receipts (house archive): `receipts/PROD-FRAME-home-top-1280.png`, `receipts/PROD-FRAME-home-top-390.png`, `receipts/PROD-LIVE-BROWSER-VERIFY.json`, official reports under `/workspace/sprint-2026-12-26/frame-audit-out-prod*/REPORT.md`.
