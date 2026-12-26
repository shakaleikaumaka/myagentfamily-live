// SPDX-License-Identifier: GPL-3.0-or-later
// Agent-first Base MAINNET x402 Rung C family-birth payer ($12 USDC once → osoartist.eth).
// Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org).
// Written by a machine (AI agent) of the ʻohana; live mainnet spend runs ONLY with all three operator gates:
//   CLI --go (strict) AND env OHANA_MAINNET=1 AND env OHANA_LIVE_YES=I_UNDERSTAND_MAINNET_SPEND
// Without all three, `pay` performs a local DRY-RUN ONLY (0 network calls, 0 signatures).
// NEVER blind-retry a paid POST: paid POST is sent EXACTLY ONCE; timeout/5xx/ambiguous → exit 5 + 0600 receipt.
// Never prints private keys, EIP-3009 signatures or standalone `values`; claim_url is a private bearer secret.
// Modeled on PAʻA R3 ceremony safety patterns (/workspace/opening-ceremony-2026-12-26/machine/common.mjs).
// Server contract mirrored from src/agent-door.mjs, src/pay.mjs and src/shared.mjs at commit 5a50e8d.

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { privateKeyToAccount } from 'viem/accounts';
import {
  SLUG_RE,
  slugify,
  slugBlocked,
  validateDraft,
  computeDraftHash,
  parseEd25519Pub,
  CREDIT_LINE
} from '../src/shared.mjs';

// ─────────────────────────── hardcoded mainnet pins (non-negotiable) ───────────────────────────
export const BASE_MAINNET_CHAIN_ID = 8453;
export const NETWORK_V1 = 'base';
export const NETWORK_V2 = 'eip155:8453';
export const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const PAY_TO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934'; // osoartist.eth
export const PRICE_UNITS = '12000000';
export const PRICE_USDC = '12';
export const EIP712_NAME = 'USD Coin';
export const EIP712_VERSION = '2';
export const TRANSFER_WITH_AUTH_TYPES = Object.freeze([
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'validAfter', type: 'uint256' },
  { name: 'validBefore', type: 'uint256' },
  { name: 'nonce', type: 'bytes32' }
]);
export const DEFAULT_BASE_URL = 'https://myagentfamily.com';
export const DEFAULT_RPC_URLS = Object.freeze([
  'https://mainnet.base.org',
  'https://base-rpc.publicnode.com'
]);
export const DEFAULT_OUT_DIR = '/workspace/submit-2026-12-27';
export const LIVE_YES_VALUE = 'I_UNDERSTAND_MAINNET_SPEND';
export const BALANCE_OF_SELECTOR = '0x70a08231'; // balanceOf(address)
export const PAID_POST_TIMEOUT_MS = 75_000;
export const UNPAID_POST_TIMEOUT_MS = 30_000;
export const RPC_TIMEOUT_MS = 10_000;
export const MAX_HEADER_CHARS = 64 * 1024; // 64 KB cap BEFORE base64 decode
export const MAX_RESPONSE_CHARS = 256 * 1024;
export const UNVERIFIED_NEXT_STEP =
  'DO NOT PAY AGAIN blind. Check BaseScan for a USDC Transfer from this payer to osoartist (0x25965899...) and GET family/claim status first. If tx exists, give its hash; never send a fresh payment without checking.';

// ─────────────────────────── typed errors & exit codes ───────────────────────────
// 0 ok / dry-run · 2 usage / local draft / initial non-402 non-409 refusal (nothing signed)
// 3 pre-broadcast safety/pin refusal (0 paid POST) OR server payment refusal on paid POST (402/400 JSON)
// 4 HTTP 409 conflict (slug/hold/claim) · 5 unverified after paid POST dispatched (NEVER blind retry)
export class ToolError extends Error {
  constructor(exit, message, extra = {}) {
    super(String(message));
    this.name = 'ToolError';
    this.exit = exit;
    Object.assign(this, extra);
  }
}
export class UsageError extends ToolError {
  constructor(message) {
    super(2, 'usage: ' + message);
    this.name = 'UsageError';
  }
}
export class RefuseError extends ToolError {
  constructor(message, extra = {}) {
    super(3, 'refused: ' + message, extra);
    this.name = 'RefuseError';
  }
}

// ─────────────────────────── secret scrubbing (private key + values hygiene) ───────────────────────────
// Process-wide registry of loaded key-material needles; EVERY stdout/stderr/receipt byte is checked against these.
const _keyNeedles = []; // { needle: string, ci: boolean }
const _valueNeedles = []; // plain strings (applied to error text, NEVER to claim_url #v=)
const _secretTextNeedles = []; // EIP-3009 signature hex + payment header blobs: text-scrubbed in error/url fields, NEVER trigger whole-JSON suppression

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceNeedles(text, needles, ci) {
  let out = String(text);
  for (const n of needles) {
    if (!n || n.length < 8) continue;
    if (ci) out = out.replace(new RegExp(escapeRegExp(n), 'gi'), '[redacted]');
    else out = out.split(n).join('[redacted]');
  }
  return out;
}

export function buildKeyNeedles(keyHex) {
  const rawHex = String(keyHex).replace(/^0x/i, '');
  const buf = Buffer.from(rawHex, 'hex');
  const hexLo = buf.toString('hex');
  const hexUp = hexLo.toUpperCase();
  const b64 = buf.toString('base64');
  const b64u = buf.toString('base64url');
  const out = [];
  for (const h of [hexLo, hexUp, '0x' + hexLo, '0x' + hexUp, '0X' + hexLo]) {
    out.push({ needle: h, ci: true });
  }
  // 16-byte half fragments guard against line-wrapped / truncated leaks (128-bit collision margin).
  out.push({ needle: hexLo.slice(0, 32), ci: true }, { needle: hexLo.slice(32), ci: true });
  for (const b of [b64, b64.replace(/=+$/, ''), b64u, b64u.replace(/=+$/, '')]) {
    if (b.length >= 16) out.push({ needle: b, ci: false });
  }
  return out;
}

function registerKeyNeedles(needles) {
  for (const n of needles) _keyNeedles.push(n);
}

function registerValueNeedles(cleanValues) {
  const v = String(cleanValues || '');
  if (v.length >= 4) _valueNeedles.push(v);
  if (v.length >= 4) {
    const enc = encodeURIComponent(v);
    if (enc !== v) _valueNeedles.push(enc);
  }
}

export function redactPrivateKeyEverywhere(text) {
  const byCi = _keyNeedles.filter((n) => n.ci).map((n) => n.needle);
  const byExact = _keyNeedles.filter((n) => !n.ci).map((n) => n.needle);
  return replaceNeedles(replaceNeedles(String(text), byCi, true), byExact, false);
}

function registerSecretTextNeedles(list) {
  for (const v of list) {
    const s = String(v || '');
    if (s.length >= 16 && !_secretTextNeedles.includes(s)) _secretTextNeedles.push(s);
  }
}

export function redactTextAndValues(text) {
  let out = redactPrivateKeyEverywhere(replaceNeedles(String(text), _valueNeedles, false));
  out = replaceNeedles(out, _secretTextNeedles, false);
  // Generic 0x + 130-hex EIP-3009 signature pattern defense-in-depth (never matches 66-char tx hashes or 42-char addresses).
  out = out.replace(/0x[0-9a-fA-F]{130}/g, '[redacted-sig]');
  return out;
}

export function containsKeyNeedle(text) {
  const s = String(text);
  const lower = s.toLowerCase();
  for (const { needle, ci } of _keyNeedles) {
    if (ci ? lower.includes(needle.toLowerCase()) : s.includes(needle)) return true;
  }
  return false;
}

function sanitizeServerCode(value) {
  if (value === undefined || value === null) return null;
  let s = redactTextAndValues(String(value)).replace(/[^A-Za-z0-9_.-]/g, '');
  if (!s || s.includes('redacted')) return 'redacted_error_code';
  return s.slice(0, 80);
}

function sanitizeServerMessage(value, fallback) {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ');
  return redactTextAndValues(clean).slice(0, 600);
}

// ─────────────────────────── base64 JSON (size-capped BEFORE decode) ───────────────────────────
export function fromBase64JsonSafe(value, maxChars = MAX_HEADER_CHARS) {
  try {
    const raw = String(value || '').trim();
    if (!raw || raw.length > maxChars) return null;
    const clean = raw.replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
    const buf = Buffer.from(clean, 'base64');
    if (!buf.length || buf.length > maxChars) return null;
    const parsed = JSON.parse(buf.toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function safeParseJsonObj(text) {
  try {
    if (typeof text !== 'string' || !text || text.length > MAX_RESPONSE_CHARS) return null;
    const j = JSON.parse(text);
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch {
    return null;
  }
}

// ─────────────────────────── key file & safe 0600 receipt writes (PAʻA pattern) ───────────────────────────
function checkPauseNearKey(keyPath) {
  const pausePath = path.join(path.dirname(path.resolve(keyPath)), 'PAUSE');
  try {
    fs.lstatSync(pausePath);
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return;
    throw new RefuseError('could not check PAUSE file next to key — failing closed');
  }
  throw new RefuseError('a PAUSE file is present next to the key file — live commands are stopped');
}

export function loadPayerKeyFile(keyPath) {
  if (typeof keyPath !== 'string' || !keyPath) {
    throw new RefuseError('--key-file <path to 0600 key file> is required (keys never come from argv or env)');
  }
  checkPauseNearKey(keyPath);
  let st;
  try {
    st = fs.lstatSync(keyPath); // lstat: never follow symlinks
  } catch {
    throw new RefuseError('key file cannot be stat\'ed (missing or unreadable)');
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new RefuseError('key file must be a regular file, never a symlink');
  }
  if ((st.mode & 0o077) !== 0) {
    throw new RefuseError('key file permissions must be 0600 or stricter (group/other bits set — chmod 600)');
  }
  if (st.size > 256) {
    throw new RefuseError('key file is too large to be a hex private key');
  }
  let raw;
  try {
    raw = fs.readFileSync(keyPath, 'utf8');
  } catch {
    throw new RefuseError('key file could not be read');
  }
  // Exact content rule: `0x` + 64 hex OR bare 64 hex, allowing ONE trailing newline (trim only \r\n, nothing else).
  const body = raw.replace(/(\r\n|\n|\r)$/, '');
  if (!/^(?:0x)?[0-9a-fA-F]{64}$/.test(body)) {
    throw new RefuseError('key file must contain exact 0x + 64 hex or 64 hex (at most one trailing newline; content never shown)');
  }
  const keyHex = '0x' + body.replace(/^0x/, '').toLowerCase();
  let account;
  try {
    account = privateKeyToAccount(keyHex); // local secp256k1 math — no network
  } catch {
    throw new RefuseError('private key scalar out of secp256k1 range (nothing signed)');
  }
  registerKeyNeedles(buildKeyNeedles(keyHex));
  return { account };
}

function defaultOutPath(now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  return path.join(DEFAULT_OUT_DIR, `rungc-receipt-${stamp}.json`);
}

function preflightReceiptPath(outPath) {
  const dir = path.dirname(outPath);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); // umask cannot remove owner rwx on 0o700
  } catch {
    throw new RefuseError('--out parent directory cannot be created — refusing to pay without a safe receipt path');
  }
  try {
    const st = fs.lstatSync(outPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new RefuseError('--out exists and is not a regular non-symlink file — refusing');
    }
  } catch (e) {
    if (e instanceof ToolError) throw e;
    if (e && e.code !== 'ENOENT') throw new RefuseError('cannot stat --out path — refusing');
  }
  // Probe ACTUAL writability of parent dir (temp file O_EXCL|O_NOFOLLOW + unlink) — accessSync/mkdirSync(recursive) alone pass on unwritable dirs.
  const probe = path.join(dir, `.rungc-probe-${process.pid}-${randomBytes(6).toString('hex')}.tmp`);
  let pfd = null;
  let probeOk = false;
  try {
    pfd = fs.openSync(probe, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
    fs.writeSync(pfd, Buffer.from('ok', 'utf8'), 0, 2, 0);
    probeOk = true;
  } catch {
    probeOk = false;
  } finally {
    if (pfd !== null) { try { fs.closeSync(pfd); } catch { /* ignore */ } }
    try { fs.unlinkSync(probe); } catch { /* ignore */ }
  }
  if (!probeOk) throw new RefuseError('--out parent directory is not writable — refusing to pay without a writable receipt path');
  return outPath;
}

function atomicWriteJson0600(filePath, obj) {
  const text = JSON.stringify(obj, null, 2) + '\n';
  if (containsKeyNeedle(text)) {
    throw new Error('secret-scrub blocked receipt write');
  }
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) throw new Error('refusing to overwrite symlink or non-regular file');
  } catch (e) {
    if (e && e.code !== 'ENOENT') throw e;
  }
  const tmp = path.join(dir, `.rungc-${process.pid}-${randomBytes(6).toString('hex')}.tmp`);
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(tmp, flags, 0o600);
  try {
    const buf = Buffer.from(text, 'utf8');
    fs.writeSync(fd, buf, 0, buf.length, 0);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, filePath);
    fs.chmodSync(filePath, 0o600);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* best effort */ }
    throw e;
  }
  return filePath;
}

// Single uniform emitter: scrubs stdout + stderr + receipt, never leaks stacks/keys/signatures.
async function emitOutcome({ code, obj, message = '', receiptPath = null, writeReceipt = false }) {
  let out = obj && typeof obj === 'object' ? { ...obj } : { ok: code === 0 };
  let text = JSON.stringify(out, null, 2) + '\n';
  if (containsKeyNeedle(text)) {
    out = { ok: false, status: 'suppressed', message: 'output withheld by secret-scrub — nothing secret printed' };
    text = JSON.stringify(out, null, 2) + '\n';
  }
  if (writeReceipt && receiptPath) {
    try {
      atomicWriteJson0600(receiptPath, out);
    } catch {
      out = { ...out, receipt_write_error: true, receipt_saved: false };
      text = JSON.stringify(out, null, 2) + '\n';
      if (containsKeyNeedle(text)) text = '{"ok":false,"status":"suppressed","receipt_write_error":true,"receipt_saved":false}\n';
      if (out.ok === true) {
        const warn = 'WARNING: receipt file could NOT be written (' + redactPrivateKeyEverywhere(String(receiptPath)).slice(0, 200) + ') — claim_url and tx_hash are in this stdout JSON; save them now and do NOT re-run pay.';
        try { process.stderr.write(warn + '\n'); } catch { /* ignore */ }
      }
    }
  }
  process.stdout.write(text);
  if (message) {
    const safeErr = redactTextAndValues(String(message)).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 800);
    if (!containsKeyNeedle(safeErr)) process.stderr.write(safeErr + '\n');
  }
  return code;
}

// ─────────────────────────── CLI parsing (strict, secret-refusing) ───────────────────────────
const VALUE_FLAGS = Object.freeze({
  '--draft': 'draft',
  '--key-file': 'keyFile',
  '--expected-payer': 'expectedPayer',
  '--base-url': 'baseUrl',
  '--rpc-url': 'rpcUrl',
  '--out': 'out',
  '--timeout-ms': 'timeoutMs',
  '--x402-version': 'x402Version'
});
const BOOL_FLAGS = Object.freeze({
  '--go': 'go',
  '--dry-run': 'dryRun',
  '--allow-local-mock': 'allowLocalMock',
  '--help': 'help'
});
const KEY_SHAPED = /^(?:0x)?[0-9a-fA-F]{64}$/i;

function isSecretFlagName(flag) {
  const f = flag.toLowerCase();
  if (f === '--key-file' || f === '--key-file=') return false;
  if (['--key', '--private-key', '--privatekey', '--pk', '--secret', '--secret-key', '--seed', '--mnemonic',
    '--passphrase', '--password', '--token', '--signer-key', '--payer-key', '--owner-key'].includes(f)) return true;
  // Any --something-key except --key-file
  if (/(?:^|-)(?:private-)?key$/.test(f)) return true;
  return false;
}

export function parseArgs(argv) {
  const args = (argv || []).map(String);
  // Pass 1: global secret-bearing flag & key-shaped hex scan — NEVER echo offending tokens.
  for (let i = 0; i < args.length; i++) {
    const t = args[i];
    const eq = t.indexOf('=');
    const flagPart = t.startsWith('-') ? (eq >= 0 ? t.slice(0, eq) : t) : null;
    if (flagPart && isSecretFlagName(flagPart)) {
      throw new RefuseError('secret-bearing CLI flag refused — private keys are accepted ONLY via --key-file (0600 regular file)');
    }
    const valPart = eq > 0 && t.startsWith('--') ? t.slice(eq + 1) : t;
    if (KEY_SHAPED.test(valPart)) {
      throw new RefuseError('64-hex private-key-shaped value in argv refused — pass keys only by --key-file path');
    }
  }

  const opts = {};
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-h') { opts.help = true; continue; }
    if (!a.startsWith('--')) { positionals.push(a); continue; }
    const eq = a.indexOf('=');
    const flag = eq >= 0 ? a.slice(0, eq) : a;
    if (Object.hasOwn(BOOL_FLAGS, flag)) {
      const key = BOOL_FLAGS[flag];
      if (opts[key] !== undefined) throw new UsageError(`duplicate flag ${flag}`);
      if (eq >= 0) {
        const v = a.slice(eq + 1);
        if (v !== 'true' && v !== '1' && v !== 'false' && v !== '0') throw new UsageError(`${flag} inline value must be true or false`);
        opts[key] = v === 'true' || v === '1';
      } else {
        opts[key] = true;
      }
      continue;
    }
    if (!Object.hasOwn(VALUE_FLAGS, flag)) {
      throw new UsageError(`unknown flag at argument #${i + 1} (use --help for supported flags)`);
    }
    const key = VALUE_FLAGS[flag];
    if (opts[key] !== undefined) throw new UsageError(`duplicate flag ${flag}`);
    let v;
    if (eq >= 0) v = a.slice(eq + 1);
    else {
      v = args[i + 1];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`${flag} needs a value`);
      i += 1;
    }
    if (KEY_SHAPED.test(v)) throw new RefuseError(`${flag} received a private-key-shaped value — keys come only from --key-file`);
    opts[key] = v;
  }

  let command = 'pay';
  if (positionals.length > 0) {
    if (positionals[0] !== 'pay' && positionals[0] !== 'quote') {
      throw new UsageError('first positional must be command `pay` or `quote`');
    }
    command = positionals[0];
  }
  if (positionals.length > 1) {
    if (opts.draft !== undefined) throw new UsageError('pass draft JSON path either positionally or via --draft, not both');
    opts.draft = positionals[1];
  }
  if (positionals.length > 2) throw new UsageError('too many positional arguments');
  return { command, opts };
}

// ─────────────────────────── draft local shape & body (FLAT body, plan:'paid') ───────────────────────────
function cleanLocalName(v, max) {
  const s = String(v ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  // eslint-disable-next-line no-control-regex
  if (!s || s.length > max || /[<>\u0000-\u001f\u007f]/.test(s)) return null;
  return s;
}

export function expectedSlugFor(bodyLike) {
  if (bodyLike.slug !== undefined && bodyLike.slug !== '') return String(bodyLike.slug).trim().toLowerCase();
  return slugify(bodyLike.name);
}

export function loadDraftBody(draftPath) {
  if (!draftPath || typeof draftPath !== 'string') {
    throw new UsageError('missing --draft <path.json> (flat family draft JSON file)');
  }
  let st;
  try {
    st = fs.lstatSync(draftPath);
  } catch {
    throw new UsageError('--draft file does not exist or cannot be stat\'ed');
  }
  if (st.isSymbolicLink() || !st.isFile()) throw new UsageError('--draft must be a regular non-symlink file');
  if (st.size > 128 * 1024) throw new UsageError('--draft file exceeds 128 KB');

  let obj;
  try {
    obj = JSON.parse(fs.readFileSync(draftPath, 'utf8'));
  } catch {
    throw new UsageError('--draft file is not valid JSON');
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new UsageError('--draft JSON must be an object');
  }
  if (Object.hasOwn(obj, 'draft')) {
    throw new UsageError('server expects a FLAT body (name, slug, lang, agents at top level), NOT nested under `draft`');
  }

  const cleanName = cleanLocalName(obj.name, 40);
  if (!cleanName || cleanName.length < 2) {
    throw new UsageError('draft.name must be 2–40 characters, no angle brackets');
  }
  const slug = expectedSlugFor(obj);
  if (!SLUG_RE.test(slug) || slug.includes('--') || slug.length < 2 || slug.length > 32) {
    throw new UsageError('draft.slug must be 2–32 chars a-z 0-9 single hyphens (for non-Latin names pass an explicit ASCII slug)');
  }
  if (slugBlocked(slug)) {
    throw new UsageError('draft.slug is reserved or blocked by the server slug rules');
  }
  // Lang is passed THROUGH — never restricted to en/th in this client (Lane A adds zh concurrently).
  if (obj.lang !== undefined && (typeof obj.lang !== 'string' || !/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/.test(obj.lang))) {
    throw new UsageError('draft.lang must be a language tag string (e.g. "en", "th", "zh") — server validates support');
  }
  if (!Array.isArray(obj.agents) || obj.agents.length < 1 || obj.agents.length > 5) {
    throw new UsageError('draft.agents must be an array of 1 to 5 agents');
  }
  for (let i = 0; i < obj.agents.length; i++) {
    const a = obj.agents[i];
    if (!a || typeof a !== 'object' || Array.isArray(a)) throw new UsageError(`draft.agents[${i}] must be an object`);
    if (!cleanLocalName(a.name, 24)) throw new UsageError(`draft.agents[${i}].name must be 1–24 chars, no angle brackets`);
    if (a.role !== undefined && typeof a.role !== 'string') throw new UsageError(`draft.agents[${i}].role must be a string if present`);
    if (a.home !== undefined && typeof a.home !== 'string') throw new UsageError(`draft.agents[${i}].home must be a string if present`);
  }
  if (obj.steward !== undefined && obj.steward !== null && String(obj.steward).trim() !== '') {
    if (!cleanLocalName(obj.steward, 24)) throw new UsageError('draft.steward must be ≤24 chars, no angle brackets');
  }
  let cleanValues = '';
  if (obj.values !== undefined && obj.values !== null) {
    if (typeof obj.values !== 'string') throw new UsageError('draft.values, if present, must be a string');
    cleanValues = obj.values.replace(/\u0000/g, '').slice(0, 2000);
  }
  registerValueNeedles(cleanValues);

  if (obj.owner_pub !== undefined) {
    if (typeof obj.owner_pub !== 'string' || !parseEd25519Pub(obj.owner_pub)) {
      throw new UsageError('draft.owner_pub must be "ed25519:<base64url of 32-byte key>" or omitted');
    }
  }

  // Server reads `body.plan === 'paid'` and `validateDraft(body)` FLAT (agent-door.mjs lines 223–251).
  // Values law (src/agent-docs.mjs / kit-glue.mjs): NEVER send `values` in the HTTP POST body.
  // Stripping values from HTTP body leaves `pubDraft` and `computeDraftHash(pubDraft)` IDENTICAL on server
  // (agent-door.mjs lines 227–229 delete values before hashing; shared.mjs canonicalDraftCore excludes values).
  // On claim-link success we append `#v=` + encodeURIComponent(cleanValues) locally (claim.js initialValuesFromHash).
  const httpBody = { ...obj, plan: 'paid' };
  delete httpBody.values;
  const bodyText = JSON.stringify(httpBody);
  if (Buffer.byteLength(bodyText, 'utf8') > 32 * 1024) {
    throw new UsageError('serialized draft body exceeds server 32 KB limit');
  }

  const warnings = [];
  if (obj.owner_pub && cleanValues) {
    warnings.push('owner_pub mode returns status born with NO claim_url: values cannot be delivered via #v= and are never stored by the server. Seal them yourself in the family encrypted capsule, or omit owner_pub for browser-claim mode.');
  }

  return { httpBody, bodyText, slug, cleanValues, hasValues: Boolean(cleanValues), hasOwnerPub: Boolean(obj.owner_pub), warnings };
}

async function localDraftHashIfExact(httpBody) {
  // Only compute when the shared server helper itself accepts the draft (guarantees byte-identical canonicalDraftCore).
  // For `zh` before local shared.mjs knows zh, server still enforces hold.draftHash at agent-door.mjs line 377 pre-settle.
  try {
    const v = validateDraft(httpBody);
    if (v.ok) return await computeDraftHash(v.draft); // values already absent from httpBody
  } catch { /* ignore */ }
  return null;
}

// ─────────────────────────── URL & RPC allowlists ───────────────────────────
export function validateBaseUrl(raw, allowLocalMock) {
  let u;
  try {
    u = new URL(String(raw || DEFAULT_BASE_URL));
  } catch {
    throw new RefuseError('--base-url is not a valid URL');
  }
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) {
    throw new RefuseError('--base-url must be an origin URL only (no credentials, query, hash or path prefix)');
  }
  if (u.origin === DEFAULT_BASE_URL) return DEFAULT_BASE_URL;
  if (allowLocalMock && u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
    return u.origin;
  }
  throw new RefuseError('base-url not allowed: live/quote flow permits only https://myagentfamily.com (loopback http://127.0.0.1:<port> or http://localhost:<port> requires --allow-local-mock)');
}

export function validateRpcUrls(opts, baseUrl) {
  const allowLocalMock = Boolean(opts.allowLocalMock);
  if (opts.rpcUrl !== undefined && !allowLocalMock) {
    throw new RefuseError('--rpc-url override is allowed ONLY together with --allow-local-mock');
  }
  if (opts.rpcUrl !== undefined) {
    const list = String(opts.rpcUrl).split(',').map((s) => s.trim()).filter(Boolean);
    if (!list.length) throw new UsageError('--rpc-url must name at least one loopback mock RPC URL');
    for (const item of list) {
      let u;
      try { u = new URL(item); } catch { throw new RefuseError('invalid --rpc-url'); }
      if (u.username || u.password || u.search || u.hash || u.protocol !== 'http:' || (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost')) {
        throw new RefuseError('--rpc-url override must be loopback http://127.0.0.1:<port> or http://localhost:<port>');
      }
    }
    return list;
  }
  if (allowLocalMock && baseUrl !== DEFAULT_BASE_URL) return [baseUrl]; // combined local mock serves JSON-RPC on its own origin
  return [...DEFAULT_RPC_URLS];
}

export function assertMainnetUnlock(env, goFlag) {
  const e = env || {};
  return e.OHANA_MAINNET === '1' && e.OHANA_LIVE_YES === LIVE_YES_VALUE && goFlag === true;
}

// ─────────────────────────── 402 requirement pin checks ───────────────────────────
export function assertMainnetRequirementPins(req, { useV2, expectedSlug, body402 }) {
  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    throw new RefuseError('402 payment requirement is missing or malformed');
  }
  if (req.scheme !== 'exact') throw new RefuseError('402 requirement scheme is not "exact"');
  const expectedNetwork = useV2 ? NETWORK_V2 : NETWORK_V1;
  if (req.network !== expectedNetwork) {
    throw new RefuseError(`402 requirement network pin mismatch — expected Base chainId 8453 (${expectedNetwork})`);
  }
  for (const k of ['chainId', 'chain_id']) {
    if (req[k] !== undefined && req[k] !== null && req[k] !== '') {
      if (Number(req[k]) !== BASE_MAINNET_CHAIN_ID) {
        throw new RefuseError('402 requirement explicit chain id pin mismatch — expected 8453');
      }
    }
  }
  if (typeof req.asset !== 'string' || req.asset.toLowerCase() !== BASE_USDC.toLowerCase()) {
    throw new RefuseError('402 requirement asset pin mismatch — expected Base USDC');
  }
  if (typeof req.payTo !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(req.payTo) || req.payTo.toLowerCase() !== PAY_TO.toLowerCase()) {
    throw new RefuseError('402 requirement payTo pin mismatch — expected osoartist.eth');
  }
  const hasMax = req.maxAmountRequired !== undefined && req.maxAmountRequired !== null;
  const hasAmt = req.amount !== undefined && req.amount !== null;
  if (!hasMax && !hasAmt) throw new RefuseError('402 requirement is missing both amount and maxAmountRequired');
  // Exact 12 USDC ONLY — never "≥ min", never overpay by even 1 atomic unit.
  if (hasMax && String(req.maxAmountRequired) !== PRICE_UNITS) {
    throw new RefuseError('402 maxAmountRequired is not exact 12000000 (12 USDC) — refusing');
  }
  if (hasAmt && String(req.amount) !== PRICE_UNITS) {
    throw new RefuseError('402 amount is not exact 12000000 (12 USDC) — refusing');
  }
  if (req.maxTimeoutSeconds !== undefined && req.maxTimeoutSeconds !== null) {
    const t = Number(req.maxTimeoutSeconds);
    if (!Number.isFinite(t) || t < 30 || t > 600) {
      throw new RefuseError('402 maxTimeoutSeconds outside 30..600s safety window');
    }
  }
  const extra = req.extra;
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) {
    throw new RefuseError('402 requirement extra missing or malformed');
  }
  if (extra.name !== undefined && extra.name !== EIP712_NAME) {
    throw new RefuseError('402 EIP-712 domain name extra.name mismatch — expected USD Coin');
  }
  if (extra.version !== undefined && String(extra.version) !== EIP712_VERSION) {
    throw new RefuseError('402 EIP-712 domain version extra.version mismatch — expected 2');
  }
  const bodyHold = body402 && body402.extra && typeof body402.extra === 'object' ? body402.extra.hold : null;
  const hold = (extra.hold && typeof extra.hold === 'object' && !Array.isArray(extra.hold)) ? extra.hold
    : (bodyHold && typeof bodyHold === 'object' && !Array.isArray(bodyHold) ? bodyHold : null);
  if (!hold) throw new RefuseError('402 response is missing extra.hold — refusing to pay without a server hold');
  if (hold.slug !== expectedSlug) throw new RefuseError('402 extra.hold.slug does not match the draft slug');
  if (hold.expires_in !== undefined && hold.expires_in !== null) {
    const ex = Number(hold.expires_in);
    if (!Number.isFinite(ex) || ex <= 0 || ex > 3600) throw new RefuseError('402 extra.hold.expires_in out of range');
  }
  if (hold.bind !== undefined && hold.bind !== null && hold.bind !== '') {
    if (typeof hold.bind !== 'string' || !/^[0-9a-fA-F]{64}$/.test(hold.bind)) {
      throw new RefuseError('402 extra.hold.bind is not a 32-byte sha256 hex string');
    }
  }
  return hold;
}

// ─────────────────────────── HTTP + JSON-RPC helpers (redirect:'manual', hard timeout) ───────────────────────────
async function fetchWithHardTimeout(url, init, timeoutMs, maxChars = MAX_RESPONSE_CHARS) {
  const controller = new AbortController();
  let timer = null;
  let timedOut = false;
  try {
    const result = await Promise.race([
      (async () => {
        const combinedSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]);
        const res = await fetch(url, { ...init, redirect: 'manual', signal: combinedSignal });
        const text = await res.text();
        if (text.length > maxChars) return { okTransport: false, timedOut: false, reason: 'response_too_large', status: res.status };
        return { okTransport: true, status: res.status, headers: res.headers, text };
      })(),
      new Promise((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          try { controller.abort(); } catch { /* ignore */ }
          resolve({ okTransport: false, timedOut: true, reason: 'timeout' });
        }, timeoutMs);
      })
    ]);
    return result;
  } catch (e) {
    const isTimeout = timedOut || (e && (e.name === 'TimeoutError' || e.name === 'AbortError'));
    return { okTransport: false, timedOut: Boolean(isTimeout), reason: isTimeout ? 'timeout' : 'network_error' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function formatUsdc(balanceBig) {
  const s = balanceBig.toString().padStart(7, '0');
  const whole = s.slice(0, -6);
  const frac = s.slice(-6).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

async function readUsdcBalance(rpcUrls, payerAddress, timeoutMs = RPC_TIMEOUT_MS) {
  const data = BALANCE_OF_SELECTOR + payerAddress.slice(2).toLowerCase().padStart(64, '0');
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'eth_call',
    params: [{ to: BASE_USDC, data }, 'latest']
  });
  // Try each RPC in order: succeed on at least ONE valid answer; if all fail → caller refuses before signing.
  for (const rpcUrl of rpcUrls.slice(0, 2)) {
    const r = await fetchWithHardTimeout(
      rpcUrl,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
        body
      },
      timeoutMs,
      64 * 1024
    );
    if (!r.okTransport || r.status !== 200) continue;
    const j = safeParseJsonObj(r.text);
    if (!j || j.error || typeof j.result !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(j.result)) continue;
    return { ok: true, balance: BigInt(j.result) };
  }
  return { ok: false };
}

function extractTxHash(bodyJson, settlementJson) {
  const candidates = [
    bodyJson && bodyJson.receipt && bodyJson.receipt.tx,
    bodyJson && bodyJson.receipt && bodyJson.receipt.txHash,
    bodyJson && bodyJson.tx,
    bodyJson && bodyJson.txHash,
    settlementJson && settlementJson.transaction
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && /^0x[0-9a-fA-F]{64}$/.test(c)) return c;
  }
  return null;
}

function cleanClaimUrlWithValues(rawClaimUrl, cleanValues) {
  if (typeof rawClaimUrl !== 'string' || !rawClaimUrl) return null;
  let claimUrl = redactTextAndValues(rawClaimUrl.trim());
  // Server appends #v= when values arrived in POST body (agent-door.mjs line 485); since our client keeps
  // values OUT of POST body, server returns bare claim URL and we append #v= locally (never double-append).
  if (cleanValues && !claimUrl.includes('#')) {
    claimUrl += '#v=' + encodeURIComponent(cleanValues);
  }
  return claimUrl;
}

// ─────────────────────────── main flow ───────────────────────────
export async function runMain(argv = process.argv.slice(2), env = process.env) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    const code = e instanceof ToolError ? e.exit : 2;
    const msg = e instanceof ToolError ? e.message : 'invalid CLI arguments';
    return emitOutcome({
      code,
      obj: { ok: false, status: code === 2 ? 'usage_error' : 'refused', exit_code: code, message: msg },
      message: msg
    });
  }
  const { command, opts } = parsed;
  if (opts.help) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  const explicitOut = typeof opts.out === 'string' && opts.out.length > 0;
  const receiptPath = explicitOut ? path.resolve(opts.out) : defaultOutPath();

  let draftInfo;
  try {
    if (!opts.draft) throw new UsageError('missing --draft <path.json>');
    draftInfo = loadDraftBody(opts.draft);
  } catch (e) {
    const code = e instanceof ToolError ? e.exit : 2;
    const msg = e instanceof ToolError ? e.message : 'draft validation failed';
    return emitOutcome({
      code,
      obj: { ok: false, status: code === 2 ? 'usage_error' : 'refused', exit_code: code, message: msg },
      message: msg
    });
  }

  try {
    const allowLocalMock = Boolean(opts.allowLocalMock);
    const baseUrl = validateBaseUrl(opts.baseUrl || DEFAULT_BASE_URL, allowLocalMock);
    validateRpcUrls(opts, baseUrl); // validates --rpc-url allowlist before anything runs

    if (!allowLocalMock && (opts.timeoutMs !== undefined || env.OHANA_RUNGC_TIMEOUT_MS !== undefined)) {
      throw new RefuseError('--timeout-ms / OHANA_RUNGC_TIMEOUT_MS is allowed ONLY together with --allow-local-mock');
    }
    let paidTimeoutMs = PAID_POST_TIMEOUT_MS;
    if (allowLocalMock && (opts.timeoutMs !== undefined || env.OHANA_RUNGC_TIMEOUT_MS !== undefined)) {
      const rawT = opts.timeoutMs !== undefined ? opts.timeoutMs : env.OHANA_RUNGC_TIMEOUT_MS;
      if (!/^\d+$/.test(String(rawT))) throw new UsageError('--timeout-ms must be an integer millisecond count');
      paidTimeoutMs = Number(rawT);
      if (!Number.isSafeInteger(paidTimeoutMs) || paidTimeoutMs < 50 || paidTimeoutMs > 120_000) {
        throw new UsageError('--timeout-ms must be between 50 and 120000 ms (when --allow-local-mock)');
      }
    }

    const requestedX402Version = opts.x402Version === undefined ? 2 : Number(opts.x402Version);
    if (requestedX402Version !== 1 && requestedX402Version !== 2) {
      throw new UsageError('--x402-version must be 2 (default, PAYMENT-SIGNATURE) or 1 (X-PAYMENT)');
    }
    const preferV2 = requestedX402Version === 2;

    // Gate check: strict --go AND OHANA_MAINNET=1 AND OHANA_LIVE_YES=I_UNDERSTAND_MAINNET_SPEND (LIVE=1 NEVER substitutes).
    const liveUnlocked = command === 'pay' && !opts.dryRun && assertMainnetUnlock(env, opts.go === true);
    const isLive = command !== 'quote' && liveUnlocked;

    if (!isLive) {
      // DRY-RUN ONLY: local validation + exact plan; ZERO network, ZERO signatures, no default key file touched.
      let payer = null;
      let expectedPayerMatch = null;
      if (opts.keyFile) {
        const { account } = loadPayerKeyFile(opts.keyFile); // derives address locally only — NO signTypedData
        payer = account.address;
        if (opts.expectedPayer) {
          expectedPayerMatch = /^0x[0-9a-fA-F]{40}$/.test(opts.expectedPayer) &&
            payer.toLowerCase() === opts.expectedPayer.toLowerCase();
        }
      }
      const missing = [];
      if (opts.go !== true) missing.push('--go');
      if (opts.dryRun) missing.push('remove --dry-run');
      if (command !== 'pay') missing.push('use `pay` instead of `quote`');
      if (env.OHANA_MAINNET !== '1') missing.push('OHANA_MAINNET=1');
      if (env.OHANA_LIVE_YES !== LIVE_YES_VALUE) missing.push('OHANA_LIVE_YES=' + LIVE_YES_VALUE);
      const obj = {
        ok: true,
        mode: 'dry-run',
        command,
        rung: 'C',
        base_url: baseUrl,
        slug: draftInfo.slug,
        payer,
        expected_payer_match: expectedPayerMatch,
        plan: {
          pay_to: PAY_TO,
          pay_to_label: 'osoartist.eth',
          asset: BASE_USDC,
          chain_id: BASE_MAINNET_CHAIN_ID,
          network: preferV2 ? NETWORK_V2 : NETWORK_V1,
          scheme: 'exact',
          amount_usdc: PRICE_USDC,
          amount_units: PRICE_UNITS,
          period: 'once',
          x402_version: requestedX402Version,
          header_name: preferV2 ? 'PAYMENT-SIGNATURE' : 'X-PAYMENT',
          eip712: { name: EIP712_NAME, version: EIP712_VERSION }
        },
        has_owner_pub: draftInfo.hasOwnerPub,
        has_values: draftInfo.hasValues,
        values_sent_over_http: false,
        missing_live_gates: missing,
        warnings: draftInfo.warnings,
        note: 'Dry-run only: 0 network requests, 0 EIP-3009 signatures. Live pay needs `pay --go` + OHANA_MAINNET=1 + OHANA_LIVE_YES=I_UNDERSTAND_MAINNET_SPEND.',
        credit: CREDIT_LINE
      };
      return await emitOutcome({ code: 0, obj, writeReceipt: explicitOut, receiptPath });
    }

    // ── LIVE mainnet pay path (all three gates verified above) ──
    try {
      preflightReceiptPath(receiptPath);
    } catch (e) {
      const code = e instanceof ToolError ? e.exit : 3;
      const msg = e instanceof ToolError ? e.message : '--out receipt preflight failed — refusing before payment';
      const obj = { ok: false, status: 'refused', exit_code: code, code: 'out_path_preflight_refusal', message: msg, slug: draftInfo.slug, tx_hash: null, private_bearer_link: false, next_step: 'No payment was made. Fix --out path/directory permissions and run again manually.' };
      return await emitOutcome({ code, obj, message: msg, writeReceipt: false });
    }

    if (!opts.expectedPayer || !/^0x[0-9a-fA-F]{40}$/.test(opts.expectedPayer)) {
      throw new RefuseError('--expected-payer <0x address> is required for live pay — nothing signed, nothing sent');
    }
    if (!opts.keyFile) {
      throw new RefuseError('--key-file <0600 path> is required for live pay — nothing signed, nothing sent');
    }

    const rpcUrls = validateRpcUrls(opts, baseUrl);

    // 0) Load key (0600 non-symlink strict content) + expected-payer match BEFORE any network or signature.
    const { account } = loadPayerKeyFile(opts.keyFile);
    if (account.address.toLowerCase() !== opts.expectedPayer.toLowerCase()) {
      throw new RefuseError('derived key address does not equal --expected-payer — nothing signed, nothing sent');
    }

    // 1) Unpaid 402 POST (sent ONCE; never auto-retried).
    const first = await fetchWithHardTimeout(
      baseUrl + '/api/v1/families',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
        body: draftInfo.bodyText
      },
      UNPAID_POST_TIMEOUT_MS
    );
    if (!first.okTransport) {
      const obj = {
        ok: false,
        status: 'unpaid_request_failed',
        stage: 'unpaid_402',
        exit_code: 2,
        slug: draftInfo.slug,
        payer: account.address,
        tx_hash: null,
        message: 'Unpaid first POST did not complete — nothing signed, no payment header sent. Check connectivity and re-run once manually.',
        private_bearer_link: false
      };
      return await emitOutcome({ code: 2, obj, message: obj.message, receiptPath, writeReceipt: true });
    }

    const body402 = safeParseJsonObj(first.text);
    if (first.status !== 402) {
      const is409 = first.status === 409;
      const code = is409 ? 4 : 2;
      const obj = {
        ok: false,
        status: is409 ? 'conflict' : 'initial_refused',
        http_status: first.status,
        exit_code: code,
        code: sanitizeServerCode(body402 && (body402.error ?? body402.code)),
        message: sanitizeServerMessage(
          body402 && body402.message,
          is409
            ? 'Slug is taken, held or blocked — nothing signed. Pick another slug or open an existing claim.'
            : 'First unpaid POST did not return HTTP 402 — nothing signed and no payment header was sent.'
        ),
        retryable: Boolean(body402 && body402.retryable === true),
        slug: draftInfo.slug,
        payer: account.address,
        tx_hash: null,
        private_bearer_link: false,
        next_step: is409
          ? 'HTTP 409 slug/hold conflict — check any existing claim link for this slug or choose a new slug; never pay over a conflict.'
          : 'Fix draft / rate-limit / pause cause before a fresh run. No signature was made on this run.'
      };
      return await emitOutcome({ code, obj, message: obj.message, receiptPath, writeReceipt: true });
    }

    // 2–4) Verify pins → balanceOf ≥ 12 USDC → sign EIP-3009. Any refusal here = ZERO paid POST.
    let paymentHeader = null; // { headerName, headerValue, useV2Effective } — never serialized to stdout/receipt/stderr
    let useV2Effective = false;
    let activeHeaderName = '';
    try {
      let req = null;
      const prHeader = first.headers.get('payment-required');
      if (preferV2) {
        if (prHeader !== null && prHeader !== undefined) {
          if (String(prHeader).length > MAX_HEADER_CHARS) {
            throw new RefuseError('PAYMENT-REQUIRED header exceeds 64 KB size cap — refusing before decode/signing');
          }
          const prObj = fromBase64JsonSafe(prHeader, MAX_HEADER_CHARS);
          if (!prObj) throw new RefuseError('PAYMENT-REQUIRED header is not valid base64-encoded JSON');
          if (prObj.x402Version !== undefined && prObj.x402Version !== 2) {
            throw new RefuseError('PAYMENT-REQUIRED header x402Version is not 2');
          }
          if (!Array.isArray(prObj.accepts) || !prObj.accepts[0]) {
            throw new RefuseError('PAYMENT-REQUIRED header has no accepts[0] payment requirement');
          }
          req = prObj.accepts[0];
          useV2Effective = true;
          activeHeaderName = 'PAYMENT-SIGNATURE';
        } else {
          // Server omitted v2 header but offered v1 body accepts — use v1 X-PAYMENT (still NEVER both headers).
          req = body402 && Array.isArray(body402.accepts) ? body402.accepts[0] : null;
          if (!req) throw new RefuseError('402 response has neither PAYMENT-REQUIRED header nor body.accepts[0]');
          useV2Effective = false;
          activeHeaderName = 'X-PAYMENT';
        }
      } else {
        req = body402 && Array.isArray(body402.accepts) ? body402.accepts[0] : null;
        if (!req) throw new RefuseError('402 response body has no accepts[0] for X-PAYMENT v1');
        useV2Effective = false;
        activeHeaderName = 'X-PAYMENT';
      }

      const hold = assertMainnetRequirementPins(req, {
        useV2: useV2Effective,
        expectedSlug: draftInfo.slug,
        body402
      });

      if (hold.bind && typeof hold.bind === 'string') {
        const localHash = await localDraftHashIfExact(draftInfo.httpBody);
        if (localHash && hold.bind.toLowerCase() !== localHash.toLowerCase()) {
          throw new RefuseError('402 extra.hold.bind does not match local computeDraftHash — refusing');
        }
      }

      // balanceOf on Base BEFORE signing (payer needs USDC, not Base ETH — facilitator pays gas).
      const bal = await readUsdcBalance(rpcUrls, account.address, Math.min(RPC_TIMEOUT_MS, Math.max(paidTimeoutMs, 1000)));
      if (!bal.ok) {
        throw new RefuseError('could not read USDC balanceOf on Base from RPC endpoints — nothing signed, nothing sent');
      }
      if (bal.balance < BigInt(PRICE_UNITS)) {
        throw new RefuseError('Not enough USDC on Base — nothing signed, nothing sent', {
          balanceUsdc: formatUsdc(bal.balance)
        });
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const authorization = {
        from: account.address,
        to: PAY_TO,
        value: PRICE_UNITS,
        validAfter: String(nowSec - 30), // <= nowSec (pay.mjs:325-328) and tolerant to clock skew
        validBefore: String(nowSec + 300), // nowSec+10 < vb <= nowSec+600 (pay.mjs:321-324); matches maxTimeoutSeconds 300
        nonce: '0x' + randomBytes(32).toString('hex') // pay.mjs:295 /^0x[0-9a-fA-F]{64}$/ + KV single-use (pay.mjs:331-340)
      };
      const signature = await account.signTypedData({
        domain: {
          name: EIP712_NAME,
          version: EIP712_VERSION,
          chainId: BASE_MAINNET_CHAIN_ID,
          verifyingContract: BASE_USDC
        },
        types: { TransferWithAuthorization: TRANSFER_WITH_AUTH_TYPES },
        primaryType: 'TransferWithAuthorization',
        message: {
          from: authorization.from,
          to: authorization.to,
          value: BigInt(authorization.value),
          validAfter: BigInt(authorization.validAfter),
          validBefore: BigInt(authorization.validBefore),
          nonce: authorization.nonce
        }
      });
      if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
        throw new RefuseError('EIP-3009 signature did not match expected 65-byte hex shape — nothing sent');
      }
      // Exact paymentPayload envelope server rebuilds in pay.mjs lines 345-350.
      const paymentPayload = {
        x402Version: useV2Effective ? 2 : 1,
        scheme: 'exact',
        network: useV2Effective ? NETWORK_V2 : NETWORK_V1,
        payload: { signature, authorization }
      };
      paymentHeader = {
        headerName: activeHeaderName,
        headerValue: Buffer.from(JSON.stringify(paymentPayload), 'utf8').toString('base64'),
        useV2Effective
      };
      const sigBare = signature.slice(2);
      const b64Hdr = paymentHeader.headerValue;
      registerSecretTextNeedles([
        signature, sigBare, sigBare.toLowerCase(), sigBare.toUpperCase(),
        '0x' + sigBare.toUpperCase(),
        b64Hdr, b64Hdr.replace(/=+$/, ''),
        b64Hdr.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
      ]);
    } catch (e) {
      paymentHeader = null; // ensure nothing is retained past refusal
      const exitCode = e instanceof ToolError ? e.exit : 3;
      const msg = e instanceof ToolError ? e.message : 'pre-broadcast safety check failed — nothing signed/sent';
      const obj = {
        ok: false,
        status: 'refused',
        stage: 'pre_broadcast',
        exit_code: exitCode,
        code: e instanceof RefuseError ? 'pin_or_safety_refusal' : 'usage_error',
        message: sanitizeServerMessage(msg, 'pre-broadcast refusal'),
        ...(e && e.balanceUsdc ? { balance_usdc: e.balanceUsdc } : {}),
        slug: draftInfo.slug,
        payer: account.address,
        tx_hash: null,
        retryable: false,
        private_bearer_link: false,
        next_step: 'Refused BEFORE paid POST (0 payment headers sent). Fix the cause and run again manually — never auto-loops.'
      };
      return await emitOutcome({ code: exitCode, obj, message: obj.message, receiptPath, writeReceipt: true });
    }

    // 5) PAID POST — EXACTLY ONCE. Never retry on timeout, network error, 5xx or non-JSON.
    // Send ONE payment header only (either X-PAYMENT or PAYMENT-SIGNATURE — never both; server 400 PAYMENT_HEADER_CONFLICT otherwise).
    const paidHeaders = paymentHeader.headerName === 'PAYMENT-SIGNATURE'
      ? { 'content-type': 'application/json', accept: 'application/json', 'User-Agent': 'Mozilla/5.0', 'PAYMENT-SIGNATURE': paymentHeader.headerValue }
      : { 'content-type': 'application/json', accept: 'application/json', 'User-Agent': 'Mozilla/5.0', 'X-PAYMENT': paymentHeader.headerValue };
    const x402VersionUsed = paymentHeader.useV2Effective ? 2 : 1;
    const headerUsedName = paymentHeader.headerName;
    paymentHeader = null; // drop reference; only paidHeaders holds value and paidHeaders is never printed

    try {
      const second = await fetchWithHardTimeout(
        baseUrl + '/api/v1/families',
        { method: 'POST', headers: paidHeaders, body: draftInfo.bodyText },
        paidTimeoutMs
      );

      const settlementJson = second.okTransport
        ? fromBase64JsonSafe(second.headers.get('x-payment-response') || second.headers.get('payment-response'), MAX_HEADER_CHARS)
        : null;
      const respJson = second.okTransport ? safeParseJsonObj(second.text) : null;
      const txHash = extractTxHash(respJson, settlementJson);
      const basescanTxUrl = txHash ? `https://basescan.org/tx/${txHash}` : null;

      if (second.okTransport && second.status === 201 && respJson && respJson.ok === true && (respJson.status === 'born' || Boolean(respJson.claim_url))) {
        const claimUrl = cleanClaimUrlWithValues(respJson.claim_url || null, draftInfo.cleanValues);
        const obj = {
          ok: true,
          rung: 'C',
          slug: typeof respJson.slug === 'string' && respJson.slug ? respJson.slug : draftInfo.slug,
          status: typeof respJson.status === 'string' ? respJson.status : null,
          tx_hash: txHash,
          basescan_url: basescanTxUrl,
          family_url: typeof respJson.family_url === 'string' && respJson.family_url ? redactTextAndValues(respJson.family_url) : null,
          claim_url: claimUrl,
          expires_in: respJson.expires_in || null,
          private_bearer_link: Boolean(claimUrl),
          mode: 'live',
          x402_version_used: x402VersionUsed,
          header_name: headerUsedName,
          payer: account.address,
          amount_usdc: PRICE_USDC,
          ...(draftInfo.warnings.length ? { warnings: draftInfo.warnings } : {}),
          next_step: claimUrl
            ? 'PRIVATE BEARER LINK: deliver claim_url privately to Shaka (never post publicly or in logs). He opens it once within 24h in his own browser to make keys locally and claim.'
            : 'Family is born with owner_pub bound — owner private key stays in its keystore; verify family_url.',
          credit: CREDIT_LINE
        };
        return await emitOutcome({ code: 0, obj, message: '', receiptPath, writeReceipt: true });
      }

      // Server explicitly refused with parsed JSON on 402 / 400 / 409 → definitive refusal (not unverified).
      // settle_unknown / unverified_onchain keep the nonce & hold and money may be moving/settled → fall through to UNVERIFIED exit 5.
      const paidErrCodeRaw = String((respJson && (respJson.error ?? respJson.code)) || '');
      if (second.okTransport && respJson && (second.status === 402 || second.status === 400 || second.status === 409) && !['settle_unknown', 'unverified_onchain'].includes(paidErrCodeRaw)) {
        const is409 = second.status === 409;
        const code = is409 ? 4 : 3;
        const errCode = sanitizeServerCode(respJson.error ?? respJson.code);
        let nextStep;
        if (errCode === 'claim_already_created') {
          nextStep = 'Payment for this family ALREADY completed earlier and a claim is waiting — open your ORIGINAL claim link (check private records) or contact support with tx_hash. Do NOT pay again.';
        } else if (is409 && txHash) {
          nextStep = `PAYMENT SETTLED ON-CHAIN (receipt tx_hash attached: ${txHash}) but server returned 409 — DO NOT PAY AGAIN. Open BaseScan ${basescanTxUrl} and contact the operator with tx_hash to recover the family/claim; never send a fresh payment.`;
        } else if (is409) {
          nextStep = 'HTTP 409 hold/slug conflict — do NOT pay again. Check for an original claim link and check BaseScan for this payer before any further action.';
        } else if (respJson.retryable === true) {
          nextStep = 'FIRST check BaseScan for any 12 USDC transfer from this payer to osoartist (0x25965899...) in the last 15 min — if ANY transfer exists, DO NOT pay again. Server returned retryable:true (refusal/release of hold per agent-door.mjs:414-419); if no USDC transfer exists after ~5 min and payer balance is unchanged, fix the stated cause and make ONE fresh manual run (fresh 402 hold + fresh random nonce). This tool NEVER auto-retries.';
        } else {
          nextStep = 'Server refused payment (retryable:false). Do NOT pay again blind — inspect code/message and BaseScan first. If error is settle_unknown or unverified_onchain check BaseScan before any new payment.';
        }
        const obj = {
          ok: false,
          status: 'refused',
          http_status: second.status,
          exit_code: code,
          code: errCode,
          message: sanitizeServerMessage(respJson.message, 'Payment refused by server.'),
          retryable: respJson.retryable === true,
          slug: draftInfo.slug,
          payer: account.address,
          tx_hash: txHash,
          basescan_url: basescanTxUrl,
          private_bearer_link: false,
          x402_version_used: x402VersionUsed,
          next_step: nextStep
        };
        return await emitOutcome({ code, obj, message: obj.message, receiptPath, writeReceipt: true });
      }

      // Everything else AFTER paid POST was sent (timeout, network drop, 3xx, 5xx, non-JSON, odd body) → UNVERIFIED exit 5.
      const unverifiedObj = {
        ok: false,
        status: 'unverified',
        exit_code: 5,
        slug: draftInfo.slug,
        payer: account.address,
        tx_hash: txHash,
        next_step: UNVERIFIED_NEXT_STEP,
        basescan_url: basescanTxUrl || `https://basescan.org/address/${account.address}`,
        http_status: second.okTransport ? second.status : null,
        transport_error: second.okTransport ? null : second.reason,
        code: sanitizeServerCode(respJson && respJson.error),
        private_bearer_link: false,
        x402_version_used: x402VersionUsed,
        header_name: headerUsedName
      };
      return await emitOutcome({ code: 5, obj: unverifiedObj, message: UNVERIFIED_NEXT_STEP, receiptPath, writeReceipt: true });
    } catch {
      // Last-resort guard: once paid POST may have been dispatched, NEVER return anything except exit 5 unverified.
      const obj = {
        ok: false,
        status: 'unverified',
        exit_code: 5,
        slug: draftInfo.slug,
        payer: account.address,
        tx_hash: null,
        next_step: UNVERIFIED_NEXT_STEP,
        basescan_url: `https://basescan.org/address/${account.address}`,
        private_bearer_link: false
      };
      return await emitOutcome({ code: 5, obj, message: UNVERIFIED_NEXT_STEP, receiptPath, writeReceipt: true });
    }
  } catch (e) {
    // Pre-network live refusals (base-url / --rpc-url / --timeout-ms / missing expected-payer / key / expected-payer mismatch).
    const code = e instanceof ToolError ? e.exit : 3;
    const msg = e instanceof ToolError ? e.message : 'pre-broadcast check failed — nothing signed, nothing sent';
    const isLiveAttempt = command === 'pay' && !opts.dryRun && assertMainnetUnlock(env, opts.go === true);
    const wantReceipt = isLiveAttempt && explicitOut; // only touch disk on early refusal when operator named --out
    const obj = {
      ok: false,
      status: 'refused',
      exit_code: code,
      code: e instanceof RefuseError ? 'safety_refusal' : 'usage_or_refusal',
      message: sanitizeServerMessage(msg, 'refused'),
      ...(e && e.balanceUsdc ? { balance_usdc: e.balanceUsdc } : {}),
      slug: draftInfo.slug,
      tx_hash: null,
      private_bearer_link: false
    };
    return emitOutcome({ code, obj, message: obj.message, receiptPath, writeReceipt: wantReceipt });
  }
}

const HELP_TEXT = `mainnet-agent-birth.mjs — agent-first Base MAINNET x402 Rung C birth ($12 USDC once to osoartist.eth)
SPDX-License-Identifier: GPL-3.0-or-later · ${CREDIT_LINE}

Usage:
  node scripts/mainnet-agent-birth.mjs quote --draft family.json [--key-file payer.key] [--expected-payer 0x...]
  node scripts/mainnet-agent-birth.mjs pay --draft family.json [--key-file payer.key] [--expected-payer 0x...]   # DRY-RUN unless all 3 gates
  OHANA_MAINNET=1 OHANA_LIVE_YES=I_UNDERSTAND_MAINNET_SPEND \\
    node scripts/mainnet-agent-birth.mjs pay --go --draft family.json --key-file payer.key --expected-payer 0x... [--out receipt.json]

Options:
  --draft <path.json>      Flat draft JSON: { name, slug?, lang, agents:[{name,emoji,role,home}], steward?, made_by?, values? (local only, never sent over HTTP), owner_pub? }
  --key-file <path>        0600 (or stricter) regular non-symlink file containing 0x+64hex or 64hex (one trailing newline ok). Never argv/env.
  --expected-payer <addr>  Required for live pay; derived key address must match (case-insensitive).
  --base-url <url>         Default https://myagentfamily.com. Live ONLY https://myagentfamily.com. Loopback http requires --allow-local-mock.
  --x402-version <2|1>     Default 2 (PAYMENT-SIGNATURE, network eip155:8453); 1 uses X-PAYMENT (network base). NEVER both headers.
  --go                     Strict CLI live flag (one of 3 gates).
  --dry-run                Force dry-run even if all 3 live gates are set.
  --out <path>             Receipt path (written 0600, parent dir 0700). Default ${DEFAULT_OUT_DIR}/rungc-receipt-<UTC>.json for live runs.
  --allow-local-mock       Test-only: permit loopback http base-url + --rpc-url + --timeout-ms (all 3 live gates still required for live path).
  --rpc-url <url>          Test-only with --allow-local-mock: loopback mock JSON-RPC URL (eth_call balanceOf).
  --timeout-ms <ms>        Test-only with --allow-local-mock: paid POST timeout (default 75000 ms in real live runs).
  --help, -h               Show this help (0 network, 0 key access).

Exit codes:
  0  dry-run ok OR paid 201 ok:true (check status: awaiting-claim vs born)
  2  usage / local draft error / initial unpaid POST failed or non-402 (non-409) — nothing signed
  3  pre-broadcast pin/safety/balance refusal (0 paid POSTs) OR paid POST refused with JSON 402/400 (status:'refused')
  4  HTTP 409 conflict (slug_taken, hold_mismatch, claim_already_created...) — check original claim, never pay again
  5  UNVERIFIED after paid POST dispatched (timeout, network error, 5xx, non-JSON) — NEVER blind retry; read 0600 receipt & BaseScan
`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMain(process.argv.slice(2), process.env)
    .then((code) => { process.exitCode = code; })
    .catch(() => {
      // Last-ditch: never print raw exception (could contain paths/values); never suggest blind retry.
      process.stdout.write(JSON.stringify({ ok: false, status: 'unverified_or_error', exit_code: 1, next_step: UNVERIFIED_NEXT_STEP }) + '\n');
      process.exitCode = 1;
    });
}
