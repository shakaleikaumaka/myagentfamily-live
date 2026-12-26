// SPDX-License-Identifier: GPL-3.0-or-later
// Agent door rung A/B/C(no-pay) + takedown QA journey. Usable from run-f.mjs, `node --test` (with QA_BASE_URL), or CLI.
import {
  PROD_PAY_TO, PROD_PRICE_UNITS, USDC_BASE, CREDIT_LINE, HUMANS_QUIET_LINE, MACHINE_LINE, escapeHtml,
  makeTestDraft, makeTestSlug, generateEd25519Owner, signClaimEd25519, extractRawTokenFromClaimUrl,
  encodeDraftFragment, decodeDraftFragment, sha256Hex, randomHex, fetchHttp, findForbiddenCopyViolations,
  isDirectRun, stripUrlFragments
} from '../qa-lib.mjs';

function hasCreditLine(html) {
  return html.includes(CREDIT_LINE) || html.includes(escapeHtml(CREDIT_LINE));
}

function noInlineScripts(html) {
  const tags = html.match(/<script\b[^>]*>/gi) || [];
  return tags.every((t) => /\bsrc\s*=/i.test(t));
}

export async function runAgentDoorJourney({
  baseUrl,
  expectedPayTo = PROD_PAY_TO,
  expectedUnits = PROD_PRICE_UNITS,
  expectedAsset = USDC_BASE,
  allowTakedown = true,
  runRungABrowser = false,
  browserKind = 'chromium'
} = {}) {
  const base = String(baseUrl).replace(/\/+$/, '');
  const subchecks = [];
  const add = (id, ok, detail) => subchecks.push({ id, status: ok === null ? 'SKIPPED' : ok ? 'PASS' : 'FAIL', detail });
  const logCanaries = [];
  const createdSlugs = [];
  const takenDownSlugs = [];
  const summary = { base };

  const urlOf = (p) => new URL(p, base).toString();

  try {
    // 1. /agents.md ≤ 6000 B + content + credit line
    const am = await fetchHttp(urlOf('/agents.md'));
    const amBytes = Buffer.byteLength(am.text || '', 'utf8');
    summary.agentsMdBytes = amBytes;
    const amCt = am.headers['content-type'] || '';
    const amOk = am.status === 200 && amBytes > 300 && amBytes <= 6000 && /text\/markdown/i.test(amCt)
      && am.text.includes('/api/v1/families') && hasCreditLine(am.text) && findForbiddenCopyViolations(am.text).length === 0;
    add('agents-md', amOk,
      amOk ? `/agents.md 200 text/markdown ${amBytes} B (≤6000 B), endpoints & credit line present`
        : `/agents.md status=${am.status} ct=${amCt} bytes=${amBytes} (must be ≤6000 & >300), hasApi=${am.text.includes('/api/v1/families')}, credit=${hasCreditLine(am.text)}`);

    // 2. /llms.txt and /humans.txt
    const llms = await fetchHttp(urlOf('/llms.txt'));
    add('llms-txt', llms.status === 200 && llms.text.includes('/agents.md') && llms.text.includes('/openapi.json'),
      llms.status === 200 ? `/llms.txt 200 (${Buffer.byteLength(llms.text)} B)` : `/llms.txt status=${llms.status}`);

    const hu = await fetchHttp(urlOf('/humans.txt'));
    add('humans-txt-quiet-line', hu.status === 200 && hu.text.includes(HUMANS_QUIET_LINE) && hasCreditLine(hu.text),
      hu.status === 200 ? (hu.text.includes(HUMANS_QUIET_LINE) ? '/humans.txt 200 with exact quiet line' : '/humans.txt missing exact quiet line') : `/humans.txt status=${hu.status}`);

    // 3. /openapi.json
    const oa = await fetchHttp(urlOf('/openapi.json'));
    const reqPaths = ['/api/v1/slug/{slug}', '/api/v1/families', '/api/v1/families/{slug}', '/api/v1/claim/{token}', '/api/v1/claim', '/api/v1/families/{slug}/seal', '/api/v1/families/{slug}/mirrors', '/api/peer/quote', '/api/peer/cashout', '/plan.json', '/health'];
    const missingPaths = oa.json?.paths ? reqPaths.filter((p) => !oa.json.paths[p]) : reqPaths;
    add('openapi-json', oa.status === 200 && oa.json && String(oa.json.openapi || '').startsWith('3.1') && oa.json.info && missingPaths.length === 0,
      oa.status === 200 ? (missingPaths.length ? `OpenAPI ${oa.json?.openapi} missing paths: ${missingPaths.join(', ')}` : `OpenAPI ${oa.json.openapi} valid, all ${reqPaths.length} contract paths present`) : `/openapi.json status=${oa.status}`);

    // 4. /plan.json and /.well-known/x402 pins
    const pl = await fetchHttp(urlOf('/plan.json'));
    const plOk = pl.status === 200 && pl.json && String(pl.json.price_units) === String(expectedUnits)
      && String(pl.json.pay_to || '').toLowerCase() === expectedPayTo.toLowerCase() && pl.json.period === 'once';
    add('plan-json-pins', plOk, pl.status === 200 ? `price_units=${pl.json?.price_units} pay_to=${pl.json?.pay_to} period=${pl.json?.period}` : `/plan.json status=${pl.status}`);

    const xw = await fetchHttp(urlOf('/.well-known/x402'));
    const xAccept = xw.json?.accepts?.[0];
    add('well-known-x402', xw.status === 200 && xw.json?.x402Version === 1 && xAccept
      && String(xAccept.payTo || '').toLowerCase() === expectedPayTo.toLowerCase()
      && String(xAccept.maxAmountRequired ?? xAccept.amount) === String(expectedUnits),
      xw.status === 200 ? `/.well-known/x402 x402Version=${xw.json?.x402Version} payTo=${xAccept?.payTo} maxAmountRequired=${xAccept?.maxAmountRequired}` : `/.well-known/x402 status=${xw.status}`);

    // 5. Slug availability endpoints + reserved/blocked slugs
    const probeSlug = makeTestSlug('qatest');
    const s1 = await fetchHttp(urlOf('/api/v1/slug/' + probeSlug));
    const s2 = await fetchHttp(urlOf('/api/slug/' + probeSlug));
    add('slug-endpoints-free', s1.status === 200 && s1.json?.state === 'free' && s1.json?.available === true && s2.status === 200 && s2.json?.state === 'free',
      `GET /api/v1/slug/${probeSlug} → ${s1.status} ${JSON.stringify(s1.json)}; /api/slug → ${s2.status}`);
    const sb = await fetchHttp(urlOf('/api/slug/api'));
    const sm = await fetchHttp(urlOf('/api/slug/' + encodeURIComponent('BAD_SLUG!!')));
    add('slug-blocked-reserved', sb.status === 200 && sb.json?.state === 'blocked' && sb.json?.available === false && sm.status === 200 && sm.json?.state === 'blocked',
      `Reserved slug "api" → ${JSON.stringify(sb.json)}; malformed slug → ${JSON.stringify(sm.json)} (must be 200 state:"blocked")`);

    // Rung A build-link payload sanity (decode round-trip).
    const valuesCanary = `QA_VALUES_SECRET_${randomHex(8)}_never_public`;
    const { draft, pubDraft } = makeTestDraft({ slug: makeTestSlug('qatest'), values: valuesCanary });
    const dB64 = encodeDraftFragment(pubDraft);
    const decoded = decodeDraftFragment(dB64);
    const rungAUrl = `${base}/new#d=${dB64}`;
    const rungAPage = await fetchHttp(urlOf('/new'));
    add('rung-a-build-link', decoded?.slug === pubDraft.slug && decoded?.name === draft.name && rungAPage.status === 200,
      `Rung A /new#d=<base64url public draft> link roundtrips (${rungAUrl.length} chars) and GET /new → ${rungAPage.status}`);

    if (runRungABrowser) {
      const { runRungAPrefillBrowserCheck } = await import('./rung-a-browser.mjs');
      const rb = await runRungAPrefillBrowserCheck({ baseUrl: base, rungAUrl, draft });
      add('rung-a-browser-prefill', rb.ok, rb.detail);
    }

    // 6. Rung B free agent birth → claim_url → preview → Ed25519 sign → POST claim → family page + JSON.
    const body = {
      name: draft.name, slug: draft.slug, lang: draft.lang, agents: draft.agents,
      steward: draft.steward, values: valuesCanary, made_by: draft.made_by, plan: 'free'
    };
    if (!body.steward) delete body.steward;
    const post = await fetchHttp(urlOf('/api/v1/families'), { method: 'POST', body });
    summary.freePostStatus = post.status;
    if (post.status !== 201 || post.json?.ok !== true || !post.json?.claim_url) {
      add('rung-b-free-post-201-claim-url', false, `Expected 201 {ok:true, claim_url}, got HTTP ${post.status} ${JSON.stringify(post.json)?.slice(0, 240)}`);
      return finish();
    }
    const claimUrl = post.json.claim_url;
    add('rung-b-free-post-201-claim-url', true, `POST /api/v1/families (free, values in body) → 201 status=${post.json.status} rung=${post.json.rung}, claim_url returned with #v= fragment=${claimUrl.includes('#v=')}`);
    const reportText = post.json.report?.text || '';
    const reportNoFrag = stripUrlFragments(reportText);
    const reportEnc = (() => { try { return decodeURIComponent(reportNoFrag); } catch { return reportNoFrag; } })();
    const reportValuesOutsideFragment = reportNoFrag.includes(valuesCanary) || reportEnc.includes(valuesCanary);
    add('rung-b-report-text', typeof reportText === 'string' && reportText.length > 30 && !reportValuesOutsideFragment,
      `report.text present (${reportText.length} chars); private values outside URL #fragment = ${reportValuesOutsideFragment} (must be false — #v= link fragment for human's browser is allowed)`);

    // Values fragment check (private values ride only URL fragment #v=, never sent to server).
    const hashPart = claimUrl.includes('#') ? claimUrl.split('#')[1] : '';
    let fragValues = null;
    try { if (hashPart.startsWith('v=')) fragValues = decodeURIComponent(hashPart.slice(2)); } catch { /* ignore */ }
    add('claim-url-private-values-fragment', fragValues === valuesCanary,
      fragValues === valuesCanary ? 'claim_url carries private values ONLY in #v= fragment (decoded fragment matches exact values)' : `Expected #v=<encoded values> fragment in claim_url for privacy; got fragment present=${Boolean(hashPart)} matching=${fragValues === valuesCanary}`);

    createdSlugs.push(draft.slug);
    const { token: rawToken, pathname } = extractRawTokenFromClaimUrl(claimUrl, base);
    logCanaries.push(rawToken);
    const apiTokenPath = pathname.replace(/^\/claim\//, '/api/v1/claim/');

    // HTML claim shell
    const claimPage = await fetchHttp(urlOf(pathname));
    const claimShellOk = claimPage.status === 200 && claimPage.text.includes('id="claim-root"') && claimPage.text.includes('data-token="') && claimPage.text.includes('/assets/claim.js') && noInlineScripts(claimPage.text) && !claimPage.text.includes('valuesCanary') && !claimPage.text.includes(valuesCanary);
    add('claim-html-shell', claimShellOk, `GET ${pathname} → ${claimPage.status}, #claim-root data-token shell=${claimPage.text.includes('id="claim-root"')}, no inline scripts=${noInlineScripts(claimPage.text)}, no values leak=${!claimPage.text.includes(valuesCanary)}`);

    // JSON preview
    const prev = await fetchHttp(urlOf(apiTokenPath));
    const prevOk = prev.status === 200 && prev.json?.ok === true && prev.json?.draft?.name === draft.name && prev.json?.draft?.values === undefined && !prev.text.includes(valuesCanary);
    add('claim-preview-get', prevOk, `GET ${apiTokenPath} → ${prev.status}, slug=${prev.json?.slug}, values stripped on server=${prev.json?.draft?.values === undefined && !prev.text.includes(valuesCanary)}`);

    const badTok = await fetchHttp(urlOf('/api/v1/claim/' + '0'.repeat(64)));
    add('claim-invalid-token-404', badTok.status === 404 && badTok.json?.ok === false, `GET bogus token → HTTP ${badTok.status} ${JSON.stringify(badTok.json)}`);

    const owner = generateEd25519Owner();
    logCanaries.push(owner.owner_pub, owner.rawPub32Hex);
    const badSig = await fetchHttp(urlOf('/api/v1/claim'), { method: 'POST', body: { token: rawToken, owner_pub: owner.owner_pub, signature: '00'.repeat(64) } });
    const notBornYet = await fetchHttp(urlOf(`/f/${draft.slug}/family.json`));
    add('claim-bad-signature-refused', badSig.status >= 400 && badSig.json?.ok === false && notBornYet.status === 404,
      `POST claim with invalid signature → HTTP ${badSig.status} ok=${badSig.json?.ok} error=${badSig.json?.error}; family still unborn (family.json ${notBornYet.status})`);

    const claimSlug = prev.json?.slug || post.json.slug || draft.slug;
    if (!createdSlugs.includes(claimSlug)) createdSlugs.push(claimSlug);
    const sigObj = await signClaimEd25519(owner.privateKey, claimSlug, rawToken, owner.owner_pub);
    const claimRes = await fetchHttp(urlOf('/api/v1/claim'), {
      method: 'POST',
      body: { token: rawToken, owner_pub: owner.owner_pub, signature: sigObj.signature, recovery_kid: null, capsule_sha256: null, door_sha256: null }
    });
    const claimOk = claimRes.status === 200 && claimRes.json?.ok === true && claimRes.json?.family?.status === 'born' && claimRes.json?.family?.owner_pub === owner.owner_pub;
    add('claim-post-born', claimOk, `POST /api/v1/claim with valid Node Ed25519 claimMessage signature → HTTP ${claimRes.status} ok=${claimRes.json?.ok} status=${claimRes.json?.family?.status}`);
    if (!claimOk) return finish();

    const fj = await fetchHttp(urlOf(`/f/${claimSlug}/family.json`));
    add('family-json-owner-born', fj.status === 200 && fj.json?.owner_pub === owner.owner_pub && fj.json?.status === 'born' && !fj.text.includes(valuesCanary),
      `GET /f/${claimSlug}/family.json → ${fj.status}, owner_pub match=${fj.json?.owner_pub === owner.owner_pub}, status=${fj.json?.status}, values absent=${!fj.text.includes(valuesCanary)}`);

    const wk = await fetchHttp(urlOf(`/f/${claimSlug}/.well-known/ohana.json`));
    add('family-well-known-ohana-json', wk.status === 200 && wk.json?.protocol === 'ohana-family/0.1' && wk.json?.owner_pub === owner.owner_pub && wk.json?.machine === true,
      `GET .well-known/ohana.json → ${wk.status}, protocol=${wk.json?.protocol}, machine=${wk.json?.machine}, owner_pub match=${wk.json?.owner_pub === owner.owner_pub}`);

    const famApi = await fetchHttp(urlOf(`/api/v1/families/${claimSlug}`));
    add('api-v1-get-family-by-slug', famApi.status === 200 && (famApi.json?.owner_pub === owner.owner_pub || famApi.json?.family?.owner_pub === owner.owner_pub),
      `GET /api/v1/families/${claimSlug} → ${famApi.status}`);

    const fp = await fetchHttp(urlOf(`/f/${claimSlug}/`));
    const html = fp.text || '';
    const noScriptsAtAll = !/<script\b/i.test(html);
    const htmlOk = fp.status === 200 && hasCreditLine(html) && noScriptsAtAll && html.includes(MACHINE_LINE) && html.includes(escapeHtml(draft.name))
      && !html.includes(valuesCanary) && html.includes('data-made-by=') && !html.includes('3-6-9');
    add('family-html-contract', htmlOk,
      `GET /f/${claimSlug}/ → ${fp.status}: credit=${hasCreditLine(html)}, zero <script> tags=${noScriptsAtAll}, machine line=${html.includes(MACHINE_LINE)}, escaped name=${html.includes(escapeHtml(draft.name))}, values absent=${!html.includes(valuesCanary)}, data-made-by=${html.includes('data-made-by=')}, no 3-6-9 text=${!html.includes('3-6-9')}`);

    const redirect = await fetchHttp(urlOf(`/f/${claimSlug}`));
    add('family-slash-redirect', redirect.status === 301 && String(redirect.headers['location'] || '').endsWith(`/f/${claimSlug}/`),
      `GET /f/${claimSlug} (no trailing slash) → ${redirect.status} Location=${redirect.headers['location'] || 'none'}`);

    // Mirrors signature & token-ref rules
    const mirrorSha = 'a'.repeat(64);
    const badMir = await fetchHttp(urlOf(`/api/v1/families/${claimSlug}/mirrors`), {
      method: 'POST',
      body: { kind: 'disk', ref: 'qa-local-disk-copy', sha256: mirrorSha, owner_pub: owner.owner_pub, signature: '00'.repeat(64) }
    });
    const mirrorMsg = `ohana-mirror-v1\n${claimSlug}\nfileverse\nhttps://example.com/doc-${randomHex(3)}\n${mirrorSha}`;
    const goodRef = mirrorMsg.split('\n')[3];
    const goodMir = await fetchHttp(urlOf(`/api/v1/families/${claimSlug}/mirrors`), {
      method: 'POST',
      body: { kind: 'fileverse', ref: goodRef, sha256: mirrorSha, owner_pub: owner.owner_pub, signature: owner.sign(mirrorMsg) }
    });
    const tokRef = 'https://example.com/doc?token=abc123';
    const tokMsg = `ohana-mirror-v1\n${claimSlug}\nfileverse\n${tokRef}\n${mirrorSha}`;
    const tokMir = await fetchHttp(urlOf(`/api/v1/families/${claimSlug}/mirrors`), {
      method: 'POST',
      body: { kind: 'fileverse', ref: tokRef, sha256: mirrorSha, owner_pub: owner.owner_pub, signature: owner.sign(tokMsg) }
    });
    add('mirrors-sig-and-token-guards', badMir.status >= 400 && badMir.json?.ok === false && goodMir.status === 200 && goodMir.json?.ok === true && Array.isArray(goodMir.json?.mirrors) && tokMir.status === 400 && tokMir.json?.ok === false,
      `Mirrors: bad sig → ${badMir.status}; valid owner sig → ${goodMir.status} (mirrors=${goodMir.json?.mirrors?.length}); ref with token= → ${tokMir.status} error=${tokMir.json?.error}`);

    // 7. Paid Rung C without payment header → 402 pins + PAYMENT-REQUIRED header + NO family created.
    const paidSlug = makeTestSlug('qatest-paid');
    createdSlugs.push(paidSlug);
    const paidBody = { name: makeTestDraft({ slug: paidSlug }).draft.name, slug: paidSlug, lang: 'en', agents: draft.agents, plan: 'paid', made_by: draft.made_by };
    const p402 = await fetchHttp(urlOf('/api/v1/families'), { method: 'POST', body: paidBody });
    const prh = Object.entries(p402.headers || {}).find(([k]) => k.toLowerCase() === 'payment-required')?.[1];
    let v2 = null;
    try { if (prh) v2 = JSON.parse(Buffer.from(prh, 'base64').toString('utf8')); } catch { /* ignore */ }
    const a1 = p402.json?.accepts?.[0];
    const a2 = v2?.accepts?.[0];
    const pins402Ok = p402.status === 402 && Array.isArray(p402.json?.accepts) && a1
      && String(a1.payTo).toLowerCase() === expectedPayTo.toLowerCase()
      && String(a1.maxAmountRequired ?? a1.amount) === String(expectedUnits)
      && String(a1.asset).toLowerCase() === expectedAsset.toLowerCase()
      && Boolean(prh) && v2?.x402Version === 2 && a2 && String(a2.payTo).toLowerCase() === expectedPayTo.toLowerCase() && String(a2.amount) === String(expectedUnits)
      && String(a2.network).startsWith('eip155:');
    const pFam = await fetchHttp(urlOf(`/f/${paidSlug}/family.json`));
    add('paid-402-pins-and-no-family', pins402Ok && pFam.status === 404,
      pins402Ok
        ? `Unpaid plan:"paid" POST → 402 with exact payTo/amount/asset pins, PAYMENT-REQUIRED v2 header (network=${a2?.network}), hold present=${Boolean(a1?.extra?.hold || p402.json?.extra?.hold)}, family NOT created (family.json ${pFam.status})`
        : `Unpaid paid POST contract failed: status=${p402.status}, a1=${JSON.stringify(a1)?.slice(0, 180)}, payment-required header=${Boolean(prh)}, v2 ok=${Boolean(v2?.accepts?.[0])}, family.json status=${pFam.status}`);

    const confSlug = makeTestSlug('qatest');
    createdSlugs.push(confSlug);
    const conflict = await fetchHttp(urlOf('/api/v1/families'), {
      method: 'POST',
      body: { name: 'QA Conflict ' + randomHex(2), slug: confSlug, lang: 'en', agents: draft.agents, plan: 'paid' },
      headers: { 'X-PAYMENT': 'aGVsbG8=', 'PAYMENT-SIGNATURE': 'aGVsbG8=' }
    });
    add('payment-header-conflict-400', conflict.status === 400 && conflict.json?.ok === false && conflict.json?.error === 'PAYMENT_HEADER_CONFLICT',
      `Both X-PAYMENT and PAYMENT-SIGNATURE → HTTP ${conflict.status} error=${conflict.json?.error} (must be 400 PAYMENT_HEADER_CONFLICT)`);

    // 8. Takedown on ONLY this test run's family → 410 + blocked slug.
    if (!allowTakedown) {
      add('takedown-410', null, '--no-takedown passed (takedown check skipped; QA family left up on test origin)');
    } else {
      let td = await fetchHttp(urlOf('/takedown'), { method: 'POST', body: { slug: claimSlug }, headers: { accept: 'application/json' } });
      if (td.status === 400 || td.status === 415) {
        td = await fetchHttp(urlOf('/takedown'), { method: 'POST', form: { slug: claimSlug } });
      }
      const afterHtml = await fetchHttp(urlOf(`/f/${claimSlug}/`));
      const afterJson = await fetchHttp(urlOf(`/f/${claimSlug}/family.json`));
      const afterSlugState = await fetchHttp(urlOf(`/api/slug/${claimSlug}`));
      const stateAfter = afterSlugState.json?.state;
      const tdOk = td.status >= 200 && td.status < 300 && afterHtml.status === 410 && afterJson.status === 404 && stateAfter !== 'free';
      takenDownSlugs.push(claimSlug);
      add('takedown-410', tdOk,
        `POST /takedown on own QA family → ${td.status}; afterwards /f/${claimSlug}/ = ${afterHtml.status} (must be 410, cache-control=${afterHtml.headers['cache-control']}), family.json = ${afterJson.status}, slug state = ${stateAfter} (never free again)`);
    }
  } catch (e) {
    add('agent-door-exception', false, `Journey threw: ${e?.stack || e?.message || String(e)}`);
  }

  function finish() {
    summary.createdSlugs = [...new Set(createdSlugs)];
    summary.takenDownSlugs = [...new Set(takenDownSlugs)];
    summary.ok = subchecks.length > 0 && subchecks.every((s) => s.status === 'PASS');
    return { ok: summary.ok, subchecks, summary, logCanaries };
  }
  return finish();
}
