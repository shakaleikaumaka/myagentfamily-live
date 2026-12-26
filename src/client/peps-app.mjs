// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Peps 🧪 — live interactive browser page controller (`/peps`).
 *
 * 100% local in the browser:
 *  - COA paperwork checks run `evaluateCertificate` from packages/peps/rules.mjs.
 *  - Response diary entries are sealed/opened locally with `encryptDiaryEntry` /
 *    `decryptDiaryEntry` from packages/peps/diary.mjs (WebCrypto only).
 *  - Zero network calls, zero third-party scripts, DOM writes only via
 *    `createElement`, `createTextNode`, `textContent`, `appendChild` and
 *    `replaceChildren` (untrusted strings never touch markup parsing).
 */

import { evaluateCertificate, DISCLAIMER } from '../../packages/peps/rules.mjs';
import { encryptDiaryEntry, decryptDiaryEntry } from '../../packages/peps/diary.mjs';
import { makeSamples } from '../../packages/peps/samples.mjs';

export { encryptDiaryEntry, decryptDiaryEntry, DISCLAIMER };

export const STATUS_LABELS = Object.freeze({
  GOOD: 'Paperwork consistent on typed fields only',
  GAPS: 'Paperwork has gaps',
  CONTRADICTS: 'Paperwork contradicts itself',
});

export const STATUS_BADGE_CLASS = Object.freeze({
  GOOD: 'verdict-badge badge-good',
  GAPS: 'verdict-badge badge-gaps',
  CONTRADICTS: 'verdict-badge badge-contradicts',
});

export const STATUS_CARD_CLASS = Object.freeze({
  GOOD: 'result-card verdict-good',
  GAPS: 'result-card verdict-gaps',
  CONTRADICTS: 'result-card verdict-contradicts',
});

export const VIAL_CAVEAT =
  'A paper COA cannot prove what is in YOUR vial; only an independent test of that vial can.';
export const DECRYPT_CAPTION = 'Decrypted only in this browser — never uploaded.';
export const OPEN_ERROR_TEXT = 'Could not open: wrong passphrase or damaged file.';
export const PASSPHRASE_HINT =
  'Use at least 8 characters — if you lose it, nobody can recover the file';
export const EMERGENCY_THAILAND_LINE =
  'Call your local emergency number now — Thailand: 1669 (or go to the nearest emergency room / ask someone nearby to call for you).';

export const DEFAULT_CLINICIAN_QUESTIONS = Object.freeze([
  'Can you help me interpret what these purity and identity fields mean on this specific certificate?',
  'Which independent labs or accreditation bodies can verify this certificate directly?',
  'What risks or uncertainties should I ask about before making any health decision?',
  'Is this substance approved for human use where I live, and what should I know about unapproved peptides?',
]);

const EMERGENCY_PATTERN =
  /chest pain|chest tightness|trouble breathing|difficulty breathing|shortness of breath|can'?t breathe|cannot breathe|severe reaction|anaphylaxis|fainting|fainted|passed out|passing out|unconscious|swollen tongue|throat closing|throat swelling|lip swelling|face swelling|signs of infection|spreading redness|high fever/i;

/** Pure local keyword check for acute-symptom safety stop wording (SOUL.md). */
export function detectEmergencyWords(text) {
  return typeof text === 'string' && EMERGENCY_PATTERN.test(text);
}

function asText(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function flagsToText(value) {
  if (Array.isArray(value)) {
    return value
      .filter((item) => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim())
      .join(', ');
  }
  return typeof value === 'string' ? value : '';
}

/**
 * Shape a `rules.mjs` result into the plain view model used by the page.
 * → { status, statusLabel, disclaimer, redFlags: string[], questions: string[] }
 */
export function formatPepsView(result) {
  const res = result && typeof result === 'object' ? result : {};
  const status =
    typeof res.status === 'string' &&
    Object.prototype.hasOwnProperty.call(STATUS_LABELS, res.status)
      ? res.status
      : 'GAPS';

  const redFlags = Array.isArray(res.red_flags)
    ? res.red_flags
        .map((flag) => {
          if (flag && typeof flag === 'object') {
            const code = typeof flag.code === 'string' && flag.code ? flag.code : 'flag';
            const reason = typeof flag.plain_reason === 'string' ? flag.plain_reason.trim() : '';
            return reason ? `${code} — ${reason}` : code;
          }
          return asText(flag).trim();
        })
        .filter((line) => line.length > 0)
    : [];

  const questions = Array.isArray(res.questions_for_clinician)
    ? res.questions_for_clinician.filter((q) => typeof q === 'string' && q.trim().length > 0)
    : [];

  return {
    status,
    statusLabel: STATUS_LABELS[status],
    disclaimer: typeof res.disclaimer === 'string' && res.disclaimer ? res.disclaimer : DISCLAIMER,
    redFlags,
    questions,
  };
}

/**
 * Map a sample from `samples.mjs` (either `{ input }` wrapper, raw input, or a
 * status word `'GOOD' | 'GAPS' | 'CONTRADICTS'`) to plain form field values keyed
 * by form control element IDs. Values for text/date inputs are strings; the
 * checkbox field `id-mismatch` is a boolean.
 */
export function sampleToFormFields(sample) {
  let candidate = sample;
  if (typeof sample === 'string') {
    const wanted = sample.trim().toUpperCase();
    const all = makeSamples();
    const found =
      wanted === 'GOOD' ? all[0] : wanted === 'GAPS' ? all[1] : wanted === 'CONTRADICTS' ? all[2] : null;
    candidate = found || {};
  }
  const src =
    candidate && typeof candidate === 'object'
      ? candidate.input && typeof candidate.input === 'object'
        ? candidate.input
        : candidate
      : {};

  const identityRaw =
    src.identity_mismatch !== undefined ? src.identity_mismatch : src.identityMismatch;
  const adverseRaw =
    src.adverse_flags !== undefined
      ? src.adverse_flags
      : src.metals_or_endotoxin_flags !== undefined
        ? src.metals_or_endotoxin_flags
        : src.adverseFlags;

  return {
    'pep-name': asText(src.peptide_name !== undefined ? src.peptide_name : src.peptideName),
    'batch-id': asText(src.batch_id !== undefined ? src.batch_id : src.batchId),
    purity: asText(src.purity_percent !== undefined ? src.purity_percent : src.purityPercent),
    'coa-date': asText(src.coa_date !== undefined ? src.coa_date : src.coaDate),
    'lab-name': asText(src.lab_name !== undefined ? src.lab_name : src.labName),
    'net-mg': asText(src.net_content_mg),
    'id-mismatch': identityRaw === true,
    'adverse-flags': flagsToText(adverseRaw),
  };
}

/** Map plain form field values (keyed by element ID) into `evaluateCertificate` input. */
export function formFieldsToCertificate(fields) {
  const f = fields && typeof fields === 'object' ? fields : {};
  const adverseText = asText(f['adverse-flags']);
  const adverseFlags = adverseText
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const netRaw = asText(f['net-mg']).trim();
  const netNumber = netRaw !== '' && Number.isFinite(Number(netRaw)) ? Number(netRaw) : null;

  return {
    peptide_name: asText(f['pep-name']),
    batch_id: asText(f['batch-id']),
    purity_percent: asText(f.purity),
    coa_date: asText(f['coa-date']),
    lab_name: asText(f['lab-name']),
    net_content_mg: netNumber,
    identity_mismatch: f['id-mismatch'] === true,
    adverse_flags: adverseFlags,
  };
}

/** Build a plain diary entry object to seal (no analysis, only the person's own typed words). */
export function buildDiaryEntry({ date, peptide = '', note = '', now = new Date() }) {
  return {
    format: 'peps-diary-entry/0.1',
    date: String(date || ''),
    peptide: String(peptide || ''),
    note: String(note || ''),
    recorded_at: (now instanceof Date ? now : new Date()).toISOString(),
    source: 'Peps 🧪 local browser diary (/peps)',
  };
}

function localDateIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function textOf(value) {
  return value === undefined || value === null ? '' : String(value);
}

/** Wire all interactive behaviour against a Document (can be supplied by unit tests). */
export function initPepsApp(doc = typeof document !== 'undefined' ? document : null, deps = {}) {
  if (!doc || typeof doc.getElementById !== 'function') return false;
  const coaForm = doc.getElementById('coa-form');
  if (!coaForm || coaForm.getAttribute('data-peps-bound') === '1') return false;
  coaForm.setAttribute('data-peps-bound', '1');

  const samples = makeSamples();
  const $ = (id) => doc.getElementById(id);
  const makeEl = (tag, className, text) => {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const setKids = (el, ...kids) => {
    if (el && typeof el.replaceChildren === 'function') el.replaceChildren(...kids);
  };

  // ── Section 1: COA check ──────────────────────────────────────────────────
  const coaResult = $('coa-result');
  const sheetSummary = $('sheet-summary');
  const sheetQuestions = $('clinician-questions');

  function readCoaFields() {
    return {
      'pep-name': textOf($('pep-name') && $('pep-name').value),
      'batch-id': textOf($('batch-id') && $('batch-id').value),
      purity: textOf($('purity') && $('purity').value),
      'coa-date': textOf($('coa-date') && $('coa-date').value),
      'lab-name': textOf($('lab-name') && $('lab-name').value),
      'net-mg': textOf($('net-mg') && $('net-mg').value),
      'id-mismatch': Boolean($('id-mismatch') && $('id-mismatch').checked),
      'adverse-flags': textOf($('adverse-flags') && $('adverse-flags').value),
    };
  }

  function writeCoaFields(fields) {
    const ids = ['pep-name', 'batch-id', 'purity', 'coa-date', 'lab-name', 'net-mg', 'adverse-flags'];
    for (const id of ids) {
      const el = $(id);
      if (el) el.value = textOf(fields[id]);
    }
    const checkbox = $('id-mismatch');
    if (checkbox) checkbox.checked = Boolean(fields['id-mismatch']);
  }

  function appendRedFlagList(parent, rawRedFlags, viewRedFlags) {
    if (Array.isArray(rawRedFlags) && rawRedFlags.length > 0) {
      const ul = makeEl('ul', 'red-flag-list');
      rawRedFlags.forEach((flag, idx) => {
        const li = makeEl('li', 'red-flag-item');
        const codeText =
          flag && typeof flag === 'object' && typeof flag.code === 'string' ? flag.code : `flag_${idx}`;
        const reasonText =
          flag && typeof flag === 'object' && typeof flag.plain_reason === 'string'
            ? flag.plain_reason
            : viewRedFlags[idx] || '';
        const codeEl = makeEl('code', '', codeText);
        li.appendChild(codeEl);
        li.appendChild(doc.createTextNode(` — ${reasonText}`));
        ul.appendChild(li);
      });
      parent.appendChild(ul);
    } else {
      parent.appendChild(
        makeEl('p', 'ok-note', 'No red flags on the typed fields — every rule gate passed.'),
      );
    }
  }

  function appendQuestionList(target, questions) {
    if (!target) return;
    const items = (questions || []).map((q) => makeEl('li', '', q));
    setKids(target, ...items);
  }

  function renderCoaResult(result, rawInput) {
    const view = formatPepsView(result);
    if (!coaResult) return view;

    const card = makeEl('div', STATUS_CARD_CLASS[view.status] || STATUS_CARD_CLASS.GAPS);
    const badgeRow = makeEl('p', 'result-badge-row');
    badgeRow.appendChild(makeEl('span', STATUS_BADGE_CLASS[view.status] || STATUS_BADGE_CLASS.GAPS, view.statusLabel));
    card.appendChild(badgeRow);

    const codeLine = makeEl('p', 'result-code-line');
    const statusCode = makeEl('code', 'status-code', view.status);
    codeLine.appendChild(doc.createTextNode('Status code: '));
    codeLine.appendChild(statusCode);
    codeLine.appendChild(doc.createTextNode(' · paperwork-check/0.1 · free · checked locally'));
    card.appendChild(codeLine);

    card.appendChild(makeEl('p', 'vial-caveat', VIAL_CAVEAT));
    card.appendChild(makeEl('h3', '', 'Red flags on the typed fields'));
    appendRedFlagList(card, result && result.red_flags, view.redFlags);

    card.appendChild(makeEl('h3', '', 'Questions for a licensed clinician'));
    const ol = makeEl('ol', 'result-questions');
    for (const q of view.questions) ol.appendChild(makeEl('li', '', q));
    card.appendChild(ol);

    card.appendChild(makeEl('p', 'result-disclaimer', view.disclaimer));
    setKids(coaResult, card);

    // Update Section 3 clinician questions sheet.
    appendQuestionList(sheetQuestions, view.questions);
    if (sheetSummary) {
      const summaryTitle = makeEl('h3', '', 'Paperwork summary (as typed)');
      const ul = makeEl('ul', 'sheet-fields');
      const rows = [
        ['Product or peptide name', rawInput.peptide_name || '(missing)'],
        ['Batch or lot number', rawInput.batch_id || '(missing)'],
        ['Testing laboratory name', rawInput.lab_name || '(missing)'],
        ['Certificate date', rawInput.coa_date || '(missing)'],
        ['Reported purity', rawInput.purity_percent !== '' ? String(rawInput.purity_percent) : '(missing)'],
        ['Net content in mg (not scored by rules)', rawInput.net_content_mg !== null ? `${rawInput.net_content_mg} mg` : '(not typed)'],
        ['Identity mismatch flagged on form', rawInput.identity_mismatch ? 'Yes' : 'No'],
        [
          'Adverse lab warnings typed',
          Array.isArray(rawInput.adverse_flags) && rawInput.adverse_flags.length > 0
            ? rawInput.adverse_flags.join('; ')
            : 'None typed',
        ],
      ];
      for (const [label, value] of rows) {
        const li = makeEl('li', '');
        li.appendChild(makeEl('strong', '', `${label}: `));
        li.appendChild(doc.createTextNode(value));
        ul.appendChild(li);
      }
      const verdictLine = makeEl('p', 'sheet-verdict');
      verdictLine.appendChild(doc.createTextNode('Verdict on typed fields: '));
      verdictLine.appendChild(makeEl('strong', '', view.statusLabel));
      verdictLine.appendChild(doc.createTextNode(' ('));
      verdictLine.appendChild(makeEl('code', '', view.status));
      verdictLine.appendChild(doc.createTextNode(')'));

      const flagsWrap = makeEl('div', 'sheet-flags');
      flagsWrap.appendChild(makeEl('h4', '', 'Red flags'));
      appendRedFlagList(flagsWrap, result && result.red_flags, view.redFlags);

      const disc = makeEl('p', 'result-disclaimer', view.disclaimer);
      setKids(sheetSummary, summaryTitle, ul, verdictLine, flagsWrap, disc);
    }
    return view;
  }

  coaForm.addEventListener('submit', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    const rawInput = formFieldsToCertificate(readCoaFields());
    const result = evaluateCertificate(rawInput);
    renderCoaResult(result, rawInput);
  });

  const sampleButtons = [
    ['sample-good', 0],
    ['sample-gaps', 1],
    ['sample-contradicts', 2],
  ];
  for (const [id, index] of sampleButtons) {
    const btn = $(id);
    if (!btn) continue;
    btn.addEventListener('click', () => {
      const sample = samples[index];
      if (!sample) return;
      writeCoaFields(sampleToFormFields(sample));
      const note = $('sample-note');
      if (note) note.textContent = `${sample.label} — ${sample.note}`;
      const rawInput = formFieldsToCertificate(readCoaFields());
      renderCoaResult(evaluateCertificate(rawInput), rawInput);
    });
  }

  // ── Section 2: local encrypted diary ──────────────────────────────────────
  const diaryDate = $('diary-date');
  if (diaryDate && !diaryDate.value) diaryDate.value = localDateIso();
  const diaryStatus = $('diary-status');
  const diaryAlert = $('diary-alert');
  const diarySaveForm = $('diary-save-form');
  const diaryOpenBtn = $('diary-open-btn');

  function clearEmergencyAlert() {
    if (!diaryAlert) return;
    if (typeof diaryAlert.setAttribute === 'function') diaryAlert.setAttribute('hidden', '');
    diaryAlert.hidden = true;
    setKids(diaryAlert);
  }

  function hideEmergencyAlert() {
    if (!diaryAlert) return;
    if (typeof diaryAlert.setAttribute === 'function') diaryAlert.setAttribute('hidden', '');
    diaryAlert.hidden = true;
  }

  function showEmergencyAlert(onAcknowledge) {
    if (!diaryAlert) return;
    const box = makeEl('div', 'emergency-inner');
    box.appendChild(makeEl('p', 'emergency-title', 'please get medical help now'));
    box.appendChild(makeEl('p', 'emergency-line', EMERGENCY_THAILAND_LINE));
    box.appendChild(makeEl('p', 'emergency-disclaimer', DISCLAIMER));
    box.appendChild(
      makeEl(
        'p',
        'emergency-body',
        'Peps stops here: no analysis, no trends and no guesses about symptoms. Use real medical care first.',
      ),
    );
    const ack = makeEl(
      'button',
      'btn btn-secondary',
      'I am safe with real medical help — save my encrypted note anyway',
    );
    ack.type = 'button';
    ack.addEventListener('click', () => {
      hideEmergencyAlert();
      onAcknowledge();
    });
    box.appendChild(ack);
    setKids(diaryAlert, box);
    diaryAlert.hidden = false;
    if (typeof diaryAlert.removeAttribute === 'function') diaryAlert.removeAttribute('hidden');
  }

  function triggerBlobDownload(text, filename) {
    const canBlob =
      typeof Blob !== 'undefined' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function';
    if (!canBlob) return { ok: false, url: null };
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
      const a = doc.createElement('a');
      a.href = url;
      a.download = filename;
      if (doc.body && typeof doc.body.appendChild === 'function') doc.body.appendChild(a);
      if (typeof a.click === 'function') a.click();
      if (typeof a.remove === 'function') a.remove();
      else if (a.parentNode && typeof a.parentNode.removeChild === 'function') a.parentNode.removeChild(a);
      setTimeout(() => {
        try {
          if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
        } catch {
          /* ignore revoke errors */
        }
      }, 2000);
      return { ok: true, url };
    } catch {
      return { ok: false, url };
    }
  }

  async function sealAndDownloadDiary() {
    const passEl = $('diary-pass');
    const noteEl = $('diary-note');
    const pepEl = $('diary-pep');
    const pass = passEl ? textOf(passEl.value) : '';
    const note = noteEl ? textOf(noteEl.value) : '';
    const date = diaryDate && diaryDate.value ? diaryDate.value : localDateIso();

    if (diaryStatus) diaryStatus.textContent = '';
    if (pass.length < 8) {
      if (diaryStatus) diaryStatus.textContent = `Passphrase too short — ${PASSPHRASE_HINT}.`;
      return false;
    }
    if (!note.trim()) {
      if (diaryStatus) diaryStatus.textContent = 'Write a note first — empty pages are not sealed.';
      return false;
    }

    try {
      const entry = buildDiaryEntry({
        date,
        peptide: pepEl ? textOf(pepEl.value).trim() : '',
        note,
        now: deps.now instanceof Date ? deps.now : new Date(),
      });
      const envelopeJson = await encryptDiaryEntry(entry, pass);
      const download = triggerBlobDownload(envelopeJson, `${date}-peps-diary.json`);
      if (noteEl) noteEl.value = '';
      if (passEl) passEl.value = '';
      if (diaryStatus) {
        setKids(diaryStatus);
        diaryStatus.textContent = `Encrypted file saved at ${new Date().toLocaleTimeString()}`;
        if (!download.ok && download.url) {
          // Fallback link when programmatic click was blocked by the environment.
          const link = makeEl('a', 'fallback-download', ' Download encrypted file');
          link.href = download.url;
          link.download = `${date}-peps-diary.json`;
          diaryStatus.appendChild(link);
        }
      }
      return true;
    } catch {
      if (diaryStatus) {
        diaryStatus.textContent =
          'Could not seal this entry in this browser (WebCrypto unavailable or encryption failed). Nothing was uploaded.';
      }
      return false;
    }
  }

  function onDiarySaveRequest(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    const noteEl = $('diary-note');
    const note = noteEl ? textOf(noteEl.value) : '';
    if (detectEmergencyWords(note)) {
      showEmergencyAlert(() => {
        void sealAndDownloadDiary();
      });
      return;
    }
    clearEmergencyAlert();
    void sealAndDownloadDiary();
  }

  if (diarySaveForm) {
    diarySaveForm.addEventListener('submit', onDiarySaveRequest);
  } else {
    const diarySaveBtn = $('diary-save-btn');
    if (diarySaveBtn) diarySaveBtn.addEventListener('click', onDiarySaveRequest);
  }

  function renderOpenedDiary(data) {
    const box = $('diary-open');
    if (!box) return;
    const wrapper = makeEl('div', 'opened-entry');
    wrapper.appendChild(makeEl('p', 'decrypt-caption', DECRYPT_CAPTION));

    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const known = [
        ['date', 'Date'],
        ['peptide', 'Name or batch'],
        ['note', 'Note'],
        ['recorded_at', 'Recorded at'],
      ];
      const handled = new Set(['format', 'source']);
      const dl = makeEl('dl', 'opened-fields');
      const addRow = (label, value) => {
        dl.appendChild(makeEl('dt', '', label));
        dl.appendChild(makeEl('dd', '', value));
      };
      for (const [key, label] of known) {
        if (Object.prototype.hasOwnProperty.call(data, key)) {
          handled.add(key);
          addRow(label, textOf(data[key]));
        }
      }
      for (const key of Object.keys(data)) {
        if (handled.has(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        const raw = data[key];
        const rendered =
          typeof raw === 'string' ? raw : JSON.stringify(raw === undefined ? null : raw);
        addRow(key, textOf(rendered).slice(0, 20000));
      }
      wrapper.appendChild(dl);
    } else {
      wrapper.appendChild(makeEl('p', '', textOf(data).slice(0, 20000)));
    }
    setKids(box, wrapper);
  }

  function renderOpenError(message) {
    const box = $('diary-open');
    if (!box) return;
    setKids(box, makeEl('p', 'open-error', message || OPEN_ERROR_TEXT));
  }

  async function openDiaryLocally() {
    const fileInput = $('diary-file');
    const passInput = $('diary-open-pass');
    const file =
      fileInput && fileInput.files && fileInput.files.length > 0 ? fileInput.files[0] : null;
    const pass = passInput ? textOf(passInput.value) : '';
    if (!file) {
      renderOpenError('Choose an encrypted diary file (.json) first.');
      return false;
    }
    try {
      if (typeof file.size === 'number' && file.size > 1_048_576) {
        throw new Error('file too large');
      }
      const text = await file.text();
      const data = await decryptDiaryEntry(text, pass);
      if (passInput) passInput.value = '';
      renderOpenedDiary(data);
      return true;
    } catch {
      if (passInput) passInput.value = '';
      renderOpenError(OPEN_ERROR_TEXT);
      return false;
    }
  }

  if (diaryOpenBtn) {
    diaryOpenBtn.addEventListener('click', (event) => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      void openDiaryLocally();
    });
  }

  // ── Section 3: print clinician sheet ──────────────────────────────────────
  const printBtn = $('print-sheet-btn');
  if (printBtn) {
    printBtn.addEventListener('click', () => {
      const win = deps.window || (typeof window !== 'undefined' ? window : null);
      if (win && typeof win.print === 'function') win.print();
    });
  }

  return true;
}

// Auto-init in the browser only when the Peps page form is present. Imported in
// Node (tests) `document` is undefined, so nothing touches DOM on import.
if (
  typeof document !== 'undefined' &&
  typeof document.getElementById === 'function' &&
  document.getElementById('coa-form')
) {
  if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', () => initPepsApp(document), { once: true });
  } else {
    initPepsApp(document);
  }
}
