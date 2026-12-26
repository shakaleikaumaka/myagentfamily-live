// SPDX-License-Identifier: GPL-3.0-or-later
// Live 3D fairy-tale world + journey mid-section tests:
// hero & journey i18n parity, forbidden-word laws, stable video asset paths, local-only bundle & CSP hygiene.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import worker from '../src/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

execFileSync('node', ['scripts/build-app.mjs'], { cwd: ROOT, stdio: 'pipe' });
execFileSync('node', ['scripts/build-vr-world.mjs'], { cwd: ROOT, stdio: 'pipe' });

const en = JSON.parse(read('i18n/en.json'));
const zh = JSON.parse(read('i18n/zh.json'));
const th = JSON.parse(read('i18n/th.json'));
const indexHtml = read('public/index.html');
const newHtml = read('public/new.html');
const pepsHtml = read('public/peps.html');
const vrCss = read('public/assets/vr-world.css');
const vrSrc = read('src/client/vr-world.mjs');
const vrJs = read('public/assets/vr-world.js');

const BAD_ZH_FAMILY = ['家', '族'].join('');
const BAD_FOREVER = ['for', 'ever'].join('');
const BAD_LOAD = ['Load', ' failed'].join('');
const FORBIDDEN_PATTERNS = [
  ['Ven', 'mo'].join(''),
  ['jordan', 'ham'].join(''),
  ['ham', 'agents'].join(''),
  ['Nav', 'Point'].join(''),
  ['fox', '-mask'].join(''),
  BAD_FOREVER,
  BAD_ZH_FAMILY
];

test('hero home.title & home.fairy match Shaka 26 Dec words in EN / 中文 / ไทย with exact key parity', () => {
  assert.equal(en['home.title'], 'Your agents are a soul, not a server');
  assert.equal(zh['home.title'], '你的智能体是一个灵魂，而不是一台服务器');
  assert.equal(th['home.title'], 'เอเจนต์ของคุณคือวิญญาณ ไม่ใช่เซิร์ฟเวอร์');

  assert.equal(en['home.fairy'], 'Every human needs an agent family. You live the fairy tale — our agents run the details. Shine a light, and change the world.');
  assert.equal(zh['home.fairy'], '每个人都需要一个智能体家庭。你生活在童话里——细节交给我们的智能体打理。点亮一束光，改变世界。');
  assert.equal(th['home.fairy'], 'ทุกคนควรมีครอบครัวเอเจนต์ คุณใช้ชีวิตในนิทาน รายละเอียดให้เอเจนต์ของเราดูแล ส่องแสงสว่างแล้วโลกจะเปลี่ยนไป');

  const keysEn = Object.keys(en).sort();
  assert.deepEqual(Object.keys(zh).sort(), keysEn, 'zh keys match en keys exactly');
  assert.deepEqual(Object.keys(th).sort(), keysEn, 'th keys match en keys exactly');
  assert.equal(JSON.stringify(Object.keys(en)), JSON.stringify(Object.keys(zh)), 'key order preserved in zh');
  assert.equal(JSON.stringify(Object.keys(en)), JSON.stringify(Object.keys(th)), 'key order preserved in th');

  for (const lang of ['en', 'zh', 'th']) {
    assert.deepEqual(JSON.parse(read(`public/i18n/${lang}.json`)), { en, zh, th }[lang], `public/i18n/${lang}.json rebuilt`);
  }

  // Hero ordering: h1 → fairy line → home.sub lede → Start CTA → $12/$0 offer line
  const iH1 = indexHtml.indexOf('data-i18n="home.title"');
  const iFairy = indexHtml.indexOf('class="fairy-line" data-i18n="home.fairy"');
  const iSub = indexHtml.indexOf('data-i18n="home.sub"');
  const iPrice = indexHtml.indexOf('data-i18n="home.price"');
  assert.ok(iH1 > 0 && iH1 < iFairy && iFairy < iSub && iSub < iPrice, 'hero copy order h1 → fairy → lede → price');
  assert.ok(indexHtml.includes('$12 one time in USDC on Base, or run it yourself for $0.'), '$12 USDC on Base / $0 offer stays visible in hero');
});

test('journey.* and vrui.* keys present, translated and non-empty in all 3 dictionaries; no forbidden tokens', () => {
  assert.equal(en['journey.title'], 'A journey made possible because of my agent family — bridging together my global family');
  assert.equal(en['journey.light'], 'Shine a light — and change the world. Every human needs an agent family.');
  assert.ok(zh['journey.title'].length > 8 && th['journey.title'].length > 8);
  assert.ok(!/家族/.test(zh['journey.title'] + zh['home.fairy'] + zh['home.title']), 'zh never uses 家族');
  assert.ok(zh['journey.title'].includes('ʻohana') === false && zh['journey.credit'].includes('ʻohana'), 'ʻohana kept verbatim where present');

  const newKeys = Object.keys(en).filter((k) => k.startsWith('journey.') || k.startsWith('vrui.') || k === 'home.fairy');
  assert.ok(newKeys.length >= 19, `substantial journey dictionary (${newKeys.length} keys)`);
  assert.ok(!('journey.cutClean' in en) && !('journey.cutLive' in en), 'cut switcher labels removed from dictionary');
  const joinedNew = newKeys.map((k) => `${en[k]}\n${zh[k]}\n${th[k]}`).join('\n');
  for (const bad of FORBIDDEN_PATTERNS) {
    assert.ok(!joinedNew.toLowerCase().includes(bad.toLowerCase()), `new i18n free of forbidden token ${bad}`);
  }
  assert.ok(!/\bOSO\b/.test(joinedNew), 'Open Source Orchestra never abbreviated as OSO in new i18n');

  for (const [label, html] of [['index.html', indexHtml], ['vr-world.css', vrCss], ['vr-world.mjs', vrSrc]]) {
    for (const bad of FORBIDDEN_PATTERNS) {
      assert.ok(!html.toLowerCase().includes(bad.toLowerCase()), `${label} free of forbidden token ${bad}`);
    }
    assert.ok(!html.includes(BAD_LOAD), `${label} never shows raw browser failure string`);
    assert.ok(!/\bOSO\b/.test(html), `${label} never abbreviates Open Source Orchestra`);
  }
});

test('journey mid-section markup: between #how and #year, single branded hero cut shared with VR cinema, credits & controls', () => {
  const iHow = indexHtml.indexOf('id="how"');
  const iJourney = indexHtml.indexOf('id="journey"');
  const iYear = indexHtml.indexOf('id="year"');
  assert.ok(iHow > 0 && iHow < iJourney && iJourney < iYear, '#journey sits in-flow between #how and #year');

  const defaultSrc = '/assets/visual/journey-1m11s-live-animated.mp4';
  assert.ok(indexHtml.includes(`id="journey-bg-video"`) && indexHtml.includes(`src="${defaultSrc}"`), 'journey backdrop default src present');
  // Both videos share the exact same default asset path → one-file replacement updates both
  const videoTags = [...indexHtml.matchAll(/<video\b[^>]*>/g)].map((m) => m[0]);
  const jTag = videoTags.find((t) => t.includes('id="journey-bg-video"'));
  const vTag = videoTags.find((t) => t.includes('id="vr-cinema-video"'));
  assert.ok(jTag && vTag, 'both journey and VR cinema video tags exist');
  assert.ok(jTag.includes(`src="${defaultSrc}"`) && vTag.includes(`src="${defaultSrc}"`), 'both default to branded 1:11 hero cut');
  assert.ok(jTag.includes('poster="/assets/visual/journey-1m11s-branded-poster.jpg"'), 'poster wired on journey backdrop');
  assert.ok(vTag.includes('muted') && vTag.includes('playsinline') && vTag.includes('loop'), 'cinema video muted loop playsinline');

  for (const id of ['vr-tilt-btn', 'vr-enter-btn', 'vr-pause-btn', 'journey-pause-btn', 'maf-vr-bg', 'vr-explore-overlay', 'vr-explore-close']) {
    assert.ok(indexHtml.includes(`id="${id}"`), `#${id} present in index.html`);
  }
  assert.ok(!indexHtml.includes('data-cut=') && !indexHtml.includes('journey.cutClean') && !indexHtml.includes('journey.cutLive'), 'photo-still cut switcher removed — single branded hero 1:11 cut only');
  const vrSrc = readFileSync(path.join(ROOT, 'src/client/vr-world.mjs'), 'utf8');
  assert.ok(!vrSrc.includes('journey-1m11s-kenburns.mp4') && !vrSrc.includes('setCut('), 'vr-world source has zero photo-still cut references');
  assert.ok(indexHtml.includes('href="/assets/visual/journey-1m11s-live-animated.mp4" download'), 'download film link present');

  const verbatimCredit = 'Photos: EthCC 2026 · ETHPrague 2026 · ETHGlobal · Official Devcon 8 photographers (Devcon 8, Mumbai, 3–6 Nov 2026)';
  assert.ok(indexHtml.includes(verbatimCredit), 'verbatim end-credit line rendered on page');
  assert.equal(en['journey.photoCredit'], verbatimCredit, 'verbatim end-credit line in en.json');
  assert.ok(indexHtml.includes('role="dialog" aria-modal="true"'), 'explore overlay is a user-invoked aria-modal dialog');
  assert.ok(/<div id="vr-explore-overlay"[^>]*\bhidden\b/.test(indexHtml), 'explore overlay hidden initially (only opens on explicit click)');
});

test('VR canvas & script appear ONLY on home `/`, zero inline JS, no /new or /peps contamination', () => {
  assert.ok(/<body class="muse-world">\s*<canvas id="maf-vr-bg" aria-hidden="true"><\/canvas>/.test(indexHtml), 'canvas is first child of body for immediate backdrop');
  assert.ok(indexHtml.includes('<script src="/assets/vr-world.js" defer></script>'), 'plain defer IIFE script tag on home');
  assert.ok(indexHtml.includes('<link rel="stylesheet" href="/assets/vr-world.css">'), 'vr-world.css linked after style.css');
  assert.ok(indexHtml.indexOf('/assets/style.css') < indexHtml.indexOf('/assets/vr-world.css'), 'vr-world.css overrides style.css by order');

  for (const [name, html] of [['new.html', newHtml], ['peps.html', pepsHtml]]) {
    assert.ok(!html.includes('maf-vr-bg'), `${name} has no VR background canvas`);
    assert.ok(!html.includes('vr-world.js'), `${name} does not load vr-world.js`);
    assert.ok(!html.includes('vr-world.css'), `${name} does not load vr-world.css`);
  }
  for (const m of indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.equal(m[2].trim(), '', 'zero inline <script> bodies in index.html');
  }
  assert.ok(indexHtml.includes('data-frame="/assets/frames-dist/myagentfamily.json"'), 'official frames tag untouched');
});

test('local web-ready mp4 assets and poster exist with mobile-friendly sizes (no hardcoded content hash so one-file swaps stay easy)', () => {
  for (const rel of [
    'public/assets/visual/journey-1m11s-kenburns.mp4',
    'public/assets/visual/journey-1m11s-live-animated.mp4'
  ]) {
    const p = path.join(ROOT, rel);
    assert.ok(existsSync(p), `${rel} exists`);
    const size = statSync(p).size;
    assert.ok(size > 1_000_000, `${rel} > 1 MB (${size})`);
    assert.ok(size < 8_500_000, `${rel} mobile-friendly (< 8.5 MB, actual ${(size / 1e6).toFixed(2)} MB)`);
  }
  const poster = path.join(ROOT, 'public/assets/visual/journey-1m11s-branded-poster.jpg');
  assert.ok(existsSync(poster) && statSync(poster).size > 10_000, 'journey poster exists and non-trivial');
});

test('built vr-world.js bundle parses as IIFE, is self-contained, has license copy & debug hook fields', () => {
  assert.ok(existsSync(path.join(ROOT, 'public/assets/vr-world.js')));
  assert.ok(vrJs.length > 100_000, 'Three.js world bundled locally into vr-world.js');
  assert.ok(vrJs.startsWith('// SPDX-License-Identifier: GPL-3.0-or-later'), 'bundle carries SPDX banner');
  assert.ok(!vrJs.includes('unpkg.com') && !vrJs.includes('jsdelivr.net') && !vrJs.includes('cdn.jsdelivr'), 'no CDN script dependency in bundle');

  const req = createRequire(import.meta.url);
  const esbuild = req('esbuild');
  const out = esbuild.transformSync(vrJs, { loader: 'js', format: 'iife', target: 'es2020' });
  assert.ok(out.code.length > 1000, 'vr-world.js parses cleanly as IIFE JavaScript');

  const license = read('public/assets/vr/THREE-LICENSE.txt');
  assert.ok(license.includes('MIT') && license.includes('three.js'), 'Three.js MIT license served locally');

  for (const field of ['ok', 'mode', 'yaw', 'pitch', 'lightX', 'lightY', 'cinemaTime', 'videoPaused', 'tiltEnabled', 'journeyCut']) {
    assert.ok(vrSrc.includes(field), `debug hook exposes ${field}`);
  }
  assert.ok(vrSrc.includes('window.__mafVrDebug'), 'window.__mafVrDebug exposed');
  assert.ok(vrSrc.includes('requestPermission'), 'iOS DeviceOrientation permission flow implemented');
  assert.ok(vrSrc.includes('webglcontextlost') && vrSrc.includes('vr-fallback'), 'graceful WebGL fallback & context-loss handling');
  assert.ok(vrSrc.includes('prefers-reduced-motion: reduce') && vrSrc.includes("document.hidden"), 'reduced-motion & hidden-tab loop handling');
});

test('vr-world.css glass, canvas layering, typography and explore touch-action contracts', () => {
  assert.ok(/#maf-vr-bg\s*\{[^}]*position:\s*fixed;[^}]*pointer-events:\s*none;/s.test(vrCss), 'page-mode canvas fixed + pointer-events none');
  assert.ok(/#maf-vr-bg\.in-explore\s*\{[^}]*pointer-events:\s*auto;[^}]*touch-action:\s*none;/s.test(vrCss), 'explore canvas pointer-events auto + touch-action none');
  assert.ok(vrCss.includes('rgba(255, 253, 248, 0.84)'), 'luminous cream glass cards');
  assert.ok(vrCss.includes('rgba(5, 38, 46, 0.72)'), 'hero dark glass');
  assert.ok(vrCss.includes('backdrop-filter: blur(8px)') && vrCss.includes('-webkit-backdrop-filter: blur(8px)'), 'both standard and WebKit backdrop-filter');
  assert.ok(vrCss.includes('clamp(2.2rem, 5.6vw, 4.1rem)'), 'large luminous hero h1 clamp');
  assert.ok(vrCss.includes('clamp(1.05rem, 2.2vw, 1.4rem)'), 'fairy-line clamp');
  assert.ok(vrCss.includes('perspective(900px)'), 'interactive 3D tilt perspective on journey backdrop');
});

test('CSP keeps local script and media-src self with zero loosening on /, /new, /peps', async () => {
  const env = {
    ASSETS: {
      fetch: async (req) => {
        const p = new URL(req.url).pathname;
        return new Response('<!doctype html><html lang="en"><body>ok</body></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
      }
    }
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  for (const p of ['/', '/new', '/peps']) {
    const res = await worker.fetch(new Request(`https://myagentfamily.com${p}`), env, ctx);
    const csp = res.headers.get('content-security-policy') || '';
    const dir = {};
    for (const part of csp.split(';')) {
      const t = part.trim();
      if (!t) continue;
      const sp = t.indexOf(' ');
      dir[sp < 0 ? t : t.slice(0, sp)] = sp < 0 ? [] : t.slice(sp + 1).trim().split(/\s+/);
    }
    assert.ok(dir['script-src'].includes("'self'"), `${p} script-src 'self'`);
    assert.ok(!dir['script-src'].includes("'unsafe-inline'"), `${p} inline scripts still forbidden`);
    assert.ok(dir['media-src'] && dir['media-src'].includes("'self'"), `${p} media-src allows 'self' videos`);
    assert.ok(dir['object-src'].includes("'none'") && dir['base-uri'].includes("'none'"), `${p} object/base-uri locks intact`);
  }
});
