// SPDX-License-Identifier: GPL-3.0-or-later
// Browser check for Rung A GET-only link (/new#d=<base64url public draft>) prefilling Step 1.
import { launchQaBrowser, newQaPage } from '../e2e/browser-lib.mjs';

export async function runRungAPrefillBrowserCheck({ baseUrl, rungAUrl, draft, kind = 'chromium' }) {
  let browser = null;
  try {
    browser = await launchQaBrowser(kind);
    const { page, context, errors } = await newQaPage(browser, kind, { mobile: true });
    try {
      await page.goto(rungAUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(2000);
      // Hash fragment must still be in URL (browser only; never sent to HTTP server).
      const res = await page.evaluate((expectedName) => {
        const inputs = [...document.querySelectorAll('input')].filter((el) => el.getBoundingClientRect().width > 0 && el.type !== 'hidden');
        const exactInput = inputs.find((el) => el.value === expectedName);
        const bodyText = document.body ? document.body.innerText : '';
        return {
          hasInputWithName: Boolean(exactInput),
          anyInputValue: inputs.map((el) => el.value).filter(Boolean).slice(0, 8),
          nameInVisibleText: bodyText.includes(expectedName),
          htmlHasFragmentD: location.hash.startsWith('#d=')
        };
      }, draft.name);
      const ok = res.hasInputWithName && res.htmlHasFragmentD && errors.pageErrors.length === 0;
      return {
        ok,
        detail: ok
          ? `Rung A #d= link in ${kind} prefilled family name input with "${draft.name}" (fragment preserved in browser, zero pageerrors)`
          : `Rung A prefill failed: exactInput=${res.hasInputWithName}, hash=${res.htmlHasFragmentD}, visible input values=${JSON.stringify(res.anyInputValue)}, nameInText=${res.nameInVisibleText}, pageErrors=${errors.pageErrors.join('|')}`
      };
    } finally {
      await context.close().catch(() => {});
    }
  } catch (e) {
    return { ok: false, detail: `Rung A browser check threw: ${e?.message || String(e)}` };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
