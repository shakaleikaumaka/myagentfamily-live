// SPDX-License-Identifier: GPL-3.0-or-later
// Arweave via Turbo free tier (@ardrive/turbo-sdk 2.2.0) — mainnet, PERMANENT & LOCKED ciphertext.
// Laws:
//  * allowPut === true is REQUIRED (default false — NEVER uploads by default; human yes before the tap).
//  * Pack must be < 100,000 bytes (live Turbo free item cap = 107,520 B).
//  * Owner-signed consent ("ohana-arweave-lock-v1\n"+packSha256+"\n"+ts, no_takedown_ack === true, yes_permanent_lock === true, ≤30 min old).
//  * getFreeStatus read-only BEFORE upload; refuse if free bytesRemaining cannot cover pack (never spend paid credits/winc!).
//  * upload response winc MUST be '0' — if winc !== '0' return turbo_charged_unexpectedly and NEVER auto-retry!
import { TurboFactory } from '@ardrive/turbo-sdk';
import { sha256Hex, verifyEd25519Hex } from '../../src/shared.mjs';

export const ARWEAVE_LABEL = 'Arweave · mainnet, permanent & locked';
export const ARWEAVE_MAX_PACK_BYTES = 100_000; // strictly below live 107,520 B free item cap
export const ARWEAVE_CONSENT_MAX_AGE_MS = 30 * 60 * 1000; // 30 min freshness

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const safeErrCode = (e) => String((e && (e.code || e.name)) || 'Error').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 60) || 'Error';

export function buildArweaveLockMessage(packSha256, ts) {
  return 'ohana-arweave-lock-v1\n' + String(packSha256) + '\n' + String(ts);
}

/** Build a signed Arweave lock consent record. signHex(msgUtf8String) → hex (128 chars) or Promise<hex>. */
export async function signArweaveLockConsent({ packSha256, ownerPub, signHex, noTakedownAck, yesPermanentLock, now }) {
  if (noTakedownAck !== true || yesPermanentLock !== true) {
    throw new Error('arweave_lock_ack_required: both noTakedownAck and yesPermanentLock must be true');
  }
  const ts = now || new Date().toISOString();
  const msg = buildArweaveLockMessage(packSha256, ts);
  const sig = await signHex(msg);
  return { pack_sha256: packSha256, ts, owner_pub: ownerPub, no_takedown_ack: true, yes_permanent_lock: true, sig };
}

/** Pure async check of the Arweave lock consent record against packSha256. Never throws. */
export async function checkArweaveLockConsent(consent, packSha256, nowMs = Date.now()) {
  try {
    if (!consent || typeof consent !== 'object' || Array.isArray(consent)) return { ok: false, reason: 'consent_missing' };
    if (typeof consent.pack_sha256 !== 'string' || consent.pack_sha256.toLowerCase() !== String(packSha256).toLowerCase()) return { ok: false, reason: 'pack_sha_mismatch' };
    if (consent.no_takedown_ack !== true) return { ok: false, reason: 'no_takedown_ack_missing' };
    if (consent.yes_permanent_lock !== true) return { ok: false, reason: 'yes_permanent_lock_missing' };
    if (typeof consent.ts !== 'string') return { ok: false, reason: 'ts_missing' };
    const tsMs = Date.parse(consent.ts);
    if (!Number.isFinite(tsMs)) return { ok: false, reason: 'ts_invalid' };
    if (Math.abs(nowMs - tsMs) > ARWEAVE_CONSENT_MAX_AGE_MS) return { ok: false, reason: 'ts_outside_30_min_window' };
    if (typeof consent.sig !== 'string' || !/^[0-9a-f]{128}$/i.test(consent.sig)) return { ok: false, reason: 'sig_malformed' };
    const ownerPub = typeof consent.owner_pub === 'string' ? consent.owner_pub : consent.ownerPub;
    if (typeof ownerPub !== 'string' || !ownerPub.startsWith('ed25519:')) return { ok: false, reason: 'owner_pub_missing' };
    const ok = await verifyEd25519Hex(ownerPub, buildArweaveLockMessage(packSha256, consent.ts), consent.sig);
    return ok ? { ok: true } : { ok: false, reason: 'bad_signature' };
  } catch {
    return { ok: false, reason: 'consent_check_error' };
  }
}

/**
 * createArweaveStorage({ privateKey, turboClient, signerAddress, fetchImpl, turboFactory, now })
 * Returns { put(packBytes, { consent, allowPut = false }), freeStatus(address) }.
 */
export function createArweaveStorage({
  privateKey = null,
  turboClient = null,
  signerAddress = null,
  fetchImpl = globalThis.fetch,
  turboFactory = TurboFactory,
  now = () => Date.now(),
} = {}) {
  let cachedClient = turboClient || null;

  function getClient() {
    if (cachedClient) return cachedClient;
    if (!privateKey || typeof privateKey !== 'string') throw new Error('turbo_private_key_required');
    const pk = privateKey.startsWith('0x') ? privateKey : '0x' + privateKey;
    // Verified in @ardrive/turbo-sdk 2.2.0 source: token 'ethereum' → createTurboSigner → EthereumSigner(privateKey with 0x prefix).
    // Signs data items locally; wallet needs 0 funds on free tier. NEVER pass 'arweave' (that would expect a JWK).
    cachedClient = turboFactory.authenticated({ privateKey: pk, token: 'ethereum' });
    return cachedClient;
  }

  async function freeStatus(address = signerAddress) {
    try {
      // Unauthenticated read-only GET (no private key needed, no payment headers).
      const u = turboFactory.unauthenticated();
      if (address) return await u.getFreeStatus(address);
      if (turboClient) return await turboClient.getFreeStatus();
      if (privateKey) return await getClient().getFreeStatus();
      return { error: 'signer_address_missing' };
    } catch (e) {
      return { error: safeErrCode(e) };
    }
  }

  return {
    freeStatus,

    async put(packBytes, { consent, allowPut = false } = {}) {
      // 1 · Explicit human yes flag required — default false refuses.
      if (allowPut !== true) return { ok: false, error: 'arweave_consent_required', reason: 'allowPut_false' };

      const bytes = packBytes instanceof Uint8Array ? packBytes : new Uint8Array(packBytes || []);
      if (bytes.length === 0) return { ok: false, error: 'arweave_pack_empty' };
      if (bytes.length >= ARWEAVE_MAX_PACK_BYTES) return { ok: false, error: 'arweave_pack_too_large', bytes: bytes.length, max: ARWEAVE_MAX_PACK_BYTES - 1 };

      const packSha256 = await sha256Hex(bytes);
      const cc = await checkArweaveLockConsent(consent, packSha256, now());
      if (!cc.ok) return { ok: false, error: 'arweave_consent_required', reason: cc.reason };

      // 2 · Read-only getFreeStatus BEFORE upload — never risk paid winc.
      let free = null;
      try {
        const c = getClient();
        free = await c.getFreeStatus(signerAddress || undefined);
      } catch (e) {
        free = { error: safeErrCode(e) };
      }
      const bytesRemaining = free && typeof free.bytesRemaining === 'number' ? free.bytesRemaining : free && free.bytesRemaining === null && !free.error ? null : undefined;
      if (bytesRemaining === undefined) {
        return { ok: false, error: 'arweave_free_quota_unknown', detail: free?.error || 'getFreeStatus_unavailable', winc_spent: '0', uploaded: false };
      }
      if (bytesRemaining !== null && bytesRemaining < bytes.length) {
        return { ok: false, error: 'arweave_free_quota_insufficient', bytesRemaining, needed: bytes.length, uploaded: false };
      }

      // 3 · Upload ONCE — never auto-retry, never fund credits.
      let res;
      try {
        const c = getClient();
        res = await c.upload({ data: bytes });
      } catch (e) {
        return { ok: false, error: 'turbo_upload_failed', reason: safeErrCode(e), uploaded: false };
      }

      // 4 · $0 law: winc MUST be '0'. Nonzero → report turbo_charged_unexpectedly, NEVER retry.
      if (!res || typeof res.id !== 'string' || String(res.winc) !== '0') {
        return {
          ok: false,
          error: String(res?.winc) === '0' ? 'turbo_bad_upload_response' : 'turbo_charged_unexpectedly',
          winc: res?.winc ?? null,
          id: res?.id ?? null,
          uploaded: true,
          retry_attempted: false,
        };
      }

      return {
        ok: true,
        status: 'uploaded',
        tx_id: res.id,
        id: res.id,
        winc: '0',
        label: ARWEAVE_LABEL,
        gateway_url: 'https://turbo-gateway.com/' + res.id,
        bytes: bytes.length,
        sha256: packSha256,
        bytesRemaining_before: bytesRemaining,
        bytesRemaining_after_estimate: bytesRemaining === null ? null : Math.max(0, bytesRemaining - bytes.length),
        owner_pub: consent.owner_pub,
        consent_ts: consent.ts,
        uploaded_at: new Date().toISOString(),
      };
    },
  };
}

/** Independent HTTP read-back from turbo-gateway.com (+ arweave.net when tryL1). Never claims a gateway served it unless bytes matched. */
export async function readBackArweave(txId, expectedSha256, {
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  tryL1 = true,
  pollL1 = false,
  pollIntervalMs = 15000,
  maxWaitMs = 180000,
  sleep = defaultSleep,
} = {}) {
  const id = String(txId || '');
  const label = ARWEAVE_LABEL;
  const gateways_ok = [];
  let l1_gateway_ok = false;
  let sawWrong = false;
  let lastDigest = null;

  async function probe(origin, host) {
    try {
      const res = await fetchImpl(origin + '/' + id, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 200) {
        const buf = new Uint8Array(await res.arrayBuffer());
        const h = await sha256Hex(buf);
        lastDigest = h;
        if (h === expectedSha256) {
          if (!gateways_ok.includes(host)) gateways_ok.push(host);
          return 'match';
        }
        sawWrong = true;
        return 'wrong';
      }
      if (res.body && typeof res.body.cancel === 'function') { try { await res.body.cancel(); } catch { /* ignore */ } }
      return 'unavailable';
    } catch {
      return 'unavailable';
    }
  }

  let turboOk = false;
  let l1Ok = false;
  const round = async () => {
    const [t, l] = await Promise.all([
      turboOk ? Promise.resolve('match') : probe('https://turbo-gateway.com', 'turbo-gateway.com'),
      tryL1 && !l1Ok ? probe('https://arweave.net', 'arweave.net') : Promise.resolve(l1Ok ? 'match' : 'unavailable'),
    ]);
    if (t === 'match') turboOk = true;
    if (l === 'match') l1Ok = true;
  };
  await round();

  if (pollL1) {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs && (!l1Ok || !turboOk)) {
      await sleep(pollIntervalMs);
      await round();
    }
  }
  l1_gateway_ok = l1Ok;

  const verified = gateways_ok.length > 0;
  const status = verified ? 'verified' : sawWrong ? 'mismatch' : 'not_yet_visible';
  return {
    status,
    verified,
    tx_id: id,
    sha256: verified ? expectedSha256 : lastDigest,
    expected_sha256: expectedSha256,
    gateways_ok,
    l1_gateway_ok,
    label,
    gateway_url: 'https://turbo-gateway.com/' + id,
  };
}
