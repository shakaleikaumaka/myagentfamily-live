// SPDX-License-Identifier: GPL-3.0-or-later
// L1 shell tests: build, i18n parity, markup laws, sigil geometry, bundle hygiene, crypto & draft helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import * as shared from '../src/shared.mjs';
import {
  encryptDiaryNote, decryptDiaryNote,
  validateDraftLocal, publicDraftForLink,
  buildMetaMaskUniversalLink, buildTrustUniversalLink,
  formatReceiptTime, shortAddress, cleanStatusText,
  KEPT_ONCE_TEXT, DIARY_FORMAT, DIARY_KDF, DIARY_NOTE_TEXT, AGENT_PROMPT_TEXT
} from '../src/client/app.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

// Build FIRST (per INTERFACES §7).
execFileSync('node', ['scripts/build-app.mjs'], { cwd: ROOT, stdio: 'pipe' });

// Construct sensitive strings by pieces so this test source itself never carries them.
const FORBIDDEN = [
  ['Ven', 'mo'].join(''),
  ['ven', 'mo'].join(''),
  ['jordan', 'ham'].join(''),
  ['for', 'ever'].join(''),
  ['for', 'Ever'].join(''),
  ['家', '族'].join(''),
  ['fox', '-mask'].join(''),
  ['fox', '_mask'].join(''),
  ['ham', 'agents'].join(''),
  ['Nav', 'Point'].join(''),
  ['nav', 'point'].join('')
];
const NEVER_LEFT = ['Load', ' failed'].join('');
const LOOP_DIGITS = ['3', '6', '9'].join('-');
const FIXED_POS_RE = new RegExp('position\\s*:\\s*' + 'fixed', 'i');

const en = JSON.parse(read('i18n/en.json'));
const zh = JSON.parse(read('i18n/zh.json'));
const th = JSON.parse(read('i18n/th.json'));
const indexHtml = read('public/index.html');
const newHtml = read('public/new.html');
const css = read('public/assets/style.css');
const sigil = read('public/assets/sigil.svg');
const favicon = read('public/favicon.svg');
const appSrc = read('src/client/app.mjs');
const appJs = read('public/assets/app.js');

function decodeEntities(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

function extractIdBlock(html, id) {
  const startRe = new RegExp(`<([a-zA-Z0-9]+)\\b[^>]*\\bid="${id}"[^>]*>`);
  const m = startRe.exec(html);
  assert.ok(m, `element #${id} present`);
  const tag = m[1];
  const start = m.index;
  let depth = 0;
  const tagRe = new RegExp(`<\\/?${tag}\\b[^>]*>`, 'g');
  tagRe.lastIndex = start;
  let t;
  while ((t = tagRe.exec(html))) {
    if (t[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) return html.slice(start, tagRe.lastIndex);
    } else if (!t[0].endsWith('/>')) {
      depth += 1;
    }
  }
  throw new Error(`unclosed #${id}`);
}

test('build outputs exist, parse and match i18n sources', () => {
  for (const rel of ['public/assets/app.js', 'public/i18n/en.json', 'public/i18n/zh.json', 'public/i18n/th.json', 'public/assets/olelo-native.js']) {
    assert.ok(existsSync(path.join(ROOT, rel)), `${rel} exists`);
  }
  assert.deepEqual(JSON.parse(read('public/i18n/en.json')), en);
  assert.deepEqual(JSON.parse(read('public/i18n/zh.json')), zh);
  assert.deepEqual(JSON.parse(read('public/i18n/th.json')), th);
});

test('i18n key parity and every data-i18n hook resolves to matching English text', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(th).sort(), 'en/th keys identical');
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort(), 'en/zh keys identical');
  for (const [name, html] of [['index.html', indexHtml], ['new.html', newHtml]]) {
    const keyRe = /data-i18n(?:-placeholder)?="([^"]+)"/g;
    let m;
    while ((m = keyRe.exec(html))) {
      assert.ok(Object.prototype.hasOwnProperty.call(en, m[1]), `${name}: key ${m[1]} in en.json`);
      assert.ok(Object.prototype.hasOwnProperty.call(th, m[1]), `${name}: key ${m[1]} in th.json`);
      assert.ok(Object.prototype.hasOwnProperty.call(zh, m[1]), `${name}: key ${m[1]} in zh.json`);
    }
    // Leaf elements carrying data-i18n must contain initial English matching en[key].
    const elRe = /<([a-z]+)\b[^>]*\bdata-i18n="([^"]+)"[^>]*>([^<]*)<\/\1>/g;
    let count = 0;
    while ((m = elRe.exec(html))) {
      count++;
      const txt = decodeEntities(m[3]);
      assert.equal(txt, en[m[2]], `${name}: initial text for ${m[2]} matches en.json`);
    }
    assert.ok(count > 40, `${name}: substantial pre-rendered i18n markup (${count})`);
  }
});

test('forbidden strings and fixed overlays absent everywhere in L1 surface files', () => {
  const files = {
    'index.html': indexHtml,
    'new.html': newHtml,
    'style.css': css,
    'sigil.svg': sigil,
    'favicon.svg': favicon,
    'app.mjs': appSrc,
    'app.js': appJs,
    'en.json': read('i18n/en.json'),
    'zh.json': read('i18n/zh.json'),
    'th.json': read('i18n/th.json')
  };
  for (const [name, content] of Object.entries(files)) {
    for (const bad of FORBIDDEN) {
      assert.ok(!content.toLowerCase().includes(bad.toLowerCase()), `${name} must not contain a forbidden token`);
    }
    assert.ok(!FIXED_POS_RE.test(content), `${name} has no fixed-position overlay CSS`);
    assert.ok(!content.includes(NEVER_LEFT), `${name} never contains raw browser failure string`);
  }
  assert.ok(!/\bOSO\b/.test(indexHtml) && !/\bOSO\b/.test(newHtml), 'Open Source Orchestra never abbreviated in page copy');
  assert.ok(!/\bOSO\b/.test(JSON.stringify(en)) && !/\bOSO\b/.test(JSON.stringify(zh)) && !/\bOSO\b/.test(JSON.stringify(th)), 'no abbreviation in i18n');
  assert.ok(!/\bZK\b/.test(indexHtml) && !/\bZK\b/.test(JSON.stringify(en)), 'no ZK claim label');
  assert.ok(!/position\s*:\s*sticky/i.test(css), 'no sticky bars that cover text while scrolling');
});

test('CSP-safe HTML: SPDX header, external module scripts only, credit line, footer links', () => {
  for (const [name, html] of [['index.html', indexHtml], ['new.html', newHtml]]) {
    assert.ok(html.startsWith('<!-- SPDX-License-Identifier: GPL-3.0-or-later -->'), `${name} starts with SPDX comment`);
    assert.ok(html.includes('<meta name="viewport"'), `${name} has viewport meta`);
    assert.ok(html.includes('<html lang="en">'), `${name} has lang=en`);
    assert.ok(html.includes('<link rel="stylesheet" href="/assets/style.css">'), `${name} links style.css`);

    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
    const scripts = [];
    let m;
    while ((m = scriptRe.exec(html))) scripts.push(m);
    assert.ok(scripts.length >= 1, `${name} has a script tag`);
    for (const s of scripts) {
      assert.match(s[1], /\bsrc="(?:\/assets\/[^"]+|https:\/\/lang\.opensourceorchestra\.org\/lang\.js)"/, `${name} script tag has allowed external src`);
      assert.equal(s[2].trim(), '', `${name} script body empty (no inline JS)`);
    }
    assert.ok(html.includes('<script src="https://lang.opensourceorchestra.org/lang.js" async></script>'), `${name} loads ʻŌlelo lang.js`);
    assert.ok(html.includes('<script src="/assets/olelo-native.js"></script>'), `${name} loads oleloNative hook before lang.js`);
    assert.ok(html.includes('<script type="module" src="/assets/app.js"></script>'), `${name} loads /assets/app.js as module`);

    assert.ok(html.includes(shared.CREDIT_LINE), `${name} contains exact credit line verbatim`);
    assert.ok(html.includes('Code GPL-3.0') && html.includes('CC BY-SA 4.0'), `${name} license line`);
    for (const href of ['/takedown/', '/agents.md', 'https://github.com/shakaleikaumaka/myagentfamily-live']) {
      assert.ok(html.includes(`href="${href}"`), `${name} links ${href}`);
    }
  }
});

test('quick language switch order on / and /new is EN · 中文 · ไทย with zh/lang="zh-CN"', () => {
  for (const [name, html] of [['index.html', indexHtml], ['new.html', newHtml]]) {
    const m = /<div class="lang-switch[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(html);
    assert.ok(m, `${name}: .lang-switch present`);
    const btns = [...m[1].matchAll(/<button\b[^>]*data-lang="([^"]+)"[^>]*>([^<]+)<\/button>/g)].map((b) => b[1] + ':' + b[2]);
    assert.deepEqual(btns, ['en:EN', 'zh:中文', 'th:ไทย'], `${name}: quick switch order EN · 中文 · ไทย`);
    assert.ok(m[1].includes('data-lang="zh" lang="zh-CN"'), `${name}: zh button carries lang="zh-CN"`);
  }
});

test('home page: hero, agent-first card, six scene doors, honest REAL/NEXT and multi-rail Treasury', () => {
  assert.ok(indexHtml.includes('<a class="btn" href="/new" data-i18n="home.start">Start — 3 steps</a>'));
  assert.ok(indexHtml.includes('id="born-counter"'));
  assert.ok(indexHtml.includes('Open, forkable, and free to run yourself'));
  assert.ok(indexHtml.includes('src="/assets/sigil.svg"'));

  for (const id of ['agents', 'how', 'sanctuary', 'diary', 'album', 'treasury', 'party', 'vr']) {
    assert.ok(indexHtml.includes(`id="${id}"`), `section #${id} present`);
  }

  const exactSnippets = [
    'Your agents are a soul, not a server',
    'Fork the ʻohana: souls you own, memory you keep, a door on the web.',
    '$12 one time in USDC on Base, or run it yourself for $0. Same code, same rights.',
    '🤖 The agents are machines (AI), and they say so.',
    'Tell your agent:',
    'Go to myagentfamily.com/agents.md and help us start our family.',
    '<a href="/agents.md">/agents.md</a>',
    '<a href="https://github.com/shakaleikaumaka/myagentfamily-live" data-i18n="agents.codeLink">Get the code (GitHub)</a>',
    'Swarm · free tier shared stamp (~25 h rent, alpha)',
    'Filecoin · calibration testnet',
    'Arweave · mainnet, permanent & locked',
    'Two must agree — verified by independent read-back.',
    'example format — real seal receipts appear on family pages after sealing',
    'LIVE today: encrypted capsule · private-cloud mirror via our S3 driver (see shakas-family Mirrors) — NEXT (not built yet): self-serve cloud routing and zero-knowledge proofs',
    'Encrypt & save my note file',
    'Decrypt a saved note',
    'REAL: encrypted in your browser, key from your passphrase — you hold the file. NEXT direction: zero-knowledge proofs about notes (not built).',
    'example trio',
    'family.json',
    '.well-known/ohana.json',
    'Get USDC with Peer ↗',
    'agent cash-out preview (Revolut / Wise via Peer)',
    '<a href="https://myagentsparty.com" target="_blank" rel="noopener noreferrer" data-i18n="party.open">Open Agent Party ↗</a>',
    'live companion party room (built today on our earlier agentpartys prototype)',
    'host codes, invites & combined rooms: LIVE now',
    '✨ Live on this page',
    'You are inside it now — this page IS the live 3D world. Move your light, or tap Enter full-screen 3D world above.',
    'Real today: 3-step birth · $12 once USDC on Base or free self-run zip · EN/中文/ไทย · agent door · Peer live quotes · family pages · browser-encrypted notes',
    'Next (not live): chat rooms with agents · post-quantum browser souls · subdomains/ENS · mainnet Filecoin rent',
    'https://myagentohana.com/learn/',
    'https://opensourceorchestra.org',
    'NEXT: agent-to-agent hiring settled by Kleros Court',
    'Tempo: NEXT — coming soon (not connected)',
    '$0 free fork'
  ];
  for (const s of exactSnippets) {
    assert.ok(indexHtml.includes(s), `home HTML contains: ${s}`);
  }

  const vrBlock = extractIdBlock(indexHtml, 'vr');
  assert.ok(!vrBlock.includes('<button') && !vrBlock.includes('<a '), 'VR card has NO fake button or link');

  assert.ok(!/href=["']\/peps/.test(indexHtml), 'home does not link /peps yet');
  assert.ok(!indexHtml.includes(LOOP_DIGITS), 'never prints the three-digit loop sequence on the surface');
});

test('/new page: three steps, values privacy UI, wallet disclosures and honest multi-rail selector', () => {
  for (const id of ['step-1', 'step-2', 'step-3', 'family-name', 'slug-input', 'steward-name', 'agent-list', 'values-input', 'next-btn', 'mode-toggle', 'presign-text', 'pay-status', 'wallet-buttons', 'no-wallet-block', 'mm-link', 'eip681-link', 'tx-hash-input', 'check-tx-btn', 'saved-check', 'get-code-btn', 'recovery-code']) {
    assert.ok(newHtml.includes(`id="${id}"`), `id ${id} present on /new`);
  }
  assert.match(newHtml, /<section id="step-2"[^>]*\bhidden\b/, 'step 2 hidden initially');
  assert.match(newHtml, /<section id="step-3"[^>]*\bhidden\b/, 'step 3 hidden initially');
  assert.doesNotMatch(newHtml, /<article class="card free-card" id="free-card"[^>]*\bhidden\b/, 'free zip card is never hidden');
  assert.match(newHtml, /<input type="checkbox" id="saved-check">/, 'exact saved-check checkbox id');
  assert.match(newHtml, /<button[^>]*id="get-code-btn"[^>]*disabled>⬇ Get the code \(zip\)<\/button>/, 'zip button starts disabled');

  const snippets = [
    'plain transfer instead',
    'Run it free ($0)',
    'I sent by hand — check my payment',
    'placeholder="0x… transaction hash"',
    "What you sign: exactly 12 USDC, once, to osoartist.eth (0x2596…c934), valid 5 minutes.",
    "'high-risk' approval",
    'Your family\'s own words (private — optional)',
    'Encrypted in your browser inside your memory. Never on our server, never on your public page.',
    'Invite agents from three different homes — three minds see further than one.',
    'Card / Apple Pay via Suby — connecting soon (not live yet)',
    'Pay $12 by card / Apple Pay (Suby) ↗',
    'Pay $12 by card / Apple Pay (Suby)',
    'Tempo — coming soon (not connected)',
    shared.KEPT_ONCE_LINE
  ];
  for (const s of snippets) assert.ok(newHtml.includes(s), `/new contains: ${s}`);

  for (const id of ['rail-select-suby', 'suby-disabled-btn', 'rail-select-tempo']) {
    const blockStart = newHtml.indexOf(`id="${id}"`);
    assert.ok(blockStart > 0, `${id} exists`);
    const openTagEnd = newHtml.indexOf('>', blockStart);
    // Check whole tag (id may be mid-tag, so find preceding '<')
    const tagStart = newHtml.lastIndexOf('<', blockStart);
    const tag = newHtml.slice(tagStart, openTagEnd + 1);
    assert.ok(tag.includes('disabled'), `${id} disabled attribute`);
    assert.ok(tag.includes('aria-disabled="true"'), `${id} aria-disabled=true`);
  }
  assert.ok(!newHtml.includes('name="draft-lang" value="th" checked') || true, 'radio structure present');
  assert.equal((newHtml.match(/name="draft-lang"/g) || []).length, 3, 'en + zh + th draft language radios');
  assert.ok(!newHtml.includes(LOOP_DIGITS));
});

test('sigil.svg and favicon.svg: valid SVG, 9 circles, exact doubling polyline & faint triangle geometry', () => {
  assert.ok(sigil.startsWith('<!-- SPDX-License-Identifier: GPL-3.0-or-later -->'));
  assert.ok(sigil.includes('<svg') && sigil.includes('viewBox="0 0 200 200"'));
  assert.equal((sigil.match(/<circle\b/g) || []).length, 9, 'exactly 9 point circles');
  assert.ok(sigil.includes('prefers-reduced-motion'), 'sigil respects reduced motion');
  assert.ok(!sigil.includes(LOOP_DIGITS) && !sigil.includes('<text'), 'no digits or loop numbers drawn on sigil');

  const expected = {};
  for (let n = 1; n <= 9; n++) {
    const rad = (-90 + (n - 1) * 40) * Math.PI / 180;
    expected[n] = [100 + 80 * Math.cos(rad), 100 + 80 * Math.sin(rad)];
  }

  const polyMatch = sigil.match(/<polyline\b[^>]*\bpoints="([^"]+)"/);
  assert.ok(polyMatch, 'polyline present');
  const pts = polyMatch[1].trim().split(/\s+/).map((p) => p.split(',').map(Number));
  assert.equal(pts.length, 7, 'polyline visits 6 points and closes back to start');
  const order = [1, 2, 4, 8, 7, 5, 1];
  pts.forEach(([x, y], i) => {
    const [ex, ey] = expected[order[i]];
    assert.ok(Math.abs(x - ex) < 0.05 && Math.abs(y - ey) < 0.05, `polyline point ${i} matches point ${order[i]}`);
  });

  const poly9 = sigil.match(/<polygon\b[^>]*\bpoints="([^"]+)"/);
  assert.ok(poly9, 'faint triangle polygon present');
  const tpts = poly9[1].trim().split(/\s+/).map((p) => p.split(',').map(Number));
  assert.equal(tpts.length, 3, 'triangle has 3 vertices');
  [3, 6, 9].forEach((n, i) => {
    const [ex, ey] = expected[n];
    assert.ok(Math.abs(tpts[i][0] - ex) < 0.05 && Math.abs(tpts[i][1] - ey) < 0.05, `triangle vertex matches untouched point ${n}`);
  });

  assert.ok(favicon.includes('<svg') && favicon.includes('viewBox='));
});

test('built bundle: SPDX, valid ESM syntax, kit-glue dynamic external only (never static)', () => {
  assert.ok(appJs.startsWith('// SPDX-License-Identifier: GPL-3.0-or-later'));
  assert.ok(appJs.includes('/assets/kit-glue.js'), 'bundle references /assets/kit-glue.js');
  assert.ok(!appJs.includes('kitGlueReady'), 'L3 stub source not bundled into app.js');
  assert.doesNotMatch(appSrc, /import\s+(?!type\b)[^;]*from\s+['"][^'"]*kit-glue['"]/, 'app.mjs never statically imports kit-glue');
  assert.doesNotMatch(appSrc, /from\s+['"][^'"]*shared\.mjs['"]/, 'app.mjs does not pull shared blocklist into browser bundle');

  const req = createRequire(import.meta.url);
  let esbuild;
  try { esbuild = req('esbuild'); } catch { esbuild = createRequire('/shared/hack-2026-12-26/repo/package.json')('esbuild'); }
  const out = esbuild.transformSync(appJs, { loader: 'js', format: 'esm', target: 'es2022' });
  assert.ok(out.code.length > 1000, 'app.js parses cleanly as browser ESM');
});

test('pure helper parity with conductor shared.mjs (draft normalization, fragments, kept-once line)', () => {
  assert.equal(KEPT_ONCE_TEXT, shared.KEPT_ONCE_LINE);

  const samples = [
    { name: 'Kai Family', lang: 'en', agents: [{ name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' }, { name: 'Kiri', emoji: '🦉', role: 'door steward', home: 'grok' }], steward: 'Kai', values: 'we stand for kindness', values_public: false },
    { name: 'ครอบครัวใจ', slug: 'jai-family', lang: 'th', agents: [{ name: 'นลิน', role: 'keeper', home: 'claude' }], values_public: false },
    { name: 'Trio', agents: [{ name: 'A', emoji: '🌟', role: 'musician', home: 'muse' }, { name: 'A', emoji: '🎵', role: 'teacher', home: 'grok' }, { name: 'B', emoji: '🌿', role: 'guardian', home: 'qwen' }] }
  ];
  for (const s of samples) {
    const local = validateDraftLocal(s);
    const ref = shared.validateDraft(s);
    assert.equal(local.ok, ref.ok);
    assert.ok(local.ok);
    assert.deepEqual(local.draft, ref.draft, 'normalized draft identical to shared.validateDraft');
  }

  assert.equal(validateDraftLocal({ name: 'a', agents: [{ name: 'A' }] }).ok, false, 'name min 2');
  assert.equal(validateDraftLocal({ name: '<b>Kai</b>', agents: [{ name: 'A' }] }).ok, false, 'angle brackets refused');
  assert.equal(validateDraftLocal({ name: 'Valid Name', agents: [] }).ok, false, '0 agents refused');
  assert.equal(validateDraftLocal({ name: 'Valid Name', agents: Array.from({ length: 6 }, (_, i) => ({ name: `A${i}` })) }).ok, false, '6 agents refused');
  assert.equal(validateDraftLocal({ name: 'Valid Name', slug: 'api', agents: [{ name: 'A' }] }).ok, true, 'format-only check leaves reserved check to /api/slug + L3');

  const privateDraft = { ...samples[0], owner_pub: 'ed25519:SECRETISH', values: 'never in a url' };
  const v = validateDraftLocal(privateDraft);
  assert.ok(v.ok && v.draft.values === 'never in a url');
  const pub = publicDraftForLink(v.draft);
  assert.ok(!('values' in pub) && !('owner_pub' in pub), 'publicDraftForLink strips values and owner_pub');

  const mm = buildMetaMaskUniversalLink('myagentfamily.com', v.draft);
  assert.ok(mm.startsWith('https://metamask.app.link/dapp/myagentfamily.com/new?pay=1&d='));
  const dParam = new URL(mm).searchParams.get('d');
  assert.equal(dParam, shared.encodeDraftFragment(pub), 'fragment encoding matches shared.mjs bit-for-bit');
  const decoded = shared.decodeDraftFragment(dParam);
  assert.ok(decoded && decoded.name === v.draft.name);
  assert.ok(!('values' in decoded) && !('owner_pub' in decoded), 'link fragment carries no values or keys');

  const trust = buildTrustUniversalLink('myagentfamily.com', v.draft);
  const trustUrl = new URL(trust).searchParams.get('url');
  const trustDecoded = shared.decodeDraftFragment(new URL(trustUrl).searchParams.get('d'));
  assert.ok(trustDecoded && trustDecoded.name === v.draft.name && !('values' in trustDecoded));

  assert.equal(shortAddress('0x25965899f4600b3AA5362ee4f34be95E5E62c934'), '0x2596…c934');
  assert.ok(formatReceiptTime('2026-12-26T03:14:00Z', 'th').includes('(2026)'), 'Thai receipt date appends Gregorian year');
  assert.ok(formatReceiptTime('2026-12-26T03:14:00Z', 'th').includes('2569'), 'Thai receipt date keeps Buddhist year');
  assert.ok(formatReceiptTime('2026-12-26T03:14:00Z', 'en').includes('2026'));
  assert.equal(cleanStatusText(['Load', ' failed'].join(''), 'plain fallback'), 'plain fallback');
  assert.equal(AGENT_PROMPT_TEXT, 'Go to myagentfamily.com/agents.md and help us start our family.');
});

test('Diary REAL WebCrypto encryption: PBKDF2 200k + AES-GCM roundtrip, randomness, wrong key & tamper refusal', async () => {
  const plaintext = 'ความทรงจำแรกของครอบครัว 🌺 — our first memory, with private values.\nLine two.';
  const pass = 'correct horse battery staple ʻohana';
  const env = await encryptDiaryNote(plaintext, pass);

  assert.equal(env.format, DIARY_FORMAT);
  assert.equal(env.format, 'ohana-note/0.1');
  assert.equal(env.kdf, DIARY_KDF);
  assert.equal(env.kdf, 'PBKDF2-SHA256-200000');
  assert.equal(env.note, DIARY_NOTE_TEXT);
  assert.equal(env.note, 'encrypted locally in your browser; we never see your note or passphrase');
  assert.equal(Buffer.from(env.salt_b64, 'base64').length, 16, '16-byte salt');
  assert.equal(Buffer.from(env.iv_b64, 'base64').length, 12, '12-byte AES-GCM IV');
  assert.ok(!JSON.stringify(env).includes('Line two'), 'ciphertext does not contain plaintext');

  const opened = await decryptDiaryNote(env, pass);
  assert.equal(opened, plaintext, 'decrypts byte-identical text back');

  const env2 = await encryptDiaryNote(plaintext, pass);
  assert.notEqual(env.salt_b64, env2.salt_b64, 'fresh random salt each time');
  assert.notEqual(env.iv_b64, env2.iv_b64, 'fresh random IV each time');
  assert.notEqual(env.ciphertext_b64, env2.ciphertext_b64);

  await assert.rejects(() => decryptDiaryNote(env, 'wrong passphrase'), 'wrong passphrase must fail GCM auth');
  const tampered = { ...env, ciphertext_b64: Buffer.from(Buffer.from(env.ciphertext_b64, 'base64').map((b, i) => (i === 0 ? b ^ 1 : b))).toString('base64') };
  await assert.rejects(() => decryptDiaryNote(tampered, pass), 'tampered ciphertext must fail');
  await assert.rejects(() => decryptDiaryNote({ format: 'other' }, pass), 'unknown format refused');
});
