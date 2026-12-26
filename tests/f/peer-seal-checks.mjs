// SPDX-License-Identifier: GPL-3.0-or-later
// L4 Peer read-only routes + L8 seal signature/owner refusal checks. Usable via run-f.mjs, `node --test` (QA_BASE_URL), or CLI.
import {
  makeTestSlug, makeTestDraft, generateEd25519Owner, randomHex, fetchHttp, isDirectRun, findForbiddenCopyViolations
} from '../qa-lib.mjs';
import { jcs } from '../../src/shared.mjs';

// Local pure mirror of sealMessage per INTERFACES §6b (used as fallback if src/seal-route.mjs export is not merged yet).
function localSealMessage(slug, capsuleSha256, sides) {
  const normalizedRefs = {
    swarm: sides?.swarm?.reference ? { reference: String(sides.swarm.reference).toLowerCase() } : null,
    filecoin: sides?.filecoin?.pieceCid ? { pieceCid: String(sides.filecoin.pieceCid) } : null,
    arweave: sides?.arweave?.tx_id ? { tx_id: String(sides.arweave.tx_id) } : null
  };
  return `ohana-family-seal-v1\n${slug}\n${capsuleSha256}\n${jcs(normalizedRefs)}`;
}

async function getSealMessageFn() {
  try {
    const mod = await import('../../src/seal-route.mjs');
    if (typeof mod.sealMessage === 'function') return { fn: mod.sealMessage, source: 'src/seal-route.mjs' };
  } catch { /* stub or unimportable — use local mirror */ }
  return { fn: localSealMessage, source: 'local-mirror' };
}

export async function runPeerAndSealChecks({ baseUrl, allowFamilyWrite = true } = {}) {
  const base = String(baseUrl).replace(/\/+$/, '');
  const urlOf = (p) => new URL(p, base).toString();
  const subchecks = [];
  const add = (id, ok, detail) => subchecks.push({ id, status: ok === null ? 'SKIPPED' : ok ? 'PASS' : 'FAIL', detail });
  const summary = { createdSlugs: [], takenDownSlugs: [] };

  // 1. Peer quote / cashout — never invented, null allowed, safe platform allowlist, cashout never signed.
  for (const q of ['platform=revolut&currency=USD', 'platform=wise&currency=EUR', 'platform=revolut&currency=USD&amount=15.50']) {
    const r = await fetchHttp(urlOf('/api/peer/quote?' + q));
    const d = r.json || {};
    const displayShape = d.display === null || typeof d.display === 'string';
    const estShape = d.fiat_estimate === null || d.fiat_estimate === undefined || typeof d.fiat_estimate === 'string';
    const unavailableHonest = d.source !== 'unavailable' || (d.display === null && (d.fiat_estimate === null || d.fiat_estimate === undefined));
    const platformSafe = ['revolut', 'wise'].includes(String(d.platform || '').toLowerCase());
    add('peer-quote-' + q.replace(/[&=]/g, '-'), r.status === 200 && d.ok === true && displayShape && estShape && unavailableHonest && platformSafe && typeof d.source === 'string',
      `GET /api/peer/quote?${q} → HTTP ${r.status}, display=${JSON.stringify(d.display)}, source=${d.source}, platform=${d.platform} (display null or string, never invented when unavailable)`);
  }

  const badPlat = 'Ven' + 'mo';
  const pb = await fetchHttp(urlOf('/api/peer/quote?platform=' + encodeURIComponent(badPlat) + '&currency=USD'));
  add('peer-disallowed-platform-refused-or-defaulted', (pb.status === 200 || pb.status === 400) && String(pb.json?.platform || '').toLowerCase() !== badPlat.toLowerCase() && findForbiddenCopyViolations(pb.text).length === 0,
    `Disallowed platform query → HTTP ${pb.status}, returned platform=${pb.json?.platform || 'n/a'} (never echoes disallowed brand, never 500)`);

  const co = await fetchHttp(urlOf('/api/peer/cashout?platform=revolut&currency=USD'));
  add('peer-cashout-shape', co.status === 200 && co.json?.ok === true && (co.json?.display === null || typeof co.json?.display === 'string'),
    `GET /api/peer/cashout → HTTP ${co.status}, display=${JSON.stringify(co.json?.display)} (string or null), source=${co.json?.source}`);

  const cp = await fetchHttp(urlOf('/api/peer/cashout-plan?platform=revolut&currency=USD&handle=qa_reviewer'));
  add('peer-cashout-plan-preview-only', cp.status === 200 && cp.json?.preview_only === true && cp.json?.signed === false && Array.isArray(cp.json?.steps) && cp.json.steps.length > 0,
    `GET /api/peer/cashout-plan → HTTP ${cp.status}, preview_only=${cp.json?.preview_only}, signed=${cp.json?.signed}, steps=${cp.json?.steps?.length} (must never sign)`);

  // 2. Seal signature & non-owner refusal on a family created by THIS test run.
  if (!allowFamilyWrite) {
    add('seal-bad-sig-refused', null, 'allowFamilyWrite=false');
    return { ok: subchecks.every((s) => s.status !== 'FAIL'), subchecks, summary };
  }

  const owner = generateEd25519Owner();
  const slug = makeTestSlug('qatest-seal');
  summary.createdSlugs.push(slug);
  const d = makeTestDraft({ slug, name: makeTestDraft({ slug }).draft.name });
  const createBody = { ...d.pubDraft, owner_pub: owner.owner_pub, plan: 'free' };

  let famRes = await fetchHttp(urlOf('/api/v1/families'), { method: 'POST', body: createBody });
  let actualSlug = famRes.json?.slug || slug;
  if (famRes.status === 201 && famRes.json?.status === 'awaiting-claim' && famRes.json?.claim_url) {
    // Fallback: bind via claim flow if server chose claim path.
    const claimPath = famRes.json.claim_url.split('#')[0];
    const rawToken = new URL(claimPath, base).pathname.split('/').filter(Boolean).pop();
    const { signClaimEd25519 } = await import('../qa-lib.mjs');
    const sigObj = await signClaimEd25519(owner.privateKey, famRes.json.slug || slug, rawToken, owner.owner_pub);
    const cl = await fetchHttp(urlOf('/api/v1/claim'), { method: 'POST', body: { token: rawToken, owner_pub: owner.owner_pub, signature: sigObj.signature } });
    actualSlug = cl.json?.slug || actualSlug;
    famRes = cl;
  }
  summary.actualSealSlug = actualSlug;

  const getSeal = await fetchHttp(urlOf(`/api/v1/families/${actualSlug}/seal`));
  const familyExists = famRes.status === 200 || famRes.status === 201;
  add('seal-family-setup-and-get', familyExists && getSeal.status === 200 && getSeal.json?.ok === true,
    `Owned test family setup → ${famRes.status}, GET /api/v1/families/${actualSlug}/seal → ${getSeal.status}, initial seal=${JSON.stringify(getSeal.json?.seal)}`);

  if (familyExists) {
    const { fn: sealMsg } = await getSealMessageFn();
    const capsuleSha = await (async () => {
      const m = await import('../qa-lib.mjs');
      return m.sha256Hex('qa-capsule-bytes-' + randomHex(4));
    })();
    const refHex = 'b'.repeat(64);
    const sides = { swarm: { reference: refHex } };
    const msg = sealMsg(actualSlug, capsuleSha, sides);

    const badSig = await fetchHttp(urlOf(`/api/v1/families/${actualSlug}/seal`), {
      method: 'POST',
      body: { capsule_sha256: capsuleSha, owner_pub: owner.owner_pub, signature: 'cd'.repeat(64), sides }
    });
    const afterBad = await fetchHttp(urlOf(`/api/v1/families/${actualSlug}/seal`));
    add('seal-bad-sig-refused', badSig.status >= 400 && badSig.status < 500 && badSig.json?.ok === false && (afterBad.json?.seal === null || afterBad.json?.seal === undefined),
      `POST seal with bad signature → HTTP ${badSig.status} ok=${badSig.json?.ok} error=${badSig.json?.error}; stored seal still ${JSON.stringify(afterBad.json?.seal)} (must stay null)`);

    const attacker = generateEd25519Owner();
    const nonOwner = await fetchHttp(urlOf(`/api/v1/families/${actualSlug}/seal`), {
      method: 'POST',
      body: { capsule_sha256: capsuleSha, owner_pub: attacker.owner_pub, signature: attacker.sign(msg), sides }
    });
    const afterNonOwner = await fetchHttp(urlOf(`/api/v1/families/${actualSlug}/seal`));
    add('seal-non-owner-refused', nonOwner.status >= 400 && nonOwner.status < 500 && nonOwner.json?.ok === false && (afterNonOwner.json?.seal === null || afterNonOwner.json?.seal === undefined),
      `POST seal from non-owner key (valid self-signature, wrong owner_pub) → HTTP ${nonOwner.status} error=${nonOwner.json?.error}; stored seal still ${JSON.stringify(afterNonOwner.json?.seal)}`);

    const badFormat = await fetchHttp(urlOf(`/api/v1/families/${actualSlug}/seal`), {
      method: 'POST',
      body: { capsule_sha256: 'short', owner_pub: owner.owner_pub, signature: owner.sign(msg), sides }
    });
    add('seal-bad-capsule-hash-format-refused', badFormat.status === 400 && badFormat.json?.ok === false,
      `POST seal with invalid capsule_sha256 format → HTTP ${badFormat.status} error=${badFormat.json?.error} (must be 400)`);
  }

  // Clean up our own seal-test page so it doesn't stay live as a QA family.
  const td = await fetchHttp(urlOf('/takedown'), { method: 'POST', body: { slug: actualSlug }, headers: { accept: 'application/json' } });
  const pageAfter = await fetchHttp(urlOf(`/f/${actualSlug}/`));
  if (pageAfter.status === 410) summary.takenDownSlugs.push(actualSlug);
  add('seal-test-family-cleaned-up', td.status >= 200 && td.status < 300 && pageAfter.status === 410,
    `Takedown cleanup of own QA seal family → POST ${td.status}, page now HTTP ${pageAfter.status} (410)`);

  return { ok: subchecks.every((s) => s.status !== 'FAIL') && subchecks.length > 0, subchecks, summary };
}
