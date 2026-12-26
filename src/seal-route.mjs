// SPDX-License-Identifier: GPL-3.0-or-later
// L8 — /api/v1/families/<slug>/seal Worker route (pure Worker-safe ESM: imports ONLY ./shared.mjs and ./kv.mjs).
// Independent read-backs from fixed public gateways (Swarm, Arweave) + strictly validated Filecoin retrieval_url.
// Verdict: any mismatch → 'disputed'; else count verified → 3 'three agree' · 2 'two agree' · 1 'one verified' · 0 'none verified'.
import { jcs, sha256Hex, verifyEd25519Hex, parseEd25519Pub, SLUG_RE } from './shared.mjs';
// ./kv.mjs (L2) is loaded lazily ONLY inside handleSeal so pure sealMessage is importable in Node
// before L2's kv.mjs is merged. Wrangler/esbuild bundles the literal dynamic import into one Worker script.
let kvModulePromise = null;
function loadKv() {
  if (!kvModulePromise) kvModulePromise = import('./kv.mjs');
  return kvModulePromise;
}

export const SIDE_LABELS = Object.freeze({
  swarm: 'Swarm mainnet · gateway-verified (stamp rent TTL per batch — not permanent)',
  filecoin: 'Filecoin · calibration testnet',
  arweave: 'Arweave · mainnet, permanent & locked',
});

const HEX64_RE = /^[0-9a-f]{64}$/;
const SWARM_REF_RE = /^[0-9a-f]{64}$/i;
const ARWEAVE_ID_RE = /^[A-Za-z0-9_-]{32,64}$/;
const MAX_READBACK_BYTES = 8 * 1024 * 1024; // 8 MiB cap on any read-back body (ceremony pack ~3 MiB; owner-sig + 20/min rate limit gate POST)

const CORS_HEADERS = {
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-PAYMENT, PAYMENT-SIGNATURE',
};

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders },
  });
}

function logLine(ok, reason) {
  // Law: Worker logs carry ONLY { route, ok, reason } — never slugs, addresses, hashes, URLs or signatures.
  try { console.log(JSON.stringify({ route: 'seal', ok: Boolean(ok), reason: String(reason || '').slice(0, 48) })); } catch { /* never throw on logging */ }
}

/** Pure deterministic message signed by the owner key to seal a family's capsule refs. */
export function sealMessage(slug, capsuleSha256, sides) {
  const s = sides && typeof sides === 'object' ? sides : {};
  const normalizedRefs = {
    swarm: s.swarm && s.swarm.reference ? { reference: String(s.swarm.reference).toLowerCase() } : null,
    filecoin: s.filecoin && (s.filecoin.pieceCid || s.filecoin.retrieval_url)
      ? {
          pieceCid: s.filecoin.pieceCid ? String(s.filecoin.pieceCid) : null,
          retrieval_url: (() => {
            try { const u = new URL(String(s.filecoin.retrieval_url || '')); return isSafeRetrievalUrl(u.toString()) ? u.toString() : null; } catch { return null; }
          })(),
          byte_length: Number.isSafeInteger(s.filecoin.byte_length) && s.filecoin.byte_length >= 0
            ? s.filecoin.byte_length
            : (Number.isSafeInteger(s.filecoin.size) && s.filecoin.size >= 0 ? s.filecoin.size : null)
        }
      : null,
    arweave: s.arweave && s.arweave.tx_id ? { tx_id: String(s.arweave.tx_id) } : null,
  };
  return 'ohana-family-seal-v1\n' + String(slug) + '\n' + String(capsuleSha256) + '\n' + jcs(normalizedRefs);
}

/**
 * Strict SSRF guard for client-supplied Filecoin retrieval URLs.
 * https only, no userinfo, no IP-literal hostnames of ANY form (IPv4 dotted/hex/octal/integer, IPv6 brackets/colons),
 * not localhost or .local/.internal/.localhost/.lan/.home, and must look like a real DNS name containing a letter.
 */
export function isSafeRetrievalUrl(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return false;
  if (/\s|[\u0000-\u001f]/.test(raw)) return false;
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  if (u.username !== '' || u.password !== '') return false;
  if (u.port !== '' && u.port !== '443') return false;
  const h = u.hostname.toLowerCase();
  if (!h || h.startsWith('[') || h.includes(':') || h.includes('%')) return false; // IPv6 / zone IDs
  if (/^[0-9.]+$/.test(h) || /^0x[0-9a-f.]+$/i.test(h)) return false; // any numeric/IP-literal shape
  if (!/[a-z]/.test(h)) return false;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || h.endsWith('.home') || h.endsWith('.intranet')) return false;
  if (!h.includes('.')) return false;
  const labels = h.split('.');
  if (labels.some((l) => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return false;
  return true;
}

/** Fetch a URL safely and return { kind: 'match'|'wrong'|'unavailable', sha256, host } for the expected sha256. */
async function checkGatewayBytes(fetchImpl, url, host, expectedSha, timeoutMs, { byteLength = null } = {}) {
  try {
    const res = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    if (!res || res.status !== 200) {
      if (res && res.body && typeof res.body.cancel === 'function') { try { await res.body.cancel(); } catch { /* ignore */ } }
      return { kind: 'unavailable', sha256: null, host };
    }
    const cl = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : NaN);
    if (Number.isFinite(cl) && cl > MAX_READBACK_BYTES) {
      if (res.body && typeof res.body.cancel === 'function') { try { await res.body.cancel(); } catch { /* ignore */ } }
      return { kind: 'wrong', sha256: null, host };
    }
    let buf;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength) {
            total += value.byteLength;
            if (total > MAX_READBACK_BYTES) {
              try { await reader.cancel(); } catch { /* ignore */ }
              return { kind: 'wrong', sha256: null, host };
            }
            chunks.push(value);
          }
        }
      } finally {
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
      buf = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
    } else {
      buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength > MAX_READBACK_BYTES) return { kind: 'wrong', sha256: null, host };
    }
    const slice = Number.isSafeInteger(byteLength) && byteLength >= 0 && byteLength <= buf.byteLength ? buf.subarray(0, byteLength) : buf;
    const digest = await sha256Hex(slice);
    return { kind: digest === expectedSha ? 'match' : 'wrong', sha256: digest, host };
  } catch {
    return { kind: 'unavailable', sha256: null, host };
  }
}

async function readBackSwarm(fetchImpl, refRaw, expectedSha) {
  const reference = String(refRaw).toLowerCase();
  const label = SIDE_LABELS.swarm;
  if (!SWARM_REF_RE.test(String(refRaw || ''))) {
    return { status: 'not_yet_visible', reference, sha256: null, gateways_ok: [], label, note: 'reference must be 64 hex chars' };
  }
  // Fixed hosts ONLY (never client URLs). Note: Datafund BZZ uploads are wrapped in a Swarm manifest, so raw /bytes/<ref>
  // returns the 352-byte manifest chunk while /bzz/<ref>/ (trailing slash, no redirect) and Datafund /api/v1/data/<ref> return the file bytes.
  const endpoints = [
    { url: 'https://api.gateway.ethswarm.org/bzz/' + reference + '/', host: 'api.gateway.ethswarm.org' },
    { url: 'https://api.gateway.ethswarm.org/bytes/' + reference, host: 'api.gateway.ethswarm.org' },
    { url: 'https://provenance-gateway.datafund.io/api/v1/data/' + reference, host: 'provenance-gateway.datafund.io' },
  ];
  const results = await Promise.all(endpoints.map((e) => checkGatewayBytes(fetchImpl, e.url, e.host, expectedSha, 20000)));
  const gateways_ok = [...new Set(results.filter((r) => r.kind === 'match').map((r) => r.host))];
  if (gateways_ok.length > 0) {
    const firstUrl = endpoints[results.findIndex((r) => r.kind === 'match')].url;
    return { status: 'verified', reference, sha256: expectedSha, gateways_ok, label, readback_url: firstUrl };
  }
  if (results.some((r) => r.kind === 'wrong')) {
    return { status: 'mismatch', reference, sha256: results.find((r) => r.kind === 'wrong')?.sha256 || null, gateways_ok: [], label };
  }
  return { status: 'not_yet_visible', reference, sha256: null, gateways_ok: [], label };
}

async function readBackArweave(fetchImpl, txRaw, expectedSha) {
  const tx_id = String(txRaw || '');
  const label = SIDE_LABELS.arweave;
  if (!ARWEAVE_ID_RE.test(tx_id)) {
    return { status: 'not_yet_visible', tx_id, sha256: null, gateways_ok: [], l1_gateway_ok: false, label, note: 'invalid tx_id format' };
  }
  const [turbo, l1] = await Promise.all([
    checkGatewayBytes(fetchImpl, 'https://turbo-gateway.com/' + tx_id, 'turbo-gateway.com', expectedSha, 20000),
    checkGatewayBytes(fetchImpl, 'https://arweave.net/' + tx_id, 'arweave.net', expectedSha, 20000),
  ]);
  const gateways_ok = [turbo, l1].filter((r) => r.kind === 'match').map((r) => r.host);
  const l1_gateway_ok = l1.kind === 'match';
  if (gateways_ok.length > 0) {
    return { status: 'verified', tx_id, sha256: expectedSha, gateways_ok, l1_gateway_ok, label };
  }
  if (turbo.kind === 'wrong' || l1.kind === 'wrong') {
    return { status: 'mismatch', tx_id, sha256: turbo.sha256 || l1.sha256 || null, gateways_ok: [], l1_gateway_ok: false, label };
  }
  return { status: 'not_yet_visible', tx_id, sha256: null, gateways_ok: [], l1_gateway_ok: false, label };
}

async function readBackFilecoin(fetchImpl, filecoinSide, expectedSha) {
  const s = filecoinSide && typeof filecoinSide === 'object' ? filecoinSide : {};
  const pieceCid = typeof s.pieceCid === 'string' ? s.pieceCid.slice(0, 100) : null;
  const byteLength = Number.isSafeInteger(s.byte_length) && s.byte_length >= 0 ? s.byte_length
    : Number.isSafeInteger(s.size) && s.size >= 0 ? s.size : null;
  const label = SIDE_LABELS.filecoin;
  const honestyNote = 'pieceCid is an owner-supplied label (Worker does not compute Filecoin CID proofs); proof is sha256 of retrieved HTTP bytes matching capsule_sha256';
  const rawUrl = s.retrieval_url;
  if (!isSafeRetrievalUrl(rawUrl)) {
    const hasUrl = typeof rawUrl === 'string' && rawUrl.length > 0;
    return {
      status: 'not_yet_visible',
      pieceCid,
      retrieval_url: null,
      sha256: null,
      byte_length: byteLength,
      label,
      note: (hasUrl ? 'retrieval_url refused by safety rules' : 'retrieval_url required for HTTP read-back') + ' · ' + honestyNote,
    };
  }
  const safeUrl = new URL(rawUrl).toString();
  const r = await checkGatewayBytes(fetchImpl, safeUrl, new URL(safeUrl).host, expectedSha, 10000, { byteLength });
  if (r.kind === 'match') {
    return { status: 'verified', pieceCid, retrieval_url: safeUrl, sha256: r.sha256, byte_length: byteLength, label, readback_method: 'http', note: honestyNote };
  }
  if (r.kind === 'wrong') {
    return { status: 'mismatch', pieceCid, retrieval_url: safeUrl, sha256: r.sha256, byte_length: byteLength, label, readback_method: 'http', note: honestyNote };
  }
  return { status: 'not_yet_visible', pieceCid, retrieval_url: safeUrl, sha256: null, byte_length: byteLength, label, note: honestyNote };
}

function hasAnySideRef(sides) {
  if (!sides || typeof sides !== 'object' || Array.isArray(sides)) return false;
  const sw = sides.swarm && typeof sides.swarm.reference === 'string' && sides.swarm.reference.length > 0;
  const fc = sides.filecoin && ((typeof sides.filecoin.pieceCid === 'string' && sides.filecoin.pieceCid.length > 0) || (typeof sides.filecoin.retrieval_url === 'string' && sides.filecoin.retrieval_url.length > 0));
  const ar = sides.arweave && typeof sides.arweave.tx_id === 'string' && sides.arweave.tx_id.length > 0;
  return Boolean(sw || fc || ar);
}

function computeVerdict(sideResults) {
  const vals = Object.values(sideResults);
  if (vals.some((s) => s && s.status === 'mismatch')) return 'disputed';
  const n = vals.filter((s) => s && s.status === 'verified').length;
  if (n === 3) return 'three agree';
  if (n === 2) return 'two agree';
  if (n === 1) return 'one verified';
  return 'none verified';
}

export async function handleSeal(request, env, ctx, url) {
  const u = url || new URL(request.url);
  const m = /^\/api\/v1\/families\/([^/]+)\/seal$/.exec(u.pathname);
  if (!m) return null;
  const method = String(request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (method !== 'GET' && method !== 'POST') {
    return json({ ok: false, error: 'method_not_allowed', message: 'Use GET or POST for /seal.' }, 405, { Allow: 'GET, POST' });
  }

  const slug = m[1];
  if (!SLUG_RE.test(slug)) return json({ ok: false, error: 'bad_slug', message: 'Invalid family web name.' }, 400);

  const { getFamily, updateFamily, rateLimit } = await loadKv();

  try {
    if (method === 'GET') {
      const f = await getFamily(env, slug);
      if (!f || f.status === 'taken-down') return json({ ok: false, error: 'not_found', message: 'Family not found.' }, 404);
      return json({ ok: true, slug, seal: f.seal || null, mirrors: Array.isArray(f.mirrors) ? f.mirrors : [] });
    }

    // POST — light IP-hash rate limit (20 seal checks per minute per IP-hash; no raw IP in keys or logs).
    const ip = (request.headers.get && request.headers.get('cf-connecting-ip')) || 'local';
    const ipHash = (await sha256Hex('seal-rl:' + ip)).slice(0, 24);
    let allowed = true;
    try { allowed = await rateLimit(env, 'seal-ip-m', ipHash, 20, 60); } catch { allowed = true; }
    if (allowed === false) return json({ ok: false, error: 'rate_limited', message: 'Too many seal checks right now — try again in a minute.' }, 429);

    const cl = Number(request.headers.get('content-length') || '0');
    if (Number.isFinite(cl) && cl > 32768) return json({ ok: false, error: 'bad_body', message: 'Request body too large.' }, 400);
    const text = await request.text();
    if (text.length > 32768) return json({ ok: false, error: 'bad_body', message: 'Request body too large.' }, 400);
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ ok: false, error: 'bad_body', message: 'Send a JSON object with capsule_sha256, owner_pub, signature and sides.' }, 400);
    }

    const f = await getFamily(env, slug);
    if (!f || f.status === 'taken-down') return json({ ok: false, error: 'not_found', message: 'Family not found.' }, 404);
    if (!f.owner_pub) return json({ ok: false, error: 'no_owner_key_yet', message: 'This family has no owner key yet — claim it first.' }, 409);
    if (body.owner_pub !== f.owner_pub) {
      logLine(false, 'not_owner');
      return json({ ok: false, error: 'not_owner', message: 'Only this family’s owner key can seal it.' }, 403);
    }

    const capsuleSha256 = body.capsule_sha256;
    if (typeof capsuleSha256 !== 'string' || !HEX64_RE.test(capsuleSha256)) {
      return json({ ok: false, error: 'bad_body', message: 'capsule_sha256 must be 64 lowercase hex characters.' }, 400);
    }
    if (!hasAnySideRef(body.sides)) {
      return json({ ok: false, error: 'bad_body', message: 'Include at least one storage side reference (swarm.reference, filecoin.pieceCid/retrieval_url, or arweave.tx_id).' }, 400);
    }
    for (const k of ['swarm', 'filecoin', 'arweave']) {
      const s = body.sides[k];
      if (s && typeof s === 'object' && s.sha256 !== undefined && s.sha256 !== null && s.sha256 !== capsuleSha256) {
        return json({ ok: false, error: 'side_sha_mismatch', message: 'A side’s claimed sha256 does not match capsule_sha256.' }, 400);
      }
    }
    if (typeof body.signature !== 'string' || !/^[0-9a-f]{128}$/i.test(body.signature) || !parseEd25519Pub(body.owner_pub)) {
      logLine(false, 'bad_signature');
      return json({ ok: false, error: 'bad_signature', message: 'Owner signature is missing or malformed.' }, 400);
    }
    const sigOk = await verifyEd25519Hex(body.owner_pub, sealMessage(slug, capsuleSha256, body.sides), body.signature);
    if (!sigOk) {
      logLine(false, 'bad_signature');
      return json({ ok: false, error: 'bad_signature', message: 'Signature does not match this seal message.' }, 400);
    }

    const fetchImpl = globalThis.fetch; // read at request time (tests stub globalThis.fetch)
    const sidesIn = body.sides;
    const sideResults = {};
    // Sequential for Swarm (gentle on gateways); Filecoin and Arweave independent.
    sideResults.swarm = sidesIn.swarm && sidesIn.swarm.reference
      ? await readBackSwarm(fetchImpl, sidesIn.swarm.reference, capsuleSha256)
      : { status: 'not_submitted', sha256: null, gateways_ok: [], label: SIDE_LABELS.swarm };

    const [fcRes, arRes] = await Promise.all([
      sidesIn.filecoin && (sidesIn.filecoin.pieceCid || sidesIn.filecoin.retrieval_url)
        ? readBackFilecoin(fetchImpl, sidesIn.filecoin, capsuleSha256)
        : Promise.resolve({ status: 'not_submitted', sha256: null, label: SIDE_LABELS.filecoin }),
      sidesIn.arweave && sidesIn.arweave.tx_id
        ? readBackArweave(fetchImpl, sidesIn.arweave.tx_id, capsuleSha256)
        : Promise.resolve({ status: 'not_submitted', sha256: null, gateways_ok: [], l1_gateway_ok: false, label: SIDE_LABELS.arweave }),
    ]);
    sideResults.filecoin = fcRes;
    sideResults.arweave = arRes;

    const verdict = computeVerdict(sideResults);
    const seal = { capsule_sha256: capsuleSha256, verdict, checked_at: new Date().toISOString(), sides: sideResults };
    const updated = await updateFamily(env, slug, (rec) => ({ ...rec, seal }));
    if (!updated) return json({ ok: false, error: 'not_found', message: 'Family not found.' }, 404);
    logLine(true, verdict.replace(/ /g, '_'));
    return json({ ok: true, slug, verdict, seal: updated.seal, family_url: '/f/' + slug + '/' });
  } catch {
    logLine(false, 'exception');
    return json({ ok: false, error: 'seal_error', message: 'Could not check the seal right now. Nothing left your wallet.' }, 500);
  }
}
