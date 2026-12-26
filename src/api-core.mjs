// SPDX-License-Identifier: GPL-3.0-or-later
// Owned by lane L2 (api-core). Replaced by L2's implementation.
export async function handleCore(request, env, ctx, url) {
  if (url.pathname === '/health') {
    return Response.json({ ok: true, stub: 'api-core', paused: Boolean(env.FAMILY_PAUSED) }, { status: 200 });
  }
  return null;
}
