// SPDX-License-Identifier: GPL-3.0-or-later
// Filecoin Calibration testnet adapter — kit createFilecoinStorage + @filoz/synapse-sdk 3.3.2.
// Laws:
//  * Calibration testnet ONLY (chain id 314159). Mainnet (314) or ANY other chain is refused unconditionally.
//  * $0 real money: testnet faucet tFIL / tUSDFC only. Deposit hard cap ≤ 2 tUSDFC (2n * 10n**18n).
//  * Key file 0600 read from disk only — never printed, never in argv, never in errors/logs.
//  * checkOnly() is READ-ONLY (zero signatures, zero transactions).
import { readFileSync, lstatSync, appendFileSync, chmodSync } from 'node:fs';
import { createFilecoinStorage, signFilecoinConsent, checkFilecoinConsent, assertFilecoinNetwork } from 'ohana-sanctuary/reserve';
import { Synapse, calibration, TOKENS } from '@filoz/synapse-sdk';
import { privateKeyToAccount } from 'viem/accounts';
import { sha256Hex } from '../../src/shared.mjs';

export const CALIBRATION_CHAIN_ID = 314159;
export const FILECOIN_LABEL = 'Filecoin · calibration testnet';
export const USDFC_UNIT = 10n ** 18n;
export const DEPOSIT_CAP = 2n * USDFC_UNIT; // 2 tUSDFC max deposit, hard cap
export const MIN_PIECE_SIZE = 127;

const AGENT_REF_RE = /^[A-Za-z0-9._=+~@-]{1,200}$/;
const KEY_HEX_RE = /^0x[0-9a-fA-F]{64}$/;
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const safeCode = (e) => String((e && (e.code || e.name)) || 'Error').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 60) || 'Error';

function codedError(code, msg) {
  const e = new Error(msg);
  e.code = code;
  return e;
}

/** Unconditional chain-id guard: 314159 ONLY (mainnet 314 refused no matter what flags/env say). */
export function assertCalibrationChain(chainOrId) {
  const id = chainOrId && typeof chainOrId === 'object' ? chainOrId.id : chainOrId;
  if (id !== CALIBRATION_CHAIN_ID) {
    throw codedError('filecoin_chain_refused', 'Filecoin chain id must be 314159 (calibration testnet); chain ' + String(id) + ' is refused unconditionally');
  }
  return true;
}

export function assertCalibrationOnly(options = {}) {
  const network = options.network ?? 'calibration';
  if (network !== 'calibration') throw codedError('filecoin_chain_refused', 'Only network "calibration" is allowed in myagentfamily sprint');
  assertFilecoinNetwork({ network: 'calibration', allowMainnet: false, env: {} });
  assertCalibrationChain(options.chainId ?? CALIBRATION_CHAIN_ID);
  return true;
}

/** Read 0x-hex EVM private key from a 0600 regular file. Never echoes content or partial content in errors. */
export function readCalibrationPrivateKey(keyFilePath) {
  if (typeof keyFilePath !== 'string' || keyFilePath.length === 0) throw codedError('key_file_missing', 'key file path required');
  let st;
  try { st = lstatSync(keyFilePath); } catch { throw codedError('key_file_unreadable', 'key file cannot be read'); }
  if (!st.isFile()) throw codedError('key_file_not_regular', 'key file must be a regular file');
  if ((st.mode & 0o077) !== 0) throw codedError('key_file_permissions', 'key file must have 0600 permissions');
  const text = readFileSync(keyFilePath, 'utf8').trim();
  if (KEY_HEX_RE.test(text)) return text;
  if (/^[0-9a-fA-F]{64}$/.test(text)) return '0x' + text; // vault files store bare 64-hex without 0x prefix
  throw codedError('key_file_format', 'key file must hold one 64 hex EVM key (with or without 0x prefix)');
}

export function formatUnits18(v) {
  if (typeof v !== 'bigint') return null;
  const neg = v < 0n;
  const a = neg ? -v : v;
  const s = a.toString().padStart(19, '0');
  const whole = s.slice(0, -18);
  const frac = s.slice(-18).replace(/0+$/, '');
  return (neg ? '-' : '') + whole + (frac ? '.' + frac : '');
}

/** Parse decimal tUSDFC string/number to 18-decimal bigint and enforce hard cap ≤ 2 tUSDFC. */
export function parseDepositWei(amountUsdfc) {
  const s = String(amountUsdfc ?? '');
  if (!/^\d{1,3}(\.\d{1,18})?$/.test(s)) throw codedError('bad_deposit_amount', 'deposit amount must be a positive decimal number of tUSDFC');
  const [w, f = ''] = s.split('.');
  const wei = BigInt(w) * USDFC_UNIT + BigInt(f.padEnd(18, '0') || '0');
  if (wei <= 0n) throw codedError('bad_deposit_amount', 'deposit amount must be > 0');
  if (wei > DEPOSIT_CAP) throw codedError('deposit_cap_exceeded', 'deposit exceeds hard cap of 2 tUSDFC');
  return wei;
}

function toJsonSafe(v, depth = 0) {
  if (v === null || v === undefined) return v ?? null;
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return typeof v === 'string' ? v.slice(0, 200) : v;
  if (typeof v === 'function') return undefined;
  if (depth > 4) return '[deep]';
  if (Array.isArray(v)) return v.slice(0, 16).map((x) => toJsonSafe(x, depth + 1));
  if (typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (k === 'execute' || k === 'transaction' || /key|secret|seed|private/i.test(k)) continue;
      const sv = toJsonSafe(val, depth + 1);
      if (sv !== undefined) out[k] = sv;
    }
    return out;
  }
  return null;
}

/**
 * Build a Synapse client pinned to calibration (314159).
 * Pass keyFilePath or privateKeyHex for a signing wallet, OR address (public string only) for read-only checks (no key material at all).
 */
export function createCalibrationSynapse({ keyFilePath = null, privateKeyHex = null, address = null, synapseFactory = null } = {}) {
  assertCalibrationOnly({ network: 'calibration', chainId: calibration.id });
  const opts = { chain: calibration, source: 'ohana-family-sprint' };
  if (privateKeyHex || keyFilePath) {
    const rawPk = privateKeyHex || readCalibrationPrivateKey(keyFilePath);
    const pk = KEY_HEX_RE.test(rawPk) ? rawPk : /^[0-9a-fA-F]{64}$/.test(rawPk) ? '0x' + rawPk : null;
    if (!pk) throw codedError('key_file_format', 'invalid private key shape');
    opts.account = privateKeyToAccount(pk);
  } else if (typeof address === 'string' && /^0x[0-9a-fA-F]{40}$/.test(address)) {
    opts.account = address; // plain public address → read-only client, cannot sign transactions
  } else {
    throw codedError('synapse_account_missing', 'either keyFilePath/privateKeyHex or a public 0x address is required');
  }
  const synapse = synapseFactory ? synapseFactory(opts) : Synapse.create(opts);
  assertCalibrationChain(synapse.chain); // re-check client chain after construction
  const walletAddress = opts.account && typeof opts.account === 'object' ? opts.account.address : String(opts.account);
  return { synapse, walletAddress };
}

async function tryRead(fn) {
  try { return { ok: true, value: await fn() }; } catch (e) { return { ok: false, error: safeCode(e) }; }
}

function runwaySummary(acct) {
  const r = acct?.runwayInEpochs;
  if (typeof r !== 'bigint') return null;
  if (r > 10n ** 12n) return 'unbounded (nothing is being paid for yet)';
  return Number(r / 2880n);
}

/**
 * checkOnly — READ-ONLY: tFIL balance, tUSDFC balance, Filecoin Pay account summary, service approval, getUploadCosts. ZERO signatures.
 */
export async function checkOnly(opts = {}) {
  assertCalibrationOnly({ network: 'calibration' });
  let synapse = opts.synapse || null;
  let walletAddress = opts.walletAddress || opts.address || null;
  if (!synapse) {
    const built = createCalibrationSynapse({ keyFilePath: opts.keyFilePath, privateKeyHex: opts.privateKeyHex, address: walletAddress });
    synapse = built.synapse;
    walletAddress = walletAddress || built.walletAddress;
  }
  assertCalibrationChain(synapse.chain);
  const pieceSizes = (opts.pieceSizes || [1024]).map((n) => BigInt(Math.max(MIN_PIECE_SIZE, Number(n))));

  const [gas, usdfc, acct, appr, costs] = await Promise.all([
    tryRead(() => synapse.payments.walletBalance()),
    tryRead(() => synapse.payments.walletBalance({ token: TOKENS.USDFC })),
    tryRead(() => synapse.payments.accountSummary()),
    tryRead(() => synapse.payments.serviceApproval()),
    tryRead(() => synapse.storage.getUploadCosts({ pieceSizes })),
  ]);

  const tFilWei = gas.ok && typeof gas.value === 'bigint' ? gas.value : null;
  const tUsdfcWei = usdfc.ok && typeof usdfc.value === 'bigint' ? usdfc.value : null;
  const costsVal = costs.ok ? costs.value : null;
  const ready = Boolean(costsVal && costsVal.ready === true);

  const blockers = [];
  if (tFilWei !== null && tFilWei <= 0n) blockers.push('filecoin calibration needs tFIL for gas from faucet (https://forest-explorer.chainsafe.dev/funds.html)');
  if (tUsdfcWei !== null && tUsdfcWei <= 0n && !ready) blockers.push('filecoin calibration needs tUSDFC for storage from faucet (https://forest-explorer.chainsafe.dev/faucet/calibnet_usdfc)');
  if (!ready) blockers.push('filecoin storage prepare (deposit ≤ 2 tUSDFC + operator approval into Filecoin Pay) required after faucet funding');

  return {
    ok: true,
    chain_id: synapse.chain.id,
    network: 'calibration',
    label: FILECOIN_LABEL,
    wallet_address: walletAddress,
    tFIL_balance: formatUnits18(tFilWei),
    tUSDFC_balance: formatUnits18(tUsdfcWei),
    tFIL_wei: tFilWei !== null ? tFilWei.toString() : null,
    tUSDFC_wei: tUsdfcWei !== null ? tUsdfcWei.toString() : null,
    filecoin_pay: acct.ok ? {
      funds: formatUnits18(acct.value?.funds),
      available_funds: formatUnits18(acct.value?.availableFunds),
      debt: formatUnits18(acct.value?.debt),
      runway_days: runwaySummary(acct.value),
      raw: toJsonSafe(acct.value),
    } : { error: acct.error },
    service_approval: appr.ok ? { isApproved: appr.value?.isApproved ?? null, raw: toJsonSafe(appr.value) } : { error: appr.error },
    upload_costs: costs.ok ? {
      ready: costsVal?.ready === true,
      deposit_needed_tusdfc: formatUnits18(costsVal?.depositNeeded),
      needs_fwss_max_approval: costsVal?.needsFwssMaxApproval ?? null,
      raw: toJsonSafe(costsVal),
    } : { error: costs.error },
    piece_sizes_checked: pieceSizes.map((b) => Number(b)),
    ready_for_upload: ready,
    blockers,
    read_errors: {
      ...(gas.ok ? {} : { walletBalance_tfil: gas.error }),
      ...(usdfc.ok ? {} : { walletBalance_usdfc: usdfc.error }),
      ...(acct.ok ? {} : { accountSummary: acct.error }),
      ...(appr.ok ? {} : { serviceApproval: appr.error }),
      ...(costs.ok ? {} : { getUploadCosts: costs.error }),
    },
    signed_anything: false,
    checked_at: new Date().toISOString(),
  };
}

function readLedgerSafe(path) {
  let st;
  try { st = lstatSync(path); } catch { return []; }
  if (!st.isFile() || (st.mode & 0o077) !== 0) throw codedError('ledger_unsafe', 'deposit ledger must be a 0600 regular file');
  const out = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { throw codedError('ledger_corrupt', 'deposit ledger has an unreadable line'); }
  }
  return out;
}

function appendLedger(path, entry) {
  appendFileSync(path, JSON.stringify(entry) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
}

/**
 * prepare — deposits ≤ 2 tUSDFC into Filecoin Pay. NEVER run without faucet funds and BOTH gates:
 *   iUnderstandCalibration === true AND env.OHANA_CALIB === '1'.
 */
export async function prepare(opts = {}) {
  assertCalibrationOnly({ network: 'calibration' });
  const { synapse, keyFilePath, iUnderstandCalibration = false, env = {}, pieceSizes = [1024], topUp = false } = opts;
  if (iUnderstandCalibration !== true || env.OHANA_CALIB !== '1') {
    return { ok: false, error: 'calib_prepare_gates_required' };
  }
  if (!synapse) return { ok: false, error: 'synapse_client_required' };
  assertCalibrationChain(synapse.chain);
  const maxAmountWei = parseDepositWei(opts.maxDepositUsdfc ?? 1);

  const ledgerPath = opts.ledgerPath || (keyFilePath ? keyFilePath + '.filecoin-deposits.jsonl' : null);
  if (!ledgerPath) return { ok: false, error: 'ledger_path_required' };
  const ledger = readLedgerSafe(ledgerPath);
  if (!topUp && ledger.some((e) => e.network === 'calibration' && e.status === 'pending')) {
    return { ok: false, error: 'ledger_pending_exists' };
  }

  const sizes = pieceSizes.map((n) => BigInt(Math.max(MIN_PIECE_SIZE, Number(n))));
  const costs = await synapse.storage.getUploadCosts({ pieceSizes: sizes });
  const usdfc = await synapse.payments.walletBalance({ token: TOKENS.USDFC });
  if (typeof usdfc !== 'bigint' || usdfc < maxAmountWei) {
    return { ok: false, error: 'insufficient_wallet_tusdfc', wallet_usdfc: formatUnits18(usdfc), requested: formatUnits18(maxAmountWei) };
  }
  const need = typeof costs?.depositNeeded === 'bigint' ? costs.depositNeeded : null;
  if (costs?.ready !== true && need !== null && maxAmountWei < need) {
    return { ok: false, error: 'deposit_below_sdk_need', need: formatUnits18(need), requested: formatUnits18(maxAmountWei) };
  }

  const at = new Date().toISOString();
  appendLedger(ledgerPath, { at, network: 'calibration', amount: maxAmountWei.toString(), tx: null, status: 'pending' });
  let signed;
  try {
    signed = await synapse.payments.fundSync({ amount: maxAmountWei, needsFwssMaxApproval: costs?.needsFwssMaxApproval === true });
  } catch (e) {
    appendLedger(ledgerPath, { at: new Date().toISOString(), network: 'calibration', amount: maxAmountWei.toString(), tx: null, status: 'error', error: safeCode(e) });
    return { ok: false, error: 'fundSync_failed', reason: safeCode(e) };
  }
  appendLedger(ledgerPath, { at: new Date().toISOString(), network: 'calibration', amount: maxAmountWei.toString(), tx: signed?.hash ?? null, status: 'signed' });
  return { ok: true, tx_hash: signed?.hash ?? null, deposited_tusdfc: formatUnits18(maxAmountWei), chain_id: 314159 };
}

export function signCalibrationConsent({ agentRef, ownerKeys }) {
  return signFilecoinConsent({ agentRef, chain: 'calibration', ownerKeys });
}

/** Safe https URL string for Filecoin provider retrieval (https only, no userinfo). */
export function safeProviderRetrievalUrl(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.toString();
  } catch { return null; }
}

/**
 * uploadFilecoinPack(packBytes, { synapse, ownerKeys, agentRef, consent?, choice?, copies?, fetchImpl?, ... })
 * Uploads via kit createFilecoinStorage on calibration only, path capsules/<agentRef>/first/capsule-pack.bin,
 * then independent HTTP GET on provider retrievalUrl (and synapse download fallback, honestly labelled).
 */
export async function uploadFilecoinPack(packBytes, opts = {}) {
  assertCalibrationOnly({ network: 'calibration' });
  const { synapse, ownerKeys, agentRef, choice = 'ciphertext-copy' } = opts;
  if (!synapse || !ownerKeys) return { ok: false, error: 'synapse_and_ownerKeys_required' };
  assertCalibrationChain(synapse.chain);
  if (typeof agentRef !== 'string' || !AGENT_REF_RE.test(agentRef)) return { ok: false, error: 'bad_agent_ref' };

  const consent = opts.consent || signCalibrationConsent({ agentRef, ownerKeys });
  const gateCheck = checkFilecoinConsent({ record: consent, ownerPub: ownerKeys.publicKey, agentRef, choice, chain: 'calibration' });
  if (!gateCheck.ok) return { ok: false, error: 'consent_required', reason: gateCheck.reason };

  const bytes = packBytes instanceof Uint8Array ? packBytes : new Uint8Array(packBytes || []);
  if (bytes.length < MIN_PIECE_SIZE) return { ok: false, error: 'pack_below_min_127_bytes' };
  const packSha256 = await sha256Hex(bytes);

  let lastUpload = null;
  const client = {
    chain: synapse.chain,
    storage: {
      upload: async (payload, uploadOpts) => {
        const r = await synapse.storage.upload(payload, uploadOpts);
        lastUpload = r;
        const pc = r && r.pieceCid !== undefined && r.pieceCid !== null
          ? (typeof r.pieceCid === 'string' ? r.pieceCid : String(r.pieceCid))
          : r?.pieceCid;
        return { ...r, pieceCid: pc };
      },
      download: (dOpts) => synapse.storage.download(dOpts),
    },
    ...(synapse.payments ? { payments: { accountSummary: () => synapse.payments.accountSummary() } } : {}),
  };

  const index = {};
  const gate = { agentRef, choice, consent, ownerPub: ownerKeys.publicKey };
  const storage = createFilecoinStorage({
    client,
    gate,
    network: 'calibration',
    allowMainnet: false,
    env: {},
    index,
    ...(opts.copies !== undefined ? { copies: opts.copies } : {}),
    minProviderCopies: opts.minProviderCopies ?? 1,
  });

  const path = 'capsules/' + agentRef + '/first/capsule-pack.bin';
  let putRes;
  try {
    putRes = await storage.put(path, bytes);
  } catch (e) {
    return { ok: false, error: 'filecoin_put_failed', reason: safeCode(e) || 'ReserveError', detailCode: String(e?.code || '').slice(0, 48), label: FILECOIN_LABEL, chain_id: 314159 };
  }

  const entry = index[path];
  const pieceCid = entry.pieceCid;
  const byteLength = entry.bytes;
  const retrievalCandidates = Array.isArray(lastUpload?.copies) ? lastUpload.copies.map((c) => safeProviderRetrievalUrl(c?.retrievalUrl)).filter(Boolean) : [];
  const retrievalUrl = retrievalCandidates[0] || null;

  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const sleep = opts.sleep || defaultSleep;
  const attempts = opts.readBackAttempts ?? 6;
  const delayMs = opts.readBackDelayMs ?? 10000;
  const timeoutMs = opts.httpTimeoutMs ?? 20000;

  let httpOk = false;
  let sawWrong = false;
  if (retrievalUrl && opts.skipHttpReadBack !== true) {
    for (let i = 0; i < attempts; i++) {
      try {
        const res = await fetchImpl(retrievalUrl, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
        if (res.status === 200) {
          const raw = new Uint8Array(await res.arrayBuffer());
          const slice = byteLength != null && raw.length >= byteLength ? raw.subarray(0, byteLength) : raw;
          if ((await sha256Hex(slice)) === packSha256) { httpOk = true; break; }
          sawWrong = true;
        } else if (res.body && typeof res.body.cancel === 'function') {
          try { await res.body.cancel(); } catch { /* ignore */ }
        }
      } catch { /* retry */ }
      if (i < attempts - 1) await sleep(delayMs);
    }
  }

  let dlOk = false;
  if (!httpOk && opts.skipSdkDownload !== true) {
    try {
      const raw = await synapse.storage.download({ pieceCid });
      const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      const slice = byteLength != null && u8.length >= byteLength ? u8.subarray(0, byteLength) : u8;
      if ((await sha256Hex(slice)) === packSha256) dlOk = true;
      else sawWrong = true;
    } catch { /* provider download may lag right after commit */ }
  }

  const readback_ok = httpOk || dlOk;
  const readback_method = httpOk ? 'http' : dlOk ? 'synapse-download' : null;
  const status = readback_ok ? 'verified' : sawWrong ? 'mismatch' : 'not_yet_visible';

  return {
    ok: true,
    status,
    verified: readback_ok,
    readback_ok,
    readback_method,
    pieceCid,
    sha256: packSha256,
    kit_sha256: entry.sha256,
    size: byteLength,
    byte_length: byteLength,
    retrieval_url: retrievalUrl,
    label: FILECOIN_LABEL,
    chain_id: 314159,
    network: 'calibration',
    gateways_ok: httpOk && retrievalUrl ? [new URL(retrievalUrl).host] : [],
    complete: putRes.complete === true,
    provider_copies: putRes.providerCopies,
    consent_ok: true,
    consent_ts: consent.ts || null,
    uploaded_at: new Date().toISOString(),
    honest_note: 'Calibration testnet (tUSDFC test tokens). Piece persists while data set rent is paid by the test account.',
  };
}
