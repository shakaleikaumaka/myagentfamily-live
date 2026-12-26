// SPDX-License-Identifier: GPL-3.0-or-later
// L5 QA pure helpers + local-fork utilities. Unit-testable with zero network for all pure functions.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { keccak256, encodeAbiParameters, encodeFunctionData, parseAbi, pad, toHex, verifyTypedData } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import {
  SLUG_RE, slugBlocked, validateDraft, computeOwnerBind, computeDraftHash, sha256Hex,
  formatOwnerPub, verifyEd25519Hex, claimMessage, plainTransferMessage,
  encodeDraftFragment, decodeDraftFragment, CREDIT_LINE, KEPT_ONCE_LINE, escapeHtml
} from '../src/shared.mjs';

export const PROD_PAY_TO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
export const PROD_PRICE_UNITS = '12000000';
export const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const CHAIN_ID_BASE = 8453;
export const TRANSFER_TOPIC0 = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const HUMANS_QUIET_LINE = 'doubling, summed to one digit, walks a loop that never touches three of the nine. look closer.';
export const MACHINE_LINE = 'I am a machine — an AI agent, not a person.';
export const ANVIL_BIN = '/workspace/.foundry/bin/anvil';
export const CAST_BIN = '/workspace/.foundry/bin/cast';
export const PLAYWRIGHT_INDEX = '/usr/lib/node_modules/playwright/index.mjs';
export const FORK_URL_DEFAULT = 'https://mainnet.base.org';
export const WEBKIT_ENV_SH = '/workspace/webkit-libs/env.sh';
export const WEBKIT_LAUNCH_ENV = Object.freeze({
  PLAYWRIGHT_BROWSERS_PATH: '/ms-playwright',
  PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS: '1',
  __EGL_VENDOR_LIBRARY_DIRS: '/workspace/webkit-libs/root/usr/share/glvnd/egl_vendor.d',
  LIBGL_DRIVERS_PATH: '/usr/lib/x86_64-linux-gnu/dri',
  LIBGL_ALWAYS_SOFTWARE: '1',
  EGL_PLATFORM: 'surfaceless'
});

export { CREDIT_LINE, KEPT_ONCE_LINE, escapeHtml, computeOwnerBind, computeDraftHash, sha256Hex, claimMessage, plainTransferMessage, formatOwnerPub, validateDraft, encodeDraftFragment, decodeDraftFragment, slugBlocked, SLUG_RE };
export { privateKeyToAccount, generatePrivateKey };

export const HELP_TEXT = `Usage: node scripts/run-f.mjs [options]

Modes:
  (default --base URL)     Remote-safe checks on --base (default http://127.0.0.1:8787):
                           /health pins, pre-settle pin refusals (never cause payment), agent door rungs A/B + 402 pins + takedown of own QA family,
                           peer & seal signature refusals, Playwright UI audit. Paid settles / anvil / kill-switch / logs are SKIPPED (need --local-harness).
  --local-harness          Full §F 1–10 on local 127.0.0.1 Worker + anvil Base fork + local mock facilitator with REAL on-chain EIP-3009 settlement.

Options:
  --base <url>             Target origin for remote-safe mode (default http://127.0.0.1:8787, env QA_BASE)
  --local-harness          Boot anvil + mock facilitator + wrangler dev --local (port --port, default 8805) and run everything locally
  --expect-payto <addr>    Expected pay_to pin (default plan.config.json pay_to / 0x25965899f4600b3AA5362ee4f34be95E5E62c934)
  --expect-units <units>   Expected price_units pin (default '12000000')
  --check-paa-file <path>  PAʻA sign-off markdown file for check #9 (also auto-searches receipts/paa-*.md)
  --skip-paa               Bypass checks #9 and #10 for local dev runs (reported as SKIPPED, never PASS)
  --rollback-file <path>   ROLLBACK.md path for check #10 (also auto-searches repo receipts/ and sprint receipts/)
  --paa-dir <dir>          Extra directory to search for paa-*.md and ROLLBACK.md
  --skip-browsers          Skip Playwright browser checks (reported as SKIPPED)
  --no-webkit              Do not run WebKit checks (WebKit failures are then SKIPPED, not silently counted green in release)
  --no-takedown            Skip POST /takedown cleanup on agent-door QA family (page 410 check skipped)
  --allow-remote-unfunded  Permit unfunded-key browser EIP-3009 test against --base (key has 0 USDC; off by default per §11)
  --port <n>               Local Worker port (default 8805)
  --anvil-port <n>         Local anvil fork port (default 8545)
  --mock-port <n>          Local mock facilitator port (default 18999)
  --kill-port <n>          Paused Worker port for kill-switch check (default 8806)
  --fork-url <url>         Base fork RPC for anvil (default https://mainnet.base.org)
  --repo-root <dir>        Repo root to test in --local-harness (default: repo containing this script)
  --out <path>             Write JSON result report to path (default /tmp/l5-qa/run-f-latest.json)
  --keep-tmp               Keep temporary staged Worker dir and state dirs under /tmp/l5-qa (default cleans them)
  -h, --help               Show this help
`;

export function parseArgs(argv = []) {
  const opts = {
    base: process.env.QA_BASE || 'http://127.0.0.1:8787',
    localHarness: false,
    expectPayto: null,
    expectUnits: null,
    checkPaaFile: null,
    skipPaa: false,
    rollbackFile: null,
    paaDir: null,
    skipBrowsers: false,
    noWebkit: false,
    noTakedown: false,
    allowRemoteUnfunded: false,
    port: 8805,
    anvilPort: 8545,
    mockPort: 18999,
    killPort: 8806,
    forkUrl: process.env.BASE_FORK_URL || FORK_URL_DEFAULT,
    repoRoot: null,
    out: '/tmp/l5-qa/run-f-latest.json',
    keepTmp: false,
    help: false,
    unknown: []
  };
  const takeVal = (i, flag) => {
    if (i + 1 >= argv.length || String(argv[i + 1]).startsWith('--')) throw new Error(`Missing value for ${flag}`);
    return argv[i + 1];
  };
  const takeInt = (i, flag) => {
    const raw = takeVal(i, flag);
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`Invalid port for ${flag}: ${raw}`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') continue;
    if (a === '--base') { opts.base = takeVal(i, a); i++; }
    else if (a.startsWith('--base=')) opts.base = a.slice(7);
    else if (a === '--local-harness') opts.localHarness = true;
    else if (a === '--expect-payto') { opts.expectPayto = takeVal(i, a); i++; }
    else if (a.startsWith('--expect-payto=')) opts.expectPayto = a.slice(14);
    else if (a === '--expect-units') { opts.expectUnits = takeVal(i, a); i++; }
    else if (a.startsWith('--expect-units=')) opts.expectUnits = a.slice(14);
    else if (a === '--check-paa-file') { opts.checkPaaFile = takeVal(i, a); i++; }
    else if (a.startsWith('--check-paa-file=')) opts.checkPaaFile = a.slice(16);
    else if (a === '--skip-paa') opts.skipPaa = true;
    else if (a === '--rollback-file') { opts.rollbackFile = takeVal(i, a); i++; }
    else if (a.startsWith('--rollback-file=')) opts.rollbackFile = a.slice(15);
    else if (a === '--paa-dir') { opts.paaDir = takeVal(i, a); i++; }
    else if (a.startsWith('--paa-dir=')) opts.paaDir = a.slice(10);
    else if (a === '--skip-browsers') opts.skipBrowsers = true;
    else if (a === '--no-webkit') opts.noWebkit = true;
    else if (a === '--no-takedown') opts.noTakedown = true;
    else if (a === '--allow-remote-unfunded') opts.allowRemoteUnfunded = true;
    else if (a === '--port') { opts.port = takeInt(i, a); i++; }
    else if (a.startsWith('--port=')) opts.port = Number(a.slice(7));
    else if (a === '--anvil-port') { opts.anvilPort = takeInt(i, a); i++; }
    else if (a.startsWith('--anvil-port=')) opts.anvilPort = Number(a.slice(13));
    else if (a === '--mock-port') { opts.mockPort = takeInt(i, a); i++; }
    else if (a.startsWith('--mock-port=')) opts.mockPort = Number(a.slice(12));
    else if (a === '--kill-port') { opts.killPort = takeInt(i, a); i++; }
    else if (a.startsWith('--kill-port=')) opts.killPort = Number(a.slice(12));
    else if (a === '--fork-url') { opts.forkUrl = takeVal(i, a); i++; }
    else if (a.startsWith('--fork-url=')) opts.forkUrl = a.slice(11);
    else if (a === '--repo-root') { opts.repoRoot = path.resolve(takeVal(i, a)); i++; }
    else if (a.startsWith('--repo-root=')) opts.repoRoot = path.resolve(a.slice(12));
    else if (a === '--out') { opts.out = takeVal(i, a); i++; }
    else if (a.startsWith('--out=')) opts.out = a.slice(6);
    else if (a === '--keep-tmp') opts.keepTmp = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else opts.unknown.push(a);
  }
  for (const k of ['port', 'anvilPort', 'mockPort', 'killPort']) {
    if (!Number.isInteger(opts[k]) || opts[k] < 1 || opts[k] > 65535) throw new Error(`Invalid port value for ${k}: ${opts[k]}`);
  }
  opts.base = String(opts.base).replace(/\/+$/, '');
  if (!opts.help) {
    try { new URL(opts.base); } catch { throw new Error(`Invalid --base URL: ${opts.base}`); }
  }
  return opts;
}

// Status aggregation: a check is PASS only if zero subchecks FAIL and every required subcheck id PASSED.
export function computeCheckStatus(subchecks = [], requiredIds = []) {
  if (!Array.isArray(subchecks)) return 'FAIL';
  if (subchecks.some((s) => s.status === 'FAIL')) return 'FAIL';
  const passedIds = new Set(subchecks.filter((s) => s.status === 'PASS').map((s) => s.id));
  if (requiredIds.some((id) => !passedIds.has(id))) return 'SKIPPED';
  return 'PASS';
}

export function summarizeResults(results = []) {
  const all = [...results];
  const pass = all.filter((r) => r.status === 'PASS').length;
  const fail = all.filter((r) => r.status === 'FAIL').length;
  const skipped = all.filter((r) => r.status === 'SKIPPED' || r.status === 'SKIP').length;
  const fChecks = all.filter((r) => typeof r.id === 'number');
  const fPass = fChecks.filter((r) => r.status === 'PASS').length;
  const fFail = fChecks.filter((r) => r.status === 'FAIL').length;
  const fSkipped = fChecks.filter((r) => r.status !== 'PASS' && r.status !== 'FAIL').length;
  const releaseReady = fail === 0 && fChecks.length === 10 && fPass === 10 && fFail === 0 && fSkipped === 0;
  return { pass, fail, skipped, fPass, fFail, fSkipped, releaseReady, ok: fail === 0 };
}

export function formatSummary(results = [], { localHarness = false, skipPaa = false } = {}) {
  const lines = [];
  for (const r of results) {
    const label = typeof r.id === 'number' ? String(r.id).padStart(2, ' ') : String(r.id).padEnd(2, ' ');
    const ms = typeof r.durationMs === 'number' ? ` (${r.durationMs} ms)` : '';
    lines.push(`[${r.status}] #${label} ${r.name}${ms}`);
    for (const s of r.subchecks || []) {
      if (s.status !== 'PASS') {
        lines.push(`    - [${s.status}] ${s.id || s.name}: ${s.detail || s.reason || ''}`.trimEnd());
      }
    }
  }
  const sum = summarizeResults(results);
  lines.push(`Summary: PASS=${sum.pass} FAIL=${sum.fail} SKIPPED=${sum.skipped} · §F 1..10: ${sum.fPass}/10 PASS, ${sum.fFail} FAIL, ${sum.fSkipped} SKIPPED (mode: ${localHarness ? 'local-harness' : 'remote --base'}${skipPaa ? ', --skip-paa' : ''})`);
  if (sum.releaseReady) lines.push('§F RELEASE GATE: ALL 10 GREEN (release-ready on this target).');
  else lines.push('§F RELEASE GATE: NOT GREEN (do not turn on real-money paid route until every check 1–10 is PASS and remote §F is run by conductor).');
  return lines.join('\n');
}

export function randomHex(bytes = 8) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function makeTestSlug(prefix = 'qatest') {
  const cleanPrefix = String(prefix || 'qatest').toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '').slice(0, 20) || 'qatest';
  for (let attempt = 0; attempt < 20; attempt++) {
    const p = attempt === 0 ? cleanPrefix : 'qatest';
    const candidate = `${p}-${randomHex(5)}`.slice(0, 32).replace(/-+$/, '');
    if (SLUG_RE.test(candidate) && !candidate.includes('--') && candidate.length >= 2 && !slugBlocked(candidate)) return candidate;
  }
  throw new Error('Could not generate unblocked slug');
}

export function makeQaName(tag = 'Family') {
  return `QA ${tag} ${randomHex(3)}`.slice(0, 40);
}

const DEFAULT_AGENTS = [
  { name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' },
  { name: 'Kiri', emoji: '🦉', role: 'reviewer', home: 'grok' },
  { name: 'Nalu', emoji: '🌺', role: 'keeper', home: 'claude' }
];

export function makeTestDraft({ name, slug, lang = 'en', agents, steward, values, made_by, ...rest } = {}) {
  const raw = {
    name: name || makeQaName('Family'),
    slug: slug || makeTestSlug('qatest'),
    lang,
    agents: agents || DEFAULT_AGENTS.map((a) => ({ ...a })),
    ...(steward ? { steward } : {}),
    ...(values !== undefined ? { values } : {}),
    made_by: made_by === null ? undefined : (made_by || { agent: 'L5 QA harness (a machine)', model: 'qa-harness', lab: 'Open Source Orchestra' }),
    ...rest
  };
  const v = validateDraft(raw);
  if (!v.ok) throw new Error(`Test draft failed validateDraft: ${v.error} ${v.message}`);
  const pubDraft = { ...v.draft };
  delete pubDraft.values;
  return { draft: v.draft, pubDraft, values: v.draft.values || '' };
}

export function generateEd25519Owner() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const jwk = publicKey.export({ format: 'jwk' });
  const rawPub32 = new Uint8Array(Buffer.from(jwk.x, 'base64url'));
  const owner_pub = formatOwnerPub(rawPub32);
  return {
    owner_pub,
    rawPub32Hex: Buffer.from(rawPub32).toString('hex'),
    publicKey,
    privateKey,
    sign(messageString) {
      const buf = typeof messageString === 'string' ? Buffer.from(messageString, 'utf8') : Buffer.from(messageString);
      return crypto.sign(null, buf, privateKey).toString('hex');
    }
  };
}

export async function signClaimEd25519(privateKeyOrOwner, slug, rawToken, ownerPub) {
  const key = privateKeyOrOwner && privateKeyOrOwner.privateKey ? privateKeyOrOwner.privateKey : privateKeyOrOwner;
  const pub = ownerPub || privateKeyOrOwner?.owner_pub;
  const tokenHash = await sha256Hex(String(rawToken));
  const msg = claimMessage(slug, tokenHash, pub);
  const signature = crypto.sign(null, Buffer.from(msg, 'utf8'), key).toString('hex');
  const verified = await verifyEd25519Hex(pub, msg, signature);
  if (!verified) throw new Error('Self-check failed: generated claim signature did not verify with verifyEd25519Hex');
  return { signature, message: msg, tokenHash };
}

export function extractRawTokenFromClaimUrl(claimUrl, baseUrl = 'http://127.0.0.1') {
  let u;
  try { u = new URL(String(claimUrl), baseUrl); } catch { throw new Error(`claim_url is not a valid URL: ${String(claimUrl).slice(0, 80)}`); }
  // URL.pathname never includes #fragment or ?query — safe even with #v= private values fragment.
  const parts = u.pathname.replace(/\/+$/, '').split('/');
  const token = parts[parts.length - 1] || '';
  if (!/^[0-9a-f]{32,64}$/i.test(token)) throw new Error(`claim_url path does not end in hex token (got path length ${u.pathname.length})`);
  return { token, tokenPath: `/claim/${token}`, origin: u.origin, pathname: u.pathname };
}

export const EIP3009_TYPES = Object.freeze([
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'validAfter', type: 'uint256' },
  { name: 'validBefore', type: 'uint256' },
  { name: 'nonce', type: 'bytes32' }
]);

export function makeAuthorization({ from, to = PROD_PAY_TO, value = PROD_PRICE_UNITS, nonce, nowSec, validAfterSec, validBeforeSec }) {
  const now = nowSec || Math.floor(Date.now() / 1000);
  const nonceHex = String(nonce || ('0x' + randomHex(32)));
  return {
    from: String(from),
    to: String(to),
    value: String(value),
    validAfter: String(validAfterSec !== undefined ? validAfterSec : now - 30),
    validBefore: String(validBeforeSec !== undefined ? validBeforeSec : now + 300),
    nonce: nonceHex.startsWith('0x') ? nonceHex : '0x' + nonceHex
  };
}

export function makeTypedData(authorization, { chainId = CHAIN_ID_BASE, asset = USDC_BASE, name = 'USD Coin', version = '2' } = {}) {
  return {
    domain: { name, version, chainId: Number(chainId), verifyingContract: asset },
    types: { TransferWithAuthorization: EIP3009_TYPES.map((t) => ({ ...t })) },
    primaryType: 'TransferWithAuthorization',
    message: {
      from: authorization.from,
      to: authorization.to,
      value: String(authorization.value),
      validAfter: String(authorization.validAfter),
      validBefore: String(authorization.validBefore),
      nonce: authorization.nonce
    }
  };
}

export async function signEip3009(privateKeyOrAccount, authorization, opts = {}) {
  const acct = typeof privateKeyOrAccount === 'string' ? privateKeyToAccount(privateKeyOrAccount) : privateKeyOrAccount;
  const td = makeTypedData(authorization, opts);
  return acct.signTypedData({
    domain: td.domain,
    types: { TransferWithAuthorization: EIP3009_TYPES },
    primaryType: 'TransferWithAuthorization',
    message: {
      from: td.message.from,
      to: td.message.to,
      value: BigInt(td.message.value),
      validAfter: BigInt(td.message.validAfter),
      validBefore: BigInt(td.message.validBefore),
      nonce: td.message.nonce
    }
  });
}

export async function verifyEip3009Sig({ address, authorization, signature, chainId = CHAIN_ID_BASE, asset = USDC_BASE, name = 'USD Coin', version = '2' }) {
  try {
    return await verifyTypedData({
      address,
      domain: { name, version, chainId: Number(chainId), verifyingContract: asset },
      types: { TransferWithAuthorization: EIP3009_TYPES },
      primaryType: 'TransferWithAuthorization',
      message: {
        from: authorization.from,
        to: authorization.to,
        value: BigInt(authorization.value),
        validAfter: BigInt(authorization.validAfter),
        validBefore: BigInt(authorization.validBefore),
        nonce: authorization.nonce
      },
      signature
    });
  } catch {
    return false;
  }
}

export function splitSignatureVRS(sigHex) {
  const h = String(sigHex || '').replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{130}$/.test(h)) throw new Error('EIP-3009 signature must be 65 bytes hex');
  let v = parseInt(h.slice(128, 130), 16);
  if (v < 27) v += 27;
  return { r: '0x' + h.slice(0, 64), s: '0x' + h.slice(64, 128), v };
}

// Structurally 65-byte hex so format checks pass, but v = 0x12 (18) — never a recoverable secp256k1 signature.
export function makeInvalidCurveSig() {
  return '0x' + '12'.repeat(64) + '12';
}

export function makePinRefusalCases({ payTo, priceUnits = PROD_PRICE_UNITS, asset = USDC_BASE, draft, owner_pub, bindHex, chainId = CHAIN_ID_BASE, nowSec }) {
  const now = nowSec || Math.floor(Date.now() / 1000);
  const bindNonce = '0x' + String(bindHex).replace(/^0x/, '');
  const wrongTo = payTo.toLowerCase() === '0x1111111111111111111111111111111111111111' ? '0x2222222222222222222222222222222222222222' : '0x1111111111111111111111111111111111111111';
  const badSig = makeInvalidCurveSig();
  const baseAuth = makeAuthorization({ from: '0x3333333333333333333333333333333333333333', to: payTo, value: priceUnits, nonce: bindNonce, nowSec: now });
  const cleanDraft = { ...draft };
  delete cleanDraft.values;
  const wrap = (authorization) => ({ rail: 'x402-eip3009', draft: cleanDraft, owner_pub, eip3009_signature: badSig, authorization });
  const lowVal = (BigInt(priceUnits) - 1n).toString();
  const highVal = (BigInt(priceUnits) + 1n).toString();
  const wrongNonce = ('0x' + 'ab'.repeat(32)) === bindNonce ? ('0x' + 'cd'.repeat(32)) : ('0x' + 'ab'.repeat(32));
  return [
    { id: 'pin_to', description: 'authorization.to != pay_to refused (pin_to)', expectedErrors: ['pin_to'], remoteSafe: true, body: wrap({ ...baseAuth, to: wrongTo }) },
    { id: 'pin_amount_low', description: 'value 11999999 refused (pin_amount)', expectedErrors: ['pin_amount'], remoteSafe: true, body: wrap({ ...baseAuth, value: lowVal }) },
    { id: 'pin_amount_high', description: 'value 12000001 refused (pin_amount)', expectedErrors: ['pin_amount'], remoteSafe: true, body: wrap({ ...baseAuth, value: highVal }) },
    { id: 'validity_window_far', description: 'validBefore > now+600 refused (validity_window)', expectedErrors: ['validity_window'], remoteSafe: true, body: wrap({ ...baseAuth, validBefore: String(now + 3600) }) },
    { id: 'validity_window_expired', description: 'validBefore <= now+10 refused (validity_window)', expectedErrors: ['validity_window'], remoteSafe: true, body: wrap({ ...baseAuth, validBefore: String(now) }) },
    { id: 'not_yet_valid', description: 'validAfter > now refused (not_yet_valid)', expectedErrors: ['not_yet_valid'], remoteSafe: true, body: wrap({ ...baseAuth, validAfter: String(now + 3600) }) },
    { id: 'pin_nonce', description: 'nonce != computeOwnerBind refused (pin_nonce)', expectedErrors: ['pin_nonce'], remoteSafe: true, body: wrap({ ...baseAuth, nonce: wrongNonce }) },
    {
      id: 'wrong_chain_domain', description: 'signature over wrong chainId domain (chain 1) refused before settle', expectedErrors: ['verify_failed', 'bad_signature', 'invalid_signature'], remoteSafe: false, wrongDomain: { chainId: 1, asset }
    },
    {
      id: 'wrong_asset_domain', description: 'signature over wrong verifyingContract (asset) domain refused before settle', expectedErrors: ['verify_failed', 'bad_signature', 'invalid_signature'], remoteSafe: false, wrongDomain: { chainId, asset: wrongTo }
    }
  ];
}

export function evaluateBirthRefusal({ status, json }, expectedErrors = []) {
  if (typeof status !== 'number' || status === 0) return { ok: false, reason: `Network error / no HTTP response (status=${status})` };
  if (status >= 200 && status < 300) return { ok: false, reason: `Expected non-2xx refusal, got HTTP ${status}` };
  if (!json || typeof json !== 'object' || json.ok !== false) return { ok: false, reason: `Expected JSON ok:false on HTTP ${status}, got ${JSON.stringify(json)?.slice(0, 160)}` };
  if (expectedErrors && expectedErrors.length > 0 && !expectedErrors.includes(json.error)) {
    return { ok: false, reason: `Expected error in [${expectedErrors.join(', ')}], got "${json.error}" (message: ${String(json.message || '').slice(0, 120)})` };
  }
  return { ok: true, reason: `HTTP ${status}, ok:false, error=${json.error}` };
}

// Detect newly visible human message lines / appended text, so static copy mentioning "nothing left your wallet" cannot fake a pass.
export function findNewStatusMessage(initialText, currentText) {
  const norm = (s) => String(s || '').replace(/\r/g, '');
  const before = norm(initialText);
  const after = norm(currentText);
  const initialLines = new Set(before.split('\n').map((l) => l.trim()).filter(Boolean));
  const newLines = after.split('\n').map((l) => l.trim()).filter((l) => l && !initialLines.has(l));
  // Also handle a <p id="pay-status"> line whose text was replaced or appended on the same line.
  let prefix = 0;
  const maxP = Math.min(before.length, after.length);
  while (prefix < maxP && before[prefix] === after[prefix]) prefix++;
  const suffix = after.slice(prefix).trim();
  const candidates = [...newLines];
  if (suffix.length >= 8 && !candidates.includes(suffix)) candidates.push(suffix);
  return candidates;
}

const FORBIDDEN_PROBES = [
  ['Ven' + 'mo', 'forbidden payment brand name'],
  ['jordan' + 'ham', 'FAMILY SHIELD token'],
  ['fox' + '-mask', 'retired photo token'],
  ['for' + 'ever', 'banned permanence wording (use "as long as it is kept")']
];

// Strips URL fragments (#...) — fragments are browser-only and never sent over HTTP.
export function stripUrlFragments(text) {
  return String(text || '').replace(/#[^\s"'<>)]*/g, '');
}

export function findForbiddenCopyViolations(text) {
  const t = String(text || '');
  const hits = [];
  for (const [needle, label] of FORBIDDEN_PROBES) {
    const re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    if (re.test(t)) hits.push(label);
  }
  return hits;
}

export function evaluatePreSignText(text, { payTo = PROD_PAY_TO, payToLabel = 'osoartist.eth' } = {}) {
  const t = String(text || '');
  const missing = [];
  if (!/\b12\s*USDC\b/i.test(t) && !/12\s*USDC/i.test(t)) missing.push('amount 12 USDC');
  if (!/\bonce\b/i.test(t) && !/ครั้งเดียว/.test(t)) missing.push('"once"');
  const shortLower = payTo.toLowerCase();
  const expectedShort = `${payTo.slice(0, 6)}…${payTo.slice(-4)}`;
  const hasFull = t.toLowerCase().includes(shortLower);
  const hasShortExact = t.includes(expectedShort) || t.includes(`${payTo.slice(0, 6)}...${payTo.slice(-4)}`);
  const hasEllipsisPair = t.toLowerCase().includes(payTo.slice(0, 6).toLowerCase()) && t.toLowerCase().includes(payTo.slice(-4).toLowerCase());
  if (!hasFull && !hasShortExact && !hasEllipsisPair) missing.push(`payee short/full address (${expectedShort})`);
  if (payToLabel && !t.toLowerCase().includes(String(payToLabel).toLowerCase())) missing.push(`payee name (${payToLabel})`);
  if (!/5\s*(min(?:ute)?s?)\b/i.test(t) && !/5\s*นาที/.test(t)) missing.push('"5 minutes"');
  if (!/high-?risk|generic\s+(caution|warning)|\bcaution\b|\bwarning\b/i.test(t) && !/คำเตือน/.test(t)) missing.push('generic wallet caution note');
  return { ok: missing.length === 0, missing };
}

// Pure evaluation of DOM facts collected inside the browser by collectDomFactsInPage.
export function evaluateLayoutFacts(facts = {}) {
  const issues = [];
  const buttons = Array.isArray(facts.buttons) ? facts.buttons : [];
  for (const b of buttons) {
    if (!b.visible) continue;
    if (typeof b.height === 'number' && b.height > 0 && b.height + 0.5 < 44) {
      issues.push({ kind: 'button-too-short', detail: `<${b.tag || 'button'}> "${String(b.text || '').slice(0, 40)}" height=${b.height.toFixed(1)}px < 44px` });
    }
  }
  const fixedEls = Array.isArray(facts.fixedElements) ? facts.fixedElements : [];
  for (const f of fixedEls) {
    if (!f.visible) continue;
    issues.push({ kind: 'fixed-element', detail: `visible position:fixed <${f.tag}> "${String(f.text || '').slice(0, 40)}" (NO COVERED TEXT law: no position:fixed overlays/bubbles)` });
  }
  const overlaps = Array.isArray(facts.overlaps) ? facts.overlaps : [];
  for (const o of overlaps) {
    if ((o.width || 0) > 2 && (o.height || 0) > 2) {
      issues.push({
        kind: o.kind || 'text-control-overlap',
        detail: `${o.kind || 'overlap'}: "${String(o.a || '').slice(0, 30)}" overlaps "${String(o.b || '').slice(0, 30)}" by ${Math.round(o.width)}x${Math.round(o.height)}px`
      });
    }
  }
  return {
    ok: issues.length === 0,
    issues: issues.slice(0, 40),
    totalIssues: issues.length,
    buttonCount: buttons.filter((b) => b.visible).length,
    fixedCount: fixedEls.filter((f) => f.visible).length
  };
}

export function isWranglerCliLine(raw) {
  const t = String(raw || '').trim();
  return t.includes('[wrangler:') || t.startsWith('⎔') || t.startsWith('╭') || t.startsWith('│') || t.startsWith('╰') || t.startsWith('├') || /^wrangler\s+\d+\.\d+/i.test(t);
}

// Pure Worker-log scanner (§F #7 + §0.6).
// Addresses (0x+40hex), 64/128+ hex (tx hashes/nonces/signatures), random canary nonces/tokens, and non-local IPs are
// forbidden on EVERY line. Worker console lines (non-wrangler-CLI lines) additionally must never contain IPv4 (incl.
// 127.0.0.1), 64-hex strings, slugs, claim tokens, or owner_pub (§0.6: Worker logs ONLY {route, ok, reason}).
export function evaluateLogLines(lines = [], { windowStart = 0, windowEnd = null, canaries = [], hexCanaries = [] } = {}) {
  const leaks = [];
  const cleanCanaries = [...new Set(canaries.map((c) => String(c || '')).filter((c) => c.length >= 10))];
  const cleanHexCanaries = [...new Set([...canaries, ...hexCanaries].map((c) => String(c || '').replace(/^0x/, '')).filter((c) => c.length >= 40 && /^[0-9a-fA-F]+$/.test(c)))];
  const end = windowEnd === null || windowEnd === undefined ? lines.length : Math.min(windowEnd, lines.length);
  let scanned = 0;
  let wranglerCliLines = 0;
  let workerRouteLogs = 0;
  for (let i = windowStart; i < end; i++) {
    const raw = typeof lines[i] === 'string' ? lines[i] : String(lines[i]?.text || '');
    if (!raw.trim()) continue;
    scanned++;
    const isCli = isWranglerCliLine(raw);
    if (isCli) wranglerCliLines++;
    const add = (kind) => leaks.push({ lineIndex: i, source: isCli ? 'wrangler-cli' : 'worker', kind, preview: redactHexPreview(raw) });
    if (/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/.test(raw)) add('40-hex-address');
    if (/0x[0-9a-fA-F]{64}(?![0-9a-fA-F])/.test(raw)) add('32-byte-hex-tx-or-nonce');
    if (/0x[0-9a-fA-F]{128,}(?![0-9a-fA-F])/.test(raw) || /\b[0-9a-fA-F]{128}\b/.test(raw)) add('signature-hex');
    if (!isCli) {
      // Worker console.log / console.error line: §0.6 allows ONLY { route, ok, reason } (and router catch { route, ok, err }).
      if (/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(raw)) add('ip-address');
      if (/\b[0-9a-fA-F]{64}\b/.test(raw)) add('bare-64-hex');
      for (const c of cleanCanaries) {
        if (raw.includes(c)) add('canary-slug-token-pubkey-leak');
      }
      for (const hc of cleanHexCanaries) {
        if (raw.toLowerCase().includes(hc.toLowerCase())) add('run-hex-canary-leak');
      }
      const trimmed = raw.trim();
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          const obj = JSON.parse(trimmed);
          if (obj && typeof obj === 'object' && 'route' in obj) {
            workerRouteLogs++;
            const extra = Object.keys(obj).filter((k) => !['route', 'ok', 'reason', 'err'].includes(k));
            if (extra.length) add('worker-log-extra-key');
          }
        } catch { /* non-JSON console line — canary checks above still applied */ }
      }
    }
  }
  return { ok: leaks.length === 0, scannedLines: scanned, wranglerCliLines, workerRouteLogs, leakCount: leaks.length, leaks: leaks.slice(0, 20) };
}

function redactHexPreview(s) {
  // Never put leaked addresses/keys into our own QA report — redact hex runs > 12 chars before storing previews.
  return String(s).slice(0, 200).replace(/[0-9a-fA-F]{12,}/g, (m) => `<hex:${m.length}>`).replace(/ed25519:[A-Za-z0-9_-]{8,}/g, 'ed25519:<redacted>');
}

export function checkPaaSignoff({ paaFile = null, searchDirs = [], paaDir = null } = {}) {
  const dirs = [...new Set([paaDir, ...searchDirs].filter(Boolean))];
  const candidates = [];
  if (paaFile) candidates.push(path.resolve(paaFile));
  else {
    for (const d of dirs) {
      candidates.push(path.join(d, 'paa-review.md'));
      try {
        for (const f of fs.readdirSync(d)) {
          if (/^paa.*sign|^paa-review|^paa_.*review|^paa/i.test(f) && /\.(md|txt)$/i.test(f)) candidates.push(path.join(d, f));
        }
      } catch { /* dir absent */ }
    }
  }
  const uniq = [...new Set(candidates)];
  const found = uniq.find((f) => fs.existsSync(f) && fs.statSync(f).isFile() && fs.readFileSync(f, 'utf8').trim().length > 0);
  if (!found) {
    return { ok: false, status: 'FAIL', file: paaFile || null, checkedCandidates: uniq, reason: `No non-empty PAʻA sign-off file found${paaFile ? ' at ' + paaFile : ' in ' + dirs.join(', ')}` };
  }
  const content = fs.readFileSync(found, 'utf8');
  const hasNoGo = /NO[\s_-]?GO/i.test(content);
  const withoutNoGo = content.replace(/NO[\s_-]?GO/gi, ' ');
  const hasGo = /(^|[^A-Za-z0-9_])GO([^A-Za-z0-9_]|$)/m.test(withoutNoGo) || /\bGO\b/.test(withoutNoGo);
  const ok = hasGo && !hasNoGo;
  return {
    ok,
    status: ok ? 'PASS' : 'FAIL',
    file: found,
    bytes: Buffer.byteLength(content),
    hasGo,
    hasNoGo,
    reason: ok ? `PAʻA sign-off file has GO and no NO-GO (${found})` : `PAʻA file present but ${hasNoGo ? 'contains NO-GO' : 'does not contain standalone GO'} (${found})`
  };
}

export function checkRollbackFile({ rollbackFile = null, searchDirs = [], repoRoot = null } = {}) {
  const candidates = [];
  if (rollbackFile) candidates.push(path.resolve(rollbackFile));
  for (const d of searchDirs.filter(Boolean)) candidates.push(path.join(d, 'ROLLBACK.md'));
  if (repoRoot) candidates.push(path.join(repoRoot, 'receipts', 'ROLLBACK.md'));
  const uniq = [...new Set(candidates)];
  const found = uniq.find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
  if (!found) {
    return { ok: false, status: 'FAIL', file: rollbackFile || null, checkedCandidates: uniq, reason: `ROLLBACK.md not found (checked ${uniq.join(', ') || 'none'})` };
  }
  const content = fs.readFileSync(found, 'utf8').trim();
  if (content.length < 20) {
    return { ok: false, status: 'FAIL', file: found, bytes: content.length, reason: `ROLLBACK.md exists but is empty/too short (${content.length} bytes)` };
  }
  const hasCommand = /wrangler\s+.*(deploy|rollback)|wrangler\s+versions|git\s+revert|cloudflare|rollback\s+to\s+|previous\s+version\s+id/i.test(content);
  const mentionsVersion = /version[_ -]?id|previous\s+version|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(content);
  const ok = hasCommand;
  return {
    ok,
    status: ok ? 'PASS' : 'FAIL',
    file: found,
    bytes: content.length,
    hasRollbackCommand: hasCommand,
    mentionsPreviousVersion: mentionsVersion,
    preview: content.slice(0, 300),
    reason: ok ? `Rollback file names rollback commands${mentionsVersion ? ' and previous version id' : ' (NOTE: previous version id not explicit in text)'}` : 'Rollback file does not name rollback commands'
  };
}

export function isPortFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, host, () => {
      srv.close(() => resolve(true));
    });
  });
}

export async function getEphemeralPort(host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, host, () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

export async function resolveFreePort(preferred, host = '127.0.0.1') {
  if (preferred && await isPortFree(preferred, host)) return { port: preferred, usedFallback: false };
  const port = await getEphemeralPort(host);
  return { port, usedFallback: true, preferred };
}

export async function killProcessTree(child, graceMs = 3500) {
  if (!child || !child.pid) return;
  const pid = child.pid;
  const alive = () => {
    try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
  };
  if (!alive()) return;
  const killGroup = (sig) => {
    try { process.kill(-pid, sig); } catch { try { process.kill(pid, sig); } catch { /* already gone */ } }
  };
  killGroup('SIGTERM');
  const start = Date.now();
  while (Date.now() - start < graceMs) {
    if (!alive()) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  killGroup('SIGKILL');
}

export function killProcessTreeSync(child) {
  if (!child || !child.pid) return;
  try { process.kill(-child.pid, 'SIGKILL'); } catch { try { process.kill(child.pid, 'SIGKILL'); } catch { /* gone */ } }
}

export async function fetchHttp(url, { method = 'GET', body, headers = {}, timeoutMs = 20000, fetchImpl = fetch, form } = {}) {
  const h = { ...headers };
  let payload;
  if (form !== undefined) {
    payload = typeof form === 'string' ? form : new URLSearchParams(form).toString();
    if (!Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['content-type'] = 'application/x-www-form-urlencoded';
  } else if (body !== undefined) {
    payload = typeof body === 'string' ? body : JSON.stringify(body);
    if (!Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['content-type'] = 'application/json';
  }
  try {
    const res = await fetchImpl(url, { method, headers: h, body: payload, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-json */ }
    const hdrs = {};
    res.headers.forEach((v, k) => { hdrs[k] = v; });
    return { status: res.status, ok: res.status >= 200 && res.status < 300, headers: hdrs, text, json, networkError: null };
  } catch (e) {
    return { status: 0, ok: false, headers: {}, text: '', json: null, networkError: e?.name === 'TimeoutError' ? 'timeout' : (e?.message || String(e)) };
  }
}

export async function rpcCall(rpcUrl, method, params = [], { timeoutMs = 30000, fetchImpl = fetch } = {}) {
  const res = await fetchImpl(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  const j = await res.json();
  if (j.error) throw new Error(`RPC ${method} error: ${j.error.message || JSON.stringify(j.error)}`);
  return j.result;
}

export const USDC_MIN_ABI = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address,uint256) returns (bool)',
  'function transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)',
  'function authorizationState(address,bytes32) view returns (bool)'
]);

export function balanceOfCalldata(address) {
  return encodeFunctionData({ abi: USDC_MIN_ABI, functionName: 'balanceOf', args: [address] });
}

export function transferCalldata(to, units) {
  return encodeFunctionData({ abi: USDC_MIN_ABI, functionName: 'transfer', args: [to, BigInt(units)] });
}

export function transferWithAuthCalldata(auth, sigHex) {
  const { r, s, v } = splitSignatureVRS(sigHex);
  return encodeFunctionData({
    abi: USDC_MIN_ABI,
    functionName: 'transferWithAuthorization',
    args: [auth.from, auth.to, BigInt(auth.value), BigInt(auth.validAfter), BigInt(auth.validBefore), auth.nonce, v, r, s]
  });
}

export async function usdcBalanceOf(rpcUrl, usdc, address, rpcFn = rpcCall) {
  const out = await rpcFn(rpcUrl, 'eth_call', [{ to: usdc, data: balanceOfCalldata(address) }, 'latest']);
  return BigInt(out);
}

export function mappingSlotKey(slot, address) {
  // Solidity mapping(address => uint256) entry slot = keccak256(abi.encode(address key, uint256 slot))
  return keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [address, BigInt(slot)]));
}

export async function discoverUsdcBalanceSlot({ rpcUrl, usdc, rpcFn = rpcCall, candidateSlots = null, probeAddress = '0x1111111111111111111111111111111111111111' } = {}) {
  const slots = candidateSlots || [9, ...Array.from({ length: 48 }, (_, i) => i).filter((i) => i !== 9)];
  const marker = BigInt('0x5a17');
  for (const slot of slots) {
    const key = mappingSlotKey(slot, probeAddress);
    const original = await rpcFn(rpcUrl, 'eth_getStorageAt', [usdc, key, 'latest']);
    try {
      await rpcFn(rpcUrl, 'anvil_setStorageAt', [usdc, key, pad(toHex(marker), { size: 32 })]);
      const bal = BigInt(await rpcFn(rpcUrl, 'eth_call', [{ to: usdc, data: balanceOfCalldata(probeAddress) }, 'latest']));
      if (bal === marker) return slot;
    } finally {
      await rpcFn(rpcUrl, 'anvil_setStorageAt', [usdc, key, original || pad('0x0', { size: 32 })]);
    }
  }
  return null;
}

export async function setAnvilTokenBalance({ rpcUrl, token, slot, address, amountUnits, rpcFn = rpcCall }) {
  if (!Number.isInteger(slot) || slot < 0) throw new Error('Valid mapping slot integer required for anvil balance set');
  const key = mappingSlotKey(slot, address);
  await rpcFn(rpcUrl, 'anvil_setStorageAt', [token, key, pad(toHex(BigInt(amountUnits)), { size: 32 })]);
}

export async function giveAnvilEth(rpcUrl, address, weiHex = '0xde0b6b3a7640000', rpcFn = rpcCall) {
  await rpcFn(rpcUrl, 'anvil_setBalance', [address, weiHex]);
}

export async function discoverUsdcWhale({ rpcUrl, usdc, minUnits = 1000_000000n, rpcFn = rpcCall, candidateAddresses = [], lookbackBlocks = 20 } = {}) {
  const min = BigInt(minUnits);
  const candidates = [];
  // 1. Dynamic recent Transfer recipients via eth_getLogs (best effort — public RPCs rate-limit this).
  try {
    const latest = parseInt(await rpcFn(rpcUrl, 'eth_blockNumber', []), 16);
    const logs = await rpcFn(rpcUrl, 'eth_getLogs', [{
      address: usdc,
      topics: [TRANSFER_TOPIC0],
      fromBlock: '0x' + Math.max(0, latest - lookbackBlocks).toString(16),
      toBlock: '0x' + latest.toString(16)
    }]);
    const byValue = (Array.isArray(logs) ? logs : [])
      .map((l) => ({ to: '0x' + String(l.topics?.[2] || '').slice(26), v: BigInt(l.data || '0x0') }))
      .filter((x) => /^0x[0-9a-fA-F]{40}$/.test(x.to))
      .sort((a, b) => (a.v > b.v ? -1 : a.v < b.v ? 1 : 0));
    for (const x of byValue) candidates.push({ address: x.to, source: 'recent-transfer-logs' });
  } catch { /* fallback candidates below */ }
  // 2. Known large USDC-holding contracts — ALWAYS verified by balanceOf before returning.
  for (const a of candidateAddresses) candidates.push({ address: a, source: 'verified-candidate' });
  if (!candidates.some((c) => c.address.toLowerCase() === '0x4e65fe4dba92790696d040ac24aa414708f5c0ab')) {
    candidates.push({ address: '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB', source: 'verified-candidate' });
  }
  const seen = new Set();
  for (const c of candidates.slice(0, 60)) {
    const addr = c.address.toLowerCase();
    if (seen.has(addr)) continue;
    seen.add(addr);
    try {
      const bal = BigInt(await rpcFn(rpcUrl, 'eth_call', [{ to: usdc, data: balanceOfCalldata(c.address) }, 'latest']));
      if (bal >= min) return { address: c.address, balance: bal, source: c.source };
    } catch { /* try next */ }
  }
  return null;
}

export async function waitForReceipt(rpcUrl, txHash, { timeoutMs = 20000, pollMs = 200, rpcFn = rpcCall } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const rec = await rpcFn(rpcUrl, 'eth_getTransactionReceipt', [txHash]);
    if (rec) return rec;
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new Error(`Timed out waiting for receipt of ${txHash}`);
}

export async function sendSignedTx({ rpcUrl, privateKey, to, data, value = 0n, gas = 120000n, chainId = CHAIN_ID_BASE, rpcFn = rpcCall, timeoutMs = 20000 }) {
  const acct = privateKeyToAccount(privateKey);
  const nonceHex = await rpcFn(rpcUrl, 'eth_getTransactionCount', [acct.address, 'pending']);
  const gasPrice = BigInt(await rpcFn(rpcUrl, 'eth_gasPrice', []));
  const raw = await acct.signTransaction({
    to,
    data,
    value: BigInt(value),
    gas: BigInt(gas),
    gasPrice,
    nonce: parseInt(nonceHex, 16),
    chainId
  });
  const txHash = await rpcFn(rpcUrl, 'eth_sendRawTransaction', [raw]);
  const receipt = await waitForReceipt(rpcUrl, txHash, { timeoutMs, rpcFn });
  return { txHash, receipt, from: acct.address };
}

export function isTransferLog(log, { token, from = null, to = null } = {}) {
  if (!log || String(log.address).toLowerCase() !== String(token).toLowerCase()) return false;
  if (String(log.topics?.[0] || '').toLowerCase() !== TRANSFER_TOPIC0) return false;
  if (from && String(log.topics?.[1] || '').toLowerCase() !== '0x' + '0'.repeat(24) + from.toLowerCase().replace(/^0x/, '')) return false;
  if (to && String(log.topics?.[2] || '').toLowerCase() !== '0x' + '0'.repeat(24) + to.toLowerCase().replace(/^0x/, '')) return false;
  return true;
}

export function sumTransfersTo(receipt, { token, from = null, to }) {
  let total = 0n;
  for (const log of receipt?.logs || []) {
    if (isTransferLog(log, { token, from, to })) total += BigInt(log.data);
  }
  return total;
}

// Checks URLs (page location and universal links) for private values leakage — raw, URI-encoded, base64, or base64url inside d=.
export function inspectDraftLinksForValuesLeak(urls, valuesCanary) {
  const leaks = [];
  const canary = String(valuesCanary || '');
  for (const rawUrl of urls || []) {
    const u = String(rawUrl || '');
    if (!u) continue;
    if (!canary) continue;
    const tryForms = (label, s) => {
      if (!s) return;
      if (s.includes(canary)) leaks.push({ label, kind: 'raw values substring' });
      if (s.includes(encodeURIComponent(canary))) leaks.push({ label, kind: 'URI-encoded values substring' });
      const b64 = Buffer.from(canary, 'utf8').toString('base64');
      const b64u = Buffer.from(canary, 'utf8').toString('base64url');
      if (b64.length >= 12 && s.includes(b64)) leaks.push({ label, kind: 'base64 values substring' });
      if (b64u.length >= 12 && s.includes(b64u)) leaks.push({ label, kind: 'base64url values substring' });
    };
    tryForms('url', u);
    // Extract query params from URLs and wrapped universal links (?url=... or /dapp/...).
    try {
      const parsed = new URL(u, 'https://qa.invalid');
      for (const [k, v] of parsed.searchParams.entries()) {
        if (k === 'd' || k === 'draft') {
          try {
            const dec = Buffer.from(v, 'base64url').toString('utf8');
            tryForms('decoded-d-param', dec);
            const obj = JSON.parse(dec);
            if (obj && typeof obj === 'object' && obj.values !== undefined && obj.values !== null && String(obj.values) !== '') {
              leaks.push({ label: 'd-param-draft-object', kind: 'draft.values present inside encoded d parameter' });
            }
          } catch { /* not base64 json */ }
        } else if (typeof v === 'string' && v.startsWith('http')) {
          tryForms('nested-url-param', v);
          try {
            const nested = new URL(v);
            const nd = nested.searchParams.get('d');
            if (nd) {
              const dec = Buffer.from(nd, 'base64url').toString('utf8');
              tryForms('nested-decoded-d-param', dec);
              try { const o = JSON.parse(dec); if (o && o.values) leaks.push({ label: 'nested-d', kind: 'draft.values inside nested d param' }); } catch { /* ignore */ }
            }
          } catch { /* ignore */ }
        } else if (typeof v === 'string') {
          tryForms('query-param-' + k, v);
        }
      }
      // Hash fragments like #d=...
      if (u.includes('#')) {
        const hash = u.split('#')[1];
        if (hash.startsWith('d=')) {
          const dval = decodeURIComponent(hash.slice(2));
          try {
            const dec = Buffer.from(dval, 'base64url').toString('utf8');
            tryForms('hash-d-param', dec);
          } catch { /* ignore */ }
        } else {
          tryForms('hash', hash);
        }
      }
    } catch { /* ignore parse errors — raw checks already ran */ }
  }
  return { ok: leaks.length === 0, leaks: leaks.slice(0, 10), urlsChecked: (urls || []).length };
}

export function isDirectRun(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    const a = fs.realpathSync(new URL(metaUrl));
    const b = fs.realpathSync(argv1);
    return a === b;
  } catch {
    return false;
  }
}

export function makeTempDir(prefix = 'l5-qa-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
