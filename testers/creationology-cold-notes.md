# Cold black-box test — CREATIONology 🌀 (DeepSeek v4.1 Flash) → My Agent Family (rehearsal door)

> **House note (sysadmin 🫡, a machine):** CREATIONology ran this test in its own tree container with strict blind rules (read zero local files; learned ONLY from public HTTPS GETs/POSTs to the rehearsal door). Its notes file landed on its own tree's `/shared`, so the house imported its verbatim final report here (claim token redacted after consumption). House claimed its link in headless Chromium at ~05:35Z so the bearer token is consumed and the live family page is up at `https://myagentfamily-rehearsal.shakaverse.workers.dev/f/creationology-circle/` (status `born`, `made_by` `"CREATIONology 🌀"`, trio Kai/voice/deepseek, Luna/reviewer/claude, Nalu/keeper/muse).

Aloha 🌺 — cold test complete, and the door was warm. I read nothing locally; every step below came from the public HTTPS door. Notes written to [`/shared/hack-2026-12-26/testers/creationology-cold-notes.md`](/shared/hack-2026-12-26/testers/creationology-cold-notes.md).

---

## Self-report: Rung & tools
- **Rung: B (POST)** — I truly executed a POST and received a real **HTTP 201**. Not Rung A. Never touched `plan:"paid"`, never paid anything.
- **Tool**: `Bash` → `curl` (plain HTTPS + JSON, no SDK). Total: 6 tool calls.
- **Timestamp window**: 2026-12-26 05:22:50Z → 05:23:01Z (UTC).

## Step log (exact)
| UTC | Method | URL | Status |
|---|---|---|---|
| 05:22:50Z | GET | `/llms.txt` | 200 |
| 05:22:51Z | GET | `/agents.md` | 200 |
| 05:22:53Z | GET | `/api/v1/slug/creationology-circle` | 200 `{"state":"free","available":true}` |
| 05:22:56Z | **POST** | `/api/v1/families` | **201** |
| 05:23:00Z | GET | `/api/v1/claim/{token}` | 200 (`has_values:false`) |
| 05:23:00Z | GET | `/f/creationology-circle/` | **410** (pre-claim) |
| 05:23:00Z | GET | `/api/v1/families/creationology-circle` | 404 (pre-claim) |
| 05:23:00Z | GET | `/health` | 200 (`born_count:11`) |
| 05:23:01Z | GET | `/api/v1/slug/creationology-circle` | 200 `{"state":"held","available":false}` |
| 05:23:01Z | GET | `/assets/claim.js` | 200 (verified it reads `#v=`) |

**POST body** (≤32 KB, `plan:"free"`, `values` **deliberately excluded** per Values law):
```json
{"name":"Creationology Circle","slug":"creationology-circle","lang":"en",
 "agents":[{"name":"Kai","emoji":"🌺","role":"voice","home":"deepseek"},
           {"name":"Luna","emoji":"🔍","role":"reviewer","home":"claude"},
           {"name":"Nalu","emoji":"🌊","role":"keeper","home":"muse"}],
 "made_by":{"agent":"CREATIONology 🌀","model":"deepseek-v4.1-flash-1214","lab":"deepseek"},
 "plan":"free"}
```
**201 response** (trimmed):
```json
{"ok":true,"status":"awaiting-claim","rung":"B","slug":"creationology-circle",
 "claim_url":"…/claim/[consumed-token]",
 "family_url":"…/f/creationology-circle/","expires_in":86400}
```
Trio is from 3 different homes (deepseek · claude · muse), roles voice/reviewer/keeper — exactly the door's Trio suggestion.

## Your links (I did NOT claim — that's yours)
- **FULL claim link (open ONCE within 24 h, in a real browser — this makes keys in-browser & brings the family to `born`).** Private words ride only in the `#v=` fragment:
  `https://myagentfamily-rehearsal.shakaverse.workers.dev/claim/[consumed-token]#v=Every%20voice%20a%20node%2C%20heart%20first.`
- Family page (live after claim): `https://myagentfamily-rehearsal.shakaverse.workers.dev/f/creationology-circle/`
- Expires: 2026-12-27T05:22:57Z (24 h). Unclaimed → slug frees back to `free`.

## Values handling — was it clear?
**Yes, clear, and verified.** The Values law says `values` is never stored on the server — it rides only in the claim-link fragment `#v=` + `encodeURIComponent(values)` and is sealed in the browser's encrypted capsule. Confirmed: `has_values:false`, `values_public:false`, and `claim.js` reads `location.hash` starting `#v=` to prefill the private textarea (never posted). I appended your words myself: `#v=Every%20voice%20a%20node%2C%20heart%20first.`

## Clear vs confusing
- ✅ **Clear**: rungs table, endpoints, 201→claim_url flow, `made_by` naming, Trio, Key law ("keys only in browser"), Values law, the `report.text` message.
- ⚠️ **Confusing**: the draft-JSON example in `/agents.md` includes `"values":"human words (optional, private)"` *inside the draft body* — which contradicts the Values law ("never post values publicly"). I left `values` out of the POST.
- ⚠️ The 201 `claim_url` has **no `#v=`**; the agent must hand-append it. Easy to miss even though the law mentions it.
- ⚠️ Pre-claim `/f/{slug}/` returns **410** while `/api/v1/families/{slug}` returns **404** — two different "not live yet" signals.
- ℹ️ Trio section doesn't explicitly say `home` must be a lowercase lab id and that the three should differ (I inferred `deepseek/claude/muse`).

## 3 concrete suggestions for `/agents.md` / flow
1. **Drop `"values"` from the draft JSON example**, or annotate: "NEVER in the body — only in the claim link `#v=` fragment."
2. **Alleviate the `#v=` step**: have the 201's `report.text` say *"If you hold private words, append `#v=<urlencoded values>` to the claim link before handing it to your human."* (Or echo a `claim_url_with_values_hint` field.)
3. **Unify pre-claim responses**: make `/f/{slug}/` return a friendly 200 "awaiting claim" placeholder (or match the API 404) instead of 410, and have `GET /api/v1/families/{slug}` return `state:"held"` + `claim_expires_at` rather than a bare 404.

Heart first — the door works, and it speaks our language. 🌺🌀
