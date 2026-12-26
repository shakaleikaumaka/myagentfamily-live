// SPDX-License-Identifier: GPL-3.0-or-later
// Check #8 (and §0.8 UI laws): pre-sign disclosure before wallet opens, no covered text, ≥44px buttons,
// no position:fixed overlays, EN→ไทย <html lang> toggle, zero pageerrors, inline-script ban, values privacy in links.
import {
  evaluateLayoutFacts, evaluatePreSignText, findForbiddenCopyViolations, inspectDraftLinksForValuesLeak,
  makeTestDraft, randomHex, PROD_PAY_TO, USDC_BASE, PROD_PRICE_UNITS
} from '../qa-lib.mjs';
import {
  launchQaBrowser, newQaPage, collectDomFactsInPage, testLangToggle, gotoStep2, saveScreenshotSafe, webkitAvailable
} from './browser-lib.mjs';

async function auditCurrentView(page, errors, { label, requirePreSign = false, payTo, payToLabel, priceUnits, valuesCanary = '' }) {
  const facts = await page.evaluate(collectDomFactsInPage);
  const layout = evaluateLayoutFacts(facts);
  const horizontalOverflow = facts.docScrollWidth > facts.windowInnerWidth + 2;
  const forbiddenCopy = findForbiddenCopyViolations(facts.bodyText);
  const sub = [];
  sub.push({
    id: `${label}-layout`,
    status: layout.ok && !horizontalOverflow ? 'PASS' : 'FAIL',
    detail: layout.ok && !horizontalOverflow
      ? `No covered text overlaps; ${layout.buttonCount} buttons all ≥44px; ${layout.fixedCount} fixed elements; no horizontal overflow (scrollWidth ${facts.docScrollWidth} ≤ ${facts.windowInnerWidth})`
      : `${layout.issues.map((i) => i.detail).join(' | ')}${horizontalOverflow ? ` | horizontal overflow scrollWidth=${facts.docScrollWidth} > innerWidth=${facts.windowInnerWidth}` : ''}`
  });
  sub.push({
    id: `${label}-pageerrors`,
    status: errors.pageErrors.length === 0 ? 'PASS' : 'FAIL',
    detail: errors.pageErrors.length === 0 ? 'Zero uncaught pageerror events' : `pageerror events: ${errors.pageErrors.join(' | ')}`,
    failedAssets: errors.failedAssets
  });
  sub.push({
    id: `${label}-csp-inline-scripts`,
    status: facts.inlineScriptCount === 0 && !facts.scriptSrcs.some((s) => /frames\/.*ring|kaaak-ring/i.test(s)) ? 'PASS' : 'FAIL',
    detail: facts.inlineScriptCount === 0 ? 'Zero inline <script> tags; no ring scripts' : `${facts.inlineScriptCount} inline <script> tag(s) found (CSP law: external module scripts only)`
  });
  if (forbiddenCopy.length) {
    sub.push({ id: `${label}-forbidden-copy`, status: 'FAIL', detail: `Visible page contains banned copy tokens: ${forbiddenCopy.join(', ')}` });
  }
  let preSign = null;
  if (requirePreSign) {
    preSign = evaluatePreSignText(facts.bodyText, { payTo, payToLabel, priceUnits });
    sub.push({
      id: `${label}-presign`,
      status: preSign.ok ? 'PASS' : 'FAIL',
      detail: preSign.ok
        ? 'Before wallet opens page visibly states 12 USDC, once, payee name + short/full address, 5 minutes, and generic wallet caution note'
        : `Pre-sign disclosure BEFORE wallet click is missing: ${preSign.missing.join(', ')}`
    });
  }
  if (valuesCanary) {
    const urls = await page.evaluate(() => [location.href, ...[...document.querySelectorAll('a[href]')].map((a) => a.href)]);
    const leak = inspectDraftLinksForValuesLeak(urls, valuesCanary);
    sub.push({
      id: `${label}-values-not-in-url`,
      status: leak.ok ? 'PASS' : 'FAIL',
      detail: leak.ok ? `Private values canary absent from URL and ${urls.length - 1} link hrefs (raw/URI/base64/decoded d= checked)` : `Values canary leaked into URL/draft params: ${JSON.stringify(leak.leaks)}`
    });
  }
  const screenshot = layout.ok && (!preSign || preSign.ok) ? null : await saveScreenshotSafe(page, label);
  return { subchecks: sub, layoutOk: layout.ok, preSign, screenshot, factsSummary: { buttons: layout.buttonCount, fixedCount: layout.fixedCount, horizontalOverflow, totalLayoutIssues: layout.totalIssues } };
}

export async function runUiAudit({
  baseUrl,
  skipBrowsers = false,
  includeWebkit = true,
  payTo = PROD_PAY_TO,
  payToLabel = 'osoartist.eth',
  asset = USDC_BASE,
  priceUnits = PROD_PRICE_UNITS
} = {}) {
  if (skipBrowsers) return { ok: null, status: 'SKIPPED', subchecks: [{ id: 'ui-browsers', status: 'SKIPPED', detail: '--skip-browsers passed' }] };

  const profiles = [
    { label: 'chromium-iphone14', kind: 'chromium', mobile: true },
    { label: 'chromium-desktop', kind: 'chromium', mobile: false },
    { label: 'webkit-iphone14', kind: 'webkit', mobile: true, webkitOnly: true }
  ];

  const allSub = [];
  const perProfile = {};

  for (const prof of profiles) {
    if (prof.webkitOnly && (!includeWebkit || !webkitAvailable())) {
      allSub.push({ id: `${prof.label}-webkit`, status: 'SKIPPED', detail: 'WebKit unavailable or --no-webkit set' });
      continue;
    }
    let browser = null;
    try {
      browser = await launchQaBrowser(prof.kind);
      // 1) Home `/` (iPhone 14 / desktop): layout, lang toggle, pageerrors.
      {
        const { page, errors, context } = await newQaPage(browser, prof.kind, { mobile: prof.mobile });
        try {
          await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
          await page.waitForTimeout(1600);
          const langRes = await testLangToggle(page);
          allSub.push({
            id: `${prof.label}-home-lang-toggle`,
            status: langRes.ok ? 'PASS' : 'FAIL',
            detail: langRes.detail
          });
          const audit = await auditCurrentView(page, errors, { label: `${prof.label}-home`, payTo, payToLabel, priceUnits });
          allSub.push(...audit.subchecks);
          perProfile[`${prof.label}-home`] = { factsSummary: audit.factsSummary, screenshot: audit.screenshot };
        } finally {
          await context.close();
        }
      }
      // 2) `/new` Step 1 + Step 2 pre-sign disclosure (with private values canary privacy check).
      {
        const { page, errors, context } = await newQaPage(browser, prof.kind, { mobile: prof.mobile });
        try {
          await page.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded', timeout: 30000 });
          await page.waitForTimeout(1200);
          const langRes = await testLangToggle(page);
          allSub.push({
            id: `${prof.label}-new-lang-toggle`,
            status: langRes.ok ? 'PASS' : 'FAIL',
            detail: langRes.detail
          });
          const step1Audit = await auditCurrentView(page, errors, { label: `${prof.label}-new-step1`, payTo, payToLabel, priceUnits });
          allSub.push(...step1Audit.subchecks);

          const valuesCanary = `QA_PRIVATE_VALUES_${randomHex(8)}_never_in_url`;
          const { draft } = makeTestDraft({ values: valuesCanary });
          const step2 = await gotoStep2(page, baseUrl, draft, { values: valuesCanary, preferUi: true });
          if (!step2.ok) {
            allSub.push({ id: `${prof.label}-new-step2-presign`, status: 'FAIL', detail: `Could not reach Step 2 to verify pre-sign disclosure: ${step2.detail}` });
          } else {
            await page.waitForTimeout(1000);
            const audit = await auditCurrentView(page, errors, { label: `${prof.label}-new-step2`, requirePreSign: true, payTo, payToLabel, priceUnits, valuesCanary });
            allSub.push(...audit.subchecks);
            perProfile[`${prof.label}-new-step2`] = { via: step2.via, factsSummary: audit.factsSummary, preSign: audit.preSign, screenshot: audit.screenshot };
          }
        } finally {
          await context.close();
        }
      }
    } catch (e) {
      allSub.push({ id: `${prof.label}-browser-run`, status: 'FAIL', detail: `Browser audit threw: ${e?.message || String(e)}` });
    } finally {
      if (browser) await browser.close().catch(() => {});
    }
  }

  const hasFail = allSub.some((s) => s.status === 'FAIL');
  return { ok: !hasFail, status: hasFail ? 'FAIL' : 'PASS', subchecks: allSub, profiles: perProfile };
}
