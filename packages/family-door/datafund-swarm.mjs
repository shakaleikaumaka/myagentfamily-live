// SPDX-License-Identifier: GPL-3.0-or-later
// Datafund Provenance Gateway free-tier Swarm adapter — $0 only, always X-Payment-Mode: free, never signs a payment.
// Consent gate = kit v1.0.0 signConsent / checkConsent from 'ohana-sanctuary/reserve' (owner-signed, no_takedown_ack === true).
// Label honestly: 'Swarm · free tier shared stamp (~25 h rent, alpha)'. Never use with personal data (free stamps are shared).
import { signConsent, checkConsent } from 'ohana-sanctuary/reserve';
import { sha256Hex } from '../../src/shared.mjs';

export const DATAFUND_BASE = 'https://provenance-gateway.datafund.io';
export const SWARM_FOUNDATION_GATEWAY = 'https://api.gateway.ethswarm.org';
export const SWARM_LABEL = 'Swarm · free tier shared stamp (~25 h rent, alpha)';
export const FREE_HEADER = 'X-Payment-Mode';
export const FREE_VALUE = 'free';

const HEX64_RE = /^[0-9a-f]{64}$/i;
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Owner signs kit Swarm consent (artist_choice='public', no_takedown_ack=true) for one agentRef. */
export function signSwarmConsent({ agentRef, ownerKeys, now }) {
  return signConsent({ agentRef, artistChoice: 'public', noTakedownAck: true, ownerKeys, ...(now ? { now } : {}) });
}

/** Kit consent gate check — returns { ok:true } or { ok:false, reason }. */
export function checkSwarmConsentGate({ consent, ownerPub, agentRef }) {
  return checkConsent({ record: consent, ownerPub, agentRef, artistChoice: 'public' });
}

/** Read-only Datafund pricing/free-tier status (GET /api/v1/pricing — never returns 402, never uploads). */
export async function probeDatafundFreeStatus({ fetchImpl = globalThis.fetch, baseUrl = DATAFUND_BASE, timeoutMs = 15000 } = {}) {
  try {
    const u = new URL(baseUrl);
    u.pathname = '/api/v1/pricing';
    u.searchParams.set('size', 'small');
    u.searchParams.set('duration_hours', '25');
    u.searchParams.set('upload_bytes', '4096');
    const res = await fetchImpl(u.toString(), { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    const j = await res.json().catch(() => null);
    const enabled = j?.free_tier?.enabled === true || Boolean(j?.free_tier);
    return {
      reachable: res.status === 200,
      status: res.status,
      free_tier_enabled: Boolean(j?.free_tier) && (j.free_tier.enabled === undefined || j.free_tier.enabled === true),
      free_tier: j?.free_tier ?? null,
      x402_enabled: j?.x402_enabled ?? null,
      network: j?.network ?? null,
      currency: j?.currency ?? null,
      stamp_quote_usd_paid_only: j?.quotes?.stamp_purchase?.price_usd ?? null,
    };
  } catch (e) {
    return { reachable: false, free_tier_enabled: false, error: safeErrCode(e) };
  }
}

function safeErrCode(e) {
  return String((e && (e.code || e.name)) || 'Error').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 60) || 'Error';
}

async function parseBodyJson(res) {
  try { return await res.json(); } catch { return null; }
}

function codeFromJson(j) {
  const c = j?.code ?? j?.detail?.code ?? (typeof j?.detail === 'string' ? j.detail.slice(0, 40) : null) ?? j?.error;
  return typeof c === 'string' ? c.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64) : null;
}

function retryAfterMs(res, fallbackMs = 25000) {
  const h = res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null;
  const secs = h !== null && h !== undefined ? Number(h) : NaN;
  const base = Number.isFinite(secs) && secs >= 0 ? Math.ceil(secs * 1000) : fallbackMs;
  return Math.min(Math.max(base, fallbackMs), 60000);
}

/**
 * Free-tier POST with X-Payment-Mode: free ALWAYS attached, 402 hard stop (never pays!), 429 polite backoff (max 3 retries).
 */
async function freePost(fetchImpl, url, { jsonBody = null, formBody = null, timeoutMs = 60000, max429Retries = 3, sleep = defaultSleep }) {
  let attempt = 0;
  for (;;) {
    const headers = { [FREE_HEADER]: FREE_VALUE };
    let body;
    if (jsonBody !== null) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(jsonBody);
    } else if (formBody !== null) {
      body = formBody; // fetch sets multipart boundary; never set Content-Type manually
    }
    let res;
    try {
      res = await fetchImpl(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      return { ok: false, status: 0, network_error: safeErrCode(e), attempts: attempt + 1 };
    }
    if (res.status === 402) {
      // NEVER sign or pay — stop immediately on ANY 402.
      const j = await parseBodyJson(res);
      return {
        ok: false, status: 402, stopped_on_402: true, attempts: attempt + 1,
        code: codeFromJson(j),
        free_tier_requests_remaining: j?.freeTier?.requestsRemaining ?? j?.detail?.freeTier?.requestsRemaining ?? null,
      };
    }
    if (res.status === 429 && attempt < max429Retries) {
      const waitMs = retryAfterMs(res, 25000);
      if (res.body && typeof res.body.cancel === 'function') { try { await res.body.cancel(); } catch { /* ignore */ } }
      await sleep(waitMs);
      attempt += 1;
      continue;
    }
    if (res.status === 429) {
      const j = await parseBodyJson(res);
      return { ok: false, status: 429, code: codeFromJson(j), attempts: attempt + 1 };
    }
    const j = await parseBodyJson(res);
    return { ok: res.status >= 200 && res.status < 300, status: res.status, json: j, code: res.ok ? null : codeFromJson(j), attempts: attempt + 1 };
  }
}

/**
 * Independent public read-back of a Swarm reference.
 * Live finding (26 Dec): Datafund /api/v1/data wraps bytes in a BZZ manifest — /bzz/<ref>/ (trailing slash, no redirect)
 * on the Swarm Foundation gateway returns the exact file bytes, while /bytes/<ref> returns the 352-byte raw manifest chunk.
 * We check all three fixed URLs and report per-endpoint truth in gateway_checks (never claim an endpoint served bytes it didn't).
 */
export async function readBackSwarmFree(reference, expectedSha256, {
  fetchImpl = globalThis.fetch,
  foundationBase = SWARM_FOUNDATION_GATEWAY,
  datafundBase = DATAFUND_BASE,
  attempts = 5,
  retryDelayMs = 6000,
  timeoutMs = 15000,
  sleep = defaultSleep,
} = {}) {
  const ref = String(reference || '').toLowerCase();
  const label = SWARM_LABEL;
  if (!HEX64_RE.test(ref)) return { status: 'not_yet_visible', verified: false, reference: ref, sha256: null, gateways_ok: [], label };

  const targets = [
    { key: 'foundation_bzz', url: foundationBase + '/bzz/' + ref + '/', host: 'api.gateway.ethswarm.org' },
    { key: 'foundation_bytes', url: foundationBase + '/bytes/' + ref, host: 'api.gateway.ethswarm.org' },
    { key: 'datafund_data', url: datafundBase + '/api/v1/data/' + ref, host: 'provenance-gateway.datafund.io' },
  ];

  let sawWrong = false;
  for (let i = 0; i < attempts; i++) {
    const check = await Promise.all(targets.map(async (t) => {
      try {
        const res = await fetchImpl(t.url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
        if (res.status === 200) {
          const buf = new Uint8Array(await res.arrayBuffer());
          const digest = await sha256Hex(buf);
          return { match: digest === expectedSha256, http_status: 200 };
        }
        if (res.body && typeof res.body.cancel === 'function') { try { await res.body.cancel(); } catch { /* ignore */ } }
        return { match: false, http_status: res.status };
      } catch (e) {
        return { match: false, http_status: 0 };
      }
    }));
    if (check.some((r) => r.match)) break;
    if (check.some((r) => r.http_status === 200)) sawWrong = true;
    if (i < attempts - 1) await sleep(retryDelayMs);
  }

  // One final clean snapshot so gateway_checks reflects consistent responses.
  const round = await Promise.all(targets.map(async (t) => {
    try {
      const res = await fetchImpl(t.url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      if (res.status !== 200) {
        if (res.body && typeof res.body.cancel === 'function') { try { await res.body.cancel(); } catch { /* ignore */ } }
        return { host: t.host, key: t.key, url: t.url, http_status: res.status, match: false };
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      const d = await sha256Hex(buf);
      return { host: t.host, key: t.key, url: t.url, http_status: 200, bytes: buf.length, sha256: d, match: d === expectedSha256 };
    } catch (e) { return { host: t.host, key: t.key, url: t.url, http_status: 0, match: false, error: safeErrCode(e) }; }
  }));
  const hits = round.filter((r) => r.match);
  const gateways_ok = [...new Set(hits.map((r) => r.host))];
  const verified = hits.length > 0;

  return {
    status: verified ? 'verified' : sawWrong ? 'mismatch' : 'not_yet_visible',
    verified,
    bytes_match: verified,
    reference: ref,
    sha256: verified ? expectedSha256 : null,
    expected_sha256: expectedSha256,
    gateways_ok,
    readback_url: hits.length ? hits[0].url : foundationBase + '/bzz/' + ref + '/',
    bzz_url: foundationBase + '/bzz/' + ref + '/',
    datafund_url: datafundBase + '/api/v1/data/' + ref,
    gateway_checks: round.map(({ host, ...rest }) => rest),
    label,
    note: 'Datafund wraps uploads in a BZZ manifest: /bzz/<ref>/ (trailing slash) and Datafund /api/v1/data/<ref> serve exact file bytes; raw /bytes/<ref> returns the manifest chunk.',
  };
}

/**
 * Upload packBytes to Swarm via Datafund free tier ($0).
 * Flow: kit checkConsent gate FIRST → free stamp create → poll usable → multipart upload → independent public read-back.
 */
export async function putSwarmFree(packBytes, {
  consent,
  ownerPub,
  agentRef,
  fetchImpl = globalThis.fetch,
  baseUrl = DATAFUND_BASE,
  size = 'small',
  durationHours = 25,
  pollIntervalMs = 9000,
  maxPollMs = 150000,
  timeoutMs = 60000,
  max429Retries = 3,
  sleep = defaultSleep,
  skipReadBack = false,
} = {}) {
  const startedAt = new Date().toISOString();
  const label = SWARM_LABEL;

  // 1 · Consent gate BEFORE any network call (kit v1.0.0 checkConsent).
  const gate = checkSwarmConsentGate({ consent, ownerPub, agentRef });
  if (!gate.ok) return { ok: false, status: 'refused', error: 'consent_required', reason: gate.reason, label };

  const bytes = packBytes instanceof Uint8Array ? packBytes : new Uint8Array(packBytes || []);
  if (bytes.length === 0) return { ok: false, status: 'refused', error: 'empty_pack', label };

  // 2 · Free stamp create (1 free write; NEVER without X-Payment-Mode: free).
  const base = String(baseUrl).replace(/\/+$/, '');
  const stampRes = await freePost(fetchImpl, base + '/api/v1/stamps/', {
    jsonBody: { size, duration_hours: durationHours },
    timeoutMs,
    max429Retries,
    sleep,
  });
  if (stampRes.status === 402) {
    return { ok: false, status: 'failed', error: 'free_tier_payment_required_402_stopped', http_status: 402, code: stampRes.code, free_tier_requests_remaining: stampRes.free_tier_requests_remaining, label };
  }
  if (!stampRes.ok) {
    return { ok: false, status: 'failed', error: 'stamp_create_failed', http_status: stampRes.status, code: stampRes.code, attempts: stampRes.attempts, label };
  }
  const j = stampRes.json || {};
  const batchID = String(j.batchID || j.batch_id || j.detail?.batchID || '').toLowerCase();
  if (!HEX64_RE.test(batchID)) {
    return { ok: false, status: 'failed', error: 'stamp_create_no_batch_id', http_status: stampRes.status, code: codeFromJson(j), label };
  }
  let expiresAt = j.expires_at || null;
  const stampCreatedAt = new Date().toISOString();

  // 3 · Poll GET /api/v1/stamps/<batchID> until usable (free read-only GETs).
  const pollStart = Date.now();
  let usable = false;
  let lastPollStatus = 0;
  let polls = 0;
  while (Date.now() - pollStart < maxPollMs) {
    polls += 1;
    try {
      const r = await fetchImpl(base + '/api/v1/stamps/' + batchID, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000) });
      lastPollStatus = r.status;
      const pj = await parseBodyJson(r);
      if (pj) {
        const p = pj.detail && typeof pj.detail === 'object' ? { ...pj.detail, ...pj } : pj;
        if (p.usable === true) usable = true;
        if (p.expires_at) expiresAt = p.expires_at;
      } else if (r.body && typeof r.body.cancel === 'function') {
        try { await r.body.cancel(); } catch { /* ignore */ }
      }
      if (usable) break;
    } catch { /* transient poll error — keep polling until maxPollMs */ }
    await sleep(pollIntervalMs);
  }
  if (!usable) {
    return { ok: false, status: 'failed', error: 'stamp_not_usable_in_time', batchID, expires_at: expiresAt, last_poll_status: lastPollStatus, polls, label };
  }

  // 4 · Upload raw binary in multipart field `file` (NO sign=notary, X-Payment-Mode: free).
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/octet-stream' }), 'capsule-pack.bin');
  const upUrl = base + '/api/v1/data/?stamp_id=' + encodeURIComponent(batchID) + '&content_type=application/octet-stream&deferred=false';
  const upRes = await freePost(fetchImpl, upUrl, { formBody: form, timeoutMs, max429Retries, sleep });
  if (upRes.status === 402) {
    return { ok: false, status: 'failed', error: 'free_tier_payment_required_402_stopped', http_status: 402, code: upRes.code, batchID, label };
  }
  if (!upRes.ok) {
    return { ok: false, status: 'failed', error: 'swarm_upload_failed', http_status: upRes.status, code: upRes.code, attempts: upRes.attempts, batchID, label };
  }
  const reference = String(upRes.json?.reference || '').toLowerCase();
  if (!HEX64_RE.test(reference)) {
    return { ok: false, status: 'failed', error: 'swarm_upload_no_reference', http_status: upRes.status, batchID, label };
  }
  if (upRes.json?.expires_at) expiresAt = upRes.json.expires_at;

  const packSha256 = await sha256Hex(bytes);
  const uploadedAt = new Date().toISOString();
  const rb = skipReadBack
    ? { status: 'not_checked', verified: false, gateways_ok: [], readback_url: SWARM_FOUNDATION_GATEWAY + '/bytes/' + reference }
    : await readBackSwarmFree(reference, packSha256, { fetchImpl, sleep });

  return {
    ok: true,
    status: rb.status === 'not_checked' ? 'uploaded_unverified' : rb.status,
    verified: rb.verified === true,
    bytes_match: rb.bytes_match ?? rb.verified === true,
    reference,
    batchID,
    sha256: packSha256,
    expires_at: expiresAt,
    bytes: bytes.length,
    label,
    readback_url: rb.readback_url || (SWARM_FOUNDATION_GATEWAY + '/bzz/' + reference + '/'),
    bzz_url: SWARM_FOUNDATION_GATEWAY + '/bzz/' + reference + '/',
    datafund_url: DATAFUND_BASE + '/api/v1/data/' + reference,
    gateway_checks: rb.gateway_checks || null,
    gateways_ok: rb.gateways_ok || [],
    consent_ok: true,
    consent_ts: consent.ts || null,
    payment_mode: 'free',
    x_payment_mode_header: 'X-Payment-Mode: free',
    timestamps: { started_at: startedAt, stamp_created_at: stampCreatedAt, uploaded_at: uploadedAt, readback_at: new Date().toISOString() },
    rate_limit_note: stampRes.attempts > 1 || upRes.attempts > 1 ? { stamp_attempts: stampRes.attempts, upload_attempts: upRes.attempts } : null,
    honest_warning: 'Free stamp is shared and lasts ~25 hours (alpha third-party gateway). Data may be unretrievable after stamp expiry.',
  };
}
