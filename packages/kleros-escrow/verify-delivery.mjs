// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Deliverable conformance verifier + evidence bundle for ohana-agent-job/0.1.
 *
 * Pure ESM, WebCrypto only (zero imports — browser, Worker and Node 24 safe).
 * SOFTWARE PAPERWORK CONFORMANCE ONLY — never medical advice, lab verification or diagnosis.
 */

export const EVIDENCE_SPEC_ID = 'ohana-agent-evidence/0.1';

const REQUIRED_DISCLAIMER_LITERAL =
  'Paperwork check only — not medical advice, not a lab test, not a recommendation. Talk to a licensed clinician.';

const DEFAULT_STATUSES = ['GOOD', 'GAPS', 'CONTRADICTS'];
const DEFAULT_REQUIRED_FIELDS = [
  'status',
  'disclaimer',
  'red_flags',
  'questions_for_clinician',
  'input_sha256',
  'checked_at',
];
const SPECIFIC_FIELD_CHECKS = new Set(DEFAULT_REQUIRED_FIELDS);

/** Local RFC 8785-style canonical JSON (sorted keys, array order preserved). */
export function jcs(value, seen = new WeakSet()) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('non_finite_number');
    return JSON.stringify(value);
  }
  if (typeof value !== 'object') throw new Error('unsupported_jcs_type');
  if (seen.has(value)) throw new Error('circular_reference');
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return '[' + value.map((v) => (v === undefined ? 'null' : jcs(v, seen))).join(',') + ']';
    }
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + jcs(value[k], seen)).join(',') + '}';
  } finally {
    seen.delete(value);
  }
}

export function wrapDeliverable(verdictObj, jobSpec, { checkedAt = new Date().toISOString() } = {}) {
  const base = verdictObj && typeof verdictObj === 'object' && !Array.isArray(verdictObj) ? verdictObj : {};
  return {
    ...base,
    input_sha256: jobSpec?.input_sha256,
    checked_at: checkedAt,
  };
}

export async function computeDeliverableHash(deliverableObj) {
  const bytes = new TextEncoder().encode(jcs(deliverableObj));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Reason codes (fixed strings — never interpolated, so downstream code can switch on them):
 *   bad_job_spec            jobSpec missing / not an object
 *   bad_job_deadline        jobSpec deadline (ISO string or deadline_epoch) unparseable
 *   not_an_object           deliverable is null, array or non-object
 *   bad_status              status not one of criteria.required_status_values
 *   disclaimer_mismatch     disclaimer !== criteria.required_disclaimer
 *   input_hash_mismatch     deliverable.input_sha256 !== jobSpec.input_sha256
 *   missing_red_flags       red_flags is not an array
 *   bad_clinician_questions questions_for_clinician not an array of strings
 *   invalid_checked_at      checked_at missing or not a parseable date string
 *   late_delivery           deliverable.checked_at > jobSpec.deadline
 *   deadline_passed         nowIso > jobSpec.deadline (checked at verification time past deadline)
 *   missing_required_field  an extra custom entry in criteria.required_fields is absent
 *   verification_error      unexpected internal error while inspecting garbage input
 */
export async function checkDeliverableAgainstSpec(
  jobSpec,
  deliverableObj,
  { nowIso = new Date().toISOString() } = {},
) {
  let deliverableSha = null;
  try {
    if (deliverableObj !== null && deliverableObj !== undefined) {
      deliverableSha = await computeDeliverableHash(deliverableObj);
    }
  } catch {
    deliverableSha = null;
  }

  const reasons = [];
  try {
    if (!jobSpec || typeof jobSpec !== 'object' || Array.isArray(jobSpec)) {
      return { conforms: false, deliverable_sha256: deliverableSha, reasons: ['bad_job_spec'] };
    }

    const criteria =
      jobSpec.deliverable_criteria && typeof jobSpec.deliverable_criteria === 'object'
        ? jobSpec.deliverable_criteria
        : {};
    const statuses = Array.isArray(criteria.required_status_values)
      ? criteria.required_status_values
      : DEFAULT_STATUSES;
    const reqDisclaimer =
      typeof criteria.required_disclaimer === 'string'
        ? criteria.required_disclaimer
        : REQUIRED_DISCLAIMER_LITERAL;
    const requiredFields = Array.isArray(criteria.required_fields)
      ? criteria.required_fields
      : DEFAULT_REQUIRED_FIELDS;

    let deadlineMs =
      typeof jobSpec.deadline === 'string' ? Date.parse(jobSpec.deadline) : NaN;
    if (!Number.isFinite(deadlineMs) && Number.isFinite(Number(jobSpec.deadline_epoch))) {
      deadlineMs = Number(jobSpec.deadline_epoch) * 1000;
    }
    if (!Number.isFinite(deadlineMs)) {
      reasons.push('bad_job_deadline');
    } else {
      const nowMs = typeof nowIso === 'string' ? Date.parse(nowIso) : NaN;
      if (Number.isFinite(nowMs) && nowMs > deadlineMs) reasons.push('deadline_passed');
    }

    if (!deliverableObj || typeof deliverableObj !== 'object' || Array.isArray(deliverableObj)) {
      reasons.push('not_an_object');
      const unique = [...new Set(reasons)];
      return { conforms: false, deliverable_sha256: deliverableSha, reasons: unique };
    }

    if (!statuses.includes(deliverableObj.status)) reasons.push('bad_status');
    if (deliverableObj.disclaimer !== reqDisclaimer) reasons.push('disclaimer_mismatch');
    if (criteria.must_echo_input_sha256 !== false && deliverableObj.input_sha256 !== jobSpec.input_sha256) {
      reasons.push('input_hash_mismatch');
    }
    if (!Array.isArray(deliverableObj.red_flags)) reasons.push('missing_red_flags');
    if (
      !Array.isArray(deliverableObj.questions_for_clinician) ||
      !deliverableObj.questions_for_clinician.every((q) => typeof q === 'string')
    ) {
      reasons.push('bad_clinician_questions');
    }

    const checkedMs =
      typeof deliverableObj.checked_at === 'string' ? Date.parse(deliverableObj.checked_at) : NaN;
    if (!Number.isFinite(checkedMs)) {
      reasons.push('invalid_checked_at');
    } else if (Number.isFinite(deadlineMs) && checkedMs > deadlineMs) {
      reasons.push('late_delivery');
    }

    for (const field of requiredFields) {
      if (typeof field === 'string' && !SPECIFIC_FIELD_CHECKS.has(field) && !(field in deliverableObj)) {
        reasons.push('missing_required_field');
      }
    }

    const unique = [...new Set(reasons)];
    return { conforms: unique.length === 0, deliverable_sha256: deliverableSha, reasons: unique };
  } catch {
    const unique = [...new Set([...reasons, 'verification_error'])];
    return { conforms: false, deliverable_sha256: deliverableSha, reasons: unique };
  }
}

/**
 * Async Kleros evidence bundle (`IArbitrator`/`Evidence` style JSON metadata for
 * software deliverable conformance — not medical advice).
 */
export async function buildEvidenceBundle(
  jobSpec,
  deliverableOrNull,
  reasons,
  { createdAt = new Date().toISOString(), note = '' } = {},
) {
  return {
    name: 'My Agent Family — agent job evidence',
    description:
      'Deliverable conformance evidence (software paperwork check only — not medical advice)',
    spec_id: EVIDENCE_SPEC_ID,
    input_sha256: jobSpec?.input_sha256 ?? null,
    deliverable_sha256: deliverableOrNull ? await computeDeliverableHash(deliverableOrNull) : null,
    reasons: Array.isArray(reasons) ? [...new Set(reasons.map(String))] : [],
    note: String(note ?? ''),
    created_at: createdAt,
    disclaimer: jobSpec?.deliverable_criteria?.required_disclaimer || REQUIRED_DISCLAIMER_LITERAL,
  };
}
