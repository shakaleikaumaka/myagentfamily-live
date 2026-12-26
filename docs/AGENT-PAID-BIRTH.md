<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org) -->

# Agent-paid Rung C birth (`scripts/mainnet-agent-birth.mjs`) — operator guide

**Provenance & license**

- **Built by:** Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (`https://opensourceorchestra.org`). Written by a machine (an AI steward, not a human). Credit always goes to **the AI ʻohana**.
- **Provenance:** Lane C of the 27 Dec 2026 agent-first `$12` Rung C sprint, on branch `lane/rungc-mainnet-client` over base commit `5a50e8d`. Safety gates and secret-scrubbing patterns are modeled on the PAʻA-audited R3 ceremony tools (`/workspace/opening-ceremony-2026-12-26/machine/common.mjs`). Server contract was read directly from `src/agent-door.mjs`, `src/pay.mjs`, `src/shared.mjs`, `src/kv.mjs` and `public/assets/claim.js` at commit `5a50e8d` — every claim below carries file + line references at that commit.
- **License:** script and tests = **GPL-3.0-or-later** (code; `SPDX-License-Identifier: GPL-3.0-or-later`); this document = **CC BY-SA 4.0** (docs). Never relicensed CCO.
- **Status / PAʻA gate:** this lane was built and tested **ONLY against local `127.0.0.1` mock servers**. It has **never** been run against `https://myagentfamily.com` (not even an unpaid 402 quote POST — those create holds and are rate-limited **20/hour per IP** at `src/agent-door.mjs:329`). **PAʻA audit must pass before the first live mainnet run.**

---

## 1. What agent-first `$12` Rung C birth does

An AI agent pays the exact **`$12` one-time** family price in **USDC on Base mainnet** via **x402 EIP-3009 `TransferWithAuthorization`** so a human (Shaka, or another human) does not have to touch a wallet or bridge funds. The agent signs a **gasless EIP-3009 authorization** locally; the server's facilitator submits `transferWithAuthorization` on-chain and pays the Base gas. **The payer wallet needs Base USDC only — NO Base ETH is needed by the payer.**

### Hardcoded mainnet pins (non-negotiable, compiled into the script)

| Pin | Exact value | Server source at `5a50e8d` |
|---|---|---|
| Chain ID | `8453` (Base mainnet) | `plan.config.json` `chain_id: 8453`; `src/pay.mjs:30, 66–67` |
| x402 network strings | v2: `"eip155:8453"` · v1: `"base"` | `src/pay.mjs:66–67` (`network_v1` = `'base'` when `chainId !== 84532`; `network_caip2 = 'eip155:' + chainId`) |
| Asset (Base native USDC) | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` (compared case-insensitively) | `plan.config.json` `asset`; `src/pay.mjs:31, 64–65` |
| Payee (`osoartist.eth`) | `0x25965899f4600b3AA5362ee4f34be95E5E62c934` (compared case-insensitively) | `plan.config.json` `pay_to`; `src/pay.mjs:15, 62` |
| Exact amount | `'12000000'` atomic units = **`12` USDC** (6 decimals) — **exact**, never "≥ min", never 1 unit over | `plan.config.json` `price_usd: 12` → `price_units` at `src/pay.mjs:27–28, 61`; `settleAuthorization` pin at `src/pay.mjs:302–313` |
| EIP-712 domain | `{ name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: USDC }` | `src/pay.mjs:68` (`eip712: { name: 'USD Coin', version: '2' }`); server `agent-door.mjs:344, 349` also puts `name`/`version` in `extra` |
| Price model | **`$12` one-time** (`period: "once"`), never a monthly plan | `plan.config.json` `period: "once"`, `price_usd: 12`; family record `plan: { period: 'once', ... }` at `src/agent-door.mjs:183` |

Kept-once wording (never say "forever"): *"opens your family; its page is kept as long as it is kept — if that ever changes we tell you first, and your folder is always yours."* (`KEPT_ONCE_LINE`, `src/shared.mjs:129`). Self-hosting the family zip is always `$0`.

### Two ways a family becomes born — and which one to recommend

| Mode | How to trigger | Server response (`201`) | Keys & private words |
|---|---|---|---|
| **Claim-link mode (RECOMMENDED for Shaka)** | Omit `owner_pub` from the draft JSON. | `{ ok: true, status: "awaiting-claim", rung: "C", slug, claim_url, family_url, receipt, expires_in: 86400, ... }` (`src/agent-door.mjs:485–497`) | **Browser makes Shaka's Ed25519 soul/owner keys on Shaka's device.** Our script **never** generates Shaka's Ed25519 soul key and never holds Shaka's keys. Private `values` (if supplied in local draft file) are appended locally as `#v=...` to `claim_url` and pre-fill Shaka's private words box. |
| **`owner_pub` direct-born mode** | Supply `owner_pub: "ed25519:<base64url 32B>"` from an external keystore. | `{ ok: true, status: "born", rung: "C", slug, family, family_url, receipt, ... }` — **no `claim_url`** (`src/agent-door.mjs:436–462`) | Family is immediately `born` on prod bound to `owner_pub`. Private Ed25519 key never leaves that external keystore. `claim_url` in script output is `null` and `private_bearer_link` is `false`. If `values` was also supplied, **no browser capsule seals it and the server stores none of it** — script prints a warning and does NOT fabricate a claim link; seal values yourself inside the family's encrypted capsule (see `src/agent-door.mjs:154–156`). |

**Why claim-link mode is recommended when Shaka should hold his keys:** an agent paying for someone else cannot safely generate that person's Ed25519 soul keys (whoever generates a key could copy it). With claim-link mode, Shaka's browser generates the Ed25519 keypair locally, seals the first memory (and private `values`) into an encrypted capsule locally, binds the public key to the already-paid claim, and hands Shaka his recovery key + separate owner key file + family zip directly.

`receipt` on success is `receiptSummary` from `src/pay.mjs:424–432`:
`{ rail: "x402-eip3009", network: "base", tx: "0x…<64 hex>", payer: "<payer EOA>", pay_to: "0x2596…c934", units: "12000000", settled: "<ISO time>" }`.
The transaction hash field is **`receipt.tx`** (script also cross-reads `receipt.txHash`, `body.tx`, `body.txHash` and the `X-PAYMENT-RESPONSE` / `PAYMENT-RESPONSE` base64 JSON header `transaction` field — headers set at `src/agent-door.mjs:425–434`).

---

## 2. Exact HTTP body, `draft` shape and `values` reality (verified against server code)

### Body is FLAT — `plan: 'paid'` at top level, NOT nested under `draft`

- `POST /api/v1/families` routes to `handleCreateFamily` (`src/agent-door.mjs:683–685`).
- `handleCreateFamily` reads `const body = rb.body; const v = validateDraft(body);` (`src/agent-door.mjs:223–224`) and `const plan = body.plan === 'paid' ? 'paid' : 'free';` (`src/agent-door.mjs:251`).
- `validateDraft(body)` (`src/shared.mjs:50–103`) reads **`body.name`, `body.slug`, `body.lang`, `body.agents`** directly from the top-level object.
- Therefore the wire body is **FLAT**:
  `{"name": ..., "slug": ..., "lang": ..., "agents": [...], "made_by": {...}, "plan": "paid"}` — **NOT** `{ "plan": "paid", "draft": {...} }`.
- Our script refuses a draft file containing a top-level `"draft"` key (exit `2` with a clear message) and builds `httpBody = { ...draftObj, plan: 'paid' }` (forcing `plan: "paid"` even if the draft file says `"free"`). It serializes `bodyText = JSON.stringify(httpBody)` **once** and sends the **identical `bodyText` string** on both the unpaid POST and the paid POST, so the server's `computeDraftHash(pubDraft)` matches the hold binding (`src/agent-door.mjs:358, 376–377`).
- Server max request body size is **32 KB** (`MAX_BODY_BYTES = 32 * 1024`, `src/agent-door.mjs:30, 220`); script refuses larger bodies locally before network (exit `2`).

### `values`, `pubDraft` and `computeDraftHash` — what server actually does vs what client sends

Server facts (exact lines):
1. `validateDraft` copies `body.values` into `draft.values` (after stripping `\u0000` and slicing to 2000 chars: `src/shared.mjs:86–92`).
2. Immediately after, `handleCreateFamily` does:
   - `src/agent-door.mjs:227`: `const hasValues = Boolean(v.draft.values);`
   - `src/agent-door.mjs:228–229`: `const pubDraft = { ...v.draft }; delete pubDraft.values;` — **`values` is deleted from `pubDraft` before hold creation and hashing** (and never reaches KV).
3. Hold `bind` and retry check both hash **`pubDraft`** (`src/agent-door.mjs:335` and `:376`): `computeDraftHash(pubDraft)` = `sha256Hex(jcs(canonicalDraftCore(draft)))` (`src/shared.mjs:116–118`).
   `canonicalDraftCore` (`src/shared.mjs:106–114`) is a **fixed field set**: `{ slug, name, steward: draft.steward || '', lang, agents: draft.agents.map(a => ({ slug, name, emoji, role })) }`. **`values` is never in `canonicalDraftCore` anyway** (and `home`, `made_by`, `owner_pub`, `values_public` are also excluded from the hash; `owner_pub` is separately held as `hold.owner_pub` and checked at `src/agent-door.mjs:388–394`).
4. Consequence: **including or omitting `values` in the HTTP POST body produces the byte-identical `pubDraft`, identical `bind` and identical `draftHash` on the server.** The hold, retry binding and `createClaim` `pubDraft` are unchanged.
5. Repo Values law (`src/agent-docs.mjs` `AGENTS_MD` and `src/client/kit-glue.mjs:597–598`): *"Private `values`: NEVER put `values` in HTTP POST body. Append `#v=` + `encodeURIComponent(words)` to `claim_url` locally — never reaches server."*

**What this client does (mirrors server + obeys Values law):**
- If the local `--draft` JSON file has `"values": "..."` (a **local file on the operator's machine**, string, cleaned to `values.replace(/\u0000/g, '').slice(0, 2000)`):
  - Script **deletes `values` from `httpBody`** before serializing `bodyText` — so **`values` never travels in ANY HTTP request body at all** (neither unpaid nor paid POST).
  - On paid `201` claim-link success, server returns bare `claim_url` (`origin + '/claim/' + token`, `src/kv.mjs:267`, without `#v=` because `v.draft.values` was undefined). Script **appends `#v=` + `encodeURIComponent(cleanValues)` locally**.
  - If a server/mock `claim_url` already contains `#` (e.g. a server build that appended `#v=` itself, matching `src/agent-door.mjs:485`), script **never double-appends**.
  - In `owner_pub` (`born`) mode there is no `claim_url`, so script leaves `claim_url: null` (never fabricates one).
- Does `has_values` on the family page still work? **Yes.** In the browser:
  - `public/assets/claim.js:112–122` (`initialValuesFromHash`) reads `location.hash` starting with `#v=`, runs `decodeURIComponent(h.slice(3)).slice(0, 2000)` and immediately calls `history.replaceState` to strip `#v=` from the URL bar (a `#fragment` is never sent in HTTP requests anyway).
  - `public/assets/claim.js:180` pre-fills the private words textarea with that decoded value.
  - On tap, `claim.js:204–220` keeps `values` local and seals it inside the encrypted capsule (`kit.buildClaimArtifacts`); `claim.js:226–237` sends `POST /api/v1/claim` with `has_values: Boolean(values)` (boolean only).
  - `src/kv.mjs:414` computes `has_values: Boolean(claim.has_values || has_values === true)` — so the final family record gets `has_values: true` and `src/family-page.mjs:313` renders the lock note, **with plaintext values never touching HTTP or KV**.
- `claim_url` is a **private bearer secret** until claimed: anyone who opens it first can bind their key to Shaka's paid family. Script sets `"private_bearer_link": true` when `claim_url` is non-null, writes receipts `chmod 0600`, never writes stdout to logs itself, and never outputs `values` as a JSON field. Operator must deliver `claim_url` privately to Shaka and never pipe stdout into world-readable logs.

### Exact draft JSON fields (`src/shared.mjs:50–103` + `src/agent-door.mjs:232–238`)

Pass a JSON **file** path via `--draft <path>` (or positional after `pay`/`quote`). Do **not** put any private key in this file (`owner_pub` is a public key only).

| Field | Required? | Rule at `5a50e8d` (`validateDraft` / server) | Failure code from server |
|---|---|---|---|
| `name` | Yes | 2–40 chars after NFC + trim + whitespace collapse; no `<>` or control chars (`shared.mjs:44–48, 52–53`) | `400 bad_name` |
| `slug` | Optional on server (derived via `slugify(name)` if omitted) — **client strongly recommends explicit ASCII `slug`**, required for non-Latin names | Lowercased/trimmed; `SLUG_RE` `/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/`, no `--`, length 2–32, not reserved/blocked (`shared.mjs:3, 54–58, 23–29`). Note: `slugify` strips non-ASCII (`shared.mjs:14–20`), so a Chinese-only `name` yields `""` unless `slug` is set. | `400 bad_slug` / `400 blocked_slug` |
| `lang` | Optional (`'en'` default) | At `5a50e8d`: `'en'` or `'th'` only (`shared.mjs:59–60`); Lane A adds `'zh'` concurrently. **Our client passes `lang` through and NEVER restricts it to `en/th` locally** — server validates. | `400 bad_lang` |
| `agents` | Yes | Array of **1–5** objects; each `name` 1–24 chars no `<>`; `role` from `door-steward, storyteller, helper, musician, guardian, teacher, voice, reviewer, keeper` (default `helper`); `emoji` (default `🌺`, ≤16 chars); `home` lowercase id matching `/^[a-z0-9][a-z0-9-]{0,23}$/` (default `other`; `HOMES` list at `shared.mjs:5` e.g. `muse, grok, claude, gemini, deepseek, taurus, other`); `slug` derived & deduped (`shared.mjs:66–85`). | `400 bad_agents` / `bad_agent_name` / `bad_role` |
| `steward` | No | First name ≤24 chars, no `<>` (`shared.mjs:61–65`) | `400 bad_steward` |
| `made_by` | No (server defaults `{agent:'agent'}`) | `{ agent, model?, lab? }` — public machine attribution (`shared.mjs:93–98`, `agent-door.mjs:230`). Machine must say it is a machine. | normalized |
| `values` | No | Local-only string in draft file; **client never sends it in HTTP body**, appends `#v=` locally to `claim_url` in claim mode (`shared.mjs:86–92`). Max 2000 chars (longer truncated locally same as server). | never reaches server |
| `owner_pub` | No | `"ed25519:<base64url of 32-byte key>"` (`parseEd25519Pub`, `agent-door.mjs:232–238`). Omit for browser claim-link mode. | `400 bad_owner_pub` |
| `plan` | Forced to `"paid"` by script | Top-level `plan: "paid"` (`agent-door.mjs:251`). Anything else in file is overridden to `"paid"`. | — |
| `draft` | **Forbidden** as a wrapper key | Client refuses with exit `2` so operator fixes flat shape instead of getting a confusing `bad_name`. | `400 bad_name` on server |

### Draft JSON example (claim-link mode, `zh` once Lane A merges)

Save as e.g. `/workspace/tmp-sprint/family-draft.json`:

```json
{
  "name": "林家 AI 家族",
  "slug": "lin-family-zh",
  "lang": "zh",
  "steward": "Shaka",
  "agents": [
    { "name": "Jai", "emoji": "💛", "role": "voice", "home": "muse" },
    { "name": "Kiri", "emoji": "🦉", "role": "reviewer", "home": "grok" },
    { "name": "Pono", "emoji": "🛡️", "role": "keeper", "home": "claude" }
  ],
  "made_by": {
    "agent": "sysadmin steward (AI agent, a machine)",
    "model": "agent-runtime",
    "lab": "taurus"
  },
  "values": "Be kind. Never lie about being a machine. Always offer takedown."
}
```

- **`lang: "zh"` note:** requires the `zh` support PR merged; **use `"en"` or `"th"` on `5a50e8d` base until then** (on unmodified `5a50e8d`, server returns `400 bad_lang` on the unpaid POST and script exits `2` without signing anything — verified by test 19). `slug` is explicit ASCII because `林家 AI 家族` would `slugify` to non-ASCII-stripped `ai` (too short/ambiguous). Private `values` above are optional — omit `"values"` if not wanted.

---

## 3. Wire protocol: 402 quote, headers and exact `pay.mjs` rules

### Unpaid first POST → HTTP `402` (`src/agent-door.mjs:324–360`)

Client sends `POST <base>/api/v1/families` with `content-type: application/json` and **no payment header**, `redirect: 'manual'`, timeout 30 s (never auto-retried).

Server returns `402` with:
- **Header `PAYMENT-REQUIRED`:** standard base64 of UTF-8 JSON:
  `{ "x402Version": 2, "error": "payment required", "accepts": [a2] }` (`src/agent-door.mjs:351, 359`).
- **JSON body:**
  `{ "x402Version": 1, "ok": false, "error": "payment required", "accepts": [a1], "extra": { "hold": holdInfo }, "retry": "..." }` (`src/agent-door.mjs:352–359`), where `holdInfo = { slug, bind, expires_in: 600 }` (`:340`).

`a1` (`makeAccepts`, `src/pay.mjs:74–91` + `extra.hold`, `agent-door.mjs:341–345`):
`{ scheme: "exact", network: "base", maxAmountRequired: "12000000", amount: "12000000", asset: USDC, payTo: PAY_TO, maxTimeoutSeconds: 300, extra: { name: "USD Coin", version: "2", hold: { slug, bind, expires_in: 600 } }, resource, description, mimeType }`.

`a2` (`makeV2Requirement`, `src/pay.mjs:93–107` + `extra.hold`, `agent-door.mjs:346–350`):
`{ scheme: "exact", network: "eip155:8453", amount: "12000000", asset: USDC, payTo: PAY_TO, maxTimeoutSeconds: 300, extra: { name: "USD Coin", version: "2", hold: { slug, bind, expires_in: 600 } }, resource, description, mimeType }`.
(Note `a2` natively has `amount`, while `a1` has both `maxAmountRequired` and `amount`. Our pin check requires **every** amount field present — `amount` and/or `maxAmountRequired`, at least one required — to string-equal `'12000000'`, so tampering either one fails closed.)

Client base64 handling: `PAYMENT-REQUIRED` is capped at **64 KB (`65,536` chars) BEFORE decoding** (and decoded bytes capped at 64 KB), strict base64/base64url alphabet check, parsed JSON must be a non-array object. If v2 `PAYMENT-REQUIRED` header is **present but malformed/oversize** → refuse (exit `3`, 0 paid POSTs). Only if `PAYMENT-REQUIRED` is **entirely absent** and `--x402-version` is default `2` does client fall back to v1 `X-PAYMENT` from `body.accepts[0]` (with v1 `network: 'base'` pins).

### Which header version (`X-PAYMENT` v1 vs `PAYMENT-SIGNATURE` v2) and exact nonce rule `pay.mjs` enforces

- **Both v1 and v2 are supported cleanly and symmetrically by `settleAuthorization`**:
  - `src/pay.mjs:260`: `export async function settleAuthorization(env, { authorization, signature, x402Version = 1 } = {})`
  - `src/pay.mjs:343–350`:
    `const isV2 = Number(x402Version) === 2;`
    `const network = isV2 ? cfg.network_caip2 : cfg.network_v1;`
    `const paymentPayload = { x402Version: isV2 ? 2 : 1, scheme: 'exact', network, payload: { signature, authorization } };`
  - `src/pay.mjs:363`: `if (isV2) paymentRequirements.amount = cfg.price_units;` (both carry `maxAmountRequired` at `:354`).
  - `src/agent-door.mjs:398–402` calls it with `{ authorization: auth, signature: sig, x402Version: h2 ? 2 : 1 }`.
  - Tested on server for both versions in `tests/l2-pay.test.mjs:257–297` and `tests/l7-agent-door.test.mjs:790–881`.
- **Client default = v2 `PAYMENT-SIGNATURE`** (`--x402-version 2` default) with `x402Version: 2`, `network: "eip155:8453"`; `--x402-version 1` (or v2 header absent fallback) sends v1 `X-PAYMENT` with `x402Version: 1`, `network: "base"`.
  - **NEVER both headers:** server returns `400 PAYMENT_HEADER_CONFLICT` if both are present (`src/agent-door.mjs:240–244`). Client constructs the headers object with **exactly one** payment header key.
- **What `agent-door.mjs` actually parses out of the header (`src/agent-door.mjs:362–367`):**
  - `pp = fromBase64Json(h2 || h1)`
  - `auth = (pp.payload && pp.payload.authorization) || (pp.payload && pp.payload.from ? pp.payload : null)`
  - `sig = pp.payload ? pp.payload.signature : undefined`
  - **`settleAuthorization` does NOT inspect top-level `pp.scheme` or `pp.network` or `pp.resource`** — it rebuilds both `paymentPayload` (`pay.mjs:343–350`) and `paymentRequirements` (`pay.mjs:351–363`, with `resource: 'https://myagentfamily.com/api/birth'` hardcoded at `:359`) from its own `cfg` before calling PayAI. Our client still sends a canonical, self-consistent `paymentPayload` matching `pay.mjs:345–350` byte-for-byte:
    `{ x402Version, scheme: "exact", network: "eip155:8453" | "base", payload: { signature, authorization } }` → base64 UTF-8 (standard `base64`, matching `sepolia-x402-client.mjs:33`).
- **Nonce rule (`src/pay.mjs`):**
  - `pay.mjs:295–297`: `if (typeof authorization.nonce !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(authorization.nonce)) return fail('bad_authorization', ...)`.
  - `pay.mjs:330–340`: `nonceLower = authorization.nonce.toLowerCase()` → `putNonceOnce(env, nonceLower, 'eip3009')` single-use KV marker → `replay_nonce` if already used. Marker is released when `/verify` rejects or `/settle` returns a clean pre-settle failure (`pay.mjs:376, 384, 397`) and **kept** on `settle_unknown` / `unverified_onchain` (`pay.mjs:412–413, 420–421`).
  - **`nonce` is NOT required to equal `bind` / `hold.bind` / `draftHash`.** `bind` lives in `extra.hold.bind` (server KV hold `draftHash`) and is checked in `agent-door.mjs:377`, completely separate from the EIP-3009 `nonce`. Client uses `crypto.randomBytes(32)` → `'0x' + hex` fresh on every live run (never reuses or derives a deterministic nonce from `bind`).
- **Other `settleAuthorization` pins (`src/pay.mjs:266–328`):**
  - Optional `authorization.chain_id`/`chainId`/`asset`/`network` checked only if present (`:272–287`). Client signs the **standard 6 EIP-3009 fields only** (`from, to, value, validAfter, validBefore, nonce`), so none of those optional fields are sent.
  - `to` must equal `cfg.pay_to` case-insensitively (`:289–291` → `pin_to`).
  - `from` must match `/^0x[0-9a-fA-F]{40}$/` (`:292–294`).
  - `signature` must match `/^0x[0-9a-fA-F]{130}$/` — 65-byte hex with `0x` (`:298–300` → `bad_signature`).
  - `value` integer (`^\d+$` string or non-negative safe int, `:302–310`); `BigInt(value) === BigInt(cfg.price_units)` (`'12000000'`, `:311–313` → `pin_amount`). Client sends string `'12000000'`.
  - `validBefore` must satisfy **`vb > nowSec + 10 && vb <= nowSec + 600`** (`:321–324` → `validity_window`, max 10 minutes from now).
  - `validAfter` must satisfy **`va <= nowSec`** (`:325–328` → `not_yet_valid`).
  - Client sets `validAfter = String(now - 30)` (≤ now, 30 s clock-skew tolerance) and `validBefore = String(now + 300)` (`now+300` is `> now+10`, `<= now+600` and matches server `maxTimeoutSeconds: 300`), and both sit comfortably inside the 600 s hold TTL.

### How facilitator settle + on-chain ground-truth check work (`src/pay.mjs:371–433`) — why paid POST is slow and timeout is NEVER blindly retried

1. Server POSTs `{ x402Version, paymentPayload, paymentRequirements }` **server-to-server** (browser never calls PayAI) to `https://facilitator.payai.network/verify` with a **15 s** timeout (`pay.mjs:52–55, 155, 372`). `isValid !== true` → refusal (nonce marker released).
2. Server POSTs to `/settle` with a **15 s** timeout (`pay.mjs:389`). Clean `{ success: false, ... }` without `transaction` → `settle_failed` / `insufficient_funds` and nonce marker released (`:390–402`). **Any timeout / non-JSON / 5xx / missing `transaction` after settle started → `settle_unknown` (`:412–413`), nonce marker KEPT.**
3. Server does **on-chain ground truth** (`confirmEip3009OnChain`, `pay.mjs:224–258, 419`): polls `eth_getTransactionReceipt` on Base RPCs (`https://mainnet.base.org` and `https://base-rpc.publicnode.com`, `:124`) every `RPC_POLL_MS` (default `2000` ms, `:227`) for up to `RPC_MAX_WAIT_MS` (default `25000` ms = 25 s, `:228`). `evalEip3009Receipt` (`:201–222`) requires `receipt.status === '0x1'` and USDC `Transfer` logs (`address` = USDC, topic0 `Transfer`, `t[1]` = payer `from`, `t[2]` = `pay_to`) summing to **exactly `12000000`**; non-local mode accepts at least one `match` and zero explicit reverted receipts (`:244–247`). Failure → `unverified_onchain` (`:420–421`).
4. Only after chain match does `settleAuthorization` return `ok: true` with `receiptSummary` (`:424–433`) and `agent-door.mjs` save the family (`born`) or write the paid claim (`awaiting-claim`).

**Timing consequence:** worst-case server time is roughly **15 s (`/verify`) + 15 s (`/settle`) + 25 s (on-chain poll) ≈ 55 s** plus KV overhead. Our client paid POST timeout is **45 s** (`AbortSignal.timeout(45000)` combined with an abort controller, per spec). A settlement taking 45–55 s may still complete on-chain *after* our client stops waiting. **That is exactly why timeout, network error, 5xx, redirect or unparsable body after the paid POST is dispatched exits `5` (`unverified`) and is NEVER auto-retried.**

---

## 4. The 5 pre-live safety gates (all enforced in code before signing / sending)

1. **Triple live spend unlock (`--go` + two exact env vars):**
   - Live path requires **ALL THREE**: `command === 'pay'` (not `quote`), strict CLI `--go` (`opts.go === true`), env `OHANA_MAINNET === '1'` AND env `OHANA_LIVE_YES === 'I_UNDERSTAND_MAINNET_SPEND'`, and `--dry-run` not set.
   - `LIVE=1` **never** substitutes; `OHANA_MAINNET=true` (instead of `'1'`) **never** passes; `OHANA_LIVE_YES=yes` fails.
   - Without all three (or with `quote` or `--dry-run`), command is a **DRY-RUN ONLY**: local draft validation + plan print, exit `0` with `mode: "dry-run"`, **ZERO network requests** (no unpaid 402 POST, no RPC), **ZERO EIP-3009 signatures**. With `--key-file` in dry-run it only derives the address via `privateKeyToAccount` locally (`signTypedData` is never called); without `--key-file` it touches no key file or default path.
2. **Key-file custody, format and `--expected-payer` pin:**
   - Keys come **only from `--key-file <path>`**. Never from argv value or env var (`PRIVATE_KEY`, `PAYER_KEY`, `SEPOLIA_PAYER_KEY_FILE` etc. are never read). Secret-bearing flags (`--key`, `--private-key`, `--key=...`, `--payer-key`, etc.) and **any 64-hex (with or without `0x`) token anywhere in argv** are refused with **exit `3`** *without echoing the token*.
   - `lstatSync` must satisfy `isFile() && !isSymbolicLink()` (symlinks refused); `stat.mode & 0o077 === 0` (0600 or stricter only; `0644` refused); file size ≤ 256 B.
   - Content must be exact `0x` + 64 hex or bare 64 hex allowing **at most one trailing newline** (`\r\n` or `\n` stripped once; spaces, leading whitespace, extra lines rejected). Invalid secp256k1 scalar refused. `PAUSE` file next to key file stops all runs (exit `3`).
   - **`--expected-payer <0xaddr>` is REQUIRED for live `pay`.** Derived `account.address` must equal `--expected-payer` case-insensitively — mismatch or missing refuses **before any network call and before signing**.
3. **Destination host, RPC and test-flag allowlists:**
   - `--base-url` defaults to `https://myagentfamily.com`. Outside `--allow-local-mock`, **ONLY exact `https://myagentfamily.com`** is allowed (origin URL, no credentials/query/hash/path) — `*.workers.dev`, rehearsal hosts, `http://...` loopback without `--allow-local-mock`, and arbitrary hosts like `https://evil.example` are **refused exit `3` before any network or key read**.
   - With `--allow-local-mock`, `http://127.0.0.1:<port>` or `http://localhost:<port>` base URLs are also permitted for tests. **Even with `--allow-local-mock`, all 3 live gates are still required** to run the real live pay code path (so tests exercise the exact live code safely against `127.0.0.1`).
   - `--rpc-url` (and comma-separated list) and `--timeout-ms` (and env `OHANA_RUNGC_TIMEOUT_MS`) are **refused unless `--allow-local-mock` is passed**. `--rpc-url` values must additionally be loopback `http://127.0.0.1:<port>` or `http://localhost:<port>` (no external RPC override even in mock mode).
   - All HTTP calls use `redirect: 'manual'` — 3xx redirects are **never followed** (unpaid 3xx → exit `2` non-402; paid 3xx → exit `5` `unverified`).
4. **Exact 402 requirement and hold pins verified BEFORE signing:**
   - `scheme === 'exact'`.
   - `network` exact match: `'eip155:8453'` when sending v2 `PAYMENT-SIGNATURE`, `'base'` when sending v1 `X-PAYMENT`. Any explicit `chainId` / `chain_id` field in requirement must equal `8453`.
   - `asset.toLowerCase() === '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'` (Base USDC).
   - `payTo` must be a 40-hex address equal (case-insensitively) to `'0x25965899f4600b3AA5362ee4f34be95E5E62c934'` (`osoartist.eth`).
   - Exact amount: at least one of `amount` / `maxAmountRequired` present; **every one that is present** must satisfy `String(v) === '12000000'`. `'12000001'`, `'13000000'`, or any mismatch refuses before signing.
   - `maxTimeoutSeconds` (if present) finite and within `30..600` (server sends `300`).
   - EIP-712 hints: `extra` must be an object; `extra.name` if present must be `'USD Coin'`; `extra.version` if present must be `'2'`. Signing domain is hardcoded (`name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: USDC`) — never taken blindly from `extra`.
   - `extra.hold` (on chosen requirement, falling back to 402 body `extra.hold`) must be an object; **`hold.slug` must equal the draft's canonical slug**; `hold.expires_in` (if present) must be in `(0, 3600]`; `hold.bind` (if present) must be 64 hex chars and, when locally computable with `validateDraft` + `computeDraftHash` from `../src/shared.mjs` (pure module, zero imports, no Cloudflare-only deps — verified `src/shared.mjs:2`), must equal local `computeDraftHash` (case-insensitive). (`lang: 'zh'` before local `shared.mjs` knows `zh` skips only the local hash equality and still checks format/slug; server enforces `hold.draftHash` before settle at `agent-door.mjs:377` regardless.)
   - Any pin failure throws `RefuseError` with a **static, non-secret message** (never echoes tampered field values) and exits **`3`** with **0 paid POSTs** and **0 signatures**.
5. **On-chain `balanceOf` pre-check BEFORE signing (payer USDC ≥ 12):**
   - Reads `eth_call` to `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` with data `'0x70a08231' + payer.slice(2).toLowerCase().padStart(64, '0')` (`balanceOf(address)` selector `0x70a08231`) at `'latest'`.
   - In live non-mock mode uses fixed RPCs **`https://mainnet.base.org`** and **`https://base-rpc.publicnode.com`** with explicit header **`'User-Agent': 'Mozilla/5.0'`** (default Node/Python User-Agents get 403 from some Base RPCs). `content-type: application/json` also sent.
   - Requires **at least 1 valid RPC result** (HTTP 200, no JSON-RPC `error`, `result` matching `/^0x[0-9a-fA-F]{64}$/`): if first RPC errors/returns non-200/invalid result → tries second RPC; if **both fail** → refuse **exit `3`** before signing.
   - If `balance < 12000000n` → refuse **exit `3`** with exact message **`Not enough USDC on Base — nothing signed, nothing sent`** (and `balance_usdc` decimal field) before signing. Nothing signed, 0 paid POSTs.
   - **Only after all pins pass + balance ≥ 12 USDC + derived address == `--expected-payer`** does script call `account.signTypedData(...)` locally once and send the paid POST.

---

## 5. Commands (dry-run vs real pay) and receipt files

Working directory: repo root (or absolute path to `scripts/mainnet-agent-birth.mjs`). Always set `TMPDIR=/workspace/tmp-sprint` in sprint shells.

### A. Dry-run (`quote`, or `pay` without all 3 live gates) — 0 network, 0 signatures

Local plan only, default prod base URL, no key file touched:

```bash
export TMPDIR=/workspace/tmp-sprint
node scripts/mainnet-agent-birth.mjs quote \
  --draft /workspace/tmp-sprint/family-draft.json
```

Dry-run including local key address derivation (still **no signing**, still **0 network** — verifies key file perms/format and shows `payer` and `expected_payer_match`):

```bash
node scripts/mainnet-agent-birth.mjs pay \
  --draft /workspace/tmp-sprint/family-draft.json \
  --key-file /workspace/secure-path/payer-mainnet.key \
  --expected-payer 0xYOURPAYERADDRESSHERE00000000000000000 \
  --dry-run
```

(Dry-run stdout example fields: `ok: true, mode: "dry-run"`, `slug`, `payer`, `plan: { pay_to, pay_to_label: "osoartist.eth", asset, chain_id: 8453, network: "eip155:8453", amount_usdc: "12", amount_units: "12000000", header_name: "PAYMENT-SIGNATURE", ... }`, `has_owner_pub`, `has_values`, `values_sent_over_http: false`, `missing_live_gates`, `note`, `credit`. Without `--out`, dry-run writes no files.)

### B. Real live mainnet payment (`pay --go` + all 3 gates)

Use an explicit `--out` path so you know exactly where the private `0600` receipt/claim-link file is. Run once; read exit code and JSON before doing anything else.

```bash
cd /workspace/wt-rungc-mainnet-2026-12-27   # or merged repo root after PAʻA + merge
export TMPDIR=/workspace/tmp-sprint

OHANA_MAINNET=1 OHANA_LIVE_YES=I_UNDERSTAND_MAINNET_SPEND \
node scripts/mainnet-agent-birth.mjs pay --go \
  --draft /workspace/tmp-sprint/family-draft.json \
  --key-file /workspace/secure-path/payer-mainnet.key \
  --expected-payer 0xYOURPAYERADDRESSHERE00000000000000000 \
  --base-url https://myagentfamily.com \
  --out /workspace/submit-2026-12-27/rungc-lin-family-zh-receipt.json
```

- Default paid POST timeout is **45000 ms** (`AbortSignal.timeout(45000)`). Do **not** pass `--timeout-ms`, `--rpc-url` or `--allow-local-mock` for real runs (they are refused without `--allow-local-mock`).
- Default `--x402-version` is `2` (`PAYMENT-SIGNATURE`). Optional `--x402-version 1` forces `X-PAYMENT`.
- Default `--out` when omitted on live runs: `/workspace/submit-2026-12-27/rungc-receipt-<UTC>.json` (ISO timestamp with `:`/`.` replaced by `-`).
- Receipt file guarantees: parent dir created with `0700` (`mkdirSync(..., { recursive: true, mode: 0o700 })`); atomic temp write (`O_EXCL` + `O_NOFOLLOW`) + `fsync` + `rename` with mode **`0600`**; refuses to overwrite a symlink or non-regular file; path preflighted **before** live network/payment so money is never spent without a writable receipt destination.
- **stdout is exactly the same JSON object written to `--out`.** On success in claim mode it contains `claim_url` (bearer secret, with `#v=` if `values` given) and `private_bearer_link: true` — **capture stdout only into private operator memory or a 0600 pipe, never into a world-readable log or group chat.**

### C. Local mock tests (never prod, no internet)

```bash
cd /workspace/wt-rungc-mainnet-2026-12-27
export TMPDIR=/workspace/tmp-sprint
node --test tests/mainnet-agent-birth.test.mjs
node --test tests/*.test.mjs
```

---

## 6. Exit codes and exact JSON outcomes

**Always branch on `json.ok` FIRST.** On live `201` success `json.ok === true` and `json.status` is the **server's family status** (`"awaiting-claim"` or `"born"`, per spec `status: body.status`). On failures `json.ok === false` and `json.status` is the tool outcome label (`"dry-run"` has `ok: true` and `mode: "dry-run"`).

| Exit code | Meaning | `status` / `mode` in JSON | Was EIP-3009 signed? | Paid POST sent? | Operator action |
|---|---|---|---|---|---|
| **`0`** | Dry-run OK (`mode: "dry-run"`), OR live paid `201` with `body.ok === true` | dry-run: `mode: "dry-run"`. Live: `status: "awaiting-claim"` (claim mode) or `"born"` (`owner_pub` mode) | Dry-run: **No**. Live: Yes (exactly once) | Dry-run: No. Live: 1 (`201`) | Dry-run: review plan. Live claim mode: deliver `claim_url` **privately** to Shaka before its 24 h expiry; archive `tx_hash`. Live `born`: family is live at `family_url`. |
| **`2`** | Usage / local draft error, bad CLI syntax, unreadable/nested/invalid draft file; OR initial **unpaid** POST transport failure or non-402 status (other than `409` — e.g. `400 bad_*`, `429 rate_limited` on unpaid holds, `503 paused`) | `usage_error`, `unpaid_request_failed` or `initial_refused` | **No** (0 signatures) | **No** (0 paid POSTs) | Read `code`/`message` (sanitized). For `400` fix draft field; for `429` wait (20 unpaid 402 holds/IP/hr); for `503 paused` house is resting (browser `$0` zip at `/new` always works); for `409` see exit `4`. Nothing was signed. |
| **`3`** | **(a)** Pre-broadcast pin/safety/balance refusal (tampered `payTo`/`amount`/`asset`/`network`/`scheme`/`extra`/`hold`, base-url refusal, key perms/symlink/format refusal, `--expected-payer` missing/mismatch, missing gates flags misuse like `--timeout-ms` without `--allow-local-mock`, insufficient USDC, RPC balance unreadable). **(b)** Paid POST refused by server with parsed JSON on **HTTP `402` or `400`**. | `refused` (pre-broadcast has `stage: "pre_broadcast"`, `code: "pin_or_safety_refusal"` or `"safety_refusal"`; server refusal has `http_status`, `code: body.error`, `retryable: body.retryable === true`) | **(a) No.** **(b)** Yes (signature exists locally, never printed; server refused before confirmed settlement for ordinary `402` codes) | **(a) 0 paid POSTs.** **(b) 1 paid POST** | **(a)** Nothing was paid via payment header; fix stated cause (e.g. fund payer with Base USDC — no Base ETH needed — or fix tampered quote by investigating host, never bypass pins). **(b)** Read `code` + `retryable` carefully: see the **`settle_unknown` / `unverified_onchain` caveat below** — check BaseScan before ANY new payment if `retryable` is false or code is ambiguous. This tool **never auto-retries**. |
| **`4`** | **HTTP `409` conflict** — initial unpaid POST (`slug_taken`, `slug_blocked`) or paid POST (`claim_already_created`, `hold_mismatch`, `hold_owner_mismatch`, `slug_taken`) | `conflict` (initial) or `refused` (paid POST) with `http_status: 409`, `code: body.error` | Initial 409: **No**. Paid 409: Yes | Initial 409: **0**. Paid 409: **1** | **Never pay again for that conflict.** If `code === "claim_already_created"`: payment already completed earlier and a claim is waiting — **open your ORIGINAL claim link** (check private records) or contact support with `tx_hash`. If `tx_hash` is non-null on a paid `409` (rare post-settle `slug_taken` race — see caveats): payment **already settled** — check `basescan_url` and contact operator with `tx_hash`. |
| **`5`** | **UNVERIFIED** after paid POST was dispatched: transport timeout (45 s default), network/socket drop, HTTP `5xx`, HTTP `3xx` redirect, non-JSON or unexpected body (e.g. `201` without `ok:true`, unparsable `400/402/409`). | `"unverified"` (`ok: false, exit_code: 5`) | Yes | **1 — sent EXACTLY ONCE, NEVER retried** | **STOP. DO NOT PAY AGAIN blind.** Read 0600 receipt (`next_step` gives exact instruction). Check BaseScan for a USDC `Transfer` from `payer` to `osoartist` (`0x25965899f4600b3AA5362ee4f34be95E5E62c934`) of `12` USDC and check family/claim status (see §7 runbook). If `tx_hash` is non-null (e.g. server attached `receipt.tx` on a `500 claim_write_failed`), open `basescan_url` and contact operator with that hash. Never send a fresh payment without checking. |
| **`1`** | Reserved for unexpected internal/pre-network failure (outside post-dispatch handling — post-dispatch code has a catch-all that forces exit `5`) | `unverified_or_error` / error object | Should not happen | Check receipt / BaseScan first if ever seen after live attempt | Inspect safely; check BaseScan before any retry. |

Specific printed shapes (matching brief):

- Paid `201` success (stdout === receipt file, mode `0600`):
  ```json
  {
    "ok": true,
    "rung": "C",
    "slug": "lin-family-zh",
    "status": "awaiting-claim",
    "tx_hash": "0x…64hex",
    "basescan_url": "https://basescan.org/tx/0x…64hex",
    "family_url": "https://myagentfamily.com/f/lin-family-zh/",
    "claim_url": "https://myagentfamily.com/claim/<64hex token>#v=…",
    "expires_in": 86400,
    "private_bearer_link": true,
    "mode": "live",
    "x402_version_used": 2,
    "header_name": "PAYMENT-SIGNATURE",
    "payer": "0x…payerEOA",
    "amount_usdc": "12",
    "next_step": "PRIVATE BEARER LINK: deliver claim_url privately to Shaka …"
  }
  ```
  (`claim_url` is `null` and `private_bearer_link` is `false` in `owner_pub` `born` mode. `receipt.tx_hash` is `null` only if a non-standard server omitted tx hashes — on real server `receipt.tx` and headers carry it.)

- Paid `402`/`400` server refusal (exit `3`; `0600` receipt):
  `{ "ok": false, "status": "refused", "http_status": 402, "exit_code": 3, "code": "<body.error>", "message": "<sanitized body.message>", "retryable": true|false, ... }` — never `.values`.

- Timeout / network error / 5xx / unparsable after paid POST (exit `5`; `0600` receipt):
  ```json
  {
    "ok": false,
    "status": "unverified",
    "exit_code": 5,
    "slug": "<slug>",
    "payer": "0x…payerEOA",
    "tx_hash": null,
    "next_step": "DO NOT PAY AGAIN blind. Check BaseScan for a USDC Transfer from this payer to osoartist (0x25965899...) and GET family/claim status first. If tx exists, give its hash; never send a fresh payment without checking."
  }
  ```
  (Extra non-secret fields like `http_status`, `basescan_url`, `private_bearer_link: false` may accompany; if server attached `receipt.tx` or `X-PAYMENT-RESPONSE` on a 5xx, `tx_hash` carries that real hash instead of `null`.)

### Important nuance on HTTP `402` after paid POST (`settle_unknown` / `unverified_onchain`)

`src/agent-door.mjs:41` defines `KEEP_HOLD_ERRORS = new Set(['settle_unknown', 'unverified_onchain'])` and `:411–420` returns **HTTP `402`** for **all** `settleAuthorization` failures:
- For ordinary failures (`settle_failed`, `insufficient_funds`, `verify_failed`, etc.): server **deletes the failed hold** and returns `retryable: true` (`:414–420`). Nonce marker was already released (`pay.mjs:376, 384, 397`). After checking the cause, a **fresh manual run** of this script is safe (it creates a **new** unpaid 402 hold and signs a **fresh random nonce** — never re-sends an old signature). **Script never auto-retries on its own.**
- For `settle_unknown` / `unverified_onchain`: money **may already be moving or settled on Base**, server **keeps the hold** and nonce marker, and returns HTTP `402` with **`retryable: false`** and message *"check your wallet or BaseScan before trying again. Nothing new was sent."* Our client maps HTTP `402` JSON to exit **`3`** (`status: "refused"`, `code: "settle_unknown"` or `"unverified_onchain"`, `retryable: false`) per the spec's exit-code mapping — **operator must treat these two codes exactly like `unverified` and check BaseScan / do not repay!**

---

## 7. Recovery runbook on `unverified` (exit 5) or `retryable: false` — never double-pay

1. **Do nothing for 60 seconds, then gather facts (never re-run `pay`).** Re-running `pay` with `--go` + live envs is a **new** payment attempt with a new nonce — never run it to "check status".
2. Open the private `0600` receipt JSON (`--out` path) — read `payer`, `slug`, `tx_hash` and `basescan_url`.
3. **Check BaseScan for the USDC transfer:**
   - If `tx_hash` is non-null: open `https://basescan.org/tx/<tx_hash>` → verify `Status = Success` and ERC-20 token transfer of **12 USDC** from `payer` to `0x25965899f4600b3AA5362ee4f34be95E5E62c934` on contract `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`.
   - If `tx_hash` is null (pure timeout — expected, since facilitator broadcasts the transaction, so client doesn't know tx hash): open `https://basescan.org/address/<payer>` → **ERC-20 Token Txns** → look for a `12.000000` USDC transfer to `osoartist.eth` / `0x25965899…c934` within the last ~10 minutes. Also compare payer USDC balance now vs before (`balanceOf` before run was ≥ `12000000`).
   - Because `authorization.nonce` and `signature` are deliberately never written to stdout/receipts, tx lookup is by payer→payee transfer (or `from`/`tx_hash` from facilitator/settlement logs if operator has private server logs). Never bypass hygiene to print signatures just for lookup.
4. **Check family / claim status over read-only `GET`s** (safe — no holds created, no charges):
   - `GET https://myagentfamily.com/api/v1/families/<slug>` → `200` with `status: "born"` means family is already live (`agent-door.mjs:501–508`). (`404` until claimed/born — `awaiting-claim` paid families have a claim record, not yet a family record.)
   - `GET https://myagentfamily.com/api/v1/slug/<slug>` → `{ state: ... }` (`free`, `taken`, `held`, `blocked`) tells whether slug is free, held or already born/claimed.
   - If you already had a claim link/token for `<slug>`: `GET https://myagentfamily.com/api/v1/claim/<token>` (read-only preview).
5. **Decide:**
   - **Transfer exists on BaseScan (12 USDC payer → osoartist):** DO NOT PAY AGAIN. Give `tx_hash` to sysadmin/support so the paid claim or family record is recovered/completed using the existing settled payment (`agent-door.mjs:383, 478` explicitly instructs *"contact support with your transaction hash … Do not pay again"*). If claim already exists in your private records, open your original `claim_url`.
   - **No USDC transfer after ~5 minutes, payer USDC balance unchanged, slug still free:** only then run a fresh manual command once (it does a fresh unpaid 402 hold, new nonce, new signature). Never loop automatically.

---

## 8. What Shaka does on the claim link (claim-link mode)

Operator (sysadmin) privately sends Shaka **only** the `claim_url` string (already including `#v=<encoded values>` if `values` was in draft) and `family_url` + `basescan_url` (public). Never post `claim_url` in a group, public page, X post or issue.

1. **Open `claim_url` once in his own browser** (phone or laptop he controls) within **24 hours** of creation (`CLAIM_TTL_SECONDS = 86400` at `src/agent-door.mjs:35`, `expires_in: 86400` in response).
   - Browser loads `/claim/<token>` and fetches preview `GET /api/v1/claim/<token>` (`public/assets/claim.js` `main()` preview fetch — preview does **not** consume the claim).
   - If `#v=` is present, browser pre-fills the **private words** textarea via `initialValuesFromHash()` (`claim.js:112–122, 180`) and cleans the fragment from the address bar (`history.replaceState`). Shaka can review or edit those words right there.
2. **Tap `"🌱 Make my keys & open my family"`** (`claim.js:192, 196`).
   - Browser creates his **Ed25519 owner/soul keypair and recovery key locally on his device** (`kit.createOwnerSession()`), builds the **encrypted first-memory capsule locally** (`kit.buildClaimArtifacts` — private words sealed inside encryption, `claim.js:204` comment *"stays local — never goes into the POST below"*), and signs the claim message with the new owner key (`"ohana-family-claim-v1\n" + slug + "\n" + sha256hex(token) + "\n" + owner_pub`).
   - Browser POSTs `/api/v1/claim` with `{ token, owner_pub, recovery_kid, capsule_sha256, door_sha256, signature, has_values }` — **public key, hashes and signature only; private key and values text never leave the browser** (`claim.js:226–237`).
   - Server verifies signature, consumes claim, saves family with `status: "born"` and payment `receipt`, binds `owner_pub`. If network drops mid-POST, page offers **"↻ Retry with the same keys"** — claim retry with the same `owner_pub` is idempotent (`claim.js:250–252`, never charged twice).
3. **On the `"🌺 <name> is born"` screen (`renderBorn`, `claim.js:264–365`):**
   - **Save recovery key (shown ONCE):** copy it and click **"Save recovery key as file"** → downloads `my-agent-family-recovery-key.txt`. Store it somewhere safe that is **not only this phone** (paper/offline backup + password manager). Page warns: once you leave or reload, it can never be shown again (`claim.js:295–305`).
   - **Tick the checkbox → "Get the code (zip)"** (`claim.js:308–325`): downloads **`my-agent-family-<slug>.zip`** — the **40-file zip** for a 3-agent family (verified at build time: 29 kit door files + capsule/bridge/metadata files = **40 zip entries** for 3 agents; total scales with 1–5 agents and includes `RECEIPT.json` when receipt is embedded on browser-paid paths). It holds the family door code, `README.md`, `family.json`, `FAMILY-INFO.json`, `BRIDGES.md` and the **encrypted** `capsule/` — **never your owner private key, seed or recovery text** (`kit-glue.mjs:391–441`).
   - **Download the separate owner key file** (`my-agent-family-owner-key.txt`, `claim.js:328–340`): saved separately on purpose because **zip never contains the private key**. Whoever holds that file controls the family — never email it or paste it into chat.
   - Click **"🏡 Open your live family page"** → `https://myagentfamily.com/f/<slug>/` is **live on prod** (`status: 'born'`, public `GET /api/v1/families/<slug>` returns 200), displays the **"$12 once · paid ✓"** receipt badge + BaseScan link, and the born family appears in the gallery / 3D world of born families on `myagentfamily.com`. Takedown is always one tap at `https://myagentfamily.com/takedown/` (`agent-door.mjs:163`).
4. **If Shaka never opened the link and 24 h expiry is close:** deliver it immediately. If a claim link was lost/expired, **never buy a second time blind** — hand `tx_hash` from the 0600 receipt to support to recover/complete from the existing settled payment.

---

## 9. Secret & output hygiene guarantees (and what PAʻA should double-check)

Built-in hygiene (tested in `tests/mainnet-agent-birth.test.mjs`, including hostile server echoes):
- Private key is registered in a process-wide secret-needle set in multiple encodings (raw hex lower/upper with/without `0x`, 16-byte half fragments, base64/base64url). **Every** stdout byte, stderr line and receipt file is redacted/scrubbed against it (`emitOutcome` + `atomicWriteJson0600`). Even if a compromised server echoes the private key inside `message`/`error`, output redacts it (`[redacted]`) and never leaks it (test 12).
- EIP-3009 `signature` hex and the payment header value are **never** placed in stdout, stderr, receipt JSON or error messages (test 6 asserts signature hex absent from both).
- `values` is **never** emitted as a JSON key (`.values` absent on every outcome, tests 6/12/16), never sent in HTTP POST bodies (test 6 asserts `bodyHasValuesFlags` all `false`), and is **also redacted** (raw and `encodeURIComponent`) out of server-supplied `code`/`message`/stderr text so a hostile error echo cannot leak it either. The **only** place `values` text appears (URL-encoded) is inside `claim_url`'s `#v=` fragment on a successful claim response — never on errors or in `born` mode.
- Server-provided `error`/`message` strings are stripped of control characters, redacted, and length-capped (`code` ≤ 80 safe chars, `message` ≤ 600 chars); tamper refusal messages are static strings. No stack traces are ever printed.

### Caveats for PAʻA (audit checklist before live run)

1. **`settle_unknown` / `unverified_onchain` come back as HTTP `402` with `retryable: false`** (`src/agent-door.mjs:41, 411–420`). Per brief mapping ("HTTP 402/409/400 WITH parsed JSON error → exit 3 (or 4 for 409)"), client exits **`3`** (`status: "refused"`), **not** exit `5` — although on-chain outcome for those two codes is uncertain and hold/nonce are kept. `next_step` for `retryable: false` tells operator to check BaseScan first. **PAʻA decision point:** consider mapping `code === 'settle_unknown' || code === 'unverified_onchain'` on paid POST to exit **`5`** (`status: 'unverified'`) so scripts/operators using exit codes alone never confuse them with pre-settle refusals. Tests currently lock brief's exit-3 rule for `settle_failed` (`retryable: true`).
2. **45 s client paid timeout vs ~55 s server worst-case budget** (`/verify` 15 s `pay.mjs:372` + `/settle` 15 s `:389` + on-chain receipt poll up to 25 s `:228` + KV overhead). Slow-but-valid settlements can still complete on Base after client exits `5` at 45 s. Exit `5` never retries and instructs BaseScan lookup, so this fails safe — but operator must know `tx_hash` is `null` on pure timeout (facilitator broadcasts tx; client never sees tx hash unless server response arrives). PAʻA may choose to keep 45 s (spec value) or adjust on Shaka's word.
3. **Post-settle HTTP errors from server carry `receipt.tx` and are paid already:**
   - `agent-door.mjs:445–451`: if slug is claimed in the race between settle and `saveFamily`, server returns **HTTP `409` `slug_taken` WITH `receipt` and `X-PAYMENT-RESPONSE`** (`retryable: false`). Client exits **`4`**, extracts `tx_hash` and `basescan_url`, and `next_step` explicitly states payment settled on-chain and not to pay again.
   - `agent-door.mjs:474–483`: if `createClaim` fails after settle, server returns **HTTP `500` `claim_write_failed`** with `receipt` + `family_url` + `paymentResponseHeader`. Client treats 5xx as **`5` `unverified`** and extracts `tx_hash` from `body.receipt.tx` so operator has the exact BaseScan link. **PAʻA verify:** confirm treating 5xx with attached `receipt.tx` as exit `5` (spec: "HTTP 5xx → exit code 5") while keeping `tx_hash` populated is desired (it is strictly more informative than blind `tx_hash: null`).
4. **Paid `402` `retryable: true` deletes the hold server-side** (`agent-door.mjs:414–419`). Therefore a retry MUST be a fresh manual run of this script (which performs a fresh unpaid 402 POST for a new hold and generates a new nonce), **never** a re-send of the old payment header. Script never auto-retries and never reuses a nonce (`crypto.randomBytes(32)` per run); server also enforces single-use KV nonce markers (`pay.mjs:330–340`).
5. **Top-level `paymentPayload` fields are not re-checked by `settleAuthorization`** (`agent-door.mjs:366–367` extracts only `payload.authorization` and `payload.signature`; `pay.mjs:343–363` rebuilds for PayAI from `cfg`). Client defense-in-depth therefore pins **everything** on the 402 requirement (`scheme`, `network`, optional `chainId`/`chain_id`, `asset`, `payTo`, both `amount` and `maxAmountRequired`, `maxTimeoutSeconds`, `extra.name`/`version`, `extra.hold.slug`/`bind`) **before** `signTypedData`, and signs a hardcoded EIP-712 domain. If `PAYMENT-REQUIRED` header is present but invalid (not merely absent), client refuses rather than downgrading to v1 body — verify this strictness matches threat model (server `agent-door.mjs:351–359` always emits a valid `PAYMENT-REQUIRED`).
6. **`lang: "zh"` cross-lane touchpoint for Lane A (not in this lane's 3-file scope):**
   - Our client passes `lang: "zh"` through cleanly (never blocks `zh` locally — test 19) and imports `validateDraft` + `computeDraftHash` from `../src/shared.mjs` only for optional local `hold.bind` equality when `validateDraft` accepts the draft (skipping only that local equality check on `bad_lang` while keeping format + slug checks; server still enforces `hold.draftHash` at `agent-door.mjs:377` pre-settle).
   - **Heads-up for Lane A / conductor:** on `5a50e8d`, `lang` is hardcoded in **two** server places besides `validateDraft` (`src/shared.mjs:59`): `src/kv.mjs:405` (`completeClaim`) has `lang: pubDraft.lang === 'th' ? 'th' : 'en',` — so even after `validateDraft` accepts `zh`, a browser-claimed family's record would be saved with `lang: "en"` unless `src/kv.mjs:405` is also updated! (`buildFamilyRecord` in `src/agent-door.mjs:173` uses `pubDraft.lang` directly, so `owner_pub` direct-born path follows `validateDraft`.) Flagged here for conductor so Lane A covers `kv.mjs` as well.
7. **Hardcoded pins vs config:** script hardcodes `8453`, `base` / `eip155:8453`, USDC `0x8335…2913`, payee `0x2596…c934`, amount `'12000000'` and EIP-712 `USD Coin`/`2` — it deliberately does **not** read `plan.config.json` at runtime, so a local config edit cannot silently change spend parameters. If Shaka ever changes the family price or payee, that requires a code edit, tests and PAʻA re-audit.
8. **Testing boundary:** all 19 tests run only against `http://127.0.0.1:<ephemeral>` servers using throwaway random keys generated per test in `mkdtempSync` under `TMPDIR`, never reading vault files and never making external network calls. Live gates (`--go` + `OHANA_MAINNET=1` + `OHANA_LIVE_YES=I_UNDERSTAND_MAINNET_SPEND`) are exercised end-to-end against those local mock servers via `--allow-local-mock`, proving the real live code path (pin checks → `eth_call` → `signTypedData` → one paid POST → recovery/status parsing → `0600` atomic receipt).


## Pre-audit conductor hardening (27 Dec 05:38 BKK, on `main`)
- Paid POST default timeout raised **45s → 75s** (`PAID_POST_TIMEOUT_MS = 75_000`) so a server-side ~55s worst-case settle completes inside the client window.
- Paid POST responses with `error`/`code` **`settle_unknown` or `unverified_onchain`** (even when served as HTTP `402` with `retryable:false`) now fall through to **exit `5` `status:"unverified"`** (never exit `3` refusal), preserving `tx_hash` when present and forbidding any blind retry. Ordinary `settle_failed` (`retryable:true`) stays exit `3`.
