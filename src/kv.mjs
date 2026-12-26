// SPDX-License-Identifier: GPL-3.0-or-later
// Lane L2 — KV storage, holds, nonces, claims, takedown blocks and rate limits on env.FAMILIES.
// Pure WebCrypto + Workers KV API. `values` are NEVER written to KV. Never log keys, slugs or addresses here.
import {
  SLUG_RE,
  slugBlocked,
  sha256Hex,
  bytesToHex,
  computeDraftHash,
  parseEd25519Pub,
  verifyEd25519Hex,
  claimMessage,
  normalizeFamilyLang
} from './shared.mjs';

// Per-KV-binding in-isolate state (WeakMap keyed by env.FAMILIES so separate test envs never share memory).
const ISOLATE_STATE = new WeakMap();
function isolateState(env) {
  const kv = env && env.FAMILIES;
  if (kv && (typeof kv === 'object' || typeof kv === 'function')) {
    let st = ISOLATE_STATE.get(kv);
    if (!st) {
      st = { holds: new Map(), inflightHolds: new Set(), nonces: new Set(), rl: new Map(), claimLocks: new Map() };
      ISOLATE_STATE.set(kv, st);
    }
    return st;
  }
  // Fallback when no KV object given (callers always pass env.FAMILIES; guarded for safety).
  return { holds: new Map(), inflightHolds: new Set(), nonces: new Set(), rl: new Map(), claimLocks: new Map() };
}

function omitValues(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'values') continue;
    if (k === 'draft' && v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = omitValues(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function cloneJson(obj) {
  return JSON.parse(JSON.stringify(obj));
}

async function readJson(env, key) {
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

function validSlugFormat(slug) {
  const s = String(slug ?? '');
  return SLUG_RE.test(s) && s.length >= 2 && s.length <= 32 && !s.includes('--');
}

async function isBlockedInKV(env, slug) {
  return (await env.FAMILIES.get('block:' + slug)) !== null;
}

export async function getFamily(env, slug) {
  if (!slug || typeof slug !== 'string') return null;
  const fam = await readJson(env, 'fam:' + slug);
  if (!fam || typeof fam !== 'object') return null;
  return fam;
}

export async function saveFamily(env, family) {
  if (!family || typeof family !== 'object' || typeof family.slug !== 'string' || !validSlugFormat(family.slug)) {
    throw new Error('invalid_family_slug');
  }
  const slug = family.slug;
  const clean = cloneJson(omitValues(family));

  // Never overwrite an explicit takedown block with a live family record.
  if (await isBlockedInKV(env, slug)) {
    if (clean.status !== 'taken-down') return null;
  }

  // Never overwrite a born family with a different owner key (defence-in-depth behind birth locks).
  const existing = await getFamily(env, slug);
  if (
    existing &&
    existing.status === 'born' &&
    existing.owner_pub &&
    clean.owner_pub &&
    existing.owner_pub !== clean.owner_pub
  ) {
    return null;
  }

  await env.FAMILIES.put('fam:' + slug, JSON.stringify(clean));
  await deleteHold(env, slug);

  // Best-effort born counter, once per slug via counted:<slug>.
  try {
    if ((await env.FAMILIES.get('counted:' + slug)) === null) {
      await env.FAMILIES.put('counted:' + slug, '1');
      const curRaw = await env.FAMILIES.get('stats:born');
      const cur = parseInt(curRaw || '0', 10);
      const next = (Number.isFinite(cur) && cur >= 0 ? cur : 0) + 1;
      await env.FAMILIES.put('stats:born', String(next));
    }
  } catch {
    // Counter is best-effort only; never fail a birth on stats.
  }

  if (clean.receipt && clean.receipt.tx) {
    try {
      const txLower = String(clean.receipt.tx).toLowerCase();
      const txKey = 'tx-owner:' + txLower;
      if ((await env.FAMILIES.get(txKey)) === null) {
        await env.FAMILIES.put(txKey, slug);
      }
    } catch {
      // verifyFamilyConsistency checks this afterwards.
    }
  }

  return clean;
}

export async function updateFamily(env, slug, patchOrFn) {
  const cur = await getFamily(env, slug);
  if (!cur) return null;
  const patch = typeof patchOrFn === 'function' ? await patchOrFn(cur) : { ...cur, ...patchOrFn };
  if (!patch || typeof patch !== 'object') return null;
  const next = omitValues({ ...patch, slug: cur.slug });
  if (cur.status === 'taken-down') next.status = 'taken-down';
  return saveFamily(env, next);
}

export async function slugState(env, slug) {
  const s = String(slug ?? '');
  if (!validSlugFormat(s) || slugBlocked(s)) return 'blocked';
  if (await isBlockedInKV(env, s)) return 'blocked';
  const fam = await getFamily(env, s);
  if (fam) {
    return fam.status === 'taken-down' ? 'blocked' : 'taken';
  }
  const hold = await getHold(env, s);
  if (hold && hold.exp > Date.now()) return 'held';
  return 'free';
}

export async function putHold(env, slug, holdObj, ttlSeconds = 600) {
  const s = String(slug ?? '');
  if (!validSlugFormat(s)) return false;
  const ttl = Math.max(60, Number(ttlSeconds) || 600);
  const st = isolateState(env);

  if (st.inflightHolds.has(s)) return false;

  // Check in-isolate hold map (reconciled against KV so direct KV clears never wedge a slug).
  const local = st.holds.get(s);
  if (local && local.exp > Date.now()) {
    const kvHold = await readJson(env, 'hold:' + s);
    if (kvHold && kvHold.exp > Date.now()) return false;
    st.holds.delete(s);
  }

  st.inflightHolds.add(s);
  try {
    const state = await slugState(env, s);
    if (state !== 'free') return false;
    const cleanHold = omitValues(cloneJson(holdObj && typeof holdObj === 'object' ? holdObj : {}));
    const rec = { ...cleanHold, exp: Date.now() + ttl * 1000 };
    await env.FAMILIES.put('hold:' + s, JSON.stringify(rec), { expirationTtl: Math.max(60, Math.ceil(ttl) + 60) });
    st.holds.set(s, rec);
    return true;
  } finally {
    st.inflightHolds.delete(s);
  }
}

export async function getHold(env, slug) {
  if (!slug || typeof slug !== 'string') return null;
  const rec = await readJson(env, 'hold:' + slug);
  if (!rec) return null;
  if (!(Number(rec.exp) > Date.now())) {
    await deleteHold(env, slug);
    return null;
  }
  return rec;
}

export async function deleteHold(env, slug) {
  const s = String(slug ?? '');
  if (!s) return;
  const st = isolateState(env);
  st.holds.delete(s);
  await env.FAMILIES.delete('hold:' + s);
}

export async function createClaim(env, opts = {}) {
  const {
    slug,
    draft,
    madeBy = null,
    receipt = null,
    planKind = 'free-hosted',
    has_values = false,
    ttlSeconds = 86400,
    replaceHold = false
  } = opts;
  const s = String(slug ?? '');
  const unavailable = () => ({
    ok: false,
    error: 'slug_unavailable',
    message: 'That family web address was just taken — pick another.'
  });
  if (!validSlugFormat(s) || slugBlocked(s)) return unavailable();
  if (await isBlockedInKV(env, s)) return unavailable();
  if (await getFamily(env, s)) return unavailable();

  const ttl = Math.max(60, Number(ttlSeconds) || 86400);
  const rnd = new Uint8Array(32);
  globalThis.crypto.getRandomValues(rnd);
  const token = bytesToHex(rnd);
  const tokenHash = await sha256Hex(token);
  const pubDraft = omitValues(cloneJson(draft && typeof draft === 'object' ? draft : {}));
  const now = Date.now();
  const exp = now + ttl * 1000;
  const claimKey = 'claim:' + tokenHash;
  const rec = {
    slug: s,
    draft: pubDraft,
    made_by: madeBy || null,
    receipt: receipt || null,
    plan_kind: planKind || 'free-hosted',
    has_values: Boolean(has_values),
    created_at: new Date(now).toISOString(),
    exp
  };
  await env.FAMILIES.put(claimKey, JSON.stringify(rec), { expirationTtl: Math.max(60, Math.ceil(ttl)) });

  const holdRec = {
    kind: 'claim',
    claimTokenHash: tokenHash,
    draftHash: await computeDraftHash(pubDraft),
    owner_pub: pubDraft.owner_pub || null,
    exp
  };

  if (replaceHold) {
    const st = isolateState(env);
    await env.FAMILIES.put('hold:' + s, JSON.stringify(holdRec), { expirationTtl: Math.max(60, Math.ceil(ttl) + 60) });
    st.holds.set(s, holdRec);
  } else {
    const okHold = await putHold(env, s, holdRec, ttl);
    if (!okHold) {
      await env.FAMILIES.delete(claimKey);
      return unavailable();
    }
  }

  return { ok: true, token, tokenHash, claimPath: '/claim/' + token, exp };
}

export async function getClaim(env, token) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 128) return null;
  const tokenHash = await sha256Hex(token);
  const key = 'claim:' + tokenHash;
  const rec = await readJson(env, key);
  if (!rec) return null;
  if (!(Number(rec.exp) > Date.now())) {
    await env.FAMILIES.delete(key);
    return null;
  }
  return rec;
}

// Called ONLY by trusted server-side code (L12 Suby verified HMAC webhook) — never directly from client JSON.
export async function attachReceiptByTokenHash(env, tokenHash, receipt) {
  const th = typeof tokenHash === 'string' ? tokenHash.trim().toLowerCase() : '';
  if (!th || !receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return null;
  const key = 'claim:' + th;
  const claim = await readJson(env, key);
  if (!claim || !(Number(claim.exp) > Date.now())) {
    if (claim) {
      try { await env.FAMILIES.delete(key); } catch { /* best effort */ }
    }
    return null;
  }
  const cleanReceipt = cloneJson(omitValues(receipt));
  const updated = {
    ...claim,
    receipt: cleanReceipt,
    plan_kind: 'paid'
  };
  const ttl = Math.max(60, Math.ceil((claim.exp - Date.now()) / 1000));
  await env.FAMILIES.put(key, JSON.stringify(updated), { expirationTtl: ttl });
  return updated;
}

export async function consumeClaimAndBind(env, token, opts = {}) {
  const tokenHashHex = typeof token === 'string' && token ? await sha256Hex(token) : '';
  const st = isolateState(env);
  const prev = tokenHashHex ? (st.claimLocks.get(tokenHashHex) || Promise.resolve()) : Promise.resolve();
  let releaseGate;
  const gate = new Promise((resolve) => { releaseGate = resolve; });
  const tail = prev.then(() => gate);
  if (tokenHashHex) st.claimLocks.set(tokenHashHex, tail);
  await prev;
  try {
    return await consumeClaimAndBindInner(env, token, tokenHashHex, opts || {});
  } finally {
    releaseGate();
    if (tokenHashHex && st.claimLocks.get(tokenHashHex) === tail) st.claimLocks.delete(tokenHashHex);
  }
}

async function consumeClaimAndBindInner(env, token, tokenHashHex, opts = {}) {
  const {
    owner_pub,
    recovery_kid = null,
    capsule_sha256 = null,
    door_sha256 = null,
    signature,
    has_values = false
  } = opts || {};

  const claim = await getClaim(env, token);
  if (!claim) {
    return { ok: false, error: 'claim_invalid', message: 'This claim link is invalid or has expired.' };
  }
  if (!parseEd25519Pub(owner_pub)) {
    return { ok: false, error: 'bad_owner_pub', message: 'Owner public key must be a valid ed25519 public key.' };
  }
  if (claim.plan_kind === 'paid' && (!claim.receipt || typeof claim.receipt !== 'object')) {
    return { ok: false, error: 'claim_unpaid', message: 'Payment has not been confirmed yet — check your checkout status page in a moment.' };
  }
  const revokedMark = await env.FAMILIES.get('suby:revoked:' + tokenHashHex);
  if (revokedMark) {
    return { ok: false, error: 'claim_revoked', message: 'This payment was refunded or disputed — no family keys were bound.' };
  }
  const sigOk = await verifyEd25519Hex(
    owner_pub,
    claimMessage(claim.draft.slug, tokenHashHex, owner_pub),
    signature
  );
  if (!sigOk) {
    return { ok: false, error: 'bad_owner_sig', message: 'That signature does not match this claim link and owner key.' };
  }

  const slug = claim.slug;
  if (await isBlockedInKV(env, slug)) {
    return { ok: false, error: 'slug_blocked', message: 'This family web address is not available.' };
  }

  const markConsumed = async () => {
    const remTtl = Math.max(60, Math.ceil((Number(claim.exp) - Date.now()) / 1000));
    await env.FAMILIES.put('claim:' + tokenHashHex, JSON.stringify({ ...omitValues(claim), consumed_owner_pub: owner_pub }), {
      expirationTtl: remTtl
    });
  };

  if (claim.consumed_owner_pub) {
    if (claim.consumed_owner_pub !== owner_pub) {
      return { ok: false, error: 'claim_already_used', message: 'This claim link was already used by another key.' };
    }
    const boundFam = await getFamily(env, slug);
    if (boundFam && boundFam.status !== 'taken-down' && boundFam.owner_pub === owner_pub) {
      return { ok: true, family: boundFam, already_bound: true };
    }
    return { ok: false, error: 'claim_invalid', message: 'This claim link is no longer active.' };
  }

  const existing = await getFamily(env, slug);
  if (existing) {
    if (existing.status !== 'taken-down' && existing.owner_pub === owner_pub) {
      // Same owner key with a still-live claim link: record consumption marker, never delete.
      await markConsumed();
      await deleteHold(env, slug);
      return { ok: true, family: existing, already_bound: true };
    }
    return { ok: false, error: 'slug_taken', message: 'That family web address already belongs to another owner key.' };
  }

  const receipt = claim.receipt && typeof claim.receipt === 'object' ? claim.receipt : null;
  if (receipt && receipt.tx) {
    const txLower = String(receipt.tx).toLowerCase();
    const txOwner = await env.FAMILIES.get('tx-owner:' + txLower);
    if (txOwner !== null && txOwner !== slug) {
      return { ok: false, error: 'replay_tx', message: 'This payment receipt is already linked to another family.' };
    }
  }

  const pubDraft = omitValues(claim.draft || {});
  const nowIso = new Date().toISOString();
  const family = {
    v: 1,
    slug: pubDraft.slug || slug,
    name: pubDraft.name,
    lang: normalizeFamilyLang(pubDraft.lang) || 'en',
    agents: Array.isArray(pubDraft.agents)
      ? pubDraft.agents.map((a) => ({ slug: a.slug, name: a.name, emoji: a.emoji, role: a.role, home: a.home }))
      : [],
    ...(pubDraft.steward ? { steward: pubDraft.steward } : {}),
    owner_pub,
    recovery_kid: recovery_kid ?? null,
    capsule_sha256: capsule_sha256 ?? null,
    door_sha256: door_sha256 ?? null,
    has_values: Boolean(claim.has_values || has_values === true),
    born: nowIso,
    draft_created_at: claim.created_at,
    plan_kind: claim.plan_kind,
    receipt: receipt || null,
    plan: {
      period: 'once',
      price_units: receipt && receipt.units !== undefined ? String(receipt.units) : '0',
      paid_until: null
    },
    made_by: claim.made_by || null,
    mirrors: [],
    seal: null,
    test: false,
    status: 'born'
  };

  const saved = await saveFamily(env, family);
  if (!saved) {
    return { ok: false, error: 'slug_blocked', message: 'This family web address is not available.' };
  }
  await markConsumed();
  await deleteHold(env, slug);

  const cons = await verifyFamilyConsistency(env, saved.slug);
  if (!cons.ok) {
    return { ok: false, error: 'duplicate_tx_conflict', message: 'Payment receipt is already linked to another family — please contact support.' };
  }
  return { ok: true, family: saved };
}

export async function putNonceOnce(env, keyHex, tag) {
  const k = String(keyHex || '').toLowerCase();
  if (!k) return false;
  const st = isolateState(env);
  if (st.nonces.has(k)) return false;
  st.nonces.add(k); // synchronous reservation before first await — concurrent calls in isolate cannot race
  try {
    const key = 'nonce:' + k;
    if ((await env.FAMILIES.get(key)) !== null) return false;
    await env.FAMILIES.put(key, JSON.stringify({ tag: String(tag || ''), at: new Date().toISOString() }), {
      expirationTtl: 86400
    });
    return true;
  } catch (e) {
    st.nonces.delete(k);
    throw e;
  }
}

// L2 internal: only call on EXPLICIT facilitator isValid:false / success:false (never on timeout/5xx/unknown).
export async function deleteNonceMarker(env, keyHex) {
  const k = String(keyHex || '').toLowerCase();
  if (!k) return;
  const st = isolateState(env);
  st.nonces.delete(k);
  await env.FAMILIES.delete('nonce:' + k);
}

export async function blockFamily(env, slug) {
  const s = String(slug ?? '');
  if (!s || s.length > 64) return;
  await env.FAMILIES.put('block:' + s, '1'); // no TTL — block stays in place
  await deleteHold(env, s);
  const fam = await getFamily(env, s);
  if (fam && fam.status !== 'taken-down') {
    await updateFamily(env, s, (rec) => ({
      ...omitValues(rec),
      status: 'taken-down'
    }));
  }
}

// Conductor-reviewed restore ONLY — never exposed on any public route.
export async function unblockFamily(env, slug) {
  const s = String(slug || '');
  if (!validSlugFormat(s)) return null;
  await env.FAMILIES.delete('block:' + s);
  const fam = await getFamily(env, s);
  if (!fam) return null;
  return saveFamily(env, { ...omitValues(fam), status: 'born' });
}

export async function rateLimit(env, bucketName, keyHashHex, limit, windowSeconds) {
  const lim = Number(limit);
  const win = Number(windowSeconds);
  if (!Number.isFinite(lim) || lim <= 0 || !Number.isFinite(win) || win <= 0) return false;
  const safeBucket = String(bucketName || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'default';
  const safeKey = String(keyHashHex || 'anon').replace(/[^a-zA-Z0-9]/g, '').slice(0, 64) || 'anon';
  const mapKey = safeBucket + ':' + safeKey;
  const now = Date.now();
  const st = isolateState(env);

  let e = st.rl.get(mapKey);
  if (!e || now >= e.resetAt) {
    e = { count: 0, resetAt: now + win * 1000 };
    st.rl.set(mapKey, e);
  }
  if (e.count >= lim) return false;
  e.count += 1;

  // Best-effort KV counter for cross-isolate visibility (in-isolate counter above is authoritative here).
  try {
    const kvKey = 'rl:' + safeBucket + ':' + safeKey + ':' + Math.floor(now / (win * 1000));
    const cur = parseInt((await env.FAMILIES.get(kvKey)) || '0', 10);
    const next = (Number.isFinite(cur) && cur >= 0 ? cur : 0) + 1;
    await env.FAMILIES.put(kvKey, String(next), { expirationTtl: Math.max(60, Math.ceil(win) * 2) });
  } catch {
    // KV rate-limit mirror is best-effort.
  }
  return true;
}

export async function bornCount(env) {
  try {
    const raw = await env.FAMILIES.get('stats:born');
    const n = parseInt(raw || '0', 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

export async function verifyFamilyConsistency(env, slug) {
  const fam = await getFamily(env, slug);
  if (!fam) return { ok: false, reason: 'family_missing' };
  if (fam.receipt && fam.receipt.tx) {
    const txLower = String(fam.receipt.tx).toLowerCase();
    const txOwner = await env.FAMILIES.get('tx-owner:' + txLower);
    if (txOwner !== String(slug)) return { ok: false, reason: 'tx_owner_mismatch' };
    const fresh = await getFamily(env, slug);
    if (!fresh || !fresh.receipt || String(fresh.receipt.tx).toLowerCase() !== txLower) {
      return { ok: false, reason: 'family_receipt_mismatch' };
    }
  }
  return { ok: true };
}
