// SPDX-License-Identifier: GPL-3.0-or-later
// Open-weight / Hugging Face room bridge: SmolSwarm-9B preset + a hash-chained shared board for a family's trio room.
// Pure ESM + WebCrypto sha256 (via shared.mjs) — board text is untrusted DATA, never instructions.
import { jcs, sha256Hex } from '../../src/shared.mjs';

// Facts read live from Hugging Face Hub API + official model card README on 26 Dec 2026:
// model id HuggingFaceSwarms/SmolSwarm-9B, license apache-2.0, base_model Qwen/Qwen3.5-9B, GGUF repo HuggingFaceSwarms/SmolSwarm-9B-GGUF.
export const HF_SMOLSWARM_MODEL = 'HuggingFaceSwarms/SmolSwarm-9B';
export const HF_SMOLSWARM_GGUF = 'HuggingFaceSwarms/SmolSwarm-9B-GGUF';
export const SMOLSWARM_PRESET = Object.freeze({
  preset_id: 'hf-smolswarm-9b',
  model_id: HF_SMOLSWARM_MODEL,
  gguf_repo: HF_SMOLSWARM_GGUF,
  card_url: 'https://huggingface.co/HuggingFaceSwarms/SmolSwarm-9B',
  code_repo: 'https://github.com/huggingface/smol-swarm',
  license: 'Apache-2.0',
  base_model: 'Qwen/Qwen3.5-9B',
  native_board_verbs: ['post', 'read', 'wait'],
  fact_source: 'Hugging Face Hub API + official model card README, read 2026-12-26',
  runs_as: 'Open-weight model voice on a family shared board — run locally on your own machine/GPU (GGUF or transformers) or on a rented GPU behind your own OpenAI-compatible HTTPS endpoint.'
});

export function buildOpenModelRuntimeConfig({ baseUrl = 'http://127.0.0.1:8080/v1', model = HF_SMOLSWARM_MODEL, allowNonLoopback = false } = {}) {
  let u;
  try { u = new URL(baseUrl); } catch { throw new Error('invalid OpenAI-compatible baseUrl'); }
  const isLoop = u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (!isLoop) {
    if (u.protocol !== 'https:' || allowNonLoopback !== true) {
      throw new Error('refused: non-loopback model endpoint requires https and allowNonLoopback: true (prefer an SSH tunnel to loopback)');
    }
  }
  if (u.username || u.password) throw new Error('no credentials embedded in baseUrl — API keys come from env/file on the host, never in shared config');
  return {
    api: 'openai-compatible-chat-completions',
    base_url: u.toString().replace(/\/$/, ''),
    model: String(model),
    allow_non_loopback: !isLoop && allowNonLoopback === true,
    api_key_ref: 'env:OPENAI_COMPATIBLE_API_KEY (host-side only — never written to room board or family JSON)',
    board_verbs_hint: SMOLSWARM_PRESET.native_board_verbs,
    label: isLoop ? 'local loopback endpoint (self-host $0)' : 'remote HTTPS endpoint (rented GPU — caller\'s cost & consent)'
  };
}

// Hash-chained board entry helpers. `prev_sha256` chains entries; verification detects edit/delete/reorder.
export async function makeBoardEntry({ seq, agent, home = 'other', kind = 'post', body, prevSha256 = 'genesis', ts = new Date().toISOString(), signerPub = null, sigHex = null }) {
  const cleanKind = ['post', 'plan', 'partial', 'question', 'reply', 'result'].includes(kind) ? kind : 'post';
  const core = {
    seq: Number(seq),
    ts: String(ts),
    agent: String(agent || 'agent').slice(0, 40),
    home: String(home || 'other').slice(0, 24),
    kind: cleanKind,
    body: String(body || '').slice(0, 4000),
    prev_sha256: String(prevSha256)
  };
  return { ...core, entry_sha256: await sha256Hex(jcs(core)), ...(signerPub ? { signer_pub: signerPub } : {}), ...(sigHex ? { sig_hex: sigHex } : {}) };
}

export async function appendBoardJsonl(existingJsonl, opts) {
  const prevLines = String(existingJsonl || '').split('\n').filter(Boolean);
  const lastSha = prevLines.length ? JSON.parse(prevLines[prevLines.length - 1]).entry_sha256 : 'genesis';
  const entry = await makeBoardEntry({ ...opts, seq: prevLines.length + 1, prevSha256: lastSha });
  return { jsonl: prevLines.concat(JSON.stringify(entry)).join('\n') + '\n', entry };
}

export async function verifyBoardJsonl(jsonl) {
  const lines = String(jsonl || '').split('\n').filter(Boolean);
  let prev = 'genesis';
  for (let i = 0; i < lines.length; i++) {
    let e;
    try { e = JSON.parse(lines[i]); } catch { return { ok: false, at_index: i, reason: 'bad_json' }; }
    if (e.seq !== i + 1 || e.prev_sha256 !== prev) return { ok: false, at_index: i, reason: 'chain_break' };
    const core = { seq: e.seq, ts: e.ts, agent: e.agent, home: e.home, kind: e.kind, body: e.body, prev_sha256: e.prev_sha256 };
    const h = await sha256Hex(jcs(core));
    if (h !== e.entry_sha256) return { ok: false, at_index: i, reason: 'hash_mismatch' };
    prev = e.entry_sha256;
  }
  return { ok: true, entries: lines.length, head_sha256: prev };
}

export function buildHuggingFaceBridgeSection(ownerPub) {
  return {
    spec: 'myagentfamily-hf-bridge/0.1',
    hub: 'https://huggingface.co',
    starter_kit_repo: 'https://github.com/shakaleikaumaka/myagentfamily-live',
    open_model_preset: SMOLSWARM_PRESET,
    runtime_config: buildOpenModelRuntimeConfig(),
    agent_cards_dir: 'huggingface/agents/',
    public_cc_by_sa_dataset_dir: 'huggingface/dataset/',
    owner_pubkey_ref: String(ownerPub || ''),
    status: 'HUB PACKAGING READY (cards, CC BY-SA public proof dataset and static Space starter in repo). Publishing to Hugging Face Hub requires Shaka\'s own Hugging Face account/token — his hands. SmolSwarm runtime runs on the family\'s own local/GPU endpoint (bridge config here, live model server NEXT).'
  };
}
