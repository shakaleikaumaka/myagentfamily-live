// SPDX-License-Identifier: GPL-3.0-or-later
// L12 — Suby v3 multi-rail hosted checkout (Card / Apple Pay / Google Pay / APM / crypto).
// Server-to-server session creation with server-pinned amount/currency, HMAC-verified
// webhooks, and status_key-gated polling. Pure JS + WebCrypto (no node: builtins).
// Money settles to our Suby merchant balance (not wallet-to-wallet like x402 USDC).

import { validateDraft, computeDraftHash, sha256Hex, bytesToHex } from './shared.mjs';
import {
  getFamily,
  saveFamily,
  slugState,
  putHold,
  deleteHold,
  createClaim,
  putNonceOnce,
  attachReceiptByTokenHash,
  rateLimit
} from './kv.mjs';
import { getPaymentConfig } from './api-core.mjs';

// Keep named imports referenced for bundle tree-shakers that check pure references;
// getFamily/saveFamily are part of L2's KV contract (we never write family records pre-payment).
void getFamily;
void saveFamily;

const SUBY_CHECKOUT_URL = 'https://api.beta.suby.fi/v3/checkout/sessions';
const MAX_BODY_BYTES = 32 * 1024;
const HOLD_TTL_SECONDS = 1800;
const SESSION_TTL_SECONDS = 86400;
const WEBHOOK_TOLERANCE_SECONDS = 300;
const RL_WINDOW_MS = 60 * 1000;
const RL_LIMIT = 10;
const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const SLUG_PARAM_RE = /^[a-z0-9-]{1,64}$/;
const PAYMENT_METHOD_TYPES = ['card', 'apple_pay', 'google_pay', 'crypto'];

const CHECKOUT_UNAVAILABLE_MESSAGE =
  'Card checkout is unavailable right now — nothing was charged by us. Try wallet USDC, free ($0), or try again.';
const SLUG_TAKEN_MESSAGE = 'That family web name is taken — choose another before paying.';
const STATUS_NOT_FOUND_MESSAGE = 'No pending Suby checkout found for this family name.';

// In-isolate fixed-window checkout rate limiter keyed ONLY by hashed IP (never raw IP).
const checkoutRateMap = new Map();
// Outbound HTTP seam for tests (null → globalThis.fetch at call time).
let subyFetchForTests = null;

// Early verified-webhook delegate slot, bound by agent-bless.mjs at module init.
// Slot avoids a static ./agent-bless.mjs import here so standalone suby.mjs bundles stay self-contained.
let agentBlessSubyHook = null;
export function __setAgentBlessSubyHook(fn) {
  agentBlessSubyHook = typeof fn === 'function' ? fn : null;
}

export function __setSubyFetchForTests(fn) {
  subyFetchForTests = typeof fn === 'function' ? fn : null;
}

async function subyFetch(url, init) {
  const f = subyFetchForTests || globalThis.fetch;
  return f(url, init);
}

// Fixed-code structured logs ONLY — never pass IDs, tokens, emails, addresses, signatures or upstream text.
function logFixed(route, ok, reason) {
  try {
    console.log(JSON.stringify({ route, ok: Boolean(ok), reason: String(reason) }));
  } catch {
    // Logging must never break a payment path.
  }
}

function jsonRes(obj, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders
    }
  });
}

function isSafeSubyHostname(hostname) {
  return typeof hostname === 'string' && (hostname === 'suby.fi' || hostname.endsWith('.suby.fi'));
}

// Returns the original URL string when https: on suby.fi / *.suby.fi with no userinfo, else null.
function safeSubyUrl(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 2048) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !isSafeSubyHostname(u.hostname) || u.username || u.password) return null;
    return raw;
  } catch {
    return null;
  }
}

function safeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function remainingTtlSeconds(rec) {
  const exp = rec && typeof rec.exp === 'number' && Number.isFinite(rec.exp) ? rec.exp : 0;
  return Math.max(60, Math.ceil((exp - Date.now()) / 1000));
}

async function kvGetJson(env, key) {
  const kv = env && env.FAMILIES;
  if (!kv || typeof kv.get !== 'function') return null;
  try {
    const v = await kv.get(key, 'json');
    if (v === null || v === undefined) return null;
    return typeof v === 'string' ? JSON.parse(v) : v;
  } catch {
    try {
      const s = await kv.get(key);
      return typeof s === 'string' && s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  }
}

async function kvPutJson(env, key, obj, ttlSeconds) {
  const kv = env && env.FAMILIES;
  if (!kv || typeof kv.put !== 'function') throw new Error('kv_unavailable');
  const ttl = Math.max(60, Math.ceil(Number(ttlSeconds) || 60));
  await kv.put(key, JSON.stringify(obj), { expirationTtl: ttl });
}

async function loadSession(env, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 200) return null;
  const rec = await kvGetJson(env, 'suby:session:' + sessionId);
  return rec && typeof rec === 'object' && !Array.isArray(rec) ? rec : null;
}

async function saveSession(env, rec) {
  await kvPutJson(env, 'suby:session:' + rec.session_id, rec, remainingTtlSeconds(rec));
}

async function safeDeleteClaim(env, tokenHash) {
  if (!tokenHash || typeof tokenHash !== 'string') return;
  try {
    await env.FAMILIES.delete('claim:' + tokenHash);
  } catch {
    // Best effort cleanup — unclaimable paid claim has no receipt anyway.
  }
}

async function safeDeleteHold(env, slug) {
  try {
    await deleteHold(env, slug);
  } catch {
    // Best effort release — hold TTL also expires on its own.
  }
}

async function checkCheckoutRateLimit(env, request) {
  const ip =
    request.headers.get('cf-connecting-ip') ||
    String(request.headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
    'local';
  const key = await sha256Hex('suby-checkout-rl:' + (env.RL_SALT || 'ohana') + ':' + ip);
  const now = Date.now();
  // Opportunistic prune so the Map cannot grow unbounded in a long-lived isolate.
  if (checkoutRateMap.size > 4096) {
    for (const [k, ts] of checkoutRateMap) {
      checkoutRateMap.set(k, ts.filter((t) => now - t < RL_WINDOW_MS));
      if (checkoutRateMap.get(k).length === 0) checkoutRateMap.delete(k);
    }
  }
  const arr = (checkoutRateMap.get(key) || []).filter((t) => now - t < RL_WINDOW_MS);
  if (arr.length >= RL_LIMIT) {
    checkoutRateMap.set(key, arr);
    return false;
  }
  arr.push(now);
  checkoutRateMap.set(key, arr);
  return true;
}

// ---- Route 1: GET /api/suby/config -------------------------------------------------
function handleConfig(env) {
  const paylink = safeSubyUrl(env.SUBY_PAYLINK_URL);
  return jsonRes(
    {
      ok: true,
      configured: Boolean(paylink || env.SUBY_API_KEY),
      checkout_enabled: Boolean(env.SUBY_API_KEY),
      paylink_url: paylink || null,
      provider: 'Suby',
      label: 'Card / Apple Pay / Google Pay via Suby',
      settlement_note:
        'Processed by Suby to our merchant balance (cards, Apple Pay, Google Pay and supported crypto); your family keys still stay in your browser.'
    },
    200
  );
}

// ---- Route 2: POST /api/suby/checkout ----------------------------------------------
async function handleCheckout(request, env, url) {
  const route = 'suby-checkout';
  let raw = '';
  try {
    raw = await request.text();
  } catch {
    return jsonRes({ ok: false, error: 'bad_json', message: 'Send a JSON body.' }, 400);
  }
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return jsonRes({ ok: false, error: 'body_too_large', message: 'Request body is too large.' }, 400);
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonRes({ ok: false, error: 'bad_json', message: 'Send valid JSON.' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    body = {};
  }

  const v = validateDraft(body.draft);
  if (!v.ok) {
    return jsonRes({ ok: false, error: v.error, message: v.message }, 400);
  }
  const cfgEarly = getPaymentConfig(env);
  if (cfgEarly && cfgEarly.paused) {
    logFixed(route, false, 'paused');
    return jsonRes({ ok: false, error: 'paused', message: 'The house is resting right now — try again soon, or run it free.' }, 503);
  }
  // Strip private values: pubDraft is the ONLY draft object used for hash, claim and KV.
  const { values, ...pubDraft } = v.draft;
  void values;
  const slug = pubDraft.slug;

  let state;
  try {
    state = await slugState(env, slug);
  } catch {
    logFixed(route, false, 'kv_error');
    return jsonRes({ ok: false, error: 'slug_check_failed', message: 'Could not check that web name — try again.' }, 502);
  }
  if (state !== 'free') {
    return jsonRes({ ok: false, error: 'slug_taken', message: SLUG_TAKEN_MESSAGE }, 409);
  }

  if (!(await checkCheckoutRateLimit(env, request))) {
    logFixed(route, false, 'rate_limited');
    return jsonRes(
      { ok: false, error: 'rate_limited', message: 'Too many checkout attempts — please wait a minute and try again.' },
      429
    );
  }

  if (!env.SUBY_API_KEY || typeof env.SUBY_API_KEY !== 'string') {
    return jsonRes(
      {
        ok: false,
        configured: false,
        error: 'suby_not_configured',
        message: 'Card / Apple Pay via Suby is being connected — you can pay directly with USDC in your wallet, or run it free ($0).'
      },
      200
    );
  }

  const ipH = await sha256Hex('suby-co-h:' + (env.RL_SALT || 'ohana') + ':' + (request.headers.get('cf-connecting-ip') || 'local'));
  if (!(await rateLimit(env, 'suby-co-ip-h', ipH, 10, 3600)) || !(await rateLimit(env, 'suby-co-house-d', 'house', 200, 86400))) {
    logFixed(route, false, 'rate_limited');
    return jsonRes({ ok: false, error: 'rate_limited', message: 'Too many checkout attempts — please try later.' }, 429);
  }

  const draftHash = await computeDraftHash(pubDraft);
  let holdOk = false;
  try {
    holdOk = await putHold(env, slug, { kind: 'suby-hold', draftHash }, HOLD_TTL_SECONDS);
  } catch {
    holdOk = false;
  }
  if (!holdOk) {
    return jsonRes({ ok: false, error: 'slug_taken', message: SLUG_TAKEN_MESSAGE }, 409);
  }

  let claim;
  try {
    claim = await createClaim(env, {
      slug,
      draft: pubDraft,
      madeBy: pubDraft.made_by || { agent: 'web-checkout' },
      planKind: 'paid',
      receipt: null,
      has_values: false, // values are never carried through Suby checkout — user writes them on the claim page
      replaceHold: true,
      ttlSeconds: HOLD_TTL_SECONDS
    });
  } catch {
    claim = null;
  }
  if (!claim || !claim.ok || !claim.token) {
    await safeDeleteHold(env, slug);
    logFixed(route, false, 'hold_failed');
    return jsonRes(
      { ok: false, error: 'hold_failed', message: 'Could not reserve this name — try another. Nothing was charged.' },
      502
    );
  }

  const tokenHash = typeof claim.tokenHash === 'string' && claim.tokenHash ? claim.tokenHash : await sha256Hex(claim.token);
  const status_key = bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const status_key_sha256 = await sha256Hex(status_key);

  const cfg = cfgEarly;
  const priceCents = String(Math.round(Number(cfg.price_usd) * 100));
  if (!/^[1-9]\d*$/.test(priceCents)) {
    await safeDeleteHold(env, slug);
    await safeDeleteClaim(env, tokenHash);
    logFixed(route, false, 'bad_price_pin');
    return jsonRes({ ok: false, error: 'suby_upstream', message: CHECKOUT_UNAVAILABLE_MESSAGE }, 200);
  }

  const origin = url.origin;
  const payload = {
    mode: 'payment',
    priceCents,
    currency: 'USD',
    taxBehavior: 'inclusive',
    displayName: ('My Agent Family — ' + pubDraft.name).slice(0, 200),
    displayDescription: cfg.period === 'once' ? 'Opens your family page + memory kit ($12 once).' : 'My Agent Family',
    successUrl: origin + '/new?suby=return&slug=' + encodeURIComponent(slug) + '&key=' + status_key,
    cancelUrl: origin + '/new?suby=cancel&slug=' + encodeURIComponent(slug),
    expiresIn: 1800,
    metadata: { slug, draft_hash: draftHash, app: 'myagentfamily' }
  };

  let resp = null;
  let parsed = null;
  try {
    resp = await subyFetch(SUBY_CHECKOUT_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Suby-Api-Key': env.SUBY_API_KEY
      },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: AbortSignal.timeout(15000)
    });
    const text = resp && typeof resp.text === 'function' ? await resp.text() : '';
    if (text && text.length <= 262144) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
  } catch {
    resp = null;
    parsed = null;
  }

  if (!resp || (resp.status !== 201 && resp.status !== 200) || !parsed || typeof parsed !== 'object') {
    await safeDeleteHold(env, slug);
    await safeDeleteClaim(env, tokenHash);
    logFixed(route, false, 'suby_upstream');
    return jsonRes({ ok: false, error: 'suby_upstream', message: CHECKOUT_UNAVAILABLE_MESSAGE }, 200);
  }

  // Suby returns { success, data: CheckoutSession }; also tolerate a flat object.
  const sess = parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data) ? parsed.data : parsed;
  const sessId = sess && typeof sess.id === 'string' && sess.id.length > 0 && sess.id.length <= 200 ? sess.id : null;
  const safeCheckoutUrl = sess && safeSubyUrl(sess.url);

  if (!sessId || !safeCheckoutUrl) {
    await safeDeleteHold(env, slug);
    await safeDeleteClaim(env, tokenHash);
    logFixed(route, false, sessId ? 'bad_checkout_url' : 'suby_upstream');
    return jsonRes(
      {
        ok: false,
        error: sessId ? 'bad_checkout_url' : 'suby_upstream',
        message: CHECKOUT_UNAVAILABLE_MESSAGE
      },
      200
    );
  }

  const now = Date.now();
  const sessionRec = {
    session_id: sessId,
    session_token: typeof sess.token === 'string' && sess.token ? sess.token : null,
    slug,
    draft_hash: draftHash,
    tokenHash,
    claim_token: claim.token,
    status_key_sha256,
    created_at: new Date(now).toISOString(),
    exp: now + SESSION_TTL_SECONDS * 1000,
    paid: false,
    receipt: null
  };
  try {
    await kvPutJson(env, 'suby:session:' + sessId, sessionRec, SESSION_TTL_SECONDS);
    // Raw session id string on suby:slug:<slug> (per interface contract).
    await env.FAMILIES.put('suby:slug:' + slug, String(sessId), { expirationTtl: SESSION_TTL_SECONDS });
  } catch {
    await safeDeleteHold(env, slug);
    await safeDeleteClaim(env, tokenHash);
    logFixed(route, false, 'kv_error');
    return jsonRes({ ok: false, error: 'suby_upstream', message: CHECKOUT_UNAVAILABLE_MESSAGE }, 200);
  }

  return jsonRes(
    {
      ok: true,
      checkout_url: sess.url,
      session_id: sess.id,
      slug,
      status_key,
      expires_in: 1800,
      note: 'Suby secure checkout — pay $12 once there, then return here to make your keys in your browser.'
    },
    200
  );
}

// ---- Route 3: GET /api/suby/status -------------------------------------------------
async function handleStatus(request, env, url) {
  const slug = String(url.searchParams.get('slug') || '');
  const key = url.searchParams.get('key');
  const notFound = () =>
    jsonRes({ ok: false, paid: false, error: 'not_found', message: STATUS_NOT_FOUND_MESSAGE }, 200);

  if (!SLUG_PARAM_RE.test(slug)) return notFound();

  let sessionId = null;
  try {
    const kv = env && env.FAMILIES;
    if (!kv || typeof kv.get !== 'function') return notFound();
    const raw = await kv.get('suby:slug:' + slug);
    sessionId = typeof raw === 'string' && raw ? raw : null;
    // Tolerate a JSON-encoded string index if another writer wrote one.
    if (sessionId && sessionId.startsWith('"') && sessionId.endsWith('"')) {
      try {
        const unq = JSON.parse(sessionId);
        if (typeof unq === 'string') sessionId = unq;
      } catch {
        // keep raw string
      }
    }
  } catch {
    return notFound();
  }

  const session = sessionId ? await loadSession(env, sessionId) : null;
  if (!session || (typeof session.exp === 'number' && session.exp <= Date.now())) {
    return notFound();
  }

  const keyHash = typeof key === 'string' && key.length > 0 ? await sha256Hex(key) : '';
  const expectedHash = typeof session.status_key_sha256 === 'string' ? session.status_key_sha256 : '';
  if (!keyHash || !expectedHash || !safeEqualStrings(keyHash, expectedHash)) {
    logFixed('suby-status', false, 'bad_status_key');
    return jsonRes({ ok: false, paid: false, error: 'bad_status_key' }, 403);
  }

  const realSlug = session.slug || slug;
  if (session.paid === true && typeof session.claim_token === 'string' && session.claim_token) {
    return jsonRes(
      {
        ok: true,
        paid: true,
        slug: realSlug,
        claim_url: url.origin + '/claim/' + session.claim_token,
        family_url: url.origin + '/f/' + realSlug + '/',
        receipt: session.receipt || null
      },
      200
    );
  }
  return jsonRes(
    {
      ok: true,
      paid: false,
      slug: realSlug,
      message: 'Waiting for Suby payment confirmation — updates when payment.succeeded is verified.'
    },
    200
  );
}

// ---- Webhook helpers ---------------------------------------------------------------

// Captured amount in minor units (cents). First present field (not null/undefined) wins —
// never skip a present wrong value to hunt for a passing fallback (fail closed).
// Order documented in docs/SUBY-NOTES.md (webhook docs amount_captured_cents, OpenAPI Payment grossAmountCents, etc.).
const AMOUNT_CANDIDATES = [
  'amount_captured_cents',
  'grossAmountCents',
  'gross_amount_cents',
  'amount_cents',
  'price_cents',
  'priceCents',
  'amount'
];

function extractCapturedCents(d) {
  for (const field of AMOUNT_CANDIDATES) {
    const v = d ? d[field] : undefined;
    if (v === undefined || v === null) continue;
    if (typeof v === 'number') {
      return Number.isSafeInteger(v) && v >= 0 ? v : null;
    }
    if (typeof v === 'string' && /^\d{1,12}$/.test(v)) {
      const n = Number(v);
      return Number.isSafeInteger(n) ? n : null;
    }
    return null;
  }
  return null;
}

function extractPaymentId(d) {
  if (!d || typeof d !== 'object') return '';
  for (const k of ['payment_id', 'paymentId']) {
    if (typeof d[k] === 'string' && d[k]) return d[k].slice(0, 120);
  }
  if (d.object !== 'dispute' && d.object !== 'payout' && typeof d.id === 'string' && d.id) {
    return d.id.slice(0, 120);
  }
  return '';
}

async function findSessionForEvent(env, d) {
  const direct =
    d && typeof d.checkout_session_id === 'string' && d.checkout_session_id
      ? d.checkout_session_id
      : d && typeof d.checkoutSessionId === 'string' && d.checkoutSessionId
        ? d.checkoutSessionId
        : '';
  if (direct) {
    const s = await loadSession(env, direct);
    if (s) return s;
  }
  const payId = extractPaymentId(d);
  if (payId) {
    try {
      const kv = env && env.FAMILIES;
      const sid = kv && typeof kv.get === 'function' ? await kv.get('suby:pay:' + payId) : null;
      if (typeof sid === 'string' && sid) {
        const s = await loadSession(env, sid);
        if (s) return s;
      }
    } catch {
      // ignore lookup error → treated as unknown session
    }
  }
  if (!direct && typeof d?.id === 'string' && d.id) {
    const s = await loadSession(env, d.id);
    if (s) return s;
  }
  return null;
}

async function handlePaymentSucceeded(env, body, cfg) {
  const route = 'suby-webhook';
  const d = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : {};
  const sessionId = d.checkout_session_id ? String(d.checkout_session_id) : d.checkoutSessionId ? String(d.checkoutSessionId) : '';
  const session = sessionId ? await loadSession(env, sessionId) : null;
  if (!session) {
    logFixed(route, false, 'unknown_session');
    return jsonRes({ ok: false, error: 'unknown_session' }, 200);
  }

  // Out-of-order guard: if this exact payment already produced a refund/dispute, never re-grant.
  const paymentId = extractPaymentId(d);
  if (paymentId) {
    const revokedMarker = await kvGetJson(env, 'suby:revpay:' + paymentId);
    if (revokedMarker) {
      logFixed(route, false, 'payment_revoked');
      return jsonRes({ ok: false, error: 'payment_revoked' }, 200);
    }
  }

  // Binding checks: metadata.slug and metadata.draft_hash (when present) must match our stored session.
  const meta = d.metadata && typeof d.metadata === 'object' && !Array.isArray(d.metadata) ? d.metadata : {};
  const slugMismatch = meta.slug !== undefined && meta.slug !== null && meta.slug !== session.slug;
  const hashMismatch =
    meta.draft_hash !== undefined &&
    meta.draft_hash !== null &&
    (typeof session.draft_hash !== 'string' || meta.draft_hash !== session.draft_hash);
  if (slugMismatch || hashMismatch) {
    session.flagged = 'binding_mismatch';
    try {
      await saveSession(env, session);
    } catch {
      // return clean flag result even if flag write failed
    }
    logFixed(route, false, 'binding_mismatch');
    return jsonRes({ ok: false, error: 'binding_mismatch' }, 200);
  }

  // Strict amount + currency pins from server config — fail closed on missing or wrong amount.
  const expectedCents = Math.round(Number(cfg.price_usd) * 100);
  const capturedCents = extractCapturedCents(d);
  const currencyOk = typeof d.currency === 'string' && d.currency.toUpperCase() === 'USD';
  if (capturedCents === null || capturedCents !== expectedCents || !currencyOk) {
    session.flagged = 'amount_mismatch';
    try {
      await saveSession(env, session);
    } catch {
      // best effort flag write
    }
    logFixed(route, false, 'amount_mismatch');
    return jsonRes({ ok: false, error: 'amount_mismatch' }, 200);
  }

  const cryptoTx = d.payment_method && typeof d.payment_method === 'object' ? d.payment_method.crypto : null;
  const payerTxHash =
    cryptoTx && typeof cryptoTx.tx_hash === 'string' && TX_HASH_RE.test(cryptoTx.tx_hash)
      ? cryptoTx.tx_hash
      : typeof d.settlementTxHash === 'string' && TX_HASH_RE.test(d.settlementTxHash)
        ? d.settlementTxHash
        : null;

  // Receipt carries NO buyer email, name, last4 or payer address.
  const receipt = {
    rail: 'suby',
    network: 'suby',
    tx: payerTxHash,
    ref: String(d.id || session.session_id).slice(0, 64),
    pay_to: 'suby-merchant',
    units: String(cfg.price_units),
    settled: new Date().toISOString(),
    payment_method_type: d.payment_method && PAYMENT_METHOD_TYPES.includes(d.payment_method.type) ? d.payment_method.type : null,
    receipt_url: safeSubyUrl(d.receipt_url)
  };

  let attached = null;
  try {
    attached = await attachReceiptByTokenHash(env, session.tokenHash, receipt);
  } catch {
    attached = null;
  }

  session.receipt = receipt;
  session.receipt_attached = Boolean(attached);
  session.paid = true;
  session.paid_at = new Date().toISOString();
  if (!attached) session.flag = 'claim_expired_after_payment';

  try {
    await saveSession(env, session);
    if (paymentId) {
      await env.FAMILIES.put('suby:pay:' + paymentId, String(session.session_id), {
        expirationTtl: remainingTtlSeconds(session)
      });
    }
  } catch {
    logFixed(route, false, 'kv_error');
  }

  return jsonRes({ ok: true, granted: true, claim_attached: Boolean(attached) }, 200);
}

async function handleRevoke(env, type, body) {
  const route = 'suby-webhook';
  const d = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : {};
  const paymentId = extractPaymentId(d);
  const TOMBSTONE_TTL = 60 * 60 * 24 * 90; // 90 days — covers card dispute windows even if session lookup misses
  if (paymentId) {
    try {
      await env.FAMILIES.put('suby:revpay:' + paymentId, JSON.stringify({ reason: type, at: new Date().toISOString() }), {
        expirationTtl: TOMBSTONE_TTL
      });
    } catch {
      logFixed(route, false, 'kv_error');
    }
  }
  const session = await findSessionForEvent(env, d);
  if (!session) {
    logFixed(route, false, 'unknown_session');
    return jsonRes({ ok: false, error: 'unknown_session' }, 200);
  }
  session.paid = false;
  session.revoked_reason = type;
  session.revoked_at = new Date().toISOString();
  try {
    await saveSession(env, session);
    if (session.tokenHash) {
      await env.FAMILIES.put('suby:revoked:' + session.tokenHash, JSON.stringify({ reason: type, at: session.revoked_at }), {
        expirationTtl: TOMBSTONE_TTL
      });
    }
  } catch {
    logFixed(route, false, 'kv_error');
  }
  return jsonRes({ ok: true, revoked: true }, 200);
}

// ---- Route 4: POST /api/suby/webhook -----------------------------------------------
async function handleWebhook(request, env) {
  const route = 'suby-webhook';
  // Raw text FIRST — signature covers exact bytes `${ts}.${raw}`.
  const raw = await request.text();
  const ts = request.headers.get('x-webhook-timestamp') || '';
  const sig = request.headers.get('x-webhook-signature') || '';
  const secret = env.SUBY_WEBHOOK_SECRET;

  const tsOk = /^\d+$/.test(ts) && Number.isSafeInteger(Number(ts)) && Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) <= WEBHOOK_TOLERANCE_SECONDS;
  if (typeof secret !== 'string' || !secret || !tsOk || !/^v1=[0-9a-f]{64}$/i.test(sig)) {
    logFixed(route, false, 'invalid_signature');
    return jsonRes({ ok: false, error: 'invalid_signature' }, 401);
  }

  const enc = new TextEncoder();
  let expectedHex = '';
  try {
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = await crypto.subtle.sign('HMAC', key, enc.encode(ts + '.' + raw));
    expectedHex = bytesToHex(new Uint8Array(mac));
  } catch {
    logFixed(route, false, 'hmac_error');
    return jsonRes({ ok: false, error: 'invalid_signature' }, 401);
  }
  const givenHex = sig.slice(3).toLowerCase();
  if (!safeEqualStrings(expectedHex, givenHex)) {
    logFixed(route, false, 'invalid_signature');
    return jsonRes({ ok: false, error: 'invalid_signature' }, 401);
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonRes({ ok: false, error: 'bad_json' }, 400);
  }
  const id = body && typeof body === 'object' ? body.id : null;
  const type = body && typeof body === 'object' ? body.type : null;
  if (typeof id !== 'string' || id.length < 1 || id.length > 100 || typeof type !== 'string' || type.length < 1) {
    return jsonRes({ ok: false, error: 'bad_event' }, 400);
  }

  if (agentBlessSubyHook) {
    const abRes = await agentBlessSubyHook(env, body);
    if (abRes) return abRes;
  }

  const first = await putNonceOnce(env, 'suby-evt:' + id, 'suby-webhook');
  if (!first) {
    return jsonRes({ ok: true, duplicate: true }, 200);
  }

  if (type === 'payment.succeeded') {
    const cfg = await getPaymentConfig(env);
    return handlePaymentSucceeded(env, body, cfg);
  }
  if (type === 'payment.refunded' || type === 'dispute.opened' || type === 'dispute.prevented') {
    return handleRevoke(env, type, body);
  }
  return jsonRes({ ok: true, ignored: true }, 200);
}

// ---- Entry point -------------------------------------------------------------------
export async function handleSuby(request, env, ctx, url) {
  const u = url instanceof URL ? url : new URL(request.url);
  const pathname = u.pathname || '';
  if (!pathname.startsWith('/api/suby/')) return null;

  const method = String(request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      }
    });
  }

  try {
    if (pathname === '/api/suby/config') {
      if (method !== 'GET') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405, { Allow: 'GET, OPTIONS' });
      return handleConfig(env || {});
    }
    if (pathname === '/api/suby/checkout') {
      if (method !== 'POST') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405, { Allow: 'POST, OPTIONS' });
      return await handleCheckout(request, env || {}, u);
    }
    if (pathname === '/api/suby/status') {
      if (method !== 'GET') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405, { Allow: 'GET, OPTIONS' });
      return await handleStatus(request, env || {}, u);
    }
    if (pathname === '/api/suby/webhook') {
      if (method !== 'POST') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405, { Allow: 'POST, OPTIONS' });
      return await handleWebhook(request, env || {});
    }
    return jsonRes({ ok: false, error: 'not_found' }, 404);
  } catch (e) {
    // Never log raw error messages (could carry upstream text or tokens) — fixed code + error name class only.
    const routeLabel = pathname.slice('/api/suby/'.length).split('/')[0];
    const knownRoute = ['checkout', 'webhook', 'status', 'config'].includes(routeLabel) ? 'suby-' + routeLabel : 'suby-config';
    logFixed(knownRoute, false, 'internal_error');
    return jsonRes(
      { ok: false, error: 'server_error', message: 'Something went wrong on our side. Nothing was charged by us here.' },
      500
    );
  }
}
