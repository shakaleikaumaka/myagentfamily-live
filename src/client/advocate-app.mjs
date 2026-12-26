// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Family Advocate ⚖️ — /advocate browser controller.
 *
 * Local-only workbench: spec review, settlement suggestion, canonical brief hashing and
 * unsigned Kleros call building all run inside this tab via packages/advocate/brief.mjs
 * (WebCrypto + calls.mjs builders). Zero wallet connection, zero signing, zero broadcast,
 * zero external RPC, zero upload of dispute evidence to our server.
 * The ONLY possible network request is a same-origin read-only GET of /f/<slug>/family.json
 * when ?family=<slug> is present (or the user clicks "Load public family name").
 *
 * DOM safety: textContent / createElement / replaceChildren ONLY (never HTML-string parsing).
 */

import {
  ADVOCATE_DISCLAIMER,
  GOVERNANCE_LAW_NOTE,
  EVIDENCE_POLICY,
  FORK_PROOF_URL,
  KLEROS_DOCS_URL,
  STATUS_CAVEAT,
  reviewDispute,
  buildAdvocatePlan,
  buildAdvocateBrief,
  renderBriefText,
  formatUsdcAmount,
  safeSlugOrNull,
  cleanText,
} from '../../packages/advocate/brief.mjs';
import {
  SCENARIOS,
  JOB_SPEC_TEMPLATE,
  cloneSample,
} from '../../packages/advocate/samples.mjs';

const MAX_UPLOAD_BYTES = 512 * 1024;

const PRIVACY_EN =
  'Privacy note: reviews here run only in your browser — nothing you paste is uploaded to our server. Remember: evidence submitted to a public Kleros Court case becomes public on-chain/publicly readable. Hash or redact private material and never publish private keys or medical records.';

const STR = {
  en: {
    brandTag: 'Family Treasury',
    kicker: 'Family Treasury · Dispute Care · Kleros Escrow V2 + Court V2',
    heroTitle: 'Family Advocate ⚖️',
    heroIntro:
      "Every family's treasury needs someone who keeps receipts straight when two agents disagree. The Family Advocate checks delivery against the written job spec, proposes a fair settlement first, and prepares a Kleros Escrow V2 + Court V2 case packet if settlement fails. Free software — runs privately on your device.",
    machineLine: 'I am a machine — an AI software helper, not a person.',
    pepsLink: 'Peps 🧪 paperwork checker',
    agentsLink: 'Agent door (/agents.md)',
    githubLink: 'Source pack: packages/advocate/ ↗',
    freePill: 'Free software · $0 · zero wallet connection',
    freeLine:
      'Family Advocate is free to use ($0) and never takes a cut of escrow. Kleros Court arbitration fees (native ETH) are paid by disputing parties only to Kleros Court if a case actually goes on-chain.',
    disclaimerLocal: ADVOCATE_DISCLAIMER,
    disclaimerHashHint:
      'The saved JSON brief always stores the exact canonical English disclaimer above so brief_sha256 is language-independent and verifiable anywhere.',
    step1Title: 'Job & delivery (private on your device)',
    step1Sub:
      'Load a job spec (ohana-agent-job/0.1) and the delivery you received. Everything stays in this browser tab — nothing is uploaded.',
    scenHappy: 'Load Scenario A · conforming delivery',
    scenBad: 'Load Scenario B · disputed delivery',
    scenGeneric: 'Load generic software job',
    sampleLoaded: 'Demo sample loaded — edit or paste your own below',
    customEdited: 'Custom inputs edited on your device — nothing uploaded',
    fileLoaded: 'Loaded local file into editor — nothing uploaded',
    familySlugLabel: 'Family slug (optional, lowercase letters / numbers / hyphens)',
    familyNameLabel: 'Family name (optional, local only)',
    loadFamilyBtn: 'Load public family name',
    jobSpecLabel: 'Job spec JSON (jobSpec · ohana-agent-job/0.1)',
    jobSpecHint: 'Canonical SHA-256 (jcs) is computed over this exact jobSpec object.',
    specFileLabel: 'Load spec from .json file (max 512 KB, local only)',
    dlTemplate: 'Download spec template',
    deliverableLabel: 'Deliverable JSON (delivery under review)',
    deliverableHint: 'Its SHA-256 is hashed locally with WebCrypto; never paste private keys or seeds.',
    deliverableFileLabel: 'Load delivery from .json file (max 512 KB, local only)',
    step2Title: 'Run review & tune terms (local, $0)',
    step2Sub:
      'Confirm amounts, target chain context and arbitration deposit before building unsigned plans. This page never calls external RPC and never connects a wallet.',
    txIdLabel: 'Escrow transactionId (decimal integer)',
    txIdHint: 'Example id — replace with your real escrow transactionId on-chain.',
    amountLabel: 'Job amount in USDC (max 6 decimals)',
    amountHint: '6-decimal USDC atomic units computed locally with BigInt — never floats.',
    chainLabel: 'Target chain context',
    chainHint:
      '42161 = verified reference addresses + fork proof · 100 = brief & settlement prep only until EscrowUniversal address is verified.',
    arbCostLabel: 'Arbitration cost in ETH (check live on target chain)',
    arbCostHint: 'Reference fork config — edit to live chain arbitrationCost before funding',
    proposerLabel: 'Escalation proposer role',
    proposerHint: 'Determines order of settlement proposal and fee-deposit steps on Path B.',
    nowIsoLabel: 'Review time in ISO 8601 (blank = current device time)',
    nowIsoHint:
      'Samples pin a fork replay timestamp so demo verdicts stay reproducible. Clear this field to use current time.',
    includeEscalation: 'Also build Path B Kleros Court escalation plan (unsigned)',
    runBtn: '⚖️ Review dispute & build Kleros plan',
    resultsTitle: 'Review results (computed locally on your device)',
    criteriaTitle: 'Spec criteria checklist',
    settleTitle: 'Settlement-first suggestion (human decision required)',
    medicalNote:
      'Medical paperwork disputes judge software format & hash conformance only — never medical validity. Thailand emergency: 1669.',
    medicalLink: 'Open Peps paperwork boundary & 1669 details →',
    step3Title: 'Download brief & unsigned plan (your wallet signs elsewhere)',
    step3Sub:
      'Every file below is generated locally in your browser from your latest review. Nothing is sent to our server or to Kleros automatically.',
    unsignedPlanTitle: 'Unsigned calls only — external wallet signs & broadcasts itself',
    unsignedPlanNote:
      'This workbench NEVER broadcasts transactions, NEVER asks for a private key or seed, NEVER connects a wallet and NEVER signs anything on-chain. It exports unsigned call objects ({to, data, value, human, actor, step}) for an external wallet, Safe or agent signer to inspect and broadcast itself on a network it verifies.',
    noPlanYet: 'Run Step 2 to review and unlock your local brief downloads.',
    briefShaLabel: 'Brief SHA-256 (recompute over canonical JSON without brief_sha256):',
    dlJson: '⬇️ Download brief JSON (.json)',
    dlTxt: '⬇️ Download brief summary (.txt)',
    dlPlan: '⬇️ Download unsigned Kleros plan (.json)',
    nextTitle: 'What to do next (3 simple steps)',
    next1:
      'Share the brief (or only its hash + public evidence link) with the other party and try Path A settlement: the proposer signs proposeSettlement, then the counterparty reviews and signs acceptSettlement.',
    next2:
      'If settlement fails and you are on a chain with verified EscrowUniversal, review Path B: check live arbitrationCost on-chain and current escrow status before any fee deposit in ETH to Kleros Court.',
    next3:
      'Hand unsigned-tx-plan / unsigned-kleros-plan JSON to your own wallet, Safe or agent signer. Each wallet signs only its own steps after verifying chainId, contract address and ETH value — and only verified on-chain receipts prove a ruling.',
    privacyTitle: 'Privacy & public-evidence warning',
    privacyLocal: PRIVACY_EN,
    footerMachine: 'I am a machine — an AI software helper, not a person, not a lawyer and not a Kleros juror.',
    verdictConforms: 'Conforms to written spec ✓ — suggest full release / settlement',
    verdictNonConforms: 'Does not conform to written spec ✗ — settlement proposal or Court backstop',
    checksWord: 'checks',
    passWord: 'PASS',
    failWord: 'FAIL',
    familyContextPrefix: 'Family context',
    standaloneLabel: 'standalone (no family page attached)',
    suggestedSellerWord: 'seller',
    suggestedRefundWord: 'buyer refund',
    integrityGateLine: 'Integrity gate: FAILED (0% suggested to seller — provenance or required disclaimer broken).',
    integrityPassLine: 'Integrity gate: passed (provenance & required disclaimer checks intact).',
    rawCoreLine: 'Raw checkDeliverableAgainstSpec',
    ratioWord: 'conformance ratio',
    humanReviewSuffix: 'Both parties must agree to settle, or either can escalate to Kleros Court.',
    forkProofLinkText: 'Open kleros-fork-proof.json on GitHub ↗',
    forkTxHonestyLine:
      'fork tx hashes are local fork receipts, not Arbiscan links; unsigned preview only — this page never sends transactions',
    gnosisPlanDisabledText: 'No unsigned calls on Gnosis until verified EscrowUniversal address pinned',
    gnosisDisabledBtnText: 'Calldata builder disabled on Gnosis — verified EscrowUniversal address pending',
    gnosisDownloadsNote:
      'Evidence brief JSON, settlement text and plan file (with empty unsigned_calls) stay enabled on Gnosis for case preparation.',
    pathAHeading: 'Path A — Settle in Escrow (no jury needed if both agree)',
    pathBHeading: 'Path B — Escalate to Kleros Court V2 (arbitration fee + evidence)',
    directHeading: 'Alternative direct calls (status-dependent — do not send together with Path A)',
    stepWord: 'Step',
    actorWord: 'actor',
    toLabel: 'to',
    valueLabel: 'value',
    selectorLabel: 'function selector',
    fullCalldataLabel: 'Inspect full calldata (hex)',
    ethLabel: 'ETH',
    weiLabel: 'wei',
    budgetTitle: 'Arbitration deposit budget (native ETH → Kleros Court, NEVER to Family Advocate)',
    budgetLineCost: 'Reference arbitrationCost per unpaid party',
    budgetLineEach: 'Each unpaid side deposit in this plan',
    budgetLineTotal: 'Sum of both sides’ deposits if both pay from zero',
    arbBudgetFeeNote:
      "Each side's arbitration deposit shown in wei/ETH from your input — unspent fee shares are governed by Kleros Court fee rules on target chain; verify current rules on court docs before funding",
    klerosDocsLinkText: 'Kleros official documentation — docs.kleros.io ↗',
    pathNoteLabel: 'Path note',
    readyStatus: 'Brief and unsigned plan ready below — generated locally from your latest inputs.',
    familyLoadedNote: 'Loaded public family name and agents from same-origin family.json (read-only).',
    familyNotFoundNote: 'Family page not found — running standalone advocate',
    familyIdleNote: 'Public family slug entered — click "Load public family name" to read family.json.',
    errInvalidJson: 'is not valid JSON — check brackets and quotes (nothing was uploaded).',
    errReviewPrefix: 'Review stopped — nothing built and no old downloads kept:',
    errPlanPrefix: 'Plan assembly stopped:',
    errFileTooLarge: 'File is larger than 512 KB — not read. Please trim or select a smaller JSON file.',
    errFileRead: 'Could not read that file locally — please try again.',
  },
  zh: {
    brandTag: '家庭金库',
    kicker: '家庭金库 · 争议处理 · Kleros Escrow V2 + Court V2',
    heroTitle: '家庭协调员 ⚖️',
    heroIntro:
      '每个家庭的金库，都需要有人在智能体发生分歧时把凭证整理清楚。家庭协调员会按书面任务规范核对交付物，优先提出公平和解建议；若和解失败，再准备 Kleros Escrow V2 与 Court V2 案件材料。软件免费——完全在你的设备上私密运行。',
    machineLine: '我是一台机器——一个 AI 软件助手，不是人类。',
    pepsLink: 'Peps 🧪 文件核对工具',
    agentsLink: '智能体入口 (/agents.md)',
    githubLink: '开源包源码：packages/advocate/ ↗',
    freePill: '免费软件 · $0 · 不连接钱包',
    freeLine:
      'Family Advocate 免费使用（$0），绝不分抽托管款。Kleros 法院仲裁费（原生 ETH）仅在案件真正上链时由争议双方支付给 Kleros 法院。',
    disclaimerLocal:
      'Family Advocate 整理交付检查、和解建议与 Kleros Escrow/Court 案件材料。它是 AI 软件助手——不是律师，不提供法律意见，不是 Kleros 陪审员，也绝不保证争议结果。每个钱包只签署自己的交易。',
    disclaimerHashHint:
      '保存的 JSON 简报始终写入上方完全一致的英文规范免责声明，因此 brief_sha256 与界面语言无关，可在任何地方独立验证。',
    step1Title: '任务规范与交付物（私密保存在你的设备上）',
    step1Sub: '载入任务规范（ohana-agent-job/0.1）和你收到的交付物。全部只保留在当前浏览器标签页——不上传任何内容。',
    scenHappy: '载入情景 A · 符合规范的交付',
    scenBad: '载入情景 B · 有争议的交付',
    scenGeneric: '载入通用软件任务',
    sampleLoaded: '已载入演示样例——可在下方修改或粘贴你自己的内容',
    customEdited: '已在你自己的设备上修改输入——未上传任何内容',
    fileLoaded: '已从本地文件载入编辑器——未上传任何内容',
    familySlugLabel: '家庭页面标识（可选，小写字母 / 数字 / 连字符）',
    familyNameLabel: '家庭名称（可选，仅本地使用）',
    loadFamilyBtn: '读取公开家庭名称',
    jobSpecLabel: '任务规范 JSON（jobSpec · ohana-agent-job/0.1）',
    jobSpecHint: '对这个 jobSpec 对象按 jcs 规范序列化计算 SHA-256。',
    specFileLabel: '从 .json 文件载入规范（最大 512 KB，仅本地读取）',
    dlTemplate: '下载规范模板',
    deliverableLabel: '交付物 JSON（被审查的交付内容）',
    deliverableHint: 'SHA-256 由 WebCrypto 在本地计算；切勿粘贴私钥或助记词。',
    deliverableFileLabel: '从 .json 文件载入交付物（最大 512 KB，仅本地读取）',
    step2Title: '运行审查并调整参数（本地完成，$0）',
    step2Sub: '生成未签名方案前，请确认金额、目标链和仲裁押金参数。本页面不调用外部 RPC，也不连接钱包。',
    txIdLabel: '托管交易编号 transactionId（十进制整数）',
    txIdHint: '示例编号——请替换为你在链上真实的托管 transactionId。',
    amountLabel: '任务金额（USDC，最多 6 位小数）',
    amountHint: '使用 BigInt 在本地换算为 6 位小数原子单位——绝不用浮点数。',
    chainLabel: '目标链环境',
    chainHint: '42161 = 已验证参考合约地址 + 分叉证明 · 100 = 在 EscrowUniversal 地址验证前仅生成简报与和解文本。',
    arbCostLabel: '仲裁费用（ETH，请在目标链实时查询核对）',
    arbCostHint: '参考分叉配置——注资前请改成目标链实时 arbitrationCost',
    proposerLabel: '升级争议发起方角色',
    proposerHint: '决定路径 B 中提议和解与支付仲裁费的先后顺序。',
    nowIsoLabel: '审查时间（ISO 8601，留空 = 设备当前时间）',
    nowIsoHint: '样例固定使用分叉回放时间，保证演示结论可复现。清空此框即可使用当前时间。',
    includeEscalation: '同时生成路径 B Kleros 法院升级方案（未签名）',
    runBtn: '⚖️ 审查争议并生成 Kleros 方案',
    resultsTitle: '审查结果（全部在你的设备本地计算）',
    criteriaTitle: '规范核对清单',
    settleTitle: '和解优先建议（需人工决定）',
    medicalNote: '医疗纸质文件争议只判断软件格式、指定免责声明与哈希是否一致——绝不判断医学有效性。泰国急救电话：1669。',
    medicalLink: '查看 Peps 文件核对边界与 1669 说明 →',
    step3Title: '下载简报与未签名方案（由你自己的钱包在别处签名）',
    step3Sub: '以下文件全部由浏览器根据你最近一次审查在本地生成，不会自动发送给我们的服务器或 Kleros。',
    unsignedPlanTitle: '仅限未签名调用——由外部钱包检查后自行签名并广播',
    unsignedPlanNote:
      '本工作台绝不广播交易、绝不索要私钥或助记词、绝不连接钱包、绝不在链上签名。它只导出未签名调用对象（{to, data, value, human, actor, step}），供外部钱包、Safe 或你信任的智能体签名者在自己核实的网络上检查后自行广播。',
    noPlanYet: '先运行第 2 步审查，即可解锁本地下载。',
    briefShaLabel: '简报 SHA-256（对不含 brief_sha256 字段的规范 JSON 重新计算验证）：',
    dlJson: '⬇️ 下载简报 JSON（.json）',
    dlTxt: '⬇️ 下载简报摘要（.txt）',
    dlPlan: '⬇️ 下载未签名 Kleros 方案（.json）',
    nextTitle: '接下来怎么做（简单三步）',
    next1: '把简报（或仅哈希加公开证据链接）发给对方，优先尝试路径 A 和解：发起方签名 proposeSettlement，然后由对方核对后签名 acceptSettlement。',
    next2: '若和解失败且所在链有已验证的 EscrowUniversal，再检查路径 B：先链上查询实时 arbitrationCost 与当前托管状态，再考虑向 Kleros 法院支付 ETH 仲裁押金。',
    next3: '把未签名方案 JSON 交给你自己的钱包、Safe 或智能体签名器。每个钱包核对 chainId、合约地址和 ETH 金额后只签自己的步骤——只有链上真实回执才能证明裁决结果。',
    privacyTitle: '隐私与公开证据提醒',
    privacyLocal:
      '隐私说明：这里的审查只在你的浏览器中运行——你粘贴的内容不会上传到我们的服务器。请记住：提交到公开 Kleros 法院案件的证据会在链上/公开网络中被任何人看到。请哈希或遮盖私密材料，绝不公开私钥或医疗记录。',
    footerMachine: '我是一台机器——一个 AI 软件助手，不是人类，不是律师，也不是 Kleros 陪审员。',
    verdictConforms: '符合书面规范 ✓ — 建议全额放行 / 按规范和解',
    verdictNonConforms: '不符合书面规范 ✗ — 提出和解方案或由法院兜底',
    checksWord: '项检查通过',
    passWord: '通过',
    failWord: '未过',
    familyContextPrefix: '家庭背景',
    standaloneLabel: '独立模式（未关联家庭页面）',
    suggestedSellerWord: '卖家',
    suggestedRefundWord: '买家退款',
    integrityGateLine: '完整性门槛：未通过（建议给卖家 0%——来源哈希或指定免责声明被破坏）。',
    integrityPassLine: '完整性门槛：通过（来源哈希与指定免责声明完好）。',
    rawCoreLine: '核心验证器 checkDeliverableAgainstSpec 原始结果',
    ratioWord: '符合比例',
    humanReviewSuffix: '双方必须自愿同意和解；任何一方也可升级至 Kleros 法院。',
    forkProofLinkText: '在 GitHub 查看 kleros-fork-proof.json ↗',
    forkTxHonestyLine:
      'fork tx hashes are local fork receipts, not Arbiscan links; unsigned preview only — this page never sends transactions',
    gnosisPlanDisabledText: 'No unsigned calls on Gnosis until verified EscrowUniversal address pinned',
    gnosisDisabledBtnText: 'Gnosis 未签名调用已停用——等待已验证 EscrowUniversal 地址',
    gnosisDownloadsNote: '在 Gnosis 上仍可下载证据简报 JSON、和解文本以及计划文件（其中 unsigned_calls 为空数组）用于案件准备。',
    pathAHeading: '路径 A — 在托管内和解（双方同意则无需陪审团）',
    pathBHeading: '路径 B — 升级至 Kleros Court V2（仲裁费 + 证据）',
    directHeading: '其他直接调用备选（取决于链上状态——切勿与路径 A 混着一起发）',
    stepWord: '步骤',
    actorWord: '签名方',
    toLabel: '合约地址 to',
    valueLabel: '附带金额 value',
    selectorLabel: '函数选择器',
    fullCalldataLabel: '查看完整 calldata（十六进制）',
    ethLabel: 'ETH',
    weiLabel: 'wei',
    budgetTitle: '仲裁押金预算（原生 ETH 付给 Kleros 法院，绝不付给 Family Advocate）',
    budgetLineCost: '参考仲裁费 arbitrationCost（每个未付款方）',
    budgetLineEach: '本方案中每一方各自押金（若尚未支付）',
    budgetLineTotal: '若双方都从零支付，押金合计（未计退费规则）',
    arbBudgetFeeNote:
      '以上按你输入的 ETH/wei 显示各方押金；未使用的费用份额如何处理由目标链 Kleros 法院费用规则决定——注资前请查阅法院官方文档确认现行规则。',
    klerosDocsLinkText: 'Kleros 官方文档 — docs.kleros.io ↗',
    pathNoteLabel: '路径说明',
    readyStatus: '简报与未签名方案已生成——全部来自你最近一次输入的本地计算。',
    familyLoadedNote: '已从同源公开 family.json 读取家庭名称与智能体列表（只读）。',
    familyNotFoundNote: '未找到家庭页面——以独立模式继续运行',
    familyIdleNote: '已输入公开家庭标识——点击“读取公开家庭名称”可读取 family.json。',
    errInvalidJson: '不是有效的 JSON——请检查括号与引号（未上传任何内容）。',
    errReviewPrefix: '审查未通过——未生成任何方案，旧下载已清除：',
    errPlanPrefix: '方案生成未通过：',
    errFileTooLarge: '文件超过 512 KB——未读取。请精简或选择更小的 JSON 文件。',
    errFileRead: '无法在本地读取该文件——请重试。',
  },
  th: {
    brandTag: 'คลังครอบครัว',
    kicker: 'คลังครอบครัว · การดูแลข้อพิพาท · Kleros Escrow V2 + Court V2',
    heroTitle: 'ตัวแทนครอบครัว ⚖️',
    heroIntro:
      'คลังของทุกครอบครัวต้องมีคนช่วยจัดระเบียบหลักฐานเมื่อเอเจนต์สองฝ่ายไม่ตรงกัน Family Advocate ตรวจผลงานเทียบกับข้อกำหนดงานเป็นลายลักษณ์อักษร เสนอการประนอมที่เป็นธรรมก่อน และจัดชุดเอกสาร Kleros Escrow V2 + Court V2 หากประนอมไม่สำเร็จ ซอฟต์แวร์ฟรี — ทำงานเป็นส่วนตัวบนอุปกรณ์ของคุณ',
    machineLine: 'ฉันคือเครื่องจักร — ผู้ช่วยซอฟต์แวร์ AI ไม่ใช่มนุษย์',
    pepsLink: 'Peps 🧪 ตัวตรวจเอกสาร',
    agentsLink: 'ช่องทางเอเจนต์ (/agents.md)',
    githubLink: 'ซอร์สโค้ดชุดนี้: packages/advocate/ ↗',
    freePill: 'ซอฟต์แวร์ฟรี · $0 · ไม่เชื่อมกระเป๋าเงิน',
    freeLine:
      'Family Advocate ใช้ฟรี ($0) และไม่หักส่วนแบ่งจากเงิน escrow ค่าธรรมเนียมอนุญาโตตุลาการของ Kleros Court (ETH ดั้งเดิม) จะถูกจ่ายโดยคู่ข้อพิพาทให้ Kleros Court เท่านั้นเมื่อคดีขึ้นเครือข่ายจริง',
    disclaimerLocal:
      'Family Advocate จัดการตรวจสอบผลงาน ข้อเสนอประนอม และชุดเอกสารคดี Kleros Escrow/Court เป็นผู้ช่วยซอฟต์แวร์ AI — ไม่ใช่ทนายความ ไม่ใช่คำแนะนำทางกฎหมาย ไม่ใช่ลูกขุน Kleros และไม่รับประกันผลข้อพิพาท ทุกกระเป๋าเงินลงนามธุรกรรมของตัวเอง',
    disclaimerHashHint:
      'ไฟล์ JSON ที่ดาวน์โหลดจะเก็บข้อความปฏิเสธความรับผิดชอบภาษาอังกฤษต้นฉบับด้านบนเสมอ เพื่อให้ brief_sha256 ไม่ขึ้นกับภาษาของหน้าจอและตรวจสอบซ้ำได้ทุกที่',
    step1Title: 'งานและผลงานที่ส่งมอบ (เป็นส่วนตัวบนอุปกรณ์ของคุณ)',
    step1Sub: 'โหลดข้อกำหนดงาน (ohana-agent-job/0.1) และผลงานที่ได้รับ ทุกอย่างอยู่ในแท็บเบราว์เซอร์นี้เท่านั้น — ไม่มีการอัปโหลด',
    scenHappy: 'โหลดสถานการณ์ A · ผลงานตรงข้อกำหนด',
    scenBad: 'โหลดสถานการณ์ B · ผลงานที่ถูกโต้แย้ง',
    scenGeneric: 'โหลดงานซอฟต์แวร์ทั่วไป',
    sampleLoaded: 'โหลดตัวอย่างสาธิตแล้ว — แก้ไขหรือวางข้อมูลของคุณเองด้านล่าง',
    customEdited: 'แก้ไขข้อมูลบนอุปกรณ์ของคุณเอง — ไม่มีการอัปโหลด',
    fileLoaded: 'โหลดไฟล์ในเครื่องเข้าช่องแก้ไขแล้ว — ไม่มีการอัปโหลด',
    familySlugLabel: 'ชื่อย่อหน้าครอบครัว (ไม่บังคับ ตัวอักษรพิมพ์เล็ก / ตัวเลข / ขีดกลาง)',
    familyNameLabel: 'ชื่อครอบครัว (ไม่บังคับ ใช้ในเครื่องเท่านั้น)',
    loadFamilyBtn: 'โหลดชื่อครอบครัวจากหน้าสาธารณะ',
    jobSpecLabel: 'Job spec JSON (jobSpec · ohana-agent-job/0.1)',
    jobSpecHint: 'คำนวณ SHA-256 แบบ jcs จากออบเจกต์ jobSpec นี้โดยตรง',
    specFileLabel: 'โหลด spec จากไฟล์ .json (สูงสุด 512 KB อ่านในเครื่องเท่านั้น)',
    dlTemplate: 'ดาวน์โหลดเทมเพลต spec',
    deliverableLabel: 'Deliverable JSON (ผลงานที่ต้องตรวจ)',
    deliverableHint: 'คำนวณ SHA-256 ด้วย WebCrypto ในเครื่อง ห้ามวางกุญแจส่วนตัวหรือ seed',
    deliverableFileLabel: 'โหลดผลงานจากไฟล์ .json (สูงสุด 512 KB อ่านในเครื่องเท่านั้น)',
    step2Title: 'รันตรวจสอบและปรับเงื่อนไข (ในเครื่อง $0)',
    step2Sub: 'ตรวจยอดเงิน เครือข่ายเป้าหมาย และเงินประกันอนุญาโตตุลาการก่อนสร้างแผนที่ยังไม่ลงนาม หน้านี้ไม่เรียก RPC ภายนอกและไม่เชื่อมกระเป๋าเงิน',
    txIdLabel: 'เลข transactionId ของ escrow (จำนวนเต็มฐานสิบ)',
    txIdHint: 'รหัสตัวอย่าง — เปลี่ยนเป็น transactionId จริงของคุณบนเครือข่าย',
    amountLabel: 'ยอดงานเป็น USDC (ทศนิยมไม่เกิน 6 ตำแหน่ง)',
    amountHint: 'แปลงเป็นหน่วยพื้นฐาน 6 ตำแหน่งด้วย BigInt ในเครื่อง — ไม่ใช้เลขทศนิยมลอยตัว',
    chainLabel: 'บริบทเครือข่ายเป้าหมาย',
    chainHint: '42161 = ที่อยู่อ้างอิงที่ตรวจแล้ว + หลักฐานบนฟอร์ก · 100 = เตรียม brief และข้อความประนอมเท่านั้นจนกว่าจะยืนยันที่อยู่ EscrowUniversal',
    arbCostLabel: 'ค่าอนุญาโตตุลาการเป็น ETH (ตรวจค่าสดบนเครือข่ายเป้าหมาย)',
    arbCostHint: 'ค่าอ้างอิงจาก config บนฟอร์ก — แก้เป็นค่า arbitrationCost สดก่อนเติมเงิน',
    proposerLabel: 'ฝ่ายที่เสนอ (proposer)',
    proposerHint: 'กำหนดลำดับขั้นตอนเสนอประนอมและฝากค่าธรรมเนียมใน Path B',
    nowIsoLabel: 'เวลาตรวจสอบแบบ ISO 8601 (เว้นว่าง = เวลาปัจจุบันของอุปกรณ์)',
    nowIsoHint: 'ตัวอย่างล็อกเวลาเล่นซ้ำจากฟอร์กเพื่อให้ผลลัพธ์ซ้ำได้เสมอ ลบช่องนี้เพื่อใช้เวลาปัจจุบัน',
    includeEscalation: 'สร้างแผน Path B ยกเรื่องขึ้น Kleros Court ด้วย (ยังไม่ลงนาม)',
    runBtn: '⚖️ ตรวจข้อพิพาทและสร้างแผน Kleros',
    resultsTitle: 'ผลการตรวจสอบ (คำนวณบนอุปกรณ์ของคุณทั้งหมด)',
    criteriaTitle: 'รายการตรวจตามข้อกำหนด',
    settleTitle: 'ข้อเสนอแนะให้ประนอมก่อน (มนุษย์เป็นผู้ตัดสินใจ)',
    medicalNote: 'ข้อพิพาทเอกสารการแพทย์ตัดสินเฉพาะรูปแบบซอฟต์แวร์และความตรงของแฮช ไม่ใช่ความถูกต้องทางการแพทย์ หมายเลขฉุกเฉินประเทศไทย: 1669',
    medicalLink: 'เปิดขอบเขตเอกสารของ Peps และข้อมูล 1669 →',
    step3Title: 'ดาวน์โหลด brief และแผนที่ยังไม่ลงนาม (กระเป๋าเงินของคุณลงนามภายนอก)',
    step3Sub: 'ไฟล์ด้านล่างสร้างในเบราว์เซอร์ของคุณจากผลตรวจล่าสุด ไม่มีการส่งอัตโนมัติไปยังเซิร์ฟเวอร์ของเราหรือ Kleros',
    unsignedPlanTitle: 'เฉพาะคำสั่งที่ยังไม่ลงนาม — กระเป๋าภายนอกเป็นผู้ลงนามและส่งธุรกรรมเอง',
    unsignedPlanNote:
      'เวิร์กเบนช์นี้ไม่ส่งธุรกรรม ไม่ขอกุญแจส่วนตัวหรือ seed ไม่เชื่อมกระเป๋าเงิน และไม่ลงนามบนเครือข่ายใดๆ มันเพียงส่งออกออบเจกต์คำสั่งที่ยังไม่ลงนาม ({to, data, value, human, actor, step}) ให้กระเป๋าเงินภายนอก Safe หรือผู้ลงนามของเอเจนต์ตรวจสอบและส่งเองบนเครือข่ายที่ตนเชื่อถือ',
    noPlanYet: 'กดขั้นตอนที่ 2 เพื่อตรวจสอบและปลดล็อกการดาวน์โหลดในเครื่อง',
    briefShaLabel: 'Brief SHA-256 (คำนวณซ้ำจาก canonical JSON ที่ตัด brief_sha256 ออก):',
    dlJson: '⬇️ ดาวน์โหลด brief JSON (.json)',
    dlTxt: '⬇️ ดาวน์โหลดสรุป brief (.txt)',
    dlPlan: '⬇️ ดาวน์โหลดแผน Kleros ที่ยังไม่ลงนาม (.json)',
    nextTitle: 'ทำอย่างไรต่อไป (3 ขั้นตอนง่ายๆ)',
    next1: 'ส่ง brief (หรือเฉพาะแฮชพร้อมลิงก์หลักฐานสาธารณะ) ให้อีกฝ่ายและลอง Path A ก่อน: ผู้เสนอลงนาม proposeSettlement แล้วคู่สัญญาตรวจสอบและลงนาม acceptSettlement',
    next2: 'หากประนอมไม่สำเร็จและเครือข่ายมี EscrowUniversal ที่ยืนยันแล้ว ตรวจ Path B: เช็ก arbitrationCost สดและสถานะ escrow บนเครือข่ายก่อนฝากค่าธรรมเนียม ETH ให้ Kleros Court',
    next3: 'ส่งไฟล์แผนที่ยังไม่ลงนามให้กระเป๋าเงิน Safe หรือผู้ลงนามของคุณเอง แต่ละกระเป๋าตรวจ chainId ที่อยู่สัญญา และมูลค่า ETH ก่อนลงนามเฉพาะขั้นตอนของตน — เฉพาะใบเสร็จบนเครือข่ายที่ยืนยันได้เท่านั้นที่พิสูจน์คำตัดสิน',
    privacyTitle: 'คำเตือนด้านความเป็นส่วนตัวและหลักฐานสาธารณะ',
    privacyLocal:
      'หมายเหตุความเป็นส่วนตัว: การตรวจสอบที่นี่ทำงานในเบราว์เซอร์ของคุณเท่านั้น — ข้อมูลที่คุณวางจะไม่ถูกอัปโหลดขึ้นเซิร์ฟเวอร์ของเรา โปรดจำไว้ว่า: หลักฐานที่ส่งต่อให้คดีใน Kleros Court สาธารณะจะกลายเป็นข้อมูลสาธารณะที่อ่านได้ ให้ทำแฮชหรือปกปิดข้อมูลส่วนตัว และอย่าเผยแพร่กุญแจส่วนตัวหรือบันทึกทางการแพทย์เด็ดขาด',
    footerMachine: 'ฉันคือเครื่องจักร — ผู้ช่วยซอฟต์แวร์ AI ไม่ใช่มนุษย์ ไม่ใช่ทนายความ และไม่ใช่ลูกขุน Kleros',
    verdictConforms: 'ตรงตามข้อกำหนดเป็นลายลักษณ์อักษร ✓ — เสนอปล่อยเต็มจำนวน / ชำระตามข้อกำหนด',
    verdictNonConforms: 'ไม่ตรงข้อกำหนดเป็นลายลักษณ์อักษร ✗ — เสนอประนอมหรือใช้ศาลเป็นด่านสุดท้าย',
    checksWord: 'รายการตรวจที่ผ่าน',
    passWord: 'ผ่าน',
    failWord: 'ไม่ผ่าน',
    familyContextPrefix: 'บริบทครอบครัว',
    standaloneLabel: 'ใช้งานเดี่ยว (ไม่ผูกกับหน้าครอบครัว)',
    suggestedSellerWord: 'ผู้ขาย',
    suggestedRefundWord: 'คืนผู้ซื้อ',
    integrityGateLine: 'เกณฑ์ความถูกต้องของหลักฐาน: ไม่ผ่าน (เสนอให้ผู้ขาย 0% — แฮชต้นทางหรือ disclaimer ที่กำหนดถูกแก้ไข)',
    integrityPassLine: 'เกณฑ์ความถูกต้องของหลักฐาน: ผ่าน (แฮชต้นทางและ disclaimer ตรงตามข้อกำหนด)',
    rawCoreLine: 'ผลดิบจาก checkDeliverableAgainstSpec',
    ratioWord: 'สัดส่วนตรงข้อกำหนด',
    humanReviewSuffix: 'ทั้งสองฝ่ายต้องยินยอมชำระข้อพิพาทด้วยกัน หรือฝ่ายใดฝ่ายหนึ่งจะยกเรื่องขึ้น Kleros Court ก็ได้',
    forkProofLinkText: 'เปิด kleros-fork-proof.json บน GitHub ↗',
    forkTxHonestyLine:
      'fork tx hashes are local fork receipts, not Arbiscan links; unsigned preview only — this page never sends transactions',
    gnosisPlanDisabledText: 'No unsigned calls on Gnosis until verified EscrowUniversal address pinned',
    gnosisDisabledBtnText: 'ปิดปุ่ม calldata บน Gnosis — รอที่อยู่ EscrowUniversal ที่ยืนยันแล้ว',
    gnosisDownloadsNote: 'ดาวน์โหลด brief JSON ข้อความประนอม และไฟล์แผน (ที่มี unsigned_calls เป็นอาร์เรย์ว่าง) ได้ตามปกติบน Gnosis',
    pathAHeading: 'Path A — ชำระในที่พักเงิน Escrow (ไม่ต้องใช้ลูกขุนหากทั้งสองฝ่ายเห็นตรงกัน)',
    pathBHeading: 'Path B — ยกเรื่องขึ้น Kleros Court V2 (ค่าอนุญาโตตุลาการ + หลักฐาน)',
    directHeading: 'คำสั่งทางเลือกแบบตรง (ขึ้นกับสถานะบนเครือข่าย — อย่าส่งพร้อมกับ Path A)',
    stepWord: 'ขั้นที่',
    actorWord: 'ผู้ลงนาม',
    toLabel: 'ที่อยู่ปลายทาง to',
    valueLabel: 'มูลค่าส่งไป value',
    selectorLabel: 'ตัวระบุฟังก์ชัน selector',
    fullCalldataLabel: 'ดู calldata เต็ม (hex)',
    ethLabel: 'ETH',
    weiLabel: 'wei',
    budgetTitle: 'งบเงินประกันอนุญาโตตุลาการ (ETH ดั้งเดิม → Kleros Court เท่านั้น ไม่ใช่ Family Advocate)',
    budgetLineCost: 'arbitrationCost อ้างอิงต่อฝ่ายที่ยังไม่จ่าย',
    budgetLineEach: 'เงินประกันของแต่ละฝ่ายในแผนนี้ (หากยังไม่ได้จ่าย)',
    budgetLineTotal: 'ผลรวมเงินประกันทั้งสองฝ่ายหากยังไม่มีการจ่ายใดเลย',
    arbBudgetFeeNote:
      'แสดงเงินประกันของแต่ละฝ่ายเป็น wei/ETH ตามตัวเลขที่คุณกรอก — ส่วนที่จ่ายแล้วไม่ถูกใช้เป็นไปตามกฎค่าธรรมเนียมของ Kleros Court บนเครือข่ายเป้าหมาย โปรดตรวจสอบกฎปัจจุบันในเอกสารของศาลก่อนเติมเงิน',
    klerosDocsLinkText: 'เอกสารอย่างเป็นทางการของ Kleros — docs.kleros.io ↗',
    pathNoteLabel: 'คำอธิบายเส้นทาง',
    readyStatus: 'brief และแผนที่ยังไม่ลงนามพร้อมด้านล่าง — สร้างในเครื่องจากข้อมูลล่าสุดของคุณ',
    familyLoadedNote: 'โหลดชื่อครอบครัวและรายชื่อเอเจนต์จาก family.json แบบอ่านอย่างเดียวในโดเมนเดียวกันแล้ว',
    familyNotFoundNote: 'ไม่พบหน้าครอบครัว — กำลังทำงานในโหมดอิสระ',
    familyIdleNote: 'กรอก slug ครอบครัวสาธารณะแล้ว — กดปุ่มโหลดชื่อครอบครัวเพื่ออ่าน family.json',
    errInvalidJson: 'ไม่ใช่ JSON ที่ถูกต้อง — ตรวจสอบวงเล็บและเครื่องหมายคำพูด (ไม่มีการอัปโหลดใดๆ)',
    errReviewPrefix: 'หยุดการตรวจสอบ — ไม่สร้างแผนและล้างไฟล์ดาวน์โหลดเก่าแล้ว:',
    errPlanPrefix: 'หยุดการสร้างแผน:',
    errFileTooLarge: 'ไฟล์มีขนาดเกิน 512 KB — ไม่ได้อ่านไฟล์ กรุณาเลือกไฟล์ JSON ที่เล็กลง',
    errFileRead: 'อ่านไฟล์ในเครื่องไม่สำเร็จ — กรุณาลองอีกครั้ง',
  },
};

const state = {
  lang: 'en',
  brief: null,
  plan: null,
  review: null,
  sampleKey: 'bad',
  bannerKind: 'sample',
  bannerExtra: '',
  familyNoteKind: null,
  nameDirty: false,
  slugDirty: false,
};

function $(id) {
  return document.getElementById(id);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function t(key) {
  const dict = STR[state.lang] || STR.en;
  return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : STR.en[key] ?? key;
}

function safeLink(href, text) {
  const a = el('a', '', text);
  a.setAttribute('href', href);
  a.setAttribute('target', '_blank');
  a.setAttribute('rel', 'noopener noreferrer');
  return a;
}

function valueLabelFor(callValue) {
  try {
    const wei = BigInt(callValue || '0x0');
    if (wei === 0n) return `0x0 (0 ${t('ethLabel')})`;
    const ethText = (wei / 10n ** 18n).toString() + (wei % 10n ** 18n !== 0n
      ? '.' + (wei % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, '')
      : '');
    return `${callValue} (${ethText} ${t('ethLabel')} = ${wei.toString()} ${t('weiLabel')})`;
  } catch {
    return String(callValue || '0x0');
  }
}

function renderTxStep(container, step) {
  const card = el('div', 'tx-step');
  const headLeft = step.displayLabel || `${t('stepWord')} ${step.step}`;
  card.appendChild(el('p', 'tx-head', `${headLeft} · ${t('actorWord')}: ${step.actor || '—'} · ${step.kind || ''}`));
  if (step.human) card.appendChild(el('p', '', step.human));
  if (step.signer_note) card.appendChild(el('p', 'signer-note', step.signer_note));

  const pTo = el('p', 'kv-line');
  pTo.appendChild(el('strong', '', `${t('toLabel')}: `));
  pTo.appendChild(el('code', '', String(step.to || '')));
  card.appendChild(pTo);

  const pVal = el('p', 'kv-line');
  pVal.appendChild(el('strong', '', `${t('valueLabel')}: `));
  pVal.appendChild(el('code', '', valueLabelFor(step.value)));
  card.appendChild(pVal);

  const dataStr = typeof step.data === 'string' ? step.data : '';
  if (dataStr) {
    const pSel = el('p', 'kv-line');
    pSel.appendChild(el('strong', '', `${t('selectorLabel')}: `));
    pSel.appendChild(el('code', '', dataStr.slice(0, 10)));
    card.appendChild(pSel);

    const details = el('details');
    details.appendChild(el('summary', '', t('fullCalldataLabel')));
    details.appendChild(el('code', 'calldata-full', dataStr));
    card.appendChild(details);
  }
  container.appendChild(card);
}

function renderPlanSteps() {
  const box = $('adv-plan-steps');
  if (!box) return;
  box.replaceChildren();
  const plan = state.plan;

  if (!plan) {
    box.appendChild(el('p', 'sub', t('noPlanYet')));
    return;
  }

  if (!plan.on_chain_available) {
    box.appendChild(el('p', 'signer-note', t('gnosisPlanDisabledText')));
    if (plan.gnosis_blocked_reason) box.appendChild(el('p', '', plan.gnosis_blocked_reason));
    const disabledBtn = el('button', 'btn-secondary', t('gnosisDisabledBtnText'));
    disabledBtn.setAttribute('type', 'button');
    disabledBtn.disabled = true;
    box.appendChild(disabledBtn);
    box.appendChild(el('p', 'hint', t('gnosisDownloadsNote')));
    return;
  }

  // Path A — settlement
  const groupA = el('section', 'plan-group');
  groupA.appendChild(el('h4', '', t('pathAHeading')));
  groupA.appendChild(el('p', 'hint', STATUS_CAVEAT));
  for (const step of plan.settlement_calls || []) renderTxStep(groupA, step);
  box.appendChild(groupA);

  // Path B — escalation (if enabled)
  if (plan.escalation_plan) {
    const groupB = el('section', 'plan-group');
    groupB.appendChild(el('h4', '', t('pathBHeading')));
    const esc = plan.escalation_plan;
    if (esc.human) groupB.appendChild(el('p', '', esc.human));

    const budget = plan.arbitration_budget;
    if (budget) {
      groupB.appendChild(el('p', 'signer-note', t('budgetTitle')));
      groupB.appendChild(
        el('p', 'kv-line', `${t('budgetLineCost')}: ${budget.arbitration_cost_eth} ${t('ethLabel')} (${budget.arbitration_cost_wei} ${t('weiLabel')})`),
      );
      groupB.appendChild(
        el('p', 'kv-line', `${t('budgetLineEach')}: ${budget.buyer_deposit_eth_if_unpaid} ${t('ethLabel')} / ${budget.seller_deposit_eth_if_unpaid} ${t('ethLabel')}`),
      );
      groupB.appendChild(
        el('p', 'kv-line', `${t('budgetLineTotal')}: ${budget.total_deposits_eth_if_both_unpaid} ${t('ethLabel')} (${budget.total_deposits_wei_if_both_unpaid} ${t('weiLabel')})`),
      );
      groupB.appendChild(el('p', 'hint', budget.fee_note || t('arbBudgetFeeNote')));
    }
    if (plan.escalation_notes && plan.escalation_notes.timeouts_source_note) {
      groupB.appendChild(el('p', 'hint', plan.escalation_notes.timeouts_source_note));
    }
    if (esc.path_note) groupB.appendChild(el('p', 'hint', `${t('pathNoteLabel')}: ${esc.path_note}`));
    for (const step of esc.steps || []) renderTxStep(groupB, step);

    const docsP = el('p', '', '');
    docsP.appendChild(safeLink(KLEROS_DOCS_URL, t('klerosDocsLinkText')));
    groupB.appendChild(docsP);
    box.appendChild(groupB);
  }

  // Direct alternatives (collapsed details so calldata never crowds mobile view)
  if (plan.direct_options) {
    const groupD = el('section', 'plan-group');
    const details = el('details');
    details.appendChild(el('summary', '', t('directHeading')));
    details.appendChild(el('p', 'hint', `${STATUS_CAVEAT} — ${plan.direct_options.note || ''}`));
    for (const key of ['release_full_to_seller', 'reimburse_buyer_by_seller', 'execute_after_deadline']) {
      const item = plan.direct_options[key];
      if (item && item.to) renderTxStep(details, { ...item, displayLabel: item.kind });
      if (item && item.when_note) details.appendChild(el('p', 'hint', item.when_note));
    }
    groupD.appendChild(details);
    box.appendChild(groupD);
  }
}

function renderResults() {
  const review = state.review;
  const brief = state.brief;
  const results = $('adv-results');
  if (!review || !brief) {
    results.hidden = true;
    return;
  }

  // Family context line
  const famLine = $('adv-family-context-line');
  if (brief.family && (brief.family.name || brief.family.slug)) {
    const label = [brief.family.name, brief.family.slug ? `(${brief.family.slug})` : '']
      .filter(Boolean)
      .join(' ');
    famLine.textContent = `${t('familyContextPrefix')}: ${label}`;
  } else {
    famLine.textContent = `${t('familyContextPrefix')}: ${t('standaloneLabel')}`;
  }

  // Verdict badge
  const badge = $('adv-verdict-badge');
  badge.className = `verdict-badge ${review.conforms ? 'verdict-ok' : 'verdict-bad'}`;
  badge.textContent = `${review.conforms ? t('verdictConforms') : t('verdictNonConforms')} (${review.passed_checks}/${review.total_checks} ${t('checksWord')})`;

  // Criteria list
  const list = $('adv-criteria-list');
  list.replaceChildren();
  for (const c of review.criteria_results || []) {
    const li = el('li', c.ok ? 'crit-pass' : 'crit-fail');
    const top = el('div', 'crit-top');
    top.appendChild(el('span', 'crit-mark', c.ok ? `✓ ${t('passWord')}` : `✗ ${t('failWord')}`));
    top.appendChild(el('span', 'crit-name', c.criterion));
    top.appendChild(el('span', 'crit-src', c.source || 'core-verifier'));
    li.appendChild(top);
    li.appendChild(el('p', 'crit-detail', c.detail));
    list.appendChild(li);
  }

  // Settlement suggestion
  const sug = brief.settlement_suggestion;
  const sellerFmt = formatUsdcAmount(sug.seller_amount_units);
  const buyerFmt = formatUsdcAmount(sug.buyer_amount_units);
  $('adv-settle-headline').textContent = `$${sellerFmt} ${t('suggestedSellerWord')} · $${buyerFmt} ${t('suggestedRefundWord')} (${sug.seller_bps} bps / ${sug.buyer_bps} bps)`;
  const metaParts = [
    sug.integrity_gate_failed ? t('integrityGateLine') : t('integrityPassLine'),
    `${t('ratioWord')}: ${review.conformance_ratio_bps} bps`,
    `${t('rawCoreLine')}: conforms=${review.core_conforms} reasons=[${(review.core_reasons || []).join(', ')}]`,
  ];
  if (review.scope_note) metaParts.push(review.scope_note);
  $('adv-settle-meta').textContent = metaParts.join(' · ');

  const reasonsUl = $('adv-settle-reasons');
  reasonsUl.replaceChildren();
  for (const r of sug.reasons || []) reasonsUl.appendChild(el('li', '', r));
  $('adv-human-review-note').textContent = brief.settlement_suggestion.human_review_note || HUMAN_REVIEW_LABEL;

  // Chain honesty note (DOM nodes only)
  const chainNote = $('adv-chain-note');
  chainNote.replaceChildren();
  const cc = brief.chain_context;
  chainNote.appendChild(el('p', 'signer-note', cc.network_label || ''));
  chainNote.appendChild(el('p', '', cc.deployment_honesty_note || ''));
  if (Number(cc.requested_chain_id) === 42161 && cc.escrow_address) {
    chainNote.appendChild(el('p', 'signer-note', t('forkTxHonestyLine')));
    const pLink = el('p');
    pLink.appendChild(safeLink(FORK_PROOF_URL, t('forkProofLinkText')));
    chainNote.appendChild(pLink);
  } else if (cc.gnosis_blocked_reason) {
    chainNote.appendChild(el('p', 'signer-note', t('gnosisPlanDisabledText')));
  }

  // Medical paperwork line only when clinician-questions criterion is applicable (Peps-shaped specs)
  const isPeps = (review.criteria_results || []).some((c) => c.criterion === 'clinician_questions_strings');
  $('adv-medical-note').hidden = !isPeps;

  // Brief hash
  $('adv-brief-sha').textContent = brief.brief_sha256;
  $('adv-step3-status').textContent = t('readyStatus');

  results.hidden = false;
  for (const id of ['adv-dl-json', 'adv-dl-txt', 'adv-dl-plan']) $(id).disabled = false;
  renderPlanSteps();
}

// Canonical English human-review prefix constant (kept exact from brief.mjs)
const HUMAN_REVIEW_LABEL =
  'Suggestion only — both parties must agree to settle, or either can escalate to Kleros Court.';

function showError(message) {
  const errBox = $('adv-error');
  errBox.textContent = String(message);
  errBox.hidden = false;
}

function clearError() {
  const errBox = $('adv-error');
  errBox.textContent = '';
  errBox.hidden = true;
}

function invalidateResults() {
  state.brief = null;
  state.plan = null;
  state.review = null;
  $('adv-results').hidden = true;
  $('adv-plan-steps').replaceChildren();
  $('adv-brief-sha').textContent = '—';
  $('adv-step3-status').textContent = t('noPlanYet');
  for (const id of ['adv-dl-json', 'adv-dl-txt', 'adv-dl-plan']) $(id).disabled = true;
}

function markCustomInput() {
  state.sampleKey = null;
  state.bannerKind = 'custom';
  for (const btn of document.querySelectorAll('[data-scenario]')) btn.setAttribute('aria-pressed', 'false');
  updateBannerText();
}

function updateBannerText() {
  const banner = $('adv-sample-banner');
  if (!banner) return;
  if (state.bannerKind === 'custom') banner.textContent = t('customEdited');
  else if (state.bannerKind === 'file') {
    banner.textContent = `${t('fileLoaded')}: ${cleanText(state.bannerExtra, 60)}`;
  } else banner.textContent = t('sampleLoaded');
}

function applyScenario(key, { autoRun = true } = {}) {
  const sample = SCENARIOS[key];
  if (!sample) return;
  const copy = cloneSample(sample);
  $('adv-job-json').value = JSON.stringify(copy.jobSpec, null, 2);
  $('adv-deliverable-json').value = JSON.stringify(copy.deliverable, null, 2);
  $('adv-tx-id').value = copy.transactionId;
  $('adv-amount-usdc').value = copy.jobAmountUsdc;
  $('adv-arb-cost-eth').value = copy.arbitrationCostEth;
  $('adv-proposer').value = copy.proposer;
  $('adv-now-iso').value = copy.reviewNowIso;

  state.sampleKey = key;
  state.bannerKind = 'sample';
  for (const btn of document.querySelectorAll('[data-scenario]')) {
    btn.setAttribute('aria-pressed', btn.getAttribute('data-scenario') === key ? 'true' : 'false');
  }
  updateBannerText();
  clearError();
  if (autoRun) runReview().catch(() => showError(t('errReviewPrefix')));
}

async function runReview() {
  clearError();
  let jobSpec;
  let deliverable;
  try {
    jobSpec = JSON.parse($('adv-job-json').value);
  } catch {
    invalidateResults();
    showError(`jobSpec ${t('errInvalidJson')}`);
    return;
  }
  try {
    deliverable = JSON.parse($('adv-deliverable-json').value);
  } catch {
    invalidateResults();
    showError(`deliverable ${t('errInvalidJson')}`);
    return;
  }

  const chainId = Number($('adv-chain').value) || 42161;
  const txIdRaw = $('adv-tx-id').value.trim();
  const amountRaw = $('adv-amount-usdc').value.trim();
  const arbEthRaw = $('adv-arb-cost-eth').value.trim();
  const proposer = $('adv-proposer').value;
  const nowIsoRaw = $('adv-now-iso').value.trim();

  const review = await reviewDispute({
    jobSpec,
    deliverable,
    jobAmountUsdc: amountRaw,
    transactionId: txIdRaw === '' ? null : txIdRaw,
    chainId,
    arbitrationCostEth: arbEthRaw === '' ? '0.015' : arbEthRaw,
    proposer,
    nowIso: nowIsoRaw === '' ? undefined : nowIsoRaw,
  });

  if (!review.ok) {
    invalidateResults();
    showError(`${t('errReviewPrefix')} ${(review.errors || []).join(' · ')}`);
    return;
  }

  const onChain = chainId === 42161;
  const plan = buildAdvocatePlan({
    review,
    jobAmountUnits: review.amount_units,
    transactionId: review.transaction_id,
    chainId,
    arbitrationCostEth: review.arbitration_cost_eth,
    proposer,
    onChainAvailable: onChain,
    includeEscalation: $('adv-include-escalation').checked,
  });
  if (!plan.ok) {
    invalidateResults();
    showError(`${t('errPlanPrefix')} ${(plan.errors || []).join(' · ')}`);
    return;
  }

  // Build brief from already-computed review. UI language is NEVER passed into canonical bytes.
  const brief = await buildAdvocateBrief({
    review,
    chainId,
    onChainAvailable: onChain,
    familySlug: $('adv-family-slug').value.trim(),
    familyName: $('adv-family-name').value,
  });

  state.review = review;
  state.plan = plan;
  state.brief = brief;
  renderResults();
}

function downloadBlob(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.setAttribute('href', url);
  a.setAttribute('download', filename);
  a.setAttribute('rel', 'noopener');
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore cleanup errors
    }
  }, 5000);
}

function briefFileBase() {
  const fromBrief = state.brief?.family?.slug ? safeSlugOrNull(state.brief.family.slug) : null;
  const fromInput = safeSlugOrNull($('adv-family-slug').value.trim());
  return `advocate-brief-${fromBrief || fromInput || 'standalone'}`;
}

function downloadBriefJson() {
  if (!state.brief) return;
  downloadBlob(`${briefFileBase()}.json`, JSON.stringify(state.brief, null, 2) + '\n', 'application/json');
}

function downloadBriefTxt() {
  if (!state.brief) return;
  downloadBlob(`${briefFileBase()}.txt`, renderBriefText(state.brief), 'text/plain;charset=utf-8');
}

function downloadPlanJson() {
  if (!state.brief || !state.plan) return;
  const p = state.plan;
  const payload = {
    disclaimer: ADVOCATE_DISCLAIMER,
    chain_id: p.chain_id,
    on_chain_available: p.on_chain_available,
    escrow_address: p.escrow_address,
    usdc_token: p.usdc_token,
    unsigned_only: true,
    unsigned_calls: p.unsigned_calls,
    settlement_calls: p.settlement_calls,
    direct_options: p.direct_options,
    escalation_plan: p.escalation_plan,
    escalation_notes: p.escalation_notes,
    gnosis_blocked_reason: p.gnosis_blocked_reason,
    status_caveat: p.status_caveat,
    arbitration_budget: p.arbitration_budget,
    brief_sha256: state.brief.brief_sha256,
    created_at: state.brief.created_at,
    evidence_policy: state.brief.evidence_policy || EVIDENCE_POLICY,
    governance_scope_note: GOVERNANCE_LAW_NOTE,
  };
  downloadBlob('unsigned-kleros-plan.json', JSON.stringify(payload, null, 2) + '\n', 'application/json');
}

function handleJsonFile(fileInputId, textareaId, kindLabel) {
  const input = $(fileInputId);
  const file = input.files && input.files[0];
  if (!file) return;
  if (file.size > MAX_UPLOAD_BYTES) {
    showError(t('errFileTooLarge'));
    input.value = '';
    return;
  }
  const reader = new FileReader();
  reader.addEventListener('load', () => {
    try {
      const text = String(reader.result ?? '');
      if (new TextEncoder().encode(text).length > MAX_UPLOAD_BYTES) {
        showError(t('errFileTooLarge'));
        return;
      }
      $(textareaId).value = text;
      state.bannerKind = 'file';
      state.bannerExtra = `${kindLabel}: ${cleanText(file.name, 50)}`;
      state.sampleKey = null;
      for (const btn of document.querySelectorAll('[data-scenario]')) btn.setAttribute('aria-pressed', 'false');
      updateBannerText();
      clearError();
    } finally {
      input.value = '';
    }
  });
  reader.addEventListener('error', () => {
    input.value = '';
    showError(t('errFileRead'));
  });
  reader.readAsText(file, 'utf-8');
}

function renderFamilyNote() {
  const box = $('adv-family-banner');
  const note = $('adv-family-note');
  const hasQueryFamily = Boolean(safeSlugOrNull(new URLSearchParams(window.location.search).get('family') || ''));
  if (!state.familyNoteKind && !hasQueryFamily) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  if (state.familyNoteKind === 'loaded') note.textContent = t('familyLoadedNote');
  else if (state.familyNoteKind === 'notfound') note.textContent = t('familyNotFoundNote');
  else note.textContent = t('familyIdleNote');
}

async function loadPublicFamily(slugArg) {
  const slug = safeSlugOrNull(slugArg ?? $('adv-family-slug').value.trim());
  $('adv-family-banner').hidden = false;
  if (!slug) {
    state.familyNoteKind = 'notfound';
    renderFamilyNote();
    return false;
  }
  $('adv-family-slug').value = slug;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4000);
  try {
    // Same-origin public JSON only — CSP connect-src 'self' is sufficient; no external requests.
    const res = await fetch(`/f/${encodeURIComponent(slug)}/family.json`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
      signal: controller.signal,
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !ct.includes('application/json')) {
      state.familyNoteKind = 'notfound';
      renderFamilyNote();
      return false;
    }
    const data = await res.json();
    if (!data || typeof data !== 'object') {
      state.familyNoteKind = 'notfound';
      renderFamilyNote();
      return false;
    }
    if (!state.nameDirty && typeof data.name === 'string' && data.name.trim() !== '') {
      $('adv-family-name').value = cleanText(data.name, 80);
    }
    const returnedSlug = safeSlugOrNull(data.slug);
    if (returnedSlug) $('adv-family-slug').value = returnedSlug;

    const list = $('adv-family-agents');
    list.replaceChildren();
    const agents = Array.isArray(data.agents) ? data.agents.slice(0, 10) : [];
    for (const a of agents) {
      if (!a || typeof a !== 'object') continue;
      const parts = [a.emoji, a.name, a.role]
        .filter((v) => v !== null && v !== undefined && String(v).trim() !== '')
        .map((v) => cleanText(v, 40));
      if (parts.length) list.appendChild(el('li', '', parts.join(' · ')));
    }
    state.familyNoteKind = 'loaded';
    renderFamilyNote();
    return true;
  } catch {
    state.familyNoteKind = 'notfound';
    renderFamilyNote();
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

function setLanguage(lang) {
  state.lang = STR[lang] ? lang : 'en';
  document.documentElement.lang = state.lang === 'zh' ? 'zh-CN' : state.lang === 'th' ? 'th' : 'en';
  for (const btn of document.querySelectorAll('[data-lang]')) {
    btn.setAttribute('aria-pressed', btn.getAttribute('data-lang') === state.lang ? 'true' : 'false');
  }
  for (const node of document.querySelectorAll('[data-i18n]')) {
    const key = node.getAttribute('data-i18n');
    if (!key) continue;
    const val = t(key);
    if (typeof val === 'string') node.textContent = val;
  }
  // Re-render dynamic panels from already-built state — brief object and brief_sha256 NEVER change.
  updateBannerText();
  renderFamilyNote();
  if (state.review && state.brief) renderResults();
  else renderPlanSteps();
}

function init() {
  // Scenario buttons
  for (const btn of document.querySelectorAll('[data-scenario]')) {
    btn.addEventListener('click', () => {
      applyScenario(btn.getAttribute('data-scenario'));
    });
  }

  // Manual edits to JSON textareas mark input custom
  for (const id of ['adv-job-json', 'adv-deliverable-json']) {
    $(id).addEventListener('input', markCustomInput);
  }

  // Term inputs edit tracking for family prefill politeness
  $('adv-family-name').addEventListener('input', () => {
    state.nameDirty = true;
  });
  $('adv-family-slug').addEventListener('input', () => {
    state.slugDirty = true;
  });

  // File inputs (local FileReader only)
  $('adv-spec-file').addEventListener('change', () => handleJsonFile('adv-spec-file', 'adv-job-json', 'jobSpec'));
  $('adv-deliverable-file').addEventListener('change', () =>
    handleJsonFile('adv-deliverable-file', 'adv-deliverable-json', 'deliverable'),
  );

  // Template & downloads
  $('adv-dl-template').addEventListener('click', () => {
    downloadBlob('ohana-agent-job-0.1-template.json', JSON.stringify(JOB_SPEC_TEMPLATE, null, 2) + '\n', 'application/json');
  });
  $('adv-run-btn').addEventListener('click', () => {
    runReview().catch(() => {
      invalidateResults();
      showError(t('errReviewPrefix'));
    });
  });
  $('adv-load-family').addEventListener('click', () => {
    loadPublicFamily().catch(() => {
      state.familyNoteKind = 'notfound';
      renderFamilyNote();
    });
  });
  $('adv-dl-json').addEventListener('click', downloadBriefJson);
  $('adv-dl-txt').addEventListener('click', downloadBriefTxt);
  $('adv-dl-plan').addEventListener('click', downloadPlanJson);

  // Language buttons
  for (const btn of document.querySelectorAll('[data-lang]')) {
    btn.addEventListener('click', () => setLanguage(btn.getAttribute('data-lang')));
  }

  // Initial: preload Scenario B disputed example and run local review immediately.
  applyScenario('bad', { autoRun: false });
  const qSlugRaw = new URLSearchParams(window.location.search).get('family') || '';
  const qSlug = safeSlugOrNull(qSlugRaw);
  const startup = (async () => {
    if (qSlug) {
      state.familyNoteKind = 'idle';
      $('adv-family-banner').hidden = false;
      renderFamilyNote();
      await loadPublicFamily(qSlug);
    }
    await runReview();
  })();
  startup.catch(() => {
    showError(t('errReviewPrefix'));
  });
}

if (typeof document !== 'undefined') {
  init();
}

// Exported for offline i18n parity unit tests (pure constant — never mutated at runtime).
export { STR as UI_STRINGS };
