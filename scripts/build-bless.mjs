// SPDX-License-Identifier: GPL-3.0-or-later
// Build browser IIFE bundle public/assets/bless-app.js from src/client/bless-app.mjs.
// Pure browser DOM/fetch + window.OWH global — zero node: builtins or imports.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadEsbuild() {
  const candidates = [
    join(ROOT, 'package.json'),
    '/shared/hack-2026-12-26/repo/package.json',
    join(process.cwd(), 'package.json')
  ];
  for (const base of candidates) {
    try {
      const require = createRequire(base);
      return require('esbuild');
    } catch {
      // try next resolution anchor
    }
  }
  return null;
}

export async function buildBless(options = {}) {
  const esbuild = loadEsbuild() || (await import('esbuild'));
  const entryPoints = [join(ROOT, 'src/client/bless-app.mjs')];
  const outfile = options.outfile || join(ROOT, 'public/assets/bless-app.js');
  mkdirSync(dirname(outfile), { recursive: true });
  await esbuild.build({
    entryPoints,
    outfile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    minify: true,
    legalComments: 'none',
    banner: {
      js: '// SPDX-License-Identifier: GPL-3.0-or-later\n// Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)'
    },
    logLevel: 'warning'
  });
  const builtText = readFileSync(outfile, 'utf8');
  if (/\bnode:[a-z_]+\b/.test(builtText) || /require\(\s*["']fs["']\s*\)/.test(builtText)) {
    throw new Error('bless bundle unexpectedly contains node builtin references');
  }
  return { outfile, bytes: statSync(outfile).size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildBless()
    .then(({ outfile, bytes }) => {
      process.stdout.write(`bless-app built: ${outfile} (${bytes} bytes)\n`);
    })
    .catch((err) => {
      process.stderr.write(`bless-app build failed: ${(err && err.message) || String(err)}\n`);
      process.exitCode = 1;
    });
}
