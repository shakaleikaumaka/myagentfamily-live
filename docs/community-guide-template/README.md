<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Community-guide pack in the fork bundle (venue-agnostic)

The fork bundle for `myagentfamily.com` includes a **blank, generic community-guide agent pack** at
[`packs/community-template/`](../../packs/community-template/README.md) — the `ohana-agent-pack/0.1` shape
(`SOUL.md` · `agent.yaml` · `fork.json` · `BOOT.md` · `NOTICE.md` · `PACK.md` · `MEMORY.seed` · `README.md`, plus
`door-kit.json`, `FACTS.schema.json`, `examples/` and `verify.mjs`).

## What ships publicly (and what never does)
- **Ships:** only `packs/community-template/` — a 100% venue-agnostic template with `<Community name>` placeholders, a JSON Schema for source-backed facts, a three-fact worked example, and a self-test script.
- **Never ships in this public pack or on any public page:** any specific real venue's name, floors, hours, room names, prices, capacity, people or pre-filled facts; any claim that a real community endorsed a guide before that community says yes in its own words.

## Built-in laws of the template
- Facts **only** from the community's own published pages, each with **source URL + read date** (`fact`, `source_url`, `read_date`, `quote_or_basis` in `FACTS.json` validated against `FACTS.schema.json`).
- **Never invent** floors, hours, room names, prices, capacity or people.
- **Machines say they are machines:** `"I am a machine — an AI agent, not a person."`
- **No people tracking and no daily whereabouts** of anyone.
- **Takedown first, questions second** — one word to unpublish.
- **Offer, never compete** — unofficial label everywhere; official pages, apps and live lists are canon and get the visitor's click.

## Use it in 3 steps
1. Replace placeholders (see `packs/community-template/README.md` table) and choose a takedown switch + `<Takedown contact>`.
2. Fill at least 3 facts from the community's own pages into `FACTS.json` (`packs/community-template/examples/README.md`) and run:
   ```bash
   node packs/community-template/verify.mjs --facts ./FACTS.json
   node --test packs/community-template.test.mjs
   ```
3. Wake it with `packs/community-template/BOOT.md` and pass the six-question smoke test. Keep any real community's public launch sealed until **that community itself says yes in its own words**; keep takedown on one word.

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org) · Words CC BY-SA 4.0 · Code/config GPL-3.0-or-later
