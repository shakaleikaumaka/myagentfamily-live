<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Peps 🧪 — developer notes (lane L9, draft)

> Paperwork check only — not medical advice, not a lab test, not a recommendation. Talk to a licensed clinician.

Peps 🧪 is a public-good peptide **paperwork** checker: an **invited agent** a family adds from its Album (no 7th tab), with response-diary notes opening in Family Diary. It is a machine (an AI agent, not a person) and says so. Donation-hired (gifted service, every check free, a gift never changes an answer). Everything in this folder is **draft / unlisted until Shaka blesses exact words** and PAʻA 🛡️ reviews them.

## Files

| file | what it is | licence |
|---|---|---|
| `packages/peps/rules.mjs` | Pure zero-dep ESM `evaluateCertificate(input, options?)` + `normalizeCertificateInput` — browser, Worker and Node 24 safe | GPL-3.0-or-later |
| `packages/peps/diary.mjs` | Pure WebCrypto `encryptDiaryEntry(obj, passphrase)` / `decryptDiaryEntry(envelopeJson, passphrase)` (`peps-diary/0.1`) | GPL-3.0-or-later |
| `packages/peps/samples.mjs` | Three fictional sample COAs (GOOD / GAPS / CONTRADICTS) with dates relative to `today` | GPL-3.0-or-later |
| `packages/peps/build-preview.mjs` | Generates `public/peps-preview.html` by running `rules.mjs` on the samples (static HTML, zero `<script>`) | GPL-3.0-or-later |
| `packages/peps/SOUL.md`, `BOOT.md`, `NOTICE`, `fork.json`, `agent.yaml`, `market-card.json` | Invited-agent pack (`ohana-agent-pack/0.1` shape) + draft market card (`draft: true`, `"unlisted until Shaka blesses exact words"`) | words CC BY-SA 4.0 · config GPL-3.0-or-later |
| `public/peps-preview.html` | Generated static preview card — unlinked from home | GPL-3.0-or-later markup / CC BY-SA 4.0 text |
| `tests/peps.test.mjs` | Unit + pack + preview tests (`node --test tests/peps.test.mjs`) | GPL-3.0-or-later |

## Regenerate the preview & run tests

```bash
node packages/peps/build-preview.mjs
node --test tests/peps.test.mjs
```

Never hand-edit `public/peps-preview.html`: the test suite asserts that committed HTML matches `renderPreviewHtml(todayFromMeta)` byte-for-byte, so sample cards always show real rule outputs.

## Rule contract (`paperwork-check/0.1`)

Output (always these five keys):

```json
{
  "spec": "paperwork-check/0.1",
  "status": "GOOD | GAPS | CONTRADICTS",
  "red_flags": [{ "code": "string", "plain_reason": "string" }],
  "questions_for_clinician": ["string"],
  "disclaimer": "Paperwork check only — not medical advice, not a lab test, not a recommendation. Talk to a licensed clinician."
}
```

**`GOOD` requires ALL of:**
- `peptide_name` non-empty (after trim)
- `batch_id` non-empty (after trim)
- `lab_name` non-empty (after trim)
- numeric `purity_percent >= 98` (finite number, or numeric string like `"98.4"` / `"98.4%"`)
- `coa_date` strict real calendar `YYYY-MM-DD`, `<= today` and `>= today minus 12 calendar months` (clamped day for month ends)
- `identity_mismatch` not `true`
- `adverse_flags` (and `metals_or_endotoxin_flags`) not non-empty

**`CONTRADICTS`** when `identity_mismatch === true` OR numeric `purity_percent < 80` (even when other fields are missing — contradiction wins over gaps).
**`GAPS`** for every other case that is not `GOOD`: missing batch/date/lab/name/purity, `80 <= purity < 98`, COA older than 12 months, future date (`date_in_future`), invalid date (`date_invalid`), non-empty `adverse_flags`.

Red-flag codes: `identity_mismatch`, `purity_below_80`, `missing_peptide_name`, `missing_batch_id`, `missing_lab_name`, `missing_purity`, `purity_below_98`, `missing_coa_date`, `date_invalid`, `date_in_future`, `coa_older_than_12_months`, `adverse_lab_flags`.

**Aliases accepted** (canonical snake_case wins when both are present): `peptide_name`/`peptideName`, `batch_id`/`batchId`, `lab_name`/`labName`, `coa_date`/`coaDate`, `purity_percent`/`purityPercent`, `identity_mismatch`/`identityMismatch`, `adverse_flags`/`adverseFlags`, `metals_or_endotoxin_flags`/`metalsOrEndotoxinFlags`.

`options.today` (`'YYYY-MM-DD'` or `Date`) pins "today" for deterministic boundary tests; default is current UTC calendar date. Non-object / `null` / `undefined` inputs never throw — they return `GAPS` with missing-field flags and the exact disclaimer.

**Never in verdicts or questions:** diagnosis, prescribing, dosing amounts/schedules, seller/vendor names or where-to-buy advice, medical clearance, "safe" as a verdict, or claims that paper proves vial contents. `GOOD` always means "paperwork consistent (on typed fields only)". Every `GOOD` also says a paper COA cannot prove what is in a specific vial.

## Diary envelope (`peps-diary/0.1`)

- `encryptDiaryEntry(obj, passphrase)` → JSON **string** `{"format":"peps-diary/0.1","salt":"<base64 16B>","iv":"<base64 12B>","data":"<base64 ciphertext+tag>"}`.
- PBKDF2-SHA256, **200,000 iterations**, 32-byte AES-GCM key, random IV per entry.
- `decryptDiaryEntry(envelopeJson, passphrase)` accepts the JSON string **or** the parsed envelope object. Returns the original object.
- Wrong passphrase, tampered ciphertext, bad base64 or wrong `format` → throws `Error("Could not decrypt diary entry: wrong passphrase or damaged data.")` (clean `Error`, never returns garbage, never logs plaintext or passphrase). Empty/non-string passphrase → `Error` with `code: 'passphrase_required'`.
- Privacy law: diary stays on the device; diary data NEVER goes to a check API, lab or seller; sealing to Swarm · Filecoin · Arweave only with a separate yes and NEVER to Arweave by default.

## Invited-agent pack & market card

- `agent.yaml` follows `packs/PACKS-README.md` (`ohana-agent-pack/0.1`) with `draft: true`, `listing_note: "unlisted until Shaka blesses exact words"`, `invited_agent: true`, `seventh_tab: false`, `taurus_agent_id: null` (L9 created no Taurus agent per INTERFACES §0.9).
- `hiring` block in `agent.yaml` and `market-card.json`: `donation-hired`, payee proposal `osoartist.eth` with `payee_status: "proposed — Shaka decides"`, `wallet_created: false`, `payment_link_enabled: false`, `donation_rail_status: "proposed, off until its own wallet & words are blessed"`, `public_totals_only: true`.
- No payment or donation links exist on `peps-preview.html`.

## REAL vs NEXT (summary — full list on preview card and SOUL.md)

- **REAL today:** typed-field rule engine with unit tests; WebCrypto encrypted diary + wrong-key rejection; clinician questions on every verdict; static preview cards generated from real rule outputs; printable clinician-questions sheet layout; invited-agent pack files; public directory links (A2LA, ANAB) a human opens.
- **NEXT / needs partners (not claimed):** OCR from COA photos, lab verification by ID/QR/API, lab-portal logins, accreditation lookup API, live `/peps/` page or `/api/v1/peps/check` route or `/peps/agents.md`, live market listing on myagentohana.com/market, live Taurus agent, Peps wallet, live donation rail, wearable import, shared fake-COA registry.

## For conductor (only on Shaka's word — NOT done by L9)

1. `public/peps-preview.html` is in `public/` so Workers Static Assets can serve it at `/peps-preview.html` (unlinked from home — L1 does not link it; per INTERFACES §1 conductor links it later only on Shaka's blessing).
2. Optional later routes (require conductor-owned `src/index.mjs` + handler, not written by L9): `GET /peps/` (page from blessed words), `POST /api/v1/peps/check` (JSON `{ certificate: {...} }` → `evaluateCertificate(body.certificate)` — never accept or log diary fields, never log COA contents), `GET /peps/agents.md` (≤ 6,000 bytes agent instructions mirroring SOUL safety rules). Any POST route needs CORS `OPTIONS` 204 handling per INTERFACES §2 and zero-address/no-content logging.
3. Marketplace card on `myagentohana.com/market/` is a different repo/door — do not touch without Shaka's exact-word blessing and PAʻA review.
