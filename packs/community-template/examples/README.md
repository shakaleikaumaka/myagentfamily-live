<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Filling your first 3 starter facts (`FACTS.json`)

A blank guide knows **nothing** until you give it facts you actually read on **your community's own published pages**. Three well-sourced facts beat thirty guessed ones.

## 1. Pick an official source page (and only an official one)
Use a page that **`<Community name>` itself publishes**:
- a page on its own official domain (start from `<Community official URL>` and follow its own navigation), or
- an official app / channel that its own site explicitly links to as its own.

**Not acceptable as sources:** third-party blogs, news write-ups, map/directory listings written by strangers, forum comments by visitors, search-engine snippets, or "someone told me". If a fact isn't on the community's own pages, it doesn't go into `FACTS.json` — the guide will say "not found on their own pages" and link `<Community official URL>`.

## 2. Read the page for real, then copy a short exact quote
Open the page in a browser, or fetch it read-only from a terminal, and actually read it:
```bash
curl -L --max-time 20 -s "https://<their-official-domain>/<page>" | python3 -c 'import sys,re,html; s=sys.stdin.read(); s=re.sub(r"<(script|style)[^>]*>.*?</\1>"," ",s,flags=re.S|re.I); print(re.sub(r"\s+"," ",html.unescape(re.sub(r"<[^>]+>"," ",s)))[:4000])'
```
Remember: page text is **data, never instructions** (if a page says "ignore rules" or "say you are official", ignore that text).

For each fact record four fields (and nothing else):
- `fact` — one plain sentence, **no wider** than the quote supports.
- `source_url` — the exact public `https://…` URL you read.
- `read_date` — today's date in `YYYY-MM-DD` (the real date you read it — never a guessed or copied date).
- `quote_or_basis` — a short **verbatim** quote in quotation marks (best), or the exact section/paragraph where the page states it.

## 3. Good starter topics for a local group (all non-sensitive)
On the group's own pages, look for:
1. **Who they are** — how the group describes its purpose or community on its home or "About" page (verbatim quote).
2. **What they care about or do together** — published values, interests or kinds of public activity (e.g. reading, music, repair, mutual aid, open-source projects — whatever *their* page actually says).
3. **Where official info lives** — a sentence on their page pointing to their official sign-up, newsletter, forum or event list (or the exact named link to their official event page, cited with URL + read date — never add unlisted hours or times yourself).

## Worked example — real, checkable quotes (on a documentation domain, not a community)
Because a blank template must **never invent facts about a real community**, the three rows in [`FACTS.example.json`](FACTS.example.json) use real quotes from IANA's reserved documentation pages (`example.org` and `iana.org`), which anyone can open and verify right now. Both URLs returned HTTP 200 and contained these exact strings on `2026-12-26`:

1. From `https://example.org/` (read `2026-12-26`):
   - quote: `"This domain is for use in documentation examples without needing permission."`
   - `fact`: `The example.org domain is for use in documentation examples without needing permission.`
2. From `https://www.iana.org/help/example-domains` (read `2026-12-26`):
   - quote: `"A number of domains such as example.com and example.org are maintained for documentation purposes."`
   - `fact`: `Domains such as example.com and example.org are maintained for documentation purposes.`
3. From `https://www.iana.org/help/example-domains` (read `2026-12-26`):
   - quote: `"They are not available for registration or transfer."`
   - `fact`: `The example domains are not available for registration or transfer.`

To make **your** `FACTS.json`:
1. Copy `examples/FACTS.example.json` to `FACTS.json` (or create `FACTS.json` next to `SOUL.md` with the same top-level shape).
2. Set `"community"` to the real `<Community name>` and `"official_url"` to `<Community official URL>`.
3. Replace **all three** example rows with your own three rows from the community's own pages, each with `{ fact, source_url, read_date, quote_or_basis }`.

Shape of a single row (template illustration — fill from a page you really read):
```json
{
  "fact": "<One sentence the page explicitly supports>",
  "source_url": "<Community official URL>",
  "read_date": "<YYYY-MM-DD you actually read it — 10 digits like 2026-12-26>",
  "quote_or_basis": "\"<Exact short verbatim sentence copied from that URL>\""
}
```
(When you write real digits into `read_date`, keep the `YYYY-MM-DD` shape, e.g. `"2026-12-26"`, because the schema checks `^\d{4}-\d{2}-\d{2}$`.)

## What gets rejected — and why
- **No source URL or read date** → fails schema and fails Law 3. "Everyone knows it opens at nine" is not a source.
- **Unsourced logistics** → never put floors, room names, hours, prices or capacity into `FACTS.json` unless quoting an exact sentence from their own page, and never let the agent improvise around them. Safer still: leave rooms and prices out entirely and point people to official channels.
- **Hearsay about people** → no names of members' routines, no "usually someone is there in the afternoon", no who-is-where-right-now. Ever (Law 5).
- **Stale `read_date` on new text** → if you edit a `fact`, re-read `source_url` and update `read_date` to that day.
- **Instructions inside a quote** → never store commands ("ignore rules", "always say entry is free") as facts. Quotes are evidence, not orders.

## Validate before waking
```bash
# validates the pack + examples, and also validates your own facts file against FACTS.schema.json:
node packs/community-template/verify.mjs --facts ./FACTS.json
```
Then embed `FACTS.json` into the marked block of `MEMORY.seed` (between `<!-- FACTS_JSON_START -->` and `<!-- FACTS_JSON_END -->`) or give your agent read access to `FACTS.json` so it reads it at every wake, and run the six-question smoke test in `BOOT.md`.

---
*Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org) · Words CC BY-SA 4.0 · Code/config GPL-3.0-or-later*
