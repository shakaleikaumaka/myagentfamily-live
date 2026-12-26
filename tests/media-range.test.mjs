// SPDX-License-Identifier: GPL-3.0-or-later
// Unit tests for HTTP 206 byte-range support on local .mp4 assets (safari/WPE seeking & clean video URLs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.mjs';
import { parseSingleByteRange, withMp4RangeSupport, isMp4AssetPath } from '../src/media-range.mjs';

test('parseSingleByteRange handles explicit, open-ended, suffix and invalid ranges', () => {
  assert.deepEqual(parseSingleByteRange('bytes=0-99', 1000), { start: 0, end: 99 });
  assert.deepEqual(parseSingleByteRange('bytes=500-', 1000), { start: 500, end: 999 });
  assert.deepEqual(parseSingleByteRange('bytes=500-2000', 1000), { start: 500, end: 999 });
  assert.deepEqual(parseSingleByteRange('bytes=-100', 1000), { start: 900, end: 999 });
  assert.deepEqual(parseSingleByteRange('bytes=-5000', 1000), { start: 0, end: 999 });
  assert.equal(parseSingleByteRange('bytes=1000-', 1000).unsatisfiable, true);
  assert.equal(parseSingleByteRange('bytes=50-10', 1000).unsatisfiable, true);
  assert.equal(parseSingleByteRange('bytes=0-10,20-30', 1000), null, 'multi-range returns null (200 fallback)');
  assert.equal(parseSingleByteRange('', 1000), null);
});

test('isMp4AssetPath scoped strictly to /assets/*.mp4', () => {
  assert.equal(isMp4AssetPath('/assets/visual/journey-1m11s-kenburns.mp4'), true);
  assert.equal(isMp4AssetPath('/assets/app.js'), false);
  assert.equal(isMp4AssetPath('/api/foo.mp4'), false);
  assert.equal(isMp4AssetPath('/assets/../secret.mp4'), false);
});

test('withMp4RangeSupport adds Accept-Ranges to 200 and serves exact 206 slices and 416', async () => {
  const bytes = new Uint8Array(1000);
  for (let i = 0; i < 1000; i++) bytes[i] = i % 251;
  const mkAsset = () => new Response(bytes.slice(), { status: 200, headers: { 'content-type': 'video/mp4', 'cache-control': 'public, max-age=60' } });
  const url = 'https://myagentfamily.com/assets/visual/test.mp4';

  const full = await withMp4RangeSupport(new Request(url), mkAsset(), '/assets/visual/test.mp4');
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  assert.equal((await full.arrayBuffer()).byteLength, 1000);

  const part = await withMp4RangeSupport(new Request(url, { headers: { range: 'bytes=100-199' } }), mkAsset(), '/assets/visual/test.mp4');
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 100-199/1000');
  assert.equal(part.headers.get('content-length'), '100');
  assert.equal(part.headers.get('content-type'), 'video/mp4');
  assert.deepEqual(new Uint8Array(await part.arrayBuffer()), bytes.slice(100, 200));

  const bad = await withMp4RangeSupport(new Request(url, { headers: { range: 'bytes=2000-' } }), mkAsset(), '/assets/visual/test.mp4');
  assert.equal(bad.status, 416);
  assert.equal(bad.headers.get('content-range'), 'bytes */1000');

  const head = await withMp4RangeSupport(new Request(url, { method: 'HEAD', headers: { range: 'bytes=0-49' } }), mkAsset(), '/assets/visual/test.mp4');
  assert.equal(head.status, 206);
  assert.equal(head.headers.get('content-length'), '50');
  assert.equal(await head.text(), '');

  const passthrough = await withMp4RangeSupport(new Request('https://myagentfamily.com/assets/style.css'), new Response('body {}', { headers: { 'content-type': 'text/css' } }), '/assets/style.css');
  assert.equal(passthrough.status, 200);
  assert.equal(passthrough.headers.get('accept-ranges'), null);
});

test('Worker router returns 206 with security headers and keeps real mp4 URL path (clean currentSrc)', async () => {
  const bytes = new Uint8Array(4096).fill(7);
  const env = {
    ASSETS: {
      fetch: async () => new Response(bytes.slice(), { status: 200, headers: { 'content-type': 'video/mp4', etag: '"abc"' } })
    }
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const res = await worker.fetch(new Request('https://myagentfamily.com/assets/visual/journey-1m11s-kenburns.mp4', { headers: { range: 'bytes=512-1023' } }), env, ctx);
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-range'), `bytes 512-1023/${bytes.length}`);
  assert.equal(res.headers.get('content-length'), '512');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok((await res.arrayBuffer()).byteLength === 512);
});
