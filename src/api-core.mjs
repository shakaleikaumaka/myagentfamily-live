// SPDX-License-Identifier: GPL-3.0-or-later
// Lane L2 — core Worker routes: plan, health, slug checks, paid browser birth, claim preview/consume,
// family pages + JSON twins, and zero-JS takedown. Conductor's src/index.mjs dispatches here.
// Logs ONLY fixed route labels + fixed reason codes — never addresses, IPs, slugs, tokens, nonces or signatures.
import plan from '../plan.config.json' with { type: 'json' };
import {
  SLUG_RE,
  sha256Hex,
  validateDraft,
  computeDraftHash,
  computeOwnerBind,
  parseEd25519Pub,
  normalizeFamilyLang
} from './shared.mjs';
import {
  getFamily,
  saveFamily,
  slugState,
  putHold,
  deleteHold,
  consumeClaimAndBind,
  getClaim,
  blockFamily,
  rateLimit,
  bornCount,
  verifyFamilyConsistency
} from './kv.mjs';
import {
  getPaymentConfig as payConfigFromPay,
  settleAuthorization,
  verifyPlainTransfer
} from './pay.mjs';
import {
  renderFamilyPage,
  renderFamilyGonePage,
  renderFamilyNotOpenPage,
  renderTakedownFormPage,
  renderTakedownDonePage,
  buildOhanaJson
} from './family-page.mjs';
import { handleGiftCouponBirth } from './coupons.mjs';

export function getPaymentConfig(env) {
  return payConfigFromPay(env);
}

const HTML_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const SEC_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY'
};

const MAX_BODY_BYTES = 32768; // 32 KB

function jsonRes(obj, status = 200, extraHeaders = {}) {
  return Response.json(obj, {
    status,
    headers: {
      'cache-control': 'no-store',
      ...SEC_HEADERS,
      ...extraHeaders
    }
  });
}

function htmlRes(html, status = 200, cacheControl = 'no-store') {
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': cacheControl,
      'content-security-policy': HTML_CSP,
      ...SEC_HEADERS
    }
  });
}

function optionsRes() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-PAYMENT, PAYMENT-SIGNATURE',
      'Access-Control-Max-Age': '600',
      ...SEC_HEADERS
    }
  });
}

function redirect301(location) {
  return new Response(null, {
    status: 301,
    headers: { location, 'cache-control': 'no-store', ...SEC_HEADERS }
  });
}

const SAFE_REASON = /^[a-z0-9_]{1,40}$/;
const SAFE_ROUTE = /^[a-z_]{1,24}$/;
function safeLog(route, ok, reason) {
  const r = SAFE_ROUTE.test(route) ? route : 'core';
  const why = typeof reason === 'string' && SAFE_REASON.test(reason) ? reason : 'error';
  try {
    console.log(JSON.stringify({ route: r, ok: Boolean(ok), reason: why }));
  } catch {
    // Logging must never break a response.
  }
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return String(s); }
}

function validSlugParam(s) {
  return typeof s === 'string' && SLUG_RE.test(s) && s.length >= 2 && s.length <= 32 && !s.includes('--');
}

function cleanKid(v) {
  if (typeof v !== 'string' || !v || v.length > 120) return null;
  if (/[\u0000-\u001f\u007f<>]/.test(v)) return null;
  return v;
}

async function readJsonBody(request) {
  const cl = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) {
    return { tooLarge: true, body: null };
  }
  let text = '';
  try {
    text = await request.text();
  } catch {
    return { badJson: true, body: null };
  }
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return { tooLarge: true, body: null };
  }
  try {
    const parsed = JSON.parse(text || 'null');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { badJson: true, body: null };
    return { body: parsed };
  } catch {
    return { badJson: true, body: null };
  }
}

// Extra chain/asset/network pins when caller includes them explicitly (§F wrong chain / asset).
function extraPinCheck(body, authorization, cfg) {
  const chainCands = [
    body.chain_id,
    body.chainId,
    authorization && authorization.chain_id,
    authorization && authorization.chainId,
    body.domain && body.domain.chainId,
    body.typedData && body.typedData.domain && body.typedData.domain.chainId,
    body.paymentRequirements && body.paymentRequirements.chainId
  ];
  for (const c of chainCands) {
    if (c !== undefined && c !== null && c !== '') {
      if (!Number.isFinite(Number(c)) || Number(c) !== Number(cfg.chain_id)) {
        return { error: 'pin_chain', message: 'Payment network must be Base — nothing left your wallet.' };
      }
    }
  }
  const assetCands = [
    body.asset,
    authorization && authorization.asset,
    body.domain && body.domain.verifyingContract,
    body.typedData && body.typedData.domain && body.typedData.domain.verifyingContract,
    body.paymentRequirements && body.paymentRequirements.asset
  ];
  for (const a of assetCands) {
    if (a !== undefined && a !== null && a !== '') {
      if (String(a).toLowerCase() !== String(cfg.asset).toLowerCase()) {
        return { error: 'pin_asset', message: 'Payment token must be USDC on Base — nothing left your wallet.' };
      }
    }
  }
  for (const n of [body.network, authorization && authorization.network]) {
    if (typeof n === 'string' && n !== '') {
      if (![cfg.network_v1, cfg.network_caip2].includes(n)) {
        return { error: 'pin_chain', message: 'Payment network must be Base — nothing left your wallet.' };
      }
    }
  }
  return null;
}

function validHashField(v) {
  return v === undefined || v === null || (typeof v === 'string' && /^[0-9a-fA-F]{64}$/.test(v));
}

async function handleBirth(request, env) {
  const cfg = getPaymentConfig(env);
  if (cfg.paused) {
    safeLog('birth', false, 'paused');
    return jsonRes(
      { ok: false, error: 'paused', message: 'The house is resting right now — try again soon, or run it free.' },
      503
    );
  }

  const rb = await readJsonBody(request);
  if (rb.tooLarge) {
    return jsonRes({ ok: false, error: 'body_too_large', message: 'Request body is too large — keep family details under 32 KB.' }, 413);
  }
  if (rb.badJson) {
    return jsonRes({ ok: false, error: 'bad_json', message: 'Send a valid JSON object.' }, 400);
  }
  const body = rb.body;

  const v = validateDraft(body.draft);
  if (!v.ok) {
    safeLog('birth', false, v.error);
    return jsonRes({ ok: false, error: v.error, message: v.message }, 400);
  }
  const hasValues = Boolean(v.draft.values);
  const pubDraft = { ...v.draft };
  delete pubDraft.values; // values NEVER sent onward, never logged, never stored in KV

  const ownerPub = body.owner_pub || pubDraft.owner_pub;
  if (!parseEd25519Pub(ownerPub)) {
    safeLog('birth', false, 'bad_owner_pub');
    return jsonRes({ ok: false, error: 'bad_owner_pub', message: 'Owner public key is missing or invalid — make your keys in this browser first.' }, 400);
  }

  const rail = body.rail;
  if (rail !== 'x402-eip3009' && rail !== 'plain-transfer' && rail !== 'gift-coupon') {
    safeLog('birth', false, 'bad_rail');
    return jsonRes({ ok: false, error: 'bad_rail', message: 'Choose x402-eip3009, plain-transfer or gift-coupon as the rail.' }, 400);
  }
  if (rail === 'plain-transfer' && env.ENABLE_PLAIN_TRANSFER !== '1') {
    safeLog('birth', false, 'plain_rail_disabled');
    return jsonRes(
      { ok: false, error: 'plain_rail_disabled', message: 'Direct transfer is off right now — pay with your USDC wallet signature, or run it free ($0).', retryable: false },
      402
    );
  }

  if (!validHashField(body.capsule_sha256) || !validHashField(body.door_sha256)) {
    safeLog('birth', false, 'bad_hash');
    return jsonRes({ ok: false, error: 'bad_hash', message: 'capsule_sha256 and door_sha256 must be 64 hex characters when given.' }, 400);
  }
  const capsuleSha = body.capsule_sha256 ? String(body.capsule_sha256).toLowerCase() : null;
  const doorSha = body.door_sha256 ? String(body.door_sha256).toLowerCase() : null;
  const recoveryKid = cleanKid(body.recovery_kid);

  const authorizationForPins =
    rail === 'x402-eip3009' ? (body.authorization || (body.payload && body.payload.authorization) || null) : null;
  const xp = extraPinCheck(body, authorizationForPins, cfg);
  if (xp) {
    safeLog('birth', false, xp.error);
    return jsonRes({ ok: false, error: xp.error, message: xp.message, retryable: true }, 402);
  }

  if (rail === 'gift-coupon') {
    // Gift coupon rail: only gift_code (string <= 80 chars) is read — payment fields are never used.
    // Note: body.gift_code on x402-eip3009 / plain-transfer rails is NEVER read (ignored above and below).
    const out = await handleGiftCouponBirth(env, request, {
      pubDraft,
      hasValues,
      ownerPub,
      capsuleSha,
      doorSha,
      recoveryKid,
      cfg,
      giftCodeRaw: body.gift_code
    });
    safeLog('birth', Boolean(out && out.body && out.body.ok), (out && out.logCode) || (out && out.body && out.body.error) || 'error');
    return jsonRes(out.body, out.status);
  }

  // Slug reservation BEFORE settle so two buyers can never settle the same slug.
  const st = await slugState(env, pubDraft.slug);
  if (st !== 'free') {
    safeLog('birth', false, 'slug_taken');
    return jsonRes({ ok: false, error: 'slug_taken', message: 'That web name was just taken — choose another. Nothing left your wallet.' }, 409);
  }
  const draftHash = await computeDraftHash(pubDraft);
  let held = false;
  try {
    held = await putHold(env, pubDraft.slug, { kind: 'birth', draftHash, owner_pub: ownerPub }, 600);
  } catch {
    held = false;
  }
  if (!held) {
    safeLog('birth', false, 'slug_taken');
    return jsonRes({ ok: false, error: 'slug_taken', message: 'That web name was just taken — choose another. Nothing left your wallet.' }, 409);
  }

  let res;
  try {
    if (rail === 'x402-eip3009') {
      const sig = body.eip3009_signature || (body.payload && body.payload.signature) || body.signature;
      const authorization = body.authorization || (body.payload && body.payload.authorization);
      const bindHex = await computeOwnerBind(pubDraft, ownerPub);
      if (
        !authorization ||
        typeof authorization.nonce !== 'string' ||
        authorization.nonce.toLowerCase() !== '0x' + bindHex
      ) {
        await deleteHold(env, pubDraft.slug).catch(() => {});
        safeLog('birth', false, 'pin_nonce');
        return jsonRes({ ok: false, error: 'pin_nonce', message: 'Payment binding mismatch — nothing left your wallet.' }, 400);
      }
      res = await settleAuthorization(env, { authorization, signature: sig, x402Version: body.x402Version || 1 });
    } else {
      res = await verifyPlainTransfer(env, { txHash: body.txHash, draft: pubDraft, owner_pub: ownerPub, signature: body.signature });
    }
  } catch {
    // Unknown exception mid-payment: never tell wallet to blindly resend.
    res = rail === 'x402-eip3009'
      ? { ok: false, error: 'settle_unknown', message: '⏳ Payment may still be settling — check your wallet or BaseScan before trying again. Nothing new was sent.' }
      : { ok: false, error: 'unverified_onchain', message: 'We could not confirm that payment on Base yet — check BaseScan before trying again. Nothing new was sent.' };
  }

  if (!res || !res.ok) {
    const code = res && typeof res.error === 'string' ? res.error : 'payment_failed';
    const keepHold = code === 'settle_unknown' || code === 'unverified_onchain';
    if (!keepHold) {
      await deleteHold(env, pubDraft.slug).catch(() => {});
    }
    safeLog('birth', false, code);
    return jsonRes(
      {
        ok: false,
        error: code,
        message: (res && res.message) || 'Payment did not complete — check your wallet before trying again.',
        retryable: !keepHold
      },
      402
    );
  }

  // Post-settle checks: takedown/race defence and single-use tx-owner before saving.
  const txLower = String(res.receiptSummary.tx || '').toLowerCase();
  let blockHit = null;
  let existingFam = null;
  let priorTxOwner = null;
  try {
    blockHit = await env.FAMILIES.get('block:' + pubDraft.slug);
    existingFam = await getFamily(env, pubDraft.slug);
    priorTxOwner = txLower ? await env.FAMILIES.get('tx-owner:' + txLower) : null;
  } catch {
    safeLog('birth', false, 'kv_error');
    return jsonRes(
      { ok: false, error: 'kv_unavailable', message: 'Your payment settled on-chain (receipt in your wallet) but our directory is briefly unreachable — keep your transaction hash and contact support.' },
      503
    );
  }

  if (blockHit !== null || existingFam) {
    await deleteHold(env, pubDraft.slug).catch(() => {});
    safeLog('birth', false, 'race_slug');
    return jsonRes(
      {
        ok: false,
        error: blockHit !== null ? 'slug_blocked' : 'slug_taken',
        message: 'That web address became unavailable as payment settled. Your payment is on Base — keep your transaction hash and contact support.'
      },
      409
    );
  }
  if (priorTxOwner !== null && priorTxOwner !== undefined && priorTxOwner !== pubDraft.slug) {
    await deleteHold(env, pubDraft.slug).catch(() => {});
    safeLog('birth', false, 'duplicate_tx_conflict');
    return jsonRes(
      { ok: false, error: 'duplicate_tx_conflict', message: 'This payment transaction is already linked to another family. Keep your transaction hash and contact support — no extra payment was sent.' },
      409
    );
  }

  const nowIso = new Date().toISOString();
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
    plan_kind: 'paid',
    receipt: res.receiptSummary,
    plan: { period: cfg.period || 'once', price_units: cfg.price_units, paid_until: null },
    made_by: pubDraft.made_by || null,
    mirrors: [],
    seal: null,
    test: false,
    status: 'born'
  };

  const saved = await saveFamily(env, family);
  if (!saved) {
    safeLog('birth', false, 'save_refused');
    return jsonRes(
      { ok: false, error: 'slug_taken', message: 'That family page could not be published at this address — keep your transaction hash and contact support.' },
      409
    );
  }
  const cons = await verifyFamilyConsistency(env, saved.slug);
  if (!cons || !cons.ok) {
    safeLog('birth', false, 'duplicate_tx_conflict');
    return jsonRes(
      { ok: false, error: 'duplicate_tx_conflict', message: 'Payment receipt is already linked to another family — keep your transaction hash and contact support. No extra payment was sent.' },
      409
    );
  }

  safeLog('birth', true, 'born');
  return jsonRes({
    ok: true,
    slug: saved.slug,
    family: saved,
    family_url: '/f/' + saved.slug + '/',
    receipt: saved.receipt,
    message: 'Your family is born.'
  }, 200);
}

async function handleClaimGet(env, tokenRaw) {
  const token = safeDecode(tokenRaw);
  const claim = await getClaim(env, token);
  if (!claim) {
    return jsonRes({ ok: false, error: 'claim_invalid', message: 'This claim link is invalid or has expired.' }, 404);
  }
  const draftPub = { ...(claim.draft || {}) };
  delete draftPub.values;
  return jsonRes({
    ok: true,
    slug: claim.slug,
    draft: draftPub,
    made_by: claim.made_by ?? null,
    plan_kind: claim.plan_kind,
    receipt: claim.receipt ?? null,
    has_values: Boolean(claim.has_values),
    expires_at: new Date(claim.exp).toISOString()
  });
}

async function handleClaimPost(request, env) {
  const rb = await readJsonBody(request);
  if (rb.tooLarge) {
    return jsonRes({ ok: false, error: 'body_too_large', message: 'Request body is too large.' }, 413);
  }
  if (rb.badJson) {
    return jsonRes({ ok: false, error: 'bad_json', message: 'Send a valid JSON object.' }, 400);
  }
  const body = rb.body;
  if (!validHashField(body.capsule_sha256) || !validHashField(body.door_sha256)) {
    return jsonRes({ ok: false, error: 'bad_hash', message: 'capsule_sha256 and door_sha256 must be 64 hex characters when given.' }, 400);
  }
  const token = typeof body.token === 'string' ? body.token : '';
  if (!token) {
    return jsonRes({ ok: false, error: 'claim_invalid', message: 'This claim link is invalid or has expired.' }, 400);
  }
  // Only whitelisted fields passed — receipt, values, plan_kind NEVER accepted from client body.
  const res = await consumeClaimAndBind(env, token, {
    owner_pub: body.owner_pub,
    recovery_kid: cleanKid(body.recovery_kid),
    capsule_sha256: body.capsule_sha256 ? String(body.capsule_sha256).toLowerCase() : null,
    door_sha256: body.door_sha256 ? String(body.door_sha256).toLowerCase() : null,
    signature: typeof body.signature === 'string' ? body.signature : '',
    has_values: body && body.has_values === true
  });
  if (!res.ok) {
    const code = res.error || 'bad_request';
    const status =
      code === 'claim_invalid'
        ? 404
        : ['slug_taken', 'slug_blocked', 'replay_tx', 'duplicate_tx_conflict', 'claim_already_used', 'claim_busy'].includes(code)
          ? 409
          : 400;
    safeLog('claim_post', false, code);
    return jsonRes({ ok: false, error: code, message: res.message || 'Claim could not be completed.' }, status);
  }
  safeLog('claim_post', true, 'bound');
  return jsonRes({
    ok: true,
    slug: res.family.slug,
    family: res.family,
    family_url: '/f/' + res.family.slug + '/'
  }, 200);
}

async function handleFamilyPath(env, method, rawSlug, rest, isBareSlugPath, search) {
  if (method !== 'GET' && method !== 'HEAD') {
    return jsonRes({ ok: false, error: 'method_not_allowed', message: 'Use GET for family pages.' }, 405);
  }
  // /f/<slug> -> 301 /f/<slug>/
  if (isBareSlugPath) {
    return redirect301('/f/' + encodeURIComponent(rawSlug) + '/' + (search || ''));
  }
  const isJsonFamily = rest === 'family.json';
  const isOhana = rest === '.well-known/ohana.json';
  const isHtml = rest === '';

  if (!isJsonFamily && !isOhana && !isHtml) return null; // other subpaths belong to ASSETS / 404

  if (!validSlugParam(rawSlug)) {
    if (isHtml) return htmlRes(renderFamilyNotOpenPage(), 404, 'no-store');
    return jsonRes({ ok: false, error: 'not_found' }, 404);
  }

  const fam = await getFamily(env, rawSlug);
  const blockHit = await env.FAMILIES.get('block:' + rawSlug);
  const takenDown = blockHit !== null || Boolean(fam && fam.status === 'taken-down');

  if (isHtml) {
    if (takenDown) return htmlRes(renderFamilyGonePage(), 410, 'no-store');
    if (!fam) return htmlRes(renderFamilyNotOpenPage(), 404, 'no-store');
    return htmlRes(renderFamilyPage(fam), 200, 'no-store');
  }
  if (takenDown || !fam) return jsonRes({ ok: false, error: 'not_found' }, 404);
  if (isJsonFamily) {
    const pub = { ...fam };
    delete pub.values;
    return jsonRes({ ...pub, receipt_tx: pub.receipt && pub.receipt.tx ? pub.receipt.tx : null, family_url: '/f/' + rawSlug + '/' }, 200);
  }
  return jsonRes(buildOhanaJson(fam), 200);
}

async function handleTakedownPost(request, env) {
  const ct = (request.headers.get('content-type') || '').toLowerCase();
  const accept = (request.headers.get('accept') || '').toLowerCase();
  const wantsJson = accept.includes('application/json') || ct.includes('application/json');

  let rawSlug = '';
  if (ct.includes('application/json')) {
    try {
      const j = JSON.parse((await request.text()) || '{}');
      rawSlug = j && typeof j.slug === 'string' ? j.slug : '';
    } catch {
      rawSlug = '';
    }
  } else {
    const text = await request.text();
    const sp = new URLSearchParams(text);
    rawSlug = sp.get('slug') || '';
  }

  const slug = String(rawSlug || '').trim().toLowerCase();
  if (!validSlugParam(slug)) {
    safeLog('takedown', false, 'bad_slug');
    if (wantsJson) {
      return jsonRes({ ok: false, error: 'bad_slug', message: 'Enter a valid page address name (2–32 letters a–z, numbers, single hyphens).' }, 400);
    }
    return htmlRes(renderTakedownFormPage(slug), 400, 'no-store');
  }

  const ipHash = (await sha256Hex('td-rl:' + (request.headers.get('cf-connecting-ip') || 'local') + ':' + (env.RL_SALT || 'ohana'))).slice(0, 24);
  const okTd = await rateLimit(env, 'takedown-ip-h', ipHash, 30, 3600).catch(() => false);
  if (!okTd) {
    safeLog('takedown', false, 'rate_limited');
    if (wantsJson) {
      return jsonRes({ ok: false, error: 'rate_limited', message: 'Too many takedown submissions from this network — please try again later.' }, 429);
    }
    return htmlRes('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Try later</title></head><body><p>Too many takedown submissions from this network — please try again later.</p></body></html>', 429, 'no-store');
  }

  await blockFamily(env, slug);
  safeLog('takedown', true, 'blocked');

  if (wantsJson) {
    return jsonRes({ ok: true, slug, status: 'taken-down' }, 200);
  }
  return htmlRes(renderTakedownDonePage(), 200, 'no-store');
}

export async function handleCore(request, env, ctx, url) {
  const u = url instanceof URL ? url : new URL(request.url);
  const p = u.pathname;
  const method = (request.method || 'GET').toUpperCase();

  // Only claim ownership of known L2 routes; return null for everything else (L7, L4, L8, ASSETS).
  const isCorePath =
    p === '/plan.json' ||
    p === '/health' ||
    p === '/api/birth' ||
    p === '/api/v1/claim' ||
    p.startsWith('/api/slug/') ||
    p.startsWith('/api/v1/slug/') ||
    p.startsWith('/api/v1/claim/') ||
    p.startsWith('/f/') ||
    p === '/takedown' ||
    p === '/takedown/';

  if (!isCorePath) return null;

  if (method === 'OPTIONS') {
    return optionsRes();
  }

  try {
    if (p === '/plan.json') {
      if (method !== 'GET' && method !== 'HEAD') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405);
      const cfg = getPaymentConfig(env);
      const { period_days: _omitPeriodDays, ...planPublic } = plan;
      return jsonRes({
        ...planPublic,
        price_usd: cfg.price_usd,
        period: cfg.period,
        ...(cfg.period === 'month' ? { period_days: cfg.period_days } : {}),
        pay_to: cfg.pay_to,
        pay_to_label: cfg.pay_to_label,
        chain_id: cfg.chain_id,
        asset: cfg.asset,
        paused: cfg.paused,
        plain_enabled: env.ENABLE_PLAIN_TRANSFER === '1',
        price_units: cfg.price_units
      });
    }

    if (p === '/health') {
      if (method !== 'GET' && method !== 'HEAD') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405);
      const cfg = getPaymentConfig(env);
      const count = await bornCount(env);
      return jsonRes({
        ok: true,
        version: '0.1.0',
        paused: cfg.paused,
        pay_to: cfg.pay_to,
        price_units: cfg.price_units,
        chain_id: cfg.chain_id,
        period: cfg.period,
        born_count: count
      });
    }

    const slugMatch = p.match(/^\/api\/(?:v1\/)?slug\/([^/]+)\/?$/);
    if (slugMatch) {
      if (method !== 'GET' && method !== 'HEAD') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405);
      const rawSlug = safeDecode(slugMatch[1]);
      const state = validSlugParam(rawSlug) ? await slugState(env, rawSlug) : 'blocked';
      const finalState = state === 'free' || state === 'taken' || state === 'held' || state === 'blocked' ? state : 'blocked';
      return jsonRes({ ok: true, slug: rawSlug, state: finalState, available: finalState === 'free' });
    }

    if (p === '/api/birth') {
      if (method !== 'POST') return jsonRes({ ok: false, error: 'method_not_allowed', message: 'Use POST to open a family.' }, 405);
      return await handleBirth(request, env);
    }

    if (p === '/api/v1/claim') {
      if (method !== 'POST') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405);
      return await handleClaimPost(request, env);
    }

    const claimGetMatch = p.match(/^\/api\/v1\/claim\/([^/]+)\/?$/);
    if (claimGetMatch) {
      if (method !== 'GET' && method !== 'HEAD') return jsonRes({ ok: false, error: 'method_not_allowed' }, 405);
      return await handleClaimGet(env, claimGetMatch[1]);
    }

    if (p.startsWith('/f/')) {
      const m = p.match(/^\/f\/([^/]+)(?:\/(.*))?$/);
      if (!m) return null;
      const rawSlug = safeDecode(m[1]);
      const isBareSlugPath = m[2] === undefined;
      const rest = m[2] === undefined ? '' : m[2];
      return await handleFamilyPath(env, method, rawSlug, rest, isBareSlugPath, u.search);
    }

    if (p === '/takedown' || p === '/takedown/') {
      if (method === 'GET' || method === 'HEAD') {
        if (p === '/takedown') return redirect301('/takedown/' + (u.search || ''));
        return htmlRes(renderTakedownFormPage(u.searchParams.get('slug') || ''), 200, 'no-store');
      }
      if (method === 'POST') {
        return await handleTakedownPost(request, env);
      }
      return jsonRes({ ok: false, error: 'method_not_allowed' }, 405);
    }

    return null;
  } catch {
    // Never leak raw error text (could embed URLs/addresses/slugs) and never let src/index.mjs catch log raw pathname.
    safeLog('core', false, 'exception');
    return jsonRes(
      { ok: false, error: 'server_error', message: 'Something went wrong on our side. Nothing left your wallet.' },
      500
    );
  }
}
