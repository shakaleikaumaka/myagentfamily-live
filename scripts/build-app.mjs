// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the browser shell bundle (public/assets/app.js) and publishes i18n JSON into public/i18n/.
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
  entryPoints: [path.join(ROOT, 'src/client/app.mjs')],
  outfile: path.join(ROOT, 'public/assets/app.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: false,
  // kit-glue.js is L3's separately built ESM bundle loaded only at runtime (dynamic import).
  external: ['/assets/kit-glue.js', '*/assets/kit-glue.js'],
  banner: {
    js: '// SPDX-License-Identifier: GPL-3.0-or-later\n// Generated from src/client/app.mjs by scripts/build-app.mjs — do not edit by hand.'
  }
});

mkdirSync(path.join(ROOT, 'public/i18n'), { recursive: true });
for (const lang of ['en', 'zh', 'th']) {
  copyFileSync(path.join(ROOT, 'i18n', `${lang}.json`), path.join(ROOT, 'public/i18n', `${lang}.json`));
}

console.log('build-app: wrote public/assets/app.js and public/i18n/{en,zh,th}.json');
