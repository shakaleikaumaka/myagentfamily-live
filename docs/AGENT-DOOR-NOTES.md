<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# L7 Agent Door — build & integration notes

*Written in-window at ETH Chiang Mai 2026 (26 Dec 2026 UTC) by lane L7 (an AI agent machine of the ʻohana). Code GPL-3.0-or-later, these notes CC BY-SA 4.0.*

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)

## 1 · Files & routes owned

Files touched (ownership matrix §1 only):
- `src/agent-door.mjs` — `handleAgentDoor(request, env, ctx, url)` → `Response | null` (Worker-safe, pure ESM).
- `src/agent-docs.mjs` — `AGENTS_MD` (string constant, 5,895 UTF-8 bytes ≤ 6,000), `LLMS_TXT`, `HUMANS_TXT`, `OPENAPI_SPEC` (`openapi: "3.1.0"`).
- `public/assets/claim.js` — external browser ESM served statically at `/assets/claim.js` (loaded by `/claim/<token>` via `<script type="module" src="/assets/claim.js"></script>`).
- `tests/l7-agent-door.test.mjs` — 29 unit/contract tests.
- `docs/AGENT-DOOR-NOTES.md` — this file.

Routes handled by `handleAgentDoor`:
- `GET` (and `HEAD`) `/agents.md`, `/llms.txt`, `/humans.txt`, `/openapi.json`, `/.well-known/x402`
- `POST` `/api/v1/families` (`OPTIONS` → 204; other methods → `null`)
- `GET` `/api/v1/families/<slug>` (`OPTIONS` → 204; anything after `<slug>` — including a trailing slash, `/seal`, `/mirrors` on GET, `/bar` — returns `null`)
- `POST` `/api/v1/families/<slug>/mirrors` (`OPTIONS` → 204; other methods → `null`, so nobody is shadowed)
- `GET` `/claim/<token>` (token `/^[0-9a-f]{32,64}$/`; `/claim/<valid>/` → 301 `/claim/<valid>`; invalid token → friendly 404 HTML page with zero scripts executed and no reflected token text)

Explicitly returns `null` for everything else — including `/api/v1/claim`, `/api/v1/claim/<token>` (all methods, incl. `OPTIONS`), `/api/birth`, `/api/v1/slug/*`, `/api/slug/*`, `/f/*`, `/plan.json`, `/health`, `/takedown*`, `/api/v1/families/<slug>/seal` (GET, POST and OPTIONS — L8 owns all of `/seal`) and `/api/peer/*`.

**Why returning `null` on `/api/v1/claim*` matters:** conductor's router calls `handleAgentDoor` BEFORE `handleCore`. L2 owns `GET /api/v1/claim/<token>` (preview) and `POST /api/v1/claim` (bind). We never handle them, never `OPTIONS` them and never catch-all `/api/*`.

`OPTIONS` on our own API routes returns `204` with `Access-Control-Allow-Methods: GET, POST, OPTIONS`, `Access-Control-Allow-Headers: Content-Type, X-PAYMENT, PAYMENT-SIGNATURE`, `Access-Control-Max-Age: 600` and **no** `Access-Control-Allow-Origin` (same-origin only, never `*`).

## 2 · Worker safety & logs

- Import allowlist enforced by a unit test + an `esbuild --platform=browser --bundle` smoke test (bundles in ~55 KB with L2 modules marked external during pre-merge testing):
  - `./shared.mjs` (`SLUG_RE`, `validateDraft`, `computeDraftHash`, `sha256Hex`, `verifyEd25519Hex`, `parseEd25519Pub`, `escapeHtml`, `CREDIT_LINE`, `KEPT_ONCE_LINE`)
  - `./kv.mjs` (`getFamily`, `saveFamily`, `slugState`, `createClaim`, `deleteHold`, `getHold`, `putHold`, `updateFamily`, `rateLimit`)
  - `./api-core.mjs` (`getPaymentConfig` only)
  - `./pay.mjs` (`settleAuthorization`, `makeAccepts`, `makeV2Requirement` only)
  - `./agent-docs.mjs` (imports only `./shared.mjs` for `CREDIT_LINE`)
- No `node:*` imports, no `fs`, no runtime file reads, no `Buffer` (`btoa`/`atob` + `TextEncoder`/`TextDecoder` used for base64).
- **Zero `console.log`/`console.error` calls** in `src/agent-door.mjs` (a unit test monkey-patches `console.log`/`console.error` across success and error requests and asserts 0 calls — so IPs, slugs, addresses, tokens, nonces and keys can never appear in Worker logs).

## 3 · Privacy & values rules

- `validateDraft(body)` → `pubDraft = { ...v.draft }` with `delete pubDraft.values`. Only `has_values = Boolean(v.draft.values)` reaches `createClaim`. `values` is never written to KV and never included in `family` records or `claim_url` query strings.
- On claim-link births (free or paid), `claim_url = origin + claimPath + (values ? '#v=' + encodeURIComponent(values) : '')`. The fragment after `#` is never sent in HTTP requests by browsers. `report.text` tells the agent to hand over the **full** link including `#v=`.
- In `public/assets/claim.js`, `values` is read from `location.hash` (prefilled into the labelled values textarea) and immediately cleared from the address bar with `history.replaceState(null, '', location.pathname + location.search)`. It is passed ONLY to `kit.buildClaimArtifacts(session, { draft: cleanDraft, values, origin: location.origin })` (inside encrypted capsule memory) and **never** in the `POST /api/v1/claim` JSON body. A unit test extracts that `JSON.stringify({...})` block and asserts `values` is absent.
- Raw IP is never stored: `ipHash = (await sha256Hex('ip:' + ip + ':' + (env.RL_SALT || 'ohana'))).slice(0, 24)` (exact §5 formula). Free path checks `slugState` first (409), then `rateLimit` (`free-ip-h`, 10/h; `house-free-d`, 300/day) → 429 `rate_limited` with plain pointer to the `$0` browser path at `/new`.
- Zero `innerHTML` in `claim.js`: every untrusted string (`name`, `agent`, `emoji`, `role`, `home`, error messages) goes through `document.createElement` + `textContent` (containers cleared via `replaceChildren()`). BaseScan URLs are built only from a regex-validated `/^0x[0-9a-fA-F]{64}$/` tx hash (`base-sepolia` → `sepolia.basescan.org`, else `basescan.org`), never from an arbitrary client URL.
- Never-paste-keys law and the three human-word questions are in `/agents.md`; machines say they are machines on every page and report.

## 4 · Free & paid birth details (and edge-case choices)

### Free flow (`body.plan !== 'paid'`)
1. `validateDraft` → 400 on error; explicit `owner_pub` present but failing `parseEd25519Pub` → `400 bad_owner_pub` (clarification choice: we refuse rather than silently dropping a mistyped key and switching to claim flow).
2. `slugState(env, slug)` must be `'free'` → else `409` (`slug_blocked` for `'blocked'`, else `slug_taken`).
3. Free rate limits (above) → `429 rate_limited`.
4. Valid `owner_pub` given (agent has a real keystore outside chat) → `saveFamily` directly with `plan_kind: 'free-hosted'`, `owner_pub`, `receipt: null`, `plan: { period: 'once', price_units: '0', paid_until: null }`, `status: 'born'`, `born` ISO, `test: false`, `capsule_sha256: null`, `door_sha256: null`, `mirrors: []`, `seal: null` → `201 { ok:true, status:'born', rung:'B', slug, family, family_url, made_by, report }`.
   - Honesty note: with no browser claim page, no browser capsule is created for `values`. If `values` was supplied on this path, `report.text` explicitly tells the agent our server stored none of them and the agent must seal them into the family's encrypted capsule itself.
5. Otherwise `createClaim(env, { slug, draft: pubDraft, madeBy: pubDraft.made_by, planKind: 'free-hosted', has_values })` (no `replaceHold` — L2's `createClaim` takes its own claim hold via `putHold`) → `201` `{ ok:true, status:'awaiting-claim', rung:'B', slug, claim_url, family_url, expires_in: 86400, made_by, report: { text } }`. Race-losing `!cl.ok` → `409` with L2's error/message.

### Paid flow (`body.plan === 'paid'`)
- Both `X-PAYMENT` and `PAYMENT-SIGNATURE` present → `400 { ok:false, error:'PAYMENT_HEADER_CONFLICT' }` before anything else.
- Neither header:
  - `slugState` must be `'free'` → `bind = await computeDraftHash(pubDraft)` → `putHold(env, slug, { kind: 'paid-hold', draftHash: bind }, 600)` (false → 409).
  - `402` body: `{ x402Version: 1, ok: false, error: 'payment required', accepts: [a1], extra: { hold: { slug, bind, expires_in: 600 } }, retry }` where `a1 = makeAccepts(...)[0]` with `a1.extra = { name:'USD Coin', version:'2', hold }` (plus any extra keys L2 provides).
  - Header `PAYMENT-REQUIRED` = base64 UTF-8 of `{ x402Version: 2, error: 'payment required', accepts: [a2] }` where `a2 = { ...makeV2Requirement(...), extra: { name:'USD Coin', version:'2', hold } }` (`amount: '12000000'`, `network: 'eip155:8453'`, pins from `getPaymentConfig` — testnet overrides honoured).
- Header present (paid retry):
  - Safe base64-UTF-8 JSON decode → invalid → `400 bad_payment_header`.
  - **Important slug pre-check detail:** after the 402 `putHold`, `slugState` is `'held'` — so the `'free'` pre-check must NOT block our own paid retry. Instead, before settling we refuse `slugState` `'taken'`/`'blocked'` with `409` (never settle for an already-born slug), then require `hold = await getHold(env, slug)` with `hold.draftHash === await computeDraftHash(pubDraft)`. Otherwise `409 hold_mismatch` **without calling `settleAuthorization`** and without deleting another hold.
  - `settleAuthorization(env, { authorization: auth, signature: sig, x402Version: h2 ? 2 : 1 })` where `auth = pp.payload?.authorization || (pp.payload?.from ? pp.payload : null)` and `sig = pp.payload?.signature`. Wrapped in try/catch (unexpected throw treated as `settle_unknown`).
  - On failure: `402 { ok:false, error, message, retryable }`. Hold deleted on ordinary failures, **KEPT** on `settle_unknown` and `unverified_onchain`.
  - On success: `receipt = res.receiptSummary` (server-truth, never from client JSON). Response headers include `X-PAYMENT-RESPONSE` = base64 `{ success:true, transaction: res.txHash || receipt.tx, network: cfg.network_v1, payer: res.payer }` (we also set the identical value under `PAYMENT-RESPONSE` as an x402 v2 spelling alias for standard clients).
    - Valid `owner_pub` → `saveFamily` (`plan_kind: 'paid'`, `plan.price_units: cfg.price_units`, `status: 'born'`) → `201` `{ ok:true, status:'born', rung:'C', slug, family, family_url, receipt, made_by, report }`.
    - No `owner_pub` → `createClaim(env, { slug, draft: pubDraft, madeBy, receipt, planKind: 'paid', has_values, replaceHold: true })` → `201` `{ ok:true, status:'awaiting-claim', rung:'C', slug, claim_url (with #v= if values), family_url, receipt, expires_in: 86400, made_by, report }`.
    - Extreme edge (money already settled, `createClaim` fails anyway): we return `500` with `receipt`, `family_url`, `X-PAYMENT-RESPONSE` header, `retryable: false` and a "do NOT pay again; contact us with this transaction hash" message — never pretending payment failed.
- Kill switch: `cfg.paused` or truthy `env.FAMILY_PAUSED` (not `'0'`/`'false'`) on `POST /api/v1/families` → `503 { ok:false, error:'paused', message }` (free `$0` zip at `/new` still builds locally in browser).

## 5 · Mirrors & seal docs

- Mirrors (`POST /api/v1/families/<slug>/mirrors`):
  - `kind` in `['google-docs','fileverse','s3','ipfs','disk','other']` → else `400 bad_kind`.
  - `ref` string 1..300 chars, no `<` or `>` → else `400 bad_ref`; case-insensitive substring check `/token=|api_key=|key=|secret=/i` → `400 no_tokens_in_ref` (literal spec rule — a side effect of plain substring matching is that a URL parameter name ending in `key=` would also trip it; intentional fail-closed). Checked before signature verification.
  - `sha256` `/^[0-9a-f]{64}$/` → else `400 bad_sha256`.
  - Family must exist and not be `taken-down` (404), `f.owner_pub` non-null and equal to `body.owner_pub` (else `403 not_owner`), `signature` 128 hex + `verifyEd25519Hex` over exact UTF-8 `"ohana-mirror-v1\n" + slug + "\n" + kind + "\n" + ref + "\n" + sha256` → else `400 bad_signature`.
  - `updateFamily` appends `{ kind, ref, sha256, added_at: ISO }` and `.slice(-20)` → `200 { ok:true, mirrors, note: 'copies kept by the family (0 votes)' }`.
- Seal signature documentation in `/agents.md` and `/openapi.json` was verified **bit-for-bit** against L8's real `sealMessage` (`src/seal-route.mjs`): `"ohana-family-seal-v1\n" + slug + "\n" + capsule_sha256 + "\n" + jcs(refs)` with `refs` keys `arweave`, `filecoin`, `swarm` and `swarm.reference` lowercased. Because each inner object has ≤ 1 key and top keys sort `arweave,filecoin,swarm`, plain `JSON.stringify` in that exact key order equals RFC 8785 `jcs` — explained explicitly so external agents never need source or a JCS library.
- OpenAPI `POST /api/v1/families/{slug}/seal` documents L8's exact error codes (`400` `bad_body`/`side_sha_mismatch`/`bad_signature`, `403` `not_owner`, `404` `not_found`, `409` `no_owner_key_yet`).

## 6 · Claim page & `public/assets/claim.js`

- `/claim/<token>` HTML: `<html lang="en">`, `<meta name="viewport">`, inline `<style>` only, **zero inline `<script>`** (external `<script type="module" src="/assets/claim.js"></script>` only — compatible with router CSP `script-src 'self'` and `style-src 'self' 'unsafe-inline'`), `<main id="claim-root" data-token="...">`, `<div id="claim-content">` loading text, `<noscript>` block pointing to `/new`, `/agents.md` link, footer with exact unescaped `CREDIT_LINE` and machine lines (`Built with AI agents (machines) of the ʻohana — machines say so.`).
- NO COVERED TEXT / BUTTON LAW: clean vertical flow, `min-height: 100dvh`, `box-sizing: border-box`, **no `position: fixed` anywhere** (no CSS `position` at all), all `.btn` buttons `min-height: 44px; min-width: 44px`, `<input type="checkbox">` 22×22 px inside a `min-height: 44px` label row. Download `<a>` elements use `a.hidden = true` (no off-screen CSS positioning). All classes used by `claim.js` are styled in the server `<style>` block.
- `claim.js` flow:
  1. Reads `token` from `#claim-root.dataset.token`, validates regex, fetches `GET /api/v1/claim/<token>`. Failure → plain message + link to `/new` (and `/f/<slug>/` if slug is known).
  2. Renders family name, agent rows, `"made by <agent> (a machine)"`, plan (`$12 once · paid ✓` + BaseScan link when `plan_kind === 'paid'`, or `Free`), keys/recovery-key explanations and values textarea with exact label `"Your family's own words (private — sealed inside encrypted memory)"`.
  3. Click `"🌱 Make my keys & open my family"` (button disabled while running, re-enabled with plain message on error — never shows the browser's generic failed-fetch phrase (matching `/load\s+failed/i`), replacing it with plain retry words):
     - `const kit = await import('/assets/kit-glue.js')`
     - `session = await kit.createOwnerSession()`
     - `art = await kit.buildClaimArtifacts(session, { draft: cleanDraft, values, origin: location.origin })`
     - `sigObj = await kit.signClaim(session, preview.draft.slug, token)` → uses `sigObj.signature`
     - `POST /api/v1/claim` JSON `{ token, owner_pub: art.owner_pub || sigObj.owner_pub, recovery_kid: art.recovery_kid, capsule_sha256: art.capsule_sha256, door_sha256: art.door_sha256, signature: sigObj.signature }`
  4. Born view shows family page `<a>` (`data.family_url`), receipt pill + BaseScan link + exact `KEPT_ONCE_LINE` when receipt/paid, `art.recovery_text` once in `<code>` with Copy and Save-as-file buttons, separate always-enabled `"Save owner key file (keep private)"` button (`kit.getOwnerKeyFile(session)`), and `"Get the code (zip)"` button `disabled` until checkbox `"I saved my recovery key somewhere that is not just this phone"` is checked (`art.zipBytes` Blob download).

## 7 · Testing strategy & why temp-dir mocks are used

**Why temp-dir copies:** while L7 was built, L2's `src/kv.mjs`, `src/pay.mjs`, `src/api-core.mjs` were being written in parallel in L2's worktree (initially stubs exporting only `handleCore`). Importing `src/agent-door.mjs` directly in Node before L2 lands its named exports would fail at ESM link time (`does not provide an export named 'createClaim'`, etc.) — even though Cloudflare/esbuild links them fine after merge.

`tests/l7-agent-door.test.mjs` solves this deterministically **without touching any L2 file** and without `mock.module` flags:
- `before()` creates a fresh `/tmp/l7-agent-door-test-<random>/src/` directory, copies the **real** `src/agent-door.mjs`, `src/agent-docs.mjs` and conductor's `src/shared.mjs` into it, and writes mock `kv.mjs`, `api-core.mjs` and `pay.mjs` next to them implementing L2's exact §4 contract on an `env.FAMILIES` Map (honouring `expirationTtl` records, `has_values`, `replaceHold`, hold expiry, rate-limit counters, and call-recording arrays stored per `env` so tests are isolated).
- `await import(pathToFileURL(tmpSrc + '/agent-door.mjs'))` then tests the **real, byte-identical** L7 module code against those mocks, including real WebCrypto Ed25519 key generation/signing for mirror tests (`verifyEd25519Hex` in `shared.mjs` verifies real signatures).
- `after()` deletes the temp directory. No network is called. `node --test tests/l7-agent-door.test.mjs` works regardless of L2's worktree state.

### Pre-merge cross-lane smoke check already run (extra verification)
Because L2's real `src/kv.mjs` and `src/pay.mjs` landed during our run, we also ran a one-off script in a throwaway `/tmp` directory combining **our real `src/agent-door.mjs`** with **L2's real `src/kv.mjs`**, real `getPaymentConfig`/`makeAccepts`/`makeV2Requirement` from **L2's real `src/pay.mjs`** (with `settleAuthorization` replaced by a stub so zero network/payment calls happened), and **L8's real `sealMessage`** from `src/seal-route.mjs`. All passed:
- Our documented `sealMessage` formula === L8's real `sealMessage` across empty/partial/full side sets (including uppercase Swarm ref lowercasing).
- Free `POST` → real L2 `createClaim` → external Ed25519 signature over documented `claimMessage` → real L2 `consumeClaimAndBind` → `plan_kind: 'free-hosted'`, `has_values: true`, no `values` in KV/family, `slugState` `'taken'`.
- Mirrors `POST` via real L2 `updateFamily`/`saveFamily` → `stats:born` counter unchanged (`counted` marker respected).
- Paid `402` (real accepts/v2) → retry with stubbed settle → real `createClaim({ replaceHold: true, planKind: 'paid' })` → real `consumeClaimAndBind` → `family.plan_kind === 'paid'`, `receipt.tx` and `plan.price_units === '12000000'` preserved, `tx-owner` index written.

**Still to run after conductor merges `lane/l2-worker` + `lane/l3-kit` (+ L1/L8) into `main`:**
1. Integration test importing real `src/agent-door.mjs` alongside real L2 `src/kv.mjs`, `src/api-core.mjs` (`getPaymentConfig`), `src/pay.mjs` (with a local mock facilitator + RPC for settle per `ALLOW_LOCAL_FACILITATOR` rules — no external network).
2. Full browser `/claim/<token>` → `/assets/claim.js` → `/assets/kit-glue.js` → real L2 `/api/v1/claim` flow in Playwright/WebKit. Per INTERFACES §0.5 only L5 runs Playwright browsers (port 8805), so browser e2e belongs to L5's suite after merge.

## 8 · Non-blocking notes / NEXT items

- **Zip metadata on paid claims:** per INTERFACES §6a item 6, L3's `buildClaimArtifacts` calls `buildFamilyArtifacts` with `planKind: 'free'` and no receipt argument. So the zip's internal `family.json` preview / `RECEIPT.json` inside a paid-claimed zip describes the kit default, while the **server family record, family page and on-screen claim receipt** all correctly carry `plan_kind: 'paid'` and `receipt` from L2's `receiptSummary` (shown on screen by `claim.js` from server `preview.receipt`/`data.receipt`). Optional polish for L3 after merge (no interface break): let `buildClaimArtifacts(session, { draft, values, origin, receipt, planKind })` forward optional `receipt`/`planKind` when supplied; L7 would then pass `preview.receipt` / `preview.plan_kind`.
- `/humans.txt` and `/agents.md` keep the quiet vortex in pattern words only — the digit sequence is never spelled out.
- `src/agent-door.mjs` intentionally logs nothing at all; router `src/index.mjs` handles top-level `server_error` logging safely.

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
