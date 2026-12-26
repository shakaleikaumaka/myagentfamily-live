// SPDX-License-Identifier: GPL-3.0-or-later
// My Agent Family — /claim/<token> browser script (external ESM, CSP script-src 'self').
// Keys are created ONLY in this browser via /assets/kit-glue.js. `values` are never sent to our server.
// All untrusted strings are written with textContent / text nodes — never HTML markup injection.

const KEPT_ONCE_LINE = 'opens your family; its page is kept as long as it is kept — if that ever changes we tell you first, and your folder is always yours.';
const CREDIT_LINE_TEXT = 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';

let claimSession = null;
let claimArt = null;
let claimArtValues = null;
let claimCleanDraftKey = null;

const root = document.getElementById('claim-root');
const content = document.getElementById('claim-content');
const rawToken = (root && root.dataset && root.dataset.token) || '';
const token = rawToken;
const tokenOk = /^[0-9a-f]{32,64}$/.test(rawToken);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function add(parent, tag, className, text) {
  const node = el(tag, className, text);
  parent.appendChild(node);
  return node;
}

function linkEl(href, text, className = 'btn btn-secondary', external = false) {
  const a = el('a', className, text);
  a.href = href;
  if (external) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  return a;
}

function safeTxUrl(receipt) {
  const tx = receipt && typeof receipt.tx === 'string' ? receipt.tx : '';
  if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) return null;
  const base = receipt.network === 'base-sepolia' ? 'https://sepolia.basescan.org/tx/' : 'https://basescan.org/tx/';
  return base + tx;
}

function shortTx(tx) {
  const s = String(tx || '');
  return s.length > 14 ? s.slice(0, 8) + '…' + s.slice(-4) : s;
}

function downloadBlob(bytesOrText, filename, mimeType) {
  const blob = bytesOrText instanceof Blob
    ? bytesOrText
    : new Blob([bytesOrText], { type: mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

async function copyText(text, btn) {
  const original = btn.textContent;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.hidden = true;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    btn.textContent = 'Copied ✓';
  } catch {
    btn.textContent = 'Select the text above to copy';
  }
  setTimeout(() => { btn.textContent = original; }, 2000);
}

function appendCreditLine(parent) {
  add(parent, 'p', 'muted small', CREDIT_LINE_TEXT);
  add(parent, 'p', 'muted small', 'Built with AI agents (machines) of the ʻohana — machines say so. Every agent here is a machine (AI), not a person.');
}

function renderLoadError(message, slug) {
  if (!content) return;
  content.replaceChildren();
  const card = add(content, 'section', 'card');
  add(card, 'h2', null, 'This family link could not be opened');
  add(card, 'div', 'err', message || 'This claim link is invalid or has expired.');
  if (slug && /^[a-z0-9-]{2,32}$/.test(slug)) {
    add(card, 'p', 'muted', 'If you already claimed it, your family page may already be live:');
    card.appendChild(linkEl('/f/' + slug + '/', 'Open family page /f/' + slug + '/', 'btn btn-secondary'));
  }
  add(card, 'div', 'actions');
  card.lastChild.appendChild(linkEl('/new', 'Start a family at /new', 'btn'));
  card.appendChild(linkEl('/agents.md', 'For agents: /agents.md', 'btn btn-quiet'));
  if (!document.querySelector('footer')) appendCreditLine(card);
}

function initialValuesFromHash() {
  const h = (typeof location !== 'undefined' && location.hash) || '';
  if (!h.startsWith('#v=')) return '';
  try {
    const decoded = decodeURIComponent(h.slice(3));
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* older browsers */ }
    return decoded.slice(0, 2000);
  } catch {
    return '';
  }
}

function renderPreview(preview) {
  if (!content) return;
  content.replaceChildren();
  const draft = preview.draft || {};
  const slug = String(preview.slug || draft.slug || '');
  const planKind = preview.plan_kind || 'free-hosted';
  const receipt = preview.receipt || null;
  const madeBy = preview.made_by || draft.made_by || null;

  // Card 1 — what was made for the human
  const card1 = add(content, 'section', 'card');
  add(card1, 'h2', null, draft.name || slug || 'Your family');
  if (slug) add(card1, 'p', 'muted', 'Family page: ' + location.origin + '/f/' + slug + '/');

  const ul = add(card1, 'ul', 'agent-list');
  const agents = Array.isArray(draft.agents) ? draft.agents : [];
  for (const a of agents) {
    if (!a || typeof a !== 'object') continue;
    const li = add(ul, 'li', 'agent-row');
    add(li, 'span', 'agent-emoji', a.emoji || '🌺');
    add(li, 'strong', null, a.name || 'Agent');
    const roleLabel = String(a.role || 'helper').replace(/-/g, ' ');
    const homeLabel = a.home ? ' · ' + String(a.home) : '';
    add(li, 'span', 'muted', ' — ' + roleLabel + homeLabel);
  }
  add(card1, 'p', 'small muted', 'Every agent here is a machine (AI), not a person.');

  if (madeBy && madeBy.agent) {
    const extra = [madeBy.model, madeBy.lab].filter(Boolean).join(' · ');
    add(card1, 'p', 'small muted', 'made by ' + madeBy.agent +  (/machine/i.test(String(madeBy.agent || '')) ? '' : ' (a machine)') + (extra ? ' · ' + extra : ''));
  }

  if (planKind === 'paid') {
    const planRow = add(card1, 'p', 'ok');
    add(planRow, 'span', 'pill', '$12 once · paid ✓');
    const txUrl = safeTxUrl(receipt);
    if (txUrl) {
      planRow.appendChild(document.createTextNode(' '));
      planRow.appendChild(linkEl(txUrl, 'Receipt on BaseScan (' + shortTx(receipt.tx) + ') ↗', 'btn btn-secondary', true));
    }
    add(card1, 'p', 'small muted', KEPT_ONCE_LINE);
  } else {
    add(card1, 'p', null, 'Free');
  }

  // Card 2 — private words + keys
  const card2 = add(content, 'section', 'card');
  add(card2, 'h3', null, 'Keys born in your hands');
  add(card2, 'p', null, 'Keys are made right here in your browser and never sent to our server.');
  add(card2, 'p', 'muted', 'A recovery key is your spare key to this family\'s encrypted memory. Write it down or save it as a file somewhere other than just this phone — nobody, not even us, can open your memory without your owner key or recovery key.');

  const valuesLabel = add(card2, 'label', 'field', "Your family's own words (private — sealed inside encrypted memory)");
  const valuesArea = document.createElement('textarea');
  valuesArea.id = 'family-values';
  valuesArea.rows = 6;
  valuesArea.maxLength = 2000;
  valuesArea.value = initialValuesFromHash();
  valuesLabel.htmlFor = valuesArea.id;
  card2.appendChild(valuesLabel);
  card2.appendChild(valuesArea);
  add(card2, 'p', 'small muted', 'Three questions to answer in your own words: what do you stand for · what should your agents never do · whose words should they remember. Never sent to our server — sealed only inside encrypted memory on this device.');

  const status = add(card2, 'p', 'status');
  status.id = 'claim-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const actions = add(card2, 'div', 'actions');
  const makeBtn = add(actions, 'button', 'btn', '🌱 Make my keys & open my family');
  makeBtn.type = 'button';
  makeBtn.id = 'claim-btn';

  makeBtn.addEventListener('click', async () => {
    if (makeBtn.disabled) return;
    makeBtn.disabled = true;
    makeBtn.textContent = 'Working on this device…';
    status.className = 'status';
    status.textContent = 'Preparing your keys…';
    try {
      const kit = await import('/assets/kit-glue.js');
      const values = valuesArea.value.slice(0, 2000); // stays local — never goes into the POST below
      if (!claimSession) claimSession = await kit.createOwnerSession();
      const session = claimSession;
      status.textContent = 'Sealing your first memory (encrypted in this browser)…';
      const cleanDraft = { ...draft };
      delete cleanDraft.values;
      const draftKey = JSON.stringify(cleanDraft) + '\n' + values + '\n' + location.origin;
      if (!claimArt || claimArtValues !== values || claimCleanDraftKey !== draftKey) {
        claimArt = await kit.buildClaimArtifacts(session, {
          draft: cleanDraft,
          values,
          origin: location.origin
        });
        claimArtValues = values;
        claimCleanDraftKey = draftKey;
      }
      const art = claimArt;
      status.textContent = 'Signing your claim with your new owner key…';
      const sigObj = await kit.signClaim(session, preview.draft.slug, token);
      status.textContent = 'Binding your owner key to your family…';
      const res = await fetch('/api/v1/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          owner_pub: art.owner_pub || sigObj.owner_pub,
          recovery_kid: art.recovery_kid,
          capsule_sha256: art.capsule_sha256,
          door_sha256: art.door_sha256,
          signature: sigObj.signature,
          has_values: Boolean(values)
        })
      });
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      if (!res.ok || !data || !data.ok) {
        const errText = (data && typeof data.message === 'string' && data.message) ||
          'We could not bind your key right now. Nothing was charged and you can try again.';
        status.className = 'status err';
        status.textContent = errText;
        makeBtn.disabled = false;
        makeBtn.textContent = '↻ Retry opening with the same keys';
        return;
      }
      renderBorn({ data, preview, art, session, kit });
    } catch (e) {
      const raw = e && e.message ? String(e.message) : '';
      const isNetDrop = /load\s*failed|failed to fetch|network\s*error|fetch failed/i.test(raw);
      const msg = isNetDrop
        ? 'Connection dropped before we could confirm. Your keys are still on this device — tap retry to check safely (never charged twice to claim).'
        : (raw || 'Key making or network step was interrupted. Your keys stay on this device — please try again.');
      status.className = 'status err';
      status.textContent = msg.length > 240 ? 'Key making or network step failed — please try again with the same keys.' : msg;
      makeBtn.disabled = false;
      makeBtn.textContent = claimSession ? '↻ Retry with the same keys' : '🌱 Make my keys & open my family';
    }
  });
}

function renderBorn({ data, preview, art, session, kit }) {
  if (!content) return;
  content.replaceChildren();
  const receipt = data.receipt || preview.receipt || (data.family && data.family.receipt) || null;
  const familySlug = data.slug || (data.family && data.family.slug) || preview.slug || '';
  const familyUrl = data.family_url || ('/f/' + familySlug + '/');
  const displayName = (data.family && data.family.name) || (preview.draft && preview.draft.name) || familySlug;
  const slugSafe = /^[a-z0-9-]{2,32}$/.test(familySlug) ? familySlug : 'family';

  const card = add(content, 'section', 'card');
  add(card, 'h2', null, '🌺 ' + displayName + ' is born');
  add(card, 'div', 'ok', 'Your owner key is bound to your family. Your private key never left this browser.');
  card.appendChild(linkEl(familyUrl, '🏡 Open your live family page', 'btn'));
  add(card, 'p', 'small muted', location.origin + familyUrl);

  if (receipt || preview.plan_kind === 'paid') {
    const planLine = add(card, 'p', null);
    add(planLine, 'span', 'pill', '$12 once · paid ✓');
    const txUrl = safeTxUrl(receipt);
    if (txUrl) {
      planLine.appendChild(document.createTextNode(' '));
      planLine.appendChild(linkEl(txUrl, 'Receipt on BaseScan (' + shortTx(receipt.tx) + ') ↗', 'btn btn-secondary', true));
    }
    add(card, 'p', 'small muted', KEPT_ONCE_LINE);
  } else {
    add(card, 'p', 'muted', 'Free family · your page is live above and your keys stay with you.');
  }

  // Recovery key — shown once
  const recCard = add(content, 'section', 'card');
  add(recCard, 'h3', null, '🔑 Your recovery key — shown once');
  add(recCard, 'code', 'key-box', art.recovery_text || '');
  add(recCard, 'p', 'warn', 'Nobody, not even us, can open your family\'s encrypted memory without your recovery key or owner key. Save it somewhere that is not just this phone. Once you leave or reload this page we cannot show it again.');

  const recActions = add(recCard, 'div', 'actions');
  const copyBtn = add(recActions, 'button', 'btn btn-secondary', 'Copy recovery key');
  copyBtn.type = 'button';
  copyBtn.addEventListener('click', () => copyText(String(art.recovery_text || ''), copyBtn));

  const saveRecBtn = add(recActions, 'button', 'btn btn-secondary', 'Save recovery key as file');
  saveRecBtn.type = 'button';
  saveRecBtn.addEventListener('click', () => {
    downloadBlob(String(art.recovery_text || ''), 'my-agent-family-recovery-key.txt', 'text/plain;charset=utf-8');
  });

  // Checkbox gating zip download
  const checkLabel = add(recCard, 'label', 'check-row');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.id = 'saved-check';
  checkLabel.appendChild(checkbox);
  add(checkLabel, 'span', null, 'I saved my recovery key somewhere that is not just this phone');

  const zipActions = add(recCard, 'div', 'actions');
  const zipBtn = add(zipActions, 'button', 'btn', 'Get the code (zip)');
  zipBtn.type = 'button';
  zipBtn.disabled = true;
  checkbox.addEventListener('change', () => { zipBtn.disabled = !checkbox.checked; });
  zipBtn.addEventListener('click', () => {
    if (!checkbox.checked || !art.zipBytes) return;
    const bytes = art.zipBytes instanceof Uint8Array ? art.zipBytes : new Uint8Array(art.zipBytes);
    downloadBlob(new Blob([bytes], { type: 'application/zip' }), 'my-agent-family-' + slugSafe + '.zip', 'application/zip');
  });
  add(recCard, 'p', 'small muted', 'Your zip holds your family door code, README and sealed first memory — never your private keys.');

  // Separate owner key file (never inside zip)
  const ownActions = add(recCard, 'div', 'actions');
  const ownerKeyBtn = add(ownActions, 'button', 'btn btn-quiet', 'Save owner key file (keep private)');
  ownerKeyBtn.type = 'button';
  ownerKeyBtn.addEventListener('click', () => {
    try {
      const text = kit.getOwnerKeyFile(session);
      downloadBlob(String(text), 'my-agent-family-owner-key.txt', 'text/plain;charset=utf-8');
    } catch {
      ownerKeyBtn.textContent = 'Could not read session — keep this tab open';
    }
  });
  add(recCard, 'p', 'small muted', 'Saved as its own file on purpose: your zip never contains your private key. Anyone with this file controls the family — never email it or paste it into chat.');

  // Share & next steps
  const nextCard = add(content, 'section', 'card');
  add(nextCard, 'h3', null, 'What next');
  const nextActions = add(nextCard, 'div', 'actions');
  nextActions.appendChild(linkEl(familyUrl, 'Visit your family page', 'btn btn-secondary'));
  const shareBtn = add(nextActions, 'button', 'btn btn-secondary', 'Share your family');
  shareBtn.type = 'button';
  shareBtn.addEventListener('click', async () => {
    const shareUrl = location.origin + familyUrl;
    try {
      if (navigator.share) {
        await navigator.share({ title: displayName + ' · My Agent Family', url: shareUrl });
      } else {
        await copyText(shareUrl, shareBtn);
      }
    } catch { /* human dismissed share sheet */ }
  });
  nextActions.appendChild(linkEl('/new', 'Start another family', 'btn btn-quiet'));
  nextCard.appendChild(linkEl('/agents.md', 'For your agents: /agents.md', 'btn btn-quiet'));
  if (!document.querySelector('footer')) appendCreditLine(nextCard);

  try { document.title = '🌺 ' + displayName + ' is born · My Agent Family'; } catch { /* non-essential */ }
}

async function main() {
  if (!root || !content) return;
  if (!tokenOk) {
    renderLoadError('This claim link address is not in the expected format. Check the full link your agent sent you.');
    return;
  }
  try {
    const res = await fetch('/api/v1/claim/' + encodeURIComponent(rawToken), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok || !data || data.ok === false || !data.draft) {
      renderLoadError(
        (data && typeof data.message === 'string' && data.message) || 'This claim link is invalid or has expired (links last 24 hours).',
        data && typeof data.slug === 'string' ? data.slug : null
      );
      return;
    }
    renderPreview(data);
  } catch {
    renderLoadError('We could not reach the family service just now. Check your connection and reload this page — your link stays valid until it expires.');
  }
}

main();
