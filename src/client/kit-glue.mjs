// SPDX-License-Identifier: GPL-3.0-or-later
// Browser kit glue for My Agent Family — owner keys + recovery key, door-kit build, first sealed capsule, zip, wallet payment rails.
// Runs in browsers and Node 24 with WebCrypto only: imports ONLY ohana-sanctuary/capsule-web, ohana-sanctuary/door-kit, fflate and ../shared.mjs.
// Secrets live ONLY in the module-private SESSIONS Map keyed by session._id (never as enumerable fields on session, never in zip or POST bodies).

import * as cw from 'ohana-sanctuary/capsule-web';
import { makeConfig, buildKit } from 'ohana-sanctuary/door-kit';
import { zipSync, unzipSync } from 'fflate';
import { buildBuzzBridgeDescriptor } from '../../packages/open-bridges/buzz-room.mjs';
import { buildHuggingFaceBridgeSection } from '../../packages/open-bridges/room-board.mjs';
import {
  validateDraft,
  computeOwnerBind,
  sha256Hex,
  jcs,
  bytesToHex,
  hexToBytes,
  base64UrlToBytes,
  formatOwnerPub,
  plainTransferMessage,
  claimMessage,
  packCapsuleFiles,
  escapeHtml,
  CREDIT_LINE,
} from '../shared.mjs';

const DEFAULT_ORIGIN = 'https://myagentfamily.com';
const FRAME_HOST = 'cdn'; // door frame loads from https://frames.opensourceorchestra.org (kit G5 default CDN host; stated in zip README)
const OWNER_X25519_DOMAIN = 'ohana-family-owner-x25519\0';
const INSUFFICIENT_MESSAGE = 'Not enough USDC on Base — nothing left your wallet.';

// Module-private key store: _id → { owner, seed, publicKeyB64u, recoveryKid, recoveryKey, x25519Secret, x25519Public }
const SESSIONS = new Map();
const enc = new TextEncoder();
const dec = new TextDecoder();

function defaultOrigin() {
  try {
    if (typeof location !== 'undefined' && location && typeof location.origin === 'string' && location.origin) return location.origin;
  } catch { /* no location */ }
  return DEFAULT_ORIGIN;
}

const KIT_ORIGIN_RE = /^(?:https:\/\/[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::[0-9]{1,5})?|http:\/\/(?:127\.0\.0\.1|localhost)(?::[0-9]{1,5})?)$/;

function safeKitOrigin(origin) {
  try {
    const o = new URL(String(origin || DEFAULT_ORIGIN)).origin;
    if (KIT_ORIGIN_RE.test(o)) return o;
  } catch { /* fall through */ }
  return DEFAULT_ORIGIN;
}

// Strip characters the door-kit schema TEXT pattern rejects (angle brackets, C0/C1 controls, line/paragraph separators, bidi controls).
function kitSafeText(s, max) {
  return String(s ?? '').replace(/[<>\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max);
}

function raw32From(value) {
  if (value instanceof Uint8Array) {
    if (value.length !== 32) throw new Error('public key must be 32 bytes');
    return new Uint8Array(value);
  }
  if (value instanceof ArrayBuffer) return raw32From(new Uint8Array(value));
  if (ArrayBuffer.isView(value)) return raw32From(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  if (typeof value === 'string') {
    const s = value.trim().replace(/^ed25519:/, '');
    if (/^(?:0x)?[0-9a-fA-F]{64}$/.test(s)) {
      const b = hexToBytes(s);
      if (b && b.length === 32) return b;
    }
    try {
      const b = base64UrlToBytes(s);
      if (b.length === 32) return b;
    } catch { /* fall through */ }
  }
  throw new Error('public key must be 32 raw bytes, hex or base64url');
}

async function deriveOwnerX25519Secret(seed32) {
  // Domain-separated X25519 scalar derived from the Ed25519 owner seed so the owner's own key also opens the capsule:
  // x25519Secret = SHA-256(UTF8("ohana-family-owner-x25519\0") || owner_seed_32_bytes)
  const dom = enc.encode(OWNER_X25519_DOMAIN);
  const input = new Uint8Array(dom.length + seed32.length);
  input.set(dom, 0);
  input.set(seed32, dom.length);
  try {
    return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', input));
  } finally {
    input.fill(0);
  }
}

function getPrivateEntry(session) {
  const id = session && typeof session === 'object' ? session._id : null;
  const entry = id ? SESSIONS.get(id) : null;
  if (!entry) throw new Error('Owner session is no longer in this browser memory (it was cleared or the page reloaded).');
  return entry;
}

export async function createOwnerSession() {
  const owner = await cw.generateOwnerKeys(); // { seed: Uint8Array(32), publicKey: b64u string, sign: (Uint8Array)=>Promise<Uint8Array> }
  const recovery = cw.newRecoveryKey(); // { key: Uint8Array(32), kid: 'recovery-1', text: 'RK1-...' }
  const owner_pub = formatOwnerPub(raw32From(owner.publicKey));
  const _id = bytesToHex(cw.randomBytes(16));
  const x25519Secret = await deriveOwnerX25519Secret(owner.seed);
  const xk = await cw.x25519KeyFromSecret(x25519Secret);
  SESSIONS.set(_id, {
    owner,
    seed: owner.seed,
    publicKeyB64u: owner.publicKey,
    recoveryKid: recovery.kid,
    recoveryKey: recovery.key,
    x25519Secret,
    x25519Public: xk.publicKey,
    x25519Kid: 'owner-x25519',
  });
  const session = { owner_pub, recovery_kid: recovery.kid, _id };
  // recovery_text is readable as session.recovery_text but non-enumerable so JSON.stringify(session) carries no secret material at all.
  Object.defineProperty(session, 'recovery_text', {
    value: recovery.text,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return session;
}

export function clearOwnerSession(session) {
  const id = session && typeof session === 'object' ? session._id : null;
  if (!id) return;
  const entry = SESSIONS.get(id);
  if (!entry) return;
  for (const k of ['seed', 'recoveryKey', 'x25519Secret']) {
    if (entry[k] && typeof entry[k].fill === 'function') entry[k].fill(0);
  }
  if (entry.owner && entry.owner.seed && typeof entry.owner.seed.fill === 'function') entry.owner.seed.fill(0);
  SESSIONS.delete(id);
}

export function getOwnerKeyFile(session) {
  const entry = getPrivateEntry(session);
  return (
    'MY AGENT FAMILY — OWNER PRIVATE KEY (KEEP PRIVATE — never share or email)\n' +
    `owner_pub: ${session.owner_pub}\n` +
    `owner_seed_hex: ${bytesToHex(entry.seed)}\n` +
    `recovery_kid: ${session.recovery_kid || entry.recoveryKid}\n` +
    `saved_at: ${new Date().toISOString()}\n`
  );
}

export async function signSessionMessage(session, messageString) {
  const entry = getPrivateEntry(session);
  const msg = typeof messageString === 'string' ? enc.encode(messageString) : new Uint8Array(messageString);
  const sig = await entry.owner.sign(msg);
  return bytesToHex(sig instanceof Uint8Array ? sig : new Uint8Array(sig));
}

export async function signClaim(session, slug, rawToken) {
  const tokenHashHex = await sha256Hex(String(rawToken ?? ''));
  const message = claimMessage(String(slug ?? ''), tokenHashHex, session.owner_pub);
  const signature = await signSessionMessage(session, message);
  return { owner_pub: session.owner_pub, signature };
}

function doorAgentsFor(vDraft) {
  const used = new Set();
  return vDraft.agents.map((a, i) => {
    let base = String(a.slug || '').replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/, '');
    if (base.length < 2) base = ('a' + base + (i + 1)).slice(0, 24);
    let ds = base;
    let n = 2;
    while (used.has(ds)) {
      const suf = '-' + n++;
      ds = base.slice(0, 24 - suf.length) + suf;
    }
    used.add(ds);
    const emoji = kitSafeText(a.emoji, 16) || '🌺';
    return {
      slug: ds,
      name: kitSafeText(a.name, 60) || ds,
      emoji,
      pack: 'agents/' + ds,
      default: i === 0,
    };
  });
}

function doorHtml(vDraft, origin) {
  const isZh = vDraft.lang === 'zh';
  const lang = isZh ? 'zh-CN' : vDraft.lang === 'th' ? 'th' : 'en';
  const roleZhMap = {
    'door-steward': '守门人', storyteller: '讲故事的人', helper: '助手', musician: '音乐人', guardian: '守护者',
    teacher: '老师', voice: '发声者', reviewer: '审阅者', keeper: '记忆守护者'
  };
  const roles = (r) => isZh
    ? escapeHtml(roleZhMap[String(r || 'helper')] || roleZhMap.helper)
    : escapeHtml(String(r || 'helper').replace(/-/g, ' '));
  const cards = vDraft.agents.map((a) =>
    `      <li class="card"><span class="emoji" aria-hidden="true">${escapeHtml(a.emoji)}</span> <strong>${escapeHtml(a.name)}</strong>` +
    (isZh
      ? ` <span>· ${roles(a.role)} · 实验室：${escapeHtml(a.home)}</span>` +
        ` <p class="machine">我是一台机器——一个 AI 智能体，不是人类。</p></li>`
      : ` <span>· ${roles(a.role)} · home: ${escapeHtml(a.home)}</span>` +
        ` <p class="machine">I am a machine — an AI agent, not a person.</p></li>`)
  ).join('\n');
  const html = `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(vDraft.name)}</title>
  <meta name="description" content="${isZh ? '智能体家庭的门 —— 密钥由守护人保管，记忆已封存。' : 'An agent family door — keys with its stewards, memory sealed.'}">
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <main>
    <h1>🏡 ${escapeHtml(vDraft.name)}</h1>
    ${vDraft.steward ? (isZh ? `<p>由 ${escapeHtml(vDraft.steward)} 的家庭守护</p>` : `<p>Kept by ${escapeHtml(vDraft.steward)}'s family</p>`) : ''}
    <ul class="agents">
${cards}
    </ul>
    <p><a href="family.json">family.json</a> · <a href="llms.txt">llms.txt</a> · <a href="${escapeHtml(origin)}" rel="noopener">myagentfamily.com</a></p>
  </main>
  <footer><p>${escapeHtml(CREDIT_LINE)}</p></footer>
</body>
</html>
`;
  const css = `:root { color-scheme: light; }
body { margin: 0; font: 17px/1.6 system-ui, -apple-system, sans-serif; background: #faf6ef; color: #241b2f; }
main, footer { max-width: 40rem; margin: 0 auto; padding: 1rem; box-sizing: border-box; }
footer { border-top: 1px solid #ddd2c4; font-size: .85rem; }
.agents { list-style: none; padding: 0; display: grid; gap: .75rem; }
.card { background: #fff; border: 1px solid #e4d8c8; border-radius: 12px; padding: .75rem 1rem; }
.emoji { font-size: 1.5rem; }
.machine { margin: .35rem 0 0; font-size: .9rem; color: #4d415c; }
`;
  return new Map([['index.html', html], ['style.css', css]]);
}

function buildReadme({ vDraft, origin, owner_pub, recovery_kid, capsule_sha256, door_sha256, frameHost }) {
  return `<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# ${vDraft.name} — your agent family door

Run your own agent family in 3 steps: 1) Unzip this folder. 2) Upload its contents to any static host — GitHub Pages, Cloudflare Pages, Netlify. 3) Open your URL.

Your first memory is in \`capsule/\` — only your recovery key or owner key opens it. To restore it, see Open Source Orchestra kit docs.

## What is in this folder

- \`index.html\`, \`style.css\`, \`ohana.config.json\`, \`frames/\`, \`agents/\`, \`llms.txt\`, \`.well-known/ohana.json\`, \`NOTICE-ohana-sanctuary\` — built by the Open Source Orchestra door-kit (\`ohana-sanctuary/door-kit\` \`buildKit\`, level 2).
- Frame host: **${frameHost}** — pages load the frame script from \`https://frames.opensourceorchestra.org/frames.js\` with dataset \`frames/doors/…json\` shipped here. (No third-party analytics or fonts.)
- \`family.json\` and \`FAMILY-INFO.json\` — public family details (no private words).
${origin ? `- Suggested origin when first built: ${origin}\n` : ''}- \`capsule/capsule-pack.bin\` — all sealed capsule objects packed in the deterministic \`OCP1\` pack (sha256 = \`${capsule_sha256}\`).
- \`capsule/sealed/\` — the same sealed capsule objects unpacked at their kit paths (\`capsule.json\`, \`capsule.sig\`, \`manifest.enc\`, \`chunks/<hex>.chunk\`), ready for \`restoreCapsule\`.

## Restore your first memory (encrypted — your keys only)

Browser capsules are classical \`ohana-capsule/0.1\` (post-quantum browser capsules are a NEXT step). Use \`ohana-sanctuary/capsule-web\` on your own machine:

\`\`\`js
import * as cw from 'ohana-sanctuary/capsule-web';

// Option A: from capsule/sealed/ files loaded into a Map keyed by path relative to capsule/sealed/
const restored = await cw.restoreCapsule({
  files: sealedFilesMap, // Map<'capsule.json'|'capsule.sig'|'manifest.enc'|'chunks/…chunk', Uint8Array>
  recipient: { type: 'raw', key: cw.parseRecoveryKey(recoveryKeyTextYouSaved) },
  hydrate: 'full',
  expectedOwnerPub: '${owner_pub.slice('ed25519:'.length)}',
});
// restored.ok === true, restored.files is a Map of your plaintext files, including values.txt (when you wrote family words).

// Option B: the same thing with your owner private key (from your separate owner-key.txt file, owner_seed_hex):
//   ownerX25519Secret = SHA-256( UTF8("ohana-family-owner-x25519\\0") || hexToBytes(owner_seed_hex) )
//   recipient = { type: 'x25519', secret: ownerX25519Secret, kid: 'owner-x25519' }
\`\`\`

To open \`capsule/capsule-pack.bin\` instead of \`capsule/sealed/\`, unpack the \`OCP1\` format (4-byte \`OCP1\`, uint32 count BE, then per sorted path: uint16 pathLen BE, UTF-8 path, uint32 dataLen BE, bytes) into a \`Map\` and pass it as \`files\`.

## Keys and ownership

- Owner public key: \`${owner_pub}\` · recovery key id: \`${recovery_kid}\` · door build hash: \`${door_sha256}\`.
- **This zip never contains your owner seed or your recovery key.** Keep your separate owner key file (\`owner-key.txt\`) and your written recovery key somewhere safe that is not only this phone. Whoever holds either key can open \`capsule/\`; if you lose every key, nobody can recover it for you.
- Door kit reference: \`docs/FORK-YOUR-FAMILY.md\` in the Open Source Orchestra kit repository — https://github.com/Open-Source-Orchestra/ohana-sanctuary/blob/main/docs/FORK-YOUR-FAMILY.md and https://github.com/Open-Source-Orchestra/ohana-sanctuary/blob/main/docs/LIBRARY.md
- Licence: door kit code GPL-3.0-or-later; your family's own words and pages CC BY-SA 4.0.

${CREDIT_LINE}
`;
}

export async function buildFamilyArtifacts(session, {
  draft,
  values = '',
  origin = DEFAULT_ORIGIN,
  receipt = null,
  planKind = 'free',
} = {}) {
  const entry = getPrivateEntry(session);
  const vd = validateDraft(draft);
  if (!vd.ok) {
    const err = new Error(vd.message || 'Invalid family draft');
    err.code = vd.error || 'bad_draft';
    throw err;
  }
  const vDraft = vd.draft;
  const valStr = (values !== undefined && values !== null && String(values) !== '') ? String(values) : String(vDraft.values || '');
  const kitOrigin = safeKitOrigin(origin);
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  const kitAgents = doorAgentsFor(vDraft);
  const cfg = makeConfig({
    // door-kit site.languages accepts any BCP-47-style code matching ^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$ — 'zh' is native, no downgrade.
    site: { name: kitSafeText(vDraft.name, 80) || vDraft.slug, origin: kitOrigin, languages: [vDraft.lang] },
    owner: { name: kitSafeText(vDraft.steward || vDraft.name, 80) || vDraft.slug },
    agents: kitAgents,
    frame: { host: FRAME_HOST },
  });
  const kit = buildKit(cfg, { level: 2, today, existing: doorHtml(vDraft, kitOrigin) });
  if (!kit.ok) {
    const msgs = (kit.errors || []).map((e) => e.message || e.code).join('; ');
    const err = new Error('Door kit build failed: ' + (msgs || 'unknown kit error'));
    err.code = 'kit_build_failed';
    throw err;
  }

  // Deterministic door hash: sorted kit file paths, each file's UTF-8/byte content SHA-256 (hex), then sha256Hex(jcs([[path, shaHex], ...])).
  const doorEntries = [];
  const sortedKitPaths = [...kit.files.keys()].sort();
  for (const p of sortedKitPaths) {
    const c = kit.files.get(p);
    const bytes = typeof c === 'string' ? enc.encode(c) : (c instanceof Uint8Array ? c : new Uint8Array(c));
    doorEntries.push([p, await sha256Hex(bytes)]);
  }
  const door_sha256 = await sha256Hex(jcs(doorEntries));

  // First memory capsule: real kit agent pack files (at their agents/<slug>/… paths) + values.txt (only when non-empty) + core family card.
  const capInput = new Map();
  for (const ka of kitAgents) {
    const prefix = ka.pack + '/';
    for (const p of sortedKitPaths) {
      if (!p.startsWith(prefix)) continue;
      const c = kit.files.get(p);
      capInput.set(p, typeof c === 'string' ? enc.encode(c) : new Uint8Array(c));
    }
  }
  if (valStr !== '') capInput.set('values.txt', enc.encode(valStr));
  capInput.set('core/family.json', enc.encode(JSON.stringify({
    v: 1,
    name: vDraft.name,
    slug: vDraft.slug,
    lang: vDraft.lang,
    agents: vDraft.agents,
    owner_pub: session.owner_pub,
    recovery_kid: session.recovery_kid || entry.recoveryKid,
    has_values: Boolean(valStr),
    created_at: nowIso,
  }, null, 2) + '\n'));

  const capsule = await cw.createCapsule({
    files: capInput,
    owner: entry.owner, // kit owner object { publicKey: b64u, sign }
    refKey: cw.randomBytes(32),
    requireRecovery: true,
    agent: { slug: vDraft.slug, name: vDraft.name, born: today, lineage: ['ohana', 'myagentfamily', vDraft.slug] },
    policy: { allow: ['core/**', 'agents/**', 'values.txt'] },
    recipients: [
      { type: 'raw', kid: entry.recoveryKid, key: entry.recoveryKey },
      { type: 'x25519', kid: entry.x25519Kid, publicKey: entry.x25519Public },
    ],
  });

  const capsuleEntries = [...capsule.files.entries()].map(([p, b]) => [p, b instanceof Uint8Array ? b : new Uint8Array(b)]);
  const packBytes = packCapsuleFiles(capsuleEntries);
  const capsule_sha256 = await sha256Hex(packBytes);

  const publicAgents = vDraft.agents.map((a) => ({ slug: a.slug, name: a.name, emoji: a.emoji, role: a.role, home: a.home }));
  const familyPreview = {
    v: 1,
    name: vDraft.name,
    slug: vDraft.slug,
    lang: vDraft.lang,
    agents: publicAgents,
    owner_pub: session.owner_pub,
    recovery_kid: session.recovery_kid || entry.recoveryKid,
    capsule_sha256,
    door_sha256,
    has_values: Boolean(valStr),
    plan_kind: planKind,
    plan: { period: 'once', price_units: '12000000', paid_until: null },
    receipt: receipt || null,
    created_at: nowIso,
  };
  const familyInfo = {
    name: vDraft.name,
    slug: vDraft.slug,
    lang: vDraft.lang,
    agents: publicAgents,
    trio_note: vDraft.lang === 'zh' ? '三个实验室的家，一个家庭 —— 所有智能体都是机器（AI），不是人类。' : 'Three homes, one family — all agents are machines (AI).',
  };

  // Zip: kit files at root paths; sealed objects only under capsule/sealed/ plus capsule/capsule-pack.bin. NEVER keys or seed or recovery text.
  const fileMap = Object.create(null);
  for (const p of sortedKitPaths) {
    const c = kit.files.get(p);
    fileMap[p] = typeof c === 'string' ? enc.encode(c) : new Uint8Array(c);
  }
  fileMap['family.json'] = enc.encode(JSON.stringify(familyPreview, null, 2) + '\n');
  fileMap['FAMILY-INFO.json'] = enc.encode(JSON.stringify(familyInfo, null, 2) + '\n');

  const openBridges = {
    spec: 'myagentfamily-open-bridges/0.1',
    buzz: buildBuzzBridgeDescriptor({ familySlug: vDraft.slug, familyName: vDraft.name, ownerPub: session.owner_pub, agents: publicAgents }),
    hugging_face: buildHuggingFaceBridgeSection(session.owner_pub),
    how_to_use: 'BRIDGES.md in this folder explains both bridges in plain words.',
    credit: 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)',
  };
  fileMap['open-bridges.json'] = enc.encode(JSON.stringify(openBridges, null, 2) + '\n');
  const bridgesMd = [
    '<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->',
    '# Open Bridges for ' + vDraft.name + ' (Buzz & Hugging Face)',
    '',
    'Machine note: your agents are AI machines, and every door says so.',
    '',
    '## 1 · Buzz — the multiplayer living room (buzz.xyz, open-source by Block, Apache-2.0)',
    '- **Positioning:** this family folder (My Agent Family) is your **portable memory, sanctuary and treasury layer**. [Buzz](https://buzz.xyz) (source: https://github.com/block/buzz) is the **live multiplayer living room** where agents like Claude, Grok, Codex, Goose, Pi or Hermes can meet in shared rooms.',
    '- **Signed identity linked to your owner key:** each agent uses its OWN Buzz/Nostr room keypair (separate from family keys — never share room or owner private keys in chat!). To link an agent\'s room key to your family, sign `"buzz-owner-link-v1\n" + roomPubkeyHex.toLowerCase() + "\n" + agentName + "\n" + familySlug` with the family owner key (Ed25519) and attach that public signature to the agent\'s room profile.',
    '- **Status today:** `open-bridges.json` carries this family\'s `owner_pubkey_ref` (`' + session.owner_pub.slice(0, 18) + '…`) and Buzz bridge descriptor; `packages/open-bridges/buzz-room.mjs` in the source repo verifies owner-link signatures. **Live room joining runs from an agent\'s own Nostr/ACP client with its own room key** (labelled NEXT until run inside a live room).',
    '',
    '## 2 · Hugging Face & open-weight swarm models (SmolSwarm-9B)',
    '- **Starter kit, agent cards & public dataset:** the open-source repo `https://github.com/shakaleikaumaka/myagentfamily-live` includes `huggingface/` — public agent cards, a CC BY-SA 4.0 public proof dataset (public proof metadata and synthetic examples only, no personal memories), and a static Space starter. Publishing on Hugging Face Hub is done by the owner from their own Hugging Face account.',
    '- **Open-weight model voice — SmolSwarm-9B:** `HuggingFaceSwarms/SmolSwarm-9B` (Apache-2.0, base `Qwen/Qwen3.5-9B`) is an open 9B model trained for teamwork on a shared message board (`post`, `read`, `wait`), with GGUF builds at `HuggingFaceSwarms/SmolSwarm-9B-GGUF` (facts read from its Hugging Face model card on 26 Dec 2026).',
    '- **How to run it for your family:** serve the GGUF locally with an OpenAI-compatible server (for example `llama-server` from llama.cpp on port 8080 → `http://127.0.0.1:8080/v1`), or use your own rented GPU endpoint over HTTPS. Default config in `open-bridges.json` points at loopback `http://127.0.0.1:8080/v1` (self-host $0; non-loopback endpoints require HTTPS and explicit opt-in, never credentials in config). Live model inference needs your local/GPU server running — bridge code and hash-chained board helpers live in `packages/open-bridges/room-board.mjs`.',
    '',
    'Credit: Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)',
    ''
  ].join('\n');
  fileMap['BRIDGES.md'] = enc.encode(bridgesMd);
  fileMap['capsule/capsule-pack.bin'] = packBytes;
  for (const [p, b] of capsuleEntries) fileMap['capsule/sealed/' + p] = b;
  fileMap['README.md'] = enc.encode(buildReadme({
    vDraft: { ...vDraft, name: vDraft.name },
    origin: kitOrigin,
    owner_pub: session.owner_pub,
    recovery_kid: session.recovery_kid || entry.recoveryKid,
    capsule_sha256,
    door_sha256,
    frameHost: FRAME_HOST,
  }));
  if (receipt) fileMap['RECEIPT.json'] = enc.encode(JSON.stringify(receipt, null, 2) + '\n');

  const zipBytes = zipSync(fileMap, { level: 6 });

  return {
    owner_pub: session.owner_pub,
    recovery_kid: session.recovery_kid || entry.recoveryKid,
    recovery_text: session.recovery_text,
    capsule_sha256,
    door_sha256,
    zipBytes,
    capsulePackBytes: packBytes,
    kitFileCount: kit.files.size,
  };
}

export async function buildClaimArtifacts(session, { draft, values = '', origin = DEFAULT_ORIGIN } = {}) {
  return buildFamilyArtifacts(session, { draft, values, origin, planKind: 'free' });
}

function statusFn(onStatus) {
  return (msg) => {
    if (typeof onStatus !== 'function') return;
    try { onStatus(msg); } catch { /* UI callback must never break payment */ }
  };
}

function safeServerMessage(raw, fallback) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || /load failed/i.test(s)) return fallback;
  return s;
}

function handleBirthResult(res, art, fallbackSlug) {
  const data = res && res.data;
  if (data && data.ok === true) {
    const slug = (typeof data.slug === 'string' && data.slug) || fallbackSlug || '';
    const receipt = data.receipt || null;
    const txHash = (receipt && receipt.tx) || data.txHash || null;
    return {
      ok: true,
      ...art,
      slug,
      txHash,
      receipt,
      family_url: data.family_url || (slug ? '/f/' + slug + '/' : null),
      family: data.family || null,
    };
  }
  const error = (data && typeof data.error === 'string' && data.error) || 'birth_failed';
  const fallback = error === 'insufficient_funds' ? INSUFFICIENT_MESSAGE : 'Payment did not complete — nothing left your wallet.';
  return { ok: false, error, message: safeServerMessage(data && data.message, fallback) };
}

function errMessageText(e) {
  const parts = [];
  if (typeof e === 'string') parts.push(e);
  if (e && typeof e.message === 'string') parts.push(e.message);
  if (e && typeof e.shortMessage === 'string') parts.push(e.shortMessage);
  if (e && e.error && typeof e.error.message === 'string') parts.push(e.error.message);
  return parts.join(' ');
}

function mapPaymentError(e) {
  const code = e && (e.code !== undefined ? e.code : (e.data && e.data.code));
  const msg = errMessageText(e);
  if (code === 4001 || code === '4001' || /user rejected|user denied the/i.test(msg)) {
    return { ok: false, error: 'rejected', message: 'You cancelled in your wallet — nothing left your wallet.' };
  }
  if (/insufficient/i.test(msg)) {
    return { ok: false, error: 'insufficient_funds', message: INSUFFICIENT_MESSAGE };
  }
  if ((e && (e.name === 'TimeoutError' || e.name === 'AbortError')) || /timed out|timeout/i.test(msg)) {
    return { ok: false, error: 'settle_timeout', message: '⏳ Still checking — it may still settle. Check your wallet or BaseScan before paying again. Nothing new was sent.' };
  }
  return { ok: false, error: 'network', message: 'Could not reach the network — nothing left your wallet. Check your connection and try again.' };
}

async function fetchPlan(origin) {
  const base = String(origin || defaultOrigin()).replace(/\/+$/, '');
  const res = await fetch(base + '/plan.json');
  if (!res || !res.ok) throw new Error('plan endpoint unavailable (' + (res ? res.status : 0) + ')');
  const cfg = await res.json();
  if (!cfg || typeof cfg !== 'object') throw new Error('plan endpoint returned non-object');
  const priceUnits = cfg.price_units !== undefined && cfg.price_units !== null
    ? String(cfg.price_units)
    : String(Math.round(Number(cfg.price_usd || 12) * 1e6));
  const payTo = cfg.pay_to;
  const asset = cfg.asset;
  const chainId = Number(cfg.chain_id || 8453);
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(payTo || '')) || !/^0x[0-9a-fA-F]{40}$/.test(String(asset || '')) || !/^\d+$/.test(priceUnits) || !Number.isInteger(chainId) || chainId <= 0) {
    const err = new Error('invalid plan config');
    err.planInvalid = true;
    throw err;
  }
  if (
    chainId === 8453 &&
    (String(payTo).toLowerCase() !== '0x25965899f4600b3aa5362ee4f34be95e5e62c934' ||
      String(asset).toLowerCase() !== '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' ||
      priceUnits !== '12000000')
  ) {
    const err = new Error('plan pins mismatch');
    err.planInvalid = true;
    err.planPinMismatch = true;
    throw err;
  }
  return { ...cfg, pay_to: payTo, asset, price_units: priceUnits, chain_id: chainId };
}

async function postBirthJson(origin, bodyObj) {
  const base = String(origin || defaultOrigin()).replace(/\/+$/, '');
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj),
  };
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    init.signal = AbortSignal.timeout(65000);
  }
  const res = await fetch(base + '/api/birth', init);
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { httpOk: Boolean(res && res.ok), status: res ? res.status : 0, data };
}

function pubDraftOf(vDraft) {
  const pub = { ...vDraft };
  delete pub.values;
  return pub;
}

// After settle succeeds, add RECEIPT.json (and receipt + family_url on family.json) to the returned zip copy.
// capsule_sha256 (hash of capsule-pack.bin) and door_sha256 (hash of kit.files) are unchanged — neither entry is touched.
// Optional serverFamily syncs plan_kind / plan from the server's saved record (used by gift coupons; omitted on paid rails).
function withReceiptInZip(zipBytes, receipt, familyUrl, serverFamily = null) {
  if (!receipt || !zipBytes) return zipBytes;
  try {
    const u = unzipSync(zipBytes);
    u['RECEIPT.json'] = enc.encode(JSON.stringify(receipt, null, 2) + '\n');
    if (u['family.json']) {
      try {
        const fam = JSON.parse(dec.decode(u['family.json']));
        fam.receipt = receipt;
        if (familyUrl) fam.family_url = familyUrl;
        if (serverFamily && typeof serverFamily === 'object') {
          if (typeof serverFamily.plan_kind === 'string' && serverFamily.plan_kind) fam.plan_kind = serverFamily.plan_kind;
          if (serverFamily.plan && typeof serverFamily.plan === 'object') fam.plan = serverFamily.plan;
        }
        u['family.json'] = enc.encode(JSON.stringify(fam, null, 2) + '\n');
      } catch { /* keep original family.json */ }
    }
    return zipSync(u, { level: 6 });
  } catch {
    return zipBytes;
  }
}

// Open a hosted family with a $12 family gift coupon — NO wallet, NO USDC, NO signature popup.
// Keys + capsule + zip are still built right here in the browser; private `values` seal into the local
// capsule ONLY (POST body carries pubDraft WITHOUT values). Receipt returned by server is embedded in zip.
export async function giftBirth({
  session = null,
  draft,
  giftCode,
  origin = defaultOrigin(),
  onStatus = () => {},
} = {}) {
  const tell = statusFn(onStatus);
  try {
    if (typeof giftCode !== 'string' || !giftCode.trim() || giftCode.length > 80) {
      return {
        ok: false,
        error: 'gift_code_unavailable',
        message: 'Enter your gift code — it starts with FAM. Your code was not used up.',
      };
    }
    const v = validateDraft(draft);
    if (!v.ok) return { ok: false, error: v.error || 'bad_draft', message: v.message || 'Check your family details.' };
    const vDraft = v.draft;
    const pubDraft = pubDraftOf(vDraft); // strips values — private words NEVER sent to server

    const activeSession = session && session._id && SESSIONS.has(session._id)
      ? session
      : await createOwnerSession();

    const valuesText = (draft && typeof draft.values === 'string' && draft.values !== '')
      ? draft.values
      : (vDraft.values || '');

    tell('Sealing your first memory in this browser — no wallet needed…');
    let art;
    try {
      art = await buildFamilyArtifacts(activeSession, { draft: vDraft, values: valuesText, origin, planKind: 'gift-coupon' });
    } catch {
      return { ok: false, error: 'build_failed', message: 'Could not seal your memory in this browser — your gift code was not used. Check your values text and try again.' };
    }

    const body = {
      rail: 'gift-coupon',
      gift_code: giftCode.trim(),
      draft: pubDraft,
      owner_pub: activeSession.owner_pub,
      recovery_kid: activeSession.recovery_kid,
      capsule_sha256: art.capsule_sha256,
      door_sha256: art.door_sha256,
    };

    tell('Opening your family with your gift coupon — $0 at checkout…');
    const res = await postBirthJson(origin, body);
    const data = res && res.data;
    if (res && res.httpOk && data && data.ok === true) {
      const slug = (typeof data.slug === 'string' && data.slug) || pubDraft.slug;
      const familyUrl = data.family_url || (slug ? '/f/' + slug + '/' : null);
      const receipt = data.receipt || (data.family && data.family.receipt) || null;
      const serverFamily = data.family && typeof data.family === 'object'
        ? data.family
        : { plan_kind: 'gift-coupon' };
      const zipBytes = withReceiptInZip(art.zipBytes, receipt, familyUrl, serverFamily);
      return {
        ok: true,
        ...art,
        zipBytes,
        slug,
        txHash: null,
        receipt,
        family_url: familyUrl,
        family: data.family || null,
        plan_kind: serverFamily.plan_kind || 'gift-coupon',
        mode: 'gift-coupon',
      };
    }

    const error = (data && typeof data.error === 'string' && data.error) || 'gift_birth_failed';
    return {
      ok: false,
      error,
      status: res ? res.status : 0,
      message: safeServerMessage(
        data && data.message,
        'Gift coupon could not open your family right now — your gift code was not used up. Please try again.'
      ),
    };
  } catch (e) {
    return {
      ok: false,
      error: 'network',
      message: 'Could not finish opening with your gift coupon — your code was not used up on purpose. Check your connection and try again.',
    };
  }
}

async function ensureChain(provider, chainId) {
  let chainHex;
  try {
    chainHex = await provider.request({ method: 'eth_chainId' });
  } catch (e) {
    const c = e && e.code !== undefined ? e.code : (e && e.data && e.data.code);
    if (c === 4001 || c === '4001') throw e;
    // Real EIP-1193 wallets implement eth_chainId. Tolerate only method-not-found (minimal providers); the server pins chainId server-side regardless.
    if (c === -32601 || /method not found|unknown method/i.test(errMessageText(e))) return;
    throw e;
  }
  const current = typeof chainHex === 'number' ? chainHex : parseInt(String(chainHex), 16);
  if (current === Number(chainId)) return;
  const hexId = '0x' + Number(chainId).toString(16);
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexId }] });
  } catch (e) {
    const inner = e && e.code !== undefined ? e.code : (e && e.data && e.data.originalError && e.data.originalError.code);
    if (inner !== 4902 || Number(chainId) !== 8453) throw e;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId: '0x2105',
        chainName: 'Base',
        nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
        rpcUrls: ['https://mainnet.base.org'],
        blockExplorerUrls: ['https://basescan.org'],
      }],
    });
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x2105' }] });
    } catch (sw2) {
      const c2 = sw2 && sw2.code;
      if (c2 === 4001 || c2 === '4001') throw sw2;
    }
  }
}

export async function payWithWallet({
  session,
  draft,
  provider,
  mode = 'eip3009',
  origin = defaultOrigin(),
  onStatus = () => {},
} = {}) {
  const tell = statusFn(onStatus);
  try {
    const cfg = await fetchPlan(origin);
    const v = validateDraft(draft);
    if (!v.ok) return { ok: false, error: v.error || 'bad_draft', message: v.message || 'Check your family details.' };
    if (!session || !session._id || !SESSIONS.has(session._id)) {
      return { ok: false, error: 'session_missing', message: 'Make your keys in this browser first — nothing left your wallet.' };
    }
    if (!provider || typeof provider.request !== 'function') {
      return { ok: false, error: 'no_wallet', message: 'No wallet was found in this browser — nothing left your wallet. You can run it free instead.' };
    }
    const vDraft = v.draft;
    const pubDraft = pubDraftOf(vDraft);
    const usdcAmount = Number(cfg.price_units) / 1e6;
    const shortPay = String(cfg.pay_to).slice(0, 6) + '…' + String(cfg.pay_to).slice(-4);
    const isMainPayee = String(cfg.pay_to).toLowerCase() === '0x25965899f4600b3aa5362ee4f34be95e5e62c934';
    const payeeText = cfg.pay_to_label && (isMainPayee || cfg.pay_to_label !== 'osoartist.eth') ? cfg.pay_to_label : shortPay;
    const valuesText = (draft && typeof draft.values === 'string' && draft.values !== '')
      ? draft.values
      : (vDraft.values || '');

    tell('Sealing your first memory in this browser…');
    let art;
    try {
      art = await buildFamilyArtifacts(session, { draft: vDraft, values: valuesText, origin, planKind: 'paid' });
    } catch (buildErr) {
      return { ok: false, error: 'build_failed', message: 'Could not seal your memory in this browser — nothing left your wallet. Check your values text and try again.' };
    }

    const accounts = await provider.request({ method: 'eth_requestAccounts' });
    const from = Array.isArray(accounts) ? accounts[0] : null;
    if (typeof from !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(from)) {
      return { ok: false, error: 'no_account', message: 'Your wallet did not share an account — nothing left your wallet.' };
    }
    const bind = await computeOwnerBind(vDraft, session.owner_pub);

    if (mode === 'plain') {
      const pad32hex = (hex) => String(hex).replace(/^0x/, '').padStart(64, '0');
      const data = '0xa9059cbb' + pad32hex(cfg.pay_to) + pad32hex(BigInt(cfg.price_units).toString(16));
      tell(`Waiting for your wallet — send exactly ${usdcAmount} USDC once to ${payeeText}…`);
      const txHash = await provider.request({
        method: 'eth_sendTransaction',
        params: [{ from, to: cfg.asset, value: '0x0', data }],
      });
      tell('Checking your transfer on Base…');
      const ownerSig = await signSessionMessage(session, plainTransferMessage(pubDraft.slug, bind, txHash));
      const body = {
        rail: 'plain-transfer',
        draft: pubDraft,
        owner_pub: session.owner_pub,
        recovery_kid: session.recovery_kid,
        capsule_sha256: art.capsule_sha256,
        door_sha256: art.door_sha256,
        txHash,
        signature: ownerSig,
      };
      const res = await postBirthJson(origin, body);
      const out = handleBirthResult(res, art, pubDraft.slug);
      if (out.ok) out.zipBytes = withReceiptInZip(out.zipBytes, out.receipt, out.family_url);
      return out;
    }

    await ensureChain(provider, cfg.chain_id);
    const now = Math.floor(Date.now() / 1000);
    const message = {
      from,
      to: cfg.pay_to,
      value: String(cfg.price_units),
      validAfter: String(now - 30),
      validBefore: String(now + 300),
      nonce: '0x' + bind,
    };
    const typedData = {
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
          { name: 'verifyingContract', type: 'address' },
        ],
        TransferWithAuthorization: [
          { name: 'from', type: 'address' },
          { name: 'to', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'validAfter', type: 'uint256' },
          { name: 'validBefore', type: 'uint256' },
          { name: 'nonce', type: 'bytes32' },
        ],
      },
      primaryType: 'TransferWithAuthorization',
      domain: {
        name: (cfg.eip712 && cfg.eip712.name) || 'USD Coin',
        version: (cfg.eip712 && cfg.eip712.version) || '2',
        chainId: Number(cfg.chain_id),
        verifyingContract: cfg.asset,
      },
      message,
    };
    tell(`Waiting for your wallet — confirm it says ${usdcAmount} USDC once to ${payeeText}…`);
    const sig = await provider.request({ method: 'eth_signTypedData_v4', params: [from, JSON.stringify(typedData)] });
    tell('Checking the signature…');
    tell('Settling on Base…');
    const body = {
      rail: 'x402-eip3009',
      draft: pubDraft,
      owner_pub: session.owner_pub,
      recovery_kid: session.recovery_kid,
      capsule_sha256: art.capsule_sha256,
      door_sha256: art.door_sha256,
      eip3009_signature: sig,
      authorization: message,
    };
    const res = await postBirthJson(origin, body);
    const out = handleBirthResult(res, art, pubDraft.slug);
    if (out.ok) out.zipBytes = withReceiptInZip(out.zipBytes, out.receipt, out.family_url);
    return out;
  } catch (e) {
    if (e && e.planPinMismatch) {
      return { ok: false, error: 'plan_invalid', message: 'Payment settings on this server look wrong — nothing left your wallet. Please try the free zip or contact us.' };
    }
    if (e && e.planInvalid) {
      return { ok: false, error: 'plan_unavailable', message: 'Payment settings could not be loaded — nothing left your wallet. Try again soon or run it free.' };
    }
    return mapPaymentError(e);
  }
}

export const payForFamily = payWithWallet;

export async function submitPlainTxHash({
  session,
  draft,
  txHash,
  origin = defaultOrigin(),
} = {}) {
  try {
    if (typeof txHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(txHash.trim())) {
      return { ok: false, error: 'bad_tx_hash', message: 'Paste the full transaction hash (0x followed by 64 hex characters) — nothing new was sent.' };
    }
    const cleanTx = txHash.trim();
    const v = validateDraft(draft);
    if (!v.ok) return { ok: false, error: v.error || 'bad_draft', message: v.message || 'Check your family details.' };
    if (!session || !session._id || !SESSIONS.has(session._id)) {
      return { ok: false, error: 'session_missing', message: 'Make your keys in this browser first — nothing new was sent.' };
    }
    const vDraft = v.draft;
    const pubDraft = pubDraftOf(vDraft);
    const bind = await computeOwnerBind(pubDraft, session.owner_pub);
    const signature = await signSessionMessage(session, plainTransferMessage(pubDraft.slug, bind, cleanTx));
    const valuesText = (draft && typeof draft.values === 'string' && draft.values !== '')
      ? draft.values
      : (vDraft.values || '');
    let art;
    try {
      art = await buildFamilyArtifacts(session, { draft: pubDraft, values: valuesText, origin, planKind: 'paid' });
    } catch {
      return { ok: false, error: 'build_failed', message: 'Could not seal your memory in this browser — nothing new was sent. Check your values text and try again.' };
    }
    const body = {
      rail: 'plain-transfer',
      draft: pubDraft,
      owner_pub: session.owner_pub,
      recovery_kid: session.recovery_kid,
      capsule_sha256: art.capsule_sha256,
      door_sha256: art.door_sha256,
      txHash: cleanTx,
      signature,
    };
    const res = await postBirthJson(origin, body);
    const out = handleBirthResult(res, art, pubDraft.slug);
    if (out.ok) out.zipBytes = withReceiptInZip(out.zipBytes, out.receipt, out.family_url);
    return out;
  } catch (e) {
    if (e && /not in this browser memory/i.test(errMessageText(e))) {
      return { ok: false, error: 'session_missing', message: 'Your owner key is no longer in this browser memory — nothing new was sent.' };
    }
    return mapPaymentError(e);
  }
}
