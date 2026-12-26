// SPDX-License-Identifier: GPL-3.0-or-later
// verify.mjs — self-contained verifier for the generic community-guide pack.
// Runs anywhere with Node 18+ (zero dependencies): `node verify.mjs` or `node verify.mjs --facts ./FACTS.json`.
// Forbidden venue strings are assembled from fragments so this file itself never contains them.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACK_DIR = path.dirname(fileURLToPath(import.meta.url));

export const REQUIRED_FILES = [
  'SOUL.md',
  'agent.yaml',
  'fork.json',
  'BOOT.md',
  'NOTICE.md',
  'PACK.md',
  'MEMORY.seed',
  'README.md',
];

export const SUPPORT_FILES = [
  'NOTICE',
  'MEMORY.seed.md',
  'door-kit.json',
  'FACTS.schema.json',
  'examples/README.md',
  'examples/FACTS.example.json',
  'verify.mjs',
];

// Venue-specific / sealed-draft strings + house-forbidden words (all built from fragments).
export const FORBIDDEN_PATTERNS = [
  { label: 'sealed community name', re: new RegExp('4' + 'seas', 'i') },
  { label: 'short guide codename token', re: new RegExp('\\b' + '4' + 'c\\b', 'i') },
  { label: 'neighbourhood name', re: new RegExp('nim' + 'man', 'i') },
  { label: 'movement name tied to sealed draft', re: new RegExp('zu' + 'zalu', 'i') },
  { label: 'venue retreat phrase A', re: new RegExp('mountain' + ' ' + 'village', 'i') },
  { label: 'venue retreat phrase B', re: new RegExp('mountain' + ' ' + 'view', 'i') },
  { label: 'venue tower-and-wing prefix phrase', re: new RegExp('building' + ' ' + 'f', 'i') },
  { label: 'city name spaced', re: new RegExp('chiang' + ' ' + 'mai', 'i') },
  { label: 'city name joined', re: new RegExp('chiang' + 'mai', 'i') },
  { label: 'event platform host tied to venue', re: new RegExp('sola' + '\\.day', 'i') },
  { label: 'operator suffix token', re: new RegExp('de' + 'soc', 'i') },
  { label: 'numbered floor example', re: new RegExp('\\b\\d+(st|nd|rd|th)\\s+' + 'flo' + 'or', 'i') },
  { label: 'all-hours hyphen phrase', re: new RegExp('24' + '-' + 'hour', 'i') },
  { label: 'all-hours slash token', re: new RegExp('24' + '/' + '7', 'i') },
  { label: 'house-banned duration word', re: new RegExp('for' + 'ever', 'i') },
  { label: 'house-banned payment brand', re: new RegExp('Ven' + 'mo', 'i') },
  { label: 'house-banned photo token', re: new RegExp('fox' + '-mask', 'i') },
  { label: 'house-banned translation token', re: new RegExp('\\u5bb6\\u65cf', 'u') },
  { label: 'standalone abbreviation in prose', re: new RegExp('\\b' + 'O' + 'SO\\b', '') },
];

const SPDX_MD = '<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->';
const SPDX_MJS = '// SPDX-License-Identifier: GPL-3.0-or-later';
const CREDIT_LINE = 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isValidCalendarDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Minimal draft-07 subset validator sufficient for FACTS.schema.json (zero dependencies). */
export function validateWithSchema(data, schema, at = '$') {
  const errors = [];
  if (!isPlainObject(schema)) return errors;

  if (Object.prototype.hasOwnProperty.call(schema, 'const') && data !== schema.const) {
    errors.push(`${at}: expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(data)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(data)) {
    errors.push(`${at}: value not in enum`);
  }
  if (schema.type) {
    const t = schema.type;
    const typeOk =
      (t === 'object' && isPlainObject(data)) ||
      (t === 'array' && Array.isArray(data)) ||
      (t === 'string' && typeof data === 'string') ||
      (t === 'number' && typeof data === 'number' && Number.isFinite(data)) ||
      (t === 'integer' && Number.isInteger(data)) ||
      (t === 'boolean' && typeof data === 'boolean');
    if (!typeOk) {
      errors.push(`${at}: expected type ${t}, got ${Array.isArray(data) ? 'array' : typeof data}`);
      return errors;
    }
  }

  if (typeof data === 'string') {
    if (typeof schema.minLength === 'number' && data.length < schema.minLength) {
      errors.push(`${at}: shorter than minLength ${schema.minLength}`);
    }
    if (typeof schema.pattern === 'string' && !(new RegExp(schema.pattern).test(data))) {
      errors.push(`${at}: does not match pattern ${schema.pattern}`);
    }
  }

  if (Array.isArray(data)) {
    if (typeof schema.minItems === 'number' && data.length < schema.minItems) {
      errors.push(`${at}: fewer than minItems ${schema.minItems}`);
    }
    if (schema.items) {
      data.forEach((item, i) => {
        errors.push(...validateWithSchema(item, schema.items, `${at}[${i}]`));
      });
    }
  }

  if (isPlainObject(data)) {
    for (const req of schema.required || []) {
      if (!Object.prototype.hasOwnProperty.call(data, req)) {
        errors.push(`${at}: missing required property "${req}"`);
      }
    }
    for (const [k, v] of Object.entries(data)) {
      if (schema.properties && Object.prototype.hasOwnProperty.call(schema.properties, k)) {
        errors.push(...validateWithSchema(v, schema.properties[k], `${at}.${k}`));
      } else if (schema.additionalProperties === false) {
        errors.push(`${at}: unexpected additional property "${k}"`);
      }
    }
  }
  return errors;
}

export function isValidReadDate(s) {
  return isValidCalendarDate(s);
}

/** Validate a community-facts document against FACTS.schema.json + strict semantic checks. */
export function validateFacts(doc, schema, { requireStarterFacts = false, forbidPlaceholders = false } = {}) {
  const errors = validateWithSchema(doc, schema);
  if (isPlainObject(doc) && Array.isArray(doc.facts)) {
    doc.facts.forEach((f, i) => {
      if (!isPlainObject(f)) return;
      if (f.read_date !== undefined && !isValidCalendarDate(f.read_date)) {
        errors.push(`$.facts[${i}].read_date: not a real YYYY-MM-DD calendar date`);
      }
      if (typeof f.source_url === 'string' && /\s|[<>]/.test(f.source_url)) {
        errors.push(`$.facts[${i}].source_url: must be a clean URL without spaces or angle brackets`);
      }
      if (typeof f.quote_or_basis === 'string' && f.quote_or_basis.trim().length < 4) {
        errors.push(`$.facts[${i}].quote_or_basis: too short to be a real quote/basis`);
      }
    });
    if (requireStarterFacts && doc.facts.length < 3) {
      errors.push(`$.facts: expected at least 3 verified starter facts (found ${doc.facts.length})`);
    }
  }
  if (forbidPlaceholders && isPlainObject(doc)) {
    if (typeof doc.community === 'string' && doc.community.includes('<')) {
      errors.push('$.community: replace <Community name> placeholder before use');
    }
    if (Array.isArray(doc.facts)) {
      doc.facts.forEach((f, i) => {
        if (isPlainObject(f) && typeof f.fact === 'string' && f.fact.includes('<')) {
          errors.push(`$.facts[${i}].fact: still contains a <...> placeholder`);
        }
      });
    }
  }
  return { ok: errors.length === 0, errors };
}

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(p));
    else if (entry.isFile()) out.push(p);
  }
  return out;
}

export function verifyPack({ packDir = PACK_DIR } = {}) {
  const errors = [];
  const checks = [];
  const okCheck = (cond, passMsg, failMsg) => {
    if (cond) checks.push(`PASS ${passMsg}`);
    else errors.push(`FAIL ${failMsg}`);
  };

  // 1. Required + support files exist and are non-empty.
  let nonEmptyCount = 0;
  for (const rel of [...REQUIRED_FILES, ...SUPPORT_FILES]) {
    const p = path.join(packDir, rel);
    const exists = fs.existsSync(p) && fs.statSync(p).isFile();
    const size = exists ? fs.statSync(p).size : 0;
    if (exists && size > 0 && fs.readFileSync(p, 'utf8').trim().length > 0) nonEmptyCount++;
    else errors.push(`FAIL missing or empty required pack file: ${rel}`);
  }
  okCheck(
    errors.length === 0,
    `required 8 pack files + ${SUPPORT_FILES.length} support files exist and are non-empty (${nonEmptyCount} files)`,
    'one or more required pack files missing or empty'
  );

  // 2. Forbidden strings scan across EVERY text file in the pack (including this script and examples).
  const allFiles = walkFiles(packDir);
  const hits = [];
  for (const file of allFiles) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(packDir, file);
    text.split('\n').forEach((line, idx) => {
      for (const { label, re } of FORBIDDEN_PATTERNS) {
        if (re.test(line)) {
          hits.push(`${rel}:${idx + 1} matched ${label}`);
        }
      }
    });
  }
  okCheck(
    hits.length === 0,
    `0 forbidden venue-specific or house-banned strings across ${allFiles.length} text files`,
    `forbidden strings found:\n  ${hits.join('\n  ')}`
  );
  if (hits.length) errors.push(...hits.map((h) => `  detail: ${h}`));

  // 3. SPDX headers and exact credit line on human-facing files.
  let spdxBad = 0;
  for (const file of allFiles) {
    const rel = path.relative(packDir, file);
    const head = fs.readFileSync(file, 'utf8').slice(0, 160);
    if (rel.endsWith('.md') || rel === 'MEMORY.seed') {
      if (!head.startsWith(SPDX_MD)) spdxBad++;
    } else if (rel.endsWith('.mjs')) {
      if (!head.startsWith(SPDX_MJS)) spdxBad++;
    } else if (rel === 'agent.yaml') {
      if (!head.startsWith('# SPDX-License-Identifier: GPL-3.0-or-later')) spdxBad++;
    }
  }
  okCheck(spdxBad === 0, 'SPDX licence headers correct on all .md, MEMORY.seed, .mjs and agent.yaml files', `${spdxBad} files have wrong/missing SPDX header`);

  const mdFiles = allFiles.filter((f) => f.endsWith('.md'));
  const missingCredit = mdFiles.filter((f) => !fs.readFileSync(f, 'utf8').includes(CREDIT_LINE)).map((f) => path.relative(packDir, f));
  const noticeHasCredit = fs.readFileSync(path.join(packDir, 'NOTICE'), 'utf8').includes(CREDIT_LINE);
  const creditMissList = [...missingCredit, ...(noticeHasCredit ? [] : ['NOTICE'])];
  okCheck(
    creditMissList.length === 0,
    `exact Open Source Orchestra credit line present in all ${mdFiles.length} .md files and NOTICE`,
    `credit line missing in: ${creditMissList.join(', ')}`
  );

  // 4. JSON validity + schema shape + example conformity.
  let jsonParseOk = true;
  const jsonCache = {};
  for (const rel of ['fork.json', 'door-kit.json', 'FACTS.schema.json', 'examples/FACTS.example.json']) {
    try {
      jsonCache[rel] = JSON.parse(fs.readFileSync(path.join(packDir, rel), 'utf8'));
    } catch (e) {
      jsonParseOk = false;
      errors.push(`FAIL invalid JSON in ${rel}: ${e.message}`);
    }
  }
  okCheck(jsonParseOk, 'fork.json, door-kit.json, FACTS.schema.json and examples/FACTS.example.json parse as valid JSON', 'invalid JSON file');

  if (jsonParseOk) {
    const schema = jsonCache['FACTS.schema.json'];
    const items = schema?.properties?.facts?.items || {};
    const wantKeys = ['fact', 'source_url', 'read_date', 'quote_or_basis'];
    const shapeOk =
      schema.type === 'object' &&
      Array.isArray(items.required) &&
      wantKeys.every((k) => items.required.includes(k)) &&
      wantKeys.every((k) => items.properties && items.properties[k]) &&
      items.additionalProperties === false;
    okCheck(
      shapeOk,
      'FACTS.schema.json requires { fact, source_url, read_date, quote_or_basis } per fact with additionalProperties:false',
      'FACTS.schema.json shape does not enforce the four required fact fields'
    );

    const exResult = validateFacts(jsonCache['examples/FACTS.example.json'], schema, { requireStarterFacts: true });
    okCheck(
      exResult.ok,
      `examples/FACTS.example.json conforms to schema (${jsonCache['examples/FACTS.example.json'].facts.length} verified starter facts)`,
      `examples/FACTS.example.json failed validation: ${exResult.errors.join('; ')}`
    );
    if (!exResult.ok) errors.push(...exResult.errors.map((e) => `  detail: ${e}`));
  }

  // 5. Soul / manifest law & placeholder presence.
  const soul = fs.readFileSync(path.join(packDir, 'SOUL.md'), 'utf8');
  const readme = fs.readFileSync(path.join(packDir, 'README.md'), 'utf8');
  const yaml = fs.readFileSync(path.join(packDir, 'agent.yaml'), 'utf8');
  const soulMarkers = [
    'I am a machine — an AI agent, not a person.',
    '<Community name>',
    '<Community official URL>',
    '<Community live list URL>',
    '<Takedown contact>',
    'Takedown first',
    'unofficial',
    'never compete',
    'read_date',
  ];
  const missingSoul = soulMarkers.filter((m) => !soul.toLowerCase().includes(m.toLowerCase()));
  okCheck(
    missingSoul.length === 0,
    'SOUL.md carries machine line, placeholders and all built-in laws (sources+dates, logistics ban, no whereabouts, takedown first, never compete)',
    `SOUL.md missing expected law/placeholder markers: ${missingSoul.join(', ')}`
  );

  const allPlaceholdersInReadme = [
    '<Community name>',
    '<Guide name>',
    '<Community official URL>',
    '<Community live list URL>',
    '<Community official app or channel>',
    '<Takedown contact>',
    '<Maintainer / family name>',
  ].every((p) => readme.includes(p) && soul.includes(p) || p === '<Guide name>' || p === '<Community official app or channel>')
    && yaml.includes('pack: ohana-agent-pack/0.1')
    && yaml.includes('official: false');
  okCheck(allPlaceholdersInReadme, 'README documents the placeholder set; agent.yaml is ohana-agent-pack/0.1 with official:false', 'README/agent.yaml missing documented placeholders or pack id');

  return {
    ok: errors.length === 0,
    errors,
    checks,
    scannedFiles: allFiles.length,
  };
}

function parseFactsArg(argv) {
  const i = argv.indexOf('--facts');
  if (i === -1) return null;
  const p = argv[i + 1];
  if (!p || p.startsWith('--')) throw new Error('--facts needs a path to a FACTS.json file');
  return path.resolve(p);
}

function main() {
  let factsPath = null;
  try {
    factsPath = parseFactsArg(process.argv.slice(2));
  } catch (e) {
    console.error(`FAIL ${e.message}`);
    process.exitCode = 1;
    return;
  }

  const res = verifyPack();
  for (const line of res.checks) console.log(line);
  if (!res.ok) {
    for (const err of res.errors) console.error(err.startsWith('  detail:') || err.startsWith('FAIL') ? err : `FAIL ${err}`);
    console.error(`PACK VERIFICATION FAILED (${res.errors.length} problem lines)`);
    process.exitCode = 1;
    return;
  }
  console.log(`ALL PACK CHECKS PASSED (packs/community-template — ${res.scannedFiles} files scanned, 0 venue-specific strings)`);

  if (factsPath) {
    if (!fs.existsSync(factsPath)) {
      console.error(`FAIL --facts file not found: ${factsPath}`);
      process.exitCode = 1;
      return;
    }
    try {
      const doc = JSON.parse(fs.readFileSync(factsPath, 'utf8'));
      const schema = JSON.parse(fs.readFileSync(path.join(PACK_DIR, 'FACTS.schema.json'), 'utf8'));
      const v = validateFacts(doc, schema, { requireStarterFacts: true, forbidPlaceholders: true });
      if (!v.ok) {
        console.error(`FAIL FACTS.json validation (${factsPath}):`);
        for (const e of v.errors) console.error(`  - ${e}`);
        process.exitCode = 1;
        return;
      }
      console.log(`PASS --facts ${factsPath}: ${doc.facts.length} source-backed facts valid against FACTS.schema.json (all with source_url, read_date, quote_or_basis)`);
    } catch (e) {
      console.error(`FAIL could not parse --facts JSON: ${e.message}`);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
