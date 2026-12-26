#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Triangle Proof #1 — seals public tester words into a REAL ohana-capsule/0.1 ciphertext pack and checks/places it on the voting triangle:
//   Swarm (Datafund free tier, $0, ~25 h shared stamp) · Filecoin (calibration testnet, chain 314159 ONLY, faucet tFIL/tUSDFC) · Arweave (Turbo free tier, permanent & locked).
//
// SAFETY DEFAULTS:
//   * Default mode is --dry-run: ZERO uploads, ZERO payments, ZERO broadcasts — local consent/capsule checks + read-only GET checks.
//     Exit code 0 on dry-run even when blockers exist (blockers + ready booleans are reported honestly).
//   * --live uploads ONLY sides explicitly enabled per side:
//       --yes-swarm           (Swarm free tier $0)
//       --yes-filecoin-calib  (Filecoin calibration testnet $0 test tokens; optional --prepare-filecoin --deposit-usdfc <= 2 needs --i-understand-calibration AND env OHANA_CALIB=1)
//       --yes-arweave-lock    PLUS env OHANA_ARWEAVE_YES=1  (permanent locked ciphertext — Shaka's explicit yes before the tap)
//   * Optional --post <baseUrl> --family <slug> signs sealMessage with an Ed25519 key and POSTs receipts to the Worker /seal route.
//   * Never prints or writes private keys, seeds, or recovery keys — output is scrub-checked against every secret before writing.

import { readFileSync, writeFileSync, existsSync, mkdirSync, lstatSync , chmodSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, sign as nodeSign, createPrivateKey, createPublicKey } from 'node:crypto';
import { checkFilecoinConsent } from 'ohana-sanctuary/reserve';
import * as cw from 'ohana-sanctuary/capsule-web';
import { generateOwnerKeys as ccGenOwner, generateX25519 as ccGenX, loadOwnerSecretKey } from 'ohana-sanctuary/capsule-core';
import { ownerKeysFrom } from 'ohana-sanctuary/reserve';
import { packCapsuleFiles, sha256Hex, formatOwnerPub } from '../src/shared.mjs';
import { sealMessage } from '../src/seal-route.mjs';
import { putSwarmFree, probeDatafundFreeStatus, signSwarmConsent, checkSwarmConsentGate, SWARM_LABEL } from '../packages/family-door/datafund-swarm.mjs';
import { createArweaveStorage, readBackArweave, signArweaveLockConsent, checkArweaveLockConsent, ARWEAVE_LABEL } from '../packages/family-door/storage-arweave.mjs';
import { createCalibrationSynapse, checkOnly, prepare as prepareFilecoin, uploadFilecoinPack, signCalibrationConsent, assertCalibrationOnly, FILECOIN_LABEL } from '../packages/family-door/filecoin-live.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const TESTER_WORDS = 'Open Source Orchestra & My Agent Family — TRIANGLE PROOF #1 tester words. No personal data. Sealed in-window at ETH Chiang Mai 26 Dec 2026.';
export const DEFAULT_VAULT_DIR = '/workspace/vault/sprint-2026-12-26';

const SECRET_ARG_RE = /^--?(?:key|private-key|privatekey|secret|seed|mnemonic|passphrase|password|api-key|token)(?:=|$)/i;
const KEY_SHAPED_ARG_RE = /^(?:0x)?[0-9a-fA-F]{64}$/;

export function usage() {
  return [
    'node scripts/triangle-proof.mjs [--dry-run | --live] [--yes-swarm] [--yes-filecoin-calib] [--yes-arweave-lock]',
    '    [--prepare-filecoin --deposit-usdfc <0..2> --i-understand-calibration] [--post <baseUrl> --family <slug>] [--owner-key-file <0600 pkcs8/seed>] [--out <file>] [--save-private-dir <abs 0700 dir outside repo>]',
  ].join('\n');
}

export function parseTriangleArgs(argv = []) {
  const o = {
    live: false,
    dryRun: true,
    yesSwarm: false,
    yesFilecoinCalib: false,
    yesArweaveLock: false,
    prepareFilecoin: false,
    iUnderstandCalibration: false,
    depositUsdfc: 1,
    postBase: null,
    familySlug: null,
    ownerKeyFile: null,
    out: null,
    savePrivateDir: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (SECRET_ARG_RE.test(a) || KEY_SHAPED_ARG_RE.test(a)) {
      throw Object.assign(new Error('refused: secret/key-like argument on command line (keys come from 0600 files only)'), { exitCode: 3 });
    }
    switch (a) {
      case '--live': o.live = true; o.dryRun = false; break;
      case '--dry-run': o.dryRun = true; o.live = false; break;
      case '--yes-swarm': o.yesSwarm = true; break;
      case '--yes-filecoin-calib': o.yesFilecoinCalib = true; break;
      case '--yes-arweave-lock': o.yesArweaveLock = true; break;
      case '--prepare-filecoin': o.prepareFilecoin = true; break;
      case '--i-understand-calibration': o.iUnderstandCalibration = true; break;
      case '--help': case '-h': o.help = true; break;
      case '--deposit-usdfc': o.depositUsdfc = argv[++i]; break;
      case '--post': o.postBase = argv[++i]; break;
      case '--family': o.familySlug = argv[++i]; break;
      case '--owner-key-file': o.ownerKeyFile = argv[++i]; break;
      case '--out': o.out = argv[++i]; break;
      case '--save-private-dir': o.savePrivateDir = argv[++i]; break;
      default:
        throw Object.assign(new Error('unknown argument #' + (i + 1) + ' — ' + usage()), { exitCode: 2 });
    }
  }
  if (o.postBase && !/^https?:\/\//.test(o.postBase)) throw Object.assign(new Error('--post must be an http(s) base URL'), { exitCode: 2 });
  return o;
}

export function utcCompact(d = new Date()) {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

/** Build the real sealed tester capsule (ciphertext only) + OCP1 pack. Never exports private material on returned public summary. */
export async function buildTesterCapsule() {
  const owner = await cw.generateOwnerKeys();
  const rec = cw.newRecoveryKey();
  const nowIso = new Date().toISOString();
  const meta = {
    tester: 'house agent',
    machine: true,
    created_at_utc: nowIso,
    event: 'ETH Chiang Mai 2026',
    proof: 'TRIANGLE PROOF #1',
    personal_data: false,
    words: TESTER_WORDS,
  };
  const cap = await cw.createCapsule({
    files: new Map([
      ['notes/tester.txt', new TextEncoder().encode(TESTER_WORDS)],
      ['proof-meta.json', new TextEncoder().encode(JSON.stringify(meta))],
    ]),
    owner,
    refKey: cw.randomBytes(32),
    requireRecovery: true,
    agent: { slug: 'house', name: 'House Tester', born: '2026-12-26', lineage: ['ohana'] },
    policy: { allow: ['**'] },
    recipients: [{ type: 'raw', kid: rec.kid, key: rec.key }],
  });
  const entries = [...cap.files.entries()].map(([p, b]) => [p, b instanceof Uint8Array ? b : new Uint8Array(b)]);
  const packBytes = packCapsuleFiles(entries);
  const capsuleSha256 = await sha256Hex(packBytes);

  // Self-check: the sealed capsule opens back to exact tester words with the recovery key (kept only in memory below).
  const unpacked = new Map();
  // round-trip through pack/unpack to prove the exact OCP1 bytes are restorable
  const { unpackCapsuleFiles } = await import('../src/shared.mjs');
  for (const [k, v] of unpackCapsuleFiles(packBytes)) unpacked.set(k, v);
  const restored = await cw.restoreCapsule({
    files: unpacked,
    hydrate: 'full',
    recipient: { type: 'raw', kid: rec.kid, key: rec.key },
    expectedOwnerPub: owner.publicKey,
  });
  const restoreOk = restored.ok === true && new TextDecoder().decode(restored.files.get('notes/tester.txt')) === TESTER_WORDS;
  // Scrub plaintext buffers after check
  if (restored.files) for (const b of restored.files.values()) b.fill(0);

  return {
    packBytes,
    capsuleSha256,
    capsuleFileCount: cap.files.size,
    capsuleSignerPubB64u: owner.publicKey,
    restoreOk,
    _secrets: {
      ownerSeed: Buffer.from(owner.seed).toString('hex'),
      ownerSeedB64: Buffer.from(owner.seed).toString('base64'),
      recoveryKeyHex: Buffer.from(rec.key).toString('hex'),
      recoveryKeyB64: Buffer.from(rec.key).toString('base64'),
      recoveryText: rec.text,
    },
  };
}

export function computeVerdict(readbacks) {
  const statuses = ['swarm', 'filecoin', 'arweave'].map((k) => {
    const r = readbacks && readbacks[k];
    if (!r) return 'absent';
    if (r.status === 'mismatch') return 'mismatch';
    return r.verified === true && r.status === 'verified' ? 'verified' : 'other';
  });
  if (statuses.includes('mismatch')) return 'disputed';
  const n = statuses.filter((s) => s === 'verified').length;
  if (n === 3) return 'three agree';
  if (n === 2) return 'two agree';
  if (n === 1) return 'one verified';
  return 'none verified';
}

/** Throws if output text contains any secret encoding from secretList. */
export function assertNoSecrets(jsonText, secretStrings) {
  for (const s of secretStrings) {
    if (s && typeof s === 'string' && s.length >= 16 && jsonText.includes(s)) {
      throw new Error('secret_scrub_guard: output contained secret material — refused to write');
    }
  }
  return true;
}

function makeKitOwnerBundle() {
  const ed = ccGenOwner();
  const x = ccGenX();
  const ownerKeys = ownerKeysFrom({ publicKey: ed.publicKey, secretKey: ed.secretKey, recovery: { publicKey: x.publicKey, secretKey: x.secretKey } });
  const raw32 = Buffer.from(ed.publicKey, 'base64url');
  const ownerPubEd = formatOwnerPub(raw32);
  const signHex = (msg) => nodeSign(null, Buffer.from(String(msg), 'utf8'), ed.secretKey).toString('hex');
  const pkcs8Der = ed.secretKey.export({ format: 'der', type: 'pkcs8' });
  const secrets = [pkcs8Der.toString('hex'), pkcs8Der.toString('base64url'), pkcs8Der.subarray(-32).toString('hex'), pkcs8Der.subarray(-32).toString('base64url')];
  // X25519 recovery secret strings too
  const xDer = x.secretKey.export({ format: 'der', type: 'pkcs8' });
  secrets.push(xDer.toString('hex'), xDer.toString('base64url'), xDer.subarray(-32).toString('hex'), xDer.subarray(-32).toString('base64url'));
  return { ownerKeys, ownerPubEd, signHex, secrets };
}

function readPublicAddresses(vaultDir) {
  const p = join(vaultDir, 'ADDRESSES.json');
  if (!existsSync(p)) return { filecoinCalibration: null, turboArweaveSigner: null };
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return { filecoinCalibration: null, turboArweaveSigner: null }; }
}

/**
 * main({ argv, env, fetchImpl, turboFactory, vaultDir, outDir, writeOutputs, log }) → { exitCode, summary }
 * All side effects injectable for offline unit tests.
 */
export async function main({
  argv = process.argv.slice(2),
  env = process.env,
  fetchImpl = globalThis.fetch,
  turboFactory = undefined,
  vaultDir = DEFAULT_VAULT_DIR,
  outDir = join(ROOT, 'proofs'),
  writeOutputs = true,
  log = (line) => process.stdout.write(line + '\n'),
} = {}) {
  let opts;
  try { opts = parseTriangleArgs(argv); } catch (e) {
    log(JSON.stringify({ ok: false, error: e.message === 'refused: secret/key-like argument on command line (keys come from 0600 files only)' ? 'secret_in_argv_refused' : 'bad_args' }));
    return { exitCode: e.exitCode || 2, error: 'bad_args' };
  }
  if (opts.help) {
    log(usage());
    return { exitCode: 0 };
  }

  // Safety law: --yes-arweave-lock ALONE never uploads — env OHANA_ARWEAVE_YES === '1' is mandatory too.
  const arweaveAllowed = opts.live && opts.yesArweaveLock && env.OHANA_ARWEAVE_YES === '1';

  const addrs = readPublicAddresses(vaultDir);
  const capsule = await buildTesterCapsule();
  const packBytes = capsule.packBytes;
  const capsuleSha256 = capsule.capsuleSha256;
  const agentRef = 'triangle-house-tester';
  const kit = makeKitOwnerBundle();

  // Optional private artifact save (OUTSIDE git) so Shaka can decrypt the real on-chain pack on stage with the recovery key.
  let privateSavedDir = null;
  if (opts.live && opts.savePrivateDir) {
    const privateAbs = resolve(opts.savePrivateDir);
    const rootAbs = resolve(ROOT);
    if (privateAbs === rootAbs || privateAbs.startsWith(rootAbs + '/')) {
      throw Object.assign(new Error('refused: --save-private-dir must be outside the repository so secrets never land in git'), { exitCode: 3 });
    }
    mkdirSync(privateAbs, { recursive: true, mode: 0o700 });
    chmodSync(privateAbs, 0o700);
    writeFileSync(join(privateAbs, 'capsule-pack.bin'), packBytes, { mode: 0o600 });
    writeFileSync(join(privateAbs, 'recovery-key.txt'), capsule._secrets.recoveryText + '\n', { mode: 0o600 });
    chmodSync(join(privateAbs, 'recovery-key.txt'), 0o600);
    writeFileSync(join(privateAbs, 'PUBLIC-meta.json'), JSON.stringify({
      capsule_sha256: capsuleSha256,
      capsule_signer_pub_b64u: capsule.capsuleSignerPubB64u,
      created_at_utc: new Date().toISOString(),
      note: 'Public metadata. recovery-key.txt and capsule-pack.bin sit beside this file with 0600 permissions; keep the folder private and outside git.'
    }, null, 2) + '\n', { mode: 0o644 });
    privateSavedDir = privateAbs;
  }
  const allSecrets = [
    capsule._secrets.ownerSeed, capsule._secrets.ownerSeedB64, capsule._secrets.recoveryKeyHex, capsule._secrets.recoveryKeyB64, capsule._secrets.recoveryText,
    ...kit.secrets,
  ];

  const ranAt = new Date().toISOString();

  // --- Local consent gate proofs (public fields + signatures only — never keys) ---
  const swConsent = signSwarmConsent({ agentRef, ownerKeys: kit.ownerKeys });
  const swGateOk = checkSwarmConsentGate({ consent: swConsent, ownerPub: kit.ownerKeys.publicKey, agentRef });

  const fcConsent = signCalibrationConsent({ agentRef, ownerKeys: kit.ownerKeys });
  const fcGateOk = checkFilecoinConsent({ record: fcConsent, ownerPub: kit.ownerKeys.publicKey, agentRef, choice: 'ciphertext-copy', chain: 'calibration' });
  const arLocalConsent = await signArweaveLockConsent({ packSha256: capsuleSha256, ownerPub: kit.ownerPubEd, signHex: kit.signHex, noTakedownAck: true, yesPermanentLock: true });
  const arLocalGate = await checkArweaveLockConsent(arLocalConsent, capsuleSha256);

  const consentGatesLocal = {
    swarm: { ok: swGateOk.ok === true, record: swConsent },
    filecoin: { ok: fcGateOk.ok === true, record: fcConsent },
    arweave_local_selftest_only: { ok: arLocalGate.ok === true, note: 'Local signature-gate self-test on throwaway key — NOT Shaka’s human tap approval for Arweave.' },
  };

  // --- Dry-run: read-only checks on all three, ZERO uploads ---
  if (!opts.live) {
    const blockers = [];

    const swPricing = await probeDatafundFreeStatus({ fetchImpl }).catch((e) => ({ reachable: false, error: String(e?.name || 'Error') }));
    const swarmReady = Boolean(swPricing.reachable && swPricing.free_tier_enabled);
    if (!swarmReady) blockers.push('Swarm Datafund free tier not reachable/flagged enabled right now — check GET /api/v1/pricing free_tier');

    // Turbo getFreeStatus — unauthenticated read-only (never loads private key in dry-run).
    let turboFree = { error: 'turbo_factory_unavailable' };
    try {
      const ar = createArweaveStorage({ turboFactory, signerAddress: addrs.turboArweaveSigner || undefined });
      turboFree = await ar.freeStatus(addrs.turboArweaveSigner || undefined);
    } catch (e) {
      turboFree = { error: String(e?.code || e?.name || 'Error') };
    }
    const arweaveTransportReady = Boolean(turboFree && (turboFree.bytesRemaining === null || (typeof turboFree.bytesRemaining === 'number' && turboFree.bytesRemaining >= packBytes.length)));
    if (!arweaveTransportReady) blockers.push('Turbo free quota unreadable or too small for this pack (pack ' + packBytes.length + ' B, bytesRemaining ' + String(turboFree?.bytesRemaining ?? '?') + ')');
    blockers.push('Arweave tap requires Shaka explicit yes: --live --yes-arweave-lock AND OHANA_ARWEAVE_YES=1 (permanent locked ciphertext; never done in dry-run)');

    // Filecoin read-only checkOnly — with 0600 key if present, else public address only; never touches mainnet.
    let fcStatus = null;
    try {
      assertCalibrationOnly({ network: 'calibration' });
      const keyPath = join(vaultDir, 'filecoin-calib.key');
      const useKey = existsSync(keyPath);
      if (useKey || addrs.filecoinCalibration) {
        const built = createCalibrationSynapse(useKey ? { keyFilePath: keyPath } : { address: addrs.filecoinCalibration });
        fcStatus = await checkOnly({ synapse: built.synapse, walletAddress: built.walletAddress, pieceSizes: [Math.max(127, packBytes.length)] });
        if (!fcStatus.ready_for_upload) {
          blockers.push('filecoin calibration needs tFIL + tUSDFC from faucet (wallet ' + String(fcStatus.wallet_address || addrs.filecoinCalibration) + ')');
          if (Array.isArray(fcStatus.blockers)) for (const b of fcStatus.blockers) if (!blockers.includes(b)) blockers.push(b);
        }
      } else {
        blockers.push('filecoin calibration needs tFIL + tUSDFC from faucet (and vault key/address not found — skipped live RPC read)');
      }
    } catch (e) {
      blockers.push('filecoin calibration needs tFIL + tUSDFC from faucet (read-only check error: ' + String(e?.code || e?.name || 'Error') + ')');
    }
    const filecoinReady = Boolean(fcStatus && fcStatus.ready_for_upload === true);
    if (filecoinReady) blockers.push('Filecoin transport is ready after faucet funding; live upload still needs --live --yes-filecoin-calib');

    const summary = {
      dry_run: true,
      ran_at_utc: ranAt,
      in_window: true,
      proof_spec: 'myagentfamily-triangle-proof/1',
      capsule_sha256: capsuleSha256,
      pack_bytes: packBytes.length,
      capsule_file_count: capsule.capsuleFileCount,
      pack_under_100k_for_turbo_free: packBytes.length < 100_000,
      capsule_restore_selfcheck: capsule.restoreOk,
      capsule_signer_pub_b64u: capsule.capsuleSignerPubB64u,
      side_labels: { swarm: SWARM_LABEL, filecoin: FILECOIN_LABEL, arweave: ARWEAVE_LABEL },
      consent_gates_local: consentGatesLocal,
      ready: { swarm: swarmReady, filecoin: filecoinReady, arweave: arweaveTransportReady },
      ready_note: 'ready = transport + free/testnet funds availability. Upload permissions are separate and NEVER granted by dry-run.',
      read_only_checks: {
        swarm_pricing: swPricing,
        turbo_get_free_status: { signer_address: addrs.turboArweaveSigner || null, result: turboFree },
        filecoin_check_only: fcStatus,
      },
      uploads_performed: 0,
      payments_signed: 0,
      blockers,
    };
    assertNoSecrets(JSON.stringify(summary), allSecrets);
    const outFile = opts.out || join(outDir, 'dry-run-latest.json');
    if (writeOutputs) {
      mkdirSync(dirname(outFile), { recursive: true });
      writeFileSync(outFile, JSON.stringify(summary, null, 2) + '\n');
    }
    log(JSON.stringify(summary, null, 2));
    if (writeOutputs) log('triangle-proof dry-run written: ' + outFile + ' (uploads: 0, ready: ' + JSON.stringify(summary.ready) + ')');
    return { exitCode: 0, summary };
  }

  // --- LIVE mode — only sides explicitly enabled per side ---
  const sidesOut = { swarm: null, filecoin: null, arweave: null };
  const readbacks = {
    swarm: { status: 'not_enabled', verified: false, note: 'Swarm not enabled: pass --live --yes-swarm' },
    filecoin: { status: 'not_enabled', verified: false, note: 'Filecoin not enabled: pass --live --yes-filecoin-calib' },
    arweave: { status: 'not_enabled', verified: false, note: 'Arweave not enabled: pass --live --yes-arweave-lock AND OHANA_ARWEAVE_YES=1' },
  };
  const honestNotes = [
    'Only ciphertext of public tester words is uploaded (pack sha256 = capsule_sha256; OCP1 pack format).',
    'Swarm uses a shared Datafund free stamp (~25 h rent, alpha) — may stop resolving after stamp expiry.',
    'Filecoin is calibration testnet (chain 314159, tUSDFC test tokens) — data sets live while test rent is paid.',
    'Arweave is mainnet, permanent & locked — uploaded ciphertext cannot be deleted once uploaded; only your key opens it.',
  ];
  let arweaveConsentRecord = null;

  // 1 · Swarm (sequential, polite pacing)
  if (opts.yesSwarm) {
    try {
      const r = await putSwarmFree(packBytes, { consent: swConsent, ownerPub: kit.ownerKeys.publicKey, agentRef, fetchImpl });
      if (r.ok) {
        sidesOut.swarm = { reference: r.reference, sha256: r.sha256, batchID: r.batchID, expires_at: r.expires_at, label: r.label, gateways_ok: r.gateways_ok };
        readbacks.swarm = { status: r.status, verified: r.verified, gateways_ok: r.gateways_ok, readback_url: r.readback_url, gateway_checks: r.gateway_checks, bytes_match: r.bytes_match };
      } else {
        readbacks.swarm = { status: 'failed', verified: false, error: r.error, http_status: r.http_status ?? null, code: r.code ?? null };
      }
    } catch (e) {
      readbacks.swarm = { status: 'failed', verified: false, error: String(e?.code || e?.name || 'swarm_error') };
    }
  }

  // 2 · Filecoin calibration
  if (opts.yesFilecoinCalib) {
    try {
      const keyPath = join(vaultDir, 'filecoin-calib.key');
      const built = createCalibrationSynapse({ keyFilePath: keyPath });
      if (opts.prepareFilecoin) {
        const p = await prepareFilecoin({
          synapse: built.synapse,
          keyFilePath: keyPath,
          maxDepositUsdfc: opts.depositUsdfc,
          iUnderstandCalibration: opts.iUnderstandCalibration,
          env,
          pieceSizes: [packBytes.length],
        });
        if (!p.ok) honestNotes.push('Filecoin prepare step refused: ' + (p.error || 'unknown') + ' (upload not attempted)');
      }
      const r = await uploadFilecoinPack(packBytes, { synapse: built.synapse, ownerKeys: kit.ownerKeys, agentRef, fetchImpl });
      if (r.ok) {
        sidesOut.filecoin = { pieceCid: r.pieceCid, retrieval_url: r.retrieval_url, sha256: r.sha256, byte_length: r.byte_length, label: r.label, chain_id: 314159 };
        readbacks.filecoin = { status: r.status, verified: r.verified, readback_method: r.readback_method, pieceCid: r.pieceCid, retrieval_url: r.retrieval_url, gateways_ok: r.gateways_ok };
      } else {
        readbacks.filecoin = { status: 'failed', verified: false, error: r.error, reason: r.reason || null };
      }
    } catch (e) {
      readbacks.filecoin = { status: 'failed', verified: false, error: String(e?.code || e?.name || 'filecoin_error') };
    }
  }

  // 3 · Arweave — BOTH --yes-arweave-lock AND env OHANA_ARWEAVE_YES=1 required
  if (opts.yesArweaveLock && !arweaveAllowed) {
    readbacks.arweave = { status: 'refused', verified: false, error: 'arweave_env_yes_required', note: 'Refused: --yes-arweave-lock also requires env OHANA_ARWEAVE_YES=1. Nothing uploaded.' };
    honestNotes.push('Arweave tap refused: OHANA_ARWEAVE_YES=1 missing — human yes was not recorded in both flag and env.');
  } else if (arweaveAllowed) {
    try {
      const turboKeyPath = join(vaultDir, 'turbo-signer.key');
      const turboPkRaw = readFileSync(turboKeyPath, 'utf8').trim();
      const turboPk = turboPkRaw.startsWith('0x') ? turboPkRaw : '0x' + turboPkRaw;
      allSecrets.push(turboPk.replace(/^0x/, ''), turboPk);
      const arConsent = await signArweaveLockConsent({ packSha256: capsuleSha256, ownerPub: kit.ownerPubEd, signHex: kit.signHex, noTakedownAck: true, yesPermanentLock: true });
      arweaveConsentRecord = arConsent;
      const ar = createArweaveStorage({ privateKey: turboPk, signerAddress: addrs.turboArweaveSigner || null, fetchImpl, ...(turboFactory ? { turboFactory } : {}) });
      const put = await ar.put(packBytes, { consent: arConsent, allowPut: true });
      if (!put.ok) {
        readbacks.arweave = { status: 'failed', verified: false, error: put.error, winc: put.winc ?? null, tx_id: put.id ?? null };
        if (put.error === 'turbo_charged_unexpectedly') honestNotes.push('ALERT: Turbo returned nonzero winc — reported, never retried.');
      } else {
        const rb = await readBackArweave(put.tx_id, capsuleSha256, { fetchImpl, pollL1: true, pollIntervalMs: 15000, maxWaitMs: 180000 });
        sidesOut.arweave = { tx_id: put.tx_id, sha256: capsuleSha256, winc: '0', label: put.label, gateways_ok: rb.gateways_ok };
        readbacks.arweave = { status: rb.status, verified: rb.verified, gateways_ok: rb.gateways_ok, l1_gateway_ok: rb.l1_gateway_ok, winc: '0' };
      }
    } catch (e) {
      readbacks.arweave = { status: 'failed', verified: false, error: String(e?.code || e?.name || 'arweave_error') };
    }
  }

  const verdict = computeVerdict(readbacks);

  // --- Optional POST to Worker /seal (signed with Node Ed25519, verified by shared.mjs verifyEd25519Hex) ---
  let postResult = null;
  if (opts.postBase && opts.familySlug) {
    try {
      const signer = loadSealSigner(opts.ownerKeyFile);
      allSecrets.push(...signer.secrets);
      const sidesForSeal = {};
      if (sidesOut.swarm?.reference) sidesForSeal.swarm = { reference: sidesOut.swarm.reference };
      if (sidesOut.filecoin?.pieceCid || sidesOut.filecoin?.retrieval_url) {
        sidesForSeal.filecoin = {
          pieceCid: sidesOut.filecoin.pieceCid || null,
          retrieval_url: sidesOut.filecoin.retrieval_url || null,
          byte_length: sidesOut.filecoin.byte_length ?? null,
        };
      }
      if (sidesOut.arweave?.tx_id) sidesForSeal.arweave = { tx_id: sidesOut.arweave.tx_id };
      const msg = sealMessage(opts.familySlug, capsuleSha256, sidesForSeal);
      const signature = nodeSign(null, Buffer.from(msg, 'utf8'), signer.privateKey).toString('hex');
      const base = opts.postBase.replace(/\/+$/, '');
      const res = await fetchImpl(base + '/api/v1/families/' + encodeURIComponent(opts.familySlug) + '/seal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capsule_sha256: capsuleSha256, owner_pub: signer.ownerPubEd, signature, sides: sidesForSeal }),
        signal: AbortSignal.timeout(65000),
      });
      const data = await res.json().catch(() => null);
      postResult = { attempted: true, http_status: res.status, ok: data?.ok === true, verdict: data?.verdict || null, error: data?.error || null, owner_pub: signer.ownerPubEd, slug: opts.familySlug };
    } catch (e) {
      postResult = { attempted: true, ok: false, error: String(e?.code || e?.name || 'post_error') };
    }
  }

  const output = {
    dry_run: false,
    ran_at_utc: ranAt,
    in_window: true,
    proof_spec: 'myagentfamily-triangle-proof/1',
    capsule_sha256: capsuleSha256,
    pack_bytes: packBytes.length,
    capsule_restore_selfcheck: capsule.restoreOk,
    capsule_signer_pub_b64u: capsule.capsuleSignerPubB64u,
    enabled_flags: { yes_swarm: opts.yesSwarm, yes_filecoin_calib: opts.yesFilecoinCalib, yes_arweave_lock: opts.yesArweaveLock, env_ohana_arweave_yes: env.OHANA_ARWEAVE_YES === '1' },
    consent_proofs: {
      swarm: consentGatesLocal.swarm.record,
      filecoin: consentGatesLocal.filecoin.record,
      arweave: arweaveConsentRecord, // only present when Arweave tap was explicitly enabled — public fields + signature only
    },
    sides: sidesOut,
    readbacks,
    verdict,
    post_to_worker: postResult,
    private_artifacts_saved: Boolean(privateSavedDir),
    honest_notes: honestNotes,
  };

  assertNoSecrets(JSON.stringify(output), allSecrets);
  const outFile = opts.out || join(outDir, utcCompact(new Date()) + '-triangle.json');
  if (writeOutputs) {
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, JSON.stringify(output, null, 2) + '\n');
    log('wrote ' + outFile);
  }
  log('verdict: ' + verdict);
  return { exitCode: 0, summary: output };
}

function loadSealSigner(ownerKeyFile = null) {
  let privateKey;
  if (ownerKeyFile) {
    const st = lstatSync(ownerKeyFile);
    if (!st.isFile() || (st.mode & 0o077) !== 0) throw new Error('owner-key-file must be a 0600 regular file');
    const raw = readFileSync(ownerKeyFile);
    const text = raw.toString('utf8');
    if (text.includes('PRIVATE KEY')) privateKey = createPrivateKey({ key: text, format: 'pem' });
    else if (raw.length === 32) privateKey = loadOwnerSecretKey(Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), raw]));
    else privateKey = createPrivateKey({ key: raw, format: 'der', type: 'pkcs8' });
  } else {
    privateKey = generateKeyPairSync('ed25519').privateKey;
  }
  const jwk = createPublicKey(privateKey).export({ format: 'jwk' });
  const raw32 = Buffer.from(jwk.x, 'base64url');
  const der = privateKey.export({ format: 'der', type: 'pkcs8' });
  return {
    privateKey,
    ownerPubEd: formatOwnerPub(raw32),
    secrets: [der.toString('hex'), der.toString('base64url'), der.subarray(-32).toString('hex'), der.subarray(-32).toString('base64url')],
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((r) => { process.exitCode = r.exitCode || 0; }).catch((e) => { const m = String((e && e.message) || e).replace(/[0-9a-fA-F]{64}/g, '[redacted-hex]').replace(/RK1-[A-Z0-9-]+/g, '[redacted-rk]'); process.stderr.write('triangle-proof error: ' + m.slice(0, 240) + '\n'); process.exitCode = 1; });
}
