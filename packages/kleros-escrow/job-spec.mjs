// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * ohana-agent-job/0.1 — job specification + canonical data-URI codec.
 *
 * Pure zero-import ESM (browser, Worker and Node 24 safe).
 * `PEPS_REQUIRED_DISCLAIMER` is an exact literal copy of `DISCLAIMER` in
 * `packages/peps/rules.mjs`; tests/kleros.test.mjs asserts strict equality so the
 * two can never silently drift.
 */

export const JOB_SPEC_ID = 'ohana-agent-job/0.1';

export const PEPS_REQUIRED_DISCLAIMER =
  'Paperwork check only — not medical advice, not a lab test, not a recommendation. Talk to a licensed clinician.';

export const SERVICE_DESCRIPTION =
  'Paperwork consistency check on typed certificate fields ONLY. Not medical advice, not lab verification, not diagnosis.';

export const ARBITRATION_SCOPE_NOTE =
  'Dispute is strictly over software deliverable conformance to written spec — never medical diagnosis, treatment or advice.';

export const DEFAULT_REQUIRED_FIELDS = [
  'status',
  'disclaimer',
  'red_flags',
  'questions_for_clinician',
  'input_sha256',
  'checked_at',
];

export const REQUIRED_STATUS_VALUES = ['GOOD', 'GAPS', 'CONTRADICTS'];

export const MAX_JOB_URI_CHARS = 5000;

/**
 * RFC 8785-style canonical JSON (sorted object keys recursively, array order kept,
 * no whitespace). Pure JS.
 */
export function canonicalJson(value, seen = new WeakSet()) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('non_finite_number');
    return JSON.stringify(value);
  }
  if (typeof value !== 'object') throw new Error('unsupported_canonical_type');
  if (seen.has(value)) throw new Error('circular_reference');
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return '[' + value.map((v) => (v === undefined ? 'null' : canonicalJson(v, seen))).join(',') + ']';
    }
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k], seen)).join(',') + '}';
  } finally {
    seen.delete(value);
  }
}

function agentObj(agent, fallbackName) {
  const src = agent && typeof agent === 'object' ? agent : {};
  const name = src.name != null && String(src.name).trim() !== '' ? String(src.name) : fallbackName;
  const out = { name };
  if (src.home != null && String(src.home).trim() !== '') out.home = String(src.home);
  return out;
}

/**
 * buildJobSpec({ service, inputSha256, buyerAgent, sellerAgent, deadlineHours, createdAt })
 */
export function buildJobSpec({
  service = 'peps-coa-paperwork',
  inputSha256,
  buyerAgent,
  sellerAgent,
  deadlineHours = 24,
  createdAt = new Date().toISOString(),
} = {}) {
  if (typeof inputSha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(inputSha256)) {
    throw new Error('bad_input_sha256: expected 64 hex characters');
  }
  if (typeof deadlineHours !== 'number' || !Number.isFinite(deadlineHours) || deadlineHours <= 0) {
    throw new Error('bad_deadline_hours');
  }
  const createdMs = typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(createdMs)) throw new Error('bad_created_at');

  const inputHash = inputSha256.toLowerCase();
  const deadlineMs = createdMs + Math.round(deadlineHours * 3600 * 1000);
  const createdIso = new Date(createdMs).toISOString();
  const deadlineIso = new Date(deadlineMs).toISOString();

  return {
    spec: JOB_SPEC_ID,
    service: String(service),
    input_sha256: inputHash,
    buyer_agent: agentObj(buyerAgent, 'buyer-agent'),
    seller_agent: agentObj(sellerAgent, 'Peps 🧪'),
    created_at: createdIso,
    deadline: deadlineIso,
    deadline_epoch: Math.floor(deadlineMs / 1000),
    service_description: SERVICE_DESCRIPTION,
    deliverable_criteria: {
      required_status_values: [...REQUIRED_STATUS_VALUES],
      required_disclaimer: PEPS_REQUIRED_DISCLAIMER,
      must_echo_input_sha256: true,
      required_fields: [...DEFAULT_REQUIRED_FIELDS],
      deadline_enforced: true,
    },
    arbitration_question: `Did the hired agent deliver a report conforming to the agreed deliverable_criteria for input_sha256 ${inputHash} within the deadline?`,
    arbitration_scope_note: ARBITRATION_SCOPE_NOTE,
  };
}

/**
 * UTF-8 safe base64 using TextEncoder → binary string → btoa (no Node Buffer).
 * Encoding choice: standard RFC 4648 base64 (with `+`/`/` and `=` padding), NOT base64url.
 * In a `data:application/json;base64,<payload>` URI, `+` is literal (never decoded to a
 * space as in form/query encoding) and `,` never appears in standard base64.
 */
export function utf8ToBase64(text) {
  const u8 = new TextEncoder().encode(text);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < u8.length; i += CHUNK) {
    const part = u8.subarray(i, i + CHUNK);
    let chunkStr = '';
    for (let j = 0; j < part.length; j++) chunkStr += String.fromCharCode(part[j]);
    bin += chunkStr;
  }
  return btoa(bin);
}

export function base64ToUtf8(b64) {
  // Accept canonical standard base64; tolerate base64url alphabet & missing padding on input.
  let normalized = String(b64).replace(/-/g, '+').replace(/_/g, '/');
  while (normalized.length % 4 !== 0) normalized += '=';
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) throw new Error('bad_base64');
  const bin = atob(normalized);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: true }).decode(u8);
}

/**
 * serializeJobUri(spec) → data:application/json;base64,<standard base64 of canonical JSON>
 */
export function serializeJobUri(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('bad_job_spec');
  const uri = `data:application/json;base64,${utf8ToBase64(canonicalJson(spec))}`;
  if (uri.length > MAX_JOB_URI_CHARS) throw new Error('job_uri_too_long');
  return uri;
}

/**
 * parseJobUri(uri) → decoded job spec object, or { ipfs_uri: uri } for ipfs:// URIs.
 */
export function parseJobUri(uri) {
  if (typeof uri !== 'string') throw new Error('bad_job_uri');
  if (uri.startsWith('ipfs://')) return { ipfs_uri: uri };
  const prefix = 'data:application/json;base64,';
  if (!uri.startsWith(prefix)) throw new Error('unsupported_job_uri');
  const parsed = JSON.parse(base64ToUtf8(uri.slice(prefix.length)));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad_job_spec_json');
  return parsed;
}
