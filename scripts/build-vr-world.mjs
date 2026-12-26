// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the home-page live 3D fairy-tale world bundle (public/assets/vr-world.js, plain IIFE defer script).
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEsbuild() {
  try {
    return createRequire(import.meta.url)('esbuild');
  } catch {
    return createRequire('/shared/hack-2026-12-26/repo/package.json')('esbuild');
  }
}

const esbuild = loadEsbuild();

await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/client/vr-world.mjs')],
  outfile: path.join(ROOT, 'public/assets/vr-world.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  legalComments: 'eof',
  banner: {
    js: '// SPDX-License-Identifier: GPL-3.0-or-later\n// Generated from src/client/vr-world.mjs (includes Three.js r169, MIT) by scripts/build-vr-world.mjs — do not edit by hand.'
  }
});

mkdirSync(path.join(ROOT, 'public/assets/vr'), { recursive: true });
copyFileSync(path.join(ROOT, 'vendor/three/LICENSE'), path.join(ROOT, 'public/assets/vr/THREE-LICENSE.txt'));

console.log('build-vr-world: wrote public/assets/vr-world.js and public/assets/vr/THREE-LICENSE.txt');
