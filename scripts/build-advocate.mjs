// SPDX-License-Identifier: GPL-3.0-or-later
// Build the browser IIFE bundle public/assets/advocate-app.js from src/client/advocate-app.mjs.
// Pure browser bundle: packages/advocate/{brief,samples}.mjs + kleros-escrow pure modules + viem
// encodeFunctionData tree-shake for browser; SHA-256 uses global WebCrypto (zero node:* builtins).
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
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

export async function buildAdvocate({ outfile: customOutfile } = {}) {
  const esbuild = loadEsbuild() || (await import('esbuild'));
  const entryPoints = [join(ROOT, 'src/client/advocate-app.mjs')];
  const outfile = customOutfile ? resolve(customOutfile) : join(ROOT, 'public/assets/advocate-app.js');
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
    banner: { js: '// SPDX-License-Identifier: GPL-3.0-or-later' },
    logLevel: 'warning',
  });

  const code = readFileSync(outfile, 'utf8');
  if (/from\s*["']node:|require\s*\(\s*["']node:|node:crypto|node:fs/.test(code)) {
    throw new Error('advocate bundle contains forbidden node: builtin reference');
  }

  return { outfile, bytes: statSync(outfile).size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildAdvocate()
    .then(({ outfile, bytes }) => {
      process.stdout.write(`advocate-app built: ${outfile} (${bytes} bytes)\n`);
    })
    .catch((err) => {
      process.stderr.write(`advocate-app build failed: ${(err && err.message) || String(err)}\n`);
      process.exitCode = 1;
    });
}
