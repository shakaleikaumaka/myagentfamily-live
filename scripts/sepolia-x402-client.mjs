// SPDX-License-Identifier: GPL-3.0-or-later
// Standard x402 EIP-3009 agent payer client for Base Sepolia TEST USDC ONLY ($0 real money).
// Refuses any requirement that is not Base Sepolia (84532) USDC 0x036C…CF7e with exact 12 USDC.
import { readFileSync, lstatSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';

export const SEPOLIA_USDC = '0x036cbd53842c5426634e7929541ec2318f3dcf7e';
export const EXPECTED_UNITS = '12000000';

export function assertSafeTestRequirement(req) {
  if (!req || typeof req !== 'object') throw new Error('refused: missing payment requirement');
  const asset = String(req.asset || '').toLowerCase();
  const network = String(req.network || '');
  const payTo = String(req.payTo || '');
  const units = String(req.maxAmountRequired || req.amount || '');
  if (asset !== SEPOLIA_USDC) throw new Error('refused: asset is not Base Sepolia test USDC');
  if (network !== 'base-sepolia' && network !== 'eip155:84532') throw new Error('refused: network is not base-sepolia');
  if (units !== EXPECTED_UNITS) throw new Error('refused: amount is not exact 12 USDC');
  if (!/^0x[0-9a-fA-F]{40}$/.test(payTo)) throw new Error('refused: invalid payTo');
  return { asset, network, payTo, units };
}

export function buildPaymentHeader({ requirement, authorization, signature, x402Version = 1 }) {
  assertSafeTestRequirement(requirement);
  const network = x402Version === 2 ? 'eip155:84532' : 'base-sepolia';
  const paymentPayload = {
    x402Version,
    scheme: 'exact',
    network,
    payload: { signature, authorization }
  };
  const b64 = Buffer.from(JSON.stringify(paymentPayload), 'utf8').toString('base64');
  return {
    headerName: x402Version === 2 ? 'PAYMENT-SIGNATURE' : 'X-PAYMENT',
    headerValue: b64,
    paymentPayload
  };
}

export function normalizePk(text) {
  const t = String(text || '').trim();
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(t)) throw new Error('key file must contain 64 hex private key');
  return (t.startsWith('0x') ? t : '0x' + t);
}

export async function runPayer({ baseUrl, keyFile, slug, x402Version = 1, name = 'X402 Agent Family' }) {
  const st = lstatSync(keyFile);
  if (!st.isFile() || (st.mode & 0o077) !== 0) throw new Error('key file must be a 0600 regular file');
  const account = privateKeyToAccount(normalizePk(readFileSync(keyFile, 'utf8')));
  const base = String(baseUrl).replace(/\/+$/, '');
  const useSlug = slug || ('x402-agent-' + randomBytes(3).toString('hex'));
  const draft = {
    name,
    slug: useSlug,
    lang: 'en',
    agents: [
      { name: 'Kiri', emoji: '🦉', role: 'reviewer', home: 'grok' },
      { name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' }
    ],
    made_by: { agent: 'x402 standard client (a machine)', model: 'kimi-k3.2-flash', lab: 'taurus' },
    plan: 'paid'
  };
  const first = await fetch(base + '/api/v1/families', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(draft), signal: AbortSignal.timeout(30000)
  });
  if (first.status !== 402) {
    const txt = await first.text();
    return { ok: false, stage: 'initial_not_402', status: first.status, body: txt.slice(0, 300) };
  }
  const body402 = await first.json().catch(() => ({}));
  let req = body402?.accepts?.[0] || null;
  const prHeader = first.headers.get('payment-required');
  if (!req && prHeader) {
    try { req = JSON.parse(Buffer.from(prHeader, 'base64').toString('utf8'))?.accepts?.[0] || null; } catch { /* ignore */ }
  }
  const safe = assertSafeTestRequirement(req);
  const now = Math.floor(Date.now() / 1000);
  const authorization = {
    from: account.address,
    to: safe.payTo,
    value: safe.units,
    validAfter: String(now - 30),
    validBefore: String(now + 300),
    nonce: '0x' + randomBytes(32).toString('hex')
  };
  const extra = req.extra || {};
  const signature = await account.signTypedData({
    domain: { name: extra.name || 'USD Coin', version: extra.version || '2', chainId: 84532, verifyingContract: safe.asset },
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }
      ]
    },
    primaryType: 'TransferWithAuthorization',
    message: {
      from: authorization.from, to: authorization.to, value: BigInt(authorization.value),
      validAfter: BigInt(authorization.validAfter), validBefore: BigInt(authorization.validBefore), nonce: authorization.nonce
    }
  });
  const built = buildPaymentHeader({ requirement: req, authorization, signature, x402Version });
  const second = await fetch(base + '/api/v1/families', {
    method: 'POST',
    headers: { 'content-type': 'application/json', [built.headerName]: built.headerValue },
    body: JSON.stringify(draft),
    signal: AbortSignal.timeout(90000)
  });
  const data = await second.json().catch(() => ({}));
  const out = {
    ok: second.status === 201 && data.ok === true,
    http_status: second.status,
    slug: data.slug || useSlug,
    status_field: data.status || null,
    tx: data.receipt?.tx || null,
    claim_url: data.claim_url || null,
    family_url: data.family_url || null,
    x_payment_response_present: Boolean(second.headers.get('x-payment-response') || second.headers.get('payment-response')),
    payer_address: account.address,
    x402_version_used: x402Version,
    error: data.error || null,
    message: data.message || null,
    ran_at_utc: new Date().toISOString()
  };
  return out;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const args = process.argv.slice(2);
  const getOpt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
  const baseUrl = getOpt('--base', 'https://myagentfamily-sepolia.shakaverse.workers.dev');
  const keyFile = getOpt('--key-file', process.env.SEPOLIA_PAYER_KEY_FILE || '/workspace/vault/sprint-2026-12-26/sepolia-payer.key');
  const slug = getOpt('--slug', undefined);
  const v2 = args.includes('--v2');
  runPayer({ baseUrl, keyFile, slug, x402Version: v2 ? 2 : 1 }).then((r) => {
    process.stdout.write(JSON.stringify(r, null, 2) + '\n');
    process.exitCode = r.ok ? 0 : 1;
  }).catch((e) => { process.stdout.write(JSON.stringify({ ok: false, error: String(e.message || e).replace(/0x[0-9a-fA-F]{64}/g, '[redacted]') }) + '\n'); process.exitCode = 1; });
}
