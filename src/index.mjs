// SPDX-License-Identifier: GPL-3.0-or-later
// Conductor-owned router. Dynamic sub-routers return a Response or null (pass). Static shell falls back to ASSETS.
import { handleSeal } from './seal-route.mjs';
import { handleAgentDoor } from './agent-door.mjs';
import { handlePeer } from './peer.mjs';
import { handleSuby } from './suby.mjs';
import { handleCoupons } from './coupons.mjs';
import { handleCore } from './api-core.mjs';
import { handleGallery } from './gallery.mjs';
import { handleAgentBless } from './agent-bless.mjs';
import { withMp4RangeSupport } from './media-range.mjs';

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY'
};
const HTML_CSP = "default-src 'self'; script-src 'self' https://lang.opensourceorchestra.org https://translate.google.com https://translate.googleapis.com; style-src 'self' 'unsafe-inline' https://www.gstatic.com; img-src 'self' data: blob: https://www.gstatic.com https://translate.googleapis.com https://translate.google.com http://translate.google.com https://www.google.com; font-src 'self'; connect-src 'self' https://lang.opensourceorchestra.org https://ohana-chat.shakaverse.workers.dev https://translate.google.com https://translate.googleapis.com https://translate-pa.googleapis.com; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function withSecurity(res) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!r.headers.has(k)) r.headers.set(k, v);
  const ct = r.headers.get('content-type') || '';
  if (ct.includes('text/html') && !r.headers.has('content-security-policy')) r.headers.set('content-security-policy', HTML_CSP);
  if (ct.includes('text/html') && !r.headers.has('cache-control')) r.headers.set('cache-control', 'no-store');
  return r;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.hostname === 'www.myagentfamily.com') {
        url.hostname = 'myagentfamily.com';
        return withSecurity(Response.redirect(url.toString(), 301));
      }
      for (const h of [handleGallery, handleSeal, handleSuby, handleAgentDoor, handlePeer, handleCoupons, handleAgentBless, handleCore]) {
        const res = await h(request, env, ctx, url);
        if (res) return withSecurity(res);
      }
      // /demo (no trailing slash) serves the demo film page directly with 200, like /bless and /advocate.
      if (url.pathname === '/demo' && (request.method === 'GET' || request.method === 'HEAD')) {
        const demoUrl = new URL(url.toString());
        demoUrl.pathname = '/demo/';
        const demoRes = await env.ASSETS.fetch(new Request(demoUrl.toString(), request));
        if (demoRes.status === 200) return withSecurity(demoRes);
      }
      const assetRes = await env.ASSETS.fetch(request);
      return withSecurity(await withMp4RangeSupport(request, assetRes, url.pathname));
    } catch (e) {
      // Fixed route label + filtered error class only — never paths, tokens, addresses or raw names.
      console.log(JSON.stringify({ route: 'worker', ok: false, reason: e && /^[A-Za-z]{1,30}$/.test(String(e.name || '')) ? String(e.name) : 'Error' }));
      return withSecurity(Response.json({ ok: false, error: 'server_error', message: 'Something went wrong on our side. Nothing left your wallet.' }, { status: 500 }));
    }
  }
};
