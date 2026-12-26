// SPDX-License-Identifier: GPL-3.0-or-later
// Build the browser ESM bundle public/assets/kit-glue.js from src/client/kit-glue.mjs (pure browser bundle — no node: builtins).
import { createRequire } from 'node:module';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadEsbuild() {
  const candidates = [
    join(ROOT, 'package.json'),
    '/shared/hack-2026-12-26/repo/package.json',
    join(process.cwd(), 'package.json'),
  ];
  for (const base of candidates) {
    try {
      const require = createRequire(base);
      return require('esbuild');
    } catch { /* try next resolution anchor */ }
  }
  // Last resort: normal bare specifier resolution from this script.
  return null;
}

export async function buildKitGlue() {
  const esbuild = loadEsbuild() || await import('esbuild');
  const entryPoints = [join(ROOT, 'src/client/kit-glue.mjs')];
  const outfile = join(ROOT, 'public/assets/kit-glue.js');
  mkdirSync(dirname(outfile), { recursive: true });
  await esbuild.build({
    entryPoints,
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
  });
  return { outfile, bytes: statSync(outfile).size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildKitGlue()
    .then(({ outfile, bytes }) => {
      process.stdout.write(`kit-glue built: ${outfile} (${bytes} bytes)\n`);
    })
    .catch((err) => {
      process.stderr.write(`kit-glue build failed: ${(err && err.message) || String(err)}\n`);
      process.exitCode = 1;
    });
}
