// SPDX-License-Identifier: GPL-3.0-or-later
// Fetch a sealed capsule OCP1 pack from a PUBLIC storage gateway, verify its sha-256 first, and open it locally
// with a recovery key read from a 0600 file (never from argv). Decryption happens only on the local machine.
import { readFileSync, lstatSync } from 'node:fs';
import * as cw from 'ohana-sanctuary/capsule-web';
import { unpackCapsuleFiles, sha256Hex, hexToBytes } from '../src/shared.mjs';

export async function restoreFromUrl({ packUrl, expectedSha256, expectedOwnerPub, recoveryText, fetchImpl = globalThis.fetch }) {
  let u;
  try { u = new URL(packUrl); } catch { throw new Error('invalid pack URL'); }
  const loopback = u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !loopback) throw new Error('refused: pack URL must be https (loopback http allowed for local tests only)');
  if (u.username || u.password) throw new Error('refused: credentials in pack URL');
  if (!/^[0-9a-f]{64}$/i.test(String(expectedSha256 || ''))) throw new Error('expected sha256 must be 64 hex');

  const res = await fetchImpl(u.toString(), { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(20000) });
  if (!res || res.status !== 200) throw new Error('gateway did not return HTTP 200 directly (no redirects followed)');
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > 2 * 1024 * 1024) throw new Error('pack too large (> 2 MiB cap)');
  const digest = await sha256Hex(buf);
  if (digest.toLowerCase() !== String(expectedSha256).toLowerCase()) {
    throw new Error('sha-256 mismatch — refusing to decrypt unverified bytes');
  }
  const filesMap = unpackCapsuleFiles(buf);
  const rkBytes = cw.parseRecoveryKey(String(recoveryText || '').trim());
  if (!rkBytes || rkBytes.length !== 32) throw new Error('invalid recovery key format');
  const restored = await cw.restoreCapsule({
    files: filesMap,
    hydrate: 'full',
    recipient: { type: 'raw', kid: cw.RECOVERY_KID || 'recovery-1', key: rkBytes },
    expectedOwnerPub: expectedOwnerPub || undefined
  });
  if (!restored || restored.ok !== true) {
    throw new Error('capsule restore failed with this recovery key');
  }
  const texts = {};
  for (const [p, bytes] of restored.files.entries()) {
    if (p.endsWith('.txt') || p.endsWith('.json') || p.endsWith('.md')) {
      texts[p] = new TextDecoder().decode(bytes);
    }
    if (bytes && typeof bytes.fill === 'function') bytes.fill(0);
  }
  return { ok: true, sha256_verified: digest.toLowerCase(), bytes_fetched: buf.byteLength, file_count: Object.keys(texts).length || restored.files.size, texts };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const args = process.argv.slice(2);
  if (args.some((a) => /^--(recovery-key|recovery|seed|private-key)$/i.test(a))) {
    process.stdout.write(JSON.stringify({ ok: false, error: 'refused: pass recovery keys via --recovery-key-file (0600 file) only, never on command line' }) + '\n');
    process.exit(3);
  }
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  try {
    const rkFile = opt('--recovery-key-file');
    const st = lstatSync(rkFile);
    if (!st.isFile() || (st.mode & 0o077) !== 0) throw new Error('recovery key file must be a 0600 regular file');
    const recoveryText = readFileSync(rkFile, 'utf8').trim();
    const out = await restoreFromUrl({
      packUrl: opt('--pack-url'),
      expectedSha256: opt('--sha256'),
      expectedOwnerPub: opt('--owner-pub') || undefined,
      recoveryText
    });
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  } catch (e) {
    process.stdout.write(JSON.stringify({ ok: false, error: String(e.message || e).replace(/RK1-[A-Z0-9-]+/g, '[redacted]') }) + '\n');
    process.exitCode = 1;
  }
}
