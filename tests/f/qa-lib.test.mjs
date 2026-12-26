// SPDX-License-Identifier: GPL-3.0-or-later
// Offline unit tests for tests/qa-lib.mjs pure helpers (node --test tests/f/qa-lib.test.mjs). Zero network required.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keccak256, concat, pad, toHex } from 'viem';
import {
  PROD_PAY_TO, PROD_PRICE_UNITS, USDC_BASE, CREDIT_LINE, KEPT_ONCE_LINE,
  parseArgs, computeCheckStatus, summarizeResults, formatSummary, makeTestSlug, makeTestDraft,
  generateEd25519Owner, signClaimEd25519, extractRawTokenFromClaimUrl, makeAuthorization, makeTypedData,
  signEip3009, verifyEip3009Sig, makePinRefusalCases, evaluateBirthRefusal, findNewStatusMessage,
  evaluatePreSignText, evaluateLayoutFacts, evaluateLogLines, isWranglerCliLine, checkPaaSignoff, checkRollbackFile,
  mappingSlotKey, discoverUsdcBalanceSlot, discoverUsdcWhale, isTransferLog, sumTransfersTo,
  inspectDraftLinksForValuesLeak, findForbiddenCopyViolations, TRANSFER_TOPIC0, stripUrlFragments
} from '../qa-lib.mjs';
import { verifyEd25519Hex, slugBlocked, SLUG_RE, parseEd25519Pub, computeOwnerBind, plainTransferMessage } from '../../src/shared.mjs';

test('parseArgs parses modes, pins, flags, ports, help and rejects unknowns/invalid ports', () => {
  const d = parseArgs([]);
  assert.equal(d.localHarness, false);
  assert.equal(d.base, 'http://127.0.0.1:8787');
  assert.equal(d.skipPaa, false);
  const o = parseArgs([
    '--base', 'https://rehearsal.example.workers.dev/', '--expect-payto', '0x1111111111111111111111111111111111111111',
    '--expect-units', '12000000', '--check-paa-file', '/tmp/paa.md', '--skip-paa', '--local-harness',
    '--port', '18805', '--anvil-port', '18545', '--mock-port', '18999', '--kill-port', '18806', '--no-takedown', '--allow-remote-unfunded'
  ]);
  assert.equal(o.base, 'https://rehearsal.example.workers.dev');
  assert.equal(o.expectPayto, '0x1111111111111111111111111111111111111111');
  assert.equal(o.localHarness, true);
  assert.equal(o.port, 18805);
  assert.equal(o.anvilPort, 18545);
  assert.equal(o.noTakedown, true);
  assert.equal(o.allowRemoteUnfunded, true);
  assert.equal(parseArgs(['--help']).help, true);
  assert.deepEqual(parseArgs(['--bogus-flag']).unknown, ['--bogus-flag']);
  assert.throws(() => parseArgs(['--port', '0']), /Invalid port/);
  assert.throws(() => parseArgs(['--base']), /Missing value/);
});

test('test slugs and drafts pass validateDraft and slugBlocked, never blocked tokens', () => {
  for (let i = 0; i < 50; i++) {
    const s = makeTestSlug('qatest');
    assert.ok(SLUG_RE.test(s));
    assert.ok(!slugBlocked(s));
    assert.ok(!s.includes('--'));
    assert.ok(s.length <= 32);
  }
  // Even if caller asks for a blocked prefix, fallback yields unblocked slug.
  assert.ok(!slugBlocked(makeTestSlug('api')));
  const valuesCanary = 'my private family words xyz';
  const { draft, pubDraft, values } = makeTestDraft({ values: valuesCanary, steward: 'Shaka' });
  assert.equal(values, valuesCanary);
  assert.equal(pubDraft.values, undefined);
  assert.equal(draft.values, valuesCanary);
  assert.equal(draft.agents.length, 3);
  assert.equal(typeof draft.made_by.agent, 'string');
});

test('Ed25519 owner generation, claim signature format and verification work with node:crypto + shared.mjs', async () => {
  const owner = generateEd25519Owner();
  assert.ok(owner.owner_pub.startsWith('ed25519:'));
  const raw = parseEd25519Pub(owner.owner_pub);
  assert.equal(raw.length, 32);
  assert.equal(Buffer.from(raw).toString('hex'), owner.rawPub32Hex);
  const rawToken = 'ab'.repeat(32);
  const { signature } = await signClaimEd25519(owner, 'qatest-abc123', rawToken, owner.owner_pub);
  assert.match(signature, /^[0-9a-f]{128}$/);
  const msg = `ohana-family-claim-v1\nqatest-abc123\n`;
  assert.ok(!signature.includes(msg));
  // Different slug or token → signature does NOT verify.
  assert.equal(await verifyEd25519Hex(owner.owner_pub, `ohana-family-claim-v1\nqatest-abc123\n${await (await import('../qa-lib.mjs')).sha256Hex(rawToken)}\n${owner.owner_pub}`, signature), true);
  assert.equal(await verifyEd25519Hex(owner.owner_pub, 'wrong message', signature), false);
});

test('extractRawTokenFromClaimUrl strips #v= fragment and query cleanly', () => {
  const tok = '0123456789abcdef'.repeat(4);
  const r1 = extractRawTokenFromClaimUrl(`https://myagentfamily.com/claim/${tok}#v=${encodeURIComponent('secret words!')}`, 'https://myagentfamily.com');
  assert.equal(r1.token, tok);
  assert.equal(r1.pathname, `/claim/${tok}`);
  const r2 = extractRawTokenFromClaimUrl(`/claim/${tok}/?x=1#v=abc`, 'http://127.0.0.1:8805');
  assert.equal(r2.token, tok);
  assert.throws(() => extractRawTokenFromClaimUrl('https://x/claim/not-a-token', 'https://x'), /hex token/);
});

test('EIP-3009 typed data signs & verifies; wrong chain or wrong verifyingContract domain fails verification', async () => {
  const pk = '0x' + '11'.repeat(32); // throwaway deterministic test vector key (never funded)
  const bind = await computeOwnerBind(makeTestDraft().pubDraft, 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  const auth = makeAuthorization({ from: '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf', to: PROD_PAY_TO, value: PROD_PRICE_UNITS, nonce: '0x' + bind });
  // Use real address for pk:
  const { privateKeyToAccount } = await import('viem/accounts');
  const acct = privateKeyToAccount(pk);
  const auth2 = { ...auth, from: acct.address };
  const sig = await signEip3009(pk, auth2, { chainId: 8453, asset: USDC_BASE });
  assert.match(sig, /^0x[0-9a-f]{130}$/);
  assert.equal(await verifyEip3009Sig({ address: acct.address, authorization: auth2, signature: sig, chainId: 8453, asset: USDC_BASE }), true);
  assert.equal(await verifyEip3009Sig({ address: acct.address, authorization: auth2, signature: sig, chainId: 1, asset: USDC_BASE }), false, 'chain 1 domain must NOT verify chain 8453 signature');
  assert.equal(await verifyEip3009Sig({ address: acct.address, authorization: auth2, signature: sig, chainId: 8453, asset: '0x1111111111111111111111111111111111111111' }), false, 'wrong asset domain must NOT verify USDC signature');
});

test('makePinRefusalCases covers §F #2 pins with safe non-settleable signature and bind-correct nonce', async () => {
  const { pubDraft } = makeTestDraft();
  const owner = generateEd25519Owner();
  const bind = await computeOwnerBind(pubDraft, owner.owner_pub);
  const cases = makePinRefusalCases({ payTo: PROD_PAY_TO, priceUnits: '12000000', draft: pubDraft, owner_pub: owner.owner_pub, bindHex: bind });
  const byId = Object.fromEntries(cases.map((c) => [c.id, c]));
  assert.equal(byId.pin_to.expectedErrors[0], 'pin_to');
  assert.equal(byId.pin_amount_low.body.authorization.value, '11999999');
  assert.equal(byId.pin_amount_high.body.authorization.value, '12000001');
  assert.equal(byId.pin_to.body.authorization.nonce, '0x' + bind, 'nonce must equal bind so pin_nonce does not mask pin_to');
  assert.equal(byId.pin_amount_low.body.authorization.nonce, '0x' + bind);
  assert.notEqual(byId.pin_nonce.body.authorization.nonce.toLowerCase(), ('0x' + bind).toLowerCase());
  // Every remoteSafe case carries v=0x12 (invalid secp256k1 recovery id) so it can NEVER be a valid ECDSA signature.
  for (const c of cases.filter((c) => c.remoteSafe)) {
    assert.equal(c.body.eip3009_signature.slice(-2), '12');
    assert.equal(c.body.draft.values, undefined);
  }
});

test('evaluateBirthRefusal requires non-2xx, ok:false, and expected error codes', () => {
  assert.equal(evaluateBirthRefusal({ status: 402, json: { ok: false, error: 'pin_to' } }, ['pin_to']).ok, true);
  assert.equal(evaluateBirthRefusal({ status: 200, json: { ok: true } }, ['pin_to']).ok, false);
  assert.equal(evaluateBirthRefusal({ status: 402, json: { ok: true, error: 'pin_to' } }, ['pin_to']).ok, false);
  assert.equal(evaluateBirthRefusal({ status: 402, json: { ok: false, error: 'paused' } }, ['pin_to']).ok, false);
  assert.equal(evaluateBirthRefusal({ status: 0, json: null }, ['pin_to']).ok, false);
});

test('computeCheckStatus: FAIL beats everything; missing required PASS → SKIPPED; all required PASS → PASS', () => {
  assert.equal(computeCheckStatus([{ id: 'a', status: 'PASS' }, { id: 'b', status: 'SKIPPED' }], ['a']), 'PASS');
  assert.equal(computeCheckStatus([{ id: 'a', status: 'PASS' }, { id: 'b', status: 'SKIPPED' }], ['a', 'b']), 'SKIPPED');
  assert.equal(computeCheckStatus([{ id: 'a', status: 'FAIL' }, { id: 'b', status: 'PASS' }], ['a']), 'FAIL');
  assert.equal(computeCheckStatus([{ id: 'a', status: 'FAIL' }], ['b']), 'FAIL');
});

test('summarizeResults marks releaseReady only when all 10 numbered checks PASS and nothing fails', () => {
  const allPass = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, status: 'PASS' }));
  assert.equal(summarizeResults(allPass).releaseReady, true);
  const oneSkip = allPass.map((r) => r.id === 9 ? { ...r, status: 'SKIPPED' } : r);
  assert.equal(summarizeResults(oneSkip).releaseReady, false);
  assert.equal(summarizeResults(oneSkip).ok, true);
  const txt = formatSummary(oneSkip, { localHarness: true, skipPaa: true });
  assert.ok(txt.includes('SKIPPED'));
  assert.ok(txt.includes('NOT GREEN'));
});

test('findNewStatusMessage catches newly appended/replaced messages, never pre-existing static text', () => {
  const staticText = 'What you sign: 12 USDC. You can cancel — nothing left your wallet.\nRun it free';
  assert.deepEqual(findNewStatusMessage(staticText, staticText), []);
  const appendedSameLine = findNewStatusMessage('Status: checking', 'Status: checking Not enough USDC on Base — nothing left your wallet.');
  assert.ok(appendedSameLine.some((l) => /not enough USDC/i.test(l)));
  const newLine = findNewStatusMessage('Step 2\nPay $12', 'Step 2\nPay $12\nNot enough USDC on Base — nothing left your wallet.');
  assert.ok(newLine.some((l) => /not enough USDC/i.test(l)));
});

test('evaluatePreSignText requires amount, once, payee short+name, 5 minutes, and generic caution', () => {
  const good = 'What you sign: exactly 12 USDC, once, to osoartist.eth (0x2596…c934), valid 5 minutes. Your wallet may call it a "high-risk" approval — that is its generic caution for gasless USDC.';
  assert.equal(evaluatePreSignText(good, { payTo: PROD_PAY_TO }).ok, true);
  assert.equal(evaluatePreSignText(good.replace('5 minutes', 'soon'), { payTo: PROD_PAY_TO }).ok, false);
  assert.equal(evaluatePreSignText(good.replace('once,', ''), { payTo: PROD_PAY_TO }).ok, false);
  assert.equal(evaluatePreSignText(good.replace(/0x2596…c934/g, 'somewhere'), { payTo: PROD_PAY_TO }).ok, false);
  assert.equal(evaluatePreSignText(good.replace(/high-risk/g, '').replace(/generic caution/g, ''), { payTo: PROD_PAY_TO }).ok, false);
  assert.equal(evaluatePreSignText(good.replace('12 USDC', ''), { payTo: PROD_PAY_TO }).ok, false);
});

test('evaluateLayoutFacts flags short buttons, fixed overlays, and overlaps (>2px), tolerates clean layouts', () => {
  const clean = { buttons: [{ visible: true, height: 44.2, width: 200, tag: 'button', text: 'Go' }], fixedElements: [], overlaps: [{ width: 1, height: 1, kind: 'text-control-overlap' }] };
  assert.equal(evaluateLayoutFacts(clean).ok, true);
  const shortBtn = { buttons: [{ visible: true, height: 32, width: 200 }], fixedElements: [], overlaps: [] };
  assert.equal(evaluateLayoutFacts(shortBtn).ok, false);
  const fixed = { buttons: [], fixedElements: [{ visible: true, tag: 'div' }], overlaps: [] };
  assert.equal(evaluateLayoutFacts(fixed).ok, false);
  const ov = { buttons: [], fixedElements: [], overlaps: [{ kind: 'text-covered-by-control', width: 40, height: 15, a: 'hello', b: 'btn' }] };
  assert.equal(evaluateLayoutFacts(ov).ok, false);
  // Hidden buttons ignored
  assert.equal(evaluateLayoutFacts({ buttons: [{ visible: false, height: 10 }], fixedElements: [], overlaps: [] }).ok, true);
});

test('evaluateLogLines flags hex addresses, signatures, nonces, IPs and canary strings; allows clean {route,ok,reason} logs and wrangler banners', () => {
  const clean = [
    '{"route":"/api/birth","ok":false,"reason":"pin_to"}',
    '{"route":"/api/birth","ok":true,"reason":"born"}',
    '[wrangler:info] POST /api/birth 402'
  ];
  assert.equal(evaluateLogLines(clean, { canaries: ['qatest-abcdef1234'] }).ok, true);

  // Startup wrangler Ready banner with 127.0.0.1 outside window not scanned:
  const withBanner = ['Ready on http://127.0.0.1:8805', ...clean];
  assert.equal(evaluateLogLines(withBanner, { windowStart: 1 }).ok, true);

  // Leaks:
  assert.equal(evaluateLogLines(['{"route":"/x","msg":"payer 0x1234567890123456789012345678901234567890"}']).ok, false);
  assert.equal(evaluateLogLines(['error sig=0x' + 'ab'.repeat(65)]).ok, false);
  assert.equal(evaluateLogLines(['{"route":"/x","reason":"' + 'a'.repeat(64) + '"}']).ok, false);
  assert.equal(evaluateLogLines(['failed for client 203.0.113.5']).ok, false);
  assert.equal(evaluateLogLines(['console log 127.0.0.1 local']).ok, false, 'Worker console lines must not contain IP strings');
  assert.equal(evaluateLogLines(['{"route":"/f/qatest-abcdef1234","ok":true}'], { canaries: ['qatest-abcdef1234'] }).ok, false, 'slug in Worker log caught');
  assert.equal(isWranglerCliLine('[wrangler:info] GET /health 200'), true);
  assert.equal(isWranglerCliLine('{"route":"/health","ok":true}'), false);
  // Never emit raw hex in redacted leak preview:
  const scan = evaluateLogLines(['leaked 0x' + '1'.repeat(40)]);
  assert.ok(!scan.leaks[0].preview.includes('1111111111111111'));
});

test('checkPaaSignoff handles GO, **GO**, NO-GO (NO-GO trap containing GO), missing file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l5-paa-test-'));
  try {
    const fGo = path.join(dir, 'go.md');
    fs.writeFileSync(fGo, '# PAʻA Review\nVerdict: **GO** — pins verified.\n');
    assert.equal(checkPaaSignoff({ paaFile: fGo }).ok, true);

    const fNoGo = path.join(dir, 'nogo.md');
    fs.writeFileSync(fNoGo, '# PAʻA Review\nVerdict: NO-GO until pin fix.\n');
    assert.equal(checkPaaSignoff({ paaFile: fNoGo }).ok, false, 'NO-GO must be rejected even though it contains letters GO');

    const fDirAuto = path.join(dir, 'paa-review.md');
    fs.writeFileSync(fDirAuto, 'PAʻA GO after fixes');
    assert.equal(checkPaaSignoff({ searchDirs: [dir] }).ok, true, 'auto-discover paa-review.md in receipts dir');

    assert.equal(checkPaaSignoff({ paaFile: path.join(dir, 'absent.md') }).ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkRollbackFile accepts named rollback commands, rejects missing/empty/no-command files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l5-rb-test-'));
  try {
    const good = path.join(dir, 'ROLLBACK.md');
    fs.writeFileSync(good, '# Rollback\nPrevious version id: `abc-123`\nRun: `npx wrangler versions deploy <previous-version-id> --percentage 100`\n');
    assert.equal(checkRollbackFile({ rollbackFile: good }).ok, true);
    const empty = path.join(dir, 'empty.md');
    fs.writeFileSync(empty, '');
    assert.equal(checkRollbackFile({ rollbackFile: empty }).ok, false);
    const noCmd = path.join(dir, 'nocmd.md');
    fs.writeFileSync(noCmd, 'We should think about rolling back sometime maybe later.');
    assert.equal(checkRollbackFile({ rollbackFile: noCmd }).ok, false);
    assert.equal(checkRollbackFile({ searchDirs: [path.join(dir, 'empty-dir')] }).ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('mappingSlotKey matches Solidity keccak256(abi.encode(key,slot)) layout', () => {
  const addr = '0x1111111111111111111111111111111111111111';
  const expected = keccak256(concat([pad(addr, { size: 32 }), pad(toHex(9n), { size: 32 })]));
  assert.equal(mappingSlotKey(9, addr), expected);
});

test('discoverUsdcBalanceSlot probes and ALWAYS restores original storage via injected rpcFn (offline)', async () => {
  const store = new Map();
  const calls = [];
  const fakeRpc = async (url, method, params) => {
    calls.push([method, params]);
    if (method === 'eth_getStorageAt') return store.get(params[1]) || ('0x' + '00'.repeat(32));
    if (method === 'anvil_setStorageAt') { store.set(params[1], params[2]); return true; }
    if (method === 'eth_call') {
      const data = params[0].data;
      // Emulate balanceOf reading mapping slot 7:
      for (const [k, v] of store.entries()) {
        if (v === ('0x' + '00'.repeat(30) + '5a17') || BigInt(v) === 0x5a17n) {
          return '0x' + BigInt(v).toString(16).padStart(64, '0');
        }
      }
      return '0x' + '0'.repeat(64);
    }
    throw new Error('unexpected method ' + method);
  };
  const slot = await discoverUsdcBalanceSlot({ rpcUrl: 'http://fake', usdc: USDC_BASE, rpcFn: fakeRpc, candidateSlots: [5, 7, 8] });
  // Our mock storage map is global-per-key — test restores cleanly:
  assert.ok(slot === 5 || slot === 7);
  // Verify restoration happened (last setStorageAt for first probed key restored original zero):
  const firstKey = mappingSlotKey(5, '0x1111111111111111111111111111111111111111');
  assert.equal(store.get(firstKey), '0x' + '00'.repeat(32));
  assert.ok(calls.some((c) => c[0] === 'anvil_setStorageAt'));
});

test('discoverUsdcWhale verifies balanceOf dynamically and never returns under-funded address', async () => {
  const rich = '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB';
  const poor = '0x2222222222222222222222222222222222222222';
  const fakeRpc = async (url, method, params) => {
    if (method === 'eth_blockNumber') return '0x100';
    if (method === 'eth_getLogs') {
      return [{ topics: [TRANSFER_TOPIC0, '0x', '0x' + '0'.repeat(24) + poor.slice(2)], data: '0x' + (999999999n).toString(16) }];
    }
    if (method === 'eth_call') {
      const to = params[0].data.slice(-40);
      if (to === poor.slice(2).toLowerCase()) return '0x' + (50n).toString(16); // poor recipient only has 50 units (< min)
      if (to === rich.slice(2).toLowerCase()) return '0x' + (50000000000n).toString(16); // 50,000 USDC
    }
    return null;
  };
  const w = await discoverUsdcWhale({ rpcUrl: 'http://fake', usdc: USDC_BASE, minUnits: 1000_000000n, rpcFn: fakeRpc });
  assert.ok(w);
  assert.equal(w.address.toLowerCase(), rich.toLowerCase());
  assert.ok(w.balance >= 1000_000000n);
});

test('Transfer log matching and sum use exact topics & USDC address', () => {
  const tok = USDC_BASE;
  const from = '0x1111111111111111111111111111111111111111';
  const to = '0x2222222222222222222222222222222222222222';
  const topic1 = '0x' + '0'.repeat(24) + from.slice(2);
  const topic2 = '0x' + '0'.repeat(24) + to.slice(2);
  const logs = [
    { address: tok, topics: [TRANSFER_TOPIC0, topic1, topic2], data: '0x' + (12000000n).toString(16) },
    { address: tok, topics: [TRANSFER_TOPIC0, topic2, topic1], data: '0x' + (500n).toString(16) },
    { address: '0x3333333333333333333333333333333333333333', topics: [TRANSFER_TOPIC0, topic1, topic2], data: '0x' + (999n).toString(16) }
  ];
  const rec = { status: '0x1', logs };
  assert.equal(sumTransfersTo(rec, { token: tok, from, to }), 12000000n);
  assert.equal(sumTransfersTo(rec, { token: tok, to }), 12000000n);
  assert.equal(sumTransfersTo(rec, { token: tok, from: to }), 500n);
});

test('inspectDraftLinksForValuesLeak catches raw, URI-encoded, and base64-encoded d= values leaks', () => {
  const canary = 'SECRET_FAMILY_VALUES_12345';
  assert.equal(inspectDraftLinksForValuesLeak(['https://myagentfamily.com/new?pay=1'], canary).ok, true);
  assert.equal(inspectDraftLinksForValuesLeak(['https://myagentfamily.com/new?values=' + encodeURIComponent(canary)], canary).ok, false);
  const b64 = Buffer.from(JSON.stringify({ name: 'QA', values: canary }), 'utf8').toString('base64url');
  const r = inspectDraftLinksForValuesLeak([`https://metamask.app.link/dapp/myagentfamily.com/new?pay=1&d=${encodeURIComponent(b64)}`], canary);
  assert.equal(r.ok, false, 'values hidden inside base64 d= parameter must be caught');
  // Clean public draft in d= passes:
  const cleanB64 = Buffer.from(JSON.stringify({ name: 'QA Family', lang: 'en', agents: [] }), 'utf8').toString('base64url');
  assert.equal(inspectDraftLinksForValuesLeak([`https://myagentfamily.com/new?pay=1&d=${cleanB64}`], canary).ok, true);
});

test('plainTransferMessage and Ed25519 owner signature format used by harness verifies via verifyEd25519Hex', async () => {
  const owner = generateEd25519Owner();
  const d = makeTestDraft().pubDraft;
  const bind = await computeOwnerBind(d, owner.owner_pub);
  const txHash = '0x' + 'ab'.repeat(32);
  const sig = owner.sign(plainTransferMessage(d.slug, bind, txHash));
  assert.equal(await verifyEd25519Hex(owner.owner_pub, plainTransferMessage(d.slug, bind, txHash.toUpperCase()), sig), true, 'message helper lowercases tx hash');
  assert.equal(KEPT_ONCE_LINE.includes('as long as it is kept'), true);
  assert.ok(CREDIT_LINE.includes('Open Source Orchestra'));
  assert.ok(findForbiddenCopyViolations('Nothing bad here').length === 0);
  assert.equal(findForbiddenCopyViolations('Use ' + 'for' + 'ever on page').length, 1);
});

test('stripUrlFragments removes #v= fragment values while preserving query strings', () => {
  const canary = 'PRIVATE_WORDS_999';
  const text = `Open ${'https://x/claim/abc'}#v=${canary} within 24 hours. Query ?a=1 stays.`;
  assert.equal(stripUrlFragments(text).includes(canary), false);
  assert.ok(stripUrlFragments(text).includes('within 24 hours'));
  assert.equal(stripUrlFragments('https://x/claim/abc?d=123#v=' + canary).includes('d=123'), true);
});

test('evaluateLogLines distinguishes wrangler CLI URL request lines from Worker console.log (§0.6)', () => {
  const token = 'a1b2c3d4'.repeat(8); // 64 hex claim token
  const cliLines = [`[wrangler:info] GET /claim/${token} 200 OK (4ms)`];
  assert.equal(evaluateLogLines(cliLines, { hexCanaries: [token], canaries: [token] }).ok, true, 'wrangler CLI request path legitimately contains claim token in URL path');
  const workerTokenLine = [`{"route":"claim","ok":true,"reason":"${token}"}`];
  assert.equal(evaluateLogLines(workerTokenLine, { hexCanaries: [token], canaries: [token] }).ok, false, 'Worker console log must never contain claim token');
  const extraKey = ['{"route":"birth","ok":true,"tx":"0x1234"}'];
  assert.equal(evaluateLogLines(extraKey).ok, false, 'Worker JSON route log with extra key tx must fail §0.6 {route,ok,reason}-only rule');
  const cleanWorker = ['{"route":"birth","ok":false,"reason":"pin_to"}', '{"route":"/api/birth","ok":false,"err":"TypeError"}'];
  const sc = evaluateLogLines(cleanWorker);
  assert.equal(sc.ok, true);
  assert.equal(sc.workerRouteLogs, 2);
});
