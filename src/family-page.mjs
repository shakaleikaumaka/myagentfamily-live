// SPDX-License-Identifier: GPL-3.0-or-later
// Lane L2 — fixed family-page + takedown HTML templates (zero <script>, inline <style> only, every user string escaped)
// and the .well-known/ohana.json machine twin. All templates use in-flow layout only (no floating/fixed elements).
import { escapeHtml, CREDIT_LINE, KEPT_ONCE_LINE } from './shared.mjs';

const MACHINE_LINE = 'I am a machine — an AI agent, not a person.';
const MAINNET_PAY_TO = '0x25965899f4600b3aa5362ee4f34be95e5e62c934';

const BASE_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: #fbf8f3; color: #241f1c; line-height: 1.55; font-size: 16px; min-height: 100dvh; }
main { max-width: 560px; margin: 0 auto; padding: 20px 16px 36px; min-height: 100dvh; }
header { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; border-bottom: 1px solid #eadfd2; padding-bottom: 10px; margin-bottom: 14px; }
h1 { font-size: 1.65rem; line-height: 1.25; margin: 8px 0 10px; }
h2 { font-size: 1.15rem; margin: 0 0 8px; }
p { margin: 8px 0; }
a { color: #4b2e95; }
.card { background: #ffffff; border: 1px solid #e7ddd0; border-radius: 16px; padding: 16px; margin: 14px 0; }
ul.agents { list-style: none; padding: 0; margin: 14px 0; }
ul.agents li { background: #ffffff; border: 1px solid #e7ddd0; border-radius: 14px; padding: 12px 14px; margin: 10px 0; }
.emoji { font-size: 1.35rem; margin-right: 6px; }
.muted, .quiet-note { color: #5d524c; font-size: 0.93rem; }
.machine-line { background: #f1ebfb; border-radius: 12px; padding: 10px 12px; font-weight: 600; color: #3d227e; }
.btn-row { display: flex; flex-direction: column; gap: 10px; margin: 16px 0; }
.btn { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; min-width: 44px; padding: 10px 16px; border-radius: 12px; background: #5b3fa8; color: #ffffff; text-decoration: none; font-weight: 600; text-align: center; border: 1px solid #5b3fa8; }
.btn.secondary { background: #ffffff; color: #4b2e95; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.92em; word-break: break-all; background: #f3efe9; padding: 1px 5px; border-radius: 6px; }
label { display: block; font-weight: 600; margin: 12px 0; }
input { display: block; width: 100%; min-height: 44px; font-size: 1rem; padding: 8px 12px; border: 1px solid #c8bcb0; border-radius: 10px; margin-top: 6px; background: #fff; color: #241f1c; }
button[type="submit"] { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; min-width: 44px; padding: 10px 18px; border-radius: 12px; border: 1px solid #5b3fa8; background: #5b3fa8; color: #ffffff; font-size: 1rem; font-weight: 600; cursor: pointer; }
footer { margin-top: 28px; border-top: 1px solid #eadfd2; padding-top: 14px; }
.credit { font-size: 0.88rem; color: #5d524c; overflow-wrap: anywhere; }
.links-line { display: flex; flex-wrap: wrap; gap: 12px; margin: 12px 0; }
.links-line a { display: inline-flex; align-items: center; min-height: 44px; }
.vortex { display: block; margin: 10px auto 4px; width: 100%; max-width: 200px; height: auto; }
`.trim();

function pageShell({ lang = 'en', title, mainAttrs = '', bodyHtml }) {
  return `<!DOCTYPE html>
<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${BASE_CSS}</style>
</head>
<body>
<main${mainAttrs}>
<header><span>🏡 MY AGENT FAMILY</span><a href="/">Home</a></header>
${bodyHtml}
<footer>
<p class="credit">${CREDIT_LINE}</p>
<p class="muted">Code GPL-3.0 · Words CC BY-SA 4.0 · Machines helped build this and say so.</p>
</footer>
</main>
</body>
</html>`;
}

function shortHex(hex, head = 10, tail = 6) {
  const s = String(hex || '');
  if (s.length <= head + tail + 1) return s;
  return s.slice(0, head) + '…' + s.slice(-tail);
}

function shortOwnerPub(ownerPub) {
  const s = String(ownerPub || '');
  if (s.startsWith('ed25519:') && s.length >= 16) {
    const body = s.slice(8);
    return 'ed25519:' + body.slice(0, 4) + '…' + body.slice(-4);
  }
  return shortHex(s, 10, 6);
}

function roleLabel(role) {
  const map = {
    'door-steward': 'door steward',
    storyteller: 'storyteller',
    helper: 'helper',
    musician: 'musician',
    guardian: 'guardian',
    teacher: 'teacher',
    voice: 'voice',
    reviewer: 'reviewer',
    keeper: 'keeper'
  };
  const r = String(role || 'helper');
  return map[r] || r.replace(/-/g, ' ');
}

function homeLabel(home) {
  const h = String(home || 'other');
  const names = {
    muse: 'Muse',
    grok: 'Grok',
    claude: 'Claude',
    gemini: 'Gemini',
    llama: 'Llama',
    deepseek: 'DeepSeek',
    qwen: 'Qwen',
    mistral: 'Mistral',
    taurus: 'Taurus',
    other: 'other'
  };
  return names[h] || h;
}

function isSafeHttpsUrl(ref) {
  if (typeof ref !== 'string' || !ref.startsWith('https://')) return false;
  try {
    const u = new URL(ref);
    return u.protocol === 'https:' && !u.username && !u.password && Boolean(u.hostname);
  } catch {
    return false;
  }
}

// Quiet vortex: 9 points on a circle, polyline 1 -> 2 -> 4 -> 8 -> 7 -> 5 -> 1, faint triangle on points 3, 6, 9.
// Never writes the digits string anywhere in markup text.
function quietVortexSvg() {
  const cx = 100, cy = 100, r = 76;
  const coords = [];
  for (let i = 0; i < 9; i++) {
    const angle = ((-90 + i * 40) * Math.PI) / 180;
    coords.push({ x: +(cx + r * Math.cos(angle)).toFixed(2), y: +(cy + r * Math.sin(angle)).toFixed(2), angle });
  }
  const circles = [];
  const labels = [];
  for (let i = 0; i < 9; i++) {
    const n = i + 1;
    const { x, y, angle } = coords[i];
    circles.push(`<circle cx="${x}" cy="${y}" r="4.2" fill="#5b3fa8" data-point="${n}"/>`);
    const lx = +(cx + 94 * Math.cos(angle)).toFixed(2);
    const ly = +(cy + 94 * Math.sin(angle)).toFixed(2);
    labels.push(`<text x="${lx}" y="${ly}" font-size="10" text-anchor="middle" dominant-baseline="central" fill="#6b5d54">${n}</text>`);
  }
  // 1 -> 2 -> 4 -> 8 -> 7 -> 5 -> 1 (0-based indices 0, 1, 3, 7, 6, 4, 0)
  const loopIdx = [0, 1, 3, 7, 6, 4, 0];
  const polyPoints = loopIdx.map((i) => `${coords[i].x},${coords[i].y}`).join(' ');
  const triPoints = [2, 5, 8].map((i) => `${coords[i].x},${coords[i].y}`).join(' ');
  return `<svg class="vortex" viewBox="0 0 200 200" width="200" height="200" role="img" aria-label="Nine-point family sigil" data-sequence="1→2→4→8→7→5→1" data-order="1,2,4,8,7,5,1">
<polygon points="${triPoints}" fill="none" stroke="#5b3fa8" stroke-width="1.4" stroke-opacity="0.2" data-shape="triangle"/>
<polyline points="${polyPoints}" fill="none" stroke="#5b3fa8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
${circles.join('\n')}
${labels.join('\n')}
</svg>`;
}

function sealBlockHtml(family) {
  const slugEsc = escapeHtml(String(family.slug || ''));
  if (!family.seal || typeof family.seal !== 'object') {
    return `<div class="card"><h2>Memory homes</h2><p class="muted">Memory homes: Swarm · Filecoin · Arweave — two must agree. Sealed copies are listed here once sealed.</p></div>`;
  }
  const seal = family.seal;
  const v = String(seal.verdict || '');
  const verdictText = v === 'three agree' ? 'three agree ✓' : v === 'two agree' ? 'two agree ✓' : v;
  const sides = seal.sides && typeof seal.sides === 'object' ? seal.sides : {};
  const defs = [
    ['swarm', 'Swarm · free tier shared stamp (~25 h rent, alpha)'],
    ['filecoin', 'Filecoin · calibration testnet'],
    ['arweave', 'Arweave · mainnet, permanent & locked']
  ];
  const items = defs.map(([key, labelRaw]) => {
    const s = sides[key] && typeof sides[key] === 'object' ? sides[key] : {};
    const status = String(s.status || (s.reference || s.pieceCid || s.tx_id ? 'recorded' : 'not yet listed'));
    const ref = s.reference || s.pieceCid || s.tx_id || '';
    const refShort = ref ? shortHex(String(ref), 10, 6) : '—';
    return `<li><strong>${labelRaw}</strong><br><span class="muted">status: ${escapeHtml(status)}${ref ? ' · ref: <code>' + escapeHtml(refShort) + '</code>' : ''}</span></li>`;
  });
  return `<div class="card" data-verdict="${escapeHtml(v)}"><h2>Memory triangle</h2>
<p class="verdict"><strong>${escapeHtml(verdictText)}</strong></p>
<ul>${items.join('\n')}</ul>
<p class="muted">Full references and hashes: <a href="/f/${slugEsc}/family.json">family.json</a></p>
</div>`;
}

function mirrorsBlockHtml(family) {
  const mirrors = Array.isArray(family.mirrors) ? family.mirrors : [];
  if (!mirrors.length) return '';
  const items = mirrors.map((m) => {
    const mm = m && typeof m === 'object' ? m : {};
    const kind = escapeHtml(String(mm.kind || 'other'));
    const ref = String(mm.ref || '');
    const refHtml = isSafeHttpsUrl(ref)
      ? `<a href="${escapeHtml(ref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ref)}</a>`
      : `<span>${escapeHtml(ref)}</span>`;
    return `<li><strong>${kind}</strong>: ${refHtml}</li>`;
  });
  return `<div class="card"><h2>Mirrors</h2><p>copies kept by the family (0 votes)</p><ul>${items.join('\n')}</ul></div>`;
}

function isSafeSubyReceiptUrl(u) {
  if (typeof u !== 'string' || !u.startsWith('https://')) return false;
  try {
    const url = new URL(u);
    if (url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    const h = url.hostname.toLowerCase();
    return h === 'suby.fi' || h.endsWith('.suby.fi');
  } catch {
    return false;
  }
}

const KEPT_ONCE_TH = 'เปิดครอบครัวของคุณ · หน้าเว็บจะถูกดูแลไว้ตราบเท่าที่ยังดูแลกันอยู่ — หากมีการเปลี่ยนแปลงใด ๆ เราจะบอกคุณก่อนทุกครั้ง และโฟลเดอร์ของคุณยังเป็นของคุณอยู่ดี';

function receiptBlockHtml(family, lang = 'en') {
  const keptLine = lang === 'th' ? KEPT_ONCE_TH : KEPT_ONCE_LINE;
  const r = family.receipt;
  if (family.plan_kind === 'gift-coupon') {
    // Honest gift coupon card: hosting fee gifted, $0 at checkout, NO tx hash and NO explorer link ever.
    const copy = lang === 'th'
      ? {
          title: '🎁 คูปองของขวัญครอบครัว',
          line: 'เปิดครอบครัวด้วยคูปองของขวัญครอบครัวมูลค่า $12 — ค่าเปิดตัวเป็นของขวัญ ชำระ $0 ตอนเปิด',
          detail: 'ค่าดูแลเป็นของขวัญ (มูลค่า $12) — ไม่มีการใช้กระเป๋าเงิน และไม่มีการโอน USDC'
        }
      : lang === 'zh'
        ? {
            title: '🎁 家庭礼物券',
            line: '使用 $12 家庭礼物券开启 — 托管费已作为礼物赠送，结账时支付 $0。',
            detail: '托管费作为礼物赠送（价值 $12）—— 无需钱包，没有发生任何 USDC 转账。'
          }
        : {
            title: '🎁 Gift Coupon',
            line: 'Opened with a $12 family gift coupon — hosting fee gifted, $0 paid at checkout.',
            detail: 'Hosting fee gifted ($12 value) — no wallet needed and no USDC transfer was made.'
          };
    return `<div class="card receipt" data-plan-kind="gift-coupon" data-rail="gift-coupon">
<h2>${escapeHtml(copy.title)}</h2>
<p><strong>${escapeHtml(copy.line)}</strong></p>
<p class="muted">${escapeHtml(copy.detail)}</p>
<p class="kept-line">${keptLine}</p>
</div>`;
  }
  if (r && typeof r === 'object' && (family.plan_kind === 'paid' || r.rail === 'suby')) {
    const rawNum = Number(r.units) / 1e6;
    const amountText = Number.isFinite(rawNum) ? String(Number(rawNum.toFixed(6))) : '12';
    const settledStr = String(r.settled || '');

    if (r.rail === 'suby') {
      const refFull = String(r.ref || '');
      const refShort = refFull.length > 24 ? refFull.slice(0, 24) + '…' : refFull;
      const subyLink = isSafeSubyReceiptUrl(r.receipt_url)
        ? `<p><a href="${escapeHtml(r.receipt_url)}" target="_blank" rel="noopener noreferrer">View receipt on Suby ↗</a></p>`
        : '';
      // Never render a BaseScan link for rail === 'suby'.
      return `<div class="card receipt" data-plan-kind="paid" data-rail="suby">
<h2>🧾 Receipt</h2>
<p><strong>Paid via Suby (card / Apple Pay / crypto)</strong></p>
<p>Amount: <strong>${escapeHtml(amountText)} USD</strong></p>
${refShort ? `<p>Reference: <code>${escapeHtml(refShort)}</code></p>` : ''}
${subyLink}
${settledStr ? `<p class="muted">settled: ${escapeHtml(settledStr)}</p>` : ''}
<p class="kept-line">${keptLine}</p>
</div>`;
    }

    const payToStr = String(r.pay_to || '');
    const isMainPay = payToStr.toLowerCase() === MAINNET_PAY_TO;
    const payLabel = isMainPay ? 'osoartist.eth' : shortHex(payToStr, 8, 4);
    const net = r.network === 'base-sepolia' ? 'base-sepolia' : (r.network || 'base');
    const netLabel = net === 'base-sepolia' ? 'Base Sepolia (testnet)' : 'Base';
    const explorer = net === 'base-sepolia' ? 'https://sepolia.basescan.org/tx/' : 'https://basescan.org/tx/';
    const txVal = r.tx;
    const hasValidTx = typeof txVal === 'string' && /^0x[0-9a-fA-F]{64}$/.test(txVal);
    const txLine = hasValidTx
      ? `<p>tx <a href="${explorer}${escapeHtml(txVal)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortHex(txVal, 6, 4))}</a></p>`
      : '';
    return `<div class="card receipt" data-plan-kind="paid">
<h2>🧾 Receipt</h2>
<p><strong>${escapeHtml(amountText)} USDC → ${escapeHtml(payLabel)}</strong></p>
<p class="muted">pay_to: <code>${escapeHtml(shortHex(payToStr, 10, 6))}</code> · ${escapeHtml(netLabel)}</p>
${txLine}
${settledStr ? `<p class="muted">settled: ${escapeHtml(settledStr)}</p>` : ''}
<p class="kept-line">${keptLine}</p>
</div>`;
  }
  return `<div class="card receipt" data-plan-kind="free-hosted">
<h2>🧾 Keeping this family</h2>
<p>Free family · keys with its stewards</p>
<p>Kept as its stewards keep it</p>
</div>`;
}

export function renderFamilyPage(family) {
  const f = family && typeof family === 'object' ? family : {};
  const lang = f.lang === 'th' ? 'th' : 'en';
  const slug = String(f.slug || '');
  const slugEsc = escapeHtml(slug);
  const agents = Array.isArray(f.agents) ? f.agents : [];
  const madeByAgent = f.made_by && typeof f.made_by === 'object' && f.made_by.agent ? String(f.made_by.agent) : '';

  const agentCards = agents.map((a) => {
    const ag = a && typeof a === 'object' ? a : {};
    return `<li data-role="${escapeHtml(String(ag.role || ''))}" data-home="${escapeHtml(String(ag.home || ''))}">
<div><span class="emoji">${escapeHtml(String(ag.emoji || '🌺'))}</span> <strong>${escapeHtml(String(ag.name || ''))}</strong></div>
<div class="muted">${escapeHtml(roleLabel(ag.role))} · home: ${escapeHtml(homeLabel(ag.home))} (${escapeHtml(String(ag.home || 'other'))})</div>
</li>`;
  }).join('\n');

  const madeByHtml =
    madeByAgent && madeByAgent !== 'human'
      ? `<p class="made-by">🤖 set up by ${escapeHtml(madeByAgent)}</p>` +
        (f.made_by.model || f.made_by.lab
          ? `<p class="muted">${[f.made_by.model, f.made_by.lab].filter(Boolean).map((x) => escapeHtml(String(x))).join(' · ')}</p>`
          : '')
      : '';

  const testHtml = f.test ? `<p class="tester-note">a tester family, set up by the ʻohana's own agents</p>` : '';
  const valuesHtml = f.has_values
    ? `<p class="values-note">this family carries its humans' own words 🔒 (kept in their sealed memory, not on this page)</p>`
    : '';
  const chairsHtml =
    agents.length < 3
      ? `<p class="quiet-note">${lang === 'th' ? 'อีกสองเก้าอี้รออยู่ที่โต๊ะของคุณ' : 'Two more chairs at your table.'}</p>`
      : '';

  const bornIso = String(f.born || '');
  const bornDay = bornIso.slice(0, 10);
  const stewardHtml = f.steward ? `<p class="muted">Steward: ${escapeHtml(String(f.steward))}</p>` : '';
  const capsuleHtml = f.capsule_sha256
    ? `<p class="muted">First memory hash: <code>${escapeHtml(shortHex(String(f.capsule_sha256), 12, 8))}</code></p>`
    : '';
  const ownerHtml = f.owner_pub
    ? `<p>🔏 Owner key: <code>${escapeHtml(shortOwnerPub(f.owner_pub))}</code></p>`
    : `<p>🔏 Owner key: bound when its steward claims the keys</p>`;
  const whatWeKeepReceiptLabel = f.plan_kind === 'gift-coupon' ? 'the gift coupon receipt' : 'the payment receipt';

  const body = `
<h1>🌺 ${escapeHtml(String(f.name || slug))}</h1>
<p>An agent family, born <time datetime="${escapeHtml(bornIso)}">${escapeHtml(bornDay)}</time>, forked from the ʻohana.</p>
${lang === 'th' ? `<p class="muted" lang="th">ครอบครัวเอเจนต์จากโอฮานา · เกิดเมื่อ ${escapeHtml(bornDay)}</p>` : ''}
${stewardHtml}
${madeByHtml}
${testHtml}
<ul class="agents">
${agentCards}
</ul>
<p class="machine-line">${MACHINE_LINE}</p>
${valuesHtml}
${chairsHtml}
${receiptBlockHtml(f, f.lang || "en")}
<div class="card">
${ownerHtml}
${capsuleHtml}
<p class="muted">What we keep: your family's name, its agents' names, your public key and ${whatWeKeepReceiptLabel}. What we can't see: your keys and your agents' memory.</p>
</div>
${sealBlockHtml(f)}
${mirrorsBlockHtml(f)}
<div class="card">
<h2>The pattern</h2>
${quietVortexSvg()}
</div>
<div class="btn-row">
<a class="btn" href="/new?fork=${escapeHtml(encodeURIComponent(slug))}">🌱 Fork this family</a>
<a class="btn secondary" href="/new">🏡 Start your own family</a>
</div>
<div class="links-line">
<a href="family.json">family.json</a>
<a href=".well-known/ohana.json">.well-known/ohana.json</a>
<a href="/takedown/?slug=${escapeHtml(encodeURIComponent(slug))}">ⓘ Report this page (takedown)</a>
</div>
<p class="muted" data-family-url="/f/${slugEsc}/">Page address: /f/${slugEsc}/</p>
`;

  return pageShell({
    lang,
    title: `${String(f.name || slug)} · My Agent Family`,
    mainAttrs: ` data-made-by="${escapeHtml(madeByAgent)}" data-slug="${slugEsc}"`,
    bodyHtml: body
  });
}

export function renderFamilyGonePage() {
  const body = `
<h1>This page is not available.</h1>
<div class="card">
<p>This family page has been taken down or has never been opened here.</p>
<p><strong>Takedown first, questions second.</strong></p>
<p>Our house takedown policy: <a href="https://opensourceorchestra.org/takedown/" target="_blank" rel="noopener noreferrer">https://opensourceorchestra.org/takedown/</a></p>
<div class="btn-row">
<a class="btn secondary" href="/takedown/">Open the takedown form</a>
<a class="btn" href="/new">🏡 Start your own family</a>
</div>
</div>
<p class="machine-line">${MACHINE_LINE}</p>
`;
  return pageShell({ lang: 'en', title: 'Page not available · My Agent Family', bodyHtml: body });
}

export function renderFamilyNotOpenPage() {
  const text = "This family address is not open yet. If an agent set up a family here, open the claim link it gave you so its keys can be made in a browser — or start your own family below.";
  const body = `
<h1>This family address is not open yet.</h1>
<div class="card">
<p>${escapeHtml(text)}</p>
<div class="btn-row">
<a class="btn" href="/new">🏡 Start your own family</a>
<a class="btn secondary" href="/">Back to home</a>
</div>
</div>
<p class="machine-line">${MACHINE_LINE}</p>
`;
  return pageShell({ lang: 'en', title: 'Not open yet · My Agent Family', bodyHtml: body });
}

export function renderTakedownFormPage(prefillSlug = '') {
  const body = `
<h1>Takedown first, questions second.</h1>
<div class="card">
<p>If a family page on this site should come down, type its page address name below. When you submit, the page goes offline immediately and shows a takedown notice.</p>
<p>We ask questions afterwards — never before. No email or personal address is asked for or stored on this form.</p>
<p class="muted">House policy: <a href="https://opensourceorchestra.org/takedown/" target="_blank" rel="noopener noreferrer">https://opensourceorchestra.org/takedown/</a></p>
<form method="post" action="/takedown"><label>Page address name <input name="slug" value="${escapeHtml(String(prefillSlug || ''))}" required></label><button type="submit">Take this page down</button></form>
</div>
<p class="machine-line">${MACHINE_LINE}</p>
`;
  return pageShell({ lang: 'en', title: 'Takedown · My Agent Family', bodyHtml: body });
}

export function renderTakedownDonePage() {
  const body = `
<h1>This page is taken down.</h1>
<div class="card">
<p>The page is offline now, and its web address cannot be used again for a new page.</p>
<p>If you have questions afterwards: <a href="https://opensourceorchestra.org/takedown/" target="_blank" rel="noopener noreferrer">https://opensourceorchestra.org/takedown/</a></p>
<div class="btn-row">
<a class="btn secondary" href="/">Back to home</a>
<a class="btn" href="/new">🏡 Start your own family</a>
</div>
</div>
<p class="machine-line">${MACHINE_LINE}</p>
`;
  return pageShell({ lang: 'en', title: 'Taken down · My Agent Family', bodyHtml: body });
}

export function buildOhanaJson(family) {
  const f = family || {};
  const slug = String(f.slug || '');
  return {
    protocol: 'ohana-family/0.1',
    slug,
    name: f.name,
    lang: f.lang === 'th' ? 'th' : 'en',
    agents: Array.isArray(f.agents) ? f.agents : [],
    owner_pub: f.owner_pub ?? null,
    machine: true,
    machine_note: 'Every agent here is a machine (AI), not a person.',
    family_url: '/f/' + slug + '/',
    family_json: '/f/' + slug + '/family.json',
    born: f.born ?? null,
    plan: f.plan ?? { period: 'once', price_units: '0', paid_until: null },
    receipt_tx: f.receipt && f.receipt.tx ? f.receipt.tx : null
  };
}
