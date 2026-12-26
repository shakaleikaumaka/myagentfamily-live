// SPDX-License-Identifier: GPL-3.0-or-later
// Local-harness and remote-safe §F payment pin / replay / plain-transfer / kill-switch checks.
// Local paid settlement ONLY ever runs on anvil Base fork (127.0.0.1) with throwaway keys — zero real money.
import {
  PROD_PAY_TO, PROD_PRICE_UNITS, USDC_BASE, CHAIN_ID_BASE, CREDIT_LINE, KEPT_ONCE_LINE, escapeHtml,
  makeTestSlug, makeTestDraft, generateEd25519Owner, makeAuthorization, makePinRefusalCases, signEip3009,
  computeOwnerBind, plainTransferMessage, evaluateBirthRefusal, fetchHttp, rpcCall, usdcBalanceOf,
  sendSignedTx, sumTransfersTo, transferCalldata, giveAnvilEth, setAnvilTokenBalance, discoverUsdcBalanceSlot,
  discoverUsdcWhale, makeInvalidCurveSig, randomHex, makeTempDir, privateKeyToAccount, generatePrivateKey
} from '../qa-lib.mjs';
import { startWranglerDev } from './local-servers.mjs';

function escapeRegExp(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export async function check2PinRefusals({
  baseUrl, payTo, asset = USDC_BASE, priceUnits = PROD_PRICE_UNITS, chainId = CHAIN_ID_BASE, mock = null, localOnly = false, payerKey = null
} = {}) {
  const subchecks = [];
  const add = (id, ok, detail) => subchecks.push({ id, status: ok === null ? 'SKIPPED' : ok ? 'PASS' : 'FAIL', detail });

  const owner = generateEd25519Owner();
  const { pubDraft } = makeTestDraft({ slug: makeTestSlug('qatest-pin') });
  const bindHex = await computeOwnerBind(pubDraft, owner.owner_pub);
  const cases = makePinRefusalCases({ payTo, priceUnits, asset, draft: pubDraft, owner_pub: owner.owner_pub, bindHex, chainId });
  const canaries = { slugs: [pubDraft.slug], hex: [bindHex], pubs: [owner.owner_pub] };

  for (const c of cases) {
    if (!c.remoteSafe && !localOnly) {
      add(c.id, null, 'Remote-safe mode only runs pre-settle pin refusals (wrong-chain/wrong-asset domain signatures tested in --local-harness)');
      continue;
    }
    // Isolate EVERY pin case on its own fresh free slug with its own matching bind nonce —
    // prevents cross-case hold interference and Cloudflare KV hold cache propagation delays.
    const caseDraft = makeTestDraft({ slug: makeTestSlug('qatest-pin') }).pubDraft;
    const caseBind = await computeOwnerBind(caseDraft, owner.owner_pub);
    canaries.slugs.push(caseDraft.slug);
    canaries.hex.push(caseBind);
    let body = { ...c.body, draft: caseDraft };
    if (c.remoteSafe) {
      const auth = { ...body.authorization };
      if (c.id === 'pin_nonce') {
        auth.nonce = ('0x' + 'ab'.repeat(32)) === ('0x' + caseBind) ? ('0x' + 'cd'.repeat(32)) : ('0x' + 'ab'.repeat(32));
      } else {
        auth.nonce = '0x' + caseBind;
      }
      body = { ...body, authorization: auth };
    }
    if (c.wrongDomain) {
      // Signed with a real secp256k1 key, but over the WRONG EIP-712 domain (chainId or verifyingContract).
      if (!payerKey) {
        payerKey = generatePrivateKey();
      }
      const addr = privateKeyToAccount(payerKey).address;
      const auth = makeAuthorization({ from: addr, to: payTo, value: priceUnits, nonce: '0x' + caseBind });
      const sig = await signEip3009(payerKey, auth, { chainId: c.wrongDomain.chainId, asset: c.wrongDomain.asset, name: 'USD Coin', version: '2' });
      body = { rail: 'x402-eip3009', draft: caseDraft, owner_pub: owner.owner_pub, eip3009_signature: sig, authorization: auth };
    }
    const vBefore = mock ? mock.stats.verifyCount : 0;
    const sBefore = mock ? mock.stats.settleCount : 0;
    const res = await fetchHttp(`${baseUrl}/api/birth`, { method: 'POST', body, timeoutMs: 30000 });
    const expected = c.wrongDomain ? ['verify_failed', 'bad_signature', 'invalid_signature', 'unverified_onchain'] : c.expectedErrors;
    const ev = evaluateBirthRefusal(res, expected);
    let detail = `${c.description}: ${ev.reason}`;
    if (!c.wrongDomain && mock) {
      const dv = mock.stats.verifyCount - vBefore;
      const ds = mock.stats.settleCount - sBefore;
      if (ds !== 0 || dv !== 0) {
        add(c.id, false, `${detail} — FAIL-CLOSED BREACH: facilitator was called! delta /verify=${dv}, delta /settle=${ds} (must be 0 before settle)`);
        continue;
      }
      detail += ` · facilitator untouched (delta /verify=0, /settle=0)`;
    } else if (c.wrongDomain && mock) {
      const ds = mock.stats.settleCount - sBefore;
      detail += ` · delta /settle=${ds}`;
      if (ds !== 0) {
        add(c.id, false, `${detail} — facilitator /settle was called for invalid-domain signature!`);
        continue;
      }
    }
    add(c.id, ev.ok, detail);
  }

  if (mock) {
    add('zero-settle-calls-in-check2', mock.stats.settleCount === 0,
      `Total facilitator /settle calls across all of Check 2 = ${mock.stats.settleCount} (must be 0; /verify count so far = ${mock.stats.verifyCount})`);
  }
  const requiredIds = localOnly ? [...cases.map((c) => c.id), 'zero-settle-calls-in-check2'] : [...cases.filter((c) => c.remoteSafe).map((c) => c.id)];
  return { subchecks, canaries, requiredIds };
}

async function fundPayerWithUsdc({ anvilRpcUrl, usdc, payerAddress, amountUnits, balanceSlot = null }) {
  await giveAnvilEth(anvilRpcUrl, payerAddress, '0xde0b6b3a7640000');
  const slot = balanceSlot !== null && balanceSlot !== undefined ? balanceSlot : await discoverUsdcBalanceSlot({ rpcUrl: anvilRpcUrl, usdc });
  if (slot !== null && slot !== undefined) {
    await setAnvilTokenBalance({ rpcUrl: anvilRpcUrl, token: usdc, slot, address: payerAddress, amountUnits });
  } else {
    const whale = await discoverUsdcWhale({ rpcUrl: anvilRpcUrl, usdc, minUnits: BigInt(amountUnits) * 2n });
    if (!whale) throw new Error('Could not fund payer with fork USDC (no balance slot found and no whale found)');
    await giveAnvilEth(anvilRpcUrl, whale.address, '0xde0b6b3a7640000');
    await rpcCall(anvilRpcUrl, 'anvil_impersonateAccount', [whale.address]);
    try {
      const hash = await rpcCall(anvilRpcUrl, 'eth_sendTransaction', [{ from: whale.address, to: usdc, data: transferCalldata(payerAddress, amountUnits), gas: '0x186a0' }]);
      let rec = null;
      for (let i = 0; i < 40; i++) { rec = await rpcCall(anvilRpcUrl, 'eth_getTransactionReceipt', [hash]); if (rec) break; await new Promise((r) => setTimeout(r, 200)); }
      if (!rec || rec.status !== '0x1') throw new Error('Whale funding transfer failed on fork');
    } finally {
      await rpcCall(anvilRpcUrl, 'anvil_stopImpersonatingAccount', [whale.address]).catch(() => {});
    }
  }
  return usdcBalanceOf(anvilRpcUrl, usdc, payerAddress);
}

export async function check3ReplayAndSlug({ baseUrl, anvilRpcUrl, usdc = USDC_BASE, payTo, asset, priceUnits = PROD_PRICE_UNITS, chainId = CHAIN_ID_BASE, mock, balanceSlot = null, localOnly = false, existingBornSlug = null, canaries }) {
  const subchecks = [];
  const add = (id, ok, detail) => subchecks.push({ id, status: ok === null ? 'SKIPPED' : ok ? 'PASS' : 'FAIL', detail });
  const usdcToken = asset || usdc;
  const effPayTo = payTo || PROD_PAY_TO;

  if (!localOnly || !anvilRpcUrl || !mock) {
    // Remote-safe subset: posting a pin-valid-shaped but structurally invalid-signature request on an ALREADY BORN slug must refuse 409 slug_taken.
    if (existingBornSlug) {
      const owner = generateEd25519Owner();
      const d = makeTestDraft({ slug: existingBornSlug });
      const bind = await computeOwnerBind(d.pubDraft, owner.owner_pub);
      const auth = makeAuthorization({ from: '0x3333333333333333333333333333333333333333', to: effPayTo, value: priceUnits, nonce: '0x' + bind });
      const body = { rail: 'x402-eip3009', draft: d.pubDraft, owner_pub: owner.owner_pub, eip3009_signature: makeInvalidCurveSig(), authorization: auth };
      const res = await fetchHttp(`${baseUrl}/api/birth`, { method: 'POST', body });
      add('slug-already-born-refused', res.status === 409 && res.json?.ok === false && res.json?.error === 'slug_taken',
        `POST /api/birth on already-born slug ${existingBornSlug} → HTTP ${res.status} error=${res.json?.error} (must be 409 slug_taken before any settle)`);
    }
    add('eip3009-settle-and-replay', null, 'Requires --local-harness (anvil Base fork + mock facilitator) — never run paid settles against remote URL');
    add('same-slug-fresh-nonce-pre-settle', null, 'Requires --local-harness for funded payer authorization');
    return { subchecks, requiredIds: ['eip3009-settle-and-replay'] };
  }

  // 1. Funded payer + real EIP-3009 birth settled by mock facilitator on-chain.
  const payerKey = generatePrivateKey();
  const payer = privateKeyToAccount(payerKey);
  const payerUsdc = await fundPayerWithUsdc({ anvilRpcUrl, usdc: usdcToken, payerAddress: payer.address, amountUnits: 100_000000n, balanceSlot });
  canaries.hex.push(payer.address.slice(2).toLowerCase());
  if (payerUsdc < BigInt(priceUnits)) {
    add('payer-funded-on-fork', false, `Fork USDC funding failed for payer (balance=${payerUsdc})`);
    return { subchecks, requiredIds: ['eip3009-settle-and-replay'] };
  }

  const draftObj = makeTestDraft({ slug: makeTestSlug('qatest-pay') });
  const owner = generateEd25519Owner();
  const bind = await computeOwnerBind(draftObj.pubDraft, owner.owner_pub);
  const auth = makeAuthorization({ from: payer.address, to: effPayTo, value: priceUnits, nonce: '0x' + bind });
  const sig = await signEip3009(payerKey, auth, { chainId, asset: usdcToken });
  canaries.slugs.push(draftObj.pubDraft.slug, owner.owner_pub);
  canaries.hex.push(bind, auth.nonce.slice(2), sig.slice(2, 46), (auth.from || '').toLowerCase());
  canaries.tokens.push(owner.owner_pub);

  const bornCountBefore = (await fetchHttp(`${baseUrl}/health`)).json?.born_count;
  const payToBefore = await usdcBalanceOf(anvilRpcUrl, usdcToken, effPayTo);
  const payerBefore = await usdcBalanceOf(anvilRpcUrl, usdcToken, payer.address);
  const settleBefore = mock.stats.settleCount;
  const verifyBefore = mock.stats.verifyCount;

  const body = {
    rail: 'x402-eip3009', draft: draftObj.pubDraft, owner_pub: owner.owner_pub,
    recovery_kid: 'rk1:qa-test', capsule_sha256: '1'.repeat(64), door_sha256: '2'.repeat(64),
    eip3009_signature: sig, authorization: auth
  };
  const r1 = await fetchHttp(`${baseUrl}/api/birth`, { method: 'POST', body, timeoutMs: 45000 });
  const txHash = r1.json?.receipt?.tx || r1.json?.family?.receipt?.tx || null;
  const r1Ok = r1.status === 200 && r1.json?.ok === true && typeof txHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(txHash);
  const settleAfter1 = mock.stats.settleCount;

  let onchainDetail = 'skipped (birth failed)';
  let onchainOk = false;
  let balanceDeltaOk = false;
  let bornCountAfter = null;
  if (r1Ok) {
    const rec = await rpcCall(anvilRpcUrl, 'eth_getTransactionReceipt', [txHash]);
    const sum = sumTransfersTo(rec, { token: usdcToken, from: payer.address, to: effPayTo });
    const payerAfter = await usdcBalanceOf(anvilRpcUrl, usdcToken, payer.address);
    const payToAfter = await usdcBalanceOf(anvilRpcUrl, usdcToken, effPayTo);
    onchainOk = rec && rec.status === '0x1' && sum === BigInt(priceUnits);
    balanceDeltaOk = payerAfter === payerBefore - BigInt(priceUnits) && payToAfter === payToBefore + BigInt(priceUnits);
    bornCountAfter = (await fetchHttp(`${baseUrl}/health`)).json?.born_count;
    onchainDetail = `anvil receipt status=${rec?.status}, Transfer(from=payer,to=pay_to) sum=${sum} (expected ${priceUnits}), payer USDC ${payerBefore}→${payerAfter}, pay_to USDC ${payToBefore}→${payToAfter}, /settle calls ${settleBefore}→${settleAfter1}`;
  }

  add('eip3009-settle-and-replay', r1Ok && onchainOk && balanceDeltaOk && settleAfter1 === settleBefore + 1,
    r1Ok ? `EIP-3009 birth HTTP ${r1.status}, tx=${txHash}; ${onchainDetail}` : `EIP-3009 birth failed: HTTP ${r1.status} ${JSON.stringify(r1.json)?.slice(0, 260)}`);

  // Verify family.json + family HTML receipt + KEPT_ONCE_LINE + zero scripts.
  if (r1Ok) {
    const slug = draftObj.pubDraft.slug;
    const fj = await fetchHttp(`${baseUrl}/f/${slug}/family.json`);
    const fp = await fetchHttp(`${baseUrl}/f/${slug}/`);
    const html = fp.text || '';
    const txLower = txHash.toLowerCase();
    const receiptShown = html.toLowerCase().includes(txLower) || new RegExp(escapeRegExp(txHash.slice(0, 6)), 'i').test(html);
    add('paid-family-json-and-receipt-page', fj.status === 200 && fj.json?.status === 'born' && String(fj.json?.receipt?.tx || '').toLowerCase() === txLower
      && fj.json?.owner_pub === owner.owner_pub && fp.status === 200 && html.includes('basescan.org/tx/') && html.includes(KEPT_ONCE_LINE) && !/<script\b/i.test(html),
      `family.json status=${fj.json?.status}, receipt.tx match=${String(fj.json?.receipt?.tx || '').toLowerCase() === txLower}, plan_kind=${fj.json?.plan_kind}; HTML 200=${fp.status}, BaseScan link=${html.includes('basescan.org/tx/')}, KEPT_ONCE_LINE=${html.includes(KEPT_ONCE_LINE)}, zero <script>=${!/<script\b/i.test(html)}, receiptShown=${receiptShown}`);
  }

  // 2. Exact same request replayed → refused, no second /settle, family not duplicated.
  const vB2 = mock.stats.verifyCount;
  const sB2 = mock.stats.settleCount;
  const rReplay = await fetchHttp(`${baseUrl}/api/birth`, { method: 'POST', body, timeoutMs: 45000 });
  const fjAfterReplay = r1Ok ? await fetchHttp(`${baseUrl}/f/${draftObj.pubDraft.slug}/family.json`) : null;
  const bornAfterReplay = (await fetchHttp(`${baseUrl}/health`)).json?.born_count;
  const stillSameTx = !r1Ok || String(fjAfterReplay?.json?.receipt?.tx || '').toLowerCase() === String(txHash).toLowerCase();
  const countUnchanged = (bornCountBefore === undefined || bornCountBefore === null || typeof bornAfterReplay !== 'number' || typeof bornCountAfter !== 'number') ? true : bornAfterReplay === bornCountAfter;
  add('replay-exact-same-request-refused', rReplay.status >= 400 && rReplay.json?.ok === false && mock.stats.settleCount === sB2 && stillSameTx && countUnchanged,
    `Exact replay → HTTP ${rReplay.status} error=${rReplay.json?.error} (refused before settle: delta /settle=${mock.stats.settleCount - sB2}, delta /verify=${mock.stats.verifyCount - vB2}), family tx unchanged=${stillSameTx}, born_count delta=${typeof bornAfterReplay === 'number' && typeof bornCountAfter === 'number' ? bornAfterReplay - bornCountAfter : 'n/a'}`);

  // 3. Same slug, brand-new valid authorization (fresh owner_pub → fresh bind nonce & signature) → refused BEFORE facilitator.
  const owner2 = generateEd25519Owner();
  const bind2 = await computeOwnerBind(draftObj.pubDraft, owner2.owner_pub);
  const auth2 = makeAuthorization({ from: payer.address, to: effPayTo, value: priceUnits, nonce: '0x' + bind2 });
  const sig2 = await signEip3009(payerKey, auth2, { chainId, asset: usdcToken });
  const sB3 = mock.stats.settleCount;
  const vB3 = mock.stats.verifyCount;
  const payerBeforeSlugRetry = await usdcBalanceOf(anvilRpcUrl, usdcToken, payer.address);
  const rSlug2 = await fetchHttp(`${baseUrl}/api/birth`, {
    method: 'POST',
    body: { ...body, owner_pub: owner2.owner_pub, eip3009_signature: sig2, authorization: auth2 },
    timeoutMs: 45000
  });
  const payerAfterSlugRetry = await usdcBalanceOf(anvilRpcUrl, usdcToken, payer.address);
  add('same-slug-fresh-nonce-pre-settle', rSlug2.status >= 400 && rSlug2.json?.ok === false && rSlug2.json?.error === 'slug_taken'
    && mock.stats.settleCount === sB3 && mock.stats.verifyCount === vB3 && payerAfterSlugRetry === payerBeforeSlugRetry,
    `Same slug with fresh valid EIP-3009 auth (different nonce) → HTTP ${rSlug2.status} error=${rSlug2.json?.error} (expect 409 slug_taken), delta /verify=${mock.stats.verifyCount - vB3}, delta /settle=${mock.stats.settleCount - sB3}, payer USDC unchanged=${payerAfterSlugRetry === payerBeforeSlugRetry}`);

  // 4. On-chain EIP-3009 nonce replay also reverts at USDC contract level.
  try {
    const onchainReplay = await sendSignedTx({
      rpcUrl: anvilRpcUrl, privateKey: payerKey, to: usdcToken,
      data: (await import('../qa-lib.mjs')).transferWithAuthCalldata(auth, sig),
      gas: 120000n, chainId: 8453
    });
    add('onchain-eip3009-nonce-replay-reverts', onchainReplay.receipt.status === '0x0',
      `Direct second on-chain USDC transferWithAuthorization with already-used nonce → tx status ${onchainReplay.receipt.status} (must be 0x0 reverted)`);
  } catch (e) {
    // RPC rejection of reverted tx via some clients also proves failure, but we sent explicit gas so receipt should exist.
    add('onchain-eip3009-nonce-replay-reverts', false, `Direct on-chain replay threw unexpectedly: ${e?.message || String(e)}`);
  }

  // 5. Fault injection: facilitator returns HTTP 500 on /verify → Worker refuses, /settle never called, no upstream body leaked.
  {
    const d = makeTestDraft({ slug: makeTestSlug('qatest-v500') });
    const ow = generateEd25519Owner();
    const b = await computeOwnerBind(d.pubDraft, ow.owner_pub);
    const a = makeAuthorization({ from: payer.address, to: effPayTo, value: priceUnits, nonce: '0x' + b });
    const s = await signEip3009(payerKey, a, { chainId, asset: usdcToken });
    const sBeforeV500 = mock.stats.settleCount;
    mock.setMode('verify-500');
    let res;
    try {
      res = await fetchHttp(`${baseUrl}/api/birth`, { method: 'POST', body: { rail: 'x402-eip3009', draft: d.pubDraft, owner_pub: ow.owner_pub, eip3009_signature: s, authorization: a }, timeoutMs: 45000 });
    } finally { mock.setMode('normal'); }
    const famCheck = await fetchHttp(`${baseUrl}/f/${d.pubDraft.slug}/family.json`);
    add('facilitator-verify-500-fail-closed', res.json?.ok === false && res.status !== 200 && famCheck.status === 404
      && !res.text.includes('MOCK_UPSTREAM_ERROR_CANARY_8f3a91') && mock.stats.settleCount === sBeforeV500,
      `Facilitator /verify HTTP 500 → Worker HTTP ${res.status} ok=${res.json?.ok} error=${res.json?.error}, family NOT born (${famCheck.status}), raw upstream error body leaked to client=${res.text.includes('MOCK_UPSTREAM_ERROR_CANARY_8f3a91')}`);
  }

  // 6. Fault injection: facilitator /settle returns { success:false } → Worker refuses and family NOT born.
  {
    const d = makeTestDraft({ slug: makeTestSlug('qatest-sfalse') });
    const ow = generateEd25519Owner();
    const b = await computeOwnerBind(d.pubDraft, ow.owner_pub);
    const a = makeAuthorization({ from: payer.address, to: effPayTo, value: priceUnits, nonce: '0x' + b });
    const s = await signEip3009(payerKey, a, { chainId, asset: usdcToken });
    const sB = mock.stats.settleCount;
    mock.setMode('settle-false');
    let res;
    try {
      res = await fetchHttp(`${baseUrl}/api/birth`, { method: 'POST', body: { rail: 'x402-eip3009', draft: d.pubDraft, owner_pub: ow.owner_pub, eip3009_signature: s, authorization: a }, timeoutMs: 45000 });
    } finally { mock.setMode('normal'); }
    const famCheck = await fetchHttp(`${baseUrl}/f/${d.pubDraft.slug}/family.json`);
    add('facilitator-settle-false-fail-closed', res.json?.ok === false && res.status !== 200 && famCheck.status === 404 && mock.stats.settleCount === sB + 1,
      `Facilitator /settle success:false → Worker HTTP ${res.status} ok=${res.json?.ok} error=${res.json?.error} (message: ${String(res.json?.message || '').slice(0, 90)}), /settle delta=${mock.stats.settleCount - sB}, family NOT born (${famCheck.status})`);
  }

  // 7. PAʻA X1 ground-truth: facilitator /settle claims success:true with a REAL on-chain tx hash whose Transfer is 1 unit (not 12 USDC).
  {
    const d = makeTestDraft({ slug: makeTestSlug('qatest-lie') });
    canaries.slugs.push(d.pubDraft.slug);
    const ow = generateEd25519Owner();
    const b = await computeOwnerBind(d.pubDraft, ow.owner_pub);
    const a = makeAuthorization({ from: payer.address, to: effPayTo, value: priceUnits, nonce: '0x' + b });
    const s = await signEip3009(payerKey, a, { chainId, asset: usdcToken });
    mock.setMode('settle-wrong-amount-tx');
    let res;
    try {
      res = await fetchHttp(`${baseUrl}/api/birth`, { method: 'POST', body: { rail: 'x402-eip3009', draft: d.pubDraft, owner_pub: ow.owner_pub, eip3009_signature: s, authorization: a }, timeoutMs: 55000 });
    } finally { mock.setMode('normal'); }
    const famCheck = await fetchHttp(`${baseUrl}/f/${d.pubDraft.slug}/family.json`);
    add('facilitator-onchain-ground-truth-lie-refused', res.json?.ok === false && res.status !== 200 && famCheck.status === 404,
      `Facilitator lied with REAL status:0x1 tx hash (1-unit USDC transfer instead of 12 USDC) → Worker HTTP ${res.status} ok=${res.json?.ok} error=${res.json?.error} (must refuse via independent eth_getTransactionReceipt Transfer-log sum check), family NOT born (family.json ${famCheck.status})`);
  }

  return { subchecks, requiredIds: ['eip3009-settle-and-replay', 'paid-family-json-and-receipt-page', 'replay-exact-same-request-refused', 'same-slug-fresh-nonce-pre-settle', 'onchain-eip3009-nonce-replay-reverts', 'facilitator-verify-500-fail-closed', 'facilitator-settle-false-fail-closed', 'facilitator-onchain-ground-truth-lie-refused'] };
}

export async function check5PlainTransfer({ baseUrl, anvilRpcUrl, usdc = USDC_BASE, payTo, priceUnits = PROD_PRICE_UNITS, chainId = CHAIN_ID_BASE, balanceSlot = null, canaries }) {
  const subchecks = [];
  const add = (id, ok, detail) => subchecks.push({ id, status: ok === null ? 'SKIPPED' : ok ? 'PASS' : 'FAIL', detail });

  // Payer funded via impersonated USDC whale on fork (real USDC transfer), with storage-slot fallback.
  const payerKey = generatePrivateKey();
  const payer = privateKeyToAccount(payerKey);
  canaries?.hex?.push(payer.address.slice(2).toLowerCase());
  await giveAnvilEth(anvilRpcUrl, payer.address, '0xde0b6b3a7640000');
  const fastRpc = (u, m, p) => rpcCall(u, m, p, { timeoutMs: m === 'eth_getLogs' ? 6000 : 25000 });
  const whale = await discoverUsdcWhale({ rpcUrl: anvilRpcUrl, usdc, minUnits: 2000_000000n, rpcFn: fastRpc });
  let fundingVia = 'anvil-setStorageAt';
  if (whale) {
    try {
      await giveAnvilEth(anvilRpcUrl, whale.address, '0xde0b6b3a7640000');
      await rpcCall(anvilRpcUrl, 'anvil_impersonateAccount', [whale.address]);
      try {
        const hash = await rpcCall(anvilRpcUrl, 'eth_sendTransaction', [{ from: whale.address, to: usdc, data: transferCalldata(payer.address, 50_000000n), gas: '0x186a0' }]);
        let rec = null;
        for (let i = 0; i < 40; i++) { rec = await rpcCall(anvilRpcUrl, 'eth_getTransactionReceipt', [hash]); if (rec) break; await new Promise((r) => setTimeout(r, 200)); }
        if (rec?.status === '0x1') fundingVia = `impersonated-whale-transfer (holder verified balance ${whale.balance})`;
      } finally {
        await rpcCall(anvilRpcUrl, 'anvil_stopImpersonatingAccount', [whale.address]).catch(() => {});
      }
    } catch { /* slot fallback below */ }
  }
  if ((await usdcBalanceOf(anvilRpcUrl, usdc, payer.address)) < 50_000000n) {
    const slot = balanceSlot !== null && balanceSlot !== undefined ? balanceSlot : await discoverUsdcBalanceSlot({ rpcUrl: anvilRpcUrl, usdc });
    await setAnvilTokenBalance({ rpcUrl: anvilRpcUrl, token: usdc, slot, address: payer.address, amountUnits: 50_000000n });
    fundingVia = `anvil storage slot ${slot} overwrite`;
  }
  const payerBalStart = await usdcBalanceOf(anvilRpcUrl, usdc, payer.address);
  add('plain-fork-payer-funded', payerBalStart >= BigInt(priceUnits), `Throwaway payer funded with fork USDC via ${fundingVia}; balance=${payerBalStart} units`);

  // 1. Real 12 USDC transfer to pay_to on anvil → assert Transfer log + balance delta.
  const payToBefore = await usdcBalanceOf(anvilRpcUrl, usdc, payTo);
  const t1 = await sendSignedTx({ rpcUrl: anvilRpcUrl, privateKey: payerKey, to: usdc, data: transferCalldata(payTo, BigInt(priceUnits)), gas: 100000n, chainId });
  const sum1 = sumTransfersTo(t1.receipt, { token: usdc, from: payer.address, to: payTo });
  const payToAfter = await usdcBalanceOf(anvilRpcUrl, usdc, payTo);
  add('plain-onchain-12usdc-transfer', t1.receipt.status === '0x1' && sum1 === BigInt(priceUnits) && payToAfter === payToBefore + BigInt(priceUnits),
    `Real USDC transfer on anvil tx=${t1.txHash} status=${t1.receipt.status}, Transfer log sum from payer→pay_to = ${sum1}, pay_to balance ${payToBefore}→${payToAfter}`);

  // 2. API birth via plain-transfer rail with Ed25519 owner signature over plainTransferMessage.
  const owner = generateEd25519Owner();
  const d = makeTestDraft({ slug: makeTestSlug('qatest-plain') });
  const bind = await computeOwnerBind(d.pubDraft, owner.owner_pub);
  const ownerSig = owner.sign(plainTransferMessage(d.pubDraft.slug, bind, t1.txHash));
  canaries?.slugs?.push(d.pubDraft.slug, owner.owner_pub);
  const birthRes = await fetchHttp(`${baseUrl}/api/birth`, {
    method: 'POST',
    body: { rail: 'plain-transfer', draft: d.pubDraft, owner_pub: owner.owner_pub, recovery_kid: 'rk1:qa-plain', capsule_sha256: '3'.repeat(64), door_sha256: '4'.repeat(64), txHash: t1.txHash, signature: ownerSig },
    timeoutMs: 45000
  });
  const fj = await fetchHttp(`${baseUrl}/f/${d.pubDraft.slug}/family.json`);
  const fp = await fetchHttp(`${baseUrl}/f/${d.pubDraft.slug}/`);
  const famTxOk = fj.status === 200 && String(fj.json?.receipt?.tx || '').toLowerCase() === t1.txHash.toLowerCase();
  add('plain-birth-api-and-family-written', birthRes.status === 200 && birthRes.json?.ok === true && famTxOk && fp.status === 200 && (fp.text || '').includes('basescan.org/tx/'),
    `POST /api/birth (plain-transfer) → HTTP ${birthRes.status} ok=${birthRes.json?.ok} rail=${birthRes.json?.receipt?.rail || fj.json?.receipt?.rail}; family.json receipt.tx match=${famTxOk}; /f/${d.pubDraft.slug}/ HTTP ${fp.status} with BaseScan link=${(fp.text || '').includes('basescan.org/tx/')}`);

  // 3. Reverted tx (0 USDC sender, funded with ETH gas so tx mines and reverts with status 0x0) → refused.
  const brokeKey = generatePrivateKey();
  const broke = privateKeyToAccount(brokeKey);
  await giveAnvilEth(anvilRpcUrl, broke.address, '0xde0b6b3a7640000');
  const brokeStartBal = await usdcBalanceOf(anvilRpcUrl, usdc, broke.address);
  const tRev = await sendSignedTx({ rpcUrl: anvilRpcUrl, privateKey: brokeKey, to: usdc, data: transferCalldata(payTo, BigInt(priceUnits)), gas: 100000n, chainId });
  const ownerB = generateEd25519Owner();
  const dB = makeTestDraft({ slug: makeTestSlug('qatest-rev') });
  const bindB = await computeOwnerBind(dB.pubDraft, ownerB.owner_pub);
  const sigB = ownerB.sign(plainTransferMessage(dB.pubDraft.slug, bindB, tRev.txHash));
  canaries?.slugs?.push(dB.pubDraft.slug);
  const revRes = await fetchHttp(`${baseUrl}/api/birth`, {
    method: 'POST',
    body: { rail: 'plain-transfer', draft: dB.pubDraft, owner_pub: ownerB.owner_pub, txHash: tRev.txHash, signature: sigB },
    timeoutMs: 45000
  });
  const revFam = await fetchHttp(`${baseUrl}/f/${dB.pubDraft.slug}/family.json`);
  add('plain-reverted-tx-refused', tRev.receipt.status === '0x0' && brokeStartBal === 0n && revRes.json?.ok === false && revRes.status !== 200 && revFam.status === 404,
    `Reverted fork tx (0 USDC balance, status=${tRev.receipt.status}) tx=${tRev.txHash} → POST /api/birth HTTP ${revRes.status} ok=${revRes.json?.ok} error=${revRes.json?.error}; family.json ${revFam.status} (not born)`);

  // 4. Same successful txHash claimed for a DIFFERENT slug with fresh valid owner signature → tx replay guard must refuse.
  const ownerC = generateEd25519Owner();
  const dC = makeTestDraft({ slug: makeTestSlug('qatest-txr') });
  const bindC = await computeOwnerBind(dC.pubDraft, ownerC.owner_pub);
  const sigC = ownerC.sign(plainTransferMessage(dC.pubDraft.slug, bindC, t1.txHash));
  canaries?.slugs?.push(dC.pubDraft.slug);
  const txReplayRes = await fetchHttp(`${baseUrl}/api/birth`, {
    method: 'POST',
    body: { rail: 'plain-transfer', draft: dC.pubDraft, owner_pub: ownerC.owner_pub, txHash: t1.txHash, signature: sigC },
    timeoutMs: 45000
  });
  const txReplayFam = await fetchHttp(`${baseUrl}/f/${dC.pubDraft.slug}/family.json`);
  const origFamAfter = await fetchHttp(`${baseUrl}/f/${d.pubDraft.slug}/family.json`);
  add('plain-txhash-replay-refused', txReplayRes.json?.ok === false && txReplayRes.status !== 200 && txReplayFam.status === 404
    && String(origFamAfter.json?.receipt?.tx || '').toLowerCase() === t1.txHash.toLowerCase(),
    `Same txHash re-submitted for NEW slug with fresh valid owner signature (passes logs & owner-sig checks, only tx-nonce guard can stop it!) → HTTP ${txReplayRes.status} ok=${txReplayRes.json?.ok} error=${txReplayRes.json?.error} (expected replay_tx), second family born=${txReplayFam.status !== 404}, first family intact=${String(origFamAfter.json?.receipt?.tx || '').toLowerCase() === t1.txHash.toLowerCase()}`);

  return {
    subchecks,
    canaries,
    paidSlug: famTxOk ? d.pubDraft.slug : null,
    requiredIds: ['plain-fork-payer-funded', 'plain-onchain-12usdc-transfer', 'plain-birth-api-and-family-written', 'plain-reverted-tx-refused', 'plain-txhash-replay-refused']
  };
}

export async function check6KillSwitch({ baseUrl, stageDir, repoRoot, anvilRpcUrl, mock, killPort = 8806, skipBrowsers = false, payTo = PROD_PAY_TO, priceUnits = PROD_PRICE_UNITS, canaries = null }) {
  const subchecks = [];
  const add = (id, ok, detail) => subchecks.push({ id, status: ok === null ? 'SKIPPED' : ok ? 'PASS' : 'FAIL', detail });
  let pausedWorker = null;
  let pausedWindowLines = [];
  let pausedWinStart = 0;

  try {
    const persist = makeTempDir('l5-qa-persist-paused-');
    pausedWorker = await startWranglerDev({
      stageDir,
      repoRoot,
      port: killPort,
      persistTo: persist,
      label: 'paused-kill-switch',
      vars: {
        FAMILY_PAUSED: '1',
        ALLOW_LOCAL_FACILITATOR: '1',
        PAYAI_URL: mock.url,
        BASE_RPC: anvilRpcUrl
      }
    });
    pausedWinStart = pausedWorker.markLogWindow();
    const pausedBaseUrl = pausedWorker.url;

    const h = await fetchHttp(`${pausedBaseUrl}/health`);
    add('paused-health-flag', h.status === 200 && h.json?.paused === true, `GET /health on FAMILY_PAUSED:1 worker → HTTP ${h.status}, paused=${h.json?.paused}`);

    const owner = generateEd25519Owner();
    const d = makeTestDraft({ slug: makeTestSlug('qatest-pause') });
    canaries?.slugs?.push(d.pubDraft.slug);
    const bind = await computeOwnerBind(d.pubDraft, owner.owner_pub);
    const now = Math.floor(Date.now() / 1000);
    const authorization = { from: '0x3333333333333333333333333333333333333333', to: payTo, value: String(priceUnits), validAfter: String(now - 30), validBefore: String(now + 300), nonce: '0x' + bind };
    const sV = mock.stats.verifyCount;
    const sS = mock.stats.settleCount;
    const rPaid = await fetchHttp(`${pausedBaseUrl}/api/birth`, {
      method: 'POST',
      body: { rail: 'x402-eip3009', draft: d.pubDraft, owner_pub: owner.owner_pub, authorization, eip3009_signature: makeInvalidCurveSig() },
      timeoutMs: 20000
    });
    const restLine = /resting/i.test(String(rPaid.json?.message || ''));
    add('paused-x402-birth-refused-resting-line', rPaid.status !== 200 && rPaid.json?.ok === false && rPaid.json?.error === 'paused' && restLine
      && mock.stats.verifyCount === sV && mock.stats.settleCount === sS,
      `Paused POST /api/birth (x402) → HTTP ${rPaid.status} error=${rPaid.json?.error}, message="${String(rPaid.json?.message || '').slice(0, 110)}" (resting line=${restLine}), facilitator delta /verify=${mock.stats.verifyCount - sV} /settle=${mock.stats.settleCount - sS}`);

    const rPlain = await fetchHttp(`${pausedBaseUrl}/api/birth`, {
      method: 'POST',
      body: { rail: 'plain-transfer', draft: d.pubDraft, owner_pub: owner.owner_pub, txHash: '0x' + randomHex(32), signature: '00'.repeat(64) },
      timeoutMs: 20000
    });
    add('paused-plain-transfer-refused', rPlain.status !== 200 && rPlain.json?.ok === false && rPlain.json?.error === 'paused',
      `Paused POST /api/birth (plain-transfer) → HTTP ${rPlain.status} error=${rPlain.json?.error} (must be error:'paused' before any on-chain check)`);

    const homeR = await fetchHttp(`${pausedBaseUrl}/`);
    const newR = await fetchHttp(`${pausedBaseUrl}/new`);
    add('paused-pages-still-200', homeR.status === 200 && newR.status === 200,
      `Paused GET / → ${homeR.status}, GET /new → ${newR.status} (pages must stay 200 while paused)`);

    // Free browser $0 zip flow against THIS paused worker (kept alive for browser run).
    if (!skipBrowsers) {
      try {
        const { runFreeZipFlow } = await import('../e2e/free-path.mjs');
        const freePaused = await runFreeZipFlow({ baseUrl: pausedBaseUrl, kind: 'chromium', label: 'paused-free-zip' });
        subchecks.push(...freePaused.subchecks.map((s) => ({ ...s, detail: `[FAMILY_PAUSED=1 worker] ${s.detail}` })));
      } catch (e) {
        add('paused-free-zip-harness', false, `Paused free zip browser check threw: ${e?.message || String(e)}`);
      }
    } else {
      add('paused-free-zip-saved-check-gate', null, '--skip-browsers passed (free zip browser download while paused skipped)');
      add('paused-free-zip-zip-pk-nonempty', null, '--skip-browsers passed');
      add('paused-free-zip-owner-key-separate', null, '--skip-browsers passed');
    }
  } catch (e) {
    add('paused-worker-boot', false, `Paused worker check error: ${e?.message || String(e)}`);
  } finally {
    if (pausedWorker) {
      pausedWindowLines = pausedWorker.entries.slice(pausedWinStart).map((e) => e.text);
      await pausedWorker.close().catch(() => {});
    }
  }

  // Verify main worker (no FAMILY_PAUSED) is unpaused ("off → back").
  const mh = await fetchHttp(`${baseUrl}/health`);
  const owner2 = generateEd25519Owner();
  const d2 = makeTestDraft({ slug: makeTestSlug('qatest-unpause') });
  canaries?.slugs?.push(d2.pubDraft.slug);
  const bind2 = await computeOwnerBind(d2.pubDraft, owner2.owner_pub);
  const now = Math.floor(Date.now() / 1000);
  const unpausedPin = await fetchHttp(`${baseUrl}/api/birth`, {
    method: 'POST',
    body: { rail: 'x402-eip3009', draft: d2.pubDraft, owner_pub: owner2.owner_pub, authorization: { from: '0x3333333333333333333333333333333333333333', to: '0x1111111111111111111111111111111111111111', value: String(priceUnits), validAfter: String(now - 30), validBefore: String(now + 300), nonce: '0x' + bind2 }, eip3009_signature: makeInvalidCurveSig() }
  });
  add('kill-switch-off-back-to-normal', mh.status === 200 && mh.json?.paused === false && unpausedPin.json?.error === 'pin_to',
    `Main unpaused worker /health paused=${mh.json?.paused} and /api/birth pin_to probe error=${unpausedPin.json?.error} (must be pin_to, NOT paused — house open again)`);

  if (!skipBrowsers) {
    try {
      const { runFreeZipFlow } = await import('../e2e/free-path.mjs');
      const freeNormal = await runFreeZipFlow({ baseUrl, kind: 'chromium', label: 'unpaused-free-zip' });
      subchecks.push(...freeNormal.subchecks.map((s) => ({ ...s, detail: `[normal unpaused worker] ${s.detail}` })));
    } catch (e) {
      add('unpaused-free-zip-harness', false, `Unpaused free zip browser check threw: ${e?.message || String(e)}`);
    }
  } else {
    add('unpaused-free-zip-zip-pk-nonempty', null, '--skip-browsers passed');
  }

  const requiredIds = [
    'paused-health-flag', 'paused-x402-birth-refused-resting-line', 'paused-plain-transfer-refused', 'paused-pages-still-200', 'kill-switch-off-back-to-normal',
    ...(skipBrowsers ? [] : ['paused-free-zip-saved-check-gate', 'paused-free-zip-zip-pk-nonempty', 'paused-free-zip-owner-key-separate', 'unpaused-free-zip-zip-pk-nonempty'])
  ];
  return { subchecks, requiredIds, pausedWindowLines };
}
