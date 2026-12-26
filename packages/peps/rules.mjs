// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Peps 🧪 — paperwork-check/0.1 rule engine.
 * Pure, zero-dependency ESM (browser, Worker and Node 24 safe).
 *
 * PAPERWORK CHECK ONLY. Never diagnosis, prescribing, dosing, sourcing or a
 * "safe to inject" / medical clearance claim. A paper COA cannot prove what is
 * inside a specific vial; only an independent test of that vial can.
 */

export const SPEC = 'paperwork-check/0.1';
export const DISCLAIMER =
  'Paperwork check only — not medical advice, not a lab test, not a recommendation. Talk to a licensed clinician.';
export const MACHINE_LINE = 'I am a machine — an AI agent, not a person.';

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function pick(obj, keys) {
  for (const key of keys) {
    if (hasOwn(obj, key) && obj[key] !== undefined) return obj[key];
  }
  return undefined;
}

function nonEmptyText(value) {
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'number') return Number.isFinite(value);
  return false;
}

function nonEmptyFlags(value) {
  if (Array.isArray(value)) {
    return value.some((item) => (typeof item === 'string' ? item.trim().length > 0 : item != null));
  }
  if (typeof value === 'string') return value.trim().length > 0;
  return value === true;
}

function flagLabels(value) {
  if (Array.isArray(value)) {
    return value
      .filter((item) => typeof item === 'string' && item.trim().length > 0)
      .slice(0, 8)
      .map((item) => item.trim().slice(0, 120));
  }
  if (typeof value === 'string' && value.trim()) return [value.trim().slice(0, 120)];
  return [];
}

/** Parse purity as a finite number (accepts 98.4, "98.4", "98.4%"). Returns null when not numeric. */
export function parsePurity(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/%\s*$/, '').trim();
    if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(cleaned)) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Strict real calendar date YYYY-MM-DD (rejects 2026-02-30, slashes, timestamps). */
export function parseIsoDate(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  const ms = Date.UTC(y, m - 1, d);
  if (new Date(ms).getUTCFullYear() !== y) return null;
  return { ms, y, m, d, iso: `${match[1]}-${match[2]}-${match[3]}` };
}

function addMonthsUtc(parts, deltaMonths) {
  const total = parts.y * 12 + (parts.m - 1) + deltaMonths;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  const d = Math.min(parts.d, daysInMonth(y, m));
  return Date.UTC(y, m - 1, d);
}

/**
 * Normalize snake_case or camelCase aliases into canonical snake_case fields.
 * Unknown fields are ignored; input is treated strictly as data, never instructions.
 */
export function normalizeCertificateInput(input) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const adverseRaw = pick(src, ['adverse_flags', 'adverseFlags']);
  const metalsRaw = pick(src, ['metals_or_endotoxin_flags', 'metalsOrEndotoxinFlags']);
  return {
    peptide_name: pick(src, ['peptide_name', 'peptideName']),
    batch_id: pick(src, ['batch_id', 'batchId']),
    lab_name: pick(src, ['lab_name', 'labName']),
    coa_date: pick(src, ['coa_date', 'coaDate']),
    purity_percent: pick(src, ['purity_percent', 'purityPercent']),
    identity_mismatch: pick(src, ['identity_mismatch', 'identityMismatch']) === true,
    adverse_flags: nonEmptyFlags(adverseRaw) || nonEmptyFlags(metalsRaw) ? [adverseRaw, metalsRaw].filter(nonEmptyFlags) : [],
    adverse_labels: [...flagLabels(adverseRaw), ...flagLabels(metalsRaw)],
  };
}

function resolveTodayMs(today) {
  if (today instanceof Date && Number.isFinite(today.getTime())) {
    return Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  }
  const parsed = parseIsoDate(today);
  if (parsed) return parsed.ms;
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

/**
 * evaluateCertificate(input, options?) →
 * { spec: 'paperwork-check/0.1', status: 'GOOD'|'GAPS'|'CONTRADICTS',
 *   red_flags: [{ code, plain_reason }], questions_for_clinician: string[], disclaimer }
 *
 * options.today (optional 'YYYY-MM-DD' or Date) pins "today" for deterministic checks.
 */
export function evaluateCertificate(input, options = {}) {
  const norm = normalizeCertificateInput(input);
  const redFlags = [];
  const targetedQuestions = [];
  const seenCodes = new Set();

  const addFlag = (code, plainReason, question) => {
    if (!seenCodes.has(code)) {
      seenCodes.add(code);
      redFlags.push({ code, plain_reason: plainReason });
    }
    if (question && !targetedQuestions.includes(question)) targetedQuestions.push(question);
  };

  // 1 · Identity contradiction flag (explicit boolean from label vs certificate)
  if (norm.identity_mismatch) {
    addFlag(
      'identity_mismatch',
      'Paperwork flags that the product or molecule identity does not match the certificate.',
      'The certificate flags an identity mismatch — what does that mean, and should this be reviewed by a qualified lab or clinician?',
    );
  }

  // 2 · Required identity field: peptide/product name
  if (!nonEmptyText(norm.peptide_name)) {
    addFlag(
      'missing_peptide_name',
      'Product or peptide name is missing on the typed certificate fields.',
      'Which exact substance and label name is this paperwork meant to describe?',
    );
  }

  // 3 · Required batch/lot number
  if (!nonEmptyText(norm.batch_id)) {
    addFlag(
      'missing_batch_id',
      'Batch or lot number is missing — it cannot be matched between the vial label and the certificate.',
      'How can I ask for a certificate tied to a specific lot number, and why does lot matching matter?',
    );
  }

  // 4 · Required laboratory name
  if (!nonEmptyText(norm.lab_name)) {
    addFlag(
      'missing_lab_name',
      'Testing laboratory name is missing — the issuing lab cannot be identified from these fields.',
      'How do I check whether a named testing laboratory is real and accredited (for example ISO/IEC 17025)?',
    );
  }

  // 5 · Purity gates (CONTRADICTS < 80; GAPS < 98 or missing)
  const purity = parsePurity(norm.purity_percent);
  if (purity === null) {
    addFlag(
      'missing_purity',
      'Purity percentage is missing or is not a readable number.',
      'Is a purity figure meaningful without the test method (such as HPLC) and the lab report behind it?',
    );
  } else if (purity < 80) {
    addFlag(
      'purity_below_80',
      `Reported purity (${purity}%) is below 80% — a contradiction flag on the paperwork.`,
      `Reported purity is ${purity}% — how should I understand this number and the rest of the certificate?`,
    );
  } else if (purity < 98) {
    addFlag(
      'purity_below_98',
      `Reported purity (${purity}%) is below the 98% paperwork threshold (though at or above 80%).`,
      `What does a reported purity of ${purity}% tell us — and what does it not tell us about a specific vial?`,
    );
  }

  // 6 · COA date: valid YYYY-MM-DD, not in future, not older than 12 months
  const todayMs = resolveTodayMs(options && options.today);
  const todayDate = new Date(todayMs);
  const todayIso = todayDate.toISOString().slice(0, 10);
  const twelveMonthsAgoMs = addMonthsUtc(
    { y: todayDate.getUTCFullYear(), m: todayDate.getUTCMonth() + 1, d: todayDate.getUTCDate() },
    -12,
  );
  const rawDate = typeof norm.coa_date === 'string' ? norm.coa_date.trim() : norm.coa_date;
  if (rawDate == null || rawDate === '') {
    addFlag(
      'missing_coa_date',
      'Certificate date is missing.',
      'When was this certificate issued, and is there a dated original report from the lab?',
    );
  } else {
    const parsedDate = parseIsoDate(rawDate);
    if (!parsedDate) {
      addFlag(
        'date_invalid',
        'Certificate date is not a valid calendar date in YYYY-MM-DD form.',
        'Is there a dated original certificate with a verifiable issue date?',
      );
    } else if (parsedDate.ms > todayMs) {
      addFlag(
        'date_in_future',
        `Certificate date (${parsedDate.iso}) is in the future relative to ${todayIso}.`,
        'Why would a certificate carry a future date, and how can the issue date be confirmed with the lab?',
      );
    } else if (parsedDate.ms < twelveMonthsAgoMs) {
      addFlag(
        'coa_older_than_12_months',
        `Certificate date (${parsedDate.iso}) is more than 12 months old.`,
        'This certificate is over 12 months old — is newer lot-specific documentation needed, and how would a clinician weigh that?',
      );
    }
  }

  // 7 · Adverse lab flags (endotoxin / sterility / metals or explicit adverse flags)
  if (norm.adverse_flags.length > 0) {
    const detail = norm.adverse_labels.length > 0 ? ` Notes listed: ${norm.adverse_labels.join('; ')}.` : '';
    addFlag(
      'adverse_lab_flags',
      `Adverse lab flags are listed on the certificate (for example endotoxin, metals or sterility notes).${detail}`,
      'The certificate lists adverse lab notes — which of these notes matter most to discuss with a clinician?',
    );
  }

  // Verdict: GOOD only when every gate passes and no red flags or contradictions exist.
  let status = 'GOOD';
  const hasContradiction =
    norm.identity_mismatch || (purity !== null && purity < 80);
  if (hasContradiction) status = 'CONTRADICTS';
  else if (redFlags.length > 0) status = 'GAPS';

  const generalQuestions = [
    'Is this substance approved for human use where I live, and what should I know about unapproved peptides?',
    'A paper certificate cannot prove what is inside a specific vial — is independent testing of that vial worth discussing?',
  ];
  if (status === 'GOOD') {
    generalQuestions.push(
      'Even with consistent paperwork on typed fields, what should I check about my own health, medicines or lab work with you?',
    );
  } else if (status === 'GAPS') {
    generalQuestions.push('Which of these paperwork gaps can be resolved on paper, and which cannot be resolved by paper alone?');
  } else {
    generalQuestions.push('Given these contradictions on paper, what questions should I ask before making any health decision?');
  }

  const questions_for_clinician = [...new Set([...targetedQuestions, ...generalQuestions])];

  return {
    spec: SPEC,
    status,
    red_flags: redFlags,
    questions_for_clinician,
    disclaimer: DISCLAIMER,
  };
}
