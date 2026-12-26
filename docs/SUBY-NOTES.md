<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Suby multi-rail checkout — integration & security notes (L12)

Lane: **L12** · Module: `src/suby.mjs` (`handleSuby(request, env, ctx, url)`, `__setSubyFetchForTests(fn|null)`) · Tests: `tests/l12-suby.test.mjs`.
Code licence: GPL-3.0-or-later · Doc licence: CC-BY-SA-4.0.

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)

---

## 1. What this lane is — and what it is NOT

Suby adds hosted checkout for **Card / Apple Pay / Google Pay / supported APMs / crypto** alongside direct Base USDC (x402 / plain transfer), Peer (one option, never sole default), and the `$0` self-run path. Suby founder/speaker **Erwan G (Suby)** is listed on `ethchiangmai.com`.

**Honest settlement model:** `payment.succeeded` means the **acquirer confirmed the charge**. Funds stay on our **Suby merchant balance until withdrawal (`payout.completed`)** — they do **not** arrive wallet-to-wallet like the direct x402 USDC rail on Base. Suby docs also note payouts settle to a bank account or wallet on withdrawal, separate from individual payments.

UI copy line (exact, from lane brief):

> `Paid via Suby (processed to merchant balance) — your family keys are still made and kept in your browser.`

Family keys are **always made and kept in the buyer's browser** (L7 `/claim/<token>` + `/assets/claim.js`), never on our server and never by Suby.

Sources read on 26 Dec 2026 (read-only public docs, no API calls with keys):
- `/tmp/suby-openapi.yaml` (mirror of `https://docs.suby.fi/v3-beta/api-reference/openapi.yaml`)
- `https://docs.suby.fi/v3-beta/webhooks` (`/webhooks.md`) — events, payload conventions, HMAC, grant/revoke table
- `https://docs.suby.fi/v3-beta/quickstart.md`, `/docs/features/paylinks.md`, `/docs/features/checkout.md`

---

## 2. Environment variables (secrets never in `wrangler*.jsonc` vars, browser, KV or logs)

| Env name | Kind | Purpose |
|---|---|---|
| `env.SUBY_API_KEY` | Worker secret (`wrangler secret put SUBY_API_KEY`) | `sk_sandbox_…` / `sk_live_…` sent only server-to-server in `X-Suby-Api-Key` header. |
| `env.SUBY_WEBHOOK_SECRET` | Worker secret (`wrangler secret put SUBY_WEBHOOK_SECRET`) | `whsec_…` per-endpoint webhook signing secret. |
| `env.SUBY_PAYLINK_URL` | Optional plain URL (non-secret) | Surfaced in `GET /api/suby/config` only after validating `https:` + hostname `suby.fi` or `*.suby.fi` + no userinfo. |
| `env.RL_SALT` | Optional string | Salt for hashed-IP checkout rate-limit keys (default `'ohana'`). |

Notes:
- `/api/suby/checkout` **never** uses `SUBY_PAYLINK_URL` — it always creates a per-order Checkout Session via the v3 API so `priceCents`, `successUrl`, `metadata.slug` and `metadata.draft_hash` are pinned server-side. PayLinks cannot carry our per-draft `metadata` or `status_key` (`docs/features/paylinks.md`: "For pre-filled sessions or dynamic parameters, use the Checkout Sessions API instead"), so a payment made through a standalone PayLink has no `suby:session` record and our webhook correctly answers `unknown_session` without granting.
- `/api/suby/config` never returns the API key or webhook secret (`configured` / `checkout_enabled` are booleans only).

---

## 3. Verified Suby API facts & exact schema field names

### 3a. Base URL & auth
- Base URL: `https://api.beta.suby.fi` (v3 prefix `/v3`).
- Auth header: **`X-Suby-Api-Key`**.
- Rate/HTTP conventions: `SuccessEnvelope` schema is `{ success: boolean, data: <payload>, message?: string }`. Error envelope has `success: false, error: '<code>', message: '...'`.

### 3b. `POST /v3/checkout/sessions` request schema (OpenAPI `paths./v3/checkout/sessions.post`)
- `required`: `['mode', 'successUrl', 'cancelUrl']`.
- `mode`: enum `payment | subscription | setup` — we always send `'payment'`.
- Ad-hoc one-time price: **`priceCents`** (string of minor units, example `"1999"`) **plus `currency`** (`enum: ['EUR', 'USD']`). `priceCents` is exclusive with `productId` and `lineItems`.
- `displayName` (maxLength `200`), `displayDescription` (maxLength `500`, nullable), `expiresIn` (integer seconds, min `60`, max `604800`, default 24 h — we send `1800`).
- `metadata`: `$ref Metadata` — `type: object, additionalProperties: { type: 'string', nullable: true }`, "Up to 50 string pairs · keys ≤ 40 chars, values ≤ 500." We send `{ slug, draft_hash, app: 'myagentfamily' }` — all string values, keys ≤ 10 chars.
- `customer` (`CustomerRef`, `{ id }` or `{ email }`): **omitted** so Suby's hosted page collects customer details and we store no buyer PII.
- **`taxBehavior` (important for ops):** enum `inclusive | exclusive`; OpenAPI description: *"VAT (Merchant of Record only) · `exclusive` adds it on top, `inclusive` extracts it. Defaults to the product's, or to `exclusive` with `lineItems` / `priceCents`."*
  - Our pinned payload follows the lane brief's exact field set (no `taxBehavior` override), so Suby defaults `priceCents` to `exclusive` unless account/product defaults say otherwise.
  - Suby's tax docs also state tax is applied "tax-inclusive or tax-exclusive depending on the jurisdiction" and `tax` is **always null on a crypto charge** (nothing added on top of price on crypto).
  - Consequence: if Suby is in Merchant-of-Record mode and adds VAT **on top** for a buyer's jurisdiction, the total charged (`amount_captured_cents` / `grossAmountCents`) would be `1200 + VAT` while `priceCents` stays `'1200'`. Our webhook **fails closed** (`amount_mismatch`, flags session, does **not** grant) rather than silently granting on an unexpected total. Ops should confirm the account's MoR/PayFac mode and tax behavior on a sandbox test before mainnet; if jurisdiction-added tax is expected, set `taxBehavior: 'inclusive'` (one-line payload addition after conductor/Shaka approval) so buyer total is `$12.00` everywhere.

### 3c. `POST /v3/checkout/sessions` response (`CheckoutSession` inside `SuccessEnvelope.data`)
Verified `components.schemas.CheckoutSession` property names:
- `id` — string, example `"cs_abc123"` (we key our session record by this).
- `token` — string: *"The full signed token · pass it, not `id`, to `GET /v3/checkout/sessions/{token}`."* Stored privately as `session_token` (never returned to browser in our checkout/status JSON, never logged).
- `url` — string: *"Hosted checkout page · send the customer here."* Validated `https:` on `suby.fi` or `*.suby.fi` before returning to buyer.
- `status` — enum `['OPEN', 'EXPIRED', 'COMPLETED']` (uppercase on `CheckoutSession`).
- `expiresAt`, `createdAt` — **integers (epoch milliseconds)**, not ISO strings.
- `amount` (integer, nullable), `currency` (string, nullable), `metadata` (object, nullable).
- Envelope: response schema is `allOf` of `SuccessEnvelope` (`{ success, data }`) with `data: CheckoutSession`. Our code also accepts a flat session object defensively and requires HTTP `201` or `200`.

### 3d. OpenAPI `components.schemas.Payment` (REST `GET /v3/payments/{id}`) — exact field names
OpenAPI `Payment` is the **REST resource (camelCase)**, and it does **not** contain `amount_captured_cents`, `amount_cents` or `amount`. Its money fields are:
- **`grossAmountCents`** — `type: integer, nullable: true` — gross amount in cents. `vatAmountCents` description says *"VAT included in `grossAmountCents`"* and `items` description says lines *"do not necessarily sum to `grossAmountCents`"* because discounts apply to the total.
- **`priceCents`** — `type: string, nullable: true` — minor units string.
- **`currency`** — `type: string, nullable: true`.
- `platformFeeCents`, `merchantNetCents` (`integer`, nullable) — fees and net merchant share (`merchantNetCents` is after fees — never pin net as the sale price).
- `status` — `$ref PaymentStatus` — uppercase enum `PENDING, AUTHORIZED, PENDING_3DS, PENDING_REDIRECT, BRIDGING, RECEIVED, PARTIAL, COMPLETED, FAILED, DECLINED, REFUNDED, PARTIALLY_REFUNDED, CANCELED, EXPIRED`.
- `paymentMethodCategory` — uppercase enum (`CARD`, `APPLE_PAY`, `GOOGLE_PAY`, `STABLECOIN`, `VOLATILE_CRYPTO`, …) on REST; webhook uses lowercase `payment_method.type` instead.
- `settlementTxHash`, `lifiTxHash` — string, nullable (chain hashes on REST).
- `paymentConfirmedAt` — *"When the sale was confirmed · `payment.succeeded` emitted, access granted. Null on card charges, where `COMPLETED` is the confirmation."*
- `paymentReceivedAt` — *"When the crypto deposit landed. Not yet a confirmed sale."* (Why we never grant on a deposit-landed signal.)

### 3e. Webhook payload fields (`https://docs.suby.fi/v3-beta/webhooks` — exact names)
Envelope (JSON example from docs):
```json
{
  "id": "evt_1a2b3c",
  "type": "payment.succeeded",
  "createdAt": "2026-07-13T20:38:06.690Z",
  "api_version": "2026-05-12",
  "livemode": true,
  "data": { "object": "payment", "id": "pay_…", "status": "completed" }
}
```
- Envelope fields: **`id`** (`evt_…`, stable across retries → dedupe on this), **`type`**, **`createdAt`** (ISO-8601), **`api_version`**, **`livemode`**, **`data`**.
- Inside `data` on `payment.*` events:
  - `object` discriminator (e.g. `"payment"`); `status` is **lowercase** on webhook payloads (e.g. `"completed"`), unlike REST uppercase.
  - `id` is the **payment id** (`pay_…`), not the checkout session id.
  - **`checkout_session_id`** — top-level field on payment webhook `data` for the session that minted the payment. Docs explicitly state Suby's own routing ids are **never** inside `metadata`: *"What it used to carry has proper fields: `checkout_session_id` for the session that minted the payment, `bundle_id` for the payment link it came from."*
  - **`metadata`** — *"returns exactly the keys you sent at checkout, and nothing else"* → `{ slug, draft_hash, app }`.
  - **`amount_captured_cents`** — named verbatim in the docs' `items` section: *"Prices are in the payment's `currency`, and a discount applies to the payment total · the lines keep their listed unit price, so they do not necessarily sum to `amount_captured_cents`."* (`currency` is also named there.)
  - `items` — array of `{ product_id, name, quantity, unit_price_cents }` (`product_id` is `null` on an ad-hoc price like ours). Fee fields mentioned: `platform_fee_cents`, `net_cents`, `tax` (always `null` on crypto).
  - **`payment_method`** — one flat shape `{ type, brand, last4, crypto? }`. `type` values listed: `card`, `apple_pay`, `google_pay`, `klarna`, `ideal`, `bancontact`, `twint`, `blik`, `affirm`, `alma`, `billie`, `scalapay`, `multibanco`, `paypal`, `cash_app_pay`, `sepa_direct_debit`, `ach_direct_debit`, `crypto`. A wallet (`apple_pay` / `google_pay`) is a token over a card, so its `brand`/`last4` are the underlying card's.
  - **`payment_method.crypto`** — present only when `type` is `crypto`, describing **what the payer sent**: `chain_id`, `token_symbol`, `token_decimals`, `token_amount`, `tx_hash`, `from_address`. (We read only `tx_hash` if it matches `/^0x[0-9a-fA-F]{64}$/`; we never store `from_address` or `token_amount`.)
  - **`receipt_url`** — hosted receipt page URL, present on `payment.succeeded`, `payment.refunded`, `payment.partially_refunded` (`null` elsewhere or if no hosted checkout configured). Passed through `safeSubyUrl` (`https:` on `suby.fi` / `*.suby.fi` only, else `null`).
- Dispute payload (`dispute.opened`, `dispute.prevented`) — **it is the dispute, not the payment**:
  `object: "dispute"`, **`payment_id`**, `status`, `reason`, **`amount_cents`** (can be less than payment on partial chargeback — never read this as a payment capture amount!), `currency`, `evidence_due_by`, `resolved_at`, `fee_cents`.
  → It normally has **no `checkout_session_id`**. Our revoke handler resolves the session by `checkout_session_id` first, then by our `suby:pay:<payment_id>` index written during `payment.succeeded` grant (plus defensive `d.id` lookup).
- Docs do not ship a machine-readable JSON schema for the snake_case webhook `data` object (OpenAPI `Payment` is camelCase REST). To accept real webhooks and any test/REST-shaped fixture **without weakening pins**, `payment.succeeded` reads the **first present (non-null/undefined) field** from this fixed precedence list and never skips a present mismatched value:
  1. `amount_captured_cents` (webhook doc name for captured total)
  2. `grossAmountCents` (OpenAPI `Payment` integer gross captured amount)
  3. `gross_amount_cents` (snake_case gross)
  4. `amount_cents` (brief candidate — only read on `payment.succeeded`, never on dispute/payout)
  5. `price_cents` (snake_case minor units string)
  6. `priceCents` (OpenAPI `Payment` minor units string)
  7. `amount` (brief candidate)
  Value must be a non-negative safe integer (or digits-only integer string for string fields); missing everywhere or non-integer → `amount_mismatch`. Must equal `Math.round(getPaymentConfig(env).price_usd * 100)` (`1200`), and `currency` MUST be present as a string equal to `'USD'` case-insensitively (PA-16: omitted or non-string currency fails closed with `amount_mismatch`; Suby docs always send `currency`).

---

## 4. Routes & exact behavior (`handleSuby`)

All paths **not** starting `/api/suby/` return `null` (so other routers/assets handle them).
`OPTIONS` on any `/api/suby/*` → `204` with `Access-Control-Allow-Methods: GET, POST, OPTIONS` and `Access-Control-Allow-Headers: Content-Type`, **no `Access-Control-Allow-Origin`** (same-origin; never `*`).
Unknown `/api/suby/<other>` → `404 { ok:false, error:'not_found' }`. Wrong method on known route → `405` JSON `method_not_allowed`. All JSON responses carry `cache-control: no-store`.

### `GET /api/suby/config` → `200`
`{ ok:true, configured: Boolean(validPaylink || env.SUBY_API_KEY), checkout_enabled: Boolean(env.SUBY_API_KEY), paylink_url, provider:'Suby', label:'Card / Apple Pay / Google Pay via Suby', settlement_note }`.

### `POST /api/suby/checkout` (JSON ≤ 32 KB)
Order of guards (each tested):
1. Size ≤ 32 KB & JSON parse → `400` on failure; non-object body treated as invalid draft (`validateDraft` → `400 { ok:false, error, message }`).
2. `validateDraft(body.draft)` → `pubDraft = v.draft` minus `values`. Any client `priceCents`, `currency`, `pay_to`, `amount` are ignored completely (never read).
2b. **Kill switch (PA-03):** if `getPaymentConfig(env).paused` is true → `503 { ok:false, error:'paused', message:'The house is resting right now — try again soon, or run it free.' }` with **zero KV writes and zero outbound fetches**. `/api/suby/webhook` is NEVER paused (in-flight payments still credited or revoked).
3. `slugState(env, slug)` must be `'free'` else `409 { ok:false, error:'slug_taken', message:'That family web name is taken — choose another before paying.' }`.
4. In-isolate rate limit: 10 requests/min per `sha256Hex('suby-checkout-rl:' + (env.RL_SALT || 'ohana') + ':' + ip)` → `429 rate_limited`. Raw IP is never a Map key, never stored in KV, never logged. (Per-isolate limiter — distributed isolates each hold their own counter.)
5. `!env.SUBY_API_KEY` → `200 { ok:false, configured:false, error:'suby_not_configured', message:'Card / Apple Pay via Suby is being connected — you can pay directly with USDC in your wallet, or run it free ($0).' }` — **zero fetches, zero holds, zero claims**.
5b. Additional KV-mirrored rate limits (PA-06, after `SUBY_API_KEY` configured check so unconfigured path still writes zero KV): 10/h per salted IP-hash (`suby-co-ip-h`) and 200/day house (`suby-co-house-d`) → `429 rate_limited`.
6. `putHold(env, slug, { kind:'suby-hold', draftHash }, 1800)` → false → `409 slug_taken`.
7. `createClaim(env, { slug, draft: pubDraft, madeBy: pubDraft.made_by || { agent:'web-checkout' }, planKind:'paid', receipt:null, has_values: false, replaceHold:true, ttlSeconds:1800 })` — **30-minute claim AND hold TTL both 1800 s (PA-06)** so they expire together with no orphan claim outliving its slug hold; `has_values` is always `false` at checkout because words are written by the buyer on the claim page after payment (never carried through checkout). On any later checkout failure (bad price pin, Suby non-2xx/network/bad JSON, non-Suby/unsafe `checkout_url`, session KV write failure) BOTH `hold:<slug>` and `claim:<tokenHash>` are deleted best-effort so no orphan claim remains. → `!claim.ok` → `deleteHold` + `502 { ok:false, error:'hold_failed', message:'Could not reserve this name — try another. Nothing was charged.' }`.
   - **Claim-token invariant:** `claim.receipt` starts `null` and raw `claim.token` is stored **only** inside private server KV `suby:session:<id>`. It is never returned by checkout, never logged, and `status` reveals `claim_url` only after `session.paid === true` (set solely by a verified `payment.succeeded` webhook) **and** a valid `status_key` + browser signature is still required by `consumeClaimAndBind`.
8. `status_key` = 32 random bytes hex (64 hex chars); only `sha256Hex(status_key)` is persisted.
9. Pinned payload from `getPaymentConfig(env)`: `mode:'payment'`, `priceCents: String(Math.round(cfg.price_usd * 100))` (`'1200'`), `currency:'USD'`, `displayName`, `displayDescription`, `successUrl` (`origin + '/new?suby=return&slug=' + enc(slug) + '&key=' + status_key`), `cancelUrl` (`origin + '/new?suby=cancel&slug=' + enc(slug)`), `expiresIn:1800`, `metadata:{ slug, draft_hash, app:'myagentfamily' }`.
10. Server-to-server `POST https://api.beta.suby.fi/v3/checkout/sessions` with `X-Suby-Api-Key`, `content-type: application/json`, `AbortSignal.timeout(15000)`, `redirect: 'manual'` with exact status 200/201 required (workerd-safe — never follows cross-origin redirects).
11. Require `200`/`201`, non-empty `sess.id`, and `sess.url` on `https:` + `suby.fi`/`*.suby.fi` with no userinfo. Bad URL → hold deleted, no session KV written, URL never echoed: `200 { ok:false, error:'bad_checkout_url', message:'Card checkout is unavailable right now — nothing was charged by us. Try wallet USDC, free ($0), or try again.' }`. Non-2xx / network / timeout / bad JSON / missing id → hold deleted → same message with `error:'suby_upstream'`, HTTP `200`, upstream body never echoed.
12. Persist `suby:session:<id>` and `suby:slug:<slug>` (both `expirationTtl: 86400`), then return `200 { ok:true, checkout_url, session_id, slug, status_key, expires_in:1800, note }`.

### `GET /api/suby/status?slug=<slug>&key=<status_key>`
- Reads `suby:slug:<slug>` → `suby:session:<id>`. Missing or expired (`exp <= now`) → `200 { ok:false, paid:false, error:'not_found', message:'No pending Suby checkout found for this family name.' }`.
- `sha256Hex(key)` compared to `session.status_key_sha256` with constant-time char-code XOR loop (`diff |= a.charCodeAt(i) ^ b.charCodeAt(i)`, equal non-zero length required). Mismatch/empty → `403 { ok:false, paid:false, error:'bad_status_key' }` (never any `claim_url` field).
- `session.paid === true` → `200 { ok:true, paid:true, slug, claim_url: origin + '/claim/' + session.claim_token, family_url: origin + '/f/' + slug + '/', receipt: session.receipt }`.
- Else → `200 { ok:true, paid:false, slug, message:'Waiting for Suby payment confirmation — updates when payment.succeeded is verified.' }` (no `claim_url`).
- Note on private `values`: `status` returns the bare `claim_url` without any `#v=` fragment because private `values` are never persisted server-side. Buyer can enter their own words in the private values box on the claim page (L7 `claim.js`), where they are sealed into encrypted browser memory only.

### `POST /api/suby/webhook`
- `raw = await request.text()` **first**. Required: `env.SUBY_WEBHOOK_SECRET`, `ts` digits-only integer string with `|floor(now/1000) - ts| <= 300`, `sig` matching `/^v1=[0-9a-f]{64}$/i` → else `401 { ok:false, error:'invalid_signature' }` with **zero KV reads/writes**.
- HMAC-SHA256 via WebCrypto (`crypto.subtle.importKey` → `sign` over UTF-8 bytes of `` `${ts}.${raw}` ``) → lowercase hex → constant-time compare against `sig.slice(3).toLowerCase()`. Mismatch → `401` with zero KV writes. Never re-serialize parsed JSON for HMAC (tested with pretty-printed JSON).
- Parse `raw` JSON → `400` on bad JSON; require `id` string length `1..100` and non-empty string `type` → else `400`.
- Dedupe on envelope `id`: `putNonceOnce(env, 'suby-evt:' + id, 'suby-webhook')` → falsy → `200 { ok:true, duplicate:true }` (before any grant/revoke side effects).
- **`payment.succeeded`:**
  1. `sessionId = String(d.checkout_session_id || d.checkoutSessionId || '')` → missing session → `200 { ok:false, error:'unknown_session' }` (fixed log only, nothing granted, no retry storm on orphaned events).
  2. Out-of-order guard: if `suby:revpay:<paymentId>` marker exists for `d.id`/`payment_id`, return `200 { ok:false, error:'payment_revoked' }` (a delayed success cannot re-grant a payment already refunded/disputed).
  3. Binding pins: if `metadata.slug` present must `=== session.slug`; if `metadata.draft_hash` present must `=== session.draft_hash` → else set `session.flagged = 'binding_mismatch'`, save, return `200 { ok:false, error:'binding_mismatch' }` without granting.
  4. Amount/currency pins as documented in §3e → on failure set `session.flagged = 'amount_mismatch'`, save, return `200 { ok:false, error:'amount_mismatch' }` without granting (fail closed).
  5. Build PII-free receipt:
     `{ rail:'suby', network:'suby', tx: <payment_method.crypto.tx_hash if 0x64hex else settlementTxHash if 0x64hex else null>, ref: String(d.id || session.session_id).slice(0,64), pay_to:'suby-merchant', units: String(cfg.price_units), settled: new Date().toISOString(), payment_method_type: ['card','apple_pay','google_pay','crypto'].includes(d.payment_method?.type) ? d.payment_method.type : null, receipt_url: safeSubyUrl(d.receipt_url) }`.
     Never includes buyer email, name, `last4`, or payer `from_address`.
  6. `attached = await attachReceiptByTokenHash(env, session.tokenHash, receipt)` (L2 updates `claim:<tokenHash>` `receipt` + `plan_kind:'paid'` preserving TTL, returns updated claim or `null`).
  7. Update session `receipt`, `receipt_attached: Boolean(attached)`, `paid: true`, `paid_at: ISO` (and if `!attached`, `session.flag = 'claim_expired_after_payment'` — honest ops recovery signal for refund/recovery; claim expired after buyer paid). Save with `expirationTtl = max(60, ceil((exp-now)/1000))`. Also write `suby:pay:<paymentId>` index when `paymentId` known. Return `200 { ok:true, granted:true, claim_attached: Boolean(attached) }`.
  8. **Zero outbound HTTP calls inside webhook** — fast (<5 s budget easily met).
- **`payment.refunded`, `dispute.opened`, `dispute.prevented`:** find session via `checkout_session_id` (also `checkoutSessionId`), else `suby:pay:<payment_id>` index, else `d.id` → set `session.paid = false; session.revoked_reason = type; session.revoked_at = ISO`, save with remaining TTL, write `suby:revpay:<paymentId>` out-of-order guard marker and `suby:revoked:<tokenHash>` advisory marker → `200 { ok:true, revoked:true }`. **PA-11 tombstones:** `suby:revpay:<paymentId>` is ALWAYS written first (when `payment_id`/`paymentId`/`id` is present) with `expirationTtl: 7776000` (90 days) BEFORE session lookup — even when the session is not yet indexed (dispute arrives before `payment.succeeded`) — then `suby:revoked:<tokenHash>` is also written with a 90-day TTL when a session is found. Missing session still returns `200 { ok:false, error:'unknown_session' }`, and a later `payment.succeeded` for that `paymentId` hits `suby:revpay:` and returns `payment_revoked` without granting.

#### Refund/dispute vs claim timing policy (manual review runbook — NO auto-takedown)
- **Before family claim/binding:** `payment.refunded` or `dispute.opened` sets `session.paid = false`, writes `suby:revoked:<tokenHash>` + `suby:revpay:<paymentId>`, so both `/api/suby/status` and direct `POST /api/v1/claim` refuse (`claim_revoked`) — family cannot be bound.
- **After family is already claimed (`fam:<slug>` born):** `payment.refunded` / `dispute.opened` **never auto-takes-down a live family page** (`dispute.opened` is an allegation, not proof, and auto-takedown would hand attackers a free censorship button). The page stays live (`status:'born'`, HTTP 200) and `handleRevoke` marks the session revoked for operator visibility. **Conductor/Shaka manual review runbook:** on confirmed `payment.refunded` (or a decided chargeback against house policy), inspect the Suby dashboard receipt and KV `suby:session:<id>` / `fam:<slug>`; if refund is confirmed and house policy requires removal, run `blockFamily(env, slug)` from a reviewed one-off admin/ops script (same helper used by `/takedown`: sets `block:<slug>` and `status:'taken-down'`, page serves 410). If blocked in error, restore via `unblockFamily` per `receipts/ROLLBACK.md` §5. Never automate takedown on `dispute.opened` alone.
- **All other types** (including `payment.failed`, `payment.partially_refunded`, `dispute.won`) → `200 { ok:true, ignored:true }` — **never** set `paid:true`.

---

## 5. Raw KV footprint (`env.FAMILIES` — keys starting `suby:` ONLY)

| Key | Value | `expirationTtl` |
|---|---|---|
| `suby:session:<sessionId>` | JSON `{ session_id, session_token, slug, draft_hash, tokenHash, claim_token, status_key_sha256, created_at, exp, paid, receipt, …flags }` (never `values`, never raw `status_key`, never API/webhook secrets) | `86400` on create; `max(60, ceil((exp-now)/1000))` on update |
| `suby:slug:<slug>` | Raw string `String(sessionId)` | `86400` |
| `suby:pay:<paymentId>` | Raw string `sessionId` (for dispute `payment_id` lookup) | remaining session TTL (≥ 60) |
| `suby:revpay:<paymentId>` | JSON `{ reason, at }` (out-of-order re-grant block) | remaining session TTL (≥ 60) |
| `suby:revoked:<tokenHash>` | JSON `{ reason, at }` (advisory for claim consumption check) | remaining session TTL (≥ 60) |

All holds, claims, nonce markers go exclusively through L2's exported `kv.mjs` functions (`slugState`, `putHold`, `deleteHold`, `createClaim`, `putNonceOnce`, `attachReceiptByTokenHash`). `getFamily` and `saveFamily` are imported per lane contract and intentionally never called (`saveFamily` only runs after verified owner-key claim via L2).

---

## 6. Logs & secrets hygiene

- Single internal logger `logFixed(route, ok, reason)` emits `console.log(JSON.stringify({ route, ok, reason }))` with `route` in `suby-checkout | suby-webhook | suby-status | suby-config`, `ok` boolean, and `reason` a **string literal fixed code** (`invalid_signature`, `bad_status_key`, `unknown_session`, `binding_mismatch`, `amount_mismatch`, `suby_upstream`, `bad_checkout_url`, `hold_failed`, `rate_limited`, `payment_revoked`, `kv_error`, `internal_error`, …). Call sites never pass variables derived from requests, KV or upstream bodies.
- Zero `console.error` / `console.warn`; never log raw upstream bodies, error `.message` strings, emails, addresses, tx hashes, claim tokens, `status_key`, signatures or IPs.
- Unit tests capture all `console.log` / `console.error` / `console.warn` across success and failure journeys and assert exact key set `{ route, ok, reason }` and absence of every secret/PII/token string.

---

## 7. Conductor wiring & cross-lane follow-ups (`NEEDED_FROM_CONDUCTOR` summary)

1. **Router mount (`src/index.mjs`, conductor-owned):**
   - `import { handleSuby } from './suby.mjs';`
   - Add `handleSuby` to the sub-router array before `handleCore` (e.g. `for (const h of [handleSeal, handleAgentDoor, handlePeer, handleSuby, handleCore])`). `handleSuby` returns `null` outside `/api/suby/`.
2. **Secrets & webhook registration (his hands / conductor):**
   - `wrangler secret put SUBY_API_KEY` (and rehearsal Worker secret for sandbox testing).
   - `wrangler secret put SUBY_WEBHOOK_SECRET` from a Suby dashboard webhook endpoint pointing at `https://myagentfamily.com/api/suby/webhook` (sandbox URL for rehearsal Worker).
   - Subscribe endpoint to: `payment.succeeded`, `payment.failed`, `payment.refunded`, `dispute.opened`, `dispute.prevented`. (Optionally `payment.partially_refunded` — currently ignored for revoke per brief; extend only on Shaka's word.)
3. **L2 hardening recommendations (not required for merge, listed honestly):**
   - `consumeClaimAndBind`: for claims with `plan_kind === 'paid'`, require `claim.receipt` non-null (and/or refuse when `env.FAMILIES.get('suby:revoked:' + tokenHash)` is set) so even a leaked pre-payment claim token or post-refund claim could never bind as paid. Today pre-payment leak is already prevented because `claim.token` is never returned before `paid:true`, and `status` refuses `claim_url` once `paid:false` after refund.
   - `attachReceiptByTokenHash` signature already instructed: `(env, tokenHash, receipt)` → updates `claim:<tokenHash>` `receipt` + `plan_kind:'paid'` preserving TTL → updated claim or `null` (our tests mock exactly this contract).
4. **L1 UI hookup (conductor routes):**
   - Read `GET /api/suby/config` → show Card / Apple Pay / Google Pay via Suby rail when `checkout_enabled` (honest note when `false`: show `suby_not_configured` message from checkout POST).
   - POST `/api/suby/checkout` `{ draft }` → redirect to `checkout_url`; handle return query `?suby=return&slug=…&key=…` by polling `GET /api/suby/status?slug=…&key=…` (also poll while buyer is on checkout tab if opened in another tab). Never treat `?suby=return` alone as payment confirmation.
   - Show the exact UI settlement line from §1 alongside the existing wallet-settlement wording, and `KEPT_ONCE_LINE` on receipts.

---

## 8. REAL vs NEXT (honest status)

- **REAL (implemented & unit-tested offline here):** server-to-server Suby v3 session creation with `1200`/`USD` pins; `suby_not_configured` graceful path; strict `suby.fi` URL allowlist on checkout & receipt URLs; hashed-IP checkout rate limit; `status_key` SHA-256 constant-time status gate; WebCrypto HMAC-SHA256 `v1=` + 300 s timestamp window on exact raw body; `evt_` id replay dedupe; `metadata.slug`/`draft_hash` binding; fail-closed amount/currency pins; PII-free receipts via `attachReceiptByTokenHash`; refund/dispute revocation + out-of-order re-grant guard; fixed-code secret-free logs.
- **NEXT / not yet proven live by this lane:** real sandbox call against `api.beta.suby.fi` with a real `sk_sandbox_…` key and real signed delivery from Suby's webhook sender (requires Shaka's Suby account secrets — never tested with fake keys against live API); live UI button in L1 and router mount in `src/index.mjs` (conductor); live partial-refund revoke policy and `dispute.won` re-grant flow (currently `ignored:true` per brief — ops review via dashboard); distributed cross-isolate rate limiting (currently per-isolate Map).
