// SPDX-License-Identifier: GPL-3.0-or-later
// Canonical, browser-safe helpers shared by the Worker, the browser client and tests. Zero dependencies, no node: imports.
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
export const ROLES = Object.freeze(['door-steward', 'storyteller', 'helper', 'musician', 'guardian', 'teacher', 'voice', 'reviewer', 'keeper']);
export const HOMES = Object.freeze(['muse', 'grok', 'claude', 'gemini', 'llama', 'deepseek', 'qwen', 'mistral', 'taurus', 'other']);
// Reserved routes + brands + FAMILY SHIELD tokens (checked per hyphen-delimited token and as whole slug).
export const BLOCKED_TOKENS = Object.freeze(new Set([
  'api', 'f', 'new', 'claim', 'seal', 'takedown', 'admin', 'health', 'assets', 'i18n', 'humans', 'well-known', 'llms', 'openapi', 'plan',
  'official', 'support', 'root', 'system', 'null', 'undefined',
  '4seas', '4c', 'ethchiangmai', 'ethereum', 'metamask', 'peer', 'kleros', 'swarm', 'filecoin', 'arweave', 'storj', 'taurus', 'muse', 'grok',
  'ham', 'hamagents', 'navpoint', 'kew', 'brent', 'blake', 'greg', 'jordan', 'jordanham', 'spector', 'mahalo'
]));

export function slugify(text) {
  return String(text || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 32)
    .replace(/^-+|-+$/g, '');
}

const COMPACT_SHIELD_BLOCK = Object.freeze(['brentham', 'blakeham', 'gregham', 'hamagents', 'navpoint', 'jordanham']);
export function slugBlocked(slug) {
  const s = String(slug || '').toLowerCase();
  const compact = s.replace(/-/g, '');
  if (BLOCKED_TOKENS.has(s) || BLOCKED_TOKENS.has(compact)) return true;
  if (COMPACT_SHIELD_BLOCK.some((w) => compact.includes(w))) return true;
  return s.split('-').some((t) => BLOCKED_TOKENS.has(t));
}

export function jcs(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(jcs).join(',') + ']';
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + jcs(value[k])).join(',') + '}';
}

export async function sha256Hex(data) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const cleanName = (v, max) => {
  const s = String(v ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!s || s.length > max || /[<>\u0000-\u001f\u007f]/.test(s)) return null;
  return s;
};

export const FAMILY_LANGS = Object.freeze(['en', 'zh', 'th']);
// Canonical family page language: 'en' | 'zh' | 'th'. Undefined defaults to 'en';
// Chinese locale spellings (zh-CN, zh-TW, zh-Hans, zh_cn, ...) normalise to 'zh'. Invalid → null.
export function normalizeFamilyLang(value) {
  if (value === undefined) return 'en';
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase().replace(/_/g, '-');
  if (s === 'en' || s === 'th') return s;
  if (s === 'zh' || s.startsWith('zh-')) return 'zh';
  return null;
}

export function validateDraft(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'bad_body', message: 'Send a JSON object for the family.' };
  const name = cleanName(body.name, 40);
  if (!name || name.length < 2) return { ok: false, error: 'bad_name', message: 'Family name must be 2–40 characters, no angle brackets.' };
  const slug = body.slug !== undefined && body.slug !== '' ? String(body.slug).trim().toLowerCase() : slugify(name);
  if (!SLUG_RE.test(slug) || slug.includes('--') || slug.length < 2 || slug.length > 32) {
    return { ok: false, error: 'bad_slug', message: 'Pick a short web name (2–32 letters a–z, numbers, single hyphens).' };
  }
  if (slugBlocked(slug)) return { ok: false, error: 'blocked_slug', message: 'Please pick another name — that web address is kept for a door or reserved.' };
  const lang = normalizeFamilyLang(body.lang);
  if (!lang) return { ok: false, error: 'bad_lang', message: 'Language must be en, zh, or th.' };
  let steward;
  if (body.steward !== undefined && body.steward !== null && String(body.steward).trim() !== '') {
    steward = cleanName(body.steward, 24);
    if (!steward) return { ok: false, error: 'bad_steward', message: 'Your first name: up to 24 characters, no angle brackets.' };
  }
  if (!Array.isArray(body.agents) || body.agents.length < 1 || body.agents.length > 5) {
    return { ok: false, error: 'bad_agents', message: 'Pick between 1 and 5 agents for your family.' };
  }
  const agents = [];
  const seenSlugs = new Set();
  for (let i = 0; i < body.agents.length; i++) {
    const a = body.agents[i] || {};
    const aname = cleanName(a.name, 24);
    if (!aname) return { ok: false, error: 'bad_agent_name', message: 'Each agent needs a name up to 24 characters, no angle brackets.' };
    let role = String(a.role || 'helper').toLowerCase().replace(/[ _]+/g, '-');
    if (!ROLES.includes(role)) return { ok: false, error: 'bad_role', message: 'Pick a role from the list for each agent.' };
    let aslug = a.slug ? slugify(a.slug) : slugify(aname) || ('agent-' + (i + 1));
    if (!SLUG_RE.test(aslug)) aslug = 'agent-' + (i + 1);
    if (seenSlugs.has(aslug)) aslug = (aslug.slice(0, 27) + '-' + (i + 1)).replace(/-{2,}/g, '-');
    seenSlugs.add(aslug);
    const emoji = String(a.emoji || '🌺').trim().slice(0, 16) || '🌺';
    let home = String(a.home || 'other').toLowerCase().trim();
    if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(home)) home = 'other';
    agents.push({ slug: aslug, name: aname, emoji, role, home });
  }
  let values = '';
  if (body.values !== undefined && body.values !== null) {
    values = String(body.values).replace(/\u0000/g, '').slice(0, 2000);
  }
  const draft = { slug, name, lang, agents, values_public: body.values_public === true };
  if (steward) draft.steward = steward;
  if (values) draft.values = values;
  if (body.made_by && typeof body.made_by === 'object' && !Array.isArray(body.made_by)) {
    const ag = cleanName(body.made_by.agent, 60) || 'agent';
    const model = cleanName(body.made_by.model, 80);
    const lab = cleanName(body.made_by.lab, 40);
    draft.made_by = { agent: ag, ...(model ? { model } : {}), ...(lab ? { lab } : {}) };
  }
  if (typeof body.owner_pub === 'string' && body.owner_pub.length <= 160 && /^[A-Za-z0-9+:_/=-]+$/.test(body.owner_pub)) {
    draft.owner_pub = body.owner_pub;
  }
  return { ok: true, draft };
}

// Fixed field set — never add optional keys conditionally here.
export function canonicalDraftCore(draft) {
  return {
    slug: draft.slug,
    name: draft.name,
    steward: draft.steward || '',
    lang: draft.lang,
    agents: draft.agents.map((a) => ({ slug: a.slug, name: a.name, emoji: a.emoji, role: a.role }))
  };
}

export async function computeDraftHash(draft) {
  return sha256Hex(jcs(canonicalDraftCore(draft)));
}

export async function computeOwnerBind(draft, ownerPub) {
  return sha256Hex(jcs({ ...canonicalDraftCore(draft), owner_pub: String(ownerPub) }));
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export const CREDIT_LINE = 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';
export const KEPT_ONCE_LINE = 'opens your family; its page is kept as long as it is kept — if that ever changes we tell you first, and your folder is always yours.';

export function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function hexToBytes(hex) {
  const h = String(hex || '').replace(/^0x/, '');
  if (!/^[0-9a-fA-F]*$/.test(h) || h.length % 2) return null;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export function bytesToBase64Url(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
export function base64UrlToBytes(str) {
  const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 === 0 ? s : s + '='.repeat(4 - (s.length % 4));
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
// Canonical owner_pub format everywhere: "ed25519:<base64url of 32-byte raw public key>"
export function formatOwnerPub(raw32) {
  const b = raw32 instanceof Uint8Array ? raw32 : new Uint8Array(raw32);
  if (b.length !== 32) throw new Error('owner public key must be 32 bytes');
  return 'ed25519:' + bytesToBase64Url(b);
}
export function parseEd25519Pub(ownerPub) {
  const s = String(ownerPub || '');
  if (!s.startsWith('ed25519:')) return null;
  try {
    const b = base64UrlToBytes(s.slice(8));
    return b.length === 32 ? b : null;
  } catch { return null; }
}
export async function verifyEd25519Hex(ownerPub, messageStringOrBytes, sigHex) {
  const pub = parseEd25519Pub(ownerPub);
  const sig = hexToBytes(sigHex);
  if (!pub || !sig || sig.length !== 64) return false;
  const msg = typeof messageStringOrBytes === 'string' ? new TextEncoder().encode(messageStringOrBytes) : messageStringOrBytes;
  try {
    const key = await globalThis.crypto.subtle.importKey('raw', pub, { name: 'Ed25519' }, false, ['verify']);
    return await globalThis.crypto.subtle.verify('Ed25519', key, sig, msg);
  } catch { return false; }
}
export function encodeDraftFragment(obj) {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}
export function decodeDraftFragment(str) {
  try { return JSON.parse(new TextDecoder().decode(base64UrlToBytes(str))); } catch { return null; }
}
export const plainTransferMessage = (slug, bindHex, txHash) => `ohana-family-plain-v1\n${slug}\n${bindHex}\n${String(txHash).toLowerCase()}`;
export const claimMessage = (slug, tokenHashHex, ownerPub) => `ohana-family-claim-v1\n${slug}\n${tokenHashHex}\n${ownerPub}`;

// Deterministic binary pack of a capsule's files — identical bytes on every network so sha256 compares apples to apples.
// Format: ASCII "OCP1" (4B) | uint32 count BE | per entry sorted by path: uint16 pathLen BE, path UTF-8, uint32 dataLen BE, data bytes.
export function packCapsuleFiles(entries) {
  const list = [...entries].map(([p, b]) => [String(p), typeof b === 'string' ? new TextEncoder().encode(b) : (b instanceof Uint8Array ? b : new Uint8Array(b))])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const enc = new TextEncoder();
  const parts = [new TextEncoder().encode('OCP1')];
  const head = new DataView(new ArrayBuffer(4)); head.setUint32(0, list.length); parts.push(new Uint8Array(head.buffer));
  for (const [p, data] of list) {
    const pb = enc.encode(p);
    const h = new ArrayBuffer(2); new DataView(h).setUint16(0, pb.length);
    parts.push(new Uint8Array(h), pb);
    const lh = new ArrayBuffer(4); new DataView(lh).setUint32(0, data.length);
    parts.push(new Uint8Array(lh), data);
  }
  const total = parts.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of parts) { out.set(a, off); off += a.length; }
  return out;
}

export function unpackCapsuleFiles(packBytes) {
  const b = packBytes instanceof Uint8Array ? packBytes : new Uint8Array(packBytes);
  if (b.length < 8 || new TextDecoder().decode(b.subarray(0, 4)) !== 'OCP1') throw new Error('not an OCP1 capsule pack');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let off = 4;
  const count = dv.getUint32(off); off += 4;
  const out = new Map();
  for (let i = 0; i < count; i++) {
    const pl = dv.getUint16(off); off += 2;
    const p = new TextDecoder().decode(b.subarray(off, off + pl)); off += pl;
    const dl = dv.getUint32(off); off += 4;
    out.set(p, b.slice(off, off + dl)); off += dl;
  }
  return out;
}

export async function packSha256Hex(entries) {
  return sha256Hex(packCapsuleFiles(entries));
}
