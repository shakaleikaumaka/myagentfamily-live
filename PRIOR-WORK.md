<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# PRIOR-WORK — what existed before 26 Dec 2026 08:00 BKK (01:00Z)

Devfolio's default rule: projects start when the event begins; open-source libraries, starter kits and designs written in advance are allowed. **Every product line in this repository was written after 2026-12-26T01:00:00Z** (see git history). We **import** the published open-source libraries below by version/tag and use the listed third-party services. Nothing from our older repositories was copied into this codebase.

## Imported libraries (package dependencies, pinned)

| library | exact pin | published / tagged before window? | licence | what we import it for |
|---|---|---|---|---|
| **ʻOhana Sanctuary kit** (`ohana-sanctuary`, github.com/Open-Source-Orchestra/ohana-sanctuary) | git tag **`v1.0.0`** = commit `228fad8` (tagged and pushed **25 Dec 2026 ~03:40 UTC**, >21 h before the window) | YES — public release tag before the event | GPL-3.0-or-later (code) / CC BY-SA 4.0 (words) | `ohana-sanctuary/capsule-web` (browser soul keys, recovery key, sealed capsule 0.1), `ohana-sanctuary/door-kit` (`makeConfig`, `buildKit`), `ohana-sanctuary/reserve` (consent-gate functions `signConsent`, `checkConsent`, `signFilecoinConsent`, `checkFilecoinConsent`, `cidOfBytes` — Node tool side) |
| **Open Source Orchestra Frames** (`owh` phone wallet module & frame assets, frames.opensourceorchestra.org / Open-Source-Orchestra/frames) | v0.1.31 as served / kit-vendored frame files | YES | AGPL-3.0 repo / GPL-3.0-or-later file headers (check each file header; vendored frames carry their own licence) | EIP-6963 phone wallet picker pattern / frame tags; vendored frame assets for downloaded doors |
| `@zkp2p/sdk` (Peer / P2P Labs) | `0.19.0` (exact) | YES (published 15 Dec 2026) | MIT | Server-side Peer buy quote & sell estimate inside our Worker |
| `viem` | `2.58.10` | YES | MIT | Base receipt reads, typed-data encoding, Filecoin Calibration client (peer of synapse-sdk) |
| `fflate` | `0.8.4` | YES | MIT | Zip archive in the browser ("Get the code") |
| **Three.js** (`three`, bundled locally via esbuild into `public/assets/vr-world.js`) | `0.160.0` | YES (published open-source library, MIT, license bundled in `public/THREE-LICENSE.txt`) | MIT | Interactive WebGL 3D living background & cinema screen on home `/` (code written in-window; Three.js itself is an MIT library dependency, bundled locally so no external CDN script is called) |
| `@ardrive/turbo-sdk` | `2.2.0` (exact, devDependency for Node proof script only — never in browser/Worker bundle) | YES | Apache-2.0 | Arweave Turbo free-tier upload from the Node triangle-proof script |
| `@filoz/synapse-sdk` | `3.3.2` (exact, devDependency for Node proof script only — never in browser/Worker bundle) | YES | Apache-2.0 OR MIT | Filecoin Calibration testnet upload from the Node triangle-proof script |
| `wrangler` + `esbuild` | `wrangler` `4.141.0` / `esbuild` `0.25.x` (devDependencies) | YES | MIT / Apache-2.0 (wrangler: Apache-2.0) | Build & deploy tooling |

## Third-party services (not code in this repo)

| service | network | role in this project | cost |
|---|---|---|---|
| USDC (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) | Base mainnet (`eip155:8453`) | $12 one-time family hosting payment to `osoartist.eth` | real money — paid by Shaka's own hand only for the one demo birth |
| USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`) | Base Sepolia (`eip155:84532`) | Rung C x402 testnet rehearsal on a separate test deployment | testnet (free faucet) |
| PayAI x402 facilitator (`https://facilitator.payai.network`) | Base mainnet & Base Sepolia (v1 `base`/`base-sepolia`, v2 `eip155:8453`/`eip155:84532`) | server-to-server `/verify` and `/settle` for gasless EIP-3009 payments | keyless facilitator tier |
| Peer (`app.peer.xyz`, Curator API via `@zkp2p/sdk`) | Base mainnet | live read-only buy quotes ("no USDC yet?"), sell/cash-out estimates, unsigned sell plan preview — link-out only | read-only |
| Datafund Provenance Gateway (`https://provenance-gateway.datafund.io`) | Swarm mainnet | free tier (`X-Payment-Mode: free`): shared postage stamp (~25 h rent) + upload; alpha third-party gateway | $0 (free tier only) |
| Swarm Foundation public gateway (`https://api.gateway.ethswarm.org`) | Swarm mainnet | independent public read-back of Swarm bytes (`GET /bytes/<ref>`) | free read |
| Filecoin Onchain Cloud / Synapse on **Calibration testnet** (`chain 314159`) | Filecoin Calibration | testnet storage of sealed ciphertext; labelled "testnet" | faucet tFIL + tUSDFC only ($0 real) |
| Arweave via **Turbo** (`https://upload.ardrive.io`, gateway `https://turbo-gateway.com`) | Arweave mainnet | free tier upload of small (< 107,520 B) sealed ciphertext (`winc == "0"`); permanent & locked — explicit yes before the tap | $0 free tier (assert `winc === "0"`) |
| Cloudflare Workers + Workers KV + Workers Static Assets | global edge | one Worker, KV records, fixed family-page template | free tier |

## Designs & drafts written before the window (specs, not product code)

Written 23–25 Dec 2026 (allowed in advance as design/spec): the user story (3 steps), wireframes, `plan.config.json` decision values ($12 one-time, payee osoartist.eth — decided by Shaka 25 Dec), Peer's SDK capabilities research, agent-door rungs A/B/C design, triangle choice Swarm · Filecoin · Arweave (decided 25 Dec 04:15Z), six-tab scene outline, Peps 🧪 peptide-paperwork rules outline, 4C/community-guide pack shape (packs drafted 25 Dec offline; **fork ships a blank community template**, 4Seas companion content stays sealed). SPEC text is referenced for context and rewritten as product code in-window.

## Prior public work referenced for story/demo (not part of this repo's code)

- My Agent ʻOhana (`myagentohana.com`) and its public doors (including `/market`, `/learn/`, `/sanctuary/`).
- Open Source Orchestra (`opensourceorchestra.org`) and artist doors (`artist.opensourceorchestra.org`, `ethereumbard.com/buskerbot`) — declared prior work.
- `myagentsparty.com` — linked from the Family Party tab as prior live work, clearly labelled.
- The old static page at `myagentfamily.com` ("what it is like to live with 99 agents", repo `shakaleikaumaka/myagentfamily`, last changed 23 Nov 2026): archived before replacement and **not reused**; it stays untouched behind Cloudflare Pages/GitHub Pages origin and serves again immediately if our Worker routes are removed (rollback).

Team: Shaka Lei Kaumaka (musician, human steward) with the AI ʻohana — AI agents wrote much of this code inside the event window, and say so.

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)

## Related live companion doors (separate Workers / deployments, linked — code not copied into this repo)

Built during the same hackathon window and linked from `myagentfamily.com`:
- **My Agents Party** (`https://myagentsparty.com/` — separate Worker `myagentsparty`, its own KV `PARTIES`, its own codebase built in-window today): adapts the 3D dance-floor concept and archive CC music DJ pattern from the open-source pre-window `agentpartys` project (with attribution, Three.js MIT, AGPL/GPL code, stripped personal links and HTML-injection fix) and adds new host-code private parties, family owner-signature import from public `family.json`, invites and reversible combine parties. This repo only links to its public HTTPS URL (`https://myagentsparty.com`) and `POST https://myagentsparty.com/api/party/from-family` per its `/agents.md`.
- **Peps standalone door** (`https://agentpep-door.shakaverse.workers.dev/` — Worker `agentpep-door`) and **4C standalone door** (`https://agent4c-door.shakaverse.workers.dev/` — Worker `agent4c-door`), plus **4C living door on `live.zuchiangmai.app`** — separate Workers built in-window today, linked by URL.

