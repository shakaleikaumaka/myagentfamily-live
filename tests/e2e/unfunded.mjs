// SPDX-License-Identifier: GPL-3.0-or-later
// §F #4: unfunded throwaway EIP-3009 key end-to-end from real Chromium / WebKit.
// Signs REAL EIP-712 TransferWithAuthorization via viem in Node bridged into a mock EIP-1193/EIP-6963 wallet in the page.
// Never returns or logs the private key. Verifies newly-shown plain insufficient-funds message and NEVER "Load failed".
import {
  generatePrivateKey, privateKeyToAccount, makeTestDraft, findNewStatusMessage,
  EIP3009_TYPES, usdcBalanceOf, USDC_BASE, PROD_PAY_TO, PROD_PRICE_UNITS, CHAIN_ID_BASE,
  evaluatePreSignText, inspectDraftLinksForValuesLeak, randomHex
} from '../qa-lib.mjs';
import { launchQaBrowser, newQaPage, gotoStep2, findButtonByTextRegex, saveScreenshotSafe } from './browser-lib.mjs';

export async function runUnfundedEip3009Flow({
  baseUrl,
  kind = 'chromium',
  mobile = true,
  localAnvilRpcUrl = null,
  publicBaseRpcUrl = 'https://mainnet.base.org',
  payTo = null,
  asset = null,
  priceUnits = null,
  chainId = null,
  timeoutMs = 90000
} = {}) {
  const subchecks = [];
  const add = (id, ok, detail) => subchecks.push({ id, status: ok ? 'PASS' : 'FAIL', detail });

  const pk = generatePrivateKey();
  const acct = privateKeyToAccount(pk);
  const addr = acct.address;

  let plan = {};
  try {
    const r = await fetch(`${baseUrl}/plan.json`, { signal: AbortSignal.timeout(10000) });
    if (r.ok) plan = await r.json();
  } catch { /* fallback to prod pins */ }
  const cfgPayTo = payTo || plan.pay_to || PROD_PAY_TO;
  const cfgAsset = asset || plan.asset || USDC_BASE;
  const cfgUnits = String(priceUnits || plan.price_units || PROD_PRICE_UNITS);
  const cfgChainId = Number(chainId || plan.chain_id || CHAIN_ID_BASE);

  // Confirm 0 USDC balance before test (read-only eth_call).
  let balanceBefore = null;
  try {
    balanceBefore = await usdcBalanceOf(localAnvilRpcUrl || publicBaseRpcUrl, cfgAsset, addr);
  } catch { balanceBefore = null; }
  if (balanceBefore !== null && balanceBefore !== 0n) {
    add(`${kind}-zero-balance-precondition`, false, `Generated throwaway address had non-zero USDC balance on fork/RPC (${balanceBefore}) — refusing test`);
    return { ok: false, subchecks };
  }

  let browser = null;
  const capturedTypedData = [];
  let bridgeError = null;
  const summary = { kind, throwawayAddressShort: `${addr.slice(0, 6)}…${addr.slice(-4)}` };

  try {
    browser = await launchQaBrowser(kind);
    const { page, errors, context } = await newQaPage(browser, kind, { mobile });

    try {
      await context.exposeFunction('__qaSignTypedDataV4', async (typedDataInput) => {
        const td = typeof typedDataInput === 'string' ? JSON.parse(typedDataInput) : typedDataInput;
        const msg = td.message || {};
        const pins = {
          chainIdOk: Number(td.domain?.chainId) === cfgChainId,
          assetOk: String(td.domain?.verifyingContract || '').toLowerCase() === String(cfgAsset).toLowerCase(),
          domainNameOk: td.domain?.name === 'USD Coin',
          domainVersionOk: String(td.domain?.version) === '2',
          payToOk: String(msg.to || '').toLowerCase() === String(cfgPayTo).toLowerCase(),
          valueOk: String(msg.value) === cfgUnits,
          fromOk: String(msg.from || '').toLowerCase() === addr.toLowerCase(),
          nonceIs32Bytes: /^0x[0-9a-fA-F]{64}$/.test(String(msg.nonce || ''))
        };
        capturedTypedData.push({ pins });
        const cleanTypes = { ...(td.types || { TransferWithAuthorization: EIP3009_TYPES }) };
        delete cleanTypes.EIP712Domain;
        const m = {
          from: msg.from,
          to: msg.to,
          value: BigInt(msg.value),
          validAfter: BigInt(msg.validAfter),
          validBefore: BigInt(msg.validBefore),
          nonce: msg.nonce
        };
        try {
          return await acct.signTypedData({ domain: td.domain, types: cleanTypes, primaryType: td.primaryType || 'TransferWithAuthorization', message: m });
        } catch (e) {
          bridgeError = e?.message || String(e);
          throw new Error('QA wallet signing failed cleanly');
        }
      });

      await context.addInitScript(({ address, walletName, chainHex }) => {
        try { window.AudioContext = undefined; window.webkitAudioContext = undefined; } catch { /* ignore */ }
        const calls = { eth_requestAccounts: 0, eth_signTypedData_v4: 0, chainSwitch: 0 };
        window.__qaWalletCalls = calls;
        const provider = {
          isMetaMask: true,
          selectedAddress: address,
          chainId: chainHex,
          async request({ method, params } = {}) {
            if (method === 'eth_requestAccounts' || method === 'eth_accounts') {
              calls.eth_requestAccounts++;
              return [address];
            }
            if (method === 'eth_chainId') return chainHex;
            if (method === 'net_version') return String(parseInt(chainHex, 16));
            if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') { calls.chainSwitch++; return null; }
            if (method === 'eth_signTypedData_v4') {
              calls.eth_signTypedData_v4++;
              return await window.__qaSignTypedDataV4(params[1]);
            }
            if (method === 'eth_sendTransaction') {
              const err = new Error('QA mock wallet supports EIP-3009 signing only'); err.code = -32601; throw err;
            }
            const err = new Error(`QA mock wallet method not supported: ${method}`); err.code = -32601; throw err;
          },
          on() {},
          removeListener() {}
        };
        window.ethereum = provider;
        const icon = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="gold"/></svg>';
        const info = { uuid: '6ba7b810-9dad-11d1-80b4-00c04fd430c8', name: walletName, icon, rdns: 'com.qa.throwaway.wallet' };
        const announce = () => {
          try { window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info, provider } })); } catch { /* ignore */ }
        };
        window.addEventListener('eip6963:requestProvider', announce);
      }, { address: addr, walletName: 'QA Throwaway Wallet', chainHex: '0x' + cfgChainId.toString(16) });

      const valuesCanary = `QAPrivacy_${randomHex(8)}`;
      const { draft } = makeTestDraft({ values: valuesCanary });
      const step2 = await gotoStep2(page, baseUrl, draft, { values: '', preferUi: true, timeoutMs: 30000 });
      if (!step2.ok) {
        add(`${kind}-reach-step2`, false, `Could not reach Step 2: ${step2.detail}`);
        return { ok: false, subchecks };
      }
      await page.waitForTimeout(1000);
      add(`${kind}-reach-step2`, true, `Reached Step 2 (${step2.via}) with mock EIP-6963 + window.ethereum provider injected`);

      const beforeInfo = await page.evaluate(() => ({
        bodyText: document.body ? document.body.innerText : '',
        payStatus: document.querySelector('#pay-status')?.innerText || ''
      }));
      const preSign = evaluatePreSignText(beforeInfo.bodyText, { payTo: cfgPayTo });
      add(`${kind}-presign-before-pay`, preSign.ok, preSign.ok ? 'Pre-sign box visible before wallet tap' : `Pre-sign disclosure incomplete before pay tap: ${preSign.missing.join(', ')}`);

      const urls = await page.evaluate(() => [location.href, ...[...document.querySelectorAll('a[href]')].map((a) => a.href)]);
      const vleak = inspectDraftLinksForValuesLeak(urls, valuesCanary);
      add(`${kind}-values-not-in-wallet-links`, vleak.ok, vleak.ok ? 'Values canary absent from page URL & wallet/universal links' : `Values leaked into URL: ${JSON.stringify(vleak.leaks)}`);

      const payBtn =
        (await findButtonByTextRegex(page, /QA Throwaway/i)) ||
        (await findButtonByTextRegex(page, /pay.*(\$12|12\s*USDC)|^\s*pay\b/i, { excludeRegex: /free|plain|peer|revolut|wise/i })) ||
        (await findButtonByTextRegex(page, /pay/i, { excludeRegex: /free|peer|revolut|wise/i }));

      if (!payBtn) {
        const visibleBtns = await page.evaluate(() => [...document.querySelectorAll('button, a')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => (b.innerText || '').trim()).filter(Boolean).slice(0, 30));
        const shot = await saveScreenshotSafe(page, `unfunded-${kind}-no-paybtn`);
        add(`${kind}-pay-button-found`, false, `Mock wallet injected, but no Pay button found on Step 2 (visible buttons: ${JSON.stringify(visibleBtns)})${shot ? ' · ' + shot : ''}`);
        return { ok: false, subchecks };
      }
      summary.payButtonLabel = payBtn.text;
      await payBtn.locator.click({ timeout: 10000 });

      const t0 = Date.now();
      let sawLoadFailed = false;
      let loadFailedWhere = '';
      let matchedMessage = '';
      let matchedNotEnough = false;
      let matchedNothingLeft = false;
      let lastBodyText = '';
      let lastPayStatus = '';

      while (Date.now() - t0 < timeoutMs) {
        await page.waitForTimeout(500);
        const cur = await page.evaluate(() => ({
          bodyText: document.body ? document.body.innerText : '',
          payStatus: document.querySelector('#pay-status')?.innerText || '',
          alerts: [...document.querySelectorAll('[role="alert"], #pay-error, [data-error]')].map((e) => e.innerText || '').join('\n'),
          url: location.href
        }));
        lastBodyText = cur.bodyText;
        lastPayStatus = cur.payStatus;
        if (/load failed/i.test(cur.bodyText) || /load failed/i.test(cur.payStatus) || /load failed/i.test(cur.alerts)) {
          sawLoadFailed = true;
          const m = (cur.bodyText + '\n' + cur.payStatus).match(/.{0,60}load failed.{0,60}/i);
          loadFailedWhere = m ? m[0].replace(/\s+/g, ' ') : 'Load failed found in page text';
          break;
        }
        if (/\/f\/[a-z0-9-]+/.test(new URL(cur.url).pathname)) {
          summary.accidentallyBorn = true;
          break;
        }
        // Build newly-visible status candidates (never count static pre-existing text).
        const bodyNew = findNewStatusMessage(beforeInfo.bodyText, cur.bodyText);
        const statusNew = cur.payStatus.trim() && cur.payStatus.trim() !== beforeInfo.payStatus.trim() && !beforeInfo.bodyText.includes(cur.payStatus.trim()) ? [cur.payStatus.trim()] : [];
        const alertNew = findNewStatusMessage('', cur.alerts).filter((l) => !beforeInfo.bodyText.includes(l));
        const candidates = [...new Set([...statusNew, ...bodyNew.filter((l) => l.length < 600), ...alertNew])];
        for (const c of candidates) {
          if (/not enough USDC|nothing left your wallet/i.test(c)) {
            matchedMessage = c.slice(0, 220);
            matchedNotEnough = /not enough USDC/i.test(c);
            matchedNothingLeft = /nothing left your wallet/i.test(c);
            break;
          }
        }
        if (matchedMessage && capturedTypedData.length > 0) {
          // Wait a tiny beat to ensure no subsequent "Load failed" replaces it.
          await page.waitForTimeout(800);
          const after = await page.evaluate(() => document.body ? document.body.innerText : '');
          if (/load failed/i.test(after)) { sawLoadFailed = true; loadFailedWhere = 'Load failed appeared shortly after status message'; }
          lastBodyText = after;
          break;
        }
      }

      const walletCalls = await page.evaluate(() => window.__qaWalletCalls || null).catch(() => null);
      summary.walletCalls = walletCalls;
      summary.typedDataSignCalls = capturedTypedData.length;
      summary.matchedMessage = matchedMessage;
      summary.matchedNotEnough = matchedNotEnough;
      summary.matchedNothingLeft = matchedNothingLeft;

      const allPinsOk = capturedTypedData.length > 0 && capturedTypedData.every((c) => Object.values(c.pins).every(Boolean));
      const badPinDetails = capturedTypedData.flatMap((c) => Object.entries(c.pins).filter(([, v]) => !v).map(([k]) => k));
      add(`${kind}-typed-data-pins`, allPinsOk,
        allPinsOk
          ? `Browser wallet bridge signed real EIP-712 TransferWithAuthorization (${capturedTypedData.length}x) with exact pins: chain ${cfgChainId}, USDC ${cfgAsset.slice(0, 10)}…, to ${cfgPayTo.slice(0, 10)}…, value ${cfgUnits}`
          : `EIP-712 signature calls = ${capturedTypedData.length} (must be ≥1), pin mismatches: ${[...new Set(badPinDetails)].join(', ') || (bridgeError || 'none')}`);

      add(`${kind}-plain-insufficient-message`, matchedMessage.length > 0 && !summary.accidentallyBorn,
        matchedMessage
          ? `Newly shown human status message after payment tap: "${matchedMessage}" (notEnoughUSDC=${matchedNotEnough}, nothingLeft=${matchedNothingLeft})`
          : `No newly-shown insufficient-funds / "nothing left your wallet" message within ${timeoutMs / 1000}s. Last #pay-status: "${lastPayStatus.slice(0, 200)}". Final page tail: "${lastBodyText.slice(-400)}"`);

      add(`${kind}-never-load-failed`, !sawLoadFailed, sawLoadFailed ? `FORBIDDEN "Load failed" appeared in UI: "${loadFailedWhere}"` : 'Never showed "Load failed" at any point during the flow');

      add(`${kind}-no-pageerrors`, errors.pageErrors.length === 0, errors.pageErrors.length === 0 ? 'Zero uncaught pageerror events' : `pageerror events: ${errors.pageErrors.join(' | ')}`);
      summary.screenshot = await saveScreenshotSafe(page, `unfunded-${kind}`);
    } finally {
      await context.close().catch(() => {});
    }
  } catch (e) {
    add(`${kind}-unfunded-harness`, false, `Unfunded browser test threw: ${e?.message || String(e)}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }

  // Confirm nothing left wallet on-chain (balance still 0).
  try {
    const balAfter = await usdcBalanceOf(localAnvilRpcUrl || publicBaseRpcUrl, cfgAsset, addr);
    summary.balanceAfterZero = balAfter === 0n;
  } catch { /* read-only check best effort */ }
  return { ok: subchecks.every((s) => s.status === 'PASS'), subchecks, summary };
}
