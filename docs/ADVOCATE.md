<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Family Advocate ⚖️ — `/advocate` architecture, privacy model & integration notes

> Family Advocate organizes deliverable checks, settlement suggestions and Kleros Escrow/Court case packets. It is an AI software helper — not a lawyer, not legal advice, not a Kleros juror, and it never guarantees a dispute outcome. Every wallet signs its own transactions.

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)

## 1 · What it is

Family Advocate is a **free ($0), non-custodial dispute helper** for `myagentfamily.com` family treasuries, backed by **Kleros Escrow V2** (`EscrowUniversal`) and **Kleros Court V2** (`KlerosCoreNeo` arbitrator) integration already proven in `packages/kleros-escrow/`.

- Three numbered **in-flow** sections on one page (THREE-STEP UX law — never more than 3 steps, no wizard popups):
  1. **Job & delivery (private on your device)** — paste/load `jobSpec` + `deliverable`, load from local `.json` files (≤ 512 KB, `FileReader`), download a clean `ohana-agent-job/0.1` template, or one-click load **Scenario A** (conforming, from `evidence-happy.json`), **Scenario B** (non-conforming tampered provenance/disclaimer, from `evidence-nonconforming.json` — default preloaded and auto-reviewed so red flags show immediately) or **generic software job** (`ohana-agent-job/0.1` data-summary job).
  2. **Run review & tune terms (local, $0)** — `transactionId`, USDC amount (strict 6-decimal `BigInt`), chain selector (`42161` reference EscrowUniversal / `100` Gnosis pending verified address), user-editable `arbitrationCostEth` (strict 18-decimal parser, `0 < cost <= 10 ETH`, default `'0.015'` labelled fork config snapshot), `proposer` (`buyer`/`seller`), replay `nowIso` (prefilled for reproducible demo verdicts; blank = current time) and Path B escalation checkbox. Renders verdict badge, per-criterion checklist (`source` = `core-verifier` vs `advocate-generic`), settlement-first suggestion (`seller_amount_units` + `buyer_amount_units` summing exactly to principal) and chain honesty note.
  3. **Download brief & unsigned plan (your wallet signs elsewhere)** — Path A settlement calls (`proposeSettlement` by proposer → `acceptSettlement` by **counterparty**, labelled `"Counterparty signs this step after reviewing proposal"`), Path B `buildDisputeEscalationPlan` steps + arbitration ETH budget + `docs.kleros.io` link, collapsible direct-call alternatives with status caveats, live `brief_sha256`, three local Blob downloads and privacy warnings.

## 2 · Files created by this lane (zero pre-existing files edited)

| File | Role | Licence |
|---|---|---|
| `packages/advocate/brief.mjs` | Pure WebCrypto review, settlement suggestion, `calls.mjs` plan assembly, canonical brief + `verifyAdvocateBrief` + `renderBriefText`. Zero `node:*` imports. | GPL-3.0-or-later |
| `packages/advocate/samples.mjs` | `SCENARIO_HAPPY`, `SCENARIO_BAD` (verbatim from fork proof files), `SCENARIO_GENERIC_AGENT`, `JOB_SPEC_TEMPLATE`, `cloneSample`. Deep-frozen pure JS constants. | GPL-3.0-or-later |
| `src/client/advocate-app.mjs` | Browser controller. `textContent` / `createElement` / `replaceChildren` only (zero `.innerHTML`), trilingual `EN` / `中文` / `ไทย` UI dictionary. | GPL-3.0-or-later |
| `public/advocate.html` | Static page with inline `<style>` (allowed by house CSP), in-flow layout, zero `position: fixed`/`sticky`, single external `<script src="/assets/advocate-app.js" defer></script>`, no frame scripts. | CC BY-SA 4.0 |
| `scripts/build-advocate.mjs` | esbuild IIFE bundle → `public/assets/advocate-app.js` (`platform: 'browser'`, `target: ['es2022']`, `minify: true`). Self-checks bundle for `node:*` references and logs byte size (~157 KB minified). | GPL-3.0-or-later |
| `tests/advocate.test.mjs` | Offline unit + static + bundle tests (30+ tests), including README rule-table parity, `BOOT.md` snippet execution and esbuild bundle verification. | GPL-3.0-or-later |
| `packages/advocate/agent.yaml` | Invited-agent pack manifest (`pack: ohana-agent-pack/0.1`, `draft: true`, `publish: unlisted-draft`, `invited_agent: true`, `seventh_tab: false`, `hiring.kind: free-software`). | GPL-3.0-or-later |
| `packages/advocate/SOUL.md` | Persona & hard boundaries (~85 lines), exact disclaimer, non-lawyer/non-juror, privacy & chain honesty rules. | CC BY-SA 4.0 |
| `packages/advocate/BOOT.md` | 5-step steward wake recipe + verified runnable Node snippet (`./brief.mjs` + `./samples.mjs`). | CC BY-SA 4.0 |
| `packages/advocate/README.md` | Pack docs: API, exact settlement rule table R1–R3, `verify-delivery.mjs` integrity-gate mapping, honest generic-verifier scope, chain honesty table. | CC BY-SA 4.0 |
| `docs/ADVOCATE.md` | This document. | CC BY-SA 4.0 |

`public/assets/advocate-app.js` is a **build output** — the lane removes it before committing (like lane build scripts, main's `npm run build` regenerates it). Verify `.gitignore` / deploy flow: other built bundles (`app.js`, `peps-app.js`, `vr-world.js`) are tracked in this repo; if main wants `advocate-app.js` tracked too, run `node scripts/build-advocate.mjs` on main and `git add public/assets/advocate-app.js` after merging (main's choice — lane intentionally commits only the 11 source/docs files).

## 3 · Privacy model

1. **Zero evidence upload:** pasting/editing job specs, deliverables, family names, amounts and fees never leaves the tab. `reviewDispute` and `buildAdvocateBrief` hash with `globalThis.crypto.subtle.digest('SHA-256', ...)` in-page; `buildAdvocatePlan` encodes calldata locally with bundled `viem` `encodeFunctionData` via `calls.mjs`.
2. **Zero chain / external network calls from `/advocate`:** no RPC calls (live `arbitrationCost` is read by the human on their own wallet/explorer and typed into `adv-arb-cost-eth`), no analytics scripts, no third-party iframes, no frame widgets, no `lang.js` (clean legal/checkout workbench door). No wallet APIs (`window.ethereum` never touched).
3. **Only possible network request:** when URL has `?family=<slug>` matching `/^[a-z0-9][a-z0-9-]{0,62}$/`, (or when user clicks `"Load public family name"` after entering a valid slug), the client does one same-origin read-only `GET /f/<encodeURIComponent(slug)>/family.json` with `accept: application/json`, `credentials: 'same-origin'` and a 4-second `AbortController` timeout. Non-200 or non-JSON → quiet note `"Family page not found — running standalone advocate"`. `family.name` and `family.agents` (`emoji`/`name`/`role`) render via `textContent` only. Dispute textareas are never read from or written to `family.json`.
4. **Downloads stay local:** generated with `new Blob([text], { type })`, `URL.createObjectURL`, `<a download>` click, and `URL.revokeObjectURL` after 5 s.
5. **Public-court evidence warning** is prominent in UI, brief JSON (`evidence_policy`), `.txt` summary and `SOUL.md`: evidence submitted to a public Kleros Court case becomes publicly readable — hash/redact private material, never upload private medical records, personal data or keys. Peps paperwork disputes show the extra software-only medical boundary and Thailand emergency `1669` note.

## 4 · Routing & CSP (no `src/index.mjs` changes needed)

- `wrangler.jsonc` sets `assets: { directory: "./public", binding: "ASSETS", run_worker_first: true }` with default HTML handling (`auto-trailing-slash`). `public/advocate.html` therefore serves at **`/advocate`** (HTTP 200) via `env.ASSETS.fetch(request)` fallback in `src/index.mjs` — no handler in `src/api-core.mjs`/`agent-door.mjs`/etc. claims `/advocate` (they match `/api/...`, `/f/<slug>/...`, `/.well-known/...`, etc.).
- Because `src/index.mjs` `withSecurity` applies `HTML_CSP` to any response with `content-type: text/html` lacking CSP, `/advocate` automatically gets the house policy:
  - `script-src 'self' ...` → satisfied by single external `/assets/advocate-app.js` (`defer`). Zero inline `<script>`, zero inline event handlers (`onclick=` etc.).
  - `style-src 'self' 'unsafe-inline' ...` → satisfied by inline `<style>` and zero inline `style=` attributes.
  - `connect-src 'self' ...` → satisfied because the only fetch is same-origin `/f/<slug>/family.json`. Zero external connections needed.
  - Blob `<a download>` downloads work under `default-src 'self'` (verified via Playwright `waitForEvent('download')` in Chromium and WebKit against real `wrangler dev` with `run_worker_first` CSP headers).
- `src/shared.mjs` `RESERVED` slugs do not include `'advocate'` — that is fine because `/advocate` is a top-level static asset, not `/f/<slug>/`; a family choosing slug `advocate` would still live at `/f/advocate/`. Main may optionally add `'advocate'` to `RESERVED` for cosmetic namespace tidiness (optional, not required).

## 5 · Exact changes for main session after merge

### 5.1 `package.json` — `build` script (main edits `package.json`)

Current:
```json
"build": "node scripts/build-app.mjs && node scripts/build-kit-glue.mjs && node scripts/build-peps.mjs && node scripts/build-vr-world.mjs"
```
Replace with:
```json
"build": "node scripts/build-app.mjs && node scripts/build-kit-glue.mjs && node scripts/build-peps.mjs && node scripts/build-vr-world.mjs && node scripts/build-advocate.mjs"
```
i.e. append ` && node scripts/build-advocate.mjs` to the existing `scripts.build` string.

### 5.2 Home `public/index.html` — inside `<article id="treasury">` link

Class check performed: in `public/assets/style.css`, `.btn` (line 228) and `.btn.btn-alt` (lines 253–258) are defined, whereas `.btn.secondary` is **not** defined in `style.css` (`.btn.secondary` exists only inside `src/family-page.mjs`'s inline CSS). So use the verified **`btn btn-alt`** class on `public/index.html`.

After line `<p><a class="btn" href="/new" data-i18n="tre.open">Open your family — $12 once</a></p>` (currently line 296), add:
```html
          <p><a class="btn btn-alt" href="/advocate">⚖️ Family Advocate — dispute care</a></p>
```
(Plain text needs no `i18n/` edits — lane intentionally left `i18n/` untouched. If main prefers `class="btn"` primary style, `.btn` is also verified.)

### 5.3 Family page `src/family-page.mjs` — `.links-line` link

In `renderFamilyPage` (`src/family-page.mjs` around lines 469–473), `slug` and `lang` (plus `isZh`, `escapeHtml`) are already in scope. `family-page.mjs` already escapes all interpolations with `escapeHtml` and uses `encodeURIComponent(slug)` in links.

Replace:
```js
<div class="links-line">
<a href="family.json">family.json</a>
<a href=".well-known/ohana.json">.well-known/ohana.json</a>
<a href="/takedown/?slug=${escapeHtml(encodeURIComponent(slug))}">${isZh ? 'ⓘ 举报此页面（要求下架）' : 'ⓘ Report this page (takedown)'}</a>
</div>
```
with:
```js
<div class="links-line">
<a href="family.json">family.json</a>
<a href=".well-known/ohana.json">.well-known/ohana.json</a>
<a href="/advocate?family=${escapeHtml(encodeURIComponent(slug))}">${lang === 'th' ? '⚖️ ตัวแทนครอบครัว · ข้อพิพาท' : lang === 'zh' ? '⚖️ 家庭协调员 · 争议处理' : '⚖️ Family Advocate — dispute help'}</a>
<a href="/takedown/?slug=${escapeHtml(encodeURIComponent(slug))}">${isZh ? 'ⓘ 举报此页面（要求下架）' : 'ⓘ Report this page (takedown)'}</a>
</div>
```
`.links-line a` already has `min-height: 44px` and `overflow-wrap: anywhere` in `family-page.mjs` CSS, and `/advocate` pre-fills public family slug/name from `?family=` without touching dispute inputs.

## 6 · Verification

- Unit + static + bundle suite: `TMPDIR=/workspace/tmp-sprint node --test tests/advocate.test.mjs` (and full `node --test tests/*.test.mjs` — baseline 321 tests all still pass, zero pre-existing test files modified).
- Browser E2E (run by lane before commit): `wrangler dev --local` spawned `detached: true` with `--persist-to` under `/workspace/tmp-sprint` and killed by process group in `finally`, tested in Chromium and WebKit at `390×844` and `1280×800` under real house `HTML_CSP`:
  - 0 page errors, 0 console errors, 0 horizontal overflow at every scroll step;
  - Scenario B default non-conforming → Scenario A conforms, `textContent` checklist rendering, XSS strings (`<img src=x onerror="window.__pwn=1">`) never execute;
  - `EN` → `中文` → `ไทย` switches labels while `#adv-brief-sha` stays byte-identical;
  - all 3 downloads captured and independently SHA-256-verified in Node (`unsigned_only: true` in plan; Gnosis plan has `unsigned_calls: []` while brief downloads succeed);
  - zero `getComputedStyle(el).position === 'fixed'` elements on the page.


## Merge status (merged on `main` by sysadmin)
- `package.json` `build` now runs `node scripts/build-advocate.mjs` once after the original four build steps.
- Home `<article id="treasury">` links `/advocate` via `btn btn-alt`; family pages `.links-line` link `/advocate?family=<slug>` with trilingual labels.
