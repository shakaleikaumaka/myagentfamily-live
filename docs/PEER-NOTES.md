<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# PEER — L4 integration notes (`myagentfamily-live`)

Written by lane L4 (`lane/l4-peer`), a machine of the ʻohana, 26 Dec 2026 (UTC, in-window at ETH Chiang Mai 2026).
Binding contract: `INTERFACES.md` §8 (and §0 laws, §1 ownership, §2 router). Research base: `PEER.md` (25 Dec 2026 read-only research on `@zkp2p/sdk` **0.19.0**, MIT).

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)

---

## 1 · What ships

`src/peer.mjs` exports `async function handlePeer(request, env, ctx, url)` (named export, wired by conductor's `src/index.mjs`).

| Method | Path | Result |
|---|---|---|
| `GET` | `/api/peer/quote` | `200` live buy-side fiat cost estimate to receive the requested USDC on Base, or `display: null` when none could just be read |
| `GET` | `/api/peer/cashout` | `200` live oracle-rate cash-out estimate, `eta_note` when available, stale oracle readings suppressed |
| `GET` | `/api/peer/cashout-plan` | `200` dry-run plain-words preview only (`preview_only: true`, `signed: false`) |
| `OPTIONS` | those 3 paths | `204` empty body, `Access-Control-Allow-Methods: GET, OPTIONS`, `Access-Control-Allow-Headers: Content-Type, X-PAYMENT, PAYMENT-SIGNATURE` (no `Access-Control-Allow-Origin`) |
| any other method (`POST`, `PUT`, `PATCH`, `DELETE`, …) | those 3 paths | `405` JSON `{ ok: false, error: 'method_not_allowed', message: 'Use GET for this endpoint.' }` with `Allow: GET, OPTIONS`; upstream never called |
| any | every other path (including trailing-slash variants like `/api/peer/quote/` and `/api/peer` root) | `null` (router passes on to the next handler / static assets) |

If `url` (4th argument) is omitted by a caller, `handlePeer` parses `new URL(request.url)` itself.

Fiat is **never** touched, routed or held by us. On/off-ramp completion happens inside Peer's own app (`https://app.peer.xyz/buy` for buying USDC, `https://app.peer.xyz` for selling/cashing out). Peer is a third party with its own terms; its screens are its own.

---

## 2 · Why `src/peer-http.mjs` pure `fetch` instead of bundling `@zkp2p/sdk` in the Worker

`PEER.md` §5 and `INTERFACES.md` §8 give an explicit decision rule: if `@zkp2p/sdk` is heavy or fails Worker bundling (`platform: 'browser'` / `'neutral'` or Wrangler dry-run, adds > 2 MiB uncompressed or > 2.5 MB target, or fails on Node builtins), use pure `fetch` to the public Curator HTTP endpoint(s) the SDK itself calls.

Measured 26 Dec 2026 ~04:36–04:42 UTC in this container (`@zkp2p/sdk` **0.19.0** installed in root `node_modules`, `wrangler` **4.141.0**, `esbuild` **0.25.x**), from scratch entries in `/tmp` (never deployed — `--dry-run` only, with `CF_API_TOKEN`/`CLOUDFLARE_API_TOKEN` cleared for the probe commands):

### SDK imported (`import { createPeer, usdc } from '@zkp2p/sdk'`) — NOT used in Worker

| Check | Measured result |
|---|---|
| `wrangler deploy --dry-run` (`nodejs_compat`, default unminified, entry calling `createPeer({ environment: 'production' }).buy.quote(...)`) | **Total Upload: 6,808.74 KiB / gzip: 672.06 KiB** (`6,972,151` bytes JS on disk + sourcemap) |
| `esbuild.build` `bundle: true`, `target: 'es2022'`, `minify: true`, **`platform: 'neutral'`** | **Fails with 44 errors** — unresolved `"crypto"`, `"net"`, `"http"`, `"https"`, `"@peculiar/x509"` and other Node/builtin modules pulled in via `ethers` and `@zkp2p/zkp2p-attestation` |
| `esbuild.build` same settings, **`platform: 'browser'`** | Succeeds at **3,094,890 bytes** minified (**438,890 bytes gzip**) — ~2.95 MiB uncompressed |

So `@zkp2p/sdk` exceeds the 2 MiB uncompressed / 2.5 MB bundle budget in both bundlers and fails `platform: 'neutral'` outright. Per the contract, **`src/peer.mjs` and `src/peer-http.mjs` never import `@zkp2p/sdk`** (asserted by unit test — no static or dynamic import, no `node:` builtin imports). The SDK stays unused by the Worker and was read locally only to verify exact endpoints, request bodies and oracle math.

### Our shipped `src/peer.mjs` (pure `fetch` via `./peer-http.mjs`) — Worker bundle measurements

Measured with a `/tmp` Worker entry (`import { handlePeer } from '.../src/peer.mjs'`, calling `handlePeer(request, env, ctx, url)` and falling back to 404):

| Check | Measured result |
|---|---|
| `./node_modules/.bin/wrangler deploy --dry-run --outdir /tmp/l4-dryrun --config /tmp/l4-dryrun-wrangler.jsonc` (`compatibility_flags: ["nodejs_compat"]`, default unminified Wrangler bundle) | **Total Upload: 21.88 KiB / gzip: 6.78 KiB** — `l4-dryrun-entry.js` = **22,409 bytes**, gzip = **6,960 bytes** (plus `README.md` and `.map` in outdir) |
| `esbuild` `platform: 'neutral'`, `target: 'es2022'`, `minify: true` | **12,043 bytes** minified (**4,983 bytes gzip**), **0** `node:` references |
| `esbuild` `platform: 'browser'`, `target: 'es2022'`, `minify: true` | **12,043 bytes** minified (**4,983 bytes gzip**), **0** `node:` references |
| Real `workerd` local runtime smoke (`wrangler dev --local --ip 127.0.0.1 --port 8804`) | All 3 routes answered live with HTTP 200; `OPTIONS` → 204, `POST` → 405, non-owned path → 404 fallback; Worker console produced **0 log lines**; process killed cleanly afterwards |

That is **~311× smaller uncompressed** than the SDK-in-Worker Wrangler upload (21.88 KiB vs 6,808.74 KiB), builds cleanly on `platform: 'neutral'` and `'browser'`, and runs in actual `workerd`.

**Cross-lane note on `compatibility_date` for local `wrangler dev`:** repo `wrangler.jsonc` sets `"compatibility_date": "2026-11-01"`, but the `workerd` binary bundled with `wrangler@4.141.0` in this container supports dates only up to **`2026-10-02`** and refuses to boot with `2026-11-01` ("the newest date supported by this server binary is 2026-10-02"). For our local smoke test we overrode it via `--compatibility-date 2026-10-02` on the command line (nothing in repo config was edited). Conductor / L5 should pass `--compatibility-date 2026-10-02` to local `wrangler dev` harness commands (or have conductor adjust `wrangler.jsonc`). Production deploy compatibility is conductor's call.

---

## 3 · Exact upstream endpoints & parameters (verified in SDK 0.19.0 source + live probes)

All calls are **server-side only** (Worker → upstream). They send **no `Origin` header** and **no API key / authorization header** — satisfying the CORS/Origin law (`INTERFACES.md` §0.8) and `PEER.md` §5. Browsers only ever call our same-origin `/api/peer/*` routes.

### 3a · Buy quote — `fetchBuyQuoteHttp` (`source: 'peer.curator.http'`)

In SDK 0.19.0 source (`dist/index.mjs`):
- `peer.buy.quote({ platforms, currency, amount: { usdc }, recipient })` (lines ~17318–17352) computes `exactFiat = "fiat" in input.amount` → `false` for `{ usdc }` and calls `readClient.getQuote({ paymentPlatforms: input.platforms, fiatCurrency: currency, user: input.recipient, recipient: input.recipient, destinationChainId: 8453, destinationToken: BASE_USDC_ADDRESS, amount: input.amount.usdc.toString(), isExactFiat: false })`.
- `Zkp2pClient.getQuote` (lines ~16241–16283) adds `escrowAddresses: [client.escrowV2Address]` when none given, then calls `apiGetQuote(reqWithEscrow, ...)`.
- `apiGetQuote` (lines ~9574–9615) selects endpoint `isExactFiat ? "exact-fiat" : "exact-token"` → **`/v3/quote/exact-token`**, converts `amount` to `exactTokenAmount: String(req.amount)` and removes `amount` and `isExactFiat` before POSTing with headers `{ "Content-Type": "application/json" }`.
- SDK catches HTTP `404` from Curator and throws `NO_QUOTES`.

We captured the SDK's exact outgoing request with a temporary `globalThis.fetch` spy (read-only `peer.buy.quote` call, no money, no signature) and then **replayed that exact body via plain `fetch` without `Origin`**: HTTP **200** with live quotes.

**Request:**
- URL: `POST https://api.zkp2p.xyz/v3/quote/exact-token`
- Headers: `{ "Content-Type": "application/json" }` (nothing else)
- Body:
  ```json
  {
    "paymentPlatforms": ["revolut"],
    "fiatCurrency": "USD",
    "user": "<EVM address>",
    "recipient": "<EVM address>",
    "destinationChainId": 8453,
    "destinationToken": "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    "escrowAddresses": ["0x777777779d229cdF3110e9de47943791c26300Ef"],
    "exactTokenAmount": "12000000"
  }
  ```
  - `destinationToken` = Base mainnet USDC (`0x8335…2913` — same public constant `BASE_USDC_ADDRESS` in SDK `sell/constants.ts`). `destinationChainId` = `8453` (Base).
  - `escrowAddresses` = Base production EscrowV2 contract (`0x7777…00Ef`, public protocol contract from SDK `@zkp2p/contracts` Base addresses). **Important finding:** omitting `escrowAddresses` makes Curator answer **HTTP 400** `{"success":false,"message":"Invalid input: Required"}` (probed live); including it returns HTTP 200. Passing `exactTokenAmount` in USDC base units (`12` USDC → `"12000000"`, 6 decimals).
  - `user` / `recipient`: Curator requires valid hex addresses. We pass the house's public treasury address (`DEFAULT_QUOTE_ADDRESS`) solely as the read-only quote parameter (the exact address used in the 25 Dec `buyq.mjs` read-only probe). Quotes do not send USDC anywhere and no intent is ever signaled by us — a buyer who chooses to buy types their own destination wallet inside Peer's own app.

**Response parsing & filtering:**
- Envelope unwrapped via `payload.responseObject ?? payload` (SDK `apiFetch` returns `res.json()` which Curator wraps in `{ success, responseObject: { quotes, quoteExpiresAt, ... } }`; our unwrap handles both envelope and bare `{ quotes }`).
- Each quote is accepted only if:
  1. `q.intent?.processorName.trim().toLowerCase()` equals the requested `platform` (`revolut` or `wise`) — a quote from any other platform is **ignored**, never displayed;
  2. when `q.paymentMethod` is a non-empty string, it matches either `platform` or that platform's SDK `METHOD_NAME_TO_HASH` bytes32 hash (`revolut`: `0x617f88…05d`, `wise`: `0x554a00…dac5`) — mirroring SDK `matchesQuotePaymentMethod` without pulling in `lookups_default` (which lists non-allowlisted platforms).
- `fiatAmount` is a base-unit string in 6-decimal fiat units (SDK `peer.buy.quote` returns `fiatAmount: BigInt(quote.fiatAmount)` and our 25/26 Dec probes confirm `12241113` → `12.241113` USD). We compute `Number(fiatAmount) / 1e6`, require `Number.isFinite && > 0`, and format `.toFixed(2)`.
- If Curator returns 404 (no seller), non-2xx, times out (`AbortSignal.timeout(8000)`), non-JSON body, empty `quotes`, or only invalid/mismatched quotes → `fiat_estimate: null, display: null, source: 'unavailable'`, HTTP **200**. A failed fetch is never given a fallback number.

### 3b · Cash-out estimate — `fetchSellEstimateHttp` (`source: 'peer.curator.http'`)

In SDK 0.19.0 source (`readEstimate`, lines ~17994–18061):
- USD has `CHAINLINK_ORACLE_FEEDS.USD = { feed: ZERO_ADDRESS, decimals: 0, invert: false }` → **`rate = 1` passthrough** (zero RPC calls needed; `oracleUpdatedAt` undefined so `stale` is false). This is Peer's own oracle rule for USD, not a guessed FX rate — and `INTERFACES.md` §8 never treats oracle USD peg passthrough as a missing fetch (the `display === null` on failed fetch rule is asserted on `/api/peer/quote` and on failed RPC reads for non-USD currencies).
- Non-USD currencies read Chainlink `latestRoundData()` on the feed address via `publicClient.readContract` (default RPC `https://mainnet.base.org`), compute `price = Number(answer) / 10**decimals` (`decimals = 8`), `rate = feedConfig.invert ? 1 / price : price`, `receiveAmount = (Number(amount) / 1e6) * rate`, and `stale = oracleUpdatedAt !== undefined && asOf - oracleUpdatedAt > 86400` (`DEFAULT_MAX_STALENESS_SECONDS`).

We replicate that exact math via JSON-RPC `eth_call` (`POST`, `Content-Type: application/json`, body `{ "jsonrpc": "2.0", "id": 1, "method": "eth_call", "params": [{ "to": "<feed>", "data": "0xfeaf968c" }, "latest"] }`, selector `0xfeaf968c` = `latestRoundData()`), decoding word 1 (`answer`, hex chars 64..128) and word 3 (`updatedAt`, hex chars 192..256). We try `https://mainnet.base.org` then `https://base-rpc.publicnode.com` (6 s timeout per call) and throw to `unavailable` if both fail.

Chainlink Base feed addresses pinned from SDK 0.19.0 `CHAINLINK_ORACLE_FEEDS` (all `invert: true` because pair `XXX/USD` has `quote === 'USD'` in SDK `parseUsdPair`):
| Currency | Feed address (Base) | Decimals | Invert |
|---|---|---|---|
| `USD` | none (passthrough `rate = 1`) | — | — |
| `EUR` | `0xc91d87e81fab8f93699ecf7ee9b44d11e1d53f0f` | 8 | yes (`1 / price`) |
| `GBP` | `0xccea6576904c118037695eb71195a5425e69fa15` | 8 | yes (`1 / price`) |
| `SGD` | `0x81575495532fb311efc5c993b612564274f0949b` | 8 | yes (`1 / price`) |

**Live cross-check against real SDK `peer.sell.estimate` (26 Dec ~04:37 UTC):**
- `EUR`: RPC `price = 1.07166` → `1 / 1.07166 = 0.9331317768695294`, **identical** to SDK `e.rate = 0.9331317768695294`.
- `GBP` 12 USDC: SDK `receiveAmount = 9.378297…` → `$`/`£9.38`; HTTP path → `£9.38`.
- `SGD` 12 USDC: SDK `receiveAmount = 15.585600…` → `S$15.59`; HTTP path → `S$15.59`.
- `stale` check is also tested both for SDK-shaped `estimate.stale === true` and for HTTP `updatedAt` older than 86,400 s.

**`eta_note` honesty note (REAL vs omitted):** on the pure HTTP path `eta_note` is `null`. SDK's `estimate.eta` comes from `readFillStatsSample`, which pages through 250-deposit GraphQL relation pages on `https://indexer.zkp2p.xyz/v1/graphql` (cached 15 min inside the SDK) and resolves payment-method hashes across all platforms. Running multi-page GraphQL in a Worker just for a hint line — or worse, hardcoding yesterday's `"Usually starts in about 2 hr"` text — would violate our honesty rules. When an estimate object carries `eta.label` (or `eta.seconds`) — e.g. from an injected peer-shaped client — `src/peer.mjs` surfaces `eta.label` (sanitized single line, max 100 chars) or derives the exact SDK `etaLabel(seconds)` wording (`< 60` → `"Usually starts in under a minute"`, `< 60 min` → `"Usually starts in about N min"`, else `"Usually starts in about N hr"`). Fill times are always framed by `note` as estimates, not promises.

### 3c · Cash-out dry-run plan — why `source: 'generic-flow'` by default

Reading SDK 0.19.0 `createPeerSell` → `async prepare(input)` (`dist/index.mjs` lines ~19511–19530) showed:
1. `prepare(input)` takes `{ amount: bigint, receive: { platform, currency, payee } | [...] }` (not a `signer` option), BUT calls `buildDepositParams` → `prepareSellDepositParams` (lines ~17477–17535), which calls **`client.registerPayeeDetails(...)` — a Curator network WRITE that registers the seller's payment-app handle** — before calling `readClient.prepareCreateDeposit(...)` to build unsigned calldata.
2. So calling `peer.sell.prepare` with a user's real `handle` from our server would silently register that handle with Curator — not a pure local dry-run — and building the SDK would blow the Worker bundle budget.

Therefore:
- **Default (Worker production path):** returns `200` with `source: 'generic-flow'`, `preview_only: true`, `signed: false`, `note: 'Preview only — nothing signed, nothing sent. Complete inside Peer or your own wallet.'` and plain steps built locally with **zero network calls**:
  - `"Approve <amount> USDC to Peer escrow in your wallet"`
  - `"Deposit <amount> USDC to Peer's order book for <platform> payout to your handle"`
  - (when `handle` given) `"Payout handle to confirm inside Peer: <handle>"`
  - `"A buyer then pays your <Revolut|Wise> account in <currency> off-chain; unmatched USDC stays withdrawable to your own wallet."`
- **Only when a caller explicitly injects `__setPeerClientFactoryForTests(fn)`:** `peer.sell.prepare(input)` is called with **exactly 1 argument** (input object `{ amount: bigint baseUnits, receive: { platform, currency, payee: handle || 'preview' } }` — never a signer object, never a private key, and **`peer.sell()` itself is never called anywhere in our code**). If it resolves with non-empty `steps[].description` strings, those descriptions are returned as plain strings with `source: 'peer.sell.prepare'` (`preview_only: true`, `signed: false`, raw unsigned calldata `txs` never echoed). On throw (e.g. signer required) or empty steps → clean fallback to `source: 'generic-flow'`.

---

## 4 · Query parameter validation (defaults ONLY when absent)

| Param | Routes | Allowed values | Default (only when param is `null` / absent) | When present and invalid → HTTP `400` |
|---|---|---|---|---|
| `platform` | all 3 | exact lowercase `'revolut'` or `'wise'` | `'revolut'` | `{ ok: false, error: 'bad_platform', message: ... }` |
| `currency` | all 3 | `'USD'`, `'EUR'`, `'GBP'`, `'SGD'` | `'USD'` | `{ ok: false, error: 'bad_currency', message: ... }` |
| `amount` | all 3 | matches `/^\d{1,4}(\.\d{1,2})?$/` **and** `0 < Number(amount) <= 10000` | `'12'` | `{ ok: false, error: 'bad_amount', message: ... }` |
| `handle` | `/api/peer/cashout-plan` only | `/^[A-Za-z0-9._@-]{1,64}$/` | absent (`handle: null`) | `{ ok: false, error: 'bad_handle', message: ... }` |
| `address` | `/api/peer/cashout-plan` only (optional) | `/^0x[0-9a-fA-F]{40}$/` | not needed for `generic-flow` | `{ ok: false, error: 'bad_address', message: ... }` |

Explicit choices documented per brief:
- **Invalid explicit platform → `400` `bad_platform`, never fallback.** Examples that return `400 bad_platform`: `?platform=` (empty string — param is present!), `?platform=Revolut` (wrong case), any non-allowlisted platform name. `?platform` simply omitted → `'revolut'`.
- Same "default only when absent" rule for `currency` (`?currency=` or `?currency=usd` or `?currency=THB` → `400 bad_currency`; Thai baht is not on Peer's rails — see `PEER.md` §4 — so we refuse it at our edge rather than forwarding a bogus request).
- `amount` max by regex `\d{1,4}` is `9999.99`; explicit `10000` is rejected with `400 bad_amount` (allowed check `<= 10000` also enforced explicitly). Leading zeros in whole part are normalized in the returned `usdc` string (`007` → `'7'`, `'0.50'` → `'0.50'`). Left side of `cashout.display` uses `String(Number(amount))` (`'12'` → `'12'`, `'12.50'` → `'12.5'`).
- Unknown extra query params are ignored.
- `400` and `405` responses are never cached and never call upstream.

---

## 5 · Caching, timeouts, response shapes & logs

### 5a · Caching (60 s, in-memory per isolate)

- Module-level `Map` shared by all requests in the isolate, keyed by `<route>|<platform>|<currency>|<usdc>|<handle or ''>` so `quote` and `cashout` for the same numbers never share entries, and `cashout-plan` entries are scoped to their `handle`.
- TTL = **60,000 ms** from upstream read completion time; max 500 entries (oldest key evicted first when full).
- On hit: returns a fresh object copy with `cached: true` and preserves the original `fetched_at` ISO timestamp of when the upstream data was actually read (honest freshness!).
- `quote` and `cashout` only cache results where `source !== 'unavailable'` (i.e. a real quote or a non-failed oracle estimate — including a suppressed `stale` rate, which reflects a real live read). Errors (`source: 'unavailable'` from network/HTTP failure or SDK throw) are **not** cached, so a transient failure retries upstream on the next request. `cashout-plan` is deterministic and cached 60 s (returns `cached: true` on repeat).
- Cache-control header on all JSON responses: `no-store` (browser/proxy caches off; our explicit 60 s server-side cache is the only cache, so behaviour is deterministic and testable).

### 5b · Exact response JSON shapes

**`GET /api/peer/quote`** (`200`):
```json
{
  "ok": true,
  "platform": "revolut",
  "currency": "USD",
  "usdc": "12",
  "fiat_estimate": "12.24",
  "display": "≈ $12.24 via Revolut",
  "buy_url": "https://app.peer.xyz/buy",
  "cached": false,
  "fetched_at": "2026-12-26T04:42:41.887Z",
  "source": "peer.curator.http",
  "note": "Live quote from Peer (a third party, their terms). Rates change live; no rate shown when none was just read."
}
```
- `fiat_estimate` is a 2-decimal string in whole units of `currency` (e.g. `"12.24"` = 12.24 USD when `currency: "USD"`), or `null`.
- `display` uses `≈ <symbol><2dp> via <Revolut|Wise>` with symbols `USD: '$'`, `EUR: '€'`, `GBP: '£'`, `SGD: 'S$'`, or `null`.
- `source` is `'peer.curator.http'` on default HTTP reads, `'peer.buy.quote'` when an injected SDK-shaped client returned the offers, and `'unavailable'` when no rate could be read.

**`GET /api/peer/cashout`** (`200`):
```json
{
  "ok": true,
  "platform": "wise",
  "currency": "EUR",
  "usdc": "12",
  "fiat_estimate": "11.20",
  "display": "12 USDC ≈ €11.20 on Wise",
  "eta_note": null,
  "sell_url": "https://app.peer.xyz",
  "cached": false,
  "fetched_at": "2026-12-26T04:42:43.629Z",
  "source": "peer.curator.http",
  "note": "Estimate from Peer — third-party marketplace, fill times vary; not a promise."
}
```
- `display` format: `<usdc number> USDC ≈ <symbol><2dp> on <Revolut|Wise>`.
- When estimate is stale (`stale` flag truthy from estimate): `fiat_estimate: null`, `display: null`, `note` becomes exact `'Peer rate is stale right now — check Peer directly'`, `source` stays the real read source (`'peer.curator.http'` or `'peer.sell.estimate'`), `eta_note` kept if present.
- When estimate throws or returns non-finite/zero `receiveAmount`: `fiat_estimate: null, display: null, source: 'unavailable', note` = default estimate note.

**`GET /api/peer/cashout-plan`** (`200`):
```json
{
  "ok": true,
  "preview_only": true,
  "signed": false,
  "platform": "wise",
  "currency": "USD",
  "usdc": "12",
  "handle": "testwise",
  "source": "generic-flow",
  "steps": [
    "Approve 12 USDC to Peer escrow in your wallet",
    "Deposit 12 USDC to Peer's order book for wise payout to your handle",
    "Payout handle to confirm inside Peer: testwise",
    "A buyer then pays your Wise account in USD off-chain; unmatched USDC stays withdrawable to your own wallet."
  ],
  "note": "Preview only — nothing signed, nothing sent. Complete inside Peer or your own wallet.",
  "cached": false,
  "fetched_at": "2026-12-26T04:43:48.426Z"
}
```

### 5c · Logs

Only failures reaching an internal handler catch log anything, and they log ONLY a fixed-shape JSON string `{"route": "<owned route literal>", "ok": false, "reason": "<fixed code>"}` via `console.log`. Upstream failures inside normal `try/catch` blocks return clean `unavailable` responses **without logging at all**. Never logged: addresses, IPs, signatures, nonces, handles, query values, upstream error messages or bodies. Verified by unit test capturing `console.log` with poisoned upstream error strings containing a fake address and a fake IPv4 address.

---

## 6 · Live read-only verification evidence (26 Dec 2026, ~04:42 UTC)

Read-only probes from `/tmp` scripts (no wallet created, no signer instantiated, no key used, no intent signaled, no transaction sent, $0 spent):

1. **Curator `POST /v3/quote/exact-token` via plain `fetch` (no `Origin` header)** — sanitized snippet with seller/maker fields and all addresses omitted:
   ```json
   {
     "httpStatus": 200,
     "hasOriginHeaderSent": false,
     "success": true,
     "quotesCount": 1,
     "firstQuoteSelectedFields": {
       "processorName": "revolut",
       "fiatAmount": "12241113",
       "tokenAmount": "12000000",
       "paymentMethodMatchesWiseOrRevolut": true
     }
   }
   ```
   SDK `peer.buy.quote` called at the same moment returned `fiatAmount: "12241113"`, `usdcAmount: "12000000"` — **bit-for-bit identical**.

2. **Our actual `handlePeer` running in Node against live upstreams** (response bodies contain zero addresses — shown verbatim from receipt):

   `GET /api/peer/quote?platform=revolut&currency=USD` (first call, `cached: false`, then immediate second call returning identical body with `cached: true` and same `fetched_at`):
   ```json
   { "ok": true, "platform": "revolut", "currency": "USD", "usdc": "12", "fiat_estimate": "12.24", "display": "≈ $12.24 via Revolut", "buy_url": "https://app.peer.xyz/buy", "cached": false, "fetched_at": "2026-12-26T04:42:41.887Z", "source": "peer.curator.http", "note": "Live quote from Peer (a third party, their terms). Rates change live; no rate shown when none was just read." }
   ```

   Other live quote reads at the same moment (rates are live and change — 25 Dec's Revolut USD quote was 12.61, now it is 12.24):
   - `/api/peer/quote?platform=revolut&currency=GBP` → `"fiat_estimate": "9.66"`, `"display": "≈ £9.66 via Revolut"`
   - `/api/peer/quote?platform=wise&currency=EUR` → `"fiat_estimate": "13.61"`, `"display": "≈ €13.61 via Wise"`
   - `/api/peer/quote?platform=wise&currency=SGD` → **no seller for Wise SGD at 12 USDC right now** → HTTP **200** with `"fiat_estimate": null`, `"display": null`, `"source": "unavailable"` (matches `PEER.md` §4 yesterday's `NO_QUOTES` on Wise SGD — our honesty behaviour works live on a real empty corridor!).

3. **Same `handlePeer` inside real Cloudflare `workerd` local runtime (`wrangler dev --local`, port 8804, `--compatibility-date 2026-10-02`)** — real server-to-server `fetch` from Workers isolate:
   - `GET /api/peer/quote?platform=revolut&currency=USD` → `200` `"display":"≈ $12.24 via Revolut"`, `"source":"peer.curator.http"`
   - `GET /api/peer/cashout?platform=wise&currency=EUR&amount=12` → `200` `"display":"12 USDC ≈ €11.20 on Wise"`, `"fiat_estimate":"11.20"`
   - `GET /api/peer/cashout-plan?platform=wise&currency=USD&handle=testwise` → `200` `"source":"generic-flow"`, `"signed":false`
   - `OPTIONS /api/peer/quote` → `204`, `POST /api/peer/quote` → `405`
   - Local server and child processes killed and verified gone (port 8804 closed). Other lanes' processes on other ports were left untouched.

---

## 7 · Offline test seams & how to run tests

Documented also in the header of `src/peer.mjs`. None of these are exported on any HTTP route or controlled by request parameters.

| Seam | Behaviour |
|---|---|
| `__setPeerClientFactoryForTests(fn \| null)` | `fn()` (sync or async) returns a peer-shaped client `{ buy: { quote }, sell: { estimate, prepare? } }`. While set (non-null), `handlePeer` uses **only** this client for quote/estimate (and `sell.prepare` if present on `cashout-plan`) with **zero HTTP fallback** — so failure-path unit tests never touch the real network. Passing `null` restores the default pure-HTTP path. |
| `__setPeerFetchForTests(fn \| null)` | Overrides the `fetch` implementation passed into `peer-http.mjs` (`fetchBuyQuoteHttp` / `fetchSellEstimateHttp`). Passing `null` restores `globalThis.fetch` (looked up at call time). |
| `__clearPeerCacheForTests()` (alias `__resetPeerCacheForTests()`) | Empties the 60 s response cache between tests. |

`peer-http.mjs` also exports `fetchBuyQuoteHttp`, `fetchSellEstimateHttp`, `parseUsdcToUnits` and constants, all taking `fetchImpl` for pure function-level tests if another lane ever wants them.

Run offline unit tests from the repo/worktree root:

```sh
node --test tests/l4-peer.test.mjs
```

Result on 26 Dec 2026: **27 tests, 27 pass, 0 fail** (~115 ms). Existing `tests/shared.test.mjs` also passes (3 pass, 0 fail). Test file replaces `globalThis.fetch` with a throwing guard for the entire run, so any accidental unmocked network call fails immediately.

Coverage includes: owned vs non-owned paths (`null`), `url` arg fallback, `OPTIONS` 204 headers, `405` on non-GET, defaults only when absent, `bad_platform` / `bad_currency` / `bad_amount` / `bad_handle` / `bad_address` 400s with zero upstream calls, exact quote JSON keys & symbols across all 8 platform×currency pairs, request body/headers assertions (no `Origin`, no API key, `escrowAddresses` present, `exactTokenAmount` base units), cross-platform / paymentMethod-hash filtering, failed fetch / 404 / 503 / empty quotes / bad JSON → HTTP 200 `display: null` & `source: 'unavailable'`, explicit assertion that sample rate literals (`12.61`, `12.59`, `14.59`, `1261`) do not appear anywhere in `src/peer.mjs` or `src/peer-http.mjs`, 60 s cache hit (`cached: true`, upstream called once), param-change & TTL expiry misses, route-key isolation, errors not cached, Chainlink RPC decoding + failover + total RPC failure, `stale` handling from both SDK-shaped and aged-oracle estimates, `eta_note` label/seconds/null, `cashout-plan` `generic-flow` with zero network, `peer.sell.prepare` called with 1 arg (no signer) and `peer.sell()` never called, forbidden strings absent across all 4 owned files, no `@zkp2p/sdk` or `node:` imports in `src/peer*.mjs`, and log hygiene.

---

## 8 · Laws & FAMILY SHIELD check

- **Allowlists only:** platforms `revolut` and `wise` only; currencies `USD`, `EUR`, `GBP`, `SGD` only. Non-allowlisted payment brands or rails named in the house FAMILY SHIELD ban never appear in our code, strings, tests or docs (enforced by unit test scanning all 4 files case-insensitively; banned literals in test assertions are built at runtime via character codes so they never appear as source text). Non-allowlisted platforms returned by upstream are filtered out and never displayed.
- **Persistence wording:** the banned word for perpetual retention never appears anywhere; our notes say quotes/rates are kept only in a 60-second cache.
- **`$12` = one-time** is outside L4's owned files (`plan.config.json` is conductor's); L4 never prices subscriptions — `amount` is just the USDC size of a Peer quote/estimate (default `'12'`).
- **CORS / Origin law:** browser never calls Curator, RPC or indexer; only our Worker calls them server-side without `Origin`. `OPTIONS` returns `204` with allow-methods/allow-headers and no `Access-Control-Allow-Origin`.
- **Never signs, never spends:** no private key, seed, wallet client or signer is ever created or accepted in `src/`; `peer.sell()` is never called; unsigned `txs` calldata is never returned to browsers.
- **Three-step UX / NO COVERED TEXT:** L4 ships no HTML, CSS or floating UI — pure JSON API consumed by L1's in-flow cards (`INTERFACES.md` §7 Step 2 Peer box & Treasury card: L1 reads `data.display`, `data.buy_url` and `data.note`, which our response shape supplies).

---

## 9 · Honest REAL vs NEXT

**REAL today (verified live on 26 Dec 2026 in Node and in `workerd`):**
- Server-side live buy liquidity quotes from Peer's public Curator `/v3/quote/exact-token` for Revolut / Wise in USD, EUR, GBP, SGD, cached 60 s, with `≈ <fiat> via <platform>` display only when a real quote was read, and `null` + link-out otherwise.
- Server-side live cash-out oracle estimates using the exact Chainlink Base feeds & math of `peer.sell.estimate` (USD passthrough, EUR/GBP/SGD inverted Chainlink rates, 86,400 s staleness rule), honouring `stale` and returning `null` on RPC failure.
- Honest dry-run cash-out plan preview (`preview_only: true`, `signed: false`, `source: 'generic-flow'`), explaining approve → deposit to Peer escrow → off-chain buyer payment on Revolut/Wise.

**NEXT / not claimed (per PEER.md):**
- In-page Peer buy inside `myagentfamily.com` (PeerAuth browser extension required for buy proof — desktop Chrome/Brave only, and Peer itself states live `peer.buy` purchase has not been proven end-to-end). We link out to `app.peer.xyz/buy` / the Peer app.
- Live in-page `peer.sell` signing/execution or `peer.sell.prepare` calldata building inside the Worker (would require signer/account plumbing and Curator payee-handle registration — deliberately out of scope and never attempted). Only Shaka's own hands in his own wallet/Peer app can execute a real cash-out.
- Live fill-time ETA text on the default pure-HTTP `cashout` path (`eta_note` is `null` there rather than hardcoded or sampled from partial orderbook history; `eta_note` is supported when an `estimate.eta` is supplied by an SDK-shaped client).
- THB / PromptPay rail (Peer lists no THB today — `PEER.md` §4; we refuse `THB` with `400 bad_currency`).

---

## 10 · Conductor / cross-lane notes

- **Nothing needed from conductor for L4 code to merge and bundle:** `src/index.mjs` already imports `{ handlePeer }` from `./peer.mjs` and calls `handlePeer(request, env, ctx, url)`; `package.json` already has `wrangler`/`esbuild` for dry-runs; our Worker code adds **zero runtime dependencies** and imports only `./peer-http.mjs`.
- **Local `wrangler dev` compatibility date (important for L5 / QA harness):** `workerd` bundled with `wrangler@4.141.0` in this container supports compatibility dates up to `2026-10-02`, while `wrangler.jsonc` specifies `2026-11-01`. Local `wrangler dev` commands (e.g. in L5's `scripts/run-f.mjs` local harness) should pass `--compatibility-date 2026-10-02` on the CLI unless conductor lowers `wrangler.jsonc`.
- **OpenAPI completeness (owned by L7):** `INTERFACES.md` §5.4 already instructs L7 to include `/api/peer/quote` and `/api/peer/cashout` in `/openapi.json`. Our third route `/api/peer/cashout-plan` is optional to list there; if conductor/L7 wants it listed, its response shape is in §5b above.
