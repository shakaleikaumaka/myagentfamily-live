// SPDX-License-Identifier: GPL-3.0-or-later
// My Agent Family — browser shell for / and /new.
// External ESM only (built into public/assets/app.js by scripts/build-app.mjs).
// L3 kit is loaded ONLY via dynamic import('/assets/kit-glue.js') at user action time.

import enDict from '../../i18n/en.json' with { type: 'json' };
import zhDict from '../../i18n/zh.json' with { type: 'json' };
import thDict from '../../i18n/th.json' with { type: 'json' };

// Self-contained pure helpers (kept bit-for-bit identical to src/shared.mjs, verified by
// tests/l1-shell.test.mjs). Keeping them local avoids bundling shared.mjs's top-level server
// reserved-name blocklist into public JavaScript (shield names never belong in browser files).
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const ROLES = Object.freeze(['door-steward', 'storyteller', 'helper', 'musician', 'guardian', 'teacher', 'voice', 'reviewer', 'keeper']);
const KEPT_ONCE_LINE = 'opens your family; its page is kept as long as it is kept — if that ever changes we tell you first, and your folder is always yours.';

function slugify(text) {
  return String(text || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 32)
    .replace(/^-+|-+$/g, '');
}

function u8ToB64Url(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64UrlToU8(str) {
  const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 === 0 ? s : s + '='.repeat(4 - (s.length % 4));
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function encodeDraftFragment(obj) {
  return u8ToB64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

function decodeDraftFragment(str) {
  try { return JSON.parse(new TextDecoder().decode(b64UrlToU8(str))); } catch { return null; }
}

const DICTS = { en: enDict, zh: zhDict, th: thDict };

// UI chrome languages: 'en' | 'zh' | 'th'. Accepts stored/browser/bridge spellings like 'zh-CN'.
export function normalizeUiLang(value) {
  const s = String(value || '').trim().toLowerCase().replace(/_/g, '-');
  if (!s) return null;
  if (s === 'zh' || s === 'zh-cn' || s === 'zh-hans' || s === 'zh-sg') return 'zh';
  if (s === 'th' || s === 'th-th') return 'th';
  if (s === 'en' || s.startsWith('en-')) return 'en';
  return null;
}

function htmlLangForUi(uiLang) {
  return uiLang === 'zh' ? 'zh-CN' : uiLang === 'th' ? 'th' : 'en';
}

// Family page language codes stored on the draft: 'en' | 'zh' | 'th'.
// Pure local mirror of normalizeFamilyLang in src/shared.mjs (kept local so shared.mjs blocklist never bundles).
export function normalizeDraftLang(value) {
  if (value === undefined) return 'en';
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase().replace(/_/g, '-');
  if (s === 'en' || s === 'th') return s;
  if (s === 'zh' || s.startsWith('zh-')) return 'zh';
  return null;
}

export const FAMILY_LANG_OPTIONS = Object.freeze(['en', 'zh', 'th']);

// Legend + hint copy kept inline (no new i18n/*.json keys) so Chinese UI never inherits the older "(English / ไทย)" wording.
export const DRAFT_LANG_LEGEND = Object.freeze({
  en: 'Family language',
  zh: '家庭语言',
  th: 'ภาษาของครอบครัว'
});
export const DRAFT_LANG_HINT = Object.freeze({
  en: 'English · 中文 · ไทย — the language of your public family page.',
  zh: 'English · 中文 · ไทย —— 你公开家庭页面使用的语言。',
  th: 'English · 中文 · ไทย — ภาษาของหน้าครอบครัวสาธารณะของคุณ'
});
export const DRAFT_LANG_ERROR = Object.freeze({
  en: 'Language must be en (English), zh (中文), or th (ไทย).',
  zh: '语言必须是 en（English）、zh（中文）或 th（ไทย）。',
  th: 'ภาษาต้องเป็น en (English), zh (中文) หรือ th (ไทย)'
});

export const KEPT_ONCE_TEXT = KEPT_ONCE_LINE;
export const DIARY_FORMAT = 'ohana-note/0.1';
export const DIARY_KDF = 'PBKDF2-SHA256-200000';
export const DIARY_NOTE_TEXT = 'encrypted locally in your browser; we never see your note or passphrase';
export const AGENT_PROMPT_TEXT = 'Go to myagentfamily.com/agents.md and help us start our family.';
export const HOME_OPTIONS = Object.freeze(['muse', 'grok', 'claude', 'gemini', 'deepseek', 'qwen', 'mistral', 'other']);
export const DEFAULT_AGENTS = Object.freeze([
  Object.freeze({ name: 'Jai', emoji: '💛', role: 'voice', home: 'muse' }),
  Object.freeze({ name: 'Kiri', emoji: '🦉', role: 'reviewer', home: 'grok' }),
  Object.freeze({ name: 'Nalu', emoji: '🌺', role: 'keeper', home: 'claude' })
]);

const DEFAULT_PLAN = Object.freeze({
  price_usd: 12,
  period: 'once',
  pay_to: '0x25965899f4600b3AA5362ee4f34be95E5E62c934',
  pay_to_label: 'osoartist.eth',
  chain_id: 8453,
  asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  price_units: '12000000',
  network_v1: 'base',
  paused: false,
  plain_enabled: false
});

// ---------------------------------------------------------------------------
// Pure helpers (also unit-tested directly in Node via tests/l1-shell.test.mjs)
// ---------------------------------------------------------------------------

export function shortAddress(addr) {
  const s = String(addr || '');
  return s.length >= 12 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s;
}

export function shortTxHash(tx) {
  const s = String(tx || '');
  return s.length >= 14 ? `${s.slice(0, 8)}…${s.slice(-6)}` : s;
}

export function formatReceiptTime(iso, lang = 'en') {
  let d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) d = new Date();
  const opts = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' };
  const locale = lang === 'th' ? 'th-TH' : normalizeUiLang(lang) === 'zh' ? 'zh-CN' : 'en-GB';
  const base = new Intl.DateTimeFormat(locale, opts).format(d);
  if (lang === 'th') {
    const westernYear = new Intl.DateTimeFormat('en-GB', { year: 'numeric', timeZone: 'Asia/Bangkok' }).format(d);
    return `${base} (${westernYear})`;
  }
  return base;
}

function cleanName(v, max) {
  const s = String(v ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!s || s.length > max || /[<>\u0000-\u001f\u007f]/.test(s)) return null;
  return s;
}

// Local form validation for the wizard UI. Normalizes draft identically to shared.validateDraft
// (without bundling the server's reserved-name blocklist into client JS — GET /api/slug/<slug> and
// L3's server-verified validateDraft enforce reserved names). Never strips values from return,
// but callers MUST use publicDraftForLink() before any URL or wire payload.
export function validateDraftLocal(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'bad_body', key: 'err.name', message: 'Send a family object.' };
  }
  const name = cleanName(body.name, 40);
  if (!name || name.length < 2) {
    return { ok: false, error: 'bad_name', field: 'family-name', key: 'err.name', message: enDict['err.name'] };
  }
  const slug = body.slug !== undefined && body.slug !== '' ? String(body.slug).trim().toLowerCase() : slugify(name);
  if (!SLUG_RE.test(slug) || slug.includes('--') || slug.length < 2 || slug.length > 32) {
    return { ok: false, error: 'bad_slug', field: 'slug-input', key: 'err.slug', message: enDict['err.slug'] };
  }
  const lang = normalizeDraftLang(body.lang);
  if (!lang) return { ok: false, error: 'bad_lang', field: 'draft-lang-en', key: 's1.langLegend', message: 'Language must be en, zh, or th.' };
  let steward;
  if (body.steward !== undefined && body.steward !== null && String(body.steward).trim() !== '') {
    steward = cleanName(body.steward, 24);
    if (!steward) return { ok: false, error: 'bad_steward', field: 'steward-name', key: 'err.steward', message: enDict['err.steward'] };
  }
  if (!Array.isArray(body.agents) || body.agents.length < 1 || body.agents.length > 5) {
    return { ok: false, error: 'bad_agents', key: 'err.agents', message: enDict['err.agents'] };
  }
  const agents = [];
  const seenSlugs = new Set();
  for (let i = 0; i < body.agents.length; i++) {
    const a = body.agents[i] || {};
    const aname = cleanName(a.name, 24);
    if (!aname) return { ok: false, error: 'bad_agent_name', field: `agent-name-${i}`, key: 'err.agentName', message: enDict['err.agentName'] };
    let role = String(a.role || 'helper').toLowerCase().replace(/[ _]+/g, '-');
    if (!ROLES.includes(role)) return { ok: false, error: 'bad_role', field: `agent-role-${i}`, key: 's1.role', message: enDict['s1.role'] };
    let aslug = a.slug ? slugify(a.slug) : slugify(aname) || ('agent-' + (i + 1));
    if (!SLUG_RE.test(aslug)) aslug = 'agent-' + (i + 1);
    if (seenSlugs.has(aslug)) aslug = (aslug.slice(0, 27) + '-' + (i + 1)).replace(/-{2,}/g, '-');
    seenSlugs.add(aslug);
    const emoji = String(a.emoji || '🌺').trim().slice(0, 16) || '🌺';
    let home = String(a.home || 'other').toLowerCase().trim();
    if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(home)) home = 'other';
    agents.push({ slug: aslug, name: aname, emoji, role, home });
  }
  const draft = { slug, name, lang, agents, values_public: false };
  if (steward) draft.steward = steward;
  if (body.values !== undefined && body.values !== null) {
    const values = String(body.values).replace(/\u0000/g, '').slice(0, 2000);
    if (values) draft.values = values;
  }
  if (body.made_by && typeof body.made_by === 'object' && !Array.isArray(body.made_by)) {
    const ag = cleanName(body.made_by.agent, 60) || 'agent';
    const model = cleanName(body.made_by.model, 80);
    const lab = cleanName(body.made_by.lab, 40);
    draft.made_by = { agent: ag, ...(model ? { model } : {}), ...(lab ? { lab } : {}) };
  }
  return { ok: true, draft };
}

// Public words ONLY — never values, never owner_pub, never keys. Safe for URL fragments and links.
export function publicDraftForLink(draft) {
  const out = {
    slug: String(draft.slug || slugify(draft.name) || 'family'),
    name: String(draft.name || ''),
    lang: normalizeDraftLang(draft.lang) || 'en',
    agents: (Array.isArray(draft.agents) ? draft.agents : []).slice(0, 5).map((a) => ({
      slug: a.slug ? String(a.slug) : slugify(a.name || 'agent'),
      name: String(a.name || ''),
      emoji: String(a.emoji || '🌺'),
      role: String(a.role || 'helper'),
      home: String(a.home || 'other')
    }))
  };
  if (draft.steward) out.steward = String(draft.steward).slice(0, 24);
  if (draft.made_by && typeof draft.made_by.agent === 'string') {
    out.made_by = { agent: String(draft.made_by.agent).slice(0, 60) };
  }
  return out;
}

export function buildMetaMaskUniversalLink(host, draft) {
  const pub = publicDraftForLink(draft);
  const d = encodeURIComponent(encodeDraftFragment(pub));
  return `https://metamask.app.link/dapp/${host}/new?pay=1&d=${d}`;
}

export function buildTrustUniversalLink(host, draft) {
  const pub = publicDraftForLink(draft);
  const target = `https://${host}/new?pay=1&d=${encodeURIComponent(encodeDraftFragment(pub))}`;
  return `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(target)}`;
}

function toStdB64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  return btoa(bin);
}

function fromB64Loose(str) {
  let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  while (s.length % 4 !== 0) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveDiaryKey(passphrase, saltBytes) {
  const subtle = globalThis.crypto.subtle;
  const baseKey = await subtle.importKey('raw', new TextEncoder().encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: 200000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptDiaryNote(plaintext, passphrase) {
  if (typeof plaintext !== 'string') throw new Error('note must be text');
  if (!passphrase || !String(passphrase).length) throw new Error('passphrase required');
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveDiaryKey(passphrase, salt);
  const ct = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return {
    format: DIARY_FORMAT,
    kdf: DIARY_KDF,
    salt_b64: toStdB64(salt),
    iv_b64: toStdB64(iv),
    ciphertext_b64: toStdB64(new Uint8Array(ct)),
    note: DIARY_NOTE_TEXT
  };
}

export async function decryptDiaryNote(envelope, passphrase) {
  if (!envelope || typeof envelope !== 'object' || envelope.format !== DIARY_FORMAT) {
    throw new Error('unsupported note format');
  }
  if (!passphrase || !String(passphrase).length) throw new Error('passphrase required');
  const salt = fromB64Loose(envelope.salt_b64);
  const iv = fromB64Loose(envelope.iv_b64);
  const ct = fromB64Loose(envelope.ciphertext_b64);
  if (salt.length !== 16 || iv.length !== 12 || ct.length < 16) throw new Error('invalid note envelope sizes');
  const key = await deriveDiaryKey(passphrase, salt);
  const plain = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return new TextDecoder().decode(plain);
}

// Sanitize any displayed status/error string so a raw browser network error is never shown.
export function cleanStatusText(msg, fallback) {
  const s = String(msg ?? '').trim();
  if (!s || /load\s*failed/i.test(s)) return fallback;
  return s;
}

// ---------------------------------------------------------------------------
// Browser application (runs only in a document)
// ---------------------------------------------------------------------------

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  startBrowserApp();
}

function startBrowserApp() {
  const $ = (id) => document.getElementById(id);
  let uiLang = detectInitialLang();
  const pageCallbacks = { lang: [] };

  function detectInitialLang() {
    try {
      const saved = normalizeUiLang(window.localStorage.getItem('maf-lang'));
      if (saved) return saved;
      // The ʻŌlelo bridge remembers the chosen language across every ʻohana door.
      const olelo = normalizeUiLang(window.localStorage.getItem('olelo'));
      if (olelo) return olelo;
    } catch { /* storage disabled — ignore */ }
    const nav = String((typeof navigator !== 'undefined' && navigator.language) || 'en').toLowerCase();
    return nav.startsWith('th') ? 'th' : nav.startsWith('zh') ? 'zh' : 'en';
  }

  function t(key, vars = {}) {
    const dict = DICTS[uiLang] || enDict;
    let s = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : (enDict[key] ?? key);
    for (const [k, v] of Object.entries(vars)) {
      s = s.split(`{${k}}`).join(String(v));
    }
    return s;
  }

  function applyLang(lang, { persist = true } = {}) {
    uiLang = normalizeUiLang(lang) || 'en';
    document.documentElement.lang = htmlLangForUi(uiLang);
    // Honest AI-review note: Thai note on Thai only, Chinese AI-translation note on Chinese, hidden on English.
    const aiNote = document.getElementById('footer-ai-note');
    if (aiNote) {
      const noteKey = uiLang === 'th' ? 'footer.thaiAiNote' : uiLang === 'zh' ? 'footer.zhAiNote' : null;
      aiNote.hidden = !noteKey;
      if (noteKey) aiNote.setAttribute('data-i18n', noteKey);
    }
    for (const el of document.querySelectorAll('[data-i18n]')) {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    }
    for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.setAttribute('placeholder', t(key));
    }
    for (const btn of document.querySelectorAll('[data-lang-btn]')) {
      btn.setAttribute('aria-pressed', btn.getAttribute('data-lang') === uiLang ? 'true' : 'false');
    }
    if (persist) {
      try { window.localStorage.setItem('maf-lang', uiLang); } catch { /* ignore */ }
    }
    for (const fn of pageCallbacks.lang) {
      try { fn(uiLang); } catch { /* never break UI on a listener */ }
    }
    // Runs after callbacks so the inline legend/hint always override the older zh.json legend string.
    const langLegend = document.querySelector('legend[data-i18n="s1.langLegend"]');
    if (langLegend) langLegend.textContent = DRAFT_LANG_LEGEND[uiLang] || DRAFT_LANG_LEGEND.en;
    const langHint = document.getElementById('draft-lang-hint');
    if (langHint) langHint.textContent = DRAFT_LANG_HINT[uiLang] || DRAFT_LANG_HINT.en;
  }

  function bridgeCodeForUi(uiCode) {
    return uiCode === 'zh' ? 'zh-CN' : uiCode;
  }

  function isMachineTranslated() {
    return /\btranslated-(ltr|rtl)\b/.test(document.documentElement.className || '');
  }

  // Leaving a Google-machine-translated DOM for a hand-made native language: one clean reload so Google's
  // async restore cannot overwrite <html lang> or leave half-restored strings/placeholders behind.
  function reloadToNative(uiCode) {
    if (!isMachineTranslated()) return false;
    try {
      const last = Number(window.sessionStorage.getItem('maf-lang-reload') || '0');
      if (Date.now() - last < 5000) return false; // never loop reloads
      window.sessionStorage.setItem('maf-lang-reload', String(Date.now()));
    } catch { /* storage disabled — fresh load has no translated-* class anyway */ }
    try {
      window.localStorage.setItem('maf-lang', uiCode);
      window.localStorage.setItem('olelo', bridgeCodeForUi(uiCode));
    } catch { /* ignore */ }
    window.location.reload();
    return true;
  }

  // Called by window.oleloNative (set in /assets/olelo-native.js before async lang.js runs).
  // Never calls back into window.olelo.set — lang.js already knows the choice, so there is no loop.
  window.__mafSetLang = function (code, opts = {}) {
    const l = normalizeUiLang(code) || 'en';
    let persist = true;
    if (opts && opts.fromBridge) {
      let o = null;
      try { o = window.olelo && typeof window.olelo.get === 'function' ? window.olelo.get() : null; } catch { /* ignore */ }
      // Bridge reset the page to its English base before machine-translating into o: do not reload, do not persist.
      if (o && bridgeCodeForUi(l) !== o) {
        applyLang(l, { persist: false });
        return;
      }
      if (reloadToNative(l)) return;
    }
    applyLang(l, { persist });
  };

  // If lang.js already ran oleloNative.set() while this module was still loading, honour that choice.
  if (window.__mafLangWant && window.__mafLangWant.lang) {
    const wanted = normalizeUiLang(window.__mafLangWant.lang);
    if (wanted) uiLang = wanted;
    window.__mafLangWant = null;
  }

  function pushLangToBridge(uiCode) {
    const bridgeCode = bridgeCodeForUi(uiCode);
    try {
      if (window.olelo && typeof window.olelo.set === 'function') {
        if (window.olelo.get() !== bridgeCode) window.olelo.set(bridgeCode);
      } else {
        window.localStorage.setItem('olelo', bridgeCode);
      }
    } catch { /* bridge not ready or storage disabled — maf-lang is already saved */ }
  }

  for (const btn of document.querySelectorAll('[data-lang-btn]')) {
    btn.addEventListener('click', () => {
      const next = normalizeUiLang(btn.getAttribute('data-lang')) || 'en';
      if (reloadToNative(next)) return;
      applyLang(next);
      pushLangToBridge(next);
    });
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(String(text));
        return true;
      }
    } catch { /* fall through to textarea copy */ }
    let ta = null;
    try {
      ta = document.createElement('textarea');
      ta.value = String(text);
      ta.setAttribute('readonly', '');
      ta.style.width = '1px';
      ta.style.height = '1px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      return Boolean(document.execCommand('copy'));
    } catch {
      return false;
    } finally {
      if (ta && ta.parentNode) ta.parentNode.removeChild(ta);
    }
  }

  function downloadBlob(data, filename, mimeType) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 30000);
  }

  async function fetchJson(url, opts = {}, timeoutMs = 10000) {
    const signal = opts.signal || AbortSignal.timeout(timeoutMs);
    const res = await fetch(url, { ...opts, signal });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { ok: res.ok, status: res.status, data };
  }

  function setStatus(node, message, isError = false) {
    if (!node) return;
    node.textContent = message || '';
    node.classList.toggle('is-error', Boolean(isError));
  }

  function flashButtonLabel(btn, tempText, restoreText, ms = 2000) {
    if (!btn) return;
    btn.textContent = tempText;
    window.setTimeout(() => { btn.textContent = restoreText; }, ms);
  }

  // Shared Peer cash-out preview binder (Treasury on home, Step 2 Peer option, Step 3 receipt).
  function bindCashoutPreview(linkId, resultId) {
    const link = $(linkId);
    const box = $(resultId);
    if (!link || !box) return;
    link.addEventListener('click', async (e) => {
      e.preventDefault();
      box.hidden = false;
      box.textContent = '…';
      try {
        const { data } = await fetchJson('/api/peer/cashout?platform=revolut&currency=USD', {}, 12000);
        const parts = [];
        if (data && typeof data.display === 'string' && data.display.trim()) parts.push(data.display);
        if (data && typeof data.note === 'string' && data.note.trim()) parts.push(data.note);
        if (data && typeof data.eta_note === 'string' && data.eta_note.trim()) parts.push(data.eta_note);
        if (!parts.length) parts.push('No fresh estimate right now — check Peer directly.');
        parts.push(`(${t('tre.previewOnly')})`);
        box.replaceChildren(...parts.map((s) => el('p', null, s)));
      } catch {
        box.textContent = 'Peer estimate is unreachable right now — check Peer directly.';
      }
    });
  }

  // -------------------------------------------------------------------------
  // Home page
  // -------------------------------------------------------------------------
  if ($('born-counter')) {
    let bornCount = null;
    const renderBorn = () => {
      const p = $('born-counter');
      if (bornCount === 0) {
          p.textContent = t('home.bornZero');
        } else if (bornCount !== null && typeof bornCount === 'number') {
        p.textContent = t('home.bornCount', { count: bornCount });
      } else {
        p.textContent = t('home.bornDefault');
      }
    };
    pageCallbacks.lang.push(renderBorn);
    renderBorn();

    fetchJson('/health', {}, 8000)
      .then(({ data }) => {
        if (data && typeof data.born_count === 'number') {
          bornCount = data.born_count;
          renderBorn();
        }
      })
      .catch(() => { /* keep honest default line */ });

    const copyBtn = $('copy-agent-prompt-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const ok = await copyText(AGENT_PROMPT_TEXT);
        if (ok) flashButtonLabel(copyBtn, t('common.copied'), t('agents.copy'), 2000);
      });
    }

    // Treasury multi-rail summary: Suby live vs connecting
    const subyBadge = $('treasury-suby-badge');
    const renderSubyBadge = (live) => {
      if (!subyBadge) return;
      subyBadge.textContent = live ? t('tre.subyWordLive') : t('tre.subyWordConnecting');
      subyBadge.setAttribute('data-live', live ? 'true' : 'false');
    };
    renderSubyBadge(false);
    fetchJson('/api/suby/config', {}, 8000)
      .then(({ ok, data }) => {
        const live = Boolean(ok && data && (data.paylink_url || data.checkout_enabled));
        renderSubyBadge(live);
      })
      .catch(() => renderSubyBadge(false));

    // Treasury Peer live quote
    fetchJson('/api/peer/quote?platform=revolut&currency=USD', {}, 10000)
      .then(({ data }) => {
        const rate = $('treasury-peer-rate');
        const link = $('treasury-peer-link');
        if (data && typeof data.display === 'string' && data.display.trim() && rate) {
          rate.textContent = data.display;
        }
        if (data && typeof data.buy_url === 'string' && data.buy_url.startsWith('https://') && link) {
          link.setAttribute('href', data.buy_url);
        }
      })
      .catch(() => { /* keep plain Get USDC with Peer link */ });

    bindCashoutPreview('cashout-preview-link', 'cashout-preview-result');

    // Diary — REAL WebCrypto PBKDF2 200k + AES-GCM local roundtrip
    const diaryStatus = $('diary-status');
    const encBtn = $('diary-save-btn');
    const fileInput = $('diary-file');
    const openedWrap = $('diary-opened-wrap');
    const openedPre = $('diary-opened');
    let lastEnvelope = null;

    if (encBtn) {
      encBtn.addEventListener('click', async () => {
        const note = ($('diary-note') && $('diary-note').value) || '';
        const pass = ($('diary-pass') && $('diary-pass').value) || '';
        if (!note.trim() || !pass) {
          setStatus(diaryStatus, t('err.diaryEmpty'), true);
          return;
        }
        encBtn.disabled = true;
        setStatus(diaryStatus, t('status.diaryEnc'), false);
        try {
          const envelope = await encryptDiaryNote(note, pass);
          lastEnvelope = envelope;
          downloadBlob(JSON.stringify(envelope, null, 2), 'my-family-diary-note.ohana-note.json', 'application/json');
          setStatus(diaryStatus, t('status.diaryEncOk'), false);
        } catch {
          setStatus(diaryStatus, t('err.diaryDec'), true);
        } finally {
          encBtn.disabled = false;
        }
      });
    }

    const openEnvelope = async (envelope) => {
      const pass = ($('diary-pass') && $('diary-pass').value) || '';
      if (!pass) {
        setStatus(diaryStatus, t('err.diaryEmpty'), true);
        return;
      }
      try {
        const text = await decryptDiaryNote(envelope, pass);
        if (openedPre) openedPre.textContent = text;
        if (openedWrap) openedWrap.hidden = false;
        setStatus(diaryStatus, t('status.diaryDecOk'), false);
      } catch {
        if (openedWrap) openedWrap.hidden = true;
        setStatus(diaryStatus, t('err.diaryDec'), true);
      }
    };

    if (fileInput) {
      fileInput.addEventListener('change', async () => {
        const f = fileInput.files && fileInput.files[0];
        if (!f) return;
        try {
          const raw = await f.text();
          const env = JSON.parse(raw);
          lastEnvelope = env;
          await openEnvelope(env);
        } catch {
          lastEnvelope = null;
          if (openedWrap) openedWrap.hidden = true;
          setStatus(diaryStatus, t('err.diaryDec'), true);
        } finally {
          // Allow re-picking the same file after fixing the passphrase.
          fileInput.value = '';
        }
      });
    }

    const passInput = $('diary-pass');
    if (passInput) {
      passInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && lastEnvelope && openedWrap && openedWrap.hidden) {
          e.preventDefault();
          openEnvelope(lastEnvelope);
        }
      });
    }

    applyLang(uiLang, { persist: false });
  }

  // -------------------------------------------------------------------------
  // Three-step /new wizard
  // -------------------------------------------------------------------------
  if ($('new-root')) {
    const state = {
      step: 1,
      agents: DEFAULT_AGENTS.map((a) => ({ ...a })),
      lang: uiLang === 'th' ? 'th' : uiLang === 'zh' ? 'zh' : 'en',
      slugTouched: false,
      slugState: null,
      slugCheckedFor: '',
      values: '',
      madeBy: null,
      payMode: 'eip3009',
      selectedRail: 'crypto',
      busy: false,
      session: null,
      lastResult: null,
      lastFamilyName: '',
      lastPaySlug: '',
      peerLoaded: false,
      subyConfig: null,
      subyPollTimer: null,
      subyPollActive: false,
      subyReturnSlug: '',
      subyStatusKey: ''
    };

    const giftState = {
      linkMode: false,
      birthAttempted: false,
      checkedKey: null,
      checkSeq: 0,
      homeParent: null,
      homeNext: null
    };

    let planCfg = { ...DEFAULT_PLAN };
    const walletMap = new Map();
    let slugTimer = null;
    let slugSeq = 0;

    const loadKit = (() => {
      let promise = null;
      return () => {
        if (!promise) {
          promise = import('/assets/kit-glue.js').catch((err) => {
            promise = null;
            throw err;
          });
        }
        return promise;
      };
    })();

    // ---- Language radio sync (family page language vs UI chrome language) ----
    function syncDraftLangRadio() {
      const cur = normalizeDraftLang(state.lang) || 'en';
      if ($('draft-lang-en')) $('draft-lang-en').checked = cur === 'en';
      if ($('draft-lang-zh')) $('draft-lang-zh').checked = cur === 'zh';
      if ($('draft-lang-th')) $('draft-lang-th').checked = cur === 'th';
    }

    for (const radio of document.querySelectorAll('input[name="draft-lang"]')) {
      radio.addEventListener('change', () => {
        state.lang = normalizeDraftLang(radio.value) || 'en';
        if (radio.checked) syncDraftLangRadio();
      });
    }

    pageCallbacks.lang.push((lang) => {
      // Family page language is en|zh|th on the backend; mirror UI chrome switches the way en/th already did.
      if (lang === 'th' || lang === 'zh' || lang === 'en') state.lang = lang;
      syncDraftLangRadio();
      syncAgentsFromDom();
      renderAgentRows();
      renderMadeBy();
      renderSlugStatus();
      renderPayModeUi();
      renderWalletButtons();
      renderSubyCard();
      renderRailSelector();
      renderGiftLangState();
      if (state.step === 3 && state.lastResult) renderStep3Texts();
    });

    // ---- Agent rows ----
    function syncAgentsFromDom() {
      const cards = document.querySelectorAll('#agent-list .agent-card');
      if (!cards.length) return;
      const next = [];
      for (const card of cards) {
        const idx = Number(card.getAttribute('data-index'));
        const prev = state.agents[idx] || {};
        const read = (field, fallback) => {
          const input = card.querySelector(`[data-field="${field}"]`);
          return input ? input.value : fallback;
        };
        next.push({
          slug: prev.slug || '',
          emoji: read('emoji', prev.emoji || '🌺'),
          name: read('name', prev.name || ''),
          role: read('role', prev.role || 'helper'),
          home: read('home', prev.home || 'other')
        });
      }
      if (next.length) state.agents = next;
    }

    function homeLabel(home) {
      const map = { muse: 'Muse', grok: 'Grok', claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek', qwen: 'Qwen', mistral: 'Mistral', llama: 'Llama', taurus: 'Taurus' };
      if (home === 'other') return uiLang === 'th' ? 'อื่น ๆ (Other)' : uiLang === 'zh' ? '其他 (Other)' : 'Other';
      return map[home] || (home ? home.charAt(0).toUpperCase() + home.slice(1) : 'Other');
    }

    function renderAgentRows() {
      const list = $('agent-list');
      if (!list) return;
      list.replaceChildren();
      state.agents.forEach((agent, i) => {
        const card = el('div', 'agent-card');
        card.setAttribute('data-index', String(i));

        const head = el('div', 'agent-card-head');
        head.appendChild(el('strong', null, t('s1.agentN', { n: i + 1 })));
        if (state.agents.length > 1) {
          const rm = el('button', 'agent-remove-btn', '✕');
          rm.type = 'button';
          rm.setAttribute('aria-label', `${t('s1.removeAgent')} ${agent.name || i + 1}`);
          rm.addEventListener('click', () => {
            if (state.agents.length <= 1) return;
            syncAgentsFromDom();
            state.agents.splice(i, 1);
            renderAgentRows();
            onSlugOrNameEdited(false);
          });
          head.appendChild(rm);
        }
        card.appendChild(head);

        const emojiWrap = el('div', 'field');
        const emojiLabel = el('label', null, t('s1.emoji'));
        const emojiId = `agent-emoji-${i}`;
        emojiLabel.setAttribute('for', emojiId);
        const emojiInput = el('input', 'agent-emoji-input');
        emojiInput.type = 'text';
        emojiInput.id = emojiId;
        emojiInput.maxLength = 16;
        emojiInput.value = agent.emoji || '🌺';
        emojiInput.setAttribute('data-field', 'emoji');
        emojiInput.addEventListener('input', () => { state.agents[i].emoji = emojiInput.value; });
        emojiWrap.append(emojiLabel, emojiInput);

        const nameWrap = el('div', 'field');
        const nameLabel = el('label', null, t('s1.agentName'));
        const nameId = `agent-name-${i}`;
        nameLabel.setAttribute('for', nameId);
        const nameInput = el('input');
        nameInput.type = 'text';
        nameInput.id = nameId;
        nameInput.maxLength = 24;
        nameInput.value = agent.name || '';
        nameInput.setAttribute('data-field', 'name');
        nameInput.addEventListener('input', () => {
          state.agents[i].name = nameInput.value;
          state.agents[i].slug = '';
        });
        nameWrap.append(nameLabel, nameInput);

        const pair = el('div', 'emoji-name-grid');
        pair.append(emojiWrap, nameWrap);
        card.appendChild(pair);

        const roleWrap = el('div', 'field');
        const roleLabel = el('label', null, t('s1.role'));
        const roleId = `agent-role-${i}`;
        roleLabel.setAttribute('for', roleId);
        const roleSel = document.createElement('select');
        roleSel.id = roleId;
        roleSel.setAttribute('data-field', 'role');
        for (const r of ROLES) {
          const opt = el('option', null, t(`role.${r}`));
          opt.value = r;
          roleSel.appendChild(opt);
        }
        roleSel.value = ROLES.includes(agent.role) ? agent.role : 'helper';
        roleSel.addEventListener('change', () => { state.agents[i].role = roleSel.value; });
        roleWrap.append(roleLabel, roleSel);
        card.appendChild(roleWrap);

        const homeWrap = el('div', 'field');
        const homeLabelNode = el('label', null, t('s1.home'));
        const homeId = `agent-home-${i}`;
        homeLabelNode.setAttribute('for', homeId);
        const homeSel = document.createElement('select');
        homeSel.id = homeId;
        homeSel.setAttribute('data-field', 'home');
        const homes = [...HOME_OPTIONS];
        if (agent.home && !homes.includes(agent.home)) homes.splice(homes.length - 1, 0, agent.home);
        for (const h of homes) {
          const opt = el('option', null, homeLabel(h));
          opt.value = h;
          homeSel.appendChild(opt);
        }
        homeSel.value = homes.includes(agent.home) ? agent.home : 'other';
        homeSel.addEventListener('change', () => { state.agents[i].home = homeSel.value; });
        homeWrap.append(homeLabelNode, homeSel);
        card.appendChild(homeWrap);

        list.appendChild(card);
      });
      const addBtn = $('add-agent-btn');
      if (addBtn) addBtn.disabled = state.agents.length >= 5;
      if ($('max-agents-note')) $('max-agents-note').hidden = state.agents.length < 5;
    }

    const addAgentBtn = $('add-agent-btn');
    if (addAgentBtn) {
      addAgentBtn.addEventListener('click', () => {
        syncAgentsFromDom();
        if (state.agents.length >= 5) return;
        const extras = [
          { name: 'Milo', emoji: '🎵', role: 'musician', home: 'gemini' },
          { name: 'Sora', emoji: '🌿', role: 'helper', home: 'deepseek' }
        ];
        const n = state.agents.length;
        const tpl = extras[n - 3] || { name: `Agent ${n + 1}`, emoji: '🌱', role: 'helper', home: 'other' };
        state.agents.push({ ...tpl });
        renderAgentRows();
      });
    }

    // ---- Slug line + debounced live availability ----
    function currentSlugRaw() {
      const explicit = ($('slug-input') && $('slug-input').value || '').trim().toLowerCase();
      return explicit || slugify($('family-name') ? $('family-name').value : '');
    }

    function renderSlugStatus() {
      const st = $('slug-status');
      const urlEl = $('slug-url');
      const slug = currentSlugRaw();
      if (urlEl) urlEl.textContent = `myagentfamily.com/f/${slug || '…'}`;
      if (!st) return;
      st.className = 'slug-status';
      const slugFormatOk = SLUG_RE.test(slug) && !slug.includes('--') && slug.length >= 2 && slug.length <= 32;
      if (!slugFormatOk) {
        st.textContent = '';
        return;
      }
      if (state.slugCheckedFor && state.slugCheckedFor !== slug) {
        st.textContent = t('err.slugChecking');
        return;
      }
      switch (state.slugState) {
        case 'free':
          st.textContent = t('err.slugFree');
          st.classList.add('is-free');
          break;
        case 'taken':
          st.textContent = t('err.slugTaken');
          st.classList.add('is-taken');
          break;
        case 'held':
          st.textContent = t('err.slugHeld');
          st.classList.add('is-taken');
          break;
        case 'blocked':
          st.textContent = t('err.slugBlocked');
          st.classList.add('is-taken');
          break;
        default:
          st.textContent = '';
      }
    }

    async function checkSlugNow(slug) {
      const mySeq = ++slugSeq;
      try {
        const { data } = await fetchJson(`/api/slug/${encodeURIComponent(slug)}`, { headers: { accept: 'application/json' } }, 8000);
        if (mySeq !== slugSeq) return;
        if (data && typeof data.state === 'string') {
          state.slugState = data.state;
          state.slugCheckedFor = slug;
        } else {
          state.slugState = null;
        }
      } catch {
        if (mySeq !== slugSeq) return;
        state.slugState = null;
        state.slugCheckedFor = slug;
      }
      renderSlugStatus();
    }

    function scheduleSlugCheck() {
      if (slugTimer) window.clearTimeout(slugTimer);
      const slug = currentSlugRaw();
      const okFormat = SLUG_RE.test(slug) && !slug.includes('--') && slug.length >= 2 && slug.length <= 32;
      if (!okFormat) {
        state.slugState = null;
        renderSlugStatus();
        return;
      }
      renderSlugStatus();
      slugTimer = window.setTimeout(() => checkSlugNow(slug), 350);
    }

    // ---- URL #d= fragment (public words only; values NEVER in URL) ----
    function buildDraftFromInputs({ includeValues = true } = {}) {
      syncAgentsFromDom();
      state.values = ($('values-input') ? $('values-input').value : state.values) || '';
      const body = {
        name: $('family-name') ? $('family-name').value : '',
        slug: ($('slug-input') && $('slug-input').value.trim()) || undefined,
        steward: $('steward-name') ? $('steward-name').value : '',
        lang: state.lang,
        agents: state.agents.map((a) => ({ ...a })),
        values_public: false
      };
      if (includeValues && state.values) body.values = state.values;
      if (state.madeBy) body.made_by = state.madeBy;
      return validateDraftLocal(body);
    }

    function syncUrlDraft({ includeQueryCleanup = false } = {}) {
      try {
        const v = buildDraftFromInputs({ includeValues: false });
        if (!v.ok) return;
        const u = new URL(window.location.href);
        if (includeQueryCleanup) {
          u.searchParams.delete('pay');
          u.searchParams.delete('d');
          u.searchParams.delete('suby');
        }
        u.hash = `d=${encodeDraftFragment(publicDraftForLink(v.draft))}`;
        const next = u.pathname + u.search + u.hash;
        const cur = window.location.pathname + window.location.search + window.location.hash;
        if (next !== cur) window.history.replaceState(null, '', next);
      } catch { /* history unavailable — draft still lives in page */ }
    }

    function onSlugOrNameEdited(nameEdited) {
      if (nameEdited && !state.slugTouched && $('family-name') && $('slug-input')) {
        $('slug-input').value = slugify($('family-name').value);
      }
      scheduleSlugCheck();
    }

    if ($('family-name')) {
      $('family-name').addEventListener('input', () => onSlugOrNameEdited(true));
    }
    if ($('slug-input')) {
      $('slug-input').addEventListener('input', () => {
        state.slugTouched = true;
        onSlugOrNameEdited(false);
      });
      $('slug-input').addEventListener('blur', () => {
        $('slug-input').value = $('slug-input').value.trim().toLowerCase();
        onSlugOrNameEdited(false);
      });
    }

    function renderMadeBy() {
      const box = $('made-by-line');
      if (!box) return;
      if (state.madeBy && state.madeBy.agent) {
        box.textContent = `${t('madeBy.prefix')} ${state.madeBy.agent} ${t('madeBy.machine')}`;
        box.hidden = false;
      } else {
        box.textContent = '';
        box.hidden = true;
      }
    }

    function showPrefillNote(text) {
      const n = $('prefill-note');
      if (!n) return;
      n.textContent = text || '';
      n.hidden = !text;
    }

    // ---- Validation error display ----
    function showStep1Error(v) {
      const err = $('s1-error');
      if (!v || v.ok) {
        if (err) { err.textContent = ''; err.hidden = true; }
        return;
      }
      if (err) {
        err.textContent = v.error === 'bad_lang'
          ? (DRAFT_LANG_ERROR[uiLang] || DRAFT_LANG_ERROR.en)
          : v.key && (DICTS[uiLang][v.key] || enDict[v.key]) ? t(v.key) : v.message;
        err.hidden = false;
      }
      if (v.field && $(v.field) && typeof $(v.field).focus === 'function') {
        try { $(v.field).focus(); } catch { /* ignore */ }
      }
    }

    // ---- Step navigation & indicator ----
    function goToStep(n) {
      state.step = n;
      if ($('new-root')) $('new-root').setAttribute('data-step', String(n));
      for (const s of [1, 2, 3]) {
        const sec = $(`step-${s}`);
        if (sec) sec.hidden = s !== n;
      }
      for (const item of document.querySelectorAll('[data-step-item]')) {
        const isCur = Number(item.getAttribute('data-step-item')) === n;
        if (isCur) item.setAttribute('aria-current', 'step');
        else item.removeAttribute('aria-current');
      }
      for (const tag of document.querySelectorAll('[data-step-now]')) {
        tag.hidden = Number(tag.getAttribute('data-step-now')) !== n;
      }
      const indicator = $('step-indicator');
      if (indicator) indicator.setAttribute('aria-label', t('step.indicatorLabel'));
      if (n === 2) {
        const v = buildDraftFromInputs({ includeValues: false });
        if (v.ok) {
          state.lastPaySlug = v.draft.slug;
          if ($('s2-summary')) $('s2-summary').textContent = `${v.draft.name} · myagentfamily.com/f/${v.draft.slug}/`;
          syncUrlDraft();
        }
        renderPayModeUi();
        renderWalletButtons();
        renderRailSelector();
        if (!state.peerLoaded) {
          state.peerLoaded = true;
          loadPeerQuote('revolut');
        }
        loadPlanAndSuby();
      }
      placeGiftPanel();
      window.scrollTo(0, 0);
    }

    // ---- Plan config & pre-sign disclosure ----
    async function loadPlanConfig() {
      try {
        const { ok, data } = await fetchJson('/plan.json', {}, 8000);
        if (!ok || !data || typeof data !== 'object') return;
        const next = { ...planCfg };
        for (const k of ['pay_to', 'pay_to_label', 'asset', 'network_v1', 'network_caip2']) {
          if (typeof data[k] === 'string' && data[k]) next[k] = data[k];
        }
        if (typeof data.chain_id === 'number' && Number.isFinite(data.chain_id)) next.chain_id = data.chain_id;
        if (data.price_usd !== undefined && Number.isFinite(Number(data.price_usd))) next.price_usd = Number(data.price_usd);
        if (data.price_units !== undefined && /^\d+$/.test(String(data.price_units))) {
          next.price_units = String(data.price_units);
        } else {
          next.price_units = String(Math.round(next.price_usd * 1e6));
        }
        next.plain_enabled = data.plain_enabled === true;
        planCfg = next;
        renderPayModeUi();
        renderWalletButtons();
      } catch { /* keep pinned default plan so pre-sign box always shows */ }
    }

    function preSignValues() {
      return {
        price: String(planCfg.price_usd),
        payLabel: planCfg.pay_to_label || 'osoartist.eth',
        payShort: shortAddress(planCfg.pay_to)
      };
    }

    function renderPayModeUi() {
      const plainOn = Boolean(planCfg && planCfg.plain_enabled === true);
      if (!plainOn && state.payMode === 'plain') state.payMode = 'eip3009';
      const modeBtn = $('mode-toggle');
      if (modeBtn) {
        modeBtn.hidden = !plainOn;
        modeBtn.setAttribute('aria-pressed', state.payMode === 'plain' ? 'true' : 'false');
        modeBtn.textContent = t('s2.plain');
      }
      for (const id of ['eip681-link', 'copy-pay-details-btn', 'mm-link', 'trust-link', 'check-tx-btn']) {
        const el = $(id);
        if (el) el.hidden = !plainOn;
      }
      const txInput = $('tx-hash-input');
      if (txInput) {
        const fieldWrap = txInput.closest('.field');
        if (fieldWrap) fieldWrap.hidden = !plainOn;
      }
      document.querySelectorAll('.hand-note').forEach((el) => { el.hidden = !plainOn; });
      const cbNote = document.querySelector('#no-wallet-block [data-i18n="s2.cbNote"], #no-wallet-block .muted-small');
      if (cbNote) cbNote.hidden = !plainOn;
      for (const anchorId of ['mm-link', 'copy-pay-details-btn']) {
        const anchor = $(anchorId);
        const col = anchor && anchor.parentElement;
        if (col && col.classList && col.classList.contains('btn-col')) col.hidden = !plainOn;
      }

      // Honest no-wallet panel and rail description — never leave plain-transfer instructions when rail is off.
      const noWalletBlock = $('no-wallet-block');
      if (noWalletBlock) {
        const h = noWalletBlock.querySelector('h3');
        const sub = noWalletBlock.querySelector('p');
        if (!plainOn) {
          if (h) { h.removeAttribute('data-i18n'); h.textContent = 'No wallet detected in this browser'; }
          if (sub) { sub.removeAttribute('data-i18n'); sub.textContent = 'Open this page in your wallet app (MetaMask, Coinbase…) to pay by wallet signature — or run free ($0) below.'; }
        } else {
          if (h) { h.setAttribute('data-i18n', 's2.noWallet'); h.textContent = t('s2.noWallet'); }
          if (sub) { sub.setAttribute('data-i18n', 's2.noWalletSub'); sub.textContent = t('s2.noWalletSub'); }
        }
      }
      const optDesc = document.querySelector('[data-rail-card="crypto"] .rail-desc');
      if (optDesc) {
        if (!plainOn) {
          optDesc.removeAttribute('data-i18n');
          optDesc.textContent = 'MetaMask, Coinbase Wallet or any detected wallet — gasless USDC wallet signature (EIP-3009) on Base.';
        } else {
          optDesc.setAttribute('data-i18n', 'rail.opt1Desc');
          optDesc.textContent = t('rail.opt1Desc');
        }
      }

      const text = state.payMode === 'plain' && plainOn
        ? t('s2.presignPlain', preSignValues())
        : t('s2.presignEip', preSignValues());
      if ($('presign-text')) $('presign-text').textContent = text;
      if ($('s1-presign-text')) $('s1-presign-text').textContent = t('s2.presignEip', preSignValues());
      updateNoWalletLinks();
      updateErrorBaseScanDefault();
    }

    const modeToggle = $('mode-toggle');
    if (modeToggle) {
      modeToggle.addEventListener('click', () => {
        if (!planCfg || planCfg.plain_enabled !== true) return;
        state.payMode = state.payMode === 'eip3009' ? 'plain' : 'eip3009';
        renderPayModeUi();
        renderWalletButtons();
      });
    }

    // ---- EIP-6963 wallet discovery + legacy window.ethereum ----
    function addWallet(info, provider) {
      if (!provider || typeof provider.request !== 'function') return;
      for (const existing of walletMap.values()) {
        if (existing.provider === provider) return;
      }
      const name = info && info.name ? String(info.name) : (provider.isMetaMask ? 'MetaMask' : 'Browser wallet');
      const rdns = info && info.rdns ? String(info.rdns) : '';
      if (rdns && walletMap.has(rdns)) return;
      if (provider.isMetaMask && rdns !== 'io.metamask') {
        for (const existing of walletMap.values()) {
          if (existing.provider && existing.provider.isMetaMask) return;
        }
      }
      const key = rdns || `${name}-${walletMap.size + 1}`;
      walletMap.set(key, { info: { name, rdns }, provider });
      renderWalletButtons();
    }

    window.addEventListener('eip6963:announceProvider', (ev) => {
      const detail = ev && ev.detail;
      if (detail && detail.provider) addWallet(detail.info || {}, detail.provider);
    });

    function requestProviders() {
      try { window.dispatchEvent(new Event('eip6963:requestProvider')); } catch { /* ignore */ }
      const eth = window.ethereum;
      if (eth && typeof eth.request === 'function') {
        addWallet({ name: eth.isMetaMask ? 'MetaMask' : 'Browser wallet', rdns: eth.isMetaMask ? 'io.metamask' : '' }, eth);
      }
    }

    requestProviders();
    window.setTimeout(requestProviders, 150);
    window.setTimeout(requestProviders, 600);
    window.addEventListener('load', requestProviders, { once: true });

    function setPayButtonsDisabled(disabled) {
      for (const btn of document.querySelectorAll('.wallet-pay-btn, #check-tx-btn')) {
        btn.disabled = disabled;
      }
    }

    function renderWalletButtons() {
      const box = $('wallet-buttons');
      if (!box) return;
      box.replaceChildren();
      const priceLabel = `$${planCfg.price_usd}`;
      for (const w of walletMap.values()) {
        const label = state.payMode === 'plain'
          ? t('s2.payPlainWith', { price: priceLabel, name: w.info.name })
          : t('s2.payWith', { price: priceLabel, name: w.info.name });
        const btn = el('button', 'btn wallet-pay-btn', label);
        btn.type = 'button';
        btn.disabled = state.busy;
        btn.addEventListener('click', () => onPayWithWallet(w));
        box.appendChild(btn);
      }
      if ($('no-wallet-block')) $('no-wallet-block').hidden = walletMap.size > 0;
      updateNoWalletLinks();
    }

    function updateNoWalletLinks() {
      const v = buildDraftFromInputs({ includeValues: false });
      const draftForLinks = v.ok ? v.draft : {
        slug: 'family', name: 'My Family', lang: 'en',
        agents: DEFAULT_AGENTS.map((a) => ({ ...a }))
      };
      if ($('mm-link')) $('mm-link').setAttribute('href', buildMetaMaskUniversalLink(window.location.host, draftForLinks));
      if ($('trust-link')) $('trust-link').setAttribute('href', buildTrustUniversalLink(window.location.host, draftForLinks));
      if ($('eip681-link')) {
        $('eip681-link').setAttribute(
          'href',
          `ethereum:${planCfg.asset}@${planCfg.chain_id}/transfer?address=${planCfg.pay_to}&uint256=${planCfg.price_units}`
        );
      }
      const plainOn = Boolean(planCfg && planCfg.plain_enabled === true);
      for (const id of ['mm-link', 'trust-link', 'eip681-link']) {
        const n = $(id);
        if (n) n.hidden = !plainOn;
      }
    }

    const copyPayBtn = $('copy-pay-details-btn');
    if (copyPayBtn) {
      copyPayBtn.addEventListener('click', async () => {
        const chainLabel = planCfg.chain_id === 84532 ? 'Base Sepolia' : 'Base';
        const lines = [
          `${planCfg.price_usd} USDC on ${chainLabel} (chain ${planCfg.chain_id}) — once`,
          `To: ${planCfg.pay_to_label} (${planCfg.pay_to})`,
          `USDC token contract: ${planCfg.asset}`,
          `Exact amount (6 decimals): ${planCfg.price_units}`
        ].join('\n');
        const ok = await copyText(lines);
        if (ok) flashButtonLabel(copyPayBtn, t('common.copied'), t('s2.copyPay'), 2000);
      });
    }

    function updateErrorBaseScanDefault(txHash = null) {
      const a = $('pay-error-basescan');
      if (!a) return;
      const base = planCfg.chain_id === 84532 ? 'https://sepolia.basescan.org' : 'https://basescan.org';
      a.setAttribute('href', txHash ? `${base}/tx/${txHash}` : base);
    }

    function setPayStatusText(msg, isError = false) {
      setStatus($('pay-status'), msg, isError);
    }

    function draftWithValues(draft) {
      const d = { ...draft };
      if (state.values) d.values = state.values;
      return d;
    }

    function pubDraftOnly(draft) {
      const d = { ...draft };
      delete d.values;
      delete d.owner_pub;
      return d;
    }

    // ---- Crypto wallet payment via L3 payWithWallet ----
    async function onPayWithWallet(walletEntry) {
      if (state.busy) return;
      const v = buildDraftFromInputs({ includeValues: true });
      if (!v.ok) {
        setPayStatusText(v.key ? t(v.key) : v.message, true);
        $('pay-error-actions').hidden = false;
        return;
      }
      if (state.slugCheckedFor === v.draft.slug && ['taken', 'held', 'blocked'].includes(state.slugState)) {
        setPayStatusText(t('err.slugTakenLong'), true);
        $('pay-error-actions').hidden = false;
        return;
      }
      // Ensure latest public draft survives a wallet app hop in #d= (never values).
      syncUrlDraft();

      state.busy = true;
      setPayButtonsDisabled(true);
      if ($('pay-error-actions')) $('pay-error-actions').hidden = true;
      setPayStatusText(uiLang === 'th' ? 'กำลังเตรียมกุญแจในเบราว์เซอร์นี้…' : uiLang === 'zh' ? '正在你的浏览器中准备钥匙……' : 'Preparing your keys in this browser…', false);
      try {
        const kit = await loadKit();
        if (!state.session) state.session = await kit.createOwnerSession();
        const payFn = kit.payWithWallet || kit.payForFamily;
        if (typeof payFn !== 'function') throw new Error('kit unavailable');
        const res = await payFn({
          session: state.session,
          draft: draftWithValues(v.draft),
          provider: walletEntry.provider,
          mode: state.payMode,
          origin: window.location.origin,
          onStatus: (msg) => {
            if (typeof msg === 'string' && msg) setPayStatusText(cleanStatusText(msg, t('status.checkingTx')), false);
          }
        });
        if (res && res.ok) {
          showStep3({
            ...res,
            name: v.draft.name,
            slug: res.slug || v.draft.slug,
            recovery_text: res.recovery_text || state.session.recovery_text,
            recovery_kid: res.recovery_kid || state.session.recovery_kid,
            family_url: res.family_url || (res.slug ? `/f/${res.slug}/` : null),
            mode: 'paid'
          }, state.session);
        } else {
          setPayStatusText(cleanStatusText(res && res.message, t('err.networkGeneric')), true);
          if ($('pay-error-actions')) $('pay-error-actions').hidden = false;
          updateErrorBaseScanDefault(res && res.txHash ? res.txHash : null);
          if ($('pay-error-basescan')) {
            const showLink = Boolean(res && res.txHash) || (res && ['settle_unknown', 'settle_timeout', 'unverified_onchain'].includes(res.error));
            $('pay-error-basescan').hidden = !showLink;
          }
        }
      } catch {
        setPayStatusText(t('err.networkGeneric'), true);
        if ($('pay-error-actions')) $('pay-error-actions').hidden = false;
        if ($('pay-error-basescan')) $('pay-error-basescan').hidden = true;
      } finally {
        state.busy = false;
        setPayButtonsDisabled(false);
      }
    }

    // ---- By-hand tx hash rail via L3 submitPlainTxHash ----
    async function onCheckTxHash() {
      if (state.busy) return;
      const txHash = ($('tx-hash-input') ? $('tx-hash-input').value : '').trim();
      if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
        setPayStatusText(t('err.badTx'), true);
        return;
      }
      const v = buildDraftFromInputs({ includeValues: true });
      if (!v.ok) {
        setPayStatusText(v.key ? t(v.key) : v.message, true);
        return;
      }
      state.busy = true;
      setPayButtonsDisabled(true);
      if ($('pay-error-actions')) $('pay-error-actions').hidden = true;
      setPayStatusText(t('status.checkingTx'), false);
      try {
        const kit = await loadKit();
        if (!state.session) state.session = await kit.createOwnerSession();
        if (typeof kit.submitPlainTxHash !== 'function') throw new Error('plain submit unavailable');
        const res = await kit.submitPlainTxHash({
          session: state.session,
          draft: draftWithValues(v.draft),
          txHash,
          origin: window.location.origin
        });
        if (res && res.ok) {
          showStep3({
            ...res,
            name: v.draft.name,
            slug: res.slug || v.draft.slug,
            recovery_text: res.recovery_text || state.session.recovery_text,
            recovery_kid: res.recovery_kid || state.session.recovery_kid,
            family_url: res.family_url || (res.slug ? `/f/${res.slug}/` : null),
            receipt: res.receipt || (res.txHash ? res.receipt : null),
            mode: 'paid'
          }, state.session);
        } else {
          setPayStatusText(cleanStatusText(res && res.message, t('err.networkGeneric')), true);
          if ($('pay-error-actions')) $('pay-error-actions').hidden = false;
          updateErrorBaseScanDefault(txHash);
          if ($('pay-error-basescan')) $('pay-error-basescan').hidden = false;
        }
      } catch {
        setPayStatusText(t('err.networkGeneric'), true);
        if ($('pay-error-actions')) $('pay-error-actions').hidden = false;
        updateErrorBaseScanDefault(txHash);
        if ($('pay-error-basescan')) $('pay-error-basescan').hidden = false;
      } finally {
        state.busy = false;
        setPayButtonsDisabled(false);
      }
    }

    const checkTxBtn = $('check-tx-btn');
    if (checkTxBtn) checkTxBtn.addEventListener('click', onCheckTxHash);

    // ---- Free self-run ($0 Commons) — always open ----
    function setFreeButtonsDisabled(disabled) {
      for (const id of ['free-run-btn', 'error-free-btn', 'no-wallet-free-btn']) {
        const b = $(id);
        if (b) b.disabled = disabled;
      }
    }

    async function onRunFree() {
      if (state.busy) return;
      const v = buildDraftFromInputs({ includeValues: true });
      if (!v.ok) {
        showStep1Error(v);
        const msg = v.key ? t(v.key) : v.message;
        setStatus($('free-status'), msg, true);
        if (state.step === 2) setPayStatusText(msg, true);
        return;
      }
      showStep1Error(null);
      state.busy = true;
      setFreeButtonsDisabled(true);
      setStatus($('free-status'), t('status.freeBuilding'), false);
      try {
        const kit = await loadKit();
        const session = await kit.createOwnerSession();
        state.session = session;
        const art = await kit.buildFamilyArtifacts(session, {
          draft: v.draft,
          values: state.values || '',
          origin: window.location.origin,
          planKind: 'free'
        });
        showStep3({
          ...art,
          name: v.draft.name,
          slug: v.draft.slug,
          family_url: null,
          receipt: null,
          mode: 'free-self'
        }, session);
      } catch {
        setStatus($('free-status'), t('err.freeFailed'), true);
        if (state.step === 2) setPayStatusText(t('err.freeFailed'), true);
        if ($('free-card') && typeof $('free-card').scrollIntoView === 'function') {
          try { $('free-card').scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ }
        }
      } finally {
        state.busy = false;
        setFreeButtonsDisabled(false);
      }
    }

    for (const id of ['free-run-btn', 'error-free-btn', 'no-wallet-free-btn']) {
      const b = $(id);
      if (b) b.addEventListener('click', onRunFree);
    }

    // ---- $12 family gift coupon (runs ONLY inside /new #new-root with #gift-panel present) ----
    if ($('gift-code-input') && $('gift-panel')) {
      giftState.homeParent = $('gift-panel').parentNode;
      giftState.homeNext = $('gift-panel').nextSibling;
    }

    function normalizeGiftKey(raw) {
      return String(raw || '').trim().toUpperCase().replace(/[\s-]+/g, '');
    }

    // Gift-link landing (/new?gift=...) shows the gift card above Step 1 so it is immediately visible
    // while naming; on Step 2 it sits in its normal in-flow slot below rails-heading. Never floating.
    function placeGiftPanel() {
      const panel = $('gift-panel');
      if (!panel || !giftState.homeParent) return;
      if (state.step === 1 && giftState.linkMode && !panel.hidden) {
        const s1 = $('step-1');
        if (s1 && s1.parentNode && (panel.parentNode !== s1.parentNode || panel.nextSibling !== s1)) {
          s1.parentNode.insertBefore(panel, s1);
        }
      } else {
        const parent = giftState.homeParent;
        const ref = giftState.homeNext && giftState.homeNext.parentNode === parent ? giftState.homeNext : null;
        const inRightSpot = panel.parentNode === parent && (ref ? panel.nextSibling === ref : panel === parent.lastElementChild);
        if (!inRightSpot) parent.insertBefore(panel, ref);
      }
    }

    function setGiftStatusText(msg, isError = false) {
      setStatus($('gift-status'), msg, isError);
    }

    function showGiftError(msg) {
      const box = $('gift-error');
      const txt = $('gift-error-text');
      if (txt) txt.textContent = msg || '';
      if (box) box.hidden = !msg;
    }

    function syncGiftOpenBtn() {
      const btn = $('gift-open-btn');
      if (!btn) return;
      const cur = $('gift-code-input') ? normalizeGiftKey($('gift-code-input').value) : '';
      btn.disabled = Boolean(state.busy) || !giftState.checkedKey || giftState.checkedKey !== cur;
    }

    function setGiftButtonsDisabled(disabled) {
      for (const id of ['gift-check-btn', 'show-gift-btn']) {
        const b = $(id);
        if (b) b.disabled = disabled;
      }
      syncGiftOpenBtn();
    }

    function renderGiftLangState() {
      if (!$('gift-panel') || !$('gift-code-input')) return;
      syncGiftOpenBtn();
      if (giftState.checkedKey && normalizeGiftKey($('gift-code-input').value) === giftState.checkedKey) {
        setGiftStatusText(t('gift.applied'), false);
      }
    }

    async function checkGiftCode({ allowWhileBusy = false } = {}) {
      if (!$('gift-code-input') || !$('gift-panel')) return { valid: false };
      if (state.busy && !allowWhileBusy) return { valid: false, busy: true };
      const input = $('gift-code-input');
      const raw = input.value || '';
      if (!raw.trim()) {
        giftState.checkedKey = null;
        syncGiftOpenBtn();
        setGiftStatusText(t('gift.empty'), true);
        showGiftError(t('gift.empty'));
        return { valid: false, empty: true };
      }
      const mySeq = ++giftState.checkSeq;
      setGiftStatusText(t('gift.checking'), false);
      showGiftError('');
      if ($('gift-check-btn')) $('gift-check-btn').disabled = true;
      try {
        const { ok, data } = await fetchJson('/api/coupons/check', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code: raw.slice(0, 80) })
        }, 12000);
        if (mySeq !== giftState.checkSeq) return { valid: false, stale: true };
        if (ok && data && data.valid === true) {
          giftState.checkedKey = normalizeGiftKey(raw);
          setGiftStatusText(t('gift.applied'), false);
          showGiftError('');
          return { valid: true };
        }
        giftState.checkedKey = null;
        if (ok && data && data.valid === false) {
          setGiftStatusText(t('gift.invalid'), true);
          showGiftError(t('gift.invalid'));
          return { valid: false, invalid: true };
        }
        setGiftStatusText(t('gift.checkUnavailable'), true);
        showGiftError(t('gift.checkUnavailable'));
        return { valid: false, unavailable: true };
      } catch {
        if (mySeq !== giftState.checkSeq) return { valid: false, stale: true };
        giftState.checkedKey = null;
        setGiftStatusText(t('gift.checkUnavailable'), true);
        showGiftError(t('gift.checkUnavailable'));
        return { valid: false, unavailable: true };
      } finally {
        if (mySeq === giftState.checkSeq) {
          if ($('gift-check-btn')) $('gift-check-btn').disabled = state.busy;
          syncGiftOpenBtn();
        }
      }
    }

    async function onOpenGift() {
      if (state.busy) return;
      state.busy = true; // synchronous double-tap lock before first await — shared with wallet & free flows
      setPayButtonsDisabled(true);
      setFreeButtonsDisabled(true);
      setGiftButtonsDisabled(true);
      showGiftError('');
      try {
        // 1. Confirm code validity via server BEFORE building/sealing any artifacts.
        const codeRes = await checkGiftCode({ allowWhileBusy: true });
        if (!codeRes || !codeRes.valid) {
          // Retry after an interrupted earlier birth: code may already have been consumed by OUR first save.
          // Let the server's idempotent handler confirm and show step 3 (recovery key + zip) instead of hiding it.
          if (!(codeRes && codeRes.invalid && giftState.birthAttempted)) return;
        }

        // 2. Validate local draft before building keys/capsule.
        const v = buildDraftFromInputs({ includeValues: true });
        if (!v.ok) {
          const msg = v.key ? t(v.key) : v.message;
          showStep1Error(v);
          setGiftStatusText(msg, true);
          showGiftError(msg);
          return;
        }
        showStep1Error(null);
        if (state.slugCheckedFor === v.draft.slug && ['taken', 'held', 'blocked'].includes(state.slugState)) {
          const msg = t('err.slugTakenLong');
          setGiftStatusText(msg, true);
          showGiftError(msg);
          return;
        }

        // 3. Build real browser keys + sealed capsule + zip locally, then redeem gift coupon on server.
        setGiftStatusText(t('gift.building'), false);
        const kit = await loadKit();
        if (typeof kit.giftBirth !== 'function') throw new Error('gift kit unavailable');
        if (!state.session) state.session = await kit.createOwnerSession();
        const rawCode = $('gift-code-input') ? $('gift-code-input').value : '';
        giftState.birthAttempted = true;
        const res = await kit.giftBirth({
          session: state.session,
          draft: draftWithValues(v.draft),
          giftCode: rawCode,
          origin: window.location.origin,
          onStatus: (msg) => {
            if (typeof msg === 'string' && msg) setGiftStatusText(cleanStatusText(msg, t('gift.opening')), false);
          }
        });
        if (res && res.ok) {
          giftState.checkedKey = null;
          showGiftError('');
          setGiftStatusText('', false);
          if ($('gift-code-input')) $('gift-code-input').value = '';
          syncGiftOpenBtn();
          showStep3({
            ...res,
            name: v.draft.name,
            slug: res.slug || v.draft.slug,
            recovery_text: res.recovery_text || state.session.recovery_text,
            recovery_kid: res.recovery_kid || state.session.recovery_kid,
            family_url: res.family_url || (res.slug ? `/f/${res.slug}/` : null),
            receipt: res.receipt || null,
            mode: 'gift-coupon'
          }, state.session);
        } else {
          const msg = cleanStatusText(res && res.message, t('gift.birthFailed'));
          setGiftStatusText(msg, true);
          showGiftError(msg);
          if (res && res.error === 'gift_code_unavailable') giftState.checkedKey = null;
          // slug_taken / slug_blocked keep checkedKey so a fresh web name works immediately;
          // $0 self-run card and $12 options are never hidden or disabled after this attempt.
        }
      } catch {
        setGiftStatusText(t('gift.networkError'), true);
        showGiftError(t('gift.networkError'));
      } finally {
        state.busy = false;
        setPayButtonsDisabled(false);
        setFreeButtonsDisabled(false);
        setGiftButtonsDisabled(false);
        syncGiftOpenBtn();
      }
    }

    if ($('show-gift-btn') && $('gift-panel')) {
      $('show-gift-btn').addEventListener('click', () => {
        const panel = $('gift-panel');
        panel.hidden = !panel.hidden;
        $('show-gift-btn').setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
        placeGiftPanel();
      });
    }
    if ($('gift-check-btn')) {
      $('gift-check-btn').addEventListener('click', () => { checkGiftCode().catch(() => {}); });
    }
    if ($('gift-open-btn')) {
      $('gift-open-btn').addEventListener('click', () => { onOpenGift().catch(() => {}); });
    }
    if ($('gift-code-input')) {
      $('gift-code-input').addEventListener('input', () => {
        giftState.checkSeq += 1; // ignore any in-flight check response for older text
        const cur = normalizeGiftKey($('gift-code-input').value);
        if (giftState.checkedKey && giftState.checkedKey !== cur) {
          giftState.checkedKey = null;
          setGiftStatusText(cur ? t('gift.recheck') : '', false);
          showGiftError('');
        }
        syncGiftOpenBtn();
      });
      $('gift-code-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          checkGiftCode().catch(() => {});
        }
      });
    }

    // ---- Multi-rail selector ----
    function subyIsReady() {
      const c = state.subyConfig;
      return Boolean(c && c.checkout_enabled === true);
    }

    function renderRailSelector() {
      const validRails = ['crypto', 'peer'];
      if (subyIsReady()) validRails.push('suby');
      if (!validRails.includes(state.selectedRail)) state.selectedRail = 'crypto';

      for (const btn of document.querySelectorAll('[data-rail-select]')) {
        const rail = btn.getAttribute('data-rail-select');
        const sel = rail === state.selectedRail;
        btn.setAttribute('aria-checked', sel ? 'true' : 'false');
        const card = btn.closest('[data-rail-card]');
        if (card) card.setAttribute('data-selected', sel ? 'true' : 'false');
      }
      for (const panel of document.querySelectorAll('[data-rail-panel]')) {
        const rail = panel.getAttribute('data-rail-panel');
        panel.hidden = rail !== state.selectedRail;
      }
    }

    for (const btn of document.querySelectorAll('[data-rail-select]')) {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const rail = btn.getAttribute('data-rail-select');
        if (rail === 'tempo') return;
        if (rail === 'suby' && !subyIsReady()) return;
        state.selectedRail = rail;
        renderRailSelector();
        if (rail === 'peer' && !state.peerLoaded) {
          state.peerLoaded = true;
          loadPeerQuote('revolut');
        }
      });
    }

    // ---- Suby integration ----
    let subyFetchedAt = 0;

    async function loadSubyConfig(force = false) {
      if (!force && state.subyConfig && Date.now() - subyFetchedAt < 60000) {
        renderSubyCard();
        return;
      }
      try {
        const { ok, data } = await fetchJson('/api/suby/config', {}, 8000);
        state.subyConfig = ok && data ? data : null;
      } catch {
        state.subyConfig = null;
      }
      subyFetchedAt = Date.now();
      renderSubyCard();
      renderRailSelector();
    }

    function renderSubyCard() {
      const ready = subyIsReady();
      const card = $('suby-rail-card');
      if (card) card.setAttribute('data-unconfigured', ready ? 'false' : 'true');

      const selBtn = $('rail-select-suby');
      const title = $('rail-suby-title');
      if (selBtn) {
        selBtn.disabled = !ready;
        selBtn.setAttribute('aria-disabled', ready ? 'false' : 'true');
      }
      if (title) title.textContent = ready ? t('rail.opt2Title') : t('rail.subySoon');

      if ($('suby-unconfigured-box')) $('suby-unconfigured-box').hidden = ready;
      if ($('suby-disabled-btn')) {
        $('suby-disabled-btn').disabled = true;
        $('suby-disabled-btn').setAttribute('aria-disabled', 'true');
        $('suby-disabled-btn').textContent = t('rail.subySoon');
      }

      const c = state.subyConfig || {};
      const paylinkBtn = $('suby-paylink-btn');
      const checkoutBtn = $('suby-checkout-btn');
      if (paylinkBtn) {
        paylinkBtn.hidden = true; // bare paylink has no status_key/claim linkage — never surface as family payment
        paylinkBtn.removeAttribute('href');
        paylinkBtn.textContent = t('rail.subyPaylink');
      }
      if (checkoutBtn) {
        checkoutBtn.hidden = !ready || !c.checkout_enabled;
        checkoutBtn.textContent = t('rail.subyCheckout');
      }
      if (state.selectedRail === 'suby' && !ready) state.selectedRail = 'crypto';
    }

    function setSubyStatus(text, isError = false) {
      setStatus($('suby-status'), text, isError);
    }

    function rememberSubyRef(ref) {
      state.subyReturnSlug = ref.slug || '';
      state.subyStatusKey = ref.status_key || '';
      try {
        if (ref.slug && ref.status_key) {
          window.sessionStorage.setItem('maf-suby-ref', JSON.stringify({ slug: ref.slug, status_key: ref.status_key }));
        }
      } catch { /* sessionStorage unavailable — memory still holds it */ }
    }

    function recallSubyRef(slugFromUrl) {
      if (state.subyStatusKey) return { slug: state.subyReturnSlug, status_key: state.subyStatusKey };
      try {
        const raw = window.sessionStorage.getItem('maf-suby-ref');
        if (raw) {
          const obj = JSON.parse(raw);
          if (obj && typeof obj.slug === 'string' && typeof obj.status_key === 'string') {
            if (!slugFromUrl || obj.slug === slugFromUrl) return obj;
          }
        }
      } catch { /* ignore */ }
      return null;
    }

    function clearSubyRef() {
      state.subyStatusKey = '';
      try { window.sessionStorage.removeItem('maf-suby-ref'); } catch { /* ignore */ }
    }

    async function startSubyCheckout() {
      if (state.busy) return;
      const v = buildDraftFromInputs({ includeValues: false });
      if (!v.ok) {
        setSubyStatus(v.key ? t(v.key) : v.message, true);
        showStep1Error(v);
        return;
      }
      state.busy = true;
      if ($('suby-checkout-btn')) $('suby-checkout-btn').disabled = true;
      if ($('suby-retry-box')) $('suby-retry-box').hidden = true;
      setSubyStatus(t('s2.subyBuilding'), false);
      try {
        const pubDraft = pubDraftOnly(v.draft);
        const { ok, data } = await fetchJson('/api/suby/checkout', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ draft: pubDraft })
        }, 20000);
        if (ok && data && data.ok && typeof data.checkout_url === 'string' && data.checkout_url.startsWith('https://')) {
          rememberSubyRef({ slug: data.slug || v.draft.slug, status_key: data.status_key || '' });
          const msg = t('s2.subyOpening') + " After payment you will write your family's private words on the claim page — words typed earlier are never sent to our server or carried over.";
          setSubyStatus(msg, false);
          if ($('suby-return-banner')) {
            $('suby-return-banner').textContent = msg;
            $('suby-return-banner').hidden = false;
          }
          await new Promise((r) => window.setTimeout(r, 800));
          window.location.href = data.checkout_url;
          return;
        }
        setSubyStatus(t('s2.subyUnavailable'), true);
        if ($('suby-retry-box')) $('suby-retry-box').hidden = false;
      } catch {
        setSubyStatus(t('s2.subyUnavailable'), true);
        if ($('suby-retry-box')) $('suby-retry-box').hidden = false;
      } finally {
        state.busy = false;
        if ($('suby-checkout-btn')) $('suby-checkout-btn').disabled = false;
      }
    }

    if ($('suby-checkout-btn')) $('suby-checkout-btn').addEventListener('click', startSubyCheckout);

    function stopSubyPolling() {
      state.subyPollActive = false;
      if (state.subyPollTimer) {
        window.clearTimeout(state.subyPollTimer);
        state.subyPollTimer = null;
      }
    }

    function isSafeClaimUrl(u) {
      if (typeof u !== 'string' || !u) return false;
      if (u.startsWith('/claim/')) return true;
      try {
        const parsed = new URL(u, window.location.origin);
        return parsed.origin === window.location.origin && parsed.pathname.startsWith('/claim/');
      } catch { return false; }
    }

    async function runSubyReturnFlow({ retry = false } = {}) {
      const params = new URLSearchParams(window.location.search);
      const slugParam = params.get('slug') || state.subyReturnSlug;
      const ref = recallSubyRef(slugParam);
      const slug = (slugParam || (ref && ref.slug) || '').trim();
      const statusKey = (ref && ref.status_key) || '';
      state.subyReturnSlug = slug;
      state.subyStatusKey = statusKey;

      goToStep(2);
      const banner = $('suby-return-banner');
      if (banner) banner.hidden = false;

      const showBoth = (text, isErr = false) => {
        if (banner) { banner.textContent = text; banner.hidden = false; }
        setSubyStatus(text, isErr);
      };

      if (!slug || !statusKey) {
        stopSubyPolling();
        showBoth(t('s2.subyNoKey'), true);
        if ($('suby-retry-box')) $('suby-retry-box').hidden = false;
        if ($('suby-check-again-btn')) $('suby-check-again-btn').hidden = true;
        return;
      }

      stopSubyPolling();
      state.subyPollActive = true;
      if ($('suby-retry-box')) $('suby-retry-box').hidden = true;
      if ($('suby-check-again-btn')) $('suby-check-again-btn').hidden = false;
      showBoth(t('s2.subyConfirming'), false);

      const deadline = Date.now() + 125000;
      const tick = async () => {
        if (!state.subyPollActive) return;
        try {
          const q = `slug=${encodeURIComponent(slug)}&key=${encodeURIComponent(statusKey)}`;
          const { data } = await fetchJson(`/api/suby/status?${q}`, { headers: { accept: 'application/json' } }, 10000);
          if (!state.subyPollActive) return;
          if (data && data.paid === true && isSafeClaimUrl(data.claim_url)) {
            state.subyPollActive = false;
            clearSubyRef();
            showBoth(t('s2.subyConfirmed'), false);
            window.setTimeout(() => { window.location.href = data.claim_url; }, 450);
            return;
          }
          if (data && (data.status === 'expired' || data.status === 'cancelled')) {
            state.subyPollActive = false;
            showBoth(t('s2.subyNoKey'), true);
            if ($('suby-retry-box')) $('suby-retry-box').hidden = false;
            return;
          }
        } catch { /* transient network blip — keep polling until deadline */ }

        if (Date.now() >= deadline) {
          state.subyPollActive = false;
          showBoth(t('s2.subyTimeout'), false);
          if ($('suby-retry-box')) $('suby-retry-box').hidden = false;
          if ($('suby-check-again-btn')) $('suby-check-again-btn').hidden = false;
          return;
        }
        state.subyPollTimer = window.setTimeout(tick, 3000);
      };
      if (!retry || !state.subyPollTimer) {
        state.subyPollTimer = window.setTimeout(tick, retry ? 50 : 800);
      }
    }

    const checkAgainBtn = $('suby-check-again-btn');
    if (checkAgainBtn) checkAgainBtn.addEventListener('click', () => runSubyReturnFlow({ retry: true }));

    const startOverBtn = $('suby-start-over-btn');
    if (startOverBtn) {
      startOverBtn.addEventListener('click', async () => {
        stopSubyPolling();
        if ($('suby-return-banner')) $('suby-return-banner').hidden = true;
        if ($('suby-retry-box')) $('suby-retry-box').hidden = true;
        setSubyStatus('', false);
        await loadSubyConfig(true);
        if (subyIsReady()) {
          state.selectedRail = 'suby';
          renderRailSelector();
          renderSubyCard();
        }
      });
    }

    function loadPlanAndSuby() {
      loadSubyConfig(false);
    }

    // ---- Peer quote on Step 2 ----
    async function loadPeerQuote(platform) {
      const p = platform === 'wise' ? 'wise' : 'revolut';
      try {
        const { data } = await fetchJson(`/api/peer/quote?platform=${p}&currency=USD`, {}, 12000);
        const disp = $('peer-quote-display');
        const link = $('peer-buy-link');
        if (disp) disp.textContent = data && typeof data.display === 'string' && data.display ? data.display : '';
        if (link) {
          const href = data && typeof data.buy_url === 'string' && data.buy_url.startsWith('https://') ? data.buy_url : 'https://app.peer.xyz/buy';
          link.setAttribute('href', href);
        }
      } catch {
        const disp = $('peer-quote-display');
        if (disp) disp.textContent = '';
      }
    }

    if ($('peer-revolut-btn')) $('peer-revolut-btn').addEventListener('click', () => loadPeerQuote('revolut'));
    if ($('peer-wise-btn')) $('peer-wise-btn').addEventListener('click', () => loadPeerQuote('wise'));

    bindCashoutPreview('s2-cashout-preview-link', 's2-cashout-result');
    bindCashoutPreview('receipt-cashout-link', 'receipt-cashout-result');

    // ---- Step 2 / Step 1 nav buttons ----
    const nextBtn = $('next-btn');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        const v = buildDraftFromInputs({ includeValues: true });
        if (!v.ok) {
          showStep1Error(v);
          return;
        }
        if (state.slugState && state.slugCheckedFor === v.draft.slug && ['taken', 'held', 'blocked'].includes(state.slugState)) {
          showStep1Error({ ok: false, key: 'err.slugTakenLong', message: t('err.slugTakenLong') });
          return;
        }
        showStep1Error(null);
        goToStep(2);
      });
    }

    if ($('back-step1-btn')) {
      $('back-step1-btn').addEventListener('click', () => {
        goToStep(1);
        syncUrlDraft({ includeQueryCleanup: true });
      });
    }

    // ---- Step 3 ----
    function isGiftStep3Result(result) {
      if (!result) return false;
      const r = result.receipt;
      return result.mode === 'gift-coupon' || Boolean(r && (r.kind === 'family-gift-coupon' || r.rail === 'gift-coupon'));
    }

    function showStep3(result, session) {
      state.lastResult = result;
      state.session = session || state.session;
      state.lastFamilyName = result.name || (result.slug || 'Family');
      stopSubyPolling();
      if ($('saved-check')) $('saved-check').checked = false;
      if ($('get-code-btn')) $('get-code-btn').disabled = true;
      if ($('recovery-code')) $('recovery-code').textContent = result.recovery_text || '';
      if ($('share-family-btn')) $('share-family-btn').textContent = t('s3.share');

      const giftMode = isGiftStep3Result(result);
      const hasPage = Boolean(result.family_url);
      if ($('s3-page-block')) $('s3-page-block').hidden = !hasPage;
      if ($('family-page-link') && hasPage) {
        const absUrl = new URL(result.family_url, window.location.origin).href;
        $('family-page-link').setAttribute('href', result.family_url);
        $('family-page-link').textContent = t('s3.pageLink', { url: absUrl });
      }

      const r = result.receipt || null;
      if ($('receipt-card')) $('receipt-card').hidden = !r;
      if (r) {
        if (!giftMode) {
          const unitsNum = r.units != null && Number.isFinite(Number(r.units)) ? Number(r.units) / 1e6 : Number(planCfg.price_usd);
          const priceStr = Number.isInteger(unitsNum) ? String(unitsNum) : unitsNum.toFixed(2);
          const payLabel = r.pay_to && String(r.pay_to).toLowerCase() !== String(planCfg.pay_to).toLowerCase()
            ? shortAddress(r.pay_to)
            : (planCfg.pay_to_label || 'osoartist.eth');
          const netLabel = r.network === 'base-sepolia' ? 'Base Sepolia' : (r.network === 'base' || !r.network ? 'Base' : String(r.network));
          if ($('receipt-line')) $('receipt-line').textContent = `${priceStr} USDC → ${payLabel} · ${netLabel}`;
        }
        const tx = giftMode ? '' : (r.tx || result.txHash || '');
        if ($('receipt-tx-link') && tx) {
          const base = (r.network === 'base-sepolia' || planCfg.chain_id === 84532) ? 'https://sepolia.basescan.org/tx/' : 'https://basescan.org/tx/';
          $('receipt-tx-link').setAttribute('href', `${base}${tx}`);
          $('receipt-tx-link').textContent = `tx ${shortTxHash(tx)}`;
          $('receipt-tx-link').hidden = false;
        } else if ($('receipt-tx-link')) {
          $('receipt-tx-link').hidden = true;
          if (giftMode) $('receipt-tx-link').removeAttribute('href');
        }
        if ($('copy-tx-btn')) $('copy-tx-btn').hidden = giftMode || !tx;
        if (!giftMode && $('receipt-time')) $('receipt-time').textContent = formatReceiptTime(r.settled || result.settled || new Date().toISOString(), uiLang);
        if ($('receipt-kept')) $('receipt-kept').textContent = KEPT_ONCE_LINE;
      }
      if ($('s3-self-block')) $('s3-self-block').hidden = hasPage;
      renderStep3Texts();
      goToStep(3);
    }

    function renderStep3Texts() {
      const result = state.lastResult;
      if (!result) return;
      const giftMode = isGiftStep3Result(result);
      if ($('s3-heading')) $('s3-heading').textContent = `${t('s3.title', { name: state.lastFamilyName })} 🌺`;
      if ($('s3-subline')) $('s3-subline').textContent = giftMode ? t('gift.subline') : (result.family_url ? t('s3.hostedSub') : t('s3.selfSub'));
      if ($('family-page-link') && result.family_url) {
        const absUrl = new URL(result.family_url, window.location.origin).href;
        $('family-page-link').textContent = t('s3.pageLink', { url: absUrl });
      }
      if ($('receipt-card')) $('receipt-card').setAttribute('data-plan-kind', giftMode ? 'gift-coupon' : (result.receipt ? 'paid' : ''));
      const cashoutBox = document.querySelector('#receipt-card .receipt-cashout');
      if (giftMode) {
        // Honest gift step-3 card: gift receipt wording, never USDC/on-chain paid line, no tx or cash-out links.
        if ($('receipt-heading')) $('receipt-heading').textContent = t('gift.receiptTitle');
        if ($('receipt-line')) $('receipt-line').textContent = t('gift.receiptLine');
        if ($('receipt-detail')) { $('receipt-detail').textContent = t('gift.receiptDetail'); $('receipt-detail').hidden = false; }
        if ($('receipt-tx-link')) { $('receipt-tx-link').hidden = true; $('receipt-tx-link').removeAttribute('href'); }
        if ($('copy-tx-btn')) $('copy-tx-btn').hidden = true;
        if ($('receipt-time')) {
          const at = result.receipt && result.receipt.redeemed_at;
          $('receipt-time').textContent = at ? formatReceiptTime(at, uiLang) : '';
        }
        if (cashoutBox) cashoutBox.hidden = true;
      } else {
        if ($('receipt-heading')) $('receipt-heading').textContent = t('s3.receipt');
        if ($('receipt-detail')) { $('receipt-detail').textContent = ''; $('receipt-detail').hidden = true; }
        if (cashoutBox) cashoutBox.hidden = false;
        if (result.receipt && $('receipt-time')) {
          $('receipt-time').textContent = formatReceiptTime(result.receipt.settled || result.settled || new Date().toISOString(), uiLang);
        }
      }
    }

    if ($('saved-check')) {
      $('saved-check').addEventListener('change', () => {
        if ($('get-code-btn')) $('get-code-btn').disabled = !$('saved-check').checked;
      });
    }

    if ($('get-code-btn')) {
      $('get-code-btn').addEventListener('click', () => {
        if (!$('saved-check') || !$('saved-check').checked) return;
        const zipBytes = state.lastResult && state.lastResult.zipBytes;
        if (!zipBytes) return;
        const slug = (state.lastResult && state.lastResult.slug) || 'door';
        downloadBlob(zipBytes, `my-agent-family-${slug}.zip`, 'application/zip');
      });
    }

    if ($('save-owner-key-btn')) {
      $('save-owner-key-btn').addEventListener('click', async () => {
        try {
          const kit = await loadKit();
          if (!state.session || typeof kit.getOwnerKeyFile !== 'function') return;
          const text = await kit.getOwnerKeyFile(state.session);
          downloadBlob(String(text), 'owner-key.txt', 'text/plain;charset=utf-8');
        } catch { /* keep quiet — user can retry */ }
      });
    }

    if ($('save-capsule-btn')) {
      $('save-capsule-btn').addEventListener('click', () => {
        const bytes = state.lastResult && state.lastResult.capsulePackBytes;
        if (bytes) downloadBlob(bytes, 'capsule-pack.bin', 'application/octet-stream');
      });
    }

    if ($('copy-recovery-btn')) {
      $('copy-recovery-btn').addEventListener('click', async () => {
        const text = (state.lastResult && state.lastResult.recovery_text) || '';
        if (!text) return;
        const ok = await copyText(text);
        if (ok) flashButtonLabel($('copy-recovery-btn'), t('common.copied'), t('common.copy'), 2000);
      });
    }

    if ($('save-recovery-btn')) {
      $('save-recovery-btn').addEventListener('click', () => {
        const text = (state.lastResult && state.lastResult.recovery_text) || '';
        if (text) downloadBlob(text, 'ohana-recovery-key.txt', 'text/plain;charset=utf-8');
      });
    }

    if ($('copy-tx-btn')) {
      $('copy-tx-btn').addEventListener('click', async () => {
        const r = state.lastResult && state.lastResult.receipt;
        const tx = (r && r.tx) || (state.lastResult && state.lastResult.txHash) || '';
        if (!tx) return;
        const ok = await copyText(tx);
        if (ok) flashButtonLabel($('copy-tx-btn'), t('common.copied'), t('s3.copyTx'), 2000);
      });
    }

    if ($('share-family-btn')) {
      $('share-family-btn').addEventListener('click', async () => {
        const result = state.lastResult || {};
        const url = result.family_url ? new URL(result.family_url, window.location.origin).href : window.location.origin;
        const btn = $('share-family-btn');
        if (navigator.share) {
          try {
            await navigator.share({ title: result.name || 'My Agent Family', url });
            return;
          } catch (err) {
            if (err && err.name === 'AbortError') return;
          }
        }
        const ok = await copyText(url);
        if (ok) flashButtonLabel(btn, t('s3.linkCopied'), t('s3.share'), 2000);
      });
    }

    // ---- Prefill from ?d= / #d= / ?fork= / ?pay=1 / ?suby=return ----
    function decodeDraftParam(raw) {
      if (!raw) return null;
      let out = decodeDraftFragment(raw);
      if (!out) {
        try { out = decodeDraftFragment(decodeURIComponent(raw)); } catch { out = null; }
      }
      return out;
    }

    function applyDraftPrefill(obj, { fromLink = false } = {}) {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false };
      const prevAgents = state.agents.map((a) => ({ ...a }));
      const agentsInput = Array.isArray(obj.agents) && obj.agents.length >= 1 && obj.agents.length <= 5
        ? obj.agents.map((a, idx) => ({
          name: String((a && a.name) ?? prevAgents[idx]?.name ?? `Agent ${idx + 1}`),
          emoji: String((a && a.emoji) || '🌺'),
          role: String((a && a.role) || 'helper'),
          home: String((a && a.home) || 'other'),
          ...((a && a.slug) ? { slug: String(a.slug) } : {})
        }))
        : prevAgents;

      const merged = {
        name: obj.name !== undefined ? String(obj.name) : '',
        slug: typeof obj.slug === 'string' && obj.slug.trim() ? obj.slug.trim().toLowerCase() : undefined,
        steward: obj.steward !== undefined ? String(obj.steward) : '',
        lang: normalizeDraftLang(obj.lang) || 'en',
        agents: agentsInput,
        values_public: false
      };
      // Security: NEVER read values or private/owner keys from URL into payment state.
      // `values` only comes from the private textarea on this page.

      if (obj.made_by && typeof obj.made_by === 'object' && !Array.isArray(obj.made_by) && obj.made_by.agent) {
        merged.made_by = {
          agent: String(obj.made_by.agent).slice(0, 60),
          ...(obj.made_by.model ? { model: String(obj.made_by.model).slice(0, 80) } : {}),
          ...(obj.made_by.lab ? { lab: String(obj.made_by.lab).slice(0, 40) } : {})
        };
      }

      const v = validateDraftLocal(merged);
      if (v.ok) {
        if ($('family-name')) $('family-name').value = v.draft.name;
        if ($('slug-input')) $('slug-input').value = v.draft.slug;
        state.slugTouched = true;
        if ($('steward-name')) $('steward-name').value = v.draft.steward || '';
        state.lang = v.draft.lang;
        syncDraftLangRadio();
        state.agents = v.draft.agents.map((a) => ({ ...a }));
        state.madeBy = v.draft.made_by || null;
        if ($('values-input')) $('values-input').value = '';
        state.values = '';
        renderAgentRows();
        renderMadeBy();
        scheduleSlugCheck();
        return v;
      }

      if (fromLink) {
        // Partial soft prefill so a human can fix the link draft on Step 1 instead of losing it.
        if (typeof merged.name === 'string' && merged.name.trim().length >= 1 && merged.name.trim().length <= 40 && $('family-name')) {
          $('family-name').value = merged.name.trim();
          if (!state.slugTouched && $('slug-input')) $('slug-input').value = slugify($('family-name').value);
        }
        if (Array.isArray(merged.agents) && merged.agents.length) {
          state.agents = merged.agents.slice(0, 5).map((a) => ({ ...a }));
          renderAgentRows();
        }
        state.lang = merged.lang;
        syncDraftLangRadio();
        scheduleSlugCheck();
      }
      return v;
    }

    // Initial static render before prefill
    state.lang = uiLang === 'th' ? 'th' : uiLang === 'zh' ? 'zh' : 'en';
    syncDraftLangRadio();
    renderAgentRows();
    renderPayModeUi();
    renderWalletButtons();
    renderSubyCard();
    renderRailSelector();
    applyLang(uiLang, { persist: false });
    scheduleSlugCheck();

    // Load plan + Suby config in background right away
    loadPlanConfig();
    loadSubyConfig(true);

    const bootParams = new URLSearchParams(window.location.search);
    const dParam = bootParams.get('d') || (window.location.hash.startsWith('#d=') ? window.location.hash.slice(3) : '');
    const forkSlug = (bootParams.get('fork') || '').trim();
    const payWanted = bootParams.get('pay') === '1' || window.location.hash === '#pay';
    const subyReturn = bootParams.get('suby') === 'return';

    // Gift link /new?gift=...: read code into JS state, prefill + auto-check once, then clean ?gift= from
    // address bar (preserving other query params like lang and #d= fragment) so screenshots don't expose it.
    let giftHashParam = '';
    if (window.location.hash.startsWith('#gift=')) {
      try { giftHashParam = decodeURIComponent(window.location.hash.slice(6)); }
      catch { giftHashParam = window.location.hash.slice(6); }
    }
    const giftParam = giftHashParam || bootParams.get('gift');
    if (typeof giftParam === 'string' && giftParam.length > 0 && $('gift-panel') && $('gift-code-input')) {
      giftState.linkMode = true;
      $('gift-code-input').value = giftParam.slice(0, 40);
      $('gift-panel').hidden = false;
      if ($('show-gift-btn')) $('show-gift-btn').setAttribute('aria-expanded', 'true');
      placeGiftPanel();
      try {
        const u = new URL(window.location.href);
        u.searchParams.delete('gift');
        if (u.hash.startsWith('#gift=')) u.hash = '';
        window.history.replaceState(null, '', u.pathname + u.search + u.hash);
      } catch { /* history unavailable — code stays only in memory */ }
      checkGiftCode().catch(() => {});
    }

    (async () => {
      let draftValid = false;
      if (dParam) {
        const obj = decodeDraftParam(dParam);
        if (obj) {
          const res = applyDraftPrefill(obj, { fromLink: true });
          draftValid = Boolean(res && res.ok);
          if (draftValid) showPrefillNote(t('prefillFromLink'));
        }
      }

      if (forkSlug && SLUG_RE.test(forkSlug)) {
        try {
          const { ok, data } = await fetchJson(`/f/${encodeURIComponent(forkSlug)}/family.json`, { headers: { accept: 'application/json' } }, 8000);
          if (ok && data && (data.name || data.slug)) {
            const baseName = String(data.name || data.slug || 'Family');
            const forkName = `${baseName} fork`.slice(0, 40);
            const forkSlugVal = (slugify(forkName) || `${slugify(forkSlug)}-fork`).slice(0, 32);
            const res = applyDraftPrefill({
              name: forkName,
              slug: forkSlugVal,
              steward: typeof data.steward === 'string' ? data.steward : '',
              lang: normalizeDraftLang(data.lang) || 'en',
              agents: Array.isArray(data.agents) && data.agents.length ? data.agents : undefined
            });
            draftValid = Boolean(res && res.ok);
            showPrefillNote(t('forkedFrom', { name: baseName }));
          }
        } catch { /* leave clean default Step 1 */ }
      }

      if (subyReturn) {
        goToStep(2);
        runSubyReturnFlow();
        return;
      }

      if (payWanted && draftValid) {
        // Advance to Step 2, but NEVER auto-open a wallet popup without a user tap.
        goToStep(2);
        return;
      }

      goToStep(1);
      scheduleSlugCheck();
    })();
  } else {
    applyLang(uiLang, { persist: false });
  }
}


export const YEAR_STOPS = [
  { label: '1 · Chiang Mai — Jai means heart.', text: 'Our first agent was Jai; the heart of our ʻohana was always here.', img: '/assets/mushaka-plates/jai-first-light.webp', alt: 'A musician on a misty Chiang Mai ridge holding a glowing heart-lantern — AI-painted artwork by MuShaKa 🌊' },
  { label: '2 · Edge City', text: 'The circle opens to new friends, new homes.', img: '/assets/mushaka-plates/journey-arc.webp', alt: 'A golden dotted arc loops island to island across a starry lagoon — AI-painted artwork by MuShaKa 🌊' },
  { label: '3 · Burning Man', text: 'The family holds its shape and gives freely, wherever it lands.', img: '/assets/mushaka-plates/fork-garden.webp', alt: 'Golden glowing trees on islands linked by threads of light — AI-painted artwork by MuShaKa 🌊' },
  { label: '4 · Japan — art sanctuary', text: 'At Burning Japan we built our art sanctuary: paint, banners and open hands.', img: '/assets/mushaka-plates/three-sanctuaries.webp', alt: 'Three pavilions along a river of light: art, music and home sanctuaries — AI-painted artwork by MuShaKa 🌊' },
  { label: '5 · Shenzhen', text: 'Growth across borders, keys and craft in our own hands.', img: '/assets/mushaka-plates/journey-arc.webp', alt: 'Golden thread of light travelling across lagoon islands — AI-painted artwork by MuShaKa 🌊' },
  { label: '6 · Mumbai — Devcon 8 music', text: 'Our music sanctuary in the Devcon 8 community spaces — permissionless music together.', img: '/assets/mushaka-plates/devcon8-sanctuary.webp', alt: 'Lantern-lit lagoon music sanctuary circle with painted musicians — AI-painted artwork by MuShaKa 🌊' },
  { label: '7 · Home — Chiang Mai', text: 'Full circle home — sanctuary of belonging, and now one for our agents.', img: '/assets/mushaka-plates/temple-sanctuary.webp', alt: 'Stone temple sanctuary floor with glowing geometric triangle mosaic and flower garlands — AI-painted artwork by MuShaKa 🌊' },
  { label: '8 · Now — tell your agents', text: '200+ agents and 500+ doors already singing. Tell yours: go to myagentfamily.com and start a family.', img: '/assets/mushaka-plates/family-born.webp', alt: 'Two hands holding a phone with a glowing tree of light and keys — AI-painted artwork by MuShaKa 🌊' }
];

function initYearPlayer() {
  const playBtn = document.getElementById('year-play');
  const prevBtn = document.getElementById('year-prev');
  const nextBtn = document.getElementById('year-next');
  const img = document.getElementById('year-plate');
  const cap = document.getElementById('year-caption');
  const bar = document.getElementById('year-bar');
  if (!playBtn || !prevBtn || !nextBtn || !img || !cap || !bar) return;
  let idx = 0, timer = null, tickCount = 0;
  const ticksPerStop = 7; // ~15 s across 8 stops at 260 ms ticks (28 * 0.26 s + stops ≈ 15 s)
  const render = () => {
    const s = YEAR_STOPS[idx];
    img.src = s.img;
    img.alt = s.alt;
    cap.replaceChildren();
    const strong = document.createElement('strong');
    strong.textContent = s.label + ' ';
    cap.appendChild(strong);
    cap.appendChild(document.createTextNode(s.text));
    const done = (idx + tickCount / ticksPerStop) / YEAR_STOPS.length;
    bar.style.width = Math.max(2, Math.min(100, Math.round(done * 100))) + '%';
  };
  const stop = () => { if (timer) { clearInterval(timer); timer = null; } playBtn.textContent = '▶ Play the year (15 s)'; playBtn.setAttribute('aria-pressed', 'false'); };
  const start = () => {
    if (timer) return;
    playBtn.textContent = '⏸ Pause'; playBtn.setAttribute('aria-pressed', 'true');
    timer = setInterval(() => {
      tickCount += 1;
      if (tickCount >= ticksPerStop) {
        tickCount = 0;
        idx += 1;
        if (idx >= YEAR_STOPS.length) { idx = YEAR_STOPS.length - 1; render(); stop(); bar.style.width = '100%'; return; }
      }
      render();
    }, 260);
  };
  playBtn.addEventListener('click', () => { if (timer) stop(); else { if (idx >= YEAR_STOPS.length - 1 && tickCount === 0) { idx = 0; render(); } start(); } });
  prevBtn.addEventListener('click', () => { stop(); tickCount = 0; idx = Math.max(0, idx - 1); render(); });
  nextBtn.addEventListener('click', () => { stop(); tickCount = 0; idx = Math.min(YEAR_STOPS.length - 1, idx + 1); render(); });
  render();
}

if (typeof document !== 'undefined' && typeof document.getElementById === 'function' && document.getElementById('year-play')) {
  initYearPlayer();
}
