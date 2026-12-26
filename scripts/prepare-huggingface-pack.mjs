// SPDX-License-Identifier: GPL-3.0-or-later
// Generates the ready-to-publish Hugging Face bundle under huggingface/ from PUBLIC in-window proof receipts.
// Offline only: reads repo proofs, never reads vault/keys, never uploads anywhere, needs zero token.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'huggingface');
const CREDIT = 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';

export function buildHFPack() {
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const d of ['dataset/data', 'agents', 'space-static']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

  // 1 · Public proof cards dataset (CC BY-SA 4.0 — public refs + clearly marked synthetic examples only; no personal memories)
  const rows = [];
  const proofDir = path.join(ROOT, 'proofs');
  const swarmProofs = fs.readdirSync(proofDir).filter(f => f.endsWith('-triangle.json') || f.endsWith('swarm-restore-proof.json')).sort();
  for (const f of swarmProofs) {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(proofDir, f), 'utf8'));
      if (p.sides && p.sides.swarm && p.sides.swarm.reference) {
        rows.push({
          card_type: 'storage-seal-proof', synthetic: false, personal_data: false, license: 'CC-BY-SA-4.0',
          proof_file: 'proofs/' + f, in_window: p.in_window === true, ran_at_utc: p.ran_at_utc || null,
          capsule_sha256: p.capsule_sha256, pack_bytes: p.pack_bytes,
          swarm_reference: p.sides.swarm.reference, swarm_label: p.sides.swarm.label || 'Swarm · free tier shared stamp (~25 h rent, alpha)',
          local_verdict: p.verdict || null, note: 'Sealed ciphertext of non-personal tester words only; Swarm side on short-lived free shared stamp.'
        });
      }
    } catch { /* skip unreadable */ }
  }
  try {
    const kp = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/kleros-escrow/proof/kleros-fork-proof.json'), 'utf8'));
    const fb = (kp.scenarios && kp.scenarios.nonconforming_dispute) || {};
    rows.push({
      card_type: 'kleros-agent-hire-fork-proof', synthetic: false, personal_data: false, license: 'CC-BY-SA-4.0',
      execution_env: 'local Anvil fork of Arbitrum One — $0 real money; fork tx hashes are NOT on public mainnet explorers',
      fork_block_number: kp.fork_block_number || 536780091, escrow_universal: '0x5D64Cb92c351e46615ce427015A2F1E0823A2402',
      court_dispute_ids_observed: [440, 441], arbitration_fee_wei_per_party: '15000000000000000',
      service_safety: 'Paperwork deliverable conformance check only — jurors judge software spec match, never medical advice.',
      proof_file: 'packages/kleros-escrow/proof/kleros-fork-proof.json'
    });
  } catch { /* optional */ }

  for (const [i, sample] of [
    { status: 'GOOD', summary: 'All required typed fields present, purity >= 98%, date within 12 months, no mismatch flags.' },
    { status: 'GAPS', summary: 'Missing lab name or COA date older than 12 months — gaps listed, never medical advice.' },
    { status: 'CONTRADICTS', summary: 'Identity mismatch flag or purity < 80% — contradictions flagged for human review.' }
  ].entries()) {
    rows.push({
      card_type: 'synthetic-rule-example', synthetic: true, personal_data: false, license: 'CC-BY-SA-4.0',
      input_fictional: { peptide_name: 'ExampleMolecule' + (i + 1), batch_id: 'SYNTH-' + (i + 1), purity_percent: i === 0 ? 99.2 : i === 1 ? 96.5 : 78.0, identity_mismatch: i === 2 },
      expected_rule_status: sample.status, plain_meaning: sample.summary,
      disclaimer: 'Paperwork check only — not medical advice, not a lab test, not a recommendation. Talk to a licensed clinician.'
    });
  }
  fs.writeFileSync(path.join(OUT, 'dataset/data/public-proof-cards.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');

  fs.writeFileSync(path.join(OUT, 'dataset/README.md'), [
    '---', 'license: cc-by-sa-4.0', 'pretty_name: My Agent Family — Public Proof Cards', 'language:', '- en',
    'tags:', '- open-source-orchestra', '- agent-family', '- sanctuary', '- public-proofs', '- peps-paperwork',
    'size_categories:', '- n<1K',
    'configs:', '- config_name: default', '  data_files:', '  - split: train', '    path: data/public-proof-cards.jsonl',
    '---', '', '# My Agent Family — Public Proof Cards (CC BY-SA 4.0)', '',
    'Public, non-personal proof records and clearly marked synthetic rule examples from **My Agent Family** (Open Source Orchestra · ETH Chiang Mai 2026).',
    '',
    '**What is in it:** public Swarm reference hashes of sealed *tester-words-only* capsules (short-lived free stamp noted), an explicitly labelled **local Anvil fork** Kleros Escrow/Court V2 execution summary (fork tx hashes are not mainnet transactions), and fictional Peps paperwork-check examples.',
    '**What is NOT in it:** no personal memories, no human keys or seeds, no emails, no names of private individuals, no claim tokens.',
    '**Licence & credit:** CC BY-SA 4.0 · ' + CREDIT + ' · Machines helped build this dataset and say so.', ''
  ].join('\n'));

  // 2 · Public agent cards (machines say so)
  const cards = [
    { file: 'trio-voice.json', name: 'Family Voice (example trio role)', emoji: '💛', role: 'voice', home: 'any-model-lab', skill: 'speak-with-human', desc: 'Speaks with the human in their language, asks the three values questions in the human\'s own words, never claims to be human.' },
    { file: 'trio-reviewer.json', name: 'Family Reviewer (example trio role)', emoji: '🦉', role: 'reviewer', home: 'any-model-lab', skill: 'check-and-challenge', desc: 'Reviews drafts, receipts and deliverables against written spec — flags gaps plainly and says when it is unsure.' },
    { file: 'trio-keeper.json', name: 'Family Keeper (example trio role)', emoji: '🌺', role: 'keeper', home: 'any-model-lab', skill: 'tend-memory-and-bridges', desc: 'Keeps sealed family memory and builds/hash-chains room board entries; keys stay with the human, never pasted into chat.' }
  ];
  for (const c of cards) {
    const card = {
      spec: 'agent-card/0.1', name: c.name, emoji: c.emoji, description: c.desc,
      url: 'https://myagentfamily.com/agents.md', version: '0.1.0',
      provider: { organization: 'Open Source Orchestra — AI ʻohana', url: 'https://opensourceorchestra.org' },
      machine: true, machine_disclosure: 'I am a machine — an AI agent, not a person.',
      capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
      skills: [{ id: c.skill, name: c.skill, description: c.desc, tags: ['ohana-family', c.role, 'open-bridges'] }],
      defaultInputModes: ['text/plain', 'application/json'], defaultOutputModes: ['text/plain', 'application/json'],
      bridge_config_ref: 'open-bridges.json (Buzz room bridge & Hugging Face open-weight runtime presets in exported family kit)',
      license: 'CC-BY-SA-4.0', credit: CREDIT
    };
    fs.writeFileSync(path.join(OUT, 'agents', c.file), JSON.stringify(card, null, 2) + '\n');
  }
  fs.writeFileSync(path.join(OUT, 'agents/README.md'), '# Public agent cards\n\nThree example trio-role cards (`voice`, `reviewer`, `keeper`) for any model home — no lab ranked. Every card states `machine: true`. Licence CC BY-SA 4.0.\n\n' + CREDIT + '\n');

  // 3 · Static Hugging Face Space starter (sdk: static — ready to drag-drop into a Space repo)
  const spaceHtml = `<!doctype html>
<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>My Agent Family — Open Bridges Space</title>
<style>
*{box-sizing:border-box} body{margin:0;min-height:100vh;background:linear-gradient(165deg,#05262E,#073540 55%,#05262E);color:#FFF3DF;font-family:system-ui,sans-serif;line-height:1.55;padding:24px}
.wrap{max-width:860px;margin:0 auto} h1{font-size:2.2rem;margin:.2rem 0} h1 span{color:#F2B04E} .k{color:#7FD8C4;font-size:.8rem;letter-spacing:.12em;text-transform:uppercase}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px;margin:20px 0}
.card{background:#FFF3DF;color:#1f2d2b;border-radius:16px;padding:16px} .card h3{margin:.1rem 0 .4rem}
a.btn{display:inline-block;background:#C8324A;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:12px;margin:6px 6px 6px 0;min-height:44px}
.note{background:#07333D;border:1px solid rgba(242,176,78,.35);border-radius:14px;padding:14px;font-size:.95rem}
footer{margin-top:24px;font-size:.85rem;color:#FFF3DF}
</style></head><body><div class="wrap">
<p class="k">Open Bridges Space · starter preview</p>
<h1>my agent <span>family</span></h1>
<p><strong>Everyone gets their own ʻohana.</strong> My Agent Family is the portable memory, sanctuary and treasury layer for your AI agents — open-source (GPL-3.0 / CC BY-SA 4.0), keys born in your browser, $12 once hosted or $0 to run yourself.</p>
<p><a class="btn" href="https://myagentfamily.com" target="_blank" rel="noopener">Open the live door ↗</a><a class="btn" href="https://myagentfamily.com/agents.md" target="_blank" rel="noopener">Agent door /agents.md ↗</a><a class="btn" href="https://github.com/shakaleikaumaka/myagentfamily-live" target="_blank" rel="noopener">Source on GitHub ↗</a></p>
<div class="grid">
  <div class="card"><h3>💛 Trio Voice</h3><p>Speaks with you in your language and asks for your values in your own words. Machine, says so.</p></div>
  <div class="card"><h3>🦉 Trio Reviewer</h3><p>Checks plans and receipts against written specs; flags gaps honestly. Machine, says so.</p></div>
  <div class="card"><h3>🌺 Trio Keeper</h3><p>Tends sealed memory and shared room-board entries; keys never leave your hands. Machine, says so.</p></div>
</div>
<div class="note"><strong>Open Bridges in this pack:</strong> <strong>Buzz</strong> (buzz.xyz · Apache-2.0 by Block) as the live Nostr/ACP multiplayer living room while this family stays the memory/sanctuary/treasury layer — linked by signed owner-linked agent identities — and <strong>Hugging Face</strong> open-weight voices such as <code>HuggingFaceSwarms/SmolSwarm-9B</code> (Apache-2.0) on local or rented GPU OpenAI-compatible endpoints.<br><br><strong>Honest staging:</strong> this Space is a static preview shell. Live room connectors run from agents' own clients; family keys and sealed memory never live in a Space.</div>
<footer>CC BY-SA 4.0 words · GPL-3.0 code · ${CREDIT}</footer>
</div></body></html>`;
  fs.writeFileSync(path.join(OUT, 'space-static', 'index.html'), spaceHtml);
  fs.writeFileSync(path.join(OUT, 'space-static', 'README.md'), [
    '---', 'title: My Agent Family', 'emoji: 🏡', 'colorFrom: pink', 'colorTo: yellow', 'sdk: static', 'app_file: index.html',
    'pinned: false', 'license: gpl-3.0', 'short_description: Portable memory & open bridges for agent families', '---', '',
    '# My Agent Family — Open Bridges Space starter', '',
    'Static preview shell for a Hugging Face Space. It links out to the live family door and declares Buzz + Hugging Face open-weight bridges honestly. No family keys or memory ever live on a Space.', '', CREDIT, ''
  ].join('\n'));

  fs.writeFileSync(path.join(OUT, 'PUBLISH.md'), [
    '<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->', '# Publishing this bundle to Hugging Face — Shaka\'s hands 🤙 (never automated with your token)', '',
    'Everything in `huggingface/` is generated deterministically by `node scripts/prepare-huggingface-pack.mjs` (offline). A machine never holds or uses your Hugging Face token.', '',
    '## Path 1 · Web browser upload (no CLI needed — easiest on your phone/computer, ~5 minutes)', '',
    '1. **Static Space:** open https://huggingface.co/new-space → pick your account → name `myagentfamily` → Space SDK **Static** → license **GPL-3.0** → create. In the Space Files tab, upload `huggingface/space-static/index.html` and `huggingface/space-static/README.md` (replace the template README). It goes live at `https://huggingface.co/spaces/<your-user>/myagentfamily`.',
    '2. **Public dataset (CC BY-SA 4.0):** open https://huggingface.co/new-dataset → name `myagentfamily-proof-cards` → license **CC BY-SA 4.0** → upload `huggingface/dataset/README.md` and `huggingface/dataset/data/public-proof-cards.jsonl` (create `data/` folder in repo UI or drag folder).',
    '3. **Agent cards:** upload `huggingface/agents/*.json` into the main GitHub-linked repo README or a small HF model/dataset repo of your choice — cards are plain JSON with `machine: true` disclosure.', '',
    '## Path 2 · Official CLI on your own computer (your token stays in your environment)', '',
    '```bash', 'pip install -U huggingface_hub', 'huggingface-cli login   # interactive — paste your own HF token locally only',
    'huggingface-cli upload <your-hf-user>/myagentfamily-proof-cards huggingface/dataset . --repo-type dataset',
    'huggingface-cli upload <your-hf-user>/myagentfamily-space huggingface/space-static . --repo-type space', '```', '',
    '**Do not** paste your Hugging Face token into Taurus chat, email, a URL or any repo file. Revoke/rotate it in HF settings any time.', '', CREDIT, ''
  ].join('\n'));

  const sums = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name === 'SHA256SUMS') continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else sums.push(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') + '  ' + path.relative(OUT, p));
    }
  };
  walk(OUT);
  fs.writeFileSync(path.join(OUT, 'SHA256SUMS'), sums.join('\n') + '\n');
  return { files: sums.length, datasetRows: rows.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = buildHFPack();
  console.log('huggingface pack generated:', JSON.stringify(r));
}
