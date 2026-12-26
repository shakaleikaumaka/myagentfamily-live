// SPDX-License-Identifier: GPL-3.0-or-later
// $12 family gift coupons — public code check, admin mint/revoke/list (header-auth, POST-only),
// and the `gift-coupon` rail reservation/redeem core used by handleBirth.
// Laws kept here:
//  - Raw coupon codes are NEVER stored in KV (keys or values) and NEVER logged. Only sha256 hex hashes key records.
//  - `label_private` is a private admin note ONLY: never in public /check, never in family/receipt, never in pages or logs.
//  - Gift receipts are 100% honest: paid_onchain:false, tx:null — never a BaseScan link or fake tx hash.
//  - body.gift_code is NEVER read on x402-eip3009 or plain-transfer rails (handleBirth only calls in on rail === 'gift-coupon').
import { sha256Hex, bytesToHex, computeDraftHash, normalizeFamilyLang } from './shared.mjs';
import {
  getFamily,
  putHold,
  getHold,
  deleteHold,
  slugState,
  saveFamily,
  rateLimit,
  verifyFamilyConsistency
} from './kv.mjs';

export const COUPON_VALUE_USD = 12;
export const COUPON_HOUSE_MAX_USES = 500;
export const COUPON_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'; // 30 unambiguous chars (no 0/O/1/I/L)
export const COUPON_CODE_RE = /^FAM[23456789ABCDEFGHJKMNPQRSTVWXYZ]{16}$/;

export const COUPON_MINT_NOTE =
  'Save these gift links now — for your security the server stores only code hashes, so full codes cannot be listed later.';
export const COUPON_RECEIPT_MESSAGE =
  'Opened with a $12 family gift coupon — hosting fee gifted, $0 paid at checkout.';
const COUPON_UNAVAILABLE_MESSAGE =
  'That gift code did not work — check the code or ask the person who gave it to you. Your code was not used up.';

const CHECK_RL_LIMIT = 20;
const CHECK_RL_WINDOW_SEC = 60;
const BIRTH_RL_LIMIT = 20;
const BIRTH_RL_WINDOW_SEC = 60;
const ADMIN_RL_LIMIT = 30;
const ADMIN_RL_WINDOW_SEC = 60;

const CHECK_MAX_BODY = 4 * 1024; // 4 KB
const ADMIN_MAX_BODY = 16 * 1024; // 16 KB

const SEC_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY'
};

function jsonRes(obj, status = 200, extraHeaders = {}) {
  return Response.json(obj, {
    status,
    headers: { 'cache-control': 'no-store', ...SEC_HEADERS, ...extraHeaders }
  });
}

const SAFE_REASON = /^[a-z0-9_]{1,40}$/;
function safeLog(route, ok, reason) {
  const why = typeof reason === 'string' && SAFE_REASON.test(reason) ? reason : 'error';
  try {
    console.log(JSON.stringify({ route, ok: Boolean(ok), reason: why }));
  } catch {
    // Logging must never break a response.
  }
}

// ---------------------------------------------------------------------------
// Per-binding isolate state (WeakMap keyed by env.FAMILIES so tests/envs never share memory)
// ---------------------------------------------------------------------------
const ISOLATE_LOCAL = new WeakMap();
function localState(env) {
  const kv = env && env.FAMILIES;
  if (kv && (typeof kv === 'object' || typeof kv === 'function')) {
    let st = ISOLATE_LOCAL.get(kv);
    if (!st) {
      st = { locks: new Map(), mintReserved: 0, mintKnown: 0, mintKnownValid: false };
      ISOLATE_LOCAL.set(kv, st);
    }
    return st;
  }
  return { locks: new Map(), mintReserved: 0, mintKnown: 0, mintKnownValid: false };
}

// Per-key in-isolate async mutex (promise chain) — same proven pattern as kv.mjs consumeClaimAndBind.
async function withLock(env, lockKey, fn) {
  const st = localState(env);
  const prev = st.locks.get(lockKey) || Promise.resolve();
  let releaseGate;
  const gate = new Promise((resolve) => { releaseGate = resolve; });
  const tail = prev.then(() => gate);
  st.locks.set(lockKey, tail);
  await prev;
  try {
    return await fn();
  } finally {
    releaseGate();
    if (st.locks.get(lockKey) === tail) st.locks.delete(lockKey);
  }
}

// ---------------------------------------------------------------------------
// Code normalization, hashing, display formatting
// ---------------------------------------------------------------------------
export function normalizeGiftCode(raw) {
  return String(raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '');
}

export function formatDisplayCode(normalized) {
  const s = String(normalized || '');
  if (s.length !== 19) return s;
  return `FAM-${s.slice(3, 7)}-${s.slice(7, 11)}-${s.slice(11, 15)}-${s.slice(15, 19)}`;
}

function formatUnavailableBirth() {
  return {
    status: 400,
    logCode: 'gift_code_unavailable',
    body: { ok: false, error: 'gift_code_unavailable', message: COUPON_UNAVAILABLE_MESSAGE, retryable: false }
  };
}

function clientIp(request) {
  const h = request && request.headers;
  if (!h || typeof h.get !== 'function') return 'local';
  const xff = String(h.get('x-forwarded-for') || '').split(',')[0].trim();
  return h.get('cf-connecting-ip') || xff || 'local';
}

async function ipHashFor(env, purpose, request) {
  return (await sha256Hex(`${purpose}:${env.RL_SALT || 'ohana'}:${clientIp(request)}`)).slice(0, 24);
}

async function readJsonKV(env, key) {
  const raw = await env.FAMILIES.get(key);
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function readIntKV(env, key) {
  try {
    const raw = await env.FAMILIES.get(key);
    const n = parseInt(String(raw ?? '0'), 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

function couponKvTtlSeconds(rec) {
  const expMs = Date.parse(rec && rec.expires_at);
  if (!Number.isFinite(expMs)) return 3600;
  return Math.max(60, Math.ceil((expMs - Date.now()) / 1000) + 60); // seconds until expiry + 60s margin, min 60
}

async function putCouponRecord(env, codeHash, rec) {
  await env.FAMILIES.put('giftcode:' + codeHash, JSON.stringify(rec), {
    expirationTtl: couponKvTtlSeconds(rec)
  });
}

// Count authoritative used slots from slot markers (0 .. max_uses - 1). Bounded: max_uses <= 25.
async function countUsedSlots(env, codeHash, maxUses) {
  const max = Math.max(0, Math.min(25, Math.trunc(Number(maxUses) || 0)));
  const keys = [];
  for (let s = 0; s < max; s++) keys.push('giftuse:' + codeHash + ':' + s);
  let used = 0;
  // Small batches of parallel reads (<= 25 keys total per code).
  const raws = await Promise.all(keys.map((k) => env.FAMILIES.get(k).catch(() => null)));
  for (const r of raws) if (r !== null && r !== undefined) used += 1;
  return used;
}

function isCouponLive(rec, nowMs = Date.now()) {
  if (!rec || typeof rec !== 'object') return false;
  if (rec.active !== true) return false;
  const expMs = Date.parse(rec.expires_at);
  return Number.isFinite(expMs) && expMs > nowMs;
}

async function readBodyCapped(request, maxBytes) {
  const cl = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(cl) && cl > maxBytes) return { tooLarge: true };
  let text = '';
  try {
    text = await request.text();
  } catch {
    return { badJson: true };
  }
  if (new TextEncoder().encode(text).length > maxBytes) return { tooLarge: true };
  try {
    const parsed = JSON.parse(text || 'null');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { badJson: true };
    return { body: parsed };
  } catch {
    return { badJson: true };
  }
}

// ---------------------------------------------------------------------------
// Public check
// ---------------------------------------------------------------------------
async function handleCouponCheck(request, env) {
  const ipHash = await ipHashFor(env, 'gift-check-rl', request);
  let allowed = true;
  try {
    allowed = await rateLimit(env, 'gift-check-ip-h', ipHash, CHECK_RL_LIMIT, CHECK_RL_WINDOW_SEC);
  } catch {
    allowed = true; // house pattern: rate-limit mirror outage never hard-blocks check
  }
  if (allowed === false) {
    return jsonRes(
      { ok: false, error: 'rate_limited', message: 'Too many code checks from this network — please try again in a minute.' },
      429
    );
  }

  const rb = await readBodyCapped(request, CHECK_MAX_BODY);
  if (rb.tooLarge) return jsonRes({ ok: false, error: 'body_too_large', message: 'Request body is too large.' }, 413);
  if (rb.badJson) return jsonRes({ ok: false, error: 'bad_json', message: 'Send a valid JSON object.' }, 400);

  const invalidBody = { ok: true, valid: false, value_usd: COUPON_VALUE_USD, remaining_uses: 0, expires_at: null };
  const raw = typeof rb.body.code === 'string' ? rb.body.code : '';
  const norm = normalizeGiftCode(raw);
  if (!COUPON_CODE_RE.test(norm)) {
    // Format invalid: uniform invalid response, zero coupon KV reads/writes.
    return jsonRes(invalidBody, 200);
  }

  const codeHash = await sha256Hex(norm);
  const rec = await readJsonKV(env, 'giftcode:' + codeHash);
  if (!isCouponLive(rec) || env.COUPONS_PAUSED === '1') {
    return jsonRes(invalidBody, 200);
  }

  const used = await countUsedSlots(env, codeHash, rec.max_uses);
  const maxUses = Math.max(1, Math.min(25, Math.trunc(Number(rec.max_uses) || 1)));
  const remaining = Math.max(0, maxUses - used);
  if (remaining <= 0) return jsonRes(invalidBody, 200);

  return jsonRes(
    { ok: true, valid: true, value_usd: COUPON_VALUE_USD, remaining_uses: remaining, expires_at: rec.expires_at },
    200
  );
}

// ---------------------------------------------------------------------------
// Admin auth (header only, POST only, dark 404 when COUPON_ADMIN_KEY unset/short)
// ---------------------------------------------------------------------------
async function sha256Bytes(str) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(str)));
  return new Uint8Array(buf);
}

function constantTimeEqual32(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.length !== 32 || b.length !== 32) return false;
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function extractAdminCredential(request) {
  const h = request.headers;
  const primary = h.get('x-coupon-admin');
  if (typeof primary === 'string' && primary.trim()) return primary.trim();
  const authz = h.get('authorization');
  if (typeof authz === 'string') {
    const m = /^Bearer\s+(.+)$/i.exec(authz.trim());
    if (m && m[1].trim()) return m[1].trim();
  }
  return '';
}

async function checkAdminAccess(request, env, url) {
  const configured =
    typeof env.COUPON_ADMIN_KEY === 'string' && env.COUPON_ADMIN_KEY.length >= 24 ? env.COUPON_ADMIN_KEY : '';
  if (!configured) {
    // Dark until configured — indistinguishable from nonexistent route.
    return { ok: false, res: jsonRes({ ok: false, error: 'not_found' }, 404) };
  }
  if (request.method.toUpperCase() !== 'POST') {
    return {
      ok: false,
      res: jsonRes({ ok: false, error: 'method_not_allowed', message: 'Use POST for coupon admin routes.' }, 405, { allow: 'POST' })
    };
  }
  // Never accept credentials in URLs — refuse any ?key= attempt outright.
  if (url.searchParams.has('key') || url.searchParams.has('admin_key')) {
    return { ok: false, res: jsonRes({ ok: false, error: 'unauthorized', message: 'Admin credentials are accepted in headers only.' }, 401) };
  }
  const ipHash = await ipHashFor(env, 'gift-admin-rl', request);
  let allowed = true;
  try {
    allowed = await rateLimit(env, 'coupon-admin-ip-h', ipHash, ADMIN_RL_LIMIT, ADMIN_RL_WINDOW_SEC);
  } catch {
    allowed = true;
  }
  if (allowed === false) {
    return { ok: false, res: jsonRes({ ok: false, error: 'rate_limited', message: 'Too many admin requests — try again in a minute.' }, 429) };
  }

  const cred = extractAdminCredential(request);
  if (!cred) {
    return { ok: false, res: jsonRes({ ok: false, error: 'unauthorized', message: 'Admin header x-coupon-admin required.' }, 401) };
  }
  const [credDigest, expectedDigest] = await Promise.all([sha256Bytes(cred), sha256Bytes(configured)]);
  if (!constantTimeEqual32(credDigest, expectedDigest)) {
    return { ok: false, res: jsonRes({ ok: false, error: 'unauthorized', message: 'Admin credential is not valid.' }, 401) };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Admin batch indexes (bounded: lifetime minted uses <= 500 & max_uses >= 1
//  ⇒ at most 500 coupon records and at most 500 batches can EVER exist).
// Stored values contain ONLY code hashes — never raw codes, never labels.
// ---------------------------------------------------------------------------
async function readBatchIds(env) {
  const arr = await readJsonKV(env, 'giftbatches');
  if (!Array.isArray(arr)) return [];
  return arr.filter((x) => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x)).slice(0, COUPON_HOUSE_MAX_USES);
}

async function writeBatchIndex(env, batchId, entries, expiresAt) {
  const cleanEntries = entries.map((codeHash) => ({
    code_kv_hash: codeHash,
    id_hash_prefix: codeHash.slice(0, 12)
  }));
  await env.FAMILIES.put('giftbatch:' + batchId, JSON.stringify(cleanEntries));
  const prevIds = await readBatchIds(env);
  const nextIds = [batchId, ...prevIds.filter((id) => id !== batchId)].slice(0, COUPON_HOUSE_MAX_USES);
  await env.FAMILIES.put('giftbatches', JSON.stringify(nextIds));
}

async function collectBatchCouponHashes(env, batchId) {
  const entries = await readJsonKV(env, 'giftbatch:' + batchId);
  if (!Array.isArray(entries)) return [];
  const out = [];
  const seen = new Set();
  for (const e of entries) {
    const h = typeof e === 'string' ? e : (e && typeof e.code_kv_hash === 'string' ? e.code_kv_hash : '');
    if (/^[0-9a-f]{64}$/.test(h) && !seen.has(h)) {
      seen.add(h);
      out.push(h);
    }
  }
  return out;
}

async function collectAllCouponHashes(env) {
  const ids = await readBatchIds(env);
  const seen = new Set();
  for (const id of ids) {
    const hashes = await collectBatchCouponHashes(env, id);
    for (const h of hashes) seen.add(h);
  }
  return [...seen];
}

function mapLimit(items, limit, fn) {
  // Simple bounded concurrency pool.
  const out = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const my = idx++;
      out[my] = await fn(items[my], my);
    }
  }
  const n = Math.max(1, Math.min(limit, items.length));
  return Promise.all(Array.from({ length: n }, worker)).then(() => out);
}

// ---------------------------------------------------------------------------
// Admin handlers
// ---------------------------------------------------------------------------
function cleanPrivateLabel(raw) {
  if (raw === undefined) return { ok: true, value: '' };
  if (typeof raw !== 'string') return { ok: false };
  const trimmed = raw.trim();
  if (trimmed.length > 80) return { ok: false };
  const cleaned = trimmed.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').trim();
  return { ok: true, value: cleaned.slice(0, 80) };
}

function randomCouponNormalized() {
  // Rejection sampling over 30-char alphabet: zero modulo bias, ~78.5 bits entropy per code.
  const chars = new Array(16);
  let filled = 0;
  while (filled < 16) {
    const buf = new Uint8Array(32);
    globalThis.crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && filled < 16; i++) {
      if (buf[i] >= 240) continue; // 240 = 8 * 30
      chars[filled++] = COUPON_ALPHABET[buf[i] % 30];
    }
  }
  return 'FAM' + chars.join('');
}

async function handleAdminMint(request, env, url) {
  const rb = await readBodyCapped(request, ADMIN_MAX_BODY);
  if (rb.tooLarge) return jsonRes({ ok: false, error: 'body_too_large', message: 'Request body is too large (max 16 KB).' }, 413);
  if (rb.badJson) return jsonRes({ ok: false, error: 'bad_json', message: 'Send a valid JSON object.' }, 400);
  const body = rb.body;

  const count = body.count === undefined ? 1 : body.count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 50) {
    return jsonRes({ ok: false, error: 'bad_count', message: 'count must be an integer from 1 to 50.' }, 400);
  }
  const maxUses = body.max_uses === undefined ? 1 : body.max_uses;
  if (typeof maxUses !== 'number' || !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 25) {
    return jsonRes({ ok: false, error: 'bad_max_uses', message: 'max_uses must be an integer from 1 to 25.' }, 400);
  }
  const days = body.days === undefined ? 90 : body.days;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 365) {
    return jsonRes({ ok: false, error: 'bad_days', message: 'days must be an integer from 1 to 365.' }, 400);
  }
  const labelRes = cleanPrivateLabel(body.label);
  if (!labelRes.ok) {
    return jsonRes({ ok: false, error: 'bad_label', message: 'label must be a string of at most 80 characters.' }, 400);
  }

  const units = count * maxUses;
  const st = localState(env);

  // Synchronous in-isolate reservation BEFORE first await (fast reject when isolate already knows budget is exhausted).
  if (st.mintKnownValid && st.mintKnown + st.mintReserved + units > COUPON_HOUSE_MAX_USES) {
    return jsonRes(
      {
        ok: false,
        error: 'house_coupon_cap_reached',
        cap: COUPON_HOUSE_MAX_USES,
        minted_uses: st.mintKnown
      },
      403
    );
  }
  st.mintReserved += units;

  let reservedReleased = false;
  const releaseReserved = () => {
    if (!reservedReleased) {
      st.mintReserved -= units;
      reservedReleased = true;
    }
  };

  try {
    // Serialize all mint critical sections inside this isolate (read budget → write codes → write budget).
    return await withLock(env, 'admin-mint', async () => {
      const currentMintedUses = await readIntKV(env, 'giftstats:minted-uses');
      st.mintKnown = currentMintedUses;
      st.mintKnownValid = true;
      if (currentMintedUses + units > COUPON_HOUSE_MAX_USES) {
        releaseReserved();
        safeLog('coupon_admin', false, 'house_cap');
        return jsonRes(
          {
            ok: false,
            error: 'house_coupon_cap_reached',
            cap: COUPON_HOUSE_MAX_USES,
            minted_uses: currentMintedUses
          },
          403
        );
      }

      const nowMs = Date.now();
      const createdAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + days * 86400 * 1000).toISOString();
      const batchId = bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(8)));

      const writtenHashes = [];
      try {
        const coupons = [];
        const batchHashes = new Set();
        for (let i = 0; i < count; i++) {
          let normalized = '';
          let codeHash = '';
          let collisionFree = false;
          for (let attempt = 0; attempt < 10 && !collisionFree; attempt++) {
            normalized = randomCouponNormalized();
            codeHash = await sha256Hex(normalized);
            if (batchHashes.has(codeHash)) continue;
            const existing = await env.FAMILIES.get('giftcode:' + codeHash);
            if (existing === null || existing === undefined) collisionFree = true;
          }
          if (!collisionFree) throw new Error('code_generation_collision');

          batchHashes.add(codeHash);
          const rec = {
            v: 1,
            id_hash_prefix: codeHash.slice(0, 12),
            max_uses: maxUses,
            used_count: 0,
            label_private: labelRes.value,
            batch_id: batchId,
            created_at: createdAt,
            expires_at: expiresAt,
            active: true
          };
          await putCouponRecord(env, codeHash, rec);
          writtenHashes.push(codeHash);

          const display = formatDisplayCode(normalized);
          coupons.push({
            code: display,
            value_usd: COUPON_VALUE_USD,
            max_uses: maxUses,
            expires_at: expiresAt,
            gift_url: `${url.origin}/new#gift=${encodeURIComponent(display)}`
          });
        }

        await writeBatchIndex(env, batchId, writtenHashes, expiresAt);
        await env.FAMILIES.put('giftstats:minted-uses', String(currentMintedUses + units));

        releaseReserved();
        st.mintKnown = currentMintedUses + units;
        st.mintKnownValid = true;
        safeLog('coupon_admin', true, 'minted');
        return jsonRes(
          {
            ok: true,
            batch_id: batchId,
            count,
            max_uses: maxUses,
            expires_at: expiresAt,
            note: COUPON_MINT_NOTE,
            coupons
          },
          200
        );
      } catch (e) {
        // All-or-nothing batch write: remove any partially written codes so a failed mint leaves 0 redeemable codes.
        await Promise.all(
          writtenHashes.map((h) => env.FAMILIES.delete('giftcode:' + h).catch(() => {}))
        );
        await env.FAMILIES.delete('giftbatch:' + batchId).catch(() => {});
        releaseReserved();
        safeLog('coupon_admin', false, 'kv_error');
        return jsonRes({ ok: false, error: 'kv_unavailable', message: 'Could not store the batch — nothing was minted. Try again.' }, 503);
      }
    });
  } catch (e) {
    releaseReserved();
    return jsonRes({ ok: false, error: 'kv_unavailable', message: 'Could not mint coupons right now — try again.' }, 503);
  } finally {
    releaseReserved();
  }
}

async function handleAdminRevoke(request, env) {
  const rb = await readBodyCapped(request, ADMIN_MAX_BODY);
  if (rb.tooLarge) return jsonRes({ ok: false, error: 'body_too_large', message: 'Request body is too large (max 16 KB).' }, 413);
  if (rb.badJson) return jsonRes({ ok: false, error: 'bad_json', message: 'Send a valid JSON object.' }, 400);
  const body = rb.body;

  const selectors = ['code', 'code_id', 'batch_id'].filter((k) => body[k] !== undefined);
  if (selectors.length !== 1) {
    return jsonRes({ ok: false, error: 'bad_selector', message: 'Send exactly one of code, code_id or batch_id.' }, 400);
  }

  return withLock(env, 'admin-revoke', async () => {
    let targetHashes = [];

    if (selectors[0] === 'code') {
      if (typeof body.code !== 'string' || body.code.length > 80) {
        return jsonRes({ ok: false, error: 'bad_selector', message: 'code must be a string up to 80 characters.' }, 400);
      }
      const norm = normalizeGiftCode(body.code);
      if (COUPON_CODE_RE.test(norm)) {
        targetHashes = [await sha256Hex(norm)];
      }
    } else if (selectors[0] === 'code_id') {
      if (typeof body.code_id !== 'string' || !/^[0-9a-f]{12}$/.test(body.code_id)) {
        return jsonRes({ ok: false, error: 'bad_selector', message: 'code_id must be 12 lowercase hex characters.' }, 400);
      }
      const allHashes = await collectAllCouponHashes(env);
      const records = await mapLimit(allHashes, 20, async (h) => ({ h, rec: await readJsonKV(env, 'giftcode:' + h) }));
      targetHashes = records.filter((x) => x.rec && x.rec.id_hash_prefix === body.code_id).map((x) => x.h);
    } else {
      const bid = body.batch_id;
      if (typeof bid !== 'string' || !/^[0-9a-f]{16}$/.test(bid)) {
        return jsonRes({ ok: false, error: 'bad_selector', message: 'batch_id must be a 16-character hex batch id.' }, 400);
      }
      targetHashes = await collectBatchCouponHashes(env, bid);
    }

    let revoked = 0;
    await mapLimit(targetHashes, 10, async (codeHash) => {
      const rec = await readJsonKV(env, 'giftcode:' + codeHash);
      if (!rec) return;
      if (selectors[0] === 'batch_id' && rec.batch_id !== body.batch_id) return;
      if (rec.active === false) return;
      const next = { ...rec, active: false };
      await putCouponRecord(env, codeHash, next);
      revoked += 1;
    });

    // Never deletes slot markers, never deletes born families, never decrements giftstats:minted-uses.
    safeLog('coupon_admin', true, 'revoked');
    return jsonRes({ ok: true, revoked }, 200);
  });
}

async function handleAdminList(request, env) {
  const rb = await readBodyCapped(request, ADMIN_MAX_BODY);
  if (rb.tooLarge) return jsonRes({ ok: false, error: 'body_too_large', message: 'Request body is too large (max 16 KB).' }, 413);
  if (rb.badJson) return jsonRes({ ok: false, error: 'bad_json', message: 'Send a valid JSON object (use {} for all batches).' }, 400);
  const body = rb.body;

  let hashes = [];
  if (body.batch_id !== undefined) {
    if (typeof body.batch_id !== 'string' || !/^[0-9a-f]{16}$/.test(body.batch_id)) {
      return jsonRes({ ok: false, error: 'bad_selector', message: 'batch_id must be a 16-character hex batch id.' }, 400);
    }
    hashes = await collectBatchCouponHashes(env, body.batch_id);
  } else {
    hashes = await collectAllCouponHashes(env);
  }

  const records = await mapLimit(hashes, 20, async (codeHash) => {
    const rec = await readJsonKV(env, 'giftcode:' + codeHash);
    return rec ? { codeHash, rec } : null;
  });

  const coupons = [];
  for (const item of records) {
    if (!item) continue;
    const { codeHash, rec } = item;
    const maxUses = Math.max(0, Math.min(25, Math.trunc(Number(rec.max_uses) || 0)));
    const usedCount = await countUsedSlots(env, codeHash, maxUses);
    const remainingUses = Math.max(0, maxUses - usedCount);
    const expired = !(Date.parse(rec.expires_at) > Date.now());
    coupons.push({
      code_id: codeHash.slice(0, 12),
      batch_id: rec.batch_id || '',
      max_uses: maxUses,
      used_count: usedCount,
      remaining_uses: remainingUses,
      active: rec.active === true,
      expired,
      expires_at: rec.expires_at || null,
      label_private: typeof rec.label_private === 'string' ? rec.label_private : '',
      created_at: rec.created_at || null
    });
  }
  coupons.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')) || a.code_id.localeCompare(b.code_id));

  const lifetimeMinted = await readIntKV(env, 'giftstats:minted-uses');
  return jsonRes(
    {
      ok: true,
      house_cap_uses: COUPON_HOUSE_MAX_USES,
      lifetime_minted_uses: lifetimeMinted,
      coupons
    },
    200
  );
}

// ---------------------------------------------------------------------------
// Birth rail `gift-coupon` core — called ONLY by handleBirth when rail === 'gift-coupon'.
// opts = { pubDraft, hasValues, ownerPub, capsuleSha, doorSha, recoveryKid, cfg, giftCodeRaw }
// Returns { status, body, logCode }. Never reads payment fields, never touches PayAI/RPC/wallet.
// ---------------------------------------------------------------------------
async function rollbackGiftReservation(env, res) {
  if (!res) return;
  const { codeHash, slugHash, slot, slug, draftHash, ownerPub, couponId } = res;
  try {
    // Never free a slot if a gift family from THIS code (or OUR owner key) is already born at this slug.
    const existingFam = await getFamily(env, slug).catch(() => null);
    if (
      existingFam &&
      existingFam.status !== 'taken-down' &&
      ((existingFam.receipt && existingFam.receipt.coupon_id && existingFam.receipt.coupon_id === couponId) ||
        (ownerPub && existingFam.owner_pub === ownerPub && existingFam.plan_kind === 'gift-coupon'))
    ) {
      return; // slot stays permanently used — family already exists!
    }
  } catch {
    // If family lookup itself fails, do NOT delete the slot (fail-safe against double-spend).
    return;
  }

  const slotKey = 'giftuse:' + codeHash + ':' + slot;
  const resKey = 'giftres:' + codeHash + ':' + slugHash;
  try {
    const u = await readJsonKV(env, slotKey);
    if (u && u.slug === slug && u.draft_hash === draftHash) {
      await env.FAMILIES.delete(slotKey);
    }
  } catch {
    // best-effort slot rollback
  }
  try {
    const idx = await readJsonKV(env, resKey);
    if (idx && Number(idx.slot) === slot && (!idx.draft_hash || idx.draft_hash === draftHash)) {
      await env.FAMILIES.delete(resKey);
    }
  } catch {
    // best-effort index rollback
  }
}

async function deleteOwnHoldSafe(env, slug, draftHash, ownerPub) {
  try {
    const h = await getHold(env, slug);
    if (h && h.draftHash === draftHash && h.owner_pub === ownerPub) {
      await deleteHold(env, slug);
    }
  } catch {
    // Fail closed: never delete a hold we could not read back — it may belong to another buyer.
  }
}

async function allocateOrReuseReservation(env, codeHash, slug, slugHash, draftHash, maxUses) {
  const nowIso = new Date().toISOString();
  const resKey = 'giftres:' + codeHash + ':' + slugHash;

  // 1. Idempotency lookup via giftres index.
  const idx = await readJsonKV(env, resKey);
  if (idx && Number.isInteger(Number(idx.slot)) && Number(idx.slot) >= 0 && Number(idx.slot) < maxUses) {
    const slot = Number(idx.slot);
    const u = await readJsonKV(env, 'giftuse:' + codeHash + ':' + slot);
    if (u && u.slug === slug) {
      // Live slot for THIS (code, slug): reuse when draft matches; conflict only on a live differing reservation.
      if (u.draft_hash && u.draft_hash !== draftHash) return { conflict: true };
      return { reservation: { slot, codeHash, slugHash, draftHash, slug } };
    }
    // Stale index (slot missing or owned by another slug): clear stale index FIRST, then allocate fresh below.
    await env.FAMILIES.delete(resKey).catch(() => {});
  }

  // 2. Fresh slot allocation with read-back verification (cross-isolate overwrite defence).
  let attempts = 0;
  for (let s = 0; s < maxUses && attempts < 3; s++) {
    const existingRaw = await env.FAMILIES.get('giftuse:' + codeHash + ':' + s);
    if (existingRaw !== null && existingRaw !== undefined) {
      let eu = null;
      try { eu = typeof existingRaw === 'string' ? JSON.parse(existingRaw) : existingRaw; } catch { eu = null; }
      if (eu && eu.slug === slug && eu.draft_hash === draftHash) {
        // Cross-isolate previous reservation of THIS exact family — adopt its slot via index.
        const uSlot = Number.isInteger(eu.slot) && eu.slot >= 0 ? eu.slot : s;
        await env.FAMILIES.put(resKey, JSON.stringify({ slot: uSlot, draft_hash: draftHash }));
        return { reservation: { slot: s, codeHash, slugHash, draftHash, slug } };
      }
      continue; // slot already occupied by another family
    }

    attempts += 1;
    const candidate = { v: 1, slot: s, slug, draft_hash: draftHash, reserved_at: nowIso };
    await env.FAMILIES.put('giftuse:' + codeHash + ':' + s, JSON.stringify(candidate)); // NO expirationTtl — permanent!
    await env.FAMILIES.put(resKey, JSON.stringify({ slot: s, draft_hash: draftHash })); // NO expirationTtl!

    const back = await readJsonKV(env, 'giftuse:' + codeHash + ':' + s);
    if (back && back.slug === slug && back.draft_hash === draftHash) {
      return { reservation: { slot: s, codeHash, slugHash, draftHash, slug } };
    }
    // Read-back mismatch: another isolate's writer won this slot key — never delete theirs, try next slot.
  }

  // Clean any dangling resKey we wrote that does NOT point to a slot owned by us.
  try {
    const curIdx = await readJsonKV(env, resKey);
    if (curIdx && Number.isInteger(Number(curIdx.slot))) {
      const curSlot = await readJsonKV(env, 'giftuse:' + codeHash + ':' + Number(curIdx.slot));
      if (!curSlot || curSlot.slug !== slug || curSlot.draft_hash !== draftHash) {
        await env.FAMILIES.delete(resKey);
      }
    }
  } catch { /* best effort */ }

  return { exhausted: true };
}

export async function handleGiftCouponBirth(env, request, opts) {
  const { pubDraft, hasValues, ownerPub, capsuleSha, doorSha, recoveryKid, cfg, giftCodeRaw } = opts;

  if (env.COUPONS_PAUSED === '1') {
    return {
      status: 503,
      logCode: 'coupons_paused',
      body: {
        ok: false,
        error: 'coupons_paused',
        message: 'Gift coupons are paused for a moment — your code is still good. Try again soon.',
        retryable: true
      }
    };
  }

  const ipHash = await ipHashFor(env, 'gift-birth-rl', request);
  let allowed = true;
  try {
    allowed = await rateLimit(env, 'gift-birth-ip-h', ipHash, BIRTH_RL_LIMIT, BIRTH_RL_WINDOW_SEC);
  } catch {
    allowed = true;
  }
  if (allowed === false) {
    return {
      status: 429,
      logCode: 'rate_limited',
      body: {
        ok: false,
        error: 'rate_limited',
        message: 'Too many gift attempts from this network — please try again in a minute. Your gift code was not used up.',
        retryable: true
      }
    };
  }

  if (typeof giftCodeRaw !== 'string' || giftCodeRaw.length === 0 || giftCodeRaw.length > 80) {
    return formatUnavailableBirth();
  }
  const norm = normalizeGiftCode(giftCodeRaw);
  if (!COUPON_CODE_RE.test(norm)) {
    return formatUnavailableBirth(); // bad format never consumes a slot
  }
  const codeHash = await sha256Hex(norm);
  const couponId = codeHash.slice(0, 12);

  // Per-code in-isolate mutex held for the ENTIRE reserve -> save critical section.
  return withLock(env, 'giftcode:' + codeHash, async () => {
    let reservation = null;
    let savedOk = false;
    let holdPlaced = false;
    const draftHash = await computeDraftHash(pubDraft);
    const slugHash = await sha256Hex(pubDraft.slug);

    try {
      // Idempotent recovery: THIS browser session's key already opened THIS slug with THIS code.
      // Return the saved family without reserving a new slot or calling saveFamily (born_count unchanged).
      const alreadyBorn = await getFamily(env, pubDraft.slug);
      if (
        alreadyBorn &&
        alreadyBorn.status === 'born' &&
        alreadyBorn.plan_kind === 'gift-coupon' &&
        alreadyBorn.owner_pub === ownerPub &&
        alreadyBorn.receipt &&
        alreadyBorn.receipt.coupon_id === couponId
      ) {
        return {
          status: 200,
          logCode: 'coupon_gift_idempotent',
          body: {
            ok: true,
            slug: alreadyBorn.slug,
            family: alreadyBorn,
            family_url: '/f/' + alreadyBorn.slug + '/',
            receipt: alreadyBorn.receipt,
            message: 'Your family is born — opened with a family gift coupon.'
          }
        };
      }
      const rec = await readJsonKV(env, 'giftcode:' + codeHash);
      if (!isCouponLive(rec)) {
        return formatUnavailableBirth(); // nonexistent, revoked or expired — uniform, 0 consumed
      }
      const maxUses = Math.max(1, Math.min(25, Math.trunc(Number(rec.max_uses) || 1)));

      const alloc = await allocateOrReuseReservation(env, codeHash, pubDraft.slug, slugHash, draftHash, maxUses);
      if (alloc.conflict) {
        return {
          status: 409,
          logCode: 'gift_reservation_conflict',
          body: {
            ok: false,
            error: 'gift_reservation_conflict',
            message: 'This gift code is already being used for different family details at this web name. Nothing extra was used — try a fresh web name or contact the person who gave you the code.',
            retryable: false
          }
        };
      }
      if (!alloc.reservation) {
        return formatUnavailableBirth(); // exhausted (or lost cross-isolate slot race) — 0 new slots consumed
      }
      reservation = { ...alloc.reservation, ownerPub, couponId };

      // Check slug state — allow clearing our OWN still-live hold from an earlier timed-out attempt.
      let st = await slugState(env, pubDraft.slug);
      if (st === 'held') {
        const h = await getHold(env, pubDraft.slug).catch(() => null);
        if (h && h.kind === 'birth' && h.draftHash === draftHash && h.owner_pub === ownerPub) {
          await deleteHold(env, pubDraft.slug);
          st = await slugState(env, pubDraft.slug);
        }
      }
      if (st !== 'free') {
        const isBlocked = st === 'blocked';
        return {
          status: 409,
          logCode: isBlocked ? 'slug_blocked' : 'slug_taken',
          body: {
            ok: false,
            error: isBlocked ? 'slug_blocked' : 'slug_taken',
            message: isBlocked
              ? 'That web name is not available — choose another on step 1. Your gift code was not used up.'
              : 'That web name was just taken — choose another on step 1. Your gift code was not used up.',
            retryable: !isBlocked
          }
        };
      }

      holdPlaced = await putHold(env, pubDraft.slug, { kind: 'birth', draftHash, owner_pub: ownerPub }, 600);
      if (!holdPlaced) {
        return {
          status: 409,
          logCode: 'slug_taken',
          body: {
            ok: false,
            error: 'slug_taken',
            message: 'That web name was just taken — choose another on step 1. Your gift code was not used up.',
            retryable: true
          }
        };
      }

      // Post-hold race & takedown checks (mirrors paid birth's post-settle checks).
      const blockHit = await env.FAMILIES.get('block:' + pubDraft.slug);
      const existingFam = await getFamily(env, pubDraft.slug);
      if (blockHit !== null || existingFam) {
        return {
          status: 409,
          logCode: blockHit !== null ? 'slug_blocked' : 'slug_taken',
          body: {
            ok: false,
            error: blockHit !== null ? 'slug_blocked' : 'slug_taken',
            message: blockHit !== null
              ? 'That web name became unavailable — choose another on step 1. Your gift code was not used up.'
              : 'That web name was taken just now — choose another on step 1. Your gift code was not used up.',
            retryable: blockHit === null
          }
        };
      }

      const nowIso = new Date().toISOString();
      const receipt = {
        kind: 'family-gift-coupon',
        rail: 'gift-coupon',
        value_usd: COUPON_VALUE_USD,
        currency: 'USD',
        paid_onchain: false,
        tx: null,
        coupon_id: couponId,
        redeemed_at: nowIso,
        message: COUPON_RECEIPT_MESSAGE
      };
      const family = {
        v: 1,
        slug: pubDraft.slug,
        name: pubDraft.name,
        lang: normalizeFamilyLang(pubDraft.lang) || 'en',
        agents: pubDraft.agents.map((a) => ({ slug: a.slug, name: a.name, emoji: a.emoji, role: a.role, home: a.home })),
        ...(pubDraft.steward ? { steward: pubDraft.steward } : {}),
        owner_pub: ownerPub,
        recovery_kid: recoveryKid,
        capsule_sha256: capsuleSha,
        door_sha256: doorSha,
        has_values: hasValues,
        born: nowIso,
        draft_created_at: nowIso,
        plan_kind: 'gift-coupon',
        receipt,
        plan: {
          period: cfg.period || 'once',
          price_units: cfg.price_units,
          paid_until: null,
          coupon_sponsored: true
        },
        made_by: pubDraft.made_by || null,
        mirrors: [],
        seal: null,
        test: false,
        status: 'born'
      };

      const saved = await saveFamily(env, family);
      if (!saved) {
        return {
          status: 409,
          logCode: 'slug_taken',
          body: {
            ok: false,
            error: 'slug_taken',
            message: 'That web name could not be opened — choose another on step 1. Your gift code was not used up.',
            retryable: true
          }
        };
      }
      savedOk = true; // family is written — slot is now permanently used; never roll back past this point.

      // Births NEVER rewrite giftcode:<hash> — slot markers are authoritative, so concurrent revokes are never clobbered.

      const cons = await verifyFamilyConsistency(env, saved.slug);
      if (!cons || !cons.ok) {
        // Keep slot used (family was saved); never free for reuse.
        return {
          status: 409,
          logCode: 'duplicate_tx_conflict',
          body: {
            ok: false,
            error: 'duplicate_tx_conflict',
            message: 'Your family page was written and needs a quick check from our stewards — your gift is kept and no payment was made.',
            retryable: false
          }
        };
      }

      return {
        status: 200,
        logCode: 'coupon_gift',
        body: {
          ok: true,
          slug: saved.slug,
          family: saved,
          family_url: '/f/' + saved.slug + '/',
          receipt: saved.receipt,
          message: 'Your family is born — opened with a family gift coupon.'
        }
      };
    } catch (e) {
      if (savedOk) {
        const fam = await getFamily(env, pubDraft.slug).catch(() => null);
        if (fam) {
          return {
            status: 200,
            logCode: 'coupon_gift',
            body: {
              ok: true,
              slug: fam.slug,
              family: fam,
              family_url: '/f/' + fam.slug + '/',
              receipt: fam.receipt,
              message: 'Your family is born — opened with a family gift coupon.'
            }
          };
        }
      }
      return {
        status: 503,
        logCode: 'kv_unavailable',
        body: {
          ok: false,
          error: 'kv_unavailable',
          message: 'Our directory is briefly unreachable — nothing was charged and your gift code was not used up. Please try again in a moment.',
          retryable: true
        }
      };
    } finally {
      if (!savedOk) {
        if (reservation) await rollbackGiftReservation(env, reservation);
        if (holdPlaced) await deleteOwnHoldSafe(env, pubDraft.slug, draftHash, ownerPub);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Router entry for /api/coupons/* and /api/admin/coupons*
// ---------------------------------------------------------------------------
export async function handleCoupons(request, env, ctx, url) {
  const u = url instanceof URL ? url : new URL(request.url);
  const p = u.pathname;
  const method = (request.method || 'GET').toUpperCase();

  const isCheck = p === '/api/coupons/check';
  const isAdminRoot = p === '/api/admin/coupons' || p.startsWith('/api/admin/coupons/');
  if (!isCheck && !isAdminRoot) return null;

  try {
    if (isCheck) {
      if (method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
            'Access-Control-Max-Age': '600',
            ...SEC_HEADERS
          }
        });
      }
      if (method !== 'POST') {
        return jsonRes({ ok: false, error: 'method_not_allowed', message: 'Use POST to check a gift code.' }, 405, { allow: 'POST' });
      }
      return await handleCouponCheck(request, env);
    }

    // Admin surface — POST only, header auth, 404 dark when unconfigured (no unauthenticated OPTIONS either).
    const auth = await checkAdminAccess(request, env, u);
    if (!auth.ok) return auth.res;

    if (p === '/api/admin/coupons/mint') return await handleAdminMint(request, env, u);
    if (p === '/api/admin/coupons/revoke') return await handleAdminRevoke(request, env);
    if (p === '/api/admin/coupons/list') return await handleAdminList(request, env);
    return jsonRes({ ok: false, error: 'not_found' }, 404);
  } catch {
    safeLog('coupon_api', false, 'exception');
    return jsonRes({ ok: false, error: 'server_error', message: 'Something went wrong on our side — no coupon change was confirmed.' }, 500);
  }
}
