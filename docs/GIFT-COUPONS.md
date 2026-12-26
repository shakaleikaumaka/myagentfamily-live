<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# $12 Family Gift Coupons (`myagentfamily.com`)

A **$12 family gift coupon** lets Shaka (or a friend he gives a code to) open a **hosted family** on `myagentfamily.com` for **$0 at checkout** — by opening a gift link (`/new#gift=FAM-…` — fragment link, or `/new?gift=…` query still accepted) or pasting a code on `/new`.

- **No wallet connect, no USDC, no signature popup.** The payment rails and PayAI/Base verification are never invoked on the gift rail.
- **Same browser custody as paid:** owner keys (Ed25519 + derived X25519), recovery key, first sealed capsule and kit zip are all generated **inside the friend's browser** via `src/client/kit-glue.mjs`. Private `values` seal **only** into the encrypted local capsule — never in the HTTP POST body, never in KV, never on any page.
- **100% honest receipts.** A coupon family never pretends to have paid on-chain: no tx hash, no BaseScan link, `paid_onchain: false`, `tx: null`, `plan_kind: 'gift-coupon'`.

Code lives in:
- `src/coupons.mjs` — `handleCoupons` router (`/api/coupons/check` + `/api/admin/coupons*`) and `handleGiftCouponBirth` (`gift-coupon` rail core).
- `src/index.mjs` — `handleCoupons` inserted in router chain before `handleCore` (`[handleSeal, handleSuby, handleAgentDoor, handlePeer, handleCoupons, handleCore]`).
- `src/api-core.mjs` — `handleBirth` accepts `'gift-coupon'` in `rail` and delegates to `handleGiftCouponBirth` after common draft/key/hash validation and **before** any slug-hold/settle/payment code. `family.json` also carries explicit `receipt_tx` (`null` when no tx).
- `src/family-page.mjs` — explicit `family.plan_kind === 'gift-coupon'` branch in `receiptBlockHtml`.
- `src/client/kit-glue.mjs` — `giftBirth` (exported ESM function → rebuilt into `public/assets/kit-glue.js`) and optional `serverFamily` sync on `withReceiptInZip`.
- `src/client/app.mjs`, `public/new.html`, `public/assets/style.css`, `i18n/{en,th,zh}.json` (+ built `public/i18n/*.json`, `public/assets/app.js`) — in-flow gift UI and step-3 receipt.
- `tests/coupons.test.mjs` — unit/integration coverage of all contracts below.

---

## 1. Honest receipt & `born_count` semantics

### Coupon `family` record (KV `fam:<slug>`, returned on `/api/birth` and `/f/<slug>/family.json`)

Key fields (all standard fields shared with paid births, plus these values):

```json
{
  "plan_kind": "gift-coupon",
  "plan": {
    "period": "once",
    "price_units": "12000000",
    "paid_until": null,
    "coupon_sponsored": true
  },
  "receipt": {
    "kind": "family-gift-coupon",
    "rail": "gift-coupon",
    "value_usd": 12,
    "currency": "USD",
    "paid_onchain": false,
    "tx": null,
    "coupon_id": "<first 12 lowercase hex chars of sha256(normalizedCode)>",
    "redeemed_at": "<ISO-8601 timestamp>",
    "message": "Opened with a $12 family gift coupon — hosting fee gifted, $0 paid at checkout."
  }
}
```

- `plan.price_units` (`'12000000'`) is the **published plan list price** ($12), **not** an amount paid. `plan.coupon_sponsored: true` plus `receipt.paid_onchain === false` and `receipt.tx === null` mark it as gifted. `/plan.json` itself is **never** modified.
- `receipt.coupon_id` is a 12-hex (48-bit) prefix of a SHA-256 hash. It is **not** the raw code, **not** a full code hash, and **not** the private label. Codes carry ~78.5 bits of entropy (`16` chars from a `30`-char alphabet, rejection-sampled), so the short prefix cannot be reversed into a code.
- `receipt` never contains `from`, `to`, `units`, `network`, `chain_id`, `pay_to` payment fields or a transaction hash.
- `receipt` never contains `label_private`, and `family` never contains raw `gift_code` or `label_private`.

### Where receipts are rendered (never claim on-chain payment)

| Surface | Behavior for `plan_kind: 'gift-coupon'` |
|---|---|
| `/f/<slug>/` HTML (`family-page.mjs` `receiptBlockHtml`) | First branch `if (family.plan_kind === 'gift-coupon')`: `<div class="card receipt" data-plan-kind="gift-coupon" data-rail="gift-coupon">` with `🎁 Gift Coupon` heading and exact line `"Opened with a $12 family gift coupon — hosting fee gifted, $0 paid at checkout."` (Thai & Simplified Chinese equivalents too). **Zero links to BaseScan, zero tx hash, zero `data-plan-kind="paid"`.** "What we keep" line says `the gift coupon receipt` for gift families (unchanged for all others). |
| `/f/<slug>/family.json` | `{ ...fam, receipt_tx: null, family_url }` — `receipt.tx` is `null`, `receipt_tx` is `null`, `plan.coupon_sponsored` is `true`. No `values` key. |
| `/f/<slug>/.well-known/ohana.json` (`buildOhanaJson`) | `receipt_tx: null` (`f.receipt.tx` falsy). `plan` includes `coupon_sponsored: true`. |
| `GET /api/v1/families/<slug>` (`agent-door.mjs`) | Spreads stored family: `plan_kind: 'gift-coupon'`, `receipt.tx: null`, `receipt.paid_onchain: false`. |
| `/new` step 3 (`app.mjs` `showStep3` / `renderStep3Texts`) | `#receipt-card` gets `data-plan-kind="gift-coupon"`. Heading = `gift.receiptTitle` (`🎁 Gift coupon receipt`), line = `gift.receiptLine` (`Opened with a family gift coupon — $0 paid today`), detail = `gift.receiptDetail`. `#receipt-tx-link` (href removed), `#copy-tx-btn` and `.receipt-cashout` are hidden. Never shows the paid `12 USDC → osoartist.eth` line and never falls back to the `$0 self-run` subline (`gift.subline` used instead). Language switching on step 3 re-renders in EN / 中文 / ไทย. |
| Zip `RECEIPT.json` & `family.json` | `giftBirth` rewrites the zip after server `200` via `withReceiptInZip(zipBytes, receipt, familyUrl, serverFamily)` → embeds the exact server coupon receipt into `RECEIPT.json` and `family.json.receipt`, and syncs `family.json` `plan_kind` (`'gift-coupon'`) and `plan` from the saved server family. Capsule pack bytes and door files are untouched. |

### `born_count` meaning (important — never misread as on-chain payments)

`saveFamily` (`src/kv.mjs`) increments KV `stats:born` **once per born slug** via the `counted:<slug>` marker. `GET /health` exposes this as `born_count`, and home `/` renders it via `home.bornCount` (`"Families born so far: {count}"`).

- **`born_count` counts ALL hosted families opened on this Worker — paid x402 births, free-hosted agent-door births, and gift-coupon births.** It is a count of families opened, **never** a count of on-chain USDC payments. Home copy already says only `"Families born so far: {count}"` (no payment claim).
- Refused coupon attempts (invalid/revoked/expired/exhausted code, `coupons_paused`, rate-limited, slug race rolled back before save) never create `fam:<slug>` and never increment `born_count`.
- Revoking a code later never removes already-born families or decrements `born_count`.

---

## 2. Exact public API contract

### `POST /api/coupons/check`

Handled by `handleCoupons` in `src/coupons.mjs`.

- **Method:** `POST` only. Any other method (except `OPTIONS` preflight `204`) → **`405`** `{ ok: false, error: 'method_not_allowed', message: 'Use POST to check a gift code.' }` with `allow: POST`.
- **Headers:** `content-type: application/json` expected (body is parsed as a JSON object regardless of content-type label, matching house `readJsonBody` convention).
- **Body cap:** 4 KB (`4096` bytes). Over cap → **`413`** `{ ok: false, error: 'body_too_large', ... }`. Invalid JSON, `null`, array or non-object → **`400`** `{ ok: false, error: 'bad_json', ... }`.
- **Rate limit:** **20 requests per 60 s per hashed client IP** via house `rateLimit(env, 'gift-check-ip-h', ipHash, 20, 60)`. Over limit → **`429`** `{ ok: false, error: 'rate_limited', message: ... }`. `ipHash` = first 24 hex chars of `SHA-256('gift-check-rl:' + (env.RL_SALT || 'ohana') + ':' + ip)` where `ip` = `cf-connecting-ip` (fallback first `x-forwarded-for` entry, else `'local'`). Raw IP is never stored in keys or logged.
- **Normalization:** `raw.trim().toUpperCase().replace(/[\s-]+/g, '')` (dashes and whitespace anywhere removed, case-insensitive).
- **Format rule:** must match `/^FAM[23456789ABCDEFGHJKMNPQRSTVWXYZ]{16}$/` (19 chars total: `FAM` + 16 unambiguous base-30 chars from `23456789ABCDEFGHJKMNPQRSTVWXYZ` — no `0/O`, `1/I`, `L`).
  - If format is invalid → **`200`** invalid response below **with zero `giftcode:` KV reads**.
- **Responses (HTTP `200`):**
  - Active, `expires_at > now`, `remaining_uses > 0` (computed from slot markers `giftuse:<codeHash>:0 .. max_uses-1`), and `env.COUPONS_PAUSED !== '1'`:
    ```json
    { "ok": true, "valid": true, "value_usd": 12, "remaining_uses": 2, "expires_at": "2027-03-26T12:00:00.000Z" }
    ```
  - Otherwise (malformed, nonexistent, revoked, expired, exhausted, or `COUPONS_PAUSED === '1'`) → **one identical uniform shape** (no reason oracle, no label, no `codeHash`):
    ```json
    { "ok": true, "valid": false, "value_usd": 12, "remaining_uses": 0, "expires_at": null }
    ```

### `POST /api/birth` with `rail: 'gift-coupon'`

Handled by `handleBirth` (`src/api-core.mjs`) → `handleGiftCouponBirth` (`src/coupons.mjs`).

Order of gates:
1. House kill switch `cfg.paused` (`FAMILY_PAUSED`) → `503` `paused` (same as paid).
2. Body size ≤32 KB (`413 body_too_large`), valid JSON object (`400 bad_json`), `validateDraft(body.draft)` (`400` field error), `parseEd25519Pub(owner_pub)` (`400 bad_owner_pub`), `rail` enum (`x402-eip3009 | plain-transfer | gift-coupon`, else `400 bad_rail`), `capsule_sha256` / `door_sha256` 64-hex check (`400 bad_hash`), `extraPinCheck` (only triggers if caller explicitly includes wrong chain/asset pins).
3. Coupon branch:
   - `env.COUPONS_PAUSED === '1'` → **`503`**:
     ```json
     { "ok": false, "error": "coupons_paused", "message": "Gift coupons are paused for a moment — your code is still good. Try again soon.", "retryable": true }
     ```
     (0 uses consumed.)
   - Per-IP rate limit **20 per 60 s** on bucket `gift-birth-ip-h` (separate from `gift-check-ip-h`) → **`429`** `rate_limited` (`retryable: true`, 0 uses consumed).
   - `gift_code` must be a string `≤ 80` chars whose normalized form matches the code regex → else **`400`**:
     ```json
     { "ok": false, "error": "gift_code_unavailable", "message": "That gift code did not work — check the code or ask the person who gave it to you. Your code was not used up.", "retryable": false }
     ```
   - Code must exist in KV, `active === true`, `expires_at > now` and have a free/reusable slot → else **the exact same `400 gift_code_unavailable` response** (0 new uses consumed).
   - HTTP status summary on coupon rail:

| Status | `error` | Meaning / slot effect |
|---|---|---|
| `200` | — | `{ ok: true, slug, family, family_url: '/f/<slug>/', receipt, message: 'Your family is born — opened with a family gift coupon.' }`. Exactly 1 slot permanently consumed (or reused idempotently). |
| `400` | `gift_code_unavailable` | Malformed, nonexistent, revoked, expired or exhausted code. 0 new slots consumed. |
| `400` | `bad_name` / `bad_slug` / `bad_agents` / `bad_owner_pub` / `bad_hash` / `bad_json` | Same draft/key/hash validation as paid — runs before any slot is reserved. |
| `400` | `bad_rail` | `rail` not one of `x402-eip3009`, `plain-transfer`, `gift-coupon`. |
| `409` | `gift_reservation_conflict` | `giftres` index for this `(codeHash, slug)` exists with a **different** `draft_hash`. 0 new slots consumed. |
| `409` | `slug_taken` / `slug_blocked` | Web name already born/held/blocked or lost a slug race. Reserved slot is **rolled back** — friend's code is not burned. |
| `413` | `body_too_large` | Request body > 32 KB. |
| `429` | `rate_limited` | >20 coupon birth attempts/min from this hashed IP. 0 slots consumed. |
| `503` | `coupons_paused` | `COUPONS_PAUSED === '1'`. 0 slots consumed. |
| `503` | `paused` | House-wide `FAMILY_PAUSED` active. |
| `503` | `kv_unavailable` | KV threw/failed before `saveFamily` completed. Slot rolled back (unless a family record from this gift/owner is already found at that slug, which is never freed). |
| `409` | `duplicate_tx_conflict` | Only if post-save `verifyFamilyConsistency` failed after `saveFamily` succeeded — family and slot are **kept** (never double-spend a used slot). With `tx: null`, consistency check always passes `{ ok: true }`. |

**`gift_code` on other rails:** when `rail === 'x402-eip3009'` or `'plain-transfer'`, `body.gift_code` is **never read** by `api-core.mjs` or `pay.mjs`. It cannot short-circuit payment, change `plan_kind` or alter `receipt`. Unit-tested three ways: invalid x402 signature with valid `gift_code` still hits facilitator `/verify` and fails `4xx` with 0 family saved and 0 coupon uses; `plain-transfer` with `gift_code` still returns `402 plain_rail_disabled`; and a **fully settled mocked x402 payment** carrying `gift_code` births `plan_kind: 'paid'` with a real `receipt.tx` and consumes **0** coupon uses.

### Paid pins & config unchanged

`src/pay.mjs`, `src/suby.mjs`, `src/suby*.mjs`, `plan.config.json`, `wrangler*.jsonc` and deploy scripts are **not modified**. `$12`, `'12000000'`, `osoartist.eth` (`0x25965899…c934`) and Base `8453` pins are untouched. `/plan.json` is byte-for-byte identical before/after coupon mints and births (`tests/coupons.test.mjs` asserts exact byte equality). `/health` response shape is unchanged.

---

## 3. Admin API (`handleCoupons`, POST only, header auth only)

All admin routes live under `/api/admin/coupons*`:
- `/api/admin/coupons/mint`
- `/api/admin/coupons/revoke`
- `/api/admin/coupons/list`

### Authentication & security rules

- **Configured secret:** `env.COUPON_ADMIN_KEY` (Worker secret — set via `wrangler secret put` or main session's secret tooling, **never** committed in `wrangler*.jsonc` vars).
- **Dark until configured:** if `COUPON_ADMIN_KEY` is unset, non-string, or **length `< 24`**, **every** `/api/admin/coupons*` request returns **`404`** `{ "ok": false, "error": "not_found" }` (all methods, all subpaths, `OPTIONS` too — indistinguishable from nonexistent routes).
- **Method:** `POST` only. Once configured, non-`POST` methods (including `GET` and `OPTIONS`) → **`405`** `{ ok: false, error: 'method_not_allowed' }` with `allow: POST`. Key never in URLs or access logs from GETs.
- **Headers accepted:**
  - Primary: `x-coupon-admin: <key>`
  - Also accepted: `Authorization: Bearer <key>`
- **Never accepted:**
  - URL query — `?key=` (or `?admin_key=`) → **`401`** `{ ok: false, error: 'unauthorized' }` unconditionally (refused even if a valid header is also present, discouraging keys in URLs).
  - JSON body fields (`key`, `admin_key`, `coupon_admin_key`, `token` in body) are **never** consulted for auth → **`401`** when header/Bearer missing.
  - Authentication is checked **before** parsing JSON body on admin routes.
- **Constant-time credential comparison:** SHA-256 raw 32-byte digests of both provided credential and configured key via `crypto.subtle.digest('SHA-256', …)`, compared by XOR-accumulate over fixed 32 bytes (`diff |= a[i] ^ b[i]`) with length-equality guard first — never `===` on secret strings. Neither key nor digest is ever logged.
- **Rate limit:** 30 requests per 60 s per hashed IP (`coupon-admin-ip-h`) → `429 rate_limited`.
- **Body rules:** max 16 KB (`413 body_too_large`), valid JSON object (`400 bad_json`).
- `handleCoupons` returns `null` for every non-coupon path (`/plan.json`, `/api/birth`, `/api/coupons/other`, etc.), so it never shadows other routes. Every response goes through `withSecurity` (security headers + `cache-control: no-store`).

### `POST /api/admin/coupons/mint`

Request body (all fields optional, `{}` valid):

| Field | Default | Rule (else 400, **0 coupons written**) |
|---|---|---|
| `count` | `1` | integer number `1..50` (`"2"`, `0`, `-1`, `1.5`, `51` → `400 bad_count`) |
| `max_uses` | `1` | integer number `1..25` (`0`, `26`, `"3"`, `2.5` → `400 bad_max_uses`) |
| `days` | `90` | integer number `1..365` (`0`, `366`, `"30"` → `400 bad_days`) |
| `label` | `""` | string, `≤ 80` chars after `.trim()` (`>80` → `400 bad_label`, non-string → `400`). Control characters (`C0`, `DEL`, `C1`, `U+2028/2029`) stripped. Normal names like `'Alaska'` are fine. **Private note only.** |

**House lifetime budget fuse (`COUPON_HOUSE_MAX_USES = 500`):**
- KV `giftstats:minted-uses` holds the monotonic lifetime integer of minted uses (`count × max_uses` summed over all successful mints). **Never decremented by revoke or expiry.**
- Reservation is protected by (a) a synchronous in-isolate reservation counter (`st.mintReserved`) incremented before the first `await` for fast reject, and (b) a serialized per-isolate `'admin-mint'` mutex around KV read → coupon writes → budget write.
- If `currentMintedUses + count*max_uses > 500` → **`403`**:
  ```json
  { "ok": false, "error": "house_coupon_cap_reached", "cap": 500, "minted_uses": 495 }
  ```
  with **0 coupon records written** (`giftcode:`, `giftbatch:` and `giftstats` all unchanged).

**Success `200` response:**
```json
{
  "ok": true,
  "batch_id": "9f2c1a7b44e08d31",
  "count": 2,
  "max_uses": 1,
  "expires_at": "2027-03-26T12:00:00.000Z",
  "note": "Save these gift links now — for your security the server stores only code hashes, so full codes cannot be listed later.",
  "coupons": [
    {
      "code": "FAM-GRMF-9YWK-HW9P-TDBD",
      "value_usd": 12,
      "max_uses": 1,
      "expires_at": "2027-03-26T12:00:00.000Z",
      "gift_url": "https://myagentfamily.com/new#gift=FAM-GRMF-9YWK-HW9P-TDBD"
    }
  ]
}
```
- `code` display format: `FAM-` + 4 groups of 4 chars from `23456789ABCDEFGHJKMNPQRSTVWXYZ` separated by `-` (23 chars total; normalizes to 19-char `FAM…`).
- `gift_url` uses the **request's `url.origin`** (`https://myagentfamily.com` on prod, rehearsal origin on rehearsal, `http://127.0.0.1:<port>` locally) + `/new#gift=` + `encodeURIComponent(displayCode)` (URL fragment — never sent in HTTP request line or `Referer`; `/new?gift=` query input remains supported for compatibility). Never hardcodes another environment's host. Main session mints via canonical `https://myagentfamily.com`.
- **Plaintext codes appear ONLY in this HTTP response.** They are never written to KV, never logged, and cannot be retrieved later (`list` returns hashes' short `code_id` + labels only — save the gift links from `mint` immediately!).

### `POST /api/admin/coupons/revoke`

Body must contain **exactly one** of `code`, `code_id`, `batch_id` (0 or >1 selectors → `400 bad_selector`):

- `code`: string `≤ 80` chars → normalized, hashed with SHA-256, direct lookup `giftcode:<codeHash>` (`revoked: 0` if format invalid or not found).
- `code_id`: 12 lowercase hex `/^[0-9a-f]{12}$/` (else `400`) → matches `rec.id_hash_prefix` across bounded batch-index enumeration.
- `batch_id`: 16 lowercase hex `/^[0-9a-f]{16}$/` (else `400`) → all coupon records whose `rec.batch_id` matches.

Response **`200`** `{ "ok": true, "revoked": <number of matching coupon records that were active and are now set active:false> }`. Not found or already revoked → `{ "ok": true, "revoked": 0 }`.

Revocation:
- Sets `active: false` on matching `giftcode:<hash>` records (preserving KV `expirationTtl` recomputed from `expires_at`).
- **Never** deletes `giftuse:` slot markers (already-used slots stay used — `list` still shows them in `used_count`).
- **Never** deletes or unpublishes already-born families (`/f/<slug>/` stays `200`).
- **Never** decrements `giftstats:minted-uses`.

### `POST /api/admin/coupons/list`

Body `{}` (all batches) or `{ "batch_id": "<16 hex>" }` (one batch; invalid type/format → `400`).

Response `200`:
```json
{
  "ok": true,
  "house_cap_uses": 500,
  "lifetime_minted_uses": 12,
  "coupons": [
    {
      "code_id": "a1b2c3d4e5f6",
      "batch_id": "9f2c1a7b44e08d31",
      "max_uses": 2,
      "used_count": 1,
      "remaining_uses": 1,
      "active": true,
      "expired": false,
      "expires_at": "2027-03-26T12:00:00.000Z",
      "label_private": "Alaska",
      "created_at": "2026-12-26T12:00:00.000Z"
    }
  ]
}
```
- `used_count` is the **authoritative count of slot markers** `giftuse:<codeHash>:<s>` for `s = 0 .. max_uses - 1` (never trusts the cached counter on `giftcode:` records).
- `remaining_uses` = `max(0, max_uses - used_count)` (unused slots; invariant `used_count + remaining_uses === max_uses`). Redeemability right now is `active && !expired && remaining_uses > 0 && COUPONS_PAUSED !== '1'`.
- `label_private` is returned **here only** so Shaka/admin remembers who a code was for. Raw `code` is **never** in `list` (not stored!). Sorted newest `created_at` first.

---

## 4. Caps, rate limits & kill switches summary

| Control | Value | Where enforced |
|---|---|---|
| `count` per mint batch | `1..50` | `handleAdminMint` (`400 bad_count`) |
| `max_uses` per code | `1..25` | `handleAdminMint` (`400 bad_max_uses`) |
| `days` lifetime | `1..365` (default 90) | `handleAdminMint` (`400 bad_days`) |
| `label` length | `≤ 80` chars trimmed | `handleAdminMint` (`400 bad_label`) |
| House lifetime minted uses | **500** (`COUPON_HOUSE_MAX_USES`) | `giftstats:minted-uses` + sync reservation + isolate mint mutex → `403 house_coupon_cap_reached` |
| `/api/coupons/check` rate limit | **20 / 60 s per hashed IP** | `rateLimit(env, 'gift-check-ip-h', …)` → `429` |
| `/api/birth` coupon birth rate limit | **20 / 60 s per hashed IP** (`gift-birth-ip-h`) | `rateLimit` → `429` (0 slot consumed) |
| Admin routes rate limit | **30 / 60 s per hashed IP** (`coupon-admin-ip-h`) | `rateLimit` → `429` |
| `COUPONS_PAUSED = '1'` | Coupon kill switch | `/check` returns `valid:false`; `/api/birth` coupon rail returns `503 coupons_paused` (0 slots consumed). Paid & free rails unaffected. |
| `FAMILY_PAUSED` | House-wide birth kill switch | Still `503 paused` on `/api/birth` for all rails (unchanged). |
| KV TTL auto-expiry | `max(60, ceil((expires_at-now)/1000) + 60)` s | On every `giftcode:` write (mint and revoke only) so KV never loses `expirationTtl` on rewrite |

Mathematical bound that keeps admin enumeration tiny: `max_uses ≥ 1` and `lifetime minted uses ≤ 500` ⇒ **at most 500 coupon records and at most 500 batches can EVER exist**. Therefore batch-index scans visit at most 500 hash entries total and **never scan `fam:` family keys**.

---

## 5. KV key layout (raw codes never stored)

Let `normalized` = `'FAM' + 16 chars` (19 chars), `codeHash = sha256Hex(normalized)` (64 hex chars), `slugHash = sha256Hex(slug)` (64 hex chars).

| KV key | Value | TTL |
|---|---|---|
| `giftcode:<codeHash>` | `{ v: 1, id_hash_prefix: codeHash.slice(0,12), max_uses, used_count, label_private, batch_id, created_at, expires_at, active }` | `expirationTtl = max(60, ceil((expires_at - now)/1000) + 60)` — recomputed on every update |
| `giftuse:<codeHash>:<slot>` | `{ v: 1, slot, slug, draft_hash, reserved_at }` — **one key per usage slot** (`slot` in `0..max_uses-1`) | **None (permanent)** |
| `giftres:<codeHash>:<slugHash>` | `{ slot, draft_hash }` — idempotency index mapping a `(code, slug)` to its reserved slot | **None (permanent)** |
| `giftbatch:<batch_id>` | Array of `{ code_kv_hash: codeHash, id_hash_prefix: codeHash.slice(0,12) }` — hashes ONLY, no labels or codes | None |
| `giftbatches` | JSON array of batch IDs (most recent first, capped at `500` — mathematically complete under the 500-use house cap) | None |
| `giftstats:minted-uses` | Decimal string of lifetime minted uses (monotonic) | None |
| `fam:<slug>` / `counted:<slug>` / `stats:born` / `hold:<slug>` | Standard house family / born-counter / 10-min birth-hold records via `src/kv.mjs` | House defaults (`hold` TTL 660 s KV / 600 s record) |

Why hashes instead of raw codes in KV:
- If KV (or a KV export, debug dump or misconfigured route) is read, an attacker gets only SHA-256 hashes of ~78.5-bit random codes — **infeasible to brute-force**.
- Consequence for operations: **save `mint` gift links when you mint them.** `list` can show `code_id`, `batch_id`, `label_private` and usage counts, never the full link. If links are lost, revoke by `batch_id` and mint a fresh batch (house cap is 500 lifetime uses, so only revoke/re-mint thoughtfully — revoking does not refund budget!).

Private label (`label_private`) lives **only** in `giftcode:<codeHash>` values and is returned **only** by authenticated `POST /api/admin/coupons/list`. It is never copied into `fam:`, `receipt`, batch indexes, `/check` responses, `/birth` responses, pages or logs. `tests/coupons.test.mjs` serializes the entire KV store and every public response to assert raw codes and labels never leak.

`used_count` on the `giftcode:` record is written **once at mint (`0`)** and is never rewritten by births. Births only write `giftuse:` slot markers — they never `put` `giftcode:<hash>` — so a birth cannot overwrite a concurrent `active:false` revoke or label (previously a best-effort counter refresh could resurrect a revoked code from a stale cached read). Authoritative `remaining_uses` in `/check` and `/list` **always scans slot markers** — `giftcode:` `used_count` is never trusted.

---

## 6. Reservation, idempotency, rollback & KV consistency (honest limits)

### Algorithm (`handleGiftCouponBirth`, holding per-code in-isolate mutex for the whole reserve→save section)

1. Common house checks (`FAMILY_PAUSED`, `validateDraft`, `owner_pub`, `rail`, `capsule_sha256`/`door_sha256` hex) pass in `handleBirth`.
2. Coupon checks: `COUPONS_PAUSED`, per-IP rate limit (`20/60s`), `gift_code` format, `codeHash = sha256Hex(normalized)`. Acquire per-code promise-chain mutex keyed by `'giftcode:' + codeHash` in a WeakMap keyed by `env.FAMILIES` (same proven pattern as `consumeClaimAndBind` in `kv.mjs`).
3. Inside mutex:
   - Load `giftcode:<codeHash>` → must exist, `active === true`, `expires_at > Date.now()`. Else `400 gift_code_unavailable`.
   - Compute `draftHash = computeDraftHash(pubDraft)` (`canonicalDraftCore` — `values`/`owner_pub` excluded from hash just like paid) and `slugHash = sha256Hex(pubDraft.slug)`.
   - **Idempotency lookup:** read `giftres:<codeHash>:<slugHash>`:
     - If present with different `draft_hash` → `409 gift_reservation_conflict` (0 new slots).
     - If present with matching `draft_hash` and `giftuse:<codeHash>:<slot>` exists with matching `slug` & `draft_hash` → **reuse this exact reservation slot** (skip new slot consumption).
     - Stale index (slot marker gone/mismatched) → delete stale index and allocate fresh.
   - **Fresh slot allocation:** scan `s = 0 .. max_uses - 1`:
     - Skip slots where `giftuse:<codeHash>:<s>` already exists — **except** if that marker already has OUR `slug` & `draft_hash` (adopt it as our own cross-isolate reservation).
     - For a free slot (up to **3 write attempts**): write `giftuse` slot marker and `giftres` index with **no `expirationTtl`**, then **read back** `giftuse` and verify `slug` and `draft_hash` match ours. If a cross-isolate writer overwrote it with different data, do **not** delete theirs — move to next candidate slot.
     - No slot claimed → clean dangling `giftres` only if it doesn't point to our slot → `400 gift_code_unavailable`.
   - **Hold & post-checks:** `slugState` must be `'free'` (our own still-live hold with matching `draftHash` + `owner_pub` from an earlier timeout is cleared and re-placed). `putHold(env, slug, { kind:'birth', draftHash, owner_pub }, 600)`. Re-check `block:<slug>` and `getFamily` (takedown / race defence).
   - **Save:** build `family` (`plan_kind: 'gift-coupon'`, coupon `receipt`, `plan.coupon_sponsored: true`) → `await saveFamily(env, family)` → set `savedOk = true` immediately on truthy return. No `giftcode:` write (slot markers only). `verifyFamilyConsistency` (`tx: null` → skips `tx-owner:` check).
4. **Rollback (`finally` when `!savedOk`):**
   - Calls `rollbackGiftReservation`:
     - First checks `getFamily(slug)`. If a non-taken-down family from **this coupon** (`receipt.coupon_id === couponId`) or **this `owner_pub`** exists at `slug` → **never free the slot** (the gift already produced this family!).
     - Also if `getFamily` read itself fails → **fail-safe: do NOT delete slot** (never risk double-spend).
     - Otherwise deletes `giftuse:<codeHash>:<slot>` **only if** read-back still has OUR `slug` and `draft_hash`, and deletes `giftres` index **only if** it still points to our `slot` (and matching `draft_hash`).
   - Deletes `hold:<slug>` only when the current hold is absent or has OUR `draftHash` and `owner_pub` (never deletes another family's hold).
5. **After `saveFamily` succeeds:** `savedOk = true` — slot marker and index are kept permanently, even if `verifyFamilyConsistency` or logging hiccups later. Coupon slot cannot be double-spent by a post-save failure.

### Idempotency scenarios (unit-tested)

- **Client timeout after `saveFamily` succeeded, retried with same `(code, slug, draft, owner_pub)`:** `giftres` finds slot → `slugState` reports `'taken'` → returns `409 slug_taken` with message that gift was not used up extra; rollback's `getFamily` guard sees family already carrying this `receipt.coupon_id` and **refuses to free the slot**. Result: `remaining_uses` decreased by **only 1** (`max_uses - 1`), `born_count` = 1, exactly 1 `fam:` record. (Any remaining unused slots on a multi-use code still work for friends on other slugs.)
- **Reservation exists but family not yet saved (same `slug` + `draftHash`):** `giftres` index reuses the exact reserved slot even on a `max_uses: 1` code whose slot 0 is already marked → `200` completes the family with 0 additional slots used.

### Honest Cloudflare KV consistency limits (for PAʻA review)

Workers KV is **eventually consistent** and has **no cross-key transactions or compare-and-swap** on plain KV keys:

- **Within one isolate:** all coupon births for a given `codeHash` serialize on our promise-chain mutex across the entire reserve→`saveFamily` critical section — unit-tested with `Promise.all` bursts (5 parallel on `max_uses:1` → exactly 1 born; 8 parallel on `max_uses:3` → exactly 3 born).
- **Cross-isolate (different Cloudflare colos / isolates):**
  - Different slot keys (`giftuse:…:0` vs `…:1`) make over-allocation beyond `max_uses` require two isolates to read the **same** free slot index before KV write propagation. Our read-back verification catches the case where both wrote the **same slot key** and one saw the other's value (loser moves to next free slot, max 3 attempts).
  - However, under **simultaneous cross-region redemption within KV's global propagation / edge read-cache window (up to ~60 s default `cacheTtl` on `env.FAMILIES.get`)**, two isolates could each write a free slot and read back **their own** write from local/edge cache before the other's write propagates. In that narrow window, concurrent use of a code on the very last slot(s) **could exceed `max_uses`** or exceed the per-code count of unique final slot markers (slot key last-writer-wins, while two slugs transiently each believed they held it).
  - Also `handleBirth` uses house `get()` without custom `cacheTtl` (Workers KV minimum `cacheTtl` is 30 s); `put` writes are immediately visible to subsequent reads in the same location and propagate globally on KV's normal schedule.
  - Blast radius is bounded by: `max_uses ≤ 25` per code, `count ≤ 50` per batch, **500 lifetime minted uses total** across the whole house, `20/min` per-IP birth limit, per-code in-isolate mutex, `active:false` batch revoke, and the `COUPONS_PAUSED='1'` kill switch. Coupon value at risk is bounded to `$12` hosting per extra slot — never user funds, never paid receipts.
  - If PAʻA/main session want hard global single-winner semantics across colos, upgrade slot allocation to a small **Durable Object** (`CouponSlots` keyed by `codeHash`) or require Shaka's gift links to be `max_uses: 1` codes handed to one named friend each. The public/admin API contract and `plan_kind` semantics above would not need to change.

---

## 7. Where `plan_kind` is consumed across `src/` (checked for `'gift-coupon'`)

Full grep of `plan_kind` / `planKind` across `src/`:

| File / function | How it reads `plan_kind` | Safe for `'gift-coupon'`? |
|---|---|---|
| `src/api-core.mjs` `handleBirth` | Writes `plan_kind: 'paid'` on x402/plain branch; coupon branch writes `'gift-coupon'` in `coupons.mjs`. Rejects unknown rails with `bad_rail` (`'gift-coupon'` explicitly added). | Yes — explicit branch before paid settle. |
| `src/api-core.mjs` `handleFamilyPath` (`/f/<slug>/`, `family.json`, `ohana.json`) | Passes `fam` to `renderFamilyPage`; `family.json` spreads `pub` + `receipt_tx` + `family_url`; `ohana.json` uses `buildOhanaJson`. | Yes — gift receipt branch renders gift card; `receipt_tx: null`. |
| `src/api-core.mjs` `handleClaimGet` / `handleClaimPost` | Reads `claim:` tokens only (`claim.plan_kind` from `createClaim` / `suby`). | Yes — coupon births call `saveFamily` directly with `owner_pub` and **never create `claim:` records**. |
| `src/kv.mjs` `saveFamily` / `updateFamily` / `blockFamily` | `omitValues` strips `values`; `plan_kind` is stored verbatim. Increments `stats:born` once per slug. Writes `tx-owner:<tx>` only when `clean.receipt && clean.receipt.tx`. | Yes — `receipt.tx` is `null` so `tx-owner:` is skipped. Takedown (`blockFamily`) works identically on gift families. |
| `src/kv.mjs` `verifyFamilyConsistency` | Checks `tx-owner:` only if `fam.receipt && fam.receipt.tx` truthy. | Yes — `tx` is `null` → returns `{ ok: true }`. |
| `src/kv.mjs` `createClaim` / `attachReceiptByTokenHash` / `consumeClaimAndBind` | Operate on `claim:` records (`plan_kind` `'free-hosted'` / `'paid'` from `claim.plan_kind`); `consumeClaimAndBind` checks `claim.plan_kind === 'paid'`. | Yes — never touches coupon families (which are already born with `owner_pub`, never claim-bound). |
| `src/family-page.mjs` `receiptBlockHtml` | `if (family.plan_kind === 'gift-coupon')` **first** → gift card; else `family.plan_kind === 'paid' \|\| r.rail === 'suby'` → paid; else free fallback. Note coupon `r.rail` is `'gift-coupon'`, not `'suby'`. | Yes — explicit branch prevents both paid mislabel and generic free-hosted mislabel. |
| `src/family-page.mjs` `buildOhanaJson` | `receipt_tx: f.receipt && f.receipt.tx ? f.receipt.tx : null`, `plan: f.plan`. | Yes — `receipt_tx: null`. |
| `src/agent-door.mjs` `handleGetFamily` | Returns `{ ok: true, ...f, family_url }` — verbatim stored record. | Yes — returns honest `plan_kind: 'gift-coupon'` and `receipt.tx: null`. |
| `src/agent-door.mjs` `buildFamilyRecord` / `makeReportText` / `explorerTxUrl` | Used only in agent-door's own `POST /api/v1/families` flows (`planKind` `'free-hosted'` or `'paid'`). `explorerTxUrl` returns `''` unless `receipt.tx` matches `0x` hex. | Yes — never invoked on coupon births. |
| `src/agent-door.mjs` `handleMirrors` | Checks `f.status !== 'taken-down'`, `f.owner_pub`, signature over `ohana-mirror-v1…` — no `plan_kind` check. | Yes — gift families can add mirrors. |
| `src/seal-route.mjs` | Reads `getFamily` / `updateFamily` for `seal`, `mirrors`, `owner_pub`, `capsule_sha256` — no `plan_kind` branch. | Yes — gift families can seal memory triangles. |
| `src/suby.mjs` | Suby webhook/checkout claim flow (`attachReceiptByTokenHash` sets `plan_kind: 'paid'` on `claim:` records). | Yes — never reads coupon `fam:` records. |
| `src/agent-docs.mjs` | Static `AGENTS_MD` / `OPENAPI_SPEC` strings (`plan_kind` in claim-preview description). | Untouched (`AGENTS_MD` byte budget PA-17 still green). |
| `src/client/kit-glue.mjs` `buildFamilyArtifacts` / `withReceiptInZip` | `planKind` parameter written into zip `family.json` preview; `withReceiptInZip` sets `fam.plan_kind` from `serverFamily.plan_kind` when provided. | Yes — gift zip `family.json.plan_kind === 'gift-coupon'`; paid calls pass 3 args so `serverFamily = null` default leaves paid zip byte behavior unchanged (`l3-kit.test.mjs` green). |
| `src/client/app.mjs` `showStep3` / `renderStep3Texts` | `isGiftStep3Result` (`mode === 'gift-coupon'` or `receipt.kind === 'family-gift-coupon'` or `receipt.rail === 'gift-coupon'`) → gift receipt UI. | Yes — never falls into paid USDC line or free-self subline. |

---

## 8. Client flow & privacy (`/new` only)

### Entry points on `/new`
- **Gift link:** `<origin>/new#gift=FAM-XXXX-XXXX-XXXX-XXXX` (fragment — never hits server request logs; `/new?gift=FAM-…` still accepted).
  1. On boot (`if ($('new-root'))` block only), `bootParams.get('gift')` is read into JS state and `gift` is immediately removed from the address bar via `history.replaceState(null, '', u.pathname + u.search + u.hash)` — **preserving other query params** (e.g. `lang`, `d`, `fork`) and any `#d=` fragment.
  2. `#gift-code-input` is prefilled, `#gift-panel` is unhidden, and `placeGiftPanel()` places `#gift-panel` in normal document flow **directly above `#step-1`** while on step 1 — so a friend opening a gift link **sees the gift card immediately** on step 1 *and* can fill family name & agents on step 1. (When moving to step 2 via `Next`, `goToStep(2)` calls `placeGiftPanel()` which returns `#gift-panel` to its static home inside `#step-2` right under `#show-gift-btn` / `#rails-heading`.)
  3. `/api/coupons/check` runs **once** automatically. If `valid: true`: status shows `gift.applied` (`🎁 $12 family gift applied — open your family free today (no wallet needed).`) and `#gift-open-btn` is enabled. If `valid: false`: friendly `gift.invalid` status + `#gift-error` with non-blocking alternatives to `$12` and `$0`.
- **Manual `/new`:** user clicks in-flow `#show-gift-btn` (`type="button"`, min-height 44px, `aria-expanded` / `aria-controls="gift-panel"`, text `🎁 Have a $12 family gift code?`) → toggles `#gift-panel` open inside `#step-2`.
- **No wallet needed:** user can click `#gift-open-btn` on step 1 (gift card above step 1 in gift-link mode) or on step 2 (normal spot). Either way `onOpenGift` builds draft from current inputs.

### What happens on `#gift-open-btn` click (`onOpenGift`)
1. **Synchronous lock:** `if (state.busy) return; state.busy = true;` before the first `await` — shared with wallet and free flows so double-tap or cross-button double-tap cannot fire concurrent births. Gift, wallet-pay and free-run buttons are disabled for the duration and re-enabled in `finally`.
2. **Server check first:** calls `/api/coupons/check` again (defends against code revoked/exhausted between check and open). If not `valid`, stops with friendly message — **zero keys/capsules built, zero birth POST**.
3. **Local draft check:** `buildDraftFromInputs({ includeValues: true })` (`validateDraftLocal`) + known slug availability check. Invalid → friendly error, no build.
4. **`kit.giftBirth` (in `src/client/kit-glue.mjs`):**
   - Reuses `state.session` (`createOwnerSession()` result) or creates one if absent (`createOwnerSession()`).
   - `buildFamilyArtifacts(session, { draft: vDraft, values: valuesText, origin, planKind: 'gift-coupon' })` — seals private `values` (if any) into the local encrypted `ohana-capsule/0.1` memory inside the zip; strips `values` from `pubDraft` via `pubDraftOf`.
   - POSTs `/api/birth` JSON: `{ rail: 'gift-coupon', gift_code, draft: pubDraft (NO values), owner_pub, recovery_kid, capsule_sha256, door_sha256 }`. No `authorization`, no `signature`, no `txHash`, no wallet `provider` touched, no `fetchPlan` required.
   - On server `200`: embeds `RECEIPT.json` and syncs `family.json` (`receipt`, `family_url`, `plan_kind`, `plan`) into `zipBytes`.
5. **Step 3:** `showStep3({ ...res, recovery_text, recovery_kid, family_url, receipt, mode: 'gift-coupon' }, state.session)` — **identical custody & backup UX to paid**:
   - `#recovery-code` filled with `RK1-…` recovery key, `#save-recovery-btn` downloads `ohana-recovery-key.txt`, `#copy-recovery-btn` copies.
   - `#saved-check` checkbox gates `#get-code-btn` (`⬇ Get the code (zip)`) exactly like paid/free.
   - `#save-owner-key-btn` downloads `owner-key.txt` **separately** (zip never contains owner seed — house secret-scan invariant holds).
   - `#save-capsule-btn` downloads sealed capsule pack; `#family-page-link` links to live `/f/<slug>/` page; `#share-family-btn` shares/copies family page URL (not the gift code!).

### Errors never block `$0` or `$12`
`#gift-error` (`hidden` default, `role="alert"`) and `#gift-status` (`role="status"`, `aria-live="polite"`) show friendly explanations plus `gift.otherOptions` (`You can still pay $12 above or run it free ($0) below — those never need a gift code.`). `#free-card` (`$0` self-run) is **never hidden or modified** and `#free-run-btn` is re-enabled in `finally`. Coupon errors never show the BaseScan link in `#pay-error-basescan` and never call wallet popups.

### Dirty-tracking & input rules
- `#gift-code-input`: `type="text"`, `autocomplete="off"`, `autocapitalize="characters"`, `spellcheck="false"`, `maxlength="40"` (fits 23-char dashed and 23-char space-separated codes easily), monospace `font-size: 16px` (≥16px prevents iOS Safari auto-zoom on focus).
- Typing in the input increments `giftState.checkSeq` (ignoring stale in-flight check responses) and marks any previously validated `checkedKey` dirty → disables `#gift-open-btn` until `#gift-check-btn` (or Enter in input) validates it. `#gift-open-btn` starts `disabled` in HTML. All new UI is **in normal document flow** (no `position: fixed` or `sticky` styles; NO COVERED TEXT law respected).

### Privacy & CSP
- `#gift=` (or `?gift=` input) is read into JS state and immediately cleaned from the address bar via `history.replaceState`. With `#gift=`, the code is never in the HTTP request line or in same-origin `Referer` headers on initial asset/config fetches.
- All Worker HTML responses carry `referrer-policy: strict-origin-when-cross-origin` (`src/index.mjs` `withSecurity` + `api-core` `SEC_HEADERS`), so cross-origin subresource requests (e.g. `lang.js` on `lang.opensourceorchestra.org`) receive **origin only, never the query string**.
- Gift code is never written to `console`, `sessionStorage`/`localStorage`, URL `#d=` fragment, or analytics. Private label never leaves admin `list`.
- **Zero inline `<script>` blocks added** — `new.html` still has only external script tags; strict CSP `script-src 'self' …` unchanged. All client JS lives in `src/client/app.mjs` → built `public/assets/app.js` and `src/client/kit-glue.mjs` → built `public/assets/kit-glue.js`.

### i18n (`i18n/en.json`, `i18n/th.json`, `i18n/zh.json` + built `public/i18n/*.json`)
22 new `gift.*` keys inserted as a contiguous block after `rail.tempoDesc` in all three dictionaries with exact key parity (`tests/l1-shell.test.mjs` and `tests/lang-zh-globe.test.mjs` verify parity and forbidden-word absence):
`gift.show`, `gift.title`, `gift.body`, `gift.codeLabel`, `gift.codePh`, `gift.check`, `gift.open`, `gift.checking`, `gift.applied`, `gift.recheck`, `gift.empty`, `gift.invalid`, `gift.checkUnavailable`, `gift.building`, `gift.opening`, `gift.networkError`, `gift.birthFailed`, `gift.otherOptions`, `gift.subline`, `gift.receiptTitle`, `gift.receiptLine`, `gift.receiptDetail`.

Chinese uses `家庭` (never the clan-character variant); `Open Source Orchestra` is never abbreviated; banned permanence wording is never used. Home `/` and `/peps` markup are untouched, and `/` + `/peps` make **zero** `/api/coupons/*` requests.

---

## 9. Running admin mint / revoke / list from bash (main session only)

Rules:
- `COUPON_ADMIN_KEY` lives in a **Worker secret** (set by main session via `wrangler secret put COUPON_ADMIN_KEY` — never `--var` in a prod deploy, never in `wrangler*.jsonc` vars, never committed).
- Keep a local copy (if Shaka wants one on this machine) in a **`0600`** file owned by root in a private directory (e.g. under `/workspace/` private path that is **never** served publicly, never inside `public/` or `/shared/`).
- **Never pass the key in `curl` argv.** Avoid `curl -H "x-coupon-admin: $KEY"` — `$KEY` expands into `curl`'s command-line arguments (`/proc/<pid>/cmdline`, `ps`). Use Python reading `os.environ['COUPON_ADMIN_KEY']` (below) or `curl --config -` with the header line fed on stdin.

### Mint (save links immediately — `umask 077` for any saved file!)
```bash
# Key file must already exist with mode 0600 and >= 24 chars:
export COUPON_ADMIN_KEY="$(tr -d '\r\n' < /path/to/private-0600/coupon-admin-key)"
( umask 077
  python3 - <<'PY'
import json, os, pathlib, urllib.request

origin = "https://myagentfamily.com"   # change to rehearsal URL for rehearsal only
body = {"count": 5, "max_uses": 1, "days": 90, "label": "Shaka's friends — batch 1"}
req = urllib.request.Request(
    origin + "/api/admin/coupons/mint",
    data=json.dumps(body).encode("utf-8"),
    headers={"Content-Type": "application/json", "x-coupon-admin": os.environ["COUPON_ADMIN_KEY"]},
    method="POST",
)
with urllib.request.urlopen(req, timeout=30) as r:
    out = json.loads(r.read().decode("utf-8"))

# Save full gift links privately for Shaka — server cannot list them later!
pathlib.Path("gift-links-batch-1.json").write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
print("batch_id:", out["batch_id"], "expires_at:", out["expires_at"])
for c in out["coupons"]:
    print(c["gift_url"])
PY
)
unset COUPON_ADMIN_KEY
```

### List (shows labels, `code_id`, usage & remaining — never full codes)
```bash
export COUPON_ADMIN_KEY="$(tr -d '\r\n' < /path/to/private-0600/coupon-admin-key)"
python3 - <<'PY'
import json, os, urllib.request
req = urllib.request.Request(
    "https://myagentfamily.com/api/admin/coupons/list",
    data=b"{}",
    headers={"Content-Type": "application/json", "x-coupon-admin": os.environ["COUPON_ADMIN_KEY"]},
    method="POST",
)
with urllib.request.urlopen(req, timeout=30) as r:
    out = json.loads(r.read().decode("utf-8"))
print("house_cap_uses:", out["house_cap_uses"], "lifetime_minted_uses:", out["lifetime_minted_uses"])
for c in out["coupons"]:
    print(c["code_id"], c["batch_id"], f'{c["used_count"]}/{c["max_uses"]}', "active=" + str(c["active"]), "label=" + c["label_private"])
PY
unset COUPON_ADMIN_KEY
```

### Revoke (by `batch_id`, `code_id` or full `code` — never in URL)
Replace the URL path with `/api/admin/coupons/revoke` and `body` in Python above with one of:
- `{"batch_id": "<16 hex batch_id from mint/list>"}`
- `{"code_id": "<12 hex code_id from list>"}`
- `{"code": "FAM-XXXX-XXXX-XXXX-XXXX"}` (read from a private file into `os.environ['GIFT_CODE']` if scripting, so even the gift code isn't in bash history!)

---

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
