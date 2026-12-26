// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REAL local Anvil fork execution proof for Kleros Escrow V2 agent-to-agent hire.
 *
 * Runs `anvil --fork-url <Arbitrum One RPC> --port 8851` locally, forks REAL mainnet
 * `EscrowUniversal` (0x5D64Cb92c351e46615ce427015A2F1E0823A2402), REAL native USDC
 * (0xaf88d065e77c8cC2239327C5EDb3A432268e5831) and the REAL configured Kleros V2
 * `arbitrator()` contract. Every state-changing transaction returns a REAL local-fork
 * receipt (`eth_getTransactionReceipt`) with real tx hashes, block numbers and gas.
 *
 * $0 real money is spent: all state changes happen ONLY on 127.0.0.1:8851 fork state.
 * Public RPCs are used ONLY for keyless read-only `eth_call` / `eth_getLogs` / `eth_getCode`
 * and as the anvil `--fork-url` backing store. Nothing is ever broadcast to mainnet.
 *
 * Court ruling simulation (Scenario C) impersonates `arbitrator()` via anvil's
 * `anvil_impersonateAccount` ONLY on the local fork — explicitly NOT a real jury verdict.
 *
 * Usage: node packages/kleros-escrow/run-fork-proof.mjs
 */

import { spawn } from 'node:child_process';
import net from 'node:net';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createPublicClient,
  createWalletClient,
  http,
  encodeFunctionData,
  decodeFunctionResult,
  parseEventLogs,
  parseAbi,
  keccak256,
  encodePacked,
  formatEther,
} from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { arbitrum } from 'viem/chains';

import {
  ADDRESSES,
  buildEscrowJobPlan,
  buildReleaseCall,
  buildDisputeEscalationPlan,
  usdcToUnits,
  unitsToUsdc,
} from './calls.mjs';
import { ESCROW_ABI } from './abi.mjs';
import { buildJobSpec, parseJobUri } from './job-spec.mjs';
import {
  wrapDeliverable,
  checkDeliverableAgainstSpec,
  computeDeliverableHash,
  buildEvidenceBundle,
} from './verify-delivery.mjs';
import { evaluateCertificate, DISCLAIMER } from '../peps/rules.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROOF_DIR = join(HERE, 'proof');
const ANVIL_BIN = process.env.ANVIL_BIN || '/workspace/.foundry/bin/anvil';
const PORT = 8851;
const LOCAL_RPC = `http://127.0.0.1:${PORT}`;
const UPSTREAM_RPCS = [
  process.env.ARB_FORK_RPC || 'https://arb1.arbitrum.io/rpc',
  'https://arbitrum-one-rpc.publicnode.com',
].filter((v, i, a) => a.indexOf(v) === i);

const WINDOW_START_ISO = '2026-12-26T01:00:00.000Z';
const WINDOW_END_ISO = '2026-12-27T01:00:00.000Z';

const LABEL =
  'Executed on local Anvil fork of Arbitrum One — real Kleros EscrowUniversal & real USDC contracts on fork state; $0 real money spent; no mainnet transactions broadcast';

const SIMULATION_NOTE =
  'Fork-only simulation of court ruling via anvil_impersonateAccount on the arbitrator address — NOT a real Kleros jury verdict; proves EscrowUniversal handles the arbitrator ruling callback and releases funds accordingly.';

// Extra read/event fragments used ONLY by this proof script (same Sourcify-verified sources).
const EXTRA_ESCROW_ABI = parseAbi([
  'function AMOUNT_OF_CHOICES() view returns (uint256)',
  'function feeTimeout() view returns (uint256)',
  'function settlementTimeout() view returns (uint256)',
  'function templateId() view returns (uint256)',
  'function disputeIDtoTransactionID(uint256) view returns (uint256)',
  'function getPayouts(uint256 _transactionID, uint8 _winningParty) view returns (uint256 buyerPayout, uint256 buyerPayoutToken, uint256 sellerPayout, uint256 sellerPayoutToken)',
  'function rule(uint256 _disputeID, uint256 _ruling)',
  'event ERC20TransactionCreated(uint256 indexed _transactionID, string _transactionUri, address indexed _buyer, address indexed _seller, address _token, uint256 _amount, uint256 _deadline)',
  'event Payment(uint256 indexed _transactionID, uint256 _amount, address _party)',
  'event SettlementProposed(uint256 indexed _transactionID, uint8 _party, uint256 _amount)',
  'event HasToPayFee(uint256 indexed _transactionID, uint8 _party)',
  'event DisputeRequest(address indexed _arbitrator, uint256 indexed _arbitratorDisputeID, uint256 _externalDisputeID, uint256 _templateId, string _templateUri)',
  'event TransactionResolved(uint256 indexed _transactionID, uint8 indexed _resolution)',
  'event Ruling(address indexed _arbitrator, uint256 indexed _disputeID, uint256 _ruling)',
]);

const ESCROW_EVENTS_ABI = EXTRA_ESCROW_ABI.filter((x) => x.type === 'event');

const ARBITRATOR_VIEW_ABI = parseAbi([
  'function arbitrationCost(bytes) view returns (uint256)',
]);

const ERC20_FULL_ABI = parseAbi([
  'function approve(address spender, uint256 value) returns (bool)',
  'function transfer(address to, uint256 value) returns (bool)',
  'function balanceOf(address account) view returns (uint256)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isPortOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch { /* ignore */ }
      resolve(val);
    };
    sock.setTimeout(700);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(port, host);
  });
}

async function ethCallRaw(rpcUrl, to, data) {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to, data }, 'latest'],
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`rpc_http_${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`rpc_error_${j.error.code}`);
  return j.result;
}

function hexToBigIntString(hexStr) {
  return BigInt(hexStr).toString();
}

async function sha256HexText(text) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function jBig(v) {
  return BigInt(v).toString();
}

function txSummary(receipt, hash) {
  return {
    tx_hash: receipt.transactionHash || hash,
    block_number: Number(receipt.blockNumber),
    block_hash: receipt.blockHash,
    gas_used: jBig(receipt.gasUsed),
    status: receipt.status,
    from: receipt.from,
    to: receipt.to,
  };
}

async function main() {
  const startedAtUtc = new Date().toISOString();
  if (await isPortOpen(PORT)) {
    throw new Error(`port_${PORT}_already_in_use_refusing_to_touch_foreign_process`);
  }

  mkdirSync(PROOF_DIR, { recursive: true });

  const ESCROW = ADDRESSES[42161].escrowUniversal;
  const USDC = ADDRESSES[42161].usdc;

  const publicClient = createPublicClient({
    chain: arbitrum,
    transport: http(LOCAL_RPC, { timeout: 60_000, retryCount: 2 }),
  });

  const allTxHashes = [];
  const txSet = new Set();
  const recordTx = (hash) => {
    if (hash && !txSet.has(hash.toLowerCase())) {
      txSet.add(hash.toLowerCase());
      allTxHashes.push(hash);
    }
    return hash;
  };

  let anvilChild = null;
  let anvilLogTail = '';
  let usedUpstreamRpc = null;
  let cleanupInfo = { anvil_started: false, anvil_killed: false, port_8851_closed: false };

  const startAnvil = async (upstreamUrl) => {
    const child = spawn(
      ANVIL_BIN,
      [
        '--fork-url', upstreamUrl,
        '--port', String(PORT),
        '--host', '127.0.0.1',
        '--chain-id', '42161',
        '--silent',
      ],
      { detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    anvilChild = child;
    child.stdout.on('data', (d) => { anvilLogTail = (anvilLogTail + d.toString()).slice(-4000); });
    child.stderr.on('data', (d) => { anvilLogTail = (anvilLogTail + d.toString()).slice(-4000); });
    child.unref();

    const deadline = Date.now() + 75_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`anvil_exited_early_code_${child.exitCode}: ${anvilLogTail.slice(-600)}`);
      }
      try {
        const id = await publicClient.getChainId();
        if (id === 42161) {
          await publicClient.getBlockNumber();
          return child;
        }
      } catch {
        // not ready yet
      }
      await sleep(500);
    }
    throw new Error(`anvil_not_ready_within_75s: ${anvilLogTail.slice(-600)}`);
  };

  const killAnvil = async () => {
    const child = anvilChild;
    if (!child) return;
    cleanupInfo.anvil_started = true;
    cleanupInfo.anvil_pid = child.pid;
    if (child.exitCode === null) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch {
        try { child.kill('SIGTERM'); } catch { /* ignore */ }
      }
      const tEnd = Date.now() + 5000;
      while (Date.now() < tEnd && child.exitCode === null) {
        await sleep(150);
      }
      if (child.exitCode === null) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch {
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
        }
      }
      const tEnd2 = Date.now() + 3000;
      while (Date.now() < tEnd2 && child.exitCode === null) {
        await sleep(100);
      }
    }
    cleanupInfo.anvil_exit_code = child.exitCode;
    cleanupInfo.anvil_killed = child.exitCode !== null;

    const pEnd = Date.now() + 10_000;
    let closed = !(await isPortOpen(PORT));
    while (!closed && Date.now() < pEnd) {
      await sleep(200);
      closed = !(await isPortOpen(PORT));
    }
    cleanupInfo.port_8851_closed = closed;
    anvilChild = null;
  };

  // In-memory ephemeral EOAs — private keys never logged, never written to disk.
  const buyerKey = generatePrivateKey();
  const sellerKey = generatePrivateKey();
  const buyer = privateKeyToAccount(buyerKey);
  const seller = privateKeyToAccount(sellerKey);
  const buyerWallet = createWalletClient({ account: buyer, chain: arbitrum, transport: http(LOCAL_RPC, { timeout: 60_000 }) });
  const sellerWallet = createWalletClient({ account: seller, chain: arbitrum, transport: http(LOCAL_RPC, { timeout: 60_000 }) });

  const walletFor = (actor) => {
    if (actor === 'buyer') return { wallet: buyerWallet, account: buyer };
    if (actor === 'seller') return { wallet: sellerWallet, account: seller };
    throw new Error(`unknown_actor_${actor}`);
  };

  const sendSigned = async (actor, { to, data, value = 0n, label }) => {
    const { wallet, account } = walletFor(actor);
    // On Arbitrum forks anvil's eth_estimateGas under-estimates L1-poster gas slightly between
    // estimate and execution (observed est 81516 vs real gasUsed 84316). Local fork gas costs $0,
    // so pass an explicit generous gas limit (2x estimate + 100k floor) to prevent false OOG reverts.
    // Real consumed gas is still recorded from each receipt's gasUsed field below.
    const estimated = await publicClient.estimateGas({ account: account.address, to, data, value });
    const gasLimit = estimated * 2n + 100_000n;
    const hash = await wallet.sendTransaction({ account, to, data, value, gas: gasLimit, chain: arbitrum });
    recordTx(hash);
    const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1, timeout: 60_000 });
    if (receipt.status !== 'success') {
      throw new Error(`tx_reverted_${label || 'unknown'}_${hash}`);
    }
    return { hash, receipt, summary: { label, actor, ...txSummary(receipt, hash) } };
  };

  const sendImpersonated = async ({ from, to, data, value = 0n, label }) => {
    await publicClient.request({ method: 'anvil_impersonateAccount', params: [from] });
    try {
      const tx = { from, to, gas: '0x' + (5_000_000n).toString(16) };
      if (data) tx.data = data;
      if (value > 0n) tx.value = `0x${value.toString(16)}`;
      const hash = await publicClient.request({ method: 'eth_sendTransaction', params: [tx] });
      recordTx(hash);
      const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1, timeout: 60_000 });
      if (receipt.status !== 'success') {
        throw new Error(`impersonated_tx_reverted_${label || 'unknown'}_${hash}`);
      }
      return { hash, receipt, summary: { label, impersonated_from: from, ...txSummary(receipt, hash) } };
    } finally {
      try {
        await publicClient.request({ method: 'anvil_stopImpersonatingAccount', params: [from] });
      } catch { /* ignore */ }
    }
  };

  const usdcBalance = async (addr) =>
    publicClient.readContract({ address: USDC, abi: ERC20_FULL_ABI, functionName: 'balanceOf', args: [addr] });

  const readTxStruct = async (txId) => {
    const raw = await publicClient.readContract({
      address: ESCROW,
      abi: ESCROW_ABI,
      functionName: 'transactions',
      args: [BigInt(txId)],
    });
    return {
      buyer: raw.buyer ?? raw[0],
      seller: raw.seller ?? raw[1],
      amount_units: jBig(raw.amount ?? raw[2]),
      settlementBuyer_units: jBig(raw.settlementBuyer ?? raw[3]),
      settlementSeller_units: jBig(raw.settlementSeller ?? raw[4]),
      deadline_epoch: jBig(raw.deadline ?? raw[5]),
      disputeID: jBig(raw.disputeID ?? raw[6]),
      buyerFee_wei: jBig(raw.buyerFee ?? raw[7]),
      sellerFee_wei: jBig(raw.sellerFee ?? raw[8]),
      lastFeePaymentTime: jBig(raw.lastFeePaymentTime ?? raw[9]),
      status: Number(raw.status ?? raw[10]),
      token: raw.token ?? raw[11],
    };
  };

  const parseEscrowEvents = (receipt, eventName) => {
    const logs = receipt.logs.filter((l) => l.address.toLowerCase() === ESCROW.toLowerCase());
    const parsed = parseEventLogs({ abi: ESCROW_EVENTS_ABI, logs, eventName, strict: false });
    return parsed.map((p) => {
      const out = {};
      for (const [k, v] of Object.entries(p.args)) {
        out[k] = typeof v === 'bigint' ? v.toString() : v;
      }
      return { eventName: p.eventName, args: out };
    });
  };

  const STATUS_NAMES = {
    0: 'NoDispute',
    1: 'WaitingSettlementBuyer',
    2: 'WaitingSettlementSeller',
    3: 'WaitingBuyer',
    4: 'WaitingSeller',
    5: 'DisputeCreated',
    6: 'TransactionResolved',
  };
  const RESOLUTION_NAMES = {
    0: 'TransactionExecuted',
    1: 'TimeoutByBuyer',
    2: 'TimeoutBySeller',
    3: 'RulingEnforced',
    4: 'SettlementReached',
  };
  const PARTY_ENUM = { None: 0, Buyer: 1, Seller: 2 };

  try {
    // --- Start local Anvil fork (retry fallback RPC if primary fails) ---
    let lastStartErr = null;
    for (const upstream of UPSTREAM_RPCS) {
      try {
        await startAnvil(upstream);
        usedUpstreamRpc = upstream;
        break;
      } catch (err) {
        lastStartErr = err;
        await killAnvil();
        anvilChild = null;
      }
    }
    if (!usedUpstreamRpc) throw lastStartErr || new Error('anvil_failed_to_start');

    const forkBlockBig = await publicClient.getBlockNumber();
    const forkBlockNumber = Number(forkBlockBig);
    const forkBlock = await publicClient.getBlock({ blockNumber: forkBlockBig });
    const forkChainId = await publicClient.getChainId();
    if (forkChainId !== 42161) throw new Error(`unexpected_fork_chain_id_${forkChainId}`);

    // --- Mainnet read-only config via keyless eth_call on public RPC, cross-checked on fork ---
    const mainnetRpc = UPSTREAM_RPCS[0];
    const abiFn = (name, args = []) => {
      const abi = [
        ...ESCROW_ABI,
        ...EXTRA_ESCROW_ABI.filter((x) => x.type === 'function'),
        ...ARBITRATOR_VIEW_ABI,
      ];
      const fn = abi.find((x) => x.type === 'function' && x.name === name);
      const data = encodeFunctionData({ abi: [fn], functionName: name, args });
      return { fn, data };
    };

    const readViaMainnetRpc = async (name, args = [], to = ESCROW) => {
      const { fn, data } = abiFn(name, args);
      const hex = await ethCallRaw(mainnetRpc, to, data);
      return decodeFunctionResult({ abi: [fn], functionName: name, data: hex });
    };
    const readViaFork = async (name, args = [], to = ESCROW) => {
      const { fn, data } = abiFn(name, args);
      const hex = await ethCallRaw(LOCAL_RPC, to, data);
      return decodeFunctionResult({ abi: [fn], functionName: name, data: hex });
    };

    const arbitratorAddr = await readViaMainnetRpc('arbitrator');
    const arbitratorExtraData = await readViaMainnetRpc('arbitratorExtraData');
    const feeTimeout = await readViaMainnetRpc('feeTimeout');
    const settlementTimeout = await readViaMainnetRpc('settlementTimeout');
    const templateId = await readViaMainnetRpc('templateId');
    const amountOfChoices = await readViaMainnetRpc('AMOUNT_OF_CHOICES');
    const amountCapsUsdc = await readViaMainnetRpc('amountCaps', [USDC]);
    const txCountAtFork = await readViaMainnetRpc('getTransactionCount');
    const arbitrationCost = await readViaMainnetRpc('arbitrationCost', [arbitratorExtraData], arbitratorAddr);

    const crossChecks = {
      arbitrator: (await readViaFork('arbitrator')).toLowerCase() === arbitratorAddr.toLowerCase(),
      arbitratorExtraData: (await readViaFork('arbitratorExtraData')) === arbitratorExtraData,
      feeTimeout: (await readViaFork('feeTimeout')) === feeTimeout,
      settlementTimeout: (await readViaFork('settlementTimeout')) === settlementTimeout,
      templateId: (await readViaFork('templateId')) === templateId,
      AMOUNT_OF_CHOICES: (await readViaFork('AMOUNT_OF_CHOICES')) === amountOfChoices,
      amountCaps: (await readViaFork('amountCaps', [USDC])) === amountCapsUsdc,
      arbitrationCost: (await readViaFork('arbitrationCost', [arbitratorExtraData], arbitratorAddr)) === arbitrationCost,
    };
    const crossCheckedEqual = Object.values(crossChecks).every(Boolean);

    const codeRes = await fetch(mainnetRpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getCode', params: [arbitratorAddr, 'latest'] }),
      signal: AbortSignal.timeout(25_000),
    }).then((r) => r.json());
    const arbitratorBytecodeHex = codeRes.result || '0x';
    const arbitratorBytecodeBytes = Math.max(0, (arbitratorBytecodeHex.length - 2) / 2);
    if (arbitratorBytecodeBytes <= 0) throw new Error('arbitrator_has_no_bytecode');

    const usdcSymbol = await publicClient.readContract({ address: USDC, abi: ERC20_FULL_ABI, functionName: 'symbol' });
    const usdcDecimals = await publicClient.readContract({ address: USDC, abi: ERC20_FULL_ABI, functionName: 'decimals' });

    const mainnetReadonlyConfig = {
      source_rpc: mainnetRpc,
      read_method: 'Keyless read-only eth_call and eth_getCode on Arbitrum One public RPC (read-only, $0); cross-checked via keyless eth_call against local fork RPC 127.0.0.1:8851',
      cross_checked_on_local_fork: crossChecks,
      cross_checked_on_local_fork_equal: crossCheckedEqual,
      escrow_universal: ESCROW,
      usdc: USDC,
      usdc_symbol: usdcSymbol,
      usdc_decimals: Number(usdcDecimals),
      arbitrator: arbitratorAddr,
      arbitrator_bytecode_bytes: arbitratorBytecodeBytes,
      arbitrator_bytecode_sha256: await sha256HexText(arbitratorBytecodeHex),
      arbitrator_extra_data: arbitratorExtraData,
      arbitration_cost_wei: jBig(arbitrationCost),
      arbitration_cost_eth: formatEther(arbitrationCost),
      fee_timeout_seconds: jBig(feeTimeout),
      settlement_timeout_seconds: jBig(settlementTimeout),
      template_id: jBig(templateId),
      amount_of_choices: Number(amountOfChoices),
      amount_caps_usdc_units: jBig(amountCapsUsdc),
      amount_caps_usdc: unitsToUsdc(amountCapsUsdc),
      get_transaction_count_at_fork: jBig(txCountAtFork),
      enums_from_types_sol: {
        Party: PARTY_ENUM,
        Status: STATUS_NAMES,
        Resolution: RESOLUTION_NAMES,
      },
    };
    if (!crossCheckedEqual) throw new Error('fork_config_differs_from_mainnet_readonly_config');

    // Pick escrow job USDC amount within amountCaps (2 USDC if cap allows).
    const desiredUnits = usdcToUnits('2');
    const jobUnits = amountCapsUsdc >= desiredUnits ? desiredUnits : amountCapsUsdc;
    if (jobUnits <= 0n) throw new Error('amount_cap_is_zero_cannot_create_usdc_job');

    // --- Fund buyer & seller EOAs on local fork ONLY (impersonated USDC holder + anvil_setBalance) ---
    const FIVE_ETH_WEI_HEX = '0x' + (5n * 10n ** 18n).toString(16);
    await publicClient.request({ method: 'anvil_setBalance', params: [buyer.address, FIVE_ETH_WEI_HEX] });
    await publicClient.request({ method: 'anvil_setBalance', params: [seller.address, FIVE_ETH_WEI_HEX] });

    // Find a recent USDC Transfer recipient holding > 100 USDC on Arbitrum One fork state.
    let holderAddress = null;
    const tryWindows = [2000n, 500n, 20000n];
    for (const win of tryWindows) {
      if (holderAddress) break;
      try {
        const fromBlock = forkBlockBig > win ? forkBlockBig - win : 0n;
        const rawLogs = await publicClient.request({
          method: 'eth_getLogs',
          params: [{
            address: USDC,
            topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'],
            fromBlock: '0x' + fromBlock.toString(16),
            toBlock: '0x' + forkBlockBig.toString(16),
          }],
        });
        const candidates = [...new Set(
          (Array.isArray(rawLogs) ? rawLogs : [])
            .filter((l) => l.topics && l.topics.length >= 3)
            .map((l) => '0x' + l.topics[2].slice(26)),
        )].reverse();
        for (const cand of candidates.slice(0, 80)) {
          if (cand.toLowerCase() === buyer.address.toLowerCase() || cand.toLowerCase() === seller.address.toLowerCase()) continue;
          const bal = await usdcBalance(cand);
          if (bal >= 200_000_000n) { // >= 200 USDC so 2 x 20 USDC leaves plenty
            holderAddress = cand;
            break;
          }
        }
      } catch {
        // try next window
      }
    }
    if (!holderAddress) {
      // Fallback: direct keyless JSON-RPC eth_getLogs filtered to USDC transfers INTO EscrowUniversal
      for (const rpcUrl of UPSTREAM_RPCS) {
        if (holderAddress) break;
        try {
          const blkHex = await fetch(rpcUrl, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
          }).then((r) => r.json()).then((j) => j.result);
          const latest = BigInt(blkHex);
          const topics = [
            '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
            null,
            '0x' + ESCROW.toLowerCase().slice(2).padStart(64, '0'),
          ];
          const r = await fetch(rpcUrl, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0', id: 2, method: 'eth_getLogs',
              params: [{ address: USDC, topics, fromBlock: '0x' + (latest - 50_000n).toString(16), toBlock: '0x' + latest.toString(16) }],
            }),
          }).then((res) => res.json());
          const arr = Array.isArray(r.result) ? r.result : [];
          for (const lg of arr.slice(-60).reverse()) {
            const cand = '0x' + lg.topics[1].slice(26);
            const bal = await usdcBalance(cand);
            if (bal >= 200_000_000n) { holderAddress = cand; break; }
          }
        } catch {
          // next rpc
        }
      }
    }
    if (!holderAddress) throw new Error('could_not_find_usdc_holder_on_fork');

    await publicClient.request({ method: 'anvil_setBalance', params: [holderAddress, FIVE_ETH_WEI_HEX] });
    const FUND_EACH_USDC = 20_000_000n; // 20 USDC each on local fork
    const fundingTransfers = [];
    for (const dest of [buyer.address, seller.address]) {
      const data = encodeFunctionData({ abi: ERC20_FULL_ABI, functionName: 'transfer', args: [dest, FUND_EACH_USDC] });
      const res = await sendImpersonated({ from: holderAddress, to: USDC, data, label: `fund ${dest === buyer.address ? 'buyer' : 'seller'} 20 USDC on fork (impersonated holder)` });
      fundingTransfers.push(res.summary);
    }
    const buyerInitialUsdc = await usdcBalance(buyer.address);
    const sellerInitialUsdc = await usdcBalance(seller.address);
    if (buyerInitialUsdc !== FUND_EACH_USDC || sellerInitialUsdc !== FUND_EACH_USDC) {
      throw new Error(`usdc_funding_mismatch_${buyerInitialUsdc}_${sellerInitialUsdc}`);
    }

    const funding = {
      method: 'anvil_setBalance (5 ETH local fork gas per EOA) + anvil_impersonateAccount on a real USDC Transfer recipient (balance > 100 USDC verified on fork) sending USDC.transfer via eth_sendTransaction on 127.0.0.1 ONLY',
      usdc_holder_impersonated_on_fork_only: holderAddress,
      eth_set_per_eoa_wei: jBig(5n * 10n ** 18n),
      usdc_sent_to_each_eoa_units: jBig(FUND_EACH_USDC),
      buyer_address: buyer.address,
      seller_address: seller.address,
      buyer_eth_balance_wei: jBig(await publicClient.getBalance({ address: buyer.address })),
      seller_eth_balance_wei: jBig(await publicClient.getBalance({ address: seller.address })),
      test_keys_note: 'Buyer and seller EOAs use ephemeral random private keys generated in memory for this local run only; private keys are never logged or written to any file.',
      funding_txs: fundingTransfers,
    };

    // Helper to create + fund an escrow job through our own buildEscrowJobPlan
    const createEscrowJob = async ({ label, inputObj, serviceLabel, deadlineHours = 24 }) => {
      const inputCanonical = JSON.stringify(inputObj);
      const inputSha = await sha256HexText(inputCanonical);
      const createdAt = new Date().toISOString();
      const jobSpec = buildJobSpec({
        service: 'peps-coa-paperwork',
        inputSha256: inputSha,
        buyerAgent: { name: 'L11 Buyer Agent (machine on local fork)', home: 'local-anvil-fork' },
        sellerAgent: { name: 'Peps 🧪', home: 'local-anvil-fork' },
        deadlineHours,
        createdAt,
      });
      const jobPlan = buildEscrowJobPlan({
        chainId: 42161,
        amountUsdc: unitsToUsdc(jobUnits),
        jobSpec,
        buyer: buyer.address,
        seller: seller.address,
        deadlineEpoch: jobSpec.deadline_epoch,
      });
      if (jobPlan.escrow.toLowerCase() !== ESCROW.toLowerCase() || jobPlan.token.toLowerCase() !== USDC.toLowerCase()) {
        throw new Error('job_plan_target_not_on_allowlist');
      }

      const escrowBefore = await usdcBalance(ESCROW);
      const buyerBefore = await usdcBalance(buyer.address);
      const sellerBefore = await usdcBalance(seller.address);

      const s1 = jobPlan.steps[0];
      const approveTx = await sendSigned('buyer', { to: s1.to, data: s1.data, value: BigInt(s1.value), label: `${label}: step1 approve` });
      const s2 = jobPlan.steps[1];
      const createTx = await sendSigned('buyer', { to: s2.to, data: s2.data, value: BigInt(s2.value), label: `${label}: step2 createERC20Transaction` });

      const createdEvents = parseEscrowEvents(createTx.receipt, 'ERC20TransactionCreated');
      if (createdEvents.length !== 1) throw new Error(`expected_1_created_event_got_${createdEvents.length}`);
      const ev = createdEvents[0].args;
      const transactionId = BigInt(ev._transactionID);
      if (ev._transactionUri !== jobPlan.job_uri) throw new Error('onchain_job_uri_mismatch');
      if (BigInt(ev._amount) !== jobUnits) throw new Error('onchain_amount_mismatch');
      if (ev._buyer.toLowerCase() !== buyer.address.toLowerCase() || ev._seller.toLowerCase() !== seller.address.toLowerCase()) {
        throw new Error('onchain_parties_mismatch');
      }
      const parsedUriBack = parseJobUri(ev._transactionUri);
      if (parsedUriBack.input_sha256 !== jobSpec.input_sha256 || parsedUriBack.spec !== 'ohana-agent-job/0.1') {
        throw new Error('parseJobUri_onchain_roundtrip_failed');
      }

      const escrowAfterCreate = await usdcBalance(ESCROW);
      if (escrowAfterCreate - escrowBefore !== jobUnits) throw new Error('escrow_usdc_balance_delta_wrong');
      const txStructAfterCreate = await readTxStruct(transactionId);

      return {
        label,
        input_object: inputObj,
        input_sha256: inputSha,
        job_spec: jobSpec,
        job_uri: jobPlan.job_uri,
        plan_summary: {
          unsigned: jobPlan.unsigned,
          never_sent_by_module: jobPlan.never_sent_by_module,
          chain_id: jobPlan.chain_id,
          escrow: jobPlan.escrow,
          token: jobPlan.token,
          amount_units: jobPlan.amount_units,
          amount_usdc: jobPlan.amount_usdc,
          deadline_epoch: jobPlan.deadline_epoch,
          labels: jobPlan.labels,
        },
        transaction_id: jBig(transactionId),
        transaction_id_number: Number(transactionId),
        approve_tx_hash: approveTx.hash,
        create_tx_hash: createTx.hash,
        txs: [approveTx.summary, createTx.summary],
        erc20_transaction_created_event: ev,
        tx_struct_after_create: txStructAfterCreate,
        balances_before_units: { escrow: jBig(escrowBefore), buyer: jBig(buyerBefore), seller: jBig(sellerBefore) },
        balances_after_create_units: { escrow: jBig(escrowAfterCreate) },
        escrow_usdc_increase_units: jBig(escrowAfterCreate - escrowBefore),
      };
    };

    // =========================================================================
    // SCENARIO A — happy_path
    // =========================================================================
    const todayIso = new Date().toISOString().slice(0, 10);
    const goodInput = {
      peptide_name: 'Fictional Peptide Alpha L11',
      batch_id: 'L11-FORK-GOOD-001',
      purity_percent: 99.2,
      coa_date: todayIso,
      lab_name: 'Example L11 Lab (fictional name)',
    };
    const goodVerdict = evaluateCertificate(goodInput);
    if (goodVerdict.status !== 'GOOD' || goodVerdict.disclaimer !== DISCLAIMER) {
      throw new Error(`unexpected_peps_good_verdict_${goodVerdict.status}`);
    }

    const happyJob = await createEscrowJob({
      label: 'scenarioA_happy_path',
      inputObj: goodInput,
    });
    const txIdA = BigInt(happyJob.transaction_id);
    const deliverableA = wrapDeliverable(goodVerdict, happyJob.job_spec);
    const checkA = await checkDeliverableAgainstSpec(happyJob.job_spec, deliverableA);
    if (!checkA.conforms) throw new Error(`happy_deliverable_failed_spec_${JSON.stringify(checkA.reasons)}`);

    const sellerBeforeRelease = await usdcBalance(seller.address);
    const buyerBeforeRelease = await usdcBalance(buyer.address);
    const escrowBeforeRelease = await usdcBalance(ESCROW);

    const releaseCall = buildReleaseCall({ chainId: 42161, transactionId: txIdA, amountUnits: jobUnits });
    const releaseTx = await sendSigned('buyer', {
      to: releaseCall.to,
      data: releaseCall.data,
      value: BigInt(releaseCall.value),
      label: 'scenarioA: buyer pay (release 2 USDC to seller)',
    });

    const sellerAfterRelease = await usdcBalance(seller.address);
    const buyerAfterRelease = await usdcBalance(buyer.address);
    const escrowAfterRelease = await usdcBalance(ESCROW);
    const sellerDelta = sellerAfterRelease - sellerBeforeRelease;
    if (sellerDelta !== jobUnits) throw new Error(`seller_balance_delta_${sellerDelta}_expected_${jobUnits}`);
    if (escrowBeforeRelease - escrowAfterRelease !== jobUnits) throw new Error('escrow_release_outflow_mismatch');

    const resolvedEventsA = parseEscrowEvents(releaseTx.receipt, 'TransactionResolved');
    const paymentEventsA = parseEscrowEvents(releaseTx.receipt, 'Payment');
    const txStructAfterReleaseA = await readTxStruct(txIdA);
    if (!resolvedEventsA.some((e) => e.args._transactionID === jBig(txIdA) && Number(e.args._resolution) === 0)) {
      throw new Error('missing_TransactionExecuted_resolution_event');
    }
    if (txStructAfterReleaseA.status !== 6 || txStructAfterReleaseA.amount_units !== '0') {
      throw new Error('happy_tx_not_resolved_in_state');
    }

    const evidenceHappy = {
      ...(await buildEvidenceBundle(happyJob.job_spec, deliverableA, checkA.reasons, {
        note: 'Scenario A happy path — GOOD paperwork check deliverable conformed to ohana-agent-job/0.1; buyer released 2 USDC via EscrowUniversal.pay on local Arbitrum One fork.',
      })),
      scenario: 'happy_path',
      conforms: true,
      transaction_id: happyJob.transaction_id,
      deliverable: deliverableA,
      job_uri: happyJob.job_uri,
      release_tx_hash: releaseTx.hash,
      fork_block_number: forkBlockNumber,
      label: LABEL,
    };

    const happyPathScenario = {
      ...happyJob,
      deliverable: deliverableA,
      deliverable_conformance: checkA,
      release_call_human: releaseCall.human,
      release_tx_hash: releaseTx.hash,
      txs: [...happyJob.txs, releaseTx.summary],
      payment_events: paymentEventsA,
      transaction_resolved_events: resolvedEventsA.map((e) => ({
        ...e,
        resolution_name: RESOLUTION_NAMES[Number(e.args._resolution)],
      })),
      tx_struct_after_release: txStructAfterReleaseA,
      seller_balance_before_release_units: jBig(sellerBeforeRelease),
      seller_balance_after_release_units: jBig(sellerAfterRelease),
      seller_balance_delta_units: jBig(sellerDelta),
      seller_balance_delta_usdc: unitsToUsdc(sellerDelta),
      buyer_balance_before_release_units: jBig(buyerBeforeRelease),
      buyer_balance_after_release_units: jBig(buyerAfterRelease),
      escrow_balance_before_release_units: jBig(escrowBeforeRelease),
      escrow_balance_after_release_units: jBig(escrowAfterRelease),
      assertions_passed: [
        'escrow USDC balance increased by exactly 2 USDC on createERC20Transaction',
        'on-chain _transactionUri equals serializeJobUri(jobSpec) and roundtrips via parseJobUri',
        'evaluateCertificate GOOD deliverable wrapped via wrapDeliverable passes checkDeliverableAgainstSpec (conforms=true, reasons=[])',
        'buyer pay(txId, 2 USDC) increased seller USDC balance by exactly 2 USDC',
        'TransactionResolved(_resolution=0 TransactionExecuted) emitted and transaction.status == TransactionResolved (6)',
      ],
    };

    // =========================================================================
    // SCENARIO B — nonconforming_dispute (real Court V2 createDispute, DisputeRequest)
    // =========================================================================
    const nonconformingInput = {
      peptide_name: 'Fictional Peptide Beta L11',
      batch_id: 'L11-FORK-INPUT-002',
      purity_percent: 99.4,
      coa_date: todayIso,
      lab_name: 'Example L11 Lab (fictional name)',
    };
    const simulatedVerdictB = evaluateCertificate(nonconformingInput);
    const honestWrappedB = wrapDeliverable(simulatedVerdictB, {
      input_sha256: await sha256HexText(JSON.stringify(nonconformingInput)),
    });

    const nonconformingJob = await createEscrowJob({
      label: 'scenarioB_nonconforming_dispute',
      inputObj: nonconformingInput,
    });
    const txIdB = BigInt(nonconformingJob.transaction_id);

    // Simulated faulty agent output — deliberately violates spec (NOT Peps engine output).
    const deliverableB = {
      ...honestWrappedB,
      input_sha256: nonconformingJob.job_spec.input_sha256,
      checked_at: new Date().toISOString(),
      disclaimer: 'Simulated tampered disclaimer — bypasses paperwork warning (NOT a real Peps output).',
    };
    deliverableB.input_sha256 = 'f'.repeat(64); // tampered input hash (64 hex but wrong)
    const checkB = await checkDeliverableAgainstSpec(nonconformingJob.job_spec, deliverableB);
    if (checkB.conforms || !checkB.reasons.includes('input_hash_mismatch') || !checkB.reasons.includes('disclaimer_mismatch')) {
      throw new Error(`expected_nonconforming_reasons_got_${JSON.stringify(checkB)}`);
    }

    const evidenceNonconforming = {
      ...(await buildEvidenceBundle(nonconformingJob.job_spec, deliverableB, checkB.reasons, {
        note: 'Scenario B non-conforming deliverable — simulated faulty-agent output failed input_sha256 echo and required disclaimer criteria; buyer rejected release and escalated to Kleros Court V2 arbitration on local fork.',
      })),
      scenario: 'nonconforming_dispute',
      label: 'simulated non-conforming deliverable',
      simulation_disclaimer:
        'Simulated faulty-agent deliverable constructed by test harness by tampering fields — never produced by Peps rules.mjs and never medical advice.',
      conforms: checkB.conforms,
      deliverable: deliverableB,
      job_uri: nonconformingJob.job_uri,
      transaction_id: nonconformingJob.transaction_id,
      fork_block_number: forkBlockNumber,
      onchain_label: LABEL,
    };

    // Build escalation plan via our own calls.mjs (real external fn payArbitrationFeeBy* -> internal raiseDispute).
    const disputePlan = buildDisputeEscalationPlan({
      chainId: 42161,
      transactionId: txIdB,
      arbitrationCostWei: arbitrationCost,
      proposer: 'buyer',
      offerToSellerUnits: 0n,
      feeTimeoutSeconds: Number(feeTimeout),
      settlementTimeoutSeconds: Number(settlementTimeout),
    });

    const escalationTxs = [];
    const settlementEvents = [];
    const hasToPayFeeEvents = [];
    let disputeReceipt = null;
    let disputeTxSummary = null;

    for (const step of disputePlan.steps) {
      const sent = await sendSigned(step.actor, {
        to: step.to,
        data: step.data,
        value: BigInt(step.value),
        label: `scenarioB: ${step.kind} by ${step.actor}`,
      });
      escalationTxs.push(sent.summary);
      settlementEvents.push(...parseEscrowEvents(sent.receipt, 'SettlementProposed'));
      hasToPayFeeEvents.push(...parseEscrowEvents(sent.receipt, 'HasToPayFee'));
      if (step.kind === 'payArbitrationFeeByBuyer' && !disputeReceipt) {
        // Identify which fee payment actually emitted DisputeRequest.
        const dr = parseEscrowEvents(sent.receipt, 'DisputeRequest');
        if (dr.length > 0) {
          disputeReceipt = sent.receipt;
          disputeTxSummary = sent.summary;
        }
      } else {
        const dr = parseEscrowEvents(sent.receipt, 'DisputeRequest');
        if (dr.length > 0) {
          disputeReceipt = sent.receipt;
          disputeTxSummary = sent.summary;
        }
      }
    }

    if (!disputeReceipt) throw new Error('no_DisputeRequest_event_emitted_during_escalation');
    const disputeRequestEvents = parseEscrowEvents(disputeReceipt, 'DisputeRequest');
    if (disputeRequestEvents.length !== 1) throw new Error('expected_exactly_one_DisputeRequest');
    const drArgs = disputeRequestEvents[0].args;

    const arbitratorDisputeId = BigInt(drArgs._arbitratorDisputeID);
    const externalDisputeId = BigInt(drArgs._externalDisputeID);
    const expectedExternalId = BigInt(
      keccak256(encodePacked(['address', 'uint256'], [ESCROW, txIdB])),
    );
    if (externalDisputeId !== expectedExternalId) throw new Error('external_dispute_id_formula_mismatch');
    if (drArgs._arbitrator.toLowerCase() !== arbitratorAddr.toLowerCase()) throw new Error('dispute_request_arbitrator_mismatch');

    const txStructDisputedB = await readTxStruct(txIdB);
    if (txStructDisputedB.status !== 5) throw new Error(`expected_status_DisputeCreated_5_got_${txStructDisputedB.status}`);
    if (txStructDisputedB.disputeID !== jBig(arbitratorDisputeId)) throw new Error('struct_disputeID_mismatch');

    const mappedTxId = await publicClient.readContract({
      address: ESCROW,
      abi: EXTRA_ESCROW_ABI,
      functionName: 'disputeIDtoTransactionID',
      args: [arbitratorDisputeId],
    });
    if (jBig(mappedTxId) !== jBig(txIdB)) throw new Error(`disputeIDtoTransactionID_mismatch_${mappedTxId}`);

    const nonconformingScenario = {
      ...nonconformingJob,
      deliverable_label: 'simulated non-conforming deliverable',
      deliverable: deliverableB,
      deliverable_conformance: checkB,
      evidence_bundle_file: 'packages/kleros-escrow/proof/evidence-nonconforming.json',
      dispute_plan: {
        dispute_raising_internal_fn: disputePlan.dispute_raising_internal_fn,
        external_fee_functions: disputePlan.external_fee_functions,
        required_value_formula: disputePlan.required_value_formula,
        path_note: disputePlan.path_note,
        human: disputePlan.human,
        steps: disputePlan.steps.map((s) => ({
          step: s.step, actor: s.actor, kind: s.kind, to: s.to, value: s.value, human: s.human,
        })),
      },
      escalation_txs: escalationTxs,
      settlement_proposed_events: settlementEvents,
      has_to_pay_fee_events: hasToPayFeeEvents.map((e) => ({
        ...e,
        party_name: Number(e.args._party) === 1 ? 'Buyer' : Number(e.args._party) === 2 ? 'Seller' : 'None',
      })),
      dispute_raised: true,
      dispute_tx_hash: disputeTxSummary.tx_hash,
      dispute_tx: disputeTxSummary,
      dispute_request_event: {
        eventName: 'DisputeRequest',
        args: drArgs,
        _arbitrator: drArgs._arbitrator,
        _arbitratorDisputeID: drArgs._arbitratorDisputeID,
        _externalDisputeID: drArgs._externalDisputeID,
        _templateId: drArgs._templateId,
        _templateUri: drArgs._templateUri,
      },
      arbitrator_dispute_id: jBig(arbitratorDisputeId),
      external_dispute_id: jBig(externalDisputeId),
      external_dispute_id_verified_formula: 'uint256(keccak256(abi.encodePacked(escrowAddress, transactionID))) — recomputed and matched',
      dispute_id_to_transaction_id_verified: true,
      mapped_transaction_id: jBig(mappedTxId),
      arbitrator_address: arbitratorAddr,
      arbitration_cost_wei: jBig(arbitrationCost),
      arbitration_cost_eth: formatEther(arbitrationCost),
      total_arbitration_fees_paid_wei: jBig(arbitrationCost * 2n),
      tx_struct_at_dispute_created: txStructDisputedB,
      time_warp_used: false,
      time_warp_note: 'No evm_increaseTime needed: buyer proposed settlement (status WaitingSettlementSeller); seller paid arbitration fee immediately (EscrowUniversal lines 363–366 only enforce settlementTimeout for seller in WaitingSettlementBuyer); buyer then paid from WaitingBuyer (lines 330–333 only enforce settlementTimeout in WaitingSettlementSeller) → second fee triggered raiseDispute → arbitrator.createDispute. On mainnet if buyer pays first while WaitingSettlementSeller, buyer must wait settlementTimeout (' + jBig(settlementTimeout) + ' s) or use feeTimeout (' + jBig(feeTimeout) + ' s) timeouts.',
      dispute_left_open_for_scenario_c: true,
    };

    // =========================================================================
    // SCENARIO C — court_ruling_simulation_on_fork (impersonated arbitrator rule())
    // =========================================================================
    const getPayouts = async (txId, winningPartyUint8) =>
      publicClient.readContract({
        address: ESCROW,
        abi: EXTRA_ESCROW_ABI,
        functionName: 'getPayouts',
        args: [BigInt(txId), Number(winningPartyUint8)],
      });

    const runCourtRulingCase = async ({ caseLabel, txId, disputeId, ruling, expectedWinner }) => {
      const rulingBig = BigInt(ruling);
      const payouts = await getPayouts(txId, rulingBig);
      const bPayoutEth = Array.isArray(payouts) ? payouts[0] : payouts.buyerPayout;
      const bPayoutTok = Array.isArray(payouts) ? payouts[1] : payouts.buyerPayoutToken;
      const sPayoutEth = Array.isArray(payouts) ? payouts[2] : payouts.sellerPayout;
      const sPayoutTok = Array.isArray(payouts) ? payouts[3] : payouts.sellerPayoutToken;

      const buyerUsdcBefore = await usdcBalance(buyer.address);
      const sellerUsdcBefore = await usdcBalance(seller.address);
      const escrowUsdcBefore = await usdcBalance(ESCROW);
      const buyerEthBefore = await publicClient.getBalance({ address: buyer.address });
      const sellerEthBefore = await publicClient.getBalance({ address: seller.address });

      const ruleData = encodeFunctionData({
        abi: EXTRA_ESCROW_ABI,
        functionName: 'rule',
        args: [BigInt(disputeId), rulingBig],
      });

      // Impersonate arbitrator contract ONLY on local anvil fork.
      await publicClient.request({ method: 'anvil_impersonateAccount', params: [arbitratorAddr] });
      await publicClient.request({ method: 'anvil_setBalance', params: [arbitratorAddr, '0xDE0B6B3A7640000'] });
      let ruleHash;
      let ruleReceipt;
      try {
        ruleHash = await publicClient.request({
          method: 'eth_sendTransaction',
          params: [{
            from: arbitratorAddr,
            to: ESCROW,
            data: ruleData,
            value: '0x0',
            // Explicit generous gas on local fork: default ~60k gas under-funds the
            // EIP-150-capped USDC proxy transfer after the 2300-gas ETH fee refund,
            // which Kleros SafeERC20 low-level .call returns as false without reverting.
            gas: '0x' + (5_000_000n).toString(16),
          }],
        });
        recordTx(ruleHash);
        ruleReceipt = await publicClient.waitForTransactionReceipt({ hash: ruleHash, confirmations: 1, timeout: 60_000 });
      } finally {
        try {
          await publicClient.request({ method: 'anvil_stopImpersonatingAccount', params: [arbitratorAddr] });
        } catch { /* ignore */ }
      }
      if (!ruleReceipt || ruleReceipt.status !== 'success') {
        throw new Error(`rule_tx_failed_${caseLabel}_${ruleHash}`);
      }

      const buyerUsdcAfter = await usdcBalance(buyer.address);
      const sellerUsdcAfter = await usdcBalance(seller.address);
      const escrowUsdcAfter = await usdcBalance(ESCROW);
      const buyerEthAfter = await publicClient.getBalance({ address: buyer.address });
      const sellerEthAfter = await publicClient.getBalance({ address: seller.address });

      const buyerUsdcDelta = buyerUsdcAfter - buyerUsdcBefore;
      const sellerUsdcDelta = sellerUsdcAfter - sellerUsdcBefore;
      if (buyerUsdcDelta !== bPayoutTok || sellerUsdcDelta !== sPayoutTok) {
        throw new Error(`ruling_usdc_delta_mismatch_${caseLabel}: buyer ${buyerUsdcDelta}!=${bPayoutTok} seller ${sellerUsdcDelta}!=${sPayoutTok}`);
      }
      if (buyerEthAfter - buyerEthBefore !== bPayoutEth || sellerEthAfter - sellerEthBefore !== sPayoutEth) {
        throw new Error(`ruling_eth_fee_refund_mismatch_${caseLabel}`);
      }

      const rulingEvents = parseEscrowEvents(ruleReceipt, 'Ruling');
      const resolvedEvents = parseEscrowEvents(ruleReceipt, 'TransactionResolved');
      const txStructAfter = await readTxStruct(txId);
      if (txStructAfter.status !== 6 || txStructAfter.amount_units !== '0') {
        throw new Error(`ruling_did_not_resolve_tx_${caseLabel}`);
      }
      if (!rulingEvents.some((e) => e.args._disputeID === jBig(disputeId) && e.args._ruling === jBig(rulingBig))) {
        throw new Error(`missing_Ruling_event_${caseLabel}`);
      }
      if (!resolvedEvents.some((e) => e.args._transactionID === jBig(txId) && Number(e.args._resolution) === 3)) {
        throw new Error(`missing_RulingEnforced_resolution_${caseLabel}`);
      }
      if (expectedWinner === 'buyer' && !(buyerUsdcDelta > 0n)) throw new Error('expected_buyer_usdc_win_failed');
      if (expectedWinner === 'seller' && !(sellerUsdcDelta > 0n)) throw new Error('expected_seller_usdc_win_failed');

      return {
        case_label: caseLabel,
        simulation_note: SIMULATION_NOTE,
        impersonated_arbitrator_address: arbitratorAddr,
        impersonation_method: 'anvil_impersonateAccount on arbitrator() + eth_sendTransaction to EscrowUniversal.rule(disputeID, ruling) via JSON-RPC on 127.0.0.1:8851 only',
        ruling,
        ruling_party_enum_name: rulingBig === 1n ? 'Party.Buyer' : rulingBig === 2n ? 'Party.Seller' : 'Party.None (0 — split)',
        amount_of_choices: Number(amountOfChoices),
        dispute_id_passed_to_rule: jBig(disputeId),
        dispute_id_note: 'rule(_disputeID, _ruling) uses transaction.disputeID (returned by arbitrator.createDispute, indexed _arbitratorDisputeID in DisputeRequest and key of disputeIDtoTransactionID) — NOT _externalDisputeID.',
        transaction_id: jBig(txId),
        payout_mechanics_from_source: 'rule() emits Ruling and TransactionResolved(RulingEnforced=3) then calls internal executeRuling immediately (EscrowUniversal lines 423–434, 472–501) — USDC transfer and winning arbitration fee refund happen inside rule(); executeTransaction is NOT needed after rule().',
        get_payouts_preview_units: {
          buyer_eth_fee_refund_wei: jBig(bPayoutEth),
          buyer_token_units: jBig(bPayoutTok),
          seller_eth_fee_refund_wei: jBig(sPayoutEth),
          seller_token_units: jBig(sPayoutTok),
        },
        balances_before: {
          buyer_usdc_units: jBig(buyerUsdcBefore),
          seller_usdc_units: jBig(sellerUsdcBefore),
          escrow_usdc_units: jBig(escrowUsdcBefore),
          buyer_eth_wei: jBig(buyerEthBefore),
          seller_eth_wei: jBig(sellerEthBefore),
        },
        balances_after: {
          buyer_usdc_units: jBig(buyerUsdcAfter),
          seller_usdc_units: jBig(sellerUsdcAfter),
          escrow_usdc_units: jBig(escrowUsdcAfter),
          buyer_eth_wei: jBig(buyerEthAfter),
          seller_eth_wei: jBig(sellerEthAfter),
        },
        deltas: {
          buyer_usdc_units: jBig(buyerUsdcDelta),
          seller_usdc_units: jBig(sellerUsdcDelta),
          escrow_usdc_units: jBig(escrowUsdcAfter - escrowUsdcBefore),
          buyer_eth_wei: jBig(buyerEthAfter - buyerEthBefore),
          seller_eth_wei: jBig(sellerEthAfter - sellerEthBefore),
        },
        rule_tx_hash: ruleHash,
        rule_tx: txSummary(ruleReceipt, ruleHash),
        ruling_events: rulingEvents,
        transaction_resolved_events: resolvedEvents.map((e) => ({
          ...e,
          resolution_name: RESOLUTION_NAMES[Number(e.args._resolution)],
        })),
        tx_struct_after_rule: txStructAfter,
      };
    };

    // C1: rule on Scenario B's real dispute — non-conforming deliverable → Party.Buyer (1) wins refund.
    const c1 = await runCourtRulingCase({
      caseLabel: 'C1_nonconforming_dispute_buyer_wins_reimbursement',
      txId: txIdB,
      disputeId: arbitratorDisputeId,
      ruling: 1, // Party.Buyer per Types.sol (None=0, Buyer=1, Seller=2); AMOUNT_OF_CHOICES=2
      expectedWinner: 'buyer',
    });

    // C2: separate job + real dispute → Party.Seller (2) wins payout — proves both ruling directions.
    const sellerWinInput = {
      peptide_name: 'Fictional Peptide Gamma L11',
      batch_id: 'L11-FORK-INPUT-003',
      purity_percent: 98.1,
      coa_date: todayIso,
      lab_name: 'Example L11 Lab (fictional name)',
    };
    const c2Job = await createEscrowJob({ label: 'scenarioC2_seller_ruling_job', inputObj: sellerWinInput });
    const txIdC2 = BigInt(c2Job.transaction_id);
    const planC2 = buildDisputeEscalationPlan({
      chainId: 42161,
      transactionId: txIdC2,
      arbitrationCostWei: arbitrationCost,
      proposer: 'buyer',
      offerToSellerUnits: 0n,
    });
    let dispute2Id = null;
    let dispute2TxHash = null;
    let dispute2ExternalId = null;
    const escalation2Txs = [];
    for (const step of planC2.steps) {
      const sent = await sendSigned(step.actor, { to: step.to, data: step.data, value: BigInt(step.value), label: `scenarioC2: ${step.kind} by ${step.actor}` });
      escalation2Txs.push(sent.summary);
      const dr = parseEscrowEvents(sent.receipt, 'DisputeRequest');
      if (dr.length > 0) {
        dispute2Id = dr[0].args._arbitratorDisputeID;
        dispute2TxHash = sent.hash;
        dispute2ExternalId = dr[0].args._externalDisputeID;
      }
    }
    if (!dispute2Id) throw new Error('scenarioC2_dispute_not_created');
    const c2Ruling = await runCourtRulingCase({
      caseLabel: 'C2_second_dispute_seller_wins_escrow_payout',
      txId: txIdC2,
      disputeId: dispute2Id,
      ruling: 2, // Party.Seller per Types.sol
      expectedWinner: 'seller',
    });

    const courtRulingScenario = {
      simulation_note: SIMULATION_NOTE,
      ruling_enum_reference: {
        source: 'src__interfaces__Types.sol enum Party { None, Buyer, Seller } + src__EscrowUniversal.sol AMOUNT_OF_CHOICES = 2',
        Party_None_0_meaning: 'No winner — principal and accumulated fees split (0 cannot exceed AMOUNT_OF_CHOICES=2; valid rulings accepted by rule() are 0, 1, 2)',
        Party_Buyer_1_meaning: 'Buyer wins — buyer receives remaining escrow USDC (amount - settlementBuyer) plus buyerFee ETH refund',
        Party_Seller_2_meaning: 'Seller wins — seller receives settlementSeller (or full amount when settlementSeller==0) USDC plus sellerFee ETH refund',
      },
      ...c1,
      additional_ruling_case_seller_wins: {
        job: {
          transaction_id: c2Job.transaction_id,
          create_tx_hash: c2Job.create_tx_hash,
          approve_tx_hash: c2Job.approve_tx_hash,
          dispute_tx_hash: dispute2TxHash,
          arbitrator_dispute_id: jBig(dispute2Id),
          external_dispute_id: dispute2ExternalId,
          txs: c2Job.txs,
          escalation_txs: escalation2Txs,
        },
        ruling_result: c2Ruling,
      },
      party_balance_deltas: {
        case_c1_buyer_wins: c1.deltas,
        case_c2_seller_wins: c2Ruling.deltas,
      },
    };

    const finishedAtUtc = new Date().toISOString();
    const inWindow =
      Date.parse(startedAtUtc) >= Date.parse(WINDOW_START_ISO) &&
      Date.parse(finishedAtUtc) <= Date.parse(WINDOW_END_ISO);

    const proof = {
      label: LABEL,
      spec_note: 'Kleros Escrow V2 integration proof — agent hires agent (My Agent Family / Peps paperwork-check service), Kleros Court V2 backstop for deliverable conformance disputes.',
      bounty_reference: {
        name: 'Kleros: Build the AI Economy',
        docs_url: 'https://docs.kleros.io/developers/products/escrow/overview',
        amount_note: 'Prize pool not independently verified in this lane; see official Kleros bounty page.',
      },
      window_check: {
        started_at_utc: startedAtUtc,
        finished_at_utc: finishedAtUtc,
        in_window: inWindow,
        window_start_utc: WINDOW_START_ISO,
        window_end_utc: WINDOW_END_ISO,
        window_source: 'SPEC.md / RUNSHEET.md sprint window Sat 26 Dec 08:00 BKK (01:00Z) → Sun 27 Dec 08:00 BKK (01:00Z)',
      },
      fork: {
        chain_id: forkChainId,
        fork_block_number: forkBlockNumber,
        fork_block_hash: forkBlock.hash,
        fork_block_timestamp: Number(forkBlock.timestamp),
        started_fork_block_number: forkBlockNumber,
      },
      fork_block_number: forkBlockNumber,
      rpc_endpoints_used: {
        local_fork_execution_rpc: LOCAL_RPC,
        anvil_fork_upstream_rpc: usedUpstreamRpc,
        mainnet_keyless_readonly_rpc: mainnetRpc,
        public_mainnet_broadcast_txs: 0,
      },
      contracts: {
        escrowUniversal: ESCROW,
        escrowView: ADDRESSES[42161].escrowView,
        usdc: USDC,
        arbitrator: arbitratorAddr,
        deployed_mainnet_chain_id: 42161,
        sourcify_verified_sources_dir: '/shared/hack-2026-12-26/kleros-abi/ (read-only reference, conductor probe)',
      },
      mainnet_readonly_config: mainnetReadonlyConfig,
      funding_on_fork: funding,
      chosen_escrow_job_usdc: {
        amount_usdc: unitsToUsdc(jobUnits),
        amount_units: jBig(jobUnits),
        cap_usdc_units: jBig(amountCapsUsdc),
        within_cap: jobUnits <= amountCapsUsdc,
      },
      scenarios: {
        happy_path: happyPathScenario,
        nonconforming_dispute: nonconformingScenario,
        court_ruling_simulation: courtRulingScenario,
      },
      summary: {
        usdc_happy_path_moved_units: jBig(sellerDelta),
        usdc_happy_path_moved_usdc: unitsToUsdc(sellerDelta),
        happy_path_seller_balance_delta_units: jBig(sellerDelta),
        dispute_raised: true,
        disputes_raised_count: 2,
        court_rulings_simulated_count: 2,
        court_ruling_simulation_is_real_jury_verdict: false,
        happy_path_tx_hashes: {
          approve: happyPathScenario.approve_tx_hash,
          create: happyPathScenario.create_tx_hash,
          release: happyPathScenario.release_tx_hash,
        },
        dispute_tx_hash: nonconformingScenario.dispute_tx_hash,
        arbitrator_dispute_id: nonconformingScenario.arbitrator_dispute_id,
        external_dispute_id: nonconformingScenario.external_dispute_id,
        rule_tx_hashes: [c1.rule_tx_hash, c2Ruling.rule_tx_hash],
        tx_count: allTxHashes.length,
        all_tx_hashes: allTxHashes,
      },
      real_vs_next: {
        real: [
          'Real Kleros EscrowUniversal and real native USDC contracts executing on local Anvil fork of Arbitrum One block ' + forkBlockNumber,
          'Real signed EIP-155 transactions from ephemeral buyer/seller EOAs for approve, createERC20Transaction, pay and arbitration fees',
          'Real Kleros Court V2 arbitrator().createDispute call and DisputeRequest event with on-chain disputeID and disputeIDtoTransactionID mapping',
          'Real USDC transfers on fork for happy-path buyer release and both court-ruling payout directions',
          'Real software deliverable conformance checks (evaluateCertificate + checkDeliverableAgainstSpec + SHA-256 hashes)',
        ],
        simulated_on_fork_only: [
          'anvil_setBalance ETH and USDC funding via an impersonated USDC holder on local fork ($0 real funds)',
          'Court rulings in Scenario C: rule() called via anvil_impersonateAccount on arbitrator() — NOT a real Kleros jury vote or appeal process',
        ],
        next_for_real_mainnet_use: [
          'Agents use their OWN wallets on Arbitrum One holding USDC (within amountCaps) plus ETH for gas and arbitration fees; our module never holds keys or auto-spends',
          'Pin job spec by IPFS CID (pass ipfs:// URI as _transactionUri) or host the canonical JSON and publish evidence bundles to IPFS for jurors (this proof uses data:application/json;base64 URIs which Kleros EscrowUniversal accepts verbatim in _transactionUri)',
          'Real disputes on mainnet go through settlementTimeout/feeTimeout windows and actual Kleros V2 juror voting + appeal periods; only then does the arbitrator call rule()',
          'Confirm bounty rules/pool and official integration criteria on the official Kleros bounty page before submission',
        ],
      },
    };

    if (!inWindow) throw new Error('window_check_failed_not_in_window');

    // Kill anvil cleanly and verify port closed BEFORE writing final proof JSON.
    await killAnvil();
    if (!cleanupInfo.anvil_killed || !cleanupInfo.port_8851_closed) {
      throw new Error('anvil_cleanup_or_port_close_failed_' + JSON.stringify(cleanupInfo));
    }
    proof.anvil_cleanup = cleanupInfo;

    writeFileSync(join(PROOF_DIR, 'evidence-happy.json'), JSON.stringify(evidenceHappy, null, 2) + '\n');
    writeFileSync(join(PROOF_DIR, 'evidence-nonconforming.json'), JSON.stringify(evidenceNonconforming, null, 2) + '\n');
    writeFileSync(join(PROOF_DIR, 'kleros-fork-proof.json'), JSON.stringify(proof, null, 2) + '\n');

    // Write machine-readable summary JSON for README generation (stdout summary only — safe, no keys).
    console.log(JSON.stringify({
      ok: true,
      fork_block_number: forkBlockNumber,
      used_upstream_rpc: usedUpstreamRpc,
      tx_count: allTxHashes.length,
      happy_seller_delta_units: jBig(sellerDelta),
      transaction_id_A: happyPathScenario.transaction_id,
      transaction_id_B: nonconformingScenario.transaction_id,
      dispute_tx_hash: nonconformingScenario.dispute_tx_hash,
      arbitrator_dispute_id: nonconformingScenario.arbitrator_dispute_id,
      external_dispute_id: nonconformingScenario.external_dispute_id,
      arbitration_cost_wei: jBig(arbitrationCost),
      c1_rule_tx_hash: c1.rule_tx_hash,
      c1_buyer_usdc_delta: c1.deltas.buyer_usdc_units,
      c2_rule_tx_hash: c2Ruling.rule_tx_hash,
      c2_seller_usdc_delta: c2Ruling.deltas.seller_usdc_units,
      cleanup: cleanupInfo,
      all_tx_hashes: allTxHashes,
      happy_txs: happyPathScenario.txs.map((t) => ({ label: t.label, tx_hash: t.tx_hash, block: t.block_number, gas: t.gas_used })),
      dispute_escalation_txs: escalationTxs.map((t) => ({ label: t.label, tx_hash: t.tx_hash, block: t.block_number, gas: t.gas_used })),
    }, null, 2));
  } finally {
    await killAnvil();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('FORK_PROOF_FAILED:', err && err.stack ? err.stack.split('\n').slice(0, 8).join('\n') : String(err));
    process.exitCode = 1;
  });
}
