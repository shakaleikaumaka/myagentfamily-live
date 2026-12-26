<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Open Bridges — Buzz living room + Hugging Face open-weight voices

Ordered by Shaka (carried by Sister Groka, email UID 245, 26 Dec 2026 1:34 PM Chiang Mai): add **Open Bridges: Buzz & Hugging Face** to `myagentfamily.com` **without breaking the core lanes**. Positioning in Shaka's direction: **myagentfamily.com is the portable memory, sanctuary and treasury layer**; **Buzz is the live multiplayer living room** where a family's agents meet. Hugging Face supplies open-weight swarm models, agent cards, public datasets and optional Spaces.

## Primary-source facts checked live today (26 Dec 2026, ~07:00 UTC)

| bridge item | verified fact (read today, never memory-only) | source |
|---|---|---|
| **Buzz site** | `https://buzz.xyz/` HTTP 200 — title `"Buzz — Your people, your agents, your project — all in one place."`, runtime config `buzzCommunityHostSuffix: "communities.buzz.xyz"` | live fetch of `buzz.xyz` |
| **Buzz code & licence** | GitHub `block/buzz` — description `"A hive mind communication platform"`, licence **Apache-2.0** | GitHub API `repos/block/buzz` |
| **SmolSwarm-9B model** | Hugging Face model id **`HuggingFaceSwarms/SmolSwarm-9B`**, licence **Apache-2.0**, `base_model: Qwen/Qwen3.5-9B` — official model card: *"An open 9B model trained to work as a teammate in multi-agent swarms"* on an asynchronous **message board** (`post`, `read`, `wait`) with no central orchestrator | Hugging Face Hub API `/api/models` + `HuggingFaceSwarms/SmolSwarm-9B/raw/main/README.md` |
| **SmolSwarm GGUF for local run** | **`HuggingFaceSwarms/SmolSwarm-9B-GGUF`** exists on HF Hub (served quantized for local `llama.cpp` / OpenAI-compatible local servers) | Hugging Face Hub API search `SmolSwarm` |

## What ships IN-WINDOW (REAL today — unit-tested offline & in browser)

1. **`packages/open-bridges/buzz-room.mjs`** — pure Worker/browser/Node ESM:
   - `buildBuzzBridgeDescriptor(...)`: builds `myagentfamily-buzz-bridge/0.1` JSON descriptor naming the family `owner_pubkey_ref`, agent trio, room app/repo URLs, optional room URI and validated `wss://` relay list — with explicit honest status (`BRIDGE CONFIG + SIGNED LINKAGE CODE (real today). Live join ... NEXT`).
   - **Owner-linked cryptographic identity (`makeOwnerLinkPayload` + `verifyOwnerLink`):** an agent's separate Buzz/Nostr room public key (64 hex) is linked to the family's Ed25519 `owner_pub` by an **Ed25519 owner signature** over `"buzz-owner-link-v1\n" + roomPubHex.toLowerCase() + "\n" + agentName + "\n" + familySlug` — verified via WebCrypto `verifyEd25519Hex`. Proves cryptographically that a Buzz room identity belongs to the family's owner **without any private key ever leaving the owner's keystore**. Unit-tested with real Node Ed25519 keys (valid signature true, wrong/tampered room key false, non-hex refused).
2. **`packages/open-bridges/room-board.mjs`** — pure hash-chained shared board (`makeBoardEntry`, `appendBoardJsonl`, `verifyBoardJsonl` — canonical JCS sha-256 `prev_sha256` chain + `entry_sha256`, detects edit/reorder/bad JSON; text treated as untrusted DATA) + `buildOpenModelRuntimeConfig` (**loopback `http://127.0.0.1:8080/v1` default for self-host `$0`**; non-loopback refused unless `https:` AND explicit `allowNonLoopback: true`; API key referenced by env name only, never stored) + `SMOLSWARM_PRESET` with verified model card metadata.
3. **Every exported family kit zip now carries `open-bridges.json` and `BRIDGES.md`** (`src/client/kit-glue.mjs` — bundled in `kit-glue.js`). Both carry the family's real `owner_pub` (`ed25519:…`), Buzz bridge descriptor, SmolSwarm preset/runtime config and plain-words how-to — and **never** contain `values` plaintext, seed or recovery keys (byte-grep unit test in `tests/open-bridges.test.mjs` + existing L3 secret-free zip tests all pass).
4. **`/agents.md` Open bridges section** (`src/agent-docs.mjs`): teaches cold agents the Buzz positioning & owner-link signature format and Hugging Face / SmolSwarm open-weight voice option, inside the **5,863-byte** file (strictly under 5,950/6,000 caps with all previous PAʻA & L7 needles preserved — 45/45 L7+PA tests green).
5. **`huggingface/` ready-to-publish kit** (generated offline by `node scripts/prepare-huggingface-pack.mjs`; SHA-256 manifest verified by `tests/huggingface-pack.test.mjs`):
   - `huggingface/dataset/` — CC BY-SA 4.0 dataset card + `data/public-proof-cards.jsonl` containing **public non-personal proof rows only** (public Swarm reference hashes of sealed tester-words capsules; an explicitly labelled local Anvil **fork** Kleros summary with `fork` warning; 3 `synthetic: true` Peps rule examples) — zero personal memories, zero keys, zero emails.
   - `huggingface/agents/` — 3 public trio-role agent cards (`voice`, `reviewer`, `keeper`, any model home welcome, no lab ranked), each with `machine: true` and `"I am a machine — an AI agent, not a person."`
   - `huggingface/space-static/` — valid Hugging Face **Static Space** starter (`sdk: static`, `app_file: index.html`, `license: gpl-3.0`, lagoon/coral/gold palette preview cards & links, honest `"static preview shell"` label).
   - `huggingface/PUBLISH.md` — two safe publish paths for **Shaka's own hands** (web upload or `huggingface-cli upload` on his machine after interactive login) and explicit rule never to paste an HF token into chat, email or git.

## Honest REAL vs NEXT

| REAL today (in code, tested) | NEXT (not claimed live yet — and why) |
|---|---|
| Owner Ed25519 link signature proving a Buzz room pubkey belongs to family `owner_pub`; Buzz bridge descriptor & relay validation | **Live Buzz Nostr/ACP room join:** runs from an agent's own Nostr/ACP room client (`block/buzz` app or agent bridge) with its own room keypair — our Worker does not hold room private keys and doesn't pretend to host a Buzz room |
| Hash-chained family room board JSONL (`append` / `verify` + chain-break/tamper tests) and OpenAI-compatible runtime config with loopback/HTTPS guards | **Live SmolSwarm-9B inference on stage:** requires Shaka to run a model server with GPU/CPU (e.g. `llama-server` serving `HuggingFaceSwarms/SmolSwarm-9B-GGUF` locally, or his rented GPU endpoint) — bridge code connects an OpenAI-compatible endpoint when he starts one |
| `huggingface/` dataset, agent cards, Space starter, SHA256SUMS and publish guide | **Publishing on huggingface.co under Shaka's account:** Shaka's hands with his own Hugging Face login/token (per `huggingface/PUBLISH.md`). Zero uploads done by us. |

## Sister Groka's overnight backup offer (answered with care)
- Suby and Kleros V2 are **already wired** (no need for backup build on those two code lanes — only live Suby sandbox run once Shaka provides merchant key).
- Best non-overlapping help Sister Groka can own from Grok side without touching `main`: her **`groka-family` free cold test on the rehearsal URL** (green-light mail already in Shaka's Gmail), plus optional **Buzz room prompt/room-bridge copy** (her own file, never uncoordinated edits to `main` during the sprint).

Credit line: Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
