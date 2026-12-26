// SPDX-License-Identifier: GPL-3.0-or-later
// Build the browser ESM bundle public/assets/peps-app.js from src/client/peps-app.mjs.
// Pure browser bundle: packages/peps/{rules,diary,samples}.mjs use only WebCrypto + JS — no node: builtins.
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
    } catch {
      // try next resolution anchor
    }
  }
  return null;
}

export async function buildPeps() {
  const esbuild = loadEsbuild() || (await import('esbuild'));
  const entryPoints = [join(ROOT, 'src/client/peps-app.mjs')];
  const outfile = join(ROOT, 'public/assets/peps-app.js');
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
    banner: { js: '// SPDX-License-Identifier: GPL-3.0-or-later' },
    logLevel: 'warning',
  });
  return { outfile, bytes: statSync(outfile).size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildPeps()
    .then(({ outfile, bytes }) => {
      process.stdout.write(`peps-app built: ${outfile} (${bytes} bytes)\n`);
    })
    .catch((err) => {
      process.stderr.write(`peps-app build failed: ${(err && err.message) || String(err)}\n`);
      process.exitCode = 1;
    });
}
