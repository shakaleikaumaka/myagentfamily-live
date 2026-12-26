// SPDX-License-Identifier: GPL-3.0-or-later
// Native Chinese (zh / zh-CN) + ʻŌlelo lang.js 🌐 globe tests:
// i18n parity, quick switch order EN · 中文 · ไทย, oleloNative bridge hook, and CSP for lang.js + Google Translate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import worker from '../src/index.mjs';
import { normalizeUiLang, formatReceiptTime } from '../src/client/app.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

execFileSync('node', ['scripts/build-app.mjs'], { cwd: ROOT, stdio: 'pipe' });

const en = JSON.parse(read('i18n/en.json'));
const zh = JSON.parse(read('i18n/zh.json'));
const th = JSON.parse(read('i18n/th.json'));
const indexHtml = read('public/index.html');
const newHtml = read('public/new.html');
const pepsHtml = read('public/peps.html');

function placeholders(s) {
  return [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

function extractLangSwitch(html) {
  const m = /<div\b[^>]*class="[^"]*\blang-switch\b[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(html);
  assert.ok(m, '.lang-switch block present');
  return m[1];
}

function switchButtons(html) {
  const inner = extractLangSwitch(html);
  return [...inner.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)].map((m) => ({
    attrs: m[1],
    text: m[2].trim(),
    lang: (/\bdata-lang="([^"]+)"/.exec(m[1]) || [])[1] || null,
    htmlLang: (/(?:^|\s)lang="([^"]+)"/.exec(m[1]) || [])[1] || null,
    pressed: (/\baria-pressed="([^"]+)"/.exec(m[1]) || [])[1] || null
  }));
}

test('en / zh / th dictionaries have identical key sets, non-empty strings and identical placeholders', () => {
  const keysEn = Object.keys(en).sort();
  assert.ok(keysEn.length >= 220, `substantial i18n dictionary (${keysEn.length} keys)`);
  assert.deepEqual(Object.keys(zh).sort(), keysEn, 'zh keys == en keys');
  assert.deepEqual(Object.keys(th).sort(), keysEn, 'th keys == en keys');
  for (const k of keysEn) {
    assert.equal(typeof zh[k], 'string', `zh[${k}] is a string`);
    assert.ok(zh[k].trim().length > 0, `zh[${k}] non-empty`);
    assert.deepEqual(placeholders(zh[k]), placeholders(en[k]), `placeholders match for ${k}`);
    assert.deepEqual(placeholders(th[k]), placeholders(en[k]), `placeholders match (th) for ${k}`);
  }
  for (const rel of ['public/i18n/en.json', 'public/i18n/zh.json', 'public/i18n/th.json']) {
    assert.ok(existsSync(path.join(ROOT, rel)), `${rel} exists after build`);
  }
  assert.deepEqual(JSON.parse(read('public/i18n/zh.json')), zh, 'public/i18n/zh.json matches i18n/zh.json');
});

test('Chinese copy conventions: ʻohana kept in original script, never 家族, machine honesty & AI notes clear', () => {
  const rawZh = JSON.stringify(zh);
  const rawEn = JSON.stringify(en);
  const rawTh = JSON.stringify(th);
  for (const bad of ['家族', 'forever', 'Venmo', 'hamagents', 'NavPoint']) {
    assert.ok(!rawZh.toLowerCase().includes(bad.toLowerCase()), `zh never contains forbidden ${bad}`);
  }
  assert.ok(!/\bOSO\b/.test(rawZh), 'Open Source Orchestra never abbreviated as OSO in zh');
  assert.ok(zh['home.sub'].includes('ʻohana'), 'home.sub keeps ʻohana verbatim');
  assert.equal(zh['home.title'], '你的智能体是一个灵魂，而不是一台服务器');
  assert.ok(zh['machines'].includes('机器') && zh['machines'].includes('AI'), 'machines line states agents are machines (AI)');
  assert.ok(zh['s3.machineLine'].includes('机器') && zh['s3.machineLine'].includes('不是人类'), 's3.machineLine honest machine disclosure');
  assert.ok(zh['footer.zhAiNote'].includes('AI') && zh['footer.zhAiNote'].includes('指正'), 'Chinese AI-translation note honest');
  assert.ok(en['footer.zhAiNote'] && th['footer.zhAiNote'], 'footer.zhAiNote present in all three dictionaries');
  for (const [label, raw] of [['en', rawEn], ['th', rawTh]]) {
    assert.ok(!raw.includes('家族'), `${label} has no 家族`);
  }
});

test('normalizeUiLang accepts old en/th values plus zh and zh-CN and rejects non-native codes', () => {
  assert.equal(normalizeUiLang('en'), 'en');
  assert.equal(normalizeUiLang('en-US'), 'en');
  assert.equal(normalizeUiLang('th'), 'th');
  assert.equal(normalizeUiLang('zh'), 'zh');
  assert.equal(normalizeUiLang('zh-CN'), 'zh');
  assert.equal(normalizeUiLang('zh_cn'), 'zh');
  assert.equal(normalizeUiLang('zh-Hans'), 'zh');
  assert.equal(normalizeUiLang('es'), null);
  assert.equal(normalizeUiLang(''), null);
  assert.equal(normalizeUiLang(null), null);
  assert.equal(normalizeUiLang(undefined), null);
  const zhTime = formatReceiptTime('2026-12-26T03:14:00Z', 'zh');
  assert.ok(zhTime.includes('2026'), `zh receipt date contains Gregorian year: ${zhTime}`);
});

test('quick language switch on / and /new is EN · 中文 (zh, lang=zh-CN) · ไทย in that exact order', () => {
  for (const [name, html] of [['index.html', indexHtml], ['new.html', newHtml]]) {
    const bs = switchButtons(html);
    assert.equal(bs.length, 3, `${name}: exactly three quick buttons`);
    assert.deepEqual(bs.map((b) => b.lang), ['en', 'zh', 'th'], `${name}: data-lang order en, zh, th`);
    assert.deepEqual(bs.map((b) => b.text), ['EN', '中文', 'ไทย'], `${name}: labels EN, 中文, ไทย`);
    assert.deepEqual(bs.map((b) => b.htmlLang), ['en', 'zh-CN', 'th'], `${name}: lang attributes en, zh-CN, th`);
    assert.deepEqual(bs.map((b) => b.pressed), ['true', 'false', 'false'], `${name}: initial aria-pressed on EN only`);
    assert.ok(/<div class="lang-switch[^"]*"[^>]*translate="no"[^>]*>/.test(html), `${name}: quick switch labels never machine-translated`);
  }
  assert.ok(indexHtml.includes('<p data-i18n="real.line">Real today: 3-step birth · $12 once USDC on Base or free self-run zip · EN/中文/ไทย ·'), 'real.line copy mentions EN/中文/ไทย');
});

test('lang.js and olelo-native.js external scripts present on home and /new (no inline JS), Peps static contract untouched', () => {
  for (const [name, html] of [['index.html', indexHtml], ['new.html', newHtml]]) {
    const hookIdx = html.indexOf('<script src="/assets/olelo-native.js"></script>');
    const langIdx = html.indexOf('<script src="https://lang.opensourceorchestra.org/lang.js" async></script>');
    assert.ok(hookIdx > 0 && langIdx > 0, `${name}: both hook and lang.js script tags present`);
    assert.ok(hookIdx < langIdx, `${name}: synchronous olelo-native.js comes before async lang.js`);
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      assert.equal(m[2].trim(), '', `${name}: zero inline script bodies`);
    }
  }
  // Peps keeps its own English-only medical disclaimer surface and zero static external http scripts.
  assert.ok(!/<script\b[^>]*\bsrc\s*=\s*["']?https?:/i.test(pepsHtml), 'peps.html static scripts stay local (l13 law)');
  assert.ok(!pepsHtml.includes('lang-switch'), 'peps.html has no native quick switch (English-only Peps)');
});

test('olelo-native.js hook maps lang.js codes (en, zh-CN, th) to app.mjs i18n and defers cleanly before module load', () => {
  const code = read('public/assets/olelo-native.js');
  assert.ok(!/position\s*:\s*fixed/i.test(code), 'no fixed-position CSS in olelo-native.js');

  // Before app.mjs module runs: defers into __mafLangWant
  const w1 = {};
  vm.runInNewContext(code, { window: w1 });
  assert.ok(w1.oleloNative, 'window.oleloNative defined synchronously');
  assert.equal(w1.oleloNative.base, 'en');
  assert.deepEqual(Array.from(w1.oleloNative.langs), ['en', 'zh-CN', 'th']);
  const plain = (v) => JSON.parse(JSON.stringify(v));
  w1.oleloNative.set('zh-CN');
  assert.deepEqual(plain(w1.__mafLangWant), { lang: 'zh' });
  w1.oleloNative.set('zh');
  assert.deepEqual(plain(w1.__mafLangWant), { lang: 'zh' });
  w1.oleloNative.set('th');
  assert.deepEqual(plain(w1.__mafLangWant), { lang: 'th' });
  w1.oleloNative.set('en');
  assert.deepEqual(plain(w1.__mafLangWant), { lang: 'en' });

  // After app.mjs module runs: calls __mafSetLang(l, { fromBridge: true })
  const calls = [];
  const w2 = { __mafSetLang: (l, opts) => calls.push([l, opts]) };
  vm.runInNewContext(code, { window: w2 });
  w2.oleloNative.set('zh-CN');
  w2.oleloNative.set('th');
  w2.oleloNative.set('en');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['zh', { fromBridge: true }],
    ['th', { fromBridge: true }],
    ['en', { fromBridge: true }]
  ]);
});

test('Worker HTML_CSP allows lang.js + globe CSS and Google Translate (only after choice), keeps chat hub and base-uri protections', async () => {
  const env = {
    ASSETS: {
      fetch: async () => new Response('<!doctype html><html lang="en"><body>shell</body></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
    }
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  for (const p of ['/', '/new', '/peps']) {
    const res = await worker.fetch(new Request(`https://myagentfamily.com${p}`), env, ctx);
    const csp = res.headers.get('content-security-policy') || '';
    assert.ok(csp, `${p} carries Content-Security-Policy header`);
    const dir = {};
    for (const part of csp.split(';')) {
      const t = part.trim();
      if (!t) continue;
      const sp = t.indexOf(' ');
      const k = sp < 0 ? t : t.slice(0, sp);
      dir[k] = sp < 0 ? [] : t.slice(sp + 1).trim().split(/\s+/);
    }
    assert.ok(dir['script-src'].includes("'self'"), 'script-src keeps self');
    assert.ok(dir['script-src'].includes('https://lang.opensourceorchestra.org'), 'script-src allows lang.js origin');
    assert.ok(dir['script-src'].includes('https://translate.google.com'), 'script-src allows Google Translate loader origin');
    assert.ok(dir['script-src'].includes('https://translate.googleapis.com'), 'script-src allows Google Translate element bundle origin');
    assert.ok(!dir['script-src'].includes("'unsafe-inline'"), "script-src still forbids inline scripts");
    assert.ok(dir['style-src'].includes("'unsafe-inline'") && dir['style-src'].includes('https://www.gstatic.com'), 'style-src allows inline style + gstatic stylesheet for lang.js & Google');
    assert.ok(dir['img-src'].includes('https://translate.googleapis.com') && dir['img-src'].includes('http://translate.google.com'), 'img-src allows Google widget status images/beacon');
    assert.ok(dir['connect-src'].includes('https://translate-pa.googleapis.com') && dir['connect-src'].includes('https://translate.googleapis.com'), 'connect-src allows Google Translate API calls');
    assert.ok(dir['connect-src'].includes('https://ohana-chat.shakaverse.workers.dev'), 'Totem chat hub still allowed in connect-src');
    assert.ok(dir['font-src'].includes("'self'"), 'font-src still self');
    assert.ok(dir['object-src'].includes("'none'") && dir['base-uri'].includes("'none'") && dir['frame-ancestors'].includes("'none'"), 'security directives preserved');
  }
});

test('frame signature overlay resolves to a real file in public/ (no 404 asset path)', () => {
  const ds = JSON.parse(read('public/assets/frames-dist/myagentfamily.json'));
  const sig = ds.slots.overlay.find((s) => s.kind === 'signature');
  assert.ok(sig && sig.src, 'signature overlay present');
  const baseDir = path.join(ROOT, 'public/assets/frames-dist');
  assert.ok(existsSync(path.resolve(baseDir, sig.src)), `signature src ${sig.src} resolves inside public/assets/frames-dist to an existing file`);
});
