// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Generator for `public/peps-preview.html`.
 * Runs the REAL rule engine (`rules.mjs`) on three fictional sample COAs and injects
 * their exact outputs as escaped static HTML. Zero <script> tags in the output.
 *
 * Regenerate with:  node packages/peps/build-preview.mjs
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluateCertificate, DISCLAIMER, MACHINE_LINE } from './rules.mjs';
import { makeSamples, todayUtcIso } from './samples.mjs';
import { encryptDiaryEntry, decryptDiaryEntry } from './diary.mjs';

const CREDIT_LINE = 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';
const DONATION_RAIL_LINE = 'Donation rail: proposed, off until its own wallet & words are blessed';

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const STATUS_META = {
  GOOD: { cls: 'good', plain: 'paperwork consistent (on typed fields only)' },
  GAPS: { cls: 'gaps', plain: 'paperwork has gaps' },
  CONTRADICTS: { cls: 'contradicts', plain: 'paperwork contradicts itself' },
};

function formatFieldValue(v) {
  if (v === undefined) return '(not provided)';
  if (typeof v === 'string' && v.trim() === '') return '(empty string)';
  if (v === true || v === false) return v ? 'true' : 'false';
  return String(v);
}

function renderSampleCard(sample, verdict) {
  const meta = STATUS_META[verdict.status];
  const inputRows = Object.entries(sample.input)
    .map(([k, v]) => `<li><strong>${escapeHtml(k)}</strong>: ${escapeHtml(formatFieldValue(v))}</li>`)
    .join('\n        ');

  const flagsHtml =
    verdict.red_flags.length === 0
      ? '<p class="ok-line">Red flags from these rules: none on the typed fields above.</p>'
      : `<ul class="flags">${verdict.red_flags
          .map((f) => `<li><code>${escapeHtml(f.code)}</code> — ${escapeHtml(f.plain_reason)}</li>`)
          .join('\n        ')}</ul>`;

  const questionsHtml = verdict.questions_for_clinician
    .map((q) => `<li>${escapeHtml(q)}</li>`)
    .join('\n        ');

  const jsonHtml = escapeHtml(JSON.stringify(verdict, null, 2));

  return `    <article class="card sample ${meta.cls}">
      <p class="eyebrow">sample certificates — fictional examples</p>
      <h3>${escapeHtml(sample.label)}</h3>
      <p class="badge ${meta.cls}"><strong>${escapeHtml(verdict.status)}</strong> · ${escapeHtml(meta.plain)}</p>
      <p>${escapeHtml(sample.note)}</p>
      <h4>Typed fields fed to <code>evaluateCertificate</code></h4>
      <ul class="fields">
        ${inputRows}
      </ul>
      <h4>Red flags</h4>
      ${flagsHtml}
      <h4>Questions for a licensed clinician</h4>
      <ul class="questions">
        ${questionsHtml}
      </ul>
      <p class="mini-safety">${escapeHtml(DISCLAIMER)}</p>
      <details>
        <summary>Exact rule output object (JSON from rules.mjs)</summary>
        <pre>${jsonHtml}</pre>
      </details>
    </article>`;
}

export function renderPreviewHtml(today = todayUtcIso()) {
  const samples = makeSamples(today);
  const results = samples.map((s) => ({ sample: s, verdict: evaluateCertificate(s.input, { today }) }));
  const expectedOrder = ['GOOD', 'GAPS', 'CONTRADICTS'];
  results.forEach((r, i) => {
    if (r.verdict.status !== expectedOrder[i]) {
      throw new Error(`Sample ${i + 1} expected status ${expectedOrder[i]} but got ${r.verdict.status}`);
    }
  });

  const allQuestions = [...new Set(results.flatMap((r) => r.verdict.questions_for_clinician))];
  const clinicianQuestionsHtml = allQuestions.map((q) => `<li>${escapeHtml(q)}</li>`).join('\n        ');

  return `<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <meta name="peps-preview-today" content="${escapeHtml(today)}">
  <title>Peps 🧪 — peptide paperwork checker (preview · growing 🌱)</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html { -webkit-text-size-adjust: 100%; }
    body {
      margin: 0;
      background: #f5f7f3;
      color: #17211a;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      font-size: 16px;
      line-height: 1.55;
    }
    .wrap { max-width: 780px; margin: 0 auto; padding: 16px; }
    h1 { font-size: 1.65rem; line-height: 1.2; margin: 0 0 8px; }
    h2 { font-size: 1.25rem; line-height: 1.3; margin: 0 0 10px; }
    h3 { font-size: 1.1rem; line-height: 1.3; margin: 0 0 10px; }
    h4 { font-size: 0.98rem; margin: 14px 0 6px; }
    p, li { overflow-wrap: anywhere; }
    a { color: #14532d; text-decoration: underline; }
    .links { display: flex; flex-wrap: wrap; gap: 8px 16px; margin: 10px 0; }
    .links a { display: inline-flex; align-items: center; min-height: 44px; }
    .safety-banner {
      background: #fff3cd;
      border: 2px solid #8a5a00;
      color: #241600;
      border-radius: 14px;
      padding: 16px;
      font-size: 1.08rem;
      font-weight: 700;
      margin: 0 0 16px;
    }
    .card {
      background: #ffffff;
      border: 1px solid #d3dcd4;
      border-left: 8px solid #4b6355;
      border-radius: 14px;
      padding: 16px;
      margin: 0 0 16px;
    }
    .card.good { border-left-color: #1b6b3a; }
    .card.gaps { border-left-color: #a05c00; }
    .card.contradicts { border-left-color: #b3261e; }
    .eyebrow { font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.04em; color: #3c4c40; font-weight: 700; margin: 0 0 6px; }
    .badge {
      display: inline-block;
      border-radius: 999px;
      padding: 8px 12px;
      font-weight: 600;
      margin: 4px 0 10px;
      border: 2px solid transparent;
    }
    .badge.grow { background: #e7f3ea; border-color: #1b6b3a; color: #123d21; }
    .badge.good { background: #e2f4e7; border-color: #1b6b3a; color: #10401f; }
    .badge.gaps { background: #fff1d6; border-color: #a05c00; color: #4d2d00; }
    .badge.contradicts { background: #fde8e6; border-color: #b3261e; color: #5c100b; }
    .ok-line { color: #14532d; font-weight: 600; }
    .mini-safety {
      background: #fff8e1;
      border: 1px solid #b07d10;
      border-radius: 10px;
      padding: 10px 12px;
      font-weight: 600;
      font-size: 0.95rem;
      margin: 14px 0 10px;
    }
    ul, ol { padding-left: 22px; margin: 6px 0 10px; }
    li { margin: 4px 0; }
    .fields li { margin: 3px 0; }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    code { font-size: 0.9em; background: #eef2ee; padding: 1px 4px; border-radius: 4px; }
    details { margin-top: 10px; }
    summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; font-weight: 600; color: #14532d; }
    pre {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      word-break: break-word;
      background: #f1f4f1;
      border: 1px solid #d3dcd4;
      padding: 12px;
      border-radius: 10px;
      font-size: 0.84rem;
      line-height: 1.45;
      margin: 8px 0 0;
    }
    blockquote {
      margin: 10px 0;
      padding: 12px 14px;
      border-left: 4px solid #4b6355;
      background: #f4f7f4;
      border-radius: 0 10px 10px 0;
    }
    .write-line {
      border-bottom: 1px dashed #6b7d70;
      min-height: 34px;
      margin: 10px 0;
      color: #33473a;
      padding-bottom: 4px;
    }
    .emergency {
      background: #fde8e6;
      border: 2px solid #b3261e;
      border-radius: 12px;
      padding: 14px;
      margin: 12px 0;
    }
    .emergency strong { color: #7a140e; }
    .credit { font-weight: 600; margin: 8px 0; }
    footer { margin-top: 8px; padding-bottom: 24px; color: #223026; }
    @media print {
      body { background: #ffffff; font-size: 12pt; }
      .card, .safety-banner { break-inside: avoid; }
      details, details pre { display: block; }
      .no-print { display: none; }
    }
  </style>
</head>
<body id="top">
  <main class="wrap">
    <div class="safety-banner" role="note">${escapeHtml(DISCLAIMER)}</div>

    <header class="card">
      <p class="eyebrow">My Agent Family · invited agent preview (unlinked draft)</p>
      <h1>🧪 Peps — peptide paperwork checker</h1>
      <p class="badge grow"><strong>growing 🌱</strong> · honest stage</p>
      <p><strong>Proven in our own family during the sprint; public listing only after Shaka blesses exact words.</strong></p>
      <p>Draft status: <strong>unlisted until Shaka blesses exact words</strong>. PAʻA 🛡️ wording review is also pending before any public listing.</p>
      <p>🤖 <strong>${escapeHtml(MACHINE_LINE)}</strong></p>
      <p><em>I'm Peps 🧪. I check paperwork and keep your notes. I'm not a doctor — bring these questions to one.</em></p>
      <p>Peps stands between a piece of paper and a health decision — to <strong>research, verify and log paperwork</strong>. It checks whether a vial label and its Certificate of Analysis (COA) tell the same story: batch, lab, identity, purity, date, and adverse lab flags.</p>
      <p><strong>A paper COA cannot prove what is in YOUR vial; only an independent test of that vial can.</strong> Many peptides are not approved for human use.</p>
      <p>Peps never diagnoses, never prescribes, never gives dosing instructions, never recommends sellers or sources, and never gives medical clearance for what goes in a body.</p>
      <div class="links no-print">
        <a href="#samples">See 3 sample checks ↓</a>
        <a href="#clinician-sheet">Clinician questions sheet ↓</a>
        <a href="#real-vs-next">Real vs NEXT ↓</a>
      </div>
    </header>

    <section id="samples" aria-labelledby="samples-heading">
      <h2 id="samples-heading">Three fictional sample certificates</h2>
      <p>All three cards below are <strong>sample certificates — fictional examples</strong> generated straight from <code>evaluateCertificate</code> in <code>packages/peps/rules.mjs</code> on made-up typed fields. No real person, brand, seller or laboratory is named. Missing information never produces <code>GOOD</code>.</p>
${results.map((r) => renderSampleCard(r.sample, r.verdict)).join('\n\n')}
    </section>

    <section class="card" id="clinician-sheet" aria-labelledby="sheet-heading">
      <p class="eyebrow">Printable summary for a real doctor</p>
      <h2 id="sheet-heading">🩺 Clinician-questions sheet</h2>
      <p class="mini-safety">${escapeHtml(DISCLAIMER)}</p>
      <p><strong>Paperwork questions below are collected from the exact <code>questions_for_clinician</code> arrays of the three sample verdicts above</strong> (de-duplicated). Fill in your own notes by hand or from your private diary on your own device — never post personal health notes to a public page.</p>

      <h3>1 · What, when, what changed (your own words)</h3>
      <div class="write-line">What (name &amp; batch on the vial label):</div>
      <div class="write-line">When (dates / times noticed):</div>
      <div class="write-line">What changed (sleep, energy, mood, pain, lab results — patterns, not causes):</div>

      <h3>2 · Paperwork summary to show your clinician</h3>
      <ul>
        <li><strong>Batch on vial label vs batch on COA:</strong> must match exactly (check the physical label and original PDF — Peps's rules check that batch ID is present, a human confirms label vs paper match).</li>
        <li><strong>Lab name &amp; contact details:</strong> check the lab's own official website and public ISO/IEC 17025 directories (links in the NEXT section below).</li>
        <li><strong>Methods listed on the COA:</strong> identity (mass spec), purity (HPLC %), quantity (mg per vial), endotoxin (LAL, EU/mg), sterility — list any method that is <em>missing</em>; missing tests are never filled in.</li>
        <li><strong>Expiry &amp; chain of custody:</strong> COA test date before expiry, expiry not passed, shipping temperature / cold-chain notes stated.</li>
      </ul>

      <h3>3 · Questions to ask a licensed clinician</h3>
      <ul class="questions">
        ${clinicianQuestionsHtml}
      </ul>

      <div class="emergency" role="note">
        <p><strong>🛑 Serious symptoms come before any paperwork check.</strong></p>
        <p>If someone has <strong>chest pain, trouble breathing, a severe reaction, fainting, or signs of infection at a site</strong>: <strong>please get medical help now</strong> — call local emergency services (<strong>Thailand: 1669</strong>) or go to the nearest emergency room. Peps gives no analysis in an emergency.</p>
      </div>
      <p class="mini-safety">${escapeHtml(DISCLAIMER)}</p>
    </section>

    <section class="card" aria-labelledby="privacy-heading">
      <h2 id="privacy-heading">🔒 Your response diary stays on your device</h2>
      <p>Health notes belong to you. In this pack, diary entries are encrypted locally with <code>peps-diary/0.1</code> in <code>packages/peps/diary.mjs</code>: <strong>PBKDF2-SHA256 (200,000 iterations) + AES-GCM 256</strong> with random salt and IV from your passphrase. Without your passphrase the note cannot be opened — not even by us.</p>
      <ul>
        <li><strong>Keys and passphrases never sit on a server.</strong> Diary data is never sent to a COA check API, a lab or a seller.</li>
        <li><strong>Sealing into memory homes</strong> (Swarm · Filecoin · Arweave) happens only with a separate, explicit yes — and <strong>never to Arweave by default</strong> (Arweave is mainnet, permanent and locked: uploaded ciphertext cannot be deleted once uploaded).</li>
        <li><strong>Patterns are not causes:</strong> diary trends show what moved together in your notes — correlation is never called cause.</li>
        <li><strong>This preview page is pure static HTML with zero JavaScript and no forms.</strong> Nothing typed or read here is collected or transmitted. The encryption and rule modules in <code>packages/peps/</code> are real code covered by unit tests.</li>
      </ul>
    </section>

    <section class="card" id="real-vs-next" aria-labelledby="real-heading">
      <h2 id="real-heading">🌱 REAL today vs NEXT (not live)</h2>
      <h3>REAL in this repository today (unit-tested)</h3>
      <ul>
        <li>Typed-field COA rule engine <code>evaluateCertificate</code> (<code>packages/peps/rules.mjs</code>) — <code>GOOD</code> / <code>GAPS</code> / <code>CONTRADICTS</code>, red flags with plain reasons, clinician questions, exact disclaimer on every result.</li>
        <li>Local WebCrypto encrypted diary roundtrip + clean wrong-passphrase rejection (<code>packages/peps/diary.mjs</code>).</li>
        <li>Clinician-questions sheet layout (this page, printable from your browser menu) and invited-agent fork pack (<code>packages/peps/SOUL.md</code>, <code>agent.yaml</code>, <code>BOOT.md</code>, <code>NOTICE</code>, <code>fork.json</code>).</li>
        <li>Forkable open source: code <strong>GPL-3.0-or-later</strong>, words <strong>CC BY-SA 4.0</strong> — anyone can run Peps free on any model or server.</li>
      </ul>
      <h3>Growing / NEXT — honest limits, not built or not live today</h3>
      <ul>
        <li><strong>Reading a COA from a photo (OCR):</strong> NEXT — today Peps checks typed fields only.</li>
        <li><strong>Lab verification by ID, QR or API, and direct lab portals:</strong> needs lab partners — not live. Today a human checks public ISO/IEC 17025 accreditation directories themselves:
          <span class="links no-print">
            <a href="https://www.a2la.org/" target="_blank" rel="noopener noreferrer">A2LA directory ↗</a>
            <a href="https://anab.ansi.org/" target="_blank" rel="noopener noreferrer">ANAB directory ↗</a>
          </span>
        </li>
        <li><strong>Independent test ordering, wearable or lab-result import, proofs without revealing contents, shared fake-COA registry:</strong> NEXT — not built.</li>
        <li><strong>Live public Peps page, live API route, live marketplace listing, Taurus live instance:</strong> not published here. Preview stays unlinked from home and unlisted until Shaka blesses exact words and PAʻA 🛡️ reviews them.</li>
      </ul>
    </section>

    <section class="card" aria-labelledby="invite-heading">
      <h2 id="invite-heading">🏡 An invited agent in a family — no 7th tab</h2>
      <p>Peps lives as an <strong>agent a family can invite</strong> (a card in the Album), and its response-diary notes open inside <strong>Family Diary</strong>. The six-tab family stays six tabs.</p>
      <h3>Draft marketplace card copy (unlisted — for Shaka &amp; PAʻA to read)</h3>
      <blockquote>
        <p><strong>🧪 Peps</strong> — <em>the peptide paperwork checker · a public good</em></p>
        <p>Peps checks that a vial's label and its lab certificate tell the same story: batch, lab, identity, purity, amount, endotoxin, sterility, cold chain, expiry. It flags gaps and contradictions, keeps your private response diary (locked in your browser), and writes questions for your doctor.</p>
        <p><em>Peps is a machine. It checks paperwork and keeps notes. It doesn't diagnose, prescribe, set doses or tell you where to buy. Paper can't prove what's in your vial; only an independent test can.</em></p>
      </blockquote>

      <h3>Donation-hired, gifted service — never a paywall</h3>
      <p>Peps is a public good: every check answers <strong>free</strong>, and the code and prompts are open to fork and run for $0. A gift, if a rail is ever enabled, would be optional and <strong>never change an answer</strong>.</p>
      <p><strong>${DONATION_RAIL_LINE}</strong></p>
      <p>Proposed payee: <code>osoartist.eth</code> — <strong>proposed — Shaka decides</strong> (whether Peps uses <code>osoartist.eth</code> or its own wallet is Shaka's call). <strong>No wallet has been created for Peps</strong>, and this page has no donation button and no payment link. If a rail is ever turned on: proposed gift chips are $1 · $10 · $100 · your amount, public totals only, never per-donor amounts.</p>
    </section>

    <div class="safety-banner" role="note">${escapeHtml(DISCLAIMER)}</div>

    <footer>
      <p class="credit">${CREDIT_LINE}</p>
      <p>Code GPL-3.0-or-later · Words and creative text CC BY-SA 4.0 (licence notes: GPL-3.0 / CC BY-SA 4.0) · Machines helped build this and say so.</p>
      <p>🤖 ${escapeHtml(MACHINE_LINE)} Built with AI agents (machines) of the ʻohana — machines say so.</p>
      <div class="links no-print">
        <a href="/">🏡 My Agent Family home</a>
        <a href="https://opensourceorchestra.org" target="_blank" rel="noopener noreferrer">Open Source Orchestra ↗</a>
        <a href="https://github.com/shakaleikaumaka/myagentfamily-live" target="_blank" rel="noopener noreferrer">Source code on GitHub ↗</a>
        <a href="#top">Back to top ↑</a>
      </div>
    </footer>
  </main>
</body>
</html>
`;
}

async function main() {
  // Build-time diary roundtrip self-check on fictional data (never committed).
  const entry = { sleep_hours: 7, mood: 'steady', note: 'fictional build self-check only', at: '2026-12-26T00:00:00Z' };
  const envelope = await encryptDiaryEntry(entry, 'build-self-check-passphrase-not-a-secret');
  const back = await decryptDiaryEntry(envelope, 'build-self-check-passphrase-not-a-secret');
  if (JSON.stringify(back) !== JSON.stringify(entry)) {
    throw new Error('Diary build self-check failed');
  }

  const html = renderPreviewHtml(todayUtcIso());
  const outUrl = new URL('../../public/peps-preview.html', import.meta.url);
  mkdirSync(new URL('./', outUrl), { recursive: true });
  writeFileSync(outUrl, html, 'utf8');
  console.log(`Wrote ${fileURLToPath(outUrl)} (${Buffer.byteLength(html, 'utf8')} bytes UTF-8)`);
  console.log('Diary roundtrip build self-check: PASS');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : 'preview build failed');
    process.exitCode = 1;
  });
}
