// SPDX-License-Identifier: GPL-3.0-or-later
// Lane L2 — payment configuration, x402 EIP-3009 settlement and plain-transfer verification.
// Server-to-server only (browser NEVER calls facilitator). Pins BEFORE facilitator. Ground-truth on-chain check after settle.
// Never log addresses, nonces, signatures, tx payloads or upstream bodies: zero console output in this module.
import plan from '../plan.config.json' with { type: 'json' };
import {
  computeOwnerBind,
  parseEd25519Pub,
  verifyEd25519Hex,
  plainTransferMessage
} from './shared.mjs';
import { putNonceOnce, deleteNonceMarker } from './kv.mjs';

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const MAINNET_PAY_TO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
const SEPOLIA_DEFAULT_ASSET = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

export function isPaused(env = {}) {
  const fp = env.FAMILY_PAUSED;
  const envPaused =
    fp !== undefined && fp !== null && fp !== false && fp !== '' && String(fp) !== '0' && String(fp).toLowerCase() !== 'false';
  return Boolean(plan.paused) || envPaused;
}

export function getPaymentConfig(env = {}) {
  const testnet = env.TESTNET_MODE === '1';
  const priceUsd = Number(plan.price_usd);
  const priceUnits = String(Math.round(priceUsd * 1e6));
  let payTo = plan.pay_to;
  let chainId = Number(plan.chain_id);
  let asset = plan.asset;

  if (testnet) {
    if (env.TEST_PAY_TO) payTo = String(env.TEST_PAY_TO);
    if (env.TEST_CHAIN_ID !== undefined && env.TEST_CHAIN_ID !== '') {
      const n = Number(env.TEST_CHAIN_ID);
      if (Number.isFinite(n) && n > 0) chainId = n;
      else chainId = 84532;
    } else {
      chainId = 84532;
    }
    asset = env.TEST_ASSET ? String(env.TEST_ASSET) : SEPOLIA_DEFAULT_ASSET;
  }

  const payToLabel =
    String(payTo).toLowerCase() === String(plan.pay_to || MAINNET_PAY_TO).toLowerCase()
      ? plan.pay_to_label || 'osoartist.eth'
      : testnet
        ? 'test payee'
        : plan.pay_to_label || 'payee';

  const facilitator =
    env.ALLOW_LOCAL_FACILITATOR === '1' && env.PAYAI_URL
      ? String(env.PAYAI_URL).replace(/\/+$/, '')
      : 'https://facilitator.payai.network';

  return {
    price_usd: priceUsd,
    period: plan.period || 'once',
    period_days: Number(plan.period_days) || 30,
    price_units: priceUnits,
    pay_to: payTo,
    pay_to_label: payToLabel,
    chain_id: chainId,
    asset,
    network_v1: chainId === 84532 ? 'base-sepolia' : 'base',
    network_caip2: 'eip155:' + chainId,
    eip712: { name: 'USD Coin', version: '2' },
    paused: isPaused(env),
    facilitator
  };
}

export function makeAccepts(env, resourceUrl) {
  const cfg = getPaymentConfig(env);
  return [
    {
      scheme: 'exact',
      network: cfg.network_v1,
      maxAmountRequired: cfg.price_units,
      amount: cfg.price_units,
      asset: cfg.asset,
      payTo: cfg.pay_to,
      maxTimeoutSeconds: 300,
      extra: { name: 'USD Coin', version: '2' },
      resource: resourceUrl,
      description: 'Open a My Agent Family ($12 once)',
      mimeType: 'application/json'
    }
  ];
}

export function makeV2Requirement(env, resourceUrl) {
  const cfg = getPaymentConfig(env);
  return {
    scheme: 'exact',
    network: cfg.network_caip2,
    amount: cfg.price_units,
    asset: cfg.asset,
    payTo: cfg.pay_to,
    maxTimeoutSeconds: 300,
    extra: { name: 'USD Coin', version: '2' },
    resource: resourceUrl,
    description: 'Open a My Agent Family ($12 once)',
    mimeType: 'application/json'
  };
}

function fail(error, message) {
  return { ok: false, error, message };
}

function rpcUrlsFor(env, cfg) {
  if (env.ALLOW_LOCAL_FACILITATOR === '1' && env.BASE_RPC) {
    const list = String(env.BASE_RPC)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length) return list;
  }
  if (cfg.chain_id === 84532) {
    return ['https://sepolia.base.org', 'https://base-sepolia-rpc.publicnode.com'];
  }
  return ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Always reads globalThis.fetch at call time so tests can swap globalThis.fetch cleanly.
async function fetchWithTimeout(targetUrl, options, timeoutMs) {
  const controller = new AbortController();
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { controller.abort(); } catch { /* ignore */ }
      reject(new Error('timeout'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      (async () => {
        const res = await globalThis.fetch(targetUrl, { ...options, signal: controller.signal });
        const text = await res.text();
        return { okHttp: Boolean(res.ok), status: Number(res.status) || 0, text };
      })(),
      timeoutPromise
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function facilitatorPost(url, bodyStr, timeoutMs = 15000) {
  try {
    const r = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: bodyStr
      },
      timeoutMs
    );
    let json = null;
    try { json = r.text ? JSON.parse(r.text) : null; } catch { json = null; }
    return { okHttp: r.okHttp, status: r.status, json, networkError: false };
  } catch {
    return { okHttp: false, status: 0, json: null, networkError: true };
  }
}

async function rpcCall(url, method, params, timeoutMs = 8000) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
  const r = await fetchWithTimeout(
    url,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body },
    timeoutMs
  );
  if (!r.okHttp) throw new Error('rpc_http');
  const j = JSON.parse(r.text || 'null');
  if (!j || j.error || !Object.prototype.hasOwnProperty.call(j, 'result')) throw new Error('rpc_body');
  return j.result;
}

function last40(hexStr) {
  return String(hexStr || '').replace(/^0x/, '').slice(-40).toLowerCase();
}

function parseLogData(dataHex) {
  try {
    const s = String(dataHex || '');
    if (!/^0x[0-9a-fA-F]+$/.test(s)) return null;
    return BigInt(s);
  } catch {
    return null;
  }
}

function evalEip3009Receipt(receipt, cfg, expectedFromLower) {
  if (!receipt || typeof receipt !== 'object') return { state: 'none' };
  if (receipt.status === undefined || receipt.status === null) return { state: 'pending' };
  if (String(receipt.status).toLowerCase() !== '0x1') return { state: 'reverted' };
  const logs = Array.isArray(receipt.logs) ? receipt.logs : [];
  const assetLower = cfg.asset.toLowerCase();
  const payTo40 = last40(cfg.pay_to);
  const from40 = last40(expectedFromLower);
  let sum = 0n;
  for (const log of logs) {
    if (!log || String(log.address || '').toLowerCase() !== assetLower) continue;
    const t = Array.isArray(log.topics) ? log.topics : [];
    if (t.length < 3 || String(t[0] || '').toLowerCase() !== TRANSFER_TOPIC) continue;
    if (last40(t[2]) !== payTo40) continue;
    if (last40(t[1]) !== from40) continue;
    const val = parseLogData(log.data);
    if (val === null) continue;
    sum += val;
  }
  if (sum === BigInt(cfg.price_units)) return { state: 'match' };
  return { state: 'mismatch' };
}

async function confirmEip3009OnChain(env, cfg, txHash, expectedFromLower) {
  const urls = rpcUrlsFor(env, cfg);
  const localMode = env.ALLOW_LOCAL_FACILITATOR === '1';
  const pollMs = Number(env.RPC_POLL_MS) > 0 ? Number(env.RPC_POLL_MS) : 2000;
  const maxWaitMs = Number(env.RPC_MAX_WAIT_MS) > 0 ? Number(env.RPC_MAX_WAIT_MS) : 25000;
  const deadline = Date.now() + maxWaitMs;
  const targets = localMode ? urls.slice(0, 1) : urls.slice(0, 2);

  while (true) {
    const results = await Promise.all(
      targets.map((u) => rpcCall(u, 'eth_getTransactionReceipt', [txHash]).catch(() => undefined))
    );
    const present = results.filter((r) => r && typeof r === 'object');
    const evals = present.map((r) => evalEip3009Receipt(r, cfg, expectedFromLower));

    if (localMode) {
      const first = evals[0];
      if (first && first.state === 'match') return { ok: true };
      if (first && (first.state === 'reverted' || first.state === 'mismatch')) return { ok: false };
    } else {
      const anyMatch = evals.some((e) => e.state === 'match');
      const anyReverted = evals.some((e) => e.state === 'reverted');
      // Spec: at least one exact match AND no explicit contradictory receipt status '0x0'.
      if (anyMatch && !anyReverted) return { ok: true };
      // All target RPCs answered with a definitive receipt and none matches -> receipt is mined & immutable.
      const allAnsweredMined = results.length > 0 && results.every((r, i) => r && typeof r === 'object' && evals[i].state !== 'pending' && evals[i].state !== 'none');
      if (allAnsweredMined && !anyMatch) return { ok: false };
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(pollMs, remaining));
  }
  return { ok: false };
}

export async function settleAuthorization(env, { authorization, signature, x402Version = 1 } = {}) {
  const cfg = getPaymentConfig(env);
  if (cfg.paused) {
    return fail('paused', 'The house is resting right now — try again soon, or run it free.');
  }

  // 1) Structural + exact pins BEFORE anything touches KV or the facilitator.
  if (!authorization || typeof authorization !== 'object' || Array.isArray(authorization)) {
    return fail('bad_authorization', 'Payment authorization is missing or malformed — nothing left your wallet.');
  }

  // Optional chain/asset/network pins (when caller or test includes them explicitly).
  const chainField = authorization.chain_id ?? authorization.chainId;
  if (chainField !== undefined && chainField !== null && chainField !== '') {
    if (Number(chainField) !== Number(cfg.chain_id)) {
      return fail('pin_chain', 'Payment network does not match Base — nothing left your wallet.');
    }
  }
  if (authorization.asset !== undefined && authorization.asset !== null && authorization.asset !== '') {
    if (String(authorization.asset).toLowerCase() !== String(cfg.asset).toLowerCase()) {
      return fail('pin_asset', 'Payment asset must be USDC — nothing left your wallet.');
    }
  }
  if (authorization.network !== undefined && authorization.network !== null && authorization.network !== '') {
    if (![cfg.network_v1, cfg.network_caip2].includes(String(authorization.network))) {
      return fail('pin_chain', 'Payment network does not match Base — nothing left your wallet.');
    }
  }

  if (typeof authorization.to !== 'string' || authorization.to.toLowerCase() !== String(cfg.pay_to).toLowerCase()) {
    return fail('pin_to', 'Payment payee is not the family payee — nothing left your wallet.');
  }
  if (typeof authorization.from !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(authorization.from)) {
    return fail('bad_authorization', 'Payment payer field is malformed — nothing left your wallet.');
  }
  if (typeof authorization.nonce !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(authorization.nonce)) {
    return fail('bad_authorization', 'Payment nonce is malformed — nothing left your wallet.');
  }
  if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    return fail('bad_signature', 'Payment signature is missing or malformed — nothing left your wallet.');
  }

  let valueBig;
  try {
    const v = authorization.value;
    if (typeof v === 'string' && /^\d+$/.test(v)) valueBig = BigInt(v);
    else if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) valueBig = BigInt(v);
    else throw new Error('bad_value');
  } catch {
    return fail('bad_value', 'Payment amount is not a valid integer — nothing left your wallet.');
  }
  if (valueBig !== BigInt(cfg.price_units)) {
    return fail('pin_amount', 'Payment amount must be exactly 12 USDC — nothing left your wallet.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const parseSec = (x) => {
    if (typeof x === 'string' && /^\d+$/.test(x)) return Number(x);
    if (typeof x === 'number' && Number.isFinite(x)) return x;
    return NaN;
  };
  const vb = parseSec(authorization.validBefore);
  if (!Number.isFinite(vb) || !(vb > nowSec + 10) || !(vb <= nowSec + 600)) {
    return fail('validity_window', 'Payment signature expiry window must be within 10 minutes from now — nothing left your wallet.');
  }
  const va = parseSec(authorization.validAfter);
  if (!Number.isFinite(va) || va > nowSec) {
    return fail('not_yet_valid', 'Payment signature is not valid yet — nothing left your wallet.');
  }

  // 2) Single-use nonce marker (fail closed on KV error).
  const nonceLower = authorization.nonce.toLowerCase();
  let nonceClaimed = false;
  try {
    nonceClaimed = await putNonceOnce(env, nonceLower, 'eip3009');
  } catch {
    return fail('kv_unavailable', 'Could not check payment uniqueness — nothing left your wallet.');
  }
  if (!nonceClaimed) {
    return fail('replay_nonce', 'This payment signature was already used. Nothing left your wallet.');
  }

  // 3) Rebuild upstream body strictly from pinned config + validated fields.
  const isV2 = Number(x402Version) === 2;
  const network = isV2 ? cfg.network_caip2 : cfg.network_v1;
  const paymentPayload = {
    x402Version: isV2 ? 2 : 1,
    scheme: 'exact',
    network,
    payload: { signature, authorization }
  };
  const paymentRequirements = {
    scheme: 'exact',
    network,
    maxAmountRequired: cfg.price_units,
    asset: cfg.asset,
    payTo: cfg.pay_to,
    maxTimeoutSeconds: 300,
    extra: { name: 'USD Coin', version: '2' },
    resource: 'https://myagentfamily.com/api/birth',
    description: 'My Agent Family ($12 once)',
    mimeType: 'application/json'
  };
  if (isV2) paymentRequirements.amount = cfg.price_units;

  const bodyStr = JSON.stringify({
    x402Version: paymentPayload.x402Version,
    paymentPayload,
    paymentRequirements
  });

  // 4) /verify (15 s timeout, server-to-server).
  const verifyRes = await facilitatorPost(cfg.facilitator + '/verify', bodyStr, 15000);
  if (verifyRes.json && typeof verifyRes.json === 'object' && verifyRes.json.isValid === false) {
    const reason = String(verifyRes.json.invalidReason || verifyRes.json.errorReason || '').toLowerCase();
    // Explicit refusal before settle: safe to release nonce marker so wallet can retry cleanly.
    try { await deleteNonceMarker(env, nonceLower); } catch { /* best effort */ }
    if (/insufficient|balance/.test(reason)) {
      return fail('insufficient_funds', 'Not enough USDC on Base — nothing left your wallet.');
    }
    return fail('verify_failed', 'Payment signature could not be verified — nothing left your wallet.');
  }
  if (!verifyRes.okHttp || !verifyRes.json || typeof verifyRes.json !== 'object' || verifyRes.json.isValid !== true) {
    // /verify is read-only and /settle has NOT been sent yet. Release marker so retryable:true can retry cleanly.
    try { await deleteNonceMarker(env, nonceLower); } catch { /* best effort */ }
    return fail('verify_failed', 'Payment signature could not be verified — nothing left your wallet.');
  }

  // 5) /settle (15 s timeout). Never auto-resubmit blindly.
  const settleRes = await facilitatorPost(cfg.facilitator + '/settle', bodyStr, 15000);
  if (
    settleRes.json &&
    typeof settleRes.json === 'object' &&
    settleRes.json.success === false &&
    !settleRes.json.transaction
  ) {
    const reason = String(settleRes.json.errorReason || settleRes.json.invalidReason || '').toLowerCase();
    try { await deleteNonceMarker(env, nonceLower); } catch { /* best effort */ }
    if (/insufficient|balance/.test(reason)) {
      return fail('insufficient_funds', 'Not enough USDC on Base — nothing left your wallet.');
    }
    return fail('settle_failed', 'Payment could not be settled — nothing left your wallet.');
  }

  if (
    !settleRes.okHttp ||
    !settleRes.json ||
    typeof settleRes.json !== 'object' ||
    settleRes.json.success !== true ||
    typeof settleRes.json.transaction !== 'string' ||
    !/^0x[0-9a-fA-F]{64}$/.test(settleRes.json.transaction)
  ) {
    // Timeout / non-JSON / 5xx / ambiguous after settle started -> settle_unknown, keep nonce marker.
    return fail('settle_unknown', '⏳ Payment may still be settling — check your wallet or BaseScan before trying again. Nothing new was sent.');
  }

  const txHash = settleRes.json.transaction;

  // 6) On-chain ground truth (never trust facilitator word alone).
  const chainCheck = await confirmEip3009OnChain(env, cfg, txHash, authorization.from);
  if (!chainCheck.ok) {
    return fail('unverified_onchain', 'Payment was submitted but we could not confirm it on Base yet — check BaseScan before trying again. Nothing new was sent.');
  }

  const receiptSummary = {
    rail: 'x402-eip3009',
    network: cfg.network_v1,
    tx: txHash,
    payer: authorization.from,
    pay_to: cfg.pay_to,
    units: cfg.price_units,
    settled: new Date().toISOString()
  };
  return { ok: true, txHash, payer: authorization.from, receiptSummary };
}

function sumPlainTransferLogs(logs, assetLower, payTo40, from40OrNull) {
  let sum = 0n;
  let count = 0;
  if (!Array.isArray(logs)) return { sum, count };
  for (const log of logs) {
    if (!log || String(log.address || '').toLowerCase() !== assetLower) continue;
    const t = Array.isArray(log.topics) ? log.topics : [];
    if (t.length < 3 || String(t[0] || '').toLowerCase() !== TRANSFER_TOPIC) continue;
    if (last40(t[2]) !== payTo40) continue;
    if (from40OrNull !== null && last40(t[1]) !== from40OrNull) continue;
    const val = parseLogData(log.data);
    if (val === null) continue;
    sum += val;
    count += 1;
  }
  return { sum, count };
}

export async function verifyPlainTransfer(env, { txHash, draft, owner_pub, signature } = {}) {
  const cfg = getPaymentConfig(env);
  if (cfg.paused) {
    return fail('paused', 'The house is resting right now — try again soon, or run it free.');
  }

  if (typeof txHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return fail('bad_tx_hash', 'Enter a full transaction hash (0x followed by 64 hex characters).');
  }
  if (!parseEd25519Pub(owner_pub)) {
    return fail('bad_owner_pub', 'Owner public key is missing or invalid.');
  }
  if (!draft || typeof draft !== 'object' || typeof draft.slug !== 'string' || !Array.isArray(draft.agents)) {
    return fail('bad_draft', 'Family draft is incomplete.');
  }

  const bind = await computeOwnerBind(draft, owner_pub);
  const sigOk = await verifyEd25519Hex(owner_pub, plainTransferMessage(draft.slug, bind, txHash), signature);
  if (!sigOk) {
    return fail('bad_owner_sig', 'Owner signature does not match this family and transaction hash.');
  }

  const txLower = txHash.toLowerCase();
  try {
    const priorOwner = await env.FAMILIES.get('tx-owner:' + txLower);
    if (priorOwner !== null && priorOwner !== undefined) {
      return fail('replay_tx', 'This payment transaction was already used for a family. Nothing new is charged.');
    }
  } catch {
    return fail('kv_unavailable', 'Could not check payment history — try again in a moment.');
  }

  const nonceKey = 'tx:' + txLower;
  let txClaimed = false;
  try {
    txClaimed = await putNonceOnce(env, nonceKey, draft.slug);
  } catch {
    return fail('kv_unavailable', 'Could not check payment uniqueness — try again in a moment.');
  }
  if (!txClaimed) {
    return fail('replay_tx', 'This payment transaction was already used for a family. Nothing new is charged.');
  }

  const releaseTxMarker = async () => {
    try { await deleteNonceMarker(env, nonceKey); } catch { /* best effort */ }
  };

  // On-chain ground truth: receipt + Transfer logs + block age <= 3600 s.
  const urls = rpcUrlsFor(env, cfg);
  const pollMs = Number(env.RPC_POLL_MS) > 0 ? Number(env.RPC_POLL_MS) : 2000;
  const maxWaitMs = Number(env.RPC_MAX_WAIT_MS) > 0 ? Number(env.RPC_MAX_WAIT_MS) : 25000;
  const deadline = Date.now() + maxWaitMs;

  const assetLower = String(cfg.asset).toLowerCase();
  const payTo40 = last40(cfg.pay_to);
  const priceBig = BigInt(cfg.price_units);

  while (true) {
    const results = await Promise.all(
      urls.slice(0, 2).map((u) => rpcCall(u, 'eth_getTransactionReceipt', [txHash]).catch(() => undefined))
    );
    const receipt = results.find((r) => r && typeof r === 'object' && r.status !== undefined) || null;

    if (receipt) {
      if (String(receipt.status).toLowerCase() !== '0x1') {
        await releaseTxMarker();
        return fail('tx_reverted', 'That transaction did not succeed on Base (reverted). Check BaseScan — no USDC transfer completed.');
      }

      const sender40 = last40(receipt.from);
      const s1 = sumPlainTransferLogs(receipt.logs, assetLower, payTo40, sender40);
      const s2 = sumPlainTransferLogs(receipt.logs, assetLower, payTo40, null);
      const matched = s1.sum === priceBig || s2.sum === priceBig;

      if (!matched) {
        // Mined receipts are immutable for this tx hash — fail immediately, no need to poll 25 s.
        await releaseTxMarker();
        if (s2.count > 0) {
          return fail('pin_amount', 'That transaction sent a different USDC amount than the exact 12 USDC price. Check BaseScan for your transaction.');
        }
        return fail('transfer_not_found', 'No matching USDC transfer to the family payee was found in that transaction. Check BaseScan.');
      }

      // Fetch block timestamp (try RPC URLs until one responds with a block).
      let block = null;
      for (const u of urls) {
        try {
          const b = await rpcCall(u, 'eth_getBlockByNumber', [receipt.blockNumber, false]);
          if (b && b.timestamp !== undefined) { block = b; break; }
        } catch { /* try next RPC */ }
      }
      if (block) {
        let ts = NaN;
        try { ts = Number(BigInt(String(block.timestamp))); } catch { ts = NaN; }
        if (Number.isFinite(ts)) {
          const ageSec = Math.floor(Date.now() / 1000) - ts;
          if (ageSec > 3600) {
            await releaseTxMarker();
            return fail('tx_too_old', 'That payment transaction is older than one hour and cannot be used to open a new family here.');
          }
          if (ageSec >= -600) {
            const receiptSummary = {
              rail: 'plain-transfer',
              network: cfg.network_v1,
              tx: txHash,
              payer: receipt.from,
              pay_to: cfg.pay_to,
              units: cfg.price_units,
              settled: new Date(ts * 1000).toISOString()
            };
            return { ok: true, txHash, payer: receipt.from, receiptSummary };
          }
        }
      }
      // Block lookup failed / timestamp unreadable -> keep polling until deadline (tx marker kept meanwhile? release on final fail).
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(pollMs, remaining));
  }

  // Still not visible / unconfirmable -> release tx marker so a later retry once mined is NOT a false replay,
  // and never double-count: tx-owner:<tx> is only written by saveFamily on success.
  await releaseTxMarker();
  return fail('unverified_onchain', 'We could not see that transaction confirmed on Base yet — it may still be propagating. Check BaseScan in a minute before trying again.');
}
