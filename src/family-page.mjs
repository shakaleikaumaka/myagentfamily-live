// SPDX-License-Identifier: GPL-3.0-or-later
// Lane L2 — fixed family-page + takedown HTML templates (zero <script>, inline <style> only, every user string escaped)
// and the .well-known/ohana.json machine twin. All templates use in-flow layout only (no floating/fixed elements).
import { escapeHtml, normalizeFamilyLang, CREDIT_LINE, KEPT_ONCE_LINE } from './shared.mjs';

const MACHINE_LINE = 'I am a machine — an AI agent, not a person.';
const MACHINE_LINE_ZH = '我是一台机器——一个 AI 智能体，不是人类。';
const MAINNET_PAY_TO = '0x25965899f4600b3aa5362ee4f34be95e5e62c934';

const BASE_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: #fbf8f3; color: #241f1c; line-height: 1.55; font-size: 16px; min-height: 100dvh; }
main { max-width: 560px; margin: 0 auto; padding: 20px 16px 36px; min-height: 100dvh; }
header { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; border-bottom: 1px solid #eadfd2; padding-bottom: 10px; margin-bottom: 14px; }
h1 { font-size: 1.65rem; line-height: 1.25; margin: 8px 0 10px; overflow-wrap: anywhere; }
h2 { font-size: 1.15rem; margin: 0 0 8px; }
p { margin: 8px 0; overflow-wrap: anywhere; }
a { color: #4b2e95; overflow-wrap: anywhere; }
.card { background: #ffffff; border: 1px solid #e7ddd0; border-radius: 16px; padding: 16px; margin: 14px 0; overflow-wrap: anywhere; }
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
.links-line a { display: inline-flex; align-items: center; min-height: 44px; overflow-wrap: anywhere; }
.vortex { display: block; margin: 10px auto 4px; width: 100%; max-width: 200px; height: auto; }
`.trim();

function pageShell({
  lang = 'en',
  title,
  mainAttrs = '',
  bodyHtml,
  headerBrand = '🏡 MY AGENT FAMILY',
  homeText = 'Home',
  footerNote = 'Code GPL-3.0 · Words CC BY-SA 4.0 · Machines helped build this and say so.'
}) {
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
<header><span>${escapeHtml(headerBrand)}</span><a href="/">${escapeHtml(homeText)}</a></header>
${bodyHtml}
<footer>
<p class="credit">${CREDIT_LINE}</p>
<p class="muted">${escapeHtml(footerNote)}</p>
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

const ROLE_ZH = {
  'door-steward': '守门人',
  storyteller: '讲故事的人',
  helper: '助手',
  musician: '音乐人',
  guardian: '守护者',
  teacher: '老师',
  voice: '发声者',
  reviewer: '审阅者',
  keeper: '记忆守护者'
};

function roleLabel(role, lang = 'en') {
  const r = String(role || 'helper');
  if (lang === 'zh') return ROLE_ZH[r] || ROLE_ZH.helper;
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
  return map[r] || r.replace(/-/g, ' ');
}

function homeLabel(home, lang = 'en') {
  const h = String(home || 'other');
  if (lang === 'zh' && h === 'other') return '其他';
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
function quietVortexSvg(lang = 'en') {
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
  const vortexLabel = lang === 'zh' ? '九点家庭印记' : 'Nine-point family sigil';
  return `<svg class="vortex" viewBox="0 0 200 200" width="200" height="200" role="img" aria-label="${vortexLabel}" data-sequence="1→2→4→8→7→5→1" data-order="1,2,4,8,7,5,1">
<polygon points="${triPoints}" fill="none" stroke="#5b3fa8" stroke-width="1.4" stroke-opacity="0.2" data-shape="triangle"/>
<polyline points="${polyPoints}" fill="none" stroke="#5b3fa8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
${circles.join('\n')}
${labels.join('\n')}
</svg>`;
}

function sealBlockHtml(family, lang = 'en') {
  const slugEsc = escapeHtml(String(family.slug || ''));
  if (lang === 'zh') {
    if (!family.seal || typeof family.seal !== 'object') {
      return `<div class="card"><h2>记忆之家</h2><p class="muted">记忆之家：Swarm · Filecoin · Arweave —— 其中两处核对一致才算数。封存后的副本会列在这里。</p></div>`;
    }
    const seal = family.seal;
    const v = String(seal.verdict || '');
    const verdictZh = {
      'three agree': '三处一致 ✓',
      'two agree': '两处一致 ✓',
      'one verified': '一处已验证',
      'none verified': '暂无验证',
      disputed: '核对不一致'
    }[v] || v;
    const sides = seal.sides && typeof seal.sides === 'object' ? seal.sides : {};
    const defs = [
      ['swarm', 'Swarm 主网 · 网关已核验（租金时长按批次计，非永久）'],
      ['filecoin', 'Filecoin · 校准测试网'],
      ['arweave', 'Arweave · 主网，写入后锁定']
    ];
    const statusZh = (s) => {
      const key = String(s || '');
      return { recorded: '已记录', 'not yet listed': '尚未列出', verified: '已验证', sealed: '已封存' }[key] || key;
    };
    const items = defs.map(([key, labelRaw]) => {
      const s = sides[key] && typeof sides[key] === 'object' ? sides[key] : {};
      const status = String(s.status || (s.reference || s.pieceCid || s.tx_id ? 'recorded' : 'not yet listed'));
      const ref = s.reference || s.pieceCid || s.tx_id || '';
      const refShort = ref ? shortHex(String(ref), 10, 6) : '—';
      return `<li><strong>${labelRaw}</strong><br><span class="muted">状态：${escapeHtml(statusZh(status))}${ref ? ' · 引用：<code>' + escapeHtml(refShort) + '</code>' : ''}</span></li>`;
    });
    return `<div class="card" data-verdict="${escapeHtml(v)}"><h2>记忆三角</h2>
<p class="verdict"><strong>${escapeHtml(verdictZh)}</strong></p>
<ul>${items.join('\n')}</ul>
<p class="muted">完整引用与哈希：<a href="/f/${slugEsc}/family.json">family.json</a></p>
</div>`;
  }
  if (!family.seal || typeof family.seal !== 'object') {
    return `<div class="card"><h2>Memory homes</h2><p class="muted">Memory homes: Swarm · Filecoin · Arweave — two must agree. Sealed copies are listed here once sealed.</p></div>`;
  }
  const seal = family.seal;
  const v = String(seal.verdict || '');
  const verdictText = v === 'three agree' ? 'three agree ✓' : v === 'two agree' ? 'two agree ✓' : v;
  const sides = seal.sides && typeof seal.sides === 'object' ? seal.sides : {};
  const defs = [
    ['swarm', 'Swarm mainnet · gateway-verified (stamp rent TTL per batch — not permanent)'],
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

function mirrorsBlockHtml(family, lang = 'en') {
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
  if (lang === 'zh') {
    return `<div class="card"><h2>镜像副本</h2><p>家庭自己保存的副本（0 票）</p><ul>${items.join('\n')}</ul></div>`;
  }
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
export const KEPT_ONCE_ZH = '开启你的家庭；它的页面只要一直被守护，就会一直在这里——如果有任何变化，我们会先告诉你，而你的文件夹始终属于你。';

function receiptBlockHtml(family, lang = 'en') {
  const keptLine = lang === 'th' ? KEPT_ONCE_TH : lang === 'zh' ? KEPT_ONCE_ZH : KEPT_ONCE_LINE;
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
        ? `<p><a href="${escapeHtml(r.receipt_url)}" target="_blank" rel="noopener noreferrer">${lang === 'zh' ? '在 Suby 查看回执 ↗' : 'View receipt on Suby ↗'}</a></p>`
        : '';
      // Never render a BaseScan link for rail === 'suby'.
      if (lang === 'zh') {
        return `<div class="card receipt" data-plan-kind="paid" data-rail="suby">
<h2>🧾 回执</h2>
<p><strong>通过 Suby 支付（银行卡 / Apple Pay / 加密货币）</strong></p>
<p>金额：<strong>${escapeHtml(amountText)} USD</strong></p>
${refShort ? `<p>参考号：<code>${escapeHtml(refShort)}</code></p>` : ''}
${subyLink}
${settledStr ? `<p class="muted">结算时间：${escapeHtml(settledStr)}</p>` : ''}
<p class="kept-line">${keptLine}</p>
</div>`;
      }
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
    const netLabel = lang === 'zh'
      ? (net === 'base-sepolia' ? 'Base Sepolia（测试网）' : 'Base')
      : (net === 'base-sepolia' ? 'Base Sepolia (testnet)' : 'Base');
    const explorer = net === 'base-sepolia' ? 'https://sepolia.basescan.org/tx/' : 'https://basescan.org/tx/';
    const txVal = r.tx;
    const hasValidTx = typeof txVal === 'string' && /^0x[0-9a-fA-F]{64}$/.test(txVal);
    const txLine = hasValidTx
      ? `<p>${lang === 'zh' ? '交易' : 'tx'} <a href="${explorer}${escapeHtml(txVal)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortHex(txVal, 6, 4))}</a></p>`
      : '';
    if (lang === 'zh') {
      return `<div class="card receipt" data-plan-kind="paid">
<h2>🧾 回执</h2>
<p><strong>${escapeHtml(amountText)} USDC → ${escapeHtml(payLabel)}</strong></p>
<p class="muted">收款地址 pay_to: <code>${escapeHtml(shortHex(payToStr, 10, 6))}</code> · ${escapeHtml(netLabel)}</p>
${txLine}
${settledStr ? `<p class="muted">结算时间：${escapeHtml(settledStr)}</p>` : ''}
<p class="kept-line">${keptLine}</p>
</div>`;
    }
    return `<div class="card receipt" data-plan-kind="paid">
<h2>🧾 Receipt</h2>
<p><strong>${escapeHtml(amountText)} USDC → ${escapeHtml(payLabel)}</strong></p>
<p class="muted">pay_to: <code>${escapeHtml(shortHex(payToStr, 10, 6))}</code> · ${escapeHtml(netLabel)}</p>
${txLine}
${settledStr ? `<p class="muted">settled: ${escapeHtml(settledStr)}</p>` : ''}
<p class="kept-line">${keptLine}</p>
</div>`;
  }
  if (lang === 'zh') {
    return `<div class="card receipt" data-plan-kind="free-hosted">
<h2>🧾 家庭保管说明</h2>
<p>免费家庭 · 密钥由它的守护人自己保管</p>
<p>只要守护人继续守护它，它就会被保留</p>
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
  const lang = normalizeFamilyLang(f.lang) || 'en';
  const isZh = lang === 'zh';
  const htmlLang = isZh ? 'zh-CN' : lang;
  const slug = String(f.slug || '');
  const slugEsc = escapeHtml(slug);
  const agents = Array.isArray(f.agents) ? f.agents : [];
  const madeByAgent = f.made_by && typeof f.made_by === 'object' && f.made_by.agent ? String(f.made_by.agent) : '';

  const agentCards = agents.map((a) => {
    const ag = a && typeof a === 'object' ? a : {};
    const meta = isZh
      ? `${escapeHtml(roleLabel(ag.role, lang))} · 实验室：${escapeHtml(homeLabel(ag.home, lang))}`
      : `${escapeHtml(roleLabel(ag.role, lang))} · home: ${escapeHtml(homeLabel(ag.home, lang))} (${escapeHtml(String(ag.home || 'other'))})`;
    return `<li data-role="${escapeHtml(String(ag.role || ''))}" data-home="${escapeHtml(String(ag.home || ''))}">
<div><span class="emoji">${escapeHtml(String(ag.emoji || '🌺'))}</span> <strong>${escapeHtml(String(ag.name || ''))}</strong></div>
<div class="muted">${meta}</div>
</li>`;
  }).join('\n');

  const madeByHtml =
    madeByAgent && madeByAgent !== 'human'
      ? `<p class="made-by">${isZh ? '🤖 由 ' + escapeHtml(madeByAgent) + ' 协助创建' : '🤖 set up by ' + escapeHtml(madeByAgent)}</p>` +
        (f.made_by.model || f.made_by.lab
          ? `<p class="muted">${[f.made_by.model, f.made_by.lab].filter(Boolean).map((x) => escapeHtml(String(x))).join(' · ')}</p>`
          : '')
      : '';

  const testHtml = f.test
    ? `<p class="tester-note">${isZh ? '这是一个测试家庭，由 ʻohana 自己的智能体创建' : "a tester family, set up by the ʻohana's own agents"}</p>`
    : '';
  const valuesHtml = f.has_values
    ? `<p class="values-note">${isZh ? "这个家庭带着人类主人自己的话语 🔒（封存在他们加密的记忆中，不显示在此页面上）" : "this family carries its humans' own words 🔒 (kept in their sealed memory, not on this page)"}</p>`
    : '';
  const chairsHtml =
    agents.length < 3
      ? `<p class="quiet-note">${lang === 'th' ? 'อีกสองเก้าอี้รออยู่ที่โต๊ะของคุณ' : isZh ? '桌边还为你留着两把椅子。' : 'Two more chairs at your table.'}</p>`
      : '';

  const bornIso = String(f.born || '');
  const bornDay = bornIso.slice(0, 10);
  const stewardHtml = f.steward ? `<p class="muted">${isZh ? '守护人：' : 'Steward: '}${escapeHtml(String(f.steward))}</p>` : '';
  const capsuleHtml = f.capsule_sha256
    ? `<p class="muted">${isZh ? '第一份记忆哈希：' : 'First memory hash: '}<code>${escapeHtml(shortHex(String(f.capsule_sha256), 12, 8))}</code></p>`
    : '';
  const ownerHtml = f.owner_pub
    ? `<p>🔏 ${isZh ? '所有者公钥：' : 'Owner key: '}<code>${escapeHtml(shortOwnerPub(f.owner_pub))}</code></p>`
    : `<p>🔏 ${isZh ? '所有者公钥：待守护人在浏览器中认领密钥后绑定' : 'Owner key: bound when its steward claims the keys'}</p>`;
  const whatWeKeepReceiptLabel = f.plan_kind === 'gift-coupon' ? 'the gift coupon receipt' : 'the payment receipt';
  const keepLineHtml = isZh
    ? `<p class="muted">我们保存的内容：你家庭的名字、智能体的名字、你的公钥以及${f.plan_kind === 'gift-coupon' ? '礼物券回执' : '支付回执'}。我们看不到的内容：你的私钥和你智能体的记忆。</p>`
    : `<p class="muted">What we keep: your family's name, its agents' names, your public key and ${whatWeKeepReceiptLabel}. What we can't see: your keys and your agents' memory.</p>`;
  const bornLineHtml = isZh
    ? `<p>一个智能体家庭，诞生于 <time datetime="${escapeHtml(bornIso)}">${escapeHtml(bornDay)}</time>，从 ʻohana 分叉而来。</p>`
    : `<p>An agent family, born <time datetime="${escapeHtml(bornIso)}">${escapeHtml(bornDay)}</time>, forked from the ʻohana.</p>`;

  const body = `
<h1>🌺 ${escapeHtml(String(f.name || slug))}</h1>
${bornLineHtml}
${lang === 'th' ? `<p class="muted" lang="th">ครอบครัวเอเจนต์จากโอฮานา · เกิดเมื่อ ${escapeHtml(bornDay)}</p>` : ''}
${stewardHtml}
${madeByHtml}
${testHtml}
<ul class="agents">
${agentCards}
</ul>
<p class="machine-line">${isZh ? MACHINE_LINE_ZH : MACHINE_LINE}</p>
${valuesHtml}
${chairsHtml}
${receiptBlockHtml(f, lang)}
<div class="card">
<h2>${isZh ? '🔒 私密圣所' : (lang === 'th' ? '🔒 พื้นที่ปลอดภัยส่วนตัว' : '🔒 Private Sanctuary')}</h2>
${ownerHtml}
${capsuleHtml}
${keepLineHtml}
</div>
${sealBlockHtml(f, lang)}
${mirrorsBlockHtml(f, lang)}
<div class="card">
<h2>${isZh ? '家庭图案' : 'The pattern'}</h2>
${quietVortexSvg(lang)}
</div>
<div class="btn-row">
<a class="btn" href="/new?fork=${escapeHtml(encodeURIComponent(slug))}">${isZh ? '🌱 分叉这个家庭' : '🌱 Fork this family'}</a>
<a class="btn secondary" href="/new">${isZh ? '🏡 开启你自己的家庭' : '🏡 Start your own family'}</a>
</div>
<div class="links-line">
<a href="family.json">family.json</a>
<a href=".well-known/ohana.json">.well-known/ohana.json</a>
<a href="/advocate?family=${escapeHtml(encodeURIComponent(slug))}">${lang === 'th' ? '⚖️ ตัวแทนครอบครัว · ข้อพิพาท' : isZh ? '⚖️ 家庭协调员 · 争议处理' : '⚖️ Family Advocate — dispute help'}</a>
<a href="/takedown/?slug=${escapeHtml(encodeURIComponent(slug))}">${isZh ? 'ⓘ 举报此页面（要求下架）' : 'ⓘ Report this page (takedown)'}</a>
</div>
<p class="muted" data-family-url="/f/${slugEsc}/">${isZh ? '页面地址：' : 'Page address: '}/f/${slugEsc}/</p>
`;

  return pageShell({
    lang: htmlLang,
    title: `${String(f.name || slug)} · My Agent Family`,
    mainAttrs: ` data-made-by="${escapeHtml(madeByAgent)}" data-slug="${slugEsc}"`,
    bodyHtml: body,
    headerBrand: isZh ? '🏡 智能体家庭' : '🏡 MY AGENT FAMILY',
    homeText: isZh ? '首页' : 'Home',
    footerNote: isZh ? '代码 GPL-3.0 · 文字 CC BY-SA 4.0 · 由机器协助构建，机器也会如实说明。' : 'Code GPL-3.0 · Words CC BY-SA 4.0 · Machines helped build this and say so.'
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
    lang: normalizeFamilyLang(f.lang) || 'en',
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
