// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Fictional sample COA inputs for Peps 🧪 preview cards and tests.
 * Made-up tester data only — no real person, brand, seller or laboratory is named.
 * Dates are derived from `today` so the GOOD / GAPS / CONTRADICTS teaching examples
 * stay stable on any calendar day.
 */

export function todayUtcIso(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function shiftDaysIso(todayIso, deltaDays) {
  const ms = Date.parse(`${todayIso}T00:00:00.000Z`);
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

export function makeSamples(today = todayUtcIso()) {
  return [
    {
      label: 'Sample 1 — paperwork lines up on typed fields',
      note: 'Every required field is filled in: named peptide, batch ID, named lab, recent date, purity 98.6%, no identity or adverse flags.',
      input: {
        peptide_name: 'Fictional Peptide Alpha',
        batch_id: 'FICTIONAL-LOT-001',
        purity_percent: 98.6,
        coa_date: shiftDaysIso(today, -14),
        lab_name: 'Example Lab North (fictional name)',
      },
    },
    {
      label: 'Sample 2 — paperwork has gaps',
      note: 'Batch number is missing and purity is 94.2% (below the 98% threshold, above 80%).',
      input: {
        peptide_name: 'Fictional Peptide Beta',
        batch_id: '',
        purity_percent: 94.2,
        coa_date: shiftDaysIso(today, -20),
        lab_name: 'Example Lab South (fictional name)',
      },
    },
    {
      label: 'Sample 3 — paperwork contradicts itself',
      note: 'Purity looks high (99.1%), yet the explicit identity_mismatch flag says the molecule identity does not match.',
      input: {
        peptide_name: 'Fictional Peptide Gamma',
        batch_id: 'FICTIONAL-LOT-003',
        purity_percent: 99.1,
        coa_date: shiftDaysIso(today, -10),
        lab_name: 'Example Lab West (fictional name)',
        identity_mismatch: true,
      },
    },
  ];
}

export const SAMPLE_INPUTS = makeSamples().map((s) => s.input);
