// SPDX-License-Identifier: GPL-3.0-or-later
// L7 agent door: rungs A/B/C, x402 402 hold-bind, /agents.md, OpenAPI, mirrors, human claim page.
// Worker-safe: imports ONLY ./shared.mjs, ./kv.mjs, ./api-core.mjs, ./pay.mjs, ./agent-docs.mjs.
import {
  SLUG_RE,
  validateDraft,
  computeDraftHash,
  sha256Hex,
  verifyEd25519Hex,
  parseEd25519Pub,
  escapeHtml,
  CREDIT_LINE,
  KEPT_ONCE_LINE
} from './shared.mjs';
import {
  getFamily,
  saveFamily,
  slugState,
  createClaim,
  deleteHold,
  getHold,
  putHold,
  updateFamily,
  rateLimit
} from './kv.mjs';
import { getPaymentConfig } from './api-core.mjs';
import { settleAuthorization, makeAccepts, makeV2Requirement } from './pay.mjs';
import { AGENTS_MD, LLMS_TXT, HUMANS_TXT, OPENAPI_SPEC } from './agent-docs.mjs';

const MAX_BODY_BYTES = 32 * 1024;
const FREE_IP_LIMIT = 10;
const FREE_IP_WINDOW = 3600;
const HOUSE_FREE_LIMIT = 300;
const HOUSE_FREE_WINDOW = 86400;
const CLAIM_TTL_SECONDS = 86400;
const PAID_HOLD_SECONDS = 600;
const TOKEN_RE = /^[0-9a-f]{32,64}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const SIG_HEX_RE = /^[0-9a-fA-F]{128}$/;
const MIRROR_KINDS = Object.freeze(['google-docs', 'fileverse', 's3', 'ipfs', 'disk', 'other']);
const KEEP_HOLD_ERRORS = new Set(['settle_unknown', 'unverified_onchain']);
const PAID_SETTLING = new Map(); // slug -> promise tail (in-isolate per-slug mutex)

async function withPaidSlugLock(slug, fn) {
  const prev = PAID_SETTLING.get(slug) || Promise.resolve();
  let releaseGate;
  const gate = new Promise((resolve) => { releaseGate = resolve; });
  const tail = prev.then(() => gate);
  PAID_SETTLING.set(slug, tail);
  await prev;
  try {
    return await fn();
  } finally {
    releaseGate();
    if (PAID_SETTLING.get(slug) === tail) PAID_SETTLING.delete(slug);
  }
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

function textRes(body, contentType, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': contentType.startsWith('text/html') ? 'no-store' : 'public, max-age=60',
      ...extraHeaders
    }
  });
}

function htmlRes(body, status = 200, extraHeaders = {}) {
  return textRes(body, 'text/html; charset=utf-8', status, extraHeaders);
}

function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64Json(value) {
  try {
    const clean = String(value || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    if (!clean || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function preflight() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-PAYMENT, PAYMENT-SIGNATURE',
      'Access-Control-Max-Age': '600'
    }
  });
}

function isPaused(env, cfg) {
  if (cfg && cfg.paused) return true;
  const v = env ? env.FAMILY_PAUSED : undefined;
  if (v === undefined || v === null || v === false) return false;
  const s = String(v).trim().toLowerCase();
  return s !== '' && s !== '0' && s !== 'false';
}

function slugConflict(state) {
  if (state === 'blocked') {
    return json({ ok: false, error: 'slug_blocked', message: 'That web name is reserved — try GET /api/v1/slug/<name> for another.' }, 409);
  }
  return json({ ok: false, error: 'slug_taken', message: 'That web name is taken or held — try GET /api/v1/slug/<name> for another.' }, 409);
}

function explorerTxUrl(receipt) {
  const tx = receipt && typeof receipt.tx === 'string' ? receipt.tx : '';
  if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) return null;
  return (receipt.network === 'base-sepolia' ? 'https://sepolia.basescan.org/tx/' : 'https://basescan.org/tx/') + tx;
}

function makeReportText({ pubDraft, origin, claimUrl, hasValues, receipt }) {
  const familyUrl = origin + '/f/' + pubDraft.slug + '/';
  const agentNames = pubDraft.agents.map((a) => a.emoji + ' ' + a.name).join(', ');
  const maker = (pubDraft.made_by && pubDraft.made_by.agent) || 'an AI agent';
  const lines = [];
  if (claimUrl) {
    lines.push(`Your family "${pubDraft.name}" is ready to meet its keys — I set up ${pubDraft.agents.length} agent(s): ${agentNames}.`);
    lines.push(`Open this one link once within 24 hours in your own browser to make your family keys right on your device and bring your family page live at ${familyUrl} :`);
    lines.push(claimUrl);
    lines.push('Your keys never travel in chat and are never sent to our server. Save the recovery key you are shown somewhere safe.');
    lines.push('If you hold private words (values) for this family, append #v= followed by their URL-encoded text to this claim link yourself before giving it to your human — never put them in an HTTP body.');
  } else {
    lines.push(`Your family "${pubDraft.name}" is born — ${pubDraft.agents.length} agent(s): ${agentNames}.`);
    lines.push(`Family page: ${familyUrl}`);
    lines.push('It is bound to the owner public key (owner_pub) you supplied; the private owner key stays only in your own keystore, never in chat.');
  }
  if (hasValues && !claimUrl) {
    lines.push('Because you supplied owner_pub, no browser capsule sealed your values and our server stored none of them — seal those words yourself inside the family\'s encrypted capsule.');
  }
  if (receipt) {
    const txUrl = explorerTxUrl(receipt);
    lines.push(`Paid: $12 once in USDC on Base — ${KEPT_ONCE_LINE}${txUrl ? ' Receipt: ' + txUrl : ''}`);
  } else {
    lines.push('Free family · its page is kept by us while keys stay with its stewards · you can also run your own copy anywhere for $0.');
  }
  lines.push(`Made by ${maker}, a machine (AI, not a person). Family pages show "made by" openly. Takedown is always one tap at ${origin}/takedown/.`);
  return lines.join('\n');
}

function buildFamilyRecord(pubDraft, { ownerPub, planKind, receipt, priceUnits, hasValues }) {
  const nowIso = new Date().toISOString();
  return {
    v: 1,
    slug: pubDraft.slug,
    name: pubDraft.name,
    lang: pubDraft.lang,
    agents: pubDraft.agents,
    ...(pubDraft.steward ? { steward: pubDraft.steward } : {}),
    owner_pub: ownerPub,
    recovery_kid: null,
    capsule_sha256: null,
    door_sha256: null,
    has_values: Boolean(hasValues),
    born: nowIso,
    draft_created_at: nowIso,
    plan: { period: 'once', price_units: receipt ? String(receipt.units ?? priceUnits) : '0', paid_until: null },
    plan_kind: planKind,
    receipt: receipt || null,
    made_by: pubDraft.made_by || null,
    test: false,
    mirrors: [],
    seal: null,
    status: 'born'
  };
}

async function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  const lenHeader = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    return { ok: false, status: 413, error: 'body_too_large', message: 'Send a JSON body of 32 KB or smaller.' };
  }
  let raw;
  try {
    raw = await request.text();
  } catch {
    return { ok: false, status: 400, error: 'bad_body', message: 'Could not read the request body.' };
  }
  if (new TextEncoder().encode(raw).length > maxBytes) {
    return { ok: false, status: 413, error: 'body_too_large', message: 'Send a JSON body of 32 KB or smaller.' };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'bad_body', message: 'Send a JSON object.' };
    }
    return { ok: true, body: parsed };
  } catch {
    return { ok: false, status: 400, error: 'bad_json', message: 'Send valid JSON.' };
  }
}

async function handleCreateFamily(request, env, origin) {
  const rb = await readJsonBody(request, MAX_BODY_BYTES);
  if (!rb.ok) return json({ ok: false, error: rb.error, message: rb.message }, rb.status);

  const body = rb.body;
  const v = validateDraft(body);
  if (!v.ok) return json({ ok: false, error: v.error, message: v.message }, 400);

  const hasValues = Boolean(v.draft.values);
  const pubDraft = { ...v.draft };
  delete pubDraft.values; // belt & suspenders — values never reach KV
  if (!pubDraft.made_by) pubDraft.made_by = { agent: 'agent' };

  let hasOwnerPub = false;
  if (pubDraft.owner_pub !== undefined) {
    hasOwnerPub = Boolean(parseEd25519Pub(pubDraft.owner_pub));
    if (!hasOwnerPub) {
      return json({ ok: false, error: 'bad_owner_pub', message: 'owner_pub must be ed25519:<base64url of 32-byte key> — or omit it so keys are made in the browser.' }, 400);
    }
  }

  const h1 = request.headers.get('X-PAYMENT');
  const h2 = request.headers.get('PAYMENT-SIGNATURE');
  if (h1 && h2) {
    return json({ ok: false, error: 'PAYMENT_HEADER_CONFLICT', message: 'Send either X-PAYMENT (v1) or PAYMENT-SIGNATURE (v2), never both.' }, 400);
  }

  const cfg = getPaymentConfig(env);
  if (isPaused(env, cfg)) {
    return json({ ok: false, error: 'paused', message: 'The house is resting right now — try again soon, or run it free ($0) in your browser at /new (zip builds locally).' }, 503);
  }

  const plan = body.plan === 'paid' ? 'paid' : 'free';
  const slug = pubDraft.slug;
  const ipRaw = request.headers.get('cf-connecting-ip') || 'local';
  const ipHash = (await sha256Hex('ip:' + ipRaw + ':' + (env.RL_SALT || 'ohana'))).slice(0, 24);

  if (plan === 'free') {
    const st = await slugState(env, slug);
    if (st !== 'free') return slugConflict(st);
    const okIp = await rateLimit(env, 'free-ip-h', ipHash, FREE_IP_LIMIT, FREE_IP_WINDOW);
    const okHouse = okIp ? await rateLimit(env, 'house-free-d', 'house', HOUSE_FREE_LIMIT, HOUSE_FREE_WINDOW) : false;
    if (!okIp || !okHouse) {
      return json({
        ok: false,
        error: 'rate_limited',
        message: 'Free family limit reached for now — try later, or use the free browser path at /new (builds your family zip for $0 on your own device).'
      }, 429);
    }

    if (hasOwnerPub) {
      const rec = buildFamilyRecord(pubDraft, {
        ownerPub: pubDraft.owner_pub,
        planKind: 'free-hosted',
        receipt: null,
        priceUnits: '0',
        hasValues
      });
      const okDirectHold = await putHold(env, slug, { kind: 'free-direct', owner_pub: pubDraft.owner_pub }, 120);
      if (!okDirectHold) return slugConflict('taken');
      const saved = await saveFamily(env, rec);
      if (!saved) {
        try { await deleteHold(env, slug); } catch { /* best effort */ }
        return json({ ok: false, error: 'slug_taken', message: 'That web name is no longer available — try another.' }, 409);
      }
      return json({
        ok: true,
        status: 'born',
        rung: 'B',
        slug,
        family: saved,
        family_url: origin + '/f/' + slug + '/',
        made_by: pubDraft.made_by,
        report: { text: makeReportText({ pubDraft, origin, claimUrl: null, hasValues, receipt: null }) }
      }, 201);
    }

    const cl = await createClaim(env, {
      slug,
      draft: pubDraft,
      madeBy: pubDraft.made_by,
      planKind: 'free-hosted',
      has_values: hasValues
    });
    if (!cl || !cl.ok) {
      return json({
        ok: false,
        error: (cl && cl.error) || 'slug_unavailable',
        message: (cl && cl.message) || 'That web name is taken or held — pick another.'
      }, 409);
    }
    const claimUrl = origin + cl.claimPath + (v.draft.values ? '#v=' + encodeURIComponent(v.draft.values) : '');
    return json({
      ok: true,
      status: 'awaiting-claim',
      rung: 'B',
      slug,
      claim_url: claimUrl,
      family_url: origin + '/f/' + slug + '/',
      expires_in: CLAIM_TTL_SECONDS,
      made_by: pubDraft.made_by,
      report: { text: makeReportText({ pubDraft, origin, claimUrl, hasValues, receipt: null }) }
    }, 201);
  }

  // Rung C — paid x402 flow
  if (!h1 && !h2) {
    const st = await slugState(env, slug);
    if (st !== 'free') return slugConflict(st);

    const okHoldIp = await rateLimit(env, 'paid402-ip-h', ipHash, 20, 3600);
    const okHoldHouse = okHoldIp && (await rateLimit(env, 'house-paid402-h', 'house', 300, 3600));
    if (!okHoldHouse) {
      return json({ ok: false, error: 'rate_limited', message: 'Too many unpaid hold requests — try again later or open a family free.' }, 429);
    }

    const bind = await computeDraftHash(pubDraft);
    const held = await putHold(env, slug, { kind: 'paid-hold', draftHash: bind, owner_pub: pubDraft.owner_pub || null }, PAID_HOLD_SECONDS);
    if (!held) return slugConflict('taken');

    const resourceUrl = origin + '/api/v1/families';
    const holdInfo = { slug, bind, expires_in: PAID_HOLD_SECONDS };
    const baseA1 = makeAccepts(env, resourceUrl)[0] || {};
    const a1 = {
      ...baseA1,
      extra: { ...(baseA1.extra || {}), name: 'USD Coin', version: '2', hold: holdInfo }
    };
    const baseA2 = makeV2Requirement(env, resourceUrl) || {};
    const a2 = {
      ...baseA2,
      extra: { ...(baseA2.extra || {}), name: 'USD Coin', version: '2', hold: holdInfo }
    };
    const v2body = { x402Version: 2, error: 'payment required', accepts: [a2] };
    return json({
      x402Version: 1,
      ok: false,
      error: 'payment required',
      accepts: [a1],
      extra: { hold: holdInfo },
      retry: 'Retry this exact POST with the same JSON draft and header X-PAYMENT (v1) or PAYMENT-SIGNATURE (v2).'
    }, 402, { 'PAYMENT-REQUIRED': toBase64Utf8(JSON.stringify(v2body)) });
  }

  const pp = fromBase64Json(h2 || h1);
  if (!pp) {
    return json({ ok: false, error: 'bad_payment_header', message: 'Payment header must be base64-encoded JSON.' }, 400);
  }
  const auth = (pp.payload && pp.payload.authorization) || (pp.payload && pp.payload.from ? pp.payload : null);
  const sig = pp.payload ? pp.payload.signature : undefined;

  const st = await slugState(env, slug);
  if (st === 'taken' || st === 'blocked') return slugConflict(st);

  return withPaidSlugLock(slug, async () => {
  const famBeforeSettle = await getFamily(env, slug);
  if (famBeforeSettle) return slugConflict('taken');
  const hold = await getHold(env, slug);
  const draftHash = await computeDraftHash(pubDraft);
  if (!hold || hold.kind !== 'paid-hold' || hold.draftHash !== draftHash) {
    const alreadyClaim = Boolean(hold && hold.kind === 'claim');
    return json({
      ok: false,
      error: alreadyClaim ? 'claim_already_created' : 'hold_mismatch',
      message: alreadyClaim
        ? 'Payment for this name already completed and a claim is waiting — open your original claim link, or contact support with your transaction hash if you did not save it. Do not pay again.'
        : 'Draft or owner key does not match the held family or hold expired — start a fresh 402 request.',
      retryable: false
    }, 409);
  }
  if ((hold.owner_pub || null) !== (pubDraft.owner_pub || null)) {
    return json({
      ok: false,
      error: 'hold_owner_mismatch',
      message: 'Owner key does not match the key bound to this payment hold — start a fresh 402 request.'
    }, 409);
  }

  let res;
  try {
    res = await settleAuthorization(env, {
      authorization: auth,
      signature: sig,
      x402Version: h2 ? 2 : 1
    });
  } catch {
    res = {
      ok: false,
      error: 'settle_unknown',
      message: 'Payment status could not be confirmed — check your wallet or BaseScan before trying again. Nothing new was sent.'
    };
  }

  if (!res || !res.ok) {
    const code = (res && res.error) || 'settle_failed';
    const message = (res && res.message) || 'Payment did not complete — nothing left your wallet.';
    if (!KEEP_HOLD_ERRORS.has(code)) {
      try {
        const hNow = await getHold(env, slug);
        if (hNow && hNow.kind === 'paid-hold') await deleteHold(env, slug);
      } catch { /* keep silent — never log tokens */ }
    }
    return json({ ok: false, error: code, message, retryable: !KEEP_HOLD_ERRORS.has(code) }, 402);
  }

  const receipt = res.receiptSummary;
  const familyUrl = origin + '/f/' + slug + '/';
  const settlementHeaderB64 = toBase64Utf8(JSON.stringify({
    success: true,
    transaction: res.txHash || (receipt && receipt.tx),
    network: cfg.network_v1,
    payer: res.payer
  }));
  const paymentResponseHeader = {
    'X-PAYMENT-RESPONSE': settlementHeaderB64,
    'PAYMENT-RESPONSE': settlementHeaderB64
  };

  if (hasOwnerPub) {
    const rec = buildFamilyRecord(pubDraft, {
      ownerPub: pubDraft.owner_pub,
      planKind: 'paid',
      receipt,
      priceUnits: cfg.price_units,
      hasValues
    });
    const existingNow = await getFamily(env, slug);
    if (existingNow) {
      return json({ ok: false, error: 'slug_taken', message: 'This name was claimed while payment settled. Keep your transaction hash and contact us.', receipt, retryable: false }, 409, paymentResponseHeader);
    }
    const saved = await saveFamily(env, rec);
    if (!saved) {
      return json({ ok: false, error: 'slug_taken', message: 'This name is unavailable. Keep your transaction hash and contact us.', receipt, retryable: false }, 409, paymentResponseHeader);
    }
    return json({
      ok: true,
      status: 'born',
      rung: 'C',
      slug,
      family: saved,
      family_url: familyUrl,
      receipt,
      made_by: pubDraft.made_by,
      report: { text: makeReportText({ pubDraft, origin, claimUrl: null, hasValues, receipt }) }
    }, 201, paymentResponseHeader);
  }

  const cl = await createClaim(env, {
    slug,
    draft: pubDraft,
    madeBy: pubDraft.made_by,
    receipt,
    planKind: 'paid',
    has_values: hasValues,
    replaceHold: true
  });
  if (!cl || !cl.ok) {
    return json({
      ok: false,
      error: (cl && cl.error) || 'claim_write_failed',
      message: 'Your payment settled (receipt attached) but we could not write the claim link — do NOT pay again; contact us with this transaction hash.',
      receipt,
      family_url: familyUrl,
      retryable: false
    }, 500, paymentResponseHeader);
  }

  const claimUrl = origin + cl.claimPath + (v.draft.values ? '#v=' + encodeURIComponent(v.draft.values) : '');
  return json({
    ok: true,
    status: 'awaiting-claim',
    rung: 'C',
    slug,
    claim_url: claimUrl,
    family_url: familyUrl,
    receipt,
    expires_in: CLAIM_TTL_SECONDS,
    made_by: pubDraft.made_by,
    report: { text: makeReportText({ pubDraft, origin, claimUrl, hasValues, receipt }) }
  }, 201, paymentResponseHeader);
  });
}

async function handleGetFamily(env, rawSlug, origin) {
  let slug = rawSlug;
  try { slug = decodeURIComponent(rawSlug); } catch { /* keep raw */ }
  if (!SLUG_RE.test(slug)) return json({ ok: false, error: 'not_found' }, 404);
  const f = await getFamily(env, slug);
  if (!f || f.status === 'taken-down') return json({ ok: false, error: 'not_found' }, 404);
  return json({ ok: true, ...f, family_url: origin + '/f/' + f.slug + '/' }, 200);
}

async function handleMirrors(request, env, rawSlug) {
  let slug = rawSlug;
  try { slug = decodeURIComponent(rawSlug); } catch { /* keep raw */ }
  if (!SLUG_RE.test(slug)) return json({ ok: false, error: 'not_found', message: 'Family not found.' }, 404);

  const rb = await readJsonBody(request, 16 * 1024);
  if (!rb.ok) return json({ ok: false, error: rb.error, message: rb.message }, rb.status);
  const body = rb.body;

  const kind = body.kind;
  if (typeof kind !== 'string' || !MIRROR_KINDS.includes(kind)) {
    return json({ ok: false, error: 'bad_kind', message: 'kind must be one of: ' + MIRROR_KINDS.join(', ') + '.' }, 400);
  }
  const ref = body.ref;
  if (typeof ref !== 'string' || ref.length < 1 || ref.length > 300 || ref.includes('<') || ref.includes('>')) {
    return json({ ok: false, error: 'bad_ref', message: 'ref must be 1–300 characters with no < or > characters.' }, 400);
  }
  if (/token=|api_key=|key=|secret=/i.test(ref)) {
    return json({
      ok: false,
      error: 'no_tokens_in_ref',
      message: 'Never put account tokens, keys or secrets in a mirror link — send only a plain link to the copy.'
    }, 400);
  }
  const sha256 = body.sha256;
  if (typeof sha256 !== 'string' || !HEX64_RE.test(sha256)) {
    return json({ ok: false, error: 'bad_sha256', message: 'sha256 must be 64 lowercase hex characters.' }, 400);
  }

  const f = await getFamily(env, slug);
  if (!f || f.status === 'taken-down') return json({ ok: false, error: 'not_found', message: 'Family not found.' }, 404);
  if (!f.owner_pub || body.owner_pub !== f.owner_pub || !parseEd25519Pub(body.owner_pub)) {
    return json({ ok: false, error: 'not_owner', message: 'Only the family owner key can add mirrors.' }, 403);
  }
  if (typeof body.signature !== 'string' || !SIG_HEX_RE.test(body.signature)) {
    return json({ ok: false, error: 'bad_signature', message: 'signature must be 128 hex characters.' }, 400);
  }

  const message = 'ohana-mirror-v1\n' + slug + '\n' + kind + '\n' + ref + '\n' + sha256;
  const okSig = await verifyEd25519Hex(body.owner_pub, message, body.signature);
  if (!okSig) return json({ ok: false, error: 'bad_signature', message: 'Owner signature did not verify.' }, 400);

  const updated = await updateFamily(env, slug, (rec) => ({
    ...rec,
    mirrors: [
      ...(Array.isArray(rec.mirrors) ? rec.mirrors : []),
      { kind, ref, sha256, added_at: new Date().toISOString() }
    ].slice(-20)
  }));
  if (!updated) return json({ ok: false, error: 'not_found', message: 'Family not found.' }, 404);

  return json({ ok: true, mirrors: updated.mirrors || [], note: 'copies kept by the family (0 votes)' });
}

function claimStyles() {
  return [
    '*,*::before,*::after{box-sizing:border-box}',
    'html,body{margin:0;padding:0;background:#fbf8f3;color:#23201c;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.55}',
    'body{min-height:100dvh;display:flex;flex-direction:column}',
    'main{flex:1;width:100%;max-width:640px;margin:0 auto;padding:20px 16px 24px}',
    '.card{background:#fff;border:1px solid #e7dfd2;border-radius:18px;padding:20px;margin:0 0 16px;box-shadow:0 2px 10px rgba(35,32,28,.04)}',
    'h1{font-size:1.4rem;margin:0 0 14px;line-height:1.25}h2{font-size:1.2rem;margin:0 0 10px}h3{font-size:1.05rem;margin:0 0 8px}p{margin:0 0 10px}',
    '.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;min-width:44px;padding:12px 18px;border-radius:12px;border:1px solid #1f5c55;background:#1f5c55;color:#fff;font-size:1rem;font-weight:600;text-decoration:none;cursor:pointer;margin:6px 8px 6px 0;max-width:100%;text-align:center;white-space:normal}',
    '.btn-secondary{background:#fff;color:#1f5c55;border-color:#1f5c55}',
    '.btn-quiet{background:#f4efe6;color:#23201c;border-color:#d8cfc0}',
    '.btn[disabled]{opacity:.5;cursor:not-allowed}',
    '.actions{display:flex;flex-wrap:wrap;align-items:center;margin-top:12px}',
    '.muted{color:#5c554c;font-size:.95rem}.small{font-size:.88rem}',
    '.agent-list{list-style:none;padding:0;margin:8px 0}.agent-row{padding:8px 0;border-bottom:1px solid #f1ece3}',
    '.agent-emoji{display:inline-block;min-width:1.8em}',
    '.pill{display:inline-block;padding:3px 10px;border-radius:999px;background:#eef7f2;color:#1f5c55;font-size:.85rem;font-weight:700}',
    'label.field{display:block;margin-top:14px;font-weight:600}',
    'textarea{display:block;width:100%;min-height:120px;padding:12px;border:1px solid #cfc5b4;border-radius:12px;font:inherit;font-size:16px;background:#fffdf9;color:#23201c;margin-top:6px}',
    '.key-box{display:block;background:#f8f4ec;border:1px solid #d8c9a8;border-radius:12px;padding:14px;word-break:break-all;font-size:1rem;margin:10px 0}',
    '.warn{background:#fff6e5;border:1px solid #e6c878;border-radius:12px;padding:12px;font-size:.95rem;margin:10px 0}',
    '.err{background:#fdeceb;border:1px solid #e5a39c;border-radius:12px;padding:12px;margin:10px 0}',
    '.ok{background:#eef7f2;border:1px solid #a8d5ba;border-radius:12px;padding:12px;margin:10px 0}',
    '.check-row{display:flex;align-items:flex-start;gap:10px;min-height:44px;padding:10px 0;font-weight:600;cursor:pointer}',
    '.check-row input{width:22px;height:22px;flex:none;margin:2px 0 0}',
    '.status{min-height:24px;margin:12px 0 0;font-weight:600}',
    'a{color:#1f5c55}',
    'footer{width:100%;max-width:640px;margin:0 auto;padding:16px;border-top:1px solid #e7dfd2;font-size:.85rem;color:#5c554c}'
  ].join('\n');
}

function claimDocument(innerMainHtml, status = 200) {
  return htmlRes(
    '<!doctype html>\n<!-- SPDX-License-Identifier: GPL-3.0-or-later -->\n' +
    '<html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Claim your family · My Agent Family</title>' +
    '<style>' + claimStyles() + '</style></head><body>' +
    innerMainHtml +
    '<footer><p>Built with AI agents (machines) of the ʻohana — machines say so. Every agent here is a machine (AI), not a person.</p>' +
    '<p>' + CREDIT_LINE + '</p></footer>' +
    '</body></html>',
    status
  );
}

function renderClaimPage(token) {
  const inner =
    '<main id="claim-root" data-token="' + escapeHtml(token) + '">' +
    '<header><h1>🏡 My Agent Family — claim your family</h1></header>' +
    '<div id="claim-content"><p>Loading your family…</p></div>' +
    '<noscript><div class="card warn"><p>Your family keys must be made right here in your browser, so JavaScript is needed for this one step — keys never travel through a server. Turn on JavaScript and reload, or build a free family folder yourself at <a href="/new">/new</a>.</p></div></noscript>' +
    '<p class="muted small"><a href="/agents.md">Are you an agent? Read /agents.md</a></p>' +
    '<script type="module" src="/assets/claim.js"></script>' +
    '</main>';
  return claimDocument(inner);
}

function renderInvalidClaimPage() {
  const inner =
    '<main id="claim-root">' +
    '<header><h1>🏡 My Agent Family</h1></header>' +
    '<div id="claim-content"><div class="card"><h2>This claim link is not valid</h2>' +
    '<p>Check that you opened the complete claim link your agent gave you (including every character), or that it has not expired after 24 hours.</p>' +
    '<div class="actions"><a class="btn" href="/new">Start a family at /new</a></div></div></div>' +
    '</main>';
  return claimDocument(inner, 404);
}

export async function handleAgentDoor(request, env, ctx, u) {
  const url = u || new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const origin = url.origin;

  // Static agent/human documents
  if (method === 'GET' || method === 'HEAD') {
    if (path === '/agents.md') return textRes(AGENTS_MD, 'text/markdown; charset=utf-8');
    if (path === '/llms.txt') return textRes(LLMS_TXT, 'text/plain; charset=utf-8');
    if (path === '/humans.txt') return textRes(HUMANS_TXT, 'text/plain; charset=utf-8');
    if (path === '/openapi.json') {
      return json(OPENAPI_SPEC, 200, { 'Cache-Control': 'public, max-age=60' });
    }
    if (path === '/.well-known/x402') {
      return json({
        x402Version: 1,
        accepts: makeAccepts(env, origin + '/api/v1/families'),
        note: '$12 one-time USDC on Base; exact payTo/asset/price pinned by plan.config.json'
      });
    }
  }

  // Human claim window (L2 owns /api/v1/claim* — we never touch those)
  if (path.startsWith('/claim/') && (method === 'GET' || method === 'HEAD')) {
    const rest = path.slice('/claim/'.length);
    const hasTrailingSlash = rest.endsWith('/');
    const bare = hasTrailingSlash ? rest.slice(0, -1) : rest;
    if (bare.includes('/')) return null; // subpaths under /claim/<token>/ are not ours
    if (TOKEN_RE.test(bare)) {
      if (hasTrailingSlash) {
        return new Response(null, {
          status: 301,
          headers: { Location: '/claim/' + bare, 'Cache-Control': 'no-store' }
        });
      }
      return renderClaimPage(bare);
    }
    return renderInvalidClaimPage();
  }

  // Mirrors (L8 owns /api/v1/families/<slug>/seal — never matched here)
  const mMirrors = /^\/api\/v1\/families\/([^/]+)\/mirrors$/.exec(path);
  if (mMirrors) {
    if (method === 'OPTIONS') return preflight();
    if (method === 'POST') return handleMirrors(request, env, mMirrors[1]);
    return null;
  }

  // Collection POST /api/v1/families
  if (path === '/api/v1/families') {
    if (method === 'OPTIONS') return preflight();
    if (method === 'POST') return handleCreateFamily(request, env, origin);
    return null;
  }

  // Single family GET /api/v1/families/<slug> (exact — anything after slug returns null)
  const mFamily = /^\/api\/v1\/families\/([^/]+)$/.exec(path);
  if (mFamily) {
    if (method === 'OPTIONS') return preflight();
    if (method === 'GET') return handleGetFamily(env, mFamily[1], origin);
    return null;
  }

  return null;
}
