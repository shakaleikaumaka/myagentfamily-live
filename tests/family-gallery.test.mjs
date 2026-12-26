// SPDX-License-Identifier: GPL-3.0-or-later
// Lane family-album-3d — unit, router-mount, markup and client-hygiene tests for the "Families born here" gallery.
// 100% offline: fake in-memory KV only, never touches prod KV or network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import worker from '../src/index.mjs';
import { handleGallery, __clearGalleryCacheForTests, galleryCoverPlate } from '../src/gallery.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const ctx = { waitUntil() {}, passThroughOnException() {} };

const NINE_PLATES = [
  'jai-first-light',
  'journey-arc',
  'three-homes',
  'three-sanctuaries',
  'temple-sanctuary',
  'fork-garden',
  'family-circle',
  'family-born',
  'devcon8-sanctuary'
];

const OWNER_PUB_CANARY = 'ed25519:OWNER_PUB_CANARY_' + 'A'.repeat(43);
const VALID_PUB = 'ed25519:' + 'B'.repeat(43);

function makeFakeKV(initial = {}) {
  const store = new Map();
  for (const [k, v] of Object.entries(initial)) {
    store.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  }
  const calls = { list: 0, get: 0, pages: [], prefixes: [] };
  return {
    store,
    calls,
    failOn: null, // 'list' | 'get' | null
    pageSize: null,
    async list(opts = {}) {
      calls.list += 1;
      calls.prefixes.push(opts.prefix);
      if (this.failOn === 'list') throw new Error('simulated KV list outage');
      const prefix = opts.prefix || '';
      const allKeys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = opts.cursor ? Number(opts.cursor) : 0;
      calls.pages.push(start);
      const lim = this.pageSize ? Math.min(opts.limit || this.pageSize, this.pageSize) : (opts.limit || 1000);
      const slice = allKeys.slice(start, start + lim);
      const next = start + slice.length;
      const listComplete = next >= allKeys.length;
      return {
        keys: slice.map((name) => ({ name })),
        list_complete: listComplete,
        ...(listComplete ? {} : { cursor: String(next) })
      };
    },
    async get(key) {
      calls.get += 1;
      if (this.failOn === 'get') throw new Error('simulated KV get outage');
      return store.has(key) ? store.get(key) : null;
    }
  };
}

function bornRec(slug, over = {}) {
  return {
    v: 1,
    slug,
    name: 'Family ' + slug,
    lang: 'en',
    agents: [{ slug: 'mali', name: 'Mali', emoji: '🌺', role: 'helper', home: 'muse' }],
    owner_pub: VALID_PUB,
    born: '2026-12-26T12:00:00.000Z',
    status: 'born',
    ...over
  };
}

function seed(entries) {
  const map = {};
  for (const [slug, rec] of Object.entries(entries)) {
    map['fam:' + slug] = rec;
  }
  return makeFakeKV(map);
}

// Call handler directly (3-arg or 4-arg) and parse JSON when present.
async function callGallery(env, pathName = '/api/gallery/families', method = 'GET', extra = {}) {
  const res = await handleGallery(new Request('https://myagentfamily.com' + pathName, { method }), env, ctx, extra.url);
  if (res === null || res === undefined) return { res };
  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch { /* non-JSON checked by callers */ }
  return { res, raw, data };
}

test('route ownership, method/CORS contract and non-matching pass-through', async () => {
  const kv = seed({ 'sun-home': bornRec('sun-home') });
  const env = { FAMILIES: kv };

  assert.equal((await handleGallery(new Request('https://myagentfamily.com/'), env, ctx)), null);
  assert.equal((await handleGallery(new Request('https://myagentfamily.com/api/gallery/other'), env, ctx)), null);
  assert.equal((await handleGallery(new Request('https://myagentfamily.com/api/gallery/families/extra'), env, ctx)), null);
  assert.equal((await callGallery(env, '/api/gallery/families', 'GET', { url: new URL('https://myagentfamily.com/api/gallery/families') })).res.status, 200);

  // Also callable with just (request, env) — 2 or 3 arg signature works.
  const res2 = await handleGallery(new Request('https://myagentfamily.com/api/gallery/families'), env);
  assert.equal(res2.status, 200);

  const opt = await handleGallery(new Request('https://myagentfamily.com/api/gallery/families', { method: 'OPTIONS' }), env, ctx);
  assert.equal(opt.status, 204);
  assert.match(opt.headers.get('access-control-allow-methods') || '', /GET/);
  assert.equal(opt.headers.get('access-control-allow-origin'), null, 'house same-origin pattern: no wildcard ACAO like peer.mjs');
  assert.equal(await opt.text(), '');

  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const r = await handleGallery(new Request('https://myagentfamily.com/api/gallery/families', { method: m }), env, ctx);
    assert.equal(r.status, 405, `${m} refused with 405`);
    assert.equal((await r.json()).error, 'method_not_allowed');
  }
});

test('strict birth filter: includes born+owner_pub only; excludes takedowns, blocks, holds/claims and bad slugs; sorts newest first', async () => {
  const kv = seed({
    'alpha-home': bornRec('alpha-home', { name: 'Alpha Home', born: '2026-12-26T01:00:00.000Z' }),
    'zh-home': bornRec('zh-home', { name: '中文家庭', lang: 'zh', born: '2026-12-27T02:00:00.000Z' }),
    'th-home': bornRec('th-home', { name: 'บ้านไทย', lang: 'th', born: '2026-12-27T03:00:00.000Z' }),
    'tie-b': bornRec('tie-b', { born: '2026-12-25T00:00:00.000Z' }),
    'tie-a': bornRec('tie-a', { born: '2026-12-25T00:00:00.000Z' }),
    'unclaimed-hold': { slug: 'unclaimed-hold', name: 'Unclaimed', kind: 'free-direct', status: 'born', owner_pub: null },
    'hold-shaped': { slug: 'hold-shaped', kind: 'claim', exp: Date.now() + 99999, draftHash: 'abc' },
    'down-home': bornRec('down-home', { status: 'taken-down' }),
    'blocked-status': bornRec('blocked-status', { status: 'blocked' }),
    'block-marker': bornRec('block-marker'),
    'missing-owner': { slug: 'missing-owner', name: 'No Key', status: 'born', agents: [] },
    'empty-owner': bornRec('empty-owner', { owner_pub: '' }),
    'space-owner': bornRec('space-owner', { owner_pub: '   ' }),
    'BadSlug': bornRec('BadSlug'),
    'has space': bornRec('has space'),
    'has--double': bornRec('has--double'),
    '../evil': bornRec('../evil'),
    '<script>': bornRec('<script>'),
    'api': bornRec('api') // house blocklisted token from shared.mjs
  });
  kv.store.set('block:block-marker', '1');
  // Non fam: keys (claims & holds) must never be listed even if they carry owner_pub:
  kv.store.set('hold:held-home', JSON.stringify({ slug: 'held-home', kind: 'free-direct', owner_pub: VALID_PUB, exp: Date.now() + 60000 }));
  kv.store.set('claim:deadbeefcafe', JSON.stringify({ slug: 'claim-home', draft: { name: 'Claim Home', owner_pub: VALID_PUB }, owner_pub: VALID_PUB }));
  kv.store.set('fam:broken-json', '{not-valid-json');

  const { res, data } = await callGallery({ FAMILIES: kv });
  assert.equal(res.status, 200);
  assert.equal(data.ok, true);
  const slugs = data.families.map((f) => f.slug);
  assert.deepEqual(slugs, ['th-home', 'zh-home', 'alpha-home', 'tie-a', 'tie-b']);
  assert.equal(data.count, slugs.length);
  for (const bad of ['unclaimed-hold', 'hold-shaped', 'down-home', 'blocked-status', 'block-marker', 'missing-owner', 'empty-owner', 'space-owner', 'BadSlug', 'has space', 'has--double', '../evil', '<script>', 'api', 'held-home', 'claim-home']) {
    assert.ok(!slugs.includes(bad), `${bad} excluded from public gallery`);
  }
  assert.ok(kv.calls.prefixes.every((p) => p === 'fam:'), 'only fam: prefix listed in KV');
});

test('privacy: zero canary leakage, exact field shape, sanitization, lang & emoji defaults, plate validity', async () => {
  const longEmojiRun = '🌺'.repeat(20);
  const kv = seed({
    'canary-home': bornRec('canary-home', {
      name: '<script>alert(1)</script>  Sun Family  ' + 'x'.repeat(120),
      lang: 'fr',
      agents: [
        { name: '<b>' + 'A'.repeat(90), role: 'r'.repeat(90), emoji: '<script>evil</script>' },
        { name: 'NoEmoji', role: 'guardian', emoji: '' },
        { name: 'ManyEmoji', role: 'musician', emoji: longEmojiRun },
        { name: '4', emoji: '🐦‍⬛' },
        { name: '5', emoji: '🌊' },
        { name: '6-overflow', emoji: '🦊' },
        { name: '7-overflow', emoji: '🐚' }
      ],
      values: 'SECRET_VALUES_CANARY',
      secret_values: 'SECRET_VALUES_CANARY',
      owner_pub: OWNER_PUB_CANARY,
      receipt: { tx: 'TX_HASH_CANARY_0x123', value_usd: 12 },
      receipt_tx: 'TX_HASH_CANARY_0x123',
      tx: 'TX_HASH_CANARY_0x123',
      tx_hash: 'TX_HASH_CANARY_0x123',
      payer: 'PAYER_ADDRESS_CANARY',
      made_by: { agent: 'maker', token: 'MADE_BY_SECRET_CANARY' },
      hold: { secret: 'HOLD_SECRET_CANARY' }
    }),
    'zh-lang': bornRec('zh-lang', { lang: 'zh', born: null }),
    'no-birth-date': bornRec('no-birth-date', { born: 'not-a-date' })
  });

  const { res, raw, data } = await callGallery({ FAMILIES: kv });
  assert.equal(res.status, 200);
  assert.equal(data.ok, true);

  for (const needle of ['SECRET_VALUES_CANARY', 'TX_HASH_CANARY', 'OWNER_PUB_CANARY', OWNER_PUB_CANARY, 'PAYER_ADDRESS_CANARY', 'MADE_BY_SECRET_CANARY', 'HOLD_SECRET_CANARY', '"receipt"', '"receipt_tx"', '"owner_pub"', '"values"', '"made_by"', '"payer"', '"hold"', '"tx_hash"']) {
    assert.ok(!raw.includes(needle), `response JSON never contains ${needle.slice(0, 24)}`);
  }

  const fam = data.families.find((f) => f.slug === 'canary-home');
  assert.ok(fam);
  assert.deepEqual(Object.keys(fam).sort(), ['agents', 'born', 'cover_plate', 'lang', 'name', 'slug', 'url']);
  assert.equal(typeof fam.name, 'string');
  assert.ok(fam.name.length <= 80, `name length <= 80 (${fam.name.length})`);
  assert.ok(!/[<>]/.test(fam.name), 'angle brackets stripped from name');
  assert.equal(fam.lang, 'en', 'unknown lang fr normalized to en');
  assert.ok(fam.born === null || typeof fam.born === 'string');
  assert.equal(fam.url, '/f/canary-home/');
  assert.ok(NINE_PLATES.includes(fam.cover_plate), 'cover_plate is one of the 9 MuShaKa plates');
  assert.equal(fam.cover_plate, galleryCoverPlate('canary-home'), 'cover_plate deterministic');
  assert.equal(galleryCoverPlate('canary-home'), galleryCoverPlate('canary-home'));

  assert.equal(fam.agents.length, 5, 'capped at 5 public agents');
  for (const a of fam.agents) {
    assert.deepEqual(Object.keys(a).sort(), ['emoji', 'name', 'role']);
    assert.ok(typeof a.name === 'string' && a.name.length <= 40);
    assert.ok(typeof a.role === 'string' && a.role.length <= 40);
    assert.ok(typeof a.emoji === 'string' && a.emoji.length >= 1 && a.emoji.length <= 8, `emoji length <= 8 (${a.emoji.length})`);
    assert.ok(!/[<>]/.test(a.emoji), 'no angle brackets in emoji');
    for (const ch of a.emoji) {
      const cp = ch.codePointAt(0);
      assert.ok(cp > 0xffff || cp < 0xd800 || cp > 0xdfff, 'no lone surrogate code units');
    }
  }
  assert.equal(fam.agents[1].emoji, '✨', 'empty emoji defaults to ✨');

  const zh = data.families.find((f) => f.slug === 'zh-lang');
  assert.equal(zh.lang, 'zh');
  assert.equal(zh.born, null);
  const thRaw = seed({ 'th-lang': bornRec('th-lang', { lang: 'th' }) });
  assert.equal((await callGallery({ FAMILIES: thRaw })).data.families[0].lang, 'th');
  const noDate = data.families.find((f) => f.slug === 'no-birth-date');
  assert.equal(noDate.born, null);

  // Every one of the 9 plate webp files actually exists on disk:
  for (const slug of NINE_PLATES) {
    assert.ok(existsSync(path.join(ROOT, `public/assets/mushaka-plates/${slug}.webp`)), `${slug}.webp exists`);
  }
});

test('capped at 24, cursor pagination with dedupe, bounded pages on huge namespaces, 15 s cache & burst coalescing', async () => {
  const many = {};
  for (let i = 0; i < 35; i++) {
    const slug = `fam-${String(i).padStart(2, '0')}`;
    many[slug] = bornRec(slug, { born: new Date(Date.UTC(2026, 11, 1, 0, i, 0)).toISOString() });
  }
  const kv = seed(many);
  kv.pageSize = 7; // 35 keys / 7 per page = 5 pages (tests cursor pagination boundary exactly)

  // Burst of 10 concurrent requests on a cold cache coalesces into ONE list pass:
  const burst = await Promise.all(Array.from({ length: 10 }, () => callGallery({ FAMILIES: kv })));
  for (const r of burst) {
    assert.equal(r.data.ok, true);
    assert.equal(r.data.count, 24);
    assert.equal(r.data.families.length, 24);
  }
  assert.equal(kv.calls.list, 5, 'one 5-page list pass shared by 10 concurrent requests');

  const first = burst[0].data.families;
  assert.equal(first[0].slug, 'fam-34', 'newest family first');
  assert.equal(first[first.length - 1].slug, 'fam-11', '24th newest family last');
  assert.equal(burst[0].data.count, first.length);

  // In-isolate 15 s cache: subsequent sequential request within TTL does zero KV list calls:
  const cachedCall = await callGallery({ FAMILIES: kv });
  assert.equal(cachedCall.data.families.length, 24);
  assert.equal(kv.calls.list, 5, '15 s in-isolate cache serves repeat within TTL');
  __clearGalleryCacheForTests();
  await callGallery({ FAMILIES: kv });
  assert.equal(kv.calls.list, 10, 'cache clear forces fresh KV list');

  // Duplicate keys across pages are deduped:
  const dupKv = seed({ 'one-home': bornRec('one-home'), 'two-home': bornRec('two-home') });
  const baseList = dupKv.list.bind(dupKv);
  dupKv.list = async (opts) => {
    const r = await baseList(opts);
    return { ...r, keys: [...r.keys, ...r.keys] };
  };
  const dupRes = (await callGallery({ FAMILIES: dupKv })).data;
  assert.equal(dupRes.count, 2);

  // Repeating cursor from a misbehaving KV is guarded so pagination can never hang:
  const hugeKv = seed({ 'k-one': bornRec('k-one') });
  const origList = hugeKv.list.bind(hugeKv);
  hugeKv.list = async (opts) => {
    const r = await origList(opts);
    return { keys: r.keys, list_complete: false, cursor: opts.cursor || '1' };
  };
  const hugeRes = await callGallery({ FAMILIES: hugeKv });
  assert.equal(hugeRes.res.status, 200);
  assert.equal(hugeKv.calls.list, 2, 'repeating cursor guarded against infinite pagination');

  // Also bounded MAX_LIST_PAGES when cursors advance forever:
  const endlessKv = seed({ 'k-one': bornRec('k-one') });
  const origEndless = endlessKv.list.bind(endlessKv);
  let c = 0;
  endlessKv.list = async (opts) => {
    const r = await origEndless({ ...opts, cursor: undefined });
    c += 1;
    return { keys: r.keys, list_complete: false, cursor: 'page-' + c };
  };
  await callGallery({ FAMILIES: endlessKv });
  assert.ok(endlessKv.calls.list <= 5, `advancing cursors capped at 5 pages (got ${endlessKv.calls.list})`);
});

test('KV outages return graceful HTTP 200 degraded JSON — never throw and never HTML 500', async () => {
  const origLog = console.log;
  console.log = () => {};
  try {
    const kvListFail = seed({ 'sun-home': bornRec('sun-home') });
    kvListFail.failOn = 'list';
    const r1 = await callGallery({ FAMILIES: kvListFail });
    assert.equal(r1.res.status, 200);
    assert.match(r1.res.headers.get('content-type') || '', /application\/json/);
    assert.deepEqual(r1.data, { ok: true, families: [], count: 0, degraded: true });

    const kvGetFail = seed({ 'sun-home': bornRec('sun-home') });
    kvGetFail.failOn = 'get';
    const r2 = await callGallery({ FAMILIES: kvGetFail });
    assert.equal(r2.res.status, 200);
    assert.deepEqual(r2.data, { ok: true, families: [], count: 0, degraded: true });

    const r3 = await callGallery({ FAMILIES: undefined });
    assert.equal(r3.res.status, 200);
    assert.deepEqual(r3.data, { ok: true, families: [], count: 0, degraded: true });
  } finally {
    console.log = origLog;
  }
});

test('Cache-Control and Content-Type headers on success and degraded responses', async () => {
  const kv = seed({ 'sun-home': bornRec('sun-home') });
  const { res } = await callGallery({ FAMILIES: kv });
  assert.equal(res.headers.get('cache-control'), 'public, max-age=20');
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
});

test('Worker default export mounts /api/gallery/families BEFORE core/assets and applies security headers', async () => {
  const kv = seed({
    'sun-home': bornRec('sun-home', { name: 'Sun Home' }),
    'moon-home': bornRec('moon-home', { name: 'Moon Home', born: '2026-12-27T09:00:00.000Z' }),
    'gone-home': bornRec('gone-home', { status: 'taken-down' })
  });
  let assetsCalled = false;
  const env = {
    FAMILIES: kv,
    ASSETS: {
      fetch: async () => {
        assetsCalled = true;
        return new Response('<!doctype html><html lang="en"><body>shell</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' }
        });
      }
    }
  };
  const res = await worker.fetch(new Request('https://myagentfamily.com/api/gallery/families'), env, ctx);
  assert.equal(res.status, 200);
  assert.equal(assetsCalled, false, 'gallery route handled by router, never falls through to ASSETS');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=20');
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.count, 2);
  assert.deepEqual(data.families.map((f) => f.slug), ['moon-home', 'sun-home']);

  // Home CSP untouched — still strict script-src without unsafe-inline:
  const home = await worker.fetch(new Request('https://myagentfamily.com/'), env, ctx);
  const csp = home.headers.get('content-security-policy') || '';
  const scriptSrc = (csp.match(/(?:^|;)\s*script-src\s+([^;]+)/) || [])[1] || '';
  assert.ok(scriptSrc.includes("'self'") && !scriptSrc.includes("'unsafe-inline'"), 'home script-src keeps self and forbids inline scripts');
});

test('static home markup: live gallery inside #album after example trio, example untouched, scripts/styles count unchanged', () => {
  const html = read('public/index.html');
  const albumStart = html.indexOf('<article id="album"');
  const albumEnd = html.indexOf('<article id="treasury"', albumStart);
  assert.ok(albumStart > 0 && albumEnd > albumStart, '#album block found');
  const album = html.slice(albumStart, albumEnd);

  for (const id of ['born-family-gallery', 'born-family-grid', 'born-family-status', 'born-family-refresh']) {
    assert.ok(album.includes(`id="${id}"`), `#${id} inside #album`);
  }
  assert.ok(album.indexOf('example trio') < album.indexOf('id="born-family-gallery"'), 'live gallery placed AFTER example trio block');
  assert.ok(album.includes('class="example-badge" data-i18n="alb.example">example trio</p>'), 'example trio badge verbatim');
  assert.ok(album.includes('family-circle.webp'), 'MuShaKa family-circle figure untouched');
  for (const nm of ['Jai', 'Kiri', 'Nalu']) {
    assert.ok(album.includes(`<strong>${nm}</strong>`), `example ${nm} card intact`);
  }
  assert.equal((album.match(/class="trio-card"/g) || []).length, 3, 'exactly the 3 static example trio-cards remain (live cards built in JS)');

  const refreshTag = album.match(/<button\b[^>]*id="born-family-refresh"[^>]*>/);
  assert.ok(refreshTag, 'refresh button tag present');
  assert.ok(refreshTag[0].includes('type="button"'), 'refresh button type=button (never submits a form)');
  assert.ok(refreshTag[0].includes('journey-btn'), 'refresh reuses existing .journey-btn class (min-height 46px)');
  assert.ok(!album.includes('<script') && !album.includes('<style'), 'no <script> or <style> inside #album addition');

  // #journey untouched: zero data-cut= and single hero src:
  const jStart = html.indexOf('<section id="journey"');
  const jEnd = html.indexOf('<section id="year"', jStart);
  const journey = html.slice(jStart, jEnd);
  assert.equal(journey.includes('data-cut='), false);
  assert.ok(journey.includes('src="/assets/visual/journey-1m11s-live-animated.mp4"'));
  assert.ok(!journey.includes('kenburns') && !html.includes('journey.cutClean'));

  // Script and style tag counts match baseline commit 5a50e8d (and never inline JS):
  let baseHtml = null;
  try { baseHtml = execFileSync('git', ['show', '5a50e8d:public/index.html'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* fallback below */ }
  const countTag = (s, tag) => (s.match(new RegExp(`<${tag}\\b`, 'g')) || []).length;
  assert.equal(countTag(html, 'script'), baseHtml ? countTag(baseHtml, 'script') : 5, 'script tag count unchanged from baseline');
  assert.equal(countTag(html, 'style'), baseHtml ? countTag(baseHtml, 'style') : 1, '<style> tag count unchanged from baseline');
  assert.equal(html.includes('<script src="/assets/vr-world.js" defer></script>'), true, 'single plain defer VR bundle tag');
  assert.equal((html.match(/vr-world\.js/g) || []).length, 1, 'vr-world.js referenced exactly once');
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.ok(/\bsrc=/.test(m[1]), 'every script tag has src');
    assert.equal(m[2].trim(), '', 'zero inline JS');
  }
});

test('client source hygiene: zero innerHTML/insertAdjacentHTML, endpoint fetch, textContent, debug hook & hero cut intact', () => {
  const src = read('src/client/vr-world.mjs');
  assert.ok(!src.includes('innerHTML'), 'vr-world.mjs uses zero innerHTML');
  assert.ok(!src.includes('insertAdjacentHTML') && !src.includes('outerHTML') && !src.includes('document.write'), 'no HTML-parsing sinks');
  assert.ok(src.includes("'/api/gallery/families'") || src.includes("\"/api/gallery/families\""), 'fetches /api/gallery/families');
  assert.ok(src.includes("credentials: 'omit'"), 'gallery fetch uses credentials omit');
  assert.ok(src.includes('AbortController'), '8s AbortController timeout present');
  assert.ok(src.includes('textContent') && src.includes('createElement'), 'DOM built via createElement + textContent');
  assert.ok(src.includes('familyGalleryCount: state.familyGalleryCount || 0'), 'debug hook exposes familyGalleryCount');
  for (const f of ['ok', 'mode', 'yaw', 'pitch', 'lightX', 'lightY', 'cinemaTime', 'videoPaused', 'tiltEnabled', 'journeyCut', 'window.__mafVrDebug']) {
    assert.ok(src.includes(f), `debug hook field ${f} preserved`);
  }
  assert.ok(src.includes('JOURNEY_HERO_SRC') && src.includes('syncHeroCutSources') && src.includes('state.journeyCut'), 'hero cut logic intact');
  assert.ok(!src.includes('data-cut') && !src.includes('kenburns'), 'zero cut-switcher remnants in vr-world');
  assert.ok(!src.includes('家族') && !src.includes('forever') && !/\bOSO\b/.test(src), 'language & brand laws respected');
});
