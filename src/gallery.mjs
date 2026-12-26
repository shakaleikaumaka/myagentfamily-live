// SPDX-License-Identifier: GPL-3.0-or-later
// Public "Families born here" gallery route — owned by lane family-album-3d.
// Owns ONLY:
//   GET /api/gallery/families -> { ok: true, count, families: [...] } (or degraded empty payload on KV error)
//   OPTIONS /api/gallery/families -> 204 (house CORS pattern, same as peer.mjs / api-core.mjs)
//   other methods on that path -> 405 JSON; every other path -> null (pass).
//
// Visibility rule (takedown-first + born-only):
//   Only `fam:<slug>` records with status === 'born', a non-empty string owner_pub, and a house-valid,
//   non-blocklisted slug are listed. Unclaimed claims/holds live under `claim:` / `hold:` keys (never listed)
//   and `block:<slug>` markers or `taken-down` / `blocked` statuses always win.
// Never emitted: values, receipt / tx / tx_hash, owner_pub, payer, claim, made_by tokens, hold data, IPs, KV keys.
import { SLUG_RE, slugBlocked } from './shared.mjs';

const OWNED_PATH = '/api/gallery/families';
const MAX_LIST_PAGES = 5;
const LIST_PAGE_LIMIT = 1000;
const GET_CONCURRENCY = 24;
const MAX_RETURNED = 24;
const PRE_BLOCK_SLICE = 64;
const CACHE_TTL_MS = 15_000;

const PLATE_SLUGS = Object.freeze([
  'jai-first-light',
  'journey-arc',
  'three-homes',
  'three-sanctuaries',
  'temple-sanctuary',
  'fork-garden',
  'family-circle',
  'family-born',
  'devcon8-sanctuary'
]);

const SEC_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY'
};

// Per-KV-binding in-isolate cache (WeakMap keyed by env.FAMILIES so test envs / namespaces never share memory).
const CACHE_BY_KV = new WeakMap();

let cacheEpoch = 0;
export function __clearGalleryCacheForTests() {
  // Bump a generation stamp so every WeakMap entry is treated as stale (WeakMap itself is const).
  cacheEpoch += 1;
}

function jsonRes(body, status = 200, cacheControl = 'public, max-age=20', extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cacheControl,
      ...SEC_HEADERS,
      ...extraHeaders
    }
  });
}

// House slug rule from shared.mjs SLUG_RE plus kv.mjs format guards and house blocklist.
function isValidPublicSlug(s) {
  return (
    typeof s === 'string' &&
    SLUG_RE.test(s) &&
    s.length <= 32 &&
    !s.includes('--') &&
    !slugBlocked(s)
  );
}

// Slice to at most max UTF-16 code units (so .length <= max holds) without cutting a surrogate pair in half.
function sliceSafe(s, max) {
  let out = String(s).slice(0, max);
  if (out.length) {
    const code = out.charCodeAt(out.length - 1);
    if (code >= 0xd800 && code <= 0xdbff) out = out.slice(0, -1);
  }
  return out;
}

function cleanText(value, maxLen) {
  if (value === undefined || value === null) return '';
  const s = String(value)
    .normalize('NFC')
    .replace(/[<>\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return sliceSafe(s, maxLen).trim();
}

function cleanEmoji(value) {
  if (value === undefined || value === null) return '✨';
  const s = String(value)
    .replace(/[\u0000-\u001f\u007f<>"'&`]/g, '')
    .replace(/\s+/g, '')
    .trim();
  if (!s) return '✨';
  return sliceSafe(s, 8) || '✨';
}

function normalizeLang(lang) {
  return lang === 'zh' || lang === 'th' || lang === 'en' ? lang : 'en';
}

function bornSortMs(rec) {
  if (!rec || typeof rec.born !== 'string') return 0;
  const t = Date.parse(rec.born);
  return Number.isFinite(t) ? t : 0;
}

function normalizeBorn(rec) {
  if (!rec || typeof rec.born !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}/.test(rec.born)) return null;
  return Number.isFinite(Date.parse(rec.born)) ? rec.born : null;
}

// Deterministic FNV-1a hash of slug -> one of the 9 existing MuShaKa plates.
export function galleryCoverPlate(slug) {
  const s = String(slug || '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return PLATE_SLUGS[(h >>> 0) % PLATE_SLUGS.length];
}

function toPublicFamily(rec) {
  const slug = rec.slug;
  const agents = [];
  if (Array.isArray(rec.agents)) {
    for (const a of rec.agents) {
      if (!a || typeof a !== 'object' || Array.isArray(a)) continue;
      if (agents.length >= 5) break;
      agents.push({
        name: cleanText(a.name, 40) || cleanText(a.slug, 40) || 'agent',
        role: cleanText(a.role, 40) || 'helper',
        emoji: cleanEmoji(a.emoji)
      });
    }
  }
  return {
    slug,
    name: cleanText(rec.name, 80) || slug,
    lang: normalizeLang(rec.lang),
    born: normalizeBorn(rec.born),
    agents,
    cover_plate: galleryCoverPlate(slug),
    url: '/f/' + slug + '/'
  };
}

async function mapWithConcurrency(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  const n = Math.max(1, Math.min(limit, items.length));
  const runners = [];
  for (let i = 0; i < n; i++) runners.push(worker());
  await Promise.all(runners);
  return out;
}

async function readJsonObject(kv, key) {
  const raw = await kv.get(key);
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    try {
      const v = JSON.parse(raw);
      return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  }
  return typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
}

async function loadFamiliesFromKv(kv) {
  // 1 · Bounded cursor pagination over `fam:` keys, deduped by key name.
  const keys = [];
  const seenKeys = new Set();
  let cursor;
  let lastCursor = null;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const opts = { prefix: 'fam:', limit: LIST_PAGE_LIMIT };
    if (cursor) opts.cursor = cursor;
    const res = await kv.list(opts);
    const listed = res && Array.isArray(res.keys) ? res.keys : [];
    for (const k of listed) {
      const name = k && typeof k.name === 'string' ? k.name : '';
      if (!name.startsWith('fam:') || seenKeys.has(name)) continue;
      seenKeys.add(name);
      keys.push(name);
    }
    if (!res || res.list_complete !== false || !res.cursor || res.cursor === lastCursor) break;
    lastCursor = res.cursor;
    cursor = res.cursor;
  }

  // 2 · Fetch candidate records with bounded concurrency (KV errors bubble to graceful degraded handler).
  const records = await mapWithConcurrency(keys, GET_CONCURRENCY, (key) => readJsonObject(kv, key));

  // 3 · Strict birth + slug filtering.
  const candidates = [];
  for (let i = 0; i < keys.length; i++) {
    const rec = records[i];
    if (!rec || typeof rec !== 'object') continue;
    if (rec.status !== 'born') continue;
    if (rec.blocked === true) continue;
    if (typeof rec.owner_pub !== 'string' || rec.owner_pub.trim().length === 0) continue;
    if (!isValidPublicSlug(rec.slug)) continue;
    if (keys[i].slice(4) !== rec.slug) continue;
    candidates.push(rec);
  }

  // 4 · Sort newest `born` first, deterministic slug-ascending tie-break.
  candidates.sort((a, b) => {
    const diff = bornSortMs(b) - bornSortMs(a);
    if (diff !== 0) return diff;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  // 5 · Belt-and-suspenders takedown check: `block:<slug>` marker beats a stale status field.
  const head = candidates.slice(0, PRE_BLOCK_SLICE);
  const blockFlags = await mapWithConcurrency(head, GET_CONCURRENCY, async (rec) => {
    const raw = await kv.get('block:' + rec.slug);
    return raw !== null && raw !== undefined;
  });

  const families = [];
  for (let i = 0; i < head.length && families.length < MAX_RETURNED; i++) {
    if (blockFlags[i]) continue;
    families.push(toPublicFamily(head[i]));
  }

  return { ok: true, count: families.length, families };
}

async function getGalleryPayload(env) {
  const kv = env && env.FAMILIES;
  const emptyDegraded = () => ({ ok: true, families: [], count: 0, degraded: true });
  if (!kv || typeof kv.list !== 'function' || typeof kv.get !== 'function') return emptyDegraded();

  let entry = CACHE_BY_KV.get(kv);
  if (!entry || entry.epoch !== cacheEpoch) {
    entry = { epoch: cacheEpoch, at: 0, value: null, inflight: null };
    CACHE_BY_KV.set(kv, entry);
  }
  if (entry.value && Date.now() - entry.at < CACHE_TTL_MS) return entry.value;
  if (entry.inflight) return entry.inflight;

  entry.inflight = (async () => {
    try {
      const payload = await loadFamiliesFromKv(kv);
      entry.at = Date.now();
      entry.value = payload;
      return payload;
    } catch (e) {
      try {
        console.log(JSON.stringify({ route: 'gallery', ok: false, reason: e && /^[A-Za-z]{1,30}$/.test(String(e.name || '')) ? String(e.name) : 'Error' }));
      } catch { /* logging best effort */ }
      return emptyDegraded();
    } finally {
      entry.inflight = null;
    }
  })();
  return entry.inflight;
}

export async function handleGallery(request, env, ctx, url) {
  let pathname;
  try {
    pathname = url && typeof url.pathname === 'string' ? url.pathname : new URL(request.url).pathname;
  } catch {
    return null;
  }
  if (pathname !== OWNED_PATH) return null;

  const method = String(request?.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '600',
        ...SEC_HEADERS
      }
    });
  }
  if (method !== 'GET') {
    return jsonRes({ ok: false, error: 'method_not_allowed', message: 'Use GET for this endpoint.' }, 405, 'no-store', { Allow: 'GET, OPTIONS' });
  }

  try {
    const payload = await getGalleryPayload(env);
    return jsonRes(payload, 200, 'public, max-age=20');
  } catch {
    // Belt-and-suspenders: never throw an HTML 500 onto home page load.
    return jsonRes({ ok: true, families: [], count: 0, degraded: true }, 200, 'public, max-age=20');
  }
}
