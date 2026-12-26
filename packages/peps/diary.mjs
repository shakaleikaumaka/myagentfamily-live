// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Peps 🧪 — local encrypted response diary (`peps-diary/0.1`).
 * Pure WebCrypto ESM: PBKDF2-SHA256 (200,000 iterations) + AES-GCM 256.
 * Works in Node 24, browsers and Cloudflare Workers (`globalThis.crypto.subtle`).
 *
 * Keys are derived from the caller's passphrase in memory and never stored.
 * Wrong passphrase or tampered ciphertext throws a clean Error — never returns garbage.
 * Diary data stays on the person's own device; never send it to a check API.
 */

export const DIARY_FORMAT = 'peps-diary/0.1';
export const PBKDF2_ITERATIONS = 200_000;

function subtleCrypto() {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new Error('WebCrypto (crypto.subtle) is not available in this runtime.');
  return c.subtle;
}

function randomBytes(length) {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

function u8ToBase64(u8) {
  if (typeof Buffer !== 'undefined') return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
  let binary = '';
  for (let i = 0; i < u8.length; i++) binary += String.fromCharCode(u8[i]);
  return btoa(binary);
}

function base64ToU8(str) {
  if (typeof str !== 'string' || str.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(str) || str.length % 4 !== 0) {
    throw new Error('invalid base64 field');
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(str, 'base64'));
  }
  const binary = atob(str);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function deriveAesKey(passphrase, saltU8, usage) {
  const subtle = subtleCrypto();
  const baseKey = await subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: saltU8, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

function assertPassphrase(passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    const err = new Error('Diary passphrase must be a non-empty string.');
    err.code = 'passphrase_required';
    throw err;
  }
}

/**
 * Encrypt a JSON-serializable diary object with a passphrase.
 * Returns a JSON string: { format: 'peps-diary/0.1', salt, iv, data } (all base64 fields).
 */
export async function encryptDiaryEntry(obj, passphrase) {
  assertPassphrase(passphrase);
  let plaintext;
  try {
    plaintext = JSON.stringify(obj);
  } catch {
    throw new Error('Diary entry must be JSON-serializable.');
  }
  if (typeof plaintext !== 'string') {
    throw new Error('Diary entry must be JSON-serializable.');
  }

  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveAesKey(passphrase, salt, 'encrypt');
  const ciphertext = await subtleCrypto().encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));

  const envelope = {
    format: DIARY_FORMAT,
    salt: u8ToBase64(salt),
    iv: u8ToBase64(iv),
    data: u8ToBase64(new Uint8Array(ciphertext)),
  };
  return JSON.stringify(envelope);
}

/**
 * Decrypt a `peps-diary/0.1` envelope (JSON string or parsed object) with a passphrase.
 * Throws a clean Error on wrong passphrase, tampering or wrong format.
 */
export async function decryptDiaryEntry(envelopeJson, passphrase) {
  try {
    assertPassphrase(passphrase);
  } catch (err) {
    if (err && err.code === 'passphrase_required') throw err;
    throw new Error('Could not decrypt diary entry: wrong passphrase or damaged data.');
  }

  try {
    const envelope = typeof envelopeJson === 'string' ? JSON.parse(envelopeJson) : envelopeJson;
    if (!envelope || typeof envelope !== 'object' || envelope.format !== DIARY_FORMAT) {
      throw new Error('unsupported diary envelope format');
    }
    const saltU8 = base64ToU8(envelope.salt);
    const ivU8 = base64ToU8(envelope.iv);
    const dataU8 = base64ToU8(envelope.data);
    if (saltU8.length !== 16 || ivU8.length !== 12 || dataU8.length < 17) {
      throw new Error('invalid envelope lengths');
    }

    const key = await deriveAesKey(passphrase, saltU8, 'decrypt');
    const plainBuf = await subtleCrypto().decrypt({ name: 'AES-GCM', iv: ivU8 }, key, dataU8);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(plainBuf);
    return JSON.parse(text);
  } catch {
    throw new Error('Could not decrypt diary entry: wrong passphrase or damaged data.');
  }
}
