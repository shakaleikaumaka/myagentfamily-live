// SPDX-License-Identifier: GPL-3.0-or-later
// Shared Playwright helpers (Chromium + WebKit) for L5 QA. Only L5 runs Playwright browsers.
import fs from 'node:fs';
import path from 'node:path';
import { PLAYWRIGHT_INDEX, WEBKIT_LAUNCH_ENV, encodeDraftFragment } from '../qa-lib.mjs';

let pwPromise = null;

export function loadPlaywright() {
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH) process.env.PLAYWRIGHT_BROWSERS_PATH = '/ms-playwright';
  if (!pwPromise) pwPromise = import(PLAYWRIGHT_INDEX);
  return pwPromise;
}

function cleanEnvFor(kind) {
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: '/ms-playwright' };
  if (kind === 'chromium') {
    for (const k of ['PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS', '__EGL_VENDOR_LIBRARY_DIRS', 'LIBGL_DRIVERS_PATH', 'LIBGL_ALWAYS_SOFTWARE', 'EGL_PLATFORM']) delete env[k];
  } else {
    Object.assign(env, WEBKIT_LAUNCH_ENV);
  }
  return env;
}

export function webkitAvailable() {
  return fs.existsSync('/ms-playwright') && fs.existsSync('/workspace/webkit-libs/root/usr/lib/x86_64-linux-gnu');
}

export async function launchQaBrowser(kind = 'chromium') {
  const pw = await loadPlaywright();
  const engine = kind === 'webkit' ? pw.webkit : pw.chromium;
  const timeout = kind === 'webkit' ? 90000 : 60000;
  return engine.launch({ headless: true, timeout, env: cleanEnvFor(kind) });
}

// Self-contained DOM geometry collector — serialized by Playwright, so NO outer closures allowed.
export function collectDomFactsInPage() {
  const isVisible = (el) => {
    if (!el || el.nodeType !== 1) return false;
    if (el.closest && el.closest('svg')) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const textOf = (el) => (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.value || '').replace(/\s+/g, ' ').trim();
  const buttons = [];
  const btnSet = new Set();
  for (const el of document.querySelectorAll('button, input[type="button"], input[type="submit"], [role="button"], a.btn, a[class*="btn"]')) {
    if (!isVisible(el)) continue;
    btnSet.add(el);
    const r = el.getBoundingClientRect();
    buttons.push({ tag: el.tagName.toLowerCase(), text: textOf(el).slice(0, 60), height: r.height, width: r.width, visible: true });
  }
  const allEls = [...document.querySelectorAll('main *, header *, footer *, body *')].filter(isVisible);
  const fixedElements = [];
  for (const el of allEls) {
    if (getComputedStyle(el).position === 'fixed') {
      fixedElements.push({ tag: el.tagName.toLowerCase(), text: textOf(el).slice(0, 50), visible: true });
    }
  }
  const textBlocks = [];
  for (const el of allEls) {
    const direct = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
    if (!direct.length) continue;
    const tag = el.tagName.toLowerCase();
    if (['script', 'style', 'noscript', 'option'].includes(tag)) continue;
    const r = el.getBoundingClientRect();
    textBlocks.push({ el, text: direct.map((n) => n.textContent.trim()).join(' ').slice(0, 60), r });
  }
  const controls = [];
  for (const el of document.querySelectorAll('button, a[href], select, input, textarea, [role="button"]')) {
    if (!isVisible(el)) continue;
    if (el.tagName === 'INPUT' && el.type === 'hidden') continue;
    controls.push({ el, text: textOf(el).slice(0, 50), r: el.getBoundingClientRect() });
  }
  const overlaps = [];
  const pushPair = (kind, aText, bText, ra, rb) => {
    const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
    const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    if (w > 2 && h > 2) overlaps.push({ kind, a: aText, b: bText, width: w, height: h });
  };
  for (const t of textBlocks) {
    for (const c of controls) {
      if (t.el === c.el || t.el.contains(c.el) || c.el.contains(t.el)) continue;
      pushPair('text-covered-by-control', t.text, c.text, t.r, c.r);
    }
  }
  for (let i = 0; i < controls.length; i++) {
    for (let j = i + 1; j < controls.length; j++) {
      const a = controls[i], b = controls[j];
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      pushPair('control-control-overlap', a.text, b.text, a.r, b.r);
    }
  }
  for (const el of allEls) {
    if (getComputedStyle(el).position !== 'fixed') continue;
    const rf = el.getBoundingClientRect();
    for (const t of textBlocks) {
      if (el.contains(t.el) || t.el.contains(el)) continue;
      pushPair('fixed-element-covers-text', textOf(el).slice(0, 30), t.text, rf, t.r);
    }
  }
  return {
    htmlLang: document.documentElement.lang || '',
    title: document.title || '',
    bodyText: document.body ? document.body.innerText : '',
    buttons,
    fixedElements,
    overlaps: overlaps.slice(0, 200),
    docScrollWidth: document.documentElement.scrollWidth,
    windowInnerWidth: window.innerWidth,
    inlineScriptCount: [...document.querySelectorAll('script')].filter((s) => !s.src && s.textContent.trim().length > 0).length,
    scriptSrcs: [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src'))
  };
}

export async function newQaPage(browser, kind = 'chromium', { mobile = true, deviceName = 'iPhone 14' } = {}) {
  const pw = await loadPlaywright();
  const deviceOpts = mobile ? { ...(pw.devices[deviceName] || {}) } : { viewport: { width: 1280, height: 900 } };
  const context = await browser.newContext({ ...deviceOpts, locale: 'en-US', acceptDownloads: true });
  await context.addInitScript(() => {
    try { window.AudioContext = undefined; window.webkitAudioContext = undefined; } catch { /* ignore */ }
  });
  await context.route(/\.(mp4|webm|mp3|wav|ogg)(\?.*)?$/i, (route) => route.abort());
  const page = await context.newPage();
  const errors = { pageErrors: [], consoleErrors: [], failedAssets: [] };
  page.on('pageerror', (e) => { if (errors.pageErrors.length < 50) errors.pageErrors.push(String(e?.message || e).slice(0, 240)); });
  page.on('console', (m) => { if (m.type() === 'error' && errors.consoleErrors.length < 50) errors.consoleErrors.push(m.text().slice(0, 240)); });
  page.on('response', (r) => {
    try {
      const u = new URL(r.url());
      if (u.origin !== new URL(page.url()).origin && u.origin !== 'null') { /* cross-origin ignore */ }
      if (r.status() >= 400 && /\.(js|mjs|css|svg)(\?|$)/i.test(u.pathname) && errors.failedAssets.length < 50) {
        errors.failedAssets.push(`${r.status()} ${u.pathname}`);
      }
    } catch { /* ignore */ }
  });
  return { context, page, errors, kind };
}

export async function findFirstVisible(page, selectors, { timeoutPer = 600 } = {}) {
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel);
      const n = Math.min(await loc.count(), 25);
      for (let i = 0; i < n; i++) {
        const item = loc.nth(i);
        if (await item.isVisible({ timeout: timeoutPer }).catch(() => false)) return { locator: item, selector: sel };
      }
    } catch { /* try next selector */ }
  }
  return null;
}

export async function findButtonByTextRegex(page, regex, { excludeRegex = null } = {}) {
  const buttons = page.locator('button, [role="button"]');
  const n = Math.min(await buttons.count(), 80);
  for (let i = 0; i < n; i++) {
    const b = buttons.nth(i);
    if (!(await b.isVisible().catch(() => false))) continue;
    const txt = ((await b.innerText().catch(() => '')) || '').trim();
    if (regex.test(txt) && !(excludeRegex && excludeRegex.test(txt))) return { locator: b, text: txt };
  }
  return null;
}

export async function clickLangToggle(page, target) {
  const buttons = page.locator('button, [role="button"], a');
  const n = Math.min(await buttons.count(), 120);
  for (let i = 0; i < n; i++) {
    const b = buttons.nth(i);
    if (!(await b.isVisible().catch(() => false))) continue;
    const txt = ((await b.innerText().catch(() => '')) || '').trim();
    if (target === 'th' && (txt === 'ไทย' || txt === 'TH' || /^ไทย\b/.test(txt))) {
      await b.click({ timeout: 5000 });
      return { clicked: true, label: txt };
    }
    if (target === 'en' && (txt === 'EN' || txt === 'English' || txt === 'EN |')) {
      await b.click({ timeout: 5000 });
      return { clicked: true, label: txt };
    }
  }
  return { clicked: false };
}

export async function testLangToggle(page) {
  await page.waitForTimeout(600);
  const initialLang = await page.evaluate(() => document.documentElement.lang);
  const toTh = await clickLangToggle(page, 'th');
  if (!toTh.clicked) return { ok: false, detail: `Could not find visible ไทย toggle button (initial html lang="${initialLang}")` };
  try {
    await page.waitForFunction(() => document.documentElement.lang === 'th', null, { timeout: 6000 });
  } catch {
    return { ok: false, detail: `Clicked "${toTh.label}" but <html lang> did not become "th" (still "${await page.evaluate(() => document.documentElement.lang)}")` };
  }
  const bodyText = await page.evaluate(() => (document.body ? document.body.innerText : ''));
  const hasThai = /[\u0E01-\u0E5B]{2,}/.test(bodyText);
  const toEn = await clickLangToggle(page, 'en');
  let backToEn = false;
  if (toEn.clicked) {
    try { await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 6000 }); backToEn = true; } catch { backToEn = false; }
  }
  const ok = hasThai && toEn.clicked && backToEn;
  return { ok, detail: ok ? `EN→ไทย toggled <html lang="th"> with visible Thai copy, then back to EN (lang=en)` : `hasThai=${hasThai}, backToEn=${backToEn} (toEn.clicked=${toEn.clicked})` };
}

export async function fillStepOneDraft(page, { name, steward, values = '' } = {}) {
  const nameFound = await findFirstVisible(page, [
    '#family-name', 'input[name="name"]', 'input[name="familyName"]', 'input[name="family_name"]', 'input#name', 'input[data-field="name"]'
  ]);
  let nameLocator = nameFound?.locator || null;
  let via = nameFound?.selector || null;
  if (!nameLocator) {
    // Fallback: first visible text input in main that is not an emoji input and not agent-name input if family name label matches.
    const byLabel = page.getByLabel(/family name|name your family|ชื่อครอบครัว/i);
    const c = await byLabel.count().catch(() => 0);
    for (let i = 0; i < c; i++) {
      if (await byLabel.nth(i).isVisible().catch(() => false)) { nameLocator = byLabel.nth(i); via = 'getByLabel(family name)'; break; }
    }
  }
  if (!nameLocator) {
    // Last resort: first visible non-emoji text input near top of form (width > 120px so not emoji box).
    const inputs = page.locator('main input[type="text"], main input:not([type])');
    const n = await inputs.count();
    for (let i = 0; i < n; i++) {
      const loc = inputs.nth(i);
      if (!(await loc.isVisible().catch(() => false))) continue;
      const box = await loc.boundingBox();
      if (box && box.width > 120) { nameLocator = loc; via = `fallback-text-input#${i}`; break; }
    }
  }
  if (!nameLocator) return { ok: false, step: 'name-input', detail: 'Could not find family name input on Step 1' };
  await nameLocator.fill(name);
  if (steward) {
    const st = await findFirstVisible(page, ['input[name="steward"]', '#steward', 'input[placeholder*="first name" i]']);
    if (st) await st.locator.fill(steward);
  }
  if (values) {
    const ta = await findFirstVisible(page, ['textarea[name="values"]', '#values', 'main textarea']);
    if (ta) await ta.locator.fill(values);
  }
  // Trigger input events in case framework listens on change/input.
  await nameLocator.dispatchEvent('input').catch(() => {});
  return { ok: true, via };
}

export async function clickNextOnStep1(page) {
  const next = await findButtonByTextRegex(page, /^\s*(Next|Next →|Next ขั้นถัดไป|ถัดไป)\s*/i, { excludeRegex: /free/i });
  if (!next) {
    // Broader fallback for buttons containing "Next"
    const next2 = await findButtonByTextRegex(page, /\bNext\b|ถัดไป/i, { excludeRegex: /free/i });
    if (!next2) return { ok: false, detail: 'No visible "Next" button found on Step 1' };
    await next2.locator.click({ timeout: 8000 });
    return { ok: true, label: next2.text };
  }
  await next.locator.click({ timeout: 8000 });
  return { ok: true, label: next.text };
}

export async function looksLikeStep2(page) {
  const info = await page.evaluate(() => {
    const txt = document.body ? document.body.innerText : '';
    const nameInputs = [...document.querySelectorAll('#family-name, input[name="name"], input[name="familyName"], input#name')].filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0 && getComputedStyle(el).display !== 'none');
    return { txt, nameInputVisible: nameInputs.length > 0 };
  }).catch(() => ({ txt: '', nameInputVisible: false }));
  const hasRunFree = /run it free|run free/i.test(info.txt);
  const hasPreSign = /12\s*USDC/i.test(info.txt) && (/once|what you sign/i.test(info.txt));
  // Step 2 shows pay/run-free cards and hides the Step 1 family-name input.
  return (hasRunFree || hasPreSign) && (!info.nameInputVisible || /what you sign/i.test(info.txt));
}

export async function gotoStep2(page, baseUrl, draft, { values = '', preferUi = false, timeoutMs = 30000 } = {}) {
  // Prefer real user journey on Step 1 (type name → Next) unless preferUi is false and query shortcut works fast.
  if (preferUi) {
    await page.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    await page.waitForTimeout(1200);
    // If already on Step 2 via saved state, continue.
    if (await looksLikeStep2(page)) return { ok: true, via: 'already-step2' };
    const filled = await fillStepOneDraft(page, { name: draft.name, values });
    if (!filled.ok) {
      // Fall back to ?pay=1&d= below before giving up
    } else {
      await page.waitForTimeout(300);
      const clicked = await clickNextOnStep1(page);
      if (clicked.ok) {
        const start = Date.now();
        while (Date.now() - start < 10000) {
          if (await looksLikeStep2(page)) return { ok: true, via: 'ui-step1', nameSelector: filled.via };
          await page.waitForTimeout(300);
        }
      }
    }
  }
  const pubDraft = { ...draft };
  delete pubDraft.values;
  const dParam = encodeDraftFragment(pubDraft);
  await page.goto(`${baseUrl}/new?pay=1&d=${encodeURIComponent(dParam)}`, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  const start = Date.now();
  while (Date.now() - start < 15000) {
    if (await looksLikeStep2(page)) return { ok: true, via: 'query-pay1' };
    await page.waitForTimeout(400);
  }
  // Last resort: go back to plain /new and try UI step-by-step with generic selectors.
  await page.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  await page.waitForTimeout(1500);
  const filled = await fillStepOneDraft(page, { name: draft.name, values });
  if (filled.ok) {
    await clickNextOnStep1(page);
    const s2 = Date.now();
    while (Date.now() - s2 < 10000) {
      if (await looksLikeStep2(page)) return { ok: true, via: 'ui-step1-retry', nameSelector: filled.via };
      await page.waitForTimeout(300);
    }
  }
  const visibleButtons = await page.evaluate(() => [...document.querySelectorAll('button, a')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => (b.innerText || '').trim()).filter(Boolean).slice(0, 30));
  return { ok: false, detail: `Could not reach Step 2. Visible buttons/links on page: ${JSON.stringify(visibleButtons)}` };
}

export function screenshotDir(dir = '/tmp/l5-qa/artifacts') {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function saveScreenshotSafe(page, namePrefix, outDir = '/tmp/l5-qa/artifacts') {
  try {
    const dir = screenshotDir(outDir);
    const p = path.join(dir, `${namePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.png`);
    await page.screenshot({ path: p, fullPage: false, timeout: 15000 });
    return p;
  } catch {
    return null;
  }
}
