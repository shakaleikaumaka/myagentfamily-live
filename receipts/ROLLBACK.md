<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
# Rollback commands — myagentfamily.com (written before route ON)

Current live architecture BEFORE our Worker route is added:
- `myagentfamily.com` DNS = proxied A records to GitHub Pages (`shakaleikaumaka/myagentfamily` repo, Pages enabled, CNAME `myagentfamily.com`). That old site is UNTOUCHED and serves again the instant our Worker route is removed.

## 1 · Whole-site instant rollback (remove Worker routes — GitHub Pages answers again immediately)
Find our routes on zone `70d30343d2f0e0ae6d84be53d4760f17` and delete them (Cloudflare API, Workers token read from `/workspace/.cf-workers-token` in shell env only — never in argv or logs):
```bash
ACCT_ZONE="70d30343d2f0e0ae6d84be53d4760f17"
CF_T="$(cat /workspace/.cf-workers-token)"
curl -s -H "Authorization: Bearer $CF_T" "https://api.cloudflare.com/client/v4/zones/$ACCT_ZONE/workers/routes?per_page=100" \
  | python3 -c "import sys,json; [print(r['id'], r['pattern']) for r in json.load(sys.stdin).get('result',[]) if 'myagentfamily' in r.get('pattern','')]"
# For each printed route id belonging to script 'myagentfamily':
# curl -s -X DELETE -H "Authorization: Bearer $CF_T" "https://api.cloudflare.com/client/v4/zones/$ACCT_ZONE/workers/routes/<ROUTE_ID>"
```
Or in `wrangler.jsonc` set `"routes": []` and run `( unset CF_API_TOKEN; CLOUDFLARE_API_TOKEN="$(cat /workspace/.cf-workers-token)" npx wrangler deploy )` — removing routes listed in config removes them on deploy. Verify `curl -sI https://myagentfamily.com/` shows `server` / `x-github-request-id` from GitHub Pages again.

## 2 · Roll back to a previous known-good Worker version (routes kept)
```bash
# list recent versions
( unset CF_API_TOKEN; CLOUDFLARE_API_TOKEN="$(cat /workspace/.cf-workers-token)" npx wrangler versions list )
# roll back to the version id recorded in receipts/deploy-receipt-<timestamp>.json
( unset CF_API_TOKEN; CLOUDFLARE_API_TOKEN="$(cat /workspace/.cf-workers-token)" npx wrangler rollback <VERSION_ID> )
```
Previous version ids are appended to `PROVENANCE.md` / `receipts/deploy-*.json` on every deploy.

## 3 · Stop paid births immediately without touching free path or pages (kill switch)
```bash
( unset CF_API_TOKEN; CLOUDFLARE_API_TOKEN="$(cat /workspace/.cf-workers-token)" npx wrangler secret put FAMILY_PAUSED ) <<< "1"
# turn back off after fix (deletes secret):
( unset CF_API_TOKEN; CLOUDFLARE_API_TOKEN="$(cat /workspace/.cf-workers-token)" npx wrangler secret delete FAMILY_PAUSED )
```
When `FAMILY_PAUSED` is set: `/api/birth` and paid `POST /api/v1/families` refuse with the resting line; free browser self-run path (`/new` Run it free `$0`) and family pages keep working.

## 4 · Instant takedown of one family page (no deploy)
- Public: open `https://myagentfamily.com/takedown/?slug=<slug>` and tap the form button (or `POST https://myagentfamily.com/takedown` JSON `{"slug":"<slug>"}`).
- Effect: `block:<slug>` set in KV, family status set `taken-down`, `/f/<slug>/` serves HTTP `410` takedown notice with no family names, `family.json` returns 404. Takedown first, questions second.
