// SPDX-License-Identifier: GPL-3.0-or-later
// Free $0 browser birth end-to-end: name → Run it free ($0) → #saved-check gate → zip download + owner key separate.
// Verifies PK magic, real unzip via fflate, required kit/capsule files, and ZERO seed / recovery key / plaintext values in zip.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { makeTestDraft, randomHex, findForbiddenCopyViolations } from '../qa-lib.mjs';
import {
  launchQaBrowser, newQaPage, gotoStep2, findButtonByTextRegex, saveScreenshotSafe
} from './browser-lib.mjs';

export async function runFreeZipFlow({ baseUrl, kind = 'chromium', mobile = true, label = 'free-zip', keepZip = true } = {}) {
  const subchecks = [];
  const add = (id, ok, detail, extra = {}) => subchecks.push({ id, status: ok === null ? 'SKIPPED' : ok ? 'PASS' : 'FAIL', detail, ...extra });

  const valuesCanary = `QAVPrivate_${randomHex(10)}_words`;
  const { draft } = makeTestDraft({ name: undefined, values: valuesCanary });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'l5-qa-free-'));
  let ownerKeyPath = null;
  let browser = null;
  const summary = {};

  try {
    browser = await launchQaBrowser(kind);
    const { page, errors, context } = await newQaPage(browser, kind, { mobile });
    try {
      const step2 = await gotoStep2(page, baseUrl, draft, { values: valuesCanary, preferUi: true, timeoutMs: 30000 });
      if (!step2.ok) {
        add(`${label}-reach-step2`, false, `Could not reach Step 2: ${step2.detail}`);
        return { ok: false, subchecks, summary };
      }
      add(`${label}-reach-step2`, true, `Reached Step 2 via ${step2.via}`);

      const freeBtn = (await findButtonByTextRegex(page, /run it free\s*\(\$0\)\s*$/i, { excludeRegex: /peer|instead/i }))
        || (await findButtonByTextRegex(page, /run it free/i, { excludeRegex: /peer|instead/i }))
        || (await findButtonByTextRegex(page, /run it free/i, { excludeRegex: /peer/i }))
        || (await findButtonByTextRegex(page, /\$0.*free|free.*\$0|run.*free/i, { excludeRegex: /peer|revolut|wise|universal|instead/i }));
      if (!freeBtn) {
        const btnTexts = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.innerText.trim()));
        add(`${label}-click-run-free`, false, `No "Run it free ($0)" button visible on Step 2 (buttons: ${JSON.stringify(btnTexts)})`);
        return { ok: false, subchecks, summary };
      }
      await freeBtn.locator.click({ timeout: 10000 });
      add(`${label}-click-run-free`, true, `Clicked "${freeBtn.text}"`);

      // Wait for Step 3 to actually be VISIBLE (note #saved-check exists inside hidden #step-3 from initial HTML!)
      // and recovery key text populated.
      const t0 = Date.now();
      let savedLoc = null;
      while (Date.now() - t0 < 90000) {
        const loc = page.locator('#saved-check').first();
        const vis = await loc.isVisible().catch(() => false);
        if (vis) {
          const recLen = await page.evaluate(() => {
            const el = document.querySelector('#recovery-code');
            return el ? (el.textContent || '').trim().length : 0;
          }).catch(() => 0);
          if (recLen >= 10 || Date.now() - t0 > 60000) { savedLoc = loc; break; }
        }
        await page.waitForTimeout(400);
      }
      if (!savedLoc) {
        const txt = await page.evaluate(() => (document.body ? document.body.innerText.slice(0, 1500) : ''));
        const shot = await saveScreenshotSafe(page, `${label}-no-step3`);
        add(`${label}-step3-recovery-visible`, false, `Timed out (90s) waiting for #saved-check on Step 3. Page text start: ${txt.slice(0, 400)}${shot ? ' · screenshot: ' + shot : ''}`);
        return { ok: false, subchecks, summary };
      }

      const recoveryText = await page.evaluate(() => {
        const codes = [...document.querySelectorAll('#recovery-code, code, pre, [data-recovery-key], [data-recovery]')]
          .filter((el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none')
          .map((el) => (el.innerText || el.textContent || '').trim())
          .filter((t) => t.length >= 16 && !/^0x[0-9a-fA-F]{64}$/.test(t));
        codes.sort((a, b) => b.length - a.length);
        return codes[0] || '';
      });
      add(`${label}-step3-recovery-visible`, recoveryText.length >= 16, recoveryText.length >= 16 ? `Recovery key visible on Step 3 (${recoveryText.length} chars, shown once)` : 'No visible recovery key text (<code> or [data-recovery-key]) found on Step 3');

      const zipBtnInfo = await findButtonByTextRegex(page, /get the code|zip/i);
      const ownerBtnInfo = await findButtonByTextRegex(page, /save owner key/i);
      if (!zipBtnInfo) {
        add(`${label}-zip-gate-and-download`, false, 'Zip download button ("Get the code (zip)") not found on Step 3');
        return { ok: false, subchecks, summary };
      }
      const zipBtn = zipBtnInfo.locator;
      const disabledBefore = await zipBtn.isDisabled();

      // Tick #saved-check (supports native + styled custom checkboxes).
      let tickMethod = 'check()';
      try {
        await savedLoc.check({ timeout: 5000 });
      } catch {
        try {
          await page.locator('label[for="saved-check"]').first().click({ timeout: 5000 });
          tickMethod = 'label-click';
        } catch {
          await savedLoc.evaluate((el) => { el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new Event('input', { bubbles: true })); });
          tickMethod = 'js-change-fallback';
        }
      }
      const isChecked = await savedLoc.isChecked().catch(() => savedLoc.evaluate((el) => Boolean(el.checked)));
      const disabledAfter = await zipBtn.isDisabled();

      add(`${label}-saved-check-gate`, disabledBefore === true && disabledAfter === false && isChecked,
        `Zip disabled before #saved-check tick = ${disabledBefore}; after tick (${tickMethod}, checked=${isChecked}) disabled = ${disabledAfter} (must be true → false)`);

      let zipBytes = null;
      let files = null;
      try {
        const [download] = await Promise.all([
          page.waitForEvent('download', { timeout: 45000 }),
          zipBtn.click({ timeout: 10000 })
        ]);
        const zipPath = path.join(keepZip ? '/tmp/l5-qa/artifacts' : tmpDir, `${label}-${Date.now()}.zip`);
        fs.mkdirSync(path.dirname(zipPath), { recursive: true });
        await download.saveAs(zipPath);
        zipBytes = fs.readFileSync(zipPath);
        const pkMagic = zipBytes.length >= 4 && zipBytes[0] === 0x50 && zipBytes[1] === 0x4b;
        summary.zipPath = zipPath;
        summary.zipSuggestedName = download.suggestedFilename();
        summary.zipBytes = zipBytes.length;
        add(`${label}-zip-pk-nonempty`, pkMagic && zipBytes.length > 300, `Zip downloaded "${download.suggestedFilename()}" ${zipBytes.length} bytes, PK magic = ${pkMagic}`);

        files = unzipSync(new Uint8Array(zipBytes));
        const names = Object.keys(files);
        const fileNames = names.filter((n) => !n.endsWith('/'));
        summary.zipFileCount = fileNames.length;
        summary.zipFiles = fileNames.slice(0, 80);
        const hasMetaJson = fileNames.some((n) => n === 'family.json' || n === 'FAMILY-INFO.json' || n.endsWith('/family.json') || n.endsWith('/FAMILY-INFO.json'));
        const hasCapsulePack = fileNames.some((n) => /capsule-pack\.bin$/.test(n) || n.startsWith('capsule/'));
        const hasReadme = fileNames.some((n) => /(^|\/)README\.md$/.test(n));
        add(`${label}-zip-structure`, fileNames.length >= 3 && hasMetaJson && hasCapsulePack && hasReadme,
          `Unzipped ${fileNames.length} files · family metadata JSON=${hasMetaJson} · capsule/ pack=${hasCapsulePack} · README.md=${hasReadme}`);

        // Recovery key must never be inside zip.
        if (recoveryText) {
          const recBuf = Buffer.from(recoveryText, 'utf8');
          const recLeakers = fileNames.filter((n) => Buffer.from(files[n]).includes(recBuf));
          add(`${label}-no-recovery-in-zip`, recLeakers.length === 0, recLeakers.length === 0 ? 'Recovery key string absent from every file inside zip' : `Recovery key leaked inside zip entries: ${recLeakers.join(', ')}`);
        }
        // Private values must never be plaintext inside zip.
        const valBuf = Buffer.from(valuesCanary, 'utf8');
        const valLeakers = fileNames.filter((n) => Buffer.from(files[n]).includes(valBuf));
        add(`${label}-values-encrypted-only`, valLeakers.length === 0, valLeakers.length === 0 ? 'Private values canary does not appear in plaintext in any zip entry' : `Plaintext values leaked in zip entries: ${valLeakers.join(', ')}`);

        // Owner key file separate download.
        if (!ownerBtnInfo) {
          add(`${label}-owner-key-separate`, false, 'Separate "Save owner key file" button not found on Step 3');
        } else {
          const ownerDisabled = await ownerBtnInfo.locator.isDisabled();
          let ownerKeyText = '';
          let ownerFilename = '';
          try {
            const [kdl] = await Promise.all([
              page.waitForEvent('download', { timeout: 30000 }),
              ownerBtnInfo.locator.click({ timeout: 10000 })
            ]);
            ownerFilename = kdl.suggestedFilename();
            ownerKeyPath = path.join(tmpDir, 'owner-key-download.txt');
            await kdl.saveAs(ownerKeyPath);
            ownerKeyText = fs.readFileSync(ownerKeyPath, 'utf8');
          } finally {
            if (ownerKeyPath) { try { fs.rmSync(ownerKeyPath, { force: true }); } catch { /* ignore */ } ownerKeyPath = null; }
          }
          const seedMatch = ownerKeyText.match(/owner_seed_hex:\s*([0-9a-fA-F]{64})/);
          const pubMatch = ownerKeyText.match(/owner_pub:\s*(ed25519:[A-Za-z0-9_-]+)/);
          let seedInZip = false;
          let keyFileInZip = false;
          if (seedMatch) {
            const seedHex = seedMatch[1].toLowerCase();
            const seedBytes = Buffer.from(seedHex, 'hex');
            seedInZip = fileNames.some((n) => {
              const fb = Buffer.from(files[n]);
              return fb.includes(seedBytes) || fb.toString('utf8').toLowerCase().includes(seedHex);
            });
          }
          if (ownerKeyText.length >= 32) {
            const kb = Buffer.from(ownerKeyText, 'utf8');
            keyFileInZip = fileNames.some((n) => Buffer.from(files[n]).includes(kb));
          }
          const okOwner = !ownerDisabled && Boolean(seedMatch) && Boolean(pubMatch) && !seedInZip && !keyFileInZip;
          summary.ownerKeyHasSeed = Boolean(seedMatch);
          summary.ownerKeyFilename = ownerFilename;
          add(`${label}-owner-key-separate`, okOwner,
            okOwner
              ? `Owner key file ("${ownerFilename}", always-enabled=${!ownerDisabled}) contains owner_pub + 64-hex owner_seed_hex, and neither seed nor key file appears anywhere in zip`
              : `Owner key separation failed: disabled=${ownerDisabled}, hasSeedLine=${Boolean(seedMatch)}, hasOwnerPub=${Boolean(pubMatch)}, seedInZip=${seedInZip}, keyFileInZip=${keyFileInZip}`);
          ownerKeyText = '';
        }
      } catch (e) {
        add(`${label}-zip-pk-nonempty`, false, `Zip/owner download threw: ${e?.message || String(e)}`);
      }

      add(`${label}-no-pageerrors`, errors.pageErrors.length === 0, errors.pageErrors.length === 0 ? 'Zero pageerror events during free birth + downloads' : `pageerror: ${errors.pageErrors.join(' | ')}`);
      const bodyText = await page.evaluate(() => (document.body ? document.body.innerText : '')).catch(() => '');
      const fcopy = findForbiddenCopyViolations(bodyText);
      add(`${label}-step3-copy-laws`, fcopy.length === 0, fcopy.length === 0 ? 'No banned copy tokens on Step 3' : `Banned copy on Step 3: ${fcopy.join(', ')}`);
      summary.finalUrl = page.url().replace(/#.*$/, '#…');
      summary.ok = subchecks.every((s) => s.status === 'PASS');
    } finally {
      summary.screenshot = await saveScreenshotSafe(page, `${label}-${kind}-step3`);
      await context.close().catch(() => {});
    }
  } catch (e) {
    add(`${label}-harness`, false, `Free path test error: ${e?.message || String(e)}`);
  } finally {
    if (ownerKeyPath) { try { fs.rmSync(ownerKeyPath, { force: true }); } catch { /* ignore */ } }
    if (browser) await browser.close().catch(() => {});
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  return { ok: subchecks.every((s) => s.status === 'PASS'), subchecks, summary };
}
