// SPDX-License-Identifier: GPL-3.0-or-later
// Byte-range (HTTP 206) support for local public .mp4 assets (under /assets/ and the /demo/ film page).
// Why: Cloudflare Workers Static Assets (and local wrangler dev) fetched via env.ASSETS.fetch() answer 200 with the
// whole file and no Accept-Ranges header. Safari / WPE GStreamer (souphttpsrc) treats such streams as non-seekable,
// which breaks pause→play, loop restarts and cut switches with MEDIA_ERR_NETWORK. Serving proper 206 slices plus
// Accept-Ranges: bytes keeps video URLs canonical (clean currentSrc) and playback smooth on phones and desktop.

const MAX_BUFFER_BYTES = 32 * 1024 * 1024; // safety cap: only buffer videos ≤ 32 MB

export function isMp4AssetPath(pathname) {
  return typeof pathname === 'string' && (pathname.startsWith('/assets/') || pathname.startsWith('/demo/')) && pathname.endsWith('.mp4') && !pathname.includes('..');
}

// Parse single-range header `bytes=a-b`, `bytes=a-` or `bytes=-n`. Returns null when absent/not a single range,
// or { unsatisfiable: true } when syntactically a byte range but outside the file size.
export function parseSingleByteRange(headerValue, size) {
  if (!headerValue || typeof headerValue !== 'string') return null;
  const m = /^\s*bytes=(\d*)-(\d*)\s*$/.exec(headerValue);
  if (!m || (!m[1] && !m[2])) return null; // multi-range or malformed: caller falls back to full 200
  let start, end;
  if (!m[1]) {
    // suffix range: last N bytes
    const n = Number(m[2]);
    if (!Number.isSafeInteger(n) || n <= 0) return { unsatisfiable: true };
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Number(m[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start || start >= size) {
      return { unsatisfiable: true };
    }
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

export async function withMp4RangeSupport(request, assetRes, pathname) {
  if (!isMp4AssetPath(pathname)) return assetRes;
  const method = (request.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return assetRes;

  // Assets already satisfied a partial response properly — pass straight through.
  if (assetRes.status === 206) {
    const r = new Response(assetRes.body, assetRes);
    if (!r.headers.has('accept-ranges')) r.headers.set('accept-ranges', 'bytes');
    return r;
  }
  if (assetRes.status !== 200) return assetRes;

  const rangeHeader = request.headers.get('range');
  if (!rangeHeader) {
    // Advertise byte-range support on normal 200 responses so media engines know seeking is available.
    if (assetRes.headers.get('accept-ranges') === 'bytes') return assetRes;
    const r = new Response(assetRes.body, assetRes);
    r.headers.set('accept-ranges', 'bytes');
    return r;
  }

  const buf = await assetRes.arrayBuffer();
  const size = buf.byteLength;
  if (size > MAX_BUFFER_BYTES || size === 0) {
    const r = new Response(buf, { status: 200, headers: new Headers(assetRes.headers) });
    r.headers.set('accept-ranges', 'bytes');
    return r;
  }
  const parsed = parseSingleByteRange(rangeHeader, size);
  if (!parsed) {
    // Multi-range or unsupported syntax — valid HTTP fallback is full 200 body.
    const r = new Response(buf, { status: 200, headers: new Headers(assetRes.headers) });
    r.headers.set('accept-ranges', 'bytes');
    r.headers.set('content-length', String(size));
    return r;
  }
  const headers = new Headers();
  headers.set('content-type', assetRes.headers.get('content-type') || 'video/mp4');
  headers.set('accept-ranges', 'bytes');
  const etag = assetRes.headers.get('etag');
  if (etag) headers.set('etag', etag);
  const cc = assetRes.headers.get('cache-control');
  if (cc) headers.set('cache-control', cc);

  if (parsed.unsatisfiable) {
    headers.set('content-range', `bytes */${size}`);
    headers.set('content-length', '0');
    return new Response(null, { status: 416, headers });
  }

  const { start, end } = parsed;
  const slice = buf.slice(start, end + 1);
  headers.set('content-range', `bytes ${start}-${end}/${size}`);
  headers.set('content-length', String(end - start + 1));
  return new Response(method === 'HEAD' ? null : slice, { status: 206, headers });
}
