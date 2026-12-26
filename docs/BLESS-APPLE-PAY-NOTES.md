<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org) -->

# Agent Bless & Hire (`/bless`) — Operator & PAʻA Notes

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)

Lane `lane/agent-bless-hire` (branch of `myagentfamily-live`). Order from Shaka (27 Dec 2026 05:44:11 BKK):
> "lets have the apple pay privy rail live and ready to go as well for submition including blees hiring agents"

This document is the honest operator + PAʻA security map: what is **live today**, what turns on **automatically** when Suby secrets are set, what is **externally gated by Privy**, exact endpoints, storage keys, CSP, threat model, sandbox rehearsal procedure, and merge commands.

---

## 1. What is real today vs gated

| Rail | Status on deploy today | Why / what turns it on |
|---|---|---|
| **Base USDC wallet blessing/hire** | **LIVE** (`usdc_live: true`, badge `LIVE`, `data-live="true"`) | Wallet-to-wallet EIP-3009 signature to `osoartist.eth` (`0x25965899f4600b3AA5362ee4f34be95E5E62c934`) on Base (`8453`), USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, via `gift-rail.opensourceorchestra.org/base/{verify,settle}` + independent server-side 2-RPC on-chain `Transfer` log verification. Gasless for the signer. |
| **Apple Pay / Card via Suby** | **`connecting soon` (disabled grey button)** until BOTH `SUBY_API_KEY` and `SUBY_WEBHOOK_SECRET` are set as Worker secrets | `suby_checkout_enabled` is `true` **only** when BOTH secrets are non-empty strings. Requiring `SUBY_WEBHOOK_SECRET` too is a deliberate safety upgrade over key-only checks: we never open a checkout session whose signed `payment.succeeded` webhook we could not verify. The moment both Worker secrets exist, `/api/agent-bless/config` returns `suby_checkout_enabled: true` and the UI enables `Pay with Apple Pay / Card ↗` and badge `Live` automatically — zero code change needed. |
| **Privy Apple Pay** | **Readiness card ONLY** (`whitelist pending`, neutral grey badge — never green live, never red alarm) | Privy whitelists Apple Pay per domain only after a request to `support@privy.io`, and Privy's Stripe onramp is region-restricted. No `PRIVY_APP_ID` exists on prod today. Even if `PRIVY_APP_ID` and `PRIVY_APPLE_PAY_ENABLED=1` are later set, badge only changes to `configured — open flow` (readiness flag set) and never fabricates an Apple Pay button without Privy SDK + domain whitelist. |

**Money honesty lines printed verbatim on page and receipts:**
- `$3.69 minimum per job/blessing — more welcome. Direct USDC on Base is wallet-to-wallet; Suby settles to merchant balance. General pages & tools stay free to read.`
- Suby rail: `Paid via Suby (processed to merchant balance) — your keys/receipt stay yours.` (kept verbatim in EN/中文/ไทย).
- Base rail: `Direct USDC on Base is wallet-to-wallet to osoartist.eth.`

**Hard copy & safety rules baked into UI:**
- `Every agent here is an AI — a machine, not a person.` visible near top.
- Agent allowlist ONLY: `peps` (Peps 🧪 — `hired by donation (min $3.69 here)`, paperwork only — no diagnosis/dosing/prescribing/sourcing, Thailand 1669 emergency line), `4c` (4C 🌊 — `community companion blessing (min $3.69)`, unofficial machine companion — not 4Seas' voice, facts only from what 4Seas publishes, no rooms/prices/people/whereabouts, offer never compete), `circle` (Open Source Orchestra community circle 🎻 — `circle blessing (min $3.69)`). `Open Source Orchestra` is never abbreviated and never translated.
- **Spector is NOT payable on `/bless`.** Spector keeps its own live `$3.69` `spector-cnx-pay` order queue + auto-wake cron; `/bless` shows only an external link card pointing to `https://spectoragent.com`. `value="spector"` does not exist as a radio.
- Free tools remain free to open (`target="_blank" rel="noopener noreferrer"` links on each card). Payment is never claimed to auto-run an AI job: after a paid receipt the button opens the agent (`Open Peps tool & run your COA check ↗` → `https://agentpep-door.shakaverse.workers.dev/`) with handoff copy `Your receipt proves your hire/blessing — tap below to open Peps and submit paperwork`.
- Kleros info card links to `https://github.com/shakaleikaumaka/myagentfamily-live/tree/main/packages/kleros-escrow` and states honestly that proof was a local Arbitrum One fork and live Gnosis mainnet escrow awaits Clément's verified contract address.

---

## 2. Endpoints & contracts

All `/api/agent-bless/*` JSON responses carry:
`content-type: application/json; charset=utf-8`, `cache-control: no-store`, `x-content-type-options: nosniff`, `referrer-policy: no-referrer`. Same-origin only (OPTIONS returns 204 with `Allow-Methods`/`Allow-Headers` and **no** `Access-Control-Allow-Origin`).

POST bodies are capped at **8 KB** (`request.text()` byte length > `8192` → `413 body_too_large` before `JSON.parse`).

### `GET /api/agent-bless/config`
Returns:
```json
{
  "ok": true,
  "usdc_live": true,
  "chain_id": 8453,
  "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  "pay_to": "0x25965899f4600b3AA5362ee4f34be95E5E62c934",
  "min_usd": "3.69",
  "max_usd": "369",
  "suby_configured": false,
  "suby_checkout_enabled": false,
  "privy_apple_pay": { "configured": false, "enabled": false, "status": "domain_whitelist_required" }
}
```
- If `SUBY_API_KEY` set without `SUBY_WEBHOOK_SECRET`: `suby_configured: true`, `suby_checkout_enabled: false`, `suby_note: "webhook secret pending"`; UI keeps button disabled and shows `(webhook secret pending)` note.
- `privy_apple_pay.configured` = `Boolean(env.PRIVY_APP_ID)`. `privy_apple_pay.enabled` = `Boolean(env.PRIVY_APP_ID && env.PRIVY_APPLE_PAY_ENABLED === '1')`. Both are false on prod today.

### `POST /api/agent-bless/suby-checkout`
Request: `{ agent_slug: "peps" | "4c" | "circle", amount_cents: 369..36900 (integer number or digit string), note?: string }`.
- Validation (pure CPU, 0 KV, 0 fetch on failure → `400`): `agent_slug` strict allowlist; `amount_cents` integer in `369..36900` (floats like `12.5`, strings with decimal points like `'3.69'`, `< 369`, `> 36900` all rejected `400`); `note` stripped of control chars (`[\u0000-\u001f\u007f]`) and truncated to 160 chars (stored ONLY in KV for private receipt, **never** sent to Suby). Extra body fields like `displayName` are ignored.
- If `!(SUBY_API_KEY && SUBY_WEBHOOK_SECRET)` → `200 { ok:false, configured:false, suby_checkout_enabled:false, error:'suby_not_configured', message:... }` with **0 outbound fetches and 0 KV gets/puts** (checked after pure validation, before rate limits & storage — mirrors PA-06).
- Rate limits (after enabled check): `rateLimit(env, 'ab-co-ip-h', ipSha256, 8, 3600)` and house `('ab-co-house-d', 'house', 100, 86400)` → `429 rate_limited`.
- Origin pin for `successUrl`/`cancelUrl`:
  - `myagentfamily.com` → `https://myagentfamily.com`
  - `myagentfamily-rehearsal.shakaverse.workers.dev` → `https://myagentfamily-rehearsal.shakaverse.workers.dev`
  - `127.0.0.1` **only when** `env.AGENT_BLESS_TEST_MODE === '1'` (unit tests only — never set in wrangler configs or prod/rehearsal secrets)
  - Any other host / attacker `Host` header → canonical `'https://myagentfamily.com'` (attacker host never reflected).
- Creates `bless_id` (24 random hex chars = 12 bytes) and `status_key` (64 random hex chars = 32 bytes / 256-bit bearer secret). KV stores **only** `status_key_sha256` — never raw `status_key`.
- Calls `POST https://api.beta.suby.fi/v3/checkout/sessions` (`X-Suby-Api-Key`, `redirect:'manual'`, 15 s `AbortSignal.timeout`) with:
  - `mode:'payment'`, `priceCents: String(amount_cents)`, `currency:'USD'`, `taxBehavior:'inclusive'`, `expiresIn:1800`
  - `displayName` / `displayDescription` from **server-fixed constants** `AGENTS[agent_slug]` (never user input)
  - `successUrl: origin + '/bless?suby=return&bless=' + bless_id + '&key=' + status_key`
  - `cancelUrl: origin + '/bless?suby=cancel&bless=' + bless_id`
  - `metadata: { app: 'ohana-agent-bless', bless_id, agent_slug }`
- Validates Suby response (HTTP `200`/`201` + envelope/flat session, `id` or `session_id` matching `^[A-Za-z0-9_-]{1,120}$`, `url` or `checkout_url` passing `safeSubyUrl` = `https:` + hostname `suby.fi` or `*.suby.fi` + no `username`/`password`). Unsafe URL (e.g. `suby.fi.evil.com`, `evil.com`, `http:`) → refused `200 ok:false` (`bad_checkout_url` / `suby_upstream`), session record marked `status:'failed', paid:false`, **no `by-cs` index written**, attacker URL never returned to browser.
- On success stores `suby_session_id` on `agentbless:session:<bless_id>` and writes reverse index `agentbless:by-cs:<subySessionId>` → `bless_id` (TTL matching record). Suby's `session_token` is **never stored and never returned**.
- Returns `{ ok:true, configured:true, checkout_url, bless_id, status_key }`.

### `POST /api/suby/webhook` (shared existing route — isolated dispatch)
Owned and HMAC-gated by `src/suby.mjs` (`x-webhook-timestamp` ±300 s, `x-webhook-signature: v1=<64hex>` HMAC-SHA256 over `${ts}.${raw}` exact bytes, `id`/`type` validation). Never mounted a second unverified webhook path. Agent-bless events are peeled off inside `handleWebhook` right before family `suby-evt:` nonce consumption — full logic in §4 below.

### `POST /api/agent-bless/record-onchain`
Request: `{ agent_slug, amount_cents: 369..36900, tx_hash: /^0x[0-9a-fA-F]{64}$/, note?: string, client_ref?: /^[0-9a-f]{32}$/i }` (`amount_usd_cents` also accepted defensively as alias for `amount_cents`).

Order of operations:
1. Pure validation (`400` on bad slug/hash/amount/note; `413` on >8 KB) → **0 KV writes, 0 RPC calls**.
2. Cheap read-only replay check `agentbless:tx:<txLower>` **before** rate-limit writes and before RPC calls:
   - If present and `client_ref` provided: looks up `agentbless:clientref:<client_ref>` and requires `cref.bless_id === priorBlessId && cref.tx_hash === txLower` → returns `200 { ok:true, bless_id, already_recorded:true, status_key, receipt (public fields), receipt_url, public_receipt_url, basescan_url, agent_url }` (recovers after network hiccup, 0 new RPC calls, 0 new receipts).
   - If present without matching `client_ref` → `409 { ok:false, error:'tx_already_recorded', message, public_receipt_url, basescan_url }` — **never `status_key`, never `note`**.
3. Per-isolate synchronous `tx` in-flight lock (`Set` per `env.FAMILIES` WeakMap) prevents concurrent same-isolate double-mint across RPC `await` windows; rate limit `('ab-rc-ip-h', ipSha256, 12, 3600)` (`429`).
4. Independent 2-RPC Base mainnet verification (§5 below). Refusals return `422` with fixed `error` code + plain-sentence `message` and write **0 `agentbless:*` KV keys**.
5. Re-check `agentbless:tx:<txLower>` after RPC round-trip; then write:
   - `agentbless:tx:<txLower>` → `blessId` (**NO `expirationTtl`** — replay marker never expires)
   - `agentbless:session:<blessId>` (no TTL — durable receipt record holding public fields + `status_key_sha256` + private `note` — never exposed without key)
   - If `client_ref` supplied: `agentbless:clientref:<clientRef>` → `{ bless_id, tx_hash, status_key }` with `expirationTtl: 86400` (24 h hiccup-recovery window).
6. Returns `{ ok:true, bless_id, status_key (first creation or valid client_ref retry only), receipt: publicReceipt, receipt_url, public_receipt_url, basescan_url, agent_url }`.

### `GET /api/agent-bless/receipt?id=<24hex>&key=<64hex>`
- Format check `^[0-9a-f]{24}$` + `^[0-9a-f]{64}$`; SHA-256 of `key` compared with stored `status_key_sha256` using constant-time XOR loop (`safeEqualStrings`). Wrong/missing/malformed key or unknown id → uniform `401 { ok:false, error:'bad_key' }` (never leaks whether note exists). Bad-key attempts rate-limited `20/min` per hashed IP (`20/min` bucket `ab-badkey-ip` → `429` after limit).
- Valid key → `{ ok:true, paid, status, receipt: publicReceiptFields, note: privateNoteOrNull, agent_url }`. Never echoes `status_key` itself or `status_key_sha256`.

### `GET /api/agent-bless/public-receipt?id=<24hex>`
- Returns `{ ok:true, receipt: publicReceiptOf(rec) }` — explicit whitelisted fields ONLY:
  `bless_id, agent_slug, rail ('base-usdc' | 'suby'), paid, status, amount_usd, currency:'USD', pay_to, paid_onchain_usdc, tx_hash (base-usdc only, else null), basescan_url (base-usdc only, else null), settled_at, payment_method_type (allowlisted or null), dispute_flag, settlement_note`.
- **Never** `note`, `status_key`, `status_key_sha256`, `suby_session_id`, `suby_payment_id`, buyer addresses, or emails. Not found → `404`; bad id format → `400`.

### Browser status-key & URL handling (mirrors house `#gift=` fragment pattern)
- After Base payment `record-onchain` succeeds, client stores `status_key` ONLY in memory Map and `sessionStorage['maf-bless-key:' + bless_id]` (never `localStorage`, never URL query), and runs `history.replaceState` to `/bless?receipt=<bless_id>` (non-secret ID only in address bar).
- `"Save receipt link (private)"` (`#bless-copy-private-link`) copies `origin + '/bless?receipt=' + bless_id + '#key=' + status_key`. Browsers **never** send URL `#fragment` in HTTP requests or `Referer` headers.
- On load:
  - `?suby=return&bless=<id>&key=<key>`: immediately reads `key`, stores in `sessionStorage` + memory, and immediately calls `history.replaceState` to `/bless?receipt=<id>` (strips `key` from query and any fragment before any subresource or external navigation). Then polls `GET /api/agent-bless/receipt?id=...&key=...` every 3 s (up to ~60 s) while `status === 'pending'`. **Only** `receipt.paid === true` renders `Paid` badge; return URL alone never marks Paid. Timeout shows honest "still waiting" message + manual `Check receipt status now` button (never prompts to pay again).
  - `?suby=cancel&bless=<id>`: cleans URL to `/bless`, shows plain cancellation message (nothing charged by us).
  - `?receipt=<id>` with `#key=<64hex>`: reads `key` from `location.hash` fragment (or `sessionStorage`), immediately `history.replaceState` strips `#key=` leaving `/bless?receipt=<id>`, then calls `/api/agent-bless/receipt`. On wrong key (`401`) shows honest message and falls back to `/public-receipt` labelled public view (private note hidden). Without any key it loads public view and says so.
- `<meta name="referrer" content="no-referrer">` in HTML + `Referrer-Policy: no-referrer` HTTP header on `/bless` (so `withSecurity` in `src/index.mjs` leaves both our explicit CSP and our explicit referrer policy untouched).

---

## 3. Suby webhook metadata propagation & dispute payloads (verified facts)

Sources: `docs/SUBY-NOTES.md` §3e (lines 86–116, quoting `https://docs.suby.fi/v3-beta/webhooks` and Suby OpenAPI) and `src/suby.mjs` lines 493–695.

1. **`metadata` IS echoed in payment webhooks:** Suby docs state webhook `data.metadata` *"returns exactly the keys you sent at checkout, and nothing else"* — and `src/suby.mjs` `handlePaymentSucceeded` (lines 582–587) relies on `d.metadata.slug` and `d.metadata.draft_hash` matching checkout metadata. So our checkout metadata `{ app:'ohana-agent-bless', bless_id, agent_slug }` arrives inside `body.data.metadata`.
2. **`checkout_session_id` is top-level on payment webhooks:** Suby docs explicitly say Suby routing IDs are never inside `metadata`: *"`checkout_session_id` for the session that minted the payment"*. `src/suby.mjs` line 564 reads `d.checkout_session_id` (fallback `d.checkoutSessionId`).
3. **Captured amount fields:** webhook docs name `amount_captured_cents` (snake_case); OpenAPI REST `Payment` uses camelCase (`grossAmountCents`). Both `src/suby.mjs` and `src/agent-bless.mjs` use the exact same `AMOUNT_CANDIDATES` precedence list:
   `['amount_captured_cents', 'grossAmountCents', 'gross_amount_cents', 'amount_cents', 'price_cents', 'priceCents', 'amount']`
   First present (non-null/undefined) field wins — a present wrong value is **never skipped** to hunt for a passing fallback. Currency check: `d.currency.toUpperCase() === 'USD'`.
4. **Dispute payloads are the dispute object, NOT the payment:** `object: "dispute"`, `payment_id`, **no `checkout_session_id`**, and `amount_cents` is the (possibly partial) disputed amount — never a payment capture amount. Our code never runs the payment amount pin on `dispute.opened`/`dispute.prevented` and locates our session via `agentbless:by-pay:<payment_id>` (or stored `suby_payment_id`).

---

## 4. How Suby dispatch isolates from family webhooks (exact lines & predicates)

### Why a hook slot instead of `import ... from './agent-bless.mjs'` inside `src/suby.mjs`
`tests/l12-suby.test.mjs` (lines 220–227 and 1380–1412, which we may not modify) **copies `src/suby.mjs` alone** into a fresh temp dir alongside only `shared.mjs` and mocked `kv.mjs`/`api-core.mjs`, imports it with native `import()`, and bundles it with `esbuild` without externalizing `agent-bless.mjs`. A static `import { ... } from './agent-bless.mjs'` in `src/suby.mjs` would throw `ERR_MODULE_NOT_FOUND` in `l12-suby.test.mjs` and break its standalone esbuild step.

Therefore `src/suby.mjs` contains **zero new imports** and exactly two additions (**12 lines added, 0 lines deleted** per `git diff --numstat` = `12 0`, including blank separator lines and 2 comment lines):

1. Hook slot next to `subyFetchForTests` (lines 47–53 after edit):
   ```js
   let agentBlessSubyHook = null;
   export function __setAgentBlessSubyHook(fn) {
     agentBlessSubyHook = typeof fn === 'function' ? fn : null;
   }
   ```
2. Inside `handleWebhook` immediately after `body` JSON.parse + `id`/`type` validation and BEFORE `putNonceOnce(env, 'suby-evt:' + id, ...)` (and after full HMAC + timestamp verification above it):
   ```js
   if (agentBlessSubyHook) {
     const abRes = await agentBlessSubyHook(env, body);
     if (abRes) return abRes;
   }
   ```

`src/agent-bless.mjs` imports `{ __setAgentBlessSubyHook } from './suby.mjs'` and calls `__setAgentBlessSubyHook(maybeHandleAgentBlessSubyWebhook)` at module evaluation time. `src/index.mjs` statically imports `agent-bless.mjs`, so in the real Worker (and in `wrangler dev`) the hook is bound before the Worker can serve any request. In `l12-suby.test.mjs` `agent-bless.mjs` is never imported → `agentBlessSubyHook` is `null` → `suby.mjs` executes its 100% original instructions with 0 extra KV calls and 1 `console.log` site. `tests/l12-suby.test.mjs` and `tests/paa-security.test.mjs` pass 100% unmodified.

### `src/index.mjs` (2 lines changed)
- `import { handleAgentBless } from './agent-bless.mjs';`
- Router array: `[handleGallery, handleSeal, handleSuby, handleAgentDoor, handlePeer, handleCoupons, handleAgentBless, handleCore]` — `handleAgentBless` placed before `handleCore` and after `handleSuby` (so `/api/suby/webhook` goes straight to `handleSuby`'s HMAC gate). `HTML_CSP` and `withSecurity` untouched. `/bless` sets its own explicit CSP header so `withSecurity` keeps it.

### Inside `maybeHandleAgentBlessSubyWebhook(env, body)` (async, returns `Response` or `null`)
Pure sync predicate `isAgentBlessSubyEvent(body)` exists for callers (`body.data.metadata.app === 'ohana-agent-bless'`), but the async dispatch **never relies on `metadata` alone** because refund/dispute payloads may lack metadata:

1. **Match as agent-bless session (read-only KV lookups only):**
   - Path A: `d.metadata.app === 'ohana-agent-bless'` and `d.metadata.bless_id` matching `^[0-9a-f]{24}$` loads existing `agentbless:session:<bless_id>` with `rail === 'suby'` → matched.
   - Path B (reverse index by checkout session): collect session-id candidates `d.checkout_session_id`, `d.checkoutSessionId`, `d.session_id`, `d.checkoutSession.id`, and `d.id` when `d.object === 'checkout_session'` or `d.id` starts with `cs_` — each validated `^[A-Za-z0-9_-]{1,120}$` — and look up `agentbless:by-cs:<candidate>`. A hit loads `agentbless:session:<bless_id>` and requires `rail === 'suby'` and (`suby_session_id` unset or equal to candidate).
   - Path C (reverse index by payment id): collect payment ids `payment_id`, `paymentId`, and `d.id` (via `extractPaymentId` identical to `suby.mjs`, which skips `dispute`/`payout` objects and `cs_` ids) and look up `agentbless:by-pay:<paymentId>` → load record (`rail === 'suby'`). `agentbless:by-pay:<paymentId>` is written on `payment.succeeded` grant (so later refund/dispute carrying only `payment_id` finds it).
   - Path D (fallback): `d.metadata.bless_id` matching `^[0-9a-f]{24}$` that already resolves to an existing `rail === 'suby'` session whose `agent_slug` is not contradicted by `metadata.agent_slug`.
2. **Not matched:**
   - If `metadata.app === 'ohana-agent-bless'` (a genuine Suby-signed event for our app tag whose session record expired or never existed) → return `200 { ok:false, error:'unknown_bless_session' }` with **zero KV writes** (never writes `suby:revpay:` family tombstones or touches claims).
   - Otherwise → **return `null` immediately with ZERO KV writes**. `suby.mjs` then runs `putNonceOnce('suby-evt:' + id)` and its original `handlePaymentSucceeded` / `handleRevoke` unchanged.
3. **Matched agent-bless event handling (all writes only under `agentbless:*` keys — never `suby:*`, `claim:*`, `hold:*`, `nonce:*`, `fam:*`):**
   - Event dedupe: KV `agentbless:done-evt:<sha256('agentbless-evt:'+body.id)>` (90-day TTL) checked before processing + synchronous in-isolate in-flight Set per `FAMILIES` binding so concurrent duplicate deliveries in one isolate cannot race. Done-marker written after handler returns HTTP 200 (if handler returns 500 on transient KV failure, done-marker is NOT written so Suby's retry processes it; state machine below is idempotent).
   - `payment.succeeded` order:
     1. Terminal status guard: `status` in `['refunded','revoked','flagged','dispute']` → `200 { ok:false, ignored:true, reason:'terminal_state' }`, never `paid:true`.
     2. Payment tombstone check: for candidate payment ids, read `agentbless:revpay:<paymentId>` (90-day TTL, written by our refund/dispute handlers) and read-only check house `suby:revpay:<paymentId>` (payment ids are globally unique per Suby payment; we never write `suby:*`). Tombstone hit → mark session `status:'revoked', paid:false` and return `200 { ok:false, ignored:true, reason:'terminal_state' }`.
     3. Binding pins: if `metadata.bless_id` or `metadata.agent_slug` present and different from stored record → `status:'flagged'`, `paid:false`, `flag_reason:'binding_mismatch'`, `200 { ok:false, error:'binding_mismatch' }`.
     4. Already paid (`status === 'paid' && paid === true`) → `200 { ok:true, already:true }` (idempotent no-op).
     5. Amount + currency exact pins: `capturedCents !== null && capturedCents === rec.amount_cents && currency.toUpperCase() === 'USD'` (`taxBehavior:'inclusive'` means total == `priceCents`; exact equality, never `>=`). Mismatch → `status:'flagged'`, `paid:false`, `flag_reason:'amount_or_currency_mismatch'`, `200 { ok:false, error:'amount_mismatch' }` (never grants). KV save failure returns `500` (fail closed so Suby retries — never claims granted without durable save).
     6. Grant: `paid:true, status:'paid', paid_at, settled_at, pay_to:'suby-merchant', paid_onchain_usdc:false, payment_method_type` (allowlist `['card','apple_pay','google_pay','crypto']` else `null`), save session with remaining TTL (30-day session TTL from creation), write `agentbless:by-pay:<paymentId>` → `bless_id`.
   - `payment.refunded`: `paid:false, status:'refunded', revoked_reason:'payment.refunded', revoked_at`, save record (receipt retained, never deleted — receipt views show `Refunded — receipt revoked` honestly), write `agentbless:revpay:<paymentId>` tombstone (90 days = `7776000` s) for all candidate payment ids. `refunded` is terminal against later `payment.succeeded`.
   - `dispute.opened`: mirrors house `suby.mjs` `handleRevoke` policy — `paid:false, status:'dispute', dispute_flag:true` (an allegation freezes paid flag for operator review, never auto-deletes records), writes `agentbless:revpay:<paymentId>` 90-day tombstone (matching house behavior of writing `suby:revpay` on `dispute.opened`), returns `200 { ok:true, dispute_flagged:true, status:'dispute' }`. Receipt UI shows `Under dispute review`. Manual review runbook: operator inspects Suby dashboard; disputed flag/tombstones are only lifted by a reviewed operator action, never by `dispute.opened` alone causing data deletion.
   - `dispute.prevented`: mirrors house `suby.mjs` line 749–750 which routes `dispute.prevented` through `handleRevoke` — `paid:false, status:'revoked'`, 90-day payment tombstone.
   - `payment.failed`, `payment.partially_refunded`, and other types on matched agent-bless sessions: `200 { ok:true, ignored:true }` — never set `paid:true`; `payment.failed` keeps session `pending` so a buyer retry on the same session can still succeed cleanly.

### Status-key security & receipt polling
- `status_key` is 256 bits of CSPRNG entropy, never logged, never in KV (only SHA-256 hex), never in public receipts. Browser stores it only in memory + `sessionStorage`. Receipt links carry it in `#key=` fragment (except inside Suby's own `successUrl` query, which is immediately stripped on return before any third-party navigation; `Referrer-Policy: no-referrer` also prevents query leakage via Referer).

---

## 5. Base USDC rail: `gift-rail` + independent 2-RPC on-chain verification

### Browser side (`src/client/bless-app.mjs` + vendored `public/vendor/owh.js`)
- Uses `window.OWH` pure helpers ONLY: `OWH.authorize`, `OWH.post`, `OWH.links`, `OWH.pending`, `OWH.txOf`, `OWH.why`. **Never calls `OWH.connect`** (which lazy-loads scripts from `frames.opensourceorchestra.org`).
- `public/vendor/owh.js` and `public/vendor/owh-qr.min.js` are byte-identical copies of `/workspace/agent-doors-build/shared/` (verified SHA-256 in tests):
  - `owh.js` sha256 `5254ddc9b3a1f16ca5734b3af6064c96c27d60afc25f91e3b48973b2d04438f4`
  - `owh-qr.min.js` sha256 `1b80bbcbce653e9af1196fc8aa428d1d3f4632b4e5efbcaf939e58ef54ff156c` (MIT `qrcode-generator` 1.4.4 wrapper; license header intact; lazy-loaded from `/vendor/owh-qr.min.js` on `'self'` only when user taps Show QR, drawn as `<svg>` `<path>` via `createElementNS` — zero HTML injection).
- `owh.js` loaded via `<script src="/vendor/owh.js" defer></script>` immediately BEFORE `<script src="/assets/bless-app.js" defer></script>`, so `window.OWH` exists when `bless-app.js` runs.
- `MIN_USD = 3.69`, `MAX_USD = 369`, `DEFAULT_USD = 3.69`, `PAYTO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934'`, `USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'`, `CHAIN = 8453`.
- Presets `$3.69` and `$12` chips + custom `#bless-custom-amount` input. Client check `$3.69–$369.00` with ≤2 decimals; invalid amounts show friendly inline sentence (`Amount must be between $3.69 and $369.00, with at most 2 decimal places.` or `Minimum is $3.69 — please choose $3.69 or more (up to $369.00).`) and **never** open the wallet or show raw browser `Load failed` text.
- Wallet discovery: EIP-6963 `eip6963:announceProvider` listener + `eip6963:requestProvider` dispatch + `window.ethereum` fallback (proven `pay.js` pattern). In-flow wallet buttons (`min-height: 46px`), phone wallet app universal links (`OWH.links` with `surface:'bless'`), copy-address and QR options inside `<details>` (all in normal document flow — **zero fixed or sticky elements**, so NO COVERED TEXT law holds trivially; no frames script on `/bless`).
- Before wallet opens, dynamic preview shows: `Your wallet will ask you to sign a USDC permission on Base for $<amt> to osoartist.eth (0x2596…c934). No gas fee for you. Once settled this cannot be undone.` alongside the static preview line with ONE-ADDRESS pinned payee.
- Calls `OWH.authorize(provider, { usd, payTo: PAYTO, usdc: USDC, chain: CHAIN, step })` — wallet signs EIP-3009 `TransferWithAuthorization` (`eth_signTypedData_v4`, domain `USD Coin` v2 chain 8453 verifyingContract USDC, `value = Math.round(usd*1e6)` 6-dec atomic string, `validAfter: "0"`, `validBefore: now+300`, random 32-byte nonce). Pre-checks USDC balance via `eth_call` `balanceOf` (`0x70a08231`) through `provider.request` for instant friendly `Not enough USDC on Base — nothing left your wallet.` message.
- Posts x402 v1 `paymentPayload`/`paymentRequirements` via `OWH.post('https://gift-rail.opensourceorchestra.org/base', '/verify'|'/settle', body)` — **browser never calls PayAI directly** (`facilitator.payai.network` string absent from all client code; PayAI `/verify` has no CORS and must stay server-to-server). `paymentRequirements.maxAmountRequired === authorization.value` (matches `gift-rail` `pinBase` rule in `/workspace/gift-rail-worker/worker.js`), `pr.resource = 'https://myagentfamily.com/bless'`, `payTo = PAYTO`, `asset = USDC`, `network = 'base'`, `scheme = 'exact'`, `x402Version = 1` on both outer body and `paymentPayload`.
- Friendly error mapping (never raw error text):
  - wallet `code === 4001` or user-rejected → exact `Signature cancelled — nothing was charged.`
  - insufficient balance → exact `Not enough USDC on Base — nothing left your wallet.`
  - network/timeout/`Load failed` caught and replaced with plain sentences.
- Extracts **real `tx_hash`** on `settle` `success === true` via `OWH.txOf(sj.transaction || sj.txHash)` (validates `/^0x[0-9a-fA-F]{64}$/`). `gift-rail` (`worker.js` `SETTLE_KEYS = ['success','errorReason','errorMessage','transaction','network','payer']`) returns `transaction` as the 0x+64-hex Base tx hash and blanks invalid strings. If no valid hash is returned, UI never invents one — tells user to check BaseScan before paying again.
- Browser generates `client_ref` = 32 random hex chars (16 CSPRNG bytes = 128-bit secret) before signing and sends `{ agent_slug, amount_cents, tx_hash, note, client_ref }` to `POST /api/agent-bless/record-onchain`. If saving receipt hits a network hiccup after `tx_hash` is known, `lastAction` switches to `kind:'retry-record'` so the `Check / save receipt again` button **only retries `record-onchain` with the same `tx_hash` and `client_ref`** — it never re-signs or re-calls `/settle`. Same for `/settle` network interruption: retry uses the same signed body (`lastAction.body`) without asking wallet to sign again (and PayAI `settlement_pending` idempotency + server tx replay marker protect against double-recording).

### Server-side 2-RPC verification (`src/agent-bless.mjs`)
RPC endpoints are **module constants** (not env-overridable in prod): `['https://mainnet.base.org', 'https://base-rpc.publicnode.com']`. Unit tests mock via `__setBaseRpcFetchForTests(fn)`.

1. Per RPC (in parallel via `Promise.all` over per-RPC safe wrapper that catches all errors):
   - `eth_getTransactionReceipt([txHashLower])`
   - `eth_blockNumber([])` (for block-age pin)
   - `eth_getBlockByNumber([receipt.blockNumber, false])` (for `settled_at` timestamp & fallback age check)
2. Per-receipt evaluation:
   - `String(receipt.status).toLowerCase() === '0x1'` (else `reverted` — refused).
   - If `receipt.transactionHash` present, must lowercase-equal requested `tx_hash` (guards against mismatched responses).
   - Does **NOT** pin `receipt.to` — x402 EIP-3009 settlement via facilitator relayers/wrappers can execute `transferWithAuthorization` through a contract; **pins the `logs`** instead.
   - Sums `BigInt(log.data)` across logs where:
     - `log.address.toLowerCase() === USDC.toLowerCase()` (pins USDC token contract — DAI/other tokens rejected)
     - `topics[0].toLowerCase() === '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'` (`Transfer`)
     - `'0x' + topics[2].slice(26).toLowerCase()` (`last40`) equals `osoartist.eth` (`0x25965899f4600b3AA5362ee4f34be95E5E62c934`)
   - Requires `sum >= BigInt(requestedCents * 10000)` AND `sum >= 3_690_000n` AND `sum <= 369_000_000n` ($369 cap). Refuses sub-min, wrong-recipient, wrong-token, and unexpected over-cap amounts. Receipt `amount_usd` / `amount_cents` are computed from **`sum` (chain truth)** — never from client-supplied amount.
   - Freshness: `curBlock - txBlock <= 43_200n` (43,200 blocks × 2 s = 24 h on Base). Fallback to block `timestamp` age ≤ 86,400 s only if `eth_blockNumber` failed on that RPC. If neither block number context nor block timestamp is available → fail closed (`unconfirmed_age`). So ancient unrelated transactions can never be replayed as fresh blessings.
3. Multi-RPC decision rule (hardened house `src/pay.mjs` `confirmEip3009OnChain` pattern — see note below):
   - Tolerates one RPC unreachable/network-error if at least one RPC returns a matching receipt **and every RPC that answered agrees it is a match** (no RPC may answer with `reverted`/`mismatch`/`too_old`/`wrong_tx` alongside a `match` — split answers refuse immediately) and all matching answers agree on `txBlock` and `sumAtomic`.
   - Definitive mined refusals (reverted, wrong token, wrong recipient, under-min, over-cap, ancient block) return immediately without polling and write 0 receipt KV keys.
   - Only when no RPC yet shows a mined receipt (normal ~2 s Base propagation right after `/settle`), server polls up to 8 s (1.2 s steps); when `env.AGENT_BLESS_TEST_MODE === '1'` (unit tests only) max wait is `0` ms so tests are instant.
   - Never trusts client-supplied `from`, payer address, or amount; never includes buyer/payer address in public or private receipt JSON.

*Pre-existing observation (flagged, not edited — outside owned files):* in `src/pay.mjs` line 249 (`confirmEip3009OnChain`), `results` is the unfiltered 2-element `Promise.all` array while `evals` is built from `present` (non-null receipts only), so `evals[i]` can index-shift when RPC #1 returns `null` and RPC #2 answers. Its guard `r && typeof r === 'object'` prevents false grants (it just falls back to polling until timeout rather than failing fast in that mixed-null case). Our `agent-bless.mjs` avoids this by keeping aligned `{ q, ev }` pairs over answered results only.

### Replay protection & privacy when `tx_hash` is public
- `agentbless:tx:<txLower>` → `bless_id` has **no `expirationTtl`** (`kv.put(key, value)` without options) so replay protection never lapses. Checked once cheaply before rate-limit writes and again after RPC verification before writing a new receipt; `agentbless:session:<bless_id>` write happens in the same critical section guarded by in-isolate `tx` lock.
- Raw `status_key` is returned only on first creation (or valid 128-bit `client_ref` recovery). KV holds `status_key_sha256` only. Private `note` is returned **only** from `/api/agent-bless/receipt` when `status_key` hash matches — never in `record-onchain` 409 responses, never in `/public-receipt`, never in `#bless-receipt-json` copy text.
- Threat test (`tests/agent-bless.test.mjs` `10b`): stranger who only knows public `tx_hash` calls `record-onchain` with no `client_ref`, a wrong 32-hex `client_ref`, or a malformed `client_ref` → all receive `409 tx_already_recorded` with no `status_key` and no private note, and the original record's `note` and `agent_slug` remain untouched.
- Residual timing note (honest): on-chain settlement happens on Base first, then browser POSTs `record-onchain` immediately in the next tick. A frontrunner would have to learn a fresh tx hash and submit it to our Worker before the buyer's own browser POST (sub-second window, and not public on BaseScan before inclusion). Even then the single-use `tx` marker prevents two receipts, and all public receipt fields remain chain truth; users are explicitly warned `note` is optional and must never contain medical records, private keys, seeds or passwords.

---

## 6. Privy Apple Pay — official facts & what turns it on

Official Privy documentation (checked from `https://docs.privy.io/wallets/funding/consumer-onramp-modal/setup.md` and `overview.md`):
> **"To offer Apple Pay through the Stripe onramp, reach out to support@privy.io with your app's domains. Apple Pay does not appear until each domain is whitelisted."**

And Privy's Stripe Embedded onramp availability:
> **"Available in the US (excluding New York) and the EU"**

`@privy-io/js-sdk-core` documentation also warns that low-level core SDK usage requires reaching out to Privy first and needs both `appId` and `clientId`.

**Why we never render Privy Apple Pay as live today:**
1. Domain `myagentfamily.com` has not been whitelisted by Privy (`support@privy.io` approval pending / not yet requested).
2. No `PRIVY_APP_ID` exists in our Worker env.
3. Privy SDK is not bundled or wired into `/bless`.

**What `/bless` shows today:**
- Card `#privy-bless-card` with neutral badge `#bless-privy-badge` = `whitelist pending` (grey-teal `.badge-neutral` — not red alarm, not green live).
- Plain-words explanation + verbatim official rule quote `"Apple Pay does not appear until each domain is whitelisted."` + exact copy that once enabled an Apple Pay-funded Privy wallet on Base can pay straight into the Base USDC rail above without gas.
- Button `#privy-info-btn` toggles in-flow `#privy-info-panel` listing the 3 steps:
  1. `1 · Continue with email → your own Privy wallet on Base`
  2. `2 · Fund USDC with Apple Pay inside Privy's checkout`
  3. `3 · Sign the exact $3.69+ USDC blessing to osoartist.eth above — keys never touch our server`
- Points user to the live Base USDC rail and Suby Apple Pay rail.

**Important distinction (already true):** a Privy *embedded wallet that already exists on Base* (or a Coinbase smart wallet / ERC-1271 wallet) can connect as an EIP-1193 provider and sign our **Base USDC rail** today — `OWH.authorize` calls standard `eth_signTypedData_v4` on the connected provider and `gift-rail` accepts 130–2048 hex-char signatures. What is externally gated by Privy is the **Apple Pay funding onramp inside Privy's checkout** on `myagentfamily.com`.

**Exact activation checklist for Shaka / operator (all his hands):**
1. Email `support@privy.io` from the Privy account owner requesting Stripe Apple Pay onramp whitelist for `myagentfamily.com` (and explicitly confirm Privy's US-excl-NY / EU buyer region policy for Shaka's buyer base). Confirm whether `workers.dev` rehearsal subdomains can be whitelisted or only the custom domain.
2. Create/copy Privy App ID (`appId`) and client ID (`clientId`) in the Privy dashboard for that whitelisted app.
3. Set Worker variable/secret `PRIVY_APP_ID` (reports `privy_apple_pay.configured: true` on `/api/agent-bless/config` — **does not** flip `enabled` by itself).
4. Build a separate Privy SDK lane that adds Privy email-login + Apple Pay onramp funding into `#privy-info-panel` (`PRIVY_APP_ID` + `clientId` wired through server-pinned config or public build var — `clientId` is public client identifier, never put any Privy app secret in client code), with a strict CSP update if Privy SDK needs its own script/connect origins (never loosen `script-src 'unsafe-inline'`).
5. Only after Privy confirms `myagentfamily.com` is whitelisted AND the SDK lane is live, set `PRIVY_APPLE_PAY_ENABLED = "1"`. Until then `/api/agent-bless/config` keeps `privy_apple_pay.enabled: false` and UI keeps `whitelist pending`.

---

## 7. Suby sandbox procedure on REHEARSAL Worker (never live cards in sandbox)

**Never set Suby keys in `wrangler*.jsonc` or commit them** (`tests/paa-security.test.mjs` asserts `SUBY_API_KEY` and `SUBY_PAYLINK_URL` are absent from all `wrangler*.jsonc` files). Use `wrangler secret put` on Shaka's/operator's hands:

1. In Suby dashboard (sandbox mode), create a webhook endpoint for:
   `https://myagentfamily-rehearsal.shakaverse.workers.dev/api/suby/webhook`
   Subscribe to these 5 events:
   - `payment.succeeded`
   - `payment.failed`
   - `payment.refunded`
   - `dispute.opened`
   - `dispute.prevented`
   Copy its `whsec_…` signing secret and the sandbox API key `sk_sandbox_…`.
2. From main session on a clean checkout (main session deploys — this lane never deploys):
   ```bash
   npx wrangler secret put SUBY_API_KEY --config wrangler.rehearsal.jsonc
   # paste sk_sandbox_…
   npx wrangler secret put SUBY_WEBHOOK_SECRET --config wrangler.rehearsal.jsonc
   # paste whsec_… for the rehearsal endpoint URL above
   npm run build
   npx wrangler deploy --config wrangler.rehearsal.jsonc
   ```
   (`AGENT_BLESS_TEST_MODE` must NEVER be set on rehearsal — `originFor` already pins `myagentfamily-rehearsal.shakaverse.workers.dev` explicitly.)
3. Open `https://myagentfamily-rehearsal.shakaverse.workers.dev/bless`:
   - Confirm `GET /api/agent-bless/config` returns `suby_configured:true`, `suby_checkout_enabled:true`, `privy_apple_pay.enabled:false`.
   - Suby badge shows `Live`, button enabled `Pay with Apple Pay / Card ↗`, and ready note `"Opens Suby's secure hosted checkout (Apple Pay, Google Pay or card on suby.fi). We never see your card number."` is visible.
4. Test happy path with Suby sandbox card **`4242 4242 4242 4242`**, any future expiry, any CVC:
   - Select Peps, chip `$3.69` (test `$12` and custom `$5.00` in later runs), optional note `sandbox COA review`, click Suby button → top-level navigation to `https://checkout.suby.fi/...` or `https://suby.fi/...` (`window.location.href = checkout_url`).
   - Complete sandbox payment → returns to `https://myagentfamily-rehearsal.shakaverse.workers.dev/bless?suby=return&bless=<24hex>&key=<64hex>`.
   - Verify address bar **immediately** becomes `/bless?receipt=<24hex>` (no `key` in address bar) and DevTools Network shows no external Referer carrying `key`.
   - Initially receipt shows `Pending` (never Paid from URL alone) and status `"Waiting for Suby payment confirmation — updates when payment.succeeded is verified."` → within a few seconds (webhook delivery + 3 s poll) badge flips to `Paid` with `pay_to: suby-merchant`, `paid_onchain_usdc: false`, exact settlement line `Paid via Suby (processed to merchant balance) — your keys/receipt stay yours.`, and private note `sandbox COA review`.
   - Verify `GET /api/agent-bless/public-receipt?id=<bless_id>` in a fresh incognito window returns `paid: true` without `note`.
   - Verify `Save receipt link (private)` copies `...?receipt=<id>#key=<64hex>` and pasting that link into a new tab restores the receipt and private note and strips `#key=` from the address bar.
5. Refund / out-of-order test:
   - In Suby sandbox dashboard, issue a refund on that payment → `payment.refunded` webhook revokes receipt: `/public-receipt` now shows `paid:false, status:'refunded'` and private view shows `Refunded — receipt revoked`.
   - Confirm from KV/logs (fixed reason codes only) that `agentbless:revpay:<paymentId>` tombstone was written and no `suby:*` family keys or `claim:*` keys were touched by the agent-bless flow.
6. Amount/currency canary (optional staging check via dashboard/test harness on rehearsal): confirm a `payment.succeeded` whose total differs from `priceCents` (e.g. if MoR mode added tax on top despite `taxBehavior:'inclusive'`) flags `status:'flagged'` with `paid:false` and never shows Paid. If sandbox shows jurisdiction tax on top, keep `taxBehavior:'inclusive'` and report to Shaka — do NOT loosen the pin.

---

## 8. CSP on `/bless` — exact string & why each `connect-src` origin exists

Exact `content-security-policy` header returned by `GET /bless` (`AGENT_BLESS_CSP` in `src/agent-bless.mjs`):

```
default-src 'self'; script-src 'self' https://lang.opensourceorchestra.org https://translate.google.com https://translate.googleapis.com; style-src 'self' 'unsafe-inline' https://www.gstatic.com; img-src 'self' data: blob: https://www.gstatic.com https://translate.googleapis.com https://translate.google.com http://translate.google.com https://www.google.com; font-src 'self'; connect-src 'self' https://gift-rail.opensourceorchestra.org https://lang.opensourceorchestra.org https://ohana-chat.shakaverse.workers.dev https://translate.google.com https://translate.googleapis.com https://translate-pa.googleapis.com; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
```

This equals house `HTML_CSP` **byte-for-byte except inserting `https://gift-rail.opensourceorchestra.org` after `'self'` in `connect-src`**:
- `script-src` is byte-identical to house: `'self' https://lang.opensourceorchestra.org https://translate.google.com https://translate.googleapis.com` — **NO `'unsafe-inline'`**. `/bless` itself loads scripts ONLY from `'self'` (`/vendor/owh.js`, `/assets/bless-app.js`, and lazy `/vendor/owh-qr.min.js` on `'self'`). The house language hosts remain in `script-src` only because they are in house `HTML_CSP`; `/bless` does not load `lang.js` or Google Translate.
- `connect-src` origins:
  - `'self'` — all `/api/agent-bless/*` same-origin calls (config, checkout create, receipt record, receipt poll, public receipt).
  - `https://gift-rail.opensourceorchestra.org` — the **only new origin added**: `OWH.post(BASE, '/verify'|'/settle', body)` in `owh.js` calls browser `fetch(e + t, ...)` with `BASE = 'https://gift-rail.opensourceorchestra.org/base'`. `gift-rail` sets `Access-Control-Allow-Origin: *` (`worker.js` `CORS` block), verified in real Chromium and WebKit in `agent-doors-build/QA.md`.
  - House carry-over origins kept verbatim (`https://lang.opensourceorchestra.org`, `https://ohana-chat.shakaverse.workers.dev`, `https://translate.google.com`, `https://translate.googleapis.com`, `https://translate-pa.googleapis.com`): unchanged from house `HTML_CSP` so `/bless` never *removes* a house CSP allowance, and `bless-app.mjs` never calls any of them (no chat widget and no language script is injected on `/bless`).
- **Why `https://mainnet.base.org` is NOT in `connect-src` even though that URL string appears in `owh.js`:**
  In `owh.js` `https://mainnet.base.org` appears only inside `w = { chainId:"0x2105", chainName:"Base", ..., rpcUrls:["https://mainnet.base.org"] }`, which is passed to `provider.request({ method:"wallet_addEthereumChain", params:[w] })`. `OWH.authorize` talks to the wallet exclusively via `provider.request(...)` (`eth_requestAccounts`, `eth_chainId`, `wallet_switchEthereumChain`, `wallet_addEthereumChain`, `eth_signTypedData_v4` — and our `precheckBalance` uses `provider.request` `eth_accounts`/`eth_call`). Wallet-extension / native provider RPC calls do not go through page `fetch` and are not constrained by page `connect-src` (proven in real Chromium + WebKit on 4C and Peps, `agent-doors-build/QA.md` line 196). Base RPC calls during `record-onchain` happen **server-side** inside the Worker, not from the browser.
- `img-src` already includes `data:` so EIP-6963 wallet icons (`data:image/...` — checked with `/^data:image\//` prefix allowlist in `bless-app.mjs`) display without any CSP change. No external images or fonts are loaded.
- Wallet universal links (`link.metamask.io`, `go.cb-w.com`, `phantom.com`, `link.trustwallet.com`) are `<a href>` top-level navigations, not `fetch` — not restricted by `connect-src`.
- `owh.js` never lazy-loads `https://frames.opensourceorchestra.org/lib/owh-signup.min.js` because `OWH.connect` is never called — so `script-src` stays pure `'self'` + house hosts.
- `form-action 'self'` is unaffected because Suby redirect uses `window.location.href = checkout_url` (top-level navigation, no `<form>` submission).

All other HTML pages (`/`, `/new`, `/peps`) keep house `HTML_CSP` byte-identical (asserted in `tests/agent-bless.test.mjs` 12c). `NO COVERED TEXT` law holds by construction: zero fixed or sticky positioning rules in `bless.html`, no frames script, no floating bubbles/bars, all buttons in flow with ≥44px min-height tap targets.

---

## 9. Environment variables & KV schema summary

| Variable | Kind | Where set | Effect |
|---|---|---|---|
| `SUBY_API_KEY` | Worker secret | `wrangler secret put SUBY_API_KEY` (and `--config wrangler.rehearsal.jsonc` for rehearsal) | With `SUBY_WEBHOOK_SECRET`, enables Suby checkout (`suby_checkout_enabled:true`) and sends `X-Suby-Api-Key` server-to-server. Alone (`SUBY_API_KEY` only): `suby_configured:true` but `suby_checkout_enabled:false` + `webhook secret pending` note. |
| `SUBY_WEBHOOK_SECRET` | Worker secret | Same command per environment | Required by `src/suby.mjs` HMAC `v1=` verification AND our `suby_checkout_enabled` gate. Shared across family + agent-bless Suby events on the single `/api/suby/webhook` endpoint; isolated by metadata + reverse indexes. |
| `PRIVY_APP_ID` | Plain var (non-secret public App ID) | Optional `vars` or dashboard | Sets `privy_apple_pay.configured:true` ONLY. Never sets `enabled:true` alone. |
| `PRIVY_APPLE_PAY_ENABLED` | Plain var | Default unset/false | Only exact string `"1"` together with `PRIVY_APP_ID` sets `privy_apple_pay.enabled:true` (badge `configured — open flow` + ready note — still no fake Apple Pay without SDK). Default unset on prod. |
| `AGENT_BLESS_TEST_MODE` | Test-only flag | Unit tests only (`'1'`) | Allows `http://127.0.0.1` origin for unit-test redirect URLs and sets RPC propagation poll window to 0 ms. **Never** set in `wrangler*.jsonc` or on prod/rehearsal. |
| `RL_SALT` | Optional salt var | Existing house convention | Salt for SHA-256 hashed-IP rate-limit keys (raw IPs never stored in KV or logs). |

KV keys on `env.FAMILIES` (all prefixed `agentbless:` except house `rl:` rate-limit mirror counters and pre-existing `nonce:` keys used only by house `putNonceOnce` — our flow never calls `putNonceOnce`):
- `agentbless:session:<bless_id>` — JSON session/receipt record. Suby rail: `expirationTtl` 30 days (`exp` tracked in ms, updates write `remainingTtlSeconds` ≥ 60 s). On-chain rail: no `expirationTtl` (durable receipt). Holds `status_key_sha256` and private `note` (never raw `status_key`, never Suby `session_token`).
- `agentbless:by-cs:<subySessionId>` — raw `bless_id` string (24 hex), TTL = remaining session TTL. Written only after validated checkout URL.
- `agentbless:by-pay:<paymentId>` — raw `bless_id` string (24 hex), TTL = remaining session TTL. Written on `payment.succeeded` grant so later refund/dispute by `payment_id` resolves session.
- `agentbless:revpay:<paymentId>` — `'1'`, `expirationTtl: 7776000` (90 days), refund/dispute revocation tombstone (never auto-expires before dispute window).
- `agentbless:done-evt:<sha256>` — `'1'`, `expirationTtl: 7776000` (90 days), processed-webhook dedupe marker (written only on HTTP 200 result).
- `agentbless:tx:<txHashLower>` — raw `bless_id` string, **NO `expirationTtl`** (permanent on-chain tx replay marker).
- `agentbless:clientref:<clientRef32hex>` — JSON `{ bless_id, tx_hash, status_key }`, `expirationTtl: 86400` (24 h) — bearer-recovery entry only accessible to holder of 128-bit `client_ref`.

Logging & rate-limit truthfulness:
- `src/agent-bless.mjs` has a single `logFixed(ok, reason)` with a `LOG_REASONS` Set allowlist — if anything not in the fixed literal allowlist were ever passed, it logs `'internal_error'` instead. Structurally impossible to log tx hashes, addresses, notes, status keys, signatures, session tokens, or upstream bodies. `suby.mjs` uses its own existing `logFixed`.
- Rate limits use house `rateLimit` from `src/kv.mjs`: authoritative fixed-window counter is the in-isolate `Map` per `FAMILIES` binding (so KV hiccups cannot grant unpaid checkouts or bypass in-isolate limits), with a best-effort KV mirror write under `rl:<bucket>:<hash>:<window>` (`expirationTtl` set). Distributed cross-isolate rate limiting remains best-effort at the KV mirror layer — same honest limitation documented in house `docs/SUBY-NOTES.md` line 227.

---

## 10. Tests & Playwright smoke (all offline / local)

- `tests/agent-bless.test.mjs` — 35 tests, 100% offline (hard `globalThis.fetch` guard throws on any unmocked external fetch; `beforeEach`/`afterEach` reset Suby and RPC seams so nothing leaks). Covers config truth, Suby unconfigured 0-fetch/0-KV-get/0-KV-put guarantee, input/origin/8 KB validation, 8/hour rate limit, checkout payload pins & token hygiene, hostile `checkout_url` allowlist, upstream 500 text non-leak, HMAC 401 with 0 KV writes, verified grant + key-gated private note + public-receipt PII isolation, amount/currency/binding mismatch + first-present-field rule, duplicate `evt` dedupe, refund/dispute terminal machine & late-success non-regrant, family webhook isolation (`returns null` with 0 writes + full family checkout/webhook through `worker.fetch`), on-chain 2-RPC verification, threat test on `tx_hash` replay, overpay truth from logs, one-RPC-down vs conflicting-RPC behavior, 6 on-chain refusal classes with 0 receipt writes, static HTML IDs/copy/no-inline/no-fixed checks, vendor SHA-256 pins, `/bless` CSP exact delta vs house `/` and `/new`, source hygiene (`innerHTML`, forbidden tokens, `Open Source Orchestra` full name, no direct PayAI, no lifetime promises), i18n key parity, `index.mjs`/`suby.mjs` surgical diff checks, temp-dir esbuild IIFE build check, and bad-key 20/min rate limit.
- Pre-existing suite passes **100% unmodified** (`321` pre-existing + `35` new = `356` passing, `0` failing on this lane).
- Playwright smoke ran against real `wrangler dev --local` with isolated `--persist-to` under `/workspace/tmp-sprint` (never prod/rehearsal KV), **51/51 checks passed**, checking Chromium at `390×844` and `1280×800` (0 console/page errors, 0 horizontal overflow, Suby disabled grey `connecting soon` with computed `rgb(213, 220, 222)`, Privy `whitelist pending` neutral badge, USDC `LIVE` badge, `$12` chip updates button label, `$2.00` custom shows `$3.69` min error without opening wallet, agent switching, language switching EN/中文/ไทย, zero fixed/sticky or positioned elements at top and mid-scroll, all visible buttons ≥44 px, mock wallet 4001 cancellation with 0 rail calls, mock insufficient-USDC precheck with 0 signatures, mock settle→receipt record→private `#key=` link round-trip with fragment stripped, Suby `suby=return` URL showing Pending while server pending and Paid only after server `paid:true`). Screenshots saved outside the repo under `/workspace/tmp-sprint/bless-shots/`: `bless-390-top.png`, `bless-390-full.png`, `bless-1280-top.png`, `bless-1280-full.png`, `bless-privy-open-1280.png`, `bless-privy-open-390.png`, `bless-receipt-paid-390.png` (report JSON `/workspace/tmp-sprint/bless-smoke-report.json`).

---

## 11. Main-session merge & build commands (copy-paste)

This lane intentionally does **not** touch `package.json`, `public/assets/*` generated bundles, `i18n/*.json`, or `public/index.html`. To merge on main session (from `/shared/hack-2026-12-26/repo` or your main worktree, on `main` after reviewing the branch):

```bash
# 1. Merge the lane branch
git fetch . lane/agent-bless-hire   # if merging inside the shared repo where worktrees share refs
git merge --no-ff lane/agent-bless-hire -m "merge: /bless Agent Bless & Hire door — by the ʻohana"

# 2. Add build-bless to package.json build script (idempotent, leaves package-lock.json untouched)
node -e 'const fs=require("fs");const p=JSON.parse(fs.readFileSync("package.json","utf8"));if(!p.scripts.build.includes("scripts/build-bless.mjs")){p.scripts.build=p.scripts.build+" && node scripts/build-bless.mjs";fs.writeFileSync("package.json",JSON.stringify(p,null,2)+"\n");console.log("updated build:",p.scripts.build);}else{console.log("already wired:",p.scripts.build);}'

# 3. Build all browser bundles (now includes public/assets/bless-app.js)
npm run build

# 4. Run full offline test suite
TMPDIR=/workspace/tmp-sprint node --test tests/*.test.mjs

# 5. House tracks built bundles in public/assets/ (app.js, peps-app.js, vr-world.js are committed);
#    commit the new bundle + package.json before deploy:
git add package.json public/assets/bless-app.js
git commit -m "build: wire build-bless into npm run build and commit bless-app bundle — by the ʻohana"

# 6. Deploy only on Shaka's explicit deploy word (or PAʻA green light per house rule):
# npm run deploy:rehearsal   # rehearsal first for Suby sandbox card 4242 test (§7)
# npm run deploy
```

Notes for main session:
- `public/vendor/` is static and **never** overwritten by `npm run build` (build scripts only write to `public/assets/` and `public/i18n/`).
- `/bless` is **not linked from `/` or `/new` or `i18n`** in this lane — reachable directly at `/bless` once deployed so Shaka/PAʻA can approve before any home-page link is added. Adding a home link later is a deliberate one-line edit on Shaka's word.
- Link to `https://myagentfamily.com/bless` works as-is; `/bless.html` and `/bless/` also serve the same shell with the same CSP.
