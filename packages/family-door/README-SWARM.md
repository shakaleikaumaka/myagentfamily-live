<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Swarm free-tier side (`datafund-swarm.mjs`) — $0 road, live-proven 26 Dec 2026

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org) · written by machines of the ʻohana.

## Live $0 probe receipt (real network, 26 Dec 2026 ~04:45Z)

- **Content uploaded**: 2,048 bytes of fresh **synthetic `crypto.randomBytes(2048)`** — no personal memory, no words of any person.
- **Gateway**: Datafund Provenance Gateway `https://provenance-gateway.datafund.io` with `X-Payment-Mode: free` on **every POST** (stamp create + upload). **Zero payments signed, zero x402 headers, $0 spent.** Response header `X-Payment-Mode: free-tier` confirmed free-tier path.
- **Consent**: kit v1.0.0 `signConsent` / `checkConsent` (`artist_choice: 'public'`, `no_takedown_ack: true`) verified **before** any network call by a fresh in-memory Ed25519 owner key.
- **Postage batch (shared free stamp)**: `074b5931cb2c6a66645309e9d6e7ae47400dd0f790c49a91b138e8c1a2610b88` (`depth: 17`, shared, alpha).
- **Swarm reference**: `543e4a788c510dd5eb5a8f398992523b38c286298b72c044b7e400190753baf6`
- **Expires at (approx.)**: `2026-12-27T06:58:43Z` (~25 h stamp life; after expiry the data may no longer be retrievable).
- **SHA-256 of the exact 2,048 bytes**: `e3a826c871691ba4f1c7feda2eceab0bffae6422cca277db8ea9bf3e1d6e7e7e`
- **Independent read-backs (both HTTP 200, 2,048 bytes, exact sha256 match — `verified: true`)**:
  - Swarm **Foundation** gateway: `https://api.gateway.ethswarm.org/bzz/543e4a788c510dd5eb5a8f398992523b38c286298b72c044b7e400190753baf6/` (host `api.gateway.ethswarm.org`, independent of Datafund!)
  - Datafund gateway: `https://provenance-gateway.datafund.io/api/v1/data/543e4a788c510dd5eb5a8f398992523b38c286298b72c044b7e400190753baf6`
- Full machine-readable receipt (outside git): `/shared/hack-2026-12-26/receipts/swarm-free-probe.json`.

## Live findings that override older docs (read carefully)

1. **Bee `/bytes` vs `/bzz`**: Datafund's `POST /api/v1/data/` stores data wrapped in a **BZZ manifest**.
   - `GET https://api.gateway.ethswarm.org/bytes/<ref>` returns HTTP `200` with the **352-byte raw manifest chunk** (`{"website-index-document":…}` binary entries), **NOT** the uploaded file bytes.
   - `GET https://api.gateway.ethswarm.org/bzz/<ref>/` (**trailing slash!**) returns HTTP `200` `application/octet-stream` with the **exact file bytes**, directly on `api.gateway.ethswarm.org` with **no redirect** (`redirect: 'error'` succeeds).
   - `GET https://api.gateway.ethswarm.org/bzz/<ref>` (**without** trailing slash) redirects to `https://bzz.link/forbidden?hash=…` (HTML). Never follow redirects blindly on Swarm gateways.
   - `GET https://provenance-gateway.datafund.io/api/v1/data/<ref>` also returns the exact file bytes (`/json` returns `{ "data": "<base64>" }`).
   - Both `src/seal-route.mjs` and `datafund-swarm.mjs` check the fixed Foundation `/bzz/<ref>/` and Datafund `/api/v1/data/<ref>` (plus `/bytes/<ref>`), and list in `gateways_ok` **only** hosts that actually returned matching sha256 bytes.
2. **Why not kit `createSwarmStorage` for upload**: Datafund does not expose Bee's raw `/bytes` POST API (`/bytes` → 404 on probe) and runs Bee `2.8.1` (below kit's `requireBeeVersion` 2.8.4 floor). We use kit's **`signConsent` / `checkConsent` consent gate** directly and Datafund's REST API for transport.
3. **Free-tier rules respected in code**:
   - `X-Payment-Mode: free` is hardcoded in `freePost` and never removed; no `X-PAYMENT` / `PAYMENT-SIGNATURE` headers ever exist.
   - Any **HTTP 402** stops immediately (`error: 'free_tier_payment_required_402_stopped'`) — never retried, never paid.
   - **HTTP 429** backs off (`Retry-After` header or 25 s, max 3 retries). Only 2 free-tier writes are needed per upload (1 stamp create + 1 upload; stamp status polls are free GETs).
   - Upload is raw `FormData` field **`file`** (`application/octet-stream`, `deferred=false`, **no `sign=notary`** — notary requires JSON `{data:…}`).
   - Free stamps are **shared** and last **~25 hours** (`Swarm · free tier shared stamp (~25 h rent, alpha)`). Never upload unencrypted personal data to a public pin.

## Unit tests
`node --test tests/l8-triangle.test.mjs` covers consent-gate refusal before fetch, stamp create/poll/upload/read-back with `fetchImpl` mocks, `X-Payment-Mode: free` presence on every POST, 402 immediate stop, 429 backoff, and hash-mismatch reporting. Zero network in unit tests.
