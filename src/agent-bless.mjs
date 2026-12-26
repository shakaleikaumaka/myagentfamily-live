// SPDX-License-Identifier: GPL-3.0-or-later
// Agent Bless & Hire door (/bless) — built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
// Independent module:
//   - Base USDC wallet-to-wallet blessing to osoartist.eth via gift-rail + server-side on-chain Transfer verification.
//   - Suby Apple Pay / card checkout with server-fixed agent templates, enabled ONLY when BOTH Suby secrets exist,
//     and isolated verified-webhook handling (bound through src/suby.mjs hook slot before family nonce/handler logic).
//   - Honest Privy Apple Pay readiness config (never claims live while domain whitelist / enable flag is off).
// Pure WebCrypto + fetch + Workers KV. No node: imports. Fixed-code logs only.

import { sha256Hex, bytesToHex } from './shared.mjs';
import { rateLimit } from './kv.mjs';
import { __setAgentBlessSubyHook } from './suby.mjs';

export const AGENT_BLESS_CSP =
  "default-src 'self'; script-src 'self' https://lang.opensourceorchestra.org https://translate.google.com https://translate.googleapis.com; style-src 'self' 'unsafe-inline' https://www.gstatic.com; img-src 'self' data: blob: https://www.gstatic.com https://translate.googleapis.com https://translate.google.com http://translate.google.com https://www.google.com; font-src 'self'; connect-src 'self' https://gift-rail.opensourceorchestra.org https://lang.opensourceorchestra.org https://ohana-chat.shakaverse.workers.dev https://translate.google.com https://translate.googleapis.com https://translate-pa.googleapis.com; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAY_TO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
const CHAIN_ID = 8453;
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const BASE_RPC_URLS = Object.freeze(['https://mainnet.base.org', 'https://base-rpc.publicnode.com']);

const MIN_CENTS = 369;
const MAX_CENTS = 36900;
const MIN_ATOMIC = 3690000n; // $3.69 (6 decimals)
const MAX_ATOMIC = 369000000n; // $369.00 cap on-chain
const MAX_BLOCK_AGE = 43200n; // 24h at 2-second Base blocks

const MAX_BODY_BYTES = 8192; // 8 KB strict POST cap
const SUBY_CHECKOUT_URL = 'https://api.beta.suby.fi/v3/checkout/sessions';
const SUBY_WEBHOOK_APP = 'ohana-agent-bless';
const SESSION_TTL_SECONDS = 30 * 86400; // 30 days for Suby session/receipt records
const REV_TOMBSTONE_TTL = 90 * 86400; // 90 days — mirrors house suby.mjs dispute window (7776000s)
const EVT_DONE_TTL = 90 * 86400;
const CLIENT_REF_TTL = 86400; // 24h idempotent recovery by 128-bit browser secret

const BLESS_ID_RE = /^[0-9a-f]{24}$/;
const KEY_RE = /^[0-9a-f]{64}$/;
const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const SUBY_SESSION_ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const SUBY_REF_ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const PAYMENT_METHOD_TYPES = ['card', 'apple_pay', 'google_pay', 'crypto'];
const TERMINAL_STATUSES = Object.freeze(['refunded', 'revoked', 'flagged', 'dispute']);

// Same first-present-field precedence as src/suby.mjs AMOUNT_CANDIDATES (never skip a present wrong value).
const AMOUNT_CANDIDATES = [
  'amount_captured_cents',
  'grossAmountCents',
  'gross_amount_cents',
  'amount_cents',
  'price_cents',
  'priceCents',
  'amount'
];

// Server-owned fixed agent templates. Suby displayName/description NEVER come from request body.
const AGENTS = Object.freeze({
  peps: Object.freeze({
    slug: 'peps',
    checkoutName: 'Peps 🧪 — peptide COA paperwork blessing',
    checkoutDesc: 'Peps peptide certificate (COA) paperwork checker — hired by donation (min $3.69, more welcome). Paperwork only, no medical advice.',
    toolUrl: 'https://agentpep-door.shakaverse.workers.dev/'
  }),
  '4c': Object.freeze({
    slug: '4c',
    checkoutName: '4C 🌊 — community companion blessing',
    checkoutDesc: '4C unofficial machine community companion guide — community companion blessing (min $3.69, more welcome).',
    toolUrl: 'https://agent4c-door.shakaverse.workers.dev/'
  }),
  circle: Object.freeze({
    slug: 'circle',
    checkoutName: 'Open Source Orchestra community circle 🎻',
    checkoutDesc: 'Circle blessing for the shared open-source ʻohana commons — memory kit, frames, songs (CC BY-SA 4.0) and code (GPL-3.0). Min $3.69.',
    toolUrl: 'https://opensourceorchestra.org/'
  })
});

const AGENT_SLUGS = Object.freeze(['peps', '4c', 'circle']);
const SUBY_NOT_CONFIGURED_MSG = 'Apple Pay / card via Suby is connecting soon — Base USDC blessing is live below.';
const SUBY_UPSTREAM_MSG = 'Apple Pay / card checkout could not be opened right now — nothing was charged by us. Base USDC blessing below is live.';
const SUBY_SETTLEMENT_NOTE = 'Paid via Suby (processed to merchant balance) — your keys/receipt stay yours.';
const BASE_SETTLEMENT_NOTE = 'Direct USDC on Base is wallet-to-wallet to osoartist.eth — no gas fee for the signer.';

// Fixed-code log reason allowlist — structurally impossible to log request/upstream strings.
const LOG_REASONS = new Set([
  'config',
  'suby_not_configured',
  'bad_request',
  'rate_limited',
  'kv_unavailable',
  'checkout_created',
  'suby_upstream',
  'bad_checkout_url',
  'webhook_succeeded',
  'webhook_already',
  'webhook_duplicate',
  'webhook_terminal',
  'webhook_amount_mismatch',
  'webhook_binding_mismatch',
  'webhook_revoked',
  'webhook_dispute',
  'webhook_unknown_bless',
  'recorded_onchain',
  'tx_replay_blocked',
  'tx_refused',
  'bad_key',
  'not_found',
  'method_not_allowed',
  'internal_error'
]);

function logFixed(ok, reason) {
  try {
    const r = LOG_REASONS.has(reason) ? reason : 'internal_error';
    console.log(JSON.stringify({ route: 'agent-bless', ok: Boolean(ok), reason: r }));
  } catch {
    // Logging must never break a money path.
  }
}

function jsonRes(obj, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...extraHeaders
    }
  });
}

function safeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function randomHex(nBytes) {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(nBytes)));
}

function sessionKey(blessId) {
  return 'agentbless:session:' + blessId;
}

function remainingTtlSeconds(rec) {
  const exp = rec && typeof rec.exp === 'number' && Number.isFinite(rec.exp) ? rec.exp : 0;
  if (exp <= 0) return SESSION_TTL_SECONDS;
  return Math.max(60, Math.ceil((exp - Date.now()) / 1000));
}

async function kvGetText(env, key) {
  const kv = env && env.FAMILIES;
  if (!kv || typeof kv.get !== 'function') return null;
  try {
    const raw = await kv.get(key);
    if (typeof raw !== 'string' || !raw) return null;
    if (raw.startsWith('"') && raw.endsWith('"')) {
      try {
        const unq = JSON.parse(raw);
        return typeof unq === 'string' ? unq : null;
      } catch {
        return null;
      }
    }
    return raw;
  } catch {
    return null;
  }
}

async function kvGetJson(env, key) {
  const kv = env && env.FAMILIES;
  if (!kv || typeof kv.get !== 'function') return null;
  try {
    const v = await kv.get(key, 'json');
    if (v === null || v === undefined) return null;
    if (typeof v === 'string') {
      try {
        const p = JSON.parse(v);
        return p && typeof p === 'object' ? p : null;
      } catch {
        return null;
      }
    }
    return typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    try {
      const s = await kv.get(key);
      if (typeof s !== 'string' || !s) return null;
      const p = JSON.parse(s);
      return p && typeof p === 'object' ? p : null;
    } catch {
      return null;
    }
  }
}

async function kvPutJson(env, key, obj, ttlSecondsOrNull) {
  const kv = env && env.FAMILIES;
  if (!kv || typeof kv.put !== 'function') throw new Error('kv_unavailable');
  const opts = {};
  if (ttlSecondsOrNull !== null && ttlSecondsOrNull !== undefined) {
    opts.expirationTtl = Math.max(60, Math.ceil(Number(ttlSecondsOrNull) || 60));
  }
  await kv.put(key, JSON.stringify(obj), opts);
}

async function loadSession(env, blessId) {
  if (typeof blessId !== 'string' || !BLESS_ID_RE.test(blessId)) return null;
  const rec = await kvGetJson(env, sessionKey(blessId));
  if (!rec || typeof rec !== 'object' || rec.bless_id !== blessId) return null;
  if (!AGENT_SLUGS.includes(rec.agent_slug)) return null;
  return rec;
}

async function saveSession(env, rec) {
  const ttl = rec.rail === 'suby' ? remainingTtlSeconds(rec) : null;
  await kvPutJson(env, sessionKey(rec.bless_id), rec, ttl);
}

function isSafeSubyHostname(hostname) {
  return typeof hostname === 'string' && (hostname === 'suby.fi' || hostname.endsWith('.suby.fi'));
}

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
    if (typeof d[k] === 'string' && SUBY_REF_ID_RE.test(d[k])) return d[k];
  }
  if (d.object !== 'dispute' && d.object !== 'payout' && typeof d.id === 'string' && SUBY_REF_ID_RE.test(d.id) && !d.id.startsWith('cs_')) {
    return d.id;
  }
  return '';
}

function collectSessionIdCandidates(d) {
  const out = [];
  const push = (v) => {
    if (typeof v === 'string' && SUBY_SESSION_ID_RE.test(v) && !out.includes(v)) out.push(v);
  };
  if (!d || typeof d !== 'object') return out;
  push(d.checkout_session_id);
  push(d.checkoutSessionId);
  push(d.session_id);
  if (d.checkoutSession && typeof d.checkoutSession === 'object') push(d.checkoutSession.id);
  if (d.object === 'checkout_session' || (typeof d.id === 'string' && d.id.startsWith('cs_'))) push(d.id);
  return out;
}

function originFor(url, env) {
  if (url && url.hostname === 'myagentfamily.com') return 'https://myagentfamily.com';
  if (url && url.hostname === 'myagentfamily-rehearsal.shakaverse.workers.dev') {
    return 'https://myagentfamily-rehearsal.shakaverse.workers.dev';
  }
  if (env && env.AGENT_BLESS_TEST_MODE === '1' && url && url.hostname === '127.0.0.1' && url.protocol === 'http:') {
    return url.origin;
  }
  return 'https://myagentfamily.com';
}

async function readJsonBody(request) {
  let raw = '';
  try {
    raw = await request.text();
  } catch {
    return { ok: false, status: 400, error: 'bad_json' };
  }
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: 'body_too_large' };
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, error: 'bad_json' };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'bad_json' };
  return { ok: true, body };
}

function parseAmountCents(v) {
  if (typeof v === 'number') {
    return Number.isInteger(v) && v >= MIN_CENTS && v <= MAX_CENTS ? v : null;
  }
  if (typeof v === 'string' && /^\d{1,5}$/.test(v)) {
    const n = Number(v);
    return Number.isInteger(n) && n >= MIN_CENTS && n <= MAX_CENTS ? n : null;
  }
  return null;
}

function cleanNote(v) {
  if (v === undefined || v === null) return { ok: true, note: null };
  if (typeof v !== 'string') return { ok: false };
  const cleaned = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
  return { ok: true, note: cleaned || null };
}

function fixedAgentToolUrl(agentSlug) {
  return AGENTS[agentSlug] ? AGENTS[agentSlug].toolUrl : AGENTS.circle.toolUrl;
}

function subyConfiguredFlags(env) {
  const hasKey = Boolean(env && typeof env.SUBY_API_KEY === 'string' && env.SUBY_API_KEY);
  const hasSecret = Boolean(env && typeof env.SUBY_WEBHOOK_SECRET === 'string' && env.SUBY_WEBHOOK_SECRET);
  return { hasKey, hasSecret, enabled: hasKey && hasSecret };
}

async function ipHash(env, request, tag) {
  const ip =
    request.headers.get('cf-connecting-ip') ||
    String(request.headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
    'local';
  return sha256Hex('agent-bless-rl:' + tag + ':' + (env.RL_SALT || 'ohana') + ':' + ip);
}

// Test seams (module-level, default null → globalThis.fetch at call time).
let subyFetchForTests = null;
let rpcFetchForTests = null;
const INFLIGHT_BY_KV = new WeakMap();

function inflightState(env) {
  const kv = env && env.FAMILIES;
  if (kv && (typeof kv === 'object' || typeof kv === 'function')) {
    let st = INFLIGHT_BY_KV.get(kv);
    if (!st) {
      st = { tx: new Set(), evt: new Set() };
      INFLIGHT_BY_KV.set(kv, st);
    }
    return st;
  }
  return { tx: new Set(), evt: new Set() };
}

export function __setAgentBlessFetchForTests(fn) {
  subyFetchForTests = typeof fn === 'function' ? fn : null;
}

export function __setBaseRpcFetchForTests(fn) {
  rpcFetchForTests = typeof fn === 'function' ? fn : null;
}

async function subyFetch(url, init) {
  const f = subyFetchForTests || globalThis.fetch;
  return f(url, init);
}

async function rpcFetch(url, init) {
  const f = rpcFetchForTests || globalThis.fetch;
  return f(url, init);
}

// ---- Route: GET /api/agent-bless/config --------------------------------------------
function handleConfig(env) {
  const suby = subyConfiguredFlags(env);
  const privyConfigured = Boolean(env && typeof env.PRIVY_APP_ID === 'string' && env.PRIVY_APP_ID);
  const privyEnabledFlag = Boolean(env && env.PRIVY_APPLE_PAY_ENABLED === '1');
  const privyEnabled = privyConfigured && privyEnabledFlag;
  return jsonRes(
    {
      ok: true,
      usdc_live: true,
      chain_id: CHAIN_ID,
      asset: USDC_BASE,
      pay_to: PAY_TO,
      min_usd: '3.69',
      max_usd: '369',
      suby_configured: suby.hasKey,
      suby_checkout_enabled: suby.enabled,
      ...(suby.hasKey && !suby.hasSecret ? { suby_note: 'webhook secret pending' } : {}),
      privy_apple_pay: {
        configured: privyConfigured,
        enabled: privyEnabled,
        status: privyEnabled ? 'configured' : 'domain_whitelist_required'
      }
    },
    200
  );
}

// ---- Route: POST /api/agent-bless/suby-checkout -------------------------------------
async function handleSubyCheckout(request, env, url) {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    logFixed(false, 'bad_request');
    return jsonRes(
      { ok: false, error: parsed.error, message: parsed.error === 'body_too_large' ? 'Request body is too large.' : 'Send a valid JSON body.' },
      parsed.status
    );
  }
  const body = parsed.body;
  const agentSlug = typeof body.agent_slug === 'string' ? body.agent_slug : '';
  if (!AGENT_SLUGS.includes(agentSlug)) {
    return jsonRes({ ok: false, error: 'bad_agent_slug', message: 'Choose Peps, 4C or the community circle.' }, 400);
  }
  const amountCents = parseAmountCents(body.amount_cents);
  if (amountCents === null) {
    return jsonRes({ ok: false, error: 'bad_amount', message: 'Choose an amount between $3.69 and $369.00 (in whole cents).' }, 400);
  }
  const noteClean = cleanNote(body.note);
  if (!noteClean.ok) {
    return jsonRes({ ok: false, error: 'bad_note', message: 'Job note must be short plain text (up to 160 characters).' }, 400);
  }

  const suby = subyConfiguredFlags(env);
  // Unconfigured check BEFORE any rate-limit or session KV write/read (mirrors PA-06 zero-write rule).
  if (!suby.enabled) {
    logFixed(false, 'suby_not_configured');
    return jsonRes(
      {
        ok: false,
        configured: false,
        suby_configured: suby.hasKey,
        suby_checkout_enabled: false,
        error: 'suby_not_configured',
        message: suby.hasKey ? 'Suby webhook verification secret is still pending — Base USDC blessing is live below.' : SUBY_NOT_CONFIGURED_MSG
      },
      200
    );
  }

  if (!env.FAMILIES || typeof env.FAMILIES.put !== 'function') {
    logFixed(false, 'kv_unavailable');
    return jsonRes({ ok: false, error: 'kv_unavailable', message: 'Checkout storage is briefly unavailable — nothing was charged. Try Base USDC below.' }, 503);
  }

  const ipH = await ipHash(env, request, 'co');
  const rlIp = await rateLimit(env, 'ab-co-ip-h', ipH, 8, 3600);
  const rlHouse = rlIp ? await rateLimit(env, 'ab-co-house-d', 'house', 100, 86400) : false;
  if (!rlIp || !rlHouse) {
    logFixed(false, 'rate_limited');
    return jsonRes(
      { ok: false, error: 'rate_limited', message: 'Too many checkout attempts right now — please try later, or bless with Base USDC below.' },
      429
    );
  }

  const blessId = randomHex(12); // 24 hex chars
  const statusKey = randomHex(32); // 64 hex chars (256-bit secret)
  const statusKeyHash = await sha256Hex(statusKey);
  const origin = originFor(url, env);
  const template = AGENTS[agentSlug];
  const now = Date.now();

  const rec = {
    bless_id: blessId,
    agent_slug: agentSlug,
    amount_cents: amountCents,
    amount_usd: (amountCents / 100).toFixed(2),
    currency: 'USD',
    note: noteClean.note,
    status_key_sha256: statusKeyHash,
    status: 'pending',
    paid: false,
    rail: 'suby',
    paid_onchain_usdc: false,
    pay_to: 'suby-merchant',
    suby_session_id: null,
    suby_payment_id: null,
    created_at: new Date(now).toISOString(),
    exp: now + SESSION_TTL_SECONDS * 1000
  };

  try {
    await saveSession(env, rec);
  } catch {
    logFixed(false, 'kv_unavailable');
    return jsonRes({ ok: false, error: 'kv_unavailable', message: 'Could not prepare checkout safely — nothing was charged.' }, 503);
  }

  const payload = {
    mode: 'payment',
    priceCents: String(amountCents),
    currency: 'USD',
    taxBehavior: 'inclusive',
    displayName: template.checkoutName,
    displayDescription: template.checkoutDesc,
    successUrl: origin + '/bless?suby=return&bless=' + blessId + '&key=' + statusKey,
    cancelUrl: origin + '/bless?suby=cancel&bless=' + blessId,
    expiresIn: 1800,
    metadata: { app: SUBY_WEBHOOK_APP, bless_id: blessId, agent_slug: agentSlug }
  };

  let resp = null;
  let text = '';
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
    if (resp && typeof resp.text === 'function') text = await resp.text();
  } catch {
    resp = null;
    text = '';
  }

  let parsedUp = null;
  if (typeof text === 'string' && text.length > 0 && text.length <= 262144) {
    try {
      parsedUp = JSON.parse(text);
    } catch {
      parsedUp = null;
    }
  }

  const httpOk = resp && (resp.status === 200 || resp.status === 201);
  const envelopeOk =
    parsedUp &&
    typeof parsedUp === 'object' &&
    !Array.isArray(parsedUp) &&
    parsedUp.success !== false &&
    (!(parsedUp.data && typeof parsedUp.data === 'object') || parsedUp.success === true || parsedUp.success === undefined);

  const sess =
    parsedUp && parsedUp.data && typeof parsedUp.data === 'object' && !Array.isArray(parsedUp.data) ? parsedUp.data : parsedUp;
  const rawSessId = sess && (sess.id || sess.session_id);
  const sessId =
    httpOk && envelopeOk && typeof rawSessId === 'string' && SUBY_SESSION_ID_RE.test(rawSessId) ? rawSessId : null;
  const safeUrl = httpOk && envelopeOk && sess ? safeSubyUrl(sess.url || sess.checkout_url) : null;

  if (!sessId || !safeUrl) {
    rec.status = 'failed';
    rec.paid = false;
    rec.error_code = sessId ? 'bad_checkout_url' : 'suby_upstream';
    try {
      await saveSession(env, rec);
    } catch {
      // Already failing closed; best-effort status note.
    }
    logFixed(false, sessId ? 'bad_checkout_url' : 'suby_upstream');
    return jsonRes(
      {
        ok: false,
        configured: true,
        suby_checkout_enabled: true,
        error: sessId ? 'bad_checkout_url' : 'suby_upstream',
        message: SUBY_UPSTREAM_MSG
      },
      200
    );
  }

  rec.suby_session_id = sessId;
  try {
    await saveSession(env, rec);
    // Reverse index: Suby checkout session id -> our bless_id (raw 24-hex string, like suby:slug:<slug>).
    await env.FAMILIES.put('agentbless:by-cs:' + sessId, blessId, { expirationTtl: remainingTtlSeconds(rec) });
  } catch {
    logFixed(false, 'kv_unavailable');
    return jsonRes({ ok: false, error: 'kv_unavailable', message: 'Could not store checkout safely — nothing was charged by us.' }, 503);
  }

  // Never return Suby's session_token or upstream extras to the browser.
  logFixed(true, 'checkout_created');
  return jsonRes({
    ok: true,
    configured: true,
    checkout_url: safeUrl,
    bless_id: blessId,
    status_key: statusKey
  });
}

// ---- Isolated verified Suby webhook handling ---------------------------------------
// Pure synchronous predicate (exported for callers/tests that already hold parsed body).
export function isAgentBlessSubyEvent(body) {
  const d = body && typeof body === 'object' && body.data && typeof body.data === 'object' ? body.data : null;
  const meta = d && d.metadata && typeof d.metadata === 'object' ? d.metadata : null;
  return Boolean(meta && meta.app === SUBY_WEBHOOK_APP);
}

// Called ONLY from src/suby.mjs handleWebhook AFTER HMAC-SHA256 `v1=` signature + 300 s timestamp verification
// on exact raw bytes, JSON.parse, and id/type validation, and BEFORE family `suby-evt:` nonce / claim logic.
// Returns a Response when handled as an agent-bless event; returns null (with ZERO KV writes) for family/foreign events.
export async function maybeHandleAgentBlessSubyWebhook(env, body) {
  try {
    return await dispatchAgentBlessSubyWebhook(env || {}, body);
  } catch {
    logFixed(false, 'internal_error');
    // Fail closed on unexpected internal error: never grant, tell Suby sender to retry (non-2xx).
    return jsonRes({ ok: false, error: 'server_error' }, 500);
  }
}

async function findAgentBlessSessionForEvent(env, d, meta) {
  const appTag = meta.app === SUBY_WEBHOOK_APP;
  if (appTag && typeof meta.bless_id === 'string' && BLESS_ID_RE.test(meta.bless_id)) {
    const byMeta = await loadSession(env, meta.bless_id);
    if (byMeta && byMeta.rail === 'suby') return { rec: byMeta, matched: true };
  }

  // Reverse index by Suby checkout session id (covers payment + events carrying session id).
  for (const csId of collectSessionIdCandidates(d)) {
    const blessId = await kvGetText(env, 'agentbless:by-cs:' + csId);
    if (blessId && BLESS_ID_RE.test(blessId)) {
      const r = await loadSession(env, blessId);
      if (r && r.rail === 'suby' && (!r.suby_session_id || r.suby_session_id === csId)) {
        return { rec: r, matched: true };
      }
    }
  }

  // Reverse index by Suby payment id (covers refund/dispute payloads that carry payment_id and no checkout_session_id).
  const payIds = [];
  for (const k of ['payment_id', 'paymentId']) {
    if (typeof d[k] === 'string' && SUBY_REF_ID_RE.test(d[k]) && !payIds.includes(d[k])) payIds.push(d[k]);
  }
  const primaryPayId = extractPaymentId(d);
  if (primaryPayId && !payIds.includes(primaryPayId)) payIds.unshift(primaryPayId);
  for (const payId of payIds) {
    const blessId = await kvGetText(env, 'agentbless:by-pay:' + payId);
    if (blessId && BLESS_ID_RE.test(blessId)) {
      const r = await loadSession(env, blessId);
      if (r && r.rail === 'suby') return { rec: r, matched: true };
    }
  }

  // Fallback when metadata carries bless_id without app tag: only match if record already exists as agent-bless Suby session.
  if (typeof meta.bless_id === 'string' && BLESS_ID_RE.test(meta.bless_id)) {
    const r = await loadSession(env, meta.bless_id);
    if (r && r.rail === 'suby' && (meta.agent_slug === undefined || meta.agent_slug === r.agent_slug)) {
      return { rec: r, matched: true };
    }
  }

  return { rec: null, matched: false, appTag };
}

async function dispatchAgentBlessSubyWebhook(env, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const type = typeof body.type === 'string' ? body.type : '';
  const d = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : null;
  const meta = d && d.metadata && typeof d.metadata === 'object' && !Array.isArray(d.metadata) ? d.metadata : {};
  const appTag = meta.app === SUBY_WEBHOOK_APP;

  const relevant =
    type === 'payment.succeeded' ||
    type === 'payment.refunded' ||
    type === 'dispute.opened' ||
    type === 'dispute.prevented' ||
    type === 'payment.failed' ||
    type === 'payment.partially_refunded';

  if (!d) {
    return appTag ? jsonRes({ ok: false, error: 'unknown_bless_session' }, 200) : null;
  }
  if (!env.FAMILIES) {
    return appTag ? jsonRes({ ok: false, error: 'kv_unavailable' }, 500) : null;
  }

  const found = await findAgentBlessSessionForEvent(env, d, meta);
  const rec = found.rec;
  if (!rec) {
    if (appTag) {
      logFixed(false, 'webhook_unknown_bless');
      // Never write suby:* family tombstones or claim state for agent-bless app events.
      return jsonRes({ ok: false, error: 'unknown_bless_session' }, 200);
    }
    // Not an agent-bless event — fall through with ZERO writes so family handler is 100% unchanged.
    return null;
  }

  if (!relevant) {
    if (!appTag && meta.app !== undefined && meta.app !== SUBY_WEBHOOK_APP && !found.matched) return null;
    return jsonRes({ ok: true, ignored: true }, 200);
  }

  // Per-event dedupe: KV done-marker + synchronous in-isolate in-flight set (same pattern as kv.mjs putNonceOnce).
  const evtHash = await sha256Hex('agentbless-evt:' + String(body.id || ''));
  const doneKey = 'agentbless:done-evt:' + evtHash;
  const st = inflightState(env);
  const inflightKey = String(body.id || '') + ':' + type + ':' + String(d.id || '') + ':' + String(d.checkout_session_id || '');
  if (st.evt.has(inflightKey)) {
    return jsonRes({ ok: true, duplicate: true }, 200);
  }
  st.evt.add(inflightKey);

  try {
    const done = await kvGetText(env, doneKey);
    if (done !== null) {
      logFixed(true, 'webhook_duplicate');
      return jsonRes({ ok: true, duplicate: true }, 200);
    }

    const res = await applyAgentBlessWebhookEvent(env, type, body, d, meta, rec);
    if (res.status >= 200 && res.status < 300) {
      try {
        await env.FAMILIES.put(doneKey, '1', { expirationTtl: EVT_DONE_TTL });
      } catch {
        // State machine below is monotonic/idempotent, so missing done-marker can only re-run an idempotent transition.
      }
    }
    return res;
  } finally {
    st.evt.delete(inflightKey);
  }
}

async function writePaymentRevocationTombstone(env, paymentId) {
  if (!paymentId || !SUBY_REF_ID_RE.test(paymentId)) return;
  await env.FAMILIES.put('agentbless:revpay:' + paymentId, '1', { expirationTtl: REV_TOMBSTONE_TTL });
}

async function hasPaymentRevocationTombstone(env, paymentId) {
  if (!paymentId || !SUBY_REF_ID_RE.test(paymentId)) return false;
  const own = await kvGetText(env, 'agentbless:revpay:' + paymentId);
  if (own !== null) return true;
  // Read-only cross-check against house tombstone (payment ids are globally unique per Suby payment; we NEVER write suby:* keys).
  const house = await kvGetText(env, 'suby:revpay:' + paymentId);
  return house !== null;
}

async function applyAgentBlessWebhookEvent(env, type, body, d, meta, rec) {
  const nowIso = new Date().toISOString();
  const paymentId = extractPaymentId(d);
  const payIdList = [];
  for (const k of ['payment_id', 'paymentId']) {
    if (typeof d[k] === 'string' && SUBY_REF_ID_RE.test(d[k]) && !payIdList.includes(d[k])) payIdList.push(d[k]);
  }
  if (paymentId && !payIdList.includes(paymentId)) payIdList.unshift(paymentId);

  // Non-success events: never revoke/refund a session when any present identifier points elsewhere.
  if (type !== 'payment.succeeded' && await crossBindingConflict(env, type, d, meta, rec, payIdList)) {
    logFixed(false, 'webhook_binding_mismatch');
    return jsonRes({ ok: false, error: 'binding_mismatch' }, 200);
  }

  if (type === 'payment.refunded') {
    rec.paid = false;
    rec.status = 'refunded';
    rec.revoked_reason = 'payment.refunded';
    rec.revoked_at = nowIso;
    try {
      await saveSession(env, rec);
      for (const pid of payIdList) await writePaymentRevocationTombstone(env, pid);
      if (paymentId && !rec.suby_payment_id) {
        rec.suby_payment_id = paymentId;
        await env.FAMILIES.put('agentbless:by-pay:' + paymentId, rec.bless_id, { expirationTtl: remainingTtlSeconds(rec) });
      }
    } catch {
      logFixed(false, 'kv_unavailable');
      return jsonRes({ ok: false, error: 'kv_unavailable' }, 500);
    }
    logFixed(true, 'webhook_revoked');
    return jsonRes({ ok: true, revoked: true, status: 'refunded' }, 200);
  }

  if (type === 'dispute.opened') {
    // Mirror house suby.mjs: dispute.opened revokes paid flag & writes tombstone, never auto-deletes records.
    rec.paid = false;
    rec.status = 'dispute';
    rec.dispute_flag = true;
    rec.revoked_reason = 'dispute.opened';
    rec.revoked_at = nowIso;
    try {
      await saveSession(env, rec);
      for (const pid of payIdList) await writePaymentRevocationTombstone(env, pid);
    } catch {
      logFixed(false, 'kv_unavailable');
      return jsonRes({ ok: false, error: 'kv_unavailable' }, 500);
    }
    logFixed(true, 'webhook_dispute');
    return jsonRes({ ok: true, dispute_flagged: true, status: 'dispute' }, 200);
  }

  if (type === 'dispute.prevented') {
    // Mirrors house suby.mjs handleRevoke treatment of dispute.prevented (revokes, never re-grants).
    rec.paid = false;
    rec.status = 'revoked';
    rec.revoked_reason = 'dispute.prevented';
    rec.revoked_at = nowIso;
    try {
      await saveSession(env, rec);
      for (const pid of payIdList) await writePaymentRevocationTombstone(env, pid);
    } catch {
      logFixed(false, 'kv_unavailable');
      return jsonRes({ ok: false, error: 'kv_unavailable' }, 500);
    }
    logFixed(true, 'webhook_revoked');
    return jsonRes({ ok: true, revoked: true, status: 'revoked' }, 200);
  }

  if (type === 'payment.failed' || type === 'payment.partially_refunded') {
    // Never grants; payment.failed leaves pending open for a legitimate retry on the same session.
    return jsonRes({ ok: true, ignored: true }, 200);
  }

  if (type !== 'payment.succeeded') {
    return jsonRes({ ok: true, ignored: true }, 200);
  }

  // payment.succeeded — out-of-order terminal state & revocation tombstone checks FIRST (mirrors suby.mjs line 573).
  if (TERMINAL_STATUSES.includes(rec.status)) {
    logFixed(false, 'webhook_terminal');
    return jsonRes({ ok: false, ignored: true, reason: 'terminal_state' }, 200);
  }
  if (await crossBindingConflict(env, type, d, meta, rec, payIdList)) {
    logFixed(false, 'webhook_binding_mismatch');
    return jsonRes({ ok: false, error: 'binding_mismatch' }, 200);
  }
  for (const pid of payIdList) {
    if (await hasPaymentRevocationTombstone(env, pid)) {
      rec.paid = false;
      rec.status = 'revoked';
      rec.revoked_reason = 'revocation_tombstone';
      rec.revoked_at = nowIso;
      try {
        await saveSession(env, rec);
      } catch {
        return jsonRes({ ok: false, error: 'kv_unavailable' }, 500);
      }
      logFixed(false, 'webhook_terminal');
      return jsonRes({ ok: false, ignored: true, reason: 'terminal_state' }, 200);
    }
  }

  // Binding checks (mirrors suby.mjs metadata.slug/draft_hash binding pattern).
  const blessMismatch = meta.bless_id !== undefined && meta.bless_id !== null && meta.bless_id !== rec.bless_id;
  const slugMismatch = meta.agent_slug !== undefined && meta.agent_slug !== null && meta.agent_slug !== rec.agent_slug;
  if (blessMismatch || slugMismatch) {
    rec.status = 'flagged';
    rec.paid = false;
    rec.flag_reason = 'binding_mismatch';
    try {
      await saveSession(env, rec);
    } catch {
      return jsonRes({ ok: false, error: 'kv_unavailable' }, 500);
    }
    logFixed(false, 'webhook_binding_mismatch');
    return jsonRes({ ok: false, error: 'binding_mismatch' }, 200);
  }

  if (rec.status === 'paid' && rec.paid === true) {
    // Heal missing payment reverse index if an earlier attempt failed between KV writes.
    try {
      if (paymentId && !(await kvGetText(env, 'agentbless:by-pay:' + paymentId))) {
        await env.FAMILIES.put('agentbless:by-pay:' + paymentId, rec.bless_id, { expirationTtl: remainingTtlSeconds(rec) });
      }
    } catch {
      logFixed(false, 'kv_unavailable');
      return jsonRes({ ok: false, error: 'kv_unavailable' }, 500);
    }
    logFixed(true, 'webhook_already');
    return jsonRes({ ok: true, already: true }, 200);
  }

  // Exact amount + USD currency pin (taxBehavior:'inclusive' keeps total == priceCents; exact equality, never >=).
  const capturedCents = extractCapturedCents(d);
  const currencyOk = typeof d.currency === 'string' && d.currency.toUpperCase() === 'USD';
  if (capturedCents === null || capturedCents !== rec.amount_cents || !currencyOk) {
    rec.status = 'flagged';
    rec.paid = false;
    rec.flag_reason = 'amount_or_currency_mismatch';
    try {
      await saveSession(env, rec);
    } catch {
      return jsonRes({ ok: false, error: 'kv_unavailable' }, 500);
    }
    logFixed(false, 'webhook_amount_mismatch');
    return jsonRes({ ok: false, error: 'amount_mismatch' }, 200);
  }

  const pmType = d.payment_method && typeof d.payment_method === 'object' && PAYMENT_METHOD_TYPES.includes(d.payment_method.type)
    ? d.payment_method.type
    : null;

  rec.paid = true;
  rec.status = 'paid';
  rec.paid_at = nowIso;
  rec.settled_at = nowIso;
  rec.amount_usd = (rec.amount_cents / 100).toFixed(2);
  rec.currency = 'USD';
  rec.pay_to = 'suby-merchant';
  rec.payment_method_type = pmType;
  rec.paid_onchain_usdc = false; // Suby settles to merchant balance; never label as wallet-to-wallet Base USDC.
  rec.settlement_note = SUBY_SETTLEMENT_NOTE;
  if (paymentId) rec.suby_payment_id = paymentId;

  try {
    if (paymentId) {
      // Payment-level reverse index BEFORE session save so paid:true never lands without dispute lookup.
      await env.FAMILIES.put('agentbless:by-pay:' + paymentId, rec.bless_id, { expirationTtl: remainingTtlSeconds(rec) });
    }
    await saveSession(env, rec);
  } catch {
    logFixed(false, 'kv_unavailable');
    return jsonRes({ ok: false, error: 'kv_unavailable' }, 500);
  }

  logFixed(true, 'webhook_succeeded');
  return jsonRes({ ok: true, granted: true, paid: true }, 200);
}

// All present routing identifiers on a matched event must agree with the matched session.
// Returns true on cross-session contradiction (caller refuses with 0 session/tombstone writes).
async function crossBindingConflict(env, type, d, meta, rec, payIdList) {
  const csIds = collectSessionIdCandidates(d);
  if (rec.suby_session_id && csIds.length > 0 && !csIds.includes(rec.suby_session_id)) return true;
  if (typeof meta.bless_id === 'string' && BLESS_ID_RE.test(meta.bless_id) && meta.bless_id !== rec.bless_id) return true;
  if (type !== 'payment.succeeded' && meta.agent_slug !== undefined && meta.agent_slug !== null && meta.agent_slug !== rec.agent_slug) return true;
  for (const csId of csIds) {
    const mapped = await kvGetText(env, 'agentbless:by-cs:' + csId);
    if (mapped && mapped !== rec.bless_id) return true;
  }
  for (const pid of payIdList) {
    const mapped = await kvGetText(env, 'agentbless:by-pay:' + pid);
    if (mapped && mapped !== rec.bless_id) return true;
    if (rec.suby_payment_id && pid !== rec.suby_payment_id) return true;
  }
  return false;
}

// ---- On-chain Base USDC verification -----------------------------------------------
async function rpcCall(targetUrl, method, params) {
  const res = await rpcFetch(targetUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(8000)
  });
  if (!res || !res.ok || typeof res.text !== 'function') throw new Error('rpc_http');
  const text = await res.text();
  if (!text || text.length > 262144) throw new Error('rpc_size');
  const j = JSON.parse(text);
  if (!j || j.error || !Object.prototype.hasOwnProperty.call(j, 'result')) throw new Error('rpc_body');
  return j.result;
}

function last40(hexStr) {
  return String(hexStr || '').replace(/^0x/, '').slice(-40).toLowerCase();
}

function parseHexBig(v) {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]+$/.test(v)) return null;
  try {
    const b = BigInt(v);
    return b >= 0n ? b : null;
  } catch {
    return null;
  }
}

function parseLogValue(dataHex) {
  try {
    const s = String(dataHex || '');
    if (!/^0x[0-9a-fA-F]+$/.test(s)) return null;
    const v = BigInt(s);
    return v >= 0n ? v : null;
  } catch {
    return null;
  }
}

function summarizeUsdcLogsToPayee(logs) {
  const assetLower = USDC_BASE.toLowerCase();
  const payTo40 = last40(PAY_TO);
  let sumToPayee = 0n;
  let countToPayee = 0;
  let usdcLogsSeen = 0;
  if (!Array.isArray(logs)) return { sumToPayee, countToPayee, usdcLogsSeen };
  for (const log of logs) {
    if (!log || String(log.address || '').toLowerCase() !== assetLower) continue;
    const t = Array.isArray(log.topics) ? log.topics : [];
    if (t.length < 3 || String(t[0] || '').toLowerCase() !== TRANSFER_TOPIC) continue;
    const val = parseLogValue(log.data);
    if (val === null) continue;
    usdcLogsSeen += 1;
    if (last40(t[2]) === payTo40) {
      sumToPayee += val;
      countToPayee += 1;
    }
  }
  return { sumToPayee, countToPayee, usdcLogsSeen };
}

async function queryReceiptAtRpc(rpcUrl, txHash) {
  try {
    const receipt = await rpcCall(rpcUrl, 'eth_getTransactionReceipt', [txHash]);
    if (!receipt || typeof receipt !== 'object') return { answered: false };
    let curBlock = null;
    try {
      curBlock = parseHexBig(await rpcCall(rpcUrl, 'eth_blockNumber', []));
    } catch {
      curBlock = null;
    }
    let blockTs = null;
    if (receipt.blockNumber !== undefined && receipt.blockNumber !== null) {
      try {
        const blk = await rpcCall(rpcUrl, 'eth_getBlockByNumber', [receipt.blockNumber, false]);
        if (blk && blk.timestamp !== undefined) {
          const tb = parseHexBig(blk.timestamp);
          if (tb !== null) blockTs = Number(tb);
        }
      } catch {
        blockTs = null;
      }
    }
    return { answered: true, receipt, curBlock, blockTs };
  } catch {
    return { answered: false };
  }
}

function evalReceiptForBless(query, txHashLower, requestedAtomic) {
  const receipt = query.receipt;
  if (String(receipt.status || '').toLowerCase() !== '0x1') {
    return { state: 'reverted', txBlock: parseHexBig(receipt.blockNumber) };
  }
  if (receipt.transactionHash && String(receipt.transactionHash).toLowerCase() !== txHashLower) {
    return { state: 'wrong_tx', txBlock: parseHexBig(receipt.blockNumber) };
  }
  const txBlock = parseHexBig(receipt.blockNumber);
  if (txBlock === null) return { state: 'pending', txBlock: null };

  // Freshness pin: <= 43,200 Base blocks (~24h at 2s blocks). Fail closed when block context is unavailable.
  if (query.curBlock !== null) {
    if (query.curBlock - txBlock > MAX_BLOCK_AGE) {
      return { state: 'too_old', txBlock, reason: 'tx_too_old' };
    }
    // Negative delta beyond small reorg headroom (future receipt block vs chain head) fails closed.
    if (query.curBlock - txBlock < -64n) {
      return { state: 'mismatch', txBlock, reason: 'unverified_onchain' };
    }
  } else if (query.blockTs !== null) {
    const ageSec = Math.floor(Date.now() / 1000) - query.blockTs;
    if (ageSec > 86400 || ageSec < -900) {
      return { state: 'too_old', txBlock, reason: 'tx_too_old' };
    }
  } else {
    return { state: 'unconfirmed_age', txBlock, reason: 'unverified_onchain' };
  }

  const { sumToPayee, countToPayee, usdcLogsSeen } = summarizeUsdcLogsToPayee(receipt.logs);
  const meets = sumToPayee >= requestedAtomic && sumToPayee >= MIN_ATOMIC && sumToPayee <= MAX_ATOMIC;
  if (!meets) {
    let reason = 'transfer_not_found';
    if (countToPayee > 0) reason = sumToPayee > MAX_ATOMIC ? 'amount_over_cap' : 'pin_amount';
    else if (usdcLogsSeen > 0) reason = 'wrong_recipient';
    else reason = 'wrong_token_or_transfer';
    return { state: 'mismatch', txBlock, sumToPayee, reason };
  }

  return {
    state: 'match',
    txBlock,
    sumAtomic: sumToPayee,
    settledAt: query.blockTs !== null ? new Date(query.blockTs * 1000).toISOString() : new Date().toISOString()
  };
}

async function verifyUsdcBlessingOnChain(env, txHashLower, requestedCents) {
  const requestedAtomic = BigInt(requestedCents) * 10000n;
  const maxWaitMs = env && env.AGENT_BLESS_TEST_MODE === '1' ? 0 : 8000;
  const deadline = Date.now() + maxWaitMs;

  let lastFailure = { ok: false, error: 'unverified_onchain', message: 'We could not confirm that transaction on Base yet — check BaseScan before trying again.' };

  while (true) {
    const queries = await Promise.all(BASE_RPC_URLS.map((u) => queryReceiptAtRpc(u, txHashLower)));
    const answeredPairs = [];
    for (const q of queries) {
      if (q.answered) answeredPairs.push({ q, ev: evalReceiptForBless(q, txHashLower, requestedAtomic) });
    }
    const evals = answeredPairs.map((p) => p.ev);
    const anyMatch = evals.some((e) => e.state === 'match');
    const allMatch = evals.length > 0 && evals.every((e) => e.state === 'match');
    let matchAgree = true;
    const firstMatch = evals.find((e) => e.state === 'match');
    for (const e of evals) {
      if (e.state === 'match' && firstMatch && (e.txBlock !== firstMatch.txBlock || e.sumAtomic !== firstMatch.sumAtomic)) {
        matchAgree = false;
      }
    }

    // House pay.mjs pattern (at least one verified match, never an explicit contradiction), hardened:
    // EVERY answering RPC must report a matching receipt (same block & amount); an unreachable RPC is tolerated.
    if (anyMatch && allMatch && matchAgree) {
      return { ok: true, sumAtomic: firstMatch.sumAtomic, settledAt: firstMatch.settledAt };
    }

    if (anyMatch && (!allMatch || !matchAgree)) {
      // Contradiction between RPCs — never grant on conflicting answers.
      return {
        ok: false,
        error: 'unverified_onchain',
        message: 'Base verification sources disagreed on this transaction — nothing recorded. Check BaseScan before trying again.'
      };
    }

    // Mined and definitively refused (immutable for this tx hash): refuse immediately, never poll, write 0 receipt KV keys.
    if (answeredPairs.length > 0 && evals.some((e) => ['reverted', 'wrong_tx', 'mismatch', 'too_old', 'unconfirmed_age'].includes(e.state))) {
      const bad =
        evals.find((e) => e.state === 'reverted') ||
        evals.find((e) => e.state === 'too_old') ||
        evals.find((e) => e.state === 'mismatch') ||
        evals.find((e) => e.state === 'wrong_tx') ||
        evals[0];
      const messages = {
        tx_reverted: 'That transaction reverted on Base — no USDC blessing completed.',
        wrong_tx: 'That receipt did not match the transaction hash given.',
        tx_too_old: 'That transaction is older than 24 hours — send a fresh blessing to record a new receipt.',
        pin_amount: 'That transaction sent less USDC to osoartist.eth than the $3.69+ blessing amount requested (or over $369).',
        amount_over_cap: 'That transaction amount is above the $369 cap — nothing recorded here.',
        transfer_not_found: 'No USDC transfer to osoartist.eth (0x2596…c934) was found in that transaction.',
        wrong_recipient: 'That transaction sent USDC to a different address, not osoartist.eth.',
        wrong_token_or_transfer: 'No USDC Transfer log was found in that transaction on Base.',
        unverified_onchain: 'Could not verify block freshness for that transaction on Base — nothing recorded.'
      };
      const reason = bad.reason || (bad.state === 'reverted' ? 'tx_reverted' : bad.state === 'too_old' ? 'tx_too_old' : bad.state === 'wrong_tx' ? 'wrong_tx' : 'unverified_onchain');
      lastFailure = {
        ok: false,
        error: reason,
        message: messages[reason] || messages.unverified_onchain
      };
      return lastFailure;
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(1200, remaining)));
  }
  return lastFailure;
}

function publicReceiptOf(rec) {
  if (!rec || typeof rec !== 'object') return null;
  const onchain = rec.rail === 'base-usdc';
  const status = typeof rec.status === 'string' && rec.status ? rec.status : rec.paid ? 'paid' : 'pending';
  const amountUsd =
    typeof rec.amount_usd === 'string'
      ? rec.amount_usd
      : Number.isFinite(Number(rec.amount_cents))
        ? (Number(rec.amount_cents) / 100).toFixed(2)
        : '0.00';
  const txHash = onchain && typeof rec.tx_hash === 'string' && TX_HASH_RE.test(rec.tx_hash) ? rec.tx_hash.toLowerCase() : null;
  return {
    bless_id: rec.bless_id,
    agent_slug: rec.agent_slug,
    rail: onchain ? 'base-usdc' : 'suby',
    paid: rec.paid === true,
    status,
    amount_usd: amountUsd,
    currency: 'USD',
    pay_to: onchain ? PAY_TO : 'suby-merchant',
    paid_onchain_usdc: Boolean(onchain && rec.paid === true),
    tx_hash: txHash,
    basescan_url: txHash ? 'https://basescan.org/tx/' + txHash : null,
    settled_at: rec.settled_at || rec.paid_at || null,
    payment_method_type: rec.payment_method_type && PAYMENT_METHOD_TYPES.includes(rec.payment_method_type) ? rec.payment_method_type : null,
    dispute_flag: rec.dispute_flag === true,
    settlement_note: onchain ? BASE_SETTLEMENT_NOTE : SUBY_SETTLEMENT_NOTE
  };
}

async function handleRecordOnchain(request, env, url) {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return jsonRes(
      { ok: false, error: parsed.error, message: parsed.error === 'body_too_large' ? 'Request body is too large.' : 'Send a valid JSON body.' },
      parsed.status
    );
  }
  const body = parsed.body;
  const agentSlug = typeof body.agent_slug === 'string' ? body.agent_slug : '';
  if (!AGENT_SLUGS.includes(agentSlug)) {
    return jsonRes({ ok: false, error: 'bad_agent_slug', message: 'Choose Peps, 4C or the community circle.' }, 400);
  }
  if (typeof body.tx_hash !== 'string' || !TX_HASH_RE.test(body.tx_hash)) {
    return jsonRes({ ok: false, error: 'bad_tx_hash', message: 'Enter a full transaction hash (0x followed by 64 hex characters).' }, 400);
  }
  const requestedCents = parseAmountCents(body.amount_cents !== undefined ? body.amount_cents : body.amount_usd_cents);
  if (requestedCents === null) {
    return jsonRes({ ok: false, error: 'bad_amount', message: 'Amount must be between $3.69 and $369.00.' }, 400);
  }
  const noteClean = cleanNote(body.note);
  if (!noteClean.ok) {
    return jsonRes({ ok: false, error: 'bad_note', message: 'Job note must be short plain text (up to 160 characters).' }, 400);
  }
  const clientRef =
    typeof body.client_ref === 'string' && /^[0-9a-f]{32}$/i.test(body.client_ref) ? body.client_ref.toLowerCase() : null;

  const txLower = body.tx_hash.toLowerCase();
  const txKey = 'agentbless:tx:' + txLower;

  if (!env.FAMILIES) {
    logFixed(false, 'kv_unavailable');
    return jsonRes({ ok: false, error: 'kv_unavailable', message: 'Receipt storage is briefly unavailable — your USDC is safe on Base.' }, 503);
  }

  // Cheap read-only replay check FIRST — before rate-limit writes and before any RPC call.
  const priorBlessId = await kvGetText(env, txKey);
  if (priorBlessId !== null) {
    if (clientRef) {
      const cref = await kvGetJson(env, 'agentbless:clientref:' + clientRef);
      if (cref && cref.bless_id === priorBlessId && cref.tx_hash === txLower && typeof cref.status_key === 'string' && KEY_RE.test(cref.status_key)) {
        const rec = await loadSession(env, priorBlessId);
        if (rec) {
          // Authenticated idempotent retry (128-bit client_ref proves same browser attempt) after a network hiccup.
          return jsonRes({
            ok: true,
            bless_id: priorBlessId,
            already_recorded: true,
            status_key: cref.status_key,
            receipt: publicReceiptOf(rec),
            receipt_url: '/api/agent-bless/receipt?id=' + priorBlessId + '&key=' + cref.status_key,
            public_receipt_url: '/api/agent-bless/public-receipt?id=' + priorBlessId,
            basescan_url: 'https://basescan.org/tx/' + txLower,
            agent_url: fixedAgentToolUrl(rec.agent_slug)
          });
        }
      }
    }
    // Stranger (or different client_ref) who only knows public tx_hash: never status_key, never note, 409.
    logFixed(false, 'tx_replay_blocked');
    return jsonRes(
      {
        ok: false,
        error: 'tx_already_recorded',
        message: 'This Base transaction is already recorded as a blessing. Open your original private receipt link, or view its public receipt.',
        public_receipt_url: '/api/agent-bless/public-receipt?id=' + encodeURIComponent(priorBlessId),
        basescan_url: 'https://basescan.org/tx/' + txLower
      },
      409
    );
  }

  const st = inflightState(env);
  if (st.tx.has(txLower)) {
    return jsonRes({ ok: false, error: 'tx_in_progress', message: 'That transaction is already being recorded — wait a moment.' }, 409);
  }
  st.tx.add(txLower);

  try {
    const ipH = await ipHash(env, request, 'rc');
    if (!(await rateLimit(env, 'ab-rc-ip-h', ipH, 12, 3600))) {
      logFixed(false, 'rate_limited');
      return jsonRes({ ok: false, error: 'rate_limited', message: 'Too many receipt checks right now — please try again in a little while.' }, 429);
    }

    const verified = await verifyUsdcBlessingOnChain(env, txLower, requestedCents);
    if (!verified.ok) {
      logFixed(false, 'tx_refused');
      return jsonRes({ ok: false, error: verified.error, message: verified.message }, 422);
    }

    // Re-check tx marker after RPC round-trip (never let two concurrent requests mint two receipts for one tx).
    const secondCheck = await kvGetText(env, txKey);
    if (secondCheck !== null) {
      return jsonRes(
        {
          ok: false,
          error: 'tx_already_recorded',
          message: 'This Base transaction is already recorded as a blessing.',
          public_receipt_url: '/api/agent-bless/public-receipt?id=' + encodeURIComponent(secondCheck),
          basescan_url: 'https://basescan.org/tx/' + txLower
        },
        409
      );
    }

    const sumAtomic = verified.sumAtomic;
    const amountCentsRecorded = Number(sumAtomic / 10000n);
    const blessId = randomHex(12);
    const statusKey = randomHex(32);
    const statusKeyHash = await sha256Hex(statusKey);
    const now = Date.now();

    const rec = {
      bless_id: blessId,
      agent_slug: agentSlug,
      rail: 'base-usdc',
      paid: true,
      status: 'paid',
      paid_onchain_usdc: true,
      amount_cents: amountCentsRecorded,
      amount_usd: (Number(sumAtomic) / 1e6).toFixed(2),
      currency: 'USD',
      tx_hash: txLower,
      basescan_url: 'https://basescan.org/tx/' + txLower,
      pay_to: PAY_TO,
      settled_at: verified.settledAt,
      note: noteClean.note,
      status_key_sha256: statusKeyHash,
      created_at: new Date(now).toISOString(),
      settlement_note: BASE_SETTLEMENT_NOTE
    };

    try {
      // Permanent replay marker (NO expirationTtl — a tx hash can never be reused after any TTL).
      await env.FAMILIES.put(txKey, blessId);
      await saveSession(env, rec); // onchain records have no expirationTtl
      if (clientRef) {
        await kvPutJson(
          env,
          'agentbless:clientref:' + clientRef,
          { bless_id: blessId, tx_hash: txLower, status_key: statusKey },
          CLIENT_REF_TTL
        );
      }
    } catch {
      // If session save failed after txKey write, clear txKey so a legitimate retry is not stranded.
      try {
        const cur = await kvGetText(env, txKey);
        if (cur === blessId && !(await loadSession(env, blessId))) await env.FAMILIES.delete(txKey);
      } catch {
        // best-effort cleanup
      }
      logFixed(false, 'kv_unavailable');
      return jsonRes({ ok: false, error: 'kv_unavailable', message: 'Could not save receipt right now — your transfer is on Base. Tap Check / save receipt to retry with the same transaction.' }, 503);
    }

    logFixed(true, 'recorded_onchain');
    return jsonRes({
      ok: true,
      bless_id: blessId,
      status_key: statusKey,
      receipt: publicReceiptOf(rec),
      receipt_url: '/api/agent-bless/receipt?id=' + blessId + '&key=' + statusKey,
      public_receipt_url: '/api/agent-bless/public-receipt?id=' + blessId,
      basescan_url: rec.basescan_url,
      agent_url: fixedAgentToolUrl(agentSlug)
    });
  } finally {
    st.tx.delete(txLower);
  }
}

// ---- Receipt reads -------------------------------------------------------------------
async function handleReceipt(request, env, url) {
  const id = String(url.searchParams.get('id') || '');
  const key = String(url.searchParams.get('key') || '');
  const formatOk = BLESS_ID_RE.test(id) && KEY_RE.test(key);

  if (!env.FAMILIES) return jsonRes({ ok: false, error: 'bad_key' }, 401);

  if (!formatOk) {
    const ipH = await ipHash(env, request, 'rk');
    const okRl = await rateLimit(env, 'ab-badkey-ip', ipH, 20, 60);
    logFixed(false, 'bad_key');
    return okRl ? jsonRes({ ok: false, error: 'bad_key' }, 401) : jsonRes({ ok: false, error: 'rate_limited' }, 429);
  }

  const rec = await loadSession(env, id);
  const keyHash = await sha256Hex(key);
  const expected = rec && typeof rec.status_key_sha256 === 'string' ? rec.status_key_sha256 : '';
  if (!rec || !expected || !safeEqualStrings(keyHash, expected)) {
    const ipH = await ipHash(env, request, 'rk');
    const okRl = await rateLimit(env, 'ab-badkey-ip', ipH, 20, 60);
    logFixed(false, 'bad_key');
    return okRl ? jsonRes({ ok: false, error: 'bad_key' }, 401) : jsonRes({ ok: false, error: 'rate_limited' }, 429);
  }

  return jsonRes({
    ok: true,
    paid: rec.paid === true,
    status: rec.status || (rec.paid ? 'paid' : 'pending'),
    receipt: publicReceiptOf(rec),
    note: typeof rec.note === 'string' && rec.note ? rec.note : null,
    agent_url: fixedAgentToolUrl(rec.agent_slug)
  });
}

async function handlePublicReceipt(env, url) {
  const id = String(url.searchParams.get('id') || '');
  if (!BLESS_ID_RE.test(id)) {
    return jsonRes({ ok: false, error: 'bad_id', message: 'Receipt id must be 24 hex characters.' }, 400);
  }
  const rec = await loadSession(env, id);
  if (!rec) {
    return jsonRes({ ok: false, error: 'not_found', message: 'No receipt found for that id.' }, 404);
  }
  // Explicitly whitelisted public fields ONLY — never note, never status_key, never buyer address/email.
  return jsonRes({ ok: true, receipt: publicReceiptOf(rec) });
}

// ---- HTML shell (/bless) ------------------------------------------------------------
async function handleBlessHtml(request, env, url) {
  if (!env.ASSETS || typeof env.ASSETS.fetch !== 'function') {
    return jsonRes({ ok: false, error: 'assets_unavailable', message: 'Page temporarily unavailable.' }, 503);
  }
  const assetReq = new Request(new URL('/bless.html', url.origin), {
    method: 'GET',
    headers: { accept: 'text/html' }
  });
  const assetRes = await env.ASSETS.fetch(assetReq);
  if (!assetRes || !assetRes.ok) {
    return jsonRes({ ok: false, error: 'page_not_found' }, 404);
  }
  const html = await assetRes.text();
  const headers = {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': AGENT_BLESS_CSP,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY'
  };
  return new Response(request.method.toUpperCase() === 'HEAD' ? null : html, { status: 200, headers });
}

// ---- Router entry --------------------------------------------------------------------
export async function handleAgentBless(request, env, ctx, url) {
  const u = url instanceof URL ? url : new URL(request.url);
  const p = u.pathname;
  const method = String(request.method || 'GET').toUpperCase();

  const isHtmlPath = p === '/bless' || p === '/bless/' || p === '/bless.html';
  const isApiPath = p.startsWith('/api/agent-bless/');
  if (!isHtmlPath && !isApiPath) return null;

  try {
    if (isHtmlPath) {
      if (method !== 'GET' && method !== 'HEAD') {
        return jsonRes({ ok: false, error: 'method_not_allowed' }, 405, { Allow: 'GET, HEAD' });
      }
      return await handleBlessHtml(request, env || {}, u);
    }

    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff'
        }
      });
    }

    if (p === '/api/agent-bless/config') {
      if (method !== 'GET') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405, { Allow: 'GET' });
      return handleConfig(env || {});
    }
    if (p === '/api/agent-bless/suby-checkout') {
      if (method !== 'POST') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405, { Allow: 'POST' });
      return await handleSubyCheckout(request, env || {}, u);
    }
    if (p === '/api/agent-bless/record-onchain') {
      if (method !== 'POST') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405, { Allow: 'POST' });
      return await handleRecordOnchain(request, env || {}, u);
    }
    if (p === '/api/agent-bless/receipt') {
      if (method !== 'GET') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405, { Allow: 'GET' });
      return await handleReceipt(request, env || {}, u);
    }
    if (p === '/api/agent-bless/public-receipt') {
      if (method !== 'GET') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405, { Allow: 'GET' });
      return await handlePublicReceipt(env || {}, u);
    }
    logFixed(false, 'not_found');
    return jsonRes({ ok: false, error: 'not_found' }, 404);
  } catch {
    logFixed(false, 'internal_error');
    return jsonRes(
      { ok: false, error: 'server_error', message: 'Something went wrong on our side. Nothing was charged by us here.' },
      500
    );
  }
}

// Bind into src/suby.mjs verified-webhook hook slot at module evaluation time.
// src/index.mjs statically imports agent-bless.mjs, so this binding is guaranteed live before any request is served,
// while src/suby.mjs keeps ZERO static imports of agent-bless.mjs (l12-suby.test.mjs copies suby.mjs standalone).
__setAgentBlessSubyHook(maybeHandleAgentBlessSubyWebhook);
