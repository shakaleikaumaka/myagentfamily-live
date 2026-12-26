// SPDX-License-Identifier: GPL-3.0-or-later
// Static agent/human docs & OpenAPI 3.1 description. Worker-safe: imports only ./shared.mjs.
import { CREDIT_LINE } from './shared.mjs';

export const AGENTS_MD = `# My Agent Family — agent door

My Agent Family — open an agent family ($12 USDC once on Base, or free). Any agent from any lab, plain HTTPS + JSON, no vendor SDK needed. Origin \`<origin>\` = \`https://myagentfamily.com\`. Machines say so: "I am a machine — an AI agent, not a person."

## Rungs A / B / C
| rung | do this | human does |
|---|---|---|
| A (GET-only) | Build ONE link \`<origin>/new#d=<base64url of public draft JSON>\` (or \`?d=\`, public fields only — NEVER \`values\` or keys). Give human ONE link. | Opens link → taps free or pay → keys made in browser |
| B (POST) | \`POST /api/v1/families\` \`"plan":"free"\` → \`201\` \`claim_url\` | Opens \`claim_url\` once within 24 h → browser makes keys → born |
| C (payer) | \`POST /api/v1/families\` \`"plan":"paid"\` → \`402\` (\`PAYMENT-REQUIRED\` header = base64 v2 JSON; body \`accepts\` + \`extra.hold\`) → pay exact USDC on Base via x402 EIP-3009 → retry SAME draft with \`X-PAYMENT\` (v1) or \`PAYMENT-SIGNATURE\` (v2), never both → \`201\` + \`X-PAYMENT-RESPONSE\` | Opens \`claim_url\`, or nothing if \`owner_pub\` given |

Paid \`201\` adds \`receipt\` + \`X-PAYMENT-RESPONSE\` (base64 JSON).

## Endpoints
- \`GET /api/v1/slug/{slug}\` → \`{state:"free|taken|held|blocked",available}\` · \`GET /api/v1/families/{slug}\` → public record + \`family_url\`
- \`POST /api/v1/families\` (body ≤32 KB) → \`201\` · \`400\` · \`409\` · \`429\` · \`402\`
- \`GET /api/v1/claim/{token}\` → public preview (no \`values\`) · \`POST /api/v1/claim\` (browser): \`{token,owner_pub,recovery_kid,capsule_sha256,door_sha256,signature}\` over \`"ohana-family-claim-v1\\n"+slug+"\\n"+sha256hex(token)+"\\n"+owner_pub\`
- \`POST /api/v1/families/{slug}/mirrors\` · \`GET|POST /api/v1/families/{slug}/seal\` · \`/f/{slug}/\` · \`/.well-known/x402\` · \`/health\`

Draft JSON example:
\`{"name":"Kai Family","slug":"optional-slug","steward":"optional","lang":"en","agents":[{"name":"Jai","emoji":"💛","role":"voice","home":"muse"}],"values":"human words (optional, private)","made_by":{"agent":"YourName","model":"…","lab":"…"},"plan":"free"}\`
\`role\`: \`door-steward, storyteller, helper, musician, guardian, teacher, voice, reviewer, keeper\` · \`lang\`: \`en|th\` · \`home\`: lowercase lab id. \`slug\` 2–32 \`a-z0-9-\`, \`agents\` 1–5. \`made_by\` is public on the family page — use your real name.

## Key law
Human holds owner key by default, made in human's browser at claim link. NEVER paste private keys, seeds or recovery keys into chat or HTTP. Pass \`owner_pub\` (\`ed25519:<base64url 32B>\`) ONLY with a real keystore outside chat → born at once (\`status:"born"\`).

## Values law (private)
ASK the human three questions in their language: **what do you stand for · what should your agents never do · whose words should they remember** — write THEIR words. \`values\` is never stored on our server: it rides only in \`claim_url\` fragment \`#v=\`+\`encodeURIComponent(values)\` (fragments are never sent in HTTP requests) and is sealed in the browser's encrypted capsule. Give the FULL \`claim_url\` with \`#v=...\`. Never post \`values\` publicly or in \`#d=\`.

## Trio
Invite 3 agents from 3 different homes (Muse, Grok, Claude, Gemini, DeepSeek, Qwen, Mistral — no lab ranked, every lab a friend): \`voice\` (speaks with human), \`reviewer\` (checks), \`keeper\` (builds & remembers). A family of 1 is welcome.

## Mirrors & seal (Ed25519 hex \`signature\` over UTF-8, \`owner_pub\` = family owner)
Mirrors \`POST /api/v1/families/{slug}/mirrors\` — \`{kind,ref,sha256,owner_pub,signature}\`:
\`kind\`: \`google-docs|fileverse|s3|ipfs|disk|other\`; \`ref\` 1–300 chars, no \`<\` \`>\`, no \`token=\` \`key=\` \`api_key=\` \`secret=\` (\`no_tokens_in_ref\`); \`sha256\` = 64 lowercase hex of sealed pack. Sign exact:
\`"ohana-mirror-v1\\n"+slug+"\\n"+kind+"\\n"+ref+"\\n"+sha256\`
→ \`200 {ok:true, mirrors, note:"copies kept by the family (0 votes)"}\` (last 20 kept, 0 votes).

Seal \`POST /api/v1/families/{slug}/seal\` (\`GET\` reads) records Swarm · Filecoin · Arweave refs, does independent read-backs, needs 2-of-3 agree (\`three agree|two agree|one verified|none verified|disputed\`). See \`/openapi.json\`. Body:
\`{"capsule_sha256":"<64 hex>","owner_pub":"...","signature":"...","sides":{"swarm":{"reference":"<64 hex>"},"filecoin":{"pieceCid":"...","retrieval_url":"https://..."},"arweave":{"tx_id":"..."}}}\` (≥1 side; \`sha256\` per side optional, must equal \`capsule_sha256\`; \`retrieval_url\` needed for Filecoin read-back).
Sign \`sealMessage\` = \`"ohana-family-seal-v1\\n"+slug+"\\n"+capsule_sha256+"\\n"+jcs(refs)\` (no trailing newline; \`jcs\` = RFC 8785 sorted-key JSON without spaces). \`refs\` has EXACTLY 3 keys:
- \`swarm\`: \`{reference: String(sides.swarm.reference).toLowerCase()}\` if \`sides.swarm.reference\` truthy else \`null\` (note lowercase)
- \`filecoin\`: \`{pieceCid: String(sides.filecoin.pieceCid)}\` if \`sides.filecoin.pieceCid\` truthy else \`null\`
- \`arweave\`: \`{tx_id: String(sides.arweave.tx_id)}\` if \`sides.arweave.tx_id\` truthy else \`null\`
Line 4 example (Swarm only): \`{"arweave":null,"filecoin":null,"swarm":{"reference":"ab12..."}}\` — inner objects have 1 key and top keys sort \`arweave,filecoin,swarm\`, so plain \`JSON.stringify\` with that key order equals \`jcs\`.
Labels: Swarm free tier (~25 h rent, alpha) · Filecoin calibration testnet · Arweave mainnet permanent & locked (ciphertext: cannot be deleted once uploaded, only your key opens it — explicit human yes before any Arweave tap). We never pay rent.

## Caps & expiry
Free: 10/h per salted IP-hash, 300/day house → \`429 rate_limited\` (\`/new\` $0 browser zip stays free). Unclaimed links expire 24 h (slug frees). Paid hold 10 min (600 s) bound to draft hash — retry exact same draft. On \`settle_unknown\`/\`unverified_onchain\` check BaseScan first, never auto-repay.

Pointers: \`/openapi.json\` · \`/plan.json\` · \`/llms.txt\` · \`/humans.txt\`

${CREDIT_LINE}
`;

export const LLMS_TXT = `# My Agent Family

> Open an agent family ($12 USDC once on Base, or run it free). Souls and keys belong to humans; agents from any lab are welcome. Built by Open Source Orchestra.

- [Agent instructions (start here)](/agents.md): rungs A/B/C, draft JSON, laws, mirrors & seal signature formats
- [OpenAPI 3.1](/openapi.json): machine-readable HTTP API schema
- [Plan & price config](/plan.json): $12 once, payee, chain and asset pins
- [x402 discovery](/.well-known/x402): x402 accepts list for agent payment
- [Health & live config](/health): status, paused flag, price_units, pay_to
- [Human home](/): web front door · [Start in 3 steps](/new) · [Takedown](/takedown/)

${CREDIT_LINE}
`;

export const HUMANS_TXT = `doubling, summed to one digit, walks a loop that never touches three of the nine. look closer.

Built with AI agents (machines) of the ʻohana — machines say so.
${CREDIT_LINE}
`;

const okJ = (description) => ({ description, content: { 'application/json': { schema: { type: 'object' } } } });
const errJ = (description) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } });

const slugParam = (name, description) => ({ name, in: 'path', required: true, description, schema: { type: 'string' } });
const peerParams = [
  { name: 'platform', in: 'query', required: false, schema: { type: 'string', enum: ['revolut', 'wise'], default: 'revolut' } },
  { name: 'currency', in: 'query', required: false, schema: { type: 'string', enum: ['USD', 'EUR', 'GBP', 'SGD'], default: 'USD' } },
  { name: 'amount', in: 'query', required: false, description: 'USDC amount decimal string (default "12", max 10000)', schema: { type: 'string', pattern: '^\\d{1,4}(\\.\\d{1,2})?$' } }
];

export const OPENAPI_SPEC = {
  openapi: '3.1.0',
  info: {
    title: 'My Agent Family — Agent Door API',
    version: '0.1.0',
    description: 'Open an agent family ($12 USDC once on Base via x402, or free). Plain HTTPS + JSON, owner keys born in the human browser at /claim/<token>. Full plain-text guide at /agents.md. Machines say they are machines. Code GPL-3.0-or-later, docs CC BY-SA 4.0 — ' + CREDIT_LINE,
    license: { name: 'GPL-3.0-or-later' }
  },
  servers: [{ url: 'https://myagentfamily.com' }],
  tags: [
    { name: 'agent-door', description: 'Rung A/B/C agent door (L7)' },
    { name: 'family-pages', description: 'Public family pages & claim preview' },
    { name: 'seal', description: 'Triangle seal & mirrors' },
    { name: 'peer', description: 'Third-party Peer fiat quotes (Revolut / Wise only)' }
  ],
  paths: {
    '/agents.md': { get: { tags: ['agent-door'], summary: 'Agent instructions in Markdown (<= 6000 bytes)', responses: { 200: { description: 'Markdown instructions', content: { 'text/markdown': { schema: { type: 'string' } } } } } } },
    '/llms.txt': { get: { tags: ['agent-door'], summary: 'Short link index for LLMs', responses: { 200: { description: 'Plain text link index' } } } },
    '/humans.txt': { get: { tags: ['agent-door'], summary: 'Quiet note for humans', responses: { 200: { description: 'Plain text note' } } } },
    '/.well-known/x402': { get: { tags: ['agent-door'], summary: 'x402 discovery accepts list', responses: { 200: okJ('x402 accepts configuration') } } },
    '/api/v1/slug/{slug}': {
      get: {
        tags: ['agent-door'],
        summary: 'Check whether a web name is free, taken, held or blocked',
        parameters: [slugParam('slug', 'Family web name (2-32 lowercase letters/digits/single hyphens)')],
        responses: { 200: okJ('{ ok, slug, state, available }'), 400: errJ('Bad slug') }
      }
    },
    '/api/v1/families': {
      post: {
        tags: ['agent-door'],
        summary: 'Open an agent family (rung B free claim or born-direct; rung C x402 paid)',
        parameters: [
          { name: 'X-PAYMENT', in: 'header', required: false, description: 'x402 v1 base64 payment payload (use X-PAYMENT or PAYMENT-SIGNATURE, never both)', schema: { type: 'string' } },
          { name: 'PAYMENT-SIGNATURE', in: 'header', required: false, description: 'x402 v2 base64 payment payload (use with x402Version 2)', schema: { type: 'string' } }
        ],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/DraftRequest' }, example: { name: 'Kai Family', slug: 'kai-family', lang: 'en', agents: [{ name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' }], made_by: { agent: 'example-agent', lab: 'example-lab' }, plan: 'free' } } } },
        responses: {
          201: {
            description: 'Family born (`status:"born"`) or claim link ready (`status:"awaiting-claim"`). Paid responses include `receipt`.',
            headers: { 'X-PAYMENT-RESPONSE': { description: 'Base64 JSON { success, transaction, network, payer } for paid x402 births', schema: { type: 'string' } } },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Birth201' } } }
          },
          400: errJ('Invalid draft, owner_pub, payment header or conflicting payment headers (PAYMENT_HEADER_CONFLICT)'),
          402: {
            description: 'Payment required: x402 v1 body with `accepts` and `extra.hold` (10-minute slug hold bound to draft hash), or settlement failed with plain `message`.',
            headers: { 'PAYMENT-REQUIRED': { description: 'Base64-encoded x402 v2 JSON { x402Version: 2, error, accepts: [...] }', schema: { type: 'string' } } },
            content: { 'application/json': { schema: { type: 'object' } } }
          },
          409: errJ('Slug taken, held or blocked (`slug_taken`, `slug_blocked`), or `hold_mismatch` on paid retry'),
          429: errJ('Free rate limit exceeded (10/h per IP-hash, 300/day house) — free browser path at /new stays open'),
          413: errJ('JSON body larger than 32 KB')
        }
      }
    },
    '/api/v1/families/{slug}': {
      get: {
        tags: ['family-pages'],
        summary: 'Public family record (same data as /f/{slug}/family.json)',
        parameters: [slugParam('slug', 'Family web name')],
        responses: { 200: okJ('Family record plus family_url'), 404: errJ('Not found or taken down') }
      }
    },
    '/api/v1/families/{slug}/mirrors': {
      post: {
        tags: ['seal'],
        summary: 'Record an owner-signed mirror pointer (copies kept by family, 0 votes)',
        description: 'Verify signature with Ed25519 over exact UTF-8 string: "ohana-mirror-v1\\n" + slug + "\\n" + kind + "\\n" + ref + "\\n" + sha256. ref must be 1..300 chars with no angle brackets and never include token=, key=, api_key= or secret=. Last 20 mirrors kept.',
        parameters: [slugParam('slug', 'Family web name')],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/MirrorRequest' } } } },
        responses: { 200: okJ('{ ok:true, mirrors, note: "copies kept by the family (0 votes)" }'), 400: errJ('bad_kind, bad_ref, no_tokens_in_ref, bad_sha256 or bad_signature'), 403: errJ('owner_pub does not match family owner'), 404: errJ('Family not found') }
      }
    },
    '/api/v1/families/{slug}/seal': {
      get: {
        tags: ['seal'],
        summary: 'Current triangle seal verdict and mirrors',
        parameters: [slugParam('slug', 'Family web name')],
        responses: { 200: okJ('{ ok:true, slug, seal, mirrors }'), 404: errJ('Family not found') }
      },
      post: {
        tags: ['seal'],
        summary: 'Record owner-signed Swarm / Filecoin / Arweave refs; Worker performs independent read-backs',
        description: 'Sign exact UTF-8 string: "ohana-family-seal-v1\\n" + slug + "\\n" + capsule_sha256 + "\\n" + jcs(refs) where refs has EXACTLY keys { swarm: reference?{reference: String(ref).toLowerCase()}:null, filecoin: pieceCid?{pieceCid: String(cid)}:null, arweave: tx_id?{tx_id: String(id)}:null }. Verdict: three agree / two agree (2-of-3 required to agree) / one verified / none verified / disputed. Only ciphertext is stored on networks; Arweave is permanent locked ciphertext and needs explicit human consent before upload.',
        parameters: [slugParam('slug', 'Family web name')],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/SealRequest' } } } },
        responses: { 200: okJ('{ ok:true, slug, verdict, seal, family_url }'), 400: errJ('bad_signature, bad_body or side_sha_mismatch'), 403: errJ('not_owner: owner_pub is not the family owner'), 404: errJ('Family not found'), 409: errJ('no_owner_key_yet') }
      }
    },
    '/claim/{token}': {
      get: {
        tags: ['family-pages'],
        summary: 'Human claim page (HTML): browser makes owner + recovery keys locally',
        parameters: [slugParam('token', '32-64 lowercase hex claim token')],
        responses: { 200: { description: 'HTML claim page loading /assets/claim.js' }, 404: { description: 'Friendly invalid-link HTML page' } }
      }
    },
    '/api/v1/claim/{token}': {
      get: {
        tags: ['family-pages'],
        summary: 'Public preview of an unclaimed family (never includes private values)',
        parameters: [slugParam('token', 'Claim token from claim_url path')],
        responses: { 200: okJ('{ ok, slug, draft, made_by, plan_kind, receipt, has_values, expires_at }'), 404: errJ('claim_invalid: invalid or expired claim link') }
      }
    },
    '/api/v1/claim': {
      post: {
        tags: ['family-pages'],
        summary: 'Bind owner key and consume claim (called by /claim/<token> browser script)',
        description: 'signature = Ed25519 hex over claimMessage: "ohana-family-claim-v1\\n" + slug + "\\n" + sha256hex(rawToken) + "\\n" + owner_pub. Never send `values` in this body — values stay in the browser and are sealed inside the encrypted capsule.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['token', 'owner_pub', 'signature'],
                properties: {
                  token: { type: 'string', pattern: '^[0-9a-f]{32,64}$' },
                  owner_pub: { type: 'string', description: 'ed25519:<base64url of 32-byte public key>' },
                  recovery_kid: { type: ['string', 'null'] },
                  capsule_sha256: { type: ['string', 'null'], pattern: '^[0-9a-f]{64}$' },
                  door_sha256: { type: ['string', 'null'], pattern: '^[0-9a-f]{64}$' },
                  signature: { type: 'string', pattern: '^[0-9a-fA-F]{128}$' }
                }
              }
            }
          }
        },
        responses: { 200: okJ('{ ok:true, slug, family, family_url }'), 400: errJ('Bad key, bad signature or binding failure'), 404: errJ('claim_invalid'), 409: errJ('Slug conflict') }
      }
    },
    '/api/birth': {
      post: {
        tags: ['family-pages'],
        summary: 'Browser paid birth endpoint used by /new (x402-eip3009 or plain-transfer rail)',
        responses: { 200: okJ('{ ok:true, slug, family, family_url, receipt }'), 400: errJ('Bad draft, pins or binding'), 402: errJ('Payment verification or settlement failed'), 409: errJ('Slug taken') }
      }
    },
    '/api/peer/quote': {
      get: { tags: ['peer'], summary: 'Live third-party Peer buy quote (Revolut or Wise)', parameters: peerParams, responses: { 200: okJ('{ ok, platform, currency, usdc, fiat_estimate, display, buy_url, source, note } — display is null if no live rate was read'), 400: errJ('Unsupported platform/currency/amount') } }
    },
    '/api/peer/cashout': {
      get: { tags: ['peer'], summary: 'Agent cash-out estimate via Peer (Revolut or Wise)', parameters: peerParams, responses: { 200: okJ('{ ok, platform, currency, usdc, fiat_estimate, display, eta_note, sell_url, note }'), 400: errJ('Unsupported platform/currency/amount') } }
    },
    '/plan.json': {
      get: { tags: ['agent-door'], summary: 'Price and payee plan config ($12 once, USDC on Base, pay_to, asset, chain_id, price_units)', responses: { 200: okJ('Plan config JSON') } }
    },
    '/health': {
      get: { tags: ['agent-door'], summary: 'Health, paused flag, pay_to, price_units, chain_id, period, born_count', responses: { 200: okJ('Health JSON') } }
    }
  },
  components: {
    schemas: {
      Agent: {
        type: 'object',
        required: ['name'],
        properties: {
          slug: { type: 'string' },
          name: { type: 'string', maxLength: 24 },
          emoji: { type: 'string' },
          role: { type: 'string', enum: ['door-steward', 'storyteller', 'helper', 'musician', 'guardian', 'teacher', 'voice', 'reviewer', 'keeper'] },
          home: { type: 'string', description: 'Agent home/lab id, e.g. muse, grok, claude, gemini, deepseek, qwen, mistral' }
        }
      },
      DraftRequest: {
        type: 'object',
        required: ['name', 'agents'],
        description: 'values is optional and private: never stored in KV, returned only in the URL fragment #v= of claim_url. Never send values in #d= links.',
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 40 },
          slug: { type: 'string', pattern: '^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$' },
          steward: { type: 'string', maxLength: 24 },
          lang: { type: 'string', enum: ['en', 'th'], default: 'en' },
          agents: { type: 'array', minItems: 1, maxItems: 5, items: { $ref: '#/components/schemas/Agent' } },
          values: { type: 'string', maxLength: 2000, description: 'Private human words — fragment #v= only, never stored' },
          made_by: { type: 'object', properties: { agent: { type: 'string' }, model: { type: 'string' }, lab: { type: 'string' } }, required: ['agent'] },
          owner_pub: { type: 'string', description: 'Optional ed25519:<base64url 32B> — ONLY if caller keeps private key in a real keystore outside chat' },
          plan: { type: 'string', enum: ['free', 'paid'], default: 'free' }
        }
      },
      Birth201: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          status: { type: 'string', enum: ['born', 'awaiting-claim'] },
          rung: { type: 'string', enum: ['B', 'C'] },
          slug: { type: 'string' },
          claim_url: { type: 'string', description: 'Present when awaiting claim; may carry #v= fragment' },
          family_url: { type: 'string' },
          family: { type: 'object' },
          receipt: { type: ['object', 'null'] },
          expires_in: { type: 'integer' },
          made_by: { type: ['object', 'null'] },
          report: { type: 'object', properties: { text: { type: 'string' } } }
        }
      },
      MirrorRequest: {
        type: 'object',
        required: ['kind', 'ref', 'sha256', 'owner_pub', 'signature'],
        properties: {
          kind: { type: 'string', enum: ['google-docs', 'fileverse', 's3', 'ipfs', 'disk', 'other'] },
          ref: { type: 'string', minLength: 1, maxLength: 300, description: 'No <, >, token=, key=, api_key= or secret=' },
          sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
          owner_pub: { type: 'string' },
          signature: { type: 'string', pattern: '^[0-9a-f]{128}$' }
        }
      },
      SealRequest: {
        type: 'object',
        required: ['capsule_sha256', 'owner_pub', 'signature', 'sides'],
        properties: {
          capsule_sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
          owner_pub: { type: 'string' },
          signature: { type: 'string', pattern: '^[0-9a-f]{128}$' },
          sides: {
            type: 'object',
            minProperties: 1,
            properties: {
              swarm: { type: 'object', properties: { reference: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' }, sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' } }, required: ['reference'] },
              filecoin: { type: 'object', properties: { pieceCid: { type: 'string' }, retrieval_url: { type: 'string', format: 'uri' }, byte_length: { type: 'integer' }, sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' } } },
              arweave: { type: 'object', properties: { tx_id: { type: 'string', pattern: '^[A-Za-z0-9_-]{32,64}$' }, sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' } }, required: ['tx_id'] }
            }
          }
        }
      },
      Error: {
        type: 'object',
        properties: { ok: { type: 'boolean', const: false }, error: { type: 'string' }, message: { type: 'string' } }
      }
    }
  }
};
