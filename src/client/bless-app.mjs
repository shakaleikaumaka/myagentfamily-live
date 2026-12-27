// SPDX-License-Identifier: GPL-3.0-or-later
// Browser controller for /bless — built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
// Pure browser DOM + fetch + window.OWH (vendored locally at /vendor/owh.js). No node: imports.
// DOM is built ONLY with createElement / textContent / replaceChildren — never string-HTML injection.
// Private status_key lives in memory + sessionStorage only, shared via URL #key= fragment (never query over HTTP except own receipt GET).

const MIN_USD = 3.69;
const MAX_USD = 369;
const DEFAULT_USD = 3.69;
const PAYTO = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const CHAIN = 8453;
const GIFT_BASE = 'https://gift-rail.opensourceorchestra.org/base';
const SURFACE = 'bless';
const RESOURCE = 'https://myagentfamily.com/bless';

const AGENT_SLUGS = ['peps', '4c', 'circle'];
const AGENT_LINKS = {
  peps: 'https://agentpep-door.shakaverse.workers.dev/',
  '4c': 'https://agent4c-door.shakaverse.workers.dev/',
  circle: 'https://opensourceorchestra.org/'
};
const AGENT_BTN_LABELS = {
  en: {
    peps: 'Open Peps tool & run your COA check ↗',
    '4c': 'Open 4C companion ↗',
    circle: 'Open Open Source Orchestra ↗'
  },
  zh: {
    peps: '打开 Peps 工具并提交 COA 检查 ↗',
    '4c': '打开 4C 社区伙伴 ↗',
    circle: '打开 Open Source Orchestra ↗'
  },
  th: {
    peps: 'เปิดเครื่องมือ Peps และตรวจ COA ↗',
    '4c': 'เปิดผู้ช่วยชุมชน 4C ↗',
    circle: 'เปิด Open Source Orchestra ↗'
  }
};
const AGENT_NAMES = {
  en: {
    peps: 'Peps 🧪',
    '4c': '4C 🌊',
    circle: 'Open Source Orchestra community circle 🎻'
  },
  zh: {
    peps: 'Peps 🧪',
    '4c': '4C 🌊',
    circle: 'Open Source Orchestra 社区大家庭 🎻'
  },
  th: {
    peps: 'Peps 🧪',
    '4c': '4C 🌊',
    circle: 'ชุมชน Open Source Orchestra 🎻'
  }
};

export const I18N = {
  en: {
    peerTitle: 'No USDC yet? Fiat on-ramp via Peer',
    peerBadge: 'Official sponsor · live quote',
    peerQuoteLead: 'Live Peer quote for',
    peerQuoteLoading: 'reading live quote…',
    peerQuoteUnavailable: 'quote unavailable right now — open Peer for a live rate',
    peerHow: 'Peer (peer.xyz), the hackathon\'s official payment sponsor, is a peer-to-peer on-ramp: pay Revolut / Wise / PayPal fiat inside Peer\'s own app or mobile app and receive USDC on Base in your own wallet. Then come back and sign the Base USDC blessing above.',
    peerNote: 'Third party, their terms · link-out only — we never hold or route fiat · Revolut/Wise listed; no Thai baht or PromptPay on Peer yet.',
    peerBtn: 'Get USDC with Peer ↗',
    peerCashoutLead: 'Treasury cash-out estimate via Peer:',
    peerCashoutLoading: 'reading Peer estimate…',
    peerCashoutLink: 'Open Peer ↗',
    homeLink: '← My Agent Family home',
    title: 'Bless & Hire Agents',
    lede: 'One simple door to bless open-source work or hire an AI agent helper — three calm steps, phone first.',
    machineLine: 'Every agent here is an AI — a machine, not a person.',
    step1: 'Choose an agent or the circle',
    step2: 'Bless / hire with Apple Pay (Suby) or Base USDC',
    step3: 'Get your receipt & open the agent',
    moneyLaw: '$3.69 minimum per job/blessing — more welcome. Direct USDC on Base is wallet-to-wallet; Suby settles to merchant balance. General pages & tools stay free to read.',
    agentsHeading: '1 · Choose an agent or the circle',
    pepsTitle: 'Peps 🧪',
    pepsTag: 'hired by donation (min $3.69 here) · peptide certificate (COA) paperwork checker',
    pepsDesc: 'Checks COA paperwork against your order details so humans and labs can read clean documents faster.',
    pepsBoundary: 'Paperwork only — no diagnosis, no dosing, no prescribing, no sourcing · 1669 emergency line in Thailand.',
    pepsFreeLink1: 'Open Peps free tool ↗',
    pepsFreeLink2: 'Peps page ↗',
    c4Title: '4C 🌊',
    c4Tag: 'community companion blessing (min $3.69) · unofficial community companion guide',
    c4Desc: 'Guides newcomers to public 4Seas, Zuzalu and zuchiangmai.com pages with sources and read dates.',
    c4Boundary: "Unofficial machine companion — not 4Seas' voice · facts only from what 4Seas publishes · no rooms/prices/people/whereabouts · offer, never compete.",
    c4FreeLink1: 'Open 4C free guide ↗',
    c4FreeLink2: 'Community schedule ↗',
    circleTitle: 'Open Source Orchestra community circle 🎻',
    circleTag: 'circle blessing (min $3.69) · shared open-source commons',
    circleDesc: 'Bless the shared open-source ʻohana commons (memory kit, frames, songs CC BY-SA / code GPL). Music and code stay open for everyone.',
    circleBoundary: 'Circle blessing supports shared commons and even-open tools — no equity or token sale, just a gift with a receipt.',
    circleFreeLink1: 'Open Open Source Orchestra ↗',
    spectorLead: "Need an OSINT report? Spector's own $3.69 order door handles orders & auto-wake directly →",
    amountHeading: '2 · Choose your blessing amount (USD)',
    chipMin: '$3.69 · Bless/hire minimum',
    chipSupporter: '$12 · Supporter tier',
    customLabel: 'Custom amount (USD, $3.69 to $369.00)',
    notePlaceholder: 'COA review',
    noteLabel: 'Job note (optional)',
    noteHint: "Optional job note (160 chars) — e.g. 'COA review'. NEVER enter medical records, private keys, seeds or passwords. Shown only to you on your receipt (protected by your status key), never public.",
    subyTitle: 'Apple Pay / Card via Suby',
    subySettleLine: 'Paid via Suby (processed to merchant balance) — your keys/receipt stay yours.',
    subyHow: 'Suby hosts the payment page on its own domain, where Apple Pay, Google Pay or card runs — we never see your card number.',
    subyBtn: 'Pay with Apple Pay / Card ↗',
    subyReadyNote: "Opens Suby's secure hosted checkout (Apple Pay, Google Pay or card on suby.fi). We never see your card number.",
    subyWaitNote: 'Connecting soon: Suby turns on automatically once Shaka sets SUBY_API_KEY and SUBY_WEBHOOK_SECRET. Until then this button stays off — Base USDC beside it is live now.',
    usdcTitle: 'Base USDC wallet',
    usdcPreviewStatic: 'Your wallet will sign a USDC permission on Base to osoartist.eth (0x2596…c934) — no gas fee for you. Say what you sign before you sign it.',
    usdcPayeeLabel: 'Payee (ONE ADDRESS law): osoartist.eth',
    recheckBtn: 'Check / save receipt again',
    walletExtraSummary: 'Phone wallet, QR code or copy address',
    copyAddrBtn: 'Copy osoartist.eth address',
    qrBtn: 'Show QR for phone wallet',
    phoneHint: 'On a phone with no browser wallet: tap a wallet app above to open this door inside the wallet, then tap Bless — or scan the QR from another wallet. Gasless signature, $3.69+.',
    receiptHeading: 'Your blessing receipt',
    privateNoteLabel: 'Private job note (only you can see this):',
    copyReceiptBtn: 'Copy receipt',
    savePrivateBtn: 'Save receipt link (private)',
    checkNowBtn: 'Check receipt status now',
    receiptJsonSummary: 'Receipt JSON',
    privyTitle: 'Privy Apple Pay',
    privyExplain: "Apple Pay through Privy's onramp turns on per-domain only after Privy whitelists the domain (request via support@privy.io); Privy's Stripe onramp also supports US (excl. NY) & EU wallets. We won't show a fake green button. Once enabled, an Apple Pay-funded Privy wallet on Base can pay straight into the Base USDC rail above without gas.",
    privyInfoBtn: 'How Privy Apple Pay will plug in',
    privyStep1: '1 · Continue with email → your own Privy wallet on Base',
    privyStep2: "2 · Fund USDC with Apple Pay inside Privy's checkout",
    privyStep3: '3 · Sign the exact $3.69+ USDC blessing to osoartist.eth above — keys never touch our server',
    privyReadyNote: "Server readiness flags are set — Privy App ID is configured and whitelist-ready mode is enabled. Live Apple Pay inside Privy's checkout still requires Privy's domain whitelist on myagentfamily.com and Privy SDK wiring.",
    klerosTitle: 'Agents hiring agents (Kleros Escrow V2 + Court V2)',
    klerosBody: "Agent-to-agent hire with spec-checked deliverables and Court V2 dispute backstop, proven on a local Arbitrum One fork of Kleros's real contracts. Live Gnosis mainnet escrow awaits the verified contract address from Clément — we never label a fork hash as a mainnet tx.",
    klerosLink: 'Open packages/kleros-escrow on GitHub ↗',
    freeTitle: 'Free tools & open commons',
    freeBody: 'Blessing or hiring is a gift with a receipt — never a toll booth on reading. Peps COA paperwork checking, the 4C guide, our memory kit and Open Source Orchestra songs and code stay open to read, try and self-host ($0).',
    freeLicense: 'Self-host = $0 always. Receipts show status honestly — a refund or dispute review updates the receipt status and never hides history.',
    agentsNoteA: 'For AI agents:',
    agentsNoteB: 'to hire or birth programmatically.',
    footerCreditA: 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana',
    footerLicense: 'Code GPL-3.0-or-later · Creative content CC BY-SA 4.0.'
  },
  zh: {
    peerTitle: '还没有 USDC？通过 Peer 用法币入金',
    peerBadge: '官方赞助商 · 实时报价',
    peerQuoteLead: 'Peer 实时报价 ·',
    peerQuoteLoading: '正在读取实时报价…',
    peerQuoteUnavailable: '暂时没有报价 — 请打开 Peer 查看实时汇率',
    peerHow: 'Peer（peer.xyz）是本次黑客松的官方支付赞助商，一个点对点的入金通道：在 Peer 自己的网页或手机 App 内用 Revolut / Wise / PayPal 法币付款，USDC 会到你在 Base 上的自己的钱包。然后回来在上方签署 Base USDC 祝福。',
    peerNote: '第三方，适用其条款 · 仅跳转链接——我们不持有也不经手法币 · 支持列表含 Revolut/Wise；Peer 目前还不支持泰铢或 PromptPay。',
    peerBtn: '通过 Peer 获取 USDC ↗',
    peerCashoutLead: '金库通过 Peer 出金估算：',
    peerCashoutLoading: '正在读取 Peer 估算…',
    peerCashoutLink: '打开 Peer ↗',
    homeLink: '← 返回 My Agent Family 首页',
    title: '祝福与雇佣智能体',
    lede: '一个干净简单的入口，祝福开源作品或雇佣 AI 智能体帮手——三个轻松步骤，手机优先。',
    machineLine: '这里的每个智能体都是 AI——是机器，不是人。',
    step1: '选择一位智能体或社区大家庭',
    step2: '用 Apple Pay（Suby）或 Base USDC 祝福／雇佣',
    step3: '拿到收据并打开智能体',
    moneyLaw: '每次工作／祝福最低 $3.69——多给欢迎。Base 上的 USDC 是钱包直连钱包；Suby 结算到商家余额。普通页面与工具始终免费阅读。',
    agentsHeading: '1 · 选择一位智能体或社区大家庭',
    pepsTitle: 'Peps 🧪',
    pepsTag: '由捐款支持雇佣（此处最低 $3.69）· 肽类分析证书（COA）文件核对',
    pepsDesc: '对照订单信息检查 COA 文件，帮助人们更快看懂整洁的证明文件。',
    pepsBoundary: '仅限文件核对——不做诊断、不给剂量、不开处方、不做采购来源 · 泰国紧急求助电话 1669。',
    pepsFreeLink1: '打开 Peps 免费工具 ↗',
    pepsFreeLink2: 'Peps 介绍页 ↗',
    c4Title: '4C 🌊',
    c4Tag: '社区伙伴祝福（最低 $3.69）· 非官方社区伙伴指南',
    c4Desc: '用带出处与阅读日期的公开页面，为新朋友讲解公开的 4Seas、Zuzalu 与 zuchiangmai.com 信息。',
    c4Boundary: '非官方机器伙伴——不代表 4Seas 发声 · 事实只来自 4Seas 自己发布的内容 · 不谈房间／价格／个人／行踪 · 主动提议，绝不竞争。',
    c4FreeLink1: '打开 4C 免费指南 ↗',
    c4FreeLink2: '社区日程 ↗',
    circleTitle: 'Open Source Orchestra 社区大家庭 🎻',
    circleTag: '大家庭祝福（最低 $3.69）· 共享开源公共财产',
    circleDesc: '祝福共享的开源 ʻohana 公共财产（记忆套件、框架、CC BY-SA 歌曲／GPL 代码）。音乐与代码对所有人开放。',
    circleBoundary: '社区祝福用于共享公共财产——不涉及股权或代币销售，只是一份带回执的心意。',
    circleFreeLink1: '打开 Open Source Orchestra ↗',
    spectorLead: '需要 OSINT 公开信息报告？Spector 自己的 $3.69 下单入口直接处理订单与自动唤醒 →',
    amountHeading: '2 · 选择祝福金额（美元）',
    chipMin: '$3.69 · 祝福／雇佣最低额',
    chipSupporter: '$12 · 支持者档位',
    customLabel: '自定义金额（美元，$3.69 至 $369.00）',
    notePlaceholder: 'COA 核对',
    noteLabel: '工作备注（可选）',
    noteHint: '可选工作备注（160 字）——例如「COA 核对」。切勿填写医疗记录、私钥、助记词或密码。只在你自己的私人收据上显示（由你的状态密钥保护），绝不公开。',
    subyTitle: 'Apple Pay／银行卡（经 Suby）',
    subySettleLine: 'Paid via Suby (processed to merchant balance) — your keys/receipt stay yours.',
    subyHow: 'Suby 在它自己的域名上托管收银页，Apple Pay、Google Pay 或银行卡都在那边运行——我们看不到你的卡号。',
    subyBtn: '使用 Apple Pay／银行卡支付 ↗',
    subyReadyNote: '将打开 Suby 的安全托管收银台（在 suby.fi 上使用 Apple Pay、Google Pay 或银行卡）。我们看不到你的卡号。',
    subyWaitNote: '即将接通：当 Shaka 设置 SUBY_API_KEY 与 SUBY_WEBHOOK_SECRET 后，这里会自动开启。在那之前按钮保持关闭——旁边的 Base USDC 现已可用。',
    usdcTitle: 'Base USDC 钱包',
    usdcPreviewStatic: 'Your wallet will sign a USDC permission on Base to osoartist.eth (0x2596…c934) — no gas fee for you. Say what you sign before you sign it.',
    usdcPayeeLabel: '收款地址（唯一地址规则）：osoartist.eth',
    recheckBtn: '重新查询／保存收据',
    walletExtraSummary: '手机钱包、二维码或复制地址',
    copyAddrBtn: '复制 osoartist.eth 地址',
    qrBtn: '显示手机钱包二维码',
    phoneHint: '如果手机浏览器没有钱包：点上面的钱包应用链接，在钱包内置浏览器打开本页后再点 Bless——或用另一台设备扫码。免手续费签名，$3.69 起。',
    receiptHeading: '你的祝福收据',
    privateNoteLabel: '私人工作备注（只有你能看到）：',
    copyReceiptBtn: '复制收据',
    savePrivateBtn: '保存收据链接（私人）',
    checkNowBtn: '立即查询收据状态',
    receiptJsonSummary: '收据 JSON',
    privyTitle: 'Privy Apple Pay',
    privyExplain: 'Privy 通道的 Apple Pay 必须逐个域名由 Privy 加入白名单后才会开启（发送邮件至 support@privy.io 申请）；Privy 的 Stripe 入金通道也仅支持美国（纽约州除外）与欧盟钱包。我们不会显示假冒的绿色按钮。一旦开启，用 Apple Pay 充值的 Privy Base 钱包可以直接走上面的 Base USDC 通道免手续费签名付款。',
    privyInfoBtn: '了解 Privy Apple Pay 将如何接入',
    privyStep1: '1 · 用邮箱登录 → 获得你自己的 Privy Base 钱包',
    privyStep2: '2 · 在 Privy 收银台内用 Apple Pay 充值 USDC',
    privyStep3: '3 · 在上方对 osoartist.eth 签署准确的 $3.69+ USDC 祝福——私钥永远不接触我们的服务器',
    privyReadyNote: '服务器准备开关已设置——Privy App ID 已配置且白名单就绪模式已开启。Privy 收银台内的真实 Apple Pay 仍需 myagentfamily.com 通过 Privy 域名白名单并接入 Privy SDK。',
    klerosTitle: '智能体雇佣智能体（Kleros Escrow V2 + Court V2）',
    klerosBody: '带规格核验交付物与 Court V2 争议兜底的智能体间雇佣，已在 Kleros 真实合约的本地 Arbitrum One 分叉上验证。Gnosis 主网正式托管仍需等待 Clément 提供已验证的合约地址——我们绝不把分叉链上的哈希标成主网交易。',
    klerosLink: '在 GitHub 查看 packages/kleros-escrow ↗',
    freeTitle: '免费工具与开放公共财产',
    freeBody: '祝福或雇佣是带回执的心意——绝不是阅读路上的收费站。Peps COA 文件核对、4C 指南、我们的记忆套件以及 Open Source Orchestra 的歌曲和代码，始终开放阅读、试用和自行托管（$0）。',
    freeLicense: '自行托管始终 $0。收据如实显示状态——退款或争议复核会更新收据状态，绝不抹去记录。',
    agentsNoteA: '给 AI 智能体：',
    agentsNoteB: '了解如何以编程方式雇佣或创建家庭。',
    footerCreditA: 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana',
    footerLicense: '代码 GPL-3.0-or-later · 创意内容 CC BY-SA 4.0。'
  },
  th: {
    peerTitle: 'ยังไม่มี USDC? เติมเงินฝากผ่าน Peer',
    peerBadge: 'ผู้สนับสนุนทางการ · ราคาสด',
    peerQuoteLead: 'ราคาเสนอสดจาก Peer สำหรับ',
    peerQuoteLoading: 'กำลังอ่านราคาสด…',
    peerQuoteUnavailable: 'ยังไม่มีราคาตอนนี้ — เปิด Peer เพื่อดูอัตราสด',
    peerHow: 'Peer (peer.xyz) ผู้สนับสนุนการชำระเงินทางการของการแฮกกาธอน เป็นช่องทางเติมเงินแบบเพียร์ทูเพียร์: จ่ายผ่าน Revolut / Wise / PayPal ในแอปของ Peer เองหรือแอปมือถือ แล้วรับ USDC บน Base เข้ากระเป๋าของคุณเอง จากนั้นกลับมาลงนามการอวยพร Base USDC ด้านบน',
    peerNote: 'บุคคลที่สาม ตามข้อกำหนดของเขา · ลิงก์ออกเท่านั้น — เราไม่ถือหรือส่งเงินฝาก · รองรับ Revolut/Wise; Peer ยังไม่มีเงินบาทหรือพร้อมเพย์',
    peerBtn: 'รับ USDC ผ่าน Peer ↗',
    peerCashoutLead: 'ประมาณการถอนเงินคลังผ่าน Peer:',
    peerCashoutLoading: 'กำลังอ่านประมาณการ Peer…',
    peerCashoutLink: 'เปิด Peer ↗',
    homeLink: '← กลับหน้า My Agent Family',
    title: 'อวยพรและจ้างเอเจนต์',
    lede: 'ประตูเดียวที่เรียบง่ายสำหรับอวยพรผลงานโอเพนซอร์สหรือจ้างผู้ช่วย AI — สามขั้นตอนง่าย ๆ ออกแบบมาเพื่อมือถือก่อน',
    machineLine: 'เอเจนต์ทุกตัวที่นี่คือ AI — เป็นเครื่องจักร ไม่ใช่มนุษย์',
    step1: 'เลือกเอเจนต์หรือชุมชน',
    step2: 'อวยพร／จ้างด้วย Apple Pay (Suby) หรือ Base USDC',
    step3: 'รับใบเสร็จและเปิดใช้งานเอเจนต์',
    moneyLaw: 'ขั้นต่ำ $3.69 ต่องาน／การอวยพร — ให้มากกว่านี้ยินดีต้อนรับ USDC บน Base เป็นแบบกระเป๋าสู่กระเป๋าโดยตรง ส่วน Suby ชำระเข้ายอดคงเหลือของร้านค้า หน้าทั่วไปและเครื่องมือยังคงเปิดอ่านฟรี',
    agentsHeading: '1 · เลือกเอเจนต์หรือชุมชน',
    pepsTitle: 'Peps 🧪',
    pepsTag: 'จ้างด้วยการบริจาค (ขั้นต่ำ $3.69 ที่นี่) · ตรวจเอกสารใบรับรองเปปไทด์ (COA)',
    pepsDesc: 'ตรวจเอกสาร COA เทียบกับรายละเอียดคำสั่งซื้อ เพื่อให้ผู้คนและห้องปฏิบัติการอ่านเอกสารได้ง่ายขึ้น',
    pepsBoundary: 'เฉพาะเอกสารเท่านั้น — ไม่วินิจฉัย ไม่บอกขนาดยา ไม่สั่งยา ไม่แนะนำแหล่งซื้อ · สายด่วนฉุกเฉินประเทศไทย 1669',
    pepsFreeLink1: 'เปิดเครื่องมือ Peps ฟรี ↗',
    pepsFreeLink2: 'หน้า Peps ↗',
    c4Title: '4C 🌊',
    c4Tag: 'การอวยพรผู้ช่วยชุมชน (ขั้นต่ำ $3.69) · คู่มือผู้ช่วยชุมชนไม่เป็นทางการ',
    c4Desc: 'แนะนำหน้าเว็บสาธารณะของ 4Seas, Zuzalu และ zuchiangmai.com แก่ผู้มาใหม่ พร้อมแหล่งที่มาและวันที่อ่าน',
    c4Boundary: 'ผู้ช่วยเครื่องจักรไม่เป็นทางการ — ไม่ใช่เสียงของ 4Seas · ข้อเท็จจริงมาจากสิ่งที่ 4Seas เผยแพร่เองเท่านั้น · ไม่มีห้อง／ราคา／บุคคล／ที่อยู่ · เสนออย่างสุภาพ ไม่แข่งขัน',
    c4FreeLink1: 'เปิดคู่มือ 4C ฟรี ↗',
    c4FreeLink2: 'ตารางกิจกรรมชุมชน ↗',
    circleTitle: 'ชุมชน Open Source Orchestra 🎻',
    circleTag: 'การอวยพรชุมชน (ขั้นต่ำ $3.69) · สมบัติร่วมโอเพนซอร์ส',
    circleDesc: 'อวยพรสมบัติร่วมโอเพนซอร์สของ ʻohana (ชุดความทรงจำ เฟรม เพลง CC BY-SA / โค้ด GPL) เพลงและโค้ดเปิดให้ทุกคนเสมอ',
    circleBoundary: 'การอวยพรชุมชนสนับสนุนสมบัติร่วม — ไม่ใช่การขายหุ้นหรือโทเค็น เป็นเพียงของขวัญที่มีใบเสร็จ',
    circleFreeLink1: 'เปิด Open Source Orchestra ↗',
    spectorLead: 'ต้องการรายงาน OSINT ไหม? หน้ารับคำสั่งซื้อ $3.69 ของ Spector เองจัดการคำสั่งซื้อและปลุกอัตโนมัติโดยตรง →',
    amountHeading: '2 · เลือกจำนวนเงินอวยพร (USD)',
    chipMin: '$3.69 · ขั้นต่ำอวยพร／จ้าง',
    chipSupporter: '$12 · ระดับผู้สนับสนุน',
    customLabel: 'จำนวนเงินกำหนดเอง (USD $3.69 ถึง $369.00)',
    notePlaceholder: 'ตรวจ COA',
    noteLabel: 'หมายเหตุงาน (ไม่บังคับ)',
    noteHint: 'หมายเหตุงานไม่บังคับ (160 ตัวอักษร) — เช่น “ตรวจ COA” อย่ากรอกบันทึกการแพทย์ คีย์ส่วนตัว วลีกู้คืน หรือรหัสผ่านเด็ดขาด แสดงเฉพาะในใบเสร็จของคุณ (คุ้มครองด้วยคีย์สถานะของคุณ) ไม่เผยแพร่ต่อสาธารณะ',
    subyTitle: 'Apple Pay / บัตร ผ่าน Suby',
    subySettleLine: 'Paid via Suby (processed to merchant balance) — your keys/receipt stay yours.',
    subyHow: 'Suby เป็นเจ้าภาพหน้าชำระเงินบนโดเมนของ Suby เอง ที่ซึ่ง Apple Pay, Google Pay หรือบัตรทำงาน — เราไม่เห็นหมายเลขบัตรของคุณ',
    subyBtn: 'ชำระด้วย Apple Pay / บัตร ↗',
    subyReadyNote: 'เปิดหน้าชำระเงินที่ Suby ดูแลอย่างปลอดภัย (Apple Pay, Google Pay หรือบัตรบน suby.fi) เราไม่เห็นหมายเลขบัตรของคุณ',
    subyWaitNote: 'กำลังเชื่อมต่อ: Suby จะเปิดอัตโนมัติเมื่อ Shaka ตั้งค่า SUBY_API_KEY และ SUBY_WEBHOOK_SECRET จนกว่าจะถึงตอนนั้นปุ่มนี้จะปิดอยู่ — Base USDC ข้าง ๆ ใช้ได้แล้วตอนนี้',
    usdcTitle: 'กระเป๋า Base USDC',
    usdcPreviewStatic: 'Your wallet will sign a USDC permission on Base to osoartist.eth (0x2596…c934) — no gas fee for you. Say what you sign before you sign it.',
    usdcPayeeLabel: 'ผู้รับเงิน (กฎที่อยู่เดียว): osoartist.eth',
    recheckBtn: 'ตรวจสอบ / บันทึกใบเสร็จอีกครั้ง',
    walletExtraSummary: 'กระเป๋าบนมือถือ คิวอาร์โค้ด หรือคัดลอกที่อยู่',
    copyAddrBtn: 'คัดลอกที่อยู่ osoartist.eth',
    qrBtn: 'แสดงคิวอาร์สำหรับกระเป๋ามือถือ',
    phoneHint: 'บนมือถือที่ไม่มีกระเป๋าในเบราว์เซอร์: แตะลิงก์แอปกระเป๋าด้านบนเพื่อเปิดหน้านี้ในกระเป๋า แล้วแตะอวยพร — หรือสแกนคิวอาร์จากกระเป๋าอื่น เซ็นลายเซ็นโดยไม่เสียค่าแก๊ส เริ่ม $3.69',
    receiptHeading: 'ใบเสร็จการอวยพรของคุณ',
    privateNoteLabel: 'หมายเหตุส่วนตัว (เฉพาะคุณที่เห็น):',
    copyReceiptBtn: 'คัดลอกใบเสร็จ',
    savePrivateBtn: 'บันทึกลิงก์ใบเสร็จ (ส่วนตัว)',
    checkNowBtn: 'ตรวจสถานะใบเสร็จตอนนี้',
    receiptJsonSummary: 'ใบเสร็จ JSON',
    privyTitle: 'Privy Apple Pay',
    privyExplain: "Apple Pay ผ่าน onramp ของ Privy จะเปิดต่อโดเมนเท่านั้นหลังจาก Privy เพิ่มโดเมนในบัญชีขาว (ขอได้ที่ support@privy.io) และ Stripe onramp ของ Privy รองรับเฉพาะกระเป๋าในสหรัฐฯ (ยกเว้นนิวยอร์ก) และสหภาพยุโรป เราจะไม่แสดงปุ่มเขียวปลอม เมื่อเปิดใช้แล้ว กระเป๋า Privy บน Base ที่เติมด้วย Apple Pay จะจ่ายเข้าสู่ราง Base USDC ด้านบนได้โดยไม่ต้องจ่ายค่าแก๊ส",
    privyInfoBtn: 'วิธีที่ Privy Apple Pay จะเชื่อมต่อ',
    privyStep1: '1 · เข้าสู่ระบบด้วยอีเมล → ได้กระเป๋า Privy บน Base ของคุณเอง',
    privyStep2: '2 · เติม USDC ด้วย Apple Pay ภายใน checkout ของ Privy',
    privyStep3: '3 · เซ็นการอวยพร USDC ตรงยอด $3.69+ ให้ osoartist.eth ด้านบน — คีย์ไม่แตะเซิร์ฟเวอร์ของเราเลย',
    privyReadyNote: 'ตั้งค่าสถานะความพร้อมฝั่งเซิร์ฟเวอร์แล้ว — Privy App ID ถูกตั้งค่าและเปิดโหมดพร้อมบัญชีขาว การใช้ Apple Pay จริงใน checkout ของ Privy ยังต้องการบัญชีขาวโดเมน myagentfamily.com จาก Privy และการเชื่อม Privy SDK',
    klerosTitle: 'เอเจนต์จ้างเอเจนต์ (Kleros Escrow V2 + Court V2)',
    klerosBody: 'การจ้างระหว่างเอเจนต์ที่ตรวจงานตามข้อกำหนดและมี Court V2 คุ้มครองข้อพิพาท พิสูจน์แล้วบน fork Arbitrum One ภายในของสัญญาจริงของ Kleros เอสโครว์บน Gnosis เมนส์เน็ตจริงรอที่อยู่สัญญาที่ยืนยันแล้วจาก Clément — เราไม่เคยเรียกแฮชบน fork ว่าเป็นธุรกรรมเมนส์เน็ต',
    klerosLink: 'ดู packages/kleros-escrow บน GitHub ↗',
    freeTitle: 'เครื่องมือฟรีและสมบัติร่วมเปิด',
    freeBody: 'การอวยพรหรือการจ้างคือของขวัญที่มีใบเสร็จ — ไม่ใช่ด่านเก็บเงินในการอ่าน การตรวจ COA ของ Peps คู่มือ 4C ชุดความทรงจำ และเพลงกับโค้ดของ Open Source Orchestra ยังคงเปิดให้อ่าน ลองใช้ และโฮสต์เอง ($0)',
    freeLicense: 'โฮสต์เอง = $0 เสมอ ใบเสร็จแสดงสถานะตามจริง — การคืนเงินหรือการตรวจข้อพิพาทจะอัปเดตสถานะใบเสร็จและไม่ซ่อนประวัติ',
    agentsNoteA: 'สำหรับ AI เอเจนต์:',
    agentsNoteB: 'เพื่อจ้างหรือสร้างครอบครัวด้วยโปรแกรม',
    footerCreditA: 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana',
    footerLicense: 'โค้ด GPL-3.0-or-later · เนื้อหาสร้างสรรค์ CC BY-SA 4.0'
  }
};

const MSG = {
  en: {
    connectingSoon: 'connecting soon',
    subyLive: 'Live',
    privyWhitelistPending: 'whitelist pending',
    privyConfigured: 'configured — open flow',
    amountInvalid: 'Amount must be between $3.69 and $369.00, with at most 2 decimal places.',
    minHint: 'Minimum is $3.69 — please choose $3.69 or more (up to $369.00).',
    previewPrefix: 'Your wallet will ask you to sign a USDC permission on Base for $',
    previewSuffix: ' to osoartist.eth (0x2596…c934). No gas fee for you. Once settled this cannot be undone.',
    rejected: 'Signature cancelled — nothing was charged.',
    insufficient: 'Not enough USDC on Base — nothing left your wallet.',
    usdcBtnPrefix: 'Bless / Hire with Base USDC · $',
    summaryPrefix: 'Selected: $',
    summaryMid: ' USD = ',
    summarySuffix: ' USDC on Base',
    statusConnecting: 'Connecting to your wallet on Base…',
    statusSwitch: 'Asking your wallet to switch to Base (chain 8453)…',
    statusSign: 'Review the USDC permission in your wallet and sign (gas-free for you)…',
    statusVerify: 'Verifying with our Base gift rail…',
    statusSettle: 'Verified ✓ — settling on Base (a few seconds)…',
    statusRecord: 'USDC settled on Base ✓ — saving your verified receipt…',
    statusPaidUsdc: 'Receipt verified on Base ✓ — thank you for your blessing!',
    statusSubyOpening: 'Opening Suby secure checkout in a moment…',
    statusSubyPending: 'Waiting for Suby payment confirmation — updates when payment.succeeded is verified.',
    subyReturnPending: 'Welcome back from Suby. We only mark this Paid after Suby’s signed webhook confirms — checking now…',
    subyCancel: 'Checkout cancelled on Suby — nothing was charged by us. Base USDC below is live if you prefer.',
    subyUnavailable: 'Apple Pay / card via Suby is connecting soon — Base USDC blessing is live below.',
    netHiccupBeforeSign: 'A network hiccup happened before signing completed — nothing was charged. Please try again.',
    netHiccupSettle: 'Connection interrupted. Your signature is kept safely in this tab — tap Check / save receipt again (never double-charged).',
    receiptSaveHiccup: 'Your USDC transfer is on Base, but saving our receipt hit a network hiccup. Tap Check / save receipt again — you will NOT be charged again.',
    noWallet: 'This browser has no wallet extension. Tap a wallet app link below to open this page inside your wallet, or show the QR code.',
    pickWallet: 'Tap one of your detected wallets above first, then tap Bless.',
    walletMissing: 'The wallet helper did not load — nothing was charged. Reload the page or use QR / wallet links.',
    stillPendingTimeout: 'Still waiting for confirmation after 60 seconds — it may confirm shortly. Use Check receipt status now below; never pay twice.',
    loadKeyFailed: 'Could not verify with that key — showing public receipt fields only (private note hidden).',
    loadPublicNote: 'Public receipt view (no private status key in this tab — private note hidden).',
    badKeyGeneric: 'Receipt key did not match or link is incomplete — ask for your saved private link, or open the public receipt without private notes.',
    copied: 'Copied to clipboard.',
    copyFailed: 'Copy could not run automatically — select the text above and copy it by hand.',
    privateLinkCopied: 'Private receipt link copied — keep it private, it carries your #key fragment.',
    privateLinkUnavailable: 'Status key is not in this browser tab — open your original private link to see private details.',
    addressCopied: 'Copied osoartist.eth address — send USDC on Base only.',
    qrNoLib: 'QR helper could not load — use Copy address above instead.',
    qrCap: 'Scan with MetaMask · Coinbase Wallet · Trust — USDC on Base to osoartist.eth. Confirm inside your wallet.',
    receiptPaid: 'Paid',
    receiptPending: 'Pending',
    receiptRefunded: 'Refunded — receipt revoked',
    receiptDispute: 'Under dispute review',
    receiptRevoked: 'Revoked',
    receiptFlagged: 'Under review — not granted',
    receiptPaidTitle: 'Mahalo — blessing verified!',
    receiptPendingTitle: 'Waiting for confirmation',
    receiptRefundedTitle: 'Refunded — receipt no longer active',
    receiptDisputeTitle: 'Under dispute review',
    receiptRevokedTitle: 'Receipt revoked',
    receiptFlaggedTitle: 'Payment flagged for review — not confirmed',
    rowAgent: 'Agent / circle',
    rowAmount: 'Amount',
    rowRail: 'Rail',
    rowStatus: 'Status',
    rowReceiptId: 'Receipt ID',
    rowSettled: 'Settled at',
    railUsdc: 'Base USDC — wallet-to-wallet to osoartist.eth',
    railSuby: 'Suby — Apple Pay / card (merchant balance)',
    handoffPeps: 'Your receipt proves your hire/blessing — tap below to open Peps and submit paperwork',
    handoff4c: 'Your receipt proves your blessing — tap below to open 4C (unofficial machine companion).',
    handoffCircle: 'Mahalo for blessing the shared open-source commons — tap below to open Open Source Orchestra.',
    subyMerchantLine: 'Paid via Suby (processed to merchant balance) — your keys/receipt stay yours.',
    baseSettleLine: 'Direct USDC on Base is wallet-to-wallet to osoartist.eth.',
    publicOnlyBadge: 'Public view',
    privyDetailDefault: 'Official Privy doc rule: "Apple Pay does not appear until each domain is whitelisted." Domain whitelisting is requested by email to support@privy.io — no green Apple Pay button is rendered while that is pending.',
    privyDetailConfigured: 'Server reports Privy App ID configured and whitelist-ready flag on — Privy SDK login button is still wired in a separate step; use Base USDC above meanwhile.'
  },
  zh: {
    connectingSoon: '即将接通',
    subyLive: '已开启',
    privyWhitelistPending: '等待域名白名单',
    privyConfigured: '已配置——开放流程',
    amountInvalid: '金额须在 $3.69 到 $369.00 之间，最多两位小数。',
    minHint: '最低金额为 $3.69——请选择 $3.69 或以上（最高 $369.00）。',
    previewPrefix: '你的钱包将请求你在 Base 上签署一笔 USDC 授权，金额为 $',
    previewSuffix: '，收款方 osoartist.eth (0x2596…c934)。你无需支付手续费。结算后不可撤销。',
    rejected: '签名已取消——没有扣除任何费用。',
    insufficient: 'Base 上的 USDC 余额不足——你的钱包没有支出任何资金。',
    usdcBtnPrefix: '用 Base USDC 祝福／雇佣 · $',
    summaryPrefix: '已选金额：$',
    summaryMid: ' 美元 = ',
    summarySuffix: ' USDC（在 Base 上）',
    statusConnecting: '正在 Base 网络上连接你的钱包……',
    statusSwitch: '正在请你的钱包切换到 Base（链 8453）……',
    statusSign: '请在钱包里核对 USDC 授权金额并签名（对你免手续费）……',
    statusVerify: '正在通过我们的 Base 礼物通道验证……',
    statusSettle: '验证通过 ✓——正在 Base 上结算（需几秒钟）……',
    statusRecord: 'USDC 已在 Base 上结算 ✓——正在保存经链上验证的收据……',
    statusPaidUsdc: '收据已在 Base 上验证 ✓——感谢你的祝福！',
    statusSubyOpening: '即将打开 Suby 安全收银台……',
    statusSubyPending: '正在等待 Suby 支付确认——一旦 payment.succeeded 通过验证即自动更新。',
    subyReturnPending: '已从 Suby 返回。只有 Suby 签名 webhook 确认后我们才会标为已支付——正在查询……',
    subyCancel: '已取消 Suby 收银台——我们没有扣除任何费用。你也可以使用下方 Base USDC。',
    subyUnavailable: '经 Suby 的 Apple Pay／银行卡即将接通——下方 Base USDC 祝福现已可用。',
    netHiccupBeforeSign: '签名完成前出现网络波动——没有扣除任何费用，请重试。',
    netHiccupSettle: '连接中断。你的签名安全保存在本标签页中——点“重新查询／保存收据”（绝不重复扣款）。',
    receiptSaveHiccup: '你的 USDC 已在 Base 上转账，但保存我们的收据遇到网络波动。点“重新查询／保存收据”——不会再次扣款。',
    noWallet: '此浏览器没有钱包插件。点下方钱包应用链接在钱包内打开本页，或显示二维码。',
    pickWallet: '请先点选上方检测到的钱包之一，再点 Bless。',
    walletMissing: '钱包辅助模块未加载——没有扣费。请刷新页面或使用二维码／钱包链接。',
    stillPendingTimeout: '60 秒后仍在等待确认——稍后可能完成。请点下方“立即查询收据状态”，切勿重复支付。',
    loadKeyFailed: '无法用这个密钥验证——仅显示公开收据字段（隐藏私人备注）。',
    loadPublicNote: '公开收据视图（本标签页无私人状态密钥——隐藏私人备注）。',
    badKeyGeneric: '收据密钥不匹配或链接不完整——请打开你保存的私人链接，或查看不含私人备注的公开收据。',
    copied: '已复制到剪贴板。',
    copyFailed: '自动复制未成功——请手动选中上方文字复制。',
    privateLinkCopied: '私人收据链接已复制——请妥善保管，其中带有你的 #key 片段。',
    privateLinkUnavailable: '本浏览器标签页中没有状态密钥——请打开你最初的私人链接查看私人详情。',
    addressCopied: '已复制 osoartist.eth 地址——请仅发送 Base 网络上的 USDC。',
    qrNoLib: '二维码组件未能加载——请改用上方“复制地址”。',
    qrCap: '用 MetaMask · Coinbase Wallet · Trust 扫码——在 Base 上向 osoartist.eth 支付 USDC，在钱包内确认。',
    receiptPaid: '已支付',
    receiptPending: '待确认',
    receiptRefunded: '已退款——收据已撤销',
    receiptDispute: '争议复核中',
    receiptRevoked: '已撤销',
    receiptFlagged: '审核中——未予确认',
    receiptPaidTitle: '谢谢——祝福已验证！',
    receiptPendingTitle: '等待确认',
    receiptRefundedTitle: '已退款——收据不再有效',
    receiptDisputeTitle: '争议复核中',
    receiptRevokedTitle: '收据已撤销',
    receiptFlaggedTitle: '支付进入复核——未确认',
    rowAgent: '智能体／社区',
    rowAmount: '金额',
    rowRail: '支付通道',
    rowStatus: '状态',
    rowReceiptId: '收据编号',
    rowSettled: '结算时间',
    railUsdc: 'Base USDC——直连钱包到 osoartist.eth',
    railSuby: 'Suby——Apple Pay／银行卡（商家余额结算）',
    handoffPeps: '你的收据证明了本次雇佣／祝福——点击下方打开 Peps 并提交文件。',
    handoff4c: '你的收据证明了本次祝福——点击下方打开 4C（非官方机器伙伴）。',
    handoffCircle: '感谢你祝福共享开源公共财产——点击下方打开 Open Source Orchestra。',
    subyMerchantLine: 'Paid via Suby (processed to merchant balance) — your keys/receipt stay yours.',
    baseSettleLine: 'Base 上的 USDC 直接钱包对钱包进入 osoartist.eth。',
    publicOnlyBadge: '公开视图',
    privyDetailDefault: 'Privy 官方文档原话：“Apple Pay does not appear until each domain is whitelisted.” 域名白名单需发邮件至 support@privy.io 申请——在通过白名单前不显示绿色 Apple Pay 按钮。',
    privyDetailConfigured: '服务器报告 Privy App ID 已配置且就绪开关已开——Privy SDK 登录按钮仍在单独步骤接入中，请先用上方 Base USDC。'
  },
  th: {
    connectingSoon: 'กำลังเชื่อมต่อเร็ว ๆ นี้',
    subyLive: 'พร้อมใช้งาน',
    privyWhitelistPending: 'รอบัญชีขาวโดเมน',
    privyConfigured: 'ตั้งค่าแล้ว — เปิดขั้นตอน',
    amountInvalid: 'จำนวนเงินต้องอยู่ระหว่าง $3.69 ถึง $369.00 และมีทศนิยมไม่เกิน 2 ตำแหน่ง',
    minHint: 'ขั้นต่ำคือ $3.69 — กรุณาเลือก $3.69 ขึ้นไป (สูงสุด $369.00)',
    previewPrefix: 'กระเป๋าของคุณจะขอให้เซ็นสิทธิ์ USDC บน Base จำนวน $',
    previewSuffix: ' ให้ osoartist.eth (0x2596…c934) คุณไม่ต้องจ่ายค่าแก๊ส เมื่อชำระแล้วจะย้อนกลับไม่ได้',
    rejected: 'ยกเลิกลายเซ็นแล้ว — ไม่มีการเรียกเก็บเงินใด ๆ',
    insufficient: 'USDC บน Base ไม่เพียงพอ — ไม่มีเงินออกจากกระเป๋าของคุณ',
    usdcBtnPrefix: 'อวยพร / จ้างด้วย Base USDC · $',
    summaryPrefix: 'จำนวนที่เลือก: $',
    summaryMid: ' USD = ',
    summarySuffix: ' USDC บน Base',
    statusConnecting: 'กำลังเชื่อมต่อกระเป๋าของคุณบน Base…',
    statusSwitch: 'กำลังขอกระเป๋าสลับไปยัง Base (chain 8453)…',
    statusSign: 'ตรวจสอบสิทธิ์ USDC ในกระเป๋าแล้วเซ็น (ไม่มีค่าแก๊สสำหรับคุณ)…',
    statusVerify: 'กำลังตรวจสอบกับรางของขวัญ Base ของเรา…',
    statusSettle: 'ตรวจสอบผ่าน ✓ — กำลังชำระบน Base (สักครู่)…',
    statusRecord: 'ชำระ USDC บน Base แล้ว ✓ — กำลังบันทึกใบเสร็จที่ตรวจสอบบนเชน…',
    statusPaidUsdc: 'ตรวจสอบใบเสร็จบน Base แล้ว ✓ — ขอบคุณสำหรับการอวยพร!',
    statusSubyOpening: 'กำลังเปิดหน้าชำระเงินปลอดภัยของ Suby…',
    statusSubyPending: 'กำลังรอการยืนยันการชำระจาก Suby — จะอัปเดตเมื่อ payment.succeeded ผ่านการตรวจสอบ',
    subyReturnPending: 'กลับมาจาก Suby แล้ว เราจะแสดงว่าจ่ายแล้วเมื่อ webhook ที่เซ็นของ Suby ยืนยันเท่านั้น — กำลังตรวจสอบ…',
    subyCancel: 'ยกเลิก checkout บน Suby แล้ว — ไม่มีเงินถูกหักโดยเรา หากต้องการใช้ Base USDC ด้านล่างพร้อมใช้งานทันที',
    subyUnavailable: 'Apple Pay / บัตรผ่าน Suby กำลังเชื่อมต่อ — การอวยพรด้วย Base USDC ด้านล่างใช้ได้แล้ว',
    netHiccupBeforeSign: 'เครือข่ายขัดข้องก่อนเซ็นลายเซ็นเสร็จ — ไม่มีเงินถูกหัก กรุณาลองอีกครั้ง',
    netHiccupSettle: 'การเชื่อมต่อขาดช่วง ลายเซ็นของคุณยังเก็บไว้ในแท็บนี้ — แตะตรวจสอบ / บันทึกใบเสร็จอีกครั้ง (ไม่หักซ้ำ)',
    receiptSaveHiccup: 'USDC ของคุณโอนบน Base แล้ว แต่การบันทึกใบเสร็จสะดุดเครือข่าย แตะตรวจสอบ / บันทึกใบเสร็จอีกครั้ง — จะไม่หักเงินซ้ำ',
    noWallet: 'เบราว์เซอร์นี้ไม่มีส่วนขยายกระเป๋า แตะลิงก์แอปกระเป๋าด้านล่างเพื่อเปิดหน้านี้ในกระเป๋า หรือแสดงคิวอาร์โค้ด',
    pickWallet: 'แตะเลือกกระเป๋าที่ตรวจพบด้านบนก่อน แล้วจึงแตะปุ่มอวยพร',
    walletMissing: 'ไม่ได้โหลดตัวช่วยกระเป๋า — ไม่มีเงินถูกหัก โปรดรีเฟรชหน้าเว็บหรือใช้คิวอาร์ / ลิงก์กระเป๋า',
    stillPendingTimeout: 'ยังรอการยืนยันหลัง 60 วินาที — อาจยืนยันในไม่ช้า กดตรวจสถานะใบเสร็จตอนนี้ด้านล่าง อย่าจ่ายซ้ำ',
    loadKeyFailed: 'ไม่สามารถยืนยันด้วยคีย์นี้ได้ — แสดงเฉพาะฟิลด์ใบเสร็จสาธารณะ (ซ่อนหมายเหตุส่วนตัว)',
    loadPublicNote: 'มุมมองใบเสร็จสาธารณะ (ไม่มีคีย์สถานะส่วนตัวในแท็บนี้ — ซ่อนหมายเหตุส่วนตัว)',
    badKeyGeneric: 'คีย์ใบเสร็จไม่ตรงกันหรือลิงก์ไม่สมบูรณ์ — เปิดลิงก์ส่วนตัวที่คุณบันทึกไว้ หรือดูใบเสร็จสาธารณะ',
    copied: 'คัดลอกลงคลิปบอร์ดแล้ว',
    copyFailed: 'คัดลอกอัตโนมัติไม่สำเร็จ — กรุณาเลือกข้อความด้านบนแล้วคัดลอกเอง',
    privateLinkCopied: 'คัดลอกลิงก์ใบเสร็จส่วนตัวแล้ว — เก็บไว้เป็นความลับ ลิงก์นี้มี fragment #key ของคุณ',
    privateLinkUnavailable: 'ไม่มีคีย์สถานะในแท็บนี้ — เปิดลิงก์ส่วนตัวเดิมของคุณเพื่อดูรายละเอียดส่วนตัว',
    addressCopied: 'คัดลอกที่อยู่ osoartist.eth แล้ว — ส่งเฉพาะ USDC บน Base เท่านั้น',
    qrNoLib: 'โหลดตัวช่วย QR ไม่สำเร็จ — ใช้ปุ่มคัดลอกที่อยู่ด้านบนแทน',
    qrCap: 'สแกนด้วย MetaMask · Coinbase Wallet · Trust — USDC บน Base ไปยัง osoartist.eth ยืนยันในกระเป๋าของคุณ',
    receiptPaid: 'จ่ายแล้ว',
    receiptPending: 'รอตรวจสอบ',
    receiptRefunded: 'คืนเงินแล้ว — ใบเสร็จถูกเพิกถอน',
    receiptDispute: 'อยู่ระหว่างตรวจสอบข้อพิพาท',
    receiptRevoked: 'ถูกเพิกถอน',
    receiptFlagged: 'ตรวจสอบ — ยังไม่ได้รับ',
    receiptPaidTitle: 'ขอบคุณ — การอวยพรผ่านการตรวจสอบแล้ว!',
    receiptPendingTitle: 'กำลังรอการยืนยัน',
    receiptRefundedTitle: 'คืนเงินแล้ว — ใบเสร็จใช้ไม่ได้อีกต่อไป',
    receiptDisputeTitle: 'อยู่ระหว่างตรวจสอบข้อพิพาท',
    receiptRevokedTitle: 'ใบเสร็จถูกเพิกถอน',
    receiptFlaggedTitle: 'การชำระถูกตั้งธงตรวจสอบ — ยังไม่ยืนยัน',
    rowAgent: 'เอเจนต์ / ชุมชน',
    rowAmount: 'จำนวนเงิน',
    rowRail: 'ช่องทาง',
    rowStatus: 'สถานะ',
    rowReceiptId: 'เลขที่ใบเสร็จ',
    rowSettled: 'เวลาที่ชำระ',
    railUsdc: 'Base USDC — กระเป๋าสู่กระเป๋า osoartist.eth',
    railSuby: 'Suby — Apple Pay / บัตร (ยอดคงเหลือร้านค้า)',
    handoffPeps: 'ใบเสร็จของคุณพิสูจน์การจ้าง／อวยพร — แตะด้านล่างเพื่อเปิด Peps และส่งเอกสาร',
    handoff4c: 'ใบเสร็จของคุณพิสูจน์การอวยพร — แตะด้านล่างเพื่อเปิด 4C (ผู้ช่วยเครื่องจักรไม่เป็นทางการ)',
    handoffCircle: 'ขอบคุณที่อวยพรสมบัติร่วมโอเพนซอร์ส — แตะด้านล่างเพื่อเปิด Open Source Orchestra',
    subyMerchantLine: 'Paid via Suby (processed to merchant balance) — your keys/receipt stay yours.',
    baseSettleLine: 'USDC บน Base เป็นแบบกระเป๋าสู่กระเป๋าตรงไปยัง osoartist.eth',
    publicOnlyBadge: 'มุมมองสาธารณะ',
    privyDetailDefault: 'กฎจากเอกสาร Privy: "Apple Pay does not appear until each domain is whitelisted." ขอบัญชีขาวโดเมนทางอีเมลที่ support@privy.io — จะไม่แสดงปุ่ม Apple Pay สีเขียวระหว่างรอ',
    privyDetailConfigured: 'เซิร์ฟเวอร์รายงานตั้งค่า Privy App ID และเปิดสวิตช์ความพร้อมแล้ว — ปุ่มล็อกอิน Privy SDK ยังเชื่อมในขั้นตอนอื่น ใช้ Base USDC ด้านบนไปก่อน'
  }
};

const BLESS_ID_RE = /^[0-9a-f]{24}$/;
const KEY_RE = /^[0-9a-f]{64}$/;
const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;

function $(id) {
  return document.getElementById(id);
}

function fmtAmount(n) {
  return Number(n).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function makeHex(byteLen) {
  const b = new Uint8Array(byteLen);
  globalThis.crypto.getRandomValues(b);
  let out = '';
  for (let i = 0; i < b.length; i++) out += b[i].toString(16).padStart(2, '0');
  return out;
}

function isSafeSubyCheckoutUrl(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 2048) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    return u.hostname === 'suby.fi' || u.hostname.endsWith('.suby.fi');
  } catch {
    return false;
  }
}

function copyText(text) {
  return new Promise((resolve) => {
    const done = (ok) => resolve(Boolean(ok));
    const legacy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.setAttribute('readonly', '');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand && document.execCommand('copy');
        document.body.removeChild(ta);
        done(Boolean(ok));
      } catch {
        done(false);
      }
    };
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(() => done(true), legacy);
      } else {
        legacy();
      }
    } catch {
      legacy();
    }
  });
}

function sessionStoreGet(k) {
  try {
    return window.sessionStorage.getItem(k);
  } catch {
    return null;
  }
}

function sessionStoreSet(k, v) {
  try {
    window.sessionStorage.setItem(k, v);
  } catch {
    // Private mode / storage disabled — in-memory map still works for this tab.
  }
}

function boot() {
  const el = {
    custom: $('bless-custom-amount'),
    amountErr: $('bless-amount-error'),
    amountSummary: $('bless-amount-summary'),
    note: $('bless-note'),
    subyBtn: $('bless-suby-btn'),
    subyBadge: $('bless-suby-badge'),
    subyNote: $('bless-suby-note'),
    subyWaitNote: $('bless-suby-wait-note'),
    subyMsg: $('bless-suby-msg'),
    usdcBtn: $('bless-usdc-btn'),
    recheckBtn: $('bless-recheck-btn'),
    status: $('bless-status'),
    wallets: $('bless-wallets'),
    dynPreview: $('bless-usdc-dynamic-preview'),
    copyAddrBtn: $('bless-copy-addr'),
    qrBtn: $('bless-qr-btn'),
    qrBox: $('bless-qr-box'),
    receipt: $('bless-receipt'),
    receiptHeadingText: $('bless-receipt-heading-text'),
    receiptBadge: $('bless-receipt-badge'),
    receiptBody: $('bless-receipt-body'),
    receiptNoteWrap: $('bless-receipt-note-wrap'),
    receiptNote: $('bless-receipt-note'),
    receiptHandoff: $('bless-receipt-handoff'),
    receiptSettle: $('bless-receipt-settle'),
    basescanLink: $('bless-basescan-link'),
    openAgentLink: $('bless-open-agent-link'),
    copyReceiptBtn: $('bless-copy-receipt'),
    copyPrivateBtn: $('bless-copy-private-link'),
    checkReceiptBtn: $('bless-check-receipt-btn'),
    copyMsg: $('bless-copy-msg'),
    receiptJson: $('bless-receipt-json'),
    privyCard: $('bless-privy-card'),
    privyBadge: $('bless-privy-badge'),
    privyDetail: $('bless-privy-detail'),
    privyInfoBtn: $('privy-info-btn'),
    privyInfoPanel: $('privy-info-panel'),
    privyReadyNote: $('privy-ready-note'),
    peerQuote: $('bless-peer-quote'),
    peerAmount: $('bless-peer-amount'),
    peerCashout: $('bless-peer-cashout')
  };

  let lang = 'en';
  let amountNum = DEFAULT_USD;
  let selectedAgent = 'peps';
  let selectedProvider = null;
  let selectedName = '';
  let announced = [];
  let busy = false;
  let configState = {
    loaded: false,
    suby_checkout_enabled: false,
    suby_configured: false,
    privy_apple_pay: { configured: false, enabled: false }
  };

  // In-memory secrets ONLY (never on window globals, never in query strings).
  const keysByBlessId = new Map();
  let currentView = null; // { blessId, receipt, note, key, publicOnly }
  let lastAction = null; // { kind:'retry-record', txHash, amount_cents, agent_slug, note, client_ref } | { kind:'retry-settle', body, info, agent_slug, note, client_ref }
  let pollTimer = null;
  let pollGen = 0;

  function t() {
    return MSG[lang] || MSG.en;
  }

  function stopPolling() {
    pollGen += 1;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  let statusKind = null;
  function setStatus(text, kind = null) {
    statusKind = text ? kind : null;
    if (el.status) el.status.textContent = text || '';
  }

  function setSubyMsg(text) {
    if (el.subyMsg) el.subyMsg.textContent = text || '';
    if (text) setStatus(text);
  }

  function cleanNoteValue() {
    const v = el.note ? String(el.note.value || '') : '';
    return v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
  }

  function validAmountOrNull(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    const n = Number(s);
    if (!Number.isFinite(n) || n < MIN_USD || n > MAX_USD) return null;
    return n;
  }

  function currentAmountInfo() {
    const cRaw = el.custom ? String(el.custom.value || '').trim() : '';
    if (cRaw !== '') {
      const n = validAmountOrNull(cRaw);
      if (n === null) return { ok: false, error: t().amountInvalid };
      return { ok: true, usd: n, cents: Math.round(n * 100) };
    }
    return { ok: true, usd: amountNum, cents: Math.round(amountNum * 100) };
  }

  function refreshAmount() {
    const info = currentAmountInfo();
    if (info.ok && statusKind === 'amount-error') setStatus('');
    if (el.amountErr) {
      if (!info.ok) {
        el.amountErr.hidden = false;
        const raw = String(el.custom.value || '').trim();
        const num = Number(raw);
        const belowMin = Number.isFinite(num) && raw !== '' && num < MIN_USD;
        el.amountErr.textContent = belowMin ? t().minHint : info.error;
      } else {
        el.amountErr.hidden = true;
        el.amountErr.textContent = '';
      }
    }
    const displayAmt = info.ok ? fmtAmount(info.usd) : '—';
    if (el.amountSummary) {
      if (info.ok) {
        el.amountSummary.textContent = t().summaryPrefix + fmtAmount(info.usd) + t().summaryMid + fmtAmount(info.usd) + t().summarySuffix;
      } else {
        el.amountSummary.textContent = info.error;
      }
    }
    if (el.dynPreview) {
      el.dynPreview.textContent = t().previewPrefix + displayAmt + t().previewSuffix;
    }
    if (el.usdcBtn && !busy) {
      if (info.ok) {
        el.usdcBtn.textContent = info.usd === DEFAULT_USD && !(el.custom && el.custom.value.trim()) ? t().usdcBtnPrefix + fmtAmount(DEFAULT_USD) + '+' : t().usdcBtnPrefix + displayAmt;
      } else {
        el.usdcBtn.textContent = t().usdcBtnPrefix + '3.69+';
      }
    }
    updateWalletLinks();
    refreshPeerQuote(info);
  }

  let peerQuoteSeq = 0;
  let peerQuoteTimer = null;
  let peerQuoteLast = '';
  const peerQuoteCache = new Map();
  function refreshPeerQuote(info) {
    if (!el.peerQuote) return;
    const valid = Boolean(info && info.ok && Number.isFinite(info.usd) && info.usd >= MIN_USD && info.usd <= MAX_USD);
    const usd = valid ? info.usd : DEFAULT_USD;
    if (el.peerAmount) el.peerAmount.textContent = fmtAmount(usd);
    if (!valid) {
      peerQuoteLast = '';
      el.peerQuote.textContent = I18N[lang].peerQuoteUnavailable;
      return;
    }
    const amt = fmtAmount(usd);
    if (amt === peerQuoteLast) return;
    peerQuoteLast = amt;
    if (peerQuoteCache.has(amt)) {
      el.peerQuote.textContent = peerQuoteCache.get(amt);
      return;
    }
    const seq = ++peerQuoteSeq;
    el.peerQuote.textContent = I18N[lang].peerQuoteLoading;
    if (peerQuoteTimer) clearTimeout(peerQuoteTimer);
    peerQuoteTimer = setTimeout(() => {
      peerQuoteTimer = null;
      fetch('/api/peer/quote?platform=revolut&currency=USD&amount=' + encodeURIComponent(usd.toFixed(2)), { headers: { accept: 'application/json' } })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (seq !== peerQuoteSeq) return;
          if (data && data.ok && typeof data.display === 'string' && data.display.trim()) {
            peerQuoteCache.set(amt, data.display);
            el.peerQuote.textContent = data.display;
          } else {
            el.peerQuote.textContent = I18N[lang].peerQuoteUnavailable;
          }
        })
        .catch(() => {
          if (seq !== peerQuoteSeq) return;
          el.peerQuote.textContent = I18N[lang].peerQuoteUnavailable;
        });
    }, 180);
  }

  function refreshPeerCashout() {
    if (!el.peerCashout) return;
    fetch('/api/peer/cashout?platform=revolut&currency=USD', { headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.ok && typeof data.display === 'string' && data.display.trim()) el.peerCashout.textContent = data.display;
        else el.peerCashout.textContent = '—';
      })
      .catch(() => {
        el.peerCashout.textContent = '—';
      });
  }

  function updateWalletLinks() {
    const info = currentAmountInfo();
    const usd = info.ok ? info.usd : DEFAULT_USD;
    const OWH = window.OWH;
    if (!OWH || typeof OWH.links !== 'function') return;
    try {
      // OWH.links embeds location.href into external wallet links — never let key/client_ref ride along.
      const u = new URL(window.location.href);
      if (u.searchParams.has('key') || u.searchParams.has('client_ref')) {
        u.searchParams.delete('key');
        u.searchParams.delete('client_ref');
        window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
      }
    } catch {
      // Ignore URL cleanup failure — links below are non-essential.
    }
    try {
      const L = OWH.links({ surface: SURFACE, usd, rail: 'wallet', usdc: USDC, payTo: PAYTO, chain: CHAIN });
      const links = document.querySelectorAll('[data-wallet-link]');
      links.forEach((a) => {
        const key = a.getAttribute('data-wallet-link');
        if (key && L && typeof L[key] === 'string' && L[key]) a.setAttribute('href', L[key]);
      });
    } catch {
      // Non-fatal — copy address & QR remain available.
    }
  }

  function applyLang(next) {
    lang = next === 'zh' || next === 'th' ? next : 'en';
    sessionStoreSet('maf-bless-lang', lang);
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;

    const dict = I18N[lang];
    document.querySelectorAll('[data-i18n]').forEach((node) => {
      const key = node.getAttribute('data-i18n');
      if (key && Object.prototype.hasOwnProperty.call(dict, key)) node.textContent = dict[key];
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
      const key = node.getAttribute('data-i18n-placeholder');
      if (key && Object.prototype.hasOwnProperty.call(dict, key)) node.setAttribute('placeholder', dict[key]);
    });

    document.querySelectorAll('.lang-btn[data-lang]').forEach((b) => {
      const active = b.getAttribute('data-lang') === lang;
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    renderBadges();
    peerQuoteLast = '';
    refreshAmount();
    if (currentView) renderReceiptView(currentView, { skipStore: true });
  }

  function renderBadges() {
    const m = t();
    if (el.subyBadge) {
      if (configState.suby_checkout_enabled) {
        el.subyBadge.textContent = m.subyLive;
        el.subyBadge.className = 'badge badge-live';
      } else {
        el.subyBadge.textContent = m.connectingSoon;
        el.subyBadge.className = 'badge badge-wait';
      }
    }
    if (el.subyBtn) el.subyBtn.disabled = !(configState.suby_checkout_enabled && !busy);
    if (el.subyNote) el.subyNote.hidden = !configState.suby_checkout_enabled;
    if (el.subyWaitNote) {
      el.subyWaitNote.hidden = Boolean(configState.suby_checkout_enabled);
      if (!configState.suby_checkout_enabled && configState.suby_configured) {
        el.subyWaitNote.textContent = I18N[lang].subyWaitNote + (lang === 'en' ? ' (webhook secret pending)' : ' (webhook secret pending)');
      } else {
        el.subyWaitNote.textContent = I18N[lang].subyWaitNote;
      }
    }
    const privy = configState.privy_apple_pay || {};
    const privyReady = privy.configured === true && privy.enabled === true;
    if (el.privyBadge) {
      el.privyBadge.textContent = privyReady ? m.privyConfigured : m.privyWhitelistPending;
      el.privyBadge.className = 'badge badge-neutral';
    }
    if (el.privyDetail) {
      el.privyDetail.textContent = privyReady ? m.privyDetailConfigured : m.privyDetailDefault;
    }
    if (el.privyReadyNote) el.privyReadyNote.hidden = !privyReady;
    if (el.privyCard) {
      el.privyCard.setAttribute('data-privy-configured', String(privy.configured === true));
      el.privyCard.setAttribute('data-privy-enabled', String(privy.enabled === true));
    }
  }

  async function loadConfig() {
    try {
      const r = await fetch('/api/agent-bless/config', { headers: { accept: 'application/json' }, cache: 'no-store' });
      const j = await r.json();
      if (j && j.ok) {
        configState = {
          loaded: true,
          suby_checkout_enabled: j.suby_checkout_enabled === true,
          suby_configured: j.suby_configured === true,
          privy_apple_pay: {
            configured: Boolean(j.privy_apple_pay && j.privy_apple_pay.configured === true),
            enabled: Boolean(j.privy_apple_pay && j.privy_apple_pay.enabled === true)
          }
        };
      }
    } catch {
      // Config fetch hiccup → leave Suby disabled (safe default) and USDC live.
    }
    renderBadges();
  }

  // ---- Agent & amount selection ----------------------------------------------------
  function selectAgent(slug) {
    if (!AGENT_SLUGS.includes(slug)) return;
    selectedAgent = slug;
    document.querySelectorAll('input[name="bless-agent"]').forEach((r) => {
      r.checked = r.value === slug;
    });
    document.querySelectorAll('[data-agent-card]').forEach((card) => {
      card.classList.toggle('is-selected', card.getAttribute('data-agent-card') === slug);
    });
    if (el.openAgentLink && (!currentView || currentView.publicOnly)) {
      el.openAgentLink.setAttribute('href', AGENT_LINKS[slug]);
      el.openAgentLink.textContent = AGENT_BTN_LABELS[lang][slug];
    }
  }

  document.querySelectorAll('input[name="bless-agent"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (radio.checked) selectAgent(radio.value);
    });
  });
  document.querySelectorAll('.agent-card').forEach((card) => {
    card.addEventListener('click', (ev) => {
      if (ev.target && (ev.target.tagName === 'A' || ev.target.tagName === 'LABEL' || ev.target.tagName === 'INPUT')) return;
      const slug = card.getAttribute('data-agent-card');
      if (slug) selectAgent(slug);
    });
  });

  document.querySelectorAll('[data-amount-usd]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const n = Number(chip.getAttribute('data-amount-usd'));
      if (!Number.isFinite(n)) return;
      amountNum = n;
      if (el.custom) el.custom.value = '';
      document.querySelectorAll('[data-amount-usd]').forEach((c) => {
        const sel = c === chip;
        c.setAttribute('aria-pressed', sel ? 'true' : 'false');
      });
      refreshAmount();
    });
  });

  if (el.custom) {
    el.custom.addEventListener('input', () => {
      const v = String(el.custom.value || '').trim();
      if (v !== '') {
        document.querySelectorAll('[data-amount-usd]').forEach((c) => c.setAttribute('aria-pressed', 'false'));
        const n = validAmountOrNull(v);
        if (n !== null) amountNum = n;
      } else {
        document.querySelectorAll('[data-amount-usd]').forEach((c) => {
          c.setAttribute('aria-pressed', Math.abs(Number(c.getAttribute('data-amount-usd')) - amountNum) < 1e-9 ? 'true' : 'false');
        });
      }
      refreshAmount();
    });
  }

  document.querySelectorAll('.lang-btn[data-lang]').forEach((btn) => {
    btn.addEventListener('click', () => applyLang(btn.getAttribute('data-lang')));
  });

  // ---- Privy info panel ------------------------------------------------------------
  if (el.privyInfoBtn && el.privyInfoPanel) {
    el.privyInfoBtn.addEventListener('click', () => {
      const open = el.privyInfoPanel.hidden;
      el.privyInfoPanel.hidden = !open;
      el.privyInfoBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // ---- Wallet discovery (EIP-6963 + window.ethereum fallback) -----------------------
  function walletName(p, fallback) {
    if (!p) return fallback || 'Wallet';
    if (p.isCoinbaseWallet || p.isCoinbaseBrowser) return 'Coinbase Wallet';
    if (p.isPhantom) return 'Phantom';
    if (p.isTrust || p.isTrustWallet) return 'Trust Wallet';
    if (p.isRabby) return 'Rabby';
    if (p.isRainbow) return 'Rainbow';
    if (p.isMetaMask) return 'MetaMask';
    return fallback || 'Browser wallet';
  }

  function allProviders() {
    const list = announced.slice();
    if (window.ethereum && typeof window.ethereum.request === 'function' && !list.some((x) => x.provider === window.ethereum)) {
      list.push({ info: { name: walletName(window.ethereum, 'Browser wallet'), icon: '' }, provider: window.ethereum });
    }
    return list;
  }

  window.addEventListener('eip6963:announceProvider', (ev) => {
    const d = ev && ev.detail;
    if (!d || !d.info || !d.provider || typeof d.provider.request !== 'function') return;
    if (announced.some((x) => x.provider === d.provider || (d.info.uuid && x.info.uuid === d.info.uuid))) return;
    announced.push({
      info: { uuid: String(d.info.uuid || ''), name: String(d.info.name || 'Wallet').slice(0, 40), icon: String(d.info.icon || '') },
      provider: d.provider
    });
    renderWallets();
  });

  function renderWallets() {
    if (!el.wallets) return;
    el.wallets.replaceChildren();
    const list = allProviders();
    if (!list.length) {
      const p = document.createElement('p');
      p.className = 'small muted';
      p.textContent = t().noWallet;
      el.wallets.appendChild(p);
      return;
    }
    list.forEach((w) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'wallet-pick-btn' + (selectedProvider === w.provider ? ' is-selected' : '');
      if (w.info.icon && /^data:image\//.test(w.info.icon)) {
        const img = document.createElement('img');
        img.src = w.info.icon;
        img.alt = '';
        img.className = 'wallet-icon';
        b.appendChild(img);
      } else {
        const sp = document.createElement('span');
        sp.setAttribute('aria-hidden', 'true');
        sp.textContent = '👛';
        b.appendChild(sp);
      }
      b.appendChild(document.createTextNode(w.info.name));
      b.addEventListener('click', () => {
        selectedProvider = w.provider;
        selectedName = w.info.name;
        renderWallets();
      });
      el.wallets.appendChild(b);
    });
  }

  function setBusy(b) {
    busy = b;
    if (el.usdcBtn) el.usdcBtn.disabled = b;
    if (el.recheckBtn) el.recheckBtn.disabled = b;
    if (el.subyBtn) el.subyBtn.disabled = b || !configState.suby_checkout_enabled;
  }

  function friendlyRailReason(reason) {
    const r = String(reason || '');
    if (/insufficient/i.test(r)) return t().insufficient;
    if (/valid_?before|expired/i.test(r)) {
      return lang === 'en' ? 'That signature expired (5-minute window) — nothing was charged. Tap Bless again to sign a fresh one.' : t().rejected;
    }
    if (/proxy_rate_limited/i.test(r)) {
      return lang === 'en' ? 'A little too fast for the gift rail — nothing left your wallet. Please wait a minute and try again.' : t().netHiccupBeforeSign;
    }
    if (/proxy_paused|proxy_upstream|upstream/i.test(r)) {
      return lang === 'en' ? 'The gift rail is briefly busy or resting — nothing left your wallet. Please try again in a moment.' : t().netHiccupBeforeSign;
    }
    return lang === 'en' ? 'The gift rail could not accept this signature — nothing left your wallet. Please try again or use another wallet.' : t().netHiccupBeforeSign;
  }

  async function precheckBalance(provider, usdAmount) {
    try {
      const accts = await provider.request({ method: 'eth_accounts' });
      const from = accts && accts[0];
      if (!from) return;
      const padded = ('0'.repeat(64) + String(from).replace(/^0x/, '').toLowerCase()).slice(-64);
      const res = await provider.request({ method: 'eth_call', params: [{ to: USDC, data: '0x70a08231' + padded }, 'latest'] });
      const bal = parseInt(res, 16);
      const need = Math.round(usdAmount * 1e6);
      if (Number.isFinite(bal) && bal >= 0 && bal < need) {
        const err = new Error(t().insufficient);
        err.owhBalance = true;
        throw err;
      }
    } catch (e) {
      if (e && e.owhBalance) throw e;
      // Non-balance provider errors are non-fatal — gift-rail /verify does authoritative check.
    }
  }

  function buildRailBody(A, agentSlug) {
    const label = 'Bless / hire on myagentfamily.com/bless — ' + agentSlug;
    const payload = {
      x402Version: 1,
      scheme: 'exact',
      network: 'base',
      payload: { signature: A.signature, authorization: A.authorization }
    };
    const req = {
      scheme: 'exact',
      network: 'base',
      maxAmountRequired: A.authorization.value,
      resource: RESOURCE,
      description: label.slice(0, 150),
      mimeType: 'application/json',
      payTo: PAYTO,
      maxTimeoutSeconds: 300,
      asset: USDC,
      extra: { name: 'USD Coin', version: '2' }
    };
    return { x402Version: 1, paymentPayload: payload, paymentRequirements: req };
  }

  async function recordOnchainWithServer(args) {
    const r = await fetch('/api/agent-bless/record-onchain', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        agent_slug: args.agent_slug,
        amount_cents: args.amount_cents,
        tx_hash: args.tx_hash,
        note: args.note || null,
        client_ref: args.client_ref
      })
    });
    let j = null;
    try {
      j = await r.json();
    } catch {
      j = null;
    }
    return { status: r.status, json: j || {} };
  }

  function handleRecordResponse(j, fallbackNote, clientRef) {
    if (j && j.ok === true && j.receipt && j.bless_id && KEY_RE.test(String(j.status_key || ''))) {
      const blessId = j.bless_id;
      keysByBlessId.set(blessId, j.status_key);
      sessionStoreSet('maf-bless-key:' + blessId, j.status_key);
      lastAction = null;
      if (el.recheckBtn) el.recheckBtn.hidden = true;
      setStatus(t().statusPaidUsdc);
      try {
        window.history.replaceState(window.history.state, '', '/bless?receipt=' + encodeURIComponent(blessId));
      } catch {
        // Address bar cleanup is cosmetic — receipt is already shown.
      }
      renderReceiptView(
        { blessId, receipt: j.receipt, note: fallbackNote || null, key: j.status_key, publicOnly: false },
        { skipStore: false }
      );
      return true;
    }
    if (j && j.error === 'tx_already_recorded') {
      lastAction = null;
      if (el.recheckBtn) el.recheckBtn.hidden = true;
      setStatus(j.message || 'This Base transaction is already recorded as a blessing.');
      return true;
    }
    const msg = j && typeof j.message === 'string' && j.message.length <= 300 && !/load failed/i.test(j.message)
      ? j.message
      : t().receiptSaveHiccup;
    setStatus(msg);
    return false;
  }

  async function runRecordStep(actionState) {
    setStatus(t().statusRecord);
    try {
      const { json } = await recordOnchainWithServer({
        agent_slug: actionState.agent_slug,
        amount_cents: actionState.amount_cents,
        tx_hash: actionState.txHash,
        note: actionState.note,
        client_ref: actionState.client_ref
      });
      const done = handleRecordResponse(json, actionState.note, actionState.client_ref);
      if (!done && el.recheckBtn) el.recheckBtn.hidden = false;
      return done;
    } catch {
      lastAction = { ...actionState, kind: 'retry-record' };
      if (el.recheckBtn) el.recheckBtn.hidden = false;
      setStatus(t().receiptSaveHiccup);
      return false;
    }
  }

  function handleUnconfirmedSettleRetry(actionState) {
    // A prior /settle attempt had an unknown outcome — never claim nothing left the wallet.
    lastAction = { ...actionState, kind: 'retry-settle' };
    if (el.recheckBtn) el.recheckBtn.hidden = false;
    setStatus(lang === 'en'
      ? 'Earlier payment result is unconfirmed — it may already have reached osoartist.eth on Base. Check BaseScan before paying again: https://basescan.org/address/' + PAYTO + ' — or tap Check / save receipt again (same signature, never a new one).'
      : t().netHiccupSettle);
  }

  async function runVerifyAndSettle(actionState) {
    const OWH = window.OWH;
    const body = actionState.body;
    setStatus(t().statusVerify);
    try {
      const V = await OWH.post(GIFT_BASE, '/verify', body);
      if (V.net) {
        lastAction = { ...actionState, kind: 'retry-settle' };
        if (el.recheckBtn) el.recheckBtn.hidden = false;
        setStatus(actionState.settleAttempted ? t().netHiccupSettle : t().netHiccupBeforeSign);
        return;
      }
      const vj = V.json || {};
      if (vj.pending) {
        if (actionState.settleAttempted) {
          handleUnconfirmedSettleRetry(actionState);
          return;
        }
        lastAction = null;
        setStatus(lang === 'en' ? 'The gift lane is resting right now — nothing left your wallet. Try again later or use Suby when live.' : t().netHiccupBeforeSign);
        return;
      }
      if (vj.isValid !== true) {
        if (actionState.settleAttempted) {
          handleUnconfirmedSettleRetry(actionState);
          return;
        }
        lastAction = null;
        if (el.recheckBtn) el.recheckBtn.hidden = true;
        setStatus(friendlyRailReason(vj.invalidReason || vj.invalidMessage || vj.message || ''));
        return;
      }

      setStatus(t().statusSettle);
      actionState.settleAttempted = true;
      const S = await OWH.post(GIFT_BASE, '/settle', body);
      if (S.net) {
        lastAction = { ...actionState, kind: 'retry-settle' };
        if (el.recheckBtn) el.recheckBtn.hidden = false;
        setStatus(t().netHiccupSettle);
        return;
      }
      const sj = S.json || {};
      if (sj.success !== true) {
        const sc = String(sj.errorReason || sj.errorMessage || sj.error || '');
        if (/settlement_pending|rate_limited|upstream/i.test(sc)) {
          lastAction = { ...actionState, kind: 'retry-settle' };
          if (el.recheckBtn) el.recheckBtn.hidden = false;
          setStatus(t().netHiccupSettle);
        } else {
          lastAction = null;
          if (el.recheckBtn) el.recheckBtn.hidden = true;
          setStatus(/insufficient/i.test(sc) ? t().insufficient : friendlyRailReason(sc));
        }
        return;
      }

      const txHash = (typeof OWH.txOf === 'function' ? OWH.txOf(sj.transaction || sj.txHash) : null) ||
        (TX_HASH_RE.test(String(sj.transaction || '')) ? String(sj.transaction) : null);
      if (!txHash) {
        lastAction = null;
        setStatus(lang === 'en' ? 'Payment reported settled but no transaction hash came back — check osoartist.eth on BaseScan before paying again.' : t().stillPendingTimeout);
        return;
      }

      actionState.txHash = txHash.toLowerCase();
      actionState.kind = 'retry-record';
      lastAction = actionState;
      await runRecordStep(actionState);
    } catch {
      lastAction = { ...actionState, kind: actionState.txHash ? 'retry-record' : 'retry-settle' };
      if (el.recheckBtn) el.recheckBtn.hidden = false;
      setStatus(t().netHiccupSettle);
    }
  }

  async function startUsdcBless() {
    if (busy) return;
    setSubyMsg('');
    if (el.copyMsg) el.copyMsg.textContent = '';
    const info = currentAmountInfo();
    if (!info.ok) {
      refreshAmount();
      setStatus(info.error, 'amount-error');
      return;
    }

    const OWH = window.OWH;
    if (!OWH || typeof OWH.authorize !== 'function' || typeof OWH.post !== 'function') {
      setStatus(t().walletMissing);
      return;
    }

    let provider = selectedProvider;
    const list = allProviders();
    if (!provider) {
      if (list.length === 1) {
        provider = list[0].provider;
        selectedProvider = provider;
        selectedName = list[0].info.name;
        renderWallets();
      } else if (list.length > 1) {
        setStatus(t().pickWallet);
        return;
      } else {
        setStatus(t().noWallet);
        return;
      }
    }

    const note = cleanNoteValue();
    const clientRef = makeHex(16); // 32 hex chars = 128-bit unguessable idempotency secret
    setBusy(true);
    try {
      setStatus(t().statusConnecting);
      await precheckBalance(provider, info.usd);

      const A = await OWH.authorize(provider, {
        usd: info.usd,
        payTo: PAYTO,
        usdc: USDC,
        chain: CHAIN,
        step: (w) => {
          if (w === 'connect') setStatus(t().statusConnecting);
          else if (w === 'switch') setStatus(t().statusSwitch);
          else if (w === 'sign') setStatus(t().statusSign);
        }
      });

      const body = buildRailBody(A, selectedAgent);
      await runVerifyAndSettle({
        kind: 'retry-settle',
        body,
        amount_cents: info.cents,
        agent_slug: selectedAgent,
        note,
        client_ref: clientRef,
        txHash: null
      });
    } catch (e) {
      const code = e && e.code;
      const msg = String((e && e.message) || e || '');
      if (code === 4001 || code === '4001' || /user rejected|user denied|rejected the request|denied.*request/i.test(msg)) {
        setStatus(t().rejected);
      } else if ((e && (e.owhBalance || e.owh === 'balance')) || /insufficient|exceeds.*balance|not enough/i.test(msg)) {
        setStatus(t().insufficient);
      } else if (/Failed to fetch|Load failed|NetworkError|network|timeout|abort/i.test(msg)) {
        setStatus(t().netHiccupBeforeSign);
      } else {
        setStatus(friendlyRailReason(msg));
      }
    } finally {
      setBusy(false);
    }
  }

  if (el.usdcBtn) el.usdcBtn.addEventListener('click', startUsdcBless);

  if (el.recheckBtn) {
    el.recheckBtn.addEventListener('click', async () => {
      if (busy || !lastAction) {
        setStatus(t().netHiccupBeforeSign);
        return;
      }
      setBusy(true);
      try {
        if (lastAction.kind === 'retry-record' && lastAction.txHash) {
          await runRecordStep(lastAction);
        } else if (lastAction.kind === 'retry-settle' && lastAction.body) {
          await runVerifyAndSettle(lastAction);
        }
      } finally {
        setBusy(false);
      }
    });
  }

  // ---- Copy address + QR (zero innerHTML; SVG built with createElementNS) ------------
  if (el.copyAddrBtn) {
    el.copyAddrBtn.addEventListener('click', async () => {
      const ok = await copyText(PAYTO);
      setStatus(ok ? t().addressCopied : t().copyFailed);
    });
  }

  function drawQrInto(box) {
    box.replaceChildren();
    try {
      if (typeof window.__owhQR !== 'function') throw new Error('qr missing');
      const info = currentAmountInfo();
      const amt = info.ok ? info.usd : DEFAULT_USD;
      const units = String(Math.round(amt * 1e6));
      const uri = 'ethereum:' + USDC + '@' + CHAIN + '/transfer?address=' + PAYTO + '&uint256=' + units;
      const q = window.__owhQR(0, 'M');
      q.addData(uri);
      q.make();

      const count = q.getModuleCount();
      const border = 4;
      const size = count + border * 2;
      const ns = 'http://www.w3.org/2000/svg';
      const holder = document.createElement('div');
      holder.className = 'qr-holder';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', 'USDC Base QR to osoartist.eth');
      const bg = document.createElementNS(ns, 'rect');
      bg.setAttribute('x', '0');
      bg.setAttribute('y', '0');
      bg.setAttribute('width', String(size));
      bg.setAttribute('height', String(size));
      bg.setAttribute('fill', '#ffffff');
      svg.appendChild(bg);

      let d = '';
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (q.isDark(r, c)) d += 'M' + (c + border) + ' ' + (r + border) + 'h1v1h-1z';
        }
      }
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      path.setAttribute('fill', '#05262E');
      svg.appendChild(path);
      holder.appendChild(svg);
      box.appendChild(holder);

      const cap = document.createElement('p');
      cap.className = 'small muted';
      cap.textContent = t().qrCap + ' ($' + fmtAmount(amt) + ')';
      box.appendChild(cap);
    } catch {
      const p = document.createElement('p');
      p.className = 'small muted';
      p.textContent = t().qrNoLib;
      box.appendChild(p);
    }
  }

  let qrScriptRequested = false;
  if (el.qrBtn && el.qrBox) {
    el.qrBtn.addEventListener('click', () => {
      const open = el.qrBox.hidden;
      el.qrBox.hidden = !open;
      el.qrBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (!open) return;
      if (typeof window.__owhQR === 'function') {
        drawQrInto(el.qrBox);
        return;
      }
      if (qrScriptRequested) return;
      qrScriptRequested = true;
      const s = document.createElement('script');
      s.src = '/vendor/owh-qr.min.js';
      s.async = true;
      s.addEventListener('load', () => {
        if (!el.qrBox.hidden) drawQrInto(el.qrBox);
      });
      s.addEventListener('error', () => {
        el.qrBox.replaceChildren();
        const p = document.createElement('p');
        p.className = 'small muted';
        p.textContent = t().qrNoLib;
        el.qrBox.appendChild(p);
      });
      document.head.appendChild(s);
    });
  }

  // ---- Receipt rendering (server-verified data only) ---------------------------------
  function statusMetaFor(receipt) {
    const st = String(receipt.status || '').toLowerCase();
    const m = t();
    if (receipt.paid === true && st !== 'refunded' && st !== 'revoked' && st !== 'dispute' && st !== 'flagged') {
      return { badge: m.receiptPaid, title: m.receiptPaidTitle, cls: 'badge badge-live' };
    }
    if (st === 'refunded') return { badge: m.receiptRefunded, title: m.receiptRefundedTitle, cls: 'badge badge-wait' };
    if (st === 'dispute' || receipt.dispute_flag === true) return { badge: m.receiptDispute, title: m.receiptDisputeTitle, cls: 'badge badge-wait' };
    if (st === 'revoked') return { badge: m.receiptRevoked, title: m.receiptRevokedTitle, cls: 'badge badge-wait' };
    if (st === 'flagged') return { badge: m.receiptFlagged, title: m.receiptFlaggedTitle, cls: 'badge badge-wait' };
    return { badge: m.receiptPending, title: m.receiptPendingTitle, cls: 'badge badge-neutral' };
  }

  function appendRow(container, label, value) {
    if (value === null || value === undefined || value === '') return;
    const p = document.createElement('p');
    p.className = 'receipt-line';
    const strong = document.createElement('strong');
    strong.textContent = label + ': ';
    p.appendChild(strong);
    p.appendChild(document.createTextNode(String(value)));
    container.appendChild(p);
  }

  function renderReceiptView(view, opts = {}) {
    if (!view || !view.receipt || typeof view.receipt !== 'object') return;
    currentView = view;
    const receipt = view.receipt;
    const slug = AGENT_SLUGS.includes(receipt.agent_slug) ? receipt.agent_slug : 'circle';
    const meta = statusMetaFor(receipt);
    const m = t();

    if (el.receipt) el.receipt.hidden = false;
    if (el.receiptHeadingText) el.receiptHeadingText.textContent = meta.title;
    if (el.receiptBadge) {
      el.receiptBadge.textContent = view.publicOnly ? m.publicOnlyBadge + ' · ' + meta.badge : meta.badge;
      el.receiptBadge.className = meta.cls;
    }
    if (el.receiptBody) {
      el.receiptBody.replaceChildren();
      appendRow(el.receiptBody, m.rowStatus, meta.badge);
      appendRow(el.receiptBody, m.rowAgent, AGENT_NAMES[lang][slug]);
      appendRow(el.receiptBody, m.rowAmount, '$' + String(receipt.amount_usd || '0.00') + ' USD');
      appendRow(el.receiptBody, m.rowRail, receipt.rail === 'suby' ? m.railSuby : m.railUsdc);
      appendRow(el.receiptBody, m.rowReceiptId, view.blessId || receipt.bless_id);
      if (receipt.settled_at) appendRow(el.receiptBody, m.rowSettled, receipt.settled_at);
    }

    const noteText = !view.publicOnly && typeof view.note === 'string' && view.note ? view.note : '';
    if (el.receiptNoteWrap && el.receiptNote) {
      el.receiptNoteWrap.hidden = !noteText;
      el.receiptNote.textContent = noteText;
    }

    if (el.receiptHandoff) {
      el.receiptHandoff.textContent = slug === 'peps' ? m.handoffPeps : slug === '4c' ? m.handoff4c : m.handoffCircle;
    }
    if (el.receiptSettle) {
      el.receiptSettle.textContent = receipt.rail === 'suby' ? m.subyMerchantLine : m.baseSettleLine;
    }

    if (el.basescanLink) {
      const bUrl = typeof receipt.basescan_url === 'string' ? receipt.basescan_url : '';
      if (/^https:\/\/basescan\.org\/tx\/0x[0-9a-fA-F]{64}$/.test(bUrl)) {
        el.basescanLink.setAttribute('href', bUrl);
        el.basescanLink.hidden = false;
      } else {
        el.basescanLink.hidden = true;
      }
    }
    if (el.openAgentLink) {
      el.openAgentLink.setAttribute('href', AGENT_LINKS[slug]);
      el.openAgentLink.textContent = AGENT_BTN_LABELS[lang][slug];
      el.openAgentLink.setAttribute('target', '_blank');
      el.openAgentLink.setAttribute('rel', 'noopener noreferrer');
    }

    if (el.receiptJson) {
      const pubObj = {
        bless_id: view.blessId || receipt.bless_id,
        agent_slug: slug,
        rail: receipt.rail,
        paid: receipt.paid === true,
        status: receipt.status || null,
        amount_usd: receipt.amount_usd || null,
        currency: receipt.currency || 'USD',
        tx_hash: receipt.tx_hash || null,
        basescan_url: receipt.basescan_url || null,
        pay_to: receipt.pay_to || null,
        settled_at: receipt.settled_at || null
      };
      el.receiptJson.textContent = JSON.stringify(pubObj, null, 2);
    }
    if (el.checkReceiptBtn) {
      el.checkReceiptBtn.hidden = !(receipt.rail === 'suby' && receipt.paid !== true);
    }
    if (el.copyMsg) el.copyMsg.textContent = '';
  }

  function getReceiptUrl(id, key) {
    return '/api/agent-bless/receipt?id=' + encodeURIComponent(id) + '&key=' + encodeURIComponent(key);
  }

  async function fetchVerifiedReceiptOnce(id, key) {
    const r = await fetch(getReceiptUrl(id, key), { headers: { accept: 'application/json' }, cache: 'no-store' });
    let j = null;
    try {
      j = await r.json();
    } catch {
      j = null;
    }
    return { status: r.status, json: j || {} };
  }

  async function fetchPublicReceiptOnce(id) {
    const r = await fetch('/api/agent-bless/public-receipt?id=' + encodeURIComponent(id), {
      headers: { accept: 'application/json' },
      cache: 'no-store'
    });
    let j = null;
    try {
      j = await r.json();
    } catch {
      j = null;
    }
    return { status: r.status, json: j || {} };
  }

  async function showPublicFallback(id, noteText) {
    stopPolling();
    try {
      const { json } = await fetchPublicReceiptOnce(id);
      if (json && json.ok && json.receipt) {
        renderReceiptView({ blessId: id, receipt: json.receipt, note: null, key: null, publicOnly: true });
        setStatus(noteText || t().loadPublicNote);
        return;
      }
    } catch {
      // Fall through to honest plain status.
    }
    setStatus(t().badKeyGeneric);
  }

  async function pollSubyReceipt(id, key, initialMsg) {
    stopPolling();
    const gen = pollGen;
    const deadline = Date.now() + 60000;
    setStatus(initialMsg || t().statusSubyPending);

    const tick = async (first) => {
      if (gen !== pollGen) return;
      try {
        const { status, json } = await fetchVerifiedReceiptOnce(id, key);
        if (gen !== pollGen) return;
        if (status === 401 || (json && json.ok === false && json.error === 'bad_key')) {
          stopPolling();
          await showPublicFallback(id, t().loadKeyFailed);
          return;
        }
        if (status === 429) {
          setStatus(t().statusSubyPending);
        } else if (json && json.ok === true && json.receipt) {
          const paid = json.receipt.paid === true;
          const st = String(json.receipt.status || '');
          renderReceiptView({ blessId: id, receipt: json.receipt, note: json.note || null, key, publicOnly: false });
          if (paid || st === 'refunded' || st === 'revoked' || st === 'dispute' || st === 'flagged') {
            stopPolling();
            setStatus(paid ? t().statusPaidUsdc : (json.receipt.settlement_note || ''));
            try {
              window.history.replaceState(window.history.state, '', '/bless?receipt=' + encodeURIComponent(id));
            } catch {
              // ignore
            }
            return;
          }
          setStatus(t().statusSubyPending);
        }
      } catch {
        if (gen === pollGen) setStatus(t().statusSubyPending);
      }

      if (gen !== pollGen) return;
      if (Date.now() >= deadline) {
        setStatus(t().stillPendingTimeout);
        if (el.checkReceiptBtn) el.checkReceiptBtn.hidden = false;
        return;
      }
      pollTimer = window.setTimeout(() => tick(false), 3000);
    };
    await tick(true);
  }

  if (el.checkReceiptBtn) {
    el.checkReceiptBtn.addEventListener('click', async () => {
      const id = currentView && currentView.blessId;
      if (!id) return;
      let key = (currentView && currentView.key) || keysByBlessId.get(id) || sessionStoreGet('maf-bless-key:' + id);
      if (!key || !KEY_RE.test(key)) {
        await showPublicFallback(id, t().privateLinkUnavailable);
        return;
      }
      if (el.checkReceiptBtn) el.checkReceiptBtn.hidden = true;
      await pollSubyReceipt(id, key, t().statusSubyPending);
    });
  }

  if (el.copyReceiptBtn) {
    el.copyReceiptBtn.addEventListener('click', async () => {
      const txt = el.receiptJson ? el.receiptJson.textContent || '' : '';
      const ok = await copyText(txt);
      if (el.copyMsg) el.copyMsg.textContent = ok ? t().copied : t().copyFailed;
    });
  }

  if (el.copyPrivateBtn) {
    el.copyPrivateBtn.addEventListener('click', async () => {
      const id = currentView && currentView.blessId;
      let key = (currentView && currentView.key) || (id ? keysByBlessId.get(id) || sessionStoreGet('maf-bless-key:' + id) : null);
      if (!id || !BLESS_ID_RE.test(id) || !key || !KEY_RE.test(key)) {
        if (el.copyMsg) el.copyMsg.textContent = t().privateLinkUnavailable;
        return;
      }
      const url = window.location.origin + '/bless?receipt=' + encodeURIComponent(id) + '#key=' + key;
      const ok = await copyText(url);
      if (el.copyMsg) el.copyMsg.textContent = ok ? t().privateLinkCopied : url;
    });
  }

  // ---- Suby checkout start ------------------------------------------------------------
  async function startSubyCheckout() {
    if (busy || !configState.suby_checkout_enabled) {
      setSubyMsg(t().subyUnavailable);
      return;
    }
    const info = currentAmountInfo();
    if (!info.ok) {
      refreshAmount();
      setSubyMsg(info.error);
      setStatus(info.error, 'amount-error');
      return;
    }
    setBusy(true);
    setSubyMsg(t().statusSubyOpening);
    try {
      const r = await fetch('/api/agent-bless/suby-checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ agent_slug: selectedAgent, amount_cents: info.cents, note: cleanNoteValue() || null })
      });
      const j = await r.json().catch(() => ({}));
      if (j && j.ok === true && isSafeSubyCheckoutUrl(j.checkout_url)) {
        // Save bless_id → key locally before redirect (key also travels in successUrl query and is stripped on return).
        if (typeof j.bless_id === 'string' && BLESS_ID_RE.test(j.bless_id) && typeof j.status_key === 'string' && KEY_RE.test(j.status_key)) {
          keysByBlessId.set(j.bless_id, j.status_key);
          sessionStoreSet('maf-bless-key:' + j.bless_id, j.status_key);
        }
        setSubyMsg(t().statusSubyOpening);
        window.location.href = j.checkout_url;
        return;
      }
      if (j && j.error === 'suby_not_configured') {
        configState.suby_checkout_enabled = false;
        renderBadges();
        setSubyMsg(t().subyUnavailable);
      } else {
        const msg = j && typeof j.message === 'string' && j.message.length <= 240 && !/load failed/i.test(j.message) ? j.message : t().subyUnavailable;
        setSubyMsg(msg);
      }
    } catch {
      setSubyMsg(t().netHiccupBeforeSign);
    } finally {
      setBusy(false);
    }
  }

  if (el.subyBtn) el.subyBtn.addEventListener('click', startSubyCheckout);

  // ---- Return / receipt deep-link handling on page load -------------------------------
  function parseHashKey(hashStr) {
    if (typeof hashStr !== 'string' || !hashStr || hashStr.length < 5) return null;
    try {
      const params = new URLSearchParams(hashStr.charAt(0) === '#' ? hashStr.slice(1) : hashStr);
      const k = params.get('key');
      return k && KEY_RE.test(k) ? k : null;
    } catch {
      return null;
    }
  }

  async function bootFromLocation() {
    const loc = window.location;
    const params = new URLSearchParams(loc.search);
    const subyParam = params.get('suby');
    const blessParam = params.get('bless');
    const keyParam = params.get('key');
    const receiptParam = params.get('receipt');
    const hashKey = parseHashKey(loc.hash);

    if (subyParam === 'return' && blessParam && BLESS_ID_RE.test(blessParam)) {
      const key = keyParam && KEY_RE.test(keyParam) ? keyParam : (hashKey || sessionStoreGet('maf-bless-key:' + blessParam));
      // Strip key query/fragment IMMEDIATELY via history.replaceState (never stays in address bar / Referer).
      try {
        window.history.replaceState(window.history.state, '', '/bless?receipt=' + encodeURIComponent(blessParam));
      } catch {
        // ignore
      }
      if (key && KEY_RE.test(key)) {
        keysByBlessId.set(blessParam, key);
        sessionStoreSet('maf-bless-key:' + blessParam, key);
        await pollSubyReceipt(blessParam, key, t().subyReturnPending);
      } else {
        await showPublicFallback(blessParam, t().statusSubyPending);
      }
      return;
    }

    if (subyParam === 'cancel') {
      try {
        window.history.replaceState(window.history.state, '', '/bless');
      } catch {
        // ignore
      }
      setSubyMsg(t().subyCancel);
      return;
    }

    if (receiptParam && BLESS_ID_RE.test(receiptParam)) {
      const key = (hashKey || (keyParam && KEY_RE.test(keyParam) ? keyParam : null) || sessionStoreGet('maf-bless-key:' + receiptParam));
      // Strip #key= fragment and any key query immediately; non-secret ?receipt=<id> stays.
      try {
        window.history.replaceState(window.history.state, '', '/bless?receipt=' + encodeURIComponent(receiptParam));
      } catch {
        // ignore
      }
      if (key && KEY_RE.test(key)) {
        keysByBlessId.set(receiptParam, key);
        sessionStoreSet('maf-bless-key:' + receiptParam, key);
        try {
          const { status, json } = await fetchVerifiedReceiptOnce(receiptParam, key);
          if (status === 401 || (json && json.ok === false)) {
            await showPublicFallback(receiptParam, t().loadKeyFailed);
            return;
          }
          if (json && json.ok && json.receipt) {
            renderReceiptView({
              blessId: receiptParam,
              receipt: json.receipt,
              note: json.note || null,
              key,
              publicOnly: false
            });
            if (json.receipt.rail === 'suby' && json.receipt.paid !== true && json.receipt.status === 'pending') {
              await pollSubyReceipt(receiptParam, key, t().statusSubyPending);
            }
            return;
          }
        } catch {
          setStatus(t().netHiccupBeforeSign);
          return;
        }
      } else {
        await showPublicFallback(receiptParam, t().loadPublicNote);
      }
      return;
    }

    if (hashKey) {
      // A bare #key= without a valid receipt id — strip fragment cleanly so key never lingers in address bar.
      try {
        window.history.replaceState(window.history.state, '', '/bless' + loc.search);
      } catch {
        // ignore
      }
    }
  }

  // ---- Wallet app return (?osogift=bless:...) ----------------------------------------
  function handleOwhPending() {
    const OWH = window.OWH;
    if (!OWH || typeof OWH.pending !== 'function') return;
    try {
      const P = OWH.pending(SURFACE);
      if (P && P.usd >= MIN_USD && P.usd <= MAX_USD) {
        amountNum = P.usd;
        if (el.custom && Math.abs(P.usd - DEFAULT_USD) > 1e-9 && Math.abs(P.usd - 12) > 1e-9) el.custom.value = fmtAmount(P.usd);
        else if (el.custom) el.custom.value = '';
        document.querySelectorAll('[data-amount-usd]').forEach((c) => {
          const match = Math.abs(Number(c.getAttribute('data-amount-usd')) - P.usd) < 1e-9 && !(el.custom && el.custom.value);
          c.setAttribute('aria-pressed', match ? 'true' : 'false');
        });
        refreshAmount();
        setStatus(lang === 'en' ? 'Welcome back from your wallet app — review the amount ($' + fmtAmount(P.usd) + ') and tap Bless to sign inside your wallet.' : t().statusConnecting);
      }
    } catch {
      // ignore
    }
  }

  // Read-only diagnostics for automated QA (NEVER exposes status_key, notes or signatures).
  window.BlessDoor = {
    version: '1.0',
    payTo: PAYTO,
    usdc: USDC,
    giftBase: GIFT_BASE,
    minUsd: MIN_USD,
    maxUsd: MAX_USD,
    getAmount: currentAmountInfo,
    getSelectedAgent: () => selectedAgent,
    getLang: () => lang,
    getConfig: () => JSON.parse(JSON.stringify(configState))
  };

  // Initialize UI.
  // Capture & strip secret query/fragment material synchronously BEFORE building any wallet links.
  const savedLang = sessionStoreGet('maf-bless-lang');
  bootFromLocation();
  handleOwhPending();
  applyLang(savedLang === 'zh' || savedLang === 'th' ? savedLang : 'en');
  selectAgent('peps');
  renderWallets();
  try {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  } catch {
    // ignore
  }
  setTimeout(renderWallets, 500);
  loadConfig();
  refreshPeerCashout();

  window.addEventListener('pagehide', stopPolling);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
}
