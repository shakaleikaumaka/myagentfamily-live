// SPDX-License-Identifier: GPL-3.0-or-later
// Local x402 mock facilitator for §F local harness ONLY (127.0.0.1).
// Unlike a naive stub, /verify really verifies EIP-712 signatures against paymentRequirements domain/asset,
// checks real USDC balanceOf and authorizationState on the local anvil Base fork, and /settle really submits
// USDC transferWithAuthorization on-chain (via a local throwaway relayer key) so Worker ground-truth checks see
// real receipts and real Transfer logs. Zero real money ever moves.
import http from 'node:http';
import {
  PROD_PAY_TO, PROD_PRICE_UNITS, USDC_BASE, CHAIN_ID_BASE, rpcCall, verifyEip3009Sig,
  usdcBalanceOf, USDC_MIN_ABI, giveAnvilEth, discoverUsdcBalanceSlot, setAnvilTokenBalance,
  sendSignedTx
} from '../qa-lib.mjs';
import { encodeFunctionData } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';

function chainIdFromNetwork(network, fallback) {
  const n = String(network || '');
  if (n.startsWith('eip155:')) return Number(n.split(':')[1]);
  if (n === 'base') return 8453;
  if (n === 'base-sepolia') return 84532;
  return Number(fallback || CHAIN_ID_BASE);
}

async function readJsonBody(req, limit = 256 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('body too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function extractPayment(body) {
  const pp = body?.paymentPayload || {};
  const inner = pp.payload || {};
  const auth = inner.authorization || (inner.from ? inner : null);
  const sig = inner.signature;
  const pr = body?.paymentRequirements || {};
  return { auth, sig, pr, x402Version: pp.x402Version || body?.x402Version || 1 };
}

export async function createMockFacilitator({
  anvilRpcUrl,
  usdc = USDC_BASE,
  chainId = CHAIN_ID_BASE,
  payTo = PROD_PAY_TO,
  priceUnits = PROD_PRICE_UNITS,
  host = '127.0.0.1',
  port = 18999,
  rpcFn = rpcCall
} = {}) {
  if (!anvilRpcUrl) throw new Error('createMockFacilitator requires anvilRpcUrl');
  const relayerKey = generatePrivateKey();
  const relayer = privateKeyToAccount(relayerKey);
  await giveAnvilEth(anvilRpcUrl, relayer.address, '0xde0b6b3a7640000', rpcFn);
  // Give relayer USDC too (for wrong-amount real-tx lie mode).
  const slot = await discoverUsdcBalanceSlot({ rpcUrl: anvilRpcUrl, usdc, rpcFn });
  if (slot !== null) await setAnvilTokenBalance({ rpcUrl: anvilRpcUrl, token: usdc, slot, address: relayer.address, amountUnits: 500_000000n, rpcFn });

  const stats = { verifyCount: 0, settleCount: 0, supportedCount: 0, otherCount: 0 };
  const state = { mode: 'normal', invalidReason: 'insufficient_funds: insufficient balance', lastError: null, settledTxs: [], verifyResults: [] };

  const checkPinsAgainstRequirements = (auth, pr) => {
    if (!auth || !auth.from || !auth.to || !auth.nonce || !/^0x[0-9a-fA-F]{64}$/.test(auth.nonce)) return 'malformed authorization';
    if (pr.payTo && String(auth.to).toLowerCase() !== String(pr.payTo).toLowerCase()) return 'invalid payTo';
    const reqAmount = pr.maxAmountRequired ?? pr.amount;
    if (reqAmount !== undefined) {
      try { if (BigInt(auth.value) !== BigInt(reqAmount)) return 'invalid value'; } catch { return 'invalid value'; }
    }
    return null;
  };

  const runVerifyChecks = async ({ auth, sig, pr }) => {
    const pinErr = checkPinsAgainstRequirements(auth, pr);
    if (pinErr) return { isValid: false, invalidReason: pinErr };
    if (!sig || !/^0x[0-9a-fA-F]{130}$/.test(sig)) return { isValid: false, invalidReason: 'malformed signature' };
    const now = Math.floor(Date.now() / 1000);
    if (BigInt(auth.validBefore) <= BigInt(now + 1) || BigInt(auth.validBefore) > BigInt(now + 600)) return { isValid: false, invalidReason: 'validBefore window invalid' };
    if (BigInt(auth.validAfter) > BigInt(now)) return { isValid: false, invalidReason: 'not yet valid' };
    const domainChainId = chainIdFromNetwork(pr.network, chainId);
    const asset = pr.asset || usdc;
    const sigOk = await verifyEip3009Sig({
      address: auth.from,
      authorization: auth,
      signature: sig,
      chainId: domainChainId,
      asset,
      name: pr.extra?.name || 'USD Coin',
      version: pr.extra?.version || '2'
    });
    if (!sigOk) return { isValid: false, invalidReason: 'invalid_signature' };
    const bal = await usdcBalanceOf(anvilRpcUrl, asset, auth.from, rpcFn);
    if (bal < BigInt(auth.value)) return { isValid: false, invalidReason: 'insufficient_funds: insufficient balance on Base' };
    const authStateRaw = await rpcFn(anvilRpcUrl, 'eth_call', [{
      to: asset,
      data: encodeFunctionData({ abi: USDC_MIN_ABI, functionName: 'authorizationState', args: [auth.from, auth.nonce] })
    }, 'latest']);
    if (BigInt(authStateRaw) !== 0n) return { isValid: false, invalidReason: 'authorization nonce already used on-chain' };
    return { isValid: true, payer: auth.from };
  };

  const sendRelayerCall = async (to, data, gas = 150000n) => {
    // Serialize relayer transactions so nonce reads never race.
    const job = chainQueue.then(() => sendSignedTx({ rpcUrl: anvilRpcUrl, privateKey: relayerKey, to, data, gas, chainId: 8453, rpcFn, timeoutMs: 25000 }));
    chainQueue = job.catch(() => {});
    return job;
  };
  let chainQueue = Promise.resolve();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${host}:${port}`);
    const send = (status, obj) => {
      const text = JSON.stringify(obj);
      res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end(text);
    };
    try {
      if (req.method === 'GET' && url.pathname === '/supported') {
        stats.supportedCount++;
        return send(200, { kinds: [{ scheme: 'exact', network: 'base' }, { scheme: 'exact', network: 'eip155:8453' }], extensions: [], signers: {} });
      }
      if (req.method === 'POST' && url.pathname === '/verify') {
        stats.verifyCount++;
        let body;
        try { body = await readJsonBody(req); } catch { return send(200, { isValid: false, invalidReason: 'invalid json body' }); }
        if (state.mode === 'verify-500') return send(500, { error: 'MOCK_UPSTREAM_ERROR_CANARY_8f3a91' });
        if (state.mode === 'verify-invalid') return send(200, { isValid: false, invalidReason: state.invalidReason });
        if (state.mode === 'settle-wrong-amount-tx' || state.mode === 'settle-bad-txhash') {
          // Let pins pass so Worker reaches the faulty /settle path.
          const { auth } = extractPayment(body);
          if (auth && String(auth.to).toLowerCase() === String(prTo(body, payTo)).toLowerCase()) return send(200, { isValid: true, payer: auth.from });
        }
        const out = await runVerifyChecks(extractPayment(body));
        state.verifyResults.push({ isValid: out.isValid, invalidReason: out.invalidReason || null });
        if (state.verifyResults.length > 200) state.verifyResults.shift();
        return send(200, out);
      }
      if (req.method === 'POST' && url.pathname === '/settle') {
        stats.settleCount++;
        let body;
        try { body = await readJsonBody(req); } catch { return send(200, { success: false, errorReason: 'invalid json body' }); }
        const { auth, pr } = extractPayment(body);
        if (state.mode === 'settle-500') return send(500, { error: 'MOCK_SETTLE_ERROR_CANARY_2b7c44' });
        if (state.mode === 'settle-false') return send(200, { success: false, errorReason: 'mock_settle_false' });
        if (state.mode === 'settle-bad-txhash') return send(200, { success: true, transaction: '0x1234' });
        if (state.mode === 'settle-wrong-amount-tx') {
          // Real successful on-chain USDC transfer to payTo, but wrong amount (1 unit) and wrong sender (relayer).
          const payee = pr?.payTo || payTo;
          const data = encodeFunctionData({ abi: USDC_MIN_ABI, functionName: 'transfer', args: [payee, 1n] });
          const r = await sendRelayerCall(usdc, data, 100000n);
          if (r.receipt.status !== '0x1') return send(200, { success: false, errorReason: 'mock wrong-amount setup tx reverted' });
          state.settledTxs.push({ txHash: r.txHash, mode: 'wrong-amount-lie', units: '1' });
          return send(200, { success: true, transaction: r.txHash, network: pr?.network || 'base' });
        }
        if (!auth) return send(200, { success: false, errorReason: 'missing authorization' });
        const calldata = (() => {
          const h = String(body?.paymentPayload?.payload?.signature || '').replace(/^0x/, '');
          if (h.length !== 130) return null;
          let v = parseInt(h.slice(128, 130), 16); if (v < 27) v += 27;
          return encodeFunctionData({
            abi: USDC_MIN_ABI,
            functionName: 'transferWithAuthorization',
            args: [auth.from, auth.to, BigInt(auth.value), BigInt(auth.validAfter), BigInt(auth.validBefore), auth.nonce, v, '0x' + h.slice(0, 64), '0x' + h.slice(64, 128)]
          });
        })();
        if (!calldata) return send(200, { success: false, errorReason: 'bad signature format' });
        try {
          const r = await sendRelayerCall(usdc, calldata, 160000n);
          if (r.receipt.status === '0x1') {
            state.settledTxs.push({ txHash: r.txHash, mode: 'eip3009', units: String(auth.value) });
            return send(200, { success: true, transaction: r.txHash, network: pr?.network || 'base', payer: auth.from });
          }
          return send(200, { success: false, errorReason: 'execution_reverted_onchain' });
        } catch (e) {
          state.lastError = e?.message || String(e);
          return send(200, { success: false, errorReason: 'facilitator_rpc_error' });
        }
      }
      stats.otherCount++;
      return send(404, { error: 'not found' });
    } catch (e) {
      state.lastError = e?.message || String(e);
      return send(200, { isValid: false, success: false, invalidReason: 'facilitator_internal_error', errorReason: 'facilitator_internal_error' });
    }
  });

  function prTo(body, fallback) {
    return body?.paymentRequirements?.payTo || fallback;
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });
  const actualPort = server.address().port;

  return {
    server,
    host,
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    stats,
    state,
    relayerAddress: relayer.address,
    balanceSlot: slot,
    setMode(mode, opts = {}) {
      state.mode = mode || 'normal';
      if (opts.invalidReason) state.invalidReason = opts.invalidReason;
    },
    resetStats() {
      stats.verifyCount = 0;
      stats.settleCount = 0;
      stats.supportedCount = 0;
      stats.otherCount = 0;
    },
    async close() {
      try { server.closeAllConnections?.(); } catch { /* ignore */ }
      await new Promise((resolve) => server.close(() => resolve()));
    }
  };
}
