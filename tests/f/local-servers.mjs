// SPDX-License-Identifier: GPL-3.0-or-later
// Local anvil + wrangler dev process lifecycle and throwaway staging directory helpers.
// Never touches remote Cloudflare (always `wrangler dev --local`), never deploys, never leaves orphan processes.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import readline from 'node:readline';
import {
  ANVIL_BIN, CHAIN_ID_BASE, USDC_BASE, rpcCall, usdcBalanceOf, resolveFreePort,
  killProcessTree, killProcessTreeSync, fetchHttp, makeTempDir
} from '../qa-lib.mjs';

const activeChildren = new Set();
let exitHookInstalled = false;
const cleanupHooks = new Set();

function installExitHook() {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  const killAllSync = () => {
    for (const fn of cleanupHooks) { try { fn(); } catch { /* ignore */ } }
    for (const child of activeChildren) killProcessTreeSync(child);
    activeChildren.clear();
  };
  process.once('exit', killAllSync);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, () => {
      killAllSync();
      process.exit(sig === 'SIGINT' ? 130 : 143);
    });
  }
}

export function registerSyncCleanup(fn) {
  installExitHook();
  cleanupHooks.add(fn);
  return () => cleanupHooks.delete(fn);
}

export function trackChild(child) {
  installExitHook();
  activeChildren.add(child);
  child.once('exit', () => activeChildren.delete(child));
}

function copyDirFiltered(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.cpSync(src, dest, {
    recursive: true,
    filter: (s) => {
      const base = path.basename(s);
      if (base === 'node_modules' || base === '.git' || base === '.wrangler' || base === '.DS_Store') return false;
      return true;
    }
  });
}

// Copies repo inputs into a temp dir so build scripts and wrangler dev NEVER write to the git worktree.
export function stageWorkerWorkspace(repoRoot, { stageDir = null } = {}) {
  const dir = stageDir || makeTempDir('l5-qa-stage-');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const sub of ['src', 'public', 'i18n', 'scripts', 'packages']) {
    copyDirFiltered(path.join(repoRoot, sub), path.join(dir, sub));
  }
  for (const file of ['plan.config.json', 'package.json', 'wrangler.jsonc', 'wrangler.rehearsal.jsonc']) {
    const p = path.join(repoRoot, file);
    if (fs.existsSync(p)) fs.copyFileSync(p, path.join(dir, file));
  }
  fs.symlinkSync(path.join(repoRoot, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

export function buildAssetsInStage(stageDir) {
  const results = [];
  for (const rel of ['scripts/build-app.mjs', 'scripts/build-kit-glue.mjs']) {
    const full = path.join(stageDir, rel);
    if (!fs.existsSync(full)) {
      results.push({ script: rel, ran: false, ok: null, detail: 'script not present yet (lane has not merged)' });
      continue;
    }
    const r = spawnSync(process.execPath, [full], {
      cwd: stageDir,
      encoding: 'utf8',
      timeout: 120000,
      env: { ...process.env, CI: '1' }
    });
    results.push({
      script: rel,
      ran: true,
      ok: r.status === 0,
      status: r.status,
      stdoutTail: String(r.stdout || '').slice(-1200),
      stderrTail: String(r.stderr || '').slice(-1200),
      detail: r.status === 0 ? 'build ok' : `exit ${r.status}: ${String(r.stderr || r.stdout || '').slice(-300)}`
    });
  }
  return results;
}

export async function startAnvil({ port = 8545, forkUrl = 'https://mainnet.base.org', anvilBin = ANVIL_BIN, usdc = USDC_BASE, timeoutMs = 90000 } = {}) {
  const { port: p, usedFallback, preferred } = await resolveFreePort(port);
  const args = ['--fork-url', forkUrl, '--port', String(p), '--host', '127.0.0.1', '--silent', '--no-rate-limit'];
  const child = spawn(anvilBin, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  trackChild(child);
  const lines = [];
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    readline.createInterface({ input: stream }).on('line', (l) => {
      lines.push(l);
      if (lines.length > 200) lines.shift();
    });
  }
  const url = `http://127.0.0.1:${p}`;
  let exited = null;
  child.once('exit', (code, signal) => { exited = { code, signal }; });
  const start = Date.now();
  let up = false;
  while (Date.now() - start < timeoutMs) {
    if (exited) throw new Error(`anvil exited early (code=${exited.code} signal=${exited.signal}): ${lines.slice(-20).join('\n')}`);
    try {
      const cid = await rpcCall(url, 'eth_chainId', [], { timeoutMs: 4000 });
      if (parseInt(cid, 16) === CHAIN_ID_BASE) { up = true; break; }
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  if (!up) {
    await killProcessTree(child);
    throw new Error(`anvil did not become ready on ${url} within ${timeoutMs}ms: ${lines.slice(-20).join('\n')}`);
  }
  // Pre-fetch USDC bytecode so first calls in tests don't pay cold fork cost.
  try { await usdcBalanceOf(url, usdc, '0x25965899f4600b3AA5362ee4f34be95E5E62c934', rpcCall); } catch { /* non-fatal */ }
  return {
    child,
    port: p,
    url,
    usedFallbackPort: usedFallback,
    preferredPort: preferred,
    getLogTail: () => lines.slice(-40),
    async close() { await killProcessTree(child); }
  };
}

export async function startWranglerDev({
  stageDir,
  repoRoot,
  port = 8805,
  vars = {},
  extraArgs = [],
  persistTo = null,
  configName = 'wrangler.jsonc',
  timeoutMs = 90000,
  label = 'main'
}) {
  const { port: p, usedFallback, preferred } = await resolveFreePort(port);
  const persist = persistTo || makeTempDir(`l5-qa-persist-${label}-`);
  fs.mkdirSync(persist, { recursive: true });
  const wranglerJs = path.join(stageDir, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const args = [
    wranglerJs, 'dev',
    '--config', path.join(stageDir, configName),
    '--local', '--ip', '127.0.0.1', '--port', String(p), '--compatibility-date', '2026-10-02',
    '--persist-to', persist
  ];
  if (!Object.prototype.hasOwnProperty.call(vars, 'ENABLE_PLAIN_TRANSFER')) {
    args.push('--var', 'ENABLE_PLAIN_TRANSFER:1'); // LOCAL anvil fork harness only — never in wrangler*.jsonc
  }
  for (const [k, v] of Object.entries(vars)) args.push('--var', `${k}:${v}`);
  if (extraArgs.length) args.push(...extraArgs);
  const child = spawn(process.execPath, args, {
    cwd: stageDir,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CI: '1', NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false' }
  });
  trackChild(child);
  const entries = [];
  const lineList = [];
  for (const [streamName, stream] of [['stdout', child.stdout], ['stderr', child.stderr]]) {
    if (!stream) continue;
    readline.createInterface({ input: stream }).on('line', (text) => {
      entries.push({ t: Date.now(), stream: streamName, text });
      lineList.push(text);
    });
  }
  let exited = null;
  child.once('exit', (code, signal) => { exited = { code, signal }; });
  const url = `http://127.0.0.1:${p}`;
  const start = Date.now();
  let up = false;
  let lastStatus = 0;
  while (Date.now() - start < timeoutMs) {
    if (exited) {
      const tail = lineList.slice(-50).join('\n');
      throw new Error(`wrangler dev (${label}) exited early (code=${exited.code} signal=${exited.signal}):\n${tail}`);
    }
    const r = await fetchHttp(`${url}/health`, { timeoutMs: 4000 });
    lastStatus = r.status;
    if (r.status > 0) { up = true; break; }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!up) {
    await killProcessTree(child);
    throw new Error(`wrangler dev (${label}) did not serve HTTP within ${timeoutMs}ms (last /health status ${lastStatus}):\n${lineList.slice(-50).join('\n')}`);
  }
  return {
    child,
    port: p,
    url,
    label,
    persistTo: persist,
    entries,
    lines: lineList,
    usedFallbackPort: usedFallback,
    preferredPort: preferred,
    markLogWindow() { return entries.length; },
    getLogTail(n = 40) { return lineList.slice(-n).join('\n'); },
    async close() { await killProcessTree(child, 4000); }
  };
}
