// SPDX-License-Identifier: GPL-3.0-or-later
// Conductor-owned router. Dynamic sub-routers return a Response or null (pass). Static shell falls back to ASSETS.
import { handleSeal } from './seal-route.mjs';
import { handleAgentDoor } from './agent-door.mjs';
import { handlePeer } from './peer.mjs';
import { handleSuby } from './suby.mjs';
import { handleCore } from './api-core.mjs';

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY'
};
const HTML_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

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
      for (const h of [handleSeal, handleSuby, handleAgentDoor, handlePeer, handleCore]) {
        const res = await h(request, env, ctx, url);
        if (res) return withSecurity(res);
      }
      if (url.hostname === 'www.myagentfamily.com') {
        url.hostname = 'myagentfamily.com';
        return Response.redirect(url.toString(), 301);
      }
      const assetRes = await env.ASSETS.fetch(request);
      return withSecurity(assetRes);
    } catch (e) {
      // Never log addresses, IPs or payloads — route + error name only.
      console.log(JSON.stringify({ route: url.pathname.split('/').slice(0, 3).join('/'), ok: false, err: e && e.name ? e.name : 'Error' }));
      return withSecurity(Response.json({ ok: false, error: 'server_error', message: 'Something went wrong on our side. Nothing left your wallet.' }, { status: 500 }));
    }
  }
};
