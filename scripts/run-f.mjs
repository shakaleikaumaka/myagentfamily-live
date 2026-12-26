#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// §F fail-closed harness for myagentfamily-live (L5 QA). Implements RUNSHEET §F checks 1..10 + agent-door & peer/seal journeys.
// Modes:
//   --base <url>        remote-safe checks only (never sends real payment, never settles on remote; pin refusals use structurally invalid ECDSA sigs).
//   --local-harness     full §F 1..8 on local wrangler dev (127.0.0.1:8805) + anvil Base fork (127.0.0.1:8545) + local mock facilitator (:18999)
//                       whose /settle executes REAL on-chain USDC transferWithAuthorization on the fork with real payer signatures.
// Exit codes: 1 if any check FAILs, or if not --skip-paa and #9/#10 are not PASS; else 0.
// All spawned process groups are killed in finally and on process exit/SIGINT/SIGTERM. Never runs `wrangler deploy`, never `git push`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HELP_TEXT, parseArgs, PROD_PAY_TO, PROD_PRICE_UNITS, USDC_BASE, CHAIN_ID_BASE,
  computeCheckStatus, summarizeResults, formatSummary, fetchHttp, checkPaaSignoff, checkRollbackFile,
  evaluateLogLines, discoverUsdcBalanceSlot, makeTempDir, isDirectRun
} from '../tests/qa-lib.mjs';
import { stageWorkerWorkspace, buildAssetsInStage, startAnvil, startWranglerDev } from '../tests/f/local-servers.mjs';
import { createMockFacilitator } from '../tests/f/mock-facilitator.mjs';
import { check2PinRefusals, check3ReplayAndSlug, check5PlainTransfer, check6KillSwitch } from '../tests/f/local-checks.mjs';
import { runAgentDoorJourney } from '../tests/f/agent-door-journey.mjs';
import { runPeerAndSealChecks } from '../tests/f/peer-seal-checks.mjs';
import { runUiAudit } from '../tests/e2e/ui-audit.mjs';
import { runUnfundedEip3009Flow } from '../tests/e2e/unfunded.mjs';
import { runFreeZipFlow } from '../tests/e2e/free-path.mjs';

const SCRIPT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 'agent-door', 'peer-seal'];

function mergeCanaries(target, src = {}) {
  for (const k of ['slugs', 'hex', 'tokens']) {
    if (Array.isArray(src[k])) target[k].push(...src[k].filter(Boolean));
  }
}

async function timedCheck(id, name, fn) {
  const t0 = Date.now();
  try {
    const r = await fn();
    return { id, name, status: r.status || 'PASS', durationMs: Date.now() - t0, subchecks: r.subchecks || [], ...(r.details ? { details: r.details } : {}), ...(r.reason ? { reason: r.reason } : {}) };
  } catch (e) {
    return {
      id, name, status: 'FAIL', durationMs: Date.now() - t0,
      reason: `Unhandled error in check ${id}: ${e?.message || String(e)}`,
      subchecks: [{ id: `check-${id}-exception`, status: 'FAIL', detail: String(e?.stack || e).slice(0, 1200) }]
    };
  }
}

export async function runF(opts, { log = (m) => console.log(m) } = {}) {
  const repoRoot = opts.repoRoot || SCRIPT_REPO_ROOT;
  let plan = {};
  try { plan = JSON.parse(fs.readFileSync(path.join(repoRoot, 'plan.config.json'), 'utf8')); } catch { /* defaults */ }
  const payTo = opts.expectPayto || plan.pay_to || PROD_PAY_TO;
  const priceUnits = String(opts.expectUnits || PROD_PRICE_UNITS);
  const asset = plan.asset || USDC_BASE;
  const payToLabel = plan.pay_to_label || 'osoartist.eth';
  const chainId = Number(plan.chain_id || CHAIN_ID_BASE);

  const results = [];
  const canaries = { slugs: [], hex: [], tokens: [] };
  const extraLogTokens = [];
  const artDir = '/tmp/l5-qa/artifacts';
  fs.mkdirSync(artDir, { recursive: true });

  // Shared local-harness resources (all closed in finally).
  let stageDir = null;
  let anvil = null;
  let mock = null;
  let mainWorker = null;
  let balanceSlot = null;
  let logWindowStart = 0;
  let pausedWindowLines = [];
  let buildResults = [];
  let baseUrl = opts.base;
  let remoteBootError = null;

  const pushOrReplace = (checkObj) => {
    const idx = results.findIndex((r) => r.id === checkObj.id);
    if (idx >= 0) results[idx] = checkObj;
    else results.push(checkObj);
  };

  const check1Health = () => timedCheck(1, `GET /health served pins (${baseUrl})`, async () => {
    const r = await fetchHttp(`${baseUrl}/health`, { timeoutMs: 20000 });
    const j = r.json || {};
    const payOk = String(j.pay_to || '').toLowerCase() === payTo.toLowerCase();
    const unitsOk = String(j.price_units || '') === priceUnits;
    const periodOk = j.period === 'once';
    const pausedTypeOk = typeof j.paused === 'boolean';
    const ok = r.status === 200 && j.ok === true && payOk && unitsOk && periodOk && pausedTypeOk;
    const subchecks = [
      { id: 'health-200-ok', status: r.status === 200 && j.ok === true ? 'PASS' : 'FAIL', detail: `GET /health → HTTP ${r.status}, ok=${j.ok}` },
      { id: 'health-pay-to', status: payOk ? 'PASS' : 'FAIL', detail: `served pay_to=${j.pay_to} (expected ${payTo})` },
      { id: 'health-price-units', status: unitsOk ? 'PASS' : 'FAIL', detail: `served price_units=${JSON.stringify(j.price_units)} (expected ${JSON.stringify(priceUnits)})` },
      { id: 'health-period-once', status: periodOk && pausedTypeOk ? 'PASS' : 'FAIL', detail: `period=${JSON.stringify(j.period)} (expected "once"), paused=${JSON.stringify(j.paused)} (expected boolean), chain_id=${j.chain_id}, born_count=${j.born_count}` }
    ];
    return { status: ok ? 'PASS' : 'FAIL', subchecks, details: { served: j } };
  });

  try {
    if (opts.localHarness) {
      log('[run-f] Mode: --local-harness — staging repo copy in /tmp (worktree stays clean), booting anvil Base fork + mock facilitator + wrangler dev...');
      stageDir = stageWorkerWorkspace(repoRoot);
      fs.mkdirSync(path.join(stageDir, 'public'), { recursive: true });
      buildResults = buildAssetsInStage(stageDir);
      for (const b of buildResults) log(`[run-f] build ${b.script}: ${b.ran ? (b.ok ? 'OK' : 'FAIL') : 'not present yet'} ${b.detail}`);

      anvil = await startAnvil({ port: opts.anvilPort, forkUrl: opts.forkUrl });
      log(`[run-f] anvil ready at ${anvil.url} (Base fork chainId 8453)`);
      try {
        balanceSlot = await discoverUsdcBalanceSlot({ rpcUrl: anvil.url, usdc: asset });
        log(`[run-f] discovered USDC balance mapping slot dynamically on fork: ${balanceSlot}`);
      } catch (e) {
        log(`[run-f] USDC slot probe error (will try whale funding fallback): ${e?.message || e}`);
      }

      mock = await createMockFacilitator({ anvilRpcUrl: anvil.url, usdc: asset, chainId, payTo, priceUnits, port: opts.mockPort });
      log(`[run-f] mock facilitator listening at ${mock.url} (real on-chain EIP-3009 settle on fork)`);

      mainWorker = await startWranglerDev({
        stageDir,
        repoRoot: stageDir,
        port: opts.port,
        vars: {
          ALLOW_LOCAL_FACILITATOR: '1',
          PAYAI_URL: mock.url,
          BASE_RPC: anvil.url
        },
        label: 'main-8805'
      });
      baseUrl = mainWorker.url;
      log(`[run-f] local wrangler dev ready at ${baseUrl}`);
    }

    // 1. /health pins (always first).
    pushOrReplace(await check1Health());
    if (opts.localHarness && mainWorker) logWindowStart = mainWorker.markLogWindow();

    // 2. Pin refusals.
    pushOrReplace(await timedCheck(2, opts.localHarness ? 'Pin refusals on POST /api/birth before facilitator /settle' : 'Pin refusals on POST /api/birth (remote-safe subset)', async () => {
      const r = await check2PinRefusals({ baseUrl, payTo, asset, priceUnits, chainId, mock: opts.localHarness ? mock : null, localOnly: opts.localHarness, payerKey: null });
      if (r.canaries) {
        canaries.slugs.push(...(r.canaries.slugs || []));
        canaries.hex.push(...(r.canaries.hex || []));
        extraLogTokens.push(...(r.canaries.pubs || []));
      }
      return { status: computeCheckStatus(r.subchecks, r.requiredIds), subchecks: r.subchecks };
    }));

    // 8 (run before agent-door/3 so UI is early too? Keep result order canonical via pushOrReplace + sort at end).
    // Agent-door journey gives us an already-born QA slug for remote Check 3's partial slug pre-check.
    log('[run-f] Running agent-door rungs A/B/C(402)/takedown journey...');
    const adRes = await runAgentDoorJourney({
      baseUrl,
      expectedPayTo: payTo,
      expectedUnits: priceUnits,
      expectedAsset: asset,
      allowTakedown: !opts.noTakedown,
      runRungABrowser: !opts.skipBrowsers,
      browserKind: 'chromium'
    });
    if (Array.isArray(adRes.logCanaries)) extraLogTokens.push(...adRes.logCanaries);
    if (adRes.summary?.createdSlugs) canaries.slugs.push(...adRes.summary.createdSlugs);
    const { logCanaries: _lc, ...adSummaryClean } = adRes.summary || {};
    void _lc;
    const adStatus = adRes.subchecks.some((s) => s.status === 'FAIL') ? 'FAIL' : adRes.subchecks.some((s) => s.status === 'SKIPPED') ? 'SKIPPED' : 'PASS';
    pushOrReplace({ id: 'agent-door', name: 'Agent door rungs A/B + paid 402 pins + mirrors + takedown of own QA family', status: adStatus, subchecks: adRes.subchecks, details: adSummaryClean });
    const bornSlugForCheck3 = adRes.summary?.takenDownSlugs?.length ? null : (adRes.summary?.createdSlugs?.[0] || null);
    // For remote Check 3 pre-check we want an existing born family still born; if taken down it's blocked (409 slug_taken either way per slugState 'taken-down' → 'blocked'? §4c says 'blocked' for taken-down! So use a fresh free family without takedown or check 409 slug_taken on a taken-down slug separately).
    let remoteExistingBornSlug = bornSlugForCheck3;
    if (!opts.localHarness && !remoteExistingBornSlug && !opts.noTakedown) {
      // All test families were taken down — skip partial remote slug-taken check (already covered by 409 blocked test if desired).
      remoteExistingBornSlug = null;
    }

    // 3. Replay + slug pre-settle guard + facilitator fault injection.
    pushOrReplace(await timedCheck(3, 'Replay (authorization / tx hash / same slug) & on-chain ground truth', async () => {
      const r = await check3ReplayAndSlug({
        baseUrl, anvilRpcUrl: anvil?.url || null, usdc: asset, asset, payTo, priceUnits, chainId,
        mock, balanceSlot, localOnly: opts.localHarness, existingBornSlug: remoteExistingBornSlug, canaries
      });
      return { status: computeCheckStatus(r.subchecks, r.requiredIds), subchecks: r.subchecks };
    }));

    // 4. Unfunded throwaway key EIP-3009 from real Chromium + WebKit.
    pushOrReplace(await timedCheck(4, 'Unfunded throwaway EIP-3009 key in real Chromium + WebKit → plain message, never "Load failed"', async () => {
      if (opts.skipBrowsers) return { status: 'SKIPPED', subchecks: [{ id: 'unfunded-browsers', status: 'SKIPPED', detail: '--skip-browsers passed' }] };
      if (!opts.localHarness && !opts.allowRemoteUnfunded) {
        return {
          status: 'SKIPPED',
          subchecks: [{ id: 'unfunded-remote-optin', status: 'SKIPPED', detail: 'Runs automatically in --local-harness. On remote --base skipped by default (INTERFACES §11: only pin-refusals & free/read routes on remote); pass --allow-remote-unfunded on rehearsal to run the 0-USDC throwaway key test.' }]
        };
      }
      const sub = [];
      const requiredIds = [];
      const sBefore = mock ? mock.stats.settleCount : 0;
      for (const kind of opts.noWebkit ? ['chromium'] : ['chromium', 'webkit']) {
        log(`[run-f] Unfunded EIP-3009 flow in ${kind}...`);
        const r = await runUnfundedEip3009Flow({
          baseUrl,
          kind,
          mobile: true,
          localAnvilRpcUrl: anvil?.url || null,
          publicBaseRpcUrl: 'https://mainnet.base.org',
          payTo, asset, priceUnits, chainId
        });
        sub.push(...r.subchecks);
        requiredIds.push(`${kind}-reach-step2`, `${kind}-typed-data-pins`, `${kind}-plain-insufficient-message`, `${kind}-never-load-failed`, `${kind}-no-pageerrors`);
        if (!opts.noWebkit) requiredIds.push(`${kind}-presign-before-pay`, `${kind}-values-not-in-wallet-links`);
      }
      if (opts.noWebkit) sub.push({ id: 'webkit-unfunded', status: 'SKIPPED', detail: '--no-webkit passed' });
      if (mock) {
        const zeroSettle = mock.stats.settleCount === sBefore;
        sub.push({ id: 'unfunded-zero-settle-calls', status: zeroSettle ? 'PASS' : 'FAIL', detail: `Facilitator /settle calls during unfunded flows: delta=${mock.stats.settleCount - sBefore} (must be 0 — unfunded signature must fail at /verify, never reach /settle)` });
        requiredIds.push('unfunded-zero-settle-calls');
      }
      return { status: computeCheckStatus(sub, requiredIds), subchecks: sub };
    }));

    // 5. Plain transfer on anvil fork + reverted tx + tx-hash replay.
    if (opts.localHarness) {
      pushOrReplace(await timedCheck(5, 'Plain USDC transfer on anvil Base fork (real Transfer log, reverted tx refused, tx replay refused)', async () => {
        const r = await check5PlainTransfer({ baseUrl, anvilRpcUrl: anvil.url, usdc: asset, payTo, priceUnits, chainId, balanceSlot, canaries });
        return { status: computeCheckStatus(r.subchecks, r.requiredIds), subchecks: r.subchecks };
      }));
    } else {
      pushOrReplace({
        id: 5, name: 'Plain USDC transfer on anvil Base fork', status: 'SKIPPED',
        reason: 'Requires --local-harness (anvil Base fork at 127.0.0.1)',
        subchecks: [{ id: 'plain-anvil', status: 'SKIPPED', detail: 'Run with --local-harness for real fork plain-transfer, reverted-tx, and tx-hash-replay checks' }]
      });
    }

    // 6. Kill switch FAMILY_PAUSED + free path still builds zip + off → back.
    if (opts.localHarness) {
      pushOrReplace(await timedCheck(6, 'Kill switch FAMILY_PAUSED=1 (births resting, free zip works, off → back)', async () => {
        const r = await check6KillSwitch({
          baseUrl, stageDir, repoRoot: stageDir, anvilRpcUrl: anvil.url, mock,
          killPort: opts.killPort, skipBrowsers: opts.skipBrowsers, payTo, priceUnits, canaries
        });
        pausedWindowLines = r.pausedWindowLines || [];
        return { status: computeCheckStatus(r.subchecks, r.requiredIds), subchecks: r.subchecks };
      }));
    } else {
      pushOrReplace(await timedCheck(6, 'Kill switch FAMILY_PAUSED (server env — requires local harness; free browser zip runs here)', async () => {
        const sub = [{ id: 'kill-switch-env', status: 'SKIPPED', detail: 'FAMILY_PAUSED env toggle cannot be changed on remote URL without redeploy (conductor owns deploys) — run --local-harness' }];
        const req = ['kill-switch-env'];
        if (!opts.skipBrowsers) {
          try {
            const f = await runFreeZipFlow({ baseUrl, kind: 'chromium', label: 'remote-free-zip' });
            sub.push(...f.subchecks);
            req.push('remote-free-zip-zip-pk-nonempty', 'remote-free-zip-saved-check-gate', 'remote-free-zip-owner-key-separate');
          } catch (e) {
            sub.push({ id: 'remote-free-zip-zip-pk-nonempty', status: 'FAIL', detail: `Remote free zip threw: ${e?.message || String(e)}` });
          }
        }
        return { status: computeCheckStatus(sub, req), subchecks: sub };
      }));
    }

    // 7. Worker logs: no addresses, signatures, nonces, IPs, slugs/tokens in Worker console lines (steps 2–6 window).
    if (opts.localHarness && mainWorker) {
      pushOrReplace(await timedCheck(7, 'Worker stdout/stderr logs clean (no addresses, signatures, nonces, IPs, slugs or claim tokens)', async () => {
        const allCanaries = [...canaries.slugs, ...extraLogTokens].filter(Boolean);
        const mainScan = evaluateLogLines(mainWorker.entries, {
          windowStart: logWindowStart,
          windowEnd: mainWorker.entries.length,
          canaries: allCanaries,
          hexCanaries: canaries.hex
        });
        const pausedScan = pausedWindowLines.length ? evaluateLogLines(pausedWindowLines, { canaries: allCanaries, hexCanaries: canaries.hex }) : { ok: true, scannedLines: 0, leakCount: 0, leaks: [] };
        // Save full captured logs to /tmp only (never repo, never JSON report) for post-mortem debugging.
        try {
          fs.writeFileSync(path.join(artDir, 'last-worker-main.log'), mainWorker.lines.join('\n'));
          if (pausedWindowLines.length) fs.writeFileSync(path.join(artDir, 'last-worker-paused.log'), pausedWindowLines.join('\n'));
        } catch { /* non-fatal */ }
        const sub = [
          { id: 'main-worker-logs-clean', status: mainScan.ok ? 'PASS' : 'FAIL', detail: mainScan.ok ? `Scanned ${mainScan.scannedLines} runtime log lines (${mainScan.workerRouteLogs} Worker {route,ok,reason} console logs, ${mainScan.wranglerCliLines} wrangler CLI request lines): 0 address/signature/nonce/IP/slug/token leaks` : `${mainScan.leakCount} log leak(s): ${mainScan.leaks.map((l) => `${l.source}:${l.kind}@${l.lineIndex}`).join(', ')} — see ${artDir}/last-worker-main.log` },
          { id: 'paused-worker-logs-clean', status: pausedScan.ok ? 'PASS' : 'FAIL', detail: pausedScan.ok ? `Scanned ${pausedScan.scannedLines} paused-worker runtime log lines: 0 leaks` : `${pausedScan.leakCount} paused-worker log leak(s): ${pausedScan.leaks.map((l) => `${l.source}:${l.kind}`).join(', ')}` }
        ];
        return { status: computeCheckStatus(sub, ['main-worker-logs-clean', 'paused-worker-logs-clean']), subchecks: sub };
      }));
    } else {
      pushOrReplace({ id: 7, name: 'Worker logs contain no address/IP/signature', status: 'SKIPPED', reason: 'Requires local wrangler process log capture', subchecks: [{ id: 'logs-local', status: 'SKIPPED', detail: 'Run --local-harness to scan captured Worker stdout/stderr (conductor also checks wrangler tail on rehearsal)' }] });
    }

    // 8. Page pre-sign disclosure + no covered text + ≥44px + EN/ไทย + zero pageerrors.
    pushOrReplace(await timedCheck(8, 'Page pre-sign disclosure + layout/no-covered-text + EN/ไทย + buttons ≥44px', async () => {
      const r = await runUiAudit({ baseUrl, skipBrowsers: opts.skipBrowsers, includeWebkit: !opts.noWebkit, payTo, payToLabel, asset, priceUnits });
      if (opts.skipBrowsers) return { status: 'SKIPPED', subchecks: r.subchecks };
      const req = ['chromium-iphone14-new-step2-presign', 'chromium-iphone14-home-lang-toggle', 'chromium-iphone14-new-step1-layout', 'chromium-desktop-new-step2-presign'];
      if (!opts.noWebkit) req.push('webkit-iphone14-new-step2-presign', 'webkit-iphone14-home-lang-toggle');
      // Any subcheck that did run and PASS is also required to have passed (already checked by computeCheckStatus for FAIL); ensure no unexpected skipped core UI subchecks pass silently.
      return { status: computeCheckStatus(r.subchecks, req), subchecks: r.subchecks, details: { profiles: r.profiles } };
    }));

    // Peer & seal extra suite (remote-safe: read-only GETs + bad-sig refusals + cleanup takedown of own family).
    log('[run-f] Running peer & seal signature checks...');
    const psRes = await runPeerAndSealChecks({ baseUrl, allowFamilyWrite: true });
    if (psRes.summary?.createdSlugs) canaries.slugs.push(...psRes.summary.createdSlugs);
    const psStatus = psRes.subchecks.some((s) => s.status === 'FAIL') ? 'FAIL' : psRes.subchecks.some((s) => s.status === 'SKIPPED') ? 'SKIPPED' : 'PASS';
    pushOrReplace({ id: 'peer-seal', name: 'Peer read-only quote/cashout safety + seal signature/owner refusals', status: psStatus, subchecks: psRes.subchecks, details: psRes.summary });

    // 9. PAʻA sign-off file.
    pushOrReplace(await timedCheck(9, 'PAʻA sign-off file (GO present, not NO-GO)', async () => {
      if (opts.skipPaa) {
        return { status: 'SKIPPED', reason: '--skip-paa flag passed (dev run bypass — never counts as PASS)', subchecks: [{ id: 'paa-skip', status: 'SKIPPED', detail: '--skip-paa passed' }] };
      }
      const r = checkPaaSignoff({ paaFile: opts.checkPaaFile, paaDir: opts.paaDir, searchDirs: ['/shared/hack-2026-12-26/receipts', path.join(repoRoot, 'receipts')] });
      return { status: r.status, reason: r.reason, subchecks: [{ id: 'paa-file-go', status: r.status, detail: r.reason }], details: { file: r.file, hasGo: r.hasGo, hasNoGo: r.hasNoGo } };
    }));

    // 10. Rollback commands file.
    pushOrReplace(await timedCheck(10, 'Rollback commands written in receipts/ROLLBACK.md', async () => {
      if (opts.skipPaa) {
        return { status: 'SKIPPED', reason: '--skip-paa flag passed (bypasses #9 and #10 for dev runs)', subchecks: [{ id: 'rollback-skip', status: 'SKIPPED', detail: '--skip-paa passed' }] };
      }
      const dirs = ['/shared/hack-2026-12-26/receipts', path.join(repoRoot, 'receipts'), ...(opts.paaDir ? [opts.paaDir] : [])];
      const r = checkRollbackFile({ rollbackFile: opts.rollbackFile, searchDirs: dirs, repoRoot });
      return { status: r.status, reason: r.reason, subchecks: [{ id: 'rollback-file', status: r.status, detail: r.reason }], details: { file: r.file, bytes: r.bytes, mentionsPreviousVersion: r.mentionsPreviousVersion, preview: r.preview } };
    }));
  } catch (e) {
    remoteBootError = e?.message || String(e);
    pushOrReplace({
      id: 'harness-boot', name: 'Local harness / runner boot', status: 'FAIL',
      reason: `Runner failed before completing checks: ${remoteBootError}`,
      subchecks: [{ id: 'boot-error', status: 'FAIL', detail: `${remoteBootError}\n${e?.stack || ''}`.slice(0, 1500) }]
    });
  } finally {
    // Always clean up every process group and mock HTTP server, even on errors.
    log('[run-f] Cleaning up local processes (if any)...');
    const cleanups = [];
    if (mainWorker) cleanups.push(mainWorker.close().catch(() => {}));
    if (mock) cleanups.push(mock.close().catch(() => {}));
    if (anvil) cleanups.push(anvil.close().catch(() => {}));
    await Promise.all(cleanups);
    if (stageDir && !opts.keepTmp) {
      try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    if (mainWorker && !opts.keepTmp && mainWorker.persistTo) {
      try { fs.rmSync(mainWorker.persistTo, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }

  results.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  const summaryObj = summarizeResults(results);
  const summaryText = formatSummary(results, { localHarness: opts.localHarness, skipPaa: opts.skipPaa });

  // Exit code: non-zero on any FAIL; non-zero when NOT --skip-paa and #9 or #10 did not PASS (release mode).
  const f9 = results.find((r) => r.id === 9);
  const f10 = results.find((r) => r.id === 10);
  let exitCode = 0;
  if (summaryObj.fail > 0) exitCode = 1;
  else if (!opts.skipPaa && (f9?.status !== 'PASS' || f10?.status !== 'PASS')) exitCode = 1;

  const report = {
    ran_at_utc: new Date().toISOString(),
    mode: opts.localHarness ? 'local-harness' : 'remote-base',
    target: baseUrl,
    remoteBase: opts.base,
    payToExpected: payTo,
    priceUnitsExpected: priceUnits,
    skipPaa: Boolean(opts.skipPaa),
    exitCode,
    releaseReady: summaryObj.releaseReady,
    summary: summaryObj,
    build: buildResults,
    checks: results,
    summaryText
  };
  try {
    fs.mkdirSync(path.dirname(opts.out), { recursive: true });
    fs.writeFileSync(opts.out, JSON.stringify(report, null, 2));
  } catch (e) {
    log(`[run-f] WARNING could not write JSON report to ${opts.out}: ${e?.message || e}`);
  }
  return { results, summary: summaryObj, summaryText, exitCode, report };
}

export async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    console.error(`Argument error: ${e?.message || e}\n\n${HELP_TEXT}`);
    process.exitCode = 2;
    return null;
  }
  if (opts.help) {
    console.log(HELP_TEXT);
    process.exitCode = 0;
    return { help: true };
  }
  if (opts.unknown.length) {
    console.error(`Unknown arguments: ${opts.unknown.join(', ')}\n\n${HELP_TEXT}`);
    process.exitCode = 2;
    return null;
  }
  const out = await runF(opts);
  console.log('\n' + out.summaryText + '\n');
  console.log(`JSON report: ${opts.out}`);
  process.exitCode = out.exitCode;
  return out;
}

if (isDirectRun(import.meta.url)) {
  main().catch((e) => {
    console.error('run-f fatal error:', e?.stack || e);
    process.exitCode = 1;
  });
}
